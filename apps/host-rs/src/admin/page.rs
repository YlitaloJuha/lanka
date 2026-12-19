//! The admin page: `lanka-host admin` serves it on 127.0.0.1 only and prints a link that signs a browser in once.
//! Each request opens the host's admin (its socket, else the stopped host's folder) for that call alone, so the host can start
//! or stop while the page is open. Its files are `assets/admin/`, built from `apps/host-admin`.

use super::cli::{Context, restore_backup};
use super::session::{Args, CallError, Session, call_admin};
use crate::base::config::DEFAULT_ADMIN_PORT;
use crate::base::{b64url, random_bytes};
use axum::Router;
use axum::extract::{Request, State};
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode, header};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use serde_json::{Value, json};
use std::io::{BufRead, IsTerminal};
use std::sync::{Arc, Mutex};
use subtle::ConstantTimeEq;

pub(super) const INDEX: &str = include_str!("../../assets/admin/index.html");
pub(super) const SCRIPT: &str = include_str!("../../assets/admin/admin.js");
pub(super) const STYLE: &str = include_str!("../../assets/admin/admin.css");
/// The header the page's requests carry their session in: a cross-site request can't set it without a preflight, which isn't answered.
pub(super) const SESSION: &str = "x-lanka-admin";
const POLICY: &str = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const SIGNED_OUT: &str = "Open the link `lanka-host admin` printed (press Enter there for a new one).";

pub struct PageOptions {
    pub port: u16,
    /// Open the link in this machine's browser (not over SSH or without a desktop).
    pub open: bool,
}

impl Default for PageOptions {
    fn default() -> Self {
        Self {
            port: DEFAULT_ADMIN_PORT,
            open: true,
        }
    }
}

/// `lanka-host admin [--port <n>] [--no-open]`; `port` is LANKA_HOST_ADMIN_PORT or its default.
pub fn parse_args(argv: &[String], port: u16) -> Result<PageOptions, String> {
    let mut opts = PageOptions { port, open: true };
    let mut it = argv.iter();
    while let Some(a) = it.next() {
        let value = match a.as_str() {
            "--no-open" => {
                opts.open = false;
                continue;
            }
            "--port" => it.next().cloned(),
            other => match other.strip_prefix("--port=") {
                Some(v) => Some(v.to_string()),
                None => return Err(format!("Unknown option '{other}'")),
            },
        };
        opts.port = value.and_then(|v| v.parse().ok()).ok_or("--port takes a whole number from 0 to 65535")?;
    }
    Ok(opts)
}

pub struct PageState {
    ctx: Context,
    port: u16,
    /// The link's token until it signs a browser in (one at a time: a newer link replaces it).
    token: Mutex<Option<String>>,
    sessions: Mutex<Vec<String>>,
    /// One request at a time: a stopped host's folder is opened by one at once.
    turn: tokio::sync::Mutex<()>,
}

impl PageState {
    pub fn new(ctx: Context, port: u16) -> Arc<Self> {
        Arc::new(Self {
            ctx,
            port,
            token: Mutex::new(None),
            sessions: Mutex::new(Vec::new()),
            turn: tokio::sync::Mutex::new(()),
        })
    }

    /// A fresh sign-in link; an older one not yet used stops working, and every tab signed in before is signed out (whoever used
    /// the last link may not be the admin). The token is in the fragment, so no request or log carries it.
    pub fn new_link(&self) -> String {
        let token = b64url(&random_bytes::<32>());
        *self.token.lock().unwrap_or_else(|e| e.into_inner()) = Some(token.clone());
        self.sessions.lock().unwrap_or_else(|e| e.into_inner()).clear();
        format!("http://127.0.0.1:{}/#t={token}", self.port)
    }

    fn sign_in(&self, token: &str) -> Option<String> {
        let mut slot = self.token.lock().unwrap_or_else(|e| e.into_inner());
        let matches = slot.as_deref().is_some_and(|t| bool::from(t.as_bytes().ct_eq(token.as_bytes())));
        if !matches {
            return None;
        }
        *slot = None;
        let session = b64url(&random_bytes::<32>());
        self.sessions.lock().unwrap_or_else(|e| e.into_inner()).push(session.clone());
        Some(session)
    }

    fn signed_in(&self, h: &HeaderMap) -> bool {
        let Some(given) = h.get(SESSION).and_then(|v| v.to_str().ok()) else {
            return false;
        };
        self.sessions
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .iter()
            .any(|s| bool::from(s.as_bytes().ct_eq(given.as_bytes())))
    }

    /// This machine's names for the page: another name that leads here (a site rebound to 127.0.0.1) is refused.
    fn own_hosts(&self) -> [String; 2] {
        [format!("127.0.0.1:{}", self.port), format!("localhost:{}", self.port)]
    }

    fn own_host(&self, h: &HeaderMap) -> bool {
        let host = h.get(header::HOST).and_then(|v| v.to_str().ok()).unwrap_or("");
        self.own_hosts().iter().any(|o| o.eq_ignore_ascii_case(host))
    }

    fn own_origin(&self, h: &HeaderMap) -> bool {
        let origin = h.get(header::ORIGIN).and_then(|v| v.to_str().ok()).unwrap_or("");
        self.own_hosts().iter().any(|o| origin.eq_ignore_ascii_case(&format!("http://{o}")))
    }
}

pub fn router(state: Arc<PageState>) -> Router {
    Router::new()
        .route("/", get(|| async { file("text/html; charset=utf-8", INDEX) }))
        .route("/admin.js", get(|| async { file("text/javascript; charset=utf-8", SCRIPT) }))
        .route("/admin.css", get(|| async { file("text/css; charset=utf-8", STYLE) }))
        .route("/api/sign-in", post(sign_in))
        .route("/api/context", get(context))
        .route("/api/call", post(call))
        .route("/api/restore", post(restore))
        .fallback(|| async { refuse(StatusCode::NOT_FOUND, "Not found") })
        .layer(axum::middleware::from_fn_with_state(state.clone(), guard))
        .layer(axum::middleware::from_fn(headers))
        .with_state(state)
}

pub(super) fn file(kind: &'static str, body: &'static str) -> Response {
    ([(header::CONTENT_TYPE, kind)], body).into_response()
}

pub(super) fn refuse(status: StatusCode, error: &str) -> Response {
    (status, axum::Json(json!({ "ok": false, "error": error }))).into_response()
}

pub(super) fn answer(r: Result<Value, String>) -> Response {
    axum::Json(match r {
        Ok(result) => json!({ "ok": true, "result": result }),
        Err(error) => json!({ "ok": false, "error": error }),
    })
    .into_response()
}

/// Only this machine's address; writes only from the page itself; requests only with a session.
async fn guard(State(s): State<Arc<PageState>>, req: Request, next: Next) -> Response {
    let h = req.headers();
    if !s.own_host(h) {
        return refuse(StatusCode::FORBIDDEN, &format!("Open the admin page at http://127.0.0.1:{}", s.port));
    }
    let reads = req.method() == Method::GET || req.method() == Method::HEAD;
    if !reads && !s.own_origin(h) {
        return refuse(StatusCode::FORBIDDEN, "Only the admin page can do that");
    }
    let path = req.uri().path();
    if path.starts_with("/api/") && path != "/api/sign-in" && !s.signed_in(h) {
        return refuse(StatusCode::UNAUTHORIZED, SIGNED_OUT);
    }
    next.run(req).await
}

pub(super) async fn headers(req: Request, next: Next) -> Response {
    let mut res = next.run(req).await;
    let h = res.headers_mut();
    h.insert(header::CONTENT_SECURITY_POLICY, HeaderValue::from_static(POLICY));
    h.insert(header::X_FRAME_OPTIONS, HeaderValue::from_static("DENY"));
    h.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    h.insert(header::REFERRER_POLICY, HeaderValue::from_static("no-referrer"));
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    res
}

async fn sign_in(State(s): State<Arc<PageState>>, body: axum::Json<Value>) -> Response {
    match body.get("token").and_then(|t| t.as_str()).and_then(|t| s.sign_in(t)) {
        Some(session) => axum::Json(json!({ "ok": true, "session": session })).into_response(),
        None => refuse(
            StatusCode::FORBIDDEN,
            "This link was used or replaced. Press Enter where `lanka-host admin` runs for a new one.",
        ),
    }
}

async fn context(State(s): State<Arc<PageState>>) -> Response {
    axum::Json(json!({ "data": s.ctx.data.display().to_string(), "backups": s.ctx.backups.display().to_string() })).into_response()
}

/// One admin request (`AdminService::call`) by name, with the host's own answer or refusal.
async fn call(State(s): State<Arc<PageState>>, body: axum::Json<Value>) -> Response {
    let Some(op) = body.get("op").and_then(|o| o.as_str()) else {
        return refuse(StatusCode::BAD_REQUEST, "Give op");
    };
    let args: Args = body.get("args").and_then(|a| a.as_object()).cloned().unwrap_or_default();
    let _turn = s.turn.lock().await;
    let session = match Session::open(&s.ctx.data, &s.ctx.local).await {
        Ok(session) => session,
        Err(e) => return answer(Err(e)),
    };
    let done = session.call(op, args).await;
    session.close().await;
    answer(done.map_err(|e| e.message()))
}

/// Puts a backup back, by its name, into the stopped host's folder.
async fn restore(State(s): State<Arc<PageState>>, body: axum::Json<Value>) -> Response {
    let name = body.get("backup").and_then(|b| b.as_str()).unwrap_or("");
    if name.is_empty() || name.contains(['/', '\\']) || name.starts_with('.') {
        return answer(Err("Choose a backup from the list".into()));
    }
    let _turn = s.turn.lock().await;
    if !matches!(call_admin(&s.ctx.data, "status", &Args::new()).await, Err(CallError::Unreachable)) {
        return answer(Err("Stop the host first (Ctrl-C where it runs, or stop its service), then restore.".into()));
    }
    let backup = crate::ops::backup::backup_path(&s.ctx.backups, name);
    answer(restore_backup(&backup, &s.ctx.data))
}

// --- lanka-host admin ---

/// Serves the page until Ctrl-C. Returns the exit code.
pub async fn run(ctx: Context, opts: PageOptions) -> i32 {
    let status = match Session::open(&ctx.data, &ctx.local).await {
        Ok(session) => {
            let st = session.call("status", Args::new()).await;
            session.close().await;
            st.unwrap_or(Value::Null)
        }
        Err(e) => {
            eprintln!("Lanka host: {e}");
            return 1;
        }
    };
    let listener = match tokio::net::TcpListener::bind(("127.0.0.1", opts.port)).await {
        Ok(l) => l,
        Err(e) => {
            eprintln!(
                "Lanka host admin: couldn't listen on 127.0.0.1:{}: {e}. Try another port: lanka-host admin --port <port>",
                opts.port
            );
            return 1;
        }
    };
    let port = listener.local_addr().map(|a| a.port()).unwrap_or(opts.port);
    let state = PageState::new(ctx.clone(), port);
    let link = state.new_link();
    let running = status.get("running") == Some(&Value::Bool(true));
    println!(
        "Lanka host admin for {} ({}).\nOpen this link in your browser; it signs in once:\n\n  {link}\n",
        ctx.data.display(),
        if running {
            "the host is running"
        } else {
            "the host is stopped: changes go straight to its data folder"
        }
    );
    if status.get("needsFirstAdmin") == Some(&Value::Bool(true)) {
        println!("No accounts yet: make the first admin on the page.");
    }
    if over_ssh() {
        println!("Over SSH: on your own computer run `ssh -N -L {port}:127.0.0.1:{port} <this machine>`, then open the link there.");
    }
    let interactive = std::io::stdin().is_terminal();
    println!(
        "{}Ctrl-C stops the admin page.",
        if interactive {
            "Enter prints a new link (and signs every tab out). "
        } else {
            ""
        }
    );
    if opts.open && can_open() {
        open_browser(&link);
    }
    if interactive {
        let s = state.clone();
        std::thread::spawn(move || {
            for line in std::io::stdin().lock().lines() {
                if line.is_err() {
                    break;
                }
                println!("A new link (the last one stops working):\n\n  {}\n", s.new_link());
            }
        });
    }
    if let Err(e) = axum::serve(listener, router(state)).with_graceful_shutdown(crate::stopped()).await {
        eprintln!("Lanka host admin: {e}");
        return 1;
    }
    println!("The admin page has stopped.");
    0
}

fn over_ssh() -> bool {
    std::env::var_os("SSH_CONNECTION").is_some() || std::env::var_os("SSH_TTY").is_some()
}

/// A browser to open on this machine: not over SSH, and on Linux only with a desktop.
fn can_open() -> bool {
    if over_ssh() {
        return false;
    }
    if cfg!(any(target_os = "macos", windows)) {
        return true;
    }
    std::env::var_os("DISPLAY").is_some() || std::env::var_os("WAYLAND_DISPLAY").is_some()
}

fn open_browser(link: &str) {
    use std::process::{Command, Stdio};
    let mut cmd = if cfg!(target_os = "macos") {
        Command::new("open")
    } else if cfg!(windows) {
        let mut c = Command::new("rundll32");
        c.arg("url.dll,FileProtocolHandler");
        c
    } else {
        Command::new("xdg-open")
    };
    let _ = cmd.arg(link).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn();
}
