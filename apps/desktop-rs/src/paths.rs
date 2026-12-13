//! Where the app's things are: its data folder, the engine
//! (`lanka-engine`) and the resources it serves (the web app, the icon packs).

use std::env;
use std::path::{Path, PathBuf};

pub const APP_ID: &str = "io.github.ylitalojuha.lanka";
/// A dev build (`LANKA_DEV_BUILD=1 node scripts/desktop-rs.ts build`): Lanka Dev, with its own data folder, no keychain,
/// no `lanka:` links and no updates, so a fresh build never touches the Lanka you use.
pub const DEV_BUILD: bool = match option_env!("LANKA_DEV_BUILD") {
    Some(v) => v.len() == 1 && v.as_bytes()[0] == b'1',
    None => false,
};
const DATA_NAME: &str = if DEV_BUILD { "io.github.ylitalojuha.lanka.dev" } else { APP_ID };
const DATA_FLAG: &str = "--lanka-data=";

/// `--lanka-data=<folder>`, else `LANKA_DESKTOP_DATA`, else the system's place for app data (Windows: the local folder,
/// since a roaming profile would copy the database around).
pub fn data_dir(args: &[String]) -> PathBuf {
    if let Some(d) = args.iter().find_map(|a| a.strip_prefix(DATA_FLAG)).filter(|d| !d.is_empty()) {
        return PathBuf::from(d);
    }
    data_dir_from(|k| env::var(k).ok().filter(|v| !v.is_empty()), cfg!(windows), cfg!(target_os = "macos"))
}

fn data_dir_from(var: impl Fn(&str) -> Option<String>, windows: bool, mac: bool) -> PathBuf {
    if let Some(d) = var("LANKA_DESKTOP_DATA") {
        return PathBuf::from(d);
    }
    let home = || PathBuf::from(var(if windows { "USERPROFILE" } else { "HOME" }).unwrap_or_default());
    let base = if windows {
        var("LOCALAPPDATA").map(PathBuf::from).unwrap_or_else(|| home().join("AppData").join("Local"))
    } else if mac {
        home().join("Library").join("Application Support")
    } else {
        var("XDG_CONFIG_HOME").map(PathBuf::from).unwrap_or_else(|| home().join(".config"))
    };
    base.join(DATA_NAME)
}

fn exe_dir() -> Option<PathBuf> {
    env::current_exe().ok()?.canonicalize().ok()?.parent().map(Path::to_path_buf)
}

/// The bundled engine, `lanka-engine` (Tauri's `externalBin`): `LANKA_DESKTOP_ENGINE`, else beside the executable (also where
/// `cargo build -p lanka-engine` leaves it in a development build), else this checkout's staged `binaries/` copy.
pub fn engine_path() -> PathBuf {
    if let Some(n) = env::var_os("LANKA_DESKTOP_ENGINE").filter(|n| !n.is_empty()) {
        return PathBuf::from(n);
    }
    let ext = if cfg!(windows) { ".exe" } else { "" };
    let beside = exe_dir().unwrap_or_default().join(format!("lanka-engine{ext}"));
    if beside.is_file() || !cfg!(debug_assertions) {
        return beside;
    }
    let triple = env!("LANKA_TARGET_TRIPLE");
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("binaries")
        .join(format!("lanka-engine-{triple}{ext}"))
}

/// A resource of the bundle (`tauri.bundle.conf.json`): in the app's resources (`Contents/Resources` on a Mac, beside the
/// executable elsewhere), else the staged `resources/` of this checkout; None leaves the engine to its own defaults (this
/// checkout's web app and `node_modules`).
fn resource(name: &str, marker: &str) -> Option<PathBuf> {
    let exe = exe_dir().unwrap_or_default();
    let mut places = vec![exe.join("../Resources").join(name), exe.join(name)];
    if cfg!(debug_assertions) {
        places.push(Path::new(env!("CARGO_MANIFEST_DIR")).join("resources").join(name));
    }
    places.into_iter().find(|p| p.join(marker).is_file())
}

/// The web app the engine serves (`LANKA_WEB_DIST`).
pub fn web_dist() -> Option<PathBuf> {
    resource("web", "index.html")
}

/// The icon packs, `<prefix>/icons.json` each (`LANKA_ICON_PACKS`).
pub fn icon_packs() -> Option<PathBuf> {
    resource("icon-packs", "mdi/icons.json")
}

/// Whether this start runs from an installed bundle (it can update itself) rather than a development build.
pub fn installed() -> bool {
    let Ok(exe) = env::current_exe() else { return false };
    let text = exe.to_string_lossy();
    if cfg!(target_os = "macos") {
        text.contains(".app/Contents/MacOS/")
    } else if cfg!(windows) {
        exe.parent().is_some_and(|d| d.join("uninstall.exe").is_file())
    } else {
        env::var_os("APPIMAGE").is_some()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn vars(pairs: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> {
        let map: HashMap<String, String> = pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
        move |k| map.get(k).cloned()
    }

    #[test]
    fn the_data_folder_per_platform() {
        assert_eq!(
            data_dir_from(vars(&[("HOME", "/Users/maya")]), false, true),
            PathBuf::from("/Users/maya/Library/Application Support/io.github.ylitalojuha.lanka")
        );
        assert_eq!(
            data_dir_from(vars(&[("LOCALAPPDATA", r"C:\Users\maya\AppData\Local")]), true, false),
            PathBuf::from(r"C:\Users\maya\AppData\Local").join(APP_ID)
        );
        assert_eq!(
            data_dir_from(vars(&[("HOME", "/home/maya")]), false, false),
            PathBuf::from("/home/maya/.config/io.github.ylitalojuha.lanka")
        );
        assert_eq!(
            data_dir_from(vars(&[("HOME", "/home/maya"), ("XDG_CONFIG_HOME", "/cfg")]), false, false),
            PathBuf::from("/cfg/io.github.ylitalojuha.lanka")
        );
        assert_eq!(
            data_dir_from(vars(&[("HOME", "/Users/maya"), ("LANKA_DESKTOP_DATA", "/tmp/x")]), false, true),
            PathBuf::from("/tmp/x")
        );
    }

    #[test]
    fn the_flag_wins() {
        assert_eq!(data_dir(&["Lanka".into(), "--lanka-data=/tmp/flag".into()]), PathBuf::from("/tmp/flag"));
    }
}
