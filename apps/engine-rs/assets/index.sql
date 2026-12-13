-- The index's schema as the engine creates it.
-- user_version 2

CREATE VIRTUAL TABLE search_fts USING fts5(canvas_id UNINDEXED, node_id UNINDEXED, title, body, tokenize = 'unicode61 remove_diacritics 2');
CREATE TABLE search_canvas (canvas_id TEXT PRIMARY KEY, title TEXT NOT NULL, fingerprint TEXT NOT NULL);
CREATE TABLE search_node (canvas_id TEXT NOT NULL, node_id TEXT NOT NULL, row INTEGER NOT NULL, hash TEXT NOT NULL, PRIMARY KEY (canvas_id, node_id));
CREATE TABLE track_item (
    canvas_id TEXT NOT NULL, node_id TEXT NOT NULL, item_key TEXT NOT NULL DEFAULT '', label TEXT NOT NULL, state TEXT, due TEXT, owner TEXT, owner_id TEXT,
    links TEXT NOT NULL DEFAULT '[]', missing INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL, start TEXT, priority TEXT, estimate REAL,
    labels TEXT NOT NULL DEFAULT '[]', parent TEXT, parent_node TEXT, blocked_by TEXT NOT NULL DEFAULT '[]', milestones TEXT NOT NULL DEFAULT '[]',
    files TEXT NOT NULL DEFAULT '[]', marks TEXT NOT NULL DEFAULT '[]',
    PRIMARY KEY (canvas_id, node_id, item_key)
  );
CREATE INDEX track_item_owner ON track_item (owner_id);
CREATE INDEX track_item_due ON track_item (state, due);
CREATE INDEX track_item_node ON track_item (node_id);
CREATE INDEX track_item_parent ON track_item (parent_node);
CREATE TABLE track_mark (
    canvas_id TEXT NOT NULL, node_id TEXT NOT NULL, item_key TEXT NOT NULL, label TEXT NOT NULL, marks TEXT NOT NULL, updated_at TEXT NOT NULL,
    PRIMARY KEY (canvas_id, node_id, item_key)
  );
CREATE TABLE track_canvas (canvas_id TEXT PRIMARY KEY, title TEXT NOT NULL, fingerprint TEXT NOT NULL);
CREATE TABLE canvas_lens (canvas_id TEXT NOT NULL, node_id TEXT NOT NULL, key TEXT NOT NULL, label TEXT NOT NULL, target TEXT NOT NULL, PRIMARY KEY (canvas_id, node_id, key));
CREATE INDEX canvas_lens_target ON canvas_lens (target);
CREATE TABLE node_height (canvas_id TEXT NOT NULL, node_id TEXT NOT NULL, h INTEGER NOT NULL, at TEXT NOT NULL, PRIMARY KEY (canvas_id, node_id));
CREATE TABLE repo_cache (
    repo_id TEXT NOT NULL, key TEXT NOT NULL, path TEXT NOT NULL, etag TEXT, body TEXT NOT NULL, hash TEXT NOT NULL, fetched_at TEXT NOT NULL,
    PRIMARY KEY (repo_id, key)
  );
