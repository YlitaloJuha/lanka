-- The journal's schema as the engine creates it.
-- user_version 56

CREATE TABLE agent_usage (
  day TEXT NOT NULL, cli TEXT NOT NULL, runs INTEGER NOT NULL,
  input INTEGER NOT NULL, cached INTEGER NOT NULL, output INTEGER NOT NULL,
  cost_usd REAL, priced INTEGER NOT NULL, PRIMARY KEY (day, cli)
);

CREATE TABLE agent_edit (
  id TEXT PRIMARY KEY, canvas_id TEXT NOT NULL, node_id TEXT NOT NULL, token_id TEXT NOT NULL,
  actor TEXT NOT NULL, session TEXT NOT NULL, at TEXT NOT NULL, kind TEXT NOT NULL, label TEXT NOT NULL,
  prior TEXT NOT NULL, result TEXT NOT NULL, undone INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX agent_edit_canvas ON agent_edit (canvas_id, at);
CREATE INDEX agent_edit_session ON agent_edit (token_id, at);

CREATE TABLE app_setting (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
CREATE TABLE canvas_owner (
      canvas_id TEXT PRIMARY KEY,
      user_id   TEXT NOT NULL
    );
CREATE TABLE project (
      id         TEXT PRIMARY KEY,
      name       TEXT NOT NULL,
      created_at TEXT NOT NULL,
      auto_join  INTEGER NOT NULL DEFAULT 0
    , watch_off INTEGER NOT NULL DEFAULT 0, auto_done INTEGER NOT NULL DEFAULT 0, estimate_unit TEXT);
CREATE TABLE canvas_project (
      canvas_id  TEXT PRIMARY KEY,
      project_id TEXT NOT NULL
    );
CREATE TABLE project_gone (
      id         TEXT PRIMARY KEY,
      name       TEXT NOT NULL,
      auto_join  INTEGER NOT NULL DEFAULT 0,
      deleted_at TEXT NOT NULL
    );
CREATE TABLE api_token (
        id           TEXT PRIMARY KEY,
        user_id      TEXT NOT NULL,
        name         TEXT NOT NULL,
        hash         TEXT NOT NULL UNIQUE,
        created_at   TEXT NOT NULL,
        last_used_at TEXT
      , expires_at TEXT, scope TEXT NOT NULL DEFAULT 'write', source TEXT);
CREATE TABLE canvas_trash (
        canvas_id       TEXT PRIMARY KEY,
        folder          TEXT NOT NULL,
        title           TEXT NOT NULL,
        project_id      TEXT NOT NULL,
        deleted_by      TEXT,
        deleted_by_name TEXT NOT NULL,
        deleted_at      TEXT NOT NULL
      );
CREATE TABLE deleted_node (
        canvas_id TEXT NOT NULL,
        node_id   TEXT NOT NULL,
        at        TEXT NOT NULL,
        by_id     TEXT,
        by_name   TEXT NOT NULL,
        block     TEXT NOT NULL,
        text      TEXT NOT NULL,
        PRIMARY KEY (canvas_id, node_id, at)
      );
CREATE TABLE file_trash (
        canvas_id TEXT NOT NULL,
        name      TEXT NOT NULL,
        path      TEXT NOT NULL,
        at        TEXT NOT NULL,
        PRIMARY KEY (canvas_id, name)
      );
CREATE TABLE node_version (
        canvas_id TEXT NOT NULL,
        node_id   TEXT NOT NULL,
        seq       INTEGER NOT NULL,
        at        TEXT NOT NULL,
        user_id   TEXT,
        user_name TEXT NOT NULL,
        source    TEXT NOT NULL,
        title     TEXT NOT NULL,
        text      TEXT NOT NULL,
        PRIMARY KEY (canvas_id, node_id, seq)
      );
CREATE INDEX node_version_at ON node_version (canvas_id, at);
CREATE TABLE activity (
        canvas_id TEXT NOT NULL,
        user_id   TEXT NOT NULL,
        user_name TEXT NOT NULL,
        day       TEXT NOT NULL,
        minutes   INTEGER NOT NULL,
        last_at   TEXT NOT NULL,
        PRIMARY KEY (canvas_id, user_id, day)
      );
CREATE TABLE project_repo (
          id               TEXT PRIMARY KEY,
          project_id       TEXT NOT NULL,
          provider         TEXT NOT NULL DEFAULT 'github',
          owner            TEXT NOT NULL,
          name             TEXT NOT NULL,
          branch           TEXT NOT NULL DEFAULT 'main',
          html_url         TEXT NOT NULL,
          private          INTEGER NOT NULL DEFAULT 0,
          preset           TEXT NOT NULL DEFAULT 'activity',
          auth             TEXT NOT NULL CHECK (auth IN ('none', 'token')),
          secret           TEXT,
          feeds            TEXT NOT NULL DEFAULT '{}',
          missing          TEXT NOT NULL DEFAULT '[]',
          status           TEXT NOT NULL DEFAULT 'syncing',
          message          TEXT,
          ci               TEXT NOT NULL DEFAULT 'none',
          head_sha         TEXT,
          notified_sha     TEXT,
          alerted          TEXT,
          token_expires_at TEXT,
          rate             TEXT,
          linked_by        TEXT NOT NULL,
          linked_at        TEXT NOT NULL,
          synced_at        TEXT
        , host_id TEXT, web_base TEXT NOT NULL DEFAULT 'https://github.com', path TEXT, remote_url TEXT, credential_kind TEXT NOT NULL DEFAULT 'token', write_secret TEXT, write_by TEXT, write_at TEXT, write_expires_at TEXT, write_missing TEXT NOT NULL DEFAULT '[]');
CREATE INDEX project_repo_project ON project_repo (project_id);
CREATE TABLE change_event (
          id        INTEGER PRIMARY KEY AUTOINCREMENT,
          canvas_id TEXT NOT NULL,
          node_id   TEXT NOT NULL,
          item_key  TEXT NOT NULL DEFAULT '',
          kind      TEXT NOT NULL,
          data      TEXT NOT NULL DEFAULT '{}',
          by_id     TEXT,
          by_name   TEXT NOT NULL,
          at        TEXT NOT NULL
        );
CREATE INDEX change_event_canvas ON change_event (canvas_id, at);
CREATE INDEX change_event_at ON change_event (at);
CREATE TABLE watch_sub (
          id         TEXT PRIMARY KEY,
          user_id    TEXT NOT NULL,
          token_id   TEXT NOT NULL,
          scope      TEXT NOT NULL,
          kinds      TEXT NOT NULL,
          settle_min INTEGER NOT NULL DEFAULT 10,
          max_wakes  INTEGER NOT NULL DEFAULT 20,
          quiet      TEXT,
          model      TEXT,
          effort     TEXT,
          cursor     INTEGER NOT NULL DEFAULT 0,
          done_ids   TEXT NOT NULL DEFAULT '[]',
          pending    TEXT,
          ring_key   TEXT NOT NULL,
          wakes_day  TEXT,
          wakes      INTEGER NOT NULL DEFAULT 0,
          paused     INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          UNIQUE (user_id, token_id)
        );
CREATE INDEX watch_sub_ring ON watch_sub (ring_key);
CREATE TABLE agent_report (
          id         TEXT PRIMARY KEY,
          sub_id     TEXT NOT NULL,
          user_id    TEXT NOT NULL,
          agent_name TEXT NOT NULL,
          title      TEXT NOT NULL,
          body       TEXT NOT NULL,
          refs       TEXT NOT NULL DEFAULT '[]',
          importance TEXT NOT NULL DEFAULT 'info' CHECK (importance IN ('info', 'important')),
          at         TEXT NOT NULL,
          read_at    TEXT
        );
CREATE INDEX agent_report_user ON agent_report (user_id, at);
CREATE TABLE git_host (
          id       TEXT PRIMARY KEY,
          kind     TEXT NOT NULL CHECK (kind IN ('github', 'forgejo', 'gitea', 'gitlab', 'git')),
          name     TEXT NOT NULL,
          web_base TEXT NOT NULL,
          api_base TEXT,
          secret   TEXT,
          added_by TEXT NOT NULL,
          added_at TEXT NOT NULL
        );
CREATE TABLE agent_ring (
          token_id TEXT PRIMARY KEY,
          user_id  TEXT NOT NULL,
          key_hash TEXT NOT NULL UNIQUE,
          made_at  TEXT NOT NULL
        );
CREATE TABLE auto_done_mark (
          canvas_id TEXT NOT NULL,
          node_id   TEXT NOT NULL,
          item_key  TEXT NOT NULL,
          pull      INTEGER NOT NULL,
          at        TEXT NOT NULL,
          PRIMARY KEY (canvas_id, node_id, item_key, pull)
        );
CREATE TABLE comment_file (
          id         TEXT PRIMARY KEY,
          canvas_id  TEXT NOT NULL,
          comment_id TEXT,
          uploader   TEXT NOT NULL,
          name       TEXT NOT NULL,
          mime       TEXT NOT NULL,
          bytes      INTEGER NOT NULL,
          width      INTEGER NOT NULL,
          height     INTEGER NOT NULL,
          alt        TEXT,
          at         TEXT NOT NULL
        , pages INTEGER);
CREATE INDEX comment_file_comment ON comment_file (comment_id);
CREATE INDEX comment_file_canvas ON comment_file (canvas_id);
CREATE TABLE canvas_template (
          canvas_id   TEXT PRIMARY KEY,
          scope       TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          by_user     TEXT,
          by_name     TEXT NOT NULL DEFAULT '',
          at          TEXT NOT NULL
        );
CREATE TABLE milestone_event (
          id           INTEGER PRIMARY KEY AUTOINCREMENT,
          milestone_id TEXT NOT NULL,
          project_id   TEXT NOT NULL,
          kind         TEXT NOT NULL,
          data         TEXT NOT NULL DEFAULT '{}',
          by_id        TEXT,
          by_name      TEXT NOT NULL,
          at           TEXT NOT NULL
        );
CREATE INDEX milestone_event_milestone ON milestone_event (milestone_id, at);
CREATE INDEX milestone_event_project ON milestone_event (project_id, at);
CREATE TABLE milestone_day (
          milestone_id  TEXT NOT NULL,
          day           TEXT NOT NULL,
          canvas_id     TEXT NOT NULL,
          items         INTEGER NOT NULL,
          done          INTEGER NOT NULL,
          estimate      REAL NOT NULL,
          estimate_done REAL NOT NULL,
          late          INTEGER NOT NULL,
          blocked       INTEGER NOT NULL,
          PRIMARY KEY (milestone_id, day, canvas_id)
        );
CREATE TABLE tracker_item (
          project_id  TEXT NOT NULL,
          source      TEXT NOT NULL,
          key         TEXT NOT NULL,
          canvas_id   TEXT NOT NULL,
          node_id     TEXT NOT NULL,
          data        TEXT NOT NULL,
          imported_at TEXT NOT NULL,
          PRIMARY KEY (project_id, source, key)
        );
CREATE INDEX tracker_item_node ON tracker_item (canvas_id, node_id);
CREATE TABLE index_stamp (
    kind      TEXT NOT NULL,
    canvas_id TEXT NOT NULL,
    node_id   TEXT NOT NULL,
    key       TEXT NOT NULL,
    sig       TEXT NOT NULL,
    at        TEXT NOT NULL,
    PRIMARY KEY (kind, canvas_id, node_id, key)
  );
CREATE TABLE ask_own (
    comment_id TEXT PRIMARY KEY,
    thread_id  TEXT NOT NULL,
    token_id   TEXT NOT NULL,
    sig        TEXT NOT NULL
  );
CREATE INDEX ask_own_token ON ask_own (token_id);
INSERT OR IGNORE INTO app_setting (key, value) VALUES ('me_docs_c5', :now);
INSERT OR IGNORE INTO app_setting (key, value) VALUES ('project_docs_c4', :now);
INSERT OR IGNORE INTO app_setting (key, value) VALUES ('project_docs_rows', :now);
