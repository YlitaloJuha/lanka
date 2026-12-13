//! Tracking's routes (`tracking/routes/`): items of a canvas, a project or everywhere, item links, votes, milestones, a
//! canvas's changes and the badges. Bodies are checked as Fastify's ajv does for these schemas.

use super::milestones::Input;
use super::service::Query;
use crate::native::Engine;
use crate::native::body::{self, Fail, reply};
use crate::native::canvas::doc;
use crate::native::canvas::format::{self, FolderDoc};
use axum::body::Body;
use axum::extract::{Path, RawQuery, Request, State};
use axum::http::{HeaderMap, Response, header};
use serde_json::{Map, Value, json};
use std::sync::Arc;

type Shared = State<Arc<Engine>>;

fn error(status: u16, m: impl Into<String>) -> Response<Body> {
    reply(status, &json!({ "error": m.into() }))
}

/// A query string's pairs, `+` as space and percent-decoded.
pub(crate) fn query_pairs(raw: Option<&str>) -> Vec<(String, String)> {
    let decode = |s: &str| {
        let s = s.replace('+', " ");
        let b = s.as_bytes();
        let mut out = Vec::with_capacity(b.len());
        let mut i = 0;
        while i < b.len() {
            if b[i] == b'%'
                && i + 2 < b.len() + 1
                && i + 3 <= b.len()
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
    raw.unwrap_or("")
        .split('&')
        .filter(|p| !p.is_empty())
        .map(|p| match p.split_once('=') {
            Some((k, v)) => (decode(k), decode(v)),
            None => (decode(p), String::new()),
        })
        .collect()
}

fn get<'a>(pairs: &'a [(String, String)], k: &str) -> Option<&'a str> {
    pairs.iter().find(|(x, _)| x == k).map(|(_, v)| v.as_str())
}

/// `filterOf`: the list's filter, priority, label, parent, milestone, repo file and order; what Lanka can't read is left out.
fn filter_of(raw: Option<&str>) -> Query {
    let q = query_pairs(raw);
    let trim = |k: &str| get(&q, k).map(|v| crate::native::text::js_trim(v).to_string()).filter(|v| !v.is_empty());
    Query {
        filter: get(&q, "filter")
            .filter(|f| ["mine", "unassigned", "late", "proposals", "blocked", "marked", "all"].contains(f))
            .map(str::to_string),
        priority: get(&q, "priority").filter(|p| super::track::TRACK_PRIORITIES.contains(p)).map(str::to_string),
        label: trim("label").map(|l| crate::native::text::slice16(&l, 40)),
        parent: get(&q, "parent").and_then(|p| format::track_ref(Some(&json!(p)))),
        milestone: trim("milestone").map(|m| crate::native::text::slice16(&m, 80)),
        file: get(&q, "file").and_then(|f| format::track_file(&json!(f))),
        sort: get(&q, "sort")
            .filter(|s| ["canvas", "priority", "due", "changed"].contains(s))
            .map(str::to_string),
        ..Query::default()
    }
}

/// `publicBase`: the public address, else the one the page used.
pub(crate) fn base_of(e: &Engine, headers: &HeaderMap) -> String {
    e.config.public_url.clone().filter(|u| !u.is_empty()).unwrap_or_else(|| {
        let host = headers.get(header::HOST).and_then(|v| v.to_str().ok()).unwrap_or("");
        format!("http://{host}")
    })
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> T {
    tokio::task::spawn_blocking(f).await.expect("a blocking task")
}

// --- Items ---

pub async fn canvas_items(State(e): Shared, Path(id): Path<String>, RawQuery(raw): RawQuery, headers: HeaderMap) -> Response<Body> {
    let base = base_of(&e, &headers);
    let items = blocking(move || {
        let q = Query {
            canvas: Some(id.clone()),
            ..filter_of(raw.as_deref())
        };
        e.track_list(&|c| c == id, &q, &base, &super::today_iso(), false)
    })
    .await;
    reply(200, &json!({ "items": items }))
}

pub async fn project_items(State(e): Shared, Path(id): Path<String>, RawQuery(raw): RawQuery, headers: HeaderMap) -> Response<Body> {
    let base = base_of(&e, &headers);
    let items = blocking(move || {
        let q = Query {
            project: Some(id),
            ..filter_of(raw.as_deref())
        };
        e.track_list(&|_| true, &q, &base, &super::today_iso(), false)
    })
    .await;
    reply(200, &json!({ "items": items }))
}

pub async fn all_items(State(e): Shared, RawQuery(raw): RawQuery, headers: HeaderMap) -> Response<Body> {
    let base = base_of(&e, &headers);
    let items = blocking(move || e.track_list(&|_| true, &filter_of(raw.as_deref()), &base, &super::today_iso(), false)).await;
    reply(200, &json!({ "items": items }))
}

pub async fn item_links(State(e): Shared, Path(id): Path<String>, RawQuery(raw): RawQuery) -> Response<Body> {
    let q = query_pairs(raw.as_deref());
    let nodes: Vec<String> = get(&q, "nodes")
        .unwrap_or("")
        .split(',')
        .filter(|n| !n.is_empty() && n.encode_utf16().count() <= 80)
        .take(200)
        .map(str::to_string)
        .collect();
    let items = blocking(move || e.elsewhere(&id, &nodes)).await;
    reply(200, &json!({ "items": items }))
}

// --- Votes ---

pub async fn votes(State(e): Shared, Path(id): Path<String>) -> Response<Body> {
    let me = e.person_id();
    let v = blocking(move || e.canvas_votes(&id, &me)).await;
    reply(200, &json!({ "votes": v }))
}

impl Engine {
    /// `currentDoc`: live when open, else from its folder.
    fn track_current_doc(&self, id: &str) -> Option<FolderDoc> {
        if let Some(d) = self.docs.get(&format!("canvas:{id}")) {
            let live = d.lock().expect("doc");
            return Some(doc::folder_doc_from_ydoc(&live.doc, &format::iso_now_s()));
        }
        let folder = self.canvas_folder(id)?;
        self.folders.lock().expect("folders").read(&folder).ok()
    }

    /// A vote added or taken back: 404 unless the item exists, 409 unless it is a proposal.
    fn change_vote(&self, canvas: &str, node: &str, shape: &str, add: bool) -> Response<Body> {
        let item = self
            .track_current_doc(canvas)
            .and_then(|d| super::track::items_of(&d).into_iter().find(|i| i.node_id == node && i.key == shape));
        let Some(item) = item else { return error(404, "No such item") };
        if item.state.as_deref() != Some("not-planned") {
            let what = match item.state.as_deref() {
                Some("planned") => "planned",
                Some("in-progress") => "in progress",
                Some("done") => "done",
                _ => "not a proposal",
            };
            return error(409, format!("Voting is closed: it is {what}"));
        }
        let (me, name) = {
            let p = self.person.lock().expect("person");
            (p.info.id.clone(), p.info.name.clone())
        };
        let Some(d) = self.project_doc(&self.placement(canvas)) else {
            return reply(200, &json!({ "votes": [] }));
        };
        let changed = {
            let mut live = d.lock().expect("doc");
            let all = super::docs::all_votes(&live.doc);
            let now: Vec<&super::docs::Vote> = all.iter().filter(|v| v.canvas == canvas && v.node == node && v.shape == shape).collect();
            let mine = now.iter().any(|v| v.person == me);
            let changed = if add && !mine {
                let last = now.last().and_then(|v| format::js_date_ms(&v.at)).map_or(0, |t| t + 1);
                let ms = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_millis() as i64)
                    .unwrap_or(0);
                let at = crate::native::db::iso(std::time::UNIX_EPOCH + std::time::Duration::from_millis(ms.max(last) as u64));
                super::docs::vote(&live.doc, canvas, node, shape, (&me, &name), &at);
                true
            } else if !add && mine {
                super::docs::unvote(&live.doc, canvas, node, shape, &me);
                true
            } else {
                false
            };
            if changed {
                live.changed();
            }
            changed
        };
        if changed && let Some(c) = self.docs.get(&format!("canvas:{canvas}")) {
            c.lock().expect("doc").broadcast_stateless(&json!({ "t": "votes" }).to_string());
        }
        reply(200, &json!({ "votes": self.canvas_votes(canvas, &me) }))
    }
}

/// One property's check: ajv's coercion and messages for the schemas here.
enum Kind {
    Str(usize, usize),
    NullStr(usize),
    OneOf(&'static [&'static str]),
    Ids(usize),
}

fn single(v: &Value) -> &Value {
    match v {
        Value::Array(a) if a.len() == 1 => &a[0],
        _ => v,
    }
}

fn as_text(v: &Value, null: bool) -> Option<Value> {
    match single(v) {
        Value::String(s) => Some(json!(s)),
        Value::Number(n) => Some(json!(n.to_string())),
        Value::Bool(b) => Some(json!(b.to_string())),
        Value::Null if null => Some(Value::Null),
        Value::Null => Some(json!("")),
        _ => None,
    }
}

fn check_str(v: &Value, at: &str, min: usize, max: usize) -> Result<Value, Fail> {
    let v = as_text(v, false).ok_or_else(|| Fail::invalid(format!("{at} must be string")))?;
    let n = v.as_str().unwrap_or("").encode_utf16().count();
    if n > max {
        return Err(Fail::invalid(format!("{at} must NOT have more than {max} characters")));
    }
    if n < min {
        return Err(Fail::invalid(format!("{at} must NOT have fewer than {min} characters")));
    }
    Ok(v)
}

fn check(v: &Value, fields: &[(&str, Kind)], required: &[&str], min: usize, extra: bool, top: &str) -> Result<Map<String, Value>, Fail> {
    let Some(obj) = v.as_object() else {
        return Err(Fail::invalid(format!("{top} must be object")));
    };
    if obj.len() < min {
        return Err(Fail::invalid(format!("{top} must NOT have fewer than {min} properties")));
    }
    for r in required {
        if !obj.contains_key(*r) {
            return Err(Fail::invalid(format!("{top} must have required property '{r}'")));
        }
    }
    if !extra && obj.keys().any(|k| !fields.iter().any(|(n, _)| n == k)) {
        return Err(Fail::invalid(format!("{top} must NOT have additional properties")));
    }
    let mut out = obj.clone();
    for (name, kind) in fields {
        let Some(v) = obj.get(*name) else { continue };
        let at = format!("{top}/{name}");
        let checked = match kind {
            Kind::Str(min, max) => check_str(v, &at, *min, *max)?,
            Kind::NullStr(max) => {
                let v = as_text(v, true).ok_or_else(|| Fail::invalid(format!("{at} must be string,null")))?;
                if v.as_str().is_some_and(|s| s.encode_utf16().count() > *max) {
                    return Err(Fail::invalid(format!("{at} must NOT have more than {max} characters")));
                }
                v
            }
            Kind::OneOf(list) => {
                let v = as_text(v, false).ok_or_else(|| Fail::invalid(format!("{at} must be string")))?;
                if !list.contains(&v.as_str().unwrap_or("")) {
                    return Err(Fail::invalid(format!("{at} must be equal to one of the allowed values")));
                }
                v
            }
            Kind::Ids(max) => {
                let list = match v {
                    Value::Array(a) => a.clone(),
                    Value::Null => vec![],
                    other => vec![other.clone()],
                };
                if list.len() > *max {
                    return Err(Fail::invalid(format!("{at} must NOT have more than {max} items")));
                }
                let mut ok = vec![];
                for (k, x) in list.iter().enumerate() {
                    ok.push(check_str(x, &format!("{at}/{k}"), 1, 80)?);
                }
                Value::Array(ok)
            }
        };
        out.insert((*name).into(), checked);
    }
    Ok(out)
}

pub async fn vote_put(State(e): Shared, Path(id): Path<String>, req: Request) -> Response<Body> {
    let (parts, b) = req.into_parts();
    let fields = [("node", Kind::Str(1, 80)), ("shape", Kind::Str(0, 86))];
    let v = match body::parse(&parts.headers, b)
        .await
        .and_then(|v| check(&v, &fields, &["node"], 0, false, "body"))
    {
        Ok(v) => v,
        Err(f) => return f.reply(),
    };
    let node = v["node"].as_str().unwrap_or("").to_string();
    let shape = v.get("shape").and_then(Value::as_str).unwrap_or("").to_string();
    blocking(move || e.change_vote(&id, &node, &shape, true)).await
}

pub async fn vote_delete(State(e): Shared, Path(id): Path<String>, RawQuery(raw): RawQuery) -> Response<Body> {
    let q: Map<String, Value> = query_pairs(raw.as_deref()).into_iter().map(|(k, v)| (k, json!(v))).collect();
    let fields = [("node", Kind::Str(1, 80)), ("shape", Kind::Str(0, 86))];
    let v = match check(&Value::Object(q), &fields, &["node"], 0, true, "querystring") {
        Ok(v) => v,
        Err(f) => return f.reply(),
    };
    let node = v["node"].as_str().unwrap_or("").to_string();
    let shape = v.get("shape").and_then(Value::as_str).unwrap_or("").to_string();
    blocking(move || e.change_vote(&id, &node, &shape, false)).await
}

// --- Milestones ---

const FIELDS: [(&str, Kind); 6] = [
    ("name", Kind::Str(1, 120)),
    ("kind", Kind::OneOf(&["release"])),
    ("start", Kind::NullStr(30)),
    ("due", Kind::NullStr(30)),
    ("tag", Kind::NullStr(100)),
    ("goal", Kind::NullStr(600)),
];

fn input_of(b: &Map<String, Value>) -> Input {
    let nullable = |k: &str| b.get(k).map(|v| v.as_str().map(str::to_string));
    Input {
        name: b.get("name").and_then(Value::as_str).map(str::to_string),
        start: nullable("start"),
        due: nullable("due"),
        tag: nullable("tag"),
        goal: nullable("goal"),
    }
}

fn in_project(e: &Engine, project: &str) -> bool {
    e.all_projects().iter().any(|p| p.id == project)
}

fn answer(r: Result<Value, super::milestones::Refusal>, ok: u16) -> Response<Body> {
    match r {
        Ok(v) => reply(ok, &v),
        Err((status, m)) => error(status, m),
    }
}

async fn checked_body(req: Request, fields: &[(&str, Kind)], required: &[&str], min: usize) -> Result<Map<String, Value>, Box<Response<Body>>> {
    let (parts, b) = req.into_parts();
    body::parse(&parts.headers, b)
        .await
        .and_then(|v| check(&v, fields, required, min, false, "body"))
        .map_err(|f| Box::new(f.reply()))
}

pub async fn milestone_list(State(e): Shared, Path(id): Path<String>) -> Response<Body> {
    blocking(move || {
        if !in_project(&e, &id) {
            return error(404, "No such project");
        }
        reply(200, &json!({ "milestones": e.milestone_list(&id, &super::today_iso()), "canEdit": true }))
    })
    .await
}

pub async fn milestone_history(State(e): Shared, Path((id, mid)): Path<(String, String)>) -> Response<Body> {
    blocking(move || {
        if !in_project(&e, &id) {
            return error(404, "No such project");
        }
        let Some(m) = e.milestone_find(&id, &mid) else {
            return error(404, "No such milestone in this project");
        };
        reply(200, &json!({ "events": e.milestone_events(&m.id), "days": e.milestone_days(&m.id) }))
    })
    .await
}

pub async fn milestone_create(State(e): Shared, Path(id): Path<String>, req: Request) -> Response<Body> {
    let b = match checked_body(req, &FIELDS, &["name"], 0).await {
        Ok(b) => b,
        Err(r) => return *r,
    };
    blocking(move || {
        if !in_project(&e, &id) {
            return error(404, "No such project");
        }
        answer(e.milestone_create(&id, &input_of(&b)), 201)
    })
    .await
}

pub async fn milestone_patch(State(e): Shared, Path((id, mid)): Path<(String, String)>, req: Request) -> Response<Body> {
    let b = match checked_body(req, &FIELDS, &[], 1).await {
        Ok(b) => b,
        Err(r) => return *r,
    };
    blocking(move || {
        if !in_project(&e, &id) {
            return error(404, "No such project");
        }
        answer(e.milestone_update(&id, &mid, &input_of(&b)), 200)
    })
    .await
}

pub async fn milestone_close(State(e): Shared, Path((id, mid)): Path<(String, String)>, req: Request) -> Response<Body> {
    let b = match checked_body(req, &[("moveTo", Kind::Str(1, 80))], &[], 0).await {
        Ok(b) => b,
        Err(r) => return *r,
    };
    blocking(move || {
        if !in_project(&e, &id) {
            return error(404, "No such project");
        }
        answer(e.milestone_close(&id, &mid, b.get("moveTo").and_then(Value::as_str)), 200)
    })
    .await
}

pub async fn milestone_reopen(State(e): Shared, Path((id, mid)): Path<(String, String)>) -> Response<Body> {
    blocking(move || {
        if !in_project(&e, &id) {
            return error(404, "No such project");
        }
        answer(e.milestone_reopen(&id, &mid), 200)
    })
    .await
}

pub async fn milestone_order(State(e): Shared, Path(id): Path<String>, req: Request) -> Response<Body> {
    let b = match checked_body(req, &[("ids", Kind::Ids(400))], &["ids"], 0).await {
        Ok(b) => b,
        Err(r) => return *r,
    };
    let ids: Vec<String> = b["ids"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(str::to_string)
        .collect();
    blocking(move || {
        if !in_project(&e, &id) {
            return error(404, "No such project");
        }
        answer(e.milestone_reorder(&id, &ids).map(|()| json!({ "ok": true })), 200)
    })
    .await
}

pub async fn milestone_delete(State(e): Shared, Path((id, mid)): Path<(String, String)>) -> Response<Body> {
    blocking(move || {
        if !in_project(&e, &id) {
            return error(404, "No such project");
        }
        answer(e.milestone_remove(&id, &mid), 200)
    })
    .await
}

// --- What changed ---

fn review_reply(r: Result<Value, crate::native::agents::ApiErr>) -> Response<Body> {
    match r {
        Ok(v) => reply(200, &v),
        Err(err) => error(err.0, err.1),
    }
}

async fn agent_edits(State(e): Shared, Path(id): Path<String>, RawQuery(raw): RawQuery) -> Response<Body> {
    let query = query_pairs(raw.as_deref());
    blocking(move || {
        review_reply(
            e.agent_edits(&Default::default(), &id, get(&query, "edit"), None)
                .map(|edits| json!({"edits":edits})),
        )
    })
    .await
}

async fn undo_agent_edit(State(e): Shared, Path((id, edit)): Path<(String, String)>) -> Response<Body> {
    blocking(move || review_reply(e.undo_agent_edit(&Default::default(), &id, &edit))).await
}

pub async fn canvas_changes(State(e): Shared, Path(id): Path<String>, RawQuery(raw): RawQuery) -> Response<Body> {
    let q = query_pairs(raw.as_deref());
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    let Ok(since) = super::changes::parse_since(get(&q, "since"), now) else {
        return error(400, "since is an ISO date or time");
    };
    let v = blocking(move || e.changes_for_person(&id, since)).await;
    reply(200, &v)
}

pub async fn badges(State(e): Shared) -> Response<Body> {
    let v = blocking(move || e.badges()).await;
    reply(200, &v)
}

/// The routes, for `native::router`.
pub fn routes(r: axum::Router<Arc<Engine>>) -> axum::Router<Arc<Engine>> {
    use axum::routing::{get, patch, post, put};
    r.route("/api/canvases/{id}/items", get(canvas_items))
        .route("/api/canvases/{id}/item-links", get(item_links))
        .route("/api/projects/{id}/items", get(project_items))
        .route("/api/items", get(all_items))
        .route("/api/canvases/{id}/votes", get(votes).put(vote_put).delete(vote_delete))
        .route("/api/projects/{id}/tracker-import", post(super::import::service::route))
        .route("/api/projects/{id}/milestones", get(milestone_list).post(milestone_create))
        .route("/api/projects/{id}/milestones/order", put(milestone_order))
        .route("/api/projects/{id}/milestones/{mid}", patch(milestone_patch).delete(milestone_delete))
        .route("/api/projects/{id}/milestones/{mid}/history", get(milestone_history))
        .route("/api/projects/{id}/milestones/{mid}/close", post(milestone_close))
        .route("/api/projects/{id}/milestones/{mid}/reopen", post(milestone_reopen))
        .route("/api/canvases/{id}/agent-edits", get(agent_edits))
        .route("/api/canvases/{id}/agent-edits/{edit}/undo", axum::routing::post(undo_agent_edit))
        .route("/api/canvases/{id}/changes", get(canvas_changes))
        .route("/api/badges", get(badges))
}
