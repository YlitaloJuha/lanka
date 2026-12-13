//! The engine's settings: env only. `env_problems` stops a start with a bad value.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

pub type Env = HashMap<String, String>;

pub fn process_env() -> Env {
    std::env::vars().collect()
}

fn set<'a>(env: &'a Env, k: &str) -> Option<&'a str> {
    env.get(k).map(|v| v.trim()).filter(|v| !v.is_empty())
}

fn whole(v: &str, min: u64, max: u64) -> bool {
    !v.is_empty() && v.bytes().all(|b| b.is_ascii_digit()) && v.parse::<u64>().is_ok_and(|n| n >= min && n <= max)
}

/// The checkout's root (apps/engine-rs → ../..): the defaults of a start from source.
pub fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

#[derive(Debug, Clone)]
pub struct EngineConfig {
    pub bind: String,
    pub port: u16,
    pub web_dist: PathBuf,
    pub engine_key: Option<String>,
    /// The app hands the vault key over the parent channel before the engine opens (`LANKA_VAULT=app`).
    pub vault_from_app: bool,
    pub db: PathBuf,
    pub library: PathBuf,
    /// Comment pictures, backups, `person.json` (default: the database's folder).
    pub data: PathBuf,
    // Set from the environment, these fix a setting (base/settings.ts)
    pub public_url: Option<String>,
    pub max_upload_mb: Option<u64>,
    pub watch_poll: Option<bool>,
    pub backup_hour: Option<u64>,
    pub backup_keep: Option<u64>,
    pub snapshot_hours: Option<u64>,
    /// `LANKA_GITHUB_API`: the address GitHub is read through (tests point it at a fake).
    pub github_api: Option<String>,
    /// `LANKA_GIT_LOOPBACK`: Git hosts may sit on this machine over plain http (tests run fake hosts there).
    pub git_loopback: bool,
    /// The desktop app's executable and what starts it, and its data folder (`LANKA_APP_EXE`, `LANKA_APP_ARGS`, `LANKA_APP_DATA`): for Claude Code's plugin.
    pub app_exe: Option<String>,
    pub app_args: Option<Vec<String>>,
    pub app_data: Option<String>,
}

/// A JSON list of strings, else nothing.
fn json_list(v: Option<&str>) -> Option<Vec<String>> {
    serde_json::from_str::<Vec<String>>(v?).ok()
}

fn flag(env: &Env, k: &str) -> Option<bool> {
    set(env, k).map(|v| v == "1" || v == "true")
}

fn absolute(p: &str) -> PathBuf {
    let p = PathBuf::from(p);
    if p.is_absolute() {
        p
    } else {
        std::env::current_dir().map(|d| d.join(&p)).unwrap_or(p)
    }
}

pub fn engine_config(env: &Env) -> EngineConfig {
    let root = repo_root();
    let db = set(env, "LANKA_DB").map(absolute).unwrap_or_else(|| root.join("data/journal.sqlite"));
    let data = set(env, "LANKA_DATA_DIR")
        .map(absolute)
        .unwrap_or_else(|| db.parent().map(Path::to_path_buf).unwrap_or_default());
    let num = |k: &str| set(env, k).and_then(|v| v.parse::<u64>().ok());
    EngineConfig {
        library: set(env, "LANKA_LIBRARY").map(absolute).unwrap_or_else(|| root.join("data/library")),
        db,
        data,
        public_url: set(env, "LANKA_PUBLIC_URL").map(str::to_string),
        max_upload_mb: num("LANKA_MAX_UPLOAD_MB"),
        watch_poll: flag(env, "LANKA_WATCH_POLL"),
        backup_hour: num("LANKA_BACKUP_HOUR"),
        backup_keep: num("LANKA_BACKUP_KEEP"),
        snapshot_hours: num("LANKA_SNAPSHOT_HOURS"),
        github_api: set(env, "LANKA_GITHUB_API").map(str::to_string),
        git_loopback: flag(env, "LANKA_GIT_LOOPBACK").unwrap_or(false),
        app_exe: set(env, "LANKA_APP_EXE").map(|p| absolute(p).display().to_string()),
        app_args: json_list(set(env, "LANKA_APP_ARGS")),
        app_data: set(env, "LANKA_APP_DATA").map(|p| absolute(p).display().to_string()),
        bind: set(env, "LANKA_HOST_BIND").unwrap_or("127.0.0.1").to_string(),
        port: set(env, "LANKA_PORT").and_then(|p| p.parse().ok()).unwrap_or(3000),
        web_dist: set(env, "LANKA_WEB_DIST").map(absolute).unwrap_or_else(|| root.join("apps/web/dist")),
        engine_key: set(env, "LANKA_ENGINE_KEY").map(str::to_string),
        vault_from_app: env.get("LANKA_VAULT").is_some_and(|v| v == "app"),
    }
}

/// The origin of an `http(s)://host[:port][/path]` address (`new URL(x).origin`).
pub fn origin_of(url: &str) -> String {
    let (scheme, rest) = url.split_once("://").unwrap_or(("http", url));
    let scheme = scheme.to_lowercase();
    let host = rest.split(['/', '?', '#']).next().unwrap_or("").to_lowercase();
    let host = match (scheme.as_str(), host.rsplit_once(':')) {
        ("http", Some((h, "80"))) | ("https", Some((h, "443"))) => h.to_string(),
        _ => host,
    };
    format!("{scheme}://{host}")
}

fn public_url_ok(url: &str) -> bool {
    let Some(rest) = url.strip_prefix("https://").or_else(|| url.strip_prefix("http://")) else {
        return false;
    };
    let (host, path) = rest.split_once('/').map_or((rest, None), |(h, p)| (h, Some(p)));
    !host.is_empty() && !host.chars().any(char::is_whitespace) && path.is_none_or(|p| !p.chars().any(char::is_whitespace))
}

/// What's wrong with the environment's settings (config.ts `envProblems`, the same words), plus the front's own.
pub fn env_problems(e: &Env) -> Vec<String> {
    let mut out = Vec::new();
    let mut int = |key: &str, min: u64, max: u64| {
        if let Some(v) = set(e, key)
            && !whole(v, min, max)
        {
            out.push(format!("{key}={v}: use a whole number from {min} to {max}"));
        }
    };
    int("LANKA_PORT", 1, 65535);
    int("LANKA_MAX_UPLOAD_MB", 1, 10000);
    int("LANKA_BACKUP_HOUR", 0, 23);
    int("LANKA_BACKUP_KEEP", 1, 365);
    const HOURS: [&str; 8] = ["0", "1", "2", "3", "4", "6", "8", "12"];
    if let Some(snap) = set(e, "LANKA_SNAPSHOT_HOURS")
        && !HOURS.contains(&snap)
    {
        out.push(format!("LANKA_SNAPSHOT_HOURS={snap}: use one of {}", HOURS.join(", ")));
    }
    if let Some(copy) = set(e, "LANKA_BACKUP_COPY")
        && !copy.starts_with('/')
    {
        out.push(format!(
            "LANKA_BACKUP_COPY={copy}: use an absolute path (the folder mounted from another machine)"
        ));
    }
    if set(e, "LANKA_ENGINE_KEY").is_some_and(|k| k.encode_utf16().count() < 16) {
        out.push("LANKA_ENGINE_KEY: use at least 16 characters".into());
    }
    if set(e, "LANKA_APP_ARGS").is_some() && json_list(e.get("LANKA_APP_ARGS").map(String::as_str)).is_none() {
        out.push("LANKA_APP_ARGS: use a JSON list of strings".into());
    }
    if let Some(v) = set(e, "LANKA_WATCH_POLL")
        && !["0", "1", "true", "false"].contains(&v)
    {
        out.push(format!("LANKA_WATCH_POLL={v}: use 1 or 0"));
    }
    if let Some(url) = set(e, "LANKA_PUBLIC_URL")
        && !public_url_ok(url)
    {
        out.push(format!("LANKA_PUBLIC_URL={url}: use an address like https://lanka.example.com"));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn env(pairs: &[(&str, &str)]) -> Env {
        pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
    }

    #[test]
    fn good_settings_have_no_problems() {
        let e = env(&[
            ("LANKA_PORT", "3000"),
            ("LANKA_BACKUP_HOUR", "0"),
            ("LANKA_SNAPSHOT_HOURS", "12"),
            ("LANKA_ENGINE_KEY", "0123456789abcdef"),
            ("LANKA_APP_ARGS", r#"["--x"]"#),
            ("LANKA_WATCH_POLL", "true"),
            ("LANKA_PUBLIC_URL", "https://lanka.example.com/x"),
            ("LANKA_BACKUP_COPY", "  "),
        ]);
        assert_eq!(env_problems(&e), Vec::<String>::new());
    }

    #[test]
    fn bad_settings_are_named_as_the_typescript_engine_names_them() {
        let e = env(&[
            ("LANKA_PORT", "0"),
            ("LANKA_MAX_UPLOAD_MB", "1.5"),
            ("LANKA_BACKUP_KEEP", "366"),
            ("LANKA_SNAPSHOT_HOURS", "5"),
            ("LANKA_BACKUP_COPY", "relative"),
            ("LANKA_ENGINE_KEY", "short"),
            ("LANKA_APP_ARGS", "[1]"),
            ("LANKA_WATCH_POLL", "yes"),
            ("LANKA_PUBLIC_URL", "lanka.example.com"),
        ]);
        assert_eq!(
            env_problems(&e),
            vec![
                "LANKA_PORT=0: use a whole number from 1 to 65535",
                "LANKA_MAX_UPLOAD_MB=1.5: use a whole number from 1 to 10000",
                "LANKA_BACKUP_KEEP=366: use a whole number from 1 to 365",
                "LANKA_SNAPSHOT_HOURS=5: use one of 0, 1, 2, 3, 4, 6, 8, 12",
                "LANKA_BACKUP_COPY=relative: use an absolute path (the folder mounted from another machine)",
                "LANKA_ENGINE_KEY: use at least 16 characters",
                "LANKA_APP_ARGS: use a JSON list of strings",
                "LANKA_WATCH_POLL=yes: use 1 or 0",
                "LANKA_PUBLIC_URL=lanka.example.com: use an address like https://lanka.example.com",
            ]
        );
    }

    #[test]
    fn defaults_start_from_the_checkout() {
        let c = engine_config(&env(&[("LANKA_VAULT", "app")]));
        assert_eq!((c.bind.as_str(), c.port, c.vault_from_app, c.engine_key), ("127.0.0.1", 3000, true, None));
        assert!(c.web_dist.ends_with("apps/web/dist"));
        assert!(c.db.ends_with("data/journal.sqlite") && c.library.ends_with("data/library") && c.data.ends_with("data"));
    }

    #[test]
    fn the_data_folder_is_the_databases_unless_named() {
        let c = engine_config(&env(&[("LANKA_DB", "/x/j.sqlite"), ("LANKA_MAX_UPLOAD_MB", "5")]));
        assert_eq!((c.data, c.max_upload_mb), (PathBuf::from("/x"), Some(5)));
        let c = engine_config(&env(&[("LANKA_DB", "/x/j.sqlite"), ("LANKA_DATA_DIR", "/y")]));
        assert_eq!(c.data, PathBuf::from("/y"));
    }
}
