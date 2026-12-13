//! How the host is doing: the admin's health report and a proxy's or monitor's `GET /health`; its backups (`backup`).

pub mod backup;

use crate::Host;
use crate::access::Result;
use crate::access::http::{Shared, json_response};
use axum::extract::State;
use axum::response::Response;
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

pub fn health_report(h: &Host) -> Result<Value> {
    let (connections, loaded) = h.sync.counts();
    let (count, bytes) = h.blobs.usage();
    let (free, total) = disk(&h.data);
    Ok(json!({
        "uptimeSeconds": h.started.elapsed().as_secs(),
        "connections": connections,
        "docsLoaded": loaded,
        "docsStored": h.sync.docs().count(),
        "projects": h.access.project_count()?,
        "accounts": h.auth.list_users()?.len(),
        "blobs": { "count": count, "bytes": bytes },
        "disk": { "free": free, "total": total },
        "lastBackup": last_backup(h),
    }))
}

/// The last backup this run made or tried, else the newest in the folder.
pub fn last_backup(h: &Host) -> Value {
    if let Some(last) = h.backups.last() {
        return serde_json::to_value(last).unwrap_or(Value::Null);
    }
    match h.backups.list().into_iter().next() {
        Some(b) => json!({ "at": b.created_at, "ok": true, "name": b.name }),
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
