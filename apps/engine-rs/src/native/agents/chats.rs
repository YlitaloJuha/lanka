//! Agent chats (`agents/agent-chats.ts`, core `me-doc.ts` chats): private to their person, in that person's own doc
//! (`chats`: id → { agent, agentName, startedAt, endedAt?, archivedAt?, pickedAt?, messages, approvals }), several open at
//! once as tabs. A message carries the canvas it came from; pictures live with comment pictures
//! (`comment_file.comment_id` = the message id, `canvas_id` = the originating canvas or the chat id for replies).
//! Agents read the chats like asks (10a's `AgentApi`) through the
//! `Engine::chat_*` methods here.

use super::{Event, ORIGIN_ME};
use crate::native::Engine;
use crate::native::canvas::doc::{any_of, value_of};
use crate::native::text::{new_id, slice16};
use serde_json::{Map as JMap, Value, json};
use yrs::{Any, Array, ArrayPrelim, Doc, Map, MapPrelim, MapRef, Out, ReadTxn, Transact, TransactionMut};

pub const TITLE_CHARS: usize = 80;
/// core `LIMITS`, `RUN_STEPS`; reply options: 6 of up to 120 characters.
const TEXT: usize = 8000;
const NAME: usize = 200;
const OPTIONS_MAX: usize = 6;
const OPTION_CHARS: usize = 120;
const STEPS: usize = 60;
const STEP_CHARS: usize = 200;
const CHANGES: usize = 40;
pub const GONE_CANVAS: &str = "a canvas you can't open now";
const DETAIL_CHARS: usize = 3000;
/// core `LANKA_TOOLS_RULE`.
pub const LANKA_TOOLS_RULE: &str = "mcp__plugin_lanka_lanka";

fn chats(doc: &Doc) -> MapRef {
    doc.get_or_insert_map("chats")
}

fn tx<R>(doc: &Doc, f: impl FnOnce(&mut TransactionMut) -> R) -> R {
    let mut txn = doc.transact_mut_with(ORIGIN_ME);
    f(&mut txn)
}

fn text_of<T: ReadTxn>(m: &MapRef, txn: &T, key: &str) -> Option<String> {
    match m.get(txn, key)? {
        Out::Any(Any::String(s)) => Some(s.to_string()),
        _ => None,
    }
}

// --- What a chat is, as read from the doc ---

#[derive(Debug, Clone)]
pub struct Approval {
    pub id: String,
    pub tool: String,
    pub detail: String,
    pub at: String,
    pub state: String,
}

impl Approval {
    pub(super) fn expired_at(&self, now: i64) -> bool {
        self.state == "waiting" && now >= crate::native::canvas::format::js_date_ms(&self.at).unwrap_or(0) + super::around::APPROVAL_MS
    }

    pub fn json(&self) -> Value {
        json!({ "id": self.id, "tool": self.tool, "detail": self.detail, "at": self.at, "state": self.state })
    }
}

#[derive(Debug, Clone)]
pub struct Chat {
    pub id: String,
    pub agent: String,
    pub agent_name: String,
    pub started_at: String,
    pub ended_at: Option<String>,
    pub archived_at: Option<String>,
    pub picked_at: Option<String>,
    /// Messages as stored (core `ChatMessage`).
    pub messages: Vec<Value>,
    pub approvals: Vec<Approval>,
}

fn strs(v: Option<&Value>) -> Vec<String> {
    v.and_then(Value::as_array)
        .map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect())
        .unwrap_or_default()
}

/// core `readMessage`: forgiving.
fn read_message(v: &Value) -> Option<Value> {
    let r = v.as_object()?;
    let (id, text, at) = (r.get("id")?.as_str()?, r.get("text")?.as_str()?, r.get("at")?.as_str()?);
    if id.is_empty() || at.is_empty() {
        return None;
    }
    let mut o = JMap::new();
    o.insert("id".into(), json!(id));
    if r.get("byAgent") == Some(&json!(true)) {
        o.insert("byAgent".into(), json!(true));
    }
    o.insert("text".into(), json!(text));
    o.insert("at".into(), json!(at));
    for k in ["projectId", "canvasId"] {
        if let Some(s) = r.get(k).and_then(Value::as_str).filter(|s| !s.is_empty()) {
            o.insert(k.into(), json!(s));
        }
    }
    if let Some(a) = r.get("area").filter(|a| a.is_object()) {
        o.insert("area".into(), a.clone());
    }
    o.insert("files".into(), json!(strs(r.get("files"))));
    if let Some(run) = r.get("run").and_then(read_run) {
        o.insert("run".into(), run);
    }
    let options = strs(r.get("options"));
    if !options.is_empty() {
        o.insert("options".into(), json!(options));
    }
    if let Some(drafts) = r.get("suggestions").and_then(Value::as_array).filter(|a| !a.is_empty()) {
        o.insert("suggestions".into(), json!(drafts));
    }
    if let Some(mode) = r.get("providerMode").and_then(Value::as_str) {
        o.insert("providerMode".into(), json!(mode));
    }
    if r.get("direct") == Some(&json!(true)) {
        o.insert("direct".into(), json!(true));
    }
    if r.get("readOnly") == Some(&json!(true)) {
        o.insert("readOnly".into(), json!(true));
    }
    if r.get("webSearch") == Some(&json!(true)) {
        o.insert("webSearch".into(), json!(true));
    }
    if r.get("cancelled") == Some(&json!(true)) {
        o.insert("cancelled".into(), json!(true));
    }
    Some(Value::Object(o))
}

fn cut(v: &str) -> String {
    if v.chars().count() > STEP_CHARS {
        format!("{}…", v.chars().take(STEP_CHARS - 1).collect::<String>())
    } else {
        v.to_string()
    }
}

fn number(v: Option<&Value>) -> Option<Value> {
    let n = v?.as_f64().filter(|n| n.is_finite())?;
    Some(crate::native::canvas::format::jnum(n))
}

/// core `readRun`: what the headless run behind an answer took.
pub fn read_run(v: &Value) -> Option<Value> {
    let r = v.as_object()?;
    let ms = number(r.get("ms"))?;
    let mut o = JMap::new();
    o.insert("ms".into(), ms);
    for k in ["tokens", "context", "contextWindow", "costUsd"] {
        if let Some(n) = number(r.get(k)) {
            o.insert(k.into(), n);
        }
    }
    if let Some(m) = r.get("model").and_then(Value::as_str).filter(|m| !m.is_empty()) {
        o.insert("model".into(), json!(m));
    }
    let steps: Vec<Value> = r
        .get("steps")
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .take(STEPS)
                .filter_map(|s| {
                    let tool = s.get("tool")?.as_str().filter(|t| !t.is_empty())?;
                    let mut st = JMap::new();
                    st.insert("tool".into(), json!(cut(tool)));
                    if let Some(t) = s.get("target").and_then(Value::as_str).filter(|t| !t.is_empty()) {
                        st.insert("target".into(), json!(cut(t)));
                    }
                    if s.get("failed") == Some(&json!(true)) {
                        st.insert("failed".into(), json!(true));
                    }
                    Some(Value::Object(st))
                })
                .collect()
        })
        .unwrap_or_default();
    if !steps.is_empty() {
        o.insert("steps".into(), json!(steps));
    }
    let changes: Vec<Value> = r
        .get("changes")
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .take(CHANGES)
                .filter_map(|c| {
                    let kind = c.get("kind")?.as_str().filter(|k| *k == "note" || *k == "file")?;
                    let name = c.get("name")?.as_str().filter(|n| !n.is_empty())?;
                    let (added, removed) = (c.get("added")?.as_f64()?, c.get("removed")?.as_f64()?);
                    (added >= 0.0 && removed >= 0.0)
                        .then(|| json!({ "kind": kind, "name": cut(name), "added": added.round() as i64, "removed": removed.round() as i64 }))
                })
                .collect()
        })
        .unwrap_or_default();
    if !changes.is_empty() {
        o.insert("changes".into(), json!(changes));
    }
    Some(Value::Object(o))
}

fn read_chat<T: ReadTxn>(txn: &T, id: &str, v: Out) -> Option<Chat> {
    let Out::YMap(m) = v else { return None };
    let (agent, agent_name, started_at) = (text_of(&m, txn, "agent")?, text_of(&m, txn, "agentName")?, text_of(&m, txn, "startedAt")?);
    if agent.is_empty() || started_at.is_empty() {
        return None;
    }
    let Some(Out::YArray(list)) = m.get(txn, "messages") else { return None };
    let messages = list
        .iter(txn)
        .filter_map(|o| match o {
            Out::Any(a) => read_message(&value_of(&a)),
            _ => None,
        })
        .collect();
    let mut approvals: Vec<Approval> = match m.get(txn, "approvals") {
        Some(Out::YMap(am)) => am
            .iter(txn)
            .filter_map(|(aid, o)| {
                let Out::Any(a) = o else { return None };
                let r = value_of(&a);
                let s = |k: &str| r.get(k).and_then(Value::as_str).map(str::to_string);
                let state = s("state").filter(|x| ["waiting", "allowed", "denied", "expired"].contains(&x.as_str()))?;
                Some(Approval {
                    id: aid.to_string(),
                    tool: s("tool").filter(|t| !t.is_empty())?,
                    detail: s("detail")?,
                    at: s("at").filter(|t| !t.is_empty())?,
                    state,
                })
            })
            .collect(),
        _ => vec![],
    };
    approvals.sort_by(|a, b| a.at.cmp(&b.at).then_with(|| a.id.cmp(&b.id)));
    let some = |k: &str| text_of(&m, txn, k).filter(|s| !s.is_empty());
    Some(Chat {
        id: id.to_string(),
        agent,
        agent_name,
        started_at,
        ended_at: some("endedAt"),
        archived_at: some("archivedAt"),
        picked_at: some("pickedAt"),
        messages,
        approvals,
    })
}

pub fn chat_of(doc: &Doc, id: &str) -> Option<Chat> {
    let all = chats(doc);
    let txn = doc.transact();
    let v = all.get(&txn, id)?;
    read_chat(&txn, id, v)
}

/// Every chat, the newest first.
pub fn all_chats(doc: &Doc) -> Vec<Chat> {
    let all = chats(doc);
    let txn = doc.transact();
    let mut out: Vec<Chat> = all.iter(&txn).filter_map(|(id, v)| read_chat(&txn, id, v)).collect();
    out.sort_by(|a, b| b.started_at.cmp(&a.started_at).then_with(|| a.id.cmp(&b.id)));
    out
}

/// The agent's newest chat that hasn't ended.
pub fn ongoing_chat(doc: &Doc, agent: &str) -> Option<Chat> {
    all_chats(doc).into_iter().find(|c| c.agent == agent && c.ended_at.is_none())
}

fn chat_map(doc: &Doc, id: &str) -> Result<MapRef, String> {
    let found = chats(doc).get(&doc.transact(), id);
    match found {
        Some(Out::YMap(m)) if chat_of(doc, id).is_some() => Ok(m),
        _ => Err("There is no such chat".into()),
    }
}

pub fn start_chat(doc: &Doc, agent: &str, agent_name: &str, at: &str) -> String {
    let id = new_id();
    let all = chats(doc);
    tx(doc, |t| {
        let m: MapRef = all.insert(t, id.as_str(), MapPrelim::default());
        m.insert(t, "agent", agent);
        m.insert(t, "agentName", slice16(agent_name, NAME));
        m.insert(t, "startedAt", at);
        m.insert(t, "messages", ArrayPrelim::default());
        m.insert(t, "approvals", MapPrelim::default());
    });
    id
}

/// What `addChatMessage` takes.
#[derive(Default, Clone)]
pub struct NewMessage {
    pub by_agent: bool,
    pub text: String,
    pub canvas_id: Option<String>,
    pub area: Option<Value>,
    pub options: Vec<String>,
    pub provider_mode: Option<String>,
    pub direct: bool,
    pub read_only: bool,
    pub web_search: bool,
    pub reply_to: Option<String>,
    /// Pictures kept outside the doc: the text may be empty.
    pub attachments: Vec<(String, Option<String>)>,
    pub run: Option<Value>,
}

pub fn add_message(doc: &Doc, chat_id: &str, input: &NewMessage, at: &str) -> Result<String, String> {
    let m = chat_map(doc, chat_id)?;
    let chat = chat_of(doc, chat_id).expect("chat");
    if chat.ended_at.is_some() {
        return Err("The chat ended: start a new one".into());
    }
    if input.by_agent && (cancelled(&chat) || input.reply_to.as_ref().is_some_and(|id| *id != request_id(chat_id, &chat.messages))) {
        return Err("This request was cancelled".into());
    }
    if !input.options.is_empty() && !input.by_agent {
        return Err("Only the agent offers choices".into());
    }
    if !input.by_agent
        && chat.messages.last().is_some_and(|last| {
            last["byAgent"] != true
                && last["cancelled"] != true
                && ((last["direct"] == true) != input.direct
                    || (last["readOnly"] == true) != input.read_only
                    || last["providerMode"].as_str() != input.provider_mode.as_deref())
        })
    {
        return Err("Finish or cancel the current request before switching edit modes or provider permissions".into());
    }
    if input.provider_mode.is_some() && input.by_agent {
        return Err("Only the person can select provider permissions".into());
    }
    if input.read_only && (input.direct || input.by_agent) {
        return Err("Choose one canvas access mode for your message".into());
    }
    if input.direct && input.by_agent {
        return Err("Only the person can authorize direct edits".into());
    }
    if input.web_search && input.by_agent {
        return Err("Only the person can request web search".into());
    }
    if input.options.len() > OPTIONS_MAX {
        return Err(format!("At most {OPTIONS_MAX} choices"));
    }
    if input.options.iter().any(|o| o.is_empty() || o.encode_utf16().count() > OPTION_CHARS) {
        return Err("A choice is up to 120 characters".into());
    }
    let trimmed = crate::native::text::js_trim(&input.text);
    if trimmed.is_empty() && input.attachments.is_empty() {
        return Err("The message needs some text".into());
    }
    if input.text.encode_utf16().count() > TEXT {
        return Err(format!("The message is up to {TEXT} characters"));
    }
    let id = new_id();
    let mut msg = JMap::new();
    msg.insert("id".into(), json!(id));
    if input.by_agent {
        msg.insert("byAgent".into(), json!(true));
    }
    msg.insert("text".into(), json!(trimmed));
    msg.insert("at".into(), json!(at));
    if let Some(c) = &input.canvas_id {
        msg.insert("canvasId".into(), json!(c));
    }
    if let Some(a) = &input.area {
        msg.insert("area".into(), a.clone());
    }
    msg.insert("files".into(), json!(input.attachments.iter().map(|(id, _)| id).collect::<Vec<_>>()));
    if let Some(r) = input.run.as_ref().and_then(read_run) {
        msg.insert("run".into(), r);
    }
    if !input.options.is_empty() {
        msg.insert("options".into(), json!(input.options));
    }
    if let Some(mode) = &input.provider_mode {
        msg.insert("providerMode".into(), json!(mode));
    }
    if input.direct {
        msg.insert("direct".into(), json!(true));
    }
    if input.read_only {
        msg.insert("readOnly".into(), json!(true));
    }
    if input.web_search {
        msg.insert("webSearch".into(), json!(true));
    }
    // The person's first line titles the chat
    let title = (!input.by_agent && !trimmed.is_empty() && text_of(&m, &doc.transact(), "title").is_none())
        .then(|| slice16(crate::native::text::js_trim(trimmed.split('\n').next().unwrap_or("")), 200));
    let Some(Out::YArray(list)) = m.get(&doc.transact(), "messages") else {
        return Err("There is no such chat".into());
    };
    tx(doc, |t| {
        let len = list.len(t);
        list.insert(t, len, any_of(&Value::Object(msg)));
        if let Some(title) = title {
            m.insert(t, "title", title);
        }
    });
    Ok(id)
}

fn set_key(doc: &Doc, chat_id: &str, f: impl FnOnce(&mut TransactionMut, &MapRef)) -> Result<(), String> {
    let m = chat_map(doc, chat_id)?;
    tx(doc, |t| f(t, &m));
    Ok(())
}

pub fn mark_picked(doc: &Doc, chat_id: &str, at: &str) -> Result<(), String> {
    set_key(doc, chat_id, |t, m| {
        m.insert(t, "pickedAt", at);
    })
}

pub fn end_chat(doc: &Doc, chat_id: &str, at: &str) -> Result<(), String> {
    if chat_of(doc, chat_id).is_some_and(|c| c.ended_at.is_some()) {
        return Ok(());
    }
    set_key(doc, chat_id, |t, m| {
        m.insert(t, "endedAt", at);
    })
}

pub fn archive_chat(doc: &Doc, chat_id: &str, at: &str) -> Result<(), String> {
    let ended = chat_of(doc, chat_id).is_some_and(|c| c.ended_at.is_some());
    set_key(doc, chat_id, |t, m| {
        if !ended {
            m.insert(t, "endedAt", at);
        }
        m.insert(t, "archivedAt", at);
    })
}

pub fn unarchive_chat(doc: &Doc, chat_id: &str) -> Result<(), String> {
    set_key(doc, chat_id, |t, m| {
        m.remove(t, "archivedAt");
    })
}

pub fn reopen_chat(doc: &Doc, chat_id: &str) -> Result<(), String> {
    set_key(doc, chat_id, |t, m| {
        m.remove(t, "endedAt");
        m.remove(t, "archivedAt");
    })
}

pub fn unpick_chat(doc: &Doc, chat_id: &str) -> Result<(), String> {
    if chat_of(doc, chat_id).is_some_and(|c| c.picked_at.is_none()) {
        return Ok(());
    }
    set_key(doc, chat_id, |t, m| {
        m.remove(t, "pickedAt");
    })
}

pub fn drop_chat(doc: &Doc, chat_id: &str) {
    let all = chats(doc);
    if all.contains_key(&doc.transact(), chat_id) {
        tx(doc, |t| {
            all.remove(t, chat_id);
        });
    }
}

pub fn rename_chat_agent(doc: &Doc, agent: &str, name: &str) {
    let name = slice16(name, NAME);
    let mine: Vec<String> = all_chats(doc)
        .into_iter()
        .filter(|c| c.agent == agent && c.agent_name != name)
        .map(|c| c.id)
        .collect();
    if mine.is_empty() {
        return;
    }
    let all = chats(doc);
    tx(doc, |t| {
        for id in &mine {
            if let Some(Out::YMap(m)) = all.get(t, id) {
                m.insert(t, "agentName", name.as_str());
            }
        }
    });
}

pub fn set_message_run(doc: &Doc, chat_id: &str, message_id: &str, facts: &Value) -> Result<(), String> {
    let run = read_run(facts).ok_or("The run says how long it took, and maybe its tokens, model, steps and changes")?;
    set_message_field(doc, chat_id, message_id, "run", run)
}

pub(super) fn set_message_field(doc: &Doc, chat_id: &str, message_id: &str, key: &str, value: Value) -> Result<(), String> {
    let m = chat_map(doc, chat_id)?;
    let Some(Out::YArray(list)) = m.get(&doc.transact(), "messages") else {
        return Err("There is no such chat".into());
    };
    let found = {
        let txn = doc.transact();
        list.iter(&txn).enumerate().find_map(|(i, o)| match o {
            Out::Any(a) => {
                let v = value_of(&a);
                (v.get("id").and_then(Value::as_str) == Some(message_id)).then_some((i as u32, v))
            }
            _ => None,
        })
    };
    let Some((at, Value::Object(mut msg))) = found else {
        return Err("The chat has no such message".into());
    };
    msg.insert(key.into(), value);
    tx(doc, |t| {
        list.remove(t, at);
        list.insert(t, at, any_of(&Value::Object(msg)));
    });
    Ok(())
}

/// core `pruneChats`: messages and approvals from before `before` go, and chats started before it left empty. The ids of
/// the messages that went.
pub fn prune_chats(doc: &Doc, before: &str) -> Vec<String> {
    let mut gone = vec![];
    let all = chats(doc);
    let old = |v: &Value| v.get("at").and_then(Value::as_str).unwrap_or("") < before;
    tx(doc, |t| {
        let ids: Vec<(String, Out)> = all.iter(t).map(|(k, v)| (k.to_string(), v)).collect();
        for (cid, v) in ids {
            let Out::YMap(m) = v else { continue };
            let mut left = 0;
            if let Some(Out::YArray(list)) = m.get(t, "messages") {
                let n = list.len(t);
                for i in (0..n).rev() {
                    let Some(Out::Any(a)) = list.get(t, i) else { continue };
                    let msg = value_of(&a);
                    if old(&msg) {
                        if let Some(id) = msg.get("id").and_then(Value::as_str) {
                            gone.push(id.to_string());
                        }
                        list.remove(t, i);
                    }
                }
                left = list.len(t);
            }
            if let Some(Out::YMap(am)) = m.get(t, "approvals") {
                let olds: Vec<String> = am
                    .iter(t)
                    .filter_map(|(k, o)| match o {
                        Out::Any(a) if old(&value_of(&a)) => Some(k.to_string()),
                        _ => None,
                    })
                    .collect();
                for k in olds {
                    am.remove(t, &k);
                }
            }
            if text_of(&m, t, "startedAt").unwrap_or_default().as_str() < before && left == 0 {
                all.remove(t, &cid);
            }
        }
    });
    gone
}

pub fn add_approval(doc: &Doc, chat_id: &str, tool: &str, detail: &str, at: &str) -> Result<String, String> {
    let m = chat_map(doc, chat_id)?;
    let Some(Out::YMap(am)) = m.get(&doc.transact(), "approvals") else {
        return Err("There is no such chat".into());
    };
    let id = new_id();
    let v = json!({ "tool": slice16(tool, NAME), "detail": slice16(detail, TEXT), "at": at, "state": "waiting" });
    tx(doc, |t| {
        am.insert(t, id.as_str(), any_of(&v));
    });
    Ok(id)
}

pub fn decide_approval(doc: &Doc, chat_id: &str, approval: &str, state: &str, at: &str) -> Result<(), String> {
    let m = chat_map(doc, chat_id)?;
    let chat = chat_of(doc, chat_id).expect("chat");
    let a = chat.approvals.iter().find(|x| x.id == approval).ok_or("The chat has no such step")?;
    if a.state != "waiting" {
        return Err("The step was already answered".into());
    }
    let Some(Out::YMap(am)) = m.get(&doc.transact(), "approvals") else {
        return Err("There is no such chat".into());
    };
    let v = json!({ "tool": a.tool, "detail": a.detail, "at": a.at, "state": state, "decidedAt": at });
    tx(doc, |t| {
        am.insert(t, approval, any_of(&v));
    });
    Ok(())
}

// --- What the API says of a chat ---

/// The first line of words in a message: no code fences, and no Markdown marks in front.
fn title_line(text: &str) -> Option<String> {
    let mark = regex::Regex::new(r"^(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)+").expect("regex");
    let mut fenced = false;
    for raw in text.split('\n') {
        let line = crate::native::text::js_trim(raw);
        if line.starts_with("```") || line.starts_with("~~~") {
            fenced = !fenced;
            continue;
        }
        let words = crate::native::text::js_trim(&mark.replace(line, "")).to_string();
        if !fenced && !words.is_empty() {
            return Some(words);
        }
    }
    None
}

fn title_of(c: &Chat) -> Option<String> {
    for m in c.messages.iter().filter(|m| m.get("byAgent") != Some(&json!(true))).take(20) {
        let Some(line) = title_line(m["text"].as_str().unwrap_or("")) else { continue };
        let chars: Vec<char> = line.chars().collect();
        return Some(if chars.len() > TITLE_CHARS {
            format!("{}…", chars[..TITLE_CHARS - 1].iter().collect::<String>())
        } else {
            line
        });
    }
    None
}

fn last_time(c: &Chat, by_agent: bool) -> Option<String> {
    c.messages
        .iter()
        .filter(|m| (m.get("byAgent") == Some(&json!(true))) == by_agent)
        .filter_map(|m| m["at"].as_str().map(str::to_string))
        .max()
}

fn cancelled(c: &Chat) -> bool {
    c.messages.last().is_some_and(|m| m["cancelled"] == true)
}

/// Retire the old reply address on cancellation, including for listeners outside Lanka.
pub(super) fn request_id(chat: &str, messages: &[Value]) -> String {
    match messages.iter().rfind(|m| m["cancelled"] == true).and_then(|m| m["id"].as_str()) {
        Some(id) => format!("{chat}.{id}"),
        None => chat.to_string(),
    }
}

pub(super) fn request_chat(id: &str) -> &str {
    id.split_once('.').map_or(id, |(chat, _)| chat)
}

/// The newest time the person wrote and the agent answered.
pub fn waiting_times(c: &Chat) -> (Option<String>, Option<String>) {
    (if cancelled(c) { None } else { last_time(c, false) }, last_time(c, true))
}

fn state_of(c: &Chat) -> JMap<String, Value> {
    let (person, agent) = waiting_times(c);
    let delivered = c.picked_at.clone();
    let waiting = crate::native::comments::store::is_waiting(person.as_deref(), agent.as_deref(), delivered.as_deref());
    let mut o = JMap::new();
    if waiting {
        o.insert("waiting".into(), json!(true));
        if delivered.as_deref().zip(person.as_deref()).is_some_and(|(d, p)| d >= p) {
            o.insert("picked".into(), json!(true));
        }
    }
    o
}

pub fn summary(c: &Chat) -> Value {
    let mut o = JMap::new();
    o.insert("id".into(), json!(c.id));
    o.insert("tokenId".into(), json!(c.agent));
    o.insert("agentName".into(), json!(c.agent_name));
    if let Some(t) = title_of(c) {
        o.insert("title".into(), json!(t));
    }
    o.insert("startedAt".into(), json!(c.started_at));
    if let Some(e) = &c.ended_at {
        o.insert("endedAt".into(), json!(e));
    }
    if let Some(e) = &c.archived_at {
        o.insert("archivedAt".into(), json!(e));
    }
    if let Some(last) = c.messages.last() {
        let mut l = JMap::new();
        l.insert("text".into(), json!(slice16(last["text"].as_str().unwrap_or(""), 200)));
        if last.get("byAgent") == Some(&json!(true)) {
            l.insert("byAgent".into(), json!(true));
        }
        l.insert("at".into(), last["at"].clone());
        o.insert("last".into(), Value::Object(l));
    }
    o.insert("count".into(), json!(c.messages.len()));
    o.extend(state_of(c));
    Value::Object(o)
}

/// Only expose the current activity and whether an answer is needed. Tool details stay in the open chat.
pub(super) fn live_summary(c: &Chat, runner: &super::runner::Runner, now: i64) -> Value {
    let mut row = summary(c);
    if c.ended_at.is_some() || c.archived_at.is_some() {
        return row;
    }
    if c.approvals.iter().any(|a| a.state == "waiting" && !a.expired_at(now)) {
        row["pendingApproval"] = json!(true);
    }
    if row["waiting"] == true
        && let Some(message) = c.messages.last().and_then(|m| m["id"].as_str())
        && let Some(progress) = runner.progress_for(&c.agent, &c.id, message, super::progress::Progress::summary)
    {
        row["progress"] = progress;
    }
    row
}

/// `toMessage`: a stored message as the API says it; canvas titles as this person sees them now.
pub fn to_message(m: &Value, titles: &dyn Fn(&str) -> Option<String>, files: Option<&Vec<Value>>) -> Value {
    let mut o = JMap::new();
    o.insert("id".into(), m["id"].clone());
    if m.get("byAgent") == Some(&json!(true)) {
        o.insert("byAgent".into(), json!(true));
    }
    o.insert("text".into(), m["text"].clone());
    o.insert("at".into(), m["at"].clone());
    if let Some(c) = m.get("canvasId").and_then(Value::as_str) {
        o.insert(
            "canvas".into(),
            json!({ "id": c, "title": titles(c).unwrap_or_else(|| GONE_CANVAS.to_string()) }),
        );
    }
    if let Some(a) = m.get("area") {
        o.insert("area".into(), a.clone());
    }
    if let Some(f) = files.filter(|f| !f.is_empty()) {
        o.insert("files".into(), json!(f));
    }
    if let Some(opts) = m.get("options").filter(|o| o.as_array().is_some_and(|a| !a.is_empty())) {
        o.insert("options".into(), opts.clone());
    }
    if let Some(drafts) = m.get("suggestions").and_then(Value::as_array).filter(|a| !a.is_empty()) {
        o.insert("suggestions".into(), json!(drafts));
    }
    if let Some(mode) = m.get("providerMode").and_then(Value::as_str) {
        o.insert("providerMode".into(), json!(mode));
    }
    if m.get("direct") == Some(&json!(true)) {
        o.insert("direct".into(), json!(true));
    }
    if m.get("readOnly") == Some(&json!(true)) {
        o.insert("readOnly".into(), json!(true));
    }
    if m.get("webSearch") == Some(&json!(true)) {
        o.insert("webSearch".into(), json!(true));
    }
    if m.get("cancelled") == Some(&json!(true)) {
        o.insert("cancelled".into(), json!(true));
    }
    if let Some(r) = m.get("run") {
        o.insert("run".into(), r.clone());
    }
    Value::Object(o)
}

/// A permission prompt as its person reads it: the tool, and what it would do.
pub fn approval_words(tool_name: &str, input: &Value) -> (String, String) {
    let name = slice16(tool_name, 200);
    let prefix = format!("{LANKA_TOOLS_RULE}__");
    let tool = if let Some(rest) = name.strip_prefix(&prefix) {
        format!("Lanka: {rest}")
    } else if let Some(c) = regex::Regex::new(r"^mcp__(.+?)__(.+)$").expect("regex").captures(&name) {
        format!("{}: {}", &c[1], &c[2])
    } else {
        name.clone()
    };
    let said = ["command", "file_path", "notebook_path", "url"]
        .iter()
        .find_map(|k| input.get(*k).and_then(Value::as_str).map(str::to_string))
        .unwrap_or_else(|| crate::native::text::js_stringify(&if input.is_object() { input.clone() } else { json!({}) }));
    let chars: Vec<char> = said.chars().collect();
    (
        tool,
        if chars.len() > DETAIL_CHARS {
            let head = chars[..DETAIL_CHARS / 2].iter().collect::<String>();
            let tail = chars[chars.len() - DETAIL_CHARS / 2..].iter().collect::<String>();
            format!("{head}\n[… {} characters omitted …]\n{tail}", chars.len() - DETAIL_CHARS)
        } else {
            said
        },
    )
}

/// An agent's choices as given: trimmed, no blanks, no repeats.
pub fn clean_options(list: &[String]) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    for o in list.iter().map(|o| crate::native::text::js_trim(o).to_string()).filter(|o| !o.is_empty()) {
        if !out.contains(&o) {
            out.push(o);
        }
    }
    out
}

// --- The engine's person's chats ---

pub struct ChatInfo {
    pub token_id: String,
    pub agent_name: String,
    pub ended: bool,
}

/// An ongoing chat to an agent where the person wrote after the agent last answered.
pub struct PendingChat {
    pub message_id: String,
    pub provider_mode: Option<String>,
    pub direct: bool,
    pub read_only: bool,
    pub chat_id: String,
    pub last_at: String,
    pub delivered_at: Option<String>,
    pub web_search: bool,
}

pub struct ApprovalInfo {
    pub approval: Approval,
    pub chat_id: String,
    pub token_id: String,
}

fn now_iso() -> String {
    crate::native::db::iso(std::time::SystemTime::now())
}

impl Engine {
    /// Runs `f` on the person's own doc, then tells its windows and saves it in a while.
    pub(crate) fn me_doc_do<R>(&self, f: impl FnOnce(&Doc) -> R) -> R {
        let (shared, _) = self.docs.load(&format!("me:{}", self.person_id()));
        let mut live = shared.lock().expect("doc");
        let out = f(&live.doc);
        live.changed();
        out
    }

    /// `events.toUsers(…, 'asks')`: the Agents panel follows chats live.
    pub(super) fn chat_changed(&self) {
        self.to_me("asks", &json!({}));
    }

    pub fn chat_info(&self, chat_id: &str) -> Option<ChatInfo> {
        self.me_doc_do(|d| chat_of(d, chat_id)).map(|c| ChatInfo {
            token_id: c.agent,
            agent_name: c.agent_name,
            ended: c.ended_at.is_some(),
        })
    }

    /// The newest open chat with an agent, a new one when there is none; `fresh` (New chat): a new one beside the open
    /// ones, or an empty one already open.
    pub fn chat_open(&self, token_id: &str, agent_name: &str, fresh: bool) -> String {
        let now = now_iso();
        let (id, made) = self.me_doc_do(|d| {
            if let Some(c) = ongoing_chat(d, token_id).filter(|_| !fresh) {
                return (c.id, false);
            }
            if let Some(e) = all_chats(d)
                .into_iter()
                .find(|c| c.agent == token_id && c.ended_at.is_none() && c.messages.is_empty())
            {
                return (e.id, false);
            }
            (start_chat(d, token_id, agent_name, &now), true)
        });
        if made {
            self.chat_changed();
        }
        id
    }

    pub fn chat_messages(&self, chat_id: &str) -> Vec<Value> {
        self.me_doc_do(|d| chat_of(d, chat_id)).map(|c| c.messages).unwrap_or_default()
    }

    /// The person's chats, the busiest first.
    pub fn chat_summaries(&self) -> Vec<Value> {
        let mut all = self.me_doc_do(all_chats);
        let key = |c: &Chat| {
            c.messages
                .last()
                .and_then(|m| m["at"].as_str().map(str::to_string))
                .unwrap_or_else(|| c.started_at.clone())
        };
        all.sort_by_key(|c| std::cmp::Reverse(key(c)));
        let now = super::now_ms();
        all.iter().map(|c| live_summary(c, &self.agents_around.runner, now)).collect()
    }

    /// A chat with its messages; canvas titles as this person sees them now.
    pub fn chat_view(&self, chat_id: &str, titles: &dyn Fn(&str) -> Option<String>) -> Option<Value> {
        let c = self.me_doc_do(|d| chat_of(d, chat_id))?;
        let files = self.chat_files_for(&c.messages);
        let mut o = JMap::new();
        o.insert("id".into(), json!(c.id));
        o.insert("tokenId".into(), json!(c.agent));
        if let Some(t) = title_of(&c) {
            o.insert("title".into(), json!(t));
        }
        o.insert("agentName".into(), json!(c.agent_name));
        o.insert("startedAt".into(), json!(c.started_at));
        if let Some(e) = &c.ended_at {
            o.insert("endedAt".into(), json!(e));
        }
        if let Some(e) = &c.archived_at {
            o.insert("archivedAt".into(), json!(e));
        }
        let messages: Vec<Value> = c
            .messages
            .iter()
            .map(|m| to_message(m, titles, files.get(m["id"].as_str().unwrap_or(""))))
            .collect();
        o.insert("messages".into(), json!(messages));
        if !c.approvals.is_empty() {
            let now = super::now_ms();
            let approvals: Vec<Value> = c
                .approvals
                .iter()
                .map(|a| {
                    let mut value = a.json();
                    if a.expired_at(now) {
                        value["state"] = json!("expired");
                    }
                    value
                })
                .collect();
            o.insert("approvals".into(), Value::Array(approvals));
        }
        o.extend(state_of(&c));
        if c.ended_at.is_none()
            && o.contains_key("waiting")
            && let Some(message) = c.messages.last().and_then(|m| m["id"].as_str())
            && let Some(progress) = self.runner_progress(&c.agent, &c.id, message)
        {
            o.insert("progress".into(), progress);
        }
        Some(Value::Object(o))
    }

    /// The agent asks its person for an OK.
    pub fn chat_ask_approval(&self, chat_id: &str, tool: &str, detail: &str) -> Result<Value, String> {
        let at = now_iso();
        let id = self.me_doc_do(|d| add_approval(d, chat_id, tool, detail, &at))?;
        self.chat_changed();
        Ok(json!({ "id": id, "tool": slice16(tool, NAME), "detail": slice16(detail, TEXT), "at": at, "state": "waiting" }))
    }

    pub fn chat_approval(&self, id: &str) -> Option<ApprovalInfo> {
        self.me_doc_do(all_chats).into_iter().find_map(|c| {
            c.approvals.iter().find(|a| a.id == id).map(|a| ApprovalInfo {
                approval: a.clone(),
                chat_id: c.id.clone(),
                token_id: c.agent.clone(),
            })
        })
    }

    /// The person's answer, or the time running out. False when it was settled already.
    pub fn chat_settle(&self, id: &str, state: &str) -> bool {
        let Some(a) = self.chat_approval(id).filter(|a| a.approval.state == "waiting") else {
            return false;
        };
        let at = now_iso();
        if self.me_doc_do(|d| decide_approval(d, &a.chat_id, id, state, &at)).is_err() {
            return false;
        }
        self.agents_around.emit(Event::Approval(id.to_string()));
        self.chat_changed();
        true
    }

    /// A chat that ends leaves no approval waiting.
    fn chat_expire_in(&self, chats: &[Chat]) {
        for c in chats {
            for a in c.approvals.iter().filter(|a| a.state == "waiting") {
                self.chat_settle(&a.id, "expired");
            }
        }
    }

    /// A message: the person's (waking their agent) or the agent's answer, which may offer choices. The stored message.
    pub fn chat_add(&self, chat_id: &str, m: &NewMessage) -> Result<Value, String> {
        let at = now_iso();
        let (id, token) = self.me_doc_do(|d| {
            let token = chat_of(d, chat_id).map(|c| c.agent).ok_or("No such chat")?;
            let m = NewMessage {
                options: if m.by_agent { clean_options(&m.options) } else { m.options.clone() },
                direct: m.direct && !m.by_agent,
                ..m.clone()
            };
            add_message(d, chat_id, &m, &at).map(|id| (id, token))
        })?;
        if !m.attachments.is_empty() {
            self.chat_attach_files(&id, &m.attachments);
        }
        if !m.by_agent {
            self.agents_around.emit(Event::Pending(token));
        }
        self.chat_changed();
        self.me_doc_do(|d| chat_of(d, chat_id))
            .and_then(|c| c.messages.into_iter().find(|x| x["id"] == json!(id)))
            .ok_or_else(|| "No such chat".to_string())
    }

    /// Validate the displayed turn and retire it under the same lock used for incoming replies.
    pub(super) fn chat_cancel(&self, chat_id: &str, message_id: &str) -> bool {
        let Some(chat) = self.me_doc_do(|d| {
            let chat = chat_of(d, chat_id)?;
            let last = chat.messages.last()?;
            if chat.ended_at.is_some() || last["id"] != message_id || last["byAgent"] == true || !state_of(&chat).contains_key("waiting") {
                return None;
            }
            set_message_field(d, chat_id, message_id, "cancelled", json!(true)).ok()?;
            unpick_chat(d, chat_id).ok()?;
            self.runner_cancel_chat(&chat.agent, chat_id);
            Some(chat)
        }) else {
            return false;
        };
        self.chat_expire_in(&[chat]);
        self.chat_changed();
        true
    }

    /// Archive chat: it ends (a waiting message leaves the agent's queue) and leaves the list; an empty one just goes.
    pub fn chat_archive(&self, chat_id: &str) {
        let Some(c) = self.me_doc_do(|d| chat_of(d, chat_id)) else { return };
        self.chat_expire_in(std::slice::from_ref(&c));
        let at = now_iso();
        self.me_doc_do(|d| {
            if c.messages.is_empty() {
                drop_chat(d, chat_id)
            } else {
                let _ = archive_chat(d, chat_id, &at);
            }
        });
        self.chat_changed();
    }

    /// Unarchive: back as it was. Whether it is open again.
    pub fn chat_unarchive(&self, chat_id: &str) -> bool {
        let Some(c) = self.me_doc_do(|d| chat_of(d, chat_id)).filter(|c| c.archived_at.is_some()) else {
            return false;
        };
        let reopen = c.ended_at == c.archived_at;
        self.me_doc_do(|d| {
            let _ = if reopen { reopen_chat(d, chat_id) } else { unarchive_chat(d, chat_id) };
        });
        if reopen {
            self.agents_around.emit(Event::Pending(c.agent));
        }
        self.chat_changed();
        reopen
    }

    /// The agent got a new name (its token was renamed): every chat with it shows the new one.
    pub fn chat_rename_agent(&self, token_id: &str, name: &str) {
        if self.me_doc_do(all_chats).iter().any(|c| c.agent == token_id) {
            self.me_doc_do(|d| rename_chat_agent(d, token_id, name));
            self.chat_changed();
        }
    }

    /// Ongoing chats to an agent where the person wrote after the agent last answered.
    pub fn chat_pending(&self, token_id: &str) -> Vec<PendingChat> {
        let mut mine: Vec<Chat> = self
            .me_doc_do(all_chats)
            .into_iter()
            .filter(|c| c.agent == token_id && c.ended_at.is_none())
            .collect();
        mine.sort_by(|a, b| a.started_at.cmp(&b.started_at));
        mine.into_iter()
            .filter_map(|c| {
                let (person, agent) = waiting_times(&c);
                let last = c.messages.iter().rfind(|m| m["byAgent"] != true)?;
                crate::native::comments::store::is_waiting(person.as_deref(), agent.as_deref(), c.picked_at.as_deref()).then(|| PendingChat {
                    message_id: last["id"].as_str().unwrap_or("").into(),
                    provider_mode: last["providerMode"].as_str().map(str::to_owned),
                    direct: last["direct"] == true && last["readOnly"] != true,
                    read_only: last["readOnly"] == true,
                    chat_id: c.id,
                    last_at: person.unwrap_or_default(),
                    delivered_at: c.picked_at,
                    web_search: last["webSearch"] == true,
                })
            })
            .collect()
    }

    /// A run failed after picking these up: they wait again.
    pub fn chat_unpick(&self, token_id: &str) {
        for p in self.chat_pending(token_id) {
            if p.delivered_at.as_deref().is_some_and(|d| d >= p.last_at.as_str()) {
                self.chat_delivered(&p.chat_id, "");
            }
        }
    }

    /// A token went: its ongoing chats end, so they stay readable under Earlier chats.
    pub fn chat_end_for(&self, token_id: &str) {
        let open: Vec<Chat> = self
            .me_doc_do(all_chats)
            .into_iter()
            .filter(|c| c.agent == token_id && c.ended_at.is_none())
            .collect();
        if open.is_empty() {
            return;
        }
        self.chat_expire_in(&open);
        let at = now_iso();
        self.me_doc_do(|d| {
            for c in &open {
                let _ = end_chat(d, &c.id, &at);
            }
        });
        self.chat_changed();
    }

    /// A private run belongs to the reply directly after the message it collected.
    pub(super) fn chat_note_run(&self, chat_id: &str, message: &str, since: &str, run: &Value) {
        self.me_doc_do(|d| {
            let Some(chat) = chat_of(d, chat_id) else { return };
            if let Some(pair) = chat.messages.windows(2).find(|pair| pair[0]["id"] == message)
                && pair[0]["cancelled"] != true
                && pair[1]["byAgent"] == true
                && pair[1]["at"].as_str().is_some_and(|at| at >= since)
                && let Some(id) = pair[1]["id"].as_str()
            {
                let _ = set_message_run(d, chat_id, id, run);
            }
        });
    }

    /// The agent has seen the chat up to `at` (empty: not any more).
    pub fn chat_delivered(&self, chat_id: &str, at: &str) {
        let done = self.me_doc_do(|d| {
            if at.is_empty() {
                unpick_chat(d, chat_id)
            } else {
                mark_picked(d, chat_id, at)
            }
        });
        if done.is_ok() {
            self.chat_changed();
        }
    }

    /// The chat a message belongs to (its pictures check it): the message, the chat's id and its agent.
    pub fn chat_message_of(&self, message_id: &str) -> Option<(Value, String, String)> {
        self.me_doc_do(all_chats).into_iter().find_map(|c| {
            c.messages
                .iter()
                .find(|m| m["id"] == json!(message_id))
                .map(|m| (m.clone(), c.id.clone(), c.agent.clone()))
        })
    }

    /// Messages older than `days` go, with their pictures; chats left empty go too (retention: chat and messages).
    pub fn chat_prune(&self, days: i64) -> usize {
        if days <= 0 {
            return 0;
        }
        let cutoff = crate::native::db::iso(std::time::SystemTime::now() - std::time::Duration::from_secs(days as u64 * 86_400));
        let gone = self.me_doc_do(|d| prune_chats(d, &cutoff));
        for id in &gone {
            self.chat_remove_files(id);
        }
        gone.len()
    }

    // --- Pictures: `comment_file` rows whose comment is the message ---

    /// An agent chat message takes its pictures, each with its description.
    fn chat_attach_files(&self, message_id: &str, files: &[(String, Option<String>)]) {
        let db = self.db.lock().expect("db");
        for (id, alt) in files {
            let alt = alt.as_deref().map(|a| slice16(crate::native::text::js_trim(a), 200)).filter(|a| !a.is_empty());
            let _ = db.execute(
                "UPDATE comment_file SET comment_id = ?1, alt = ?2 WHERE id = ?3 AND comment_id IS NULL",
                rusqlite::params![message_id, alt, id],
            );
        }
    }

    /// Keep composer order even after replacement uploads. Older messages use upload order.
    pub fn chat_files_for(&self, messages: &[Value]) -> std::collections::HashMap<String, Vec<Value>> {
        let mut out: std::collections::HashMap<String, Vec<Value>> = Default::default();
        let ids: Vec<&str> = messages.iter().filter_map(|m| m["id"].as_str()).collect();
        if ids.is_empty() {
            return out;
        }
        let db = self.db.lock().expect("db");
        let list = serde_json::to_string(&ids).unwrap_or_else(|_| "[]".into());
        let Ok(mut q) = db.prepare(&format!(
            "SELECT {} FROM comment_file WHERE comment_id IN (SELECT value FROM json_each(?1)) ORDER BY at, id",
            crate::native::comments::files::COLUMNS
        )) else {
            return out;
        };
        let rows = q
            .query_map([list], crate::native::comments::files::row_of)
            .map(|r| r.flatten().collect::<Vec<_>>())
            .unwrap_or_default();
        for r in rows {
            if let Some(c) = r.comment_id.clone() {
                out.entry(c).or_default().push(crate::native::comments::files::to_file(&r));
            }
        }
        for m in messages {
            if let Some(files) = m["id"].as_str().and_then(|id| out.get_mut(id))
                && let Some(order) = m["files"].as_array().filter(|v| !v.is_empty())
            {
                files.sort_by_key(|file| order.iter().position(|id| *id == file["id"]).unwrap_or(usize::MAX));
            }
        }
        out
    }

    /// A chat message went: its pictures go too.
    pub fn chat_remove_files(&self, message_id: &str) {
        let rows: Vec<(String, String)> = {
            let db = self.db.lock().expect("db");
            db.prepare("SELECT id, canvas_id FROM comment_file WHERE comment_id = ?1")
                .and_then(|mut q| q.query_map([message_id], |r| Ok((r.get(0)?, r.get(1)?))).map(|r| r.flatten().collect()))
                .unwrap_or_default()
        };
        let dir = self.config.data.join("comment-files");
        for (id, canvas) in rows {
            crate::native::comments::files::remove(&self.db.lock().expect("db"), &dir, &canvas, &id);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use yrs::updates::decoder::Decode;
    use yrs::{StateVector, Update};

    const T0: &str = "2026-11-01T10:00:00.000Z";
    const T1: &str = "2026-11-02T10:00:00.000Z";
    const T2: &str = "2026-11-03T10:00:00.000Z";

    fn msg(text: &str) -> NewMessage {
        NewMessage {
            text: text.into(),
            ..Default::default()
        }
    }

    fn agent_msg(text: &str) -> NewMessage {
        NewMessage {
            by_agent: true,
            text: text.into(),
            ..Default::default()
        }
    }

    fn texts(d: &Doc, id: &str) -> Vec<String> {
        chat_of(d, id)
            .unwrap()
            .messages
            .iter()
            .map(|m| m["text"].as_str().unwrap().to_string())
            .collect()
    }

    #[test]
    fn a_new_chat_opens_beside_the_last_and_the_newest_is_the_ongoing_one() {
        let doc = Doc::new();
        let first = start_chat(&doc, "a1", "Claude (Ann)", T0);
        assert_eq!(ongoing_chat(&doc, "a1").unwrap().id, first);
        let second = start_chat(&doc, "a1", "Claude (Ann)", T1);
        assert_eq!(chat_of(&doc, &first).unwrap().ended_at, None);
        add_message(&doc, &first, &msg("Still here"), T2).unwrap();
        assert_eq!(ongoing_chat(&doc, "a1").unwrap().id, second);
        assert!(ongoing_chat(&doc, "a2").is_none());
    }

    #[test]
    fn chat_preserves_the_composer_picture_order_after_markup() {
        let doc = Doc::new();
        let chat = start_chat(&doc, "a1", "Claude", T0);
        let input = NewMessage {
            attachments: vec![("edited".into(), Some("First".into())), ("older".into(), None)],
            ..msg("Compare them")
        };
        add_message(&doc, &chat, &input, T1).unwrap();
        assert_eq!(chat_of(&doc, &chat).unwrap().messages[0]["files"], json!(["edited", "older"]));
    }

    #[test]
    fn only_the_person_can_set_provider_permissions_and_only_between_turns() {
        let doc = Doc::new();
        let chat = start_chat(&doc, "a1", "Claude (Ann)", T0);
        let mode = Some("plan".to_string());
        add_message(
            &doc,
            &chat,
            &NewMessage {
                provider_mode: mode.clone(),
                ..msg("Plan")
            },
            T0,
        )
        .unwrap();
        assert!(add_message(&doc, &chat, &msg("Switch modes"), T1).is_err());
        assert!(
            add_message(
                &doc,
                &chat,
                &NewMessage {
                    provider_mode: mode,
                    ..agent_msg("Set permissions")
                },
                T1
            )
            .is_err()
        );
        add_message(&doc, &chat, &agent_msg("Ready"), T1).unwrap();
        add_message(&doc, &chat, &NewMessage { direct: true, ..msg("Go") }, T1).unwrap();
        let c = chat_of(&doc, &chat).unwrap();
        assert_eq!(c.messages[0]["providerMode"], "plan");
        assert_ne!(c.messages[0]["direct"], true);
        assert!(c.messages[2].get("providerMode").is_none());
    }

    #[test]
    fn messages_the_first_line_titles_the_chat_an_agent_offers_choices_and_ended_chats_take_none() {
        let doc = Doc::new();
        let chat = start_chat(&doc, "a1", "Claude (Ann)", T0);
        let area = json!({ "x": 1, "y": 2, "w": 3, "h": 4, "nodeIds": ["N1"] });
        let m1 = add_message(
            &doc,
            &chat,
            &NewMessage {
                canvas_id: Some("C1".into()),
                area: Some(area.clone()),
                ..msg("Plan the API\nwith details")
            },
            T0,
        )
        .unwrap();
        let m2 = add_message(
            &doc,
            &chat,
            &NewMessage {
                options: vec!["Auth".into(), "Search".into()],
                run: Some(json!({ "ms": 1200, "tokens": 3400, "model": "claude" })),
                ..agent_msg("Which part?")
            },
            T1,
        )
        .unwrap();
        let m3 = add_message(&doc, &chat, &NewMessage { direct: true, ..msg("Auth") }, T1).unwrap();
        let c = chat_of(&doc, &chat).unwrap();
        assert_eq!(summary(&c)["title"], json!("Plan the API"));
        assert_eq!(
            c.messages,
            vec![
                json!({ "id": m1, "text": "Plan the API\nwith details", "at": T0, "canvasId": "C1", "area": area, "files": [] }),
                json!({ "id": m2, "byAgent": true, "text": "Which part?", "at": T1, "files": [], "options": ["Auth", "Search"], "run": { "ms": 1200, "tokens": 3400, "model": "claude" } }),
                json!({ "id": m3, "text": "Auth", "at": T1, "files": [], "direct": true }),
            ]
        );
        assert!(
            add_message(
                &doc,
                &chat,
                &NewMessage {
                    direct: true,
                    ..agent_msg("x")
                },
                T1
            )
            .unwrap_err()
            .contains("direct")
        );
        assert!(
            add_message(
                &doc,
                &chat,
                &NewMessage {
                    options: vec!["a".into()],
                    ..msg("x")
                },
                T1
            )
            .unwrap_err()
            .contains("agent")
        );
        assert!(
            add_message(
                &doc,
                &chat,
                &NewMessage {
                    options: vec!["a".into(); OPTIONS_MAX + 1],
                    ..agent_msg("x")
                },
                T1
            )
            .is_err()
        );
        assert!(add_message(&doc, &chat, &msg(&"x".repeat(TEXT + 1)), T1).is_err());
        assert!(add_message(&doc, &chat, &msg(""), T1).is_err());
        assert!(add_message(&doc, "nope", &msg("x"), T1).is_err());
        end_chat(&doc, &chat, T2).unwrap();
        assert!(add_message(&doc, &chat, &msg("Late"), T2).unwrap_err().contains("ended"));
    }

    #[test]
    fn summaries_say_who_waits_and_what_was_picked_up() {
        let doc = Doc::new();
        let old = start_chat(&doc, "a1", "Claude (Ann)", T0);
        add_message(&doc, &old, &msg("Old"), T0).unwrap();
        let chat = start_chat(&doc, "a1", "Claude (Ann)", T1);
        add_message(&doc, &chat, &msg("Hello"), T1).unwrap();
        let s = summary(&chat_of(&doc, &chat).unwrap());
        assert_eq!(
            (s["title"].clone(), s["count"].clone(), s["waiting"].clone(), s["picked"].clone()),
            (json!("Hello"), json!(1), json!(true), Value::Null)
        );
        mark_picked(&doc, &chat, T2).unwrap();
        assert_eq!(summary(&chat_of(&doc, &chat).unwrap())["picked"], json!(true));
        add_message(&doc, &chat, &agent_msg("Hi"), T2).unwrap();
        assert_eq!(summary(&chat_of(&doc, &chat).unwrap()).get("waiting"), None);
        archive_chat(&doc, &old, T2).unwrap();
        unarchive_chat(&doc, &old).unwrap();
        let c = chat_of(&doc, &old).unwrap();
        assert_eq!((c.archived_at, c.ended_at.as_deref()), (None, Some(T2)));
    }

    #[test]
    fn a_run_keeps_its_steps_and_changes_capped_and_cleaned() {
        let doc = Doc::new();
        let chat = start_chat(&doc, "a1", "Claude (Ann)", T0);
        let mut steps = vec![
            json!({ "tool": "Read", "target": "src/a.ts" }),
            json!({ "tool": "Bash", "target": "npm test", "failed": true }),
            json!({ "tool": "" }),
        ];
        steps.extend(std::iter::repeat_n(json!({ "tool": "Grep" }), STEPS));
        let changes = json!([
            { "kind": "note", "name": "Sync flow", "added": 12, "removed": 3 },
            { "kind": "disk", "name": "x", "added": 1, "removed": 0 },
            { "kind": "file", "name": "a.ts", "added": -1, "removed": 0 }
        ]);
        let m = add_message(
            &doc,
            &chat,
            &NewMessage {
                run: Some(json!({ "ms": 5000, "steps": steps, "changes": changes })),
                ..agent_msg("Done")
            },
            T1,
        )
        .unwrap();
        let run = chat_of(&doc, &chat).unwrap().messages.into_iter().find(|x| x["id"] == json!(m)).unwrap()["run"].clone();
        assert_eq!(
            run["steps"].as_array().unwrap()[..2],
            [
                json!({ "tool": "Read", "target": "src/a.ts" }),
                json!({ "tool": "Bash", "target": "npm test", "failed": true })
            ]
        );
        assert_eq!(run["steps"].as_array().unwrap().len(), STEPS - 1);
        assert_eq!(run["changes"], json!([{ "kind": "note", "name": "Sync flow", "added": 12, "removed": 3 }]));
    }

    #[test]
    fn live_summary_flags_only_open_unexpired_approvals_without_details() {
        let doc = Doc::new();
        let chat = start_chat(&doc, "a1", "Claude", T0);
        add_approval(&doc, &chat, "Bash", "secret", T0).unwrap();
        let start = crate::native::canvas::format::js_date_ms(T0).unwrap();
        let runner = Default::default();
        let row = |now| live_summary(&chat_of(&doc, &chat).unwrap(), &runner, now);
        let mut expected = summary(&chat_of(&doc, &chat).unwrap());
        expected["pendingApproval"] = json!(true);
        assert_eq!(row(start + 239_999), expected);
        assert!(row(start + 240_000).get("pendingApproval").is_none());
        let next = crate::native::canvas::format::js_date_ms(T1).unwrap();
        let id = add_approval(&doc, &chat, "Bash", "other", T1).unwrap();
        assert_eq!(row(next), expected);
        decide_approval(&doc, &chat, &id, "allowed", T1).unwrap();
        assert!(row(next).get("pendingApproval").is_none());
        add_approval(&doc, &chat, "Bash", "other", T1).unwrap();
        end_chat(&doc, &chat, T1).unwrap();
        assert!(row(next).get("pendingApproval").is_none());
    }

    #[test]
    fn approvals_wait_for_one_answer() {
        let doc = Doc::new();
        let chat = start_chat(&doc, "a1", "Claude (Ann)", T0);
        let a = add_approval(&doc, &chat, "Bash", "rm -rf build", T0).unwrap();
        assert_eq!(
            chat_of(&doc, &chat).unwrap().approvals[0].json(),
            json!({ "id": a, "tool": "Bash", "detail": "rm -rf build", "at": T0, "state": "waiting" })
        );
        let waiting = chat_of(&doc, &chat).unwrap().approvals.remove(0);
        let start = crate::native::canvas::format::js_date_ms(T0).unwrap();
        assert!(!waiting.expired_at(start + 239_999));
        assert!(waiting.expired_at(start + 240_000));
        decide_approval(&doc, &chat, &a, "allowed", T1).unwrap();
        let b = add_approval(&doc, &chat, "Lanka: create_canvas", "", T2).unwrap();
        let states: Vec<(String, String)> = chat_of(&doc, &chat).unwrap().approvals.into_iter().map(|x| (x.id, x.state)).collect();
        assert_eq!(states, vec![(a.clone(), "allowed".into()), (b, "waiting".into())]);
        assert!(decide_approval(&doc, &chat, &a, "denied", T2).unwrap_err().contains("answered"));
        assert!(decide_approval(&doc, &chat, "nope", "denied", T2).is_err());
    }

    #[test]
    fn the_engine_and_the_window_write_to_one_chat_at_once_and_both_messages_stay() {
        let engine = Doc::new();
        let window = Doc::new();
        let chat = start_chat(&engine, "a1", "Claude (Ann)", T0);
        let sync = |from: &Doc, to: &Doc| {
            let update = from.transact().encode_state_as_update_v1(&StateVector::default());
            to.transact_mut().apply_update(Update::decode_v1(&update).unwrap()).unwrap();
        };
        sync(&engine, &window);
        add_message(&window, &chat, &msg("From the window"), T1).unwrap();
        add_message(&engine, &chat, &agent_msg("From the agent"), T1).unwrap();
        sync(&engine, &window);
        sync(&window, &engine);
        let mut got = texts(&engine, &chat);
        got.sort();
        assert_eq!(got, vec!["From the agent", "From the window"]);
    }

    #[test]
    fn a_pickup_can_be_undone_a_chat_reopens_loses_a_run_renames_its_agent_and_goes() {
        let doc = Doc::new();
        let cid = start_chat(&doc, "tok-1", "Claude (Ann)", T0);
        let mid = add_message(&doc, &cid, &agent_msg("Done"), T1).unwrap();
        mark_picked(&doc, &cid, T1).unwrap();
        unpick_chat(&doc, &cid).unwrap();
        assert_eq!(chat_of(&doc, &cid).unwrap().picked_at, None);
        set_message_run(&doc, &cid, &mid, &json!({ "ms": 1200, "model": "opus" })).unwrap();
        assert_eq!(chat_of(&doc, &cid).unwrap().messages[0]["run"], json!({ "ms": 1200, "model": "opus" }));
        archive_chat(&doc, &cid, T2).unwrap();
        reopen_chat(&doc, &cid).unwrap();
        let c = chat_of(&doc, &cid).unwrap();
        assert_eq!((c.ended_at, c.archived_at), (None, None));
        rename_chat_agent(&doc, "tok-1", "Claude (Ann, laptop)");
        assert_eq!(chat_of(&doc, &cid).unwrap().agent_name, "Claude (Ann, laptop)");
        drop_chat(&doc, &cid);
        assert!(chat_of(&doc, &cid).is_none());
    }

    #[test]
    fn pruning_takes_old_messages_and_approvals_and_chats_left_empty_and_says_which_messages_went() {
        let doc = Doc::new();
        let old = start_chat(&doc, "tok-1", "Claude (Ann)", T0);
        let m1 = add_message(&doc, &old, &msg("Old"), T0).unwrap();
        add_approval(&doc, &old, "Bash", "ls", T0).unwrap();
        let kept = start_chat(&doc, "tok-2", "Other", T0);
        add_message(&doc, &kept, &msg("Old too"), T0).unwrap();
        let m3 = add_message(&doc, &kept, &msg("New"), T2).unwrap();
        assert_eq!(prune_chats(&doc, T1).len(), 2);
        assert!(chat_of(&doc, &old).is_none());
        let ids: Vec<String> = chat_of(&doc, &kept)
            .unwrap()
            .messages
            .iter()
            .map(|m| m["id"].as_str().unwrap().to_string())
            .collect();
        assert_eq!(ids, vec![m3]);
        assert!(!m1.is_empty());
    }
}
