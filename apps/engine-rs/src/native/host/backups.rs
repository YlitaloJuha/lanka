//! Backups (`host/backups.ts`, `snapshot.ts`): the database, every note and canvas.json, and the uploaded files.
//! Nightly ones are kept for a set number of nights, snapshots between them (every few hours) for two days, manual ones
//! five. Each is built as `<name>.partial` and renamed once complete; unchanged files are hard links into the newest
//! backup; a second folder (`LANKA_BACKUP_COPY`) gets a checked copy. Settings → Backups lists, runs and downloads them.

use super::tar;
use crate::native::Engine;
use crate::native::body::reply;
use axum::Router;
use axum::body::Body;
use axum::extract::{Path as UrlPath, State};
use axum::http::Response;
use axum::routing::get;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

const KINDS: [&str; 4] = ["nightly", "snapshot", "manual", "update"];
const PARTIAL: &str = ".partial";
const MARK: &str = "backup.json";
const MANUAL_KEEP: u64 = 5;
const SNAPSHOT_SPAN_HOURS: u64 = 48;
const SLACK_MS: u64 = 2 * 60_000;

/// One backup at a time.
static TURN: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// `LANKA_BACKUPS`, else `backups/` in the data folder.
pub fn backups_dir(data: &Path) -> PathBuf {
    std::env::var("LANKA_BACKUPS")
        .ok()
        .filter(|v| !v.is_empty())
        .map_or_else(|| data.join("backups"), |v| std::path::absolute(v).unwrap_or_default())
}

fn copy_dir() -> Option<PathBuf> {
    std::env::var("LANKA_BACKUP_COPY")
        .ok()
        .filter(|v| !v.is_empty())
        .map(|v| std::path::absolute(v).unwrap_or_default())
}

fn keep_private(p: &Path, mode: u32) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(p, std::fs::Permissions::from_mode(mode));
    }
    let _ = (p, mode);
}

/// A backup's time from its name (`nightly-2026-10-16T03-00-00-000Z`), as ISO.
fn time_of(name: &str) -> Option<String> {
    let at = name.find(|c: char| c.is_ascii_digit())?;
    let s = &name[at..];
    let b = s.as_bytes();
    let ok = b.len() >= 24 && b[10] == b'T' && b[13] == b'-' && b[16] == b'-' && b[19] == b'-' && b[23] == b'Z';
    ok.then(|| format!("{}T{}:{}:{}.{}Z", &s[..10], &s[11..13], &s[14..16], &s[17..19], &s[20..23]))
}

fn dir_size(dir: &Path) -> u64 {
    std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| match e.file_type() {
            Ok(t) if t.is_dir() => dir_size(&e.path()),
            Ok(t) if t.is_file() => e.metadata().map_or(0, |m| m.len()),
            _ => 0,
        })
        .sum()
}

fn iso_of(t: std::time::SystemTime) -> String {
    crate::native::db::iso(t)
}

/// The backups in a folder, newest first.
pub fn list(dir: &Path) -> Vec<Value> {
    let mut out: Vec<Value> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().into_string().ok()?;
            let kind = KINDS.iter().find(|k| name.starts_with(&format!("{k}-")))?;
            if name.ends_with(PARTIAL) || !e.file_type().ok()?.is_dir() {
                return None;
            }
            let at = time_of(&name).or_else(|| e.metadata().ok()?.modified().ok().map(iso_of))?;
            Some(json!({ "name": name, "kind": kind, "at": at, "bytes": dir_size(&e.path()) }))
        })
        .collect();
    out.sort_by(|a, b| b["at"].as_str().cmp(&a["at"].as_str()));
    out
}

/// core `keyId`: HMAC-SHA256 of `lanka/key-id` with the key, base64url, 16 characters.
fn key_id(key: &str) -> String {
    use base64::Engine as _;
    let mut k = key.as_bytes().to_vec();
    if k.len() > 64 {
        k = Sha256::digest(&k).to_vec();
    }
    k.resize(64, 0);
    let ipad: Vec<u8> = k.iter().map(|b| b ^ 0x36).collect();
    let opad: Vec<u8> = k.iter().map(|b| b ^ 0x5c).collect();
    let inner = Sha256::digest([ipad.as_slice(), b"lanka/key-id"].concat());
    let mac = Sha256::digest([opad.as_slice(), inner.as_slice()].concat());
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(mac)[..16].to_string()
}

/// Half-written files: atomic-write temps and uploads in progress.
fn skipped(name: &str) -> bool {
    name.ends_with(".tmp") || name.ends_with(".upload")
}

/// A checked copy of a SQLite file (`VACUUM INTO`, then `quick_check`); its schema version.
fn copy_db(from: &Path, to: &Path) -> Result<i64, String> {
    let src = rusqlite::Connection::open_with_flags(from, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(|e| e.to_string())?;
    src.execute("VACUUM INTO ?1", [to.to_string_lossy()]).map_err(|e| e.to_string())?;
    drop(src);
    let copy = rusqlite::Connection::open_with_flags(to, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY).map_err(|e| e.to_string())?;
    let check: String = copy.query_row("PRAGMA quick_check", [], |r| r.get(0)).map_err(|e| e.to_string())?;
    if check != "ok" {
        return Err(format!("The database copy failed its check: {check}"));
    }
    copy.query_row("PRAGMA user_version", [], |r| r.get(0)).map_err(|e| e.to_string())
}

fn same_file(src: &Path, old: &Path) -> std::io::Result<bool> {
    use std::io::Read;
    let mut current = std::fs::File::open(src)?;
    let mut previous = std::fs::File::open(old)?;
    if current.metadata()?.len() != previous.metadata()?.len() {
        return Ok(false);
    }
    let mut a = [0; 16 * 1024];
    let mut b = [0; 16 * 1024];
    loop {
        let n = current.read(&mut a)?;
        if n == 0 {
            return Ok(previous.read(&mut b)? == 0);
        }
        previous.read_exact(&mut b[..n])?;
        if a[..n] != b[..n] {
            return Ok(false);
        }
    }
}

/// Copies a folder tree; a file unchanged since the same path in `prev` becomes a hard link to it. The file count.
fn copy_tree(from: &Path, to: &Path, prev: Option<&Path>) -> std::io::Result<u64> {
    let entries: Vec<std::fs::DirEntry> = match std::fs::read_dir(from) {
        Ok(r) => r.flatten().collect(),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(0),
        Err(e) => return Err(e),
    };
    if entries.is_empty() {
        return Ok(0);
    }
    std::fs::create_dir_all(to)?;
    let mut n = 0;
    for e in entries {
        let name = e.file_name();
        let (src, dst) = (e.path(), to.join(&name));
        let old = prev.map(|p| p.join(&name));
        let Ok(kind) = e.file_type() else { continue };
        if kind.is_dir() {
            n += copy_tree(&src, &dst, old.as_deref())?;
        } else if kind.is_file() && !skipped(&name.to_string_lossy()) {
            // One deleted meanwhile is left out; any other failure fails the backup
            let failed = |e: std::io::Error| std::io::Error::new(e.kind(), format!("{}: {e}", src.display()));
            let s = match std::fs::metadata(&src) {
                Ok(s) => s,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
                Err(e) => return Err(failed(e)),
            };
            let linked = old
                .as_ref()
                .is_some_and(|o| same_file(&src, o).unwrap_or(false) && std::fs::hard_link(o, &dst).is_ok());
            if !linked {
                match std::fs::copy(&src, &dst) {
                    Ok(_) => {}
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
                    Err(e) => return Err(failed(e)),
                }
                if let Ok(t) = s.modified() {
                    let _ = std::fs::File::options().write(true).open(&dst).and_then(|f| f.set_modified(t));
                }
            }
            n += 1;
        }
    }
    Ok(n)
}

/// Upload folders and where they go inside a backup's `files/`.
fn upload_dirs(library: &Path, data: &Path) -> Vec<(PathBuf, String)> {
    let mut out = Vec::new();
    fn canvases(root: &Path, rel: &str, projects: bool, out: &mut Vec<(PathBuf, String)>) {
        let mut items: Vec<std::fs::DirEntry> = std::fs::read_dir(root).into_iter().flatten().flatten().collect();
        items.sort_by_key(|e| e.file_name());
        for d in items {
            let name = d.file_name().to_string_lossy().into_owned();
            if !d.file_type().is_ok_and(|t| t.is_dir()) || name.starts_with('.') {
                continue;
            }
            if projects && d.path().join("project.json").exists() {
                canvases(&d.path(), &format!("{rel}/{name}"), false, out);
            } else {
                out.push((d.path().join("files"), format!("{rel}/{name}/files")));
            }
        }
    }
    canvases(library, "library", true, &mut out);
    canvases(&library.join(".trash"), "library/.trash", false, &mut out);
    out.push((data.join("comment-files"), "comment-files".into()));
    out.push((data.join("ydocs"), "ydocs".into()));
    out
}

impl Engine {
    /// `takeSnapshot`: a backup into `dir`, built as `.partial`: the database first, then the notes, then the files.
    pub(super) fn take_snapshot(&self, dir: &Path, prev: Option<&Path>) -> Result<(), String> {
        let tmp = PathBuf::from(format!("{}{PARTIAL}", dir.display()));
        let _ = std::fs::remove_dir_all(&tmp);
        std::fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
        keep_private(dir.parent().expect("a folder"), 0o700);
        keep_private(&tmp, 0o700);
        let made = (|| -> Result<(), String> {
            let copy = tmp.join("journal.sqlite");
            let schema = copy_db(&self.config.db, &copy)?;
            keep_private(&copy, 0o600);
            let notes = tmp.join("library.tar.gz");
            let library = &self.config.library;
            let parent = library.parent().expect("a folder");
            let only = library.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            // A canvas's uploads (copied below) and half-written files; a canvas itself may be called "files" or "x.tmp"
            let skip = |rel: &str, dir: bool| {
                let name = rel.rsplit('/').next().unwrap_or(rel);
                if dir {
                    name == "files" && parent.join(rel).with_file_name(crate::native::folders::MANIFEST).is_file()
                } else {
                    skipped(name)
                }
            };
            let out = std::fs::File::create(&notes).map_err(|e| e.to_string())?;
            tar::pack(
                parent,
                out,
                &tar::Options {
                    only: Some(&only),
                    skip: &skip,
                    backup: true,
                    live: true,
                },
            )
            .map_err(|e| e.to_string())?;
            let mut files = 0;
            for (from, rel) in upload_dirs(library, &self.config.data) {
                files += copy_tree(&from, &tmp.join("files").join(&rel), prev.map(|p| p.join("files").join(&rel)).as_deref()).map_err(|e| e.to_string())?;
            }
            keep_private(&notes, 0o600);
            tar::check(&notes).map_err(|e| e.to_string())?;
            let mark = json!({ "at": crate::native::db::iso_now(), "schema": schema, "files": files, "key": key_id(&self.key) });
            std::fs::write(tmp.join(MARK), format!("{}\n", crate::native::text::js_stringify_pretty(&mark))).map_err(|e| e.to_string())?;
            std::fs::rename(&tmp, dir).map_err(|e| e.to_string())
        })();
        if made.is_err() {
            let _ = std::fs::remove_dir_all(&tmp);
        }
        made
    }

    fn keep_of(&self, kind: &str) -> u64 {
        let s = crate::native::settings::get(&self.db.lock().expect("db"), &self.config);
        match kind {
            "nightly" => s["backupKeep"].as_u64().unwrap_or(14),
            "snapshot" => 2u64.max(SNAPSHOT_SPAN_HOURS.div_ceil(s["snapshotHours"].as_u64().unwrap_or(4).max(1))),
            _ => MANUAL_KEEP,
        }
    }

    /// One backup (the caller holds the backup turn); a failure is kept until one succeeds.
    pub fn run_backup(&self, kind: &str) -> Result<Value, String> {
        let made = self.make_backup(kind);
        let db = self.db.lock().expect("db");
        match &made {
            Ok(_) => {
                let _ = db.execute("DELETE FROM app_setting WHERE key = 'backup_failure'", []);
            }
            Err(m) => {
                let _ = crate::native::db::set_setting(&db, "backup_failure", &json!({ "at": crate::native::db::iso_now(), "message": m }).to_string());
            }
        }
        made
    }

    fn make_backup(&self, kind: &str) -> Result<Value, String> {
        let root = backups_dir(&self.config.data);
        let name = format!("{kind}-{}", crate::native::db::iso_now().replace([':', '.'], "-"));
        let dir = root.join(&name);
        self.save_all()?;
        std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
        let prev = list(&root)
            .into_iter()
            .find(|b| b["kind"] != "update")
            .and_then(|b| b["name"].as_str().map(|n| root.join(n)));
        self.take_snapshot(&dir, prev.as_deref())?;
        crate::native::data::rotate_epoch(&self.db.lock().expect("db"), &self.config.library)?;
        prune(&root, &format!("{kind}-"), self.keep_of(kind));
        self.copy_out(&name);
        Ok(json!({ "name": name, "kind": kind, "at": crate::native::db::iso_now(), "bytes": dir_size(&dir) }))
    }

    /// Copies a finished backup to the second folder and checks it there; a failure is kept and reported.
    fn copy_out(&self, name: &str) {
        let Some(to) = copy_dir() else { return };
        let from = backups_dir(&self.config.data).join(name);
        let done = (|| -> Result<(), String> {
            std::fs::create_dir_all(&to).map_err(|e| e.to_string())?;
            let prev = list(&to)
                .into_iter()
                .find(|b| b["kind"] != "update")
                .and_then(|b| b["name"].as_str().map(|n| to.join(n)));
            let dir = to.join(name);
            let tmp = PathBuf::from(format!("{}{PARTIAL}", dir.display()));
            let _ = std::fs::remove_dir_all(&tmp);
            std::fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
            keep_private(&to, 0o700);
            keep_private(&tmp, 0o700);
            let copied = (|| -> Result<(), String> {
                copy_db(&from.join("journal.sqlite"), &tmp.join("journal.sqlite"))?;
                keep_private(&tmp.join("journal.sqlite"), 0o600);
                std::fs::copy(from.join("library.tar.gz"), tmp.join("library.tar.gz")).map_err(|e| e.to_string())?;
                keep_private(&tmp.join("library.tar.gz"), 0o600);
                tar::check(&tmp.join("library.tar.gz")).map_err(|e| e.to_string())?;
                copy_tree(&from.join("files"), &tmp.join("files"), prev.as_ref().map(|p| p.join("files")).as_deref()).map_err(|e| e.to_string())?;
                std::fs::copy(from.join(MARK), tmp.join(MARK)).map_err(|e| e.to_string())?;
                let _ = std::fs::remove_dir_all(&dir);
                std::fs::rename(&tmp, &dir).map_err(|e| e.to_string())
            })();
            if copied.is_err() {
                let _ = std::fs::remove_dir_all(&tmp);
            }
            copied?;
            for kind in ["nightly", "snapshot", "manual"] {
                prune(&to, &format!("{kind}-"), self.keep_of(kind));
            }
            Ok(())
        })();
        let db = self.db.lock().expect("db");
        match done {
            Ok(()) => {
                let _ = db.execute("DELETE FROM app_setting WHERE key = 'backup_copy_failure'", []);
            }
            Err(m) => {
                let message = format!("Copying {name} to {} failed: {m}", to.display());
                let _ = crate::native::db::set_setting(
                    &db,
                    "backup_copy_failure",
                    &json!({ "at": crate::native::db::iso_now(), "message": message }).to_string(),
                );
            }
        }
    }

    /// `/api/backups`: the backups, the last failure, the time zone and the second folder's state.
    fn backup_status(&self) -> Value {
        let root = backups_dir(&self.config.data);
        let mut v = json!({ "dir": root.to_string_lossy(), "backups": list(&root) });
        let setting = |k: &str| crate::native::db::get_setting(&self.db.lock().expect("db"), k).and_then(|r| serde_json::from_str::<Value>(&r).ok());
        if let Some(f) = setting("backup_failure") {
            v["failure"] = f;
        }
        v["timeZone"] = json!(iana_time_zone::get_timezone().unwrap_or_else(|_| "UTC".into()));
        if let Some(dir) = copy_dir() {
            let dev = |p: &Path| -> Option<u64> {
                #[cfg(unix)]
                {
                    use std::os::unix::fs::MetadataExt;
                    std::fs::metadata(p).ok().map(|m| m.dev())
                }
                #[cfg(not(unix))]
                {
                    let _ = p;
                    None
                }
            };
            let (a, b) = (dev(&dir), dev(&root).or_else(|| dev(&self.config.data)));
            let mut c = json!({ "dir": dir.to_string_lossy(), "sameDisk": a.is_some() && a == b });
            if let Some(last) = list(&dir).into_iter().find(|x| x["kind"] != "update") {
                c["last"] = json!({ "name": last["name"], "at": last["at"] });
            }
            if let Some(f) = setting("backup_copy_failure") {
                c["failure"] = f;
            }
            c["copying"] = json!(false);
            v["copy"] = c;
        }
        v
    }

    /// The nightly backup once a day at the set hour; between them, a snapshot when the newest is old enough.
    fn backup_tick(&self) {
        let s = crate::native::settings::get(&self.db.lock().expect("db"), &self.config);
        let (hour, today) = local_now();
        let backups = list(&backups_dir(&self.config.data));
        if Some(hour) == s["backupHour"].as_u64() {
            let last = backups.iter().find(|b| b["kind"] == "nightly");
            if last.is_none_or(|b| b["at"].as_str().map(local_day) != Some(today)) {
                let _ = self.run_backup("nightly");
                return;
            }
        }
        let every = s["snapshotHours"].as_u64().unwrap_or(0);
        if every == 0 {
            return;
        }
        let newest = backups
            .iter()
            .find(|b| b["kind"] != "update")
            .and_then(|b| b["at"].as_str().and_then(millis_of));
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64;
        if newest.is_some_and(|at| now.saturating_sub(at) < every * 3_600_000 - SLACK_MS) {
            return;
        }
        let _ = self.run_backup("snapshot");
    }

    /// Clears what never finished and checks every five minutes.
    pub fn start_backups(self: &Arc<Self>) {
        let root = backups_dir(&self.config.data);
        for dir in [Some(root.clone()), copy_dir()].into_iter().flatten() {
            for e in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
                if e.file_name().to_string_lossy().ends_with(PARTIAL) {
                    let _ = std::fs::remove_dir_all(e.path());
                }
            }
        }
        keep_private(&root, 0o700);
        let me = Arc::downgrade(self);
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(Duration::from_secs(300)).await;
                let Some(e) = me.upgrade() else { return };
                let _ = tokio::task::spawn_blocking(move || {
                    let _turn = TURN.lock().unwrap_or_else(|p| p.into_inner());
                    e.backup_tick();
                })
                .await;
            }
        });
    }
}

/// Keeps the newest `keep` (at least one: never the one just made).
fn prune(root: &Path, prefix: &str, keep: u64) {
    let mut names: Vec<String> = std::fs::read_dir(root)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| n.starts_with(prefix) && !n.ends_with(PARTIAL))
        .collect();
    names.sort();
    let drop = names.len().saturating_sub(keep.max(1) as usize);
    for n in &names[..drop] {
        let _ = std::fs::remove_dir_all(root.join(n));
    }
}

/// An ISO time (`2026-10-16T03:00:00.000Z`) in milliseconds since 1970.
fn millis_of(iso: &str) -> Option<u64> {
    let n = |a: usize, b: usize| iso.get(a..b)?.parse::<i64>().ok();
    let (y, m, d, h, mi, s) = (n(0, 4)?, n(5, 7)?, n(8, 10)?, n(11, 13)?, n(14, 16)?, n(17, 19)?);
    let ms = iso
        .get(19..)
        .and_then(|r| r.strip_prefix('.'))
        .and_then(|r| r.get(..3))
        .and_then(|r| r.parse::<i64>().ok())
        .unwrap_or(0);
    // Days from the civil date (Howard Hinnant's algorithm)
    let (y, m) = if m <= 2 { (y - 1, m + 9) } else { (y, m - 3) };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * m + 2) / 5 + d - 1;
    let days = era * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468;
    u64::try_from(((days * 24 + h) * 60 + mi) * 60_000 + s * 1000 + ms).ok()
}

/// The local hour now and today's local date.
fn local_now() -> (u64, (i32, i32, i32)) {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_secs() as i64;
    let tm = local(now);
    (tm.0, (tm.1, tm.2, tm.3))
}

fn local_day(iso: &str) -> (i32, i32, i32) {
    let secs = millis_of(iso).map_or(0, |m| (m / 1000) as i64);
    let tm = local(secs);
    (tm.1, tm.2, tm.3)
}

/// The local (hour, year, month, day) of a Unix time.
fn local(secs: i64) -> (u64, i32, i32, i32) {
    #[cfg(unix)]
    {
        let t: libc::time_t = secs as libc::time_t;
        // SAFETY: localtime_r writes only into the struct given
        let mut tm: libc::tm = unsafe { std::mem::zeroed() };
        unsafe { libc::localtime_r(&t, &mut tm) };
        (tm.tm_hour as u64, tm.tm_year, tm.tm_mon, tm.tm_mday)
    }
    #[cfg(not(unix))]
    {
        let days = secs.div_euclid(86_400);
        (((secs.rem_euclid(86_400)) / 3600) as u64, 0, 0, days as i32)
    }
}

// --- Routes ---

type Shared = State<Arc<Engine>>;

async fn status(State(e): Shared) -> Response<Body> {
    let e2 = e.clone();
    let v = tokio::task::spawn_blocking(move || e2.backup_status()).await.unwrap_or(Value::Null);
    reply(200, &v)
}

async fn run_now(State(e): Shared) -> Response<Body> {
    let made = tokio::task::spawn_blocking(move || {
        let _turn = TURN.lock().unwrap_or_else(|p| p.into_inner());
        e.run_backup("manual")
    })
    .await;
    match made {
        Ok(Ok(info)) => reply(201, &info),
        Ok(Err(m)) => crate::native::body::Fail::new(500, m).reply(),
        Err(m) => crate::native::body::Fail::new(500, m.to_string()).reply(),
    }
}

/// Writes into a channel of chunks: the archive streams as it's made.
struct Chunks(tokio::sync::mpsc::Sender<Result<Vec<u8>, std::io::Error>>);

impl std::io::Write for Chunks {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.0
            .blocking_send(Ok(buf.to_vec()))
            .map_err(|_| std::io::Error::other("the download stopped"))?;
        Ok(buf.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

async fn download(State(e): Shared, UrlPath(name): UrlPath<String>) -> Response<Body> {
    let root = backups_dir(&e.config.data);
    if !list(&root).iter().any(|b| b["name"] == name.as_str()) {
        return reply(404, &json!({ "error": "No such backup" }));
    }
    let (tx, mut rx) = tokio::sync::mpsc::channel::<Result<Vec<u8>, std::io::Error>>(8);
    let only = name.clone();
    tokio::task::spawn_blocking(move || {
        let skip = |_: &str, _: bool| false;
        let err = tx.clone();
        if let Err(e) = tar::pack(
            &root,
            Chunks(tx),
            &tar::Options {
                only: Some(&only),
                skip: &skip,
                backup: true,
                live: false,
            },
        ) {
            let _ = err.blocking_send(Err(e));
        }
    });
    let stream = futures_util::stream::poll_fn(move |cx| rx.poll_recv(cx));
    let mut r = Response::new(Body::from_stream(stream));
    r.headers_mut().insert("content-type", "application/gzip".parse().expect("a header"));
    if let Ok(v) = format!("attachment; filename=\"lanka-{name}.tar.gz\"").parse() {
        r.headers_mut().insert("content-disposition", v);
    }
    r
}

pub fn router() -> Router<Arc<Engine>> {
    Router::new()
        .route("/api/backups", get(status).post(run_now))
        .route("/api/backups/{name}/download", get(download))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_times_and_key_ids() {
        assert_eq!(time_of("nightly-2026-10-16T03-00-00-000Z").as_deref(), Some("2026-10-16T03:00:00.000Z"));
        assert_eq!(time_of("manual-x"), None);
        // Node: createHmac('sha256', 'k').update('lanka/key-id').digest('base64url').slice(0, 16)
        assert_eq!(key_id("k"), "WZotAkNAnNiyJMhz");
        assert_eq!(millis_of("1970-01-02T00:00:01.500Z"), Some(86_401_500));
        assert_eq!(millis_of("2026-12-02T10:00:00Z"), Some(1_796_205_600_000));
    }

    #[tokio::test]
    async fn canvases_named_like_what_a_backup_leaves_out_are_kept() {
        use crate::native::testing::{canvas_in, open};
        let dir = tempfile::tempdir().expect("a dir");
        let e = open(dir.path());
        let project = e.create_project("Plan");
        let folders: Vec<String> = ["files", "x.tmp", "Notes"]
            .iter()
            .map(|t| e.canvas_folder(&canvas_in(&e, &project, "Plan", t)).expect("a folder"))
            .collect();
        let lib = &e.config.library;
        for (folder, file) in [(&folders[0], "a.png"), (&folders[2], "b.png"), (&folders[2], "c.png.upload")] {
            std::fs::create_dir_all(lib.join(folder).join("files")).expect("files");
            std::fs::write(lib.join(folder).join("files").join(file), "x").expect("an upload");
        }
        let out = dir.path().join("backup");
        e.take_snapshot(&out, None).expect("a backup");
        let names = tar::check(&out.join("library.tar.gz")).expect("a tar");
        for f in &folders {
            assert!(names.contains(&format!("library/{f}/canvas.json")), "{f} in {names:?}");
        }
        assert!(!names.iter().any(|n| n.ends_with(".png") || n.ends_with(".upload")), "{names:?}");
        assert!(out.join("files/library").join(&folders[0]).join("files/a.png").exists());
        assert!(out.join("files/library").join(&folders[2]).join("files/b.png").exists());
        assert!(!out.join("files/library").join(&folders[2]).join("files/c.png.upload").exists());
    }

    #[test]
    fn incremental_backup_keeps_equal_length_edits_with_the_same_timestamp() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("source");
        let first = dir.path().join("first");
        let second = dir.path().join("second");
        std::fs::create_dir(&source).unwrap();
        for name in ["picture.webp", "canvas.C1.bin"] {
            std::fs::write(source.join(name), b"before").unwrap();
        }
        copy_tree(&source, &first, None).unwrap();
        for name in ["picture.webp", "canvas.C1.bin"] {
            let time = first.join(name).metadata().unwrap().modified().unwrap();
            let file = source.join(name);
            std::fs::write(&file, b"after!").unwrap();
            std::fs::File::options().write(true).open(file).unwrap().set_modified(time).unwrap();
        }
        copy_tree(&source, &second, Some(&first)).unwrap();
        for name in ["picture.webp", "canvas.C1.bin"] {
            assert_eq!(std::fs::read(first.join(name)).unwrap(), b"before");
            assert_eq!(std::fs::read(second.join(name)).unwrap(), b"after!");
        }
    }

    #[test]
    fn a_file_that_fails_to_copy_fails_the_copy() {
        let d = tempfile::tempdir().expect("a dir");
        let from = d.path().join("from");
        std::fs::create_dir_all(&from).expect("from");
        std::fs::write(from.join("a.png"), "a").expect("a");
        std::fs::write(from.join("b.png"), "b").expect("b");
        assert_eq!(copy_tree(&from, &d.path().join("to"), None).expect("a copy"), 2);
        let blocked = d.path().join("blocked");
        std::fs::create_dir_all(blocked.join("b.png")).expect("in the way");
        assert!(copy_tree(&from, &blocked, None).is_err());
    }

    #[tokio::test]
    async fn a_backup_saves_a_canvas_in_its_turn() {
        use crate::native::testing::{canvas_in, open};
        let dir = tempfile::tempdir().expect("a dir");
        let e = Arc::new(open(dir.path()));
        let project = e.create_project("Plan");
        let id = canvas_in(&e, &project, "Plan", "A");
        let d = e.open_canvas(&id).expect("a canvas");
        d.lock().expect("doc").touch();
        let turn = e.canvas_turns.lock().expect("turns");
        let backup = std::thread::spawn({
            let e = e.clone();
            move || e.make_backup("manual")
        });
        // The background save has the turn: the backup waits for it
        std::thread::sleep(Duration::from_millis(300));
        assert!(d.lock().expect("doc").is_dirty());
        drop(turn);
        backup.join().expect("the backup").expect("a backup");
        assert!(!d.lock().expect("doc").is_dirty());
    }
}
