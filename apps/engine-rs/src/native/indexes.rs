//! The canvas indexes in index.sqlite (`indexes/search.ts`, `lenses.ts`, `canvases/canvas-index.ts`): full-text search
//! and which canvas notes hold which canvases, kept per canvas from its folder content on load, save, outside edits
//! and at start; `/api/search` and Rebuild indexes. Shapes holding canvases (lens rows from `%% lanka` lines) come
//! with the flowchart model.

use super::Engine;
use super::body::reply;
use super::canvas::format::{self, FolderDoc};
use axum::body::Body;
use axum::extract::{RawQuery, State};
use axum::http::Response;
use base64::Engine as _;
use rusqlite::{Connection, params};
use serde_json::{Value, json};
use sha1::{Digest, Sha1};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::Duration;

type Shared = State<Arc<Engine>>;

// --- Search ---

/// `ftsQuery`: every word must match, as a prefix; quotes keep FTS syntax out.
pub fn fts_query(q: &str) -> Option<String> {
    use unicode_normalization::UnicodeNormalization;
    let nfc: String = q.nfc().collect();
    let words: Vec<String> = nfc
        .split(|c: char| !(c.is_alphabetic() || c.is_numeric() || c == '_'))
        .filter(|w| !w.is_empty())
        .take(12)
        .map(|w| format!("\"{w}\"*"))
        .collect();
    (!words.is_empty()).then(|| words.join(" "))
}

/// `SearchIndex.index`: the canvas's notes rewritten where they changed; false when its fingerprint is the same.
fn search_index(db: &Connection, id: &str, doc: &FolderDoc, fp: &str) -> rusqlite::Result<bool> {
    let had: Option<String> = db
        .query_row("SELECT fingerprint FROM search_canvas WHERE canvas_id = ?", [id], |r| r.get(0))
        .ok();
    if had.as_deref() == Some(fp) {
        return Ok(false);
    }
    let title = doc.manifest["title"].as_str().unwrap_or("").to_string();
    let mut want: Vec<(String, String, String)> = vec![(String::new(), title.clone(), String::new())];
    let mut set = |node: &str, t: String, b: String| match want.iter_mut().find(|w| w.0 == node) {
        Some(w) => {
            w.1 = t;
            w.2 = b;
        }
        None => want.push((node.to_string(), t, b)),
    };
    for b in format::blocks(&doc.manifest) {
        let node = b.get("id").and_then(Value::as_str).unwrap_or("");
        match b.get("type").and_then(Value::as_str) {
            Some(format::TEXT_NODE) => {
                let body = format::split_pages(doc.bodies.get(node).map(String::as_str).unwrap_or("")).join("\n");
                let t = b.get("text").and_then(|t| t.get("title")).and_then(Value::as_str).unwrap_or("");
                set(node, super::canvas::history::display_title(t, &body), body);
            }
            Some(format::FILE_NODE) => {
                let name = b.get("file").and_then(|f| f.get("fileName")).and_then(Value::as_str).unwrap_or("").to_string();
                set(node, name.clone(), name);
            }
            _ => {}
        }
    }
    let have: Vec<(String, i64, String)> = {
        let mut st = db.prepare("SELECT node_id, row, hash FROM search_node WHERE canvas_id = ?")?;
        st.query_map([id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?.flatten().collect()
    };
    db.execute_batch("BEGIN")?;
    let run = || -> rusqlite::Result<()> {
        for (node, row, _) in &have {
            if want.iter().any(|w| &w.0 == node) {
                continue;
            }
            db.execute("DELETE FROM search_fts WHERE rowid = ?", [row])?;
            db.execute("DELETE FROM search_node WHERE canvas_id = ? AND node_id = ?", [id, node])?;
        }
        for (node, t, b) in &want {
            let hash = base64::engine::general_purpose::STANDARD.encode(Sha1::digest(format!("{t}\0{b}").as_bytes()));
            let old = have.iter().find(|h| &h.0 == node);
            if old.is_some_and(|o| o.2 == hash) {
                continue;
            }
            if let Some(o) = old {
                db.execute("DELETE FROM search_fts WHERE rowid = ?", [o.1])?;
            }
            db.execute(
                "INSERT INTO search_fts (canvas_id, node_id, title, body) VALUES (?, ?, ?, ?)",
                params![id, node, t, b],
            )?;
            let row = db.last_insert_rowid();
            db.execute(
                "INSERT OR REPLACE INTO search_node (canvas_id, node_id, row, hash) VALUES (?, ?, ?, ?)",
                params![id, node, row, hash],
            )?;
        }
        db.execute(
            "INSERT OR REPLACE INTO search_canvas (canvas_id, title, fingerprint) VALUES (?, ?, ?)",
            params![id, title, fp],
        )?;
        Ok(())
    };
    match run() {
        Ok(()) => db.execute_batch("COMMIT").map(|_| true),
        Err(e) => {
            let _ = db.execute_batch("ROLLBACK");
            Err(e)
        }
    }
}

fn search_remove(db: &Connection, id: &str) -> rusqlite::Result<()> {
    let rows: Vec<i64> = {
        let mut st = db.prepare("SELECT row FROM search_node WHERE canvas_id = ?")?;
        st.query_map([id], |r| r.get(0))?.flatten().collect()
    };
    for r in rows {
        db.execute("DELETE FROM search_fts WHERE rowid = ?", [r])?;
    }
    db.execute("DELETE FROM search_node WHERE canvas_id = ?", [id])?;
    db.execute("DELETE FROM search_canvas WHERE canvas_id = ?", [id])?;
    Ok(())
}

fn search_keep_only(db: &Connection, ids: &HashSet<String>) -> rusqlite::Result<()> {
    let all: Vec<String> = {
        let mut st = db.prepare("SELECT canvas_id FROM search_canvas")?;
        st.query_map([], |r| r.get(0))?.flatten().collect()
    };
    for id in all.into_iter().filter(|i| !ids.contains(i)) {
        search_remove(db, &id)?;
    }
    Ok(())
}

pub(crate) fn search(db: &Connection, q: &str, limit: i64) -> rusqlite::Result<Vec<Value>> {
    let Some(query) = fts_query(q) else { return Ok(vec![]) };
    let ids: Vec<String> = {
        let mut st = db.prepare("SELECT canvas_id FROM search_canvas")?;
        st.query_map([], |r| r.get(0))?.flatten().collect()
    };
    if ids.is_empty() {
        return Ok(vec![]);
    }
    let mut st = db.prepare(
        "SELECT f.canvas_id, f.node_id, f.title, c.title AS canvas_title,
                snippet(search_fts, 3, char(1), char(2), '…', 14) AS snip
         FROM search_fts f JOIN search_canvas c ON c.canvas_id = f.canvas_id
         WHERE search_fts MATCH ? AND f.canvas_id IN (SELECT value FROM json_each(?))
         ORDER BY bm25(search_fts, 0, 0, 6.0, 1.0) LIMIT ?",
    )?;
    let rows = st.query_map(params![query, Value::from(ids).to_string(), limit], |r| {
        Ok(json!({
            "canvasId": r.get::<_, String>(0)?,
            "canvasTitle": r.get::<_, String>(3)?,
            "nodeId": r.get::<_, String>(1)?,
            "title": r.get::<_, String>(2)?,
            "snippet": r.get::<_, Option<String>>(4)?.unwrap_or_default(),
        }))
    })?;
    Ok(rows.flatten().collect())
}

// --- Lenses ---

/// `LensService.index`: the canvas notes holding another canvas; true when what this canvas holds changed.
fn lens_index(db: &Connection, id: &str, doc: &FolderDoc) -> rusqlite::Result<bool> {
    let mut rows: Vec<(String, String, String, String)> = vec![];
    for b in format::blocks(&doc.manifest) {
        let node = b.get("id").and_then(Value::as_str).unwrap_or("").to_string();
        match b.get("type").and_then(Value::as_str) {
            Some(format::CANVAS_NODE) => {
                if let Some(target) = b.get("lens").and_then(|l| l.get("canvas")).and_then(Value::as_str).filter(|t| *t != id) {
                    let label = b.get("text").and_then(|t| t.get("title")).and_then(Value::as_str).unwrap_or("");
                    rows.push((node, "canvas".into(), label.into(), target.into()));
                }
            }
            Some(format::TEXT_NODE) => {
                let text = doc.bodies.get(&node).map(String::as_str).unwrap_or("");
                if !text.is_empty() && text.to_lowercase().contains("canvas") {
                    for (canvas, key, label) in super::canvas::items::shape_canvases(text).into_iter().filter(|c| c.0 != id) {
                        rows.push((node.clone(), key, label, canvas));
                    }
                }
            }
            _ => {}
        }
    }
    let had: Vec<String> = {
        let mut st = db.prepare("SELECT target FROM canvas_lens WHERE canvas_id = ? ORDER BY target")?;
        st.query_map([id], |r| r.get(0))?.flatten().collect()
    };
    if rows.is_empty() && had.is_empty() {
        return Ok(false);
    }
    db.execute_batch("BEGIN")?;
    let run = || -> rusqlite::Result<()> {
        db.execute("DELETE FROM canvas_lens WHERE canvas_id = ?", [id])?;
        for (node, key, label, target) in &rows {
            db.execute(
                "INSERT OR REPLACE INTO canvas_lens (canvas_id, node_id, key, label, target) VALUES (?, ?, ?, ?, ?)",
                params![id, node, key, label, target],
            )?;
        }
        Ok(())
    };
    if let Err(e) = run() {
        let _ = db.execute_batch("ROLLBACK");
        return Err(e);
    }
    db.execute_batch("COMMIT")?;
    let mut targets: Vec<Vec<u16>> = rows.iter().map(|r| r.3.encode_utf16().collect()).collect();
    targets.sort();
    let now: Vec<String> = targets.iter().map(|t| String::from_utf16_lossy(t)).collect();
    Ok(had.join(",") != now.join(","))
}

fn lens_remove(db: &Connection, id: &str) -> rusqlite::Result<()> {
    db.execute("DELETE FROM canvas_lens WHERE canvas_id = ?", [id]).map(|_| ())
}

impl Engine {
    /// `onDisk`: every index follows the canvas's content (one failing never stops the others).
    pub fn index_canvas(&self, id: &str, doc: &FolderDoc) {
        let fp = format::fingerprint(doc);
        let changed = {
            let db = self.db.lock().expect("db");
            if let Err(e) = search_index(&db, id, doc, &fp) {
                eprintln!("Lanka: canvas index: search index failed: {e}");
            }
            lens_index(&db, id, doc).unwrap_or_else(|e| {
                eprintln!("Lanka: canvas index: lenses index failed: {e}");
                false
            })
        };
        if let Err(e) = self.track_index(id, doc, &fp) {
            eprintln!("Lanka: canvas index: items index failed: {e}");
        }
        if changed {
            self.library_event();
        }
        self.outline_changed(id);
        self.milestone_schedule(&self.placement(id), std::time::Duration::from_secs(15));
        self.git_code_changed(&self.placement(id));
    }

    /// `indexFolder`: a canvas folder read and indexed; an unreadable one is listed as a load issue instead.
    pub fn index_folder(&self, folder: &str) {
        let Ok(doc) = self.folders.lock().expect("folders").read(folder) else {
            return;
        };
        let id = doc.manifest["id"].as_str().unwrap_or("").to_string();
        self.index_canvas(&id, &doc);
    }

    /// `onDeleted`: the canvas leaves every index.
    pub fn index_remove(&self, id: &str) {
        {
            let db = self.db.lock().expect("db");
            if let Err(e) = search_remove(&db, id) {
                eprintln!("Lanka: canvas index: search remove failed: {e}");
            }
            let _ = lens_remove(&db, id);
            self.track_remove(&db, id);
        }
        self.outline_changed(id);
    }

    /// Canvases gone from the library leave the indexes.
    pub fn index_keep_only(&self, ids: &HashSet<String>) {
        let db = self.db.lock().expect("db");
        if let Err(e) = search_keep_only(&db, ids) {
            eprintln!("Lanka: canvas index: search keepOnly failed: {e}");
        }
        self.track_keep_only(&db, ids);
        let all: Vec<String> = db
            .prepare("SELECT DISTINCT canvas_id FROM canvas_lens")
            .and_then(|mut st| st.query_map([], |r| r.get(0)).map(|r| r.flatten().collect()))
            .unwrap_or_default();
        for id in all.into_iter().filter(|i| !ids.contains(i)) {
            let _ = lens_remove(&db, &id);
        }
    }

    /// `indexAll`: every canvas in scan order, then the gone ones dropped. Its count.
    pub fn index_all(&self) -> usize {
        let _turn = self.index_turn.lock().expect("index turn");
        self.index_all_now()
    }

    fn index_all_now(&self) -> usize {
        let scan = self.folders.lock().expect("folders").scan();
        let mut ids = HashSet::new();
        for c in &scan.canvases {
            if let Some(id) = c["id"].as_str() {
                ids.insert(id.to_string());
            }
            if let Some(f) = c["folder"].as_str() {
                self.index_folder(f);
            }
        }
        self.index_keep_only(&ids);
        scan.canvases.len()
    }

    /// The canvas list's `holder`: for each canvas, the canvas holding it, one in its own project first.
    pub fn holders(&self, may: &HashSet<String>) -> HashMap<String, String> {
        let pairs: Vec<(String, String)> = {
            let db = self.db.lock().expect("db");
            db.prepare("SELECT DISTINCT target, canvas_id FROM canvas_lens ORDER BY target, canvas_id")
                .and_then(|mut st| st.query_map([], |r| Ok((r.get(0)?, r.get(1)?))).map(|r| r.flatten().collect()))
                .unwrap_or_default()
        };
        let mut out = HashMap::new();
        let mut settled = HashSet::new();
        let mut tried = HashSet::new();
        for (target, holder) in pairs {
            if settled.contains(&target) || holder == target || !tried.insert((target.clone(), holder.clone())) {
                continue;
            }
            if !may.contains(&holder) {
                continue;
            }
            let home = self.placement(&holder) == self.placement(&target);
            if home {
                settled.insert(target.clone());
            }
            if home || !out.contains_key(&target) {
                out.insert(target, holder);
            }
        }
        out
    }

    /// `outlineChanged`: a canvas some lens shows changed; windows hear it once a second at most.
    fn outline_changed(&self, id: &str) {
        let held = self
            .db
            .lock()
            .expect("db")
            .query_row("SELECT 1 FROM canvas_lens WHERE target = ? LIMIT 1", [id], |_| Ok(()))
            .is_ok()
            || self.lens_asked.lock().expect("asked").contains(id);
        if !held || !self.outline_pending.lock().expect("outline").insert(id.to_string()) {
            return;
        }
        let docs = self.docs.all();
        let pending = self.outline_pending.clone();
        let id = id.to_string();
        let Ok(rt) = tokio::runtime::Handle::try_current() else {
            pending.lock().expect("outline").remove(&id);
            return;
        };
        rt.spawn(async move {
            tokio::time::sleep(Duration::from_millis(1000)).await;
            pending.lock().expect("outline").remove(&id);
            let payload = json!({ "t": "event", "event": "outline", "data": { "canvasId": id } }).to_string();
            for d in docs {
                let live = d.lock().expect("doc");
                if live.name.starts_with("me:") {
                    live.broadcast_stateless(&payload);
                }
            }
        });
    }

    /// Settings → Rebuild indexes: index.sqlite goes and the library is read into a new one.
    pub fn rebuild_indexes(&self) -> Result<usize, String> {
        let _turn = self.index_turn.lock().expect("index turn");
        super::db::reset_index(&self.db.lock().expect("db"), &super::db::index_file_for(&self.config.db))?;
        let n = self.index_all_now();
        self.library_event();
        Ok(n)
    }
}

// --- What lenses show ---

const MAX_DEPTH: usize = 8;
const OUTLINES_MAX: usize = 40;

enum Look {
    Gone,
    Unreadable,
    Open(FolderDoc),
}

impl Engine {
    /// `placed`: in the library, or placed by Lanka once.
    fn placed(&self, id: &str) -> bool {
        self.canvas_folder(id).is_some()
            || self
                .db
                .lock()
                .expect("db")
                .query_row("SELECT 1 FROM canvas_project WHERE canvas_id = ?", [id], |_| Ok(()))
                .is_ok()
    }

    /// `docOf`: the canvas's content (live when open); unreadable apart from gone.
    fn look(&self, id: &str) -> Look {
        let Some(folder) = self.canvas_folder(id) else { return Look::Gone };
        if let Some(d) = self.docs.get(&format!("canvas:{id}")) {
            let live = d.lock().expect("doc");
            return Look::Open(super::canvas::doc::folder_doc_from_ydoc(&live.doc, &format::iso_now_s()));
        }
        match self.folders.lock().expect("folders").read(&folder) {
            Ok(doc) => Look::Open(doc),
            Err(_) => Look::Unreadable,
        }
    }

    /// `LensService.outlines`: what each canvas shows through a lens.
    fn outlines(&self, ids: Vec<String>) -> Vec<Value> {
        let mut unique: Vec<String> = vec![];
        for id in ids {
            if !unique.contains(&id) {
                unique.push(id);
            }
        }
        unique
            .into_iter()
            .take(OUTLINES_MAX)
            .map(|id| {
                if !self.placed(&id) {
                    return json!({ "id": id, "state": "locked" });
                }
                {
                    let mut asked = self.lens_asked.lock().expect("asked");
                    if asked.len() > 10_000 {
                        asked.clear();
                    }
                    asked.insert(id.clone());
                }
                match self.look(&id) {
                    Look::Gone => json!({ "id": id, "state": "gone" }),
                    Look::Unreadable => json!({ "id": id, "state": "open" }),
                    Look::Open(doc) => {
                        let states: Vec<Option<String>> = super::canvas::items::item_states(&doc)
                            .into_iter()
                            .filter(|s| s.as_deref() != Some("not-planned"))
                            .collect();
                        json!({
                            "id": id,
                            "state": "open",
                            "title": doc.manifest["title"],
                            "preview": super::canvas::templates::preview_of(&doc, &self.heights(&id), true),
                            "done": states.iter().filter(|s| s.as_deref() == Some("done")).count(),
                            "total": states.len(),
                        })
                    }
                }
            })
            .collect()
    }

    /// `LensService.around`: the canvases around this one, outermost first.
    fn around(&self, id: &str) -> Vec<Value> {
        let mut out: Vec<Value> = vec![];
        let mut seen = HashSet::from([id.to_string()]);
        let mut at = id.to_string();
        for _ in 0..MAX_DEPTH {
            let holders: Vec<String> = {
                let db = self.db.lock().expect("db");
                db.prepare("SELECT DISTINCT canvas_id FROM canvas_lens WHERE target = ? ORDER BY canvas_id")
                    .and_then(|mut st| st.query_map([&at], |r| r.get(0)).map(|r| r.flatten().collect()))
                    .unwrap_or_default()
            };
            let ids: Vec<String> = holders.into_iter().filter(|c| !seen.contains(c)).collect();
            let project = self.placement(&at);
            let (home, rest): (Vec<String>, Vec<String>) = ids.into_iter().partition(|c| self.placement(c) == project);
            let mut found = false;
            for c in home.into_iter().chain(rest) {
                let Look::Open(doc) = self.look(&c) else { continue };
                let up: Option<(String, String, String)> = self
                    .db
                    .lock()
                    .expect("db")
                    .query_row(
                        "SELECT * FROM canvas_lens WHERE target = ? AND canvas_id = ? ORDER BY node_id, key LIMIT 1",
                        [&at, &c],
                        |r| Ok((r.get("node_id")?, r.get("key")?, r.get("label")?)),
                    )
                    .ok();
                let Some((node, key, label)) = up else { continue };
                seen.insert(c.clone());
                out.insert(
                    0,
                    json!({ "id": c, "title": doc.manifest["title"], "nodeId": node, "key": key, "label": label }),
                );
                at = c;
                found = true;
                break;
            }
            if !found {
                break;
            }
        }
        out
    }

    fn holders_of(&self, id: &str) -> Vec<String> {
        let db = self.db.lock().expect("db");
        db.prepare("SELECT DISTINCT canvas_id FROM canvas_lens WHERE target = ? ORDER BY canvas_id")
            .and_then(|mut st| st.query_map([id], |r| r.get(0)).map(|r| r.flatten().collect()))
            .unwrap_or_default()
    }
}

// --- Routes ---

pub async fn outlines_route(State(e): Shared, RawQuery(raw): RawQuery) -> Response<Body> {
    let given: Vec<String> = form_pairs(raw.as_deref().unwrap_or(""))
        .into_iter()
        .filter(|(k, _)| k == "ids")
        .map(|(_, v)| v)
        .collect();
    let ids: Vec<String> = given
        .join(",")
        .split(',')
        .filter(|id| !id.is_empty() && id.encode_utf16().count() <= 80)
        .take(OUTLINES_MAX)
        .map(str::to_string)
        .collect();
    tokio::task::spawn_blocking(move || reply(200, &json!({ "outlines": e.outlines(ids) })))
        .await
        .unwrap_or_else(|_| reply(500, &json!({ "error": "failed" })))
}

pub async fn around_route(State(e): Shared, axum::extract::Path(id): axum::extract::Path<String>) -> Response<Body> {
    tokio::task::spawn_blocking(move || {
        if !e.placed(&id) {
            return reply(404, &json!({ "error": "Canvas not found" }));
        }
        reply(200, &json!({ "around": e.around(&id), "holders": e.holders_of(&id) }))
    })
    .await
    .unwrap_or_else(|_| reply(500, &json!({ "error": "failed" })))
}

/// `Math.max(1, Math.min(Math.trunc(Number(limit)) || 40, 100))`.
fn limit_of(s: Option<&str>) -> i64 {
    let n = s
        .and_then(|s| format::js_num(Some(&Value::from(s))))
        .map(f64::trunc)
        .filter(|n| !n.is_nan() && *n != 0.0);
    n.unwrap_or(40.0).clamp(1.0, 100.0) as i64
}

pub async fn search_route(State(e): Shared, RawQuery(raw): RawQuery) -> Response<Body> {
    let mut qs: Vec<String> = vec![];
    let mut limit: Option<String> = None;
    for (k, v) in form_pairs(raw.as_deref().unwrap_or("")) {
        match k.as_str() {
            "q" => qs.push(v),
            "limit" if limit.is_none() => limit = Some(v),
            _ => {}
        }
    }
    let q = crate::native::text::slice16(&qs.join(","), 200);
    let limit = limit_of(limit.as_deref());
    tokio::task::spawn_blocking(move || {
        let results = search(&e.db.lock().expect("db"), &q, limit).unwrap_or_default();
        reply(200, &json!({ "results": results }))
    })
    .await
    .unwrap_or_else(|_| reply(500, &json!({ "error": "failed" })))
}

pub async fn rebuild_route(State(e): Shared) -> Response<Body> {
    tokio::task::spawn_blocking(move || match e.rebuild_indexes() {
        Ok(n) => reply(200, &json!({ "canvases": n })),
        Err(m) => reply(500, &json!({ "error": m })),
    })
    .await
    .unwrap_or_else(|_| reply(500, &json!({ "error": "failed" })))
}

/// A query string's pairs, `+` as space and percent-decoded.
pub fn form_pairs(raw: &str) -> Vec<(String, String)> {
    let decode = |s: &str| {
        let s = s.replace('+', " ");
        let b = s.as_bytes();
        let mut out = Vec::with_capacity(b.len());
        let mut i = 0;
        while i < b.len() {
            if b[i] == b'%'
                && i + 2 < b.len()
                && let Ok(v) = u8::from_str_radix(std::str::from_utf8(&b[i + 1..i + 3]).unwrap_or("x"), 16)
            {
                out.push(v);
                i += 3;
                continue;
            }
            out.push(b[i]);
            i += 1;
        }
        String::from_utf8_lossy(&out).into_owned()
    };
    raw.split('&')
        .filter(|p| !p.is_empty())
        .map(|p| match p.split_once('=') {
            Some((k, v)) => (decode(k), decode(v)),
            None => (decode(p), String::new()),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn queries_are_prefixes_of_words() {
        assert_eq!(fts_query("Café  plan-B!").as_deref(), Some("\"Café\"* \"plan\"* \"B\"*"));
        assert_eq!(fts_query("\"* OR"), Some("\"OR\"*".into()));
        assert_eq!(fts_query(" !! "), None);
    }

    #[test]
    fn limits_read_as_numbers() {
        for (s, n) in [
            (Some("1e2"), 100),
            (Some("0x10"), 16),
            (Some("abc"), 40),
            (Some(""), 40),
            (None, 40),
            (Some("-5"), 1),
            (Some(" 7 "), 7),
        ] {
            assert_eq!(limit_of(s), n, "{s:?}");
        }
    }
}
