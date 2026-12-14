//! The journal and the index: the same files, schema and checks. A fresh journal takes the
//! schema a fresh earlier engine leaves (`assets/journal.sql`); one at this schema opens as it is; a newer one is refused
//! as `openDb` refuses it; an older one is brought up to date by `upgrade` (`migrate.rs`: the earlier engine's steps).

use rusqlite::Connection;
use std::path::{Path, PathBuf};

pub const JOURNAL_SQL: &str = include_str!("../../assets/journal.sql");
pub const INDEX_SQL: &str = include_str!("../../assets/index.sql");

/// The `-- user_version N` line of a schema asset.
pub fn asset_version(sql: &str) -> i64 {
    sql.lines()
        .find_map(|l| l.strip_prefix("-- user_version "))
        .and_then(|v| v.trim().parse().ok())
        .expect("a schema asset names its version")
}

pub fn schema_version() -> i64 {
    asset_version(JOURNAL_SQL)
}

/// `index.sqlite` beside `journal.sqlite`, else `<name>.index.sqlite` (`indexFileFor`).
pub fn index_file_for(journal: &Path) -> PathBuf {
    let base = journal.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let name = if base == "journal.sqlite" {
        "index.sqlite".to_string()
    } else {
        format!("{}.index.sqlite", base.trim_end_matches(".sqlite"))
    };
    journal.with_file_name(name)
}

fn version(db: &Connection, schema: &str) -> rusqlite::Result<i64> {
    db.query_row(&format!("PRAGMA {schema}.user_version"), [], |r| r.get(0))
}

#[cfg_attr(not(unix), allow(unused_variables))]
fn keep_own(file: &Path) {
    #[cfg(unix)]
    if file.exists() {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(file, std::fs::Permissions::from_mode(0o600));
    }
}

fn drop_file(file: &Path) {
    for s in ["", "-wal", "-shm", "-journal"] {
        let mut p = file.as_os_str().to_owned();
        p.push(s);
        let _ = std::fs::remove_file(PathBuf::from(p));
    }
}

/// An ISO time as `toISOString` writes it.
pub fn iso_now() -> String {
    iso(std::time::SystemTime::now())
}

pub fn iso(t: std::time::SystemTime) -> String {
    let d = t.duration_since(std::time::UNIX_EPOCH).unwrap_or_default();
    let date = crate::web::http_date(t);
    // "Tue, 01 Dec 2026 10:00:00 GMT" → 2026-12-01T10:00:00.000Z
    let p: Vec<&str> = date.split_whitespace().collect();
    let month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
        .iter()
        .position(|m| *m == p[2])
        .unwrap_or(0)
        + 1;
    format!("{}-{:02}-{}T{}.{:03}Z", p[3], month, p[1], p[4], d.subsec_millis())
}

/// The statements of a schema asset, marks with `:now` filled in.
pub(super) fn run_asset(db: &Connection, sql: &str) -> rusqlite::Result<()> {
    let body: String = sql.lines().filter(|l| !l.starts_with("--")).collect::<Vec<_>>().join("\n");
    db.execute_batch(&body.replace(":now", &format!("'{}'", iso_now())))
}

/// `journal.sqlite` missing beside a `lanka.sqlite` from before step C7: that file becomes the journal (checkpointed first).
fn adopt_single_db(journal: &Path) {
    let old = journal.with_file_name("lanka.sqlite");
    if !journal.file_name().is_some_and(|n| n == "journal.sqlite") || journal.exists() || !old.exists() {
        return;
    }
    if let Ok(d) = Connection::open(&old) {
        let _ = d.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()));
    }
    for s in ["-wal", "-shm"] {
        let mut p = old.as_os_str().to_owned();
        p.push(s);
        let _ = std::fs::remove_file(PathBuf::from(p));
    }
    let _ = std::fs::rename(&old, journal);
}

/// Opens the journal at `file` with the index attached as `idx`, brought up to this version's schema.
pub fn open_db(file: &Path) -> Result<Connection, String> {
    let db = open_db_raw(file)?;
    upgrade(&db, file)?;
    Ok(db)
}

/// Opens the journal as it is: a fresh one is made, a newer one refused, an older one left for `upgrade` (the caller moves
/// what the steps drop first: the person from the accounts, saved canvas states, a backup).
pub fn open_db_raw(file: &Path) -> Result<Connection, String> {
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    adopt_single_db(file);
    let db = Connection::open(file).map_err(|e| e.to_string())?;
    let found = version(&db, "main").map_err(|e| e.to_string())?;
    let known = schema_version();
    if found > known {
        return Err(format!(
            "The database at {} is from a newer Lanka (schema {found}; this version knows {known}). Run the newer version, or restore a backup from before it.",
            file.display()
        ));
    }
    let fresh = found == 0
        && db
            .query_row("SELECT count(*) FROM sqlite_master", [], |r| r.get::<_, i64>(0))
            .map_err(|e| e.to_string())?
            == 0;
    keep_own(file);
    db.execute_batch("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;")
        .map_err(|e| e.to_string())?;
    if fresh {
        db.execute_batch("BEGIN IMMEDIATE").map_err(|e| e.to_string())?;
        run_asset(&db, JOURNAL_SQL).map_err(|e| e.to_string())?;
        db.execute_batch(&format!("PRAGMA user_version = {known}; COMMIT")).map_err(|e| e.to_string())?;
        keep_own(file);
    }
    attach_index(&db, &index_file_for(file))?;
    Ok(db)
}

/// An older journal waiting for `upgrade` (one at version 0 with tables counts as version 1).
pub fn upgrade_pending(db: &Connection) -> bool {
    version(db, "main").is_ok_and(|v| v < schema_version())
}

fn any_rows(db: &Connection, table: &str, filter: &str) -> bool {
    let has = db
        .query_row("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1", [table], |_| Ok(()))
        .is_ok();
    has && db.query_row(&format!("SELECT 1 FROM {table} WHERE {filter} LIMIT 1"), [], |_| Ok(())).is_ok()
}

/// Rows older Lanka kept in tables that move into docs at start (steps C3, C4, C5): per mark, what still waits.
pub(crate) fn rows_waiting(db: &Connection) -> Vec<(&'static str, &'static str)> {
    let col = |t: &str, c: &str| db.query_row("SELECT 1 FROM pragma_table_info(?1) WHERE name = ?2", [t, c], |_| Ok(())).is_ok();
    let settings = |t: &str| {
        (col(t, "estimate_unit") && any_rows(db, t, "estimate_unit = 'hours'"))
            || (col(t, "auto_done") && any_rows(db, t, "auto_done"))
            || (col(t, "watch_off") && any_rows(db, t, "watch_off"))
    };
    let mut out = vec![];
    if any_rows(db, "comment", "1") || any_rows(db, "vote", "1") {
        out.push(("project_docs_rows", "comments and votes into the project docs"));
    }
    if settings("project") || settings("project_gone") || any_rows(db, "milestone", "1") || any_rows(db, "canvas_trash", "1") {
        out.push(("project_docs_c4", "project settings, milestones and the trash into the project docs"));
    }
    if any_rows(db, "notification", "1")
        || any_rows(db, "notify_level", "1")
        || any_rows(db, "notify_unfollow", "1")
        || any_rows(db, "agent_chat", "1")
        || any_rows(db, "canvas_seen", "1")
        || any_rows(
            db,
            "user_pref",
            "key IN ('digest', 'look', 'onboarding', 'desktop_agent_thinking', 'digest_at') OR key LIKE 'code_folder:%' OR key LIKE 'features_seen:%'",
        )
    {
        out.push(("me_docs_c5", "agent chats, notifications and your settings into your own doc"));
    }
    out
}

/// Brings the journal up to this version's schema (`migrate`). What older Lanka kept as rows and moves into docs at start
/// (comments, votes, milestones, notifications, chats, prefs: steps C3 to C5) waits for `Engine::move_rows_into_docs`.
pub fn upgrade(db: &Connection, _file: &Path) -> Result<(), String> {
    if !upgrade_pending(db) {
        return Ok(());
    }
    let found = version(db, "main").map_err(|e| e.to_string())?;
    super::migrate::migrate(db, found)?;
    Ok(())
}

/// `resetIndex`: the index detached, its file deleted, a fresh one attached.
pub fn reset_index(db: &Connection, file: &Path) -> Result<(), String> {
    db.execute_batch("DETACH DATABASE idx").map_err(|e| e.to_string())?;
    drop_file(file);
    attach_index(db, file)
}

/// Attaches the index; one that is damaged or of another version is deleted first.
fn attach_index(db: &Connection, file: &Path) -> Result<(), String> {
    let attach = || db.execute("ATTACH DATABASE ?1 AS idx", [file.to_string_lossy()]);
    let want = asset_version(INDEX_SQL);
    let usable = || {
        let v = version(db, "idx").unwrap_or(-1);
        let check: String = db.query_row("PRAGMA idx.quick_check", [], |r| r.get(0)).unwrap_or_default();
        (v == 0 || v == want) && check == "ok"
    };
    if attach().is_err() {
        drop_file(file);
        attach().map_err(|e| e.to_string())?;
    }
    if !usable() {
        let _ = db.execute_batch("DETACH DATABASE idx");
        drop_file(file);
        attach().map_err(|e| e.to_string())?;
    }
    db.execute_batch("PRAGMA idx.journal_mode = WAL").map_err(|e| e.to_string())?;
    let empty = db
        .query_row("SELECT count(*) FROM idx.sqlite_master", [], |r| r.get::<_, i64>(0))
        .map_err(|e| e.to_string())?
        == 0;
    if empty {
        // The asset names its tables bare: they go to idx as the only schema being made
        let body: String = INDEX_SQL.lines().filter(|l| !l.starts_with("--")).collect::<Vec<_>>().join("\n");
        db.execute_batch(&qualify(&body, "idx")).map_err(|e| e.to_string())?;
    }
    db.execute_batch(&format!("PRAGMA idx.user_version = {want}")).map_err(|e| e.to_string())?;
    keep_own(file);
    Ok(())
}

/// `CREATE TABLE x` / `CREATE VIRTUAL TABLE x` / `CREATE INDEX i ON x` into `schema`.
fn qualify(sql: &str, schema: &str) -> String {
    let mut out = String::new();
    for stmt in sql.split(";\n") {
        let s = stmt.trim();
        if s.is_empty() {
            continue;
        }
        let q = if let Some(rest) = s.strip_prefix("CREATE TABLE ") {
            format!("CREATE TABLE {schema}.{rest}")
        } else if let Some(rest) = s.strip_prefix("CREATE VIRTUAL TABLE ") {
            format!("CREATE VIRTUAL TABLE {schema}.{rest}")
        } else if let Some(rest) = s.strip_prefix("CREATE INDEX ") {
            format!("CREATE INDEX {schema}.{rest}")
        } else if let Some(rest) = s.strip_prefix("CREATE UNIQUE INDEX ") {
            format!("CREATE UNIQUE INDEX {schema}.{rest}")
        } else {
            s.to_string()
        };
        out.push_str(&q);
        out.push_str(";\n");
    }
    out
}

/// `PRAGMA quick_check`: "ok", or what's wrong.
pub fn integrity(db: &Connection) -> String {
    db.query_row("PRAGMA quick_check", [], |r| r.get::<_, String>(0))
        .unwrap_or_else(|_| "no answer".into())
}

pub fn get_setting(db: &Connection, key: &str) -> Option<String> {
    db.query_row("SELECT value FROM app_setting WHERE key = ?1", [key], |r| r.get(0)).ok()
}

pub fn set_setting(db: &Connection, key: &str, value: &str) -> rusqlite::Result<()> {
    db.execute(
        "INSERT INTO app_setting (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
        [key, value],
    )
    .map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn any_table(db: &Connection, name: &str) -> bool {
        db.query_row("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1", [name], |_| Ok(()))
            .is_ok()
    }

    #[test]
    fn a_fresh_journal_takes_the_typescript_schema_and_index() {
        let d = tempfile::tempdir().unwrap();
        let file = d.path().join("journal.sqlite");
        let db = open_db(&file).unwrap();
        assert_eq!(version(&db, "main").unwrap(), schema_version());
        assert_eq!(version(&db, "idx").unwrap(), asset_version(INDEX_SQL));
        assert!(d.path().join("index.sqlite").exists());
        assert_eq!(integrity(&db), "ok");
        assert!(get_setting(&db, "me_docs_c5").is_some_and(|v| v.ends_with('Z')));
        // Only the one-time moves and the cut team icon packs read these: a fresh journal has none of them
        for gone in [
            "notify_level",
            "notify_unfollow",
            "vote",
            "canvas_seen",
            "user_pref",
            "icon_pack",
            "team_icon",
            "agent_chat",
            "agent_chat_message",
            "notification_agent_read",
            "milestone",
            "agent_approval",
        ] {
            assert!(!any_table(&db, gone), "{gone}");
        }
        assert!(rows_waiting(&db).is_empty());
        let tables: i64 = db
            .query_row("SELECT count(*) FROM idx.sqlite_master WHERE name = 'search_fts'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(tables, 1);
        set_setting(&db, "k", "v").unwrap();
        drop(db);
        let db = open_db(&file).unwrap();
        assert_eq!(get_setting(&db, "k").as_deref(), Some("v"));
    }

    #[test]
    fn a_newer_journal_is_refused_and_an_older_one_is_brought_up_to_date() {
        let d = tempfile::tempdir().unwrap();
        let file = d.path().join("journal.sqlite");
        Connection::open(&file)
            .unwrap()
            .execute_batch(&format!("CREATE TABLE t (x); PRAGMA user_version = {}", schema_version() + 1))
            .unwrap();
        assert!(open_db(&file).unwrap_err().contains("is from a newer Lanka"));
        let old = d.path().join("old.sqlite");
        Connection::open(&old)
            .unwrap()
            .execute_batch("CREATE TABLE t (x); PRAGMA user_version = 3")
            .unwrap();
        let db = open_db(&old).unwrap();
        assert_eq!(version(&db, "main").unwrap(), schema_version());
    }

    #[test]
    fn a_damaged_index_starts_over() {
        let d = tempfile::tempdir().unwrap();
        let file = d.path().join("journal.sqlite");
        drop(open_db(&file).unwrap());
        std::fs::write(d.path().join("index.sqlite"), b"not a database at all, not at all").unwrap();
        let db = open_db(&file).unwrap();
        assert_eq!(version(&db, "idx").unwrap(), asset_version(INDEX_SQL));
        assert_eq!(index_file_for(Path::new("/a/db.sqlite")), PathBuf::from("/a/db.index.sqlite"));
    }

    #[test]
    fn times_read_as_to_iso_string_writes_them() {
        let t = std::time::UNIX_EPOCH + std::time::Duration::from_millis(1_796_119_200_042);
        assert_eq!(iso(t), "2026-12-01T10:00:00.042Z");
    }
}
