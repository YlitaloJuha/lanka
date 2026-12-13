//! Read-only projects (`host/read-only.ts`): a viewer's hosted project and a copy detached from its host refuse edits
//! here. Sockets open read-only (`collab.rs`); writes over HTTP to their canvases and the project are refused here.
//! Deleting a detached copy (its canvases, then it) and duplicating a canvas into another project stay open.

use crate::native::Engine;
use crate::native::body::reply;
use axum::body::Body;
use axum::extract::Request;
use axum::http::{Method, Response};
use axum::middleware::Next;
use serde_json::{Value, json};
use std::sync::Arc;

impl Engine {
    /// `Library.readOnly`: a viewer's hosted project, or a detached copy.
    pub fn project_read_only(&self, project: &str) -> bool {
        self.folders
            .lock()
            .expect("folders")
            .project(project)
            .is_some_and(crate::native::folders::read_only)
    }

    fn detached(&self, project: &str) -> bool {
        self.folders
            .lock()
            .expect("folders")
            .project(project)
            .is_some_and(|p| p.contains_key("detached"))
    }
}

fn after<'a>(path: &'a str, prefix: &str) -> Option<(&'a str, &'a str)> {
    let rest = path
        .strip_prefix("/api/v1/")
        .or_else(|| path.strip_prefix("/api/"))
        .and_then(|r| r.strip_prefix(prefix))?;
    let (id, tail) = rest.split_once('/').map_or((rest, ""), |(i, t)| (i, t));
    (!id.is_empty()).then_some((id, tail))
}

/// The project a write lands in, and whether it deletes it (or the canvas) whole.
fn target(e: &Engine, method: &Method, path: &str, body: &Value) -> Option<(String, bool)> {
    let into = body.get("projectId").and_then(Value::as_str).map(str::to_string);
    let decode = |s: &str| percent(s);
    if let Some((id, tail)) = after(path, "canvases/") {
        if tail == "duplicate" && into.is_some() {
            return into.map(|p| (p, false));
        }
        let canvas = decode(id);
        e.canvas_folder(&canvas)?;
        return Some((e.placement(&canvas), method == Method::DELETE && tail.is_empty()));
    }
    if let Some((id, tail)) = after(path, "projects/") {
        return Some((decode(id), method == Method::DELETE && tail.is_empty()));
    }
    into.map(|p| (p, false))
}

fn percent(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%'
            && i + 2 < b.len()
            && let Ok(n) = u8::from_str_radix(std::str::from_utf8(&b[i + 1..(i + 3).min(b.len())]).unwrap_or(""), 16)
        {
            out.push(n);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// `refuseReadOnlyWrites`, as a layer on the native routes.
pub async fn layer(engine: Arc<Engine>, req: Request, next: Next) -> Response<Body> {
    let method = req.method().clone();
    let path = req.uri().path().to_string();
    if matches!(method, Method::GET | Method::HEAD | Method::OPTIONS) || !path.starts_with("/api/") {
        return next.run(req).await;
    }
    let (parts, body) = req.into_parts();
    let Ok(bytes) = axum::body::to_bytes(body, crate::native::body::BODY_LIMIT).await else {
        return next.run(Request::from_parts(parts, Body::empty())).await;
    };
    let parsed: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    let e = engine.clone();
    let (m, p) = (method.clone(), path.clone());
    let refused = tokio::task::spawn_blocking(move || {
        let (project, deletes) = target(&e, &m, &p, &parsed)?;
        if !e.project_read_only(&project) || (deletes && e.detached(&project)) {
            return None;
        }
        Some(if e.detached(&project) {
            "This is a read-only copy: you are no longer a member of the hosted project"
        } else {
            "You can view this project, not edit it"
        })
    })
    .await
    .ok()
    .flatten();
    if let Some(error) = refused {
        return reply(403, &json!({ "error": error }));
    }
    next.run(Request::from_parts(parts, Body::from(bytes))).await
}
