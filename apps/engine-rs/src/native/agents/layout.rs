//! Agents arranging a canvas (`agents/agent.ts` `group`, `editGroup`, `addCanvasNote`, `moveNote`): frames around notes,
//! a canvas as a note on another, a note moved between canvases.

use super::{ApiErr, Caller, R};
use crate::native::Engine;
use crate::native::canvas::doc::{self, ORIGIN_SERVER, any_of, value_of};
use crate::native::canvas::files::canvas_file_path;
use crate::native::canvas::format::{self, jnum};
use crate::native::canvas::layout::{self, js_round};
use crate::native::text::{js_trim, new_id, slice16};
use serde_json::{Map, Value, json};
use yrs::{Map as _, Out, Transact};

/// `fileRefs`: the `files/…` paths a note's text names.
fn file_refs(md: &str) -> Vec<String> {
    static RE: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| regex::Regex::new(r"\bfiles/[\w-]+(?:\.[\w-]+)*").expect("a pattern"));
    RE.find_iter(md).map(|m| m.as_str().to_string()).collect()
}

fn clamp_width(w: f64) -> f64 {
    js_round(w.clamp(200.0, 1600.0))
}

fn num_of(v: &Value, k: &str) -> Option<f64> {
    v[k].as_f64()
}

impl Engine {
    fn agent_layout_wrote(&self, d: &yrs::Doc, id: &str, who: &super::write::Who) {
        let _ = d;
        self.edited_by(id, Some(&who.user_id), &who.name);
        self.touch_activity(id, &who.agent_id, &who.name);
    }

    /// `group`: a frame around two or more notes.
    pub fn agent_group(&self, c: &Caller, id: &str, note_ids: &[String], title: Option<&str>) -> R<Value> {
        self.agent_editable(c, id)?;
        let who = self.agent_who(c);
        let name = title.map(js_trim).filter(|t| !t.is_empty()).unwrap_or("Group").to_string();
        let made = self.run_write(id, |d| {
            let gid = layout::create_group(d, note_ids, &name)?;
            self.agent_layout_wrote(d, id, &who);
            let f = doc::folder_doc_from_ydoc(d, &format::iso_now_s());
            let members = f.manifest["groups"]
                .as_array()
                .and_then(|l| l.iter().find(|g| g["id"] == gid.as_str()))
                .map(|g| g["memberIDs"].clone());
            Some((gid, members))
        })?;
        let Some((gid, members)) = made else {
            return Err(ApiErr::bad("A group needs at least two notes on this canvas"));
        };
        Ok(json!({ "id": gid, "title": name, "members": members.unwrap_or_else(|| json!(note_ids)) }))
    }

    /// `editGroup`: a group's title or members (at least two notes on the canvas).
    pub fn agent_edit_group(&self, c: &Caller, id: &str, group: &str, title: Option<&str>, note_ids: Option<&[String]>) -> R<Value> {
        self.agent_editable(c, id)?;
        let who = self.agent_who(c);
        let out = self.run_write(id, |d| -> Result<Value, &'static str> {
            let nodes = d.get_or_insert_map("nodes");
            let groups = d.get_or_insert_map("groups");
            let (current, known): (Value, Vec<String>) = {
                let txn = d.transact();
                let Some(Out::Any(a)) = groups.get(&txn, group) else { return Err("no-group") };
                let known = note_ids
                    .map(|l| l.iter().filter(|n| nodes.get(&txn, n).is_some()).cloned().collect())
                    .unwrap_or_default();
                (value_of(&a), known)
            };
            let members: Vec<String> = match note_ids {
                Some(_) => {
                    let mut out: Vec<String> = vec![];
                    for n in known {
                        if !out.contains(&n) {
                            out.push(n);
                        }
                    }
                    out
                }
                None => current["memberIDs"]
                    .as_array()
                    .map(|l| l.iter().filter_map(|x| x.as_str().map(str::to_string)).collect())
                    .unwrap_or_default(),
            };
            if members.len() < 2 {
                return Err("too-few");
            }
            let new_title = title
                .map(js_trim)
                .filter(|t| !t.is_empty())
                .map(str::to_string)
                .unwrap_or_else(|| current["title"].as_str().unwrap_or("").to_string());
            let mut next = current.clone();
            next["title"] = json!(new_title);
            next["memberIDs"] = json!(members);
            groups.insert(&mut d.transact_mut_with(ORIGIN_SERVER), group, any_of(&next));
            self.agent_layout_wrote(d, id, &who);
            Ok(json!({ "id": group, "title": new_title, "members": members }))
        })?;
        match out {
            Ok(v) => Ok(v),
            Err("no-group") => Err(ApiErr::not_found("No such group on this canvas")),
            Err(_) => Err(ApiErr::bad("A group needs at least two notes on this canvas")),
        }
    }

    /// `addCanvasNote`: a whole canvas as a note on this one.
    pub fn agent_add_canvas_note(&self, c: &Caller, id: &str, note: &Value) -> R<Value> {
        self.agent_editable(c, id)?;
        let target = note["canvas"].as_str().unwrap_or("");
        if target == id {
            return Err(ApiErr::bad("A canvas can't sit inside itself"));
        }
        let ok = !target.is_empty() && target.len() <= 80 && target.chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '_' || ch == '-');
        if !ok || self.agent_role(c, target).is_err() || self.canvas_folder(target).is_none() {
            return Err(ApiErr::not_found(format!("Canvas {} not found", slice16(target, 80))));
        }
        let who = self.agent_who(c);
        let node = new_id();
        let title = note["title"].as_str().filter(|t| !t.is_empty()).map(str::to_string);
        self.run_write(id, |d| {
            let known = self.heights(id);
            let occupied = layout::boxes(d, &known);
            let w = clamp_width(num_of(note, "w").unwrap_or(320.0));
            let (x, y) = match (num_of(note, "x"), num_of(note, "y")) {
                (Some(x), Some(y)) => (js_round(x), js_round(y)),
                _ => layout::free_spot_near(&occupied, w, layout::CANVAS_NODE_HEIGHT, None, false),
            };
            let now = format::iso_now_s();
            let mut raw = json!({ "id": node, "type": "canvas", "x": jnum(x), "y": jnum(y), "w": jnum(w), "z": jnum(layout::max_z(d) + 1.0), "lens": { "canvas": target }, "createdAt": now, "updatedAt": now });
            if let Some(t) = &title {
                raw["text"] = json!({ "title": t });
            }
            let block = format::decode_block(raw.as_object().expect("an object"), &now);
            doc::insert_node(d, &block, "");
            self.agent_layout_wrote(d, id, &who);
        })?;
        let after = self.agent_read(c, id)?;
        after["items"]
            .as_array()
            .and_then(|l| l.iter().find(|i| i["id"] == node.as_str()))
            .cloned()
            .ok_or_else(|| ApiErr::not_found("No such note"))
    }

    /// `moveNote`: a note to another canvas, keeping its id, its files, comments and rows.
    #[allow(clippy::too_many_arguments)]
    pub fn agent_move_note(&self, c: &Caller, from: &str, node: &str, to: &str, x: Option<f64>, y: Option<f64>, near: Option<&str>) -> R<Value> {
        if from == to {
            return Err(ApiErr::bad("The note is on that canvas already: move_node places it"));
        }
        self.agent_editable(c, from)?;
        self.agent_editable(c, to)?;
        self.refuse_if_locked(from, node)?;
        for id in [from, to] {
            if self.canvas_folder(id).is_none() {
                return Err(ApiErr::not_found(format!("Canvas {id} not found")));
            }
        }
        let one = self.run_write(from, |d| {
            let f = doc::folder_doc_from_ydoc(d, &format::iso_now_s());
            let b = format::blocks(&f.manifest).into_iter().find(|b| b["id"] == node)?.clone();
            let body = f.bodies.get(node).cloned().unwrap_or_default();
            Some((b, body))
        })?;
        let Some((block, body)) = one else {
            return Err(ApiErr::not_found("No such note"));
        };
        if block["type"].as_str().unwrap_or(format::TEXT_NODE) != format::TEXT_NODE {
            return Err(ApiErr::bad("Only notes move between canvases: add files on the other canvas again"));
        }
        for rel in file_refs(&body) {
            let (Some(a), Some(b)) = (self.canvas_folder(from), self.canvas_folder(to)) else {
                continue;
            };
            let lib = &self.config.library;
            let (src, dst) = (canvas_file_path(&lib.join(a), &rel), canvas_file_path(&lib.join(b), &rel));
            let (Some(src), Some(dst)) = (src, dst) else { continue };
            if dst.exists() || !src.exists() {
                continue;
            }
            if let Some(dir) = dst.parent() {
                let _ = std::fs::create_dir_all(dir);
            }
            let _ = std::fs::copy(&src, &dst);
        }
        let who = self.agent_who(c);
        let heights = self.heights(from);
        let placed = self.run_write(to, |d| {
            let nodes = d.get_or_insert_map("nodes");
            if nodes.get(&d.transact(), node).is_some() {
                return false;
            }
            let known = self.heights(to);
            let occupied = layout::boxes(d, &known);
            let w = clamp_width(block["w"].as_f64().filter(|w| *w != 0.0).unwrap_or(360.0));
            let nearby = near
                .and_then(|n| layout::layout_of(d, &known).rects.into_iter().find(|r| r.id == n))
                .map(|r| r.b);
            let h = heights.get(node).copied().unwrap_or_else(|| layout::estimate_note_height(&body, w));
            let (px, py) = match (x, y) {
                (Some(x), Some(y)) => (js_round(x), js_round(y)),
                _ => layout::free_spot_near(&occupied, w, h, nearby.as_ref(), false),
            };
            let mut raw: Map<String, Value> = block.clone();
            raw.insert("x".into(), jnum(px));
            raw.insert("y".into(), jnum(py));
            raw.insert("w".into(), jnum(w));
            raw.insert("z".into(), jnum(layout::max_z(d) + 1.0));
            let now = format::iso_now_s();
            let b = format::decode_block(&raw, &now);
            doc::insert_node(d, &b, &body);
            self.agent_layout_wrote(d, to, &who);
            true
        })?;
        if !placed {
            return Err(ApiErr::bad("That canvas has a note with this id already"));
        }
        self.agent_remove_note(c, from, node, true)?;
        self.note_moved(from, to, node);
        let after = self.agent_read(c, to)?;
        let find = |k: &str| after[k].as_array().and_then(|l| l.iter().find(|n| n["id"] == node)).cloned();
        find("notes").or_else(|| find("items")).ok_or_else(|| ApiErr::not_found("No such note"))
    }
}

#[cfg(test)]
mod tests {
    use super::file_refs;

    #[test]
    fn finds_the_files_a_note_names() {
        assert_eq!(
            file_refs("![a](files/A1.png) and [doc](./files/B-2.pdf). Not myfiles/x"),
            vec!["files/A1.png", "files/B-2.pdf"]
        );
    }
}
