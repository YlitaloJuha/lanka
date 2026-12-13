//! Canvases that don't load (`canvases/routes/issues.ts`): their canvas.json read, and fixed by hand (checked as JSON and
//! as a manifest; another canvas's id refused), then the library scanned again.

use crate::native::Engine;
use crate::native::body::{self, Field, reply};
use axum::body::Body;
use axum::extract::{Path, Request, State};
use axum::http::Response;
use serde_json::{Value, json};
use std::sync::Arc;

fn issue(e: &Engine, folder: &str) -> Option<Value> {
    e.folders.lock().expect("folders").scan().issues.into_iter().find(|i| i["folder"] == folder)
}

pub async fn get(State(e): State<Arc<Engine>>, Path(folder): Path<String>) -> Response<Body> {
    tokio::task::spawn_blocking(move || {
        let Some(i) = issue(&e, &folder) else {
            return reply(404, &json!({ "error": "No such broken canvas" }));
        };
        let file = e.config.library.join(&folder).join(super::format::MANIFEST);
        let mut v = json!({ "folder": folder, "message": i["message"] });
        if let Some(d) = i.get("duplicateOf") {
            v["duplicateOf"] = d.clone();
        }
        v["path"] = json!(file.to_string_lossy());
        v["text"] = json!(std::fs::read_to_string(&file).unwrap_or_default());
        reply(200, &v)
    })
    .await
    .unwrap_or_else(|_| reply(500, &json!({ "error": "failed" })))
}

pub async fn put(State(e): State<Arc<Engine>>, Path(folder): Path<String>, req: Request) -> Response<Body> {
    let (parts, b) = req.into_parts();
    let checked = match body::parse(&parts.headers, b).await.and_then(|v| {
        body::check_object(
            &v,
            &[(
                "text",
                Field::Str {
                    min: 0,
                    max: 5_000_000,
                    nonblank: false,
                },
            )],
            &["text"],
        )
    }) {
        Ok(c) => c,
        Err(f) => return f.reply(),
    };
    let text = checked["text"].as_str().unwrap_or("").to_string();
    tokio::task::spawn_blocking(move || {
        if issue(&e, &folder).is_none() {
            return reply(404, &json!({ "error": "No such broken canvas" }));
        }
        let raw: Value = match serde_json::from_str(&text) {
            Ok(v) => v,
            Err(err) => {
                return reply(
                    400,
                    &json!({ "ok": false, "error": err.to_string(), "line": err.line(), "column": err.column() }),
                );
            }
        };
        if let Err(err) = super::format::decode_manifest(&raw, &super::format::iso_now_s()) {
            return reply(400, &json!({ "ok": false, "error": err }));
        }
        let taken = {
            let mut f = e.folders.lock().expect("folders");
            f.scan()
                .canvases
                .into_iter()
                .find(|c| c["id"] == raw["id"] && c["folder"] != folder.as_str())
                .map(|c| c["folder"].clone())
        };
        if let Some(other) = taken {
            return reply(
                409,
                &json!({ "ok": false, "error": format!("Same canvas id as \"{}\"", other.as_str().unwrap_or("")) }),
            );
        }
        let body = if text.ends_with('\n') { text } else { format!("{text}\n") };
        if let Err(err) = crate::native::data::atomic_write(&e.config.library.join(&folder).join(super::format::MANIFEST), body.as_bytes()) {
            return reply(500, &json!({ "ok": false, "error": err.to_string() }));
        }
        let scan = e.folders.lock().expect("folders").scan();
        match scan.canvases.into_iter().find(|c| c["folder"] == folder.as_str()) {
            Some(entry) => {
                e.refresh_projects();
                e.library_event();
                reply(200, &json!({ "ok": true, "entry": entry }))
            }
            None => {
                let message = scan
                    .issues
                    .into_iter()
                    .find(|i| i["folder"] == folder.as_str())
                    .and_then(|i| i["message"].as_str().map(str::to_string))
                    .unwrap_or_else(|| "Still not loading".into());
                reply(400, &json!({ "ok": false, "error": message }))
            }
        }
    })
    .await
    .unwrap_or_else(|_| reply(500, &json!({ "error": "failed" })))
}
