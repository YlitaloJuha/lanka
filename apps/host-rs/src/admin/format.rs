//! Plain-text views of admin answers, shared by the subcommands and the TUI. They read the
//! answers as JSON, so they show either host's.

use jiff::{Timestamp, tz::TimeZone};
use serde_json::Value;

pub fn bytes(n: u64) -> String {
    if n < 1000 {
        return format!("{n} B");
    }
    let units = ["kB", "MB", "GB", "TB"];
    let mut v = n as f64;
    let mut i = 0;
    v /= 1000.0;
    while v >= 1000.0 && i < units.len() - 1 {
        v /= 1000.0;
        i += 1;
    }
    if v < 10.0 {
        format!("{v:.1} {}", units[i])
    } else {
        format!("{} {}", v.round(), units[i])
    }
}

/// Local time, minutes.
pub fn when(iso: &str) -> String {
    match iso.parse::<Timestamp>() {
        Ok(d) => d.to_zoned_datetime(TimeZone::system()).strftime("%Y-%m-%d %H:%M").to_string(),
        Err(_) => iso.to_string(),
    }
}

pub fn duration(seconds: u64) -> String {
    let (d, h, m) = (seconds / 86_400, (seconds % 86_400) / 3600, (seconds % 3600) / 60);
    if d > 0 {
        format!("{d} d {h} h")
    } else if h > 0 {
        format!("{h} h {m} min")
    } else {
        format!("{m} min")
    }
}

/// Columns padded to their widest cell.
pub fn table(rows: &[Vec<String>]) -> String {
    let Some(first) = rows.first() else { return String::new() };
    let widths: Vec<usize> = (0..first.len())
        .map(|i| rows.iter().map(|r| r.get(i).map_or(0, |c| c.chars().count())).max().unwrap_or(0))
        .collect();
    rows.iter()
        .map(|r| {
            r.iter()
                .enumerate()
                .map(|(i, c)| if i == r.len() - 1 { c.clone() } else { format!("{c:<w$}", w = widths[i]) })
                .collect::<Vec<_>>()
                .join("  ")
        })
        .collect::<Vec<_>>()
        .join("\n")
}

pub fn s<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(|x| x.as_str()).unwrap_or("")
}

pub fn n(v: &Value, k: &str) -> u64 {
    v.get(k).and_then(|x| x.as_u64()).unwrap_or(0)
}

pub fn list<'a>(v: &'a Value, k: &str) -> &'a [Value] {
    v.get(k).and_then(|x| x.as_array()).map(|a| a.as_slice()).unwrap_or(&[])
}

fn names(v: &Value, k: &str) -> String {
    list(v, k).iter().filter_map(|x| x.as_str()).collect::<Vec<_>>().join(", ")
}

fn plural(n: u64, what: &str) -> String {
    format!("{n} {what}{}", if n == 1 { "" } else { "s" })
}

/// One line per row (the TUI's menu items), or the empty text.
pub fn rows(rows: Vec<Vec<String>>, empty: &str) -> Vec<String> {
    if rows.is_empty() {
        vec![empty.to_string()]
    } else {
        table(&rows).split('\n').map(|l| l.trim_end().to_string()).collect()
    }
}

pub fn people(list: &[Value]) -> Vec<String> {
    let r = list
        .iter()
        .map(|p| {
            vec![
                s(p, "name").into(),
                s(p, "id").into(),
                s(p, "role").into(),
                if p.get("suspended") == Some(&Value::Bool(true)) {
                    "suspended".into()
                } else {
                    String::new()
                },
                plural(n(p, "devices"), "device"),
                plural(n(p, "projects"), "project"),
            ]
        })
        .collect();
    rows(r, "No accounts yet.")
}

pub fn teams(list: &[Value]) -> Vec<String> {
    let r = list
        .iter()
        .map(|t| {
            let admins = names(t, "admins");
            vec![
                s(t, "name").into(),
                s(t, "id").into(),
                plural(n(t, "members"), "person").replace("persons", "people"),
                plural(n(t, "projects"), "project"),
                format!("admins {}", if admins.is_empty() { "none" } else { &admins }),
            ]
        })
        .collect();
    rows(r, "No teams yet.")
}

pub fn devices(list: &[Value]) -> Vec<String> {
    let r = list
        .iter()
        .map(|d| {
            vec![
                s(d, "name").into(),
                s(d, "id").into(),
                format!("added {}", when(s(d, "createdAt"))),
                match d.get("usedAt").and_then(|x| x.as_str()) {
                    Some(u) => format!("last signed in {}", when(u)),
                    None => "never signed in".into(),
                },
            ]
        })
        .collect();
    rows(r, "No devices.")
}

pub fn projects(list: &[Value]) -> Vec<String> {
    let r = list
        .iter()
        .map(|p| {
            let owners = names(p, "owners");
            vec![
                s(p, "name").into(),
                s(p, "id").into(),
                p.get("team").map(|t| s(t, "name").to_string()).unwrap_or_default(),
                plural(n(p, "members"), "member"),
                match p.get("deletedAt").and_then(|x| x.as_str()) {
                    Some(d) => format!("deleted {}", when(d)),
                    None => format!("owner {}", if owners.is_empty() { "none" } else { &owners }),
                },
            ]
        })
        .collect();
    rows(r, "No projects.")
}

pub fn members(list: &[Value]) -> Vec<String> {
    rows(
        list.iter().map(|m| vec![s(m, "name").into(), s(m, "id").into(), s(m, "role").into()]).collect(),
        "No members.",
    )
}

pub fn invites(list: &[Value]) -> Vec<String> {
    let r = list
        .iter()
        .map(|i| {
            let left = n(i, "usesLeft");
            vec![
                s(i, "id").into(),
                match i.get("projectId").and_then(|x| x.as_str()) {
                    Some(p) => format!("{} of {p}", s(i, "role")),
                    None => "team".into(),
                },
                format!("{left} use{} left", if left == 1 { "" } else { "s" }),
                format!("until {}", when(s(i, "expiresAt"))),
            ]
        })
        .collect();
    rows(r, "No live invite links.")
}

pub fn backups(list: &[Value]) -> Vec<String> {
    let r = list
        .iter()
        .map(|b| {
            vec![
                s(b, "name").into(),
                when(s(b, "createdAt")),
                format!("{} docs", n(b, "docs")),
                format!("{} files", n(b, "blobs")),
                bytes(n(b, "bytes")),
            ]
        })
        .collect();
    rows(r, "No backups yet.")
}

fn last_backup(b: &Value) -> String {
    if b.is_null() {
        return "none yet".into();
    }
    if b.get("ok") == Some(&Value::Bool(true)) {
        let warning = b.get("warning").and_then(|w| w.as_str()).map(|w| format!(" ({w})")).unwrap_or_default();
        format!("{} {}{warning}", when(s(b, "at")), s(b, "name")).trim().to_string()
    } else {
        format!("FAILED {}: {}", when(s(b, "at")), s(b, "error"))
    }
}

pub fn health(r: &Value) -> String {
    let running = r.get("running") == Some(&Value::Bool(true));
    let blobs = r.get("blobs").cloned().unwrap_or(Value::Null);
    let disk = r.get("disk").cloned().unwrap_or(Value::Null);
    let row = |a: &str, b: String| vec![a.to_string(), b];
    table(&[
        row(
            "Host",
            if running {
                "running".into()
            } else {
                "stopped (this read its data folder)".into()
            },
        ),
        row("Uptime", if running { duration(n(r, "uptimeSeconds")) } else { "-".into() }),
        row("Connections", n(r, "connections").to_string()),
        row("Docs", format!("{} loaded, {} stored", n(r, "docsLoaded"), n(r, "docsStored"))),
        row("Projects", n(r, "projects").to_string()),
        row("Accounts", n(r, "accounts").to_string()),
        row("Files", format!("{} ({})", n(&blobs, "count"), bytes(n(&blobs, "bytes")))),
        row(
            "Disk",
            match s(&disk, "level") {
                "unknown" => "unavailable".into(),
                level => {
                    let warning = match level {
                        "critical" => " (CRITICAL)",
                        "low" => " (low)",
                        _ => "",
                    };
                    format!("{} free of {}{warning}", bytes(n(&disk, "free")), bytes(n(&disk, "total")))
                }
            },
        ),
        row("Last backup", last_backup(r.get("lastBackup").unwrap_or(&Value::Null))),
    ])
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn sizes_and_durations_read_as_the_typescript_hosts() {
        assert_eq!(bytes(999), "999 B");
        assert_eq!(bytes(1500), "1.5 kB");
        assert_eq!(bytes(25_000_000), "25 MB");
        assert_eq!(duration(59), "0 min");
        assert_eq!(duration(3 * 3600 + 120), "3 h 2 min");
        assert_eq!(duration(2 * 86_400 + 3600), "2 d 1 h");
    }

    #[test]
    fn tables_pad_all_but_the_last_column() {
        let t = table(&[
            vec!["Ann".into(), "a1".into(), "admin".into()],
            vec!["Beatrice".into(), "b".into(), "user".into()],
        ]);
        assert_eq!(t, "Ann       a1  admin\nBeatrice  b   user");
    }

    #[test]
    fn people_and_teams() {
        let p = json!([{ "id": "u1", "name": "Ann", "role": "admin", "devices": 1, "projects": 2 }, { "id": "u2", "name": "Bea", "role": "user", "suspended": true, "devices": 0, "projects": 0 }]);
        assert_eq!(
            people(p.as_array().unwrap()),
            vec![
                "Ann  u1  admin             1 device   2 projects",
                "Bea  u2  user   suspended  0 devices  0 projects"
            ]
        );
        assert_eq!(people(&[]), vec!["No accounts yet."]);
        let t = json!([{ "id": "t1", "name": "Team", "members": 1, "projects": 0, "admins": [] }]);
        assert_eq!(teams(t.as_array().unwrap()), vec!["Team  t1  1 person  0 projects  admins none"]);
    }

    #[test]
    fn health_without_a_backup() {
        let h = health(
            &json!({ "running": false, "connections": 0, "docsLoaded": 0, "docsStored": 3, "projects": 1, "accounts": 2, "blobs": { "count": 0, "bytes": 0 }, "disk": { "free": 2000, "total": 4000 }, "lastBackup": null }),
        );
        assert!(h.contains("Host         stopped (this read its data folder)"));
        assert!(h.contains("Docs         0 loaded, 3 stored"));
        assert!(h.ends_with("Last backup  none yet"));
    }
}
