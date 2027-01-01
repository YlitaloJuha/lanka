//! Settings → Accounts (`host/routes/accounts.ts`) and joining with a link (`/api/join/check`, `/api/join` of
//! `host/routes/hosting.ts`).

use super::accounts::{AccountError, host_address};
use crate::native::Engine;
use crate::native::body::{self, Fail, Field, reply};
use axum::Router;
use axum::body::Body;
use axum::extract::{Path, Request, State};
use axum::http::Response;
use axum::routing::{delete, get, post};
use serde_json::{Value, json};
use std::sync::Arc;

type Shared = State<Arc<Engine>>;

const fn str_of(max: usize) -> Field {
    Field::Str { min: 1, max, nonblank: false }
}
const ID: usize = 80;
const ADDRESS: usize = 300;

fn refused(e: AccountError) -> Response<Body> {
    reply(e.status, &json!({ "code": e.code, "error": e.message }))
}

fn no_content() -> Response<Body> {
    let mut r = Response::new(Body::empty());
    *r.status_mut() = axum::http::StatusCode::NO_CONTENT;
    r
}

/// `idParams`: each named param at most 80 characters.
fn params(named: &[(&str, &str)]) -> Result<(), Fail> {
    for (name, v) in named {
        if v.encode_utf16().count() > ID {
            return Err(Fail::invalid(format!("params/{name} must NOT have more than {ID} characters")));
        }
    }
    Ok(())
}

async fn object(req: Request, fields: &[(&str, Field)], required: &[&str]) -> Result<serde_json::Map<String, Value>, Fail> {
    let (parts, b) = req.into_parts();
    let v = body::parse(&parts.headers, b).await?;
    body::check_object(&v, fields, required)
}

macro_rules! store {
    ($e:expr) => {
        match $e.accounts() {
            Some(a) => a.clone(),
            None => return Fail::new(404, "Route not found").reply(),
        }
    };
}

async fn list(State(e): Shared, req: Request) -> Response<Body> {
    let a = store!(e);
    let check = req.uri().query().is_some_and(|q| q.split('&').any(|p| p == "check=1"));
    reply(200, &json!({ "accounts": a.list(check).await, "keeps": a.keeps() }))
}

async fn sign_in(State(e): Shared, Path(id): Path<String>) -> Response<Body> {
    let a = store!(e);
    if let Err(f) = params(&[("id", &id)]) {
        return f.reply();
    }
    match a.sign_in(&id).await {
        Ok(account) => {
            join_soon(&e, &account);
            reply(200, &account)
        }
        Err(err) => refused(err),
    }
}

async fn device_link(State(e): Shared, Path(id): Path<String>) -> Response<Body> {
    let a = store!(e);
    if let Err(f) = params(&[("id", &id)]) {
        return f.reply();
    }
    match a.device_link(&id).await {
        Ok(made) => reply(201, &made),
        Err(err) => refused(err),
    }
}

async fn team_members(State(e): Shared, Path((id, team)): Path<(String, String)>) -> Response<Body> {
    let a = store!(e);
    if let Err(f) = params(&[("id", &id), ("team", &team)]) {
        return f.reply();
    }
    match a.team_members(&id, &team).await {
        Ok(members) => reply(200, &json!({ "members": members })),
        Err(err) => refused(err),
    }
}

async fn devices(State(e): Shared, Path(id): Path<String>) -> Response<Body> {
    let a = store!(e);
    if let Err(f) = params(&[("id", &id)]) {
        return f.reply();
    }
    match a.devices(&id).await {
        Ok(list) => reply(200, &json!({ "devices": list })),
        Err(err) => refused(err),
    }
}

async fn revoke_device(State(e): Shared, Path((id, device)): Path<(String, String)>) -> Response<Body> {
    let a = store!(e);
    if let Err(f) = params(&[("id", &id), ("device", &device)]) {
        return f.reply();
    }
    match a.revoke_device(&id, &device).await {
        Ok(()) => no_content(),
        Err(err) => refused(err),
    }
}

async fn sign_out(State(e): Shared, Path(id): Path<String>) -> Response<Body> {
    let a = store!(e);
    if let Err(f) = params(&[("id", &id)]) {
        return f.reply();
    }
    match a.sign_out(&id).await {
        Ok(account) => reply(200, &account),
        Err(err) => refused(err),
    }
}

async fn remove(State(e): Shared, Path(id): Path<String>) -> Response<Body> {
    let a = store!(e);
    if let Err(f) = params(&[("id", &id)]) {
        return f.reply();
    }
    match a.remove(&id).await {
        Ok(()) => no_content(),
        Err(err) => refused(err),
    }
}

/// After a sign-in, the account's projects on that host join here, in the background.
fn join_soon(e: &Arc<Engine>, account: &Value) {
    let (e, host) = (e.clone(), account["host"].as_str().unwrap_or("").to_string());
    tokio::spawn(async move {
        if let Err(err) = e.join_all(&host).await {
            eprintln!("Lanka: host sync: joining the projects on {host} failed: {}", err.message);
        }
    });
}

// --- Joining (`Hosting.checkJoin`, `Hosting.join`) ---

#[derive(Debug, PartialEq)]
enum InviteTarget {
    New,
    Here,
    Rejoin,
}

fn invite_target(e: &Engine, id: &str, host: &str) -> Result<InviteTarget, AccountError> {
    let folders = e.folders.lock().expect("folders");
    let Some(p) = folders.project(id) else { return Ok(InviteTarget::New) };
    if let Some(h) = p.get("host") {
        if h["url"] == host && h["projectId"] == id {
            return Ok(InviteTarget::Here);
        }
    } else if p.get("detached").is_some_and(|d| d["host"] == host) {
        return Ok(InviteTarget::Rejoin);
    }
    Err(AccountError::new(409, "TAKEN", "A local project here has the same id"))
}

async fn join_check(State(e): Shared, req: Request) -> Response<Body> {
    let a = store!(e);
    let b = match object(req, &[("host", str_of(ADDRESS)), ("token", str_of(200))], &["host", "token"]).await {
        Ok(b) => b,
        Err(f) => return f.reply(),
    };
    let run = async {
        let host = host_address(b["host"].as_str().unwrap_or(""))?;
        let found = a.request(&host, "/api/join/check", "POST", Some(json!({ "token": b["token"] })), false).await?;
        let mine = a
            .list(false)
            .await
            .into_iter()
            .find(|x| x["host"] == host.as_str() && (x["state"] == "signed-in" || x["key"] == true));
        let account = mine.as_ref().map(|m| json!({ "id": m["id"], "name": m["name"] }));
        let mut v = json!({ "host": host, "kind": found["kind"] });
        match found["kind"].as_str() {
            Some("device") => {
                if found["enroll"] == true {
                    v["enroll"] = json!(true);
                    v["reset"] = json!(found["reset"] == true);
                }
                if found["personal"] == true {
                    v["personal"] = json!(true);
                    v["team"] = found["team"].clone();
                    if let Some(id) = found["project"]["id"].as_str() {
                        invite_target(&e, id, &host)?;
                        v["project"] = found["project"].clone();
                        v["role"] = found["role"].clone();
                    }
                }
                v["name"] = found["account"]["name"].as_str().map_or(json!(""), |n| json!(n));
            }
            Some("team") => {
                v["team"] = found["team"].clone();
            }
            _ => {
                v["kind"] = json!("project");
                if found.get("team").is_some_and(|t| !t.is_null()) {
                    v["team"] = found["team"].clone();
                }
                let id = found["project"]["id"].as_str().unwrap_or("").to_string();
                v["project"] = json!({ "id": id, "name": found["project"]["name"] });
                v["role"] = found["role"].clone();
                if let Some(acc) = account {
                    v["account"] = acc;
                }
                let here = invite_target(&e, &id, &host)? == InviteTarget::Here;
                v["here"] = json!(here);
                return Ok(v);
            }
        }
        if let Some(acc) = account {
            v["account"] = acc;
        }
        v["here"] = json!(false);
        Ok::<Value, AccountError>(v)
    };
    match run.await {
        Ok(v) => reply(200, &v),
        Err(err) => refused(err),
    }
}

async fn join(State(e): Shared, req: Request) -> Response<Body> {
    let a = store!(e);
    let fields = [
        ("host", str_of(ADDRESS)),
        ("token", str_of(200)),
        ("password", str_of(64)),
        ("newPassword", str_of(256)),
        ("name", str_of(200)),
    ];
    let b = match object(req, &fields, &["host", "token", "password"]).await {
        Ok(b) => b,
        Err(f) => return f.reply(),
    };
    let field = |key: &str| b.get(key).and_then(Value::as_str);
    let (Some(address), Some(token), Some(password)) = (field("host"), field("token"), field("password")) else {
        return Fail::invalid("Missing required join fields".to_string()).reply();
    };
    let host = match host_address(address) {
        Ok(h) => h,
        Err(err) => return refused(err),
    };
    let result = if let Some(new_password) = field("newPassword") {
        a.enroll(&host, token, password, new_password).await
    } else {
        a.join(&host, token, password, field("name")).await
    };
    let got = match result {
        Ok(g) => g,
        Err(err) => return refused(err),
    };
    let Some(project) = got.project.clone() else {
        if let Err(err) = e.join_all(&host).await {
            return refused(err);
        }
        let v = match &got.team {
            Some(t) => json!({ "name": t["name"], "team": t["name"] }),
            None => json!({ "name": got.account["name"] }),
        };
        return reply(200, &v);
    };
    let id = project["id"].as_str().unwrap_or("").to_string();
    let pname = project["name"].as_str().unwrap_or("").to_string();
    let target = match invite_target(&e, &id, &host) {
        Ok(t) => t,
        Err(err) => return refused(err),
    };
    if target != InviteTarget::Here {
        let (me, i, n, h) = (e.clone(), id.clone(), pname.clone(), host.clone());
        match tokio::task::spawn_blocking(move || {
            if target == InviteTarget::Rejoin {
                me.require_rejoin_review(&i)?;
            }
            me.link_project(&i, &h, Some(&n))
        })
        .await
        {
            Ok(Ok(())) => {}
            Ok(Err(m)) => return Fail::new(500, m).reply(),
            Err(m) => return Fail::new(500, m.to_string()).reply(),
        }
    }
    let mut v = json!({ "projectId": id, "name": pname });
    if let Some(r) = got.role {
        v["role"] = r;
    }
    reply(200, &v)
}

async fn password_login(State(e): Shared, req: Request) -> Response<Body> {
    let a = store!(e);
    let b = match object(
        req,
        &[("host", str_of(ADDRESS)), ("email", str_of(254)), ("password", str_of(256))],
        &["host", "email", "password"],
    )
    .await
    {
        Ok(b) => b,
        Err(f) => return f.reply(),
    };
    let host = match host_address(b["host"].as_str().unwrap_or_default()) {
        Ok(host) => host,
        Err(err) => return refused(err),
    };
    match a
        .password_login(&host, b["email"].as_str().unwrap_or_default(), b["password"].as_str().unwrap_or_default())
        .await
    {
        Ok(account) => {
            join_soon(&e, &account);
            reply(200, &account)
        }
        Err(err) => refused(err),
    }
}

pub fn router() -> Router<Arc<Engine>> {
    Router::new()
        .route("/api/ssh", get(super::ssh::endpoint).post(super::ssh::endpoint))
        .route("/api/accounts", get(list))
        .route("/api/accounts/password", post(password_login))
        .route("/api/accounts/{id}", delete(remove))
        .route("/api/accounts/{id}/sign-in", post(sign_in))
        .route("/api/accounts/{id}/sign-out", post(sign_out))
        .route("/api/accounts/{id}/device-link", post(device_link))
        .route("/api/accounts/{id}/teams/{team}/members", get(team_members))
        .route("/api/accounts/{id}/devices", get(devices))
        .route("/api/accounts/{id}/devices/{device}", delete(revoke_device))
        .route("/api/join/check", post(join_check))
        .route("/api/join", post(join))
        .merge(super::hosting::router())
        .merge(super::backups::router())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::native::testing::open;

    #[tokio::test]
    async fn only_a_detached_copy_from_the_inviting_host_can_rejoin() {
        let dir = tempfile::tempdir().unwrap();
        let e = open(dir.path());
        let project = e.create_project("Local");
        let host = "https://team.example";
        assert!(invite_target(&e, &project, host).is_err());
        assert_eq!(invite_target(&e, "fresh", host), Ok(InviteTarget::New));
        e.set_host(&project, Some(host), None).unwrap();
        assert_eq!(invite_target(&e, &project, host), Ok(InviteTarget::Here));
        assert!(invite_target(&e, &project, "https://other.example").is_err());
        e.detach(&project, host, "removed");
        assert_eq!(invite_target(&e, &project, host), Ok(InviteTarget::Rejoin));
        assert!(invite_target(&e, &project, "https://other.example").is_err());
        e.set_host(&project, Some(host), None).unwrap();
        assert!(e.project_read_only(&project));
        e.set_host_role(&project, "editor", Some("Harbor"), Some("team-1"));
        assert_eq!(e.hosted_info(&project).unwrap().1["teamId"], "team-1");
        assert!(!e.project_read_only(&project));
    }
}
