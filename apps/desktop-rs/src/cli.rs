//! Agent commands, run before anything of the app's: `Lanka --mcp` (its stdio MCP server) and
//! `Lanka --hook <kind> …` / `Lanka --ring …` (its plugin's hooks and ring monitor). The bundled engine runs them
//! (`apps/engine-rs/src/bridge.rs`). No window, webview, lock or Dock icon: on Unix the process becomes the engine (exec);
//! on Windows it waits for it.

use std::path::Path;
use std::process::Command;

use crate::paths;

#[derive(Debug, PartialEq, Eq)]
pub enum Mode {
    Mcp,
    /// `--hook` or `--ring`, with what follows it.
    Cli(String, Vec<String>),
}

pub fn mode_of(args: &[String]) -> Option<Mode> {
    if let Some(at) = args.iter().position(|a| a == "--hook" || a == "--ring") {
        return Some(Mode::Cli(args[at].clone(), args[at + 1..].to_vec()));
    }
    args.iter().any(|a| a == "--mcp").then_some(Mode::Mcp)
}

/// The command for `mode`: the engine's executable with the same arguments and the app's data folder.
pub fn command(mode: &Mode, engine: &Path, data: &Path) -> Command {
    let mut c = Command::new(engine);
    c.env("LANKA_DESKTOP_DATA", data).arg(format!("--lanka-data={}", data.display()));
    match mode {
        Mode::Mcp => {
            c.arg("--mcp");
        }
        Mode::Cli(kind, rest) => {
            c.arg(kind).args(rest);
        }
    }
    c
}

/// Runs a command of Claude Code's and gives its exit code; None: this start is the app.
pub fn run(args: &[String]) -> Option<i32> {
    let mode = mode_of(args)?;
    let data = paths::data_dir(args);
    let mut cmd = command(&mode, &paths::engine_path(), &data);
    // `--mcp --as <cli>`: the engine acts as that CLI's agent
    if let (Mode::Mcp, Some(at)) = (&mode, args.iter().position(|a| a == "--as")) {
        cmd.args(["--as", args.get(at + 1).map_or("", String::as_str)]);
    }
    let name = match &mode {
        Mode::Mcp => "--mcp",
        Mode::Cli(kind, _) => kind.as_str(),
    };
    // A hook that fails says so and lets Claude Code carry on
    let failed = if mode == Mode::Mcp { 1 } else { 0 };
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        let e = cmd.exec();
        eprintln!("Lanka {name}: {e}");
        Some(failed)
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        match cmd.status() {
            Ok(s) => Some(s.code().unwrap_or(failed)),
            Err(e) => {
                eprintln!("Lanka {name}: {e}");
                Some(failed)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(a: &[&str]) -> Vec<String> {
        a.iter().map(|x| x.to_string()).collect()
    }

    #[test]
    fn which_command() {
        assert_eq!(mode_of(&s(&["Lanka"])), None);
        assert_eq!(mode_of(&s(&["Lanka", "--background"])), None);
        assert_eq!(mode_of(&s(&["Lanka", "--mcp"])), Some(Mode::Mcp));
        assert_eq!(
            mode_of(&s(&["Lanka", "--lanka-data=/d", "--hook", "keyword", "/root", "/pd"])),
            Some(Mode::Cli("--hook".into(), s(&["keyword", "/root", "/pd"])))
        );
        assert_eq!(
            mode_of(&s(&["Lanka", "--ring", "/pd", "saved"])),
            Some(Mode::Cli("--ring".into(), s(&["/pd", "saved"])))
        );
    }

    #[test]
    fn the_engine_runs_the_command_with_the_data_folder() {
        let c = command(
            &Mode::Cli("--hook".into(), s(&["keyword", "/r", "/p"])),
            Path::new("/app/lanka-engine"),
            Path::new("/d"),
        );
        assert_eq!(c.get_program(), "/app/lanka-engine");
        let args: Vec<_> = c.get_args().map(|a| a.to_string_lossy().into_owned()).collect();
        assert_eq!(args, s(&["--lanka-data=/d", "--hook", "keyword", "/r", "/p"]));
        let m = command(&Mode::Mcp, Path::new("/app/lanka-engine"), Path::new("/d"));
        let args: Vec<_> = m.get_args().map(|a| a.to_string_lossy().into_owned()).collect();
        assert_eq!(args, s(&["--lanka-data=/d", "--mcp"]));
        let envs: Vec<_> = m
            .get_envs()
            .map(|(k, v)| (k.to_string_lossy().into_owned(), v.map(|v| v.to_string_lossy().into_owned())))
            .collect();
        assert!(!envs.iter().any(|(name, _)| name == "LANKA_APP_EXE"));
        assert!(envs.contains(&("LANKA_DESKTOP_DATA".into(), Some("/d".into()))));
    }
}
