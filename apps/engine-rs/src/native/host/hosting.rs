//! Hosting a project (`host/hosting.ts`, `host/routes/hosting.ts`, `host/routes/sync.ts`): publish a local project to a
//! host, its invites and members there, making a project hosted (`link`), and the sync's state.

use super::accounts::{AccountError, host_address, host_name};
use crate::native::Engine;
use crate::native::body::{self, Fail, Field, reply};
use axum::Router;
use axum::body::Body;
use axum::extract::{Path, Request, State};
use axum::http::Response;
use axum::routing::{delete, get, post, put};
use serde_json::{Value, json};
use std::sync::Arc;

type Shared = State<Arc<Engine>>;
type Result<T> = std::result::Result<T, AccountError>;

const ID_PATTERN: &str = "^[A-Za-z0-9_-]{1,80}$";

fn id_ok(v: &str) -> bool {
    (1..=80).contains(&v.len()) && v.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn params(named: &[(&str, &str)]) -> std::result::Result<(), Fail> {
    for (name, v) in named {
        if !id_ok(v) {
            return Err(Fail::invalid(format!("params/{name} must match pattern \"{ID_PATTERN}\"")));
        }
    }
    Ok(())
}

fn refused(e: AccountError) -> Response<Body> {
    reply(e.status, &json!({ "code": e.code, "error": e.message }))
}

fn path(project: &str, rest: &str) -> String {
    format!("/api/projects/{}{rest}", urlencode(project))
}

fn urlencode(s: &str) -> String {
    s.bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
                (b as char).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect()
}

impl Engine {
    /// `HostSync.link`: a project hosted at `url` (the host's has the same id); one this engine doesn't know joins.
    pub fn link_project(&self, project: &str, url: &str, name: Option<&str>) -> std::result::Result<(), String> {
        if let Some(s) = self.host_sync() {
            s.unrefuse(project);
        }
        self.set_host(project, Some(url), name)?;
        self.refresh_projects();
        self.library_event();
        if let Some(s) = self.host_sync() {
            s.refresh();
        }
        Ok(())
    }

    fn host_url_of(&self, project: &str) -> Result<String> {
        self.host_of(project)
            .and_then(|h| h.get("url").and_then(Value::as_str).map(str::to_string))
            .ok_or_else(|| AccountError::new(409, "LOCAL", "Local projects have no invites: publish it to a host first"))
    }

    /// Puts a local project on a host as the signed-in account's: the host makes it, this engine's person becomes the
    /// account in every doc, and the sync uploads them.
    pub async fn publish(self: &Arc<Self>, project: &str, typed: &str, team: Option<&str>) -> Result<()> {
        let host = host_address(typed)?;
        let found = self.folders.lock().expect("folders").project(project).cloned();
        let Some(p) = found else {
            return Err(AccountError::new(404, "NOT_FOUND", "No such project"));
        };
        let name = p.get("name").and_then(Value::as_str).unwrap_or("").to_string();
        if let Some(h) = p.get("host").and_then(|h| h["url"].as_str()) {
            return Err(AccountError::new(409, "HOSTED", format!("{name} is on {} already", host_name(h))));
        }
        let accounts = self
            .accounts()
            .cloned()
            .ok_or_else(|| AccountError::new(409, "SIGN_IN", format!("Sign in to {} first", host_name(&host))))?;
        let Some(account) = accounts.account_at(&host) else {
            return Err(AccountError::new(409, "SIGN_IN", format!("Sign in to {} first", host_name(&host))));
        };
        let mut body = json!({ "id": project, "name": name });
        if let Some(t) = team {
            body["team"] = json!(t);
        }
        match accounts.request(&host, "/api/projects", "POST", Some(body), true).await {
            Err(e) if e.code == "TAKEN" => {
                return Err(AccountError::new(
                    409,
                    "TAKEN",
                    format!("{} has a project with this id already", host_name(&host)),
                ));
            }
            Err(e) => return Err(e),
            Ok(_) => {}
        }
        let user = account["userId"].as_str().unwrap_or("").to_string();
        let me = self.clone();
        let (project, host) = (project.to_string(), host.clone());
        tokio::task::spawn_blocking(move || {
            let person = me.person.lock().expect("person").info.id.clone();
            if let Some(doc) = me.project_doc(&project) {
                let canvases: Vec<String> = {
                    let mut live = doc.lock().expect("doc");
                    super::people::map_person(&live.doc, &person, &user);
                    live.changed();
                    let txn = yrs::Transact::transact(&live.doc);
                    yrs::ReadTxn::get_map(&txn, "canvases")
                        .map(|m| yrs::Map::keys(&m, &txn).map(str::to_string).collect())
                        .unwrap_or_default()
                };
                for c in canvases {
                    let _turn = me.canvas_turns.lock().expect("turns");
                    if let Ok(d) = me.open_canvas(&c) {
                        let mut live = d.lock().expect("doc");
                        if super::people::map_person_in_canvas(&live.doc, &person, &user, super::people::ORIGIN_PROJECT) {
                            live.changed();
                        }
                    }
                    drop(_turn);
                    me.last_left(&c);
                }
            }
            me.link_project(&project, &host, None)
        })
        .await
        .map_err(|e| AccountError::new(500, "HOST", e.to_string()))?
        .map_err(|e| AccountError::new(500, "HOST", e))
    }

    /// `Hosting.joinAll`: every project the host has this account in that isn't here yet is linked. The ids it linked.
    pub async fn join_all(self: &Arc<Self>, typed: &str) -> Result<Vec<String>> {
        let host = host_address(typed)?;
        let accounts = self.accounts().cloned().ok_or_else(|| AccountError::new(409, "SIGN_IN", "Sign in first"))?;
        let listed = accounts.request(&host, "/api/projects", "GET", None, true).await?;
        let mut joined = Vec::new();
        for p in listed["projects"].as_array().cloned().unwrap_or_default() {
            let (Some(id), name) = (p["id"].as_str().map(str::to_string), p["name"].as_str().map(str::to_string)) else {
                continue;
            };
            if self.folders.lock().expect("folders").project(&id).is_some() {
                continue;
            }
            let (me, h) = (self.clone(), host.clone());
            let i = id.clone();
            let linked = tokio::task::spawn_blocking(move || me.link_project(&i, &h, name.as_deref())).await;
            if matches!(linked, Ok(Ok(()))) {
                joined.push(id);
            }
        }
        Ok(joined)
    }
}

// --- Routes ---

fn id_field(v: &Value, at: &str) -> std::result::Result<(), Fail> {
    match v.as_str() {
        Some(s) if id_ok(s) => Ok(()),
        Some(_) => Err(Fail::invalid(format!("{at} must match pattern \"{ID_PATTERN}\""))),
        None => Err(Fail::invalid(format!("{at} must be string"))),
    }
}

async fn publish(State(e): Shared, Path(id): Path<String>, req: Request) -> Response<Body> {
    if let Err(f) = params(&[("id", &id)]) {
        return f.reply();
    }
    let (parts, b) = req.into_parts();
    let checked = async {
        let v = body::parse(&parts.headers, b).await?;
        let any = Field::Str {
            min: 0,
            max: usize::MAX,
            nonblank: false,
        };
        let o = body::check_object(
            &v,
            &[
                (
                    "host",
                    Field::Str {
                        min: 1,
                        max: 300,
                        nonblank: false,
                    },
                ),
                ("team", any),
            ],
            &["host"],
        )?;
        if let Some(t) = o.get("team") {
            id_field(t, "body/team")?;
        }
        Ok::<_, Fail>(o)
    };
    let b = match checked.await {
        Ok(b) => b,
        Err(f) => return f.reply(),
    };
    match e.publish(&id, b["host"].as_str().unwrap_or(""), b.get("team").and_then(Value::as_str)).await {
        Ok(()) => reply(200, &json!({ "ok": true })),
        Err(err) => refused(err),
    }
}

async fn host_call(e: &Arc<Engine>, project: &str, route: &str, method: &str, body: Option<Value>) -> Result<Value> {
    let url = e.host_url_of(project)?;
    let accounts = e.accounts().cloned().ok_or_else(|| AccountError::new(409, "SIGN_IN", "Sign in first"))?;
    accounts.request(&url, &path(project, route), method, body, true).await
}

async fn invites(State(e): Shared, Path(id): Path<String>) -> Response<Body> {
    if let Err(f) = params(&[("id", &id)]) {
        return f.reply();
    }
    match host_call(&e, &id, "/invites", "GET", None).await {
        Ok(v) => reply(200, &json!({ "invites": v["invites"] })),
        Err(err) => refused(err),
    }
}

async fn invite(State(e): Shared, Path(id): Path<String>, req: Request) -> Response<Body> {
    if let Err(f) = params(&[("id", &id)]) {
        return f.reply();
    }
    let (parts, b) = req.into_parts();
    let fields = [
        ("role", Field::OneOf(&["editor", "viewer"])),
        ("days", Field::Int { min: 1, max: 30 }),
        ("uses", Field::Int { min: 1, max: 100 }),
    ];
    let b = match body::parse(&parts.headers, b).await.and_then(|v| body::check_object(&v, &fields, &["role"])) {
        Ok(b) => b,
        Err(f) => return f.reply(),
    };
    match host_call(&e, &id, "/invites", "POST", Some(Value::Object(b))).await {
        Ok(v) => reply(201, &v),
        Err(err) => refused(err),
    }
}

async fn revoke(State(e): Shared, Path((id, invite)): Path<(String, String)>) -> Response<Body> {
    if let Err(f) = params(&[("id", &id), ("inviteId", &invite)]) {
        return f.reply();
    }
    match host_call(&e, &id, &format!("/invites/{}", urlencode(&invite)), "DELETE", None).await {
        Ok(_) => {
            let mut r = Response::new(Body::empty());
            *r.status_mut() = axum::http::StatusCode::NO_CONTENT;
            r
        }
        Err(err) => refused(err),
    }
}

async fn members(State(e): Shared, Path(id): Path<String>) -> Response<Body> {
    if let Err(f) = params(&[("id", &id)]) {
        return f.reply();
    }
    match host_call(&e, &id, "/members", "GET", None).await {
        Ok(v) => reply(200, &json!({ "members": v["members"] })),
        Err(err) => refused(err),
    }
}

async fn sync_status(State(e): Shared) -> Response<Body> {
    let s = e.host_sync().map_or_else(|| json!({ "hosts": [], "readOnly": [] }), |s| s.status());
    reply(200, &s)
}

async fn set_host(State(e): Shared, Path(id): Path<String>, req: Request) -> Response<Body> {
    if let Err(f) = params(&[("id", &id)]) {
        return f.reply();
    }
    let (parts, b) = req.into_parts();
    let fields = [
        (
            "host",
            Field::Str {
                min: 1,
                max: 300,
                nonblank: false,
            },
        ),
        (
            "name",
            Field::Str {
                min: 1,
                max: 200,
                nonblank: false,
            },
        ),
    ];
    let b = match body::parse(&parts.headers, b).await.and_then(|v| body::check_object(&v, &fields, &["host"])) {
        Ok(b) => b,
        Err(f) => return f.reply(),
    };
    let host = match host_address(b["host"].as_str().unwrap_or("")) {
        Ok(h) => h,
        Err(err) => return refused(err),
    };
    let name = b.get("name").and_then(Value::as_str).map(str::to_string);
    let me = e.clone();
    let linked = tokio::task::spawn_blocking(move || me.link_project(&id, &host, name.as_deref())).await;
    match linked {
        Ok(Ok(())) => sync_status(State(e)).await,
        Ok(Err(m)) => Fail::new(500, m).reply(),
        Err(m) => Fail::new(500, m.to_string()).reply(),
    }
}

pub fn router() -> Router<Arc<Engine>> {
    Router::new()
        .merge(super::sync::review::router())
        .route("/api/sync", get(sync_status))
        .route("/api/projects/{id}/host", put(set_host))
        .route("/api/projects/{id}/publish", post(publish))
        .route("/api/projects/{id}/host/invites", get(invites).post(invite))
        .route("/api/projects/{id}/host/invites/{invite}", delete(revoke))
        .route("/api/projects/{id}/host/members", get(members))
}
