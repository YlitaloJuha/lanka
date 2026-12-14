//! What agents write (`agents/agent.ts` and the `api*` writes of `canvases/canvases.ts`): canvases made, copied, offered as
//! templates and trashed, notes added, edited, tracked and deleted: all as the engine's person, named for the token.

use super::{ApiErr, Caller, R};
use crate::native::Engine;
use crate::native::canvas::doc::{self, ORIGIN_SERVER};
use crate::native::canvas::format::{self, FolderDoc, jnum, track_date};
use crate::native::canvas::history::{self, Version};
use crate::native::canvas::layout::{self, js_round};
use crate::native::text::{js_trim, new_id};
use crate::native::tracking::track::{self, ItemIndex, LinkItem};
use serde_json::{Map, Value, json};
use std::collections::HashSet;

/// Who writes: the person's id, the name shown (`authorName`: "Claude (Ann)" for an agent) and the presence id.
pub struct Who {
    pub user_id: String,
    pub name: String,
    pub agent_id: String,
}

const STATES: [&str; 4] = ["not-planned", "planned", "in-progress", "done"];
const FACTS: [&str; 11] = [
    "state",
    "priority",
    "start",
    "due",
    "estimate",
    "owner",
    "labels",
    "milestones",
    "parent",
    "blockedBy",
    "files",
];
const MAX_LABELS: usize = 10;
const MAX_FILES: usize = 20;
const MAX_MILESTONES: usize = 4;

pub(super) fn check_state(expected: Option<&str>, current: Option<&str>) -> R<()> {
    if expected.is_some() && expected != current {
        return Err(ApiErr::new(409, "This task has changed. Its newer state was kept."));
    }
    Ok(())
}

pub(super) fn clamp_width(w: f64) -> f64 {
    js_round(w).clamp(200.0, 1600.0)
}

fn num_of(v: &Value, k: &str) -> Option<f64> {
    v.get(k).and_then(Value::as_f64)
}

/// core `applyReplacements`: each `old` once, in order; the failure is "missing", "many" or "empty".
fn apply_replacements(text: &str, ops: &[(String, String)]) -> Result<String, (&'static str, String)> {
    let mut out = text.to_string();
    for (old, new) in ops {
        if old.is_empty() {
            return Err(("empty", old.clone()));
        }
        let Some(at) = out.find(old.as_str()) else {
            return Err(("missing", old.clone()));
        };
        let next = at + out[at..].chars().next().map_or(1, char::len_utf8);
        if out[next..].contains(old.as_str()) {
            return Err(("many", old.clone()));
        }
        out = format!("{}{}{}", &out[..at], new, &out[at + old.len()..]);
    }
    Ok(out)
}

/// core `replaceFailureText`.
fn replace_failure(kind: &str, old: &str) -> String {
    let shown = if old.encode_utf16().count() > 80 {
        format!("{}…", crate::native::text::slice16(old, 80))
    } else {
        old.to_string()
    };
    match kind {
        "empty" => "A replacement needs the text to replace (old)".into(),
        "many" => format!("“{shown}” occurs more than once in the note: give more of the text around it"),
        _ => format!("“{shown}” isn't in the note (it may have changed since you read it): read it again"),
    }
}

pub(super) fn next_text(text: &str, patch: &Map<String, Value>) -> R<String> {
    let mut next = patch.get("text").and_then(Value::as_str).map_or_else(|| text.to_string(), str::to_string);
    if let Some(ops) = patch.get("replace").and_then(Value::as_array).filter(|r| !r.is_empty()) {
        let ops: Vec<(String, String)> = ops
            .iter()
            .map(|o| (o["old"].as_str().unwrap_or("").to_string(), o["new"].as_str().unwrap_or("").to_string()))
            .collect();
        next = apply_replacements(&next, &ops).map_err(|(kind, old)| ApiErr::new(if kind == "missing" { 409 } else { 400 }, replace_failure(kind, &old)))?;
    }
    if let Some(add) = patch.get("append").and_then(Value::as_str).filter(|a| !a.is_empty()) {
        next = crate::native::git::item::append_text(&next, add);
    }
    Ok(next)
}

impl Engine {
    pub fn agent_who(&self, c: &Caller) -> Who {
        let (id, name) = self.me();
        match &c.agent {
            Some(a) => Who {
                user_id: id,
                name: format!("{} ({name})", a.name),
                agent_id: format!("agent:{}", a.token_id),
            },
            None => Who {
                agent_id: id.clone(),
                user_id: id,
                name,
            },
        }
    }

    /// `editable`: a canvas you can open and change.
    pub fn agent_editable(&self, c: &Caller, id: &str) -> R<()> {
        c.may_change()?;
        if self.agent_role(c, id)? != "editor" {
            return Err(ApiErr::forbidden("You can only read this canvas"));
        }
        Ok(())
    }

    /// `refuseIfLocked`: someone is editing the note.
    pub(super) fn refuse_if_locked(&self, id: &str, node: &str) -> R<()> {
        let list = self.locks.lock().expect("locks").list(id);
        match list.iter().find(|l| l["node"] == node) {
            Some(h) => Err(ApiErr::new(
                409,
                format!("{} is editing this note; try again when they're done", h["name"].as_str().unwrap_or("")),
            )),
            None => Ok(()),
        }
    }

    /// `wrote`, inside the write: the next save is theirs, the note's new version, an editing minute.
    pub(super) fn agent_wrote(&self, d: &yrs::Doc, id: &str, node: &str, who: &Who) {
        self.edited_by(id, Some(&who.user_id), &who.name);
        let folder = doc::folder_doc_from_ydoc(d, &format::iso_now_s());
        if let Some((title, text)) = history::note_of(&folder, node) {
            let db = self.db.lock().expect("db");
            history::record(
                &db,
                id,
                node,
                &Version {
                    source: "api",
                    user_id: Some(&who.user_id),
                    user_name: &who.name,
                    title: &title,
                    text: &text,
                },
                None,
            );
        }
        self.touch_activity(id, &who.agent_id, &who.name);
    }

    pub(super) fn run_write<T>(&self, id: &str, act: impl FnOnce(&yrs::Doc) -> T) -> R<T> {
        self.write_canvas(id, act).map_err(ApiErr::not_found)
    }

    // --- Notes ---

    /// `apiAddNote`: a note placed beside `near`, at `x`/`y`, or in free space.
    pub fn agent_add_note(&self, c: &Caller, id: &str, note: &Value) -> R<String> {
        self.agent_editable(c, id)?;
        let who = self.agent_who(c);
        let node = new_id();
        let text = note["text"].as_str().unwrap_or("").to_string();
        let title = note["title"].as_str().filter(|t| !t.is_empty()).map(str::to_string);
        self.review_write(c, id, &node, |d| {
            let known = self.heights(id);
            let l = layout::layout_of(d, &known);
            let occupied = layout::boxes(d, &known);
            let w = clamp_width(num_of(note, "w").unwrap_or(360.0));
            let near = note["near"].as_str().and_then(|n| l.rects.iter().find(|r| r.id == n)).map(|r| r.b);
            let (x, y) = match (num_of(note, "x"), num_of(note, "y")) {
                (Some(x), Some(y)) => (js_round(x), js_round(y)),
                _ => layout::free_spot_near(&occupied, w, layout::estimate_note_height(&text, w), near.as_ref(), note["side"] == "below"),
            };
            let now = format::iso_now_s();
            let mut raw =
                json!({ "id": node, "x": jnum(x), "y": jnum(y), "w": jnum(w), "z": jnum(layout::max_z(d) + 1.0), "createdAt": now, "updatedAt": now });
            if let Some(t) = &title {
                raw["text"] = json!({ "title": t });
            }
            let block = format::decode_block(raw.as_object().expect("an object"), &now);
            doc::insert_node(d, &block, &text);
            self.agent_wrote(d, id, &node, &who);
        })?;
        Ok(node)
    }

    /// `apiUpdateNode`: text edits (`text`, `replace`, `append`, `title`) and position, refused when the note moved on
    /// (`baseVersion`) or someone is editing it.
    pub fn agent_update_note(&self, c: &Caller, id: &str, node: &str, patch: &Map<String, Value>) -> R<()> {
        let who = self.agent_who(c);
        self.refuse_if_locked(id, node)?;
        let found = self.review_write(c, id, node, |d| -> R<bool> {
            let now = format::iso_now_s();
            let folder = doc::folder_doc_from_ydoc(d, &now);
            let Some(b) = format::blocks(&folder.manifest).into_iter().find(|b| b["id"] == node) else {
                return Ok(false);
            };
            let current = history::note_of(&folder, node);
            if let (Some((title, text)), Some(base)) = (&current, patch.get("baseVersion").and_then(Value::as_str)) {
                let version = super::read::note_version(title, text, b);
                if version != base {
                    return Err(ApiErr::new(
                        409,
                        format!("The note changed since you read it (it is at version {version} now): read it again and redo your change on that text"),
                    ));
                }
            }
            let edits_text = ["text", "append", "title"].iter().any(|k| patch.contains_key(*k))
                || patch.get("replace").and_then(Value::as_array).is_some_and(|r| !r.is_empty());
            if edits_text && let Some((title, text)) = current.clone() {
                let next = next_text(&text, patch)?;
                self.checkpoint(id, node, &title, &text);
                let new_title = patch.get("title").and_then(Value::as_str).map_or(title, str::to_string);
                doc::set_node_text(d, node, &next, &new_title, ORIGIN_SERVER);
            }
            if ["x", "y", "w"].iter().any(|k| patch.contains_key(*k)) {
                let mut f = doc::folder_doc_from_ydoc(d, &now);
                if let Some(Value::Array(blocks)) = f.manifest.get_mut("blocks")
                    && let Some(b) = blocks.iter_mut().filter_map(Value::as_object_mut).find(|b| b["id"] == node)
                {
                    for k in ["x", "y"] {
                        if let Some(v) = patch.get(k).and_then(Value::as_f64) {
                            b.insert(k.into(), jnum(js_round(v)));
                        }
                    }
                    if let Some(v) = patch.get("w").and_then(Value::as_f64) {
                        b.insert("w".into(), jnum(clamp_width(v)));
                    }
                }
                doc::apply_folder_doc(d, &f, ORIGIN_SERVER);
            }
            self.agent_wrote(d, id, node, &who);
            Ok(true)
        })??;
        if !found {
            return Err(ApiErr::not_found("No such note"));
        }
        Ok(())
    }

    /// `apiDeleteNode`.
    pub fn agent_delete_note(&self, c: &Caller, id: &str, node: &str) -> R<()> {
        self.agent_remove_note(c, id, node, false)
    }

    /// `moved`: the note goes to another canvas, so it is not recorded as deleted.
    pub(super) fn agent_remove_note(&self, c: &Caller, id: &str, node: &str, moved: bool) -> R<()> {
        self.agent_editable(c, id)?;
        let who = self.agent_who(c);
        self.refuse_if_locked(id, node)?;
        let remove = |d: &yrs::Doc| {
            let now = format::iso_now_s();
            let mut f: FolderDoc = doc::folder_doc_from_ydoc(d, &now);
            let Some(Value::Array(blocks)) = f.manifest.get_mut("blocks") else {
                return false;
            };
            let Some(at) = blocks.iter().position(|b| b["id"] == node) else {
                return false;
            };
            if moved {
                history::moved_out(id, node);
            } else if let Some((title, text)) = history::note_of(&f, node) {
                self.checkpoint(id, node, &title, &text);
            }
            self.edited_by(id, Some(&who.user_id), &who.name);
            if let Some(Value::Array(blocks)) = f.manifest.get_mut("blocks") {
                blocks.remove(at);
            }
            f.bodies.remove(node);
            if let Some(Value::Array(groups)) = f.manifest.get_mut("groups") {
                for g in groups.iter_mut() {
                    if let Some(m) = g.get_mut("memberIDs").and_then(Value::as_array_mut) {
                        m.retain(|x| x != node);
                    }
                }
                groups.retain(|g| g["memberIDs"].as_array().is_some_and(|m| !m.is_empty()));
            }
            doc::apply_folder_doc(d, &f, ORIGIN_SERVER);
            self.touch_activity(id, &who.agent_id, &who.name);
            true
        };
        let found = if moved {
            self.run_write(id, remove)?
        } else {
            self.review_write(c, id, node, remove)?
        };
        if !found {
            return Err(ApiErr::not_found("No such note"));
        }
        Ok(())
    }

    // --- Spec tracking ---

    /// A parent or blocker ref an agent gives, checked and written as Lanka writes it.
    fn agent_item_ref(&self, id: &str, node: &str, key: &str, r: &str, what: &str) -> R<String> {
        let clean = format::track_ref(Some(&json!(r)));
        let doc = self.current_doc(id);
        let here: Vec<track::Item> = doc.as_ref().map(track::items_of).unwrap_or_default();
        let mut all: Vec<LinkItem> = here.iter().map(|i| LinkItem::of(id, i)).collect();
        if let Some(n) = clean.as_deref().and_then(track::item_ref_parts).and_then(|p| p.0) {
            for x in self.elsewhere(id, &[n]) {
                all.push(LinkItem {
                    canvas: x["canvasId"].as_str().unwrap_or("").into(),
                    node: x["nodeId"].as_str().unwrap_or("").into(),
                    key: x["key"].as_str().unwrap_or("").into(),
                    label: x["label"].as_str().unwrap_or("").into(),
                    state: x["state"].as_str().map(str::to_string),
                    parent: x["parent"].as_str().map(str::to_string),
                    blocked_by: x["blockedBy"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter_map(|b| b.as_str().map(str::to_string))
                        .collect(),
                });
            }
        }
        let to = clean.as_deref().and_then(|c| ItemIndex::new(&all).resolve(c, (id, node, key)));
        let Some(to) = to else {
            return Err(ApiErr::bad(format!(
                "{what} “{}” is no tracked item you can open (other than this one). Give an item's `ref` from list_items, `<noteId>` for a tracked note, or `#<shape>` for a shape in the same note",
                crate::native::text::slice16(r, 120)
            )));
        };
        let t = &all[to];
        let same: Vec<track::Item> = all
            .iter()
            .filter(|i| i.canvas == t.canvas)
            .map(|i| track::Item {
                node_id: i.node.clone(),
                key: i.key.clone(),
                ..Default::default()
            })
            .collect();
        Ok(track::item_ref_for(&t.node, &t.key, node, track::shape_id_shared(&same, &t.node, &t.key)))
    }

    /// The milestone names an agent gives, as the canvas's project names them now: open ones only, one of a kind.
    fn agent_milestone_names(&self, id: &str, names: &[Value]) -> R<Vec<String>> {
        if names.len() > MAX_MILESTONES {
            return Err(ApiErr::bad(format!("At most {MAX_MILESTONES} milestones")));
        }
        let defs = self.milestone_names(&self.placement(id), &crate::native::tracking::today_iso());
        let mut out: Vec<String> = vec![];
        let mut kinds: HashSet<String> = HashSet::new();
        for n in names {
            let m = n.as_str().and_then(|n| crate::native::tracking::service::find_milestone(&defs, n));
            let Some(m) = m else {
                let open: Vec<&str> = defs.iter().filter(|m| m.state != "closed").map(|m| m.name.as_str()).collect();
                return Err(ApiErr::bad(format!(
                    "“{}” is no milestone of this project{}",
                    crate::native::text::slice16(n.as_str().unwrap_or(""), 60),
                    if open.is_empty() {
                        " (it has none yet: create_milestone makes one)".to_string()
                    } else {
                        format!("; open ones: {}", open.join(", "))
                    }
                )));
            };
            if m.state == "closed" {
                return Err(ApiErr::bad(format!("{} is closed: pick an open milestone, or reopen it first", m.name)));
            }
            if !kinds.insert(m.kind.clone()) {
                return Err(ApiErr::bad("An item is in one milestone at a time"));
            }
            out.push(m.name.clone());
        }
        Ok(out)
    }

    /// `setItem` for a note or file: its state, dates, owner, priority, estimate, labels, milestones, files, parent and
    /// blockers; text changes in `also` go through first. Going in progress without a start sets it to today.
    pub fn agent_set_item(&self, c: &Caller, id: &str, node: &str, patch: &Map<String, Value>, also: Option<&Map<String, Value>>) -> R<()> {
        self.agent_set_item_in(c, id, node, None, patch, also)
    }

    /// `setItem`: `shape` (`<diagram>:<id>`, or a bare id only one diagram has) tracks that diagram shape instead.
    pub fn agent_set_item_in(
        &self,
        c: &Caller,
        id: &str,
        node: &str,
        shape: Option<&str>,
        patch: &Map<String, Value>,
        also: Option<&Map<String, Value>>,
    ) -> R<()> {
        self.agent_editable(c, id)?;
        let who = self.agent_who(c);
        let mut set: Map<String, Value> = Map::new();
        let expected = patch.get("expectedState").and_then(Value::as_str);
        if expected.is_some() && (also.is_some() || !patch.contains_key("state") || patch.len() != 2) {
            return Err(ApiErr::bad("expectedState requires a state-only change"));
        }
        if let Some(v) = patch.get("state") {
            if !v.is_null() && !v.as_str().is_some_and(|s| STATES.contains(&s)) {
                return Err(ApiErr::bad("state is not-planned, planned, in-progress or done (null clears it)"));
            }
            set.insert("state".into(), v.clone());
        }
        for f in ["start", "due"] {
            let Some(v) = patch.get(f) else { continue };
            if v.is_null() {
                set.insert(f.into(), Value::Null);
            } else {
                let Some(d) = track_date(Some(v)) else {
                    return Err(ApiErr::bad(format!("{f} is a date, YYYY-MM-DD (null clears it)")));
                };
                set.insert(f.into(), json!(d));
            }
        }
        if let Some(v) = patch.get("owner") {
            if v.is_null() {
                set.insert("owner".into(), Value::Null);
            } else {
                let text = v.as_str().unwrap_or("");
                let people = self.people_of(id);
                let Some(p) = track::resolve_person(Some(text), &people) else {
                    return Err(ApiErr::bad(format!(
                        "No one who can open this canvas is “{}”. Give their name, email or id.",
                        crate::native::text::slice16(text, 80)
                    )));
                };
                set.insert("owner".into(), json!(owner_token(&p.id, &p.name)));
            }
        }
        if let Some(v) = patch.get("mark") {
            if shape.is_none() {
                return Err(ApiErr::bad("mark is for a diagram shape"));
            }
            if !v.is_null() && !v.as_str().is_some_and(|m| crate::native::canvas::track_lines::MARKS.contains(&m)) {
                return Err(ApiErr::bad(format!(
                    "mark is {} (null clears it)",
                    crate::native::canvas::track_lines::MARKS.join(", ")
                )));
            }
            set.insert("mark".into(), v.clone());
        }
        if let Some(v) = patch.get("canvas") {
            if shape.is_none() {
                return Err(ApiErr::bad("canvas is for a diagram shape"));
            }
            if !v.is_null() {
                let target = v.as_str().unwrap_or("");
                if target == id {
                    return Err(ApiErr::bad("A canvas can't sit inside itself"));
                }
                if !crate::native::canvas::diagram_edit::is_canvas_ref(target) || self.agent_role(c, target).is_err() || self.canvas_folder(target).is_none() {
                    return Err(ApiErr::not_found(format!("Canvas {} not found", crate::native::text::slice16(target, 80))));
                }
            }
            set.insert("canvas".into(), v.clone());
        }
        if let Some(v) = patch.get("priority") {
            if v.is_null() {
                set.insert("priority".into(), Value::Null);
            } else {
                let Some(p) = format::track_priority(Some(v)) else {
                    return Err(ApiErr::bad("priority is very-high, high, medium, low or very-low (null clears it)"));
                };
                set.insert("priority".into(), json!(p));
            }
        }
        if let Some(v) = patch.get("estimate") {
            if v.is_null() {
                set.insert("estimate".into(), Value::Null);
            } else {
                let Some(e) = format::track_estimate(Some(v)) else {
                    return Err(ApiErr::bad("estimate is a number from 0 to 10000, in the project's unit (null clears it)"));
                };
                set.insert("estimate".into(), jnum(e));
            }
        }
        if let Some(v) = patch.get("labels") {
            if let Some(list) = v.as_array() {
                let bad = list.iter().find(|l| {
                    !l.as_str()
                        .is_some_and(|s| !s.contains([',', '\n', '\r']) && format::clean_label(l, 40).is_some())
                });
                if let Some(b) = bad {
                    return Err(ApiErr::bad(format!(
                        "“{}” isn't a label: 1 to 40 characters, no commas",
                        crate::native::text::slice16(b.as_str().unwrap_or(""), 60)
                    )));
                }
                if list.len() > MAX_LABELS {
                    return Err(ApiErr::bad(format!("At most {MAX_LABELS} labels")));
                }
            }
            set.insert("labels".into(), v.clone());
        }
        if let Some(v) = patch.get("milestones") {
            set.insert(
                "milestones".into(),
                if v.is_null() {
                    Value::Null
                } else {
                    json!(self.agent_milestone_names(id, v.as_array().map_or(&[][..], Vec::as_slice))?)
                },
            );
        }
        if let Some(v) = patch.get("files") {
            if let Some(list) = v.as_array() {
                if let Some(b) = list.iter().find(|f| format::track_file(f).is_none()) {
                    return Err(ApiErr::bad(format!(
                        "“{}” isn't a repo path: from the repo's root, no .. or \\, letters, digits, spaces and . _ - @ + , = only; a folder ends in /",
                        crate::native::text::slice16(b.as_str().unwrap_or(""), 80)
                    )));
                }
                if list.len() > MAX_FILES {
                    return Err(ApiErr::bad(format!("At most {MAX_FILES} files")));
                }
                set.insert("files".into(), json!(list.iter().filter_map(format::track_file).collect::<Vec<_>>()));
            } else {
                set.insert("files".into(), Value::Null);
            }
        }
        let at = shape.map(|s| self.agent_shape_in(id, node, s)).transpose()?;
        let key = at.as_ref().map(|(n, s)| format!("{n}:{s}")).unwrap_or_default();
        if let Some(v) = patch.get("parent") {
            set.insert(
                "parent".into(),
                if v.is_null() {
                    Value::Null
                } else {
                    json!(self.agent_item_ref(id, node, &key, v.as_str().unwrap_or(""), "The parent")?)
                },
            );
        }
        if let Some(v) = patch.get("blockedBy") {
            let refs = match v.as_array() {
                None => Value::Null,
                Some(l) => json!(
                    l.iter()
                        .map(|r| self.agent_item_ref(id, node, &key, r.as_str().unwrap_or(""), "The blocker"))
                        .collect::<R<Vec<_>>>()?
                ),
            };
            set.insert("blockedBy".into(), refs);
        }
        if let Some(also) = also {
            self.agent_update_note(c, id, node, also)?;
        }
        if let Some(at) = at {
            return self.agent_track_shape(c, id, node, at, &set, expected);
        }
        let today = crate::native::tracking::today_iso();
        self.review_write(c, id, node, |d| {
            let now = format::iso_now_s();
            let mut f = doc::folder_doc_from_ydoc(d, &now);
            let Some(Value::Array(blocks)) = f.manifest.get_mut("blocks") else {
                return Err(ApiErr::not_found("No such note"));
            };
            let Some(b) = blocks.iter_mut().filter_map(Value::as_object_mut).find(|b| b["id"] == node) else {
                return Err(ApiErr::not_found("No such note"));
            };
            check_state(expected, b.get("state").and_then(Value::as_str))?;
            patch_block(b, &set, &today);
            doc::apply_folder_doc(d, &f, ORIGIN_SERVER);
            self.agent_wrote(d, id, node, &who);
            Ok(())
        })?
    }

    // --- Canvases ---

    /// `create`.
    pub fn agent_create(&self, c: &Caller, title: &str, project: Option<&str>, template: Option<&str>) -> R<Value> {
        c.may_change()?;
        let made = crate::native::canvas::routes::make_entry(self, project.map(str::to_string), Some(title.to_string()), template, None)
            .map_err(|(s, m)| ApiErr::new(s, m))?;
        let mut v = json!({ "id": made.entry["id"], "title": made.entry["title"], "projectId": made.project });
        if let Some(t) = template {
            v["template"] = json!(made.source.unwrap_or_else(|| t.to_string()));
        }
        v["notes"] = made.entry["nodeCount"].clone();
        Ok(v)
    }

    /// `duplicate`.
    pub fn agent_duplicate(&self, c: &Caller, id: &str, title: Option<&str>, project: Option<&str>) -> R<Value> {
        c.may_change()?;
        self.agent_role(c, id)?;
        let project = project.map(str::to_string).unwrap_or_else(|| self.placement(id));
        let made =
            crate::native::canvas::routes::make_entry(self, Some(project), title.map(str::to_string), None, Some(id)).map_err(|(s, m)| ApiErr::new(s, m))?;
        Ok(json!({ "id": made.entry["id"], "title": made.entry["title"], "projectId": made.project, "from": id, "notes": made.entry["nodeCount"] }))
    }

    /// `setTemplate`: offers a canvas as a template, or stops (`None`).
    pub fn agent_set_template(&self, c: &Caller, id: &str, scope: Option<&str>, description: Option<&str>) -> R<Value> {
        c.may_change()?;
        let role = self.agent_role(c, id)?;
        let now = self.template_mark(id);
        if (scope.is_some() || now.is_some()) && role != "editor" {
            return Err(ApiErr::forbidden("This canvas is read-only for your person"));
        }
        if let Some(s) = scope {
            self.template_set(id, s, description);
        } else if now.is_some() {
            self.template_forget(id);
        }
        Ok(json!({ "id": id, "template": self.template_mark(id).unwrap_or(Value::Null) }))
    }

    /// `trashCanvas`.
    pub fn agent_trash(&self, c: &Caller, id: &str) -> R<Value> {
        c.may_change()?;
        self.agent_role(c, id)?;
        let project = self.placement(id);
        self.place(id, &project);
        let (trashed, title) = self.delete_canvas(id).map_err(ApiErr::not_found)?;
        let (person, name) = self.me();
        let _ = self.db.lock().expect("db").execute(
            "INSERT OR REPLACE INTO canvas_trash (canvas_id, folder, title, project_id, deleted_by, deleted_by_name, deleted_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            rusqlite::params![id, trashed, title, project, person, name, crate::native::db::iso_now()],
        );
        if let Some(doc) = self.project_doc(&project) {
            let mut live = doc.lock().expect("doc");
            let creator: Option<String> = self
                .db
                .lock()
                .expect("db")
                .query_row("SELECT user_id FROM canvas_owner WHERE canvas_id = ?1", [id], |r| r.get(0))
                .ok();
            crate::native::projectdoc::mark_trashed(&live.doc, id, &title, &trashed, Some((&person, &name)), creator.as_deref().unwrap_or("lanka"));
            live.changed();
        }
        self.library_event();
        Ok(json!({ "id": id, "title": title, "trashed": true }))
    }
}

/// core `ownerToken`.
pub fn owner_token(id: &str, name: &str) -> String {
    let cleaned: String = name.chars().map(|c| if matches!(c, '[' | ']' | '\n' | '\r') { ' ' } else { c }).collect();
    let collapsed = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    let short = crate::native::text::slice16(js_trim(&collapsed), 80);
    format!("@[{}](user:{id})", if short.is_empty() { "Someone" } else { &short })
}

/// `patchNodeTrack`: a note's facts, changed in place (`withStart` first).
pub(super) fn patch_block(b: &mut Map<String, Value>, set: &Map<String, Value>, today: &str) {
    let mut set = set.clone();
    if set.get("state").and_then(Value::as_str) == Some("in-progress") && !set.contains_key("start") && track_date(b.get("start")).is_none() {
        set.insert("start".into(), json!(today));
    }
    let strs = |v: &Value| -> Vec<String> { v.as_array().into_iter().flatten().filter_map(|x| x.as_str().map(str::to_string)).collect() };
    for k in FACTS {
        let Some(v) = set.get(k) else { continue };
        let now = b.get(k).cloned();
        let next: Option<Value> = if v.is_null() {
            None
        } else {
            match k {
                "state" => v.as_str().filter(|s| STATES.contains(s)).map(|s| json!(s)).or(now),
                "start" | "due" => track_date(Some(v)).map(|d| json!(d)).or(now),
                "owner" => format::owner(Some(v)).map(|o| json!(o)).or(now),
                "priority" => format::track_priority(Some(v)).map(|p| json!(p)).or(now),
                "estimate" => format::track_estimate(Some(v)).map(jnum).or(now),
                "labels" if v.is_array() => format::track_labels(&strs(v)).map(|l| json!(l)),
                "milestones" if v.is_array() => Some(crate::native::tracking::api_track::clean_milestones(&strs(v)))
                    .filter(|l| !l.is_empty())
                    .map(|l| json!(l)),
                "parent" => format::track_ref(Some(v)).map(|r| json!(r)).or(now),
                "blockedBy" if v.is_array() => Some(crate::native::tracking::api_track::clean_refs(&strs(v)))
                    .filter(|l| !l.is_empty())
                    .map(|l| json!(l)),
                "files" if v.is_array() => format::track_files(Some(v)).map(|l| json!(l)),
                _ => now,
            }
        };
        match next {
            Some(n) => {
                b.insert(k.into(), n);
            }
            None => {
                b.remove(k);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn op(a: &str, b: &str) -> (String, String) {
        (a.to_string(), b.to_string())
    }

    #[test]
    fn replaces_text_that_occurs_once_in_order_and_says_why_one_fails() {
        assert_eq!(apply_replacements("- [ ] a\n- [ ] b", &[op("- [ ] b", "- [x] b")]).unwrap(), "- [ ] a\n- [x] b");
        assert_eq!(apply_replacements("ab", &[op("a", "c"), op("cb", "d")]).unwrap(), "d");
        assert_eq!(apply_replacements("a a", &[op("a", "b")]), Err(("many", "a".into())));
        assert_eq!(apply_replacements("a", &[op("z", "b")]), Err(("missing", "z".into())));
        assert_eq!(apply_replacements("a", &[op("", "b")]), Err(("empty", String::new())));
        assert!(replace_failure("missing", "z").contains("isn't in the note"));
        assert!(replace_failure("many", "a").contains("occurs more than once"));
        assert!(replace_failure("many", &"x".repeat(100)).contains(&format!("{}…", "x".repeat(80))));
    }
}
