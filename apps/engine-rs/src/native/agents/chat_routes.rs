//! Agent chats for the Agents panel (`agents/routes/agent-chats.ts`; browser sessions, your own chats only): the list, one
//! chat, a message from the canvas you're on (with its focus and pictures), a new chat, Archive and Unarchive, Allow or
//! Deny. Agents answer through the agent API (10a).
#![allow(clippy::result_large_err)]

use super::chats::{NewMessage, to_message};
use crate::native::Engine;
use crate::native::body::{self, reply};
use crate::native::comments::files;
use crate::native::comments::routes::{S, area_schema, check, id_schema};
use axum::body::Body;
use axum::extract::{Path, Request, State};
use axum::http::{Response, StatusCode};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::Arc;

type Shared = State<Arc<Engine>>;

fn error(status: u16, m: impl Into<String>) -> Response<Body> {
    reply(status, &json!({ "error": m.into() }))
}

fn no_content() -> Response<Body> {
    let mut r = Response::new(Body::empty());
    *r.status_mut() = StatusCode::NO_CONTENT;
    r
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> T {
    tokio::task::spawn_blocking(f).await.expect("a blocking task")
}

/// A path id's schema (`params`: minLength 1, maxLength 80).
fn param_ok(id: &str) -> bool {
    !id.is_empty() && id.encode_utf16().count() <= 80
}

async fn body_of(req: Request, schema: &S) -> Result<Value, Response<Body>> {
    let (parts, b) = req.into_parts();
    let v = body::parse(&parts.headers, b).await.map_err(|f| f.reply())?;
    check(&v, schema, "body").map_err(|f| f.reply())
}

impl Engine {
    /// Canvas titles as this person sees them now (`titles`).
    pub fn canvas_titles(&self) -> HashMap<String, String> {
        self.folders
            .lock()
            .expect("folders")
            .scan()
            .canvases
            .iter()
            .filter_map(|c| Some((c["id"].as_str()?.to_string(), c["title"].as_str().unwrap_or("").to_string())))
            .collect()
    }
}

pub async fn list(State(e): Shared) -> Response<Body> {
    let chats = blocking(move || e.chat_summaries()).await;
    reply(200, &json!({ "chats": chats }))
}

pub async fn open(State(e): Shared, req: Request) -> Response<Body> {
    let schema = S::Obj(vec![("tokenId", id_schema()), ("fresh", S::Bool)], &["tokenId"]);
    let b = match body_of(req, &schema).await {
        Ok(b) => b,
        Err(r) => return r,
    };
    blocking(move || {
        let person = e.person_id();
        let want = b["tokenId"].as_str().unwrap_or("");
        let token = crate::native::tokens::list(&e.db.lock().expect("db"), &person)
            .into_iter()
            .find(|t| t["id"] == json!(want));
        let Some(token) = token else {
            return error(400, "Pick one of your agents (Settings → Advanced → API tokens)");
        };
        let id = e.chat_open(
            token["id"].as_str().unwrap_or(""),
            token["name"].as_str().unwrap_or(""),
            b["fresh"] == json!(true),
        );
        reply(201, &json!({ "id": id }))
    })
    .await
}

pub async fn get(State(e): Shared, Path(id): Path<String>) -> Response<Body> {
    if !param_ok(&id) {
        return error(400, "params/id must NOT have more than 80 characters");
    }
    blocking(move || {
        let titles = e.canvas_titles();
        match e.chat_view(&id, &|c| titles.get(c).cloned()) {
            Some(v) => reply(200, &v),
            None => error(404, "No such chat"),
        }
    })
    .await
}

/// Wake the same agent for pending work without resending the message or its attachments.
pub async fn retry(
    State(e): Shared,
    Path(id): Path<String>,
    axum::extract::ConnectInfo(peer): axum::extract::ConnectInfo<std::net::SocketAddr>,
    req: Request,
) -> Response<Body> {
    if !super::claude::allowed(peer, req.headers()) {
        return super::claude::not_here();
    }
    blocking(move || {
        let Some(info) = e.chat_info(&id) else { return error(404, "No such chat") };
        let token = &info.token_id;
        if !e
            .chat_pending(token)
            .iter()
            .any(|p| p.chat_id == id && p.delivered_at.as_ref().is_none_or(|at| at < &p.last_at))
        {
            return error(409, "This message has already been picked up.");
        }
        if !e.runner_ready(token) || e.agent_listening(token) || e.runner_running(token) {
            return error(409, "Check the agent’s status before retrying.");
        }
        e.runner_poke(token);
        no_content()
    })
    .await
}

pub async fn cancel(State(e): Shared, Path(id): Path<String>, req: Request) -> Response<Body> {
    if !param_ok(&id) {
        return error(400, "Invalid chat id");
    }
    let b = match body_of(req, &S::Obj(vec![("messageId", id_schema())], &["messageId"])).await {
        Ok(b) => b,
        Err(r) => return r,
    };
    blocking(move || {
        if e.chat_cancel(&id, b["messageId"].as_str().unwrap_or("")) {
            no_content()
        } else {
            error(409, "This message is no longer waiting for a reply.")
        }
    })
    .await
}

pub async fn archive(State(e): Shared, Path(id): Path<String>) -> Response<Body> {
    if !param_ok(&id) {
        return error(400, "params/id must NOT have more than 80 characters");
    }
    blocking(move || {
        if e.chat_info(&id).is_none() {
            return error(404, "No such chat");
        }
        e.chat_archive(&id);
        no_content()
    })
    .await
}

pub async fn unarchive(State(e): Shared, Path(id): Path<String>) -> Response<Body> {
    if !param_ok(&id) {
        return error(400, "params/id must NOT have more than 80 characters");
    }
    blocking(move || {
        if e.chat_info(&id).is_none() {
            return error(404, "No such chat");
        }
        reply(200, &json!({ "current": e.chat_unarchive(&id) }))
    })
    .await
}

pub async fn approve(State(e): Shared, Path((id, aid)): Path<(String, String)>, req: Request) -> Response<Body> {
    if !param_ok(&id) || !param_ok(&aid) {
        return error(400, "params/id must NOT have more than 80 characters");
    }
    let b = match body_of(req, &S::Obj(vec![("allow", S::Bool)], &["allow"])).await {
        Ok(b) => b,
        Err(r) => return r,
    };
    blocking(move || {
        let Some(a) = e.chat_approval(&aid).filter(|a| a.chat_id == id) else {
            return error(404, "No such approval");
        };
        if a.approval.expired_at(super::now_ms()) {
            e.chat_settle(&aid, "expired");
            return error(409, "The approval timed out");
        }
        if !e.chat_settle(&a.approval.id, if b["allow"] == json!(true) { "allowed" } else { "denied" }) {
            return error(409, "Already answered, or the time ran out");
        }
        no_content()
    })
    .await
}

async fn suggestions(State(e): Shared, Path(id): Path<String>, req: Request) -> Response<Body> {
    let choice = S::Obj(vec![("id", id_schema()), ("text", S::Str(0, 200_000))], &["id"]);
    let schema = S::Obj(
        vec![
            ("messageId", id_schema()),
            ("revision", id_schema()),
            ("selected", S::Arr(50, Box::new(choice))),
            ("discard", S::Bool),
        ],
        &["messageId", "revision"],
    );
    let b = match body_of(req, &schema).await {
        Ok(b) => b,
        Err(r) => return r,
    };
    blocking(move || match e.decide_suggestions(&id, &b) {
        Ok(result) => reply(200, &result),
        Err(super::ApiErr(status, message)) => error(status, message),
    })
    .await
}

fn message_schema() -> S {
    S::Obj(
        vec![
            ("text", S::Str(0, 8000)),
            ("canvasId", id_schema()),
            ("area", area_schema()),
            (
                "files",
                S::Arr(4, Box::new(S::Obj(vec![("id", id_schema()), ("alt", S::Str(0, 200))], &["id"]))),
            ),
            ("providerMode", S::Str(1, 32)),
            ("direct", S::Bool),
            ("readOnly", S::Bool),
            ("webSearch", S::Bool),
        ],
        &["text"],
    )
}

pub async fn write(State(e): Shared, Path(id): Path<String>, req: Request) -> Response<Body> {
    if !param_ok(&id) {
        return error(400, "params/id must NOT have more than 80 characters");
    }
    let b = match body_of(req, &message_schema()).await {
        Ok(b) => b,
        Err(r) => return r,
    };
    blocking(move || write_now(&e, &id, &b)).await
}

fn write_now(e: &Engine, chat_id: &str, b: &Value) -> Response<Body> {
    let Some(info) = e.chat_info(chat_id) else {
        return error(404, "No such chat");
    };
    if info.ended {
        return error(409, "This chat has ended: write in your current one");
    }
    let canvas = b["canvasId"].as_str().map(str::to_string);
    let focus = b.get("area").cloned();
    let sent: Vec<(String, Option<String>)> = b["files"]
        .as_array()
        .map(|a| {
            a.iter()
                .map(|f| (f["id"].as_str().unwrap_or("").to_string(), f["alt"].as_str().map(str::to_string)))
                .collect()
        })
        .unwrap_or_default();
    let text = crate::native::text::js_trim(b["text"].as_str().unwrap_or("")).to_string();
    if text.is_empty() && sent.is_empty() {
        return error(400, "Write something, or add a picture");
    }
    if let Some(c) = &canvas
        && e.folders.lock().expect("folders").folder_for(c).is_none()
    {
        return error(404, "No such canvas");
    }
    if !sent.is_empty() {
        let Some(c) = &canvas else {
            return error(400, "Pictures go with a canvas: open one first");
        };
        let ids: Vec<String> = sent.iter().map(|f| f.0.clone()).collect();
        let unique: std::collections::HashSet<&String> = ids.iter().collect();
        let me = e.person_id();
        let (mine, pdfs) = {
            let db = e.db.lock().expect("db");
            (files::unsent(&db, c, &me, &ids).len(), files::pdf_count(&db, &ids))
        };
        if mine != unique.len() {
            return error(400, "Those pictures are gone; add them again");
        }
        if pdfs > 0 {
            return error(400, "Agent chats take pictures, not PDFs");
        }
    }
    let provider_mode = b["providerMode"].as_str();
    if let Some(mode) = provider_mode
        && !e.runner_agent_of(&info.token_id).is_some_and(|cli| cli.accepts_mode(mode))
    {
        return error(400, "Choose a permission mode for this chat’s local provider");
    }
    let new = NewMessage {
        provider_mode: provider_mode.map(str::to_owned),
        text,
        canvas_id: canvas.clone(),
        area: if canvas.is_some() { focus } else { None },
        attachments: sent,
        direct: b["direct"] == json!(true),
        read_only: b["readOnly"] == true,
        web_search: b["webSearch"] == json!(true),
        ..Default::default()
    };
    let row = match e.chat_add(chat_id, &new) {
        Ok(r) => r,
        Err(m) => return error(400, m),
    };
    let mid = row["id"].as_str().unwrap_or("").to_string();
    let titles = e.canvas_titles();
    let files = e.chat_files_for(std::slice::from_ref(&row));
    reply(201, &to_message(&row, &|c| titles.get(c).cloned(), files.get(&mid)))
}

pub fn routes(router: axum::Router<Arc<Engine>>) -> axum::Router<Arc<Engine>> {
    use axum::routing::{get as get_route, post};
    router
        .route("/api/agent-chats", get_route(list).post(open))
        .route("/api/agent-chats/{id}", get_route(get))
        .route("/api/agent-chats/{id}/archive", post(archive))
        .route("/api/agent-chats/{id}/unarchive", post(unarchive))
        .route("/api/agent-chats/{id}/approvals/{aid}", post(approve))
        .route("/api/agent-chats/{id}/messages", post(write))
        .route("/api/agent-chats/{id}/suggestions", post(suggestions))
        .route("/api/agent-chats/{id}/retry", post(retry))
        .route("/api/agent-chats/{id}/cancel", post(cancel))
}
