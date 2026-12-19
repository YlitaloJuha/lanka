//! The host's settings: env only (LANKA_HOST_*). `env_problems` stops a start with a bad value.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

pub const DEFAULT_PORT: u16 = 3400;
/// Where `lanka-host admin` serves the admin page, on 127.0.0.1 only.
pub const DEFAULT_ADMIN_PORT: u16 = 3401;

#[derive(Debug, Clone)]
pub struct HostConfig {
    pub data: PathBuf,
    pub port: u16,
    pub bind: String,
    /// The admin page's port (LANKA_HOST_ADMIN_PORT).
    pub admin_port: u16,
    pub web_admin: bool,
    pub download_url: Option<String>,
    /// The public address people's apps use, as an origin.
    pub url: Option<String>,
    pub backups: PathBuf,
    pub backup_hour: Option<u32>,
    pub backup_keep: u32,
    pub max_file_mb: u64,
    /// Milliseconds after the last edit before a doc is stored (LANKA_HOST_DEBOUNCE_MS, for tests).
    pub debounce_ms: u64,
}

pub type Env = HashMap<String, String>;

pub fn process_env() -> Env {
    std::env::vars().collect()
}

pub(crate) fn set<'a>(env: &'a Env, k: &str) -> Option<&'a str> {
    env.get(k).map(|v| v.trim()).filter(|v| !v.is_empty())
}

fn whole(v: &str, min: u64, max: u64) -> bool {
    !v.is_empty() && v.bytes().all(|b| b.is_ascii_digit()) && v.parse::<u64>().is_ok_and(|n| n >= min && n <= max)
}

/// The origin of an `http(s)://host[:port][/]` address.
pub fn origin_of(url: &str) -> String {
    let url = url.trim_end_matches('/');
    let (scheme, rest) = url.split_once("://").unwrap_or(("http", url));
    let scheme = scheme.to_lowercase();
    let host = rest.to_lowercase();
    let host = match (scheme.as_str(), host.rsplit_once(':')) {
        ("http", Some((h, "80"))) | ("https", Some((h, "443"))) if !h.ends_with(']') || h.contains('[') => h.to_string(),
        _ => host,
    };
    format!("{scheme}://{host}")
}

/// The checkout's own `data/host` when LANKA_HOST_DATA isn't set (beside the crate: apps/host-rs → ../../data/host).
fn default_data() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../data/host")
}

pub fn host_config(env: &Env) -> HostConfig {
    let data = set(env, "LANKA_HOST_DATA").map(PathBuf::from).unwrap_or_else(default_data);
    let hour = set(env, "LANKA_HOST_BACKUP_HOUR");
    HostConfig {
        port: set(env, "LANKA_HOST_PORT").and_then(|p| p.parse().ok()).unwrap_or(DEFAULT_PORT),
        bind: set(env, "LANKA_HOST_BIND").unwrap_or("127.0.0.1").to_string(),
        admin_port: set(env, "LANKA_HOST_ADMIN_PORT").and_then(|p| p.parse().ok()).unwrap_or(DEFAULT_ADMIN_PORT),
        web_admin: set(env, "LANKA_HOST_WEB_ADMIN") == Some("1"),
        download_url: set(env, "LANKA_HOST_DOWNLOAD_URL").map(String::from),
        url: set(env, "LANKA_HOST_URL").map(origin_of),
        backups: set(env, "LANKA_HOST_BACKUPS").map(PathBuf::from).unwrap_or_else(|| data.join("backups")),
        backup_hour: match hour {
            Some("off") => None,
            Some(h) => h.parse().ok(),
            None => Some(3),
        },
        backup_keep: set(env, "LANKA_HOST_BACKUP_KEEP").and_then(|v| v.parse().ok()).unwrap_or(7),
        max_file_mb: set(env, "LANKA_HOST_MAX_FILE_MB")
            .and_then(|v| v.parse().ok())
            .unwrap_or(super::limits::FILE_BYTES / 1_000_000),
        debounce_ms: set(env, "LANKA_HOST_DEBOUNCE_MS").and_then(|v| v.parse().ok()).unwrap_or(1000),
        data,
    }
}

pub(crate) fn admin_origin(url: &str) -> bool {
    let Some((scheme, authority)) = url.split_once("://") else { return false };
    let Ok(a) = authority.parse::<axum::http::uri::Authority>() else {
        return false;
    };
    let host = a.host();
    if host.is_empty() || authority.contains('@') || (authority != host && a.port_u16().is_none()) {
        return false;
    }
    scheme == "https" || (scheme == "http" && matches!(host, "localhost" | "127.0.0.1" | "[::1]"))
}

pub fn env_problems(env: &Env) -> Vec<String> {
    let mut out = Vec::new();
    if let Some(value) = set(env, "LANKA_HOST_PASSWORDS")
        && (!matches!(value, "0" | "1") || (value == "1" && !set(env, "LANKA_HOST_URL").is_some_and(admin_origin)))
    {
        out.push("LANKA_HOST_PASSWORDS needs 0 or 1 and an HTTPS host URL when enabled (loopback HTTP for testing)".into());
    }
    if let Some(port) = set(env, "LANKA_HOST_PORT").filter(|p| !whole(p, 1, 65535)) {
        out.push(format!("LANKA_HOST_PORT={port}: use a whole number from 1 to 65535"));
    }
    if let Some(port) = set(env, "LANKA_HOST_ADMIN_PORT").filter(|p| !whole(p, 1, 65535)) {
        out.push(format!("LANKA_HOST_ADMIN_PORT={port}: use a whole number from 1 to 65535"));
    }
    if let Some(data) = set(env, "LANKA_HOST_DATA").filter(|d| !Path::new(d).is_absolute()) {
        out.push(format!("LANKA_HOST_DATA={data}: use an absolute path"));
    }
    if let Some(bind) = set(env, "LANKA_HOST_BIND").filter(|b| !b.chars().all(|c| c.is_ascii_alphanumeric() || ".:[]-".contains(c))) {
        out.push(format!("LANKA_HOST_BIND={bind}: use an address to listen on, like 127.0.0.1 or 0.0.0.0"));
    }
    if let Some(url) = set(env, "LANKA_HOST_URL") {
        let ok = url.split_once("://").is_some_and(|(s, rest)| {
            (s == "http" || s == "https") && !rest.trim_end_matches('/').is_empty() && !rest.trim_end_matches('/').contains(['/', '?', '#', ' '])
        });
        if !ok {
            out.push(format!("LANKA_HOST_URL={url}: use an address like https://lanka.example.com (no path)"));
        }
    }
    match set(env, "LANKA_HOST_WEB_ADMIN") {
        Some("1") if !set(env, "LANKA_HOST_URL").is_some_and(|url| admin_origin(&origin_of(url))) => {
            out.push("LANKA_HOST_WEB_ADMIN=1 needs an HTTPS LANKA_HOST_URL (HTTP only on localhost)".into());
        }
        None | Some("0" | "1") => {}
        _ => out.push("LANKA_HOST_WEB_ADMIN must be 0 or 1".into()),
    }
    if let Some(download) = set(env, "LANKA_HOST_DOWNLOAD_URL") {
        let valid = download
            .parse::<axum::http::Uri>()
            .ok()
            .is_some_and(|u| u.scheme_str() == Some("https") && u.authority().is_some_and(|a| !a.as_str().contains('@') && !a.host().is_empty()));
        if !valid {
            out.push("LANKA_HOST_DOWNLOAD_URL must be an HTTPS address for the desktop download".into());
        }
    }
    if let Some(b) = set(env, "LANKA_HOST_BACKUPS").filter(|b| !Path::new(b).is_absolute()) {
        out.push(format!("LANKA_HOST_BACKUPS={b}: use an absolute path"));
    }
    if let Some(h) = set(env, "LANKA_HOST_BACKUP_HOUR").filter(|h| *h != "off" && !whole(h, 0, 23)) {
        out.push(format!("LANKA_HOST_BACKUP_HOUR={h}: use an hour from 0 to 23, or off"));
    }
    if let Some(k) = set(env, "LANKA_HOST_BACKUP_KEEP").filter(|k| !whole(k, 1, 365)) {
        out.push(format!("LANKA_HOST_BACKUP_KEEP={k}: use a whole number from 1 to 365"));
    }
    if let Some(mb) = set(env, "LANKA_HOST_MAX_FILE_MB").filter(|m| !whole(m, 1, 10000)) {
        out.push(format!("LANKA_HOST_MAX_FILE_MB={mb}: use a whole number of MB from 1 to 10000"));
    }
    if let Some(d) = set(env, "LANKA_HOST_DEBOUNCE_MS").filter(|d| !whole(d, 0, 60_000)) {
        out.push(format!("LANKA_HOST_DEBOUNCE_MS={d}: use a whole number of milliseconds from 0 to 60000"));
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
    fn defaults_and_values() {
        let c = host_config(&env(&[
            ("LANKA_HOST_DATA", "/srv/lanka"),
            ("LANKA_HOST_URL", "https://L.example.com/"),
            ("LANKA_HOST_BACKUP_HOUR", "off"),
        ]));
        assert_eq!(c.port, 3400);
        assert_eq!(c.admin_port, 3401);
        assert_eq!(c.bind, "127.0.0.1");
        assert_eq!(c.url.as_deref(), Some("https://l.example.com"));
        assert_eq!(c.backups, PathBuf::from("/srv/lanka/backups"));
        assert_eq!(c.backup_hour, None);
        assert_eq!(c.max_file_mb, 100);
        assert_eq!(origin_of("https://a.example:443"), "https://a.example");
    }

    #[test]
    fn problems() {
        let p = env_problems(&env(&[
            ("LANKA_HOST_PORT", "70000"),
            ("LANKA_HOST_DATA", "rel"),
            ("LANKA_HOST_URL", "https://a.example/path"),
            ("LANKA_HOST_BACKUP_HOUR", "24"),
            ("LANKA_HOST_BACKUP_KEEP", "0"),
            ("LANKA_HOST_MAX_FILE_MB", "x"),
            ("LANKA_HOST_BIND", "a b"),
            ("LANKA_HOST_ADMIN_PORT", "0"),
        ]));
        assert_eq!(p.len(), 8, "{p:?}");
        assert!(env_problems(&env(&[("LANKA_HOST_URL", "http://127.0.0.1:3400")])).is_empty());
    }
}
