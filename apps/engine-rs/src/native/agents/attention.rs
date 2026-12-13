//! Claude Code needs its person, or is compacting (`agents/agent.ts` `raiseAttention`, `clearAttention`, `setCompacting`):
//! what the plugin's hooks tell Lanka, kept in memory per token until Claude Code moves on. 10b reads it through
//! `attention_of` and `is_compacting` for the Agents panel.

use super::{ApiErr, Caller, R};
use crate::native::Engine;
use serde_json::{Map, Value, json};
use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};

const ATTENTION_MS: i64 = 30 * 60_000;
const LIMIT_MS: i64 = 6 * 3_600_000;
const COMPACTING_MS: i64 = 10 * 60_000;

const KINDS: [(&str, &str); 8] = [
    ("permission_prompt", "Claude Code waits for your permission"),
    ("idle_prompt", "Claude Code waits for your input"),
    ("elicitation_dialog", "Claude Code has a question for you"),
    ("elicitation_url_dialog", "Claude Code has a question for you"),
    ("agent_needs_input", "Claude Code needs your input"),
    ("quota_auto_resume_stale", "Its usage limit has reset: press Enter in Claude Code to go on"),
    ("quota_auto_resume_disabled", "Claude Code stopped waiting for its usage limit"),
    ("usage_limit", "Claude Code hit its usage limit"),
];

static ATTENTION: LazyLock<Mutex<HashMap<String, Value>>> = LazyLock::new(Mutex::default);
static COMPACTING: LazyLock<Mutex<HashMap<String, i64>>> = LazyLock::new(Mutex::default);

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn clean(t: &str) -> String {
    let spaced: String = t.chars().map(|c| if c <= '\u{1f}' || c == '\u{7f}' { ' ' } else { c }).collect();
    crate::native::text::slice16(&spaced.split_whitespace().collect::<Vec<_>>().join(" "), 300)
}

fn ms_of(s: &str) -> Option<i64> {
    crate::native::canvas::format::js_date_ms(s)
}

/// What an agent's Claude Code waits for, while it still counts (`attentionOf`).
pub fn attention_of(token: &str, now: i64) -> Option<Value> {
    let mut all = ATTENTION.lock().expect("attention");
    let a = all.get(token)?;
    let at = a["at"].as_str().and_then(ms_of).unwrap_or(0);
    let until = if a["kind"] == "usage_limit" {
        a["resetsAt"].as_str().and_then(ms_of).unwrap_or(at + LIMIT_MS)
    } else {
        at + ATTENTION_MS
    };
    if now > until {
        all.remove(token);
        return None;
    }
    Some(a.clone())
}

pub fn is_compacting(token: &str, now: i64) -> bool {
    let mut all = COMPACTING.lock().expect("compacting");
    if all.get(token).is_some_and(|at| now - at > COMPACTING_MS) {
        all.remove(token);
    }
    all.contains_key(token)
}

/// Claude Code moved on (a hook after a tool call, or any other call with the token).
pub fn clear_attention(token: &str) {
    COMPACTING.lock().expect("compacting").remove(token);
    ATTENTION.lock().expect("attention").remove(token);
}

fn token_of(c: &Caller, what: &str) -> R<String> {
    c.agent
        .as_ref()
        .map(|a| a.token_id.clone())
        .ok_or_else(|| ApiErr::bad(format!("Only an API token can say its Claude Code {what}")))
}

/// `setCompacting` by token: Claude Code began or ended compacting its conversation.
pub fn set_compacting_token(token: &str, on: bool) {
    let mut all = COMPACTING.lock().expect("compacting");
    if on {
        all.insert(token.to_string(), now_ms());
    } else {
        all.remove(token);
    }
}

/// `raiseAttention` for a usage limit a run hit: until `resets`, or for a while.
pub fn raise_limit(token: &str, resets: Option<&str>) {
    let mut a = json!({ "kind": "usage_limit", "message": "Claude Code hit its usage limit", "at": crate::native::db::iso_now() });
    if let Some(r) = resets.filter(|r| !r.is_empty()) {
        a["resetsAt"] = json!(r);
    }
    ATTENTION.lock().expect("attention").insert(token.to_string(), a);
}

impl Engine {
    /// `raiseAttention`: false when the kind isn't known, or an idle prompt with no ask picked up and unanswered.
    pub fn agent_raise_attention(&self, c: &Caller, input: &Map<String, Value>) -> R<bool> {
        let token = token_of(c, "needs its person")?;
        let kind = input.get("kind").and_then(Value::as_str).unwrap_or("");
        let Some((_, text)) = KINDS.iter().find(|(k, _)| *k == kind) else {
            return Ok(false);
        };
        let work = self.working(&token);
        if kind == "idle_prompt" && work.is_none() {
            return Ok(false);
        }
        let message = clean(input.get("message").and_then(Value::as_str).unwrap_or(""));
        let title = clean(input.get("title").and_then(Value::as_str).unwrap_or(""));
        let mut a = json!({ "kind": kind, "message": if message.is_empty() { text.to_string() } else { message }, "at": crate::native::db::iso_now() });
        if !title.is_empty() {
            a["title"] = json!(title);
        }
        if let Some(r) = input.get("resetsAt").and_then(Value::as_str).filter(|r| !r.is_empty()) {
            a["resetsAt"] = json!(r);
        }
        let fresh = attention_of(&token, now_ms()).is_none();
        ATTENTION.lock().expect("attention").insert(token, a.clone());
        if fresh {
            let name = c.agent.as_ref().map(|a| a.name.clone()).unwrap_or_default();
            let mut data = json!({ "by": name, "text": a["message"] });
            if a["kind"] == "usage_limit" {
                data["limit"] = json!(true);
            }
            if let Some(w) = work {
                data.as_object_mut().expect("object").extend(w);
            }
            self.notify_send(&[self.person_id()], "agent", data);
        }
        self.to_me("asks", &json!({}));
        Ok(true)
    }

    /// The ask or chat this agent has picked up and not answered yet, as notice fields.
    fn working(&self, token: &str) -> Option<Map<String, Value>> {
        let late = |d: Option<&str>, last: &str| d.is_some_and(|d| d >= last);
        let mut out = Map::new();
        if let Some(p) = self.ask_pending(token).into_iter().find(|p| late(p.delivered.as_deref(), &p.last_at)) {
            out.insert("canvasId".into(), json!(p.canvas));
            out.insert("threadId".into(), json!(p.thread));
        } else {
            let p = self.chat_pending(token).into_iter().find(|p| late(p.delivered_at.as_deref(), &p.last_at))?;
            out.insert("chatId".into(), json!(p.chat_id));
        }
        Some(out)
    }

    /// `clearAttention`: Claude Code moved on; the Agents panel refreshes if anything was showing.
    pub fn clear_attention_of(&self, token: &str) {
        let had_compacting = COMPACTING.lock().expect("compacting").remove(token).is_some();
        let had = ATTENTION.lock().expect("attention").remove(token).is_some();
        if had || had_compacting {
            self.to_me("asks", &json!({}));
        }
    }

    /// `setCompacting`: Claude Code began or ended compacting its conversation.
    pub fn agent_set_compacting(&self, c: &Caller, on: bool) -> R<()> {
        let token = token_of(c, "is compacting")?;
        let was = {
            let mut all = COMPACTING.lock().expect("compacting");
            let was = all.contains_key(&token);
            if on {
                all.insert(token, now_ms());
            } else {
                all.remove(&token);
            }
            was
        };
        if was != on {
            self.to_me("asks", &json!({}));
        }
        Ok(())
    }

    /// `DELETE /token`: the token takes itself back.
    pub fn agent_revoke_self(&self, c: &Caller) -> R<()> {
        let Some(a) = &c.agent else { return Err(ApiErr::not_found("No such token")) };
        let person = self.person_id();
        let gone = crate::native::tokens::revoke(&self.db.lock().expect("db"), &a.token_id, &person);
        if !gone {
            return Err(ApiErr::not_found("No such token"));
        }
        self.forget_token_reads(&a.token_id);
        Ok(())
    }
}
