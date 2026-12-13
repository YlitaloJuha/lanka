//! The ring (`agents/rings.ts`, `routes/rings.ts`): a public long-poll for the Claude Code plugin's monitor. One key per
//! agent token (only a sha256 is kept); it answers only how many asks and watched changes wait, so the monitor never
//! holds the token. A new key retires the old one.

use super::{Event, Wait, now_ms};
use crate::native::Engine;
use crate::native::body::reply;
use crate::native::tokens::Agent;
use axum::body::Body;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderValue, Response, header};
use base64::Engine as _;
use rusqlite::{OptionalExtension, params};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

/// A poll within this long counts as listening (the ring answers within 25 s).
const POLL_FRESH_MS: i64 = 70_000;
/// A new key no monitor has used after this long: the monitor didn't start. Shown for an hour.
const SILENT_AFTER_MS: i64 = 60_000;
const SILENT_FOR_MS: i64 = 3_600_000;

fn hash_key(key: &str) -> String {
    Sha256::digest(key.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

/// What the ring says: how many asks and watched changes wait.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Counts {
    pub asks: i64,
    pub events: i64,
}

/// Counts a poll as open while it waits, however it ends (the client leaving drops the future).
struct Open<'a> {
    e: &'a Engine,
    token: String,
}

impl Drop for Open<'_> {
    fn drop(&mut self) {
        let mut seen = self.e.agents_around.ring_seen.lock().expect("ring");
        if let Some(w) = seen.get_mut(&self.token) {
            w.open = w.open.saturating_sub(1);
            w.last = now_ms();
        }
    }
}

impl Engine {
    /// A new key for the agent's monitor, shown once; the old key stops working.
    pub fn ring_mint(&self, agent: &Agent) -> String {
        let mut bytes = [0u8; 24];
        getrandom::fill(&mut bytes).expect("random bytes");
        let key = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes);
        let now = now_ms();
        let _ = self.db.lock().expect("db").execute(
            "INSERT INTO agent_ring (token_id, user_id, key_hash, made_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (token_id) DO UPDATE SET key_hash = excluded.key_hash, made_at = excluded.made_at",
            params![agent.token_id, self.person_id(), hash_key(&key), crate::native::git::iso_ms(now)],
        );
        let mut seen = self.agents_around.ring_seen.lock().expect("ring");
        let w = seen.entry(agent.token_id.clone()).or_default();
        w.minted = now;
        w.last = 0;
        key
    }

    /// How many asks and watched changes wait; waits up to `timeout_ms` while both stay as `after`. None for an unknown key.
    pub async fn ring(self: &Arc<Self>, key: &str, after: Option<Counts>, timeout_ms: i64) -> Option<Counts> {
        let e = self.clone();
        let hashed = hash_key(key);
        let token: Option<String> = tokio::task::spawn_blocking(move || {
            e.db.lock()
                .expect("db")
                .query_row("SELECT token_id FROM agent_ring WHERE key_hash = ?1", [hashed], |r| r.get(0))
                .optional()
                .ok()
                .flatten()
        })
        .await
        .ok()
        .flatten();
        let token = token?;
        if !self.token_alive(&token) {
            self.ring_forget_token(&token);
            return None;
        }
        {
            self.agents_around.ring_seen.lock().expect("ring").entry(token.clone()).or_default().open += 1;
        }
        let _open = Open { e: self, token: token.clone() };
        let mut events = self.agents_around.subscribe();
        let end = now_ms() + timeout_ms;
        loop {
            let e = self.clone();
            let t = token.clone();
            let now = tokio::task::spawn_blocking(move || Counts {
                asks: e.new_asks(&t) as i64,
                events: e.watch_ready_count(&t, now_ms()),
            })
            .await
            .ok()?;
            let left = end - now_ms();
            if after.is_none_or(|a| a != now) || left <= 0 {
                return Some(now);
            }
            // Answers, hand-outs and settling send no event: look again every few seconds
            let wake = Duration::from_millis(left.min(3000) as u64);
            let sleep = tokio::time::sleep(wake);
            tokio::pin!(sleep);
            loop {
                tokio::select! {
                    () = &mut sleep => break,
                    got = events.recv() => match got {
                        Ok(Event::Pending(t)) if t == token => break,
                        Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                        _ => {}
                    },
                }
            }
        }
    }

    /// A monitor polls now, or did within the last minute.
    pub fn ring_polling_now(&self, token_id: &str, now: i64) -> bool {
        let seen = self.agents_around.ring_seen.lock().expect("ring");
        seen.get(token_id).is_some_and(|w| w.open > 0 || (w.last > 0 && now - w.last < POLL_FRESH_MS))
    }

    /// A key made here a minute ago that no monitor has used: monitors may be off in that Claude Code.
    pub fn ring_silent(&self, token_id: &str, now: i64) -> bool {
        let seen = self.agents_around.ring_seen.lock().expect("ring");
        seen.get(token_id)
            .is_some_and(|w: &Wait| w.minted > 0 && w.last == 0 && w.open == 0 && now - w.minted > SILENT_AFTER_MS && now - w.minted < SILENT_FOR_MS)
    }

    pub fn ring_forget_token(&self, token_id: &str) {
        let _ = self.db.lock().expect("db").execute("DELETE FROM agent_ring WHERE token_id = ?1", [token_id]);
        self.agents_around.ring_seen.lock().expect("ring").remove(token_id);
    }
}

/// `GET /api/ring/:key`; `wait`: how long to hold while the count stays `after` (seconds, at most 25).
pub async fn route(State(e): State<Arc<Engine>>, Path(key): Path<String>, Query(q): Query<HashMap<String, String>>) -> Response<Body> {
    // `after`: the counts last seen, `<asks>.<events>` (or just `<asks>`)
    let after = q.get("after").and_then(|a| {
        let re = regex::Regex::new(r"^(\d{1,6})(?:\.(\d{1,6}))?$").expect("regex");
        let m = re.captures(a)?;
        Some(Counts {
            asks: m[1].parse().ok()?,
            events: m.get(2).map_or(Some(0), |x| x.as_str().parse().ok())?,
        })
    });
    let hold = q
        .get("wait")
        .filter(|w| !w.is_empty() && w.len() <= 2 && w.bytes().all(|b| b.is_ascii_digit()))
        .and_then(|w| w.parse::<i64>().ok())
        .map_or(25, |w| w.min(25));
    let key: String = key.chars().take(100).collect();
    match e.ring(&key, after, hold * 1000).await {
        Some(c) => {
            let mut r = reply(200, &json!({ "asks": c.asks, "events": c.events }));
            r.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
            r
        }
        None => reply(404, &json!({ "error": "Unknown ring key" })),
    }
}
