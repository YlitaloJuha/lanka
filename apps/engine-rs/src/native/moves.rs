//! What older Lanka kept as rows moves into the docs once, at start (issue #25 steps C3 to C5), as the earlier engine
//! does after its library scan: comments and votes into the project docs (`project_docs_rows`), project settings,
//! milestones and the canvas trash into theirs (`project_docs_c4`), notifications, levels, chats, prefs and seen marks into
//! each person's own doc (`me_docs_c5`). A backup comes first when rows wait; a mark says it is done. The old tables stay.

use super::canvas::doc::any_of;
use super::comments::doc::{self as cdoc, CommentInput, ThreadAsk, ThreadInput};
use super::db::{get_setting, iso_now, set_setting};
use super::docs::Shared;
use super::text::is_safe_id;
use super::tracking::docs::{Milestone, import_milestone, vote};
use super::{Engine, projectdoc};
use rusqlite::Connection;
use serde_json::{Map, Value, json};
use yrs::{Any, Array, ArrayPrelim, ArrayRef, Doc, Map as _, MapPrelim, MapRef, Out, Transact};

type Row = Map<String, Value>;

pub const C3: &str = "project_docs_rows";
pub const C4: &str = "project_docs_c4";
pub const C5: &str = "me_docs_c5";
const ORIGIN_ME: &str = "lanka:me";

fn has(db: &Connection, table: &str) -> bool {
    db.query_row("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1", [table], |_| Ok(()))
        .is_ok()
}

/// Every row of a query as plain values (none when the table isn't there).
fn rows(db: &Connection, table: &str, sql: &str) -> Vec<Row> {
    if !has(db, table) {
        return vec![];
    }
    let Ok(mut st) = db.prepare(sql) else { return vec![] };
    let names: Vec<String> = st.column_names().map(str::to_string).collect();
    st.query_map([], |r| {
        let mut m = Row::new();
        for (i, n) in names.iter().enumerate() {
            let v = match r.get_ref(i)? {
                rusqlite::types::ValueRef::Integer(x) => json!(x),
                rusqlite::types::ValueRef::Real(x) => json!(x),
                rusqlite::types::ValueRef::Text(t) => json!(String::from_utf8_lossy(t)),
                _ => Value::Null,
            };
            m.insert(n.clone(), v);
        }
        Ok(m)
    })
    .map(|r| r.flatten().collect())
    .unwrap_or_default()
}

fn s(r: &Row, k: &str) -> Option<String> {
    r.get(k).and_then(Value::as_str).map(str::to_string)
}

fn nonempty(r: &Row, k: &str) -> Option<String> {
    s(r, k).filter(|v| !v.is_empty())
}

fn flag(r: &Row, k: &str) -> bool {
    r.get(k).and_then(Value::as_i64).is_some_and(|n| n != 0)
}

fn json_of(r: &Row, k: &str) -> Option<Value> {
    serde_json::from_str(&nonempty(r, k)?).ok()
}

fn u16len(v: &str) -> usize {
    v.encode_utf16().count()
}

// --- C3: comments and votes ---

impl Engine {
    /// The doc a canvas's comments and votes live in: its project's.
    fn canvas_project_doc(&self, canvas: &str) -> Option<Shared> {
        let project = self.folders.lock().expect("folders").project_of(canvas)?;
        self.project_doc(&project)
    }

    fn move_comments(&self) {
        let (list, files) = {
            let db = self.db.lock().expect("db");
            (
                rows(&db, "comment", "SELECT * FROM comment ORDER BY canvas_id, thread_id, at, id"),
                rows(&db, "comment_file", "SELECT * FROM comment_file WHERE comment_id IS NOT NULL ORDER BY at, id"),
            )
        };
        let dir = self.config.data.join("comment-files");
        let mut files_of: std::collections::HashMap<String, Vec<Map<String, Value>>> = Default::default();
        for f in &files {
            let (Some(canvas), Some(id), Some(mime), Some(comment)) = (s(f, "canvas_id"), s(f, "id"), s(f, "mime"), s(f, "comment_id")) else {
                continue;
            };
            let Ok(path) = super::comments::files::abs(&dir, &canvas, &id, &mime) else {
                continue;
            };
            let Ok(bytes) = std::fs::read(path) else { continue };
            let mut o = Map::new();
            o.insert("id".into(), json!(id));
            o.insert("sha256".into(), json!(super::comments::files::sha256_hex(&bytes)));
            o.insert("name".into(), json!(s(f, "name").unwrap_or_default()));
            o.insert("mime".into(), json!(mime));
            for k in ["bytes", "width", "height"] {
                o.insert(k.into(), f.get(k).cloned().unwrap_or(json!(0)));
            }
            if let Some(a) = nonempty(f, "alt") {
                o.insert("alt".into(), json!(a));
            }
            if f.get("pages").and_then(Value::as_i64).is_some_and(|p| p != 0) {
                o.insert("pages".into(), f["pages"].clone());
            }
            files_of.entry(comment).or_default().push(o);
        }
        let mut threads: Vec<(String, Vec<&Row>)> = vec![];
        for r in &list {
            let key = format!("{}/{}", s(r, "canvas_id").unwrap_or_default(), s(r, "thread_id").unwrap_or_default());
            match threads.last_mut() {
                Some((k, v)) if *k == key => v.push(r),
                _ => threads.push((key, vec![r])),
            }
        }
        let mut done: Vec<String> = vec![];
        for (_, group) in threads {
            let root = group.iter().find(|r| s(r, "id") == s(r, "thread_id")).copied().unwrap_or(group[0]);
            let ordered: Vec<&Row> = std::iter::once(root).chain(group.iter().copied().filter(|r| !std::ptr::eq(*r, root))).collect();
            let Some(canvas) = nonempty(root, "canvas_id") else { continue };
            let Some(shared) = self.canvas_project_doc(&canvas) else { continue };
            let mut live = shared.lock().expect("doc");
            if self.thread_in(&live.doc, &canvas, root, &ordered, &files_of) {
                done.extend(ordered.iter().filter_map(|r| s(r, "id")));
                live.changed();
            }
        }
        if !files.is_empty() {
            let db = self.db.lock().expect("db");
            for id in done.iter().filter(|id| files_of.contains_key(*id)) {
                let _ = db.execute("DELETE FROM comment_file WHERE comment_id = ?1", [id]);
            }
        }
    }

    /// One thread into a doc: all of it or none.
    fn thread_in(&self, doc: &Doc, canvas: &str, root: &Row, ordered: &[&Row], files_of: &std::collections::HashMap<String, Vec<Map<String, Value>>>) -> bool {
        let fields = |r: &Row| CommentInput {
            id: s(r, "id"),
            by: s(r, "author_id").unwrap_or_default(),
            name: s(r, "author_name"),
            agent: nonempty(r, "by_token"),
            text: if flag(r, "deleted") { "x".into() } else { s(r, "text").unwrap_or_default() },
            files: if flag(r, "deleted") {
                vec![]
            } else {
                files_of.get(&s(r, "id").unwrap_or_default()).cloned().unwrap_or_default()
            },
            area: None,
        };
        let asked = nonempty(root, "ask_token");
        let ask = asked.as_ref().map(|agent| ThreadAsk {
            agent: agent.clone(),
            name: nonempty(root, "ask_name"),
            area: json_of(root, "area").filter(Value::is_object),
            delivered: None,
        });
        let node = s(root, "node_id").unwrap_or_default();
        let quote = json_of(root, "quote").filter(|q| q.is_object() && !node.is_empty());
        let at = |r: &Row| s(r, "at").unwrap_or_default();
        let input = ThreadInput {
            comment: fields(root),
            canvas_id: canvas.to_string(),
            node_id: node,
            quote,
            ask,
        };
        let Ok((tid, _)) = cdoc::add_thread(doc, &input, &at(root)) else {
            return false;
        };
        let rest = (|| -> Result<(), String> {
            for r in &ordered[1..] {
                let mut c = fields(r);
                c.area = if !flag(r, "deleted") && asked.is_some() {
                    json_of(r, "area").filter(Value::is_object)
                } else {
                    None
                };
                cdoc::add_comment(doc, &tid, &c, &at(r))?;
            }
            for r in ordered {
                let id = s(r, "id").unwrap_or_default();
                if let (Some(edited), false) = (nonempty(r, "edited_at"), flag(r, "deleted")) {
                    cdoc::edit_comment(doc, &tid, &id, &s(r, "text").unwrap_or_default(), &edited)?;
                }
                if flag(r, "deleted") {
                    cdoc::blank_comment(doc, &tid, &id)?;
                }
            }
            if let Some(at) = nonempty(root, "resolved_at") {
                let name = nonempty(root, "resolved_by").unwrap_or_else(|| "Someone".into());
                cdoc::resolve_thread(doc, &tid, ("lanka", &name), &at)?;
            }
            if let (Some(_), Some(at)) = (&asked, nonempty(root, "delivered_at")) {
                cdoc::mark_ask_delivered(doc, &tid, &at)?;
            }
            Ok(())
        })();
        if rest.is_err() {
            let _ = cdoc::delete_thread(doc, &tid);
            return false;
        }
        true
    }

    fn move_votes(&self) {
        let list = {
            let db = self.db.lock().expect("db");
            rows(&db, "vote", "SELECT * FROM vote ORDER BY canvas_id, at")
        };
        for r in &list {
            let (Some(canvas), Some(node), Some(user), Some(at)) = (nonempty(r, "canvas_id"), s(r, "node_id"), nonempty(r, "user_id"), nonempty(r, "at"))
            else {
                continue;
            };
            let shape = s(r, "item_key").unwrap_or_default();
            if !is_safe_id(&canvas) || !is_safe_id(&node) || !is_safe_id(&user) || u16len(&shape) > 200 {
                continue;
            }
            let Some(shared) = self.canvas_project_doc(&canvas) else { continue };
            let mut live = shared.lock().expect("doc");
            vote(&live.doc, &canvas, &node, &shape, (&user, &s(r, "user_name").unwrap_or_default()), &at);
            live.changed();
        }
    }

    // --- C4: project settings, milestones, the trash ---

    fn move_project_settings(&self) {
        for id in self.known_ids() {
            let row = {
                let db = self.db.lock().expect("db");
                let mut found = rows(&db, "project", &format!("SELECT * FROM project WHERE id = '{}'", id.replace('\'', "''")));
                if found.is_empty() {
                    found = rows(
                        &db,
                        "project_gone",
                        &format!("SELECT * FROM project_gone WHERE id = '{}'", id.replace('\'', "''")),
                    );
                }
                found.into_iter().next()
            };
            let Some(row) = row else { continue };
            let unit = nonempty(&row, "estimate_unit").filter(|u| u == "hours");
            let (auto_done, watch_off) = (flag(&row, "auto_done"), flag(&row, "watch_off"));
            if unit.is_none() && !auto_done && !watch_off {
                continue;
            }
            let (Some(shared), Some(name)) = (self.project_doc(&id), self.stored_name(&id)) else {
                continue;
            };
            let mut live = shared.lock().expect("doc");
            let has = projectdoc::read_meta(&live.doc);
            let patch = projectdoc::MetaPatch {
                estimate_unit: unit.filter(|_| has.estimate_unit.is_none()).map(Some),
                auto_done: (auto_done && !has.auto_done).then_some(true),
                watch_off: (watch_off && !has.watch_off).then_some(true),
                ..Default::default()
            };
            let _ = projectdoc::start_project(&live.doc, &name, projectdoc::ORIGIN_PROJECT);
            if !patch.is_empty() {
                let _ = projectdoc::set_meta(&live.doc, &patch, projectdoc::ORIGIN_PROJECT);
            }
            live.changed();
        }
    }

    fn move_milestones(&self) {
        let (list, closers) = {
            let db = self.db.lock().expect("db");
            (
                rows(&db, "milestone", "SELECT * FROM milestone ORDER BY project_id, position, created_at"),
                rows(
                    &db,
                    "milestone_event",
                    "SELECT milestone_id, by_id FROM milestone_event WHERE kind = 'closed' ORDER BY id",
                ),
            )
        };
        for r in &list {
            let Some(project) = nonempty(r, "project_id") else { continue };
            let Some(shared) = self.project_doc(&project) else { continue };
            let id = s(r, "id").unwrap_or_default();
            let closed_at = nonempty(r, "closed_at");
            let closed_by = nonempty(r, "closed_by");
            let closer = (closed_at.is_some() && closed_by.as_deref().is_some_and(|b| b != "Git"))
                .then(|| {
                    closers
                        .iter()
                        .rev()
                        .find(|c| s(c, "milestone_id").as_deref() == Some(&id))
                        .and_then(|c| nonempty(c, "by_id"))
                })
                .flatten();
            let m = Milestone {
                id: id.clone(),
                name: s(r, "name").unwrap_or_default(),
                kind: "release".into(),
                start: nonempty(r, "start"),
                due: nonempty(r, "due"),
                goal: nonempty(r, "goal"),
                tag: nonempty(r, "tag"),
                aliases: json_of(r, "aliases")
                    .and_then(|v| v.as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect()))
                    .unwrap_or_default(),
                order: r.get("position").and_then(Value::as_f64).unwrap_or(0.0),
                closed_at: closed_at.clone(),
                closed_by: closed_at.as_ref().and(closed_by.clone()).map(|n| (closer.clone(), n)),
                shipped_at: nonempty(r, "shipped_tag").map(|_| closed_at.clone().or_else(|| s(r, "updated_at")).unwrap_or_default()),
                shipped: nonempty(r, "shipped_tag").map(|t| (t, s(r, "shipped_url").unwrap_or_default())),
                created_by: nonempty(r, "created_by"),
                created_at: s(r, "created_at"),
                updated_at: s(r, "updated_at"),
            };
            let mut live = shared.lock().expect("doc");
            if import_milestone(&live.doc, &m).unwrap_or(false) {
                live.changed();
            }
        }
    }

    fn move_trash(&self) {
        let list = {
            let db = self.db.lock().expect("db");
            rows(&db, "canvas_trash", "SELECT * FROM canvas_trash")
        };
        for r in &list {
            let Some(project) = nonempty(r, "project_id") else { continue };
            let Some(shared) = self.project_doc(&project) else { continue };
            let by = nonempty(r, "deleted_by_name").map(|n| (nonempty(r, "deleted_by"), n));
            let mut live = shared.lock().expect("doc");
            projectdoc::trash_row(
                &live.doc,
                &s(r, "canvas_id").unwrap_or_default(),
                &s(r, "title").unwrap_or_default(),
                &s(r, "folder").unwrap_or_default(),
                &s(r, "deleted_at").unwrap_or_default(),
                by.as_ref().map(|(i, n)| (i.as_deref(), n.as_str())),
            );
            live.changed();
        }
    }

    // --- C5: each person's own doc ---

    /// `me.of(userId)`'s doc, for an id a doc can be named by.
    fn me_of(&self, user: &str) -> Option<Shared> {
        is_safe_id(user).then(|| self.docs.load(&format!("me:{user}")).0)
    }

    fn move_notifications(&self) {
        let (reads, list, levels, unfollows, digests) = {
            let db = self.db.lock().expect("db");
            (
                rows(
                    &db,
                    "notification_agent_read",
                    "SELECT notification_id, token_id, at FROM notification_agent_read",
                ),
                rows(&db, "notification", "SELECT id, user_id, kind, data, at, read_at FROM notification ORDER BY at"),
                rows(&db, "notify_level", "SELECT user_id, project_id, level FROM notify_level"),
                rows(&db, "notify_unfollow", "SELECT user_id, thread_id, at FROM notify_unfollow"),
                rows(&db, "user_pref", "SELECT user_id, value FROM user_pref WHERE key = 'digest'"),
            )
        };
        let mut agent_reads: std::collections::HashMap<String, Map<String, Value>> = Default::default();
        for r in &reads {
            agent_reads
                .entry(s(r, "notification_id").unwrap_or_default())
                .or_default()
                .insert(s(r, "token_id").unwrap_or_default(), json!(s(r, "at").unwrap_or_default()));
        }
        for r in &list {
            let (Some(user), Some(id), Some(kind), Some(at)) = (nonempty(r, "user_id"), nonempty(r, "id"), nonempty(r, "kind"), nonempty(r, "at")) else {
                continue;
            };
            let Some(me) = self.me_of(&user) else { continue };
            let Some(Value::Object(data)) = json_of(r, "data") else { continue };
            let data = super::notifications::fit(data);
            let marks = agent_reads.get(&id).cloned().unwrap_or_default();
            if !super::notifications::KINDS.contains(&kind.as_str())
                || !is_safe_id(&id)
                || u16len(&at) > 40
                || super::notifications::too_long(&data)
                || !marks.keys().all(|k| is_safe_id(k))
            {
                continue;
            }
            let mut live = me.lock().expect("doc");
            if map_has(&live.doc, "notifications", &id) {
                continue;
            }
            put(&live.doc, "notifications", &id, &json!({ "kind": kind, "at": at, "data": data }));
            if let Some(read) = nonempty(r, "read_at") {
                put(&live.doc, "read", &id, &json!(read));
            }
            if !marks.is_empty() {
                put(&live.doc, "agentRead", &id, &Value::Object(marks));
            }
            live.changed();
        }
        for r in &levels {
            let (Some(user), Some(project), Some(level)) = (nonempty(r, "user_id"), nonempty(r, "project_id"), nonempty(r, "level")) else {
                continue;
            };
            let Some(me) = self.me_of(&user) else { continue };
            let mut live = me.lock().expect("doc");
            if !map_has(&live.doc, "notifyLevels", &project) {
                super::notifications::set_level(&live.doc, &project, &level);
                live.changed();
            }
        }
        for r in &unfollows {
            let (Some(user), Some(thread), Some(at)) = (nonempty(r, "user_id"), nonempty(r, "thread_id"), nonempty(r, "at")) else {
                continue;
            };
            let Some(me) = self.me_of(&user) else { continue };
            let mut live = me.lock().expect("doc");
            super::notifications::set_following(&live.doc, &thread, false, &at);
            live.changed();
        }
        for r in &digests {
            let Some(me) = nonempty(r, "user_id").and_then(|u| self.me_of(&u)) else {
                continue;
            };
            let mut live = me.lock().expect("doc");
            if !map_has(&live.doc, "prefs", "digest") {
                put(&live.doc, "prefs", "digest", &json!(s(r, "value").as_deref() != Some("off")));
                live.changed();
            }
        }
    }

    fn move_chats(&self) {
        let (chats, messages, approvals) = {
            let db = self.db.lock().expect("db");
            (
                rows(&db, "agent_chat", "SELECT * FROM agent_chat ORDER BY started_at"),
                rows(&db, "agent_chat_message", "SELECT * FROM agent_chat_message ORDER BY at, rowid"),
                rows(&db, "agent_approval", "SELECT * FROM agent_approval ORDER BY at, rowid"),
            )
        };
        for c in &chats {
            let (Some(user), Some(id)) = (nonempty(c, "user_id"), nonempty(c, "id")) else {
                continue;
            };
            let Some(me) = self.me_of(&user) else { continue };
            let mine = |r: &&Row| s(r, "chat_id").as_deref() == Some(id.as_str());
            let msgs: Vec<&Row> = messages.iter().filter(mine).collect();
            let apps: Vec<&Row> = approvals.iter().filter(mine).collect();
            let live = me.lock().expect("doc");
            if import_chat(&live.doc, c, &msgs, &apps).is_ok() {
                drop(live);
                me.lock().expect("doc").changed();
            }
        }
    }

    fn move_prefs(&self) {
        let (prefs, seen) = {
            let db = self.db.lock().expect("db");
            (
                rows(
                    &db,
                    "user_pref",
                    "SELECT user_id, key, value FROM user_pref WHERE key LIKE 'code_folder:%' OR key IN ('desktop_agent_thinking', 'look', 'onboarding')",
                ),
                (
                    rows(&db, "canvas_seen", "SELECT user_id, canvas_id, seen_at FROM canvas_seen"),
                    rows(
                        &db,
                        "user_pref",
                        "SELECT user_id, key, value FROM user_pref WHERE key LIKE 'features_seen:%' OR key = 'digest_at'",
                    ),
                ),
            )
        };
        for r in &prefs {
            let (Some(user), Some(key), value) = (nonempty(r, "user_id"), nonempty(r, "key"), s(r, "value").unwrap_or_default()) else {
                continue;
            };
            let Some(me) = self.me_of(&user) else { continue };
            let mut live = me.lock().expect("doc");
            let doc = &live.doc;
            let done = match key.as_str() {
                "desktop_agent_thinking" => {
                    if !map_has(doc, "prefs", "thinking") {
                        let t = super::agents::claude::read_thinking(&json!(if value == "demanding" { "demanding" } else { "normal" }));
                        t.map(|(model, effort)| put(doc, "prefs", "thinking", &json!({ "model": model, "effort": effort })))
                            .is_some()
                    } else {
                        true
                    }
                }
                "look" => {
                    if !map_has(doc, "prefs", "look") {
                        let v: Value = serde_json::from_str(&value).unwrap_or(Value::Null);
                        let look = v
                            .get("look")
                            .filter(|l| l.is_object())
                            .map_or_else(|| json!({}), super::team::prefs::clean_look);
                        let at = v.get("at").and_then(Value::as_f64).filter(|a| *a > 0.0).unwrap_or(0.0);
                        put(doc, "prefs", "look", &look);
                        put(doc, "prefs", "lookAt", &json!(at));
                    }
                    true
                }
                "onboarding" => {
                    if !map_has(doc, "prefs", "onboarding") {
                        match serde_json::from_str::<Value>(&value) {
                            Ok(v) if v.is_object() => put(doc, "prefs", "onboarding", &super::team::prefs::read_onboarding(Some(v))),
                            _ => continue,
                        }
                    }
                    true
                }
                k => {
                    let project = k.trim_start_matches("code_folder:");
                    let absolute = value.starts_with('/')
                        || value.starts_with("\\\\")
                        || value.as_bytes().get(1) == Some(&b':') && value.as_bytes().get(2).is_some_and(|c| *c == b'\\' || *c == b'/');
                    if !map_has(doc, "codeFolders", project) {
                        if !is_safe_id(project) || value.is_empty() || u16len(&value) > 1000 || !absolute {
                            continue;
                        }
                        put(doc, "codeFolders", project, &json!(value));
                    }
                    true
                }
            };
            if done {
                live.changed();
            }
        }
        for r in &seen.0 {
            let (Some(user), Some(canvas), Some(at)) = (nonempty(r, "user_id"), nonempty(r, "canvas_id"), nonempty(r, "seen_at")) else {
                continue;
            };
            let Some(me) = self.me_of(&user) else { continue };
            if !is_safe_id(&canvas) {
                continue;
            }
            let mut live = me.lock().expect("doc");
            if map_str(&live.doc, "seen", &canvas).unwrap_or_default() < at {
                put(&live.doc, "seen", &canvas, &json!(at));
                live.changed();
            }
        }
        for r in &seen.1 {
            let (Some(user), Some(key), Some(value)) = (nonempty(r, "user_id"), nonempty(r, "key"), s(r, "value")) else {
                continue;
            };
            let Some(me) = self.me_of(&user) else { continue };
            let mut live = me.lock().expect("doc");
            if key == "digest_at" {
                if map_str(&live.doc, "marks", "digestAt").unwrap_or_default() < value && u16len(&value) <= 40 {
                    put(&live.doc, "marks", "digestAt", &json!(value));
                    live.changed();
                }
                continue;
            }
            let project = key.trim_start_matches("features_seen:");
            if is_safe_id(project) && map_str(&live.doc, "featuresSeen", project).unwrap_or_default() < value {
                put(&live.doc, "featuresSeen", project, &json!(value));
                live.changed();
            }
        }
    }

    /// Moves what waits, once per mark, after a backup (`moveRowsToDocs`, `moveRowsToMe`); sets the marks.
    pub fn move_rows_into_docs(&self) -> Result<(), String> {
        let todo: Vec<(&str, &str)> = {
            let db = self.db.lock().expect("db");
            super::db::rows_waiting(&db)
                .into_iter()
                .filter(|(mark, _)| get_setting(&db, mark).is_none())
                .collect()
        };
        let wants = |mark: &str| todo.iter().find(|(m, _)| *m == mark).map(|(_, what)| *what);
        let pending = |mark: &str| get_setting(&self.db.lock().expect("db"), mark).is_none();
        if pending(C3) {
            if let Some(what) = wants(C3) {
                self.upgrade_backup(what)?;
            }
            self.move_comments();
            self.move_votes();
            self.mark(C3);
        }
        if pending(C4) {
            if let Some(what) = wants(C4) {
                self.upgrade_backup(what)?;
            }
            self.move_project_settings();
            self.move_milestones();
            self.move_trash();
            self.mark(C4);
        }
        if pending(C5) {
            if let Some(what) = wants(C5) {
                self.upgrade_backup(what)?;
            }
            self.move_notifications();
            self.move_chats();
            self.move_prefs();
            self.docs.flush();
            self.mark(C5);
        }
        Ok(())
    }

    fn mark(&self, key: &str) {
        let _ = set_setting(&self.db.lock().expect("db"), key, &iso_now());
    }
}

// --- me doc writers ---

fn map_has(doc: &Doc, map: &str, key: &str) -> bool {
    let m = doc.get_or_insert_map(map);
    m.contains_key(&doc.transact(), key)
}

fn map_str(doc: &Doc, map: &str, key: &str) -> Option<String> {
    let m = doc.get_or_insert_map(map);
    let txn = doc.transact();
    match m.get(&txn, key) {
        Some(Out::Any(Any::String(v))) => Some(v.to_string()),
        _ => None,
    }
}

fn put(doc: &Doc, map: &str, key: &str, v: &Value) {
    let m = doc.get_or_insert_map(map);
    let mut txn = doc.transact_mut_with(ORIGIN_ME);
    m.insert(&mut txn, key, any_of(v));
}

/// core `importChat`: a chat from a row, ids and times kept; Err when the doc has it or a value is refused.
fn import_chat(doc: &Doc, c: &Row, messages: &[&Row], approvals: &[&Row]) -> Result<(), String> {
    let id = nonempty(c, "id").filter(|i| is_safe_id(i)).ok_or("The chat id is not usable")?;
    if map_has(doc, "chats", &id) {
        return Err("The doc has it".into());
    }
    let agent = nonempty(c, "token_id").filter(|a| is_safe_id(a)).ok_or("The agent is not usable")?;
    let agent_name = s(c, "agent_name").filter(|n| u16len(n) <= 200).ok_or("The agent's name is too long")?;
    let mut list: Vec<Value> = vec![];
    for m in messages {
        let mut o = Map::new();
        o.insert(
            "id".into(),
            json!(nonempty(m, "id").filter(|i| is_safe_id(i)).ok_or("The message id is not usable")?),
        );
        if flag(m, "by_agent") {
            o.insert("byAgent".into(), json!(true));
        }
        let units: Vec<u16> = s(m, "text").unwrap_or_default().encode_utf16().take(8000).collect();
        let text = String::from_utf16_lossy(&units);
        o.insert("text".into(), json!(text));
        o.insert(
            "at".into(),
            json!(nonempty(m, "at").filter(|a| u16len(a) <= 40).ok_or("The time is not usable")?),
        );
        if let Some(canvas) = nonempty(m, "canvas_id") {
            if !is_safe_id(&canvas) {
                return Err("The canvas id is not usable".into());
            }
            o.insert("canvasId".into(), json!(canvas));
        }
        if let Some(area) = json_of(m, "area") {
            o.insert("area".into(), cdoc::check_area(&area)?);
        }
        o.insert("files".into(), json!([]));
        if let Some(run) = json_of(m, "run") {
            o.insert("run".into(), super::agents::chats::read_run(&run).ok_or("The run is not usable")?);
        }
        if flag(m, "by_agent")
            && let Some(Value::Array(opts)) = json_of(m, "options")
            && !opts.is_empty()
            && opts.iter().all(Value::is_string)
        {
            o.insert("options".into(), Value::Array(opts));
        }
        list.push(Value::Object(o));
    }
    let mut apps: Vec<(String, Value)> = vec![];
    for a in approvals {
        let state = nonempty(a, "state")
            .filter(|st| ["waiting", "allowed", "denied", "expired"].contains(&st.as_str()))
            .ok_or("The state is not usable")?;
        let mut v = Map::new();
        v.insert(
            "tool".into(),
            json!(nonempty(a, "tool").filter(|t| u16len(t) <= 200).ok_or("The tool is not usable")?),
        );
        v.insert(
            "detail".into(),
            json!(s(a, "detail").filter(|d| u16len(d) <= 8000).ok_or("The detail is too long")?),
        );
        v.insert("at".into(), json!(s(a, "at").unwrap_or_default()));
        v.insert("state".into(), json!(state));
        if let Some(d) = nonempty(a, "decided_at") {
            v.insert("decidedAt".into(), json!(d));
        }
        apps.push((
            nonempty(a, "id").filter(|i| is_safe_id(i)).ok_or("The step id is not usable")?,
            Value::Object(v),
        ));
    }
    let chats = doc.get_or_insert_map("chats");
    let mut txn = doc.transact_mut_with(ORIGIN_ME);
    let m: MapRef = chats.insert(&mut txn, id.as_str(), MapPrelim::default());
    m.insert(&mut txn, "agent", agent.as_str());
    m.insert(&mut txn, "agentName", agent_name.as_str());
    m.insert(&mut txn, "startedAt", s(c, "started_at").unwrap_or_default().as_str());
    for (key, col) in [("endedAt", "ended_at"), ("archivedAt", "archived_at"), ("pickedAt", "delivered_at")] {
        if let Some(v) = nonempty(c, col) {
            m.insert(&mut txn, key, v.as_str());
        }
    }
    let messages_list: ArrayRef = m.insert(&mut txn, "messages", ArrayPrelim::default());
    for msg in &list {
        messages_list.push_back(&mut txn, any_of(msg));
    }
    let approvals_map: MapRef = m.insert(&mut txn, "approvals", MapPrelim::default());
    for (aid, v) in &apps {
        approvals_map.insert(&mut txn, aid.as_str(), any_of(v));
    }
    Ok(())
}
