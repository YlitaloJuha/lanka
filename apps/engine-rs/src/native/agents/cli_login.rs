//! Interactive sign-in. Credentials and browser callbacks belong to the provider CLI.
//! Only a validated sign-in link may cross from its output into the local setup UI.

use super::{
    ai_clis::{Cli, check_auth},
    claude::{claude_path, hide_secrets},
    runner::{RunJob, end_run},
};
use serde_json::{Value, json};
use std::{path::Path, process::Stdio, time::Duration};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader, Lines, Take},
    process::{Child, ChildStdin, ChildStdout, Command},
    sync::{mpsc, watch},
    time::{sleep, timeout},
};
use url::Url;

const CANCELED: &str = "Sign-in canceled.";
const TIMED_OUT: &str = "Sign-in timed out. Start sign-in again.";
const STOPPED: &str = "Sign-in stopped before it finished. Start sign-in again.";
const CODEX_ERROR: &str = "Codex could not start browser sign-in. Check for a Codex update and try again.";
type Output = Lines<BufReader<Take<ChildStdout>>>;

fn valid_link(cli: Cli, text: &str) -> bool {
    if !text.starts_with("https://") || text.len() > 16_384 || text.contains(|c: char| c.is_whitespace() || c.is_control() || c == '\\') {
        return false;
    }
    let Ok(url) = Url::parse(text) else { return false };
    if !url.username().is_empty() || url.password().is_some() || url.port().is_some() || url.fragment().is_some() {
        return false;
    }
    if url.query_pairs().any(|(key, value)| match key.to_ascii_lowercase().as_str() {
        "code" => value != "true", // Claude's fallback asks for a code with code=true.
        "token" | "access_token" | "refresh_token" | "id_token" | "api_key" | "client_secret" | "code_verifier" | "password" => true,
        _ => false,
    }) {
        return false;
    }
    let Some(host) = url.host_str() else { return false };
    match cli {
        Cli::Codex => matches!(host, "auth.openai.com" | "chatgpt.com"),
        Cli::Claude => ["claude.ai", "claude.com", "anthropic.com"]
            .iter()
            .any(|domain| host == *domain || host.ends_with(&format!(".{domain}"))),
    }
}

// Codex's app-server only returns a URL. Launch it without a shell and keep the link
// visible for a manual retry if the default browser isn't available.
fn open_browser(url: &str) {
    if cfg!(any(test, feature = "setup-testing")) {
        return;
    }
    let mut command = if cfg!(target_os = "macos") {
        Command::new("/usr/bin/open")
    } else if cfg!(windows) {
        let mut command = Command::new("rundll32.exe");
        command.arg("url.dll,FileProtocolHandler");
        command
    } else {
        Command::new("xdg-open")
    };
    hide_secrets(command.as_std_mut());
    #[cfg(windows)]
    command.creation_flags(0x0800_0000);
    let _ = command.arg(url).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn();
}

// Claude opens its own local callback URL. The separate link on stdout is the
// copy/paste path. Keep listening for a normal browser completion either way.
async fn claude_login(
    child: &mut Child,
    input: &mut ChildStdin,
    output: &mut Output,
    mut codes: mpsc::Receiver<String>,
    report: impl Fn(&'static str, Option<String>),
) -> Result<(), &'static str> {
    let mut reading = true;
    let mut awaiting = false;
    let mut submitted = false;
    loop {
        tokio::select! {
            status = child.wait() => {
                return if status.is_ok_and(|s| s.success()) { Ok(()) } else { Err(STOPPED) };
            }
            line = output.next_line(), if reading => {
                let Some(line) = line.map_err(|_| STOPPED)? else {
                    reading = false;
                    continue;
                };
                if !awaiting && valid_link(Cli::Claude, line.trim()) {
                    if submitted {
                        return Err("Claude requested another code. Start sign-in again.");
                    }
                    report("awaiting-code", Some(line.trim().to_owned()));
                    awaiting = true;
                }
            }
            code = codes.recv(), if awaiting => {
                awaiting = false;
                if let Some(code) = code {
                    let code = code.trim();
                    if code.is_empty() || code.len() > 4096 || code.contains(|c: char| c.is_whitespace() || c.is_control()) {
                        return Err("Invalid sign-in code. Start sign-in again and paste the code shown by Claude.");
                    }
                    input.write_all(code.as_bytes()).await.map_err(|_| STOPPED)?;
                    input.write_all(b"\n").await.map_err(|_| STOPPED)?;
                    submitted = true;
                    report("signing-in", None);
                }
            }
        }
    }
}

async fn send(input: &mut ChildStdin, request: Value) -> Result<(), &'static str> {
    let mut bytes = request.to_string().into_bytes();
    bytes.push(b'\n');
    input.write_all(&bytes).await.map_err(|_| STOPPED)
}

async fn message(output: &mut Output) -> Result<Value, &'static str> {
    let line = output.next_line().await.map_err(|_| STOPPED)?.ok_or(STOPPED)?;
    serde_json::from_str(&line).map_err(|_| CODEX_ERROR)
}

async fn response(output: &mut Output, id: u64) -> Result<Value, &'static str> {
    loop {
        let mut reply = message(output).await?;
        if reply["id"] == id && reply.get("method").is_none() {
            if !reply["result"].is_object() {
                return Err(CODEX_ERROR);
            }
            return Ok(reply["result"].take());
        }
    }
}

async fn codex_login(
    input: &mut ChildStdin,
    output: &mut Output,
    pending: &mut Option<String>,
    report: impl Fn(&'static str, Option<String>),
) -> Result<(), &'static str> {
    let start = async {
        let client = json!({"name":"lanka","title":"Lanka","version":env!("CARGO_PKG_VERSION")});
        send(input, json!({"method":"initialize","id":1,"params":{"clientInfo":client}})).await?;
        response(output, 1).await?;
        send(input, json!({"method":"initialized","params":{}})).await?;
        send(input, json!({"method":"account/login/start","id":2,"params":{"type":"chatgpt"}})).await?;
        response(output, 2).await
    };
    let started = timeout(Duration::from_secs(30), start).await.map_err(|_| CODEX_ERROR)??;
    let id = started["loginId"].as_str().filter(|s| !s.is_empty()).ok_or(CODEX_ERROR)?;
    let link = started["authUrl"].as_str().ok_or(CODEX_ERROR)?;
    if started["type"] != "chatgpt" || !valid_link(Cli::Codex, link) {
        return Err(CODEX_ERROR);
    }
    *pending = Some(id.to_owned());
    report("signing-in", Some(link.into()));
    open_browser(link);
    loop {
        let event = message(output).await?;
        if event["method"] == "account/login/completed" && event["params"]["loginId"] == id {
            *pending = None;
            return if event["params"]["success"] == true { Ok(()) } else { Err(STOPPED) };
        }
    }
}

pub(super) async fn login(
    id: &str,
    bin: &Path,
    mut cancel: watch::Receiver<bool>,
    codes: mpsc::Receiver<String>,
    report: impl Fn(&'static str, Option<String>) + Send + Sync,
) -> Result<(), String> {
    let cli = Cli::parse(id).ok_or("Unknown provider.")?;
    if *cancel.borrow() {
        return Err(CANCELED.into());
    }
    let args: &[&str] = match cli {
        Cli::Claude => &["auth", "login", "--claudeai"],
        Cli::Codex => &["app-server"],
    };
    let mut command = Command::new(bin);
    command
        .args(args)
        .env("PATH", claude_path(bin, std::env::var("PATH").ok().as_deref()))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    hide_secrets(command.as_std_mut());
    #[cfg(unix)]
    command.process_group(0);
    #[cfg(windows)]
    command.creation_flags(0x0800_0000);
    let mut child = command.spawn().map_err(|_| format!("Could not start {} sign-in.", cli.name()))?;
    let job = RunJob::around(&child);
    let mut input = child.stdin.take().ok_or(STOPPED)?;
    let stdout = child.stdout.take().ok_or(STOPPED)?;
    let mut output = BufReader::new(stdout.take(512 * 1024)).lines();
    let mut pending = None;
    let result = tokio::select! {
        biased;
        _ = cancel.wait_for(|stop| *stop) => Err(CANCELED),
        _ = sleep(Duration::from_secs(5 * 60)) => Err(TIMED_OUT),
        result = async {
            match cli {
                Cli::Claude => claude_login(&mut child, &mut input, &mut output, codes, report).await,
                Cli::Codex => codex_login(&mut input, &mut output, &mut pending, report).await,
            }
        } => result,
    };
    if let Some(login_id) = pending {
        let request = json!({"method":"account/login/cancel","id":3,"params":{"loginId":login_id}});
        let _ = timeout(Duration::from_millis(250), async {
            send(&mut input, request).await?;
            response(&mut output, 3).await
        })
        .await;
    }
    drop(input);
    end_run(&mut child, &job).await;
    result?;

    tokio::select! {
        _ = cancel.wait_for(|stop| *stop) => Err(CANCELED.into()),
        status = check_auth(id, bin) => match status {
            "signed-in" => Ok(()),
            _ => Err(format!("{} did not confirm sign-in. Please try again.", cli.name())),
        },
    }
}

#[cfg(test)]
#[test]
fn allows_browser_sign_in_links_only_for_the_selected_provider() {
    assert!(valid_link(Cli::Codex, "https://chatgpt.com/oauth/authorize?state=demo"));
    assert!(valid_link(Cli::Claude, "https://claude.com/cai/oauth/authorize?code=true"));
    assert!(!valid_link(Cli::Claude, "https://chatgpt.com/oauth/authorize"));
    assert!(!valid_link(Cli::Codex, "https://claude.ai/oauth/authorize"));
    assert!(!valid_link(Cli::Codex, "https:auth.openai.com/oauth/authorize"));
    assert!(!valid_link(Cli::Codex, "http://auth.openai.com/oauth/authorize"));
    assert!(!valid_link(Cli::Codex, "https://auth.openai.com/oauth/callback?code=secret"));
    assert!(!valid_link(Cli::Claude, "https://claude.ai/oauth/authorize#access_token=secret"));
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::{fs, os::unix::fs::PermissionsExt, sync::Mutex};

    // The stubs handle both the interactive command and the separate status probe.
    async fn run(id: &str, body: &str, code: Option<&str>, stop: bool) -> (Result<(), String>, Vec<(&'static str, Option<String>)>) {
        let dir = tempfile::tempdir().unwrap();
        let bin = dir.path().join(id);
        fs::write(&bin, format!("#!/bin/sh\nset -eu\n{body}\n")).unwrap();
        fs::set_permissions(&bin, fs::Permissions::from_mode(0o700)).unwrap();
        let (cancel, rx) = watch::channel(false);
        let (send, codes) = mpsc::channel(1);
        let events = Mutex::new(Vec::new());
        let task = login(id, &bin, rx, codes, |stage, url| {
            if stage == "awaiting-code"
                && let Some(code) = code
            {
                send.try_send(code.to_owned()).unwrap();
            }
            if stop && url.is_some() {
                cancel.send(true).unwrap();
            }
            events.lock().unwrap().push((stage, url));
        });
        let result = tokio::time::timeout(Duration::from_secs(5), task).await.expect("login should finish");
        (result, events.into_inner().unwrap())
    }

    const CLAUDE: &str = r#"
if [ "$*" = "auth status --json" ]; then echo '{"loggedIn":true}'; exit 0; fi
[ "$*" = "auth login --claudeai" ]
echo 'Some private diagnostics' >&2
echo 'https://claude.ai/oauth/authorize?code=true&state=demo'
read -r code
[ "$code" = 'example#state' ]
"#;

    #[tokio::test]
    async fn claude_accepts_manual_code_or_browser_callback_and_checks_status() {
        let (res, events) = run("claude", CLAUDE, Some("example#state"), false).await;
        assert_eq!(res, Ok(()));
        assert_eq!(
            events[0],
            ("awaiting-code", Some("https://claude.ai/oauth/authorize?code=true&state=demo".into()))
        );
        let callback = CLAUDE.split_once("read -r").unwrap().0;
        assert_eq!(run("claude", callback, None, false).await.0, Ok(()));
        assert!(
            run("claude", &callback.replace("loggedIn\":true", "loggedIn\":false"), None, false)
                .await
                .0
                .is_err()
        );
    }

    #[tokio::test]
    async fn claude_only_accepts_a_code_once() {
        let script = format!("{CLAUDE}\necho 'https://claude.ai/oauth/authorize?code=true&state=demo'\nread -r code");
        let (res, events) = run("claude", &script, Some("example#state"), false).await;
        assert!(res.is_err());
        assert_eq!(events.iter().filter(|(phase, _)| *phase == "awaiting-code").count(), 1);
    }

    #[tokio::test]
    async fn claude_cancel_while_waiting_does_not_need_a_code() {
        let (res, events) = run("claude", CLAUDE, None, true).await;
        assert!(res.is_err());
        assert_eq!(events[0].0, "awaiting-code");
    }

    const CODEX: &str = r#"
if [ "$*" = "login status" ]; then echo 'Logged in using ChatGPT' >&2; exit 0; fi
[ "$*" = 'app-server' ]
read -r request
case "$request" in *'"method":"initialize"'*) ;; *) exit 1 ;; esac
echo '{"id":1,"result":{}}'
read -r request
case "$request" in *'"method":"initialized"'*) ;; *) exit 1 ;; esac
read -r request
case "$request" in *'"method":"account/login/start"'*) ;; *) exit 1 ;; esac
echo '{"id":2,"result":{"type":"chatgpt","loginId":"demo","authUrl":"https://auth.openai.com/oauth/authorize?state=test"}}'
echo '{"method":"account/login/completed","params":{"loginId":"other","success":false}}'
echo '{"method":"account/login/completed","params":{"loginId":"demo","success":true}}'
"#;

    #[tokio::test]
    async fn codex_waits_for_matching_login_and_rechecks_status() {
        let (res, events) = run("codex", CODEX, None, false).await;
        assert_eq!(res, Ok(()));
        assert_eq!(events[0], ("signing-in", Some("https://auth.openai.com/oauth/authorize?state=test".into())));
        let failed = CODEX.replace("\"success\":true", "\"success\":false,\"error\":\"secret\"");
        assert!(!run("codex", &failed, None, false).await.0.unwrap_err().contains("secret"));
        assert!(
            run("codex", &CODEX.replace("Logged in using ChatGPT", "Not logged in"), None, false)
                .await
                .0
                .is_err()
        );
    }

    #[tokio::test]
    async fn codex_cancellation_notifies_the_pending_login() {
        let marker = tempfile::tempdir().unwrap();
        let file = marker.path().join("cancelled");
        let start = CODEX.split_once(r#"echo '{"method":"account/login/completed""#).unwrap().0;
        let script = format!(
            r#"{start}
read -r request
echo "$request" > '{}'
echo '{{"id":3,"result":{{}}}}'
"#,
            file.display()
        );
        let (res, _) = run("codex", &script, None, true).await;
        assert_eq!(res, Err(CANCELED.into()));
        let request: Value = serde_json::from_slice(&fs::read(file).unwrap()).unwrap();
        assert_eq!(request["method"], "account/login/cancel");
        assert_eq!(request["params"]["loginId"], "demo");
    }

    #[tokio::test]
    async fn never_pass_untrusted_links_or_raw_cli_errors_to_the_client() {
        for host in ["auth.openai.com.invalid", "auth.openai.com@invalid.example", "user:secret@auth.openai.com"] {
            let (res, events) = run("codex", &CODEX.replace("auth.openai.com", host), None, false).await;
            assert!(events.is_empty());
            assert!(!res.unwrap_err().contains(host));
        }
        let (res, events) = run(
            "claude",
            "echo 'https://claude.ai/oauth?access_token=secret'; echo 'secret'; exit 1",
            None,
            false,
        )
        .await;
        assert!(events.is_empty());
        assert!(!res.unwrap_err().contains("secret"));
    }
}
