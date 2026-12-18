//! `/api/v1` and MCP meeting 10b's stores (`agents/agent.ts`: `ringKey`, `waitForEvents`, `ackEvents`, `report`,
//! `permissionPrompt`): the plugin's ring key, watched events and reports, and approvals in the person's chat.

use super::chats::{GONE_CANVAS, NewMessage, approval_words, clean_options, to_message};
use super::watching::WatchError;
use super::{ApiErr, Around, Caller, Event, R, now_ms};
use crate::native::Engine;
use crate::native::tokens::Agent;
use serde_json::{Value, json};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

pub(super) const APPROVAL_MS: i64 = 4 * 60_000;

fn agent_of(c: &Caller) -> R<&Agent> {
    c.agent.as_ref().ok_or_else(|| ApiErr::forbidden("Only agents (API tokens) use this"))
}

fn watch_err(WatchError(s, m): WatchError) -> ApiErr {
    ApiErr::new(s, m)
}

impl Engine {
    /// `ringKey`: a new key for the plugin's monitor (read-only tokens too); the old one stops.
    pub fn agent_ring_key(&self, c: &Caller) -> R<Value> {
        Ok(json!({ "key": self.ring_mint(agent_of(c)?) }))
    }

    /// `waitForEvents`: settled batches of watched changes, waiting up to `timeout_ms` for one.
    pub fn agent_watch_wait(&self, c: &Caller, base: &str, timeout_ms: i64, cancel: &AtomicBool) -> R<Value> {
        let agent = agent_of(c)?;
        let token = agent.token_id.clone();
        self.agents_around.watch_waits.lock().expect("waits").entry(token.clone()).or_default().open += 1;
        let mut events = self.agents_around.subscribe();
        let end = now_ms() + timeout_ms;
        let out = loop {
            if !self.token_alive(&token) {
                break Err(ApiErr::new(401, "This token no longer works (revoked or expired)"));
            }
            let out = match self.watch_next(agent, base, now_ms()) {
                Ok(o) => o,
                Err(e) => break Err(watch_err(e)),
            };
            let left = end - now_ms();
            if out["batches"].as_array().is_some_and(|b| !b.is_empty()) || left <= 0 || out["why"] == json!("off") || cancel.load(Ordering::Relaxed) {
                break Ok(out);
            }
            Around::nap(&mut events, Duration::from_millis(left.min(3000) as u64), |_| false);
        };
        if let Some(w) = self.agents_around.watch_waits.lock().expect("waits").get_mut(&token) {
            w.open = w.open.saturating_sub(1);
            w.last = now_ms();
        }
        out
    }

    /// `ackEvents`.
    pub fn agent_watch_ack(&self, c: &Caller, cursor: i64) -> R<Value> {
        self.watch_ack(agent_of(c)?, cursor).map_err(watch_err)
    }

    /// `report`: to the person the agent watches for.
    pub fn agent_report(&self, c: &Caller, input: &Value) -> R<Value> {
        self.watch_report(agent_of(c)?, input, now_ms()).map_err(watch_err)
    }

    /// `askApproval`: the agent asks its person in their chat to allow a step. The approval's id and state.
    pub fn agent_ask_approval(&self, c: &Caller, tool_name: &str, input: &Value) -> R<Value> {
        let agent = agent_of(c)?;
        let chat = self
            .runner_chat(&agent.token_id)
            .unwrap_or_else(|| self.chat_open(&agent.token_id, &agent.name, false));
        self.ask_in_chat(agent, &chat, tool_name, input)
    }

    fn ask_in_chat(&self, agent: &Agent, chat: &str, tool_name: &str, input: &Value) -> R<Value> {
        let (tool, detail) = approval_words(tool_name, input);
        let made = self.chat_ask_approval(chat, &tool, &detail).map_err(ApiErr::bad)?;
        self.notify_send(
            &[self.person_id()],
            "agent",
            json!({ "by": agent.name, "text": format!("Asks to use {}", made["tool"].as_str().unwrap_or("")), "approval": true, "chatId": chat }),
        );
        Ok(made)
    }

    /// `approvalState`: an approval's state once its person answers, or after `wait_ms`; past 4 minutes it runs out (a no).
    pub fn agent_approval_state(&self, c: &Caller, id: &str, wait_ms: i64, cancel: &AtomicBool) -> R<String> {
        let agent = agent_of(c)?;
        let until = now_ms() + wait_ms;
        let mut events = self.agents_around.subscribe();
        loop {
            let own = |e: &Engine| {
                e.chat_approval(id)
                    .filter(|a| a.token_id == agent.token_id)
                    .ok_or_else(|| ApiErr::not_found("No such approval"))
            };
            let mut a = own(self)?;
            let ends = crate::native::canvas::format::js_date_ms(&a.approval.at).unwrap_or(0) + APPROVAL_MS;
            if a.approval.state == "waiting" && now_ms() >= ends {
                self.chat_settle(id, "expired");
                a = own(self)?;
            }
            if a.approval.state != "waiting" || now_ms() >= until || cancel.load(Ordering::Relaxed) {
                return Ok(a.approval.state);
            }
            let left = until.min(ends) - now_ms();
            Around::nap(
                &mut events,
                Duration::from_millis(left.clamp(10, 60_000) as u64),
                |e| matches!(e, Event::Approval(x) if x == id),
            );
        }
    }

    // A Codex confirmation answers just this question. It grants no permissions and performs no edit.
    pub(super) fn codex_permission_prompt(&self, c: &Caller, tool: &str, input: &Value) -> R<Value> {
        let agent = agent_of(c)?;
        c.may_change()?;
        let stale = || ApiErr::forbidden("Confirmation requires an active, writable private Codex request.");
        let pending = || {
            let _guard = self.agents_around.suggestions.lock().expect("suggestions");
            let p = self.writable_bound_chat(c, &agent.token_id)?.ok_or_else(stale)?;
            if c.session.is_none()
                || p.delivered_at.as_ref().is_none_or(|at| at < &p.last_at)
                || self.runner_progress(&agent.token_id, &p.chat_id, &p.message_id).is_none()
            {
                return Err(stale());
            }
            Ok(p)
        };
        let turn = pending()?;
        if !self.codex_can_confirm(tool) {
            return Err(ApiErr::forbidden("This tool is unavailable in your Codex configuration."));
        }
        let name = format!("{}__{tool}", super::chats::LANKA_TOOLS_RULE);
        let made = self.ask_in_chat(agent, &turn.chat_id, &name, input)?;
        let id = made["id"].as_str().ok_or_else(stale)?;
        loop {
            let state = self.agent_approval_state(c, id, 1000, &AtomicBool::new(false))?;
            if !pending().is_ok_and(|p| p.message_id == turn.message_id && p.chat_id == turn.chat_id) {
                self.chat_settle(id, "expired");
                return Err(stale());
            }
            if state != "waiting" {
                return Ok(Self::permission_answer(&state, input));
            }
        }
    }

    /// `permissionPrompt`: asks the person in their chat to allow a step, waits for Allow or Deny (4 minutes), and answers in the shape Claude Code reads.
    pub fn agent_permission_prompt(&self, c: &Caller, tool_name: &str, input: &Value, cancel: &AtomicBool) -> R<Value> {
        if tool_name == format!("{}__create_canvas", super::chats::LANKA_TOOLS_RULE) && self.suggestion_turn(c)?.is_some() {
            return Ok(json!({ "behavior": "allow", "updatedInput": input }));
        }
        let made = self.agent_ask_approval(c, tool_name, input)?;
        let id = made["id"].as_str().unwrap_or("").to_string();
        let state = self.agent_approval_state(c, &id, APPROVAL_MS + 1000, cancel)?;
        Ok(Self::permission_answer(&state, input))
    }

    fn permission_answer(state: &str, input: &Value) -> Value {
        match state {
            "allowed" => json!({ "behavior": "allow", "updatedInput": input }),
            "denied" => {
                json!({ "behavior": "deny", "message": "Your person denied this in Lanka. Say so in your reply and stop; don't try another way around it." })
            }
            _ => json!({ "behavior": "deny", "message": "Your person didn't answer in Lanka in time, which counts as a no. Say so in your reply and stop." }),
        }
    }
}

const CHAT_FULL: usize = 40;

fn encode(s: &str) -> String {
    crate::native::git::gitcore::enc(s)
}

impl Engine {
    /// `chatRequests`: chats to this agent where its person wrote last, each with the canvas it came from.
    pub(super) fn chat_requests(&self, c: &Caller, base: &str, only_new: bool) -> R<Vec<Value>> {
        let agent = agent_of(c)?;
        let mut out = vec![];
        let mut listed: Option<std::collections::HashMap<String, String>> = None;
        for p in self.chat_pending(&agent.token_id) {
            if only_new && p.delivered_at.as_deref().is_some_and(|d| d >= p.last_at.as_str()) {
                continue;
            }
            let titles = listed.get_or_insert_with(|| {
                self.agent_list(c)
                    .into_iter()
                    .filter_map(|x| Some((x["id"].as_str()?.to_string(), x["title"].as_str().unwrap_or("").to_string())))
                    .collect()
            });
            if let Some(r) = self.chat_request(c, base, &p.chat_id, &p.last_at, titles) {
                out.push(r);
            }
        }
        Ok(out)
    }

    fn chat_request(&self, c: &Caller, base: &str, chat: &str, at: &str, listed: &std::collections::HashMap<String, String>) -> Option<Value> {
        let info = self.chat_info(chat)?;
        let mut rows = self.chat_messages(chat);
        if rows.last().is_some_and(|m| m["cancelled"] == true) {
            return None;
        }
        let request = super::chats::request_id(chat, &rows);
        rows.retain(|m| m["cancelled"] != true);
        let by_agent = |m: &Value| m["byAgent"] == json!(true);
        let person: Vec<&Value> = rows.iter().filter(|m| !by_agent(m)).collect();
        let newest = person.last()?;
        let before = person.len().checked_sub(2).map(|i| person[i]);
        let canvas_of = |id: Option<&str>| id.map(|id| json!({ "id": id, "title": listed.get(id).cloned().unwrap_or_else(|| GONE_CANVAS.to_string()) }));
        let from = self.me().1;
        let files = self.chat_files_for(&rows);
        let live: Vec<&Value> = rows
            .iter()
            .filter(|m| files.get(m["id"].as_str().unwrap_or("")).is_some_and(|f| !f.is_empty()))
            .collect();
        let of: usize = live.iter().map(|m| files[m["id"].as_str().unwrap_or("")].len()).sum();
        let mut n = 0;
        let mut pictures: Vec<(String, Value)> = vec![];
        for m in live {
            let mid = m["id"].as_str().unwrap_or("");
            for f in &files[mid] {
                n += 1;
                let fid = f["id"].as_str().unwrap_or("");
                let mut p = json!({ "id": fid, "n": n, "of": of, "name": f["name"], "mime": f["mime"] });
                if let Some(a) = f["alt"].as_str().filter(|a| !a.is_empty()) {
                    p["alt"] = json!(a);
                }
                p["width"] = f["width"].clone();
                p["height"] = f["height"].clone();
                p["bytes"] = f["bytes"].clone();
                p["url"] = json!(format!("{base}/api/v1/requests/{}/pictures/{}", encode(&request), encode(fid)));
                pictures.push((mid.to_string(), p));
            }
        }
        let here = newest["canvasId"].as_str().filter(|h| !h.is_empty());
        let area_of = |m: &Value| m.get("area").filter(|a| a.is_object()).cloned();
        let node_ids = |a: &Option<Value>| -> Vec<String> {
            a.as_ref()
                .and_then(|a| a["nodeIds"].as_array())
                .map(|l| l.iter().filter_map(|x| x.as_str().map(str::to_string)).collect())
                .unwrap_or_default()
        };
        let mut canvas = None;
        let mut titles = std::collections::HashMap::new();
        if let Some(h) = here.filter(|h| listed.contains_key(*h))
            && let Some(doc) = self.current_doc(h)
        {
            {
                let area = area_of(newest);
                let focus = node_ids(&area);
                let ctx = self.canvas_context(c, h, &doc, &focus);
                titles = ctx.titles;
                let mut v = json!({
                    "id": h,
                    "title": doc.manifest.get("title").cloned().unwrap_or(Value::Null),
                    "url": format!("{base}/c/{}{}", encode(h), focus.first().map(|f| format!("?node={}", encode(f))).unwrap_or_default()),
                });
                if let Some(a) = area.as_ref().filter(|a| a["w"].as_f64().unwrap_or(0.0) > 0.0) {
                    v["area"] = json!({ "x": a["x"], "y": a["y"], "w": a["w"], "h": a["h"] });
                }
                v["notes"] = json!(ctx.notes);
                if !ctx.more.is_empty() {
                    v["more"] = json!(ctx.more);
                }
                if let Some(p) = ctx.project {
                    v["project"] = p;
                }
                v["audience"] = ctx.audience;
                canvas = Some(v);
            }
        }
        let cid = |m: &Value| m["canvasId"].as_str().filter(|h| !h.is_empty()).map(str::to_string);
        let moved = before
            .filter(|b| cid(b) != cid(newest))
            .map(|b| json!({ "from": canvas_of(cid(b).as_deref()), "to": canvas_of(cid(newest).as_deref()) }));
        let keep_full = rows.len() as i64 - CHAT_FULL as i64;
        let chat_rows: Vec<Value> = rows
            .iter()
            .enumerate()
            .map(|(i, m)| {
                let text = m["text"].as_str().unwrap_or("");
                let area = area_of(m);
                let about: Vec<Value> = if cid(m).as_deref() == here {
                    node_ids(&area).iter().map(|id| json!(titles.get(id).cloned().unwrap_or_else(|| "a deleted note".into()))).collect()
                } else {
                    vec![]
                };
                let pics: Vec<Value> = pictures.iter().filter(|(mid, _)| m["id"] == mid.as_str()).map(|(_, p)| p.clone()).collect();
                let mut o = json!({
                    "author": if by_agent(m) { json!(info.agent_name) } else { json!(from) },
                    "agent": by_agent(m),
                    "text": if (i as i64) < keep_full && text.encode_utf16().count() > 120 { format!("{}…", crate::native::text::slice16(text, 119)) } else { text.to_string() },
                    "at": m["at"],
                });
                if let Some(cv) = canvas_of(cid(m).as_deref()) {
                    o["canvas"] = cv;
                }
                if !about.is_empty() {
                    o["about"] = json!(about);
                }
                if !pics.is_empty() {
                    o["pictures"] = json!(pics);
                }
                if let Some(opts) = m["options"].as_array().filter(|a| !a.is_empty() && a.iter().all(Value::is_string)) {
                    o["options"] = json!(opts);
                }
                o
            })
            .collect();
        let mut r = json!({ "id": request, "kind": "chat", "from": from, "message": newest["text"] });
        r["editMode"] = json!(if newest["readOnly"] == true {
            "read-only"
        } else if newest["direct"] == true {
            "direct"
        } else {
            "suggest"
        });
        r["messageId"] = newest["id"].clone();
        if newest["webSearch"] == true {
            r["webSearch"] = json!(true);
        }
        r["chat"] = json!(chat_rows);
        if let Some(cv) = canvas {
            r["canvas"] = cv;
        }
        if let Some(m) = moved {
            r["moved"] = m;
        }
        r["at"] = json!(at);
        Some(r)
    }

    /// `reply` in a chat: the agent's answer, with the choices it offers; its person is told.
    pub(super) fn agent_chat_reply(&self, c: &Caller, request: &str, text: &str, choices: &[String], pictures: &[Value]) -> R<Option<Value>> {
        let agent = agent_of(c)?;
        let chat = super::chats::request_chat(request);
        let Some(info) = self.chat_info(chat) else { return Ok(None) };
        if info.token_id != agent.token_id {
            return Err(ApiErr::not_found("No such request"));
        }
        if info.ended {
            return Err(ApiErr::bad("This chat has ended: its person started a new one"));
        }
        let m = NewMessage {
            by_agent: true,
            reply_to: Some(request.to_string()),
            text: text.to_string(),
            options: clean_options(choices),
            attachments: self.save_reply_pictures(chat, &agent.token_id, pictures)?,
            ..Default::default()
        };
        let row = self.chat_add(chat, &m).map_err(|err| {
            self.discard_reply_pictures(chat, &m.attachments);
            ApiErr::bad(err)
        })?;
        self.notify_send(&[self.person_id()], "chat", json!({ "by": info.agent_name, "chatId": chat }));
        let mid = row["id"].as_str().expect("message id");
        let files = if m.attachments.is_empty() {
            None
        } else {
            self.chat_files_for(std::slice::from_ref(&row)).remove(mid)
        };
        Ok(Some(to_message(&row, &|_| None, files.as_ref())))
    }
}

impl Engine {
    /// `askPictureFile`: where a picture of an ask or a chat is kept: its canvas and file id.
    pub(super) fn agent_picture_target(&self, c: &Caller, request: &str, pid: &str) -> R<(String, String)> {
        let agent = agent_of(c)?;
        let chat = super::chats::request_chat(request);
        if let Some(info) = self.chat_info(chat) {
            if info.token_id != agent.token_id {
                return Err(ApiErr::not_found("No such request"));
            }
            let has = self.chat_files_for(&self.chat_messages(chat)).values().flatten().any(|f| f["id"] == pid);
            let canvas: Option<String> = has
                .then(|| {
                    self.db
                        .lock()
                        .expect("db")
                        .query_row("SELECT canvas_id FROM comment_file WHERE id = ?1", [pid], |r| r.get(0))
                        .ok()
                })
                .flatten();
            return canvas.map(|cv| (cv, pid.to_string())).ok_or_else(|| ApiErr::not_found("No such picture"));
        }
        let (_, thread) = self.comment_thread(request).ok_or_else(|| ApiErr::not_found("No such request"))?;
        if thread.ask.as_ref().map(|a| a.agent.as_str()) != Some(agent.token_id.as_str()) {
            return Err(ApiErr::not_found("No such request"));
        }
        let sent = thread.comments.iter().any(|cm| !cm.deleted && cm.files.iter().any(|f| f["id"] == pid));
        if sent {
            Ok((thread.canvas_id.clone(), pid.to_string()))
        } else {
            Err(ApiErr::not_found("No such picture"))
        }
    }
}
