//! Agent tools write into the person's private chat until that person publishes a selection.
use super::{ApiErr, Caller, R, chats, read, write};
use crate::native::canvas::{
    doc,
    format::{self, FolderDoc, jnum},
    history,
    layout::{self, Bx, js_round},
};
use crate::native::{Engine, db, text::new_id, tokens};
use rusqlite::OptionalExtension;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use std::collections::HashSet;
use std::sync::MutexGuard;

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Draft {
    id: String,
    title: String,
    project_id: String,
    project_name: String,
    is_new: bool,
    revision: String,
    changes: Vec<Change>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Change {
    #[serde(skip_serializing_if = "Option::is_none")]
    before: Option<Value>,
    note: Value,
    title_set: bool,
}

pub(super) struct Turn<'a> {
    _guard: MutexGuard<'a, ()>,
    chat: String,
    message: String,
    drafts: Vec<Draft>,
}

pub(super) fn unsupported() -> ApiErr {
    ApiErr::forbidden(
        "Suggest edits supports adding and editing Markdown notes, status changes and new canvases. Describe other changes in your reply. Nothing was published.",
    )
}

fn stale() -> ApiErr {
    ApiErr::new(409, "This request is no longer current. Check for new requests.")
}

fn changed() -> ApiErr {
    ApiErr::new(
        409,
        "The note changed since this suggestion. No changes were applied. Ask for a fresh suggestion or leave this note out.",
    )
}

fn drafts(m: &Value) -> R<Vec<Draft>> {
    m.get("suggestions")
        .map(|v| serde_json::from_value(v.clone()).map_err(|_| ApiErr::bad("Cannot read these suggestions")))
        .unwrap_or(Ok(vec![]))
}

fn rect(n: &Value) -> Bx {
    Bx {
        x: n["x"].as_f64().unwrap_or_default(),
        y: n["y"].as_f64().unwrap_or_default(),
        w: n["w"].as_f64().unwrap_or(360.),
        h: n["h"].as_f64().unwrap_or(140.),
    }
}

fn turn_key(token: &str, c: &Caller) -> String {
    format!("chat-turn/{token}/{}", c.session.as_deref().unwrap_or("http"))
}

impl Engine {
    // The stdio bridge can outlive the engine. Keep its last message ID across restarts.
    pub(super) fn bind_chat_turn(&self, c: &Caller, requests: &mut Vec<Value>, waiting: bool) -> R<()> {
        let Some(a) = &c.agent else { return Ok(()) };
        let _guard = self.agents_around.suggestions.lock().expect("suggestions");
        let key = turn_key(&a.token_id, c);
        if let Some(at) = requests.iter().position(|r| r["kind"] == "chat") {
            // A tool call has one session but no chat selector. Hand out one chat per poll.
            let request = requests.remove(at);
            let id = request["messageId"].as_str().ok_or_else(stale)?;
            db::set_setting(&self.db.lock().expect("db"), &key, id).map_err(|_| stale())?;
            requests.clear();
            requests.push(request);
        } else if !requests.is_empty() || (!waiting && self.chat_pending(&a.token_id).is_empty()) {
            // Polling for new work in the background must not clear a cancelled turn.
            self.db
                .lock()
                .expect("db")
                .execute("DELETE FROM app_setting WHERE key=?1", [&key])
                .map_err(|_| stale())?;
        }
        Ok(())
    }

    // Called with the suggestions lock held. A restarted stdio bridge has a fresh session ID,
    // but the running private message still governs that provider until the process exits.
    pub(super) fn writable_bound_chat(&self, c: &Caller, token: &str) -> R<Option<chats::PendingChat>> {
        let read_only = || ApiErr::forbidden("This message is read-only. Answer in chat without staging or publishing canvas changes.");
        let running = self.runner_turn(token);
        if matches!(running, Some((_, true))) {
            return Err(read_only());
        }
        let bound: Option<String> = self
            .db
            .lock()
            .expect("db")
            .query_row("SELECT value FROM app_setting WHERE key=?1", [turn_key(token, c)], |row| row.get(0))
            .optional()
            .map_err(|_| stale())?;
        let Some(id) = bound else { return Ok(None) };
        if running.is_some_and(|(run, _)| run != id) {
            return Err(stale());
        }
        let p = self.chat_pending(token).into_iter().find(|p| p.message_id == id).ok_or_else(stale)?;
        if p.read_only {
            return Err(read_only());
        }
        Ok(Some(p))
    }

    // Public asks have their own permission to reply, independent of other pending chats.
    pub(super) fn check_public_reply(&self, c: &Caller, token: &str) -> R<()> {
        let _guard = self.agents_around.suggestions.lock().expect("suggestions");
        self.writable_bound_chat(c, token).map(drop)
    }

    pub(super) fn suggestion_turn<'a>(&'a self, c: &Caller) -> R<Option<Turn<'a>>> {
        let Some(a) = &c.agent else { return Ok(None) };
        let guard = self.agents_around.suggestions.lock().expect("suggestions");
        let Some(p) = self.writable_bound_chat(c, &a.token_id)? else {
            // An unbound terminal works independently. Stateless calls must collect the pending request first.
            if c.session.is_none() && !self.chat_pending(&a.token_id).is_empty() {
                return Err(stale());
            }
            return Ok(None);
        };
        if p.direct {
            return Ok(None);
        }
        let rows = self.chat_messages(&p.chat_id);
        let m = rows.last().filter(|m| m["id"] == p.message_id && m["cancelled"] != true).ok_or_else(stale)?;
        Ok(Some(Turn {
            _guard: guard,
            chat: p.chat_id,
            message: p.message_id,
            drafts: drafts(m)?,
        }))
    }

    pub(super) fn require_live_edits(&self, c: &Caller) -> R<()> {
        if self.suggestion_turn(c)?.is_some() { Err(unsupported()) } else { Ok(()) }
    }

    pub(super) fn reset_failed_drafts(&self, chat: &str, mid: &str) -> R<()> {
        let _guard = self.agents_around.suggestions.lock().expect("suggestions");
        if self.chat_messages(chat).last().is_some_and(|m| m["id"] == mid && m["suggestions"].is_array()) {
            self.save_drafts(chat, mid, &[], true)?;
        }
        Ok(())
    }

    fn save_drafts(&self, chat: &str, mid: &str, list: &[Draft], pending: bool) -> R<()> {
        let value = json!(list);
        if pending && value.to_string().len() > 2_000_000 {
            return Err(ApiErr::bad("These suggestions are too large. Split the work into smaller messages."));
        }
        self.me_doc_do(|d| {
            if pending
                && !chats::chat_of(d, chat).is_some_and(|c| c.ended_at.is_none() && c.messages.last().is_some_and(|m| m["id"] == mid && m["cancelled"] != true))
            {
                return Err(stale());
            }
            chats::set_message_field(d, chat, mid, "suggestions", value).map_err(ApiErr::bad)
        })?;
        self.chat_changed();
        Ok(())
    }

    pub(super) fn suggest_canvas(&self, c: &Caller, mut turn: Turn<'_>, b: &Map<String, Value>) -> R<Value> {
        c.may_change()?;
        if b.contains_key("template") {
            return Err(unsupported());
        }
        let project = b
            .get("projectId")
            .and_then(Value::as_str)
            .map(str::to_string)
            .unwrap_or_else(|| self.default_project());
        let p = self
            .all_projects()
            .into_iter()
            .find(|p| p.id == project)
            .ok_or_else(|| ApiErr::forbidden("Cannot create a canvas in this project"))?;
        if self.project_read_only(&project) {
            return Err(ApiErr::forbidden("This project is read-only"));
        }
        let title = b["title"].as_str().unwrap_or("").trim();
        if title.is_empty() {
            return Err(ApiErr::bad("Give the new canvas a title"));
        }
        let id = new_id();
        turn.drafts.push(Draft {
            id: id.clone(),
            title: title.into(),
            project_id: project.clone(),
            project_name: p.name,
            is_new: true,
            revision: new_id(),
            changes: vec![],
        });
        self.save_drafts(&turn.chat, &turn.message, &turn.drafts, true)?;
        Ok(json!({"id":id,"title":title,"projectId":project,"notes":0,"suggested":true}))
    }

    pub(super) fn suggested_canvas(&self, c: &Caller, turn: &Turn<'_>, id: &str) -> R<Value> {
        let Some(draft) = turn.drafts.iter().find(|d| d.id == id) else {
            return self.agent_read(c, id);
        };
        let mut canvas = if draft.is_new {
            json!({"id":id,"title":draft.title,"projectId":draft.project_id,"notes":[],"items":[],"groups":[]})
        } else {
            self.agent_read(c, id)?
        };
        canvas["suggested"] = json!(true);
        let notes = canvas["notes"].as_array_mut().expect("notes");
        for change in &draft.changes {
            if let Some(note) = notes.iter_mut().find(|n| n["id"] == change.note["id"]) {
                *note = change.note.clone();
            } else {
                notes.push(change.note.clone())
            }
        }
        Ok(canvas)
    }

    pub(super) fn suggest_note(&self, c: &Caller, mut turn: Turn<'_>, id: &str, node: Option<&str>, b: &Map<String, Value>) -> R<Value> {
        c.may_change()?;
        if b.keys().any(|k| {
            !matches!(
                k.as_str(),
                "text" | "title" | "near" | "side" | "x" | "y" | "w" | "append" | "replace" | "baseVersion" | "state" | "expectedState"
            )
        }) {
            return Err(unsupported());
        }
        let canvas = self.suggested_canvas(c, &turn, id)?;
        if !turn.drafts.iter().any(|d| d.id == id && d.is_new) {
            self.agent_editable(c, id)?
        }
        let notes = canvas["notes"].as_array().expect("notes");
        let mut next = if let Some(node) = node {
            let n = notes.iter().find(|n| n["id"] == node).ok_or_else(|| ApiErr::not_found("No such note"))?;
            if b.get("baseVersion").is_some_and(|base| base != &n["version"]) {
                return Err(changed());
            }
            write::check_state(b.get("expectedState").and_then(Value::as_str), n["state"].as_str())?;
            n.clone()
        } else {
            json!({"id":new_id(),"title":"","text":"","w":360})
        };
        let text = write::next_text(next["text"].as_str().unwrap_or(""), b)?;
        if text.encode_utf16().count() > 200_000 {
            return Err(ApiErr::bad("This suggestion exceeds 200,000 characters"));
        }
        let w = write::clamp_width(b.get("w").and_then(Value::as_f64).unwrap_or_else(|| rect(&next).w));
        let h = layout::estimate_note_height(&text, w);
        if node.is_none() {
            let occupied: Vec<_> = notes.iter().map(rect).collect();
            let near = b.get("near").and_then(|near| notes.iter().find(|n| &n["id"] == near)).map(rect);
            let (x, y) = layout::free_spot_near(&occupied, w, h, near.as_ref(), b.get("side").is_some_and(|s| s == "below"));
            next["x"] = jnum(x);
            next["y"] = jnum(y);
        }
        for k in ["x", "y"] {
            if let Some(v) = b.get(k).and_then(Value::as_f64) {
                next[k] = jnum(js_round(v));
            }
        }
        for k in ["title", "state"] {
            if let Some(v) = b.get(k) {
                next[k] = v.clone()
            }
        }
        next["text"] = json!(text);
        next["w"] = jnum(w);
        next["h"] = jnum(h);
        next["version"] = json!(new_id());
        next["suggested"] = json!(true);
        if !turn.drafts.iter().any(|d| d.id == id) {
            let project_id = self.placement(id);
            let project_name = self.all_projects().into_iter().find(|p| p.id == project_id).map(|p| p.name).unwrap_or_default();
            turn.drafts.push(Draft {
                id: id.into(),
                title: canvas["title"].as_str().unwrap_or("").into(),
                project_id,
                project_name,
                is_new: false,
                revision: new_id(),
                changes: vec![],
            });
        }
        let draft = turn.drafts.iter_mut().find(|d| d.id == id).expect("draft");
        draft.revision = new_id();
        if let Some(change) = draft.changes.iter_mut().find(|ch| ch.note["id"] == next["id"]) {
            change.note = next.clone();
            change.title_set |= b.contains_key("title");
        } else {
            if draft.changes.len() >= 50 {
                return Err(ApiErr::bad("Review at most 50 suggestions at a time"));
            }
            let before = notes.iter().find(|n| n["id"] == next["id"]).cloned();
            draft.changes.push(Change {
                before,
                note: next.clone(),
                title_set: b.contains_key("title"),
            });
        }
        self.save_drafts(&turn.chat, &turn.message, &turn.drafts, true)?;
        Ok(next)
    }
}

impl Engine {
    /// Browser-only. Resolve the saved revision under the same lock as tool calls and competing decisions.
    pub(super) fn decide_suggestions(&self, chat: &str, body: &Value) -> R<Value> {
        let _guard = self.agents_around.suggestions.lock().expect("suggestions");
        let mid = body["messageId"].as_str().ok_or_else(stale)?;
        let info = self.chat_info(chat).ok_or_else(stale)?;
        let rows = self.chat_messages(chat);
        let m = rows
            .iter()
            .find(|m| m["id"] == mid && m["cancelled"] != true && m["direct"] != true && m["readOnly"] != true)
            .ok_or_else(stale)?;
        if rows.last().is_some_and(|last| last["id"] == mid) && !info.ended {
            return Err(ApiErr::new(409, "Wait for the agent to finish before reviewing these suggestions."));
        }
        let mut list = drafts(m)?;
        let index = list.iter().position(|d| d.revision == body["revision"]).ok_or_else(stale)?;
        let mut draft = list.remove(index);
        if body["discard"] == true {
            self.save_drafts(chat, mid, &list, false)?;
            return Ok(json!({}));
        }
        let choices = body["selected"].as_array().ok_or_else(stale)?;
        if choices.is_empty() && (!draft.is_new || !draft.changes.is_empty()) {
            return Err(ApiErr::bad("Select a change to apply"));
        }
        let mut ids = HashSet::new();
        for choice in choices {
            let id = choice["id"].as_str().ok_or_else(stale)?;
            if !ids.insert(id) {
                return Err(stale());
            }
            let change = draft.changes.iter_mut().find(|ch| ch.note["id"] == id).ok_or_else(stale)?;
            if let Some(text) = choice["text"].as_str() {
                change.note["text"] = json!(text)
            }
        }
        let selected: Vec<_> = draft.changes.iter().filter(|ch| ids.contains(ch.note["id"].as_str().unwrap_or(""))).collect();
        let person = self.person_id();
        let agent =
            tokens::agent_user(&self.db.lock().expect("db"), &person, &info.token_id).ok_or_else(|| ApiErr::forbidden("This agent is no longer connected"))?;
        let c = Caller {
            agent: Some(agent),
            session: Some(mid.into()),
            ..Default::default()
        };
        c.may_change()?;
        let id = self.publish_suggestions(&c, &draft, &selected)?;
        draft.changes.retain(|ch| !ids.contains(ch.note["id"].as_str().unwrap_or("")));
        if !draft.changes.is_empty() {
            draft.is_new = false;
            draft.id = id.clone();
            draft.revision = new_id();
            list.insert(index, draft);
        }
        self.save_drafts(chat, mid, &list, false)?;
        Ok(json!({"canvasId":id}))
    }

    fn publish_suggestions(&self, c: &Caller, draft: &Draft, selected: &[&Change]) -> R<String> {
        if self.project_read_only(&draft.project_id) {
            return Err(ApiErr::forbidden("This project is read-only"));
        }
        let nodes: Vec<_> = selected.iter().map(|ch| ch.note["id"].as_str().unwrap_or("")).collect();
        if draft.is_new {
            let mut f = FolderDoc {
                manifest: format::new_manifest(&draft.title, &format::iso_now_s()),
                bodies: Default::default(),
            };
            apply_to_folder(&mut f, selected)?;
            let made = crate::native::canvas::routes::make_with_notes(self, Some(draft.project_id.clone()), None, None, None, Some(f.clone()))
                .map_err(|(s, m)| ApiErr::new(s, m))?;
            let id = made.entry["id"].as_str().ok_or_else(stale)?;
            self.review_initial_notes(c, id, &nodes, &f);
            return Ok(id.into());
        }
        let id = &draft.id;
        self.agent_editable(c, id)?;
        if self.placement(id) != draft.project_id {
            return Err(ApiErr::new(409, "The canvas moved to a different project. Request a fresh suggestion."));
        }
        for node in &nodes {
            self.refuse_if_locked(id, node)?
        }
        let who = self.agent_who(c);
        self.review_batch(c, id, &nodes, |d| -> R<()> {
            let mut f = doc::folder_doc_from_ydoc(d, &format::iso_now_s());
            let prior: Vec<_> = nodes
                .iter()
                .filter_map(|n| history::note_of(&f, n).map(|(title, text)| (*n, title, text)))
                .collect();
            apply_to_folder(&mut f, selected)?;
            for (node, title, text) in prior {
                self.checkpoint(id, node, &title, &text)
            }
            doc::apply_folder_doc(d, &f, doc::ORIGIN_SERVER);
            for node in &nodes {
                self.agent_wrote(d, id, node, &who)
            }
            Ok(())
        })??;
        Ok(id.clone())
    }
}

/// Work on an isolated copy. Commit once, only after every selected change still matches.
fn apply_to_folder(f: &mut FolderDoc, selected: &[&Change]) -> R<()> {
    let now = format::iso_now_s();
    let today = crate::native::tracking::today_iso();
    let blocks = f.manifest.get_mut("blocks").and_then(Value::as_array_mut).ok_or_else(changed)?;
    let mut z = blocks.iter().filter_map(|b| b["z"].as_f64()).fold(0., f64::max);
    for change in selected {
        let n = &change.note;
        let id = n["id"].as_str().ok_or_else(stale)?;
        let block = if let Some(before) = &change.before {
            let b = blocks.iter_mut().filter_map(Value::as_object_mut).find(|b| b["id"] == id).ok_or_else(changed)?;
            let title = b.get("text").and_then(|t| t["title"].as_str()).unwrap_or("");
            let text = f.bodies.get(id).ok_or_else(changed)?;
            if before["version"] != read::note_version(title, text, b) || ["x", "y", "w"].iter().any(|k| before[*k].as_f64() != b[*k].as_f64()) {
                return Err(changed());
            }
            b
        } else {
            if blocks.iter().any(|b| b["id"] == id) {
                return Err(changed());
            }
            z += 1.;
            let raw = json!({"id":id,"z":jnum(z),"createdAt":now,"updatedAt":now});
            blocks.push(Value::Object(format::decode_block(raw.as_object().expect("object"), &now)));
            blocks.last_mut().and_then(Value::as_object_mut).expect("new block")
        };
        for k in ["x", "y", "w"] {
            block.insert(k.into(), n[k].clone());
        }
        if change.title_set {
            block.entry("text").or_insert_with(|| json!({}))["title"] = n["title"].clone();
        }
        if n.get("state").is_some() && change.before.as_ref().is_none_or(|before| before["state"] != n["state"]) {
            let mut set = Map::new();
            set.insert("state".into(), n["state"].clone());
            write::patch_block(block, &set, &today);
        }
        f.bodies.insert(id.into(), n["text"].as_str().ok_or_else(stale)?.into());
    }
    Ok(())
}
