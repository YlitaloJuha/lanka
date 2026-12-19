//! Lanka's engine in Rust (docs/ARCHITECTURE.md, "The Rust engine"): the start contract (env settings, the parent channel),
//! the edge (the key, hidden escapes, security headers, the web app) and the native routes behind it.

pub mod bridge;
pub mod config;
pub mod edge;
pub mod native;
pub mod proxy;
pub mod report;
pub mod web;

use axum::Router;
use axum::body::Body;
use axum::extract::{ConnectInfo, Request, State};
use axum::http::{HeaderValue, Response, StatusCode, header};
use config::EngineConfig;
use report::Parent;
use serde_json::{Value, json};
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{mpsc, oneshot};

/// What the router needs: the key, the web app and the native routes.
pub struct Front {
    pub key: Option<String>,
    pub web: Option<web::WebApp>,
    pub native: Router,
}

pub fn router(front: Arc<Front>) -> Router {
    Router::new().fallback(handle).with_state(front)
}

async fn handle(State(front): State<Arc<Front>>, ConnectInfo(peer): ConnectInfo<SocketAddr>, req: Request) -> Response<Body> {
    let path = req.uri().path().to_string();
    let url = req.uri().path_and_query().map_or(path.clone(), |p| p.as_str().to_string());
    let headers = req.headers().clone();
    let mut reply = if edge::hidden_plain(&path) {
        proxy::refused(StatusCode::BAD_REQUEST, "Bad address")
    } else if !edge::engine_allows(front.key.as_deref(), &url, &headers, peer) {
        let mut r = proxy::refused(StatusCode::FORBIDDEN, "This Lanka answers only its own window");
        if headers.contains_key(header::UPGRADE) {
            r.headers_mut().insert(header::CONNECTION, HeaderValue::from_static("close"));
        }
        r
    } else if let Some(web) = front.web.as_ref().filter(|_| !web::engine_route(&path)) {
        web.reply(req.method(), &path, &headers).await
    } else {
        use tower::ServiceExt;
        // The engine's own replies carry the security headers, as `secureReplies` puts them on every reply
        let mut r = match front.native.clone().oneshot(req).await {
            Ok(r) => r,
            Err(e) => match e {},
        };
        if r.status() != StatusCode::SWITCHING_PROTOCOLS {
            edge::secure(&headers, r.headers_mut());
        }
        return r;
    };
    edge::secure(&headers, reply.headers_mut());
    reply
}

/// Ends the process after the parent had a moment to read the last message.
async fn exit(code: i32) -> ! {
    tokio::time::sleep(Duration::from_millis(200)).await;
    std::process::exit(code)
}

async fn fail(parent: &Parent, text: String) -> ! {
    eprintln!("{text}");
    parent.say(json!({ "t": "error", "text": text })).await;
    exit(1).await
}

/// What comes in from the parent while the engine runs: a stop (also the channel closing, or a signal).
async fn stop_asked(inbox: &mut mpsc::Receiver<Value>, watched: bool) {
    let signal = async {
        #[cfg(unix)]
        {
            use tokio::signal::unix::{SignalKind, signal};
            let mut term = signal(SignalKind::terminate()).expect("a SIGTERM handler");
            tokio::select! { _ = term.recv() => {}, _ = tokio::signal::ctrl_c() => {} }
        }
        #[cfg(not(unix))]
        let _ = tokio::signal::ctrl_c().await;
    };
    tokio::pin!(signal);
    loop {
        tokio::select! {
            // An unparented engine has a closed inbox. Keep polling OS signals.
            m = inbox.recv(), if watched => match m {
                Some(m) if m["t"] == "stop" => return,
                Some(_) => {}
                None => return,
            },
            _ = &mut signal => return,
        }
    }
}

/// The desktop app's engine: the settings, the parent channel, the data folder, the listener, ready.
pub async fn run(env: config::Env) {
    let (parent, mut inbox) = Parent::from_env(&env);
    let watched = env.contains_key("NODE_CHANNEL_FD") || env.get("LANKA_ENGINE_REPORT").is_some_and(|v| v == "stdio");
    let problems = config::env_problems(&env);
    if !problems.is_empty() {
        fail(&parent, format!("Lanka can't start: {}", problems.join("; "))).await;
    }
    let config: EngineConfig = config::engine_config(&env);
    if config.engine_key.is_none() {
        fail(&parent, "The app started its engine without a key".into()).await;
    }

    // One engine at a time on a data folder
    if native::data::lease_holder(&config.data).is_some() {
        fail(
            &parent,
            "Lanka is already open on this data folder, in another copy of the app. Quit it, then try again.".into(),
        )
        .await;
    }

    let vault = if config.vault_from_app {
        loop {
            match inbox.recv().await {
                Some(m) if m["t"] == "vault" => break m,
                Some(m) if m["t"] == "stop" => exit(0).await,
                Some(_) => {}
                None => exit(0).await,
            }
        }
    } else {
        Value::Null
    };
    if let Some(key) = vault["key"].as_str().filter(|k| !k.is_empty()) {
        use base64::Engine;
        let size = base64::engine::general_purpose::STANDARD.decode(key).map(|k| k.len()).unwrap_or(0);
        if size != 32 {
            fail(&parent, "The app handed over a vault key of the wrong size".into()).await;
        }
    }

    let listener = match tokio::net::TcpListener::bind((config.bind.as_str(), config.port)).await {
        Ok(l) => l,
        Err(e) if e.kind() == std::io::ErrorKind::AddrInUse => fail(&parent, format!("Something else listens on port {}", config.port)).await,
        Err(e) => fail(&parent, format!("Lanka can't listen: {e}")).await,
    };
    let port = listener.local_addr().map(|a| a.port()).unwrap_or(config.port);

    run_native(config, env, parent, inbox, watched, listener, port, vault).await
}

/// Serves the front on the listener until `shut` fires.
fn serve(listener: tokio::net::TcpListener, front: Arc<Front>) -> (oneshot::Sender<()>, tokio::task::JoinHandle<()>) {
    let (shut, shut_rx) = oneshot::channel::<()>();
    let app = router(front).into_make_service_with_connect_info::<SocketAddr>();
    let server = tokio::spawn(async move {
        let _ = axum::serve(listener, app)
            .with_graceful_shutdown(async {
                let _ = shut_rx.await;
            })
            .await;
    });
    (shut, server)
}

async fn say_ready(parent: &Parent, env: &config::Env, port: u16) {
    let url = format!("http://127.0.0.1:{port}");
    if parent_is_none(env) {
        println!("Lanka's engine listening on {url}");
    }
    parent.say(json!({ "t": "ready", "url": url })).await;
}

#[allow(clippy::too_many_arguments)]
async fn run_native(
    config: EngineConfig,
    env: config::Env,
    parent: Parent,
    mut inbox: mpsc::Receiver<Value>,
    watched: bool,
    listener: tokio::net::TcpListener,
    port: u16,
    vault: Value,
) {
    let engine = match native::Engine::open(&config, &env) {
        Ok(e) => Arc::new(e),
        Err(e) => fail(&parent, format!("Lanka couldn't open its data: {e}")).await,
    };
    {
        use base64::Engine;
        let key = vault["key"].as_str().and_then(|k| base64::engine::general_purpose::STANDARD.decode(k).ok());
        engine.open_host(key.as_deref().filter(|k| !k.is_empty()));
    }
    if let Err(e) = engine.refresh_source_bridge() {
        eprintln!("{e}");
    }
    engine.start_background();
    let front = Arc::new(Front {
        key: config.engine_key.clone(),
        web: web::WebApp::open(&config.web_dist, config.app_exe.is_some()),
        native: native::router(engine.clone()),
    });
    let (shut, server) = serve(listener, front.clone());
    if let Err(body) = health(&proxy::upstream(), port, config.engine_key.as_deref().unwrap_or("")).await {
        let _ = engine.close();
        fail(&parent, format!("Lanka isn't ready: {body}")).await;
    }
    say_ready(&parent, &env, port).await;
    stop_asked(&mut inbox, watched).await;
    engine.runner_stop();
    let _ = tokio::time::timeout(Duration::from_secs(3), async {
        tokio::join!(engine.runner_settled(), engine.agents_around.setups.stop());
    })
    .await;
    let _ = shut.send(());
    let _ = tokio::time::timeout(Duration::from_secs(5), server).await;
    if config.app_exe.is_none() && config.app_data.is_none() {
        let _ = std::fs::remove_file(config.data.join("engine.json"));
    }
    let mut warned = false;
    while let Err(error) = engine.close() {
        if !warned {
            parent.say(json!({"t":"saveBlocked"})).await;
            warned = true;
        }
        eprintln!("Shutdown paused. Unable to preserve pending edits: {error}");
        tokio::time::sleep(Duration::from_secs(2)).await;
    }
    std::process::exit(0);
}

fn parent_is_none(env: &config::Env) -> bool {
    !env.contains_key("NODE_CHANNEL_FD") && env.get("LANKA_ENGINE_REPORT").is_none_or(|v| v != "stdio")
}

/// `/api/health?deep=1` through the front itself, with the key: what the engine checks before it says ready.
async fn health(client: &proxy::Upstream, port: u16, key: &str) -> Result<(), String> {
    let req = Request::builder()
        .uri(format!("http://127.0.0.1:{port}/api/health?deep=1"))
        .header(header::HOST, format!("127.0.0.1:{port}"))
        .header(header::COOKIE, format!("{}={key}", edge::ENGINE_KEY_COOKIE))
        .body(Body::empty())
        .expect("a request");
    let resp = client.request(req).await.map_err(|e| e.to_string())?;
    let ok = resp.status() == StatusCode::OK;
    let body = http_body_util::BodyExt::collect(resp.into_body())
        .await
        .map(|b| b.to_bytes())
        .unwrap_or_default();
    if ok { Ok(()) } else { Err(String::from_utf8_lossy(&body).into_owned()) }
}
