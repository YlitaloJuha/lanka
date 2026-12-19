//! The engine's areas, each answering as the earlier engine did; what isn't built answers 501. Today: the data folder (journal, index, the
//! running marker, the epoch, the library's root, the key), the person, settings, health and About.

pub mod agents;
pub mod body;
pub mod canvas;
pub mod collab;
pub mod comments;
pub mod data;
pub mod db;
pub mod docs;
pub mod fetch;
pub mod folders;
pub mod git;
pub mod host;
pub mod indexes;
pub mod media;
pub mod migrate;
pub mod moves;
pub mod notifications;
pub mod person;
pub mod projectdoc;
pub mod projects;
pub mod secrets;
pub mod settings;
pub mod team;
pub mod text;
pub mod tokens;
pub mod tracking;
pub mod ydocs;

use crate::config::{EngineConfig, Env};
use crate::edge::{from_this_machine, lanka_origin};
use axum::Router;
use axum::body::Body;
use axum::extract::{ConnectInfo, Request, State};
use axum::http::{HeaderMap, Method, Response, header};
use axum::routing::get;
use body::{Fail, Field, reply};
use rusqlite::Connection;
use serde_json::{Value, json};
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime};

pub const APP_NAME: &str = "Lanka";

/// The release this engine belongs to: the root package version (`scripts/release.ts` sets it).
pub fn version() -> String {
    let pkg: Value = serde_json::from_str(include_str!("../../../../package.json")).expect("package.json");
    pkg["version"].as_str().unwrap_or("0.0.0").to_string()
}

pub struct Engine {
    pub config: EngineConfig,
    pub db: Mutex<Connection>,
    pub person: Mutex<person::Person>,
    pub key: String,
    started: SystemTime,
    lease: Mutex<Option<data::Lease>>,
    shared_deep: Mutex<Option<(Instant, bool)>>,
    pub folders: Mutex<folders::Folders>,
    pub docs: docs::Docs,
    library_pending: Arc<std::sync::atomic::AtomicBool>,
    pub canvases: Mutex<canvas::service::State>,
    pub locks: Mutex<canvas::locks::Locks>,
    /// Editing minutes already counted (canvas|person → clock minute).
    pub activity_counted: Mutex<std::collections::HashMap<String, u64>>,
    /// The library's watcher, while the engine runs.
    pub watcher: Mutex<Option<Box<dyn notify::Watcher + Send>>>,
    /// One canvas operation at a time (`withLock`): opening and joining, saving, unloading, renaming, moving, deleting.
    pub canvas_turns: Mutex<()>,
    /// One indexing pass at a time (start, Rebuild indexes).
    pub index_turn: Mutex<()>,
    /// Canvases whose lens outline windows hear of within the second.
    pub outline_pending: Arc<Mutex<std::collections::HashSet<String>>>,
    /// Canvases a lens asked about (`asked`): their saves tell the lenses.
    pub lens_asked: Mutex<std::collections::HashSet<String>>,
    /// The hosts this engine has accounts on and the sync with them, once the vault key is in (`host/`).
    pub host: std::sync::OnceLock<host::Host>,
    /// Tracking's pending work: milestone snapshots, refs to renamed shapes.
    pub tracking: Mutex<tracking::milestones::State>,
    /// The Git board's schedules and budgets (`git/`).
    pub git: git::board::Git,
    /// The agents' stores' events and waits (`agents/`, step 10b).
    pub agents_around: agents::Around,
}

impl Engine {
    /// `buildApp`'s steps for the areas ported: the journal (checked), the library's root, the running marker, the epoch,
    /// the private folders, the person, the key. Errors read as the earlier engine's.
    pub fn open(config: &EngineConfig, env: &Env) -> Result<Engine, String> {
        let db = db::open_db_raw(&config.db)?;
        let check = db::integrity(&db);
        if check != "ok" {
            return Err(format!(
                "The database at {} failed its check ({check}). Restore the newest backup: docs/GUIDE.md → Trash and backups.",
                config.db.display()
            ));
        }
        data::init_library(&config.library).map_err(|e| e.to_string())?;
        std::fs::create_dir_all(&config.data).map_err(|e| e.to_string())?;
        let lease = data::Lease::hold(&config.data);
        if data::check_epoch(&db, &config.library, &config.data)? {
            eprintln!("The database and library are from different points in time (a restore?): canvases rebuild from their files");
        }
        data::private_dir(&config.data.join("comment-files")).map_err(|e| e.to_string())?;
        std::fs::create_dir_all(config.data.join("ydocs")).map_err(|e| e.to_string())?;
        let person = person::Person::open(&config.data, &db).map_err(|e| e.to_string())?;
        let (key, replaced) = secrets::load_key(&db, &secrets::key_file(&config.db), env).map_err(|e| e.to_string())?;
        if let Some(r) = replaced {
            eprintln!("The database brought its own key (a restore?): the one there before is {}", r.display());
        }
        let engine = Engine {
            config: config.clone(),
            db: Mutex::new(db),
            person: Mutex::new(person),
            key,
            started: SystemTime::now(),
            lease: Mutex::new(Some(lease)),
            shared_deep: Mutex::new(None),
            folders: Mutex::new(folders::Folders::new(&config.library)),
            docs: docs::Docs::new(ydocs::YdocStore::new(&config.data.join("ydocs")), Duration::from_millis(1000)),
            library_pending: Default::default(),
            canvases: Mutex::default(),
            locks: Mutex::default(),
            canvas_turns: Mutex::default(),
            index_turn: Mutex::default(),
            outline_pending: Arc::default(),
            lens_asked: Mutex::default(),
            tracking: Mutex::default(),
            git: Default::default(),
            agents_around: Default::default(),
            watcher: Mutex::default(),
            activity_counted: Mutex::default(),
            host: Default::default(),
        };
        // An older journal: saved states into ydocs/, a backup, the steps, what still waits to move into docs
        engine.upgrade_journal()?;
        engine.recover_pending()?;
        // A first start's project, its folder and its doc (`ensureStarter`, `upgradeLibrary`, the first scan)
        engine.upgrade_begin()?;
        engine.ensure_starter();
        engine.upgrade_library()?;
        engine.move_rows_into_docs()?;
        // Retention at start, as `buildApp`'s first prune: the change log's and the agents' reports
        engine.prune_changes();
        engine.watch_prune(90);
        engine.upgrade_finish();
        engine.write_locks().map_err(|e| e.to_string())?;
        Ok(engine)
    }

    /// `.lanka/locks.json`: the notes people are editing, for agents that edit the files.
    pub fn write_locks(&self) -> std::io::Result<()> {
        let held = self.locks.lock().expect("locks").held();
        let canvases: Vec<Value> = held
            .into_iter()
            .map(|(id, notes)| {
                let folder = self.canvases.lock().expect("canvases").sessions.get(&id).map(|s| s.folder.clone());
                let titles: std::collections::HashMap<String, String> = self
                    .docs
                    .get(&format!("canvas:{id}"))
                    .map(|d| {
                        let live = d.lock().expect("doc");
                        canvas::doc::folder_doc_from_ydoc(&live.doc, "1970-01-01T00:00:00Z")
                            .manifest
                            .get("blocks")
                            .and_then(Value::as_array)
                            .into_iter()
                            .flatten()
                            .filter_map(|b| {
                                Some((
                                    b["id"].as_str()?.to_string(),
                                    b["text"]["title"].as_str().filter(|t| !t.is_empty())?.to_string(),
                                ))
                            })
                            .collect()
                    })
                    .unwrap_or_default();
                let mut c = json!({ "id": id });
                if let Some(f) = folder {
                    c["folder"] = json!(f);
                }
                c["notes"] = Value::Array(
                    notes
                        .into_iter()
                        .map(|(node, by, since)| {
                            let mut n = json!({ "id": node });
                            if let Some(t) = titles.get(&node) {
                                n["title"] = json!(t);
                            }
                            n["by"] = json!(by);
                            n["since"] = json!(since);
                            n
                        })
                        .collect(),
                );
                c
            })
            .collect();
        let v = json!({
            "about": "Notes people are editing right now in Lanka. Leave them alone until they disappear from this list.",
            "updatedAt": db::iso_now(),
            "canvases": canvases,
        });
        let file = self.config.library.join(".lanka").join("locks.json");
        std::fs::create_dir_all(file.parent().expect("a folder"))?;
        data::atomic_write(&file, format!("{}\n", text::js_stringify_pretty(&v)).as_bytes())
    }

    /// Saves due docs and drops stale presence, in the background.
    pub fn start_background(self: &Arc<Self>) {
        *self.watcher.lock().expect("watcher") = canvas::watcher::start(self);
        self.start_notifications();
        self.start_agents();
        self.git_start();
        canvas::trash::start_timers(self);
        let me = self.clone();
        tokio::task::spawn_blocking(move || {
            me.changes_tick();
            me.index_all();
        });
        let me = Arc::downgrade(self);
        tokio::spawn(async move {
            let mut n = 0u64;
            loop {
                tokio::time::sleep(Duration::from_millis(50)).await;
                let Some(e) = me.upgrade() else { return };
                let due = e.docs.save_due();
                let e2 = e.clone();
                let _ = tokio::task::spawn_blocking(move || {
                    e2.tend_canvases(due);
                    e2.tracking_tick();
                })
                .await;
                n += 1;
                if n.is_multiple_of(18_000) {
                    let e3 = e.clone();
                    tokio::task::spawn_blocking(move || e3.changes_tick());
                }
                if n.is_multiple_of(60) {
                    for d in e.docs.all() {
                        d.lock().expect("doc").expire_awareness();
                    }
                }
            }
        });
    }

    /// `events.library()`: windows reload their lists, 150 ms after the last call.
    pub fn library_event(&self) {
        use std::sync::atomic::Ordering;
        if self.library_pending.swap(true, Ordering::SeqCst) {
            return;
        }
        let payload = json!({ "t": "event", "event": "library", "data": {} }).to_string();
        let docs: Vec<docs::Shared> = self.docs.all();
        let flag = self.library_pending.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(150)).await;
            flag.store(false, Ordering::SeqCst);
            for d in docs {
                let live = d.lock().expect("doc");
                if live.name.starts_with("me:") {
                    live.broadcast_stateless(&payload);
                }
            }
        });
    }

    /// A clean stop: the journal checkpointed, the running marker gone.
    pub fn close(&self) -> Result<(), String> {
        if let Some(a) = self.accounts() {
            a.tunnel.close();
        }
        if let Some(sync) = self.host_sync() {
            sync.checkpoint(self);
        }
        if let Err(error) = self.save_all() {
            eprintln!("{error}");
            self.checkpoint_pending()?;
        }
        if let Ok(db) = self.db.lock() {
            let _ = db.execute_batch("PRAGMA wal_checkpoint(TRUNCATE)");
        }
        if let Some(l) = self.lease.lock().ok().and_then(|mut l| l.take()) {
            l.release();
        }
        Ok(())
    }

    fn user(&self) -> Value {
        let p = self.person.lock().expect("person");
        json!({ "id": p.info.id, "name": p.info.name, "email": p.info.email })
    }

    /// The database answers, the library takes writes, disks have room (nothing to save yet).
    fn deep_checks(&self) -> (bool, Value) {
        let db = self.db.lock().map(|d| d.query_row("SELECT 1", [], |_| Ok(())).is_ok()).unwrap_or(false);
        let probe = self.config.library.join(".lanka").join("health");
        let library = std::fs::create_dir_all(probe.parent().expect("a folder"))
            .and_then(|_| {
                std::fs::write(
                    &probe,
                    format!("{}", SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).unwrap_or_default().as_millis()),
                )
            })
            .and_then(|_| std::fs::remove_file(&probe))
            .is_ok();
        let low = [&self.config.data, &self.config.library]
            .iter()
            .filter_map(|d| data::disk_of(d))
            .any(|(free, total)| data::is_low(free, total));
        let word = |ok: bool| if ok { "ok" } else { "failed" };
        (
            db && library,
            json!({ "db": word(db), "library": word(library), "disk": if low { "low" } else { "ok" }, "saving": "ok" }),
        )
    }
}

// --- Who's calling (access/guards.ts `guardRequests`) ---

/// Addresses a page may load as pictures, video or sound.
fn file_load(url: &str) -> bool {
    if url.starts_with("/api/image?") {
        return true;
    }
    let Some(rest) = url.strip_prefix("/api/canvases/") else { return false };
    let Some((id, rest)) = rest.split_once('/') else { return false };
    !id.is_empty() && !id.contains(['?', '#']) && (rest.starts_with("raw/") || rest.starts_with("comment-files/"))
}

fn bearer(headers: &HeaderMap) -> Option<&str> {
    let v = headers.get(header::AUTHORIZATION)?.to_str().ok()?;
    let (scheme, rest) = v.split_at_checked(6)?;
    (scheme.eq_ignore_ascii_case("bearer") && rest.starts_with(char::is_whitespace)).then(|| rest.trim())
}

/// What `guardRequests` refuses before any route; None lets the request through.
#[allow(clippy::result_large_err)]
fn guard(engine: &Engine, method: &Method, url: &str, headers: &HeaderMap) -> Result<Option<tokens::Agent>, Response<Body>> {
    let safe = matches!(*method, Method::GET | Method::HEAD | Method::OPTIONS);
    let has_bearer = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.len() > 7 && v[..7].eq_ignore_ascii_case("bearer "));
    if !safe && url.starts_with("/api/") && !has_bearer && !own_origin(headers, engine.config.public_url.as_deref()) {
        return Err(reply(403, &json!({ "error": "Cross-site request refused" })));
    }
    if let Some(dest) = headers.get("sec-fetch-dest").and_then(|v| v.to_str().ok())
        && !dest.is_empty()
        && dest != "empty"
        && dest != "document"
        && url.starts_with("/api/")
        && !file_load(url)
    {
        return Err(reply(403, &json!({ "error": "Not a file" })));
    }
    if !url.starts_with("/api/") || url == "/api/health" || url.starts_with("/api/health?") || url.starts_with("/api/ring/") {
        return Ok(None);
    }
    let token = bearer(headers).filter(|t| !t.is_empty() && !t.contains(char::is_whitespace));
    let local = token.is_none() && headers.get("x-lanka-agent").is_some_and(|v| v == "local");
    if (token.is_some() || local) && url.starts_with("/api/v1") {
        return tokens::guard_agent(engine, token, headers, url);
    }
    if token.is_some() {
        return Err(reply(401, &json!({ "error": "API tokens work for the agent API only" })));
    }
    Ok(None)
}

fn not_yet(method: &Method, url: &str) -> Response<Body> {
    Fail::new(501, format!("Not in the Rust engine yet: {method} {}", url.split('?').next().unwrap_or(url))).reply()
}

// --- Routes ---

type Shared = State<Arc<Engine>>;

async fn health(State(e): Shared, ConnectInfo(peer): ConnectInfo<SocketAddr>, req: Request) -> Response<Body> {
    let deep = req.uri().query().is_some_and(|q| q.split('&').any(|p| p.starts_with("deep=") && p.len() > 5));
    if !deep {
        return reply(200, &json!({ "ok": true, "app": APP_NAME }));
    }
    if !from_this_machine(peer, req.headers()) {
        let ok = {
            let mut shared = e.shared_deep.lock().expect("shared");
            match *shared {
                Some((at, ok)) if at.elapsed() < Duration::from_secs(10) => ok,
                _ => {
                    let ok = e.deep_checks().0;
                    *shared = Some((Instant::now(), ok));
                    ok
                }
            }
        };
        return reply(if ok { 200 } else { 503 }, &json!({ "ok": ok, "app": APP_NAME }));
    }
    let (ok, checks) = e.deep_checks();
    reply(if ok { 200 } else { 503 }, &json!({ "ok": ok, "app": APP_NAME, "checks": checks }))
}

fn running_build() -> Value {
    let root = crate::config::repo_root();
    let short = |s: &str| s.chars().take(7).collect::<String>();
    let beside = std::env::current_exe().ok().and_then(|p| p.parent().map(|d| d.join("image/image.json")));
    let image = [beside, Some(root.join("image/image.json"))]
        .into_iter()
        .flatten()
        .find_map(|f| std::fs::read_to_string(f).ok())
        .and_then(|t| serde_json::from_str::<Value>(&t).ok());
    if let Some(i) = image {
        let commit = i["commit"].as_str();
        let label = format!(
            "{}{}",
            commit.map_or("Desktop app".to_string(), |c| format!("Desktop app @ {}", short(c))),
            if i["dirty"].as_bool() == Some(true) { " + local changes" } else { "" }
        );
        let mut v = json!({ "label": label, "date": i["builtAt"] });
        if let Some(c) = commit {
            v["sha"] = json!(c);
        }
        return v;
    }
    match git_head(&root) {
        Some(h) => json!({ "sha": h, "label": format!("Source @ {}", short(&h)) }),
        None => json!({ "label": "Source" }),
    }
}

/// The commit a source checkout is at, read straight from `.git`.
fn git_head(dir: &std::path::Path) -> Option<String> {
    let head = std::fs::read_to_string(dir.join(".git/HEAD")).ok()?.trim().to_string();
    let Some(r) = head.strip_prefix("ref: ") else { return Some(head) };
    if let Ok(s) = std::fs::read_to_string(dir.join(".git").join(r)) {
        return Some(s.trim().to_string());
    }
    let packed = std::fs::read_to_string(dir.join(".git/packed-refs")).ok()?;
    packed
        .lines()
        .find(|l| l.ends_with(&format!(" {r}")))
        .and_then(|l| l.split(' ').next())
        .map(str::to_string)
}

fn os_name() -> String {
    let os = match std::env::consts::OS {
        "macos" => "macOS",
        "linux" => "Linux",
        "windows" => "Windows_NT",
        other => other,
    };
    let arch = match std::env::consts::ARCH {
        "aarch64" => "arm64",
        "x86_64" => "x64",
        other => other,
    };
    format!("{os} {arch}")
}

async fn check_updates() -> Response<Body> {
    match lanka_releases::check(&version()).await {
        Ok(info) => reply(200, &info),
        Err(message) => Fail::new(502, message).reply(),
    }
}

async fn about(State(e): Shared) -> Response<Body> {
    reply(
        200,
        &json!({
            "version": version(),
            "running": running_build(),
            "node": "",
            "engine": "rust",
            "os": os_name(),
            "startedAt": db::iso(e.started),
        }),
    )
}

async fn session(State(e): Shared) -> Response<Body> {
    let mut v = json!({ "user": e.user() });
    if e.person.lock().expect("person").unnamed() {
        v["firstStart"] = json!(true);
    }
    reply(200, &v)
}

async fn me(State(e): Shared) -> Response<Body> {
    reply(200, &e.user())
}

async fn rename(State(e): Shared, req: Request) -> Response<Body> {
    let (parts, body) = req.into_parts();
    let checked = async {
        let v = body::parse(&parts.headers, body).await?;
        body::check_object(
            &v,
            &[(
                "name",
                Field::Str {
                    min: 1,
                    max: 100,
                    nonblank: true,
                },
            )],
            &["name"],
        )
    };
    match checked.await {
        Ok(b) => {
            let name = b["name"].as_str().unwrap_or("").to_string();
            if let Err(err) = e.person.lock().expect("person").rename(&name) {
                return Fail::new(500, err.to_string()).reply();
            }
            reply(200, &e.user())
        }
        Err(f) => f.reply(),
    }
}

async fn get_settings(State(e): Shared) -> Response<Body> {
    reply(200, &settings::view(&e.db.lock().expect("db"), &e.config))
}

async fn put_settings(State(e): Shared, req: Request) -> Response<Body> {
    let (parts, body) = req.into_parts();
    let fields = [
        ("maxUploadMb", Field::Int { min: 1, max: 10000 }),
        ("watchPoll", Field::Bool),
        ("backupHour", Field::Int { min: 0, max: 23 }),
        ("backupKeep", Field::Int { min: 1, max: 365 }),
        ("snapshotHours", Field::NumEnum(&settings::SNAPSHOT_HOURS)),
    ];
    let patch = match body::parse(&parts.headers, body).await.and_then(|v| body::check_object(&v, &fields, &[])) {
        Ok(p) => p,
        Err(f) => return f.reply(),
    };
    let db = e.db.lock().expect("db");
    match settings::update(&db, &e.config, &patch) {
        Ok(()) => reply(200, &settings::view(&db, &e.config)),
        Err((status, message)) => Fail::new(status, message).reply(),
    }
}

async fn people(State(e): Shared) -> Response<Body> {
    let people = tokio::task::spawn_blocking(move || e.people_all()).await.unwrap_or_default();
    reply(200, &json!({ "people": people }))
}

async fn list_projects(State(e): Shared) -> Response<Body> {
    let e2 = e.clone();
    let projects = tokio::task::spawn_blocking(move || e2.projects_for()).await.unwrap_or_default();
    reply(200, &json!({ "projects": projects }))
}

const PROJECT_NAME: Field = Field::Str {
    min: 1,
    max: 80,
    nonblank: false,
};

async fn create_project(State(e): Shared, req: Request) -> Response<Body> {
    let (parts, body) = req.into_parts();
    let b = match body::parse(&parts.headers, body)
        .await
        .and_then(|v| body::check_object(&v, &[("name", PROJECT_NAME)], &["name"]))
    {
        Ok(b) => b,
        Err(f) => return f.reply(),
    };
    let name = text::js_trim(b["name"].as_str().unwrap_or("")).to_string();
    let name = if name.is_empty() { "New project".to_string() } else { name };
    let info = tokio::task::spawn_blocking(move || {
        let id = e.create_project(&name);
        e.library_event();
        e.project_info(&id)
    })
    .await
    .ok()
    .flatten();
    reply(201, &info.unwrap_or(Value::Null))
}

async fn patch_project(State(e): Shared, axum::extract::Path(id): axum::extract::Path<String>, req: Request) -> Response<Body> {
    let (parts, body) = req.into_parts();
    let fields = [
        ("name", PROJECT_NAME),
        ("watchOff", Field::Bool),
        ("autoDone", Field::Bool),
        ("estimateUnit", Field::OneOf(&["days", "hours"])),
    ];
    let b = match body::parse(&parts.headers, body)
        .await
        .and_then(|v| body::check_object_min(&v, &fields, &[], 1))
    {
        Ok(b) => b,
        Err(f) => return f.reply(),
    };
    tokio::task::spawn_blocking(move || {
        if e.project_info(&id).is_none() {
            return reply(404, &json!({ "error": "No such project" }));
        }
        let name = b.get("name").and_then(Value::as_str).map(|n| {
            let t = text::js_trim(n);
            if t.is_empty() { "New project".to_string() } else { t.to_string() }
        });
        e.update_project(
            &id,
            name.as_deref(),
            b.get("watchOff").and_then(Value::as_bool),
            b.get("autoDone").and_then(Value::as_bool),
            b.get("estimateUnit").and_then(Value::as_str),
        );
        e.library_event();
        reply(200, &e.project_info(&id).unwrap_or(Value::Null))
    })
    .await
    .unwrap_or_else(|_| Fail::new(500, "failed").reply())
}

async fn delete_project(State(e): Shared, axum::extract::Path(id): axum::extract::Path<String>) -> Response<Body> {
    tokio::task::spawn_blocking(move || {
        if e.project_info(&id).is_none() {
            return reply(404, &json!({ "error": "No such project" }));
        }
        let left = e.canvases_in(&id);
        if left > 0 {
            return reply(
                409,
                &json!({ "error": format!("Move or delete its {left} canvas{} first", if left == 1 { "" } else { "es" }) }),
            );
        }
        e.delete_project(&id);
        e.library_event();
        let mut r = Response::new(Body::empty());
        *r.status_mut() = axum::http::StatusCode::NO_CONTENT;
        r
    })
    .await
    .unwrap_or_else(|_| Fail::new(500, "failed").reply())
}

/// The native routes; `guard` runs first, what isn't here answers 501.
pub fn router(engine: Arc<Engine>) -> Router {
    let guarded = engine.clone();
    agents::routes::routes(agents::routes(team::routes(comments::routes::routes(git::routes::routes(
        tracking::routes::routes(Router::new()),
    )))))
    .route("/api/health", get(health))
    .route("/api/about", get(about))
    .route("/api/updates/check", axum::routing::post(check_updates))
    .route("/api/session", get(session))
    .route("/api/me", get(me))
    .route("/api/me/name", axum::routing::put(rename))
    .route("/api/settings", get(get_settings).put(put_settings))
    .route("/api/people", get(people))
    .route("/api/projects", get(list_projects).post(create_project))
    .route("/api/projects/{id}", axum::routing::patch(patch_project).delete(delete_project))
    .route("/collab", get(collab::route))
    .route("/api/canvases", get(canvas::routes::list).post(canvas::routes::create))
    .route("/api/canvases/{id}", axum::routing::patch(canvas::routes::patch).delete(canvas::routes::delete))
    .route("/api/canvases/{id}/generation", get(canvas::routes::generation))
    .route("/api/canvases/{id}/duplicate", axum::routing::post(canvas::routes::duplicate))
    .route(
        "/api/canvases/{id}/template",
        axum::routing::put(canvas::templates::mark).delete(canvas::templates::unmark),
    )
    .route("/api/templates", get(canvas::templates::list))
    .route("/api/search", get(indexes::search_route))
    .route("/api/canvas-outlines", get(indexes::outlines_route))
    .route("/api/canvases/{id}/around", get(indexes::around_route))
    .route("/api/indexes/rebuild", axum::routing::post(indexes::rebuild_route))
    .route("/api/canvases/{id}/edits", get(canvas::history_routes::edits))
    .route("/api/canvases/{id}/deleted", get(canvas::trash::deleted))
    .route("/api/canvases/{id}/nodes/{node}/text", get(canvas::history_routes::text))
    .route("/api/canvases/{id}/nodes/{node}/history", get(canvas::history_routes::versions))
    .route("/api/canvases/{id}/nodes/{node}/history/{seq}", get(canvas::history_routes::version))
    .route("/api/canvases/{id}/nodes/{node}/restore", axum::routing::post(canvas::history_routes::restore))
    .route("/api/canvases/{id}/raw/{*rel}", get(canvas::files::raw))
    .route("/api/canvases/{id}/files", axum::routing::post(canvas::files::upload))
    .route("/api/canvases/{id}/deleted/{node}/restore", axum::routing::post(canvas::restore::restore_node))
    .route(
        "/api/canvases/{id}/deleted-files/{name}/restore",
        axum::routing::post(canvas::restore::restore_file),
    )
    .route("/api/issues/{folder}", get(canvas::issues::get).put(canvas::issues::put))
    .route("/api/icons/search", get(media::search))
    .route("/api/icons/set/{prefix}", get(media::set))
    .route("/api/image", get(media::image))
    .route(
        "/api/tokens",
        get(tokens::list_route).post(tokens::create_route).delete(tokens::revoke_all_route),
    )
    .route("/api/tokens/{id}", axum::routing::patch(tokens::rename_route).delete(tokens::revoke_route))
    .route("/api/notifications", get(notifications::route))
    .route("/api/needs-me", get(notifications::needs_me_route))
    .route("/api/trash", get(canvas::trash::list))
    .route("/api/trash/{id}/restore", axum::routing::post(canvas::trash::restore))
    .route("/api/trash/{id}", axum::routing::delete(canvas::trash::purge))
    .route("/api/trash/projects/{id}/restore", axum::routing::post(canvas::trash::restore_project))
    .route("/api/trash/projects/{id}", axum::routing::delete(canvas::trash::purge_project))
    .merge(host::routes::router())
    .fallback(|req: Request| async move { not_yet(req.method(), &req.uri().to_string()) })
    .layer(axum::middleware::from_fn_with_state(
        engine.clone(),
        |State(e): Shared, req: Request, next: axum::middleware::Next| host::read_only::layer(e, req, next),
    ))
    .layer(axum::middleware::from_fn(move |req: Request, next: axum::middleware::Next| {
        let engine = guarded.clone();
        async move {
            let url = req.uri().path_and_query().map_or(req.uri().path().to_string(), |p| p.as_str().to_string());
            let mut req = req;
            match guard(&engine, req.method(), &url, req.headers()) {
                Err(refused) => return refused,
                Ok(Some(agent)) => {
                    req.extensions_mut().insert(agent);
                }
                Ok(None) => {}
            }
            next.run(req).await
        }
    }))
    .with_state(engine)
}

/// The origin a page used, for the native guard (core `fromOwnOrigin`).
pub fn own_origin(headers: &HeaderMap, public: Option<&str>) -> bool {
    let Some(origin) = headers
        .get(header::ORIGIN)
        .and_then(|v| v.to_str().ok())
        .map(|o| o.split(',').next().unwrap_or("").trim().to_string())
    else {
        return true;
    };
    if origin == "null" {
        return false;
    }
    Some(&origin) == lanka_origin(headers).as_ref() || public.is_some_and(|p| crate::config::origin_of(p) == origin)
}

/// An engine on temp folders, and canvases in it (tests).
#[cfg(test)]
pub(crate) mod testing {
    use super::Engine;
    use super::canvas::format::{self, FolderDoc};

    pub fn open(dir: &std::path::Path) -> Engine {
        let env: crate::config::Env = [("LANKA_DB", dir.join("journal.sqlite")), ("LANKA_LIBRARY", dir.join("library"))]
            .into_iter()
            .map(|(k, v)| (k.to_string(), v.display().to_string()))
            .collect();
        Engine::open(&crate::config::engine_config(&env), &env).expect("an engine")
    }

    /// A canvas titled `title` in the project named `name`; its id.
    pub fn canvas_in(e: &Engine, project: &str, name: &str, title: &str) -> String {
        let mut f = e.folders.lock().expect("folders");
        let folder = f.project_folder(project, name).expect("a folder");
        let doc = FolderDoc {
            manifest: format::new_manifest(title, &format::iso_now_s()),
            bodies: Default::default(),
        };
        let id = f.create(&folder, &doc).expect("a canvas")["id"].as_str().expect("an id").to_string();
        drop(f);
        e.place(&id, project);
        id
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn files_are_what_pages_may_load() {
        assert!(file_load("/api/canvases/c1/raw/files/a.png"));
        assert!(file_load("/api/canvases/c1/comment-files/f1"));
        assert!(file_load("/api/image?url=x"));
        assert!(!file_load("/api/canvases/c1"));
        assert!(!file_load("/api/projects"));
    }
}
