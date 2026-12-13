//! The comment store (`comments.ts`): threads kept in each project's doc, found by canvas or comment id; the engine's
//! side of them (what the doc writers don't do): who wakes an agent, the asker's list hearing of a change, files going
//! with their comment, and the notices a comment sends. Agents' use of asks (`pending`, `unpick`, waking) comes with the agents.

use super::doc::{self, CommentInput, DocComment, DocFile, DocThread, ThreadAsk, ThreadInput};
use super::files;
use crate::native::Engine;
use crate::native::db::iso_now;
use crate::native::docs::Shared;
use regex::Regex;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::LazyLock;

/// `Who`: who did something, for the stamps kept in the doc.
pub struct Who<'a> {
    pub id: &'a str,
    pub name: &'a str,
}

/// A comment as the API says it, with where it is.
pub struct Got {
    pub view: Value,
    pub canvas_id: String,
    pub thread: DocThread,
    pub comment: DocComment,
    pub first: bool,
}

/// An ask to one of the asker's agents.
#[derive(Clone)]
pub struct AskIn {
    pub token_id: String,
    pub agent_name: String,
    pub area: Option<Value>,
}

/// What `add` takes: a new thread (`thread_id` None) or a reply.
#[derive(Default)]
pub struct Add {
    pub canvas: String,
    pub node_id: Option<String>,
    pub thread_id: Option<String>,
    pub author_id: String,
    pub author_name: String,
    pub text: String,
    pub by_token: Option<String>,
    pub ask: Option<AskIn>,
    pub area: Option<Value>,
    pub canvas_wide: bool,
    pub quote: Option<Value>,
    pub files: Vec<DocFile>,
}

/// An ask is waiting: the person's last word needs an answer (`isWaiting`).
pub fn is_waiting(person: Option<&str>, agent: Option<&str>, delivered: Option<&str>) -> bool {
    match person {
        None => false,
        Some(p) => agent.is_none_or(|a| p > a) || delivered.is_some_and(|d| p > d),
    }
}

pub(crate) static MENTION: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"@\[([^\]\n]{1,80})\]\(user:([^)\s]{1,80})\)").expect("a pattern"));

/// core `mentionedIds`.
pub fn mentioned_ids(text: &str) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    for m in MENTION.captures_iter(text) {
        let id = m[2].to_string();
        if !out.contains(&id) {
            out.push(id);
        }
    }
    out
}

/// core `clip`.
fn clip(text: &str, max: usize) -> String {
    let units: Vec<u16> = text.encode_utf16().collect();
    if units.len() <= max {
        return text.to_string();
    }
    let cut = String::from_utf16_lossy(&units[..max - 1]);
    let word = match cut.rfind(char::is_whitespace) {
        Some(i) => cut[..i].trim_end().to_string(),
        None => cut.clone(),
    };
    let word = if word.is_empty() { cut.clone() } else { word };
    format!("{}…", if word.encode_utf16().count() * 2 > max { word } else { cut })
}

/// The comments in `after` that `before` lacks and no agent wrote, each with its canvas, its view and the people in its
/// thread before it: what `comment_notify` takes. For writes that came around the engine's own API (a window, the host).
pub fn fresh_comments(before: &[DocThread], after: &[DocThread]) -> Vec<(String, Value, Vec<String>)> {
    let mut fresh = Vec::new();
    for t in after {
        let known: &[DocComment] = before.iter().find(|b| b.id == t.id).map(|b| b.comments.as_slice()).unwrap_or_default();
        let mut participants: Vec<String> = vec![];
        for c in known {
            let mentioned = if c.deleted { vec![] } else { mentioned_ids(&c.text) };
            for p in std::iter::once(c.by.clone()).chain(mentioned) {
                if !participants.contains(&p) {
                    participants.push(p);
                }
            }
        }
        for (i, c) in t.comments.iter().enumerate() {
            if c.agent.is_none() && !known.iter().any(|k| k.id == c.id) {
                fresh.push((t.canvas_id.clone(), doc::comment_view(t, c, i == 0), participants.clone()));
            }
        }
    }
    fresh
}

impl Engine {
    /// `projectDocs.forCanvas`: the doc holding a canvas's comments.
    pub(crate) fn comment_doc(&self, canvas: &str) -> Option<Shared> {
        self.project_doc(&self.placement(canvas))
    }

    /// `projectDocs.all`.
    pub(crate) fn comment_docs(&self) -> Vec<Shared> {
        self.all_projects().into_iter().filter_map(|p| self.project_doc(&p.id)).collect()
    }

    /// Runs `f` on a doc and lets the doc know it changed.
    fn comment_write<R>(&self, d: &Shared, f: impl FnOnce(&yrs::Doc) -> R) -> R {
        let mut live = d.lock().expect("doc");
        let out = f(&live.doc);
        live.changed();
        out
    }

    /// `find`: the thread a comment is in (a thread by its id first), and its doc.
    fn comment_find(&self, comment: &str) -> Option<(Shared, DocThread, usize)> {
        let docs = self.comment_docs();
        for d in &docs {
            if let Some(t) = doc::thread_of(&d.lock().expect("doc").doc, comment) {
                return Some((d.clone(), t, 0));
            }
        }
        for d in &docs {
            for t in doc::threads_of(&d.lock().expect("doc").doc, None) {
                if let Some(i) = t.comments.iter().position(|c| c.id == comment) {
                    return Some((d.clone(), t, i));
                }
            }
        }
        None
    }

    pub(crate) fn comment_thread(&self, thread: &str) -> Option<(Shared, DocThread)> {
        self.comment_docs()
            .into_iter()
            .find_map(|d| doc::thread_of(&d.lock().expect("doc").doc, thread).map(|t| (d.clone(), t)))
    }

    /// `threads`: a canvas's threads as the API says them.
    pub fn comment_threads(&self, canvas: &str) -> Vec<Value> {
        let Some(d) = self.comment_doc(canvas) else { return vec![] };
        let threads = doc::threads_of(&d.lock().expect("doc").doc, Some(canvas));
        threads.iter().map(doc::thread_view).collect()
    }

    /// `delivered`: the agent has seen the thread up to `at`.
    pub fn comment_delivered(&self, thread: &str, at: &str) {
        let Some((d, t)) = self.comment_thread(thread) else { return };
        if t.ask.is_some() {
            self.comment_write(&d, |doc| doc::mark_ask_delivered(doc, thread, at).ok());
            self.comment_touched(thread);
        }
    }

    /// The asker's list hears of a change (`touched`).
    fn comment_touched(&self, thread: &str) {
        if self.comment_thread(thread).is_some_and(|(_, t)| t.ask.is_some()) {
            self.user_event("asks", json!({}));
        }
    }

    /// `get`.
    pub(crate) fn comment_get(&self, id: &str) -> Option<Got> {
        let (_, t, i) = self.comment_find(id)?;
        let c = t.comments[i].clone();
        Some(Got {
            view: doc::comment_view(&t, &c, i == 0),
            canvas_id: t.canvas_id.clone(),
            thread: t,
            comment: c,
            first: i == 0,
        })
    }

    /// `fileOf`: a sent file on a canvas's comments, with the comment it is on.
    pub fn comment_file_of(&self, canvas: &str, file: &str) -> Option<(DocFile, DocComment, String)> {
        let d = self.comment_doc(canvas)?;
        let threads = doc::threads_of(&d.lock().expect("doc").doc, Some(canvas));
        threads.into_iter().find_map(|t| {
            t.comments.iter().find_map(|c| {
                c.files
                    .iter()
                    .find(|f| f.get("id").and_then(Value::as_str) == Some(file))
                    .map(|f| (f.clone(), c.clone(), t.id.clone()))
            })
        })
    }

    /// `filesInThread`.
    pub fn comment_files_in_thread(&self, thread: &str) -> usize {
        self.comment_thread(thread).map_or(0, |(_, t)| t.comments.iter().map(|c| c.files.len()).sum())
    }

    /// `askToken`: the agent a thread is addressed to, if it is an ask.
    pub fn comment_ask_token(&self, thread: &str) -> Option<String> {
        self.comment_thread(thread)?.1.ask.map(|a| a.agent)
    }

    /// `participants`: the people taking part in a thread: its writers and the people mentioned in it.
    pub fn comment_participants(&self, thread: &str) -> Vec<String> {
        let mut out: Vec<String> = vec![];
        for c in self.comment_thread(thread).map(|(_, t)| t.comments).unwrap_or_default() {
            let mentioned = if c.deleted { vec![] } else { mentioned_ids(&c.text) };
            for p in std::iter::once(c.by).chain(mentioned) {
                if !out.contains(&p) {
                    out.push(p);
                }
            }
        }
        out
    }

    /// `removeFile`: takes a file off its comment; its bytes go. The note it was on.
    pub fn comment_remove_file(&self, canvas: &str, file: &str) -> Option<String> {
        let d = self.comment_doc(canvas)?;
        let (f, c, thread) = self.comment_file_of(canvas, file)?;
        self.comment_write(&d, |doc| doc::drop_comment_file(doc, &thread, &c.id, file)).ok()?;
        self.comment_drop_bytes(canvas, &[f]);
        self.comment_touched(&thread);
        Some(self.comment_thread(&thread).map(|(_, t)| t.node_id).unwrap_or_default())
    }

    /// The bytes of files that left their comment (or went with it).
    pub fn comment_drop_bytes(&self, canvas: &str, files: &[DocFile]) {
        let list: Vec<(String, String)> = files
            .iter()
            .filter_map(|f| Some((f.get("id")?.as_str()?.to_string(), f.get("mime")?.as_str()?.to_string())))
            .collect();
        files::drop_bytes(&self.config.data.join("comment-files"), canvas, &list);
    }

    /// `add`: starts a thread, or replies when `thread_id` names one on the same canvas. None: refused.
    pub fn comment_add(&self, a: Add) -> Option<Got> {
        let d = self.comment_doc(&a.canvas)?;
        let id = uuid::Uuid::new_v4().to_string();
        let at = iso_now();
        let input = CommentInput {
            id: Some(id.clone()),
            by: a.author_id.clone(),
            name: Some(a.author_name.clone()),
            agent: a.by_token.clone(),
            text: a.text.clone(),
            files: a.files.clone(),
            area: None,
        };
        let mut ask_token = a.ask.as_ref().map(|k| k.token_id.clone());
        let mut wakes = ask_token.is_some();
        if let Some(tid) = &a.thread_id {
            let root = doc::thread_of(&d.lock().expect("doc").doc, tid).filter(|r| r.canvas_id == a.canvas)?;
            ask_token = root.ask.as_ref().map(|k| k.agent.clone());
            wakes = ask_token.is_some() && a.by_token.is_none() && a.author_id == root.comments[0].by;
            let reply = CommentInput {
                area: if wakes { a.area.clone() } else { None },
                ..input
            };
            self.comment_write(&d, |doc| {
                doc::add_comment(doc, &root.id, &reply, &at)?;
                if root.resolved.is_some() {
                    doc::reopen_thread(doc, &root.id)?;
                }
                Ok::<(), String>(())
            })
            .ok()?;
        } else {
            let node = a.node_id.clone()?;
            let on_area = a.ask.as_ref().is_some_and(|k| k.area.is_some());
            if node.is_empty() && !on_area && ask_token.is_none() && !a.canvas_wide {
                return None;
            }
            let ask = a.ask.as_ref().map(|k| ThreadAsk {
                agent: k.token_id.clone(),
                name: Some(k.agent_name.clone()),
                area: k.area.clone(),
                delivered: None,
            });
            let t = ThreadInput {
                comment: input,
                canvas_id: a.canvas.clone(),
                node_id: node.clone(),
                quote: a.quote.clone().filter(|_| !node.is_empty()),
                ask,
            };
            self.comment_write(&d, |doc| doc::add_thread(doc, &t, &at)).ok()?;
        }
        let made = self.comment_get(&id);
        if let Some(token) = ask_token {
            if wakes {
                if let Some(m) = made.as_ref().filter(|_| a.by_token.is_none()) {
                    self.ask_seal(&m.thread.id, &m.comment, &token);
                }
                self.agents_around.emit(crate::native::agents::Event::Pending(token));
            }
            self.comment_touched(a.thread_id.as_deref().unwrap_or(&id));
        }
        made
    }

    /// A note moved to another canvas under the same id (`onNoteMoved`): its comments' files, threads, votes and agreements
    /// follow, and so do its rows (versions, heights, tracker items); both canvases' windows reload its comments.
    pub fn note_moved(&self, from: &str, to: &str, node: &str) {
        let files: Vec<(String, String)> = self
            .comment_doc(from)
            .map(|d| doc::threads_of(&d.lock().expect("doc").doc, Some(from)))
            .unwrap_or_default()
            .iter()
            .filter(|t| t.node_id == node)
            .flat_map(|t| t.comments.iter().flat_map(|c| c.files.iter()))
            .map(|f| (f["id"].as_str().unwrap_or("").to_string(), f["mime"].as_str().unwrap_or("").to_string()))
            .collect();
        files::move_bytes(&self.comment_dir(), from, to, &files);
        if let (Some(a), Some(b)) = (self.comment_doc(from), self.comment_doc(to)) {
            if std::sync::Arc::ptr_eq(&a, &b) {
                let live = a.lock().expect("doc");
                let _ = doc::move_canvas_data(&live.doc, None, from, to, Some(node));
                drop(live);
                a.lock().expect("doc").changed();
            } else {
                let (x, y) = (a.lock().expect("doc"), b.lock().expect("doc"));
                let _ = doc::move_canvas_data(&x.doc, Some(&y.doc), from, to, Some(node));
                drop((x, y));
                a.lock().expect("doc").changed();
                b.lock().expect("doc").changed();
            }
        }
        {
            let db = self.db.lock().expect("db");
            for t in ["node_version", "agent_edit", "node_height", "auto_done_mark", "tracker_item", "index_stamp"] {
                let _ = db.execute(
                    &format!("UPDATE {t} SET canvas_id = ?1 WHERE canvas_id = ?2 AND node_id = ?3"),
                    [to, from, node],
                );
            }
        }
        for id in [from, to] {
            self.comment_changed(id, node);
        }
    }

    /// A removed person's unsent uploads go (`forgetUser`).
    pub fn comment_forget_user(&self, user: &str) {
        files::forget_user(&self.db.lock().expect("db"), &self.comment_dir(), user);
    }

    /// `badgesChanged`: the person's windows count again, at most once in two seconds per canvas.
    pub fn badges_changed(&self, canvas: &str) {
        static PENDING: std::sync::LazyLock<std::sync::Mutex<std::collections::HashSet<String>>> = std::sync::LazyLock::new(Default::default);
        let Ok(rt) = tokio::runtime::Handle::try_current() else { return };
        if !PENDING.lock().expect("pending").insert(canvas.to_string()) {
            return;
        }
        let payload = json!({ "t": "event", "event": "badges", "data": { "canvasId": canvas } }).to_string();
        let docs = self.docs.all();
        let canvas = canvas.to_string();
        rt.spawn(async move {
            tokio::time::sleep(std::time::Duration::from_secs(2)).await;
            PENDING.lock().expect("pending").remove(&canvas);
            for d in docs {
                let live = d.lock().expect("doc");
                if live.name.starts_with("me:") {
                    live.broadcast_stateless(&payload);
                }
            }
        });
    }

    /// `edit`.
    pub fn comment_edit(&self, id: &str, text: &str) {
        let Some((d, t, _)) = self.comment_find(id) else { return };
        let _ = self.comment_write(&d, |doc| doc::edit_comment(doc, &t.id, id, text, &iso_now()));
        self.ask_reseal(&t.id, id);
        self.comment_touched(&t.id);
    }

    /// `remove`: a thread's first comment with replies is blanked, so the replies keep their place; a blanked one goes with its last reply.
    pub fn comment_remove(&self, id: &str) {
        let Some((d, t, i)) = self.comment_find(id) else { return };
        let asker = t.ask.as_ref().map(|_| t.comments[0].by.clone());
        let root = &t.comments[0];
        let first = i == 0;
        let _ = self.comment_write(&d, |doc| {
            if first && t.comments.len() > 1 {
                doc::blank_comment(doc, &t.id, id)
            } else if !first && root.deleted && t.comments.len() == 2 {
                doc::delete_thread(doc, &t.id)
            } else {
                doc::delete_comment(doc, &t.id, id)
            }
        });
        self.ask_reseal(&t.id, id);
        self.comment_drop_bytes(&t.canvas_id, &t.comments[i].files);
        if asker.is_some() {
            self.user_event("asks", json!({}));
        }
    }

    /// `resolve`: `by` resolves it, None opens it again.
    pub fn comment_resolve(&self, thread: &str, by: Option<Who>) {
        let Some((d, _)) = self.comment_thread(thread) else { return };
        let _ = self.comment_write(&d, |doc| match by {
            Some(w) => doc::resolve_thread(doc, thread, (w.id, w.name), &iso_now()),
            None => doc::reopen_thread(doc, thread),
        });
        self.comment_touched(thread);
    }

    /// The window's canvas hears its comments changed on a note.
    pub fn comment_changed(&self, canvas: &str, node: &str) {
        if let Some(c) = self.docs.get(&format!("canvas:{canvas}")) {
            c.lock()
                .expect("doc")
                .broadcast_stateless(&json!({ "t": "comments", "node": node }).to_string());
        }
    }

    /// `onComment`'s notices: mentions, then replies to the people already in the thread; only people who can open the canvas.
    pub fn comment_notify(&self, canvas: &str, comment: &Value, participants: &[String], by_agent: bool) {
        self.badges_changed(canvas);
        let me = self.person_id();
        let there = self.person_in(&self.placement(canvas)).map_or_else(|| me.clone(), |p| p.0);
        let here = |id: &str| if id == there { me.clone() } else { id.to_string() };
        let thread = comment["threadId"].as_str().unwrap_or("");
        let ask = by_agent && self.comment_ask_token(thread).is_some();
        let author = here(comment["authorId"].as_str().unwrap_or(""));
        let can = |id: &str| (ask || id != author) && id == me;
        let text = comment["text"].as_str().unwrap_or("");
        let mentioned: Vec<String> = mentioned_ids(text).iter().map(|i| here(i)).filter(|i| can(i)).collect();
        let about = json!({ "canvasId": canvas, "threadId": thread });
        let to_mention = self.notify_wanting(&mentioned, "mention", &about);
        let replies: Vec<String> = participants.iter().map(|p| here(p)).filter(|p| can(p) && !mentioned.contains(p)).collect();
        let to_reply = self.notify_wanting(&replies, "reply", &about);
        if to_mention.is_empty() && to_reply.is_empty() {
            return;
        }
        let title = self
            .comment_doc(canvas)
            .and_then(|d| crate::native::projectdoc::canvas_entry(&d.lock().expect("doc").doc, canvas))
            .and_then(|e| e.get("title").and_then(Value::as_str).map(str::to_string))
            .unwrap_or_default();
        let plain = MENTION.replace_all(text, "@$1");
        let excerpt = clip(&plain.split_whitespace().collect::<Vec<_>>().join(" "), 140);
        let data =
            json!({ "canvasId": canvas, "canvasTitle": title, "nodeId": comment["nodeId"], "threadId": thread, "by": comment["authorName"], "text": excerpt });
        self.notify_send(&to_mention, "mention", data.clone());
        self.notify_send(&to_reply, "reply", data);
    }
}

// --- The person's own asks: sealed in the journal, since a hosted project's doc takes any editor's writes ---

/// The asks and replies to one agent that this engine's person wrote: comment id → their words' fingerprint.
pub struct Sealed(HashMap<String, String>);

impl Sealed {
    /// Written on this engine, with its words as they were left here.
    pub fn own(&self, c: &DocComment) -> bool {
        self.0.get(&c.id).is_some_and(|sig| *sig == seal_of(c))
    }
}

fn seal_of(c: &DocComment) -> String {
    files::sha256_hex(format!("{}\n{}", c.at, c.text).as_bytes())
}

impl Engine {
    fn ask_seal(&self, thread: &str, c: &DocComment, token: &str) {
        let _ = self.db.lock().expect("db").execute(
            "INSERT OR REPLACE INTO ask_own (comment_id, thread_id, token_id, sig) VALUES (?1, ?2, ?3, ?4)",
            rusqlite::params![c.id, thread, token, seal_of(c)],
        );
    }

    /// What the person (`by`) wrote or changed in their own ask threads from their window (`/collab`): sealed as
    /// `comment_add` seals it, and the agent told.
    pub(crate) fn ask_seal_window(&self, before: &[DocThread], after: &[DocThread], by: &str) {
        for t in after {
            let Some(token) = t.ask.as_ref().map(|a| a.agent.clone()) else { continue };
            if t.comments.first().is_none_or(|root| root.by != by) {
                continue;
            }
            let known = before.iter().find(|b| b.id == t.id).map(|b| b.comments.as_slice()).unwrap_or_default();
            let fresh: Vec<&DocComment> = t
                .comments
                .iter()
                .filter(|c| c.by == by && c.agent.is_none() && !known.iter().any(|k| k.id == c.id && seal_of(k) == seal_of(c)))
                .collect();
            for c in &fresh {
                self.ask_seal(&t.id, c, &token);
            }
            if !fresh.is_empty() {
                self.agents_around.emit(crate::native::agents::Event::Pending(token));
            }
        }
    }

    /// The person changed or took back a comment: a seal on it follows, and goes when the comment or its thread went.
    fn ask_reseal(&self, thread: &str, comment: &str) {
        let now = self.comment_thread(thread).map(|(_, t)| t.comments.into_iter().find(|c| c.id == comment));
        let db = self.db.lock().expect("db");
        let _ = match now {
            None => db.execute("DELETE FROM ask_own WHERE thread_id = ?1", [thread]),
            Some(None) => db.execute("DELETE FROM ask_own WHERE comment_id = ?1", [comment]),
            Some(Some(c)) => db.execute("UPDATE ask_own SET sig = ?1 WHERE comment_id = ?2", [seal_of(&c), c.id]),
        };
    }

    /// The seals on asks to `token`.
    pub(crate) fn ask_sealed(&self, token: &str) -> Sealed {
        let db = self.db.lock().expect("db");
        let rows = db.prepare("SELECT comment_id, sig FROM ask_own WHERE token_id = ?1").and_then(|mut st| {
            st.query_map([token], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?
                .collect::<Result<HashMap<_, _>, _>>()
        });
        Sealed(rows.unwrap_or_default())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn waiting_and_mentions() {
        assert!(is_waiting(Some("2"), None, None));
        assert!(!is_waiting(Some("2"), Some("3"), None));
        assert!(is_waiting(Some("2"), Some("3"), Some("1")));
        assert!(!is_waiting(None, None, None));
        assert_eq!(mentioned_ids("Hi @[Ann](user:a1) and @[Ann](user:a1), @[Bo](user:b_2)"), vec!["a1", "b_2"]);
        assert_eq!(clip("short", 140), "short");
        assert!(clip(&"word ".repeat(60), 140).ends_with('…'));
    }

    fn comment(id: &str, by: &str, text: &str, agent: Option<&str>) -> DocComment {
        DocComment {
            id: id.into(),
            by: by.into(),
            name: None,
            agent: agent.map(str::to_string),
            at: "2026-12-05T10:00:00Z".into(),
            edited_at: None,
            text: text.into(),
            files: vec![],
            deleted: false,
            area: None,
        }
    }

    fn thread(id: &str, comments: Vec<DocComment>) -> DocThread {
        DocThread {
            id: id.into(),
            canvas_id: "c1".into(),
            node_id: "n1".into(),
            quote: None,
            ask: None,
            resolved: None,
            comments,
        }
    }

    #[test]
    fn fresh_comments_are_the_new_ones_with_the_thread_before() {
        let before = vec![thread("t1", vec![comment("a", "ann", "hi @[Bea](user:bea)", None)])];
        let after = vec![
            thread(
                "t1",
                vec![
                    comment("a", "ann", "hi @[Bea](user:bea)", None),
                    comment("b", "bea", "yes", None),
                    comment("x", "ann", "agent", Some("tok")),
                ],
            ),
            thread("t2", vec![comment("c", "ann", "new", None)]),
        ];
        let fresh = fresh_comments(&before, &after);
        let ids: Vec<&str> = fresh.iter().map(|f| f.1["id"].as_str().unwrap()).collect();
        assert_eq!(ids, vec!["b", "c"]);
        assert_eq!(fresh[0].0, "c1");
        assert_eq!(fresh[0].2, vec!["ann", "bea"]);
        assert!(fresh[1].2.is_empty());
        assert!(fresh_comments(&after, &after).is_empty());
    }
}
