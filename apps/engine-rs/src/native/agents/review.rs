//! Local, session-grouped reviews of agent writes. Snapshots are taken under the canvas write lock.

use super::{ApiErr, Caller, R};
use crate::native::canvas::{
    doc,
    format::{self, FolderDoc},
    history,
};
use crate::native::tracking::track::{self, ItemIndex, LinkItem};
use crate::native::{Engine, db, text::new_id};
use rusqlite::{OptionalExtension, params};
use serde_json::{Value, json};

fn snapshot(f: &FolderDoc, node: &str) -> Value {
    let Some(b) = format::blocks(&f.manifest).into_iter().find(|b| b["id"] == node && format::is_text(b)) else {
        return Value::Null;
    };
    let groups: Vec<_> = f
        .manifest
        .get("groups")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|g| g["memberIDs"].as_array().is_some_and(|ids| ids.iter().any(|id| id == node)))
        .collect();
    let mut refs = serde_json::Map::new();
    if b.contains_key("parent") || b.contains_key("blockedBy") || f.bodies.get(node).is_some_and(|s| s.contains("%% lanka")) {
        let items = track::items_of(f);
        let links: Vec<_> = items.iter().map(|i| LinkItem::of("", i)).collect();
        let index = ItemIndex::new(&links);
        for item in items.iter().filter(|i| i.node_id == node) {
            for r in item.parent.iter().chain(&item.blocked_by) {
                if let Some(at) = index.resolve(r, ("", node, &item.key)) {
                    refs.insert(r.clone(), json!(items[at].label));
                }
            }
        }
    }
    json!({"block":b, "text":f.bodies.get(node), "groups": groups, "refs":refs})
}

fn equivalent(mut a: Value, mut b: Value) -> bool {
    for s in [&mut a, &mut b] {
        if let Some(o) = s.as_object_mut() {
            o.remove("refs");
        }
        if let Some(block) = s.get_mut("block").and_then(Value::as_object_mut) {
            for field in ["updatedAt", "h", "z"] {
                block.remove(field);
            }
        }
    }
    a == b
}

fn unavailable() -> ApiErr {
    ApiErr::not_found("This agent change is no longer available")
}

impl Engine {
    pub(super) fn review_write<T>(&self, c: &Caller, id: &str, node: &str, act: impl FnOnce(&yrs::Doc) -> T) -> R<T> {
        self.review_batch(c, id, &[node], act)
    }

    pub(super) fn review_batch<T>(&self, c: &Caller, id: &str, nodes: &[&str], act: impl FnOnce(&yrs::Doc) -> T) -> R<T> {
        let Some(agent) = &c.agent else { return self.run_write(id, act) };
        let writer = self.person_in(&self.placement(id)).map(|(id, name)| (id, format!("{} ({name})", agent.name)));
        self.run_write(id, |d| {
            let now = format::iso_now_s();
            let original = doc::folder_doc_from_ydoc(d, &now);
            let result = act(d);
            let updated = doc::folder_doc_from_ydoc(d, &now);
            for &node in nodes {
                let before = snapshot(&original, node);
                let after = snapshot(&updated, node);
                if before == after || equivalent(before.clone(), after.clone()) {
                    continue;
                }
                if let Some(who) = &writer {
                    crate::native::host::sync::stamp_engine_writer(d, who);
                }
                self.record_agent_change(c, id, node, before, after);
            }
            result
        })
    }

    pub(super) fn review_initial_notes(&self, c: &Caller, id: &str, nodes: &[&str], created: &FolderDoc) {
        for &node in nodes {
            self.record_agent_change(c, id, node, Value::Null, snapshot(created, node));
        }
    }

    fn record_agent_change(&self, c: &Caller, id: &str, node: &str, before: Value, after: Value) {
        let Some(agent) = &c.agent else { return };
        let kind = if before.is_null() {
            "new"
        } else if after.is_null() {
            "deleted"
        } else {
            "edited"
        };
        let shown = if after.is_null() { &before } else { &after };
        let label = history::display_title(shown["block"]["text"]["title"].as_str().unwrap_or(""), shown["text"].as_str().unwrap_or(""));
        let db = self.db.lock().expect("db");
        let session = c
            .session
            .clone()
            .or_else(|| {
                let since = db::iso(std::time::SystemTime::now() - std::time::Duration::from_secs(900));
                let sql = "SELECT session FROM agent_edit WHERE token_id=?1 AND at>=?2 ORDER BY at DESC LIMIT 1";
                db.query_row(sql, params![agent.token_id, since], |row| row.get(0)).ok()
            })
            .unwrap_or_else(new_id);
        let edit = c.edit_id.clone().unwrap_or_else(new_id);
        let sql = "INSERT INTO agent_edit (id,canvas_id,node_id,token_id,actor,session,at,kind,label,prior,result)
                VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)
                ON CONFLICT(id) DO UPDATE SET result=excluded.result,label=excluded.label
                WHERE node_id=excluded.node_id AND canvas_id=excluded.canvas_id AND result=excluded.prior";
        let values = params![
            edit,
            id,
            node,
            agent.token_id,
            agent.name,
            session,
            db::iso_now(),
            kind,
            label,
            before.to_string(),
            after.to_string()
        ];
        if let Err(err) = db.execute(sql, values) {
            eprintln!("Could not record agent change: {err}");
        }
    }

    pub(crate) fn agent_edits(&self, c: &Caller, canvas: &str, edit: Option<&str>, since: Option<&str>) -> R<Vec<Value>> {
        let can_undo = self.agent_role(c, canvas)? == "editor";
        let token = c.agent.as_ref().map(|a| a.token_id.as_str());
        let db = self.db.lock().expect("db");
        let mut stmt = db
            .prepare(
                "SELECT id,node_id,actor,session,at,kind,label,undone,prior,result FROM agent_edit
            WHERE canvas_id=?1 AND (?2 IS NULL OR id=?2) AND (?3 IS NULL OR token_id=?3) AND at>=?4 ORDER BY at DESC,rowid DESC LIMIT 100",
            )
            .map_err(|_| unavailable())?;
        let values = params![canvas, edit, token, since.unwrap_or("")];
        let rows = stmt
            .query_map(values, |row| {
                let s = |i| row.get::<_, String>(i);
                let undone: bool = row.get(7)?;
                let mut item = json!({
                    "id":s(0)?, "canvasId":canvas, "nodeId":s(1)?, "actor":s(2)?, "session":s(3)?,
                    "at":s(4)?, "kind":s(5)?, "label":s(6)?, "undone":undone, "canUndo":can_undo && !undone
                });
                if edit.is_some() {
                    let mut refs = serde_json::Map::new();
                    for (key, col) in [("before", 8), ("after", 9)] {
                        let mut snap: Value = serde_json::from_str(&s(col)?).unwrap_or_default();
                        if let Some(obj) = snap.as_object_mut() {
                            obj.remove("groups");
                            if let Some(Value::Object(map)) = obj.remove("refs") {
                                refs.extend(map);
                            }
                        }
                        item[key] = snap;
                    }
                    item["refs"] = Value::Object(refs);
                }
                Ok(item)
            })
            .map_err(|_| unavailable())?;
        rows.collect::<Result<Vec<_>, _>>().map_err(|_| unavailable())
    }

    pub(crate) fn undo_agent_edit(&self, c: &Caller, canvas: &str, edit: &str) -> R<Value> {
        self.agent_editable(c, canvas)?;
        let token = c.agent.as_ref().map(|a| a.token_id.as_str());
        let (node, prior, result): (String, String, String) = self
            .db
            .lock()
            .expect("db")
            .query_row(
                "SELECT node_id,prior,result FROM agent_edit WHERE id=?1 AND canvas_id=?2 AND undone=0 AND (?3 IS NULL OR token_id=?3)",
                params![edit, canvas, token],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .optional()
            .map_err(|_| unavailable())?
            .ok_or_else(unavailable)?;
        self.refuse_if_locked(canvas, &node)?;
        let before: Value = serde_json::from_str(&prior).map_err(|_| unavailable())?;
        let after: Value = serde_json::from_str(&result).map_err(|_| unavailable())?;
        let who = self.agent_who(c);
        let writer = self.person_in(&self.placement(canvas)).map(|(id, name)| {
            let name = c.agent.as_ref().map(|a| format!("{} ({name})", a.name)).unwrap_or(name);
            (id, name)
        });
        self.run_write(canvas, |d| {
            let mut f = doc::folder_doc_from_ydoc(d, &format::iso_now_s());
            if !equivalent(snapshot(&f, &node), after.clone()) {
                return Err(ApiErr::new(409, "The note changed again. Review its latest version before undoing."));
            }
            if let Some((title, text)) = history::note_of(&f, &node) {
                self.checkpoint(canvas, &node, &title, &text);
            }
            let blocks = f.manifest.get_mut("blocks").and_then(Value::as_array_mut).ok_or_else(unavailable)?;
            if before.is_null() {
                blocks.retain(|b| b["id"] != node);
                f.bodies.remove(&node);
            } else {
                let mut block = before["block"].clone();
                if let Some(current) = blocks.iter_mut().find(|b| b["id"] == node) {
                    for field in ["updatedAt", "h", "z"] {
                        if let Some(value) = current.get(field) {
                            block[field] = value.clone();
                        }
                    }
                    *current = block;
                } else {
                    blocks.push(block);
                    let groups = f.manifest.entry("groups").or_insert_with(|| json!([])).as_array_mut().ok_or_else(unavailable)?;
                    for old in before["groups"].as_array().into_iter().flatten() {
                        if let Some(g) = groups.iter_mut().find(|g| g["id"] == old["id"]) {
                            if let Some(ids) = g["memberIDs"].as_array_mut() {
                                ids.push(json!(node));
                            }
                        } else if old["memberIDs"].as_array().is_some_and(|ids| ids.len() == 1) {
                            groups.push(old.clone());
                        }
                    }
                }
                f.bodies.insert(node.clone(), before["text"].as_str().ok_or_else(unavailable)?.to_string());
            }
            let changed = self
                .db
                .lock()
                .expect("db")
                .execute("UPDATE agent_edit SET undone=1 WHERE id=?1 AND undone=0", [edit])
                .map_err(|_| unavailable())?;
            if changed != 1 {
                return Err(unavailable());
            }
            doc::apply_folder_doc(d, &f, doc::ORIGIN_SERVER);
            self.agent_wrote(d, canvas, &node, &who);
            if let Some(writer) = &writer {
                crate::native::host::sync::stamp_engine_writer(d, writer);
            }
            if after.is_null() {
                let _ = self
                    .db
                    .lock()
                    .expect("db")
                    .execute("DELETE FROM deleted_node WHERE canvas_id=?1 AND node_id=?2", [canvas, &node]);
            }
            Ok(json!({"ok":true,"editId":edit}))
        })?
    }
}
