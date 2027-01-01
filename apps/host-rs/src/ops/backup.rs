//! Host backups:
//! a folder `host-<yyyymmdd>-<hhmmss>` per backup in the backups folder, with `host.sqlite` (VACUUM INTO: accounts, projects,
//! members, shared invites, every stored doc), `blobs/` hard-linked from the store (blobs never change) and `backup.json`, written last.
//! Each backup is checked as it's made; a restore checks every blob's hash first, with the host stopped.
//!
//! `make(&host)` is the one way to back up a running host (the admin's `backups.run` and the nightly schedule).

use crate::Host;
use crate::base::db::SCHEMA_VERSION;
use crate::base::lock::{FolderLock, folder_in_use, make_private_dir, set_private};
use crate::blobs::hash_ok;
use jiff::{Timestamp, ZonedDateTime, tz::AmbiguousOffset};
use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{ErrorKind, Read};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const MARK: &str = "backup.json";
const DB: &str = "host.sqlite";
const PREFIX: &str = "host-";
const PARTIAL: &str = ".partial";

/// What `backup.json` holds.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Mark {
    pub created_at: String,
    pub schema: i64,
    pub docs: i64,
    pub blobs: i64,
    pub bytes: i64,
    #[serde(default)]
    pub missing_blobs: Vec<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BackupInfo {
    pub name: String,
    pub path: PathBuf,
    pub created_at: String,
    pub schema: i64,
    pub docs: i64,
    /// Blobs held.
    pub blobs: i64,
    pub bytes: i64,
    /// Blobs the index named that the live store had lost when the backup was made.
    pub missing_blobs: Vec<String>,
}

impl BackupInfo {
    pub fn warning(&self) -> Option<String> {
        let n = self.missing_blobs.len();
        (n > 0).then(|| format!("{n} file{} missing from the blob store", if n == 1 { " was" } else { "s were" }))
    }

    fn of(mark: Mark, name: String, path: PathBuf) -> Self {
        Self {
            name,
            path,
            created_at: mark.created_at,
            schema: mark.schema,
            docs: mark.docs,
            blobs: mark.blobs,
            bytes: mark.bytes,
            missing_blobs: mark.missing_blobs,
        }
    }
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct LastBackup {
    pub at: String,
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub warning: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// `toISOString()` without its separators and fraction: `20261201-031500`.
fn stamp(at: Timestamp) -> String {
    at.strftime("%Y%m%d-%H%M%S").to_string()
}

fn iso(at: Timestamp) -> String {
    format!("{at:.3}")
}

/// The next time the local clock shows `hour`:00, after `now`.
pub fn next_run(now: &ZonedDateTime, hour: u32) -> ZonedDateTime {
    let mut day = now.date();
    loop {
        let candidate = now.time_zone().to_ambiguous_zoned_datetime(day.at(hour as i8, 0, 0, 0));
        if !matches!(candidate.offset(), AmbiguousOffset::Gap { .. })
            && let Ok(at) = candidate.earlier()
            && at > *now
        {
            return at;
        }
        day = day.tomorrow().expect("a next day");
    }
}

fn sha256_file(file: &Path) -> std::io::Result<String> {
    let mut f = fs::File::open(file)?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            return Ok(hex::encode(h.finalize()));
        }
        h.update(&buf[..n]);
    }
}

/// Hard link, else a copy (another disk, or a file system without links).
fn link_or_copy(from: &Path, to: &Path) -> std::io::Result<()> {
    if let Some(dir) = to.parent() {
        make_private_dir(dir)?;
    }
    match fs::hard_link(from, to) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == ErrorKind::AlreadyExists => Ok(()),
        Err(e) if e.kind() == ErrorKind::NotFound => Err(e),
        Err(_) => fs::copy(from, to).map(|_| ()),
    }
}

fn blob_path(dir: &Path, hash: &str) -> PathBuf {
    dir.join("blobs").join(&hash[..2]).join(hash)
}

fn read_only(file: &Path) -> rusqlite::Result<Connection> {
    Connection::open_with_flags(file, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX)
}

/// Every blob a database's index names, once each, with its size.
fn indexed(db: &Connection) -> rusqlite::Result<Vec<(String, i64)>> {
    let mut q = db.prepare("SELECT hash, MAX(size) FROM blob GROUP BY hash ORDER BY hash")?;
    q.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect()
}

fn doc_count(db: &Connection) -> rusqlite::Result<i64> {
    db.query_row("SELECT COUNT(*) FROM ydoc", [], |r| r.get(0))
}

/// Checks a backup folder: finished, its database whole and not from a newer host, each blob there (`deep`: its hash too).
pub fn check(dir: &Path, deep: bool) -> Result<BackupInfo, String> {
    let mark: Mark = fs::read_to_string(dir.join(MARK))
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .ok_or_else(|| format!("{} is not a finished backup (no {MARK})", dir.display()))?;
    let db = read_only(&dir.join(DB)).map_err(|e| format!("The backup's database can't be opened: {e}"))?;
    let damaged = |e: rusqlite::Error| format!("The backup's database is damaged: {e}");
    let integrity: String = db.query_row("PRAGMA integrity_check", [], |r| r.get(0)).map_err(damaged)?;
    let version: i64 = db.query_row("PRAGMA user_version", [], |r| r.get(0)).map_err(damaged)?;
    if integrity != "ok" {
        return Err(format!("The backup's database is damaged: {integrity}"));
    }
    if version > SCHEMA_VERSION {
        return Err(format!(
            "The backup is from a newer Lanka host (schema {version}; this version knows {SCHEMA_VERSION})"
        ));
    }
    let mut bad = Vec::new();
    let mut blobs = 0;
    for (hash, _) in indexed(&db).map_err(damaged)? {
        if mark.missing_blobs.contains(&hash) {
            continue;
        }
        if !hash_ok(&hash) {
            bad.push(hash);
            continue;
        }
        let file = blob_path(dir, &hash);
        if !file.exists() || (deep && sha256_file(&file).ok().as_deref() != Some(hash.as_str())) {
            bad.push(hash);
        } else {
            blobs += 1;
        }
    }
    if !bad.is_empty() {
        let shown = bad.iter().take(3).cloned().collect::<Vec<_>>().join(", ");
        return Err(format!(
            "{} blob{} missing or damaged in the backup: {shown}{}",
            bad.len(),
            if bad.len() == 1 { " is" } else { "s are" },
            if bad.len() > 3 { ", …" } else { "" }
        ));
    }
    let docs = doc_count(&db).map_err(damaged)?;
    let name = dir.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    Ok(BackupInfo {
        schema: version,
        docs,
        blobs,
        ..BackupInfo::of(mark, name, dir.to_path_buf())
    })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Restored {
    #[serde(flatten)]
    pub info: BackupInfo,
    /// Where the data it replaced went.
    pub aside: PathBuf,
}

/// Puts a backup back into a stopped host's data folder after checking it. The current database and blobs move to
/// `before-restore-<time>/`.
pub fn restore(backup: &Path, data: &Path) -> Result<Restored, String> {
    if let Some(pid) = folder_in_use(data) {
        return Err(format!("Stop the host first: process {pid} uses {}", data.display()));
    }
    make_private_dir(data).map_err(|e| e.to_string())?;
    let _held = FolderLock::hold(data)?;
    let info = check(backup, true)?;
    let io = |e: std::io::Error| e.to_string();
    let aside = data.join(format!("before-restore-{}", stamp(Timestamp::now())));
    fs::create_dir(&aside).map_err(io)?;
    set_dir_private(&aside);
    for name in [DB.to_string(), format!("{DB}-wal"), format!("{DB}-shm"), "blobs".to_string()] {
        let at = data.join(&name);
        if at.exists() {
            fs::rename(&at, aside.join(&name)).map_err(io)?;
        }
    }
    fs::copy(backup.join(DB), data.join(DB)).map_err(io)?;
    set_private(&data.join(DB));
    make_private_dir(&data.join("blobs")).map_err(io)?;
    if let Ok(subs) = fs::read_dir(backup.join("blobs")) {
        for sub in subs.flatten() {
            if !sub.file_type().is_ok_and(|t| t.is_dir()) {
                continue;
            }
            for f in fs::read_dir(sub.path()).map_err(io)?.flatten() {
                link_or_copy(&f.path(), &data.join("blobs").join(sub.file_name()).join(f.file_name())).map_err(io)?;
            }
        }
    }
    Ok(Restored { info, aside })
}

fn set_dir_private(dir: &Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(dir, fs::Permissions::from_mode(0o700));
    }
    #[cfg(not(unix))]
    let _ = dir;
}

/// A backup a name or a folder points at: a bare name is looked for in the backups folder first.
pub fn backup_path(backups: &Path, name_or_dir: &str) -> PathBuf {
    let in_folder = backups.join(name_or_dir);
    if !name_or_dir.contains(['/', '\\']) && in_folder.exists() {
        in_folder
    } else {
        std::path::absolute(name_or_dir).unwrap_or_else(|_| PathBuf::from(name_or_dir))
    }
}

/// A host's backups: where they go, how many stay, the last one's outcome. One at a time.
pub struct BackupService {
    pub dir: PathBuf,
    pub keep: usize,
    last: Mutex<Option<LastBackup>>,
    running: tokio::sync::Mutex<()>,
    timer: Mutex<Option<(u32, tokio::task::JoinHandle<()>)>>,
}

impl BackupService {
    pub fn new(dir: PathBuf, keep: usize) -> Self {
        Self {
            dir,
            keep,
            last: Mutex::new(None),
            running: tokio::sync::Mutex::new(()),
            timer: Mutex::new(None),
        }
    }

    pub fn last(&self) -> Option<LastBackup> {
        self.last.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    /// Finished backups, newest first.
    pub fn list(&self) -> Vec<BackupInfo> {
        let Ok(entries) = fs::read_dir(&self.dir) else { return vec![] };
        let mut out: Vec<BackupInfo> = entries
            .flatten()
            .filter_map(|e| {
                let name = e.file_name().to_string_lossy().into_owned();
                if !name.starts_with(PREFIX) || name.ends_with(PARTIAL) {
                    return None;
                }
                let mark: Mark = serde_json::from_str(&fs::read_to_string(e.path().join(MARK)).ok()?).ok()?;
                Some(BackupInfo::of(mark, name, e.path()))
            })
            .collect();
        out.sort_by(|a, b| b.created_at.cmp(&a.created_at).then_with(|| b.name.cmp(&a.name)));
        out
    }

    fn prune(&self) {
        for old in self.list().into_iter().skip(self.keep) {
            let _ = fs::remove_dir_all(old.path);
        }
    }

    pub fn next_at(&self) -> Option<String> {
        let timer = self.timer.lock().unwrap_or_else(|e| e.into_inner());
        timer
            .as_ref()
            .filter(|(_, task)| !task.is_finished())
            .map(|(hour, _)| iso(next_run(&ZonedDateTime::now(), *hour).timestamp()))
    }

    /// Stops the nightly schedule.
    pub fn stop(&self) {
        if let Some((_, t)) = self.timer.lock().unwrap_or_else(|e| e.into_inner()).take() {
            t.abort();
        }
    }

    /// Waits for a backup in progress.
    pub async fn settled(&self) {
        let _ = self.running.lock().await;
    }
}

/// Backs a running host up now and checks it; one at a time. Every loaded doc is stored first.
pub async fn make(host: &Host) -> Result<BackupInfo, String> {
    let svc = &host.backups;
    let _one = svc.running.lock().await;
    let now = Timestamp::now();
    let result = make_now(host, now).await;
    let last = match &result {
        Ok(info) => LastBackup {
            at: iso(now),
            ok: true,
            name: Some(info.name.clone()),
            warning: info.warning(),
            error: None,
        },
        Err(e) => LastBackup {
            at: iso(now),
            ok: false,
            name: None,
            warning: None,
            error: Some(e.clone()),
        },
    };
    *svc.last.lock().unwrap_or_else(|e| e.into_inner()) = Some(last);
    result
}

async fn make_now(host: &Host, now: Timestamp) -> Result<BackupInfo, String> {
    let svc = &host.backups;
    let base = format!("{PREFIX}{}", stamp(now));
    let mut name = base.clone();
    let mut n = 2;
    while svc.dir.join(&name).exists() {
        name = format!("{base}-{n}");
        n += 1;
    }
    let partial = svc.dir.join(format!("{name}{PARTIAL}"));
    let made = (|| async {
        make_private_dir(&partial).map_err(|e| e.to_string())?;
        set_dir_private(&svc.dir);
        host.sync.store_all().await;
        let file = partial.join(DB);
        host.db
            .lock()
            .execute("VACUUM INTO ?", [file.to_string_lossy().as_ref()])
            .map_err(|e| format!("The database couldn't be copied: {e}"))?;
        set_private(&file);
        let mark = {
            let copy = Connection::open_with_flags(&file, OpenFlags::SQLITE_OPEN_READ_WRITE).map_err(|e| e.to_string())?;
            // A restore must not reactivate a personal invitation used or revoked after this snapshot.
            copy.execute_batch("DELETE FROM personal_invite; DELETE FROM password_reset;")
                .map_err(|e| e.to_string())?;
            let mut missing = Vec::new();
            let (mut count, mut bytes) = (0, 0);
            for (hash, size) in indexed(&copy).map_err(|e| e.to_string())? {
                if !hash_ok(&hash) {
                    missing.push(hash);
                    continue;
                }
                match link_or_copy(&blob_path(&host.data, &hash), &blob_path(&partial, &hash)) {
                    Ok(()) => {
                        count += 1;
                        bytes += size;
                    }
                    Err(e) if e.kind() == ErrorKind::NotFound => missing.push(hash),
                    Err(e) => return Err(e.to_string()),
                }
            }
            let docs = doc_count(&copy).map_err(|e| e.to_string())?;
            Mark {
                created_at: iso(now),
                schema: SCHEMA_VERSION,
                docs,
                blobs: count,
                bytes,
                missing_blobs: missing,
            }
        };
        let text = serde_json::to_string_pretty(&mark).map_err(|e| e.to_string())?;
        fs::write(partial.join(MARK), text).map_err(|e| e.to_string())?;
        set_private(&partial.join(MARK));
        check(&partial, false)?;
        fs::rename(&partial, svc.dir.join(&name)).map_err(|e| e.to_string())?;
        svc.prune();
        Ok(BackupInfo::of(mark, name.clone(), svc.dir.join(&name)))
    })()
    .await;
    if made.is_err() {
        let _ = fs::remove_dir_all(&partial);
    }
    made
}

/// Backs the host up each night at `hour` (local time) while it runs.
pub fn schedule(host: &std::sync::Arc<Host>, hour: u32) {
    host.backups.stop();
    let weak = std::sync::Arc::downgrade(host);
    let task = tokio::spawn(async move {
        loop {
            let at = next_run(&ZonedDateTime::now(), hour);
            let wait = std::time::Duration::try_from(at.timestamp().duration_since(Timestamp::now())).unwrap_or_default();
            tokio::time::sleep(wait).await;
            let Some(host) = weak.upgrade() else { return };
            if let Err(e) = make(&host).await {
                eprintln!("Lanka host: the nightly backup failed: {e}");
            }
        }
    });
    *host.backups.timer.lock().unwrap_or_else(|e| e.into_inner()) = Some((hour, task));
}

/// The sha256 of bytes, for tests.
#[cfg(test)]
fn sha(b: &[u8]) -> String {
    crate::base::sha256_hex(b)
}

#[cfg(test)]
mod tests {
    use super::*;
    use jiff::civil::date;

    #[test]
    fn backup_skips_a_missing_hour_and_uses_the_first_repeated_hour() {
        let spring: ZonedDateTime = "2026-03-08T01:30-05:00[America/New_York]".parse().unwrap();
        assert_eq!(next_run(&spring, 2).timestamp(), "2026-03-09T06:00:00Z".parse::<Timestamp>().unwrap());
        let fall: ZonedDateTime = "2026-11-01T00:30-04:00[America/New_York]".parse().unwrap();
        assert_eq!(next_run(&fall, 1).timestamp(), "2026-11-01T05:00:00Z".parse::<Timestamp>().unwrap());
    }

    #[test]
    fn the_next_run_is_the_next_time_the_clock_shows_the_hour() {
        let now = date(2026, 12, 1).at(2, 30, 0, 0).to_zoned_datetime(jiff::tz::TimeZone::system()).unwrap();
        assert_eq!(
            next_run(&now, 3),
            date(2026, 12, 1).at(3, 0, 0, 0).to_zoned_datetime(now.time_zone().clone()).unwrap()
        );
        assert_eq!(
            next_run(&now, 2),
            date(2026, 12, 2).at(2, 0, 0, 0).to_zoned_datetime(now.time_zone().clone()).unwrap()
        );
        assert_eq!(stamp("2026-12-01T03:04:05Z".parse().unwrap()), "20261201-030405");
    }

    #[tokio::test]
    async fn a_backup_restores_into_a_stopped_hosts_folder() {
        let root = tempfile::tempdir().unwrap();
        let data = root.path().join("data");
        let host = crate::create_host(crate::HostOptions {
            data: data.clone(),
            url: None,
            debounce_ms: 20,
            max_file_mb: None,
            admin_socket: false,
            backups: Some(crate::BackupOptions {
                dir: root.path().join("backups"),
                keep: 2,
                hour: None,
            }),
        })
        .await
        .unwrap();
        host.access.create_team("Team", Some("team")).unwrap();
        let ann = host.auth.create_account("Ann", "admin", None).unwrap();
        host.access.set_team_role("team", &ann.id, "admin").unwrap();
        host.access.create_project(Some("p1"), "Rocket", &ann.id, "team").unwrap();
        let (info, _) = host
            .blobs
            .put("p1", &sha(b"a picture"), axum::body::Body::from("a picture"), &ann.id)
            .await
            .unwrap();
        host.sync.docs().put("canvas:p1:c1", "p1", &[0, 0]).unwrap();

        let args = serde_json::json!({"team":"team","name":"Bea","email":"bea@example.test"});
        crate::access::requests::admin(&host, "https://example.test", "requests.invite", args.as_object().unwrap())
            .await
            .unwrap();
        let first = make(&host).await.unwrap();
        let pending = |db: &Connection| db.query_row("SELECT COUNT(*) FROM personal_invite", [], |row| row.get::<_, i64>(0)).unwrap();
        assert_eq!(pending(&host.db.lock()), 1, "the running host keeps a pending personal invitation");
        assert_eq!(
            pending(&read_only(&first.path.join(DB)).unwrap()),
            0,
            "a restore cannot revive a spent personal invitation"
        );
        assert_eq!(
            (first.docs, first.blobs, first.bytes, first.schema),
            (2, 1, info.size, SCHEMA_VERSION),
            "the canvas and the project's access doc"
        );
        assert!(first.name.starts_with("host-"));
        assert_eq!(host.backups.last().unwrap().name.as_deref(), Some(first.name.as_str()));
        let mark: serde_json::Value = serde_json::from_str(&fs::read_to_string(first.path.join(MARK)).unwrap()).unwrap();
        assert_eq!(
            mark.as_object().unwrap().keys().collect::<Vec<_>>(),
            ["createdAt", "schema", "docs", "blobs", "bytes", "missingBlobs"]
        );
        // Same second: the next one gets -2; the oldest beyond `keep` goes
        let second = make(&host).await.unwrap();
        let third = make(&host).await.unwrap();
        assert_ne!(second.name, third.name);
        assert_eq!(host.backups.list().iter().map(|b| b.name.as_str()).collect::<Vec<_>>().len(), 2, "keep 2");
        assert!(!first.path.exists() || first.name == second.name, "the oldest is pruned");

        // While it runs, the folder is refused
        assert!(restore(&third.path, &data).unwrap_err().contains("Stop the host first"));
        host.access.rename("p1", "Changed").unwrap();
        host.close().await;
        drop(host);

        let done = restore(&third.path, &data).unwrap();
        assert!(done.aside.join(DB).exists(), "the data it replaced is set aside");
        let back = crate::create_host(crate::HostOptions {
            data: data.clone(),
            url: None,
            debounce_ms: 20,
            max_file_mb: None,
            admin_socket: false,
            backups: None,
        })
        .await
        .unwrap();
        assert_eq!(back.access.project("p1", false).unwrap().unwrap().name, "Rocket");
        assert!(back.blobs.open("p1", &sha(b"a picture")).unwrap().is_some());
        back.close().await;
    }

    #[tokio::test]
    async fn health_keeps_the_latest_snapshot_separate_from_failures() {
        let root = tempfile::tempdir().unwrap();
        let host = crate::create_host(crate::HostOptions {
            data: root.path().join("data"),
            url: None,
            debounce_ms: 20,
            max_file_mb: None,
            admin_socket: false,
            backups: Some(crate::BackupOptions {
                dir: root.path().join("backups"),
                keep: 3,
                hour: Some(5),
            }),
        })
        .await
        .unwrap();
        let health = || crate::ops::health_report(&host).unwrap();
        let empty = health();
        assert_eq!(empty["backup"]["count"], 0);
        assert!(empty["backup"]["nextAt"].is_string());
        assert_eq!(empty["backup"]["keep"], 3);
        let info = make(&host).await.unwrap();
        assert_eq!(health()["backup"]["latest"]["stale"], false);
        let mut mark: Mark = serde_json::from_slice(&fs::read(info.path.join(MARK)).unwrap()).unwrap();
        mark.created_at = iso(Timestamp::now() - jiff::SignedDuration::from_hours(37));
        mark.missing_blobs.push("lost".into());
        fs::write(info.path.join(MARK), serde_json::to_string(&mark).unwrap()).unwrap();
        *host.backups.last.lock().unwrap() = None;
        assert!(health()["lastBackup"]["warning"].is_string());
        *host.backups.last.lock().unwrap() = Some(LastBackup {
            at: iso(Timestamp::now()),
            ok: false,
            error: Some("full".into()),
            name: None,
            warning: None,
        });
        let failed = health();
        assert_eq!(failed["lastBackup"]["error"], "full");
        assert_eq!(failed["backup"]["latest"]["stale"], true);
        assert_eq!(failed["backup"]["latest"]["missingFiles"], 1);
        host.close().await;
    }

    #[test]
    fn a_damaged_backup_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        assert!(check(dir.path(), true).unwrap_err().contains("not a finished backup"));
        let db = Connection::open(dir.path().join(DB)).unwrap();
        crate::base::db::migrate(&db, crate::base::db::MIGRATIONS).unwrap();
        db.execute_batch("INSERT INTO team VALUES ('t','T','x'); INSERT INTO project (id, name, created_at, team_id) VALUES ('p','P','x','t');")
            .unwrap();
        let h = sha(b"x");
        db.execute("INSERT INTO blob (project_id, hash, size, added_at) VALUES ('p', ?, 1, 'x')", [&h])
            .unwrap();
        drop(db);
        let mark = Mark {
            created_at: "2026-12-01T00:00:00.000Z".into(),
            schema: 4,
            docs: 0,
            blobs: 1,
            bytes: 1,
            missing_blobs: vec![],
        };
        fs::write(dir.path().join(MARK), serde_json::to_string(&mark).unwrap()).unwrap();
        assert!(check(dir.path(), false).unwrap_err().contains("1 blob is missing"));
        fs::create_dir_all(dir.path().join("blobs").join(&h[..2])).unwrap();
        fs::write(blob_path(dir.path(), &h), b"not x").unwrap();
        assert!(check(dir.path(), false).is_ok(), "a shallow check only looks for the file");
        assert!(check(dir.path(), true).is_err(), "a deep one hashes it");
    }
}
