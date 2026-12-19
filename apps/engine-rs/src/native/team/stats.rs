//! A project's Stats view (`team/routes/project-views.ts`): editing stats across the project's canvases, with core's
//! `ActivityStore.summary` and `docTotals`.

use crate::native::Engine;
use crate::native::body::reply;
use crate::native::canvas::format::{self, FILE_NODE, FolderDoc, TEXT_NODE};
use axum::body::Body;
use axum::extract::{Path, State};
use axum::http::Response;
use rusqlite::{Connection, params_from_iter, types::Value as Sql};
use serde_json::{Value, json};
use std::path::Path as FsPath;
use std::sync::Arc;

const DAY_MS: i64 = 86_400_000;

impl Engine {
    /// The project's canvases (scan entries), the most recently updated first.
    pub fn project_canvases(&self, project: &str) -> Vec<Value> {
        let scan = self.folders.lock().expect("folders").scan();
        scan.canvases
            .into_iter()
            .filter(|c| c["id"].as_str().is_some_and(|id| self.placement(id) == project))
            .collect()
    }
}

/// Include reviewed notes even after their last check or link is removed. The editor parses candidate pages.
fn review_notes(e: &Engine, project: &str) -> Value {
    let reviewed = e
        .project_doc(project)
        .map(|d| crate::native::comments::doc::reviewed_notes(&d.lock().expect("doc").doc))
        .unwrap_or_default();
    let mut notes = Vec::new();
    let mut unreadable = Vec::new();
    for canvas in e.project_canvases(project) {
        let Some(id) = canvas["id"].as_str() else { continue };
        let Some(doc) = e.current_doc(id) else {
            unreadable.push(canvas["title"].clone());
            continue;
        };
        for b in format::blocks(&doc.manifest) {
            if b.get("type").and_then(Value::as_str) != Some(TEXT_NODE) {
                continue;
            }
            let Some(node) = b.get("id").and_then(Value::as_str) else { continue };
            let body = doc.bodies.get(node).map_or("", String::as_str);
            let custom = b.get("text").and_then(|t| t.get("title")).and_then(Value::as_str).unwrap_or("");
            if !body.contains(['[', '<']) && !body.contains("://") && !reviewed.contains(&format!("{id}/{node}")) {
                continue;
            }
            let pages = format::split_pages(body);
            let title = crate::native::canvas::history::display_title(custom, &pages[0]);
            notes.push(json!({ "canvasId": id, "nodeId": node, "title": title, "pages": pages }));
        }
    }
    json!({ "notes": notes, "unreadable": unreadable })
}

pub async fn reviews(State(e): State<Arc<Engine>>, Path(id): Path<String>) -> Response<Body> {
    tokio::task::spawn_blocking(move || {
        if e.project_info(&id).is_none() {
            return reply(404, &json!({ "error": "No such project" }));
        }
        reply(200, &review_notes(&e, &id))
    })
    .await
    .unwrap_or_else(|_| reply(500, &json!({ "error": "failed" })))
}

/// `words`: the page marks and Markdown punctuation as spaces, then what's left in pieces.
fn words(md: &str) -> usize {
    let plain = md.replace(format::PAGE_BREAK, " ");
    plain
        .split(|c: char| "#>*_`~[]()!|-".contains(c) || c.is_whitespace() || c == '\u{feff}')
        .filter(|w| !w.is_empty())
        .count()
}

/// `docTotals`: notes, words and file nodes in one canvas.
pub fn doc_totals(doc: &FolderDoc) -> (usize, usize, usize) {
    let (mut notes, mut w, mut files) = (0, 0, 0);
    for b in format::blocks(&doc.manifest) {
        match b.get("type").and_then(Value::as_str) {
            Some(TEXT_NODE) => {
                notes += 1;
                w += words(doc.bodies.get(b.get("id").and_then(Value::as_str).unwrap_or("")).map_or("", String::as_str));
            }
            Some(FILE_NODE) => files += 1,
            _ => {}
        }
    }
    (notes, w, files)
}

/// `canvasFiles`: the files in a canvas folder's `files/`, thumbnails included, unfinished uploads not.
pub fn canvas_files(dir: &FsPath) -> (u64, u64) {
    let (mut count, mut bytes) = (0, 0);
    for entry in std::fs::read_dir(dir.join("files")).into_iter().flatten().flatten() {
        if entry.file_name().to_string_lossy().ends_with(".upload") {
            continue;
        }
        if let Some(m) = entry.metadata().ok().filter(|m| m.is_file()) {
            count += 1;
            bytes += m.len();
        }
    }
    (count, bytes)
}

fn editors(db: &Connection, canvas: &str) -> Vec<(i64, Option<String>)> {
    let mut st = db
        .prepare("SELECT SUM(minutes), MAX(last_at) FROM activity WHERE canvas_id = ?1 GROUP BY user_id")
        .expect("a query");
    st.query_map([canvas], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, Option<String>>(1)?)))
        .map(|r| r.flatten().collect())
        .unwrap_or_default()
}

fn day_of(ms: i64) -> String {
    format::iso_s(ms)[..10].to_string()
}

/// `ActivityStore.summary`: the last `days` days, oldest first (days with no editing included), the busiest canvases and people.
fn summary(db: &Connection, now: i64, titles: &[(String, String)], days: i64, only: &[String]) -> Value {
    let since = day_of(now - (days - 1) * DAY_MS);
    let in_set = format!(
        " AND canvas_id IN ({})",
        if only.is_empty() { "''".to_string() } else { vec!["?"; only.len()].join(",") }
    );
    let args = || params_from_iter(std::iter::once(Sql::Text(since.clone())).chain(only.iter().map(|o| Sql::Text(o.clone()))));
    let per_day: std::collections::HashMap<String, i64> = db
        .prepare(&format!("SELECT day, SUM(minutes) FROM activity WHERE day >= ?{in_set} GROUP BY day"))
        .and_then(|mut st| {
            st.query_map(args(), |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))
                .map(|r| r.flatten().collect())
        })
        .unwrap_or_default();
    let day_list: Vec<Value> = (0..days)
        .rev()
        .map(|i| {
            let day = day_of(now - i * DAY_MS);
            json!({ "day": day, "minutes": per_day.get(&day).copied().unwrap_or(0) })
        })
        .collect();
    let busiest: Vec<(String, i64)> = db
        .prepare(&format!(
            "SELECT canvas_id, SUM(minutes) AS m FROM activity WHERE day >= ?{in_set} GROUP BY canvas_id ORDER BY m DESC LIMIT 20"
        ))
        .and_then(|mut st| {
            st.query_map(args(), |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))
                .map(|r| r.flatten().collect())
        })
        .unwrap_or_default();
    let canvases: Vec<Value> = busiest
        .into_iter()
        .filter_map(|(id, m)| {
            titles
                .iter()
                .find(|(t, _)| *t == id)
                .map(|(_, title)| json!({ "canvasId": id, "title": title, "minutes": m }))
        })
        .take(8)
        .collect();
    let people: Vec<Value> = db
        .prepare(&format!(
            "SELECT user_id, MAX(user_name) AS name, SUM(minutes) AS m, MAX(last_at) AS last FROM activity WHERE day >= ? AND user_id <> ''{in_set} GROUP BY user_id ORDER BY m DESC LIMIT 8"
        ))
        .and_then(|mut st| {
            st.query_map(args(), |r| {
                Ok(json!({ "userId": r.get::<_, String>(0)?, "name": r.get::<_, String>(1)?, "minutes": r.get::<_, i64>(2)?, "lastAt": r.get::<_, String>(3)? }))
            })
            .map(|r| r.flatten().collect())
        })
        .unwrap_or_default();
    json!({ "days": day_list, "canvases": canvases, "people": people })
}

pub async fn stats(State(e): State<Arc<Engine>>, Path(id): Path<String>) -> Response<Body> {
    tokio::task::spawn_blocking(move || {
        if e.project_info(&id).is_none() {
            return reply(404, &json!({ "error": "No such project" }));
        }
        let list = e.project_canvases(&id);
        let mut rows = Vec::new();
        for c in &list {
            let (cid, folder) = (c["id"].as_str().unwrap_or(""), c["folder"].as_str().unwrap_or(""));
            let doc = e.current_doc(cid).or_else(|| e.folders.lock().expect("folders").read(folder).ok());
            let (notes, w, files) = doc.as_ref().map_or((0, 0, 0), doc_totals);
            let (_, bytes) = canvas_files(&e.config.library.join(folder));
            let eds = editors(&e.db.lock().expect("db"), cid);
            let last = eds.iter().filter_map(|(_, at)| at.clone()).max();
            let mut row = json!({ "id": cid, "title": c["title"], "notes": notes, "words": w, "files": files, "bytes": bytes, "minutes": eds.iter().map(|(m, _)| m).sum::<i64>() });
            if !eds.is_empty()
                && let Some(l) = last
            {
                row["lastAt"] = json!(l);
            }
            rows.push(row);
        }
        let sum = |k: &str| rows.iter().map(|r| r[k].as_u64().unwrap_or(0)).sum::<u64>();
        let titles: Vec<(String, String)> = list.iter().map(|c| (c["id"].as_str().unwrap_or("").to_string(), c["title"].as_str().unwrap_or("").to_string())).collect();
        let only: Vec<String> = titles.iter().map(|(id, _)| id.clone()).collect();
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64);
        let activity = summary(&e.db.lock().expect("db"), now, &titles, 30, &only);
        reply(
            200,
            &json!({
                "totals": { "canvases": rows.len(), "notes": sum("notes"), "words": sum("words"), "files": sum("files"), "bytes": sum("bytes") },
                "activity": activity,
                "canvases": rows,
            }),
        )
    })
    .await
    .unwrap_or_else(|_| reply(500, &json!({ "error": "failed" })))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::native::testing::{canvas_in, open};

    #[tokio::test]
    async fn review_notes_keep_live_pages_and_stay_inside_the_project() {
        use yrs::{Map as _, Transact};
        let dir = tempfile::tempdir().unwrap();
        let e = open(dir.path());
        let here = e.create_project("Bench");
        let other = e.create_project("Office");
        let id = canvas_in(&e, &here, "Bench", "Housing");
        let elsewhere = canvas_in(&e, &other, "Office", "Other");
        let pages = ["## Requirements\n- [x] Fits".to_string(), "- [ ] Draft".to_string()];
        for cid in [&id, &elsewhere] {
            let d = e.open_canvas(cid).unwrap();
            let live = d.lock().unwrap();
            for (key, body) in [
                ("N1", format::join_pages(&pages)),
                ("N2", "## Requirements\nUse steel".to_string()),
                ("N3", "Other".to_string()),
            ] {
                let raw = json!({ "id": key, "text": { "title": "Fit" } });
                let block = format::decode_block(raw.as_object().unwrap(), &format::iso_now_s());
                crate::native::canvas::doc::insert_node(&live.doc, &block, &body);
            }
        }
        {
            let d = e.project_doc(&here).unwrap();
            let live = d.lock().unwrap();
            let reviews = live.doc.get_or_insert_map("reviews");
            reviews.insert(&mut live.doc.transact_mut(), format!("{id}/N2/me/r1"), "review");
        }
        let result = review_notes(&e, &here);
        let notes = result["notes"].as_array().unwrap();
        assert_eq!(notes.len(), 2);
        assert!(notes.iter().all(|n| n["canvasId"] == id && n["title"] == "Fit"));
        assert_eq!(notes.iter().find(|n| n["nodeId"] == "N1").unwrap()["pages"], json!(pages));
        assert_eq!(
            notes.iter().find(|n| n["nodeId"] == "N2").unwrap()["pages"],
            json!(["## Requirements\nUse steel"])
        );
        assert_eq!(result["unreadable"], json!([]));
        e.close().unwrap();
    }
}
