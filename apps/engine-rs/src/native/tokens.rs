//! Agents' API tokens (`access/tokens.ts`, `access/routes/tokens.ts`): named, per person, for /api/v1 and /mcp; only a
//! sha256 is kept. Only the engine's person's tokens work. `guard_agent` is `guardRequests`' agent door.

use super::body::{self, Field, reply};
use super::canvas::format::js_date_ms;
use super::{Engine, db::iso};
use axum::body::Body;
use axum::extract::{Path, Request, State};
use axum::http::{HeaderMap, Response, StatusCode};
use base64::Engine as _;
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub const TOKEN_PREFIX: &str = "lk_";
/// core `TOKEN_DAYS`, `DEFAULT_TOKEN_DAYS`, `CONNECT_TOKEN_DAYS`.
pub const TOKEN_DAYS: [u64; 4] = [30, 90, 365, 0];
const DEFAULT_TOKEN_DAYS: i64 = 90;
const CONNECT_TOKEN_DAYS: i64 = 365;
const DAY_MS: i64 = 86_400_000;

/// Who made a token: the browser (none), Connect on another computer, or the solo app's own Claude Code.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Source {
    Browser,
    Connect,
    Local,
    /// A local CLI agent, stored as `local-<cli>`.
    LocalCli(&'static str),
}

/// The agent a token speaks for (`SessionUser.agent`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Agent {
    pub token_id: String,
    pub name: String,
    pub read_only: bool,
}

fn hash(token: &str) -> String {
    Sha256::digest(token.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

fn random(n: usize) -> Vec<u8> {
    let mut b = vec![0u8; n];
    getrandom::fill(&mut b).expect("random bytes");
    b
}

fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as i64
}

fn iso_ms(ms: i64) -> String {
    iso(UNIX_EPOCH + Duration::from_millis(ms.max(0) as u64))
}

struct Row {
    id: String,
    name: String,
    created_at: String,
    last_used_at: Option<String>,
    expires_at: Option<String>,
    scope: String,
    source: Option<String>,
    user_id: String,
}

const COLUMNS: &str = "id, name, created_at, last_used_at, expires_at, scope, source, user_id";

fn row(r: &rusqlite::Row) -> rusqlite::Result<Row> {
    Ok(Row {
        id: r.get(0)?,
        name: r.get(1)?,
        created_at: r.get(2)?,
        last_used_at: r.get(3)?,
        expires_at: r.get(4)?,
        scope: r.get(5)?,
        source: r.get(6)?,
        user_id: r.get(7)?,
    })
}

fn from_connect(source: Option<&str>) -> bool {
    matches!(source, Some("connect" | "local")) || source.is_some_and(|s| s.starts_with("local-"))
}

/// core `ApiToken`.
fn info(r: &Row) -> Value {
    let mut v = json!({ "id": r.id, "name": r.name, "createdAt": r.created_at });
    if let Some(t) = r.last_used_at.as_deref().filter(|t| !t.is_empty()) {
        v["lastUsedAt"] = json!(t);
    }
    if let Some(t) = r.expires_at.as_deref().filter(|t| !t.is_empty()) {
        v["expiresAt"] = json!(t);
    }
    if r.scope == "read" {
        v["readOnly"] = json!(true);
    }
    if from_connect(r.source.as_deref()) {
        v["connect"] = json!(true);
    }
    if r.source.as_deref() == Some("local") {
        v["local"] = json!(true);
        v["cli"] = json!("claude");
    } else if let Some(cli) = r.source.as_deref().and_then(|s| s.strip_prefix("local-")) {
        v["cli"] = json!(cli);
    }
    v
}

fn one(db: &Connection, id: &str) -> Option<Row> {
    db.query_row(&format!("SELECT {COLUMNS} FROM api_token WHERE id = ?1"), [id], row)
        .optional()
        .ok()
        .flatten()
}

/// The token itself, once, and its info; `days` 0 never expires (a Connect token gets a year).
pub fn create(db: &Connection, user_id: &str, name: &str, days: Option<i64>, read_only: bool, source: Source) -> (String, Value) {
    let id: String = random(6).iter().map(|b| format!("{b:02x}")).collect();
    let token = format!("{TOKEN_PREFIX}{}", base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(random(24)));
    let now = now_ms();
    let days = if source == Source::Browser {
        days.unwrap_or(DEFAULT_TOKEN_DAYS)
    } else {
        CONNECT_TOKEN_DAYS
    };
    let expires = (days > 0).then(|| iso_ms(now + days * DAY_MS));
    let source = match source {
        Source::Browser => None,
        Source::Connect => Some("connect".to_string()),
        Source::Local => Some("local".to_string()),
        Source::LocalCli(cli) => Some(format!("local-{cli}")),
    };
    let _ = db.execute(
        "INSERT INTO api_token (id, user_id, name, hash, created_at, expires_at, scope, source) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![
            id,
            user_id,
            name,
            hash(&token),
            iso_ms(now),
            expires,
            if read_only { "read" } else { "write" },
            source
        ],
    );
    let made = one(db, &id).map(|r| info(&r)).unwrap_or(Value::Null);
    (token, made)
}

/// One of the person's own tokens gets a new name.
pub fn rename(db: &Connection, id: &str, user_id: &str, name: &str) -> Option<Value> {
    let n = db
        .execute("UPDATE api_token SET name = ?1 WHERE id = ?2 AND user_id = ?3", params![name, id, user_id])
        .unwrap_or(0);
    (n > 0).then(|| one(db, id).map(|r| info(&r))).flatten()
}

pub fn list(db: &Connection, user_id: &str) -> Vec<Value> {
    let Ok(mut q) = db.prepare(&format!("SELECT {COLUMNS} FROM api_token WHERE user_id = ?1 ORDER BY created_at DESC")) else {
        return Vec::new();
    };
    q.query_map([user_id], row)
        .map(|rows| rows.flatten().filter(supported_source).map(|r| info(&r)).collect())
        .unwrap_or_default()
}

fn supported_source(r: &Row) -> bool {
    r.source.as_deref().and_then(|s| s.strip_prefix("local-")).is_none_or(|cli| cli == "codex")
}

/// One of the person's own tokens; whether it went.
pub fn revoke(db: &Connection, id: &str, user_id: &str) -> bool {
    db.execute("DELETE FROM api_token WHERE id = ?1 AND user_id = ?2", params![id, user_id])
        .unwrap_or(0)
        > 0
}

/// All of a person's tokens; the ids that went.
pub fn revoke_all(db: &Connection, user_id: &str) -> Vec<String> {
    let ids: Vec<String> = db
        .prepare("SELECT id FROM api_token WHERE user_id = ?1")
        .and_then(|mut q| q.query_map([user_id], |r| r.get(0)).map(|rows| rows.flatten().collect()))
        .unwrap_or_default();
    let _ = db.execute("DELETE FROM api_token WHERE user_id = ?1", [user_id]);
    ids
}

/// A live token of the person's, by `where` (`t.hash = ?` or `t.id = ?`).
fn find(db: &Connection, person: &str, by_id: bool, value: &str) -> Option<Row> {
    let column = if by_id { "id" } else { "hash" };
    let r = db
        .query_row(&format!("SELECT {COLUMNS} FROM api_token WHERE {column} = ?1"), [value], row)
        .optional()
        .ok()
        .flatten()?;
    let expired = r
        .expires_at
        .as_deref()
        .filter(|t| !t.is_empty())
        .is_some_and(|t| js_date_ms(t).is_some_and(|ms| ms <= now_ms()));
    (r.user_id == person && !expired && supported_source(&r)).then_some(r)
}

fn agent_of(r: &Row) -> Agent {
    Agent {
        token_id: r.id.clone(),
        name: r.name.clone(),
        read_only: r.scope == "read",
    }
}

/// A use: the last use, coarse (a minute); a Connect token's year starts again, once a day.
fn used(db: &Connection, r: &Row) -> Agent {
    let now = now_ms();
    let last = r.last_used_at.as_deref().filter(|t| !t.is_empty()).and_then(js_date_ms);
    if last.is_none_or(|l| now - l > 60_000) {
        let _ = db.execute("UPDATE api_token SET last_used_at = ?1 WHERE id = ?2", params![iso_ms(now), r.id]);
    }
    let year = now + CONNECT_TOKEN_DAYS * DAY_MS;
    let expires = r.expires_at.as_deref().filter(|t| !t.is_empty()).map(|t| js_date_ms(t).unwrap_or(i64::MIN));
    if from_connect(r.source.as_deref()) && expires.is_none_or(|e| year - e > DAY_MS) {
        let _ = db.execute("UPDATE api_token SET expires_at = ?1 WHERE id = ?2", params![iso_ms(year), r.id]);
    }
    agent_of(r)
}

/// The agent behind a token; None for unknown, expired or someone else's.
pub fn resolve(db: &Connection, person: &str, token: &str) -> Option<Agent> {
    if !token.starts_with(TOKEN_PREFIX) {
        return None;
    }
    find(db, person, false, &hash(token)).map(|r| used(db, &r))
}

/// The solo app's own Claude Code (`Lanka --hook`, and `Lanka --mcp` without `--as`): the newest token Connect made here.
pub fn local_agent(db: &Connection, person: &str) -> Option<Agent> {
    local_agent_as(db, person, None)
}

/// The agent of a CLI on this computer (`Lanka --mcp --as <cli>`): its newest token; none or `claude` is Claude Code's.
pub fn local_agent_as(db: &Connection, person: &str, cli: Option<&str>) -> Option<Agent> {
    let source = match cli {
        None | Some("claude") => "local".to_string(),
        Some(c) => format!("local-{c}"),
    };
    let ids: Vec<String> = db
        .prepare("SELECT id FROM api_token WHERE source = ?1 ORDER BY created_at DESC, rowid DESC")
        .and_then(|mut q| q.query_map([source], |r| r.get(0)).map(|rows| rows.flatten().collect()))
        .unwrap_or_default();
    ids.iter().find_map(|id| find(db, person, true, id)).map(|r| used(db, &r))
}

/// The same, by the token's id; not a use.
pub fn agent_user(db: &Connection, person: &str, id: &str) -> Option<Agent> {
    find(db, person, true, id).map(|r| agent_of(&r))
}

impl Engine {
    /// What goes with a revoked token (`tokens.onRevoked`): its own read marks.
    pub(crate) fn tokens_revoked(&self, ids: &[String]) {
        self.agents_around.emit(super::agents::Event::Wake);
        for id in ids {
            self.forget_token_reads(id);
            self.watch_forget_token(id);
            self.ring_forget_token(id);
            self.chat_end_for(id);
        }
    }
}

/// `guardRequests`' agent door on /api/v1: a bearer token, or the local agent with the app's key. The agent a request
/// speaks for, or the 401 Fastify gives; None when it is neither (a browser session).
#[allow(clippy::result_large_err)]
pub fn guard_agent(engine: &Engine, token: Option<&str>, headers: &HeaderMap, url: &str) -> Result<Option<Agent>, Response<Body>> {
    let person = engine.person_id();
    let agent = {
        let db = engine.db.lock().expect("db");
        match token {
            Some(t) => resolve(&db, &person, t),
            None => {
                let from_app = engine.config.engine_key.as_deref().is_some_and(|k| crate::edge::holds_engine_key(headers, k));
                if !from_app {
                    return Ok(None);
                }
                local_agent(&db, &person)
            }
        }
    };
    if agent.is_none() {
        let error = if token.is_some() {
            "Unknown, expired or revoked API token"
        } else {
            "Connect Claude Code in Lanka first"
        };
        return Err(reply(401, &json!({ "error": error })));
    }
    let Some(a) = &agent else { return Ok(agent) };
    if !engine.agents_around.spend(&a.token_id) {
        let mut r = reply(429, &json!({ "error": super::agents::OVER_BUDGET }));
        r.headers_mut().insert("retry-after", "60".parse().expect("a header"));
        return Err(r);
    }
    let path = url.strip_prefix("/api/v1").unwrap_or("");
    if !["/attention", "/compacting"].iter().any(|p| path.starts_with(p)) {
        engine.clear_attention_of(&a.token_id);
    }
    Ok(agent)
}

// --- Routes: your own tokens (browser session only) ---

type Shared = State<Arc<Engine>>;

const NAME: Field = Field::Str {
    min: 1,
    max: 40,
    nonblank: false,
};

fn no_content() -> Response<Body> {
    let mut r = Response::new(Body::empty());
    *r.status_mut() = StatusCode::NO_CONTENT;
    r
}

pub async fn list_route(State(e): Shared) -> Response<Body> {
    let person = e.person_id();
    let listed = list(&e.db.lock().expect("db"), &person);
    let e2 = e.clone();
    let tokens = tokio::task::spawn_blocking(move || {
        listed
            .into_iter()
            .map(|mut t| {
                let state = t["id"].as_str().map(|id| e2.listen_state(id)).unwrap_or_default();
                if let Some(o) = t.as_object_mut() {
                    o.extend(state);
                }
                t
            })
            .collect::<Vec<_>>()
    })
    .await
    .unwrap_or_default();
    reply(200, &json!({ "tokens": tokens }))
}

pub async fn create_route(State(e): Shared, req: Request) -> Response<Body> {
    let (parts, body) = req.into_parts();
    let fields = [("name", NAME), ("days", Field::NumEnum(&TOKEN_DAYS)), ("readOnly", Field::Bool)];
    let b = match body::parse(&parts.headers, body).await.and_then(|v| body::check_object(&v, &fields, &["name"])) {
        Ok(b) => b,
        Err(f) => return f.reply(),
    };
    let name = super::text::js_trim(b["name"].as_str().unwrap_or(""));
    let name = if name.is_empty() { "Agent" } else { name };
    let days = b.get("days").and_then(Value::as_i64);
    let read_only = b.get("readOnly").and_then(Value::as_bool).unwrap_or(false);
    let person = e.person_id();
    let (token, made) = create(&e.db.lock().expect("db"), &person, name, days, read_only, Source::Browser);
    reply(201, &json!({ "token": token, "info": made }))
}

pub async fn rename_route(State(e): Shared, Path(id): Path<String>, req: Request) -> Response<Body> {
    let (parts, body) = req.into_parts();
    let b = match body::parse(&parts.headers, body)
        .await
        .and_then(|v| body::check_object(&v, &[("name", NAME)], &["name"]))
    {
        Ok(b) => b,
        Err(f) => return f.reply(),
    };
    let name = super::text::js_trim(b["name"].as_str().unwrap_or(""));
    if name.is_empty() {
        return reply(400, &json!({ "error": "Give it a name" }));
    }
    let person = e.person_id();
    let renamed = rename(&e.db.lock().expect("db"), &id, &person, name);
    match renamed {
        Some(t) => {
            let name = t["name"].as_str().unwrap_or("").to_string();
            let e2 = e.clone();
            let mut t = t;
            let state = tokio::task::spawn_blocking(move || {
                e2.chat_rename_agent(&id, &name);
                e2.listen_state(&id)
            })
            .await
            .unwrap_or_default();
            if let Some(o) = t.as_object_mut() {
                o.extend(state);
            }
            reply(200, &t)
        }
        None => reply(404, &json!({ "error": "No such token" })),
    }
}

pub async fn revoke_all_route(State(e): Shared) -> Response<Body> {
    let person = e.person_id();
    let ids = revoke_all(&e.db.lock().expect("db"), &person);
    let n = ids.len();
    let e2 = e.clone();
    let _ = tokio::task::spawn_blocking(move || e2.tokens_revoked(&ids)).await;
    reply(200, &json!({ "revoked": n }))
}

pub async fn revoke_route(State(e): Shared, Path(id): Path<String>) -> Response<Body> {
    let person = e.person_id();
    if !revoke(&e.db.lock().expect("db"), &id, &person) {
        return reply(404, &json!({ "error": "No such token" }));
    }
    let e2 = e.clone();
    let _ = tokio::task::spawn_blocking(move || e2.tokens_revoked(&[id])).await;
    no_content()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn db() -> Connection {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE api_token (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, hash TEXT NOT NULL UNIQUE,
             created_at TEXT NOT NULL, last_used_at TEXT, expires_at TEXT, scope TEXT NOT NULL DEFAULT 'write', source TEXT);",
        )
        .unwrap();
        db
    }

    #[test]
    fn a_token_is_shown_once_and_kept_as_its_hash() {
        let db = db();
        let (token, made) = create(&db, "P", "Claude", Some(30), false, Source::Browser);
        assert!(token.starts_with("lk_") && token.len() == 35);
        assert_eq!(made["name"], "Claude");
        let days = (js_date_ms(made["expiresAt"].as_str().unwrap()).unwrap() - js_date_ms(made["createdAt"].as_str().unwrap()).unwrap()) / DAY_MS;
        assert_eq!(days, 30);
        let kept: String = db.query_row("SELECT hash FROM api_token", [], |r| r.get(0)).unwrap();
        assert_eq!(kept, hash(&token));
        assert_eq!(
            resolve(&db, "P", &token),
            Some(Agent {
                token_id: made["id"].as_str().unwrap().into(),
                name: "Claude".into(),
                read_only: false
            })
        );
        assert!(list(&db, "P")[0]["lastUsedAt"].is_string());
        assert_eq!(resolve(&db, "Q", &token), None);
        assert_eq!(resolve(&db, "P", "lk_nope"), None);
    }

    #[test]
    fn read_only_never_expiring_and_connect_tokens() {
        let db = db();
        let (_, r) = create(&db, "P", "Reader", Some(0), true, Source::Browser);
        assert_eq!(r.get("expiresAt"), None);
        assert_eq!(r["readOnly"], true);
        let (_, l) = create(&db, "P", "Claude Code", None, false, Source::Local);
        assert_eq!((l["connect"].clone(), l["local"].clone()), (json!(true), json!(true)));
        assert_eq!(local_agent(&db, "P").map(|a| a.name), Some("Claude Code".into()));
        assert_eq!(local_agent(&db, "Q"), None);
        assert_eq!(revoke_all(&db, "P").len(), 2);
        assert!(list(&db, "P").is_empty());
    }

    #[test]
    fn each_cli_here_has_its_own_agent() {
        let db = db();
        let name = |a: Option<Agent>| a.map(|a| a.name);
        let (_, claude) = create(&db, "P", "Claude Code on this computer", None, false, Source::Local);
        assert_eq!(name(local_agent_as(&db, "P", Some("codex"))), None);
        let (_, codex) = create(&db, "P", "Codex CLI on this computer", None, false, Source::LocalCli("codex"));
        create(&db, "P", "Antigravity CLI on this computer", None, false, Source::LocalCli("antigravity"));
        assert_eq!(name(local_agent_as(&db, "P", Some("codex"))), Some("Codex CLI on this computer".into()));
        assert_eq!(local_agent_as(&db, "P", Some("antigravity")), None);
        assert_eq!(list(&db, "P").len(), 2);
        // No `--as` (an older entry) and hooks stay Claude Code's, whatever was connected after it
        assert_eq!(name(local_agent_as(&db, "P", None)), Some("Claude Code on this computer".into()));
        assert_eq!(name(local_agent(&db, "P")), Some("Claude Code on this computer".into()));
        assert_eq!(name(local_agent_as(&db, "P", Some("claude"))), Some("Claude Code on this computer".into()));
        assert_eq!(name(local_agent_as(&db, "Q", Some("codex"))), None);
        // Only Claude Code's token is `local` (the plugin's, the headless runner's); all are Connect tokens with their `cli`
        assert_eq!((claude["local"].clone(), claude["cli"].clone()), (json!(true), json!("claude")));
        assert_eq!(
            (codex.get("local"), codex["cli"].clone(), codex["connect"].clone()),
            (None, json!("codex"), json!(true))
        );
        assert!(codex["expiresAt"].is_string());
    }
}
