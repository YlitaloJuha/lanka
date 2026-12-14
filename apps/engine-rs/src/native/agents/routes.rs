//! `/api/v1` (`agents/routes/v1.ts`): the agent API over HTTP. One dispatcher: it matches the method and path, checks
//! the body as the route's schema does, calls the `agent_*` methods and answers `{error}` for a refusal. What isn't
//! ported answers 501 as the rest of the engine does.

use super::extra;
use super::schema::{self, S, obj};
use super::{ApiErr, Caller, R};
use crate::native::Engine;
use crate::native::body::{self, reply};
use crate::native::tokens::Agent;
pub(crate) use crate::native::tracking::routes::base_of;
use crate::native::tracking::routes::query_pairs;
use crate::native::tracking::service::Query;
use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{HeaderMap, Method, Response, StatusCode, header};
use axum::routing::any;
use serde_json::{Map, Value, json};
use std::sync::Arc;

type Shared = State<Arc<Engine>>;

pub enum Out {
    Json(u16, Value),
    Empty,
    Markdown(String),
}

const STATES: &[&str] = &["not-planned", "planned", "in-progress", "done"];
const PRIORITIES: &[&str] = &["very-high", "high", "medium", "low", "very-low"];
const FILTERS: [&str; 7] = ["mine", "unassigned", "late", "proposals", "blocked", "marked", "all"];
const SORTS: [&str; 4] = ["canvas", "priority", "due", "changed"];

pub fn routes(r: axum::Router<Arc<Engine>>) -> axum::Router<Arc<Engine>> {
    super::mcp::routes(r.route("/api/v1", any(v1)).route("/api/v1/", any(v1)).route("/api/v1/{*rest}", any(v1)))
}

fn error(e: &ApiErr) -> Response<Body> {
    reply(e.0, &json!({ "error": e.1 }))
}

fn decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%'
            && i + 2 < b.len()
            && let Ok(n) = u8::from_str_radix(std::str::from_utf8(&b[i + 1..i + 3]).unwrap_or("x"), 16)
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

/// Room for an import's files (base64 included).
pub const IMPORT_BODY: usize = 40_000_000;

async fn v1(State(e): Shared, req: Request) -> Response<Body> {
    let (parts, b) = req.into_parts();
    let caller = Caller {
        agent: parts.extensions.get::<Agent>().cloned(),
        ..Caller::default()
    };
    let path = parts.uri.path().strip_prefix("/api/v1").unwrap_or("").trim_matches('/').to_string();
    let segs: Vec<String> = if path.is_empty() { vec![] } else { path.split('/').map(decode).collect() };
    let query = parts.uri.query().map(str::to_string);
    let method = parts.method.clone();
    let big = segs.first().is_some_and(|s| s == "import") || segs.get(2).is_some_and(|s| s == "files") || segs.get(2).is_some_and(|s| s == "tracker-import");
    let has_body = matches!(method, Method::POST | Method::PUT | Method::PATCH);
    let body = if has_body {
        // A body over the usual megabyte, or of unknown length, is read only for a token that works
        let len = parts
            .headers
            .get(header::CONTENT_LENGTH)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.parse::<u64>().ok())
            .unwrap_or(0);
        let bearer = parts.headers.get(header::AUTHORIZATION).is_some();
        if (parts.headers.contains_key(header::TRANSFER_ENCODING) || len > 1_000_000) && !bearer {
            return error(&ApiErr::new(401, "Send Authorization: Bearer <Lanka API token> for a body this big"));
        }
        let limit = if big {
            IMPORT_BODY
        } else if matches!(segs.as_slice(), [route, _, action] if route == "requests" && action == "reply") {
            14_000_000 // 10 MB of pictures as base64, plus the reply
        } else {
            body::BODY_LIMIT
        };
        match body::parse_limit(&parts.headers, b, limit).await {
            Ok(v) => v,
            Err(f) => return error(&ApiErr::new(f.status, f.message)),
        }
    } else {
        Value::Null
    };
    let headers = parts.headers.clone();
    // A picture or PDF on a canvas's comments: the bytes, as people's own route sends them
    if method == Method::GET && segs.len() == 4 && segs[0] == "canvases" && segs[2] == "comment-files" {
        let (canvas, fid) = (segs[1].clone(), segs[3].clone());
        let known = {
            let (e, caller, canvas, fid) = (e.clone(), caller.clone(), canvas.clone(), fid.clone());
            tokio::task::spawn_blocking(move || {
                e.agent_role(&caller, &canvas).and_then(|_| {
                    e.comment_file_of(&canvas, &fid)
                        .map(|_| ())
                        .ok_or_else(|| ApiErr::not_found("No such file on this canvas’s comments"))
                })
            })
            .await
            .unwrap_or_else(|_| Err(ApiErr::new(500, "failed")))
        };
        return match known {
            Ok(()) => crate::native::comments::routes::file(State(e), axum::extract::Path((canvas, fid))).await,
            Err(err) => error(&err),
        };
    }
    // An ask's or a chat's picture
    if method == Method::GET && segs.len() == 4 && segs[0] == "requests" && segs[2] == "pictures" {
        let (request, pid) = (segs[1].clone(), segs[3].clone());
        let target = {
            let (e, caller) = (e.clone(), caller.clone());
            tokio::task::spawn_blocking(move || e.agent_picture_target(&caller, &request, &pid))
                .await
                .unwrap_or_else(|_| Err(ApiErr::new(500, "failed")))
        };
        return match target {
            Ok((canvas, fid)) => crate::native::comments::routes::file(State(e), axum::extract::Path((canvas, fid))).await,
            Err(err) => error(&err),
        };
    }
    // A wait ends when the caller goes
    let cancel = Arc::new(std::sync::atomic::AtomicBool::new(false));
    struct Gone(Arc<std::sync::atomic::AtomicBool>, Arc<Engine>);
    impl Drop for Gone {
        fn drop(&mut self) {
            self.0.store(true, std::sync::atomic::Ordering::Relaxed);
            self.1.agents_around.emit(super::Event::Wake);
        }
    }
    let _gone = Gone(cancel.clone(), e.clone());
    let out = tokio::task::spawn_blocking(move || {
        if method == Method::GET && segs.len() == 2 && segs[0] == "watch" && segs[1] == "wait" {
            let seconds = query_pairs(query.as_deref()).into_iter().find(|(k, _)| k == "timeout").map(|(_, v)| v);
            let seconds = seconds
                .map_or(50.0, |v| crate::native::canvas::format::js_num(Some(&json!(v))).unwrap_or(0.0))
                .clamp(0.0, 55.0);
            let base = base_of(&e, &headers);
            return e
                .agent_watch_wait(&caller, &base, (seconds * 1000.0) as i64, &cancel)
                .map(|r| Out::Json(200, r));
        }
        if method == Method::GET && segs.len() == 2 && segs[0] == "approvals" {
            let seconds = query_pairs(query.as_deref()).into_iter().find(|(k, _)| k == "wait").map(|(_, v)| v);
            let seconds = seconds
                .map_or(50.0, |v| crate::native::canvas::format::js_num(Some(&json!(v))).unwrap_or(0.0))
                .clamp(0.0, 55.0);
            return e
                .agent_approval_state(&caller, &segs[1], (seconds * 1000.0) as i64, &cancel)
                .map(|state| Out::Json(200, json!({ "state": state })));
        }
        if method == Method::GET && segs.len() == 2 && segs[0] == "requests" && segs[1] == "wait" {
            let seconds = query_pairs(query.as_deref()).into_iter().find(|(k, _)| k == "timeout").map(|(_, v)| v);
            let seconds = seconds
                .map_or(50.0, |v| crate::native::canvas::format::js_num(Some(&json!(v))).unwrap_or(0.0))
                .clamp(0.0, 55.0);
            let base = base_of(&e, &headers);
            return e
                .agent_wait_requests(&caller, &base, (seconds * 1000.0) as u64, &cancel)
                .map(|r| Out::Json(200, json!({ "requests": r })));
        }
        handle(&e, &caller, &method, &segs, query.as_deref(), &headers, body)
    })
    .await;
    match out {
        Ok(Ok(Out::Json(status, v))) => reply(status, &v),
        Ok(Ok(Out::Empty)) => {
            let mut r = Response::new(Body::empty());
            *r.status_mut() = StatusCode::NO_CONTENT;
            r
        }
        Ok(Ok(Out::Markdown(t))) => {
            let mut r = Response::new(Body::from(t));
            r.headers_mut()
                .insert(header::CONTENT_TYPE, "text/markdown; charset=utf-8".parse().expect("a header"));
            r
        }
        Ok(Err(err)) => error(&err),
        Err(_) => reply(500, &json!({ "statusCode": 500, "error": "Internal Server Error", "message": "failed" })),
    }
}

fn not_yet(method: &Method, segs: &[String]) -> ApiErr {
    ApiErr::new(501, format!("Not in the Rust engine yet: {method} /api/v1/{}", segs.join("/")))
}

fn checked(body: &Value, s: &S) -> R<Map<String, Value>> {
    let v = if body.is_null() { json!({}) } else { body.clone() };
    match schema::check(&v, s, "body") {
        Ok(Value::Object(m)) => Ok(m),
        Ok(_) => Ok(Map::new()),
        Err(m) => Err(ApiErr::bad(m)),
    }
}

/// A body whose other fields pass (no `additionalProperties: false`): the named ones checked, the rest kept.
fn checked_loose(body: &Value, fields: &[(&'static str, S)], required: &[&str]) -> R<Map<String, Value>> {
    let Value::Object(m) = body else {
        return Err(ApiErr::bad("body must be object"));
    };
    for r in required {
        if !m.contains_key(*r) {
            return Err(ApiErr::bad(format!("body must have required property '{r}'")));
        }
    }
    let mut out = m.clone();
    for (k, s) in fields {
        if let Some(v) = m.get(*k) {
            out.insert((*k).to_string(), schema::check(v, s, &format!("body/{k}")).map_err(ApiErr::bad)?);
        }
    }
    Ok(out)
}

fn item_fields() -> Vec<(&'static str, S)> {
    let or = |s: S| S::Or(Box::new(s));
    vec![
        ("state", or(S::Enum(STATES))),
        ("expectedState", S::Enum(STATES)),
        ("start", or(S::Str(0, 40))),
        ("due", or(S::Str(0, 40))),
        ("owner", or(S::Str(1, 200))),
        ("priority", or(S::Enum(PRIORITIES))),
        ("estimate", or(S::Num(Some(0.0), Some(10_000.0)))),
        ("labels", or(S::Arr(0, 10, Box::new(S::Str(1, 40))))),
        ("milestones", or(S::Arr(0, 4, Box::new(S::Str(1, 120))))),
        ("parent", or(S::Str(1, 200))),
        ("blockedBy", or(S::Arr(0, 20, Box::new(S::Str(1, 200))))),
        ("files", or(S::Arr(0, 20, Box::new(S::Str(1, 302))))),
    ]
}

fn note_fields() -> Vec<(&'static str, S)> {
    vec![
        ("text", S::Str(0, 200_000)),
        ("append", S::Str(0, 200_000)),
        ("title", S::Str(0, 200)),
        ("near", S::Str(0, 80)),
        ("side", S::Enum(&["right", "below"])),
        ("x", S::Num(None, None)),
        ("y", S::Num(None, None)),
        ("w", S::Num(None, None)),
    ]
}

fn query_of(raw: Option<&str>, base: &str) -> R<(Query, String)> {
    let q = query_pairs(raw);
    let get = |k: &str| q.iter().find(|(n, _)| n == k).map(|(_, v)| v.as_str());
    let trim = |k: &str| get(k).map(|v| crate::native::text::js_trim(v).to_string()).filter(|v| !v.is_empty());
    if let Some(f) = get("filter").filter(|f| !f.is_empty())
        && !FILTERS.contains(&f)
    {
        return Err(ApiErr::bad(format!("filter is one of {}", FILTERS.join(", "))));
    }
    if let Some(s) = get("state").filter(|s| !s.is_empty())
        && !STATES.contains(&s)
    {
        return Err(ApiErr::bad(format!("state is one of {}", STATES.join(", "))));
    }
    if let Some(p) = get("priority").filter(|p| !p.is_empty())
        && !PRIORITIES.contains(&p)
    {
        return Err(ApiErr::bad(format!("priority is one of {}", PRIORITIES.join(", "))));
    }
    if let Some(s) = get("sort").filter(|s| !s.is_empty())
        && !SORTS.contains(&s)
    {
        return Err(ApiErr::bad(format!("sort is one of {}", SORTS.join(", "))));
    }
    let parent = match get("parent").filter(|p| !p.is_empty()) {
        Some(p) => {
            Some(crate::native::canvas::format::track_ref(Some(&json!(p))).ok_or_else(|| ApiErr::bad("parent is an item's ref (its `ref` in this list)"))?)
        }
        None => None,
    };
    let file = match get("file").filter(|p| !p.is_empty()) {
        Some(f) => Some(
            crate::native::canvas::format::track_file(&json!(f))
                .ok_or_else(|| ApiErr::bad("file is a path from the repo's root, like src/cart.ts (a folder ends in /)"))?,
        ),
        None => None,
    };
    let some = |k: &str| get(k).filter(|v| !v.is_empty()).map(str::to_string);
    Ok((
        Query {
            filter: some("filter"),
            canvas: some("canvas"),
            project: some("project"),
            state: some("state"),
            priority: some("priority"),
            label: trim("label").map(|l| crate::native::text::slice16(&l, 40)),
            parent,
            milestone: trim("milestone").map(|m| crate::native::text::slice16(&m, 80)),
            file,
            sort: some("sort"),
        },
        base.to_string(),
    ))
}

const ENDPOINTS: &[&str] = &[
    "GET /projects",
    "GET /canvases",
    "GET /search?q=",
    "GET /canvases/{id}",
    "POST /canvases",
    "GET /templates",
    "POST /canvases/{id}/duplicate",
    "PUT /canvases/{id}/template",
    "DELETE /canvases/{id}/template",
    "POST /import",
    "PATCH /canvases/{id}",
    "POST /canvases/{id}/notes",
    "POST /canvases/{id}/files",
    "PATCH /canvases/{id}/notes/{noteId}",
    "POST /canvases/{id}/groups",
    "POST /canvases/{id}/canvas-notes",
    "PATCH /canvases/{id}/groups/{groupId}",
    "DELETE /canvases/{id}/notes/{noteId}",
    "POST /canvases/{id}/notes/{noteId}/move",
    "DELETE /canvases/{id}",
    "PATCH /canvases/{id}/notes/{noteId}/shapes/{shape}",
    "GET /items?filter=mine|unassigned|late|proposals|blocked|marked|all&canvas=&project=&state=&priority=&label=&parent=&milestone=&sort=",
    "GET /projects/{id}/milestones",
    "POST /projects/{id}/milestones",
    "PATCH /projects/{id}/milestones/{mid}",
    "POST /projects/{id}/milestones/{mid}/close",
    "POST /projects/{id}/tracker-import",
    "GET /changes?canvas=&project=&since=",
    "GET /projects/{id}/repo?since=",
    "POST /canvases/{id}/notes/{noteId}/issue",
    "POST /canvases/{id}/notes/{noteId}/branch",
    "GET /canvases/{id}/notes/{noteId}/history",
    "GET /canvases/{id}/notes/{noteId}/history/{seq}",
    "GET /icons?q=",
    "GET /canvases/{id}/comments",
    "POST /canvases/{id}/comments",
    "PATCH /canvases/{id}/comments/{commentId}",
    "DELETE /canvases/{id}/comments/{commentId}",
    "POST /canvases/{id}/comments/{threadId}/resolve",
    "GET /canvases/{id}/comment-files/{fileId}",
    "GET /canvases/{id}/comment-files/{fileId}/text?threadId=&fromPage=",
    "GET /notifications?since=&before=&unread=&kind=",
    "POST /notifications/read",
    "GET /requests",
    "GET /requests/wait?timeout=50",
    "POST /requests/{id}/reply",
    "GET /requests/{id}/pictures/{pictureId}",
    "GET /watch/wait?timeout=50",
    "POST /watch/ack",
    "POST /reports",
    "POST /ring",
    "POST /attention",
    "DELETE /attention",
    "POST /compacting",
    "DELETE /compacting",
    "DELETE /token",
    "GET /repo-projects?remote=&branch=",
];

/// The guide, its base filled in.
pub fn guide(base: &str) -> String {
    include_str!("guide.md").replace("@@BASE@@", base.trim_end_matches("/api/v1"))
}

fn json_ok(v: Value) -> R<Out> {
    Ok(Out::Json(200, v))
}

fn created(v: Value) -> R<Out> {
    Ok(Out::Json(201, v))
}

/// The note or item `node` is on the canvas now (`node()`).
pub(super) fn node_of(e: &Engine, c: &Caller, id: &str, node: &str) -> R<Value> {
    let after = e.agent_read(c, id)?;
    let find = |k: &str| after[k].as_array().and_then(|l| l.iter().find(|n| n["id"] == node)).cloned();
    find("notes").or_else(|| find("items")).ok_or_else(|| ApiErr::not_found("No such note"))
}

pub fn handle(e: &Engine, c: &Caller, method: &Method, segs: &[String], query: Option<&str>, headers: &HeaderMap, body: Value) -> R<Out> {
    let base = format!("{}/api/v1", base_of(e, headers));
    let s: Vec<&str> = segs.iter().map(String::as_str).collect();
    let m = method.as_str();
    let turn = match (m, s.as_slice()) {
        ("GET", ["canvases", _]) => e.suggestion_turn(c).ok().flatten(),
        ("GET", _) => None,
        (_, ["canvases" | "projects" | "import", ..]) => {
            let turn = e.suggestion_turn(c)?;
            if turn.is_some()
                && !matches!(
                    (m, s.as_slice()),
                    ("POST", ["canvases"] | ["canvases", _, "notes"]) | ("PATCH", ["canvases", _, "notes", _])
                )
            {
                return Err(super::suggestions::unsupported());
            }
            turn
        }
        _ => None,
    };
    match (m, s.as_slice()) {
        ("GET", []) => {
            let mut you = json!({ "name": e.me().1 });
            if let Some(a) = &c.agent {
                you["as"] = json!(a.name);
            }
            json_ok(json!({
                "app": crate::native::APP_NAME,
                "you": you,
                "guide": format!("{base}/guide"),
                "mcp": format!("{}/mcp", base_of(e, headers)),
                "endpoints": ENDPOINTS,
            }))
        }
        ("GET", ["guide"]) => Ok(Out::Markdown(guide(&base))),
        ("GET", ["canvases"]) => json_ok(json!({ "canvases": e.agent_list(c) })),
        ("GET", ["search"]) => {
            let q = query_pairs(query).into_iter().find(|(k, _)| k == "q").map(|(_, v)| v).unwrap_or_default();
            json_ok(json!({ "results": e.agent_search(&q) }))
        }
        ("GET", ["projects"]) => json_ok(json!({ "projects": e.agent_projects() })),
        ("POST", ["canvases"]) => {
            let b = checked(
                &body,
                &obj(
                    vec![("title", S::Str(1, 200)), ("projectId", S::Str(1, 80)), ("template", S::Str(1, 80))],
                    &["title"],
                ),
            )?;
            if let Some(turn) = turn {
                return created(e.suggest_canvas(c, turn, &b)?);
            }
            created(e.agent_create(
                c,
                b["title"].as_str().unwrap_or(""),
                b.get("projectId").and_then(Value::as_str),
                b.get("template").and_then(Value::as_str),
            )?)
        }
        ("GET", ["templates"]) => {
            let list: Vec<Value> = e
                .template_list()
                .into_iter()
                .map(|mut t| {
                    if let Some(o) = t.as_object_mut() {
                        o.remove("preview");
                    }
                    t
                })
                .collect();
            json_ok(json!({ "templates": list }))
        }
        ("POST", ["canvases", id, "duplicate"]) => {
            let b = checked(&body, &obj(vec![("title", S::Str(1, 200)), ("projectId", S::Str(1, 80))], &[]))?;
            created(e.agent_duplicate(c, id, b.get("title").and_then(Value::as_str), b.get("projectId").and_then(Value::as_str))?)
        }
        ("PUT", ["canvases", id, "template"]) => {
            let b = checked(
                &body,
                &obj(vec![("scope", S::Enum(&["project", "all"])), ("description", S::Str(0, 300))], &["scope"]),
            )?;
            json_ok(e.agent_set_template(c, id, b["scope"].as_str(), b.get("description").and_then(Value::as_str))?)
        }
        ("DELETE", ["canvases", id, "template"]) => json_ok(e.agent_set_template(c, id, None, None)?),
        ("GET", ["canvases", id]) => match turn {
            Some(turn) => json_ok(e.suggested_canvas(c, &turn, id)?),
            None => json_ok(e.agent_read(c, id)?),
        },
        ("DELETE", ["canvases", id]) => json_ok(e.agent_trash(c, id)?),
        ("POST", ["canvases", id, "notes"]) => {
            let b = checked(&body, &obj(note_fields(), &["text"]))?;
            if let Some(turn) = turn {
                return created(e.suggest_note(c, turn, id, None, &b)?);
            }
            let node = e.agent_add_note(c, id, &Value::Object(b))?;
            created(node_of(e, c, id, &node)?)
        }
        ("POST", ["canvases", id, "files"]) => {
            let mut fields = vec![("name", S::Str(1, 200)), ("base64", S::Str(1, usize::MAX))];
            fields.extend(note_fields().into_iter().filter(|(k, _)| *k == "near" || *k == "side"));
            let b = checked(&body, &obj(fields, &["name", "base64"]))?;
            created(e.agent_add_file(c, id, &Value::Object(b))?)
        }
        ("GET", ["canvases", id, "comment-files", fid, "text"]) => {
            let q = query_pairs(query);
            let get = |k: &str| q.iter().find(|(n, _)| n == k).map(|(_, v)| v.as_str());
            let Some(thread) = get("threadId") else {
                return Err(ApiErr::bad("querystring must have required property 'threadId'"));
            };
            if thread.encode_utf16().count() > 80 {
                return Err(ApiErr::bad("querystring/threadId must NOT have more than 80 characters"));
            }
            let from = match get("fromPage").filter(|v| !v.is_empty()) {
                None => None,
                Some(v) => match v.parse::<i64>() {
                    Ok(n) if n < 1 => return Err(ApiErr::bad("querystring/fromPage must be >= 1")),
                    Ok(n) if n > 100_000 => return Err(ApiErr::bad("querystring/fromPage must be <= 100000")),
                    Ok(n) => Some(n as u32),
                    Err(_) => return Err(ApiErr::bad("querystring/fromPage must be integer")),
                },
            };
            let (_, out) = e.agent_thread_files(c, id, thread, &[(*fid).to_string()], from)?;
            let Some(((first, rest), item)) = out.into_iter().next().and_then(|x| x.text.map(|t| (t, x.item))) else {
                return Err(ApiErr::not_found("No such PDF in that thread"));
            };
            let pages = item.file["pages"].as_u64().unwrap_or(u64::from(first) + rest.len() as u64 - 1);
            json_ok(json!({ "id": item.file["id"], "name": item.file["name"], "pages": pages, "fromPage": first, "text": rest }))
        }
        ("PATCH", ["canvases", id, "notes", node]) => {
            let mut fields = note_fields();
            fields.push((
                "replace",
                S::Arr(
                    1,
                    50,
                    Box::new(obj(vec![("old", S::Str(1, 50_000)), ("new", S::Str(0, 50_000))], &["old", "new"])),
                ),
            ));
            fields.push(("baseVersion", S::Str(1, 40)));
            fields.extend(item_fields());
            let b = checked(&body, &S::Obj(fields, &[], 1))?;
            if turn.is_none() {
                e.agent_editable(c, id)?;
            }
            if c.agent.is_some() && b.contains_key("text") && !b.contains_key("baseVersion") {
                return Err(ApiErr::bad(
                    "A whole new text needs baseVersion (the version read_canvas gave): others may have changed the note since. Or change only what you mean with replace or append",
                ));
            }
            if let Some(turn) = turn {
                return json_ok(e.suggest_note(c, turn, id, Some(node), &b)?);
            }
            let track_keys = [
                "state",
                "expectedState",
                "start",
                "due",
                "owner",
                "priority",
                "estimate",
                "labels",
                "milestones",
                "parent",
                "blockedBy",
                "files",
            ];
            let track: Map<String, Value> = b
                .iter()
                .filter(|(k, _)| track_keys.contains(&k.as_str()))
                .map(|(k, v)| (k.clone(), v.clone()))
                .collect();
            let rest: Map<String, Value> = b
                .iter()
                .filter(|(k, _)| !track_keys.contains(&k.as_str()))
                .map(|(k, v)| (k.clone(), v.clone()))
                .collect();
            if !track.is_empty() {
                e.agent_set_item(c, id, node, &track, (!rest.is_empty()).then_some(&rest))?;
            } else {
                e.agent_update_note(c, id, node, &rest)?;
            }
            json_ok(node_of(e, c, id, node)?)
        }
        ("PATCH", ["canvases", id, "notes", node, "shapes", shape]) => {
            let mut fields = item_fields();
            fields.push(("mark", S::Or(Box::new(S::Str(0, 20)))));
            fields.push(("canvas", S::Or(Box::new(S::Str(1, 80)))));
            let b = checked(&body, &S::Obj(fields, &[], 1))?;
            e.agent_set_item_in(c, id, node, Some(&crate::native::text::slice16(shape, 86)), &b, None)?;
            json_ok(node_of(e, c, id, node)?)
        }
        ("PATCH", ["canvases", id, "notes", node, "arrows"]) => {
            let fields = vec![
                ("arrow", S::Str(1, 600)),
                ("mark", S::Or(Box::new(S::Str(0, 20)))),
                ("type", S::Or(Box::new(S::Str(0, 20)))),
            ];
            let b = checked(&body, &obj(fields, &["arrow"]))?;
            let patch: Map<String, Value> = b.iter().filter(|(k, _)| k.as_str() != "arrow").map(|(k, v)| (k.clone(), v.clone())).collect();
            e.agent_set_arrow(c, id, node, b["arrow"].as_str().unwrap_or(""), &patch)?;
            json_ok(node_of(e, c, id, node)?)
        }
        ("DELETE", ["canvases", id, "notes", node]) => {
            e.agent_delete_note(c, id, node)?;
            Ok(Out::Empty)
        }
        ("GET", ["canvases", id, "notes", node, "history"]) => {
            e.agent_role(c, id)?;
            let versions: Vec<Value> = e
                .agent_versions(id, node)
                .into_iter()
                .map(|mut v| {
                    if let Some(o) = v.as_object_mut() {
                        o.remove("text");
                    }
                    v
                })
                .collect();
            json_ok(json!({ "versions": versions, "fields": crate::native::canvas::history::fields(&e.db.lock().expect("db"), id, node) }))
        }
        ("GET", ["canvases", id, "notes", node, "history", seq]) => {
            e.agent_role(c, id)?;
            let n = crate::native::canvas::format::js_num(Some(&json!(seq)))
                .filter(|n| n.fract() == 0.0)
                .map(|n| n as i64);
            match e.agent_versions(id, node).into_iter().find(|v| n == v["seq"].as_i64()) {
                Some(v) => json_ok(v),
                None => Err(ApiErr::not_found("No such version")),
            }
        }
        ("GET", ["canvases", id, "comments"]) => json_ok(json!({ "threads": e.agent_comments(c, id)? })),
        ("POST", ["canvases", id, "comments"]) => {
            let b = checked(
                &body,
                &obj(
                    vec![
                        ("noteId", S::Str(0, 80)),
                        ("nodeId", S::Str(0, 80)),
                        ("threadId", S::Str(0, 80)),
                        ("text", S::Str(1, 8000)),
                        ("quote", S::Str(0, 2000)),
                    ],
                    &["text"],
                ),
            )?;
            let s = |k: &str| b.get(k).and_then(Value::as_str);
            created(e.agent_comment(c, id, s("noteId").or_else(|| s("nodeId")), s("threadId"), s("text").unwrap_or(""), s("quote"))?)
        }
        ("PATCH", ["canvases", id, "comments", cid]) => {
            let b = checked(&body, &obj(vec![("text", S::Str(1, 8000))], &["text"]))?;
            json_ok(e.agent_edit_comment(c, id, cid, b["text"].as_str().unwrap_or(""))?)
        }
        ("DELETE", ["canvases", id, "comments", cid]) => {
            e.agent_delete_comment(c, id, cid)?;
            Ok(Out::Empty)
        }
        ("POST", ["canvases", id, "comments", cid, "resolve"]) => {
            let b = checked(&body, &obj(vec![("resolved", S::Bool)], &[]))?;
            json_ok(e.agent_resolve_thread(c, id, cid, b.get("resolved").and_then(Value::as_bool).unwrap_or(true))?)
        }
        ("POST", ["import"]) => {
            let file = obj(
                vec![("path", S::Str(1, 500)), ("text", S::Str(0, usize::MAX)), ("base64", S::Str(0, usize::MAX))],
                &["path"],
            );
            let b = checked(
                &body,
                &obj(
                    vec![
                        ("title", S::Str(1, 200)),
                        ("projectId", S::Str(1, 80)),
                        ("files", S::Arr(1, 500, Box::new(file))),
                    ],
                    &["title", "files"],
                ),
            )?;
            let files = b["files"].as_array().cloned().unwrap_or_default();
            created(e.agent_import(c, b["title"].as_str().unwrap_or(""), b.get("projectId").and_then(Value::as_str), &files)?)
        }
        ("GET", ["projects", id, "repo"]) => {
            let since = query_pairs(query).into_iter().find(|(k, _)| k == "since").map(|(_, v)| v);
            json_ok(e.agent_repo_board(id, since.as_deref())?)
        }
        ("POST", ["projects", id, "tracker-import"]) => {
            let out = e.agent_import_tracker_v1(c, id, &body)?;
            if out.get("done").is_some() { created(out) } else { json_ok(out) }
        }
        ("POST", ["canvases", id, "notes", note, "issue"]) => {
            let fields = vec![("shape", S::Str(3, 86)), ("title", S::Str(1, 256)), ("body", S::Str(0, 8000))];
            let b = checked(&body, &obj(fields, &[]))?;
            let out = e.agent_create_issue(
                c,
                &base_of(e, headers),
                id,
                note,
                b.get("shape").and_then(Value::as_str).unwrap_or(""),
                b.get("title").and_then(Value::as_str),
                b.get("body").and_then(Value::as_str),
            )?;
            if out["created"] == json!(true) { created(out) } else { json_ok(out) }
        }
        ("POST", ["canvases", id, "notes", note, "branch"]) => {
            let fields = vec![("shape", S::Str(3, 86)), ("name", S::Str(1, 100)), ("onHost", S::Bool)];
            let b = checked(&body, &obj(fields, &[]))?;
            let out = e.agent_start_branch(
                c,
                &base_of(e, headers),
                id,
                note,
                b.get("shape").and_then(Value::as_str).unwrap_or(""),
                b.get("name").and_then(Value::as_str).filter(|n| !n.is_empty()),
                b.get("onHost").and_then(Value::as_bool).unwrap_or(true),
            )?;
            if out["created"] == json!(true) { created(out) } else { json_ok(out) }
        }
        ("GET", ["repo-projects"]) => {
            let q = query_pairs(query);
            let get = |k: &str, n: usize| {
                q.iter()
                    .find(|(x, _)| x == k)
                    .map(|(_, v)| crate::native::text::slice16(v, n))
                    .filter(|v| !v.is_empty())
            };
            let Some(remote) = get("remote", 500) else {
                return Err(ApiErr::bad("Pass remote: the repo's remote URL (git remote get-url origin)"));
            };
            json_ok(e.agent_repo_projects(&base_of(e, headers), &remote, get("branch", 255).as_deref()))
        }
        ("POST", ["canvases", id, "groups"]) => {
            let b = checked(
                &body,
                &obj(
                    vec![("noteIds", S::Arr(2, 200, Box::new(S::Str(0, 80)))), ("title", S::Str(0, 200))],
                    &["noteIds"],
                ),
            )?;
            let ids: Vec<String> = b["noteIds"]
                .as_array()
                .map(|l| l.iter().filter_map(|x| x.as_str().map(str::to_string)).collect())
                .unwrap_or_default();
            created(e.agent_group(c, id, &ids, b.get("title").and_then(Value::as_str))?)
        }
        ("PATCH", ["canvases", id, "groups", gid]) => {
            let b = checked(
                &body,
                &S::Obj(vec![("noteIds", S::Arr(2, 200, Box::new(S::Str(0, 80)))), ("title", S::Str(1, 200))], &[], 1),
            )?;
            let ids: Option<Vec<String>> = b
                .get("noteIds")
                .and_then(Value::as_array)
                .map(|l| l.iter().filter_map(|x| x.as_str().map(str::to_string)).collect());
            json_ok(e.agent_edit_group(c, id, gid, b.get("title").and_then(Value::as_str), ids.as_deref())?)
        }
        ("POST", ["canvases", id, "canvas-notes"]) => {
            let b = checked(
                &body,
                &obj(
                    vec![
                        ("canvas", S::Ref),
                        ("title", S::Str(0, 200)),
                        ("x", S::Num(None, None)),
                        ("y", S::Num(None, None)),
                        ("w", S::Num(Some(200.0), Some(1600.0))),
                    ],
                    &["canvas"],
                ),
            )?;
            created(e.agent_add_canvas_note(c, id, &Value::Object(b))?)
        }
        ("POST", ["canvases", id, "notes", node, "move"]) => {
            let b = checked(
                &body,
                &obj(
                    vec![
                        ("toCanvasId", S::Str(1, 80)),
                        ("x", S::Num(None, None)),
                        ("y", S::Num(None, None)),
                        ("near", S::Str(0, 80)),
                    ],
                    &["toCanvasId"],
                ),
            )?;
            let n = |k: &str| b.get(k).and_then(Value::as_f64);
            json_ok(e.agent_move_note(
                c,
                id,
                node,
                b["toCanvasId"].as_str().unwrap_or(""),
                n("x"),
                n("y"),
                b.get("near").and_then(Value::as_str),
            )?)
        }
        ("POST", ["attention"]) => {
            let b = checked_loose(
                &body,
                &[("kind", S::Str(0, 40)), ("title", S::Str(0, 4000)), ("message", S::Str(0, 4000))],
                &["kind"],
            )?;
            json_ok(json!({ "raised": e.agent_raise_attention(c, &b)? }))
        }
        ("DELETE", ["attention"]) => {
            if let Some(a) = &c.agent {
                e.clear_attention_of(&a.token_id);
            }
            json_ok(json!({ "ok": true }))
        }
        ("POST", ["compacting"]) => {
            e.agent_set_compacting(c, true)?;
            json_ok(json!({ "ok": true }))
        }
        ("DELETE", ["compacting"]) => {
            e.agent_set_compacting(c, false)?;
            json_ok(json!({ "ok": true }))
        }
        ("DELETE", ["token"]) => {
            e.agent_revoke_self(c)?;
            Ok(Out::Empty)
        }
        ("GET", ["icons"]) => {
            let q = query_pairs(query);
            let get = |k: &str| q.iter().find(|(n, _)| n == k).map(|(_, v)| v.clone());
            let text = crate::native::text::slice16(&get("q").unwrap_or_default(), 80);
            if text.is_empty() {
                return Err(ApiErr::bad("Pass q: words of the icon name, like \"aws lambda\""));
            }
            let limit = get("limit")
                .and_then(|l| crate::native::canvas::format::js_num(Some(&json!(l))))
                .filter(|n| !n.is_nan() && *n != 0.0)
                .unwrap_or(30.0);
            json_ok(e.agent_icons(&text, limit)?)
        }
        ("POST", ["ring"]) => created(e.agent_ring_key(c)?),
        ("POST", ["approvals"]) => {
            let b = checked_loose(&body, &[("tool_name", S::Str(1, 200))], &["tool_name"])?;
            let input = match b.get("tool_input") {
                Some(v) if v.is_object() => v.clone(),
                Some(v) if !v.is_null() => return Err(ApiErr::bad("body/tool_input must be object")),
                _ => json!({}),
            };
            let made = e.agent_ask_approval(c, b["tool_name"].as_str().unwrap_or(""), &input)?;
            created(json!({ "id": made["id"], "state": made["state"] }))
        }
        ("POST", ["watch", "ack"]) => {
            let b = checked(&body, &obj(vec![("cursor", S::Num(Some(0.0), None))], &["cursor"]))?;
            let n = b["cursor"].as_f64().unwrap_or(0.0);
            if n.fract() != 0.0 {
                return Err(ApiErr::bad("body/cursor must be integer"));
            }
            json_ok(e.agent_watch_ack(c, n as i64)?)
        }
        ("POST", ["reports"]) => {
            let refs = S::Arr(
                0,
                10,
                Box::new(S::Obj(vec![("canvasId", S::Str(0, 80)), ("nodeId", S::Str(0, 80))], &["canvasId"], 0)),
            );
            let fields = vec![
                ("title", S::Str(1, 200)),
                ("text", S::Str(1, 8000)),
                ("refs", refs),
                ("importance", S::Enum(&["info", "important"])),
            ];
            let b = checked(&body, &obj(fields, &["title", "text"]))?;
            created(e.agent_report(c, &Value::Object(b))?)
        }
        ("GET", ["requests"]) => json_ok(json!({ "requests": e.agent_requests(c, &base_of(e, headers), false)? })),
        ("POST", ["requests", id, "reply"]) => {
            let picture = obj(
                vec![
                    ("name", S::Str(1, 200)),
                    ("alt", S::Str(0, 200)),
                    ("base64", S::Str(1, 13_333_336)),
                    ("svg", S::Str(1, 100_000)),
                ],
                &[],
            );
            let b = checked(
                &body,
                &obj(
                    vec![
                        ("text", S::Str(1, 8000)),
                        ("resolve", S::Bool),
                        ("options", S::Arr(0, 6, Box::new(S::Str(0, 120)))),
                        ("pictures", S::Arr(0, 4, Box::new(picture))),
                    ],
                    &["text"],
                ),
            )?;
            let options: Vec<String> = b
                .get("options")
                .and_then(Value::as_array)
                .map(|l| l.iter().filter_map(|x| x.as_str().map(str::to_string)).collect())
                .unwrap_or_default();
            created(e.agent_reply(
                c,
                id,
                b["text"].as_str().unwrap_or(""),
                b.get("resolve").and_then(Value::as_bool).unwrap_or(false),
                &options,
                b.get("pictures").and_then(Value::as_array).map(Vec::as_slice).unwrap_or_default(),
            )?)
        }
        ("GET", ["items"]) => {
            let (q, base_url) = query_of(query, &base_of(e, headers))?;
            json_ok(json!({ "items": e.agent_items(&q, &base_url) }))
        }
        ("GET", ["projects", id, "milestones"]) => json_ok(e.agent_milestones(id)?),
        ("POST", ["projects", id, "milestones"]) => {
            let b = checked(&body, &extra::milestone_schema(false))?;
            created(e.agent_milestone_create(c, id, &b)?)
        }
        ("PATCH", ["projects", id, "milestones", mid]) => {
            let b = checked(&body, &extra::milestone_schema(true))?;
            json_ok(e.agent_milestone_update(c, id, mid, &b)?)
        }
        ("POST", ["projects", id, "milestones", mid, "close"]) => {
            let b = checked(&body, &obj(vec![("moveTo", S::Str(1, 200))], &[]))?;
            json_ok(e.agent_milestone_close(c, id, mid, b.get("moveTo").and_then(Value::as_str))?)
        }
        ("GET", ["changes"]) => {
            let q = query_pairs(query);
            let get = |k: &str| q.iter().find(|(n, _)| n == k).map(|(_, v)| v.as_str()).filter(|v| !v.is_empty());
            let since = extra::since_of(get("since")).map_err(ApiErr::bad)?;
            json_ok(json!({ "canvases": e.agent_changes(c, get("canvas"), get("project"), since)? }))
        }
        ("GET", ["notifications"]) => {
            let q = query_pairs(query);
            let get = |k: &str| q.iter().find(|(n, _)| n == k).map(|(_, v)| v.as_str()).filter(|v| !v.is_empty());
            let (since, before) = match (extra::since_of(get("since")), extra::since_of(get("before"))) {
                (Ok(s), Ok(b)) => (s, b),
                _ => return Err(ApiErr::bad("since and before are ISO dates or times")),
            };
            let unread = matches!(get("unread"), Some("1" | "true"));
            json_ok(
                json!({ "notifications": e.agent_notices(c, &base_of(e, headers), since.as_deref(), before.as_deref(), unread, &extra::kinds_of(get("kind"))) }),
            )
        }
        ("POST", ["notifications", "read"]) => {
            let b = checked(&body, &obj(vec![("ids", S::Arr(0, 200, Box::new(S::Str(0, 80))))], &[]))?;
            let ids: Option<Vec<String>> = b
                .get("ids")
                .and_then(Value::as_array)
                .map(|l| l.iter().filter_map(|x| x.as_str().map(str::to_string)).collect());
            json_ok(e.agent_read_notices(c, ids.as_deref()))
        }
        _ => Err(not_yet(method, segs)),
    }
}
