//! History's routes (`canvases/routes/history.ts`): a note's text, the canvas's edits, a note's versions, one version,
//! and restore. No error handler of their own: validation answers as Fastify does.

use super::doc;
use super::service::not_found;
use crate::native::Engine;
use crate::native::body::{self, Field, reply};
use axum::body::Body;
use axum::extract::{Path, Request, State};
use axum::http::Response;
use serde_json::{Value, json};
use std::sync::Arc;

type Shared = State<Arc<Engine>>;

fn error(status: u16, m: impl Into<String>) -> Response<Body> {
    reply(status, &json!({ "error": m.into() }))
}

impl Engine {
    /// A note's title and text: live, else from its folder.
    pub fn current_note(&self, id: &str, node: &str) -> Option<(String, String)> {
        if let Some(n) = self.live_note(id, node) {
            return Some(n);
        }
        let folder = self.canvas_folder(id)?;
        let disk = self.folders.lock().expect("folders").read(&folder).ok()?;
        super::history::note_of(&disk, node)
    }

    /// A version back into the note: checkpointed first, recorded as a restore, saved.
    fn restore_version(&self, id: &str, node: &str, title: &str, text: &str) -> Result<bool, String> {
        let _turn = self.canvas_turns.lock().expect("turns");
        let d = self.open_canvas(id)?;
        let Some((now_title, now_text)) = self.live_note(id, node) else {
            return Ok(false);
        };
        let (pid, pname) = {
            let p = self.person.lock().expect("person");
            (p.info.id.clone(), p.info.name.clone())
        };
        {
            let db = self.db.lock().expect("db");
            let has: bool = db
                .query_row("SELECT 1 FROM node_version WHERE canvas_id = ?1 AND node_id = ?2 LIMIT 1", [id, node], |_| {
                    Ok(())
                })
                .is_ok();
            let (source, name) = if has { ("other", "Unrecorded change") } else { ("base", "Before history") };
            super::history::record(
                &db,
                id,
                node,
                &super::history::Version {
                    source,
                    user_id: None,
                    user_name: name,
                    title: &now_title,
                    text: &now_text,
                },
                None,
            );
        }
        {
            let mut live = d.lock().expect("doc");
            doc::set_node_text(&live.doc, node, text, title, doc::ORIGIN_SERVER);
            live.changed();
        }
        {
            let db = self.db.lock().expect("db");
            super::history::record(
                &db,
                id,
                node,
                &super::history::Version {
                    source: "restore",
                    user_id: Some(&pid),
                    user_name: &pname,
                    title,
                    text,
                },
                None,
            );
        }
        self.write_out(id)?;
        Ok(true)
    }
}

pub async fn text(State(e): Shared, Path((id, node)): Path<(String, String)>) -> Response<Body> {
    tokio::task::spawn_blocking(move || {
        if e.canvas_folder(&id).is_none() {
            return error(404, not_found(&id));
        }
        match e.current_note(&id, &node) {
            Some((title, text)) => reply(200, &json!({ "title": title, "text": text })),
            None => error(404, "No such note"),
        }
    })
    .await
    .unwrap_or_else(|_| error(500, "failed"))
}

pub async fn edits(State(e): Shared, Path(id): Path<String>) -> Response<Body> {
    tokio::task::spawn_blocking(move || {
        if e.canvas_folder(&id).is_none() {
            return error(404, not_found(&id));
        }
        let edits: serde_json::Map<String, Value> = super::history::last_edits(&e.db.lock().expect("db"), Some(&id)).into_iter().collect();
        reply(200, &json!({ "edits": edits }))
    })
    .await
    .unwrap_or_else(|_| error(500, "failed"))
}

pub async fn versions(State(e): Shared, Path((id, node)): Path<(String, String)>) -> Response<Body> {
    tokio::task::spawn_blocking(move || {
        if e.canvas_folder(&id).is_none() {
            return error(404, not_found(&id));
        }
        let versions: Vec<Value> = super::history::versions(&e.db.lock().expect("db"), &id, &node)
            .into_iter()
            .map(|mut v| {
                v.as_object_mut().expect("an object").remove("text");
                v
            })
            .collect();
        reply(
            200,
            &json!({ "versions": versions, "fields": super::history::fields(&e.db.lock().expect("db"), &id, &node) }),
        )
    })
    .await
    .unwrap_or_else(|_| error(500, "failed"))
}

pub async fn version(State(e): Shared, Path((id, node, seq)): Path<(String, String, String)>) -> Response<Body> {
    tokio::task::spawn_blocking(move || {
        if e.canvas_folder(&id).is_none() {
            return error(404, not_found(&id));
        }
        let seq: Option<i64> = crate::native::canvas::format::js_num(Some(&json!(seq)))
            .filter(|n| n.fract() == 0.0)
            .map(|n| n as i64);
        match super::history::versions(&e.db.lock().expect("db"), &id, &node)
            .into_iter()
            .find(|v| Some(v["seq"].as_i64().unwrap_or(-1)) == seq)
        {
            Some(v) => reply(200, &v),
            None => error(404, "No such version"),
        }
    })
    .await
    .unwrap_or_else(|_| error(500, "failed"))
}

pub async fn restore(State(e): Shared, Path((id, node)): Path<(String, String)>, req: Request) -> Response<Body> {
    let (parts, b) = req.into_parts();
    let checked = match body::parse(&parts.headers, b)
        .await
        .and_then(|v| body::check_object(&v, &[("seq", Field::Int { min: 1, max: i64::MAX })], &["seq"]))
    {
        Ok(c) => c,
        Err(f) => return f.reply(),
    };
    let seq = checked["seq"].as_i64().unwrap_or(0);
    tokio::task::spawn_blocking(move || {
        if e.canvas_folder(&id).is_none() {
            return error(404, not_found(&id));
        }
        let Some(v) = super::history::versions(&e.db.lock().expect("db"), &id, &node)
            .into_iter()
            .find(|v| v["seq"] == seq)
        else {
            return error(404, "No such version");
        };
        let me = e.person.lock().expect("person").info.id.clone();
        if let Some(h) = e
            .locks
            .lock()
            .expect("locks")
            .list(&id)
            .into_iter()
            .find(|l| l["node"] == node.as_str() && l["userId"] != me.as_str())
        {
            return error(409, format!("{} is editing this note", h["name"].as_str().unwrap_or("")));
        }
        match e.restore_version(&id, &node, v["title"].as_str().unwrap_or(""), v["text"].as_str().unwrap_or("")) {
            Ok(true) => reply(200, &json!({ "ok": true })),
            Ok(false) => error(404, "No such note"),
            Err(err) => error(500, err),
        }
    })
    .await
    .unwrap_or_else(|_| error(500, "failed"))
}
