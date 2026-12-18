//! Per-engine desktop provider setup. Installations can overlap, browser sign-ins take turns.

use super::ai_clis::{Cli, check_auth};
use super::claude::{allowed, blocking, error, not_here};
use super::{cli_install, cli_login};
use crate::native::Engine;
use crate::native::body::{self, reply};
use axum::body::Body;
use axum::extract::{ConnectInfo, Path, Request, State};
use axum::http::{Response, header};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};
use tokio::sync::{mpsc, watch};

#[derive(Default)]
pub(crate) struct Setups {
    jobs: Mutex<HashMap<&'static str, Job>>,
    browser: tokio::sync::Mutex<()>,
}

struct Job {
    state: Value,
    cancel: watch::Sender<bool>,
    codes: mpsc::Sender<String>,
}

impl Job {
    fn active(&self) -> bool {
        !matches!(self.state["phase"].as_str(), Some("ready" | "failed" | "cancelled"))
    }
}

impl Setups {
    pub(super) fn status(&self, cli: Cli) -> Option<Value> {
        self.jobs.lock().expect("provider setup").get(cli.id()).map(|j| j.state.clone())
    }

    pub(super) fn clear_if_idle(&self, cli: Cli) -> bool {
        let mut jobs = self.jobs.lock().expect("provider setup");
        if jobs.get(cli.id()).is_some_and(Job::active) {
            return false;
        }
        jobs.remove(cli.id());
        true
    }

    fn progress(&self, cli: Cli, phase: &'static str, url: Option<String>) -> bool {
        let mut jobs = self.jobs.lock().expect("provider setup");
        let Some(job) = jobs.get_mut(cli.id()) else { return false };
        if *job.cancel.borrow() {
            return false;
        }
        job.state = json!({"phase":phase});
        if let Some(url) = url {
            job.state["url"] = json!(url);
        }
        true
    }

    fn finish(&self, cli: Cli, result: Result<(), String>) {
        let mut jobs = self.jobs.lock().expect("provider setup");
        let Some(job) = jobs.get_mut(cli.id()) else { return };
        job.state = match result {
            _ if *job.cancel.borrow() => json!({"phase":"cancelled"}),
            Ok(()) => json!({"phase":"ready"}),
            Err(reason) => json!({"phase":"failed","error":reason}),
        };
    }

    pub(crate) async fn stop(&self) {
        let jobs = {
            let jobs = self.jobs.lock().expect("provider setup");
            jobs.values().filter(|j| j.active()).map(|j| j.cancel.clone()).collect::<Vec<_>>()
        };
        for job in &jobs {
            let _ = job.send(true);
        }
        for job in jobs {
            job.closed().await;
        }
    }
}

type Shared = State<Arc<Engine>>;

fn status_response(state: &Value) -> Response<Body> {
    let mut res = reply(200, state);
    res.headers_mut().insert(header::CACHE_CONTROL, header::HeaderValue::from_static("no-store"));
    res
}

async fn states(State(e): Shared, ConnectInfo(peer): ConnectInfo<SocketAddr>, req: Request) -> Response<Body> {
    if !allowed(peer, req.headers()) {
        return not_here();
    }
    let mut out = json!({});
    for cli in Cli::ALL {
        if let Some(state) = e.agents_around.setups.status(cli) {
            out[cli.id()] = state;
        }
    }
    status_response(&json!({"setups":out}))
}

fn local_cli(id: &str, peer: SocketAddr, req: &Request) -> Option<Cli> {
    Cli::parse(id).filter(|_| allowed(peer, req.headers()))
}

async fn start(State(e): Shared, ConnectInfo(peer): ConnectInfo<SocketAddr>, Path(id): Path<String>, req: Request) -> Response<Body> {
    let Some(cli) = local_cli(&id, peer, &req) else { return not_here() };
    if cli_install::command(&id).is_none() || (!cfg!(feature = "setup-testing") && std::env::var_os("LANKA_TEST_TERMINAL").is_some()) {
        return error(409, "Automatic setup is unavailable on this computer.");
    }
    if cli == Cli::Claude && !e.claude_here() {
        return error(409, "Claude Code is connected to another Lanka. Choose Connect to move it here.");
    }
    let (cancel, stopped) = watch::channel(false);
    let (codes, inbox) = mpsc::channel(1);
    let phase = if super::claude::find_cli(cli.id()).is_some() {
        "verifying"
    } else {
        "downloading"
    };
    let state = json!({"phase":phase});
    {
        let mut jobs = e.agents_around.setups.jobs.lock().expect("provider setup");
        if let Some(job) = jobs.get(cli.id()).filter(|j| j.active()) {
            return status_response(&job.state);
        }
        jobs.insert(
            cli.id(),
            Job {
                state: state.clone(),
                cancel,
                codes,
            },
        );
    }
    tokio::spawn(async move {
        let result = run(&e, cli, stopped.clone(), inbox).await;
        e.agents_around.setups.finish(cli, result);
        drop(stopped);
    });
    status_response(&state)
}

async fn run(e: &Arc<Engine>, cli: Cli, mut cancel: watch::Receiver<bool>, codes: mpsc::Receiver<String>) -> Result<(), String> {
    let setups = &e.agents_around.setups;
    let id = cli.id();
    let bin = cli_install::install(id, cancel.clone(), |phase| {
        setups.progress(cli, phase, None);
    })
    .await?;
    if !setups.progress(cli, "checking", None) {
        return Ok(());
    }
    let auth = tokio::select! {
        _ = cancel.changed() => return Ok(()),
        result = check_auth(id, &bin) => result,
    };
    if auth != "signed-in" {
        setups.progress(cli, "queued", None);
        let _turn = tokio::select! {
            _ = cancel.changed() => return Ok(()),
            turn = setups.browser.lock() => turn,
        };
        if !setups.progress(cli, "signing-in", None) {
            return Ok(());
        }
        cli_login::login(id, &bin, cancel.clone(), codes, |phase, url| {
            setups.progress(cli, phase, url);
        })
        .await?;
    }
    if !setups.progress(cli, "connecting", None) {
        return Ok(());
    }
    // Complete registration as a unit once it starts writing provider configuration.
    let engine = e.clone();
    blocking(move || {
        if cli == Cli::Claude && !engine.claude_here() {
            return Err("Claude Code is connected elsewhere. Choose Connect to move it here.".into());
        }
        if !engine.cli_connected(cli) {
            engine.cli_connect(cli).map_err(|(_, reason)| reason)?;
        }
        if !engine.cli_connected(cli) {
            return Err(format!("Couldn’t confirm the connection to {}. Try again.", cli.name()));
        }
        Ok(())
    })
    .await
}

async fn cancel(State(e): Shared, ConnectInfo(peer): ConnectInfo<SocketAddr>, Path(id): Path<String>, req: Request) -> Response<Body> {
    let Some(cli) = local_cli(&id, peer, &req) else { return not_here() };
    let cancel = {
        let jobs = e.agents_around.setups.jobs.lock().expect("provider setup");
        let Some(job) = jobs.get(cli.id()).filter(|j| j.active() && j.state["phase"] != "connecting") else {
            return error(409, "There is no cancellable setup for this provider.");
        };
        let _ = job.cancel.send(true);
        job.cancel.clone()
    };
    // A retry can start as soon as the response arrives. Reap the old process and publish its final state first.
    cancel.closed().await;
    reply(200, &json!({"ok":true}))
}

async fn submit_code(State(e): Shared, ConnectInfo(peer): ConnectInfo<SocketAddr>, Path(id): Path<String>, req: Request) -> Response<Body> {
    let Some(cli) = local_cli(&id, peer, &req) else { return not_here() };
    let (parts, body) = req.into_parts();
    let input = match body::parse_limit(&parts.headers, body, 8192).await {
        Ok(value) => value,
        Err(fail) => return fail.reply(),
    };
    let Some(code) = input["code"]
        .as_str()
        .map(str::trim)
        .filter(|c| !c.is_empty() && c.len() <= 4096 && !c.contains(|v: char| v.is_control() || v.is_whitespace()))
    else {
        return error(400, "Enter a single authorization code.");
    };
    let mut jobs = e.agents_around.setups.jobs.lock().expect("provider setup");
    let Some(job) = jobs.get_mut(cli.id()).filter(|j| j.state["phase"] == "awaiting-code" && !*j.cancel.borrow()) else {
        return error(409, "This provider is not waiting for a code.");
    };
    if job.codes.try_send(code.to_owned()).is_err() {
        return error(409, "The sign-in has ended. Try again.");
    }
    job.state = json!({"phase":"signing-in"});
    reply(200, &json!({"ok":true}))
}

pub(super) fn routes(router: axum::Router<Arc<Engine>>) -> axum::Router<Arc<Engine>> {
    use axum::routing::{get, post};
    router
        .route("/api/ai/clis/setup", get(states))
        .route("/api/ai/clis/{id}/setup", post(start).delete(cancel))
        .route("/api/ai/clis/{id}/setup/code", post(submit_code))
}
