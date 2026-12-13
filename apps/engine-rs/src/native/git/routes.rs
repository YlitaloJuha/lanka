//! The Git board's routes (`git/routes/repo.ts`): the board, linking, Settings → Git, write-back, chips and "Mentioned in",
//! git files. Bodies and queries are checked as Fastify's ajv does for these schemas. Tokens come in
//! and never go out.

#![allow(clippy::result_large_err)]

use super::board::{RepoError, cant_read};
use super::gitcore as core;
use super::hosts::{HostError, REGISTERED_KINDS};
use crate::native::Engine;
use crate::native::body::{self, Fail, Field, reply};
use crate::native::tracking::routes::{base_of, query_pairs};
use axum::Router;
use axum::body::Body;
use axum::extract::{Path, RawQuery, Request, State};
use axum::http::{HeaderMap, Response};
use axum::routing::{get, patch, post, put};
use rusqlite::params;
use serde_json::{Map, Value, json};
use std::sync::Arc;

type Shared = State<Arc<Engine>>;

const MAX_KEYS: usize = 40;
const MAX_FILES: usize = 20;
const MAX_FILE: usize = 300;

fn err(status: u16, m: impl Into<String>) -> Response<Body> {
    reply(status, &json!({ "error": m.into() }))
}

fn no_content() -> Response<Body> {
    let mut r = Response::new(Body::empty());
    *r.status_mut() = axum::http::StatusCode::NO_CONTENT;
    r
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> T {
    tokio::task::spawn_blocking(f).await.expect("a blocking task")
}

fn token_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-')
}

fn host_token_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-')
}

fn get_q<'a>(pairs: &'a [(String, String)], k: &str) -> Option<&'a str> {
    pairs.iter().find(|(x, _)| x == k).map(|(_, v)| v.as_str())
}

/// One query property: a string `min..=max` characters long.
fn q_str(pairs: &[(String, String)], name: &str, min: usize, max: usize, required: bool) -> Result<Option<String>, Response<Body>> {
    let Some(v) = get_q(pairs, name) else {
        return if required {
            Err(Fail::invalid(format!("querystring must have required property '{name}'")).reply())
        } else {
            Ok(None)
        };
    };
    let n = v.encode_utf16().count();
    if n > max {
        return Err(Fail::invalid(format!("querystring/{name} must NOT have more than {max} characters")).reply());
    }
    if n < min {
        return Err(Fail::invalid(format!("querystring/{name} must NOT have fewer than {min} characters")).reply());
    }
    Ok(Some(v.to_string()))
}

/// `decodeURIComponent`.
fn uri_decode(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let v = u8::from_str_radix(s.get(i + 1..i + 3)?, 16).ok()?;
            out.push(v);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

fn str_of<'a>(m: &'a Map<String, Value>, k: &str) -> Option<&'a str> {
    m.get(k).and_then(Value::as_str)
}

async fn json_body(req: Request, fields: &[(&str, Field)], required: &[&str]) -> Result<Map<String, Value>, Response<Body>> {
    let (parts, b) = req.into_parts();
    body::parse(&parts.headers, b)
        .await
        .and_then(|v| body::check_object(&v, fields, required))
        .map_err(|f| f.reply())
}

fn missing() -> Response<Body> {
    err(404, "No such project")
}

fn board(e: &Engine, id: &str) -> Response<Body> {
    reply(200, &e.git_board(id, true, true))
}

fn link_fields() -> Vec<(&'static str, Field)> {
    vec![
        (
            "host",
            Field::Str {
                min: 1,
                max: 80,
                nonblank: false,
            },
        ),
        ("kind", Field::OneOf(&REGISTERED_KINDS)),
        (
            "webBase",
            Field::Str {
                min: 1,
                max: 300,
                nonblank: false,
            },
        ),
        (
            "repo",
            Field::Str {
                min: 1,
                max: 400,
                nonblank: false,
            },
        ),
        (
            "token",
            Field::Pattern {
                min: 0,
                max: 300,
                ok: token_char,
                source: "^[A-Za-z0-9_.-]*$",
            },
        ),
        ("hostToken", Field::Bool),
        ("preset", Field::OneOf(&["activity", "commits"])),
    ]
}

/// A token the host's provider accepts (GitHub: fine-grained only), or none.
fn check_token(kind: &str, token: Option<&str>) -> Result<Option<String>, Response<Body>> {
    let t = token.map(crate::native::text::js_trim).filter(|t| !t.is_empty());
    let Some(t) = t else { return Ok(None) };
    match super::github::check_token(kind, t) {
        Some(why) => Err(err(400, why)),
        None => Ok(Some(t.to_string())),
    }
}

// --- The board and linking ---

async fn get_repo(State(e): Shared, Path(id): Path<String>) -> Response<Body> {
    blocking(move || if e.project_exists(&id) { board(&e, &id) } else { missing() }).await
}

async fn put_repo(State(e): Shared, Path(id): Path<String>, req: Request) -> Response<Body> {
    let v = match json_body(req, &link_fields(), &["repo"]).await {
        Ok(v) => v,
        Err(r) => return r,
    };
    if !e.project_exists(&id) {
        return missing();
    }
    let by = e.person_id();
    let (host_id, made) = match (str_of(&v, "host"), str_of(&v, "kind"), str_of(&v, "webBase")) {
        (Some(id), _, _) => (id.to_string(), false),
        (None, Some(kind), Some(web)) => match e.git_host_ensure(kind, web, &by) {
            Ok((h, made)) => (h.id, made),
            Err(x) => return host_err(x),
        },
        _ => return err(400, "Pick a host: one used before, or its kind and address."),
    };
    let res = link_on(&e, &id, &v, &host_id, &by).await;
    if made && !res.status().is_success() {
        let _ = e.git_host_remove(&host_id);
    }
    res
}

async fn link_on(e: &Arc<Engine>, id: &str, v: &Map<String, Value>, host_id: &str, by: &str) -> Response<Body> {
    let (e, id) = (e.clone(), id.to_string());
    let Some(host) = e.git_host_for(Some(host_id)) else {
        return err(400, "No such Git host");
    };
    if !host.provider {
        return err(400, cant_read(&host.kind));
    }
    let path = match super::github::parse_repo(&host.kind, str_of(v, "repo").unwrap_or(""), &host.web_base) {
        Ok(p) => p,
        Err(m) => return err(400, m),
    };
    let via_host = v.get("hostToken").and_then(Value::as_bool).unwrap_or(false);
    let token = if via_host {
        None
    } else {
        match check_token(&host.kind, str_of(v, "token")) {
            Ok(t) => t,
            Err(r) => return r,
        }
    };
    let preset = str_of(v, "preset").unwrap_or("activity");
    match e.git_link(&id, &path, token.as_deref(), preset, by, host.host_id.as_deref(), via_host).await {
        Ok(()) => blocking(move || board(&e, &id)).await,
        Err(RepoError(m, s)) => err(s, m),
    }
}

async fn patch_repo(State(e): Shared, Path(id): Path<String>, req: Request) -> Response<Body> {
    let fields: Vec<(&str, Field)> = link_fields()
        .into_iter()
        .filter(|(k, _)| matches!(*k, "token" | "hostToken" | "preset"))
        .collect();
    let v = match json_body(req, &fields, &[]).await {
        Ok(v) => v,
        Err(r) => return r,
    };
    if !e.project_exists(&id) {
        return missing();
    }
    let Some(was) = e.git_linked(&id) else {
        return err(404, "No repository linked");
    };
    let Some(host) = e.git_host_for(was.host_id.as_deref()) else {
        return err(400, "This Git host is gone. Link the repository again.");
    };
    if !host.provider {
        return err(400, cant_read(&host.kind));
    }
    let sent = str_of(&v, "token");
    let via_host = v.get("hostToken").and_then(Value::as_bool).unwrap_or(sent.is_none() && was.host_token);
    let token = if !via_host && sent.is_some() {
        match check_token(&host.kind, sent) {
            Ok(t) => t,
            Err(r) => return r,
        }
    } else {
        None
    };
    if !via_host && sent.is_none() && was.auth == "token" {
        return err(400, "Paste the new token");
    }
    let by = e.person_id();
    let preset = str_of(&v, "preset").unwrap_or(&was.preset).to_string();
    match e
        .git_link(&id, &was.repo, token.as_deref(), &preset, &by, was.host_id.as_deref(), via_host)
        .await
    {
        Ok(()) => blocking(move || board(&e, &id)).await,
        Err(RepoError(m, s)) => err(s, m),
    }
}

async fn delete_repo(State(e): Shared, Path(id): Path<String>) -> Response<Body> {
    blocking(move || {
        if !e.project_exists(&id) {
            return missing();
        }
        if !e.git_unlink(&id) {
            return err(404, "No repository linked");
        }
        no_content()
    })
    .await
}

async fn refresh_repo(State(e): Shared, Path(id): Path<String>) -> Response<Body> {
    if !e.project_exists(&id) {
        return missing();
    }
    e.git_refresh(&id).await;
    blocking(move || board(&e, &id)).await
}

async fn put_write(State(e): Shared, Path(id): Path<String>, req: Request) -> Response<Body> {
    let fields = [(
        "token",
        Field::Pattern {
            min: 1,
            max: 300,
            ok: token_char,
            source: "^[A-Za-z0-9_.-]*$",
        },
    )];
    let v = match json_body(req, &fields, &["token"]).await {
        Ok(v) => v,
        Err(r) => return r,
    };
    if !e.project_exists(&id) {
        return missing();
    }
    if e.git_linked(&id).is_none() {
        return err(404, "No repository linked");
    }
    let by = e.person_id();
    match e
        .git_set_write_token(&id, crate::native::text::js_trim(str_of(&v, "token").unwrap_or("")), &by)
        .await
    {
        Ok(()) => blocking(move || board(&e, &id)).await,
        Err(RepoError(m, s)) => err(s, m),
    }
}

async fn delete_write(State(e): Shared, Path(id): Path<String>) -> Response<Body> {
    blocking(move || {
        if !e.project_exists(&id) {
            return missing();
        }
        if !e.git_clear_write_token(&id) {
            return err(404, "No write token");
        }
        no_content()
    })
    .await
}

// --- An item's issue and branch ---

fn item_fields(extra: Vec<(&'static str, Field)>) -> Vec<(&'static str, Field)> {
    let mut f = vec![
        (
            "node",
            Field::Str {
                min: 1,
                max: 80,
                nonblank: false,
            },
        ),
        (
            "shape",
            Field::Str {
                min: 3,
                max: 90,
                nonblank: false,
            },
        ),
    ];
    f.extend(extra);
    f
}

async fn item_draft(State(e): Shared, Path(id): Path<String>, RawQuery(raw): RawQuery, headers: HeaderMap) -> Response<Body> {
    let q = query_pairs(raw.as_deref());
    let (node, shape) = match (q_str(&q, "node", 1, 80, true), q_str(&q, "shape", 3, 90, false)) {
        (Ok(n), Ok(s)) => (n.unwrap_or_default(), s.unwrap_or_default()),
        (Err(r), _) | (_, Err(r)) => return r,
    };
    let base = base_of(&e, &headers);
    blocking(move || match e.git_draft(&id, &node, &shape, &base) {
        Ok(v) => reply(200, &v),
        Err(super::write::WriteError(m, s)) => err(s, m),
    })
    .await
}

async fn item_issue(State(e): Shared, Path(id): Path<String>, headers: HeaderMap, req: Request) -> Response<Body> {
    let fields = item_fields(vec![
        (
            "title",
            Field::Str {
                min: 1,
                max: 256,
                nonblank: false,
            },
        ),
        (
            "body",
            Field::Str {
                min: 0,
                max: 8000,
                nonblank: false,
            },
        ),
    ]);
    let v = match json_body(req, &fields, &["node"]).await {
        Ok(v) => v,
        Err(r) => return r,
    };
    let base = base_of(&e, &headers);
    match e
        .git_item_issue(
            &id,
            str_of(&v, "node").unwrap_or(""),
            str_of(&v, "shape").unwrap_or(""),
            str_of(&v, "title"),
            str_of(&v, "body"),
            &base,
            None,
        )
        .await
    {
        Ok(v) => reply(200, &v),
        Err(super::write::WriteError(m, s)) => err(s, m),
    }
}

async fn item_branch(State(e): Shared, Path(id): Path<String>, headers: HeaderMap, req: Request) -> Response<Body> {
    let fields = item_fields(vec![(
        "name",
        Field::Str {
            min: 1,
            max: 100,
            nonblank: false,
        },
    )]);
    let v = match json_body(req, &fields, &["node"]).await {
        Ok(v) => v,
        Err(r) => return r,
    };
    let base = base_of(&e, &headers);
    match e
        .git_item_branch(
            &id,
            str_of(&v, "node").unwrap_or(""),
            str_of(&v, "shape").unwrap_or(""),
            str_of(&v, "name").filter(|n| !n.is_empty()),
            &base,
            None,
        )
        .await
    {
        Ok(v) => reply(200, &v),
        Err(super::write::WriteError(m, s)) => err(s, m),
    }
}

async fn item_implement(State(e): Shared, Path(id): Path<String>, headers: HeaderMap, req: Request) -> Response<Body> {
    let fields = item_fields(vec![(
        "words",
        Field::Str {
            min: 0,
            max: 8000,
            nonblank: false,
        },
    )]);
    let v = match json_body(req, &fields, &["node"]).await {
        Ok(v) => v,
        Err(r) => return r,
    };
    let base = base_of(&e, &headers);
    blocking(move || {
        match e.git_implement(
            &id,
            str_of(&v, "node").unwrap_or(""),
            str_of(&v, "shape").unwrap_or(""),
            str_of(&v, "words"),
            &base,
        ) {
            Ok(v) => reply(200, &v),
            Err(super::write::WriteError(m, s)) => err(s, m),
        }
    })
    .await
}

// --- Chips and "Mentioned in" ---

async fn refs(State(e): Shared, Path(id): Path<String>, RawQuery(raw): RawQuery) -> Response<Body> {
    let q = query_pairs(raw.as_deref());
    let keys = match q_str(&q, "keys", 1, 6000, true) {
        Ok(k) => k.unwrap_or_default(),
        Err(r) => return r,
    };
    if !e.project_exists(&id) {
        return missing();
    }
    let mut list: Vec<String> = vec![];
    for k in keys.split(',') {
        let k = crate::native::text::js_trim(k);
        let k = uri_decode(k).unwrap_or_else(|| k.to_string());
        if !k.is_empty() && !list.contains(&k) {
            list.push(k);
        }
    }
    list.truncate(MAX_KEYS);
    reply(200, &json!({ "refs": e.git_refs(&id, &list).await }))
}

async fn mentions(State(e): Shared, Path(id): Path<String>, RawQuery(raw): RawQuery) -> Response<Body> {
    let q = query_pairs(raw.as_deref());
    let key = match q_str(&q, "key", 3, 220, true) {
        Ok(k) => k.unwrap_or_default(),
        Err(r) => return r,
    };
    blocking(move || {
        if !e.project_exists(&id) {
            return missing();
        }
        reply(200, &json!({ "notes": e.git_mentions(&id, &key) }))
    })
    .await
}

impl Engine {
    /// Notes on this project's canvases linking to one board item: the index narrows by the link's words, the parser checks each note.
    pub fn git_mentions(&self, project_id: &str, key: &str) -> Vec<Value> {
        let (Some((spec, _, _)), Some(r)) = (self.git_link_spec(project_id), core::parse_ref_key(key)) else {
            return vec![];
        };
        let short = if r.kind == "commit" {
            core::Ref {
                id: r.id.chars().take(7).collect(),
                ..r.clone()
            }
        } else {
            r.clone()
        };
        let phrase = core::ref_url(&spec, &short.kind, &short.id).replace("https://", "").replace("http://", "");
        let clean = phrase.replace('"', " ");
        let clean = crate::native::text::js_trim(&clean);
        if clean.is_empty() {
            return vec![];
        }
        let ids: Vec<String> = {
            let db = self.db.lock().expect("db");
            let mut st = db.prepare("SELECT canvas_id FROM search_canvas").expect("a query");
            st.query_map([], |x| x.get(0)).expect("rows").flatten().collect()
        };
        let ids: Vec<String> = ids.into_iter().filter(|c| self.placement(c) == project_id).collect();
        if ids.is_empty() {
            return vec![];
        }
        let query = format!("body : \"{clean}\"{}", if r.kind == "commit" { "*" } else { "" });
        let rows: Vec<(String, String, String, String, String)> = {
            let db = self.db.lock().expect("db");
            let mut st = db
                .prepare(
                    "SELECT f.canvas_id, f.node_id, f.title, f.body, c.title FROM search_fts f JOIN search_canvas c ON c.canvas_id = f.canvas_id
                     WHERE search_fts MATCH ?1 AND f.canvas_id IN (SELECT value FROM json_each(?2)) AND f.node_id != '' LIMIT ?3",
                )
                .expect("a query");
            st.query_map(params![query, json!(ids).to_string(), 200], |x| {
                Ok((x.get(0)?, x.get(1)?, x.get(2)?, x.get(3)?, x.get(4)?))
            })
            .map(|m| m.flatten().collect())
            .unwrap_or_default()
        };
        rows.into_iter()
            .filter(|(_, _, _, body, _)| core::find_refs(body, &spec).iter().any(|x| core::same_ref(x, &r)))
            .take(20)
            .map(|(c, n, t, _, ct)| json!({ "canvasId": c, "canvasTitle": ct, "nodeId": n, "title": t }))
            .collect()
    }
}

async fn canvas_code(State(e): Shared, Path(id): Path<String>) -> Response<Body> {
    blocking(move || reply(200, &e.git_code_canvas(&id))).await
}

// --- Git files ---

fn project_of_canvas(e: &Engine, canvas: &str) -> Option<String> {
    let p = e.placement(canvas);
    e.project_exists(&p).then_some(p)
}

fn only_members() -> Response<Body> {
    err(403, "Only project members see its repository")
}

fn files_project(e: &Engine, canvas: &str) -> Option<String> {
    project_of_canvas(e, canvas)
}

async fn files(State(e): Shared, Path(id): Path<String>, RawQuery(raw): RawQuery) -> Response<Body> {
    let q = query_pairs(raw.as_deref());
    let want = match q_str(&q, "q", 0, MAX_FILE, false) {
        Ok(w) => w.unwrap_or_default(),
        Err(r) => return r,
    };
    let Some(project) = files_project(&e, &id) else { return only_members() };
    reply(200, &e.git_file_paths(&project, &want).await)
}

async fn files_info(State(e): Shared, Path(id): Path<String>, RawQuery(raw): RawQuery) -> Response<Body> {
    let q = query_pairs(raw.as_deref());
    let paths = match q_str(&q, "paths", 1, MAX_FILES * (MAX_FILE * 3 + 1), true) {
        Ok(p) => p.unwrap_or_default(),
        Err(r) => return r,
    };
    let Some(project) = files_project(&e, &id) else { return only_members() };
    let mut list: Vec<String> = vec![];
    for p in paths.split(',') {
        let Some(d) = uri_decode(p) else { continue };
        if let Some(f) = crate::native::canvas::format::track_file(&json!(d))
            && !list.contains(&f)
        {
            list.push(f);
        }
    }
    list.truncate(MAX_FILES);
    reply(200, &e.git_file_info(&project, &list).await)
}

// --- Hosts ---

fn host_err(HostError(m, s): HostError) -> Response<Body> {
    err(s, m)
}

async fn host_choices(State(e): Shared) -> Response<Body> {
    blocking(move || reply(200, &json!({ "hosts": e.git_host_choices() }))).await
}

async fn admin(State(e): Shared) -> Response<Body> {
    blocking(move || reply(200, &json!({ "repos": e.git_admin_rows(), "hosts": e.git_admin_hosts() }))).await
}

fn host_fields() -> Vec<(&'static str, Field)> {
    vec![
        (
            "name",
            Field::Str {
                min: 1,
                max: 120,
                nonblank: false,
            },
        ),
        (
            "apiBase",
            Field::Str {
                min: 0,
                max: 300,
                nonblank: false,
            },
        ),
        (
            "token",
            Field::Pattern {
                min: 0,
                max: 400,
                ok: host_token_char,
                source: "^[A-Za-z0-9_.-]*$",
            },
        ),
    ]
}

async fn add_host(State(e): Shared, req: Request) -> Response<Body> {
    let mut fields = vec![
        ("kind", Field::OneOf(&REGISTERED_KINDS)),
        (
            "webBase",
            Field::Str {
                min: 1,
                max: 300,
                nonblank: false,
            },
        ),
    ];
    fields.extend(host_fields());
    let v = match json_body(req, &fields, &["kind", "webBase"]).await {
        Ok(v) => v,
        Err(r) => return r,
    };
    blocking(move || {
        let by = e.person_id();
        match e.git_host_add(
            str_of(&v, "kind").unwrap_or(""),
            str_of(&v, "name").unwrap_or(""),
            str_of(&v, "webBase").unwrap_or(""),
            str_of(&v, "apiBase"),
            str_of(&v, "token"),
            &by,
        ) {
            Ok(_) => reply(201, &json!({ "hosts": e.git_admin_hosts() })),
            Err(x) => host_err(x),
        }
    })
    .await
}

async fn patch_host(State(e): Shared, Path(id): Path<String>, req: Request) -> Response<Body> {
    let v = match json_body(req, &host_fields(), &[]).await {
        Ok(v) => v,
        Err(r) => return r,
    };
    let out = {
        let e = e.clone();
        blocking(
            move || match e.git_host_update(&id, str_of(&v, "name"), str_of(&v, "apiBase"), str_of(&v, "token")) {
                Ok((row, changed)) => Ok((row.id, changed, e.git_admin_hosts())),
                Err(x) => Err(host_err(x)),
            },
        )
        .await
    };
    match out {
        Ok((row, changed, hosts)) => {
            if changed.iter().any(|c| c.starts_with("token")) {
                tokio::spawn(async move { e.git_retry_host(&row).await });
            }
            reply(200, &json!({ "hosts": hosts }))
        }
        Err(r) => r,
    }
}

async fn remove_host(State(e): Shared, Path(id): Path<String>) -> Response<Body> {
    blocking(move || match e.git_host_remove(&id) {
        Ok(()) => no_content(),
        Err(x) => host_err(x),
    })
    .await
}

async fn check_host(State(e): Shared, Path(id): Path<String>) -> Response<Body> {
    match e.git_host_check(&id).await {
        Some(v) => reply(200, &v),
        None => err(404, "No such Git host"),
    }
}

pub fn routes(r: Router<Arc<Engine>>) -> Router<Arc<Engine>> {
    r.route("/api/projects/{id}/repo", get(get_repo).put(put_repo).patch(patch_repo).delete(delete_repo))
        .route("/api/projects/{id}/repo/refresh", post(refresh_repo))
        .route("/api/projects/{id}/repo/write", put(put_write).delete(delete_write))
        .route("/api/projects/{id}/repo/refs", get(refs))
        .route("/api/projects/{id}/repo/mentions", get(mentions))
        .route("/api/canvases/{id}/git", get(item_draft))
        .route("/api/canvases/{id}/implement", post(item_implement))
        .route("/api/canvases/{id}/git/issue", post(item_issue))
        .route("/api/canvases/{id}/git/branch", post(item_branch))
        .route("/api/canvases/{id}/code", get(canvas_code))
        .route("/api/canvases/{id}/git/files", get(files))
        .route("/api/canvases/{id}/git/files/info", get(files_info))
        .route("/api/git/hosts", get(host_choices).post(add_host))
        .route("/api/git/hosts/{id}", patch(patch_host).delete(remove_host))
        .route("/api/git/hosts/{id}/check", post(check_host))
        .route("/api/git", get(admin))
}
