//! How the host is doing: the admin's health report and a proxy's or monitor's `GET /health`; its backups (`backup`).

pub mod backup;

use crate::Host;
use crate::access::Result;
use crate::access::http::{Shared, json_response};
use axum::extract::State;
use axum::response::Response;
use jiff::{SignedDuration, Timestamp};
use serde_json::{Value, json};
use std::path::Path;

/// Free and total bytes on the data folder's disk.
pub fn disk(path: &Path) -> (u64, u64) {
    #[cfg(unix)]
    {
        use std::ffi::CString;
        use std::os::unix::ffi::OsStrExt;
        let Ok(c) = CString::new(path.as_os_str().as_bytes()) else { return (0, 0) };
        let mut s: libc::statvfs = unsafe { std::mem::zeroed() };
        if unsafe { libc::statvfs(c.as_ptr(), &mut s) } != 0 {
            return (0, 0);
        }
        let block = s.f_frsize as u64;
        (s.f_bavail as u64 * block, s.f_blocks as u64 * block)
    }
    #[cfg(not(unix))]
    {
        let _ = path;
        (0, 0)
    }
}

fn disk_report(free: u64, total: u64) -> Value {
    // Match the desktop's 10% warning, bounded to 1–10 GB.
    let level = if total == 0 || free > total {
        "unknown"
    } else if free < 1_000_000_000 {
        "critical"
    } else if free < total.div_ceil(10).min(10_000_000_000) {
        "low"
    } else {
        "ok"
    };
    json!({"free": free, "total": total, "level": level})
}

pub fn backup_report(h: &Host, snapshots: &[backup::BackupInfo]) -> Value {
    let latest = snapshots.first().map(|b| {
        let stale = b
            .created_at
            .parse::<Timestamp>()
            .ok()
            .map(|at| Timestamp::now().duration_since(at) > SignedDuration::from_hours(36));
        json!({"at": b.created_at, "stale": stale, "missingFiles": b.missing_blobs.len()})
    });
    json!({"count": snapshots.len(), "keep": h.backups.keep, "latest": latest, "nextAt": h.backups.next_at()})
}

pub fn health_report(h: &Host) -> Result<Value> {
    let (connections, loaded) = h.sync.counts();
    let (count, bytes) = h.blobs.usage();
    let (free, total) = disk(&h.data);
    let backups = h.backups.list();
    Ok(json!({
        "uptimeSeconds": h.started.elapsed().as_secs(),
        "connections": connections,
        "docsLoaded": loaded,
        "docsStored": h.sync.docs().count(),
        "projects": h.access.project_count()?,
        "accounts": h.auth.list_users()?.len(),
        "blobs": { "count": count, "bytes": bytes },
        "disk": disk_report(free, total),
        "backup": backup_report(h, &backups),
        "lastBackup": last_backup(h, &backups),
    }))
}

/// The last backup this run made or tried, else the newest in the folder.
fn last_backup(h: &Host, snapshots: &[backup::BackupInfo]) -> Value {
    if let Some(last) = h.backups.last().filter(|last| !last.ok) {
        return serde_json::to_value(last).unwrap_or(Value::Null);
    }
    match snapshots.first() {
        Some(b) => json!({ "at": b.created_at, "ok": true, "name": b.name, "warning": b.warning() }),
        None => Value::Null,
    }
}

/// The database answers.
pub async fn health_route(State(host): State<Shared>) -> Response {
    let ok = host.db.lock().query_row("SELECT 1", [], |_| Ok(())).is_ok();
    if ok {
        json_response(200, json!({ "ok": true }))
    } else {
        json_response(503, json!({ "ok": false }))
    }
}

#[test]
fn disk_warnings_are_bounded_and_missing_stats_are_unknown() {
    let gb = 1_000_000_000;
    assert_eq!(disk_report(0, 0)["level"], "unknown");
    assert_eq!(disk_report(2, 1)["level"], "unknown");
    assert_eq!(disk_report(0, gb)["level"], "critical");
    assert_eq!(disk_report(gb, 10 * gb)["level"], "ok");
    assert_eq!(disk_report(4 * gb, 50 * gb)["level"], "low");
    assert_eq!(disk_report(10 * gb, 2000 * gb)["level"], "ok");
}
