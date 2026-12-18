//! Comments' routes (`comments/routes/comments.ts`): threads on notes, replies, edits, deletes, resolving, asks to an
//! agent, the people who can be mentioned, and the pictures and PDFs on comments. Anyone who can open the canvas reads
//! and writes them; a viewer's writes are refused before they get here (`host/read_only.rs`). Bodies are checked as
//! Fastify's ajv does for these schemas.

use super::files::{self, PictureError};
use super::store::{Add, AskIn, Who};
use crate::native::Engine;
use crate::native::body::{self, Fail, Field, reply};
use axum::body::Body;
use axum::extract::{Multipart, Path, Request, State};
use axum::http::{HeaderValue, Response, header};
use serde_json::{Value, json};
use std::sync::Arc;

type Shared = State<Arc<Engine>>;

const TEXT: usize = super::doc::TEXT_MAX;

fn error(status: u16, m: impl Into<String>) -> Response<Body> {
    reply(status, &json!({ "error": m.into() }))
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> T {
    tokio::task::spawn_blocking(f).await.expect("a blocking task")
}

// --- The body's schema ---

pub(crate) enum S {
    Str(usize, usize),
    Bool,
    OneOf(&'static [&'static str]),
    /// A string or null (`type: ['string', 'null']`), up to this long.
    NullStr(usize),
    Num,
    Int(i64, i64),
    Arr(usize, Box<S>),
    Obj(Vec<(&'static str, S)>, &'static [&'static str]),
}

pub(crate) fn id_schema() -> S {
    S::Str(1, 80)
}

pub(crate) fn area_schema() -> S {
    S::Obj(
        vec![
            ("x", S::Num),
            ("y", S::Num),
            ("w", S::Num),
            ("h", S::Num),
            ("nodeIds", S::Arr(500, Box::new(id_schema()))),
        ],
        &["x", "y", "w", "h", "nodeIds"],
    )
}

fn comment_schema() -> S {
    S::Obj(
        vec![
            ("nodeId", S::Str(0, 80)),
            ("threadId", id_schema()),
            ("text", S::Str(0, TEXT)),
            ("area", area_schema()),
            (
                "files",
                S::Arr(
                    super::doc::PER_MESSAGE,
                    Box::new(S::Obj(vec![("id", id_schema()), ("alt", S::Str(0, super::doc::ALT_MAX))], &["id"])),
                ),
            ),
            ("ask", S::Obj(vec![("tokenId", id_schema()), ("area", area_schema())], &["tokenId"])),
            (
                "quote",
                S::Obj(
                    vec![
                        ("text", S::Str(1, 2000)),
                        ("prefix", S::Str(0, 64)),
                        ("suffix", S::Str(0, 64)),
                        ("page", S::Int(0, 999)),
                        ("at", S::Int(0, 10_000_000)),
                    ],
                    &["text", "prefix", "suffix", "page", "at"],
                ),
            ),
        ],
        &["text"],
    )
}

fn single(v: &Value) -> &Value {
    match v {
        Value::Array(a) if a.len() == 1 => &a[0],
        _ => v,
    }
}

/// ajv with `coerceTypes: 'array'`: the first error, in ajv's order; coerced values replace the sent ones.
pub(crate) fn check(v: &Value, s: &S, at: &str) -> Result<Value, Fail> {
    match s {
        S::Str(min, max) => {
            let t = match single(v) {
                Value::String(t) => t.clone(),
                Value::Number(n) => n.to_string(),
                Value::Bool(b) => b.to_string(),
                Value::Null => String::new(),
                _ => return Err(Fail::invalid(format!("{at} must be string"))),
            };
            let n = t.encode_utf16().count();
            if n > *max {
                return Err(Fail::invalid(format!("{at} must NOT have more than {max} characters")));
            }
            if n < *min {
                return Err(Fail::invalid(format!("{at} must NOT have fewer than {min} characters")));
            }
            Ok(json!(t))
        }
        S::Bool => match single(v) {
            Value::Bool(b) => Ok(json!(b)),
            Value::String(t) if t == "true" || t == "false" => Ok(json!(t == "true")),
            Value::Number(n) if n.as_f64() == Some(1.0) || n.as_f64() == Some(0.0) => Ok(json!(n.as_f64() == Some(1.0))),
            Value::Null => Ok(json!(false)),
            _ => Err(Fail::invalid(format!("{at} must be boolean"))),
        },
        S::OneOf(allowed) => {
            let t = match single(v) {
                Value::String(t) => t.clone(),
                Value::Number(n) => n.to_string(),
                Value::Bool(b) => b.to_string(),
                Value::Null => String::new(),
                _ => return Err(Fail::invalid(format!("{at} must be string"))),
            };
            if allowed.contains(&t.as_str()) {
                Ok(json!(t))
            } else {
                Err(Fail::invalid(format!("{at} must be equal to one of the allowed values")))
            }
        }
        S::NullStr(max) => match v {
            Value::Null => Ok(Value::Null),
            Value::String(t) if t.encode_utf16().count() > *max => Err(Fail::invalid(format!("{at} must NOT have more than {max} characters"))),
            Value::String(_) => Ok(v.clone()),
            _ => Err(Fail::invalid(format!("{at} must be string,null"))),
        },
        S::Num | S::Int(..) => {
            let kind = if matches!(s, S::Num) { "number" } else { "integer" };
            let n = match single(v) {
                Value::Number(n) => n.as_f64(),
                Value::String(t) if !t.is_empty() => t.parse::<f64>().ok(),
                Value::Bool(b) => Some(f64::from(u8::from(*b))),
                Value::Null => Some(0.0),
                _ => None,
            };
            let Some(n) = n.filter(|n| n.is_finite() && (matches!(s, S::Num) || n.fract() == 0.0)) else {
                return Err(Fail::invalid(format!("{at} must be {kind}")));
            };
            if let S::Int(min, max) = s {
                if n < *min as f64 {
                    return Err(Fail::invalid(format!("{at} must be >= {min}")));
                }
                if n > *max as f64 {
                    return Err(Fail::invalid(format!("{at} must be <= {max}")));
                }
            }
            Ok(crate::native::canvas::format::jnum(n))
        }
        S::Arr(max, item) => {
            let list = match v {
                Value::Array(a) => a.clone(),
                other => vec![other.clone()],
            };
            if list.len() > *max {
                return Err(Fail::invalid(format!("{at} must NOT have more than {max} items")));
            }
            let mut out = vec![];
            for (i, x) in list.iter().enumerate() {
                out.push(check(x, item, &format!("{at}/{i}"))?);
            }
            Ok(Value::Array(out))
        }
        S::Obj(fields, required) => {
            let Some(obj) = v.as_object() else {
                return Err(Fail::invalid(format!("{at} must be object")));
            };
            for r in *required {
                if !obj.contains_key(*r) {
                    return Err(Fail::invalid(format!("{at} must have required property '{r}'")));
                }
            }
            if obj.keys().any(|k| !fields.iter().any(|(n, _)| n == k)) {
                return Err(Fail::invalid(format!("{at} must NOT have additional properties")));
            }
            let mut out = obj.clone();
            for (name, schema) in fields {
                if let Some(x) = obj.get(*name) {
                    out.insert((*name).into(), check(x, schema, &format!("{at}/{name}"))?);
                }
            }
            Ok(Value::Object(out))
        }
    }
}

// --- Who is asking ---

impl Engine {
    /// The person as they are on a canvas: their account in a hosted project, else themselves (`access.asOn`).
    pub(crate) fn comment_as_on(&self, canvas: &str) -> (String, String) {
        self.person_in(&self.placement(canvas)).unwrap_or_else(|| {
            let p = self.person.lock().expect("person");
            (p.info.id.clone(), p.info.name.clone())
        })
    }

    /// `mine`: the person's own, by their local id or their account in a hosted project.
    pub(crate) fn comment_mine(&self, canvas: &str, by: &str) -> bool {
        !by.is_empty() && (by == self.person_id() || by == self.comment_as_on(canvas).0)
    }

    pub(crate) fn comment_dir(&self) -> std::path::PathBuf {
        self.config.data.join("comment-files")
    }

    fn comment_limit(&self) -> u64 {
        crate::native::settings::get(&self.db.lock().expect("db"), &self.config)["maxUploadMb"]
            .as_u64()
            .unwrap_or(100)
            * 1_000_000
    }
}

/// A comment as `get` returns it: with its canvas.
fn view_of(g: &super::store::Got) -> Value {
    let mut v = g.view.clone();
    v["canvasId"] = json!(g.canvas_id);
    v
}

fn own(e: &Engine, canvas: &str, comment: &str) -> Result<super::store::Got, Box<Response<Body>>> {
    match e.comment_get(comment) {
        Some(c) if c.canvas_id == canvas => Ok(c),
        _ => Err(Box::new(error(404, "No such comment"))),
    }
}

// --- Threads ---

pub async fn threads(State(e): Shared, Path(id): Path<String>) -> Response<Body> {
    let threads = blocking(move || e.comment_threads(&id)).await;
    reply(200, &json!({ "threads": threads }))
}

pub async fn people(State(e): Shared, Path(canvas): Path<String>) -> Response<Body> {
    let people = blocking_value(move || {
        let project = e.placement(&canvas);
        e.people_in(&project)
    })
    .await;
    reply(200, &json!({ "people": people }))
}

async fn blocking_value<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> T {
    tokio::task::spawn_blocking(f).await.expect("people")
}

pub async fn add(State(e): Shared, Path(canvas): Path<String>, req: Request) -> Response<Body> {
    let (parts, b) = req.into_parts();
    let body = match body::parse(&parts.headers, b).await.and_then(|v| check(&v, &comment_schema(), "body")) {
        Ok(v) => v,
        Err(f) => return f.reply(),
    };
    blocking(move || add_now(&e, &canvas, &body)).await
}

fn add_now(e: &Engine, canvas: &str, body: &Value) -> Response<Body> {
    let s = |k: &str| body.get(k).and_then(Value::as_str).map(str::to_string);
    let text = s("text").unwrap_or_default();
    let thread_id = s("threadId");
    let sent: Vec<(String, Option<String>)> = body["files"]
        .as_array()
        .map(|a| {
            a.iter()
                .map(|f| (f["id"].as_str().unwrap_or("").to_string(), f["alt"].as_str().map(str::to_string)))
                .collect()
        })
        .unwrap_or_default();
    let me = e.person_id();
    if crate::native::text::js_trim(&text).is_empty() && sent.is_empty() {
        return error(400, "Write something, or add a picture or PDF");
    }
    let dir = e.comment_dir();
    if !sent.is_empty() {
        let ids: Vec<String> = sent.iter().map(|f| f.0.clone()).collect();
        let unique: std::collections::HashSet<&String> = ids.iter().collect();
        let (mine, pdfs) = {
            let db = e.db.lock().expect("db");
            (files::unsent(&db, canvas, &me, &ids).len(), files::pdf_count(&db, &ids))
        };
        if mine != unique.len() {
            return error(400, "Those files are gone; add them again");
        }
        if let Some(t) = &thread_id
            && e.comment_files_in_thread(t) + sent.len() > super::doc::PER_THREAD
        {
            return error(400, format!("A thread can hold at most {} pictures and PDFs", super::doc::PER_THREAD));
        }
        if (body.get("ask").is_some() || thread_id.as_ref().is_some_and(|t| e.comment_ask_token(t).is_some())) && pdfs > 0 {
            return error(400, "Asks take pictures, not PDFs");
        }
    }
    let mut quoted = None;
    if let Some(q) = body.get("quote").and_then(super::quote::Quote::of) {
        let node = s("nodeId").unwrap_or_default();
        if thread_id.is_some() || body.get("ask").is_some() || node.is_empty() {
            return error(400, "A quote starts a new thread on a note");
        }
        let q = q.cleaned();
        let Some((_, now)) = e.current_note(canvas, &node) else {
            return error(400, "That note is gone");
        };
        if q.text.is_empty() || !super::quote::quote_in(&now, &q) {
            return error(400, "Those words are no longer in the note: select them again, or remove the quote");
        }
        quoted = Some(q.json());
    }
    let participants = thread_id.as_ref().map(|t| e.comment_participants(t)).unwrap_or_default();
    let mut ask = None;
    if let Some(a) = body.get("ask") {
        let token = crate::native::tokens::list(&e.db.lock().expect("db"), &me)
            .into_iter()
            .find(|t| t["id"] == a["tokenId"]);
        let Some(token) = token.filter(|_| thread_id.is_none()) else {
            return error(400, "Pick one of your agents (Settings → Advanced → API tokens)");
        };
        ask = Some(AskIn {
            token_id: token["id"].as_str().unwrap_or("").to_string(),
            agent_name: token["name"].as_str().unwrap_or("").to_string(),
            area: a.get("area").cloned(),
        });
    }
    let taken = if sent.is_empty() {
        vec![]
    } else {
        files::take(&e.db.lock().expect("db"), &dir, canvas, &sent)
    };
    let (author_id, author_name) = e.comment_as_on(canvas);
    let has_ask = ask.is_some();
    let node_id = s("nodeId").or_else(|| has_ask.then(String::new));
    let made = e.comment_add(Add {
        canvas: canvas.to_string(),
        node_id,
        thread_id: thread_id.clone(),
        author_id,
        author_name,
        text: crate::native::text::js_trim(&text).to_string(),
        ask,
        area: if thread_id.is_some() { body.get("area").cloned() } else { None },
        files: taken.clone(),
        quote: quoted,
        ..Default::default()
    });
    let Some(made) = made else {
        if !taken.is_empty() {
            e.comment_drop_bytes(canvas, &taken);
        }
        return error(
            400,
            if taken.is_empty() {
                "Say which note, or which thread to reply to"
            } else {
                "Say which note, or which thread to reply to; add the files again"
            },
        );
    };
    e.comment_changed(canvas, made.thread.node_id.as_str());
    e.comment_notify(canvas, &made.view, &participants, false);
    reply(201, &view_of(&made))
}

pub async fn edit(State(e): Shared, Path((canvas, cid)): Path<(String, String)>, req: Request) -> Response<Body> {
    let (parts, b) = req.into_parts();
    let fields = [(
        "text",
        Field::Str {
            min: 1,
            max: TEXT,
            nonblank: false,
        },
    )];
    let body = match body::parse(&parts.headers, b).await.and_then(|v| body::check_object(&v, &fields, &["text"])) {
        Ok(v) => v,
        Err(f) => return f.reply(),
    };
    blocking(move || {
        let c = match own(&e, &canvas, &cid) {
            Ok(c) => c,
            Err(r) => return *r,
        };
        if !e.comment_mine(&canvas, &c.comment.by) || c.comment.deleted {
            return error(403, "Only its author can edit a comment");
        }
        e.comment_edit(&c.comment.id, crate::native::text::js_trim(body["text"].as_str().unwrap_or("")));
        e.comment_changed(&canvas, &c.thread.node_id);
        reply(200, &e.comment_get(&c.comment.id).map_or(Value::Null, |g| view_of(&g)))
    })
    .await
}

pub async fn delete(State(e): Shared, Path((canvas, cid)): Path<(String, String)>) -> Response<Body> {
    blocking(move || {
        let c = match own(&e, &canvas, &cid) {
            Ok(c) => c,
            Err(r) => return *r,
        };
        e.comment_remove(&c.comment.id);
        e.comment_changed(&canvas, &c.thread.node_id);
        no_content()
    })
    .await
}

fn no_content() -> Response<Body> {
    let mut r = Response::new(Body::empty());
    *r.status_mut() = axum::http::StatusCode::NO_CONTENT;
    r
}

pub async fn resolve(State(e): Shared, Path((canvas, cid)): Path<(String, String)>, req: Request) -> Response<Body> {
    let (parts, b) = req.into_parts();
    let body = match body::parse(&parts.headers, b)
        .await
        .and_then(|v| body::check_object(&v, &[("resolved", Field::Bool)], &["resolved"]))
    {
        Ok(v) => v,
        Err(f) => return f.reply(),
    };
    blocking(move || {
        let c = match own(&e, &canvas, &cid) {
            Ok(c) => c,
            Err(r) => return *r,
        };
        if c.thread.id != c.comment.id {
            return error(400, "Resolve the thread, not a reply");
        }
        let (id, name) = e.comment_as_on(&canvas);
        let by = (body["resolved"] == true).then_some(Who { id: &id, name: &name });
        e.comment_resolve(&c.comment.id, by);
        e.comment_changed(&canvas, &c.thread.node_id);
        reply(200, &json!({ "ok": true }))
    })
    .await
}

// --- Pictures and PDFs ---

fn encode_component(name: &str) -> String {
    name.bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
                (b as char).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect()
}

pub async fn upload(
    State(e): Shared,
    Path(canvas): Path<String>,
    multipart: Result<Multipart, axum::extract::multipart::MultipartRejection>,
) -> Response<Body> {
    // An early answer reads the request first: closing on a client still sending resets it
    async fn drained(multipart: Result<Multipart, axum::extract::multipart::MultipartRejection>, r: Response<Body>) -> Response<Body> {
        if let Ok(mut m) = multipart {
            while let Ok(Some(mut f)) = m.next_field().await {
                while let Ok(Some(_)) = f.chunk().await {}
            }
        }
        r
    }
    let (found, limit, free) = {
        let (e, canvas) = (e.clone(), canvas.clone());
        blocking(move || {
            (
                e.canvas_folder(&canvas).is_some(),
                e.comment_limit().min(files::PDF_BYTES.max(files::PICTURE_BYTES) as u64),
                crate::native::data::disk_of(&e.comment_dir()),
            )
        })
        .await
    };
    if !found {
        return drained(multipart, error(404, "No such canvas")).await;
    }
    if let Some((free, _)) = free
        && free < limit * 3
    {
        let m = format!(
            "Not enough free disk space for a file: {} MB free, about {} MB needed",
            (free as f64 / 1e6).round(),
            ((limit * 3) as f64 / 1e6).round()
        );
        return drained(multipart, error(507, m)).await;
    }
    let Ok(mut multipart) = multipart else {
        return reply(
            406,
            &json!({ "statusCode": 406, "code": "FST_INVALID_MULTIPART_CONTENT_TYPE", "error": "Not Acceptable", "message": "the request is not multipart" }),
        );
    };
    let Ok(Some(mut field)) = multipart.next_field().await else {
        return error(400, "No file");
    };
    let name = field.file_name().unwrap_or("").to_string();
    let mut input: Vec<u8> = vec![];
    loop {
        match field.chunk().await {
            Ok(Some(chunk)) => {
                input.extend_from_slice(&chunk);
                if input.len() as u64 > limit {
                    return error(413, format!("Files can be at most {} MB here", (limit as f64 / 1e6).round()));
                }
            }
            Ok(None) => break,
            Err(_) => return error(413, format!("Files can be at most {} MB here", (limit as f64 / 1e6).round())),
        }
    }
    blocking(move || {
        let me = e.person_id();
        let dir = e.comment_dir();
        let made = {
            let db = e.db.lock().expect("db");
            files::upload(&db, &dir, &canvas, &me, &name, &input)
        };
        match made {
            Ok(f) => {
                let _ = files::sweep_unsent(&e.db.lock().expect("db"), &dir);
                reply(201, &Value::Object(f))
            }
            Err(PictureError(status, m)) => error(status, m),
        }
    })
    .await
}

fn send_file(abs: &std::path::Path, mime: &str, name: &str, size: u64) -> Response<Body> {
    let Ok(bytes) = std::fs::read(abs) else { return error(404, "No such file") };
    let mut r = Response::new(Body::from(bytes));
    let h = r.headers_mut();
    let put = |h: &mut axum::http::HeaderMap, k: &'static str, v: &str| {
        if let Ok(v) = HeaderValue::from_str(v) {
            h.insert(k, v);
        }
    };
    put(h, "content-type", mime);
    h.insert(header::CONTENT_LENGTH, HeaderValue::from(size));
    put(h, "cache-control", "private, max-age=31536000, immutable");
    put(h, "x-content-type-options", "nosniff");
    put(
        h,
        "content-security-policy",
        "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'",
    );
    put(h, "content-disposition", &format!("inline; filename*=UTF-8''{}", encode_component(name)));
    r
}

pub async fn file(State(e): Shared, Path((canvas, fid)): Path<(String, String)>) -> Response<Body> {
    let looked = {
        let (e, canvas, fid) = (e.clone(), canvas.clone(), fid.clone());
        blocking(move || {
            let me = e.person_id();
            let dir = e.comment_dir();
            let sent = e.comment_file_of(&canvas, &fid).map(|(f, ..)| f);
            let found = match &sent {
                Some(f) => {
                    let s = |k: &str| f.get(k).and_then(Value::as_str).unwrap_or("").to_string();
                    files::abs(&dir, &canvas, &s("id"), &s("mime")).ok().map(|p| (p, s("mime"), s("name")))
                }
                None => files::get_file(&e.db.lock().expect("db"), &dir, &canvas, &fid, &me).map(|f| (f.abs, f.row.mime, f.row.name)),
            };
            (found, sent)
        })
        .await
    };
    let (Some((abs, mime, name)), sent) = looked else {
        return error(404, "No such file");
    };
    let mut meta = std::fs::metadata(&abs).ok();
    // A hosted project's file that isn't here yet is fetched from the host
    if meta.is_none()
        && let Some(f) = &sent
    {
        match e.fetch_missing_comment_file(&canvas, f).await {
            crate::native::host::blobs::Fetched::Waiting => return crate::native::host::blobs::still_coming(),
            crate::native::host::blobs::Fetched::Fetched => meta = std::fs::metadata(&abs).ok(),
            crate::native::host::blobs::Fetched::None => {}
        }
    }
    match meta {
        Some(m) if m.is_file() => send_file(&abs, &mime, &name, m.len()),
        _ => error(404, "No such file"),
    }
}

pub async fn remove_file(State(e): Shared, Path((canvas, fid)): Path<(String, String)>) -> Response<Body> {
    blocking(move || {
        let me = e.person_id();
        let sent = e.comment_file_of(&canvas, &fid);
        let unsent = if sent.is_some() {
            None
        } else {
            files::get_file(&e.db.lock().expect("db"), &e.comment_dir(), &canvas, &fid, &me)
        };
        if sent.is_none() && unsent.is_none() {
            return error(404, "No such file");
        }
        let by = sent
            .as_ref()
            .map(|(_, c, _)| c.by.clone())
            .or_else(|| unsent.as_ref().map(|f| f.row.uploader.clone()))
            .unwrap_or_default();
        if !e.comment_mine(&canvas, &by) && e.project_read_only(&e.placement(&canvas)) {
            return error(403, "This canvas is read-only for you");
        }
        if sent.is_some() {
            if let Some(node) = e.comment_remove_file(&canvas, &fid) {
                e.comment_changed(&canvas, &node);
            }
        } else {
            files::remove(&e.db.lock().expect("db"), &e.comment_dir(), &canvas, &fid);
        }
        no_content()
    })
    .await
}

/// The routes, added to the router.
pub fn routes(router: axum::Router<Arc<Engine>>) -> axum::Router<Arc<Engine>> {
    use axum::routing::{get, patch, post};
    router
        .route("/api/canvases/{id}/comments", get(threads).post(add))
        .route("/api/canvases/{id}/people", get(people))
        .route("/api/canvases/{id}/comments/{cid}", patch(edit).delete(delete))
        .route("/api/canvases/{id}/comments/{cid}/resolve", post(resolve))
        .route("/api/canvases/{id}/comment-files", post(upload))
        .route("/api/canvases/{id}/comment-files/{fid}", get(file).delete(remove_file))
}
