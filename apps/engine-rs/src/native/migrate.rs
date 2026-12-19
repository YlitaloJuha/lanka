//! The journal's schema steps (`MIGRATIONS` in the earlier engine, keyed by `PRAGMA user_version`), ported whole
//! from step 2: the first numbered Lanka (0.1.0, schema 21) is the oldest a user can hold, but the steps are cheap, every one
//! guards the tables it touches, and a journal from before it (the repo's history has schema 2 on) still opens. After the
//! steps, `converge` adds what a fresh journal has and this one lacks (tables the earlier stores made at their start,
//! columns they added with checked ALTERs), so the result is a fresh journal's schema with the old rows in it.

use super::db::{JOURNAL_SQL, iso, run_asset, schema_version};
use rusqlite::Connection;

type R = rusqlite::Result<()>;

const BASE_SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS app_setting (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS canvas_owner (canvas_id TEXT PRIMARY KEY, user_id TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS project (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL, auto_join INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS canvas_project (canvas_id TEXT PRIMARY KEY, project_id TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS project_gone (id TEXT PRIMARY KEY, name TEXT NOT NULL, auto_join INTEGER NOT NULL DEFAULT 0, deleted_at TEXT NOT NULL);
";

/// The index tables step 49 moves out of the journal, in the groups it copies together (`INDEX_GROUPS`).
const INDEX_TABLES: [&str; 9] = [
    "search_fts",
    "search_canvas",
    "search_node",
    "track_item",
    "track_mark",
    "track_canvas",
    "canvas_lens",
    "node_height",
    "repo_cache",
];
const INDEX_GROUPS: [(&[&str], Option<&str>); 5] = [
    (&["search_fts", "search_canvas", "search_node"], None),
    (&["track_item", "track_mark", "track_canvas"], Some("track_canvas")),
    (&["canvas_lens"], None),
    (&["node_height"], None),
    (&["repo_cache"], None),
];
const DROPPED_47: [&str; 16] = [
    "user_pin",
    "note_link",
    "note_link_canvas",
    "note_link_note",
    "chat_conversation",
    "chat_device",
    "chat_file",
    "chat_key",
    "chat_link",
    "chat_member",
    "chat_message",
    "project_file",
    "project_message",
    "project_reaction",
    "project_read",
    "twoFactor",
];
const ACCESS_TABLES: [&str; 10] = [
    "session",
    "account",
    "verification",
    "user",
    "password_change",
    "user_guest",
    "canvas_role",
    "project_member",
    "project_gone_member",
    "audit_event",
];
const CONTRACT_TABLES: [&str; 4] = ["contract_agreement", "contract_index", "contract_canvas", "contract_shape"];

fn has(db: &Connection, table: &str) -> bool {
    db.query_row("SELECT 1 FROM main.sqlite_master WHERE type = 'table' AND name = ?1", [table], |_| Ok(()))
        .is_ok()
}

fn has_col(db: &Connection, table: &str, col: &str) -> bool {
    has(db, table)
        && db
            .query_row("SELECT 1 FROM pragma_table_info(?1, 'main') WHERE name = ?2", [table, col], |_| Ok(()))
            .is_ok()
}

/// `ALTER TABLE t ADD COLUMN <def>` unless the column is there.
fn add(db: &Connection, table: &str, col: &str, def: &str) -> R {
    if !has(db, table) || has_col(db, table, col) {
        return Ok(());
    }
    db.execute_batch(&format!("ALTER TABLE {table} ADD COLUMN {col} {def}"))
}

fn drop_tables(db: &Connection, tables: &[&str]) -> R {
    for t in tables {
        db.execute_batch(&format!("DROP TABLE IF EXISTS \"{t}\""))?;
    }
    Ok(())
}

/// Step C7's move: each index table's rows into index.sqlite, then the table out of the journal.
fn move_index_out(db: &Connection) -> R {
    let columns = |schema: &str, t: &str| -> Vec<String> {
        let mut st = db.prepare("SELECT name FROM pragma_table_info(?1, ?2)").expect("prepare");
        st.query_map([t, schema], |r| r.get::<_, String>(0))
            .expect("columns")
            .filter_map(Result::ok)
            .collect()
    };
    for (i, (group, reread)) in INDEX_GROUPS.iter().enumerate() {
        let ok = i != 0 || !has(db, "search_tag");
        if !group.iter().all(|t| has(db, t)) || !ok {
            continue;
        }
        let copied = (|| -> R {
            for t in *group {
                let kept = columns("main", t);
                let mut cols: Vec<String> = if *t == "search_fts" { vec!["rowid".into()] } else { vec![] };
                cols.extend(columns("idx", t).into_iter().filter(|c| kept.contains(c)));
                let cols = cols.join(", ");
                db.execute_batch(&format!("INSERT INTO idx.{t} ({cols}) SELECT {cols} FROM main.{t}"))?;
            }
            if let Some(r) = reread {
                db.execute_batch(&format!("UPDATE idx.{r} SET fingerprint = ''"))?;
            }
            Ok(())
        })();
        if copied.is_err() {
            for t in *group {
                db.execute_batch(&format!("DELETE FROM idx.{t}"))?;
            }
        }
    }
    for t in INDEX_TABLES.iter().chain(["search_tag"].iter()) {
        db.execute_batch(&format!("DROP TABLE IF EXISTS main.{t}"))?;
    }
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS index_stamp (kind TEXT NOT NULL, canvas_id TEXT NOT NULL, node_id TEXT NOT NULL, key TEXT NOT NULL, sig TEXT NOT NULL, at TEXT NOT NULL,
           PRIMARY KEY (kind, canvas_id, node_id, key));",
    )
}

/// Step `version`'s change, as `MIGRATIONS` makes it (a step is skipped, not failed, when its table isn't there).
fn up(db: &Connection, version: i64) -> R {
    let track = has(db, "track_item");
    let canvas = has(db, "track_canvas");
    match version {
        2 => {
            add(db, "api_token", "expires_at", "TEXT")?;
            add(db, "api_token", "scope", "TEXT NOT NULL DEFAULT 'write'")
        }
        3 => db.execute_batch(
            "CREATE TABLE project_repo (
              id TEXT PRIMARY KEY, project_id TEXT NOT NULL, provider TEXT NOT NULL DEFAULT 'github', owner TEXT NOT NULL, name TEXT NOT NULL,
              branch TEXT NOT NULL DEFAULT 'main', html_url TEXT NOT NULL, private INTEGER NOT NULL DEFAULT 0, preset TEXT NOT NULL DEFAULT 'activity',
              auth TEXT NOT NULL CHECK (auth IN ('none', 'token')), secret TEXT, feeds TEXT NOT NULL DEFAULT '{}', missing TEXT NOT NULL DEFAULT '[]',
              status TEXT NOT NULL DEFAULT 'syncing', message TEXT, ci TEXT NOT NULL DEFAULT 'none', head_sha TEXT, notified_sha TEXT, alerted TEXT,
              token_expires_at TEXT, rate TEXT, linked_by TEXT NOT NULL, linked_at TEXT NOT NULL, synced_at TEXT);
            CREATE INDEX project_repo_project ON project_repo (project_id);
            CREATE TABLE repo_cache (repo_id TEXT NOT NULL, key TEXT NOT NULL, path TEXT NOT NULL, etag TEXT, body TEXT NOT NULL, hash TEXT NOT NULL, fetched_at TEXT NOT NULL,
              PRIMARY KEY (repo_id, key));",
        ),
        4 => db.execute_batch(
            "CREATE TABLE notify_level (user_id TEXT NOT NULL, project_id TEXT NOT NULL, level TEXT NOT NULL CHECK (level IN ('mentions', 'off')), PRIMARY KEY (user_id, project_id));
            CREATE TABLE notify_unfollow (user_id TEXT NOT NULL, thread_id TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (user_id, thread_id));",
        ),
        5 => db.execute_batch(
            "CREATE TABLE track_item (
              canvas_id TEXT NOT NULL, node_id TEXT NOT NULL, item_key TEXT NOT NULL DEFAULT '', label TEXT NOT NULL, state TEXT, due TEXT, owner TEXT, owner_id TEXT,
              links TEXT NOT NULL DEFAULT '[]', missing INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL, PRIMARY KEY (canvas_id, node_id, item_key));
            CREATE INDEX track_item_owner ON track_item (owner_id);
            CREATE INDEX track_item_due ON track_item (state, due);
            CREATE TABLE track_canvas (canvas_id TEXT PRIMARY KEY, title TEXT NOT NULL, fingerprint TEXT NOT NULL);
            CREATE TABLE change_event (
              id INTEGER PRIMARY KEY AUTOINCREMENT, canvas_id TEXT NOT NULL, node_id TEXT NOT NULL, item_key TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL,
              data TEXT NOT NULL DEFAULT '{}', by_id TEXT, by_name TEXT NOT NULL, at TEXT NOT NULL);
            CREATE INDEX change_event_canvas ON change_event (canvas_id, at);
            CREATE INDEX change_event_at ON change_event (at);",
        ),
        6 => db.execute_batch(
            "CREATE TABLE vote (canvas_id TEXT NOT NULL, node_id TEXT NOT NULL, item_key TEXT NOT NULL DEFAULT '', user_id TEXT NOT NULL, user_name TEXT NOT NULL, at TEXT NOT NULL,
              PRIMARY KEY (canvas_id, node_id, item_key, user_id));
            CREATE INDEX vote_user ON vote (user_id);",
        ),
        7 => db.execute_batch(
            "CREATE TABLE canvas_seen (user_id TEXT NOT NULL, canvas_id TEXT NOT NULL, seen_at TEXT NOT NULL, PRIMARY KEY (user_id, canvas_id));
            CREATE INDEX canvas_seen_canvas ON canvas_seen (canvas_id);
            CREATE TABLE user_pref (user_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (user_id, key));",
        ),
        8 => {
            db.execute_batch(
                "CREATE TABLE watch_sub (
                  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, token_id TEXT NOT NULL, scope TEXT NOT NULL, kinds TEXT NOT NULL, settle_min INTEGER NOT NULL DEFAULT 10,
                  max_wakes INTEGER NOT NULL DEFAULT 20, quiet TEXT, model TEXT, effort TEXT, cursor INTEGER NOT NULL DEFAULT 0, done_ids TEXT NOT NULL DEFAULT '[]',
                  pending TEXT, ring_key TEXT NOT NULL, wakes_day TEXT, wakes INTEGER NOT NULL DEFAULT 0, paused INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL,
                  UNIQUE (user_id, token_id));
                CREATE INDEX watch_sub_ring ON watch_sub (ring_key);
                CREATE TABLE agent_report (
                  id TEXT PRIMARY KEY, sub_id TEXT NOT NULL, user_id TEXT NOT NULL, agent_name TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
                  refs TEXT NOT NULL DEFAULT '[]', importance TEXT NOT NULL DEFAULT 'info' CHECK (importance IN ('info', 'important')), at TEXT NOT NULL, read_at TEXT);
                CREATE INDEX agent_report_user ON agent_report (user_id, at);",
            )?;
            add(db, "project", "watch_off", "INTEGER NOT NULL DEFAULT 0")
        }
        9 => {
            for (c, d) in [("host_id", "TEXT"), ("web_base", "TEXT NOT NULL DEFAULT 'https://github.com'"), ("path", "TEXT"), ("remote_url", "TEXT"), ("credential_kind", "TEXT NOT NULL DEFAULT 'token'")] {
                add(db, "project_repo", c, d)?;
            }
            if has(db, "project_repo") {
                db.execute_batch("UPDATE project_repo SET path = owner || '/' || name, credential_kind = auth")?;
            }
            db.execute_batch(
                "CREATE TABLE git_host (
                  id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('github', 'forgejo', 'gitlab', 'git')), name TEXT NOT NULL, web_base TEXT NOT NULL,
                  api_base TEXT, secret TEXT, added_by TEXT NOT NULL, added_at TEXT NOT NULL);",
            )
        }
        10 => db.execute_batch("CREATE TABLE agent_ring (token_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, key_hash TEXT NOT NULL UNIQUE, made_at TEXT NOT NULL);"),
        11 => {
            add(db, "project", "auto_done", "INTEGER NOT NULL DEFAULT 0")?;
            db.execute_batch(
                "CREATE TABLE auto_done_mark (canvas_id TEXT NOT NULL, node_id TEXT NOT NULL, item_key TEXT NOT NULL, pull INTEGER NOT NULL, at TEXT NOT NULL,
                  PRIMARY KEY (canvas_id, node_id, item_key, pull));",
            )
        }
        12 => db.execute_batch(
            "CREATE TABLE comment_file (
              id TEXT PRIMARY KEY, canvas_id TEXT NOT NULL, comment_id TEXT, uploader TEXT NOT NULL, name TEXT NOT NULL, mime TEXT NOT NULL, bytes INTEGER NOT NULL,
              width INTEGER NOT NULL, height INTEGER NOT NULL, alt TEXT, at TEXT NOT NULL);
            CREATE INDEX comment_file_comment ON comment_file (comment_id);
            CREATE INDEX comment_file_canvas ON comment_file (canvas_id);",
        ),
        13 => db.execute_batch(
            "CREATE TABLE icon_pack (prefix TEXT PRIMARY KEY, title TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL);
            CREATE TABLE team_icon (prefix TEXT NOT NULL, name TEXT NOT NULL, body TEXT NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL, at TEXT NOT NULL, PRIMARY KEY (prefix, name));",
        ),
        14 => db.execute_batch("CREATE TABLE node_height (canvas_id TEXT NOT NULL, node_id TEXT NOT NULL, h INTEGER NOT NULL, at TEXT NOT NULL, PRIMARY KEY (canvas_id, node_id));"),
        15 => db.execute_batch(
            "CREATE TABLE contract_index (
              canvas_id TEXT NOT NULL, node_id TEXT NOT NULL, name TEXT NOT NULL, note TEXT NOT NULL, hash TEXT NOT NULL, parties TEXT NOT NULL DEFAULT '[]',
              counts TEXT NOT NULL DEFAULT '{}', unread INTEGER NOT NULL DEFAULT 0, shapes TEXT NOT NULL DEFAULT '[]', updated_at TEXT NOT NULL, PRIMARY KEY (canvas_id, node_id, name));
            CREATE TABLE contract_canvas (canvas_id TEXT PRIMARY KEY, title TEXT NOT NULL, fingerprint TEXT NOT NULL);",
        ),
        16 => db.execute_batch(
            "CREATE TABLE contract_agreement (
              canvas_id TEXT NOT NULL, node_id TEXT NOT NULL, name TEXT NOT NULL, user_id TEXT NOT NULL, user_name TEXT NOT NULL, hash TEXT NOT NULL, text TEXT NOT NULL,
              seq INTEGER, at TEXT NOT NULL, PRIMARY KEY (canvas_id, node_id, name, user_id));
            CREATE INDEX contract_agreement_user ON contract_agreement (user_id);",
        ),
        18 => db.execute_batch(
            "CREATE TABLE agent_chat (
              id TEXT PRIMARY KEY, user_id TEXT NOT NULL, token_id TEXT NOT NULL, agent_name TEXT NOT NULL, started_at TEXT NOT NULL, ended_at TEXT, delivered_at TEXT);
            CREATE INDEX agent_chat_user ON agent_chat (user_id, token_id);
            CREATE INDEX agent_chat_token ON agent_chat (token_id);
            CREATE TABLE agent_chat_message (
              id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, by_agent INTEGER NOT NULL DEFAULT 0, text TEXT NOT NULL, canvas_id TEXT, area TEXT, at TEXT NOT NULL);
            CREATE INDEX agent_chat_message_chat ON agent_chat_message (chat_id, at);",
        ),
        19 => add(db, "agent_chat", "archived_at", "TEXT"),
        20 => {
            if !has(db, "api_token") {
                return Ok(());
            }
            add(db, "api_token", "source", "TEXT")?;
            db.execute_batch("UPDATE api_token SET source = 'connect' WHERE name LIKE 'Claude Code on %'")
        }
        21 => {
            if !has(db, "contract_index") {
                return Ok(());
            }
            add(db, "contract_index", "source", "TEXT")?;
            db.execute_batch("DELETE FROM contract_canvas")
        }
        23 => {
            if !has(db, "api_token") {
                return Ok(());
            }
            let year = iso(std::time::SystemTime::now() + std::time::Duration::from_secs(365 * 86_400));
            db.execute("UPDATE api_token SET expires_at = ?1 WHERE source = 'connect' AND expires_at IS NULL", [year]).map(|_| ())
        }
        24 => add(db, "comment", "quote", "TEXT"),
        25 => add(db, "comment_file", "pages", "INTEGER"),
        26 => {
            if !track {
                return Ok(());
            }
            add(db, "track_item", "start", "TEXT")?;
            db.execute_batch("DELETE FROM track_canvas")
        }
        27 => db.execute_batch(
            "CREATE TABLE IF NOT EXISTS notification_agent_read (notification_id TEXT NOT NULL, token_id TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (notification_id, token_id));
            CREATE INDEX IF NOT EXISTS notification_agent_read_token ON notification_agent_read (token_id);",
        ),
        29 => {
            if !has(db, "contract_index") {
                return Ok(());
            }
            for c in ["uses", "type_names", "foreign_types"] {
                add(db, "contract_index", c, "TEXT NOT NULL DEFAULT '[]'")?;
            }
            db.execute_batch(
                "CREATE TABLE IF NOT EXISTS contract_shape (canvas_id TEXT NOT NULL, node_id TEXT NOT NULL, key TEXT NOT NULL, label TEXT NOT NULL, contract TEXT NOT NULL,
                  PRIMARY KEY (canvas_id, node_id, key, contract));
                CREATE INDEX IF NOT EXISTS contract_shape_name ON contract_shape (contract);
                DELETE FROM contract_canvas;",
            )
        }
        30 => {
            if !track {
                return Ok(());
            }
            add(db, "track_item", "requirement", "INTEGER NOT NULL DEFAULT 0")?;
            add(db, "track_item", "risk", "TEXT")?;
            add(db, "track_item", "checks", "TEXT NOT NULL DEFAULT '[]'")?;
            db.execute_batch("DELETE FROM track_canvas")
        }
        31 => {
            if !has(db, "contract_index") {
                return Ok(());
            }
            add(db, "contract_index", "lang", "TEXT")?;
            db.execute_batch("DELETE FROM contract_canvas")
        }
        32 => {
            if track {
                add(db, "track_item", "priority", "TEXT")?;
                add(db, "track_item", "estimate", "REAL")?;
                add(db, "track_item", "labels", "TEXT NOT NULL DEFAULT '[]'")?;
                add(db, "track_item", "parent", "TEXT")?;
                add(db, "track_item", "parent_node", "TEXT")?;
                add(db, "track_item", "blocked_by", "TEXT NOT NULL DEFAULT '[]'")?;
                db.execute_batch(
                    "CREATE INDEX IF NOT EXISTS track_item_node ON track_item (node_id);
                    CREATE INDEX IF NOT EXISTS track_item_parent ON track_item (parent_node);
                    DELETE FROM track_canvas;",
                )?;
            }
            add(db, "project", "estimate_unit", "TEXT")
        }
        33 => db.execute_batch(
            "CREATE TABLE IF NOT EXISTS canvas_template (
              canvas_id TEXT PRIMARY KEY, scope TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', by_user TEXT, by_name TEXT NOT NULL DEFAULT '', at TEXT NOT NULL);",
        ),
        35 => {
            if !has(db, "project_repo") {
                return Ok(());
            }
            for (c, d) in [("write_secret", "TEXT"), ("write_by", "TEXT"), ("write_at", "TEXT"), ("write_expires_at", "TEXT"), ("write_missing", "TEXT NOT NULL DEFAULT '[]'")] {
                db.execute_batch(&format!("ALTER TABLE project_repo ADD COLUMN {c} {d}"))?;
            }
            Ok(())
        }
        36 => {
            db.execute_batch(
                "CREATE TABLE IF NOT EXISTS milestone (
                  id TEXT PRIMARY KEY, project_id TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('sprint', 'release')), start TEXT, due TEXT, tag TEXT,
                  goal TEXT, position INTEGER NOT NULL DEFAULT 0, aliases TEXT NOT NULL DEFAULT '[]', closed_at TEXT, closed_by TEXT, shipped_tag TEXT, shipped_url TEXT,
                  created_by TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
                CREATE INDEX IF NOT EXISTS milestone_project ON milestone (project_id, position);
                CREATE TABLE IF NOT EXISTS milestone_event (
                  id INTEGER PRIMARY KEY AUTOINCREMENT, milestone_id TEXT NOT NULL, project_id TEXT NOT NULL, kind TEXT NOT NULL, data TEXT NOT NULL DEFAULT '{}', by_id TEXT,
                  by_name TEXT NOT NULL, at TEXT NOT NULL);
                CREATE INDEX IF NOT EXISTS milestone_event_milestone ON milestone_event (milestone_id, at);
                CREATE INDEX IF NOT EXISTS milestone_event_project ON milestone_event (project_id, at);
                CREATE TABLE IF NOT EXISTS milestone_day (
                  milestone_id TEXT NOT NULL, day TEXT NOT NULL, canvas_id TEXT NOT NULL, items INTEGER NOT NULL, done INTEGER NOT NULL, estimate REAL NOT NULL,
                  estimate_done REAL NOT NULL, late INTEGER NOT NULL, blocked INTEGER NOT NULL, PRIMARY KEY (milestone_id, day, canvas_id));",
            )?;
            if track {
                add(db, "track_item", "milestones", "TEXT NOT NULL DEFAULT '[]'")?;
                db.execute_batch("DELETE FROM track_canvas")?;
            }
            Ok(())
        }
        37 => {
            db.execute_batch(
                "CREATE TABLE IF NOT EXISTS item_flow (
                  canvas_id TEXT NOT NULL, node_id TEXT NOT NULL, item_key TEXT NOT NULL DEFAULT '', label TEXT NOT NULL, created_at TEXT, planned_at TEXT, started_at TEXT,
                  done_at TEXT, removed_at TEXT, estimate REAL, priority TEXT, labels TEXT NOT NULL DEFAULT '[]', PRIMARY KEY (canvas_id, node_id, item_key));
                CREATE INDEX IF NOT EXISTS item_flow_done ON item_flow (done_at);
                CREATE TABLE IF NOT EXISTS milestone_scope (
                  id INTEGER PRIMARY KEY AUTOINCREMENT, milestone_id TEXT NOT NULL, canvas_id TEXT NOT NULL, node_id TEXT NOT NULL, item_key TEXT NOT NULL DEFAULT '',
                  label TEXT NOT NULL, estimate REAL, joined_on TEXT NOT NULL, left_on TEXT);
                CREATE INDEX IF NOT EXISTS milestone_scope_milestone ON milestone_scope (milestone_id, left_on);",
            )?;
            if !has(db, "change_event") {
                return Ok(());
            }
            db.execute_batch(
                "INSERT OR IGNORE INTO item_flow (canvas_id, node_id, item_key, label, created_at, planned_at, started_at, done_at)
                SELECT canvas_id, node_id, item_key, MAX(json_extract(data, '$.label')),
                  MIN(CASE WHEN kind = 'added' THEN at END),
                  COALESCE(MIN(CASE WHEN kind = 'state' AND json_extract(data, '$.from') = 'not-planned' THEN at END), MIN(CASE WHEN kind = 'added' THEN at END)),
                  MIN(CASE WHEN kind = 'state' AND json_extract(data, '$.to') = 'in-progress' THEN at END),
                  MAX(CASE WHEN kind = 'state' AND json_extract(data, '$.to') = 'done' THEN at END)
                FROM change_event WHERE kind IN ('added', 'state') GROUP BY canvas_id, node_id, item_key;",
            )?;
            if !track {
                return Ok(());
            }
            db.execute_batch(
                "UPDATE item_flow SET done_at = NULL WHERE NOT EXISTS (
                  SELECT 1 FROM track_item t WHERE t.canvas_id = item_flow.canvas_id AND t.node_id = item_flow.node_id AND t.item_key = item_flow.item_key AND t.state = 'done');
                UPDATE item_flow SET (label, estimate, priority, labels) = (
                  SELECT t.label, t.estimate, t.priority, t.labels FROM track_item t WHERE t.canvas_id = item_flow.canvas_id AND t.node_id = item_flow.node_id AND t.item_key = item_flow.item_key)
                WHERE EXISTS (SELECT 1 FROM track_item t WHERE t.canvas_id = item_flow.canvas_id AND t.node_id = item_flow.node_id AND t.item_key = item_flow.item_key);",
            )
        }
        38 => db.execute_batch(
            "CREATE TABLE IF NOT EXISTS tracker_item (
              project_id TEXT NOT NULL, source TEXT NOT NULL, key TEXT NOT NULL, canvas_id TEXT NOT NULL, node_id TEXT NOT NULL, data TEXT NOT NULL, imported_at TEXT NOT NULL,
              PRIMARY KEY (project_id, source, key));
            CREATE INDEX IF NOT EXISTS tracker_item_node ON tracker_item (canvas_id, node_id);",
        ),
        39 => {
            db.execute_batch("DROP TABLE IF EXISTS item_flow; DROP TABLE IF EXISTS milestone_scope;")?;
            if !track {
                return Ok(());
            }
            for c in ["requirement", "risk", "checks"] {
                if has_col(db, "track_item", c) {
                    db.execute_batch(&format!("ALTER TABLE track_item DROP COLUMN {c}"))?;
                }
            }
            if canvas {
                db.execute_batch("DELETE FROM track_canvas")?;
            }
            if has(db, "milestone") {
                db.execute_batch("UPDATE milestone SET kind = 'release' WHERE kind = 'sprint'")?;
            }
            if has_col(db, "project", "estimate_unit") {
                db.execute_batch("UPDATE project SET estimate_unit = NULL WHERE estimate_unit IS NOT 'hours'")?;
            }
            Ok(())
        }
        40 => add(db, "agent_chat_message", "run", "TEXT"),
        41 => {
            if !track {
                return Ok(());
            }
            add(db, "track_item", "files", "TEXT NOT NULL DEFAULT '[]'")?;
            if canvas {
                db.execute_batch("DELETE FROM track_canvas")?;
            }
            Ok(())
        }
        42 => db.execute_batch(
            "CREATE TABLE IF NOT EXISTS canvas_lens (canvas_id TEXT NOT NULL, node_id TEXT NOT NULL, key TEXT NOT NULL, label TEXT NOT NULL, target TEXT NOT NULL, PRIMARY KEY (canvas_id, node_id, key));
            CREATE INDEX IF NOT EXISTS canvas_lens_target ON canvas_lens (target);",
        ),
        43 => {
            db.execute_batch(
                "CREATE TABLE IF NOT EXISTS track_mark (canvas_id TEXT NOT NULL, node_id TEXT NOT NULL, item_key TEXT NOT NULL, label TEXT NOT NULL, marks TEXT NOT NULL, updated_at TEXT NOT NULL,
                  PRIMARY KEY (canvas_id, node_id, item_key));",
            )?;
            if !track {
                return Ok(());
            }
            add(db, "track_item", "marks", "TEXT NOT NULL DEFAULT '[]'")?;
            if canvas {
                db.execute_batch("DELETE FROM track_canvas")?;
            }
            Ok(())
        }
        44 => {
            if !has(db, "api_token") {
                return Ok(());
            }
            db.execute_batch("UPDATE api_token SET source = 'local' WHERE source = 'connect' AND name = 'Claude Code on this computer'")
        }
        45 => db.execute_batch("DELETE FROM app_setting WHERE key = 'auth_secret'"),
        46 => {
            db.execute_batch(
                "CREATE TABLE IF NOT EXISTS agent_approval (id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, tool TEXT NOT NULL, detail TEXT NOT NULL, state TEXT NOT NULL, at TEXT NOT NULL, decided_at TEXT);
                CREATE INDEX IF NOT EXISTS agent_approval_chat ON agent_approval (chat_id, at);",
            )?;
            add(db, "agent_chat_message", "options", "TEXT")
        }
        47 => {
            drop_tables(db, &DROPPED_47)?;
            if has_col(db, "user", "twoFactorEnabled") {
                db.execute_batch("ALTER TABLE \"user\" DROP COLUMN \"twoFactorEnabled\"")?;
            }
            if has_col(db, "notification", "emailed_at") {
                db.execute_batch("ALTER TABLE notification DROP COLUMN emailed_at")?;
            }
            if has(db, "account") {
                db.execute_batch("DELETE FROM account WHERE providerId = 'oidc'")?;
            }
            if has(db, "user_pref") {
                db.execute_batch("DELETE FROM user_pref WHERE key IN ('email', 'email_since', 'email_last', 'email_alerts', 'email_offer')")?;
            }
            db.execute_batch("DELETE FROM app_setting WHERE key = 'runtime_stop_reported'")?;
            if has(db, "notification") {
                db.execute_batch(
                    "DELETE FROM notification WHERE kind = 'message' OR (kind IN ('mention', 'reply') AND json_extract(data, '$.messageId') IS NOT NULL AND json_extract(data, '$.canvasId') IS NULL)",
                )?;
                if has(db, "notification_agent_read") {
                    db.execute_batch("DELETE FROM notification_agent_read WHERE notification_id NOT IN (SELECT id FROM notification)")?;
                }
            }
            Ok(())
        }
        48 => db.execute_batch("DROP TABLE IF EXISTS canvas_state; DROP TABLE IF EXISTS canvas_state_bad;"),
        49 => move_index_out(db),
        50 => {
            drop_tables(db, &ACCESS_TABLES)?;
            if has_col(db, "canvas_project", "visibility") {
                db.execute_batch("ALTER TABLE canvas_project DROP COLUMN visibility")?;
            }
            db.execute_batch("DELETE FROM app_setting WHERE key = 'setup_code'")
        }
        51 => {
            drop_tables(db, &CONTRACT_TABLES)?;
            if has(db, "index_stamp") {
                db.execute_batch("DELETE FROM index_stamp WHERE kind = 'contract'")?;
            }
            Ok(())
        }
        52 => {
            if has(db, "git_host") {
                db.execute_batch(
                    "ALTER TABLE git_host RENAME TO git_host_old;
                     CREATE TABLE git_host (
                       id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('github', 'forgejo', 'gitea', 'gitlab', 'git')), name TEXT NOT NULL, web_base TEXT NOT NULL,
                       api_base TEXT, secret TEXT, added_by TEXT NOT NULL, added_at TEXT NOT NULL);
                     INSERT INTO git_host SELECT id, kind, name, web_base, api_base, secret, added_by, added_at FROM git_host_old;
                     DROP TABLE git_host_old;",
                )?;
            }
            Ok(())
        }
        53 => {
            // github.com stops being a host nobody added: repositories linked on it get a real host row; none in use, none made
            if has(db, "project_repo") && has(db, "git_host") && has_col(db, "project_repo", "host_id") {
                let by: Option<String> = db
                    .query_row("SELECT linked_by FROM project_repo WHERE host_id IS NULL ORDER BY linked_at LIMIT 1", [], |r| r.get(0))
                    .ok();
                if let Some(by) = by {
                    let id: String = match db.query_row("SELECT id FROM git_host WHERE web_base = 'https://github.com'", [], |r| r.get(0)) {
                        Ok(id) => id,
                        Err(_) => {
                            let id = uuid::Uuid::new_v4().to_string();
                            db.execute(
                                "INSERT INTO git_host (id, kind, name, web_base, added_by, added_at) VALUES (?1, 'github', 'GitHub', 'https://github.com', ?2, ?3)",
                                rusqlite::params![id, by, iso(std::time::SystemTime::now())],
                            )?;
                            id
                        }
                    };
                    db.execute("UPDATE project_repo SET host_id = ?1 WHERE host_id IS NULL", [id])?;
                }
            }
            Ok(())
        }
        // The asks and replies the person wrote on this engine: only these reach their agents as theirs
        54 => db.execute_batch(
            "CREATE TABLE IF NOT EXISTS ask_own (
    comment_id TEXT PRIMARY KEY,
    thread_id  TEXT NOT NULL,
    token_id   TEXT NOT NULL,
    sig        TEXT NOT NULL
  );
CREATE INDEX IF NOT EXISTS ask_own_token ON ask_own (token_id);",
        ),
        55 => db.execute_batch("CREATE TABLE agent_edit (
  id TEXT PRIMARY KEY, canvas_id TEXT NOT NULL, node_id TEXT NOT NULL, token_id TEXT NOT NULL,
  actor TEXT NOT NULL, session TEXT NOT NULL, at TEXT NOT NULL, kind TEXT NOT NULL, label TEXT NOT NULL,
  prior TEXT NOT NULL, result TEXT NOT NULL, undone INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX agent_edit_canvas ON agent_edit (canvas_id, at);
CREATE INDEX agent_edit_session ON agent_edit (token_id, at);"),
        56 => db.execute_batch("CREATE TABLE IF NOT EXISTS agent_usage (
  day TEXT NOT NULL, cli TEXT NOT NULL, runs INTEGER NOT NULL,
  input INTEGER NOT NULL, cached INTEGER NOT NULL, output INTEGER NOT NULL,
  cost_usd REAL, priced INTEGER NOT NULL, PRIMARY KEY (day, cli)
);"),
        // 1, 17, 22, 28, 34: no change (steps once made, then dropped by 47)
        _ => Ok(()),
    }
}

/// Brings the journal from `from` up to this version's, one step per transaction, then fills in what a fresh journal has.
pub fn migrate(db: &Connection, from: i64) -> Result<(), String> {
    db.execute_batch(BASE_SCHEMA).map_err(|e| e.to_string())?;
    for v in (from.max(1) + 1)..=schema_version() {
        db.execute_batch("BEGIN IMMEDIATE").map_err(|e| e.to_string())?;
        let done = up(db, v).and_then(|()| db.execute_batch(&format!("PRAGMA user_version = {v}")));
        match done {
            Ok(()) => db.execute_batch("COMMIT").map_err(|e| e.to_string())?,
            Err(e) => {
                let _ = db.execute_batch("ROLLBACK");
                return Err(format!("Database migration to version {v} failed: {e}"));
            }
        }
    }
    converge(db).map_err(|e| format!("Database migration failed: {e}"))?;
    db.execute_batch(&format!("PRAGMA user_version = {}", schema_version()))
        .map_err(|e| e.to_string())
}

/// A fresh journal's tables, indexes and columns that this one doesn't have yet (the earlier stores make them at their start).
fn converge(db: &Connection) -> R {
    let fresh = Connection::open_in_memory()?;
    run_asset(&fresh, JOURNAL_SQL)?;
    let rows = |c: &Connection, sql: &str| -> Vec<Vec<Option<String>>> {
        let mut st = c.prepare(sql).expect("prepare");
        let n = st.column_count();
        st.query_map([], |r| (0..n).map(|i| r.get::<_, Option<String>>(i)).collect())
            .expect("rows")
            .filter_map(Result::ok)
            .collect()
    };
    for t in rows(
        &fresh,
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY rowid",
    ) {
        let name = t[0].clone().unwrap_or_default();
        if !has(db, &name) {
            let sql = fresh.query_row("SELECT sql FROM sqlite_master WHERE name = ?1", [&name], |r| r.get::<_, String>(0))?;
            db.execute_batch(&sql)?;
            continue;
        }
        for c in rows(
            &fresh,
            &format!("SELECT name, type, \"notnull\", dflt_value FROM pragma_table_info('{name}') ORDER BY cid"),
        ) {
            let col = c[0].clone().unwrap_or_default();
            if has_col(db, &name, &col) {
                continue;
            }
            let mut def = c[1].clone().unwrap_or_default();
            let dflt = c[3].clone();
            if c[2].as_deref() == Some("1") && dflt.is_some() {
                def.push_str(" NOT NULL");
            }
            if let Some(d) = dflt {
                def.push_str(&format!(" DEFAULT {d}"));
            }
            db.execute_batch(&format!("ALTER TABLE {name} ADD COLUMN {col} {def}"))?;
        }
    }
    for i in rows(
        &fresh,
        "SELECT name, sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL ORDER BY rowid",
    ) {
        let exists = db
            .query_row(
                "SELECT 1 FROM main.sqlite_master WHERE type = 'index' AND name = ?1",
                [i[0].clone()],
                |_| Ok(()),
            )
            .is_ok();
        if !exists {
            db.execute_batch(i[1].as_deref().unwrap_or_default())?;
        }
    }
    Ok(())
}

/// Before step 48 drops `canvas_state`: its rows become files in `ydocs/` (a file already there is newer and stays), set-aside ones go to `.bad/`.
fn adopt_canvas_states(db: &Connection, store: &super::ydocs::YdocStore) -> Result<usize, Box<dyn std::error::Error>> {
    let mut moved = 0;
    let read = |sql: &str| -> Result<Vec<(String, Vec<u8>, String)>, rusqlite::Error> {
        let mut st = db.prepare(sql)?;
        let rows = st.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, Vec<u8>>(1)?,
                r.get::<_, Option<String>>(2)?.unwrap_or_default(),
            ))
        })?;
        rows.collect()
    };
    let safe = |id: &str| super::text::is_safe_id(id);
    if has(db, "canvas_state") {
        for (id, state, fingerprint) in read("SELECT canvas_id, state, fingerprint FROM canvas_state")? {
            let name = format!("canvas:{id}");
            if !safe(&id) {
                return Err("Invalid legacy canvas ID".into());
            }
            if let Some((_, existing)) = store.get(&name) {
                if existing != state {
                    store.put_aside(&name, &state)?;
                }
                continue;
            }
            store.put(&name, &state, Some(&fingerprint))?;
            if !store
                .get(&name)
                .is_some_and(|(header, bytes)| bytes == state && header["fingerprint"] == fingerprint)
            {
                return Err(format!("Could not verify migrated canvas {id}").into());
            }
            moved += 1;
        }
    }
    if has(db, "canvas_state_bad") {
        for (id, state, _) in read("SELECT canvas_id, state, canvas_id FROM canvas_state_bad")? {
            if !safe(&id) {
                return Err("Invalid legacy quarantine ID".into());
            }
            store.put_aside(&format!("canvas:{id}"), &state)?;
        }
    }
    Ok(moved)
}

impl super::Engine {
    /// An older journal at start (`buildApp`): a backup first (`Upgrade.begin`), saved canvas states into `ydocs/`, the steps, and a stop
    /// while rows older Lanka moves into docs still wait. The person was read from the old accounts before.
    pub fn upgrade_journal(&self) -> Result<(), String> {
        if !super::db::upgrade_pending(&self.db.lock().expect("db")) {
            return Ok(());
        }
        self.upgrade_backup("your data")?;
        let db = self.db.lock().expect("db");
        let moved = adopt_canvas_states(&db, &super::ydocs::YdocStore::new(&self.config.data.join("ydocs"))).map_err(|e| e.to_string())?;
        if moved > 0 {
            eprintln!("moved {moved} saved canvas states into ydocs/");
        }
        super::db::upgrade(&db, &self.config.db)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repositories_linked_on_the_old_built_in_github_keep_working_on_a_real_host_row() {
        let d = tempfile::tempdir().unwrap();
        let file = d.path().join("journal.sqlite");
        let schema = super::super::db::open_db(&file).unwrap();
        schema
            .execute_batch(
                "INSERT INTO project_repo (id, project_id, owner, name, html_url, auth, linked_by, linked_at, path) VALUES ('r1', 'p1', 'ann', 'demo', '', 'token', 'ann', '2026-12-01T00:00:00Z', 'ann/demo');
                 INSERT INTO project_repo (id, project_id, owner, name, html_url, auth, linked_by, linked_at, path) VALUES ('r2', 'p2', 'bea', 'tool', '', 'none', 'bea', '2026-12-02T00:00:00Z', 'bea/tool');
                 DROP TABLE agent_edit;
                 PRAGMA user_version = 52;",
            )
            .unwrap();
        drop(schema);
        let db = super::super::db::open_db(&file).unwrap();
        let hosts: Vec<(String, String, String)> = db
            .prepare("SELECT id, kind, web_base FROM git_host")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .unwrap()
            .flatten()
            .collect();
        assert_eq!(hosts.len(), 1);
        assert_eq!((hosts[0].1.as_str(), hosts[0].2.as_str()), ("github", "https://github.com"));
        let unlinked: i64 = db
            .query_row("SELECT COUNT(*) FROM project_repo WHERE host_id IS NULL OR host_id != ?1", [&hosts[0].0], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(unlinked, 0);
    }

    #[test]
    fn no_github_host_row_is_made_when_no_repository_used_it() {
        let d = tempfile::tempdir().unwrap();
        let db = super::super::db::open_db(&d.path().join("journal.sqlite")).unwrap();
        assert_eq!(db.query_row("SELECT COUNT(*) FROM git_host", [], |r| r.get::<_, i64>(0)).unwrap(), 0);
    }

    /// A journal as the first numbered Lanka left it: version 21 with a token and an index table in the journal.
    #[test]
    fn an_old_journal_comes_out_as_a_fresh_one_with_its_rows() {
        let d = tempfile::tempdir().unwrap();
        let file = d.path().join("journal.sqlite");
        {
            let db = Connection::open(&file).unwrap();
            db.execute_batch(
                "CREATE TABLE api_token (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, hash TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, last_used_at TEXT,
                   expires_at TEXT, scope TEXT NOT NULL DEFAULT 'write', source TEXT);
                 INSERT INTO api_token (id, user_id, name, hash, created_at) VALUES ('t', 'u', 'Claude Code on a Mac', 'h', 'x'); UPDATE api_token SET source = 'connect';
                 CREATE TABLE node_height (canvas_id TEXT NOT NULL, node_id TEXT NOT NULL, h INTEGER NOT NULL, at TEXT NOT NULL, PRIMARY KEY (canvas_id, node_id));
                 INSERT INTO node_height VALUES ('c', 'n', 5, 'x');
                 PRAGMA user_version = 21;",
            )
            .unwrap();
        }
        let db = super::super::db::open_db(&file).unwrap();
        assert_eq!(db.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0)).unwrap(), schema_version());
        let (source, expires): (String, Option<String>) = db
            .query_row("SELECT source, expires_at FROM api_token", [], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap();
        assert_eq!(source, "connect");
        assert!(expires.is_some_and(|e| e.ends_with('Z')));
        assert!(!has(&db, "node_height"));
        assert_eq!(db.query_row("SELECT h FROM idx.node_height", [], |r| r.get::<_, i64>(0)).unwrap(), 5);
        assert!(has(&db, "milestone") && has(&db, "index_stamp") && has(&db, "ask_own") && has(&db, "agent_usage") && !has(&db, "contract_index"));
    }

    #[test]
    fn blocked_transfer_keeps_legacy_rows_for_retry() {
        let d = tempfile::tempdir().unwrap();
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE canvas_state(canvas_id TEXT,state BLOB,fingerprint TEXT);
            INSERT INTO canvas_state VALUES ('first',X'0102','before'),('sample',X'0000','audit');",
        )
        .unwrap();
        let file = d.path().join("canvas.sample.bin");
        std::fs::create_dir(&file).unwrap();
        let store = super::super::ydocs::YdocStore::new(d.path());
        assert!(adopt_canvas_states(&db, &store).is_err());
        assert_eq!(db.query_row("SELECT count(*) FROM canvas_state", [], |r| r.get::<_, i64>(0)).unwrap(), 2);
        assert!(
            std::fs::read_dir(d.path())
                .unwrap()
                .all(|e| !e.unwrap().file_name().to_string_lossy().ends_with(".tmp"))
        );
        std::fs::remove_dir(file).unwrap();
        assert_eq!(adopt_canvas_states(&db, &store).unwrap(), 1);
        assert_eq!(adopt_canvas_states(&db, &store).unwrap(), 0);
        assert_eq!(store.get("canvas:first").unwrap().1, vec![1, 2]);
        assert_eq!(store.get("canvas:sample").unwrap().1, vec![0, 0]);
        store.put("canvas:first", b"newer", None).unwrap();
        for _ in 0..2 {
            assert_eq!(adopt_canvas_states(&db, &store).unwrap(), 0);
        }
        assert_eq!(store.get("canvas:first").unwrap().1, b"newer");
        let copies: Vec<_> = std::fs::read_dir(d.path().join(".bad")).unwrap().collect();
        assert_eq!(copies.len(), 1);
        assert_eq!(std::fs::read(copies[0].as_ref().unwrap().path()).unwrap(), [1, 2]);
    }
}
