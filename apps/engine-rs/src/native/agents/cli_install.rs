//! Fixed vendor installers for the local setup dialog. Only phase names leave the engine.
use super::ai_clis::Cli;
use super::claude;
use super::runner::{RunJob, end_run};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWriteExt};
use tokio::process::Command;
use tokio::sync::watch::Receiver;

const CANCELLED: &str = "Installation cancelled.";
const SCRIPT_BYTES: usize = 1024 * 1024;
const INSTALL_TIMEOUT: Duration = Duration::from_secs(15 * 60);
const VERSION_TIMEOUT: Duration = Duration::from_secs(30);

/// The bootstrap URL and its terminal equivalent for the setup dialog.
fn recipe(cli: Cli, windows: bool) -> (&'static str, &'static str) {
    macro_rules! script {
        ($prefix:literal, $url:literal, $suffix:literal) => {
            ($url, concat!($prefix, $url, $suffix))
        };
    }
    match (cli, windows) {
        (Cli::Claude, false) => script!("curl -fsSL ", "https://claude.ai/install.sh", " | bash"),
        (Cli::Codex, false) => script!("curl -fsSL ", "https://chatgpt.com/codex/install.sh", " | CODEX_NON_INTERACTIVE=1 sh"),
        (Cli::Claude, true) => script!("irm ", "https://claude.ai/install.ps1", " | iex"),
        (Cli::Codex, true) => script!("$env:CODEX_NON_INTERACTIVE='1'; irm ", "https://chatgpt.com/codex/install.ps1", " | iex"),
    }
}

pub(super) fn command(id: &str) -> Option<&'static str> {
    let cli = Cli::parse(id)?;
    cfg!(any(target_os = "macos", windows, feature = "setup-testing")).then(|| recipe(cli, cfg!(windows)).1)
}

fn vendor_path(cli: Cli, home: &Path, windows: bool, local: Option<&Path>) -> PathBuf {
    if !windows {
        return home.join(".local/bin").join(cli.id());
    }
    match cli {
        Cli::Claude => home.join(".local/bin/claude.exe"),
        Cli::Codex => local.unwrap_or(&home.join("AppData/Local")).join("Programs/OpenAI/Codex/bin/codex.exe"),
    }
}

fn env_path(name: &str) -> Option<PathBuf> {
    std::env::var_os(name).map(PathBuf::from).filter(|p| p.is_absolute())
}

fn home() -> Option<PathBuf> {
    env_path(if cfg!(windows) { "USERPROFILE" } else { "HOME" })
}

fn installed(cli: Cli, home: &Path) -> Option<PathBuf> {
    #[cfg(not(any(test, feature = "setup-testing")))]
    if cli == Cli::Codex
        && let Some(bin) = env_path("CODEX_INSTALL_DIR").map(|bin| bin.join(if cfg!(windows) { "codex.exe" } else { "codex" }))
        && bin.is_file()
    {
        return Some(bin);
    }
    let path = vendor_path(cli, home, cfg!(windows), env_path("LOCALAPPDATA").as_deref());
    path.is_file().then_some(path)
}

pub(super) fn find_installed(id: &str) -> Option<PathBuf> {
    installed(Cli::parse(id)?, &home()?)
}

pub(super) async fn install(id: &str, cancel: Receiver<bool>, report: impl Fn(&'static str) + Send + Sync) -> Result<PathBuf, String> {
    let cli = Cli::parse(id).ok_or("Unknown provider.")?;
    if command(id).is_none() {
        return Err("Automatic installation is available on macOS and Windows.".into());
    }
    let installer = Installer {
        cli,
        home: home().filter(|path| path.is_dir()).ok_or("Couldn’t locate your home folder.")?,
        #[cfg(any(test, feature = "setup-testing"))]
        scripts: env_path("LANKA_TEST_SETUP_DIR").ok_or("No offline test installers are configured.")?,
        limit: INSTALL_TIMEOUT,
    };
    installer.run(cancel, report).await
}

struct Installer {
    cli: Cli,
    home: PathBuf,
    #[cfg(any(test, feature = "setup-testing"))]
    scripts: PathBuf,
    limit: Duration,
}

// A task dropped during shutdown has no chance to await end_run. Windows closes the RunJob handle.
struct Running(tokio::process::Child);

#[cfg(unix)]
impl Drop for Running {
    fn drop(&mut self) {
        if let Some(pid) = self.0.id() {
            unsafe { libc::killpg(pid as i32, libc::SIGKILL) };
        }
    }
}

impl Installer {
    #[cfg(not(any(test, feature = "setup-testing")))]
    fn locate(&self) -> Option<PathBuf> {
        claude::find_cli(self.cli.id())
    }

    #[cfg(any(test, feature = "setup-testing"))]
    fn locate(&self) -> Option<PathBuf> {
        installed(self.cli, &self.home)
    }

    #[cfg(any(test, feature = "setup-testing"))]
    async fn download(&self) -> Result<Vec<u8>, String> {
        let script = self.scripts.join(self.cli.id()).with_extension(if cfg!(windows) { "ps1" } else { "sh" });
        tokio::fs::read(script).await.map_err(|_| "Offline test installer missing.".into())
    }

    #[cfg(not(any(test, feature = "setup-testing")))]
    async fn download(&self) -> Result<Vec<u8>, String> {
        let fail = |_| format!("Couldn’t download the {} installer. Check your connection and try again.", self.cli.name());
        let _ = crate::native::fetch::ring_provider().install_default();
        let mut response = reqwest::Client::builder()
            .https_only(true)
            .timeout(Duration::from_secs(90))
            .connect_timeout(Duration::from_secs(20))
            .redirect(reqwest::redirect::Policy::limited(5))
            .build()
            .map_err(fail)?
            .get(recipe(self.cli, cfg!(windows)).0)
            .send()
            .await
            .map_err(fail)?;
        if response.status() != reqwest::StatusCode::OK {
            return Err(format!(
                "Couldn’t download the {} installer (HTTP {}).",
                self.cli.name(),
                response.status().as_u16()
            ));
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(fail)? {
            if bytes.len() + chunk.len() > SCRIPT_BYTES {
                return Err("The installer download was larger than expected.".into());
            }
            bytes.extend_from_slice(&chunk);
        }
        Ok(bytes)
    }

    fn shell(&self) -> Command {
        let mut cmd = if cfg!(windows) {
            let root = env_path("SystemRoot").unwrap_or_else(|| PathBuf::from(r"C:\Windows"));
            let mut ps = Command::new(root.join("System32/WindowsPowerShell/v1.0/powershell.exe"));
            ps.args([
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                concat!(
                    "$ErrorActionPreference='Stop'; ",
                    "$reader=[IO.StreamReader]::new([Console]::OpenStandardInput(), [Text.Encoding]::UTF8); ",
                    "& ([ScriptBlock]::Create($reader.ReadToEnd()))"
                ),
            ]);
            ps
        } else {
            Command::new(if self.cli == Cli::Claude { "/bin/bash" } else { "/bin/sh" })
        };
        if self.cli == Cli::Codex {
            cmd.env("CODEX_NON_INTERACTIVE", "1");
        }
        cmd
    }

    async fn run(&self, mut cancel: Receiver<bool>, report: impl Fn(&'static str) + Send + Sync) -> Result<PathBuf, String> {
        if *cancel.borrow() {
            return Err(CANCELLED.into());
        }
        let name = self.cli.name();
        if self.locate().is_none() {
            report("downloading");
            let bytes = tokio::select! {
                biased;
                _ = cancel.wait_for(|b| *b) => return Err(CANCELLED.into()),
                bytes = self.download() => bytes?,
            };
            let script = std::str::from_utf8(&bytes).unwrap_or_default().trim_start_matches('\u{feff}').trim_start();
            let html = script.starts_with('<') && !script.starts_with("<#");
            if script.is_empty() || html || script.contains('\0') || bytes.len() > SCRIPT_BYTES {
                return Err(format!("The {name} download was not a valid installer script."));
            }
            report("installing");
            self.execute(self.shell(), Some(script.as_bytes()), &mut cancel, self.limit).await?;
        }
        report("verifying");
        let binary = self
            .locate()
            .ok_or_else(|| format!("The installer finished, but Lanka couldn’t find {name}."))?;
        let mut cmd = Command::new(&binary);
        cmd.arg("--version")
            .env("PATH", claude::claude_path(&binary, std::env::var("PATH").ok().as_deref()));
        self.execute(cmd, None, &mut cancel, VERSION_TIMEOUT).await?;
        Ok(binary)
    }

    async fn execute(&self, mut cmd: Command, script: Option<&[u8]>, cancel: &mut Receiver<bool>, limit: Duration) -> Result<(), String> {
        if *cancel.borrow() {
            return Err(CANCELLED.into());
        }
        let name = self.cli.name();
        let action = if script.is_some() { "installer" } else { "version check" };
        let fail = |_: std::io::Error| format!("Couldn’t run the {name} {action}.");
        let output = || if script.is_some() { Stdio::null() } else { Stdio::piped() };
        claude::hide_secrets(cmd.as_std_mut());
        for key in [
            "BASH_ENV",
            "ENV",
            "OPENAI_API_KEY",
            "ANTHROPIC_API_KEY",
            "ANTHROPIC_AUTH_TOKEN",
            "CLAUDE_CODE_OAUTH_TOKEN",
        ] {
            cmd.env_remove(key);
        }
        cmd.current_dir(&self.home)
            .env("HOME", &self.home)
            .stdin(if script.is_some() { Stdio::piped() } else { Stdio::null() })
            .stdout(output())
            .stderr(output())
            .kill_on_drop(true);
        #[cfg(unix)]
        cmd.process_group(0);
        #[cfg(windows)]
        cmd.creation_flags(0x08000000);
        let mut running = Running(cmd.spawn().map_err(fail)?);
        let child = &mut running.0;
        let job = RunJob::around(child);
        let work = async {
            let version = if let Some(bytes) = script {
                child.stdin.take().expect("piped installer input").write_all(bytes).await.map_err(fail)?;
                None
            } else {
                let (out, err) = tokio::try_join!(
                    read_version(self.cli, child.stdout.take().expect("piped version output")),
                    read_version(self.cli, child.stderr.take().expect("piped version errors"))
                )
                .map_err(fail)?;
                out.or(err)
            };
            let status = child.wait().await.map_err(fail)?;
            if !status.success() {
                return Err(format!("The {name} {action} failed ({status})."));
            }
            if script.is_none() {
                let Some(version) = version else {
                    return Err(format!("Lanka couldn’t verify the {name} version."));
                };
                // Claude's plugin configure --values-stdin is required to hand off the local token.
                if self.cli == Cli::Claude && version < (2, 1, 285) {
                    return Err("Update Claude Code to 2.1.285 or later, then retry setup.".into());
                }
            }
            Ok(())
        };
        let result = tokio::select! {
            biased;
            _ = cancel.wait_for(|b| *b) => Err(CANCELLED.into()),
            _ = tokio::time::sleep(limit) => Err(format!("The {name} {action} took too long and was stopped.")),
            result = work => result,
        };
        if child.id().is_some() {
            end_run(child, &job).await;
        }
        result
    }
}

async fn read_version(cli: Cli, stream: impl AsyncRead + Unpin) -> std::io::Result<Option<(u32, u32, u32)>> {
    let mut bytes = Vec::new();
    stream.take(4096).read_to_end(&mut bytes).await?;
    static VERSION: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| regex::Regex::new(r"([0-9]+)\.([0-9]+)\.([0-9]+)").unwrap());
    Ok(String::from_utf8_lossy(&bytes).lines().find_map(|line| {
        if !line.split(|c: char| !c.is_ascii_alphanumeric()).any(|word| word.eq_ignore_ascii_case(cli.id())) {
            return None;
        }
        let v = VERSION.captures(line)?;
        Some((v[1].parse().ok()?, v[2].parse().ok()?, v[3].parse().ok()?))
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_known_vendor_scripts_and_locations_are_offered() {
        let home = Path::new("person");
        assert_eq!(command("unknown"), None);
        assert!(find_installed("../codex").is_none());
        assert_eq!(vendor_path(Cli::Claude, home, false, None), home.join(".local/bin/claude"));
        assert_eq!(vendor_path(Cli::Codex, home, false, None), home.join(".local/bin/codex"));
        assert_eq!(vendor_path(Cli::Claude, home, true, None), home.join(".local/bin/claude.exe"));
        assert_eq!(
            vendor_path(Cli::Codex, home, true, None),
            home.join("AppData/Local/Programs/OpenAI/Codex/bin/codex.exe")
        );
        let local = Path::new("local");
        assert_eq!(
            vendor_path(Cli::Codex, home, true, Some(local)),
            local.join("Programs/OpenAI/Codex/bin/codex.exe")
        );
        for cli in Cli::ALL {
            for windows in [false, true] {
                let (url, shown) = recipe(cli, windows);
                assert!(url.starts_with("https://"));
                assert!(shown.contains(url));
                assert_eq!(shown.contains("CODEX_NON_INTERACTIVE"), cli == Cli::Codex);
            }
        }
    }

    #[cfg(unix)]
    mod unix {
        use super::*;
        use std::fs;
        use std::sync::Mutex;
        use tokio::sync::watch;

        fn fixture(dir: &Path, script: &str) -> Installer {
            fs::write(dir.join("codex.sh"), script).unwrap();
            Installer {
                cli: Cli::Codex,
                home: dir.to_owned(),
                scripts: dir.to_owned(),
                limit: Duration::from_secs(8),
            }
        }

        const SCRIPT: &str = r#"
set -eu
[ "$CODEX_NON_INTERACTIVE" = 1 ]
[ -z "${LANKA_ENGINE_KEY:-}" ]
mkdir -p .local/bin
cat > .local/bin/codex <<'BIN'
#!/bin/sh
[ "$1" = --version ] || exit 1
echo 'codex-cli 0.122.0' >&2
BIN
chmod +x .local/bin/codex
"#;

        #[tokio::test]
        async fn installs_off_path_then_checks_the_version_without_reinstalling() {
            let dir = tempfile::tempdir().unwrap();
            let installer = fixture(dir.path(), SCRIPT);
            let phases = Mutex::new(Vec::new());
            let (tx, rx) = watch::channel(false);
            let found = installer.run(rx, |step| phases.lock().unwrap().push(step)).await.unwrap();
            assert_eq!(found, dir.path().join(".local/bin/codex"));
            assert_eq!(*phases.lock().unwrap(), ["downloading", "installing", "verifying"]);
            fs::remove_file(dir.path().join("codex.sh")).unwrap();
            assert_eq!(installer.run(tx.subscribe(), |_| {}).await.unwrap(), found);
        }

        #[tokio::test]
        async fn verifies_a_claude_code_version_on_stdout() {
            let dir = tempfile::tempdir().unwrap();
            let script = SCRIPT
                .replace("[ \"$CODEX_NON_INTERACTIVE\" = 1 ]", "")
                .replace("codex-cli 0.122.0' >&2", "2.1.345 (Claude Code)'")
                .replace("codex", "claude");
            fs::write(dir.path().join("claude.sh"), script).unwrap();
            let installer = Installer {
                cli: Cli::Claude,
                ..fixture(dir.path(), "")
            };
            let (_tx, rx) = watch::channel(false);
            assert_eq!(installer.run(rx, |_| {}).await.unwrap(), dir.path().join(".local/bin/claude"));
        }

        #[tokio::test]
        async fn old_claude_needs_an_update_before_sign_in_or_plugin_configuration() {
            let dir = tempfile::tempdir().unwrap();
            let script = SCRIPT
                .replace("[ \"$CODEX_NON_INTERACTIVE\" = 1 ]", "")
                .replace("codex-cli 0.122.0' >&2", "2.1.284 (Claude Code)'")
                .replace("codex", "claude");
            fs::write(dir.path().join("claude.sh"), script).unwrap();
            let installer = Installer {
                cli: Cli::Claude,
                ..fixture(dir.path(), "")
            };
            let (_tx, rx) = watch::channel(false);
            assert!(installer.run(rx, |_| {}).await.unwrap_err().contains("2.1.285"));
        }

        #[tokio::test]
        async fn successful_shell_exit_needs_a_working_cli_and_a_version() {
            for script in [
                "exit 0",
                "echo private-detail >&2; exit 9",
                &SCRIPT.replace("0.122.0", "broken"),
                &SCRIPT.replace("codex-cli", "other-cli"),
                &SCRIPT.replace("echo 'codex-cli", "exit 1; echo 'codex-cli"),
            ] {
                let dir = tempfile::tempdir().unwrap();
                let installer = fixture(dir.path(), script);
                let (_tx, rx) = watch::channel(false);
                let error = installer.run(rx, |_| {}).await.unwrap_err();
                assert!(!error.contains("private-detail"));
            }
        }

        #[tokio::test]
        async fn cancelled_before_start_never_runs_the_script() {
            let dir = tempfile::tempdir().unwrap();
            let installer = fixture(dir.path(), "touch ran");
            let (_tx, rx) = watch::channel(true);
            assert!(installer.run(rx, |_| {}).await.unwrap_err().contains("cancelled"));
            assert!(!dir.path().join("ran").exists());
        }

        #[tokio::test]
        async fn cancellation_timeout_and_shutdown_stop_the_child_tree() {
            for mode in ["cancelled", "too long", "shutdown"] {
                let dir = tempfile::tempdir().unwrap();
                let mut installer = fixture(
                    dir.path(),
                    r#"
(trap '' TERM; touch started; while [ -e started ] && [ ! -e release ]; do sleep 0.02; done; touch orphan) &
wait
"#,
                );
                installer.limit = Duration::from_secs(1);
                let (tx, rx) = watch::channel(false);
                let run = tokio::spawn(async move { installer.run(rx, |_| {}).await });
                tokio::time::timeout(Duration::from_secs(2), async {
                    while !dir.path().join("started").exists() {
                        tokio::time::sleep(Duration::from_millis(10)).await;
                    }
                })
                .await
                .unwrap();
                if mode == "shutdown" {
                    run.abort();
                    assert!(run.await.unwrap_err().is_cancelled());
                } else {
                    if mode == "cancelled" {
                        tx.send(true).unwrap();
                    }
                    let message = run.await.unwrap().unwrap_err();
                    assert!(message.contains(mode), "{message}");
                }
                fs::write(dir.path().join("release"), "").unwrap();
                tokio::time::sleep(Duration::from_millis(150)).await;
                assert!(!dir.path().join("orphan").exists(), "{mode}");
            }
        }

        #[tokio::test]
        async fn rejects_invalid_downloads_before_starting_a_shell() {
            for script in ["", "<html>Sign in</html>\ntouch ran", "touch ran\n\0", &"x".repeat(SCRIPT_BYTES + 1)] {
                let dir = tempfile::tempdir().unwrap();
                let installer = fixture(dir.path(), script);
                let (_tx, rx) = watch::channel(false);
                let message = installer.run(rx, |_| {}).await.unwrap_err();
                assert!(message.contains("valid installer"));
                assert!(!dir.path().join("ran").exists());
            }
        }
    }
}
