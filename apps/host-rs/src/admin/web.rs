//! Optional dashboard on the host's public origin. Only the local admin socket can issue a link.
//! The operator credential is independent of every account and device on this host.
use super::{AdminService, page};
use crate::Host;
use crate::access::routes::escape;
use crate::base::{b64url, random_bytes};
use axum::extract::{DefaultBodyLimit, Request, State};
use axum::http::{HeaderMap, Method, StatusCode, header};
use axum::middleware::{Next, from_fn, from_fn_with_state};
use axum::response::{Html, IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde_json::{Value, json};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use subtle::ConstantTimeEq;

const LINK: Duration = Duration::from_secs(600);
const IDLE: Duration = Duration::from_secs(1800);
const LIFETIME: Duration = Duration::from_secs(8 * 3600);

enum Access {
    SignedOut,
    Link { token: String, created: Instant },
    Session { secret: String, created: Instant, seen: Instant },
}

pub struct WebAdmin {
    origin: String,
    access: Mutex<Access>,
    turn: tokio::sync::Mutex<()>,
}

impl WebAdmin {
    pub(crate) fn new(origin: &str) -> Self {
        Self {
            origin: origin.into(),
            access: Mutex::new(Access::SignedOut),
            turn: tokio::sync::Mutex::new(()),
        }
    }

    pub(super) fn issue_link(&self) -> String {
        let token = b64url(&random_bytes::<32>());
        let link = format!("{}/admin/#t={token}", self.origin);
        *self.access.lock().unwrap() = Access::Link {
            token,
            created: Instant::now(),
        };
        link
    }

    fn redeem(&self, given: &str, now: Instant) -> Option<String> {
        let mut slot = self.access.lock().unwrap();
        let Access::Link { token, created } = &*slot else { return None };
        if now.duration_since(*created) >= LINK || !bool::from(token.as_bytes().ct_eq(given.as_bytes())) {
            return None;
        }
        let secret = b64url(&random_bytes::<32>());
        *slot = Access::Session {
            secret: secret.clone(),
            created: now,
            seen: now,
        };
        Some(secret)
    }

    fn authorize(&self, given: &[u8], now: Instant, logout: bool) -> Option<Duration> {
        let mut slot = self.access.lock().unwrap();
        let Access::Session { secret, created, seen } = &mut *slot else { return None };
        let left = LIFETIME.saturating_sub(now.duration_since(*created));
        if left.is_zero() || now.duration_since(*seen) >= IDLE {
            *slot = Access::SignedOut;
            return None;
        }
        if !bool::from(secret.as_bytes().ct_eq(given)) {
            return None;
        }
        if logout {
            *slot = Access::SignedOut;
        } else {
            *seen = now;
        }
        Some(left.min(IDLE))
    }
}

fn web(host: &Host) -> &WebAdmin {
    host.web_admin.get().expect("routes only mounted with web admin enabled")
}

pub(crate) fn routes(host: Arc<Host>) -> Router<Arc<Host>> {
    Router::new()
        .route("/admin/api/context", get(context))
        .route("/admin/api/call", post(call).layer(DefaultBodyLimit::max(128 * 1024)))
        .route("/admin/api/sign-out", post(|| async { Json(json!({"ok":true})) }))
        .route_layer(from_fn_with_state(host.clone(), require_session))
        .route("/admin/api/sign-in", post(sign_in))
        .route("/admin", get(index))
        .route("/admin/", get(index))
        .route("/admin/admin.js", get(|| async { page::file("text/javascript; charset=utf-8", page::SCRIPT) }))
        .route("/admin/admin.css", get(|| async { page::file("text/css; charset=utf-8", page::STYLE) }))
        .route("/", get(welcome))
        .route("/api/access-requests", post(request_access).layer(DefaultBodyLimit::max(8 * 1024)))
        .route(
            "/request.js",
            get(|| async { page::file("text/javascript; charset=utf-8", include_str!("request.js")) }),
        )
        .route(
            "/welcome.css",
            get(|| async { page::file("text/css; charset=utf-8", include_str!("welcome.css")) }),
        )
        .layer(DefaultBodyLimit::max(32 * 1024))
        .layer(from_fn_with_state(host, check_origin))
        .layer(from_fn(page::headers))
}

async fn index() -> Html<String> {
    Html(page::INDEX.replace("\"/admin.", "\"/admin/admin."))
}

async fn welcome(State(host): State<Arc<Host>>) -> Result<Html<String>, crate::access::AccessError> {
    let site = crate::brand::profile(&host)?;
    let icon = if site.logo.is_empty() {
        String::new()
    } else {
        format!(r#"<img class="logo" width="70" height="70" alt="" src="{}">"#, escape(&site.logo))
    };
    let form = if site.requests {
        include_str!("request.html")
    } else {
        "<aside>This server is invite only. Ask your administrator for a personal invitation.</aside>"
    };
    Ok(Html(
        include_str!("welcome.html")
            .replace("{{logo}}", &icon)
            .replace("{{access}}", form)
            .replace("{{download}}", &escape(host.download_url()))
            .replace("{{title}}", &escape(&site.title)),
    ))
}

async fn request_access(State(host): State<Arc<Host>>, req: Request) -> crate::access::http::Answer {
    if !crate::brand::profile(&host)?.requests {
        return Err(crate::access::AccessError::status("This server is invite only.", 403));
    }
    crate::access::requests::submit(State(host), req).await
}

async fn check_origin(State(host): State<Arc<Host>>, req: Request, next: Next) -> Response {
    let origin = &web(&host).origin;
    let (_, authority) = origin.split_once("://").unwrap();
    let headers = req.headers();
    let matches = |name, expected: &str| {
        let mut values = headers.get_all(name).iter();
        values.next().is_some_and(|v| v.as_bytes().eq_ignore_ascii_case(expected.as_bytes())) && values.next().is_none()
    };
    if !matches(header::HOST, authority) || (req.method() == Method::POST && !matches(header::ORIGIN, origin)) {
        return page::refuse(StatusCode::FORBIDDEN, "Use this host's configured address");
    }
    next.run(req).await
}

fn with_ttl(mut res: Response, left: Duration) -> Response {
    res.headers_mut().insert("x-lanka-session-ttl", left.as_secs().into());
    res
}

async fn require_session(State(host): State<Arc<Host>>, req: Request, next: Next) -> Response {
    let now = Instant::now();
    let logout = req.uri().path() == "/admin/api/sign-out";
    let Some(left) = req.headers().get(page::SESSION).and_then(|v| web(&host).authorize(v.as_bytes(), now, logout)) else {
        return page::refuse(StatusCode::UNAUTHORIZED, "Sign in with a fresh admin link.");
    };
    with_ttl(next.run(req).await, left.saturating_sub(now.elapsed()))
}

async fn sign_in(State(host): State<Arc<Host>>, Json(body): Json<Value>) -> Response {
    match body.get("token").and_then(Value::as_str).and_then(|t| web(&host).redeem(t, Instant::now())) {
        Some(session) => with_ttl(Json(json!({"ok":true, "session":session})).into_response(), IDLE),
        None => page::refuse(
            StatusCode::FORBIDDEN,
            "Invalid, expired or used link. Run lanka-host admin-link on the server for a new one.",
        ),
    }
}

async fn context(State(host): State<Arc<Host>>) -> Json<Value> {
    Json(json!({"data": host.data, "backups": host.backups.dir, "version": env!("CARGO_PKG_VERSION")}))
}

async fn call(State(host): State<Arc<Host>>, headers: HeaderMap, Json(body): Json<Value>) -> Response {
    let op = body.get("op").and_then(Value::as_str).unwrap_or_default();
    // Only dashboard operations. Future local commands stay local unless explicitly added here.
    if !matches!(
        op,
        "status"
            | "firstAdmin"
            | "health"
            | "host.checkUpdate"
            | "host.profile"
            | "host.setProfile"
            | "teams.brand"
            | "teams.setBrand"
            | "mail.status"
            | "requests.list"
            | "requests.approve"
            | "requests.decline"
            | "requests.invite"
            | "requests.resend"
            | "requests.revoke"
            | "teams.list"
            | "teams.create"
            | "teams.rename"
            | "teams.remove"
            | "teams.members"
            | "teams.projects"
            | "teams.add"
            | "teams.setAdmin"
            | "teams.removePerson"
            | "teams.invites"
            | "teams.invite"
            | "teams.revokeInvite"
            | "people.list"
            | "people.add"
            | "people.resetPassword"
            | "people.recover"
            | "people.devices"
            | "people.revokeDevice"
            | "people.setAdmin"
            | "people.suspend"
            | "people.unsuspend"
            | "people.remove"
            | "projects.list"
            | "projects.members"
            | "projects.setRole"
            | "projects.removeMember"
            | "projects.delete"
            | "projects.restore"
            | "projects.purge"
            | "invites.list"
            | "invites.create"
            | "invites.revoke"
            | "backups.list"
            | "backups.run"
    ) {
        return page::refuse(StatusCode::FORBIDDEN, "Unavailable from the web dashboard");
    }
    let args = body.get("args").and_then(Value::as_object).cloned().unwrap_or_default();
    let admin = web(&host);
    let _turn = admin.turn.lock().await;
    // The operator may have signed out while the body was read or the request was queued.
    if headers
        .get(page::SESSION)
        .and_then(|v| admin.authorize(v.as_bytes(), Instant::now(), false))
        .is_none()
    {
        return page::refuse(StatusCode::UNAUTHORIZED, "Sign in with a fresh admin link.");
    }
    page::answer(AdminService::new(host.clone(), true).call(op, args).await.map_err(|e| e.message))
}

#[test]
fn link_and_session_expire_and_replacement_invalidates_both() {
    let w = WebAdmin::new("https://lanka.example");
    let issue = || w.issue_link().split_once("#t=").unwrap().1.to_string();
    let expired = issue();
    assert!(w.redeem(&expired, Instant::now() + LINK).is_none());
    let old = issue();
    let fresh = issue();
    assert!(w.redeem(&old, Instant::now()).is_none());
    let now = Instant::now();
    let s = w.redeem(&fresh, now).unwrap();
    assert!(w.authorize(s.as_bytes(), now + IDLE, false).is_none());
    let s = w.redeem(&issue(), now).unwrap();
    for n in 1..32 {
        assert!(w.authorize(s.as_bytes(), now + Duration::from_secs(900 * n), false).is_some());
    }
    assert!(w.authorize(s.as_bytes(), now + LIFETIME, false).is_none());
    let s = w.redeem(&issue(), Instant::now()).unwrap();
    issue();
    assert!(w.authorize(s.as_bytes(), Instant::now(), false).is_none());
}
