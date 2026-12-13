//! The Git board (`git/repo-board.ts`): a project's linked repository. Hosts mostly can't reach a LAN, so Lanka polls with
//! conditional requests, one at a time, keeps each trimmed answer in `repo_cache`, and works out CI, alerts, chips and
//! items from it. Tokens are sealed and never leave the engine. This file holds the rows, the cache, the polling and
//! linking; `reading.rs` the board, chips and files; `write.rs` write-back.

use super::gitcore::{self as core, GITHUB_WEB, Spec};
use super::github::{self, Answer, Ask, FEEDS, Link, Pacing, Rate};
use super::{now_ms, parse_ms};
use crate::native::Engine;
use rusqlite::types::Value as Sql;
use rusqlite::{OptionalExtension, params};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};

pub struct RepoError(pub String, pub u16);

impl RepoError {
    pub fn new(m: impl Into<String>) -> RepoError {
        RepoError(m.into(), 400)
    }
}

pub const S: i64 = 1000;
pub const M: i64 = 60 * S;
pub const H: i64 = 60 * M;
pub const WATCH_MS: i64 = 5 * M;
pub const REFRESH_GAP_MS: i64 = 15 * S;
const EXPIRY_WARN_MS: i64 = 14 * 24 * H;
const RECENT_PULL_MS: i64 = 14 * 24 * H;
const MAX_BACKOFF_MS: i64 = 15 * M;
pub const WRITES_MAX: usize = 20;
pub const WRITES_WINDOW: i64 = 10 * M;

#[derive(Default)]
pub struct Live {
    pub next: HashMap<String, i64>,
    pub watched_until: i64,
    pub paused_until: i64,
    pub backoff: i64,
    pub poll_interval: i64,
    pub last_refresh: i64,
    pub lookups: Vec<i64>,
    pub writes: Vec<i64>,
}

/// What the board keeps in memory: schedules, the anonymous budget, and the one host call at a time.
#[derive(Default)]
pub struct Git {
    pub live: Mutex<HashMap<String, Live>>,
    pub anon_rate: Mutex<Option<Rate>>,
    pub anon_paused: Mutex<i64>,
    pub gate: tokio::sync::Mutex<()>,
    pub tick_turn: tokio::sync::Mutex<()>,
    pub polls: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
    pub sources: Mutex<HashSet<String>>,
    pub file_passes: Mutex<HashSet<String>>,
    pub files_wanted: Mutex<HashSet<String>>,
    pub auto_wanted: Mutex<HashSet<String>>,
}

#[derive(Debug, Clone)]
pub struct Row {
    pub id: String,
    pub project_id: String,
    pub owner: String,
    pub name: String,
    pub branch: String,
    pub html_url: String,
    pub private: i64,
    pub preset: String,
    pub auth: String,
    pub secret: Option<String>,
    pub feeds: String,
    pub missing: String,
    pub status: String,
    pub message: Option<String>,
    pub ci: String,
    pub head_sha: Option<String>,
    pub notified_sha: Option<String>,
    pub alerted: Option<String>,
    pub token_expires_at: Option<String>,
    pub rate: Option<String>,
    pub linked_by: String,
    pub linked_at: String,
    pub synced_at: Option<String>,
    pub provider: String,
    pub host_id: Option<String>,
    pub web_base: String,
    pub path: Option<String>,
    pub credential_kind: String,
    pub write_secret: Option<String>,
    pub write_by: Option<String>,
    pub write_at: Option<String>,
    pub write_expires_at: Option<String>,
    pub write_missing: String,
}

fn row_of(r: &rusqlite::Row) -> rusqlite::Result<Row> {
    Ok(Row {
        id: r.get("id")?,
        project_id: r.get("project_id")?,
        owner: r.get("owner")?,
        name: r.get("name")?,
        branch: r.get("branch")?,
        html_url: r.get("html_url")?,
        private: r.get("private")?,
        preset: r.get("preset")?,
        auth: r.get("auth")?,
        secret: r.get("secret")?,
        feeds: r.get("feeds")?,
        missing: r.get("missing")?,
        status: r.get("status")?,
        message: r.get("message")?,
        ci: r.get("ci")?,
        head_sha: r.get("head_sha")?,
        notified_sha: r.get("notified_sha")?,
        alerted: r.get("alerted")?,
        token_expires_at: r.get("token_expires_at")?,
        rate: r.get("rate")?,
        linked_by: r.get("linked_by")?,
        linked_at: r.get("linked_at")?,
        synced_at: r.get("synced_at")?,
        provider: r.get("provider")?,
        host_id: r.get("host_id")?,
        web_base: r.get("web_base")?,
        path: r.get("path")?,
        credential_kind: r.get("credential_kind")?,
        write_secret: r.get("write_secret")?,
        write_by: r.get("write_by")?,
        write_at: r.get("write_at")?,
        write_expires_at: r.get("write_expires_at")?,
        write_missing: r.get::<_, Option<String>>("write_missing")?.unwrap_or_else(|| "[]".into()),
    })
}

pub fn tv(s: &str) -> Sql {
    Sql::Text(s.to_string())
}

pub fn ov(s: Option<&str>) -> Sql {
    s.map_or(Sql::Null, tv)
}

pub fn hash_of(s: &str) -> String {
    Sha256::digest(s.as_bytes()).iter().map(|b| format!("{b:02x}")).collect::<String>()[..32].to_string()
}

pub fn feeds_of(s: &str) -> Value {
    serde_json::from_str(s).unwrap_or_else(|_| json!({}))
}

pub fn strings_of(s: &str) -> Vec<String> {
    serde_json::from_str::<Vec<String>>(s).unwrap_or_default()
}

pub fn rate_of(r: &Row) -> Option<Rate> {
    let v: Value = serde_json::from_str(r.rate.as_deref()?).ok()?;
    Some(Rate {
        limit: v["limit"].as_i64()?,
        remaining: v["remaining"].as_i64()?,
        used: v["used"].as_i64()?,
        reset: v["reset"].as_i64()?,
    })
}

pub fn rate_json(r: &Rate) -> Value {
    json!({ "limit": r.limit, "remaining": r.remaining, "used": r.used, "reset": r.reset })
}

#[derive(Debug)]
pub enum Outcome {
    Changed,
    Same,
    Off(Option<String>),
    Auth,
    Gone,
    Limited(i64),
    Error(String),
}

#[derive(Debug, Clone)]
pub struct Plan {
    pub key: String,
    pub feed: &'static str,
    pub arg: Option<String>,
}

fn plan(key: &str, feed: &'static str, arg: Option<String>) -> Plan {
    Plan {
        key: key.to_string(),
        feed,
        arg,
    }
}

pub struct Failure {
    pub status: &'static str,
    pub message: String,
    pub until: Option<i64>,
}

/// Linking on a registered host whose provider hasn't shipped.
pub fn cant_read(kind: &str) -> String {
    format!(
        "Lanka can't read {} hosts, it only keeps their links. A board needs GitHub, GitLab, Gitea or Forgejo.",
        core::kind_label(kind)
    )
}

impl Engine {
    // --- Rows and cache ---

    pub fn git_row(&self, project_id: &str) -> Option<Row> {
        self.db
            .lock()
            .expect("db")
            .query_row("SELECT * FROM project_repo WHERE project_id = ?1", [project_id], row_of)
            .optional()
            .ok()
            .flatten()
    }

    pub fn git_rows(&self) -> Vec<Row> {
        let db = self.db.lock().expect("db");
        let mut st = db.prepare("SELECT * FROM project_repo ORDER BY linked_at").expect("a query");
        st.query_map([], row_of).expect("rows").flatten().collect()
    }

    pub fn git_set(&self, id: &str, patch: &[(&str, Sql)]) {
        if patch.is_empty() {
            return;
        }
        let sets = patch.iter().map(|(k, _)| format!("{k} = ?")).collect::<Vec<_>>().join(", ");
        let mut values: Vec<Sql> = patch.iter().map(|(_, v)| v.clone()).collect();
        values.push(tv(id));
        let _ = self
            .db
            .lock()
            .expect("db")
            .execute(&format!("UPDATE project_repo SET {sets} WHERE id = ?"), rusqlite::params_from_iter(values));
    }

    pub fn git_cached(&self, repo_id: &str, key: &str) -> Option<Value> {
        let body: Option<String> = self
            .db
            .lock()
            .expect("db")
            .query_row("SELECT body FROM repo_cache WHERE repo_id = ?1 AND key = ?2", params![repo_id, key], |r| {
                r.get(0)
            })
            .optional()
            .ok()
            .flatten();
        serde_json::from_str(&body?).ok()
    }

    pub fn git_cached_list(&self, repo_id: &str, key: &str) -> Vec<Value> {
        self.git_cached(repo_id, key).and_then(|v| v.as_array().cloned()).unwrap_or_default()
    }

    pub fn git_cache_meta(&self, repo_id: &str, key: &str) -> Option<(String, Option<String>, String)> {
        self.db
            .lock()
            .expect("db")
            .query_row(
                "SELECT path, etag, hash FROM repo_cache WHERE repo_id = ?1 AND key = ?2",
                params![repo_id, key],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()
            .ok()
            .flatten()
    }

    /// Keeps an answer; true when it differs from the one kept.
    pub fn git_store(&self, repo_id: &str, key: &str, path: &str, etag: Option<&str>, body: &Value) -> bool {
        let text = body.to_string();
        let hash = hash_of(&text);
        let before = self.git_cache_meta(repo_id, key);
        let _ = self.db.lock().expect("db").execute(
            "INSERT INTO repo_cache (repo_id, key, path, etag, body, hash, fetched_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT (repo_id, key) DO UPDATE SET path = excluded.path, etag = excluded.etag, body = excluded.body, hash = excluded.hash, fetched_at = excluded.fetched_at",
            params![repo_id, key, path, etag, text, hash, super::iso_ms(now_ms())],
        );
        before.map(|b| b.2) != Some(hash)
    }

    pub fn git_live<R>(&self, id: &str, f: impl FnOnce(&mut Live) -> R) -> R {
        let mut all = self.git.live.lock().expect("live");
        f(all.entry(id.to_string()).or_default())
    }

    // --- Hosts and what a row says about itself ---

    pub fn git_token_of(&self, row: &Row) -> Option<String> {
        if row.credential_kind == "host" {
            return self.git_host_token(row.host_id.as_deref());
        }
        self.git_sealer().open(row.secret.as_deref()?)
    }

    pub fn git_path_of(&self, row: &Row) -> String {
        row.path.clone().unwrap_or_else(|| format!("{}/{}", row.owner, row.name))
    }

    pub fn git_host_info(&self, row: &Row) -> Value {
        if let Some(h) = self.git_host(row.host_id.as_deref()) {
            return json!({ "kind": h.kind, "name": h.name, "webBase": h.web_base });
        }
        if row.provider == "github" && row.web_base == GITHUB_WEB {
            return core::github_host();
        }
        json!({ "kind": row.provider, "name": row.web_base.trim_start_matches("https://").trim_start_matches("http://"), "webBase": row.web_base })
    }

    pub fn git_words_of(&self, row: &Row) -> Value {
        let name = self.git_host_info(row)["name"].as_str().unwrap_or("").to_string();
        core::words(&row.provider, Some(&name))
    }

    pub fn git_spec_of(&self, row: &Row) -> Spec {
        Spec {
            kind: row.provider.clone(),
            web_base: row.web_base.clone(),
            path: self.git_path_of(row),
        }
    }

    pub fn git_link_of(&self, row: &Row) -> Link {
        let api = self
            .git_host(row.host_id.as_deref())
            .and_then(|h| h.api_base)
            .filter(|a| !a.is_empty())
            .unwrap_or_else(|| github::api_for(&row.provider, &row.web_base, self.config.github_api.as_deref()));
        Link {
            spec: self.git_spec_of(row),
            api_base: api,
            branch: row.branch.clone(),
        }
    }

    pub fn git_has_provider(&self, kind: &str) -> bool {
        kind != "git"
    }

    pub fn git_summary_of(&self, row: &Row) -> Value {
        json!({ "repo": self.git_path_of(row), "branch": row.branch, "status": row.status, "ci": row.ci, "host": self.git_host_info(row), "words": self.git_words_of(row) })
    }

    pub fn git_user_name(&self, id: &str) -> Option<String> {
        let p = self.person.lock().expect("person");
        (p.info.id == id).then(|| p.info.name.clone())
    }

    // --- Polling ---

    /// Polls every due feed of every linked repo, one request at a time.
    pub async fn git_tick(&self) {
        let Ok(_turn) = self.git.tick_turn.try_lock() else { return };
        for row in self.git_rows() {
            self.git_poll(&row.project_id, false).await;
        }
        let wanted: Vec<String> = self.git.files_wanted.lock().expect("wanted").drain().collect();
        for p in wanted {
            self.git_check_files(&p).await;
        }
    }

    pub async fn git_poll(&self, project_id: &str, force: bool) {
        let Some(row) = self.git_row(project_id) else { return };
        let lock = self.git.polls.lock().expect("polls").entry(row.id.clone()).or_default().clone();
        let Ok(_run) = lock.try_lock() else {
            let _wait = lock.lock().await;
            return;
        };
        self.git_poll_row(row, force).await;
    }

    fn git_every(&self, feed: &str, row: &Row, watched: bool, runs: &[Value]) -> i64 {
        let poll_interval = self.git_live(&row.id, |s| s.poll_interval);
        let mut ms = if row.auth == "none" {
            match feed {
                "runs" | "pulls" | "commits" => {
                    if watched {
                        5 * M
                    } else {
                        15 * M
                    }
                }
                "statuses" => 15 * M,
                _ => H,
            }
        } else {
            match feed {
                "runs" => {
                    if watched {
                        if runs.iter().any(|r| r["status"].as_str() != Some("completed")) {
                            30 * S
                        } else {
                            M
                        }
                    } else {
                        15 * M
                    }
                }
                "pulls" | "issues" | "commits" | "statuses" => {
                    if watched {
                        M
                    } else {
                        15 * M
                    }
                }
                "events" => (if watched { M } else { 15 * M }).max(poll_interval * S),
                "pullCommits" => {
                    if watched {
                        5 * M
                    } else {
                        H
                    }
                }
                _ => {
                    if watched {
                        10 * M
                    } else {
                        H
                    }
                }
            }
        };
        let rate = if row.auth == "none" {
            *self.git.anon_rate.lock().expect("rate")
        } else {
            rate_of(row)
        };
        if rate.is_some_and(|r| (r.remaining as f64) < r.limit as f64 * 0.2) {
            ms *= 2;
        }
        ms
    }

    pub fn git_head_of(&self, row: &Row) -> Option<String> {
        if let Some(c) = self.git_cached_list(&row.id, "commits").first() {
            return c["sha"].as_str().map(str::to_string);
        }
        if let Some(b) = self
            .git_cached_list(&row.id, "branches")
            .iter()
            .find(|b| b["name"].as_str() == Some(&row.branch))
        {
            return b["sha"].as_str().map(str::to_string);
        }
        let run = self
            .git_cached_list(&row.id, "runs")
            .into_iter()
            .find(|r| r["branch"].as_str() == Some(&row.branch) && !matches!(r["event"].as_str(), Some("pull_request" | "pull_request_target")));
        let push = self
            .git_cached_list(&row.id, "events")
            .into_iter()
            .find(|p| p["ref"].as_str() == Some(&format!("refs/heads/{}", row.branch)));
        if let (Some(run), Some(push)) = (&run, &push) {
            let (at, started) = (parse_ms(push["at"].as_str().unwrap_or("")), parse_ms(run["startedAt"].as_str().unwrap_or("")));
            let newer = matches!((at, started), (Some(a), Some(s)) if a > s);
            return if newer { push["head"].as_str() } else { run["sha"].as_str() }.map(str::to_string);
        }
        run.and_then(|r| r["sha"].as_str().map(str::to_string))
            .or_else(|| push.and_then(|p| p["head"].as_str().map(str::to_string)))
    }

    fn git_plan(&self, row: &Row, feeds: &Value) -> Vec<Plan> {
        let on = |k: &str| feeds[k].as_bool().unwrap_or(false);
        let anon = row.auth == "none";
        let mut out = vec![plan("repo", "repo", None)];
        if on("runs") {
            out.push(plan("runs", "runs", None));
        }
        if on("pulls") {
            out.push(plan("pulls", "pulls", None));
        }
        if on("issues") {
            out.push(plan("issues", "issues", None));
        }
        let pulls = self.git_cached_list(&row.id, "pulls");
        if on("commits") {
            out.push(plan("commits", "commits", Some(row.branch.clone())));
        } else {
            if on("events") {
                out.push(plan("events", "events", None));
            }
            if on("pulls") && !anon {
                let since = now_ms() - RECENT_PULL_MS;
                for p in pulls
                    .iter()
                    .filter(|p| p["state"].as_str() != Some("closed") && parse_ms(p["updatedAt"].as_str().unwrap_or("")).is_some_and(|t| t >= since))
                    .take(5)
                {
                    let n = p["number"].to_string();
                    out.push(plan(&format!("pullCommits:{n}"), "pullCommits", Some(n)));
                }
            }
        }
        if on("statuses") {
            let mut heads: Vec<String> = vec![];
            let mut add = |s: Option<String>| {
                if let Some(s) = s.filter(|s| !s.is_empty())
                    && !heads.contains(&s)
                {
                    heads.push(s);
                }
            };
            add(self.git_head_of(row));
            if !anon {
                for p in pulls.iter().filter(|p| p["state"].as_str() == Some("open")).take(5) {
                    add(p["headSha"].as_str().map(str::to_string));
                }
            }
            for sha in heads {
                out.push(plan(&format!("statuses:{sha}"), "statuses", Some(sha)));
            }
        }
        if on("releases") {
            out.push(plan("releases", "releases", None));
        } else if on("tags") {
            out.push(plan("tags", "tags", None));
        }
        if on("branches") {
            out.push(plan("branches", "branches", None));
        }
        out
    }

    fn git_ask(p: &Plan) -> Ask {
        Ask {
            feed: FEEDS.iter().find(|f| **f == p.feed).copied().unwrap_or("repo"),
            arg: p.arg.clone(),
        }
    }

    /// One request through the provider: stores a changed answer, and records pacing and the token's expiry.
    pub async fn git_fetch(&self, row: &mut Row, token: Option<&str>, p: &Plan, use_etag: bool) -> Outcome {
        if !self.git_has_provider(&row.provider) {
            return Outcome::Error("This kind of Git host is not available in this Lanka.".into());
        }
        let link = self.git_link_of(row);
        let ask = Self::git_ask(p);
        let target = github::feed_target(&link, &ask);
        let before = self.git_cache_meta(&row.id, &p.key);
        let old = p.feed == "pulls" && !self.git_cached_list(&row.id, &p.key).iter().all(|x| x["notes"].is_array());
        let etag = if use_etag && !old && before.as_ref().is_some_and(|b| b.0 == target) {
            before.and_then(|b| b.1)
        } else {
            None
        };
        let reply = {
            let _gate = self.git.gate.lock().await;
            github::fetch(&link, token, &ask, etag.as_deref()).await
        };
        self.git_record_pacing(row, &reply.pacing);
        match reply.answer {
            Answer::Body(body, etag) => {
                if self.git_store(&row.id, &p.key, &target, etag.as_deref(), &body) {
                    Outcome::Changed
                } else {
                    Outcome::Same
                }
            }
            Answer::Same => Outcome::Same,
            Answer::Off(m) => Outcome::Off(m),
            Answer::Auth => Outcome::Auth,
            Answer::Gone => Outcome::Gone,
            Answer::Limited(u) => Outcome::Limited(u),
            Answer::Error(m) => Outcome::Error(m),
        }
    }

    pub fn git_record_pacing(&self, row: &mut Row, m: &Pacing) {
        if row.auth == "none" {
            if let Some(r) = m.rate {
                *self.git.anon_rate.lock().expect("rate") = Some(r);
            }
            return;
        }
        let mut patch: Vec<(&str, Sql)> = vec![];
        if let Some(r) = &m.rate {
            let text = rate_json(r).to_string();
            row.rate = Some(text.clone());
            patch.push(("rate", Sql::Text(text)));
        }
        if let Some(t) = &m.token_expires
            && Some(t) != row.token_expires_at.as_ref()
        {
            row.token_expires_at = Some(t.clone());
            patch.push(("token_expires_at", tv(t)));
        }
        if let Some(i) = m.poll_interval {
            self.git_live(&row.id, |s| s.poll_interval = i);
        }
        self.git_set(&row.id, &patch);
    }

    async fn git_poll_row(&self, mut row: Row, force: bool) {
        let now = now_ms();
        if !self.project_exists(&row.project_id) {
            return;
        }
        if row.status == "auth" && !force {
            return;
        }
        let (paused, anon_paused) = (self.git_live(&row.id, |s| s.paused_until), *self.git.anon_paused.lock().expect("paused"));
        if !force && (paused > now || (row.auth == "none" && anon_paused > now)) {
            return;
        }
        let token = self.git_token_of(&row);
        if row.auth == "token" && token.is_none() {
            let message = if row.credential_kind == "host" {
                "The host's token is gone. An admin can set it on Hosting → Git, or paste a token here."
            } else {
                "Lanka can't read this token any more. Paste it again."
            };
            return self.git_settle(
                row,
                Some(Failure {
                    status: "auth",
                    message: message.into(),
                    until: None,
                }),
                false,
            );
        }
        let mut feeds = feeds_of(&row.feeds);
        let mut missing: Vec<String> = strings_of(&row.missing);
        let host = self.git_words_of(&row)["host"].as_str().unwrap_or("").to_string();
        let mut changed = false;
        let mut asked = 0;
        let mut failure: Option<Failure> = None;
        let plan = self.git_plan(&row, &feeds);
        for p in &plan {
            if !force && self.git_live(&row.id, |s| s.next.get(&p.key).copied().unwrap_or(0)) > now {
                continue;
            }
            asked += 1;
            let out = self.git_fetch(&mut row, token.as_deref(), p, true).await;
            let runs = self.git_cached_list(&row.id, "runs");
            let every = self.git_every(p.feed, &row, self.git_live(&row.id, |s| s.watched_until) > now_ms(), &runs);
            self.git_live(&row.id, |s| s.next.insert(p.key.clone(), now_ms() + every));
            match out {
                Outcome::Changed => changed = true,
                Outcome::Same => {}
                Outcome::Off(m) => {
                    if p.feed != "pullCommits" {
                        feeds[p.feed] = json!(false);
                    }
                    if let Some(m) = m
                        && !missing.contains(&m)
                    {
                        missing.push(m);
                    }
                    changed = true;
                }
                Outcome::Auth => {
                    failure = Some(Failure {
                        status: "auth",
                        message: format!("{host} refused the token: it expired or was revoked. A project owner can paste a new one."),
                        until: None,
                    });
                    break;
                }
                Outcome::Gone => {
                    failure = Some(Failure {
                        status: "gone",
                        message: format!(
                            "{host} can't find {} with {}: renamed, deleted, made private, or the token lost access.",
                            self.git_path_of(&row),
                            if row.auth == "token" { "this token" } else { "no token" }
                        ),
                        until: None,
                    });
                    break;
                }
                Outcome::Limited(until) => {
                    failure = Some(Failure {
                        status: "limited",
                        message: format!("{host} asked Lanka to slow down."),
                        until: Some(until),
                    });
                    break;
                }
                Outcome::Error(m) => {
                    failure = Some(Failure {
                        status: "error",
                        message: m,
                        until: None,
                    });
                    break;
                }
            }
        }
        if asked == 0 {
            return;
        }
        if changed {
            self.git_set(&row.id, &[("feeds", tv(&feeds.to_string())), ("missing", tv(&json!(missing).to_string()))]);
        }
        let wanted: Vec<&str> = plan.iter().filter(|p| p.feed == "statuses").map(|p| p.key.as_str()).collect();
        {
            let marks = if wanted.is_empty() {
                "''".to_string()
            } else {
                wanted.iter().map(|_| "?").collect::<Vec<_>>().join(", ")
            };
            let mut args: Vec<Sql> = vec![tv(&row.id)];
            args.extend(wanted.iter().map(|w| tv(w)));
            let _ = self.db.lock().expect("db").execute(
                &format!("DELETE FROM repo_cache WHERE repo_id = ? AND key LIKE 'statuses:%' AND key NOT IN ({marks})"),
                rusqlite::params_from_iter(args),
            );
        }
        if let Some(meta) = self.git_cached(&row.id, "repo") {
            let moved = meta["fullName"].as_str().and_then(|n| core::clean_repo_path(&row.provider, n));
            if let Some(m) = moved.filter(|m| m.to_lowercase() != self.git_path_of(&row).to_lowercase()) {
                self.git_set(&row.id, &path_patch(&m));
            }
            let (branch, url, private) = (
                meta["branch"].as_str().unwrap_or(""),
                meta["url"].as_str().unwrap_or(""),
                meta["private"].as_bool().unwrap_or(false),
            );
            if branch != row.branch || url != row.html_url || i64::from(private) != row.private {
                self.git_set(
                    &row.id,
                    &[("branch", tv(branch)), ("html_url", tv(url)), ("private", Sql::Integer(i64::from(private)))],
                );
            }
        }
        let row = self.git_row(&row.project_id).unwrap_or(row);
        self.git_settle(row, failure, changed);
    }

    /// Records the outcome: status, CI, alerts, the change event.
    #[allow(unused_assignments)]
    pub fn git_settle(&self, row: Row, failure: Option<Failure>, changed: bool) {
        let now = now_ms();
        let mut patch: Vec<(&str, Sql)> = vec![];
        let mut status = row.status.clone();
        let mut message = row.message.clone();
        let mut alerted = row.alerted.clone();
        match &failure {
            Some(f) => {
                status = f.status.to_string();
                let m = match f.until {
                    Some(u) => format!("{} Next try {}.", f.message, super::iso_ms(u)),
                    None => f.message.clone(),
                };
                message = Some(m.clone());
                patch.push(("status", tv(f.status)));
                patch.push(("message", tv(&m)));
                if f.status == "limited" {
                    let until = f.until.unwrap_or(now + M);
                    self.git_live(&row.id, |s| s.paused_until = until);
                    if row.auth == "none" {
                        *self.git.anon_paused.lock().expect("paused") = until;
                    }
                } else if f.status == "error" || f.status == "gone" {
                    self.git_live(&row.id, |s| {
                        s.backoff = if f.status == "gone" {
                            H
                        } else {
                            MAX_BACKOFF_MS.min(if s.backoff > 0 { s.backoff * 2 } else { M })
                        };
                        s.paused_until = now + s.backoff;
                    });
                }
            }
            None => {
                self.git_live(&row.id, |s| s.backoff = 0);
                status = "ok".into();
                message = None;
                patch.push(("status", tv("ok")));
                patch.push(("message", Sql::Null));
                patch.push(("synced_at", tv(&super::iso_ms(now))));
                if row.alerted.as_deref() == Some("auth") {
                    alerted = None;
                    patch.push(("alerted", Sql::Null));
                }
            }
        }
        let head = self.git_head_of(&row);
        let ci = match &head {
            Some(h) => self.git_ci_of(&row, h, None),
            None => "none".to_string(),
        };
        if head != row.head_sha {
            patch.push(("head_sha", ov(head.as_deref())));
        }
        if ci != row.ci {
            patch.push(("ci", tv(&ci)));
        }
        let mut alerts: Vec<(&str, String)> = vec![];
        if ci == "failure"
            && let Some(h) = &head
            && Some(h) != row.notified_sha.as_ref()
        {
            patch.push(("notified_sha", tv(h)));
            let title = self.git_title_of(&row, h);
            alerts.push((
                "ci",
                format!("CI failed on {}{}", row.branch, title.map(|t| format!(": {t}")).unwrap_or_default()),
            ));
        }
        let host = self.git_words_of(&row)["host"].as_str().unwrap_or("").to_string();
        if status == "auth" && row.alerted.as_deref() != Some("auth") {
            patch.push(("alerted", tv("auth")));
            alerted = Some("auth".into());
            alerts.push(("auth", format!("{host} stopped accepting the token for {}", self.git_path_of(&row))));
        } else if let Some(exp) = &row.token_expires_at
            && parse_ms(exp).is_some_and(|t| t - now < EXPIRY_WARN_MS)
            && alerted.is_none()
        {
            patch.push(("alerted", tv("expiry")));
            alerts.push((
                "expiry",
                format!("The {host} token for {} expires {}", self.git_path_of(&row), &exp[..10.min(exp.len())]),
            ));
        }
        self.git_set(&row.id, &patch);
        let after = self.git_row(&row.project_id).unwrap_or_else(|| row.clone());
        for (_, text) in &alerts {
            let name = self.project_name_of(&row.project_id);
            self.notify(
                &[self.person_id()],
                "git",
                json!({ "projectId": row.project_id, "projectName": name, "label": text }),
            );
        }
        if changed || row.status != status || row.ci != ci || row.message != message {
            self.git_changed(&row.project_id, self.git_summary_of(&after));
        }
    }

    pub fn project_name_of(&self, id: &str) -> Value {
        self.all_projects().into_iter().find(|p| p.id == id).map_or(Value::Null, |p| json!(p.name))
    }

    /// Something on the board changed: windows hear it.
    pub fn git_changed(&self, project_id: &str, summary: Value) {
        self.to_me("repo", &json!({ "projectId": project_id, "summary": summary }));
        self.git_code_changed(project_id);
        self.milestones_shipped(project_id);
    }

    fn git_title_of(&self, row: &Row, sha: &str) -> Option<String> {
        if let Some(c) = self.git_cached_list(&row.id, "commits").iter().find(|c| c["sha"].as_str() == Some(sha)) {
            return Some(core::firstline(c["message"].as_str().unwrap_or("")));
        }
        let run = self.git_cached_list(&row.id, "runs").into_iter().find(|r| r["sha"].as_str() == Some(sha))?;
        run["title"].as_str().filter(|t| !t.is_empty()).map(str::to_string)
    }

    pub fn git_ci_of(&self, row: &Row, sha: &str, runs: Option<&[Value]>) -> String {
        let owned;
        let runs = match runs {
            Some(r) => r,
            None => {
                owned = self.git_cached_list(&row.id, "runs");
                &owned
            }
        };
        let mine: Vec<Value> = runs.iter().filter(|r| r["sha"].as_str() == Some(sha)).cloned().collect();
        let status = self.git_cached(&row.id, &format!("statuses:{sha}"));
        let of_status = match &status {
            Some(s) if s["total"].as_i64().unwrap_or(0) != 0 => match s["state"].as_str() {
                Some("success") => "success",
                Some("pending") => "pending",
                _ => "failure",
            },
            _ => "none",
        };
        github::worst(&[github::ci_of_runs(&mine), of_status]).to_string()
    }

    // --- Linking ---

    /// A host by id, with whether this version can read it; None when there is no such host.
    pub fn git_host_for(&self, host_id: Option<&str>) -> Option<HostFor> {
        let h = self.git_host(host_id)?;
        Some(HostFor {
            provider: self.git_has_provider(&h.kind),
            host_id: Some(h.id),
            web_base: h.web_base,
            name: h.name,
            kind: h.kind,
        })
    }

    /// Tests the repo and token against its host (one call per feed), then links it. `via_host` reads with the host-wide token.
    #[allow(clippy::too_many_arguments)]
    pub async fn git_link(
        &self,
        project_id: &str,
        repo: &str,
        pasted: Option<&str>,
        preset: &str,
        by: &str,
        host_id: Option<&str>,
        via_host: bool,
    ) -> Result<(), RepoError> {
        let host = self.git_host_for(host_id).ok_or_else(|| RepoError::new("No such Git host"))?;
        if !host.provider {
            return Err(RepoError::new(cant_read(&host.kind)));
        }
        let token: Option<String> = if via_host {
            self.git_host_token(host.host_id.as_deref())
        } else {
            pasted.map(str::to_string)
        };
        if via_host && token.is_none() {
            return Err(RepoError::new(format!(
                "{} has no host-wide token. Paste a token, or ask an admin to set one on Hosting → Git.",
                host.name
            )));
        }
        let words_host = host.name.clone();
        let path = core::clean_repo_path(&host.kind, repo).ok_or_else(|| RepoError::new(format!("That isn't a repository path {words_host} accepts.")))?;
        let mut probe = Row {
            id: uuid::Uuid::new_v4().to_string(),
            project_id: project_id.to_string(),
            owner: String::new(),
            name: String::new(),
            branch: "main".into(),
            html_url: String::new(),
            private: 0,
            preset: preset.to_string(),
            auth: if token.is_some() { "token" } else { "none" }.into(),
            secret: None,
            feeds: "{}".into(),
            missing: "[]".into(),
            status: "syncing".into(),
            message: None,
            ci: "none".into(),
            head_sha: None,
            notified_sha: None,
            alerted: None,
            token_expires_at: None,
            rate: None,
            linked_by: by.to_string(),
            linked_at: super::iso_ms(now_ms()),
            synced_at: None,
            provider: host.kind.clone(),
            host_id: host.host_id.clone(),
            web_base: host.web_base.clone(),
            path: Some(path.clone()),
            credential_kind: if via_host {
                "host"
            } else if token.is_some() {
                "token"
            } else {
                "none"
            }
            .into(),
            write_secret: None,
            write_by: None,
            write_at: None,
            write_expires_at: None,
            write_missing: "[]".into(),
        };
        apply_path(&mut probe, &path);
        let old = self.git_row(project_id);
        let _ = self.db.lock().expect("db").execute(
            "INSERT INTO project_repo (id, project_id, owner, name, path, html_url, preset, auth, linked_by, linked_at, provider, host_id, web_base, credential_kind) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
            params![probe.id, format!("probe:{project_id}"), probe.owner, probe.name, path, "", preset, probe.auth, by, probe.linked_at, probe.provider, probe.host_id, probe.web_base, probe.credential_kind],
        );
        match self
            .git_link_probe(&mut probe, token.as_deref(), via_host, old.as_ref(), &host, project_id)
            .await
        {
            Ok(()) => Ok(()),
            Err(e) => {
                self.git_unlink_row(&probe.id);
                Err(e)
            }
        }
    }

    async fn git_link_probe(
        &self,
        probe: &mut Row,
        token: Option<&str>,
        via_host: bool,
        old: Option<&Row>,
        host: &HostFor,
        project_id: &str,
    ) -> Result<(), RepoError> {
        let words_host = host.name.clone();
        let first = self.git_fetch(probe, token, &plan("repo", "repo", None), false).await;
        match first {
            Outcome::Auth => {
                return Err(RepoError::new(format!(
                    "{words_host} refused this token. Check that you copied all of it and that it has not expired."
                )));
            }
            Outcome::Gone | Outcome::Off(_) => {
                let path = self.git_path_of(probe);
                return Err(RepoError::new(if token.is_some() {
                    format!("{words_host} can't find {path} with this token. Check the name, and that the token's repository access includes it.")
                } else {
                    format!("{words_host} can't find {path}. If it's private, add a token.")
                }));
            }
            Outcome::Limited(_) => {
                return Err(RepoError(
                    format!("{words_host} is rate-limiting this server. Try again later, or add a token."),
                    429,
                ));
            }
            Outcome::Error(m) => return Err(RepoError(m, 502)),
            _ => {}
        }
        let meta = self.git_cached(&probe.id, "repo").unwrap_or(Value::Null);
        probe.branch = meta["branch"].as_str().unwrap_or("main").to_string();
        probe.html_url = meta["url"].as_str().unwrap_or("").to_string();
        probe.private = i64::from(meta["private"].as_bool().unwrap_or(false));
        if let Some(moved) = meta["fullName"].as_str().and_then(|n| core::clean_repo_path(&host.kind, n)) {
            apply_path(probe, &moved);
        }
        let mut feeds = json!({ "repo": true });
        let mut missing: Vec<String> = vec![];
        let try_feed = |feed: &'static str, arg: Option<String>, keep: bool| {
            let key = if keep { feed.to_string() } else { format!("probe:{feed}") };
            (feed, arg, key)
        };
        let order: Vec<(&'static str, Option<String>, bool)> = vec![
            ("runs", None, true),
            ("pulls", None, true),
            ("issues", None, true),
            ("commits", Some(probe.branch.clone()), true),
        ];
        let mut results: HashMap<&str, bool> = HashMap::new();
        for (feed, arg, keep) in order {
            let ok = self.git_try_feed(probe, token, try_feed(feed, arg, keep), &words_host, &mut missing).await?;
            results.insert(feed, ok);
        }
        feeds["runs"] = json!(results["runs"]);
        feeds["pulls"] = json!(results["pulls"]);
        feeds["issues"] = json!(results["issues"]);
        feeds["commits"] = json!(results["commits"]);
        if !results["commits"] && token.is_some() {
            let ok = self
                .git_try_feed(probe, token, try_feed("events", None, true), &words_host, &mut missing)
                .await?;
            feeds["events"] = json!(ok);
        }
        let ok = self
            .git_try_feed(probe, token, try_feed("statuses", Some(probe.branch.clone()), false), &words_host, &mut missing)
            .await?;
        feeds["statuses"] = json!(ok);
        let rel = self
            .git_try_feed(probe, token, try_feed("releases", None, true), &words_host, &mut missing)
            .await?;
        feeds["releases"] = json!(rel);
        if !rel {
            let t = self.git_try_feed(probe, token, try_feed("tags", None, true), &words_host, &mut missing).await?;
            feeds["tags"] = json!(t);
        }
        let b = self
            .git_try_feed(probe, token, try_feed("branches", None, true), &words_host, &mut missing)
            .await?;
        feeds["branches"] = json!(b);
        if !results["runs"] && !results["pulls"] && !results["commits"] {
            return Err(RepoError::new(format!(
                "This token can't read {}'s activity. {}",
                self.git_path_of(probe),
                match core::family(&host.kind) {
                    "github" => "It needs Actions, Pull requests and Commit statuses: read.",
                    "gitlab" => "It needs the read_api scope and a role that can read the project.",
                    _ => "It needs the read:repository scope.",
                }
            )));
        }
        let _ = self
            .db
            .lock()
            .expect("db")
            .execute("DELETE FROM repo_cache WHERE repo_id = ?1 AND key LIKE 'probe:%'", [&probe.id]);
        let keep = old.is_some_and(|o| {
            o.write_secret.is_some() && o.host_id == probe.host_id && self.git_path_of(o).to_lowercase() == self.git_path_of(probe).to_lowercase()
        });
        if keep && let Some(o) = old {
            self.git_set(
                &probe.id,
                &[
                    ("write_secret", ov(o.write_secret.as_deref())),
                    ("write_by", ov(o.write_by.as_deref())),
                    ("write_at", ov(o.write_at.as_deref())),
                    ("write_expires_at", ov(o.write_expires_at.as_deref())),
                    ("write_missing", tv(&o.write_missing)),
                ],
            );
        }
        if let Some(o) = old {
            self.git_unlink_row(&o.id);
        }
        let path = self.git_path_of(probe);
        let parts = path_patch(&path);
        let mut patch: Vec<(&str, Sql)> = vec![("project_id", tv(project_id))];
        patch.extend(parts);
        patch.push(("branch", tv(&probe.branch)));
        patch.push(("html_url", tv(&probe.html_url)));
        patch.push(("private", Sql::Integer(probe.private)));
        patch.push((
            "secret",
            match token {
                Some(t) if !via_host => tv(&self.git_sealer().seal(t)),
                _ => Sql::Null,
            },
        ));
        patch.push(("feeds", tv(&feeds.to_string())));
        patch.push(("missing", tv(&json!(missing).to_string())));
        self.git_set(&probe.id, &patch);
        let row = self.git_row(project_id).ok_or_else(|| RepoError("The link was lost".into(), 500))?;
        let head = self.git_head_of(&row);
        self.git_set(&row.id, &[("notified_sha", ov(head.as_deref()))]);
        let now = now_ms();
        let keys = ["repo", "runs", "pulls", "issues", "commits", "events", "releases", "tags", "branches"];
        let nexts: Vec<(String, i64)> = keys.iter().map(|k| (k.to_string(), now + self.git_every(k, &row, true, &[]))).collect();
        self.git_live(&row.id, |s| {
            s.watched_until = now + WATCH_MS;
            for (k, t) in nexts {
                s.next.insert(k, t);
            }
        });
        self.git_poll(project_id, false).await;
        Ok(())
    }

    async fn git_try_feed(
        &self,
        probe: &mut Row,
        token: Option<&str>,
        (feed, arg, key): (&'static str, Option<String>, String),
        host: &str,
        missing: &mut Vec<String>,
    ) -> Result<bool, RepoError> {
        let out = self.git_fetch(probe, token, &Plan { key, feed, arg }, false).await;
        match out {
            Outcome::Auth => Err(RepoError(format!("{host} refused this token."), 400)),
            Outcome::Limited(_) => Err(RepoError(format!("{host} is rate-limiting this server. Try again later."), 429)),
            Outcome::Error(m) => Err(RepoError(m, 502)),
            Outcome::Off(m) => {
                if let Some(m) = m
                    && !missing.contains(&m)
                {
                    missing.push(m);
                }
                Ok(false)
            }
            Outcome::Gone => Ok(false),
            _ => Ok(true),
        }
    }

    fn git_unlink_row(&self, id: &str) {
        let db = self.db.lock().expect("db");
        let _ = db.execute("DELETE FROM repo_cache WHERE repo_id = ?1", [id]);
        let _ = db.execute("DELETE FROM project_repo WHERE id = ?1", [id]);
        drop(db);
        self.git.live.lock().expect("live").remove(id);
    }

    pub fn git_unlink(&self, project_id: &str) -> bool {
        let Some(row) = self.git_row(project_id) else { return false };
        self.git_unlink_row(&row.id);
        true
    }

    /// A purged project's link and cache go too.
    pub fn git_forget_project(&self, project_id: &str) {
        self.git_unlink(project_id);
    }

    /// The repo the project links: (repo, auth, hostToken, preset, hostId, host name).
    pub fn git_linked(&self, project_id: &str) -> Option<Linked> {
        let row = self.git_row(project_id)?;
        Some(Linked {
            repo: self.git_path_of(&row),
            auth: row.auth.clone(),
            host_token: row.credential_kind == "host",
            preset: row.preset.clone(),
            host_id: row.host_id.clone(),
            host: self.git_host_info(&row)["name"].as_str().unwrap_or("").to_string(),
        })
    }

    /// Polls every feed now (at most every 15 s per project).
    pub async fn git_refresh(&self, project_id: &str) {
        let Some(row) = self.git_row(project_id) else { return };
        let now = now_ms();
        let go = self.git_live(&row.id, |s| {
            if now - s.last_refresh < REFRESH_GAP_MS {
                return false;
            }
            s.last_refresh = now;
            s.watched_until = now + WATCH_MS;
            if row.status == "auth" || row.status == "gone" {
                s.paused_until = 0;
            }
            true
        });
        if go {
            self.git_poll(project_id, true).await;
        }
    }

    /// A host's token changed: its links try again now.
    pub async fn git_retry_host(&self, host_id: &str) {
        for row in self
            .git_rows()
            .into_iter()
            .filter(|r| r.host_id.as_deref() == Some(host_id) && r.credential_kind == "host" && !r.project_id.starts_with("probe:"))
        {
            self.git_refresh(&row.project_id).await;
        }
    }

    pub fn git_start(self: &Arc<Self>) {
        let me = Arc::downgrade(self);
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(std::time::Duration::from_secs(5)).await;
                let Some(e) = me.upgrade() else { return };
                e.git_tick().await;
            }
        });
        let me = Arc::downgrade(self);
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(std::time::Duration::from_millis(300)).await;
                let Some(e) = me.upgrade() else { return };
                if e.git.auto_wanted.lock().expect("wanted").is_empty() {
                    continue;
                }
                let _ = tokio::task::spawn_blocking(move || e.git_auto_pass()).await;
            }
        });
    }
}

pub struct HostFor {
    pub provider: bool,
    pub host_id: Option<String>,
    pub web_base: String,
    pub kind: String,
    pub name: String,
}

pub struct Linked {
    pub repo: String,
    pub auth: String,
    pub host_token: bool,
    pub preset: String,
    pub host_id: Option<String>,
    pub host: String,
}

/// A path, and `owner`/`name` beside it for rows read by older code.
pub fn path_patch(path: &str) -> Vec<(&'static str, Sql)> {
    let parts: Vec<&str> = path.split('/').collect();
    let owner = if parts.len() > 1 {
        parts[..parts.len() - 1].join("/")
    } else {
        path.to_string()
    };
    vec![("path", tv(path)), ("owner", tv(&owner)), ("name", tv(parts[parts.len() - 1]))]
}

fn apply_path(row: &mut Row, path: &str) {
    let parts: Vec<&str> = path.split('/').collect();
    row.path = Some(path.to_string());
    row.owner = if parts.len() > 1 {
        parts[..parts.len() - 1].join("/")
    } else {
        path.to_string()
    };
    row.name = parts[parts.len() - 1].to_string();
}
