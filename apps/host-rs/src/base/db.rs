//! The host's SQLite (`host.sqlite`): accounts, devices and sessions, teams, projects and members, invites, the blob index and each doc's merged Yjs state.
//! Migrations by `PRAGMA user_version`; a newer database is refused.

use rusqlite::{Connection, OptionalExtension, params};
use std::path::Path;
use std::sync::{Arc, Mutex, MutexGuard};

/// One connection, shared; every call is short.
#[derive(Clone)]
pub struct Db(Arc<Mutex<Connection>>);

impl Db {
    pub fn lock(&self) -> MutexGuard<'_, Connection> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// How many holders share this connection.
    #[cfg(test)]
    pub fn holders(&self) -> usize {
        Arc::strong_count(&self.0)
    }

    /// A block in one transaction (`BEGIN IMMEDIATE`), rolled back on error.
    pub fn tx<T, E: From<rusqlite::Error>>(&self, f: impl FnOnce(&Connection) -> Result<T, E>) -> Result<T, E> {
        let c = self.lock();
        c.execute_batch("BEGIN IMMEDIATE")?;
        match f(&c) {
            Ok(v) => {
                c.execute_batch("COMMIT")?;
                Ok(v)
            }
            Err(e) => {
                let _ = c.execute_batch("ROLLBACK");
                Err(e)
            }
        }
    }
}

pub struct Migration {
    pub version: i64,
    pub up: fn(&Connection) -> rusqlite::Result<()>,
    /// Rebuilds tables others point at: runs with foreign keys off and is checked before it commits.
    pub rebuilds: bool,
}

fn v1(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch(
        r#"
        CREATE TABLE "user" (
          id            TEXT NOT NULL PRIMARY KEY,
          name          TEXT NOT NULL,
          email         TEXT NOT NULL UNIQUE,
          emailVerified INTEGER NOT NULL,
          image         TEXT,
          createdAt     DATE NOT NULL,
          updatedAt     DATE NOT NULL,
          role          TEXT,
          banned        INTEGER,
          banReason     TEXT,
          banExpires    DATE
        );
        CREATE TABLE session (
          id             TEXT NOT NULL PRIMARY KEY,
          expiresAt      DATE NOT NULL,
          token          TEXT NOT NULL UNIQUE,
          createdAt      DATE NOT NULL,
          updatedAt      DATE NOT NULL,
          ipAddress      TEXT,
          userAgent      TEXT,
          userId         TEXT NOT NULL REFERENCES "user" (id) ON DELETE CASCADE,
          impersonatedBy TEXT
        );
        CREATE INDEX session_userId_idx ON session (userId);
        CREATE TABLE account (
          id                    TEXT NOT NULL PRIMARY KEY,
          accountId             TEXT NOT NULL,
          providerId            TEXT NOT NULL,
          userId                TEXT NOT NULL REFERENCES "user" (id) ON DELETE CASCADE,
          accessToken           TEXT,
          refreshToken          TEXT,
          idToken               TEXT,
          accessTokenExpiresAt  DATE,
          refreshTokenExpiresAt DATE,
          scope                 TEXT,
          password              TEXT,
          createdAt             DATE NOT NULL,
          updatedAt             DATE NOT NULL
        );
        CREATE INDEX account_userId_idx ON account (userId);
        CREATE TABLE verification (
          id         TEXT NOT NULL PRIMARY KEY,
          identifier TEXT NOT NULL,
          value      TEXT NOT NULL,
          expiresAt  DATE NOT NULL,
          createdAt  DATE NOT NULL,
          updatedAt  DATE NOT NULL
        );
        CREATE INDEX verification_identifier_idx ON verification (identifier);

        CREATE TABLE project (
          id         TEXT NOT NULL PRIMARY KEY,
          name       TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE TABLE member (
          project_id TEXT NOT NULL REFERENCES project (id) ON DELETE CASCADE,
          user_id    TEXT NOT NULL REFERENCES "user" (id) ON DELETE CASCADE,
          role       TEXT NOT NULL CHECK (role IN ('owner', 'editor', 'viewer')),
          added_at   TEXT NOT NULL,
          PRIMARY KEY (project_id, user_id)
        );
        CREATE INDEX member_user ON member (user_id);

        CREATE TABLE ydoc (
          name       TEXT NOT NULL PRIMARY KEY,
          project_id TEXT NOT NULL,
          state      BLOB NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX ydoc_project ON ydoc (project_id);
        "#,
    )
}

fn v2(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch(
        r#"
        ALTER TABLE project ADD COLUMN deleted_at TEXT;
        CREATE TABLE invite (
          id         TEXT NOT NULL PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES project (id) ON DELETE CASCADE,
          token_hash TEXT NOT NULL UNIQUE,
          role       TEXT NOT NULL CHECK (role IN ('editor', 'viewer')),
          uses_left  INTEGER NOT NULL,
          created_by TEXT,
          created_at TEXT NOT NULL,
          expires_at TEXT NOT NULL,
          revoked_at TEXT
        );
        CREATE INDEX invite_project ON invite (project_id);
        CREATE TABLE blob (
          project_id TEXT NOT NULL REFERENCES project (id) ON DELETE CASCADE,
          hash       TEXT NOT NULL,
          size       INTEGER NOT NULL,
          added_by   TEXT,
          added_at   TEXT NOT NULL,
          PRIMARY KEY (project_id, hash)
        );
        CREATE INDEX blob_hash ON blob (hash);
        "#,
    )
}

/// A Better Auth time (ISO text, or milliseconds) as `toISOString()` writes it.
fn iso_of(v: &rusqlite::types::Value) -> String {
    use rusqlite::types::Value;
    match v {
        Value::Integer(ms) => super::iso(*ms),
        Value::Real(ms) => super::iso(*ms as i64),
        Value::Text(t) => super::parse_ms(t)
            .or_else(|| {
                t.parse::<jiff::civil::DateTime>()
                    .ok()
                    .and_then(|d| d.to_zoned_datetime(jiff::tz::TimeZone::UTC).ok())
                    .map(|d| d.timestamp().as_millisecond())
            })
            .map(super::iso)
            .unwrap_or_else(|| t.clone()),
        _ => super::now_iso(),
    }
}

fn v3(db: &Connection) -> rusqlite::Result<()> {
    let now = super::now_iso();
    db.execute_batch(
        r#"
        CREATE TABLE user_new (
          id         TEXT NOT NULL PRIMARY KEY,
          name       TEXT NOT NULL,
          role       TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
          suspended  INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );
        INSERT INTO user_new (id, name, role, suspended, created_at)
          SELECT id, name, CASE WHEN role = 'admin' THEN 'admin' ELSE 'user' END, COALESCE(banned, 0), createdAt FROM "user";
        CREATE TABLE v1_login (
          user_id TEXT NOT NULL PRIMARY KEY REFERENCES "user" (id) ON DELETE CASCADE,
          email   TEXT NOT NULL UNIQUE COLLATE NOCASE,
          hash    TEXT NOT NULL
        );
        INSERT INTO v1_login (user_id, email, hash)
          SELECT u.id, lower(u.email), a.password FROM "user" u JOIN account a ON a.userId = u.id AND a.providerId = 'credential'
          WHERE a.password IS NOT NULL GROUP BY u.id;
        CREATE TABLE device (
          id         TEXT NOT NULL PRIMARY KEY,
          user_id    TEXT NOT NULL REFERENCES "user" (id) ON DELETE CASCADE,
          name       TEXT NOT NULL,
          public_key TEXT NOT NULL UNIQUE,
          created_at TEXT NOT NULL,
          used_at    TEXT
        );
        CREATE INDEX device_user ON device (user_id);
        CREATE TABLE session_new (
          token_hash TEXT NOT NULL PRIMARY KEY,
          user_id    TEXT NOT NULL REFERENCES "user" (id) ON DELETE CASCADE,
          device_id  TEXT REFERENCES device (id) ON DELETE CASCADE,
          created_at TEXT NOT NULL,
          used_at    TEXT NOT NULL,
          expires_at TEXT NOT NULL
        );
        "#,
    )?;
    {
        let mut q = db.prepare("SELECT token, userId, createdAt, updatedAt, expiresAt FROM session")?;
        let rows: Vec<(String, String, rusqlite::types::Value, rusqlite::types::Value, rusqlite::types::Value)> = q
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)))?
            .collect::<Result<_, _>>()?;
        for (token, user, created, updated, expires) in rows {
            db.execute(
                "INSERT INTO session_new (token_hash, user_id, created_at, used_at, expires_at) VALUES (?, ?, ?, ?, ?)",
                params![super::sha256_hex(token.as_bytes()), user, iso_of(&created), iso_of(&updated), iso_of(&expires)],
            )?;
        }
    }
    db.execute_batch(
        r#"
        DROP TABLE session;
        DROP TABLE account;
        DROP TABLE verification;
        DROP TABLE "user";
        ALTER TABLE user_new RENAME TO "user";
        ALTER TABLE session_new RENAME TO session;
        CREATE INDEX session_user ON session (user_id);
        CREATE TABLE device_invite (
          id            TEXT NOT NULL PRIMARY KEY,
          user_id       TEXT NOT NULL REFERENCES "user" (id) ON DELETE CASCADE,
          kind          TEXT NOT NULL CHECK (kind IN ('device', 'recovery')),
          token_hash    TEXT NOT NULL UNIQUE,
          password_hash TEXT NOT NULL,
          created_at    TEXT NOT NULL,
          expires_at    TEXT NOT NULL,
          used_at       TEXT
        );
        CREATE INDEX device_invite_user ON device_invite (user_id);
        ALTER TABLE invite ADD COLUMN password_hash TEXT;
        "#,
    )?;
    db.execute("UPDATE invite SET revoked_at = ? WHERE revoked_at IS NULL", [now])?;
    Ok(())
}

fn v4(db: &Connection) -> rusqlite::Result<()> {
    let now = super::now_iso();
    db.execute_batch(
        r#"
        CREATE TABLE team (
          id         TEXT NOT NULL PRIMARY KEY,
          name       TEXT NOT NULL UNIQUE COLLATE NOCASE,
          created_at TEXT NOT NULL
        );
        CREATE TABLE team_member (
          team_id  TEXT NOT NULL REFERENCES team (id) ON DELETE CASCADE,
          user_id  TEXT NOT NULL REFERENCES "user" (id) ON DELETE CASCADE,
          role     TEXT NOT NULL CHECK (role IN ('admin', 'member')),
          added_at TEXT NOT NULL,
          PRIMARY KEY (team_id, user_id)
        );
        CREATE INDEX team_member_user ON team_member (user_id);
        ALTER TABLE project ADD COLUMN team_id TEXT REFERENCES team (id);
        CREATE TABLE invite_new (
          id            TEXT NOT NULL PRIMARY KEY,
          team_id       TEXT NOT NULL REFERENCES team (id) ON DELETE CASCADE,
          project_id    TEXT REFERENCES project (id) ON DELETE CASCADE,
          token_hash    TEXT NOT NULL UNIQUE,
          password_hash TEXT,
          role          TEXT CHECK (role IN ('editor', 'viewer')),
          uses_left     INTEGER NOT NULL,
          created_by    TEXT,
          created_at    TEXT NOT NULL,
          expires_at    TEXT NOT NULL,
          revoked_at    TEXT
        );
        "#,
    )?;
    let someone: i64 = db.query_row(r#"SELECT (SELECT COUNT(*) FROM "user") + (SELECT COUNT(*) FROM project)"#, [], |r| r.get(0))?;
    if someone > 0 {
        let team = "team";
        db.execute("INSERT INTO team (id, name, created_at) VALUES (?, 'Team', ?)", params![team, now])?;
        db.execute("UPDATE project SET team_id = ?", [team])?;
        db.execute(
            r#"INSERT INTO team_member (team_id, user_id, role, added_at) SELECT ?, id, CASE WHEN role = 'admin' THEN 'admin' ELSE 'member' END, ? FROM "user""#,
            params![team, now],
        )?;
        db.execute(
            "INSERT INTO invite_new (id, team_id, project_id, token_hash, password_hash, role, uses_left, created_by, created_at, expires_at, revoked_at) \
             SELECT id, ?, project_id, token_hash, password_hash, role, uses_left, created_by, created_at, expires_at, revoked_at FROM invite",
            [team],
        )?;
    }
    db.execute_batch(
        r#"
        DROP TABLE invite;
        ALTER TABLE invite_new RENAME TO invite;
        CREATE INDEX invite_project ON invite (project_id);
        CREATE INDEX invite_team ON invite (team_id);
        CREATE INDEX project_team ON project (team_id);
        "#,
    )
}

fn v5(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch("DROP TABLE IF EXISTS v1_login;")
}

fn v6(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch(
        r#"
        CREATE TABLE workspace_brand (
          team_id TEXT PRIMARY KEY REFERENCES team(id) ON DELETE CASCADE,
          logo    TEXT NOT NULL
        );
        CREATE TABLE host_profile (
          id       INTEGER PRIMARY KEY CHECK(id=1),
          title    TEXT NOT NULL,
          logo     TEXT NOT NULL,
          requests INTEGER NOT NULL
        );
        ALTER TABLE "user" ADD COLUMN contact_email TEXT COLLATE NOCASE;
        CREATE UNIQUE INDEX contact_email ON "user"(contact_email);
        CREATE TABLE access_request (
          id         TEXT NOT NULL PRIMARY KEY,
          name       TEXT NOT NULL,
          email      TEXT NOT NULL UNIQUE COLLATE NOCASE,
          message    TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE TABLE personal_invite (
          id            TEXT NOT NULL PRIMARY KEY,
          name          TEXT NOT NULL,
          email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
          team_id       TEXT NOT NULL REFERENCES team(id) ON DELETE CASCADE,
          project_id    TEXT REFERENCES project(id) ON DELETE CASCADE,
          role          TEXT CHECK (role IN ('viewer', 'editor')),
          token_hash    TEXT NOT NULL UNIQUE,
          password_hash TEXT NOT NULL,
          expires_at    TEXT NOT NULL,
          CHECK ((role IS NULL) = (project_id IS NULL))
        );
        "#,
    )
}

fn v7(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch(
        r#"
        CREATE TABLE password_setup (id INTEGER PRIMARY KEY CHECK(id=1), setup BLOB NOT NULL);
        CREATE TABLE password_record (
            user_id TEXT PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
            record BLOB NOT NULL,
            revision TEXT NOT NULL
        );
        CREATE TABLE password_reset (
            user_id TEXT PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
            id TEXT NOT NULL UNIQUE,
            token_hash TEXT NOT NULL UNIQUE,
            password_hash TEXT NOT NULL,
            expires_at TEXT NOT NULL
        );
    "#,
    )
}

pub const MIGRATIONS: &[Migration] = &[
    Migration {
        version: 1,
        up: v1,
        rebuilds: false,
    },
    Migration {
        version: 2,
        up: v2,
        rebuilds: false,
    },
    Migration {
        version: 3,
        up: v3,
        rebuilds: true,
    },
    Migration {
        version: 4,
        up: v4,
        rebuilds: true,
    },
    Migration {
        version: 5,
        up: v5,
        rebuilds: false,
    },
    Migration {
        version: 6,
        up: v6,
        rebuilds: false,
    },
    Migration {
        version: 7,
        up: v7,
        rebuilds: false,
    },
];

pub const SCHEMA_VERSION: i64 = 7;

fn version_of(db: &Connection) -> rusqlite::Result<i64> {
    db.query_row("PRAGMA user_version", [], |r| r.get(0))
}

/// Brings the schema up to this version's.
pub fn migrate(db: &Connection, steps: &[Migration]) -> Result<(), String> {
    let from = version_of(db).map_err(|e| e.to_string())?;
    let mut steps: Vec<&Migration> = steps.iter().collect();
    steps.sort_by_key(|m| m.version);
    for step in steps.into_iter().filter(|s| s.version > from) {
        let keys: i64 = db.query_row("PRAGMA foreign_keys", [], |r| r.get(0)).map_err(|e| e.to_string())?;
        if step.rebuilds {
            db.execute_batch("PRAGMA foreign_keys = OFF").map_err(|e| e.to_string())?;
        }
        let run = || -> Result<(), String> {
            db.execute_batch("BEGIN IMMEDIATE").map_err(|e| e.to_string())?;
            let done = (|| {
                (step.up)(db).map_err(|e| e.to_string())?;
                if step.rebuilds {
                    let broken: Option<String> = db
                        .query_row("PRAGMA foreign_key_check", [], |r| r.get(0))
                        .optional()
                        .map_err(|e| e.to_string())?;
                    if broken.is_some() {
                        return Err("rows point at rows that are gone".to_string());
                    }
                }
                db.execute_batch(&format!("PRAGMA user_version = {}", step.version))
                    .map_err(|e| e.to_string())?;
                db.execute_batch("COMMIT").map_err(|e| e.to_string())
            })();
            if done.is_err() {
                let _ = db.execute_batch("ROLLBACK");
            }
            done
        };
        let result = run();
        if step.rebuilds {
            let _ = db.execute_batch(&format!("PRAGMA foreign_keys = {}", if keys != 0 { "ON" } else { "OFF" }));
        }
        result.map_err(|e| format!("Database migration to version {} failed: {e}", step.version))?;
    }
    Ok(())
}

/// Opens (or makes) the host's database and brings it up to date.
pub fn open_db(file: &Path) -> Result<Db, String> {
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let db = Connection::open(file).map_err(|e| e.to_string())?;
    let found = version_of(&db).map_err(|e| e.to_string())?;
    if found > SCHEMA_VERSION {
        return Err(format!(
            "The database at {} is from a newer Lanka host (schema {found}; this version knows {SCHEMA_VERSION}). Run the newer version, or restore a backup from before it.",
            file.display()
        ));
    }
    super::lock::set_private(file);
    db.execute_batch("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;")
        .map_err(|e| e.to_string())?;
    migrate(&db, MIGRATIONS)?;
    Ok(Db(Arc::new(Mutex::new(db))))
}

/// An in-memory database for tests.
#[cfg(test)]
pub fn memory() -> Db {
    let db = Connection::open_in_memory().unwrap();
    db.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
    migrate(&db, MIGRATIONS).unwrap();
    Db(Arc::new(Mutex::new(db)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tables(db: &Connection) -> Vec<String> {
        let mut q = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").unwrap();
        q.query_map([], |r| r.get(0)).unwrap().collect::<Result<_, _>>().unwrap()
    }

    #[test]
    fn a_new_database_has_the_whole_schema() {
        let db = memory();
        let c = db.lock();
        assert_eq!(version_of(&c).unwrap(), SCHEMA_VERSION);
        assert_eq!(
            tables(&c),
            [
                "access_request",
                "blob",
                "device",
                "device_invite",
                "host_profile",
                "invite",
                "member",
                "password_record",
                "password_reset",
                "password_setup",
                "personal_invite",
                "project",
                "session",
                "team",
                "team_member",
                "user",
                "workspace_brand",
                "ydoc"
            ]
        );
    }

    #[test]
    fn a_v1_better_auth_database_moves_over() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        migrate(&db, &MIGRATIONS[..2]).unwrap();
        db.execute_batch(
            r#"
            INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt, role, banned) VALUES
              ('u1', 'Ann', 'Ann@Example.com', 1, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', 'admin', 0),
              ('u2', 'Bea', 'bea@example.com', 1, '2026-01-02T00:00:00.000Z', '2026-01-02T00:00:00.000Z', 'user', 1);
            INSERT INTO account (id, accountId, providerId, userId, password, createdAt, updatedAt) VALUES
              ('a1', 'u1', 'credential', 'u1', 'salt:key', '2026-01-01', '2026-01-01');
            INSERT INTO session (id, expiresAt, token, createdAt, updatedAt, userId) VALUES
              ('s1', 1798761600000, 'tok', 1767225600000, 1767225600000, 'u1');
            INSERT INTO project (id, name, created_at) VALUES ('p1', 'Rocket', '2026-01-01T00:00:00.000Z');
            INSERT INTO member (project_id, user_id, role, added_at) VALUES ('p1', 'u1', 'owner', '2026-01-01T00:00:00.000Z');
            INSERT INTO invite (id, project_id, token_hash, role, uses_left, created_at, expires_at) VALUES ('i1', 'p1', 'h', 'editor', 1, 'x', 'y');
            "#,
        )
        .unwrap();
        migrate(&db, MIGRATIONS).unwrap();
        let users: Vec<(String, String, i64)> = db
            .prepare(r#"SELECT id, role, suspended FROM "user" ORDER BY id"#)
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .unwrap()
            .map(|r| r.unwrap())
            .collect();
        assert_eq!(users, [("u1".into(), "admin".into(), 0), ("u2".into(), "user".into(), 1)]);
        assert!(!tables(&db).contains(&"v1_login".to_string()), "the v1 sign-in table is dropped");
        let session: (String, String) = db
            .query_row("SELECT token_hash, expires_at FROM session", [], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap();
        assert_eq!(session, (crate::base::sha256_hex(b"tok"), "2027-01-01T00:00:00.000Z".into()));
        let team: String = db.query_row("SELECT team_id FROM project", [], |r| r.get(0)).unwrap();
        assert_eq!(team, "team");
        let invite: (String, Option<String>) = db
            .query_row("SELECT team_id, revoked_at FROM invite", [], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap();
        assert_eq!(invite.0, "team");
        assert!(invite.1.is_some(), "links from before passwords stop");
        let admins: i64 = db.query_row("SELECT COUNT(*) FROM team_member WHERE role = 'admin'", [], |r| r.get(0)).unwrap();
        assert_eq!(admins, 1);
    }

    #[test]
    fn a_newer_database_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("host.sqlite");
        Connection::open(&file).unwrap().execute_batch("PRAGMA user_version = 99").unwrap();
        assert!(open_db(&file).err().unwrap().contains("newer Lanka host"));
    }

    #[test]
    fn a_failed_step_leaves_the_version() {
        fn bad(db: &Connection) -> rusqlite::Result<()> {
            db.execute_batch("CREATE TABLE x (a); SELECT nope FROM nowhere;")
        }
        let db = Connection::open_in_memory().unwrap();
        migrate(&db, MIGRATIONS).unwrap();
        let err = migrate(
            &db,
            &[Migration {
                version: SCHEMA_VERSION + 1,
                up: bad,
                rebuilds: false,
            }],
        )
        .unwrap_err();
        assert!(err.contains(&format!("version {}", SCHEMA_VERSION + 1)));
        assert_eq!(version_of(&db).unwrap(), SCHEMA_VERSION);
        assert!(!tables(&db).contains(&"x".to_string()));
    }
}
