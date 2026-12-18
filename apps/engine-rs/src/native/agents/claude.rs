//! Claude Code on this computer (`agents/claude-local.ts`, `routes/claude-plugin.ts`'s local routes), for the desktop app: find
//! it (`find_claude`), which Lanka its plugin comes from, the model and effort of the runs
//! Lanka starts, a listening session in a terminal window, Claude Desktop, and where each project's code is here.
//! Connect is `plugin.rs`; Implement… (`claude_implement`) starts a session on an item from the brief `git/implement.rs` writes.

use crate::edge::from_this_machine;
use crate::native::Engine;
use crate::native::body::{self, reply};
use crate::native::comments::routes::{S, check};
use crate::native::git::write::WriteError;
use axum::body::Body;
use axum::extract::{ConnectInfo, Path, Request, State};
use axum::http::{HeaderMap, Response};
use serde_json::{Value, json};
use std::net::SocketAddr;
use std::path::{Path as FsPath, PathBuf};
use std::sync::Arc;

pub const PLUGIN_NAME: &str = "lanka";
pub const NO_CLAUDE: &str = "Claude Code isn’t installed on this computer. Install it (claude.com/claude-code), then connect again.";
/// core `AI_MODELS`, `AGENT_EFFORTS`, `DEFAULT_THINKING`, `MODEL_ID`, `LISTEN_WORDS`. A blank model or effort is the CLI's own default.
const EFFORTS: [&str; 6] = ["", "low", "medium", "high", "xhigh", "max"];
const CODEX_EFFORTS: [&str; 5] = ["", "low", "medium", "high", "xhigh"];
pub const LISTEN_WORDS: &str = "lanka listen";

/// Installers' own places for Claude Code, beside the home folder's.
const FIXED_DIRS: [&str; 2] = ["/opt/homebrew/bin", "/usr/local/bin"];

/// Where Claude Code is: an app started from the Dock gets a short PATH, so its usual places too.
pub fn find_claude_in(path_env: Option<&str>, home: &FsPath, fixed: &[&str], appdata: Option<&str>) -> Option<PathBuf> {
    find_cli_in("claude", path_env, home, fixed, appdata)
}

/// The same search for any of the subscription CLIs (`claude`, `codex`).
pub fn find_cli_in(stem: &str, path_env: Option<&str>, home: &FsPath, fixed: &[&str], appdata: Option<&str>) -> Option<PathBuf> {
    let win = cfg!(windows);
    let names: Vec<String> = if win {
        vec![format!("{stem}.exe"), format!("{stem}.cmd")]
    } else {
        vec![stem.to_string()]
    };
    let mut dirs: Vec<PathBuf> = path_env.map(|p| std::env::split_paths(p).collect()).unwrap_or_default();
    dirs.extend([home.join(".local/bin"), home.join(".claude/local"), home.join(".npm-global/bin")]);
    dirs.extend(fixed.iter().map(PathBuf::from));
    if win && let Some(a) = appdata {
        dirs.push(PathBuf::from(a).join("npm"));
    }
    #[cfg(target_os = "macos")]
    if stem == "codex" {
        for apps in [home.join("Applications"), PathBuf::from("/Applications")] {
            for bundle in ["ChatGPT.app", "Codex.app"] {
                let resources = apps.join(bundle).join("Contents/Resources");
                dirs.push(resources.join("codex-cli/CodexCLI.app/Contents/MacOS"));
                dirs.push(resources);
            }
        }
    }
    dirs.into_iter()
        .filter(|d| !d.as_os_str().is_empty())
        .flat_map(|d| names.iter().map(move |n| d.join(n)).collect::<Vec<_>>())
        .find(|p| p.is_file())
}

pub fn find_claude() -> Option<PathBuf> {
    find_cli("claude")
}

pub fn find_cli(stem: &str) -> Option<PathBuf> {
    #[cfg(feature = "setup-testing")]
    if std::env::var_os("LANKA_TEST_SETUP_DIR").is_some() {
        return super::cli_install::find_installed(stem);
    }
    find_cli_in(
        stem,
        std::env::var("PATH").ok().as_deref(),
        &super::code_folders::home_dir(),
        &FIXED_DIRS,
        std::env::var("APPDATA").ok().as_deref(),
    )
    .or_else(|| super::cli_install::find_installed(stem))
}

/// A PATH on which an npm-installed `claude` (a Node script) finds Node: its own folder first (Homebrew and nvm keep `node`
/// beside it). The engine has no Node of its own.
pub fn claude_path(claude: &FsPath, base: Option<&str>) -> String {
    let mut parts: Vec<PathBuf> = claude.parent().map(|p| vec![p.to_path_buf()]).unwrap_or_default();
    if let Some(b) = base.filter(|b| !b.is_empty()) {
        parts.extend(std::env::split_paths(b));
    }
    std::env::join_paths(parts).map(|p| p.to_string_lossy().into_owned()).unwrap_or_default()
}

/// A model id as core `MODEL_ID` has it, or blank (the CLI's own default).
pub fn valid_model(m: &str) -> bool {
    m.is_empty()
        || (m.len() <= 100 && m.starts_with(|c: char| c.is_ascii_alphanumeric()) && m.chars().all(|c| c.is_ascii_alphanumeric() || "._:/@-".contains(c)))
}

/// `--model <id>` for any of the CLIs; nothing for the default.
pub fn model_flags(model: &str) -> Vec<String> {
    if model.is_empty() { vec![] } else { vec!["--model".into(), model.into()] }
}

/// Claude Code's flags for how hard it thinks: nothing for a blank model or effort.
pub fn thinking_flags(model: &str, effort: &str) -> Vec<String> {
    let mut flags = model_flags(model);
    if !effort.is_empty() {
        flags.extend(["--effort".into(), effort.into()]);
    }
    flags
}

/// The other Lanka Claude Code's plugin comes from, by its settings: a team's address or a local folder, when it isn't `here`.
pub fn claude_elsewhere(config_dir: &FsPath, here: &FsPath) -> Option<String> {
    let text = std::fs::read_to_string(config_dir.join("settings.json")).ok()?;
    let v: Value = serde_json::from_str(&text).ok()?;
    let source = v.get("extraKnownMarketplaces")?.get(PLUGIN_NAME)?.get("source")?;
    let (path, url) = (source.get("path").and_then(Value::as_str), source.get("url").and_then(Value::as_str));
    if (path.is_none() && url.is_none()) || path == Some(&*here.to_string_lossy()) || url == Some(&*here.to_string_lossy()) {
        return None;
    }
    match url {
        Some(u) => Some(crate::config::origin_of(u)),
        None => path.map(str::to_string),
    }
}

/// Claude Desktop: where the app is on a Mac, its link handler on Windows.
pub fn has_claude_desktop() -> bool {
    let home = super::code_folders::home_dir();
    if cfg!(target_os = "macos") {
        return FsPath::new("/Applications/Claude.app").exists() || home.join("Applications/Claude.app").exists();
    }
    if cfg!(windows) {
        return ["HKCU", "HKLM"].iter().any(|hive| {
            std::process::Command::new("reg")
                .args(["query", &format!("{hive}\\Software\\Classes\\claude")])
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .status()
                .is_ok_and(|s| s.success())
        });
    }
    false
}

fn url_encode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// Claude Desktop's Code tab with the first prompt filled in.
pub fn claude_desktop_link(dir: &str) -> String {
    format!("claude://code/new?q={}&folder={}", url_encode("/lanka:listen"), url_encode(dir))
}

pub fn open_claude_desktop(dir: &FsPath) {
    let _ = std::fs::create_dir_all(dir);
    let link = claude_desktop_link(&dir.to_string_lossy());
    if cfg!(target_os = "macos") {
        let _ = std::process::Command::new("open")
            .arg(&link)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn();
    } else if cfg!(windows) {
        let _ = std::process::Command::new("rundll32").args(["url.dll,FileProtocolHandler", &link]).spawn();
    }
}

#[cfg(any(test, target_os = "macos"))]
fn sh(s: &str) -> String {
    format!("'{}'", s.replace('\'', "'\\''"))
}

pub(super) fn hide_secrets(command: &mut std::process::Command) {
    for key in ["LANKA_ENGINE_KEY", "LANKA_AUTH_SECRET", "BETTER_AUTH_SECRET"] {
        command.env_remove(key);
    }
}

// cmd /s strips the outer quotes. Keep the executable path out of the command text.
#[cfg(any(test, windows))]
fn cmd_line(flags: &[String], first: &str) -> std::io::Result<String> {
    let mut line = String::from(r#"""%LANKA_CLI_BIN%""#);
    for arg in flags.iter().map(String::as_str).chain([first]) {
        if arg.contains(['"', '%', '\r', '\n']) {
            return Err(std::io::ErrorKind::InvalidInput.into());
        }
        line.push_str(&format!(" \"{arg}\""));
    }
    line.push('"');
    Ok(line)
}

pub(super) fn open_cli_terminal(cli: &FsPath, dir: &FsPath, flags: &[String], first: &str) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    if let Some(file) = std::env::var_os("LANKA_TEST_TERMINAL") {
        use std::io::Write;
        let mut f = std::fs::OpenOptions::new().create(true).append(true).open(file)?;
        let args = flags.iter().map(String::as_str).chain([first]).collect::<Vec<_>>().join(" ");
        return writeln!(f, "{}\n{} {args}", dir.display(), cli.display());
    }
    #[cfg(target_os = "macos")]
    {
        let flags: String = flags.iter().map(|f| format!("{} ", sh(f))).collect();
        let command = format!("cd {} && {} {}{}", sh(&dir.to_string_lossy()), sh(&cli.to_string_lossy()), flags, sh(first));
        let script = format!(
            "tell application \"Terminal\"\n  activate\n  do script \"{}\"\nend tell",
            command.replace('\\', "\\\\").replace('"', "\\\"")
        );
        let mut launcher = std::process::Command::new("/usr/bin/osascript");
        hide_secrets(&mut launcher);
        if !launcher.args(["-e", &script]).output()?.status.success() {
            return Err(std::io::Error::other("Terminal could not start the command"));
        }
        Ok(())
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NEW_CONSOLE: u32 = 0x10;
        let mut launcher = std::process::Command::new("cmd.exe");
        hide_secrets(&mut launcher);
        launcher
            .creation_flags(CREATE_NEW_CONSOLE)
            .current_dir(dir)
            .env("LANKA_CLI_BIN", cli)
            .args(["/d", "/v:off", "/s", "/k"])
            .raw_arg(cmd_line(flags, first)?)
            .spawn()?;
        Ok(())
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    Err(std::io::ErrorKind::Unsupported.into())
}

const IMPLEMENT_KEEP: std::time::Duration = std::time::Duration::from_secs(7 * 86_400);

/// Puts an Implement… prompt beside the session that reads it, private to you, and clears out week-old ones. Its file name.
pub fn write_implement_file(dir: &FsPath, prompt: &str) -> std::io::Result<String> {
    use std::io::Write;
    std::fs::create_dir_all(dir)?;
    let now = std::time::SystemTime::now();
    for entry in std::fs::read_dir(dir)?.flatten() {
        let old = entry
            .metadata()
            .and_then(|m| m.modified())
            .is_ok_and(|t| now.duration_since(t).is_ok_and(|age| age > IMPLEMENT_KEEP));
        if old && entry.file_name().to_string_lossy().starts_with("implement-") {
            let _ = std::fs::remove_file(entry.path());
        }
    }
    let mut b = [0u8; 4];
    getrandom::fill(&mut b).map_err(|e| std::io::Error::other(e.to_string()))?;
    let name = format!("implement-{}.md", b.iter().map(|x| format!("{x:02x}")).collect::<String>());
    let mut open = std::fs::OpenOptions::new();
    open.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut open, 0o600);
    open.open(dir.join(&name))?.write_all(prompt.as_bytes())?;
    Ok(name)
}

/// What an Implement… session is told first: its prompt is in that file.
pub fn implement_first_line(file: &str) -> String {
    format!("Implement the Lanka item described in {file}, in this folder: read that file and follow it.")
}

/// core `readThinking`: a stored or sent choice, read forgivingly.
pub fn read_thinking(v: &Value) -> Option<(String, String)> {
    if let Some(s) = v.as_str() {
        return match s {
            "normal" => Some(("claude-opus-5-5".into(), "medium".into())),
            "demanding" => Some(("claude-opus-5-5".into(), "xhigh".into())),
            _ => None,
        };
    }
    let (m, e) = (v.get("model")?.as_str()?, v.get("effort")?.as_str()?);
    (valid_model(m) && EFFORTS.contains(&e)).then(|| (m.to_string(), e.to_string()))
}

/// Codex model in a stored choice (`models.<cli>`); blank when none or not a model id.
pub fn cli_model_of(v: &Value, cli: &str) -> String {
    v["models"][cli].as_str().filter(|m| valid_model(m)).unwrap_or("").to_string()
}

impl Engine {
    pub fn claude_find(&self) -> Option<PathBuf> {
        find_claude()
    }

    /// Claude Code's settings folder (`CLAUDE_CONFIG_DIR`, else ~/.claude).
    pub fn claude_config_dir(&self) -> PathBuf {
        std::env::var_os("CLAUDE_CONFIG_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|| super::code_folders::home_dir().join(".claude"))
    }

    /// The plugin folder Connect writes, and the agent's own folder.
    pub fn claude_folder(&self) -> PathBuf {
        self.config.data.join("claude-plugin")
    }

    pub fn claude_agent_dir(&self) -> PathBuf {
        self.config.data.join("agent")
    }

    /// The model and effort of Lanka's own runs.
    pub fn agent_thinking(&self) -> (String, String) {
        self.stored_thinking().as_ref().and_then(read_thinking).unwrap_or_default()
    }

    pub fn codex_thinking(&self) -> (String, String) {
        let pref = self.stored_thinking().unwrap_or_default();
        let effort = pref["efforts"]["codex"].as_str().filter(|e| CODEX_EFFORTS.contains(e)).unwrap_or("");
        (cli_model_of(&pref, "codex"), effort.to_string())
    }

    fn stored_thinking(&self) -> Option<Value> {
        self.me_doc_do(|d| {
            use yrs::{Any, Map, Out, Transact};
            let prefs = d.get_or_insert_map("prefs");
            let txn = d.transact();
            match prefs.get(&txn, "thinking") {
                Some(Out::Any(a @ (Any::Map(_) | Any::String(_)))) => Some(crate::native::canvas::doc::value_of(&a)),
                _ => None,
            }
        })
    }

    fn set_agent_thinking(&self, thinking: &Value) {
        use crate::native::canvas::doc::any_of;
        use yrs::{Map, Transact};
        self.me_doc_do(|d| {
            let prefs = d.get_or_insert_map("prefs");
            let mut txn = d.transact_mut_with(super::ORIGIN_ME);
            prefs.insert(&mut txn, "thinking", any_of(thinking));
        });
    }

    /// This computer's Claude Code is on this Lanka, not moved to a team's.
    pub fn claude_here(&self) -> bool {
        claude_elsewhere(&self.claude_config_dir(), &self.claude_folder()).is_none()
    }

    /// Implement… here: the item's whole prompt (`git_implement`) in a private file in the agent's folder; the session's first line.
    pub fn claude_implement(&self, canvas: &str, node: &str, shape: &str, words: Option<&str>, base: &str) -> Result<String, WriteError> {
        let brief = self.git_implement(canvas, node, shape, words, base)?;
        let file = write_implement_file(&self.claude_agent_dir(), brief["prompt"].as_str().unwrap_or(""))
            .map_err(|e| WriteError(format!("Lanka couldn’t write the session’s prompt: {e}"), 500))?;
        Ok(implement_first_line(&file))
    }
}

type Shared = State<Arc<Engine>>;

pub(super) fn error(status: u16, m: impl Into<String>) -> Response<Body> {
    reply(status, &json!({ "error": m.into() }))
}

pub(super) fn not_here() -> Response<Body> {
    error(404, "Not found")
}

pub(super) async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> T {
    tokio::task::spawn_blocking(f).await.expect("a blocking task")
}

/// The solo app: this request may act on this computer (from this machine).
pub(crate) fn allowed(peer: SocketAddr, headers: &HeaderMap) -> bool {
    from_this_machine(peer, headers)
}

pub async fn setup(State(e): Shared, req: Request) -> Response<Body> {
    let public = crate::native::settings::get(&e.db.lock().expect("db"), &e.config)["publicUrl"]
        .as_str()
        .filter(|u| !u.is_empty())
        .map(str::to_string);
    let base = public.unwrap_or_else(|| format!("http://{}", req.headers().get("host").and_then(|h| h.to_str().ok()).unwrap_or("")));
    reply(200, &json!({ "mcp": format!("{base}/mcp") }))
}

pub async fn info(State(e): Shared, ConnectInfo(peer): ConnectInfo<SocketAddr>, req: Request) -> Response<Body> {
    if !allowed(peer, req.headers()) {
        return not_here();
    }
    blocking(move || {
        let claude = e.claude_find();
        let elsewhere = claude_elsewhere(&e.claude_config_dir(), &e.claude_folder());
        let (model, effort) = e.agent_thinking();
        let mut thinking = json!({ "model": model, "effort": effort });
        let (codex, reasoning) = e.codex_thinking();
        if !codex.is_empty() {
            thinking["models"] = json!({ "codex": codex });
        }
        if !reasoning.is_empty() {
            thinking["efforts"] = json!({ "codex": reasoning });
        }
        let connected = elsewhere.is_none()
            && crate::native::tokens::list(&e.db.lock().expect("db"), &e.person_id())
                .iter()
                .any(|t| t["local"] == json!(true));
        let mut v = json!({
            "claudeDesktop": has_claude_desktop(),
            "thinking": thinking,
            "claude": claude.map(|c| json!({ "path": c.to_string_lossy() })).unwrap_or(Value::Null),
            "connected": connected,
        });
        if let Some(x) = elsewhere {
            v["elsewhere"] = json!(x);
        }
        reply(200, &v)
    })
    .await
}

/// The plugin from a local folder, a token for the person (an older one from here goes), Claude Code's settings.
pub async fn connect(State(e): Shared, ConnectInfo(peer): ConnectInfo<SocketAddr>, req: Request) -> Response<Body> {
    if !allowed(peer, req.headers()) {
        return not_here();
    }
    blocking(move || match e.claude_connect() {
        Ok(steps) => reply(200, &json!({ "steps": steps })),
        Err((status, m)) => error(status, m),
    })
    .await
}

/// Open in Claude Desktop: the first prompt filled in, for you to send.
pub async fn desktop(State(e): Shared, ConnectInfo(peer): ConnectInfo<SocketAddr>, req: Request) -> Response<Body> {
    if !allowed(peer, req.headers()) {
        return not_here();
    }
    blocking(move || {
        open_claude_desktop(&e.claude_agent_dir());
        reply(200, &json!({ "ok": true }))
    })
    .await
}

/// Implement…: a new session on an item, in a terminal, with its prompt in a file beside it.
pub async fn implement(State(e): Shared, ConnectInfo(peer): ConnectInfo<SocketAddr>, req: Request) -> Response<Body> {
    if !allowed(peer, req.headers()) {
        return not_here();
    }
    let (parts, b) = req.into_parts();
    let schema = S::Obj(
        vec![
            ("canvasId", S::Str(1, 80)),
            ("node", S::Str(1, 80)),
            ("shape", S::Str(3, 90)),
            ("words", S::Str(0, 8000)),
        ],
        &["canvasId", "node"],
    );
    let v = match body::parse(&parts.headers, b).await.map(|v| check(&v, &schema, "body")) {
        Ok(Ok(v)) => v,
        Ok(Err(f)) | Err(f) => return f.reply(),
    };
    let base = crate::native::tracking::routes::base_of(&e, &parts.headers);
    blocking(move || {
        let Some(claude) = e.claude_find() else {
            return error(409, "Claude Code isn’t installed on this computer.");
        };
        let s = |k: &str| v[k].as_str().unwrap_or("");
        match e.claude_implement(s("canvasId"), s("node"), s("shape"), v["words"].as_str(), &base) {
            Ok(first) => {
                let (m, f) = e.agent_thinking();
                match open_cli_terminal(&claude, &e.claude_agent_dir(), &thinking_flags(&m, &f), &first) {
                    Ok(()) => reply(200, &json!({ "ok": true })),
                    Err(_) => error(409, "Couldn’t open a terminal for Claude Code."),
                }
            }
            Err(WriteError(m, status)) => error(status, m),
        }
    })
    .await
}

/// The model and effort of the runs Lanka starts, from the next one (a session already open keeps its own).
pub async fn thinking(State(e): Shared, ConnectInfo(peer): ConnectInfo<SocketAddr>, req: Request) -> Response<Body> {
    if !allowed(peer, req.headers()) {
        return not_here();
    }
    let (parts, b) = req.into_parts();
    let schema = S::Obj(
        vec![(
            "thinking",
            S::Obj(
                vec![
                    ("model", S::Str(0, 100)),
                    ("effort", S::OneOf(&EFFORTS)),
                    ("models", S::Obj(vec![("codex", S::Str(0, 100))], &[])),
                    ("efforts", S::Obj(vec![("codex", S::OneOf(&CODEX_EFFORTS))], &[])),
                ],
                &["model", "effort"],
            ),
        )],
        &["thinking"],
    );
    let v = match body::parse(&parts.headers, b).await.map(|v| check(&v, &schema, "body")) {
        Ok(Ok(v)) => v,
        Ok(Err(f)) | Err(f) => return f.reply(),
    };
    let t = v["thinking"].clone();
    if !valid_model(t["model"].as_str().unwrap_or("")) || !valid_model(t["models"]["codex"].as_str().unwrap_or("")) {
        return error(400, "That isn’t a model id: use letters, digits and . _ : / @ - only.");
    }
    blocking(move || {
        let mut stored = json!({ "model": t["model"], "effort": t["effort"] });
        if let Some(model) = t["models"]["codex"].as_str().filter(|m| !m.is_empty()) {
            stored["models"] = json!({ "codex": model });
        }
        if let Some(effort) = t["efforts"]["codex"].as_str().filter(|e| !e.is_empty()) {
            stored["efforts"] = json!({ "codex": effort });
        }
        e.set_agent_thinking(&stored);
        reply(200, &json!({ "thinking": stored }))
    })
    .await
}

fn folder_error(e: super::code_folders::FolderError) -> Response<Body> {
    error(e.0, e.1)
}

/// Where each project's code is on this computer: agents work there instead of searching it.
pub async fn folders(State(e): Shared, ConnectInfo(peer): ConnectInfo<SocketAddr>, req: Request) -> Response<Body> {
    if !allowed(peer, req.headers()) {
        return not_here();
    }
    reply(200, &json!({ "folders": blocking(move || e.code_folders_of()).await }))
}

pub async fn folder_set(State(e): Shared, ConnectInfo(peer): ConnectInfo<SocketAddr>, Path(project): Path<String>, req: Request) -> Response<Body> {
    if !allowed(peer, req.headers()) {
        return not_here();
    }
    let (parts, b) = req.into_parts();
    let schema = S::Obj(vec![("folder", S::Str(1, 1000))], &["folder"]);
    let v = match body::parse(&parts.headers, b).await.map(|v| check(&v, &schema, "body")) {
        Ok(Ok(v)) => v,
        Ok(Err(f)) | Err(f) => return f.reply(),
    };
    blocking(move || match e.code_folder_set(&project, v["folder"].as_str()) {
        Ok(r) => reply(200, &r),
        Err(err) => folder_error(err),
    })
    .await
}

pub async fn folder_clear(State(e): Shared, ConnectInfo(peer): ConnectInfo<SocketAddr>, Path(project): Path<String>, req: Request) -> Response<Body> {
    if !allowed(peer, req.headers()) {
        return not_here();
    }
    blocking(move || match e.code_folder_set(&project, None) {
        Ok(r) => reply(200, &r),
        Err(err) => folder_error(err),
    })
    .await
}

pub fn routes(router: axum::Router<Arc<Engine>>) -> axum::Router<Arc<Engine>> {
    use axum::routing::{get, post, put};
    router
        .route("/api/claude/setup", get(setup))
        .route("/api/claude/local", get(info))
        .route("/api/claude/local/connect", post(connect))
        .route("/api/claude/local/desktop", post(desktop))
        .route("/api/claude/local/thinking", put(thinking))
        .route("/api/claude/local/implement", post(implement))
        .route("/api/claude/local/folders", get(folders))
        .route("/api/claude/local/folders/{project}", put(folder_set).delete(folder_clear))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn terminal_quotes_paths_and_fixed_arguments() {
        assert_eq!(sh("O'Brien & Sons"), r#"'O'\''Brien & Sons'"#);
        assert_eq!(
            cmd_line(&["install".into(), "-g".into()], "@openai/codex").unwrap(),
            r#"""%LANKA_CLI_BIN%" "install" "-g" "@openai/codex"""#
        );
        assert_eq!(cmd_line(&[], "login").unwrap(), r#"""%LANKA_CLI_BIN%" "login"""#);
        for invalid in ["%PATH%", "arg\"extra", "line\nbreak", "line\rbreak"] {
            assert!(cmd_line(&[], invalid).is_err());
        }
    }

    #[test]
    fn the_default_passes_nothing() {
        assert!(thinking_flags("", "").is_empty());
        assert_eq!(thinking_flags("o3", ""), ["--model", "o3"]);
        assert_eq!(thinking_flags("", "high"), ["--effort", "high"]);
        assert_eq!(thinking_flags("opus", "max"), ["--model", "opus", "--effort", "max"]);
        assert!(model_flags("").is_empty());
    }

    #[test]
    fn any_model_id_but_nothing_odd() {
        for ok in ["", "claude-opus-5-5", "my:model/1@x", "o3"] {
            assert!(valid_model(ok), "{ok}");
        }
        for bad in ["a b", "-x", "x;rm", "a\"b", &"a".repeat(101)] {
            assert!(!valid_model(bad), "{bad}");
        }
    }

    #[test]
    fn an_implement_prompt_goes_in_a_private_file_and_old_ones_go() {
        let dir = tempfile::tempdir().unwrap();
        let old = dir.path().join("implement-00000000.md");
        std::fs::write(&old, "old").unwrap();
        let week = std::time::SystemTime::now() - std::time::Duration::from_secs(8 * 86_400);
        std::fs::File::options().write(true).open(&old).unwrap().set_modified(week).unwrap();
        let other = dir.path().join("notes.md");
        std::fs::write(&other, "mine").unwrap();
        std::fs::File::options().write(true).open(&other).unwrap().set_modified(week).unwrap();

        let name = write_implement_file(dir.path(), "# Implement").unwrap();
        assert!(regex::Regex::new(r"^implement-[0-9a-f]{8}\.md$").unwrap().is_match(&name), "{name}");
        let file = dir.path().join(&name);
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "# Implement");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o600);
        }
        assert!(!old.exists() && other.exists());
        assert_ne!(write_implement_file(dir.path(), "again").unwrap(), name);
        assert_eq!(
            implement_first_line(&name),
            format!("Implement the Lanka item described in {name}, in this folder: read that file and follow it.")
        );
    }

    #[test]
    fn reads_a_stored_choice() {
        assert_eq!(read_thinking(&json!({ "model": "", "effort": "" })), Some((String::new(), String::new())));
        assert_eq!(
            read_thinking(&json!({ "model": "my-model", "effort": "low" })),
            Some(("my-model".into(), "low".into()))
        );
        assert_eq!(read_thinking(&json!({ "model": "a b", "effort": "low" })), None);
        assert_eq!(read_thinking(&json!({ "model": "opus", "effort": "huge" })), None);
        assert_eq!(read_thinking(&json!("demanding")), Some(("claude-opus-5-5".into(), "xhigh".into())));
        let v = json!({ "model": "", "effort": "", "models": { "codex": "gpt-5", "other": "bad one" } });
        assert_eq!(cli_model_of(&v, "codex"), "gpt-5");
        assert_eq!(cli_model_of(&v, "other"), "");
    }
}
