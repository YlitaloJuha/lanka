//! Agents' comments (`agents/agent.ts` `comments`, `comment`, `editComment`, `deleteComment`, `resolveThread`): the
//! engine's person's own words through their agent, in the threads people read.

use super::{ApiErr, Caller, R};
use crate::native::Engine;
use crate::native::comments::quote::{Quote, quote_now, quote_words};
use crate::native::comments::store::{Add, Got, Who};
use serde_json::{Value, json};

fn with_canvas(g: &Got) -> Value {
    let mut v = g.view.clone();
    v["canvasId"] = json!(g.canvas_id);
    v
}

impl Engine {
    /// The name a comment shows for this caller on a canvas (`authorName(asOn(user, id))`).
    pub(super) fn agent_comment_as(&self, c: &Caller, id: &str) -> (String, String) {
        let (uid, name) = self.comment_as_on(id);
        match &c.agent {
            Some(a) => (uid, format!("{} ({name})", a.name)),
            None => (uid, name),
        }
    }

    /// `comments`: the canvas's threads, each with `resolved`.
    pub fn agent_comments(&self, c: &Caller, id: &str) -> R<Vec<Value>> {
        self.agent_role(c, id)?;
        Ok(self
            .comment_threads(id)
            .into_iter()
            .map(|mut t| {
                let resolved = t.get("resolvedAt").is_some_and(|r| !r.is_null());
                t["resolved"] = json!(resolved);
                if let Some(q) = t.get("quote").and_then(Quote::of) {
                    let node = t["nodeId"].as_str().unwrap_or("").to_string();
                    let pages = self.current_note(id, &node).map(|(_, b)| crate::native::canvas::format::split_pages(&b));
                    let (state, page, now) = quote_now(pages.as_deref(), &q);
                    let mut out = json!({ "text": q.text, "page": page.unwrap_or(q.page), "state": state });
                    if let Some(n) = now.filter(|n| !n.is_empty()) {
                        out["now"] = json!(n);
                    }
                    t["quote"] = out;
                }
                t
            })
            .collect())
    }

    /// `comment`: a new thread on a note, or a reply. Viewers may comment too.
    pub fn agent_comment(&self, c: &Caller, id: &str, node: Option<&str>, thread: Option<&str>, text: &str, quote: Option<&str>) -> R<Value> {
        self.agent_role(c, id)?;
        if let (Some(n), None) = (node, thread) {
            let there = self
                .current_doc(id)
                .is_some_and(|d| crate::native::canvas::format::blocks(&d.manifest).iter().any(|b| b["id"] == n));
            if !there {
                return Err(ApiErr::not_found(format!("No note {n} on this canvas: give a noteId from read_canvas")));
            }
        }
        let mut quoted = None;
        if quote.is_some_and(|q| !crate::native::text::js_trim(q).is_empty()) {
            let (Some(n), None) = (node, thread) else {
                return Err(ApiErr::bad("A quote starts a new thread on a note: give noteId, not threadId"));
            };
            let body = self.current_note(id, n).map(|(_, b)| b).unwrap_or_default();
            let q = quote_words(&crate::native::canvas::format::split_pages(&body), quote.unwrap_or(""));
            quoted = Some(
                q.map_err(|e| {
                    ApiErr::bad(if e == "many" {
                        "Those words occur more than once in the note: quote more of them"
                    } else {
                        "Those words are not in the note: copy them from read_canvas (Markdown marks are fine)"
                    })
                })?
                .json(),
            );
        }
        let participants = thread.map(|t| self.comment_participants(t)).unwrap_or_default();
        let (author_id, author_name) = self.agent_comment_as(c, id);
        let made = self.comment_add(Add {
            canvas: id.to_string(),
            node_id: node.map(str::to_string),
            thread_id: thread.map(str::to_string),
            author_id,
            author_name,
            text: crate::native::text::js_trim(text).to_string(),
            by_token: c.agent.as_ref().map(|a| a.token_id.clone()),
            quote: quoted,
            ..Default::default()
        });
        let Some(made) = made else {
            return Err(ApiErr::not_found("Give a noteId, or a threadId from list_comments"));
        };
        self.comment_changed(id, &made.thread.node_id);
        self.comment_notify(id, &made.view, &participants, c.agent.is_some());
        Ok(with_canvas(&made))
    }

    /// `ownComment`: your own comment on this canvas; an agent's only when an agent wrote it.
    fn agent_own_comment(&self, c: &Caller, id: &str, comment: &str) -> R<Got> {
        self.agent_role(c, id)?;
        let got = self
            .comment_get(comment)
            .filter(|g| g.canvas_id == id && !g.comment.deleted)
            .ok_or_else(|| ApiErr::not_found("No such comment on this canvas"))?;
        if !self.comment_mine(id, &got.comment.by) {
            return Err(ApiErr::forbidden("Only your own comments"));
        }
        if c.agent.is_some() && got.comment.agent.is_none() {
            return Err(ApiErr::forbidden("Agents change only comments an agent wrote; this one is your person’s own"));
        }
        Ok(got)
    }

    pub fn agent_edit_comment(&self, c: &Caller, id: &str, comment: &str, text: &str) -> R<Value> {
        let got = self.agent_own_comment(c, id, comment)?;
        self.comment_edit(&got.comment.id, crate::native::text::js_trim(text));
        self.comment_changed(id, &got.thread.node_id);
        let now = self
            .comment_get(&got.comment.id)
            .ok_or_else(|| ApiErr::not_found("No such comment on this canvas"))?;
        Ok(with_canvas(&now))
    }

    pub fn agent_delete_comment(&self, c: &Caller, id: &str, comment: &str) -> R<()> {
        let got = self.agent_own_comment(c, id, comment)?;
        self.comment_remove(&got.comment.id);
        self.comment_changed(id, &got.thread.node_id);
        Ok(())
    }

    /// `resolveThread`: its author or an editor of the canvas.
    pub fn agent_resolve_thread(&self, c: &Caller, id: &str, thread: &str, resolved: bool) -> R<Value> {
        let role = self.agent_role(c, id)?;
        let root = self
            .comment_get(thread)
            .filter(|g| g.canvas_id == id && g.thread.id == g.comment.id)
            .ok_or_else(|| ApiErr::not_found("No such thread on this canvas"))?;
        if !self.comment_mine(id, &root.comment.by) && role != "editor" {
            return Err(ApiErr::forbidden("Editors and the thread’s author resolve threads"));
        }
        let (uid, name) = self.agent_comment_as(c, id);
        self.comment_resolve(&root.comment.id, resolved.then_some(Who { id: &uid, name: &name }));
        self.comment_changed(id, &root.thread.node_id);
        Ok(json!({ "resolved": resolved }))
    }
}
