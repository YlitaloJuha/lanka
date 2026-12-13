//! What agents read (`agents/agent.ts`): the canvas list, search, projects, one canvas as `V1Canvas` (`toV1`), items.

use super::{ApiErr, Caller, R};
use crate::native::Engine;
use crate::native::canvas::format::{self, FolderDoc, jnum};
use crate::native::canvas::history::display_title;
use crate::native::canvas::items::shape_canvases;
use crate::native::canvas::layout::{self, Bx};
use crate::native::canvas::{diagram, track_lines};
use crate::native::tracking::service::{MilestoneName, Query, find_milestone, owner_for};
use crate::native::tracking::track::{self, Item, ItemIndex, LinkItem};
use serde_json::{Map, Value, json};
use std::collections::{HashMap, HashSet};

impl Engine {
    /// `role`: a canvas you can't open doesn't exist for you.
    pub(crate) fn agent_role(&self, c: &Caller, id: &str) -> R<&'static str> {
        if self.canvas_folder(id).is_none() {
            return Err(ApiErr::not_found(format!("Canvas {id} not found")));
        }
        Ok(
            if c.agent.as_ref().is_some_and(|a| a.read_only) || self.project_read_only(&self.placement(id)) {
                "viewer"
            } else {
                "editor"
            },
        )
    }

    /// `list`.
    pub fn agent_list(&self, c: &Caller) -> Vec<Value> {
        self.refresh_projects();
        let names: HashMap<String, String> = self.all_projects().into_iter().map(|p| (p.id, p.name)).collect();
        let scan = self.folders.lock().expect("folders").scan();
        scan.canvases
            .iter()
            .map(|cv| {
                let id = cv["id"].as_str().unwrap_or("");
                let project = self.placement(id);
                let mut v = json!({
                    "id": id,
                    "title": cv["title"],
                    "role": if c.agent.as_ref().is_some_and(|a| a.read_only) || self.project_read_only(&project) { "viewer" } else { "editor" },
                    "project": names.get(&project).cloned().unwrap_or_default(),
                    "projectId": project,
                    "notes": cv["nodeCount"],
                });
                if let Some(u) = cv.get("updatedAt").filter(|u| !u.is_null()) {
                    v["updatedAt"] = u.clone();
                }
                v
            })
            .collect()
    }

    /// `search`.
    pub fn agent_search(&self, q: &str) -> Vec<Value> {
        let q = crate::native::text::slice16(q, 200);
        crate::native::indexes::search(&self.db.lock().expect("db"), &q, 40).unwrap_or_default()
    }

    /// `projects`: your projects and their people.
    pub fn agent_projects(&self) -> Vec<Value> {
        let people = self.people();
        let folders: std::collections::HashMap<String, String> = self.code_folders_all().into_iter().collect();
        self.projects_for()
            .into_iter()
            .map(|p| {
                let role = p["myRole"].clone();
                let mut v = json!({
                    "id": p["id"],
                    "name": p["name"],
                    "role": role,
                    "members": people.iter().map(|u| json!({ "id": u.id, "name": u.name, "email": u.email, "role": role, "mention": format!("@[{}](user:{})", u.name, u.id) })).collect::<Vec<_>>(),
                });
                if let Some(f) = p["id"].as_str().and_then(|id| folders.get(id)) {
                    v["codeFolder"] = json!(f);
                }
                v
            })
            .collect()
    }

    /// `read`: the canvas as agents see it.
    pub fn agent_read(&self, c: &Caller, id: &str) -> R<Value> {
        let role = self.agent_role(c, id)?;
        let doc = self.current_doc(id).ok_or_else(|| ApiErr::not_found(format!("Canvas {id} not found")))?;
        Ok(self.to_v1(id, &doc, role))
    }

    /// `items`: tracked items on every canvas, filtered and sorted.
    pub fn agent_items(&self, q: &Query, base: &str) -> Vec<Value> {
        self.track_list(&|_| true, q, base, &crate::native::tracking::today_iso(), false)
    }

    /// A note's versions, newest first, with their text.
    pub fn agent_versions(&self, id: &str, node: &str) -> Vec<Value> {
        crate::native::canvas::history::versions(&self.db.lock().expect("db"), id, node)
    }

    /// A note's editor's name, while someone edits it.
    fn editing_by(&self, canvas: &str, node: &str) -> Option<String> {
        let list = self.locks.lock().expect("locks").list(canvas);
        list.iter().find(|l| l["node"] == node).and_then(|l| l["name"].as_str().map(str::to_string))
    }

    pub(crate) fn to_v1(&self, id: &str, doc: &FolderDoc, role: &str) -> Value {
        let people = self.people();
        let me = self.person_id();
        let votes: HashMap<String, Vec<String>> = self
            .canvas_votes(id, &me)
            .iter()
            .map(|v| {
                let names = v["voters"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|p| p["name"].as_str().map(str::to_string))
                    .collect();
                (format!("{}/{}", v["nodeId"].as_str().unwrap_or(""), v["key"].as_str().unwrap_or("")), names)
            })
            .collect();
        let heights = self.heights(id);
        let canvas_items = track::items_of(doc);
        // Items on other canvases this one's parents and blockers name, or whose parent is here
        let mut nodes: Vec<String> = vec![];
        for i in &canvas_items {
            for r in i.parent.iter().chain(i.blocked_by.iter()) {
                let n = track::item_ref_parts(r).and_then(|p| p.0).unwrap_or_else(|| i.node_id.clone());
                if !nodes.contains(&n) {
                    nodes.push(n);
                }
            }
        }
        let elsewhere = self.elsewhere(id, &nodes);
        let project = self.placement(id);
        let today = crate::native::tracking::today_iso();
        let defs: Vec<MilestoneName> = self.milestone_names(&project, &today);

        struct Held {
            link: LinkItem,
            title: String,
            milestones: Vec<String>,
            project: Option<String>,
        }
        let strs = |v: &Value| -> Vec<String> { v.as_array().into_iter().flatten().filter_map(|x| x.as_str().map(str::to_string)).collect() };
        let mut held: Vec<Held> = canvas_items
            .iter()
            .map(|i| Held {
                link: LinkItem::of(id, i),
                title: doc.manifest["title"].as_str().unwrap_or("").to_string(),
                milestones: i.milestones.clone(),
                project: Some(project.clone()),
            })
            .collect();
        for x in &elsewhere {
            held.push(Held {
                link: LinkItem {
                    canvas: x["canvasId"].as_str().unwrap_or("").to_string(),
                    node: x["nodeId"].as_str().unwrap_or("").to_string(),
                    key: x["key"].as_str().unwrap_or("").to_string(),
                    label: x["label"].as_str().unwrap_or("").to_string(),
                    state: x["state"].as_str().map(str::to_string),
                    parent: x["parent"].as_str().map(str::to_string),
                    blocked_by: strs(&x["blockedBy"]),
                },
                title: x["canvasTitle"].as_str().unwrap_or("").to_string(),
                milestones: strs(&x["milestones"]),
                project: x["projectId"].as_str().map(str::to_string),
            });
        }
        let links: Vec<LinkItem> = held.iter().map(|h| h.link.clone()).collect();
        let index = ItemIndex::new(&links);
        let rels = track::relate(&links, &index);
        let pos: HashMap<String, usize> = links.iter().enumerate().map(|(k, l)| (l.link_key(), k)).collect();
        let at = |node: &str, key: &str| pos.get(&format!("{id}/{node}/{key}")).copied();

        let link_json = |r: &str, to: Option<usize>| -> Value {
            match to {
                Some(k) => {
                    let h = &held[k];
                    let mut v = json!({ "ref": r, "found": true, "label": h.link.label });
                    if let Some(s) = &h.link.state {
                        v["state"] = json!(s);
                    }
                    if !h.link.canvas.is_empty() {
                        v["canvasId"] = json!(h.link.canvas);
                    }
                    if !h.title.is_empty() {
                        v["canvasTitle"] = json!(h.title);
                    }
                    v["nodeId"] = json!(h.link.node);
                    v["key"] = json!(h.link.key);
                    v
                }
                None => json!({ "ref": r, "found": false }),
            }
        };

        // Milestones: the names an item gives, then the nearest ancestor's of each kind it names none of
        let parent_of = |k: usize| -> Option<usize> {
            let p = rels[k].parent.as_ref()?.1?;
            let same = held[p].link.canvas == id || held[p].project.as_deref().is_some_and(|x| x == project);
            same.then_some(p)
        };
        let own = |k: usize| -> Vec<Value> {
            held[k]
                .milestones
                .iter()
                .map(|name| match find_milestone(&defs, name) {
                    Some(d) => json!({ "name": d.name, "id": d.id, "kind": d.kind, "state": d.state }),
                    None => json!({ "name": name }),
                })
                .collect()
        };
        let milestones_of = |k: usize| -> Vec<Value> {
            let mut list = own(k);
            let mut have: HashSet<String> = list.iter().filter_map(|m| m["kind"].as_str().map(str::to_string)).collect();
            let mut seen: HashSet<usize> = [k].into();
            let mut p = parent_of(k);
            let mut depth = 0;
            while let Some(pk) = p {
                if have.len() >= 2 || depth >= 12 || seen.contains(&pk) {
                    break;
                }
                seen.insert(pk);
                for m in own(pk) {
                    let Some(kind) = m["kind"].as_str() else { continue };
                    if have.contains(kind) || list.iter().any(|x| x.get("id") == m.get("id")) {
                        continue;
                    }
                    have.insert(kind.to_string());
                    let mut m = m.clone();
                    m["via"] = json!(held[pk].link.label);
                    list.push(m);
                }
                p = parent_of(pk);
                depth += 1;
            }
            list
        };

        let owner = |t: Option<&str>| -> Option<Value> {
            match owner_for(t, &people) {
                Some(o) => Some(o),
                None => t.filter(|t| !t.is_empty()).map(|t| json!({ "name": t })),
            }
        };
        // `factsOf`, `milestonesOf` and `voted` together, as notes, shapes and items each spread them
        let facts = |f: &Item, node: &str, key: &str| -> Map<String, Value> {
            let mut o = Map::new();
            let mut put = |k: &str, v: Value| {
                o.insert(k.into(), v);
            };
            if let Some(s) = &f.state {
                put("state", json!(s));
            }
            if let Some(s) = &f.start {
                put("start", json!(s));
            }
            if let Some(s) = &f.due {
                put("due", json!(s));
            }
            if let Some(w) = owner(f.owner.as_deref()) {
                put("owner", w);
            }
            if let Some(s) = &f.priority {
                put("priority", json!(s));
            }
            if let Some(e) = f.estimate {
                put("estimate", jnum(e));
            }
            if !f.labels.is_empty() {
                put("labels", json!(f.labels));
            }
            if !f.files.is_empty() {
                put("files", json!(f.files));
            }
            let rel = at(node, key).map(|k| (k, &rels[k]));
            if let Some((_, r)) = rel {
                if let Some((rf, to)) = &r.parent {
                    put("parent", link_json(rf, *to));
                }
                if !r.blocked_by.is_empty() {
                    put("blockedBy", Value::Array(r.blocked_by.iter().map(|(rf, to)| link_json(rf, *to)).collect()));
                }
                if r.blocked {
                    put("blocked", json!(true));
                }
                if !r.children.is_empty() {
                    let done = r.children.iter().filter(|c| links[**c].state.as_deref() == Some("done")).count();
                    put("children", json!({ "done": done, "total": r.children.len() }));
                }
            }
            if track::is_late(f.state.as_deref(), f.due.as_deref(), &today) {
                put("late", json!(true));
            }
            if let Some((k, _)) = rel {
                let ms = milestones_of(k);
                if !ms.is_empty() {
                    put("milestones", Value::Array(ms));
                }
            }
            match votes.get(&format!("{node}/{key}")).filter(|n| !n.is_empty()) {
                Some(names) => {
                    put("votes", json!(names.len()));
                    put("voters", json!(names));
                }
                None if f.state.as_deref() == Some("not-planned") => put("votes", json!(0)),
                None => {}
            }
            o
        };

        let mut shapes: HashMap<String, Vec<Value>> = HashMap::new();
        for i in &canvas_items {
            let Some(shape) = &i.shape else { continue };
            let diagram_n: u64 = i.key.split(':').next().and_then(|d| d.parse().ok()).unwrap_or(0);
            let mut v = Map::new();
            v.insert("key".into(), json!(i.key));
            v.insert("diagram".into(), json!(diagram_n));
            v.insert("id".into(), json!(shape));
            v.insert("kind".into(), json!("flowchart"));
            v.insert("label".into(), json!(i.label));
            v.extend(facts(i, &i.node_id, &i.key));
            v.insert("links".into(), json!(i.links));
            if i.missing {
                v.insert("missing".into(), json!(true));
            }
            shapes.entry(i.node_id.clone()).or_default().push(Value::Object(v));
        }

        let mut notes: Vec<Value> = vec![];
        let mut items: Vec<Value> = vec![];
        for b in format::blocks(&doc.manifest) {
            let bid = b.get("id").and_then(Value::as_str).unwrap_or("");
            let f = track::block_facts(b);
            let fm = facts(&f, bid, "");
            let ty = b.get("type").and_then(Value::as_str).unwrap_or("");
            let num = |k: &str| b.get(k).cloned().unwrap_or(json!(0));
            if ty == format::TEXT_NODE {
                let text = doc.bodies.get(bid).cloned().unwrap_or_default();
                let title_raw = b.get("text").and_then(|t| t.get("title")).and_then(Value::as_str).unwrap_or("");
                let w = b.get("w").and_then(Value::as_f64).unwrap_or(360.0);
                let seen = heights.get(bid).copied();
                let h = seen.unwrap_or_else(|| layout::estimate_note_height(&text, w));
                let tracked = shapes.get(bid);
                let mut warnings: Vec<String> = vec![];
                if let Some(o) = fm.get("owner").filter(|o| o.get("id").is_none()) {
                    warnings.push(format!(
                        "The note's owner “{}” is no one who can open this canvas",
                        o["name"].as_str().unwrap_or("")
                    ));
                }
                warnings.extend(warnings_of(bid, &text, tracked));
                let lost = |key: &str, what: &str| -> Vec<String> {
                    let Some(k) = at(bid, key) else { return vec![] };
                    let r = &rels[k];
                    let mut refs: Vec<&String> = vec![];
                    if let Some((rf, None)) = &r.parent {
                        refs.push(rf);
                    }
                    refs.extend(r.blocked_by.iter().filter(|(_, t)| t.is_none()).map(|(rf, _)| rf));
                    refs.into_iter()
                        .map(|rf| format!("{what} names “{rf}” as its parent or blocker, which is no tracked item you can open (refs: `#<shape>` in the same note, `<noteId>`, `<noteId>#<shape>`)"))
                        .collect()
                };
                let lost_ms = |names: &[String], what: &str| -> Vec<String> {
                    names
                        .iter()
                        .filter(|n| find_milestone(&defs, n).is_none())
                        .map(|n| format!("{what} is in the milestone “{n}”, which this project doesn't have (list_milestones)"))
                        .collect()
                };
                warnings.extend(lost("", "The note"));
                for t in tracked.into_iter().flatten() {
                    warnings.extend(lost(t["key"].as_str().unwrap_or(""), &format!("Shape {}", t["id"].as_str().unwrap_or(""))));
                }
                warnings.extend(lost_ms(&f.milestones, "The note"));
                for i in canvas_items.iter().filter(|i| i.node_id == bid && i.shape.is_some()) {
                    warnings.extend(lost_ms(&i.milestones, &format!("Shape {}", i.shape.as_deref().unwrap_or(""))));
                }
                let mut n = Map::new();
                n.insert("id".into(), json!(bid));
                n.insert("title".into(), json!(display_title(title_raw, &text)));
                n.insert("text".into(), json!(text));
                n.insert("x".into(), num("x"));
                n.insert("y".into(), num("y"));
                n.insert("w".into(), num("w"));
                n.insert("h".into(), jnum(h));
                n.insert("hFrom".into(), json!(if seen.is_none() { "estimate" } else { "screen" }));
                if let Some(by) = self.editing_by(id, bid) {
                    n.insert("editingBy".into(), json!(by));
                }
                n.insert("version".into(), json!(note_version(title_raw, &text, b)));
                n.extend(fm);
                if text.contains("mark") {
                    let marks: Vec<Value> = track::note_marks(&text)
                        .into_iter()
                        .filter_map(|(key, m)| Some(json!({ "key": key, "shape": m.shape?, "label": m.label?, "mark": m.colours.first()? })))
                        .collect();
                    if !marks.is_empty() {
                        n.insert("marks".into(), json!(marks));
                    }
                }
                if crate::native::canvas::diagram_edit::has_arrow_line(&text) {
                    let marks = crate::native::canvas::diagram_edit::arrow_marks(&text);
                    if !marks.is_empty() {
                        n.insert("arrowMarks".into(), json!(marks));
                    }
                    let typed = crate::native::canvas::diagram_edit::arrow_types(&text);
                    if !typed.is_empty() {
                        n.insert("arrowTypes".into(), json!(typed));
                    }
                }
                if text.to_lowercase().contains("canvas") {
                    let inside: Vec<Value> = shape_canvases(&text)
                        .into_iter()
                        .map(|(canvas, key, label)| json!({ "key": key, "shape": key.split_once(':').map_or(key.as_str(), |(_, s)| s), "label": label, "canvasId": canvas }))
                        .collect();
                    if !inside.is_empty() {
                        n.insert("canvases".into(), json!(inside));
                    }
                }
                if let Some(t) = tracked {
                    n.insert("shapes".into(), json!(t));
                }
                if !warnings.is_empty() {
                    n.insert("warnings".into(), json!(warnings));
                }
                notes.push(Value::Object(n));
            } else if ty == format::CANVAS_NODE && b.get("lens").is_some_and(|l| l.get("canvas").is_some()) {
                let mut n = Map::new();
                n.insert("id".into(), json!(bid));
                n.insert("kind".into(), json!("canvas"));
                n.insert(
                    "name".into(),
                    json!(b.get("text").and_then(|t| t.get("title")).and_then(Value::as_str).unwrap_or("")),
                );
                n.insert("canvasId".into(), b["lens"]["canvas"].clone());
                n.insert("x".into(), num("x"));
                n.insert("y".into(), num("y"));
                n.insert("w".into(), num("w"));
                n.extend(fm);
                items.push(Value::Object(n));
            } else if ty == format::FILE_NODE {
                let mut n = Map::new();
                n.insert("id".into(), json!(bid));
                n.insert("kind".into(), json!("file"));
                n.insert(
                    "name".into(),
                    json!(b.get("file").and_then(|f| f.get("fileName")).and_then(Value::as_str).unwrap_or("")),
                );
                n.insert("x".into(), num("x"));
                n.insert("y".into(), num("y"));
                n.insert("w".into(), num("w"));
                n.extend(fm);
                items.push(Value::Object(n));
            }
        }
        let groups: Vec<Value> = doc.manifest["groups"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|g| {
                let ids = strs(&g["memberIDs"]);
                let boxes: Vec<Bx> = notes
                    .iter()
                    .filter(|n| ids.iter().any(|m| n["id"] == m.as_str()))
                    .map(|n| Bx {
                        x: n["x"].as_f64().unwrap_or(0.0),
                        y: n["y"].as_f64().unwrap_or(0.0),
                        w: n["w"].as_f64().unwrap_or(0.0),
                        h: n["h"].as_f64().unwrap_or(0.0),
                    })
                    .collect();
                let mut v = json!({ "id": g["id"], "title": g["title"], "members": ids });
                if let Some(f) = layout::group_frame(&boxes) {
                    let b = layout::frame_room(f);
                    v["box"] = json!({ "x": jnum(b.x), "y": jnum(b.y), "w": jnum(b.w), "h": jnum(b.h) });
                }
                v
            })
            .collect();
        json!({
            "id": id,
            "title": doc.manifest["title"],
            "role": role,
            "notes": notes,
            "items": items,
            "groups": groups,
            "estimateUnit": self.estimate_unit(&project),
        })
    }
}

/// `noteVersion`: changes with any edit to a note's title, text or tracked facts.
pub fn note_version(title: &str, text: &str, b: &Map<String, Value>) -> String {
    let plain = |k: &str| {
        b.get(k)
            .map(|v| {
                v.as_str()
                    .map_or_else(|| if v.is_null() { String::new() } else { v.to_string() }, str::to_string)
            })
            .unwrap_or_default()
    };
    let mut parts = vec![title.to_string(), text.to_string(), plain("state"), plain("due"), plain("owner")];
    if b.get("start").is_some_and(|v| v.as_str().is_some_and(|s| !s.is_empty())) {
        parts.push(plain("start"));
    }
    for k in ["priority", "estimate", "labels", "milestones", "parent", "blockedBy", "files"] {
        if let Some(v) = b.get(k).filter(|v| !v.is_null()) {
            parts.push(format!("{k}={v}"));
        }
    }
    crate::native::tracking::import::rules::hash_text(&parts.join("\u{0}"))
}

/// `warningsOf`: what Lanka couldn't follow in a note's `%% lanka` lines.
fn warnings_of(_node: &str, text: &str, tracked: Option<&Vec<Value>>) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    for t in tracked.into_iter().flatten().filter(|t| t["missing"] == true) {
        out.push(format!(
            "`%% lanka {}` names no shape in its diagram (check the id)",
            t["id"].as_str().unwrap_or("")
        ));
    }
    for t in tracked.into_iter().flatten() {
        if let Some(o) = t.get("owner").filter(|o| o.get("id").is_none()) {
            out.push(format!(
                "Shape {}'s owner “{}” is no one who can open this canvas",
                t["id"].as_str().unwrap_or(""),
                o["name"].as_str().unwrap_or("")
            ));
        }
    }
    let told: HashSet<&str> = tracked
        .into_iter()
        .flatten()
        .filter(|t| t["missing"] == true)
        .filter_map(|t| t["id"].as_str())
        .collect();
    for (_, mermaid, block) in track::diagrams(text) {
        if !mermaid {
            continue;
        }
        let there: Option<HashSet<String>> = diagram::shapes(&track_lines::code_of(&block)).map(|s| s.into_iter().map(|(id, _)| id).collect());
        for a in crate::native::canvas::diagram_edit::lost_arrow_lines(&block) {
            out.push(format!("`%% lanka arrow {a}` names no arrow in its diagram (check the ids and the label)"));
        }
        for l in track_lines::lines_of(&block) {
            if there.as_ref().is_some_and(|t| !t.contains(&l.id)) && !told.contains(l.id.as_str()) {
                out.push(format!("`%% lanka {}` names no shape in its diagram (check the id)", l.id));
            }
            for o in l.other.iter().filter(|x| is_date_part(x)) {
                let head: String = o.chars().take(5).collect();
                out.push(format!(
                    "Shape {}: “{o}” isn't a date Lanka reads ({} YYYY-MM-DD)",
                    l.id,
                    crate::native::text::js_trim(&head).to_lowercase()
                ));
            }
            if l.state.is_none() && l.start.is_none() && l.due.is_none() && l.owner.is_none() && l.links.is_empty() && !l.other.is_empty() {
                out.push(format!("`%% lanka {}` has nothing Lanka reads: {}", l.id, l.other.join(", ")));
            }
        }
    }
    out
}

/// `/^(due|start)\b/i`.
fn is_date_part(s: &str) -> bool {
    let lower = s.to_lowercase();
    ["due", "start"].iter().any(|w| {
        lower
            .strip_prefix(w)
            .is_some_and(|r| r.chars().next().is_none_or(|c| !(c.is_alphanumeric() || c == '_')))
    })
}

#[cfg(test)]
mod tests {
    use super::note_version;
    use serde_json::Map;

    #[test]
    fn a_version_changes_with_the_title_or_the_text() {
        let b = Map::new();
        assert_eq!(note_version("A", "x", &b), note_version("A", "x", &b));
        assert_ne!(note_version("A", "x", &b), note_version("A", "y", &b));
        assert_ne!(note_version("A", "x", &b), note_version("B", "x", &b));
    }

    #[test]
    fn a_version_changes_with_any_tracked_fact() {
        let facts = |v: serde_json::Value| v.as_object().unwrap().clone();
        let planned = facts(serde_json::json!({ "state": "planned" }));
        for more in [
            serde_json::json!({ "state": "planned", "files": ["src/a.ts"] }),
            serde_json::json!({ "state": "planned", "milestones": ["1.2"] }),
            serde_json::json!({ "state": "planned", "labels": ["api"] }),
        ] {
            assert_ne!(note_version("A", "x", &planned), note_version("A", "x", &facts(more)));
        }
        assert_eq!(
            note_version("A", "x", &planned),
            note_version("A", "x", &facts(serde_json::json!({ "state": "planned", "priority": null })))
        );
    }
}
