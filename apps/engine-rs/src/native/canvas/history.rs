//! Note history (`canvases/history.ts`): `node_version` rows per note (the last 200, thinned with age), recorded from locks,
//! saves, outside edits and restores; `lastEdits` for the list; and notes the window deleted (`deleted_node`, trash.ts).

use super::format::{self, FolderDoc};
use crate::native::text::js_trim;
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Map, Value, json};
use std::collections::{HashMap, HashSet};
use std::sync::{LazyLock, Mutex};

/// Notes an agent moved to another canvas, not yet saved away from this one.
static MOVED: LazyLock<Mutex<HashMap<String, HashSet<String>>>> = LazyLock::new(Mutex::default);

pub fn moved_out(canvas: &str, node: &str) {
    MOVED.lock().expect("moved").entry(canvas.to_string()).or_default().insert(node.to_string());
}

/// `withoutMoved`: the last save without the notes moved out since (gone from `next`), so they don't count as deleted.
pub fn without_moved(canvas: &str, last: &FolderDoc, next: &FolderDoc) -> FolderDoc {
    let mut all = MOVED.lock().expect("moved");
    let Some(out) = all.get_mut(canvas) else { return last.clone() };
    let still: HashSet<&str> = format::blocks(&next.manifest).iter().filter_map(|b| b["id"].as_str()).collect();
    let moved: HashSet<String> = out.iter().filter(|n| !still.contains(n.as_str())).cloned().collect();
    out.retain(|n| !moved.contains(n));
    if out.is_empty() {
        all.remove(canvas);
    }
    if moved.is_empty() {
        return last.clone();
    }
    let mut f = last.clone();
    if let Some(Value::Array(blocks)) = f.manifest.get_mut("blocks") {
        blocks.retain(|b| !b["id"].as_str().is_some_and(|i| moved.contains(i)));
    }
    f
}

pub const KEEP_VERSIONS: i64 = 200;
const KEEP_DELETED_DAYS: i64 = 30;

/// One version to record.
pub struct Version<'a> {
    pub source: &'a str,
    pub user_id: Option<&'a str>,
    pub user_name: &'a str,
    pub title: &'a str,
    pub text: &'a str,
}

/// `HistoryStore.record`: a version unless it is the latest already; the first gets the text from before as its base.
pub fn record(db: &Connection, canvas: &str, node: &str, v: &Version, before: Option<(&str, &str)>) -> bool {
    let last = |db: &Connection| -> Option<(i64, String, String)> {
        db.query_row(
            "SELECT seq, text, title FROM node_version WHERE canvas_id = ?1 AND node_id = ?2 ORDER BY seq DESC LIMIT 1",
            params![canvas, node],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()
        .ok()
        .flatten()
    };
    let mut prev = last(db);
    if prev.is_none()
        && let Some((bt, btext)) = before
        && !js_trim(btext).is_empty()
        && (btext != v.text || bt != v.title)
    {
        let _ = db.execute(
            "INSERT INTO node_version (canvas_id, node_id, seq, at, user_id, user_name, source, title, text) VALUES (?1, ?2, 1, ?3, NULL, 'Before history', 'base', ?4, ?5)",
            params![canvas, node, crate::native::db::iso_now(), bt, btext],
        );
        prev = last(db);
    }
    if prev.as_ref().is_some_and(|(_, t, ti)| t == v.text && ti == v.title) {
        return false;
    }
    if prev.is_none() && js_trim(v.text).is_empty() {
        return false;
    }
    let seq = prev.as_ref().map_or(0, |p| p.0) + 1;
    let _ = db.execute(
        "INSERT INTO node_version (canvas_id, node_id, seq, at, user_id, user_name, source, title, text) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            canvas,
            node,
            seq,
            crate::native::db::iso_now(),
            v.user_id,
            v.user_name,
            v.source,
            v.title,
            v.text
        ],
    );
    let _ = db.execute(
        "DELETE FROM node_version WHERE canvas_id = ?1 AND node_id = ?2 AND seq <= ?3",
        params![canvas, node, seq - KEEP_VERSIONS],
    );
    if v.source != "base" {
        let before = prev.as_ref().map(|p| (p.2.as_str(), p.1.as_str()));
        crate::native::Engine::track_versioned(db, canvas, node, before, v.title, v.text, (v.user_id, v.user_name));
    }
    true
}

/// `nodeText` of a folder doc: a note's header title and its text.
pub fn note_of(doc: &FolderDoc, node: &str) -> Option<(String, String)> {
    let b = format::blocks(&doc.manifest).into_iter().find(|b| b["id"] == node)?;
    if !format::is_text(b) {
        return None;
    }
    let title = b.get("text").and_then(|t| t.get("title")).and_then(Value::as_str).unwrap_or("").to_string();
    Some((title, doc.bodies.get(node).cloned()?))
}

/// `recordUnlocked`: each note whose text or title changed at a save, unless someone holds its lock.
pub fn record_unlocked(db: &Connection, canvas: &str, prev: &FolderDoc, next: &FolderDoc, by: (Option<&str>, &str), held: &dyn Fn(&str) -> bool) {
    for (node, text) in &next.bodies {
        let Some(before) = prev.bodies.get(node) else { continue };
        let title = note_of(next, node).map(|n| n.0).unwrap_or_default();
        let prev_title = note_of(prev, node).map(|n| n.0).unwrap_or_default();
        if before == text && prev_title == title {
            continue;
        }
        if held(node) {
            continue;
        }
        let name = if by.1.is_empty() { "Someone" } else { by.1 };
        record(
            db,
            canvas,
            node,
            &Version {
                source: "editor",
                user_id: by.0,
                user_name: name,
                title: &title,
                text,
            },
            Some((&prev_title, before)),
        );
    }
}

/// `recordOutside`: each note an outside edit changed (new ones too).
pub fn record_outside(db: &Connection, canvas: &str, before: &FolderDoc, after: &FolderDoc) {
    for (node, text) in &after.bodies {
        let title = note_of(after, node).map(|n| n.0).unwrap_or_default();
        let prev = before.bodies.get(node);
        let prev_title = note_of(before, node).map(|n| n.0).unwrap_or_default();
        if prev == Some(text) && prev_title == title {
            continue;
        }
        let v = Version {
            source: "outside",
            user_id: None,
            user_name: "Outside edit",
            title: &title,
            text,
        };
        record(db, canvas, node, &v, prev.map(|p| (prev_title.as_str(), p.as_str())));
    }
}

/// `recordRemoved`: notes that went, kept 30 days to bring back. How many.
pub fn record_removed(db: &Connection, canvas: &str, before: &FolderDoc, after: &FolderDoc, by: (Option<&str>, &str)) -> usize {
    let keep: Vec<&Value> = format::blocks(&after.manifest).iter().map(|b| &b["id"]).collect();
    let gone: Vec<&Map<String, Value>> = format::blocks(&before.manifest).into_iter().filter(|b| !keep.contains(&&b["id"])).collect();
    let at = crate::native::db::iso_now();
    for b in &gone {
        let id = b["id"].as_str().unwrap_or("");
        let _ = db.execute(
            "INSERT OR REPLACE INTO deleted_node (canvas_id, node_id, at, by_id, by_name, block, text) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                canvas,
                id,
                at,
                by.0,
                by.1,
                crate::native::text::js_stringify(&Value::Object((*b).clone())),
                before.bodies.get(id).map(String::as_str).unwrap_or("")
            ],
        );
    }
    if !gone.is_empty() {
        let _ = db.execute("DELETE FROM deleted_node WHERE at < ?1", [cutoff(KEEP_DELETED_DAYS)]);
    }
    gone.len()
}

/// An ISO time (with ms) `days` ago.
pub fn cutoff(days: i64) -> String {
    let t = std::time::SystemTime::now() - std::time::Duration::from_secs((days * 86_400) as u64);
    crate::native::db::iso(t)
}

// --- Titles ---

fn word(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_'
}

/// core `unmarked`: `==words==` and `==colour:words==` as their words.
pub fn unmarked(s: &str) -> String {
    let chars: Vec<char> = s.chars().collect();
    let mut out = String::new();
    let mut i = 0;
    'outer: while i < chars.len() {
        if chars[i] == '=' && chars.get(i + 1) == Some(&'=') && (i == 0 || !(word(chars[i - 1]) || chars[i - 1] == '=')) {
            let mut start = i + 2;
            for colour in ["yellow", "green", "pink", "blue"] {
                let c: Vec<char> = format!("{colour}:").chars().collect();
                if chars[start..].starts_with(&c) && chars.get(start + c.len()).is_some_and(|x| !x.is_whitespace() && *x != '=') {
                    start += c.len();
                    break;
                }
            }
            if chars.get(start).is_some_and(|x| !x.is_whitespace() && *x != '=') {
                let mut j = start + 1;
                while j + 1 < chars.len() {
                    let last = chars[j - 1];
                    if chars[j] == '='
                        && chars[j + 1] == '='
                        && !last.is_whitespace()
                        && last != '='
                        && chars.get(j + 2).is_none_or(|x| !(word(*x) || *x == '='))
                    {
                        out.extend(&chars[start..j]);
                        i = j + 2;
                        continue 'outer;
                    }
                    j += 1;
                }
            }
        }
        out.push(chars[i]);
        i += 1;
    }
    out
}

/// core `displayTitle`: the header title, else the first line with words (its heading marks and highlights off).
pub fn display_title(title: &str, body: &str) -> String {
    let custom = js_trim(title);
    if !custom.is_empty() {
        return custom.to_string();
    }
    static COVER: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| regex::Regex::new(r"(?i)^!\[cover:\s*([^\]]*)\]\(.+\)\s*$").unwrap());
    let cover = body
        .split('\n')
        .next()
        .and_then(|line| COVER.captures(line))
        .and_then(|c| c.get(1))
        .map(|m| m.as_str());
    let Some(first) = body.split('\n').skip(usize::from(cover.is_some())).find(|l| !js_trim(l).is_empty()).or(cover) else {
        return String::new();
    };
    let t = first.trim_start();
    let hashes = t.chars().take_while(|c| *c == '#').count();
    let rest = &t[hashes..];
    let line = if (1..=6).contains(&hashes) && rest.starts_with(char::is_whitespace) {
        rest.trim_start()
    } else {
        first
    };
    js_trim(&unmarked(line)).to_string()
}

// --- Reading ---

/// A newest version: canvas, note, when, who (id, name), title, text.
type Newest = (String, String, String, Option<String>, String, String, String);

/// `lastEdits` (one per canvas) or `noteEdits` (one per note of a canvas): the newest version, or a newer tracked change.
pub fn last_edits(db: &Connection, canvas: Option<&str>) -> Vec<(String, Value)> {
    let by = if canvas.is_some() { "node_id" } else { "canvas_id" };
    let filter = if canvas.is_some() { "AND canvas_id = ?1" } else { "" };
    let mut out: Vec<(String, Value)> = Vec::new();
    let sql =
        format!("SELECT canvas_id, node_id, MAX(at) AS at, user_id, user_name, title, text FROM node_version WHERE source <> 'base' {filter} GROUP BY {by}");
    if let Ok(mut st) = db.prepare(&sql) {
        let map = |r: &rusqlite::Row| -> rusqlite::Result<Newest> { Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?)) };
        let rows: Vec<_> = match canvas {
            Some(c) => st.query_map([c], map).map(|r| r.flatten().collect()).unwrap_or_default(),
            None => st.query_map([], map).map(|r| r.flatten().collect()).unwrap_or_default(),
        };
        for (c, node, at, uid, name, title, text) in rows {
            let label = display_title(&title, &text);
            let mut v = json!({ "at": at, "by": name });
            if let Some(u) = uid.filter(|u| !u.is_empty()) {
                v["byId"] = json!(u);
            }
            v["nodeId"] = json!(node);
            v["label"] = json!(if label.is_empty() { "Untitled".to_string() } else { label });
            v["what"] = json!("Edited");
            out.push((if canvas.is_some() { node } else { c }, v));
        }
    }
    out
}

/// A note's field changes and flagged edits from the change log, newest first (`fields`).
pub fn fields(db: &Connection, canvas: &str, node: &str) -> Vec<Value> {
    use crate::native::tracking::changes::{track_change_flags, track_change_text};
    let Ok(mut st) = db.prepare(
        "SELECT item_key, kind, data, by_name, at FROM change_event WHERE canvas_id = ?1 AND node_id = ?2 AND kind IN ('added', 'removed', 'state', 'start', 'due', 'owner', 'priority', 'estimate', 'labels', 'milestone', 'parent', 'blocker', 'files', 'edited') ORDER BY id DESC LIMIT 200",
    ) else {
        return vec![];
    };
    let rows = st.query_map(params![canvas, node], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
            r.get::<_, String>(3)?,
            r.get::<_, String>(4)?,
        ))
    });
    rows.map(|rows| {
        rows.flatten()
            .map(|(key, kind, data, by, at)| {
                let d: Value = serde_json::from_str(&data).unwrap_or(Value::Null);
                let from = d["from"].as_str().filter(|v| !v.is_empty());
                let to = d["to"].as_str().filter(|v| !v.is_empty());
                let edited = kind == "edited";
                let mut v = json!({ "key": key, "kind": kind, "label": d["label"] });
                if let Some(f) = from {
                    v["from"] = json!(f);
                }
                if let Some(t) = to {
                    v["to"] = json!(t);
                }
                if edited {
                    v["text"] = json!(d["summary"].as_str().unwrap_or(""));
                    let flags: Vec<&str> = ["architecture", "scope", "dates"]
                        .into_iter()
                        .filter(|f| d["flags"].as_array().is_some_and(|l| l.iter().any(|x| x == f)))
                        .collect();
                    v["flags"] = json!(flags);
                } else {
                    v["text"] = json!(track_change_text(&kind, from, to));
                    v["flags"] = json!(track_change_flags(&kind, from, to));
                }
                v["by"] = json!(by);
                v["at"] = json!(at);
                v
            })
            .collect()
    })
    .unwrap_or_default()
}

/// A note's versions, newest first (`versions` of the history route).
pub fn versions(db: &Connection, canvas: &str, node: &str) -> Vec<Value> {
    let mut st = db
        .prepare("SELECT seq, at, user_id, user_name, source, title, text FROM node_version WHERE canvas_id = ?1 AND node_id = ?2 ORDER BY seq DESC")
        .expect("a query");
    st.query_map(params![canvas, node], |r| {
        let uid: Option<String> = r.get(2)?;
        let text: String = r.get(6)?;
        let mut v = json!({ "seq": r.get::<_, i64>(0)?, "at": r.get::<_, String>(1)? });
        if let Some(u) = uid {
            v["userId"] = json!(u);
        }
        v["userName"] = json!(r.get::<_, String>(3)?);
        v["source"] = json!(r.get::<_, String>(4)?);
        v["title"] = json!(r.get::<_, String>(5)?);
        v["lines"] = json!(text.split('\n').count());
        v["text"] = json!(text);
        Ok(v)
    })
    .map(|r| r.flatten().collect())
    .unwrap_or_default()
}

/// core `diffLines` as `same`/`del`/`add` ops.
pub(crate) fn diff_lines<'a>(a: &[&'a str], b: &[&'a str]) -> Vec<(char, &'a str)> {
    let mut start = 0;
    while start < a.len() && start < b.len() && a[start] == b[start] {
        start += 1;
    }
    let (mut ea, mut eb) = (a.len(), b.len());
    while ea > start && eb > start && a[ea - 1] == b[eb - 1] {
        ea -= 1;
        eb -= 1;
    }
    let (x, y) = (&a[start..ea], &b[start..eb]);
    let (n, m) = (x.len(), y.len());
    let mut mid = Vec::new();
    if n * m > 4_000_000 {
        mid.extend(x.iter().map(|t| ('-', *t)));
        mid.extend(y.iter().map(|t| ('+', *t)));
    } else {
        let w = m + 1;
        let mut lcs = vec![0u32; (n + 1) * w];
        for i in (0..n).rev() {
            for j in (0..m).rev() {
                lcs[i * w + j] = if x[i] == y[j] {
                    lcs[(i + 1) * w + j + 1] + 1
                } else {
                    lcs[(i + 1) * w + j].max(lcs[i * w + j + 1])
                };
            }
        }
        let (mut i, mut j) = (0, 0);
        while i < n || j < m {
            if i < n && j < m && x[i] == y[j] {
                mid.push(('=', x[i]));
                i += 1;
                j += 1;
            } else if j < m && (i == n || lcs[i * w + j + 1] >= lcs[(i + 1) * w + j]) {
                mid.push(('+', y[j]));
                j += 1;
            } else {
                mid.push(('-', x[i]));
                i += 1;
            }
        }
    }
    let mut out: Vec<(char, &str)> = a[..start].iter().map(|t| ('=', *t)).collect();
    out.extend(mid);
    out.extend(a[ea..].iter().map(|t| ('=', *t)));
    out
}

/// `thin`: after 30 days a note keeps its first version and its last of each day, after 90 days of each week.
pub fn thin(db: &Connection) {
    let _ = db.execute(
        "DELETE FROM node_version WHERE at < :day
          AND seq <> (SELECT MIN(f.seq) FROM node_version f WHERE f.canvas_id = node_version.canvas_id AND f.node_id = node_version.node_id)
          AND seq <> (SELECT MAX(w.seq) FROM node_version w WHERE w.canvas_id = node_version.canvas_id AND w.node_id = node_version.node_id
              AND (CASE WHEN w.at < :week THEN strftime('%Y-%W', w.at) ELSE substr(w.at, 1, 10) END)
                = (CASE WHEN node_version.at < :week THEN strftime('%Y-%W', node_version.at) ELSE substr(node_version.at, 1, 10) END))",
        rusqlite::named_params! { ":day": cutoff(30), ":week": cutoff(90) },
    );
}

/// Notes deleted in the last 30 days, newest first, one per note (`GET /api/canvases/:id/deleted`'s `notes`).
pub fn deleted_notes(db: &Connection, canvas: &str) -> Vec<Value> {
    let mut st = db
        .prepare("SELECT node_id, at, by_name, block, text FROM deleted_node WHERE canvas_id = ?1 AND at >= ?2 ORDER BY at DESC")
        .expect("a query");
    let rows: Vec<(String, String, String, String, String)> = st
        .query_map(params![canvas, cutoff(KEEP_DELETED_DAYS)], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
        })
        .map(|r| r.flatten().collect())
        .unwrap_or_default();
    let mut seen = std::collections::HashSet::new();
    rows.into_iter()
        .filter(|r| seen.insert(r.0.clone()))
        .map(|(node, at, by, block, text)| {
            let b: Value = serde_json::from_str(&block).unwrap_or(Value::Null);
            let title = display_title(b["text"]["title"].as_str().unwrap_or(""), &text);
            let title = if title.is_empty() {
                b["file"]["fileName"].as_str().unwrap_or("Untitled").to_string()
            } else {
                title
            };
            let preview = crate::native::text::slice16(js_trim(&text.split_whitespace().collect::<Vec<_>>().join(" ")), 140);
            json!({ "nodeId": node, "type": b["type"].as_str().unwrap_or("smartNode"), "title": title, "preview": preview, "at": at, "by": by })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn db() -> Connection {
        let d = Connection::open_in_memory().unwrap();
        d.execute_batch(
            "CREATE TABLE node_version (canvas_id TEXT NOT NULL, node_id TEXT NOT NULL, seq INTEGER NOT NULL, at TEXT NOT NULL, user_id TEXT, user_name TEXT NOT NULL, source TEXT NOT NULL, title TEXT NOT NULL, text TEXT NOT NULL, PRIMARY KEY (canvas_id, node_id, seq));",
        )
        .unwrap();
        d
    }

    #[test]
    fn versions_are_recorded_once_with_a_base_before_the_first() {
        let d = db();
        let v = |t: &'static str| Version {
            source: "editor",
            user_id: Some("u"),
            user_name: "Ann",
            title: "T",
            text: t,
        };
        assert!(record(&d, "C", "N", &v("two"), Some(("T", "one"))));
        assert!(!record(&d, "C", "N", &v("two"), None));
        assert!(record(&d, "C", "N", &v("three"), None));
        let vs = versions(&d, "C", "N");
        assert_eq!(
            vs.iter().map(|v| v["source"].as_str().unwrap()).collect::<Vec<_>>(),
            ["editor", "editor", "base"]
        );
        assert_eq!(vs[2]["userName"], "Before history");
        assert!(vs[2].get("userId").is_none());
        assert!(!record(
            &d,
            "C",
            "M",
            &Version {
                source: "outside",
                user_id: None,
                user_name: "x",
                title: "",
                text: "  "
            },
            None
        ));
        let edits = last_edits(&d, Some("C"));
        assert_eq!(
            edits[0].1,
            json!({ "at": vs[0]["at"], "by": "Ann", "byId": "u", "nodeId": "N", "label": "T", "what": "Edited" })
        );
    }

    #[test]
    fn titles_as_core_has_them() {
        assert_eq!(display_title("", "![cover: Snow](files/s.png)\n\n# First light"), "First light");
        assert_eq!(display_title("", "![cover: Snow](files/s.png)"), "Snow");
        assert_eq!(display_title("  ", "\n## ==Big== ==blue:plan== x==y== "), "Big plan x==y==");
        assert_eq!(display_title(" T ", "body"), "T");
        assert_eq!(unmarked("a ==b c== d"), "a b c d");
    }
}
