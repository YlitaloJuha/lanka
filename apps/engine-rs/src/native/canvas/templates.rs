//! New canvases from templates and copies (`canvases/templates.ts`, core `canvas-templates.ts`, `sections.ts`,
//! `tracking/copy.ts`). Built-ins come from assets/templates.json (written from core by scripts/engine-assets.ts, the
//! canvas's name and today as placeholders); team templates are canvases marked in `canvas_template`.

use super::format::{self, FolderDoc};
use super::service::not_found;
use crate::native::Engine;
use crate::native::body::{self, Field, reply};
use crate::native::text::{js_trim, new_id};
use axum::body::Body;
use axum::extract::{Path, Request, State};
use axum::http::Response;
use serde_json::{Map, Value, json};
use std::collections::HashMap;
use std::sync::{Arc, OnceLock};

type Shared = State<Arc<Engine>>;

const TEMPLATES: &str = include_str!("../../../assets/templates.json");
const NAME: &str = "LANKANAMEPLACEHOLDER";
const NOTE_W: f64 = 300.0;
const GAP: f64 = 40.0;
const SECTION_GAP: f64 = 100.0;
const PREVIEW_NOTES: usize = 120;

fn builtins() -> &'static Vec<Value> {
    static B: OnceLock<Vec<Value>> = OnceLock::new();
    B.get_or_init(|| serde_json::from_str(TEMPLATES).expect("templates.json"))
}

fn error(status: u16, m: impl Into<String>) -> Response<Body> {
    reply(status, &json!({ "error": m.into() }))
}

fn no_content() -> Response<Body> {
    let mut r = Response::new(Body::empty());
    *r.status_mut() = axum::http::StatusCode::NO_CONTENT;
    r
}

// --- Built-ins ---

/// The sections with the canvas's name and today put in.
fn sections_for(raw: &Value, name: &str, today: &str) -> Value {
    let day0 = format::js_date_ms(&format!("{today}T00:00:00Z")).unwrap_or(0);
    fn walk(v: &Value, f: &dyn Fn(&str) -> String) -> Value {
        match v {
            Value::String(s) => Value::String(f(s)),
            Value::Array(a) => Value::Array(a.iter().map(|x| walk(x, f)).collect()),
            Value::Object(o) => Value::Object(o.iter().map(|(k, x)| (k.clone(), walk(x, f))).collect()),
            other => other.clone(),
        }
    }
    walk(raw, &|s| {
        if s.len() == 10 && s.starts_with("2000-01-") {
            let n: i64 = s[8..].parse::<i64>().unwrap_or(1) - 1;
            return format::iso_s(day0 + n * 86_400_000)[..10].to_string();
        }
        s.replace(NAME, name)
    })
}

/// `estimateHeight` (sections.ts): erring tall, so stacked notes don't overlap.
fn estimate_height(body: &str, w: f64) -> f64 {
    let per_line = ((w - 52.0) / 7.6).floor();
    let mut h = 64.0;
    let mut in_fence: Option<String> = None;
    let mut diagram: Vec<&str> = vec![];
    for line in body.split('\n') {
        if let Some(info) = line.strip_prefix("```") {
            match &in_fence {
                None => {
                    in_fence = Some(info.to_string());
                    diagram.clear();
                    if info != "mermaid" {
                        h += 16.0;
                    }
                }
                Some(f) => {
                    if f == "mermaid"
                        && diagram
                            .first()
                            .is_some_and(|d| !d.is_empty() && !(d.starts_with("flowchart") || d.starts_with("graph")))
                    {
                        h += super::layout::diagram_height(&diagram);
                    }
                    in_fence = None;
                }
            }
            continue;
        }
        if in_fence.as_deref() == Some("mermaid") {
            if line.starts_with("flowchart") || line.starts_with("graph") {
                h += 220.0;
            }
            if !diagram.is_empty() || !js_trim(line).is_empty() {
                diagram.push(line);
            }
            continue;
        }
        h += if in_fence.is_some() {
            19.0
        } else if line.starts_with("{ ") {
            120.0
        } else if line.starts_with("# ") {
            44.0
        } else if line.starts_with("## ") {
            34.0
        } else if line.starts_with('|') {
            32.0
        } else if js_trim(line).is_empty() {
            10.0
        } else {
            (format::len16(line) as f64 / per_line).ceil() * 24.0
        };
    }
    super::layout::js_round(h * 1.1)
}

/// `layoutSections`: notes stacked in columns, sections in rows, a frame each. Blocks, groups, bodies by id.
/// Blocks, groups and bodies by id.
type Content = (Vec<Map<String, Value>>, Vec<Value>, HashMap<String, String>);

pub(crate) fn layout_sections(c: &Value, now: &str) -> Content {
    let mut blocks: Vec<Map<String, Value>> = vec![];
    let mut groups = vec![];
    let mut bodies = HashMap::new();
    let arr = |v: &Value| v.as_array().cloned().unwrap_or_default();
    let mut y = 0.0;
    for row in arr(&c["rows"]) {
        let mut x = 0.0;
        let mut row_h: f64 = 0.0;
        for s in arr(&row) {
            let mut members = vec![];
            let mut cx = x;
            let mut section_h: f64 = 0.0;
            for col in arr(&s["columns"]) {
                let notes = arr(&col);
                let col_w = notes.iter().map(|n| n["w"].as_f64().unwrap_or(NOTE_W)).fold(f64::NEG_INFINITY, f64::max);
                let mut cy = y;
                for n in &notes {
                    let w = n["w"].as_f64().unwrap_or(NOTE_W);
                    let raw_body = n["body"].as_str().unwrap_or("");
                    let given = n["title"].as_str().filter(|t| !t.is_empty());
                    let heading = if given.is_some() {
                        None
                    } else {
                        raw_body.strip_prefix("## ").and_then(|r| {
                            let end = r.find('\n')?;
                            let t = &r[..end];
                            (!t.is_empty() && !t.contains(['\r', '\u{2028}', '\u{2029}'])).then_some((t, 3 + end + 1))
                        })
                    };
                    let title = given.or(heading.map(|h| h.0));
                    let id = n["id"].as_str().map(str::to_string).unwrap_or_else(new_id);
                    let body = heading.map_or(raw_body, |h| &raw_body[h.1..]);
                    let mut raw = json!({ "createdAt": now, "updatedAt": now, "id": id, "x": cx, "y": cy, "w": w, "z": blocks.len(), "content": format!("text/{id}.md") });
                    if let Some(t) = title {
                        raw["text"] = json!({ "title": t });
                    }
                    if let Some(track) = n["track"].as_object() {
                        for (k, v) in track {
                            raw[k] = v.clone();
                        }
                    }
                    blocks.push(format::decode_block(raw.as_object().expect("an object"), now));
                    bodies.insert(id.clone(), body.to_string());
                    members.push(id);
                    cy += estimate_height(body, w) + GAP;
                }
                section_h = section_h.max(cy - GAP - y);
                cx += col_w + GAP;
            }
            groups.push(json!({ "id": new_id(), "title": s["title"], "accentColorHex": s["accent"], "createdAt": now, "memberIDs": members }));
            row_h = row_h.max(section_h);
            x = cx - GAP + SECTION_GAP;
        }
        y += row_h + SECTION_GAP;
    }
    (blocks, groups, bodies)
}

/// A built-in template's title.
pub fn builtin_title(id: &str) -> Option<String> {
    builtin(id).and_then(|t| t["title"].as_str().map(str::to_string))
}

fn builtin(id: &str) -> Option<&'static Value> {
    builtins().iter().find(|t| t["id"] == id)
}

fn note_count(sections: &Value) -> usize {
    let arr = |v: &Value| v.as_array().cloned().unwrap_or_default();
    arr(&sections["rows"])
        .iter()
        .flat_map(arr)
        .flat_map(|s| arr(&s["columns"]))
        .map(|c| arr(&c).len())
        .sum()
}

// --- Previews ---

fn diagram_note(body: &str) -> bool {
    body.split('\n').any(|l| {
        let l = l.strip_suffix('\r').unwrap_or(l);
        let t = l.trim_start_matches([' ', '\t']);
        let Some(rest) = t.strip_prefix("```").or_else(|| t.strip_prefix("~~~")) else {
            return false;
        };
        let rest = rest.trim_start_matches([' ', '\t']);
        let rest = rest.strip_prefix("mermaid");
        rest.is_some_and(|r| r.trim_matches([' ', '\t']).is_empty())
    })
}

/// `templatePreview`: where notes and frames sit, for New canvas's small picture.
fn template_preview(
    blocks: &[Map<String, Value>],
    groups: &[Value],
    bodies: &HashMap<String, String>,
    heights: &HashMap<String, f64>,
    include_ids: bool,
) -> Value {
    use super::layout::js_round;
    let mut sorted: Vec<&Map<String, Value>> = blocks.iter().collect();
    sorted.sort_by(|a, b| {
        let z = |m: &Map<String, Value>| m.get("z").and_then(Value::as_f64).unwrap_or(0.0);
        z(a).partial_cmp(&z(b)).unwrap_or(std::cmp::Ordering::Equal)
    });
    let num = |v: Option<&Value>| format::js_num(v).filter(|n| *n != 0.0 && !n.is_nan());
    let notes: Vec<(String, [f64; 4], &'static str, bool)> = sorted
        .into_iter()
        .take(PREVIEW_NOTES)
        .map(|b| {
            let id = b.get("id").and_then(Value::as_str).unwrap_or("").to_string();
            let w = num(b.get("w")).unwrap_or(280.0);
            let body = bodies.get(&id).map(String::as_str).unwrap_or("");
            let ty = b.get("type").and_then(Value::as_str).unwrap_or("");
            let ratio = num(b.get("file").and_then(|f| f.get("thumbnailAspectRatio"))).unwrap_or(1.6);
            let h = heights.get(&id).copied().unwrap_or_else(|| {
                if ty == format::TEXT_NODE {
                    super::layout::estimate_note_height(body, w)
                } else if ty == format::FILE_NODE {
                    js_round(w / ratio) + 50.0
                } else {
                    num(b.get("h")).unwrap_or(200.0)
                }
            });
            let kind = if ty != format::TEXT_NODE {
                "file"
            } else if diagram_note(body) {
                "diagram"
            } else {
                "note"
            };
            let at = |k: &str| js_round(b.get(k).and_then(Value::as_f64).unwrap_or(0.0));
            (
                id,
                [at("x"), at("y"), js_round(w), js_round(h)],
                kind,
                b.get("state").is_some_and(|s| !s.is_null()),
            )
        })
        .collect();
    let by_id: HashMap<&str, [f64; 4]> = notes.iter().map(|n| (n.0.as_str(), n.1)).collect();
    let p = super::layout::GROUP_PADDING;
    let frames: Vec<([f64; 4], String)> = groups
        .iter()
        .filter_map(|g| {
            let members: Vec<[f64; 4]> = g["memberIDs"].as_array()?.iter().filter_map(|m| by_id.get(m.as_str()?).copied()).collect();
            if members.is_empty() {
                return None;
            }
            let x = members.iter().map(|m| m[0]).fold(f64::INFINITY, f64::min) - p;
            let y = members.iter().map(|m| m[1]).fold(f64::INFINITY, f64::min) - p;
            let r = members.iter().map(|m| m[0] + m[2]).fold(f64::NEG_INFINITY, f64::max) + p;
            let bt = members.iter().map(|m| m[1] + m[3]).fold(f64::NEG_INFINITY, f64::max) + p;
            let accent = g["accentColorHex"].as_str().unwrap_or("");
            let ok = accent.len() == 6 && accent.bytes().all(|c| c.is_ascii_hexdigit());
            Some(([x, y, r - x, bt - y], if ok { accent.to_string() } else { "64748b".into() }))
        })
        .collect();
    let all: Vec<[f64; 4]> = notes.iter().map(|n| n.1).chain(frames.iter().map(|f| f.0)).collect();
    if all.is_empty() {
        return json!({ "w": 0, "h": 0, "notes": [], "frames": [] });
    }
    let left = all.iter().map(|r| r[0]).fold(f64::INFINITY, f64::min);
    let top = all.iter().map(|r| r[1]).fold(f64::INFINITY, f64::min);
    let n = format::jnum;
    json!({
        "w": n(all.iter().map(|r| r[0] + r[2]).fold(f64::NEG_INFINITY, f64::max) - left),
        "h": n(all.iter().map(|r| r[1] + r[3]).fold(f64::NEG_INFINITY, f64::max) - top),
        "notes": notes.iter().map(|(id, r, kind, tracked)| {
            let mut v = json!({ "x": n(r[0] - left), "y": n(r[1] - top), "w": n(r[2]), "h": n(r[3]), "kind": kind });
            if include_ids {
                v["id"] = json!(id);
            }
            if *tracked {
                v["tracked"] = json!(true);
            }
            v
        }).collect::<Vec<_>>(),
        "frames": frames.iter().map(|(r, accent)| json!({ "x": n(r[0] - left), "y": n(r[1] - top), "w": n(r[2]), "h": n(r[3]), "accent": accent })).collect::<Vec<_>>(),
    })
}

/// A canvas's preview, its measured heights first (lenses' outlines, team templates).
pub fn preview_of(doc: &FolderDoc, heights: &HashMap<String, f64>, include_ids: bool) -> Value {
    let blocks: Vec<Map<String, Value>> = format::blocks(&doc.manifest).into_iter().cloned().collect();
    let groups = doc.manifest.get("groups").and_then(Value::as_array).cloned().unwrap_or_default();
    let bodies: HashMap<String, String> = doc.bodies.clone().into_iter().collect();
    template_preview(&blocks, &groups, &bodies, heights, include_ids)
}

// --- Copies ---

/// `copyCanvas`'s output: the manifest's own settings, then blocks, groups and bodies under new ids (old → new).
struct Copy {
    settings: Map<String, Value>,
    blocks: Vec<Map<String, Value>>,
    groups: Vec<Value>,
    bodies: HashMap<String, String>,
    ids: Vec<(String, String)>,
}

fn copy_canvas(doc: &FolderDoc, now: &str) -> Copy {
    let mut settings = doc.manifest.clone();
    for k in ["id", "title", "createdAt", "updatedAt", "isPinned", "blocks", "groups", "format"] {
        settings.remove(k);
    }
    let old = format::blocks(&doc.manifest);
    let ids: Vec<(String, String)> = old
        .iter()
        .map(|b| (b.get("id").and_then(Value::as_str).unwrap_or("").to_string(), new_id()))
        .collect();
    let map: HashMap<&str, &str> = ids.iter().map(|(a, b)| (a.as_str(), b.as_str())).collect();
    let mut bodies = HashMap::new();
    let blocks = old
        .iter()
        .zip(&ids)
        .map(|(b, (was, id))| {
            let mut copy = (*b).clone();
            for k in ["start", "due", "owner"] {
                copy.remove(k);
            }
            match copy.remove("state").as_ref().and_then(Value::as_str) {
                Some("in-progress" | "done") => {
                    copy.insert("state".into(), json!("planned"));
                }
                Some(s) => {
                    copy.insert("state".into(), json!(s));
                }
                None => {}
            }
            copy.insert("id".into(), json!(id));
            copy.insert("createdAt".into(), json!(now));
            copy.insert("updatedAt".into(), json!(now));
            let ty = b.get("type").and_then(Value::as_str).unwrap_or("");
            if ty == format::CANVAS_NODE {
                let title = b.get("text").and_then(|t| t.get("title")).and_then(Value::as_str).map(js_trim).unwrap_or("");
                copy.remove("lens");
                copy.remove("text");
                copy.insert("type".into(), json!(format::TEXT_NODE));
                copy.insert("content".into(), json!(format!("text/{id}.md")));
                bodies.insert(id.clone(), if title.is_empty() { "A canvas".into() } else { title.to_string() });
            } else if ty == format::TEXT_NODE {
                copy.insert("content".into(), json!(format!("text/{id}.md")));
                bodies.insert(
                    id.clone(),
                    super::track_lines::fresh_body(doc.bodies.get(was).map(String::as_str).unwrap_or("")),
                );
            } else if ty == format::FILE_NODE || b.get("content").is_some_and(|c| !c.is_null()) {
                match format::body_path(b) {
                    Some(p) => copy.insert("content".into(), json!(p)),
                    None => copy.remove("content"),
                };
            }
            copy
        })
        .collect();
    let groups = doc
        .manifest
        .get("groups")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .map(|g| {
            let mut g = g.clone();
            let members: Vec<Value> = g["memberIDs"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|m| map.get(m.as_str()?).map(|n| json!(n)))
                .collect();
            g["id"] = json!(new_id());
            g["createdAt"] = json!(now);
            g["memberIDs"] = Value::Array(members);
            g
        })
        .collect();
    Copy {
        settings,
        blocks,
        groups,
        bodies,
        ids,
    }
}

/// `copyTitle`.
fn copy_title(title: &str) -> String {
    js_trim(&crate::native::text::slice16(&format!("Copy of {title}"), 200)).to_string()
}

/// A new canvas's content: its title, the FolderDoc, the canvas copied (folder, doc) and measured heights by new id.
pub type Made = (String, FolderDoc, Option<(String, FolderDoc)>, Vec<(String, f64)>);

// --- Marks ---

impl Engine {
    /// A canvas's template mark: `{scope, description?}`.
    pub fn template_mark(&self, id: &str) -> Option<Value> {
        self.template_marks().remove(id)
    }

    pub fn template_marks(&self) -> HashMap<String, Value> {
        let db = self.db.lock().expect("db");
        let mut st = db.prepare("SELECT canvas_id, scope, description FROM canvas_template").expect("a query");
        st.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Option<String>>(2)?.unwrap_or_default(),
            ))
        })
        .expect("rows")
        .flatten()
        .map(|(id, scope, d)| {
            let mut v = json!({ "scope": scope });
            if !d.is_empty() {
                v["description"] = json!(d);
            }
            (id, v)
        })
        .collect()
    }

    /// `currentDoc`: live when open, else from its folder.
    pub(crate) fn current_doc(&self, id: &str) -> Option<FolderDoc> {
        if let Some(d) = self.docs.get(&format!("canvas:{id}")) {
            let live = d.lock().expect("doc");
            return Some(super::doc::folder_doc_from_ydoc(&live.doc, &format::iso_now_s()));
        }
        let folder = self.canvas_folder(id)?;
        self.folders.lock().expect("folders").read(&folder).ok()
    }

    /// `TemplateService.mark`: offers a canvas as a template, for `scope` (project or all), by the person.
    pub fn template_set(&self, id: &str, scope: &str, description: Option<&str>) {
        let description = description.map(format::collapse).unwrap_or_default();
        let description = crate::native::text::slice16(&description, 300);
        let (pid, pname) = {
            let p = self.person.lock().expect("person");
            (p.info.id.clone(), p.info.name.clone())
        };
        let _ = self.db.lock().expect("db").execute(
            "INSERT INTO canvas_template (canvas_id, scope, description, by_user, by_name, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6) ON CONFLICT (canvas_id) DO UPDATE SET scope = excluded.scope, description = excluded.description, by_user = excluded.by_user, by_name = excluded.by_name, at = excluded.at",
            rusqlite::params![id, scope, description, pid, pname, crate::native::db::iso_now()],
        );
        self.library_event();
    }

    /// `TemplateService.forget`.
    pub fn template_forget(&self, id: &str) {
        let _ = self.db.lock().expect("db").execute("DELETE FROM canvas_template WHERE canvas_id = ?1", [id]);
        self.library_event();
    }

    /// `TemplateService.list`: the built-ins, then team templates by project, then those for everywhere.
    pub(crate) fn template_list(&self) -> Vec<Value> {
        let mut out: Vec<Value> = builtins()
            .iter()
            .map(|t| json!({ "id": t["id"], "kind": "builtin", "title": t["title"], "description": t["description"], "notes": note_count(&t["sections"]), "preview": t["preview"] }))
            .collect();
        let rows: Vec<(String, String, String, String)> = {
            let db = self.db.lock().expect("db");
            let mut st = db
                .prepare("SELECT canvas_id, scope, description, by_name FROM canvas_template ORDER BY at")
                .expect("a query");
            st.query_map([], |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get::<_, Option<String>>(2)?.unwrap_or_default(),
                    r.get::<_, Option<String>>(3)?.unwrap_or_default(),
                ))
            })
            .expect("rows")
            .flatten()
            .collect()
        };
        if rows.is_empty() {
            return out;
        }
        let live: std::collections::HashSet<String> = self
            .folders
            .lock()
            .expect("folders")
            .scan()
            .canvases
            .iter()
            .filter_map(|c| c["id"].as_str().map(str::to_string))
            .collect();
        let names: HashMap<String, String> = self.all_projects().into_iter().map(|p| (p.id, p.name)).collect();
        let mut team = vec![];
        for (id, scope, description, by) in rows.into_iter().filter(|r| live.contains(&r.0)) {
            let Some(doc) = self.current_doc(&id) else { continue };
            let project = self.placement(&id);
            let notes = format::blocks(&doc.manifest).len();
            let mut v = json!({
                "id": id,
                "kind": "team",
                "title": doc.manifest["title"],
                "description": description,
                "notes": notes,
                "preview": preview_of(&doc, &self.heights(&id), false),
                "scope": scope,
                "projectId": project,
            });
            if let Some(n) = names.get(&project).filter(|n| !n.is_empty()) {
                v["projectName"] = json!(n);
            }
            if !by.is_empty() {
                v["by"] = json!(by);
            }
            team.push(v);
        }
        let rank = |t: &Value| i32::from(t["scope"] == "all");
        let s = |t: &Value, k: &str| t[k].as_str().unwrap_or("").to_lowercase();
        team.sort_by(|a, b| {
            rank(a)
                .cmp(&rank(b))
                .then_with(|| s(a, "projectName").cmp(&s(b, "projectName")))
                .then_with(|| s(a, "title").cmp(&s(b, "title")))
        });
        out.extend(team);
        out
    }

    /// `TemplateService.make`'s content: from a built-in or team template, or a copy of `from`. Its title, the
    /// FolderDoc to write (no id yet), the folder to copy files from, and measured heights by old id → new.
    pub fn template_content(&self, asked: Option<&str>, template: Option<&str>, from: Option<&str>) -> Result<Option<Made>, (u16, String)> {
        let now_ms = crate::native::db::iso_now();
        let copy = |id: &str, name: &dyn Fn(&str) -> String| -> Result<_, (u16, String)> {
            let missing = || (404, if from.is_some() { "No such canvas" } else { "No such template" }.to_string());
            let folder = self.canvas_folder(id).ok_or_else(missing)?;
            let doc = self.current_doc(id).ok_or_else(missing)?;
            let c = copy_canvas(&doc, &now_ms);
            let measured = self.heights(id);
            let title = asked
                .map(str::to_string)
                .or_else(|| Some(name(doc.manifest["title"].as_str().unwrap_or(""))).filter(|t| !t.is_empty()))
                .unwrap_or_else(|| format::DEFAULT_TITLE.into());
            let heights = c.ids.iter().filter_map(|(was, now)| measured.get(was).map(|h| (now.clone(), *h))).collect();
            Ok(Some((
                title.clone(),
                assemble(&title, c.settings, c.blocks, c.groups, c.bodies),
                Some((folder, doc)),
                heights,
            )))
        };
        if let Some(from) = from {
            return copy(from, &copy_title);
        }
        let Some(template) = template else { return Ok(None) };
        if let Some(t) = builtin(template) {
            let title = asked.map(str::to_string).unwrap_or_else(|| t["title"].as_str().unwrap_or("").to_string());
            let sections = sections_for(&t["sections"], &title, &now_ms[..10]);
            let (blocks, groups, bodies) = layout_sections(&sections, &now_ms);
            return Ok(Some((title.clone(), assemble(&title, Map::new(), blocks, groups, bodies), None, vec![])));
        }
        let marked = self.template_mark(template).is_some();
        if !marked {
            return Err((404, "No such template".into()));
        }
        copy(template, &|t| t.to_string())
    }
}

/// `Library.create`'s manifest: a fresh one, the settings over it, then the content.
fn assemble(title: &str, settings: Map<String, Value>, blocks: Vec<Map<String, Value>>, groups: Vec<Value>, bodies: HashMap<String, String>) -> FolderDoc {
    let fresh = format::new_manifest(title, &format::iso_now_s());
    let mut manifest = fresh.clone();
    for (k, v) in settings {
        manifest.insert(k, v);
    }
    for k in ["id", "title", "createdAt", "updatedAt", "format"] {
        manifest.insert(k.into(), fresh[k].clone());
    }
    manifest.insert("isPinned".into(), json!(false));
    manifest.insert("blocks".into(), Value::Array(blocks.into_iter().map(Value::Object).collect()));
    manifest.insert("groups".into(), Value::Array(groups));
    FolderDoc {
        manifest,
        bodies: bodies.into_iter().collect(),
    }
}

/// `copyFiles`: the files the notes show, copied under the same names.
pub fn copy_files(from_dir: &std::path::Path, doc: &FolderDoc, to_dir: &std::path::Path) {
    for rel in super::files::referenced(from_dir, doc) {
        let (Some(src), Some(dst)) = (super::files::canvas_file_path(from_dir, &rel), super::files::canvas_file_path(to_dir, &rel)) else {
            continue;
        };
        if !src.exists() {
            continue;
        }
        if let Some(parent) = dst.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let _ = std::fs::copy(&src, &dst);
    }
}

// --- Routes ---

pub async fn list(State(e): Shared) -> Response<Body> {
    tokio::task::spawn_blocking(move || reply(200, &json!({ "templates": e.template_list() })))
        .await
        .unwrap_or_else(|_| error(500, "failed"))
}

pub async fn mark(State(e): Shared, Path(id): Path<String>, req: Request) -> Response<Body> {
    let (parts, b) = req.into_parts();
    let checked = match body::parse(&parts.headers, b).await.and_then(|v| {
        body::check_object(
            &v,
            &[
                ("scope", Field::OneOf(&["project", "all"])),
                (
                    "description",
                    Field::Str {
                        min: 0,
                        max: 300,
                        nonblank: false,
                    },
                ),
            ],
            &["scope"],
        )
    }) {
        Ok(c) => c,
        Err(f) => return f.reply(),
    };
    tokio::task::spawn_blocking(move || {
        if e.canvas_folder(&id).is_none() {
            return error(404, not_found(&id));
        }
        e.template_set(
            &id,
            checked["scope"].as_str().unwrap_or("project"),
            checked.get("description").and_then(Value::as_str),
        );
        e.library_event();
        reply(200, &json!({ "template": e.template_mark(&id) }))
    })
    .await
    .unwrap_or_else(|_| error(500, "failed"))
}

pub async fn unmark(State(e): Shared, Path(id): Path<String>) -> Response<Body> {
    tokio::task::spawn_blocking(move || {
        if e.template_mark(&id).is_none() {
            return no_content();
        }
        let _ = e.db.lock().expect("db").execute("DELETE FROM canvas_template WHERE canvas_id = ?1", [&id]);
        e.library_event();
        no_content()
    })
    .await
    .unwrap_or_else(|_| error(500, "failed"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn outline_notes_keep_their_ids_in_paint_order() {
        let blocks = [
            json!({ "id": "B", "z": 2, "x": 400 }).as_object().unwrap().clone(),
            json!({ "id": "A", "z": 1, "x": 20 }).as_object().unwrap().clone(),
        ];
        let preview = template_preview(&blocks, &[], &HashMap::new(), &HashMap::new(), true);
        assert_eq!(preview["notes"][0]["id"], "A");
        assert_eq!(preview["notes"][1]["id"], "B");
        let template = template_preview(&blocks, &[], &HashMap::new(), &HashMap::new(), false);
        assert!(template["notes"][0].get("id").is_none());
    }

    #[test]
    fn names_and_days_go_in() {
        let s = sections_for(&json!({ "a": "2000-01-22", "b": "# LANKANAMEPLACEHOLDER" }), "A/b", "2026-12-31");
        assert_eq!(s, json!({ "a": "2027-01-21", "b": "# A/b" }));
    }

    #[test]
    fn a_copy_gets_new_ids_starts_clean_and_keeps_file_nodes_on_their_files() {
        let raw = json!({
            "title": "Spec", "viewport": { "centerX": 10, "centerY": 20, "zoom": 2 }, "canvasColorHex": "ffffff",
            "blocks": [
                { "id": "N1", "x": 5, "state": "done", "owner": "Bea", "due": "2026-01-01" },
                { "id": "F1", "type": "file", "content": "files/F1.png", "file": { "thumbnailPath": "files/F1-thumb.webp" } },
                { "id": "W1", "type": "file" }
            ],
            "groups": [{ "id": "G1", "title": "Plan", "accentColorHex": "22c55e", "createdAt": "2026-01-01T00:00:00Z", "memberIDs": ["N1", "F1", "GONE"] }]
        });
        let doc = FolderDoc {
            manifest: format::decode_manifest(&raw, "2026-01-01T00:00:00Z").unwrap(),
            bodies: [("N1".to_string(), "Hello ![](files/pic.png)".to_string())].into(),
        };
        let c = copy_canvas(&doc, "2026-10-26T00:00:00Z");
        let id_of = |old: &str| c.ids.iter().find(|(a, _)| a == old).map(|(_, b)| b.clone()).unwrap();
        let block = |old: &str| c.blocks.iter().find(|b| b["id"] == id_of(old).as_str()).unwrap().clone();
        let n = block("N1");
        assert_eq!(
            (n["x"].as_f64(), n["state"].as_str(), n["createdAt"].as_str()),
            (Some(5.0), Some("planned"), Some("2026-10-26T00:00:00Z"))
        );
        assert_eq!(n["content"], format!("text/{}.md", id_of("N1")).as_str());
        assert!(n.get("owner").is_none() && n.get("due").is_none());
        assert_eq!(c.bodies[&id_of("N1")], "Hello ![](files/pic.png)");
        assert_eq!(block("F1")["content"], "files/F1.png");
        assert_eq!(block("F1")["file"]["thumbnailPath"], "files/F1-thumb.webp");
        assert_eq!(block("W1")["content"], "files/W1.json");
        assert_eq!(c.groups.len(), 1);
        assert_ne!(c.groups[0]["id"], "G1");
        assert_eq!(
            (c.groups[0]["title"].as_str(), c.groups[0]["createdAt"].as_str()),
            (Some("Plan"), Some("2026-10-26T00:00:00Z"))
        );
        assert_eq!(c.groups[0]["memberIDs"], json!([id_of("N1"), id_of("F1")]));
        assert_eq!(c.settings["viewport"], json!({ "centerX": 10, "centerY": 20, "zoom": 2 }));
        assert_eq!(c.settings["canvasColorHex"], "ffffff");
        assert!(!c.settings.contains_key("id") && !c.settings.contains_key("title"));
        let distinct: std::collections::HashSet<&String> = c.ids.iter().map(|(_, b)| b).collect();
        assert_eq!(distinct.len(), 3);
        assert_eq!(copy_title("Spec"), "Copy of Spec");
        assert_eq!(copy_title(&"x".repeat(300)).len(), 200);
    }

    #[test]
    fn a_copy_leaves_the_canvas_inside_behind_and_keeps_the_designs_files() {
        let flow = "```mermaid\nflowchart LR\n    A[Cart] --> B[Pay]\n    %% lanka B: done, owner Ann, file src/pay.ts, canvas INNER-1\n```";
        let raw = json!({ "title": "Outer", "blocks": [
            { "id": "c", "type": "canvas", "lens": { "canvas": "INNER-1" }, "text": { "title": "Gearbox" } },
            { "id": "d", "type": "canvas", "lens": { "canvas": "INNER-1" } },
            { "id": "N", "type": "smartNode", "state": "done", "owner": "Ann", "files": ["src/cart.ts"] }
        ] });
        let doc = FolderDoc {
            manifest: format::decode_manifest(&raw, "2026-01-01T00:00:00Z").unwrap(),
            bodies: [("N".to_string(), flow.to_string())].into(),
        };
        let c = copy_canvas(&doc, "2026-10-30T00:00:00Z");
        let id_of = |old: &str| c.ids.iter().find(|(a, _)| a == old).map(|(_, b)| b.clone()).unwrap();
        let block = |old: &str| c.blocks.iter().find(|b| b["id"] == id_of(old).as_str()).unwrap().clone();
        assert_eq!(block("c")["type"], format::TEXT_NODE);
        assert!(block("c").get("lens").is_none());
        assert_eq!(c.bodies[&id_of("c")], "Gearbox");
        assert_eq!(c.bodies[&id_of("d")], "A canvas");
        let n = block("N");
        assert_eq!((n["state"].as_str(), n["files"].clone()), (Some("planned"), json!(["src/cart.ts"])));
        assert!(n.get("owner").is_none());
        let body = &c.bodies[&id_of("N")];
        assert!(body.contains("%% lanka B: planned, file src/pay.ts") && !body.contains("INNER-1"), "{body}");
        assert!(
            crate::native::canvas::track_lines::fresh_body("```mermaid\nflowchart LR\n  A --> B\n  %% lanka B: file `a, b.ts`\n```").contains("file `a, b.ts`")
        );
    }

    fn all_text(v: &Value, out: &mut Vec<String>) {
        match v {
            Value::String(s) => out.push(s.clone()),
            Value::Array(a) => a.iter().for_each(|x| all_text(x, out)),
            Value::Object(m) => m.values().for_each(|x| all_text(x, out)),
            _ => {}
        }
    }

    #[test]
    fn no_builtin_teaches_note_links() {
        let fenced = regex::Regex::new(r"(?s)```.*?```").unwrap();
        let ticks = regex::Regex::new(r"`[^`\n]*`").unwrap();
        let links = regex::Regex::new(r"\[\[[^\]\n]+\]\]").unwrap();
        for t in builtins() {
            let mut texts = Vec::new();
            all_text(&t["sections"], &mut texts);
            for body in texts {
                let plain = ticks.replace_all(&fenced.replace_all(&body, ""), "").to_string();
                assert!(!links.is_match(&plain), "{} {body}", t["id"]);
            }
        }
    }

    #[test]
    fn every_builtin_lays_out() {
        for t in builtins() {
            let (blocks, groups, _) = layout_sections(
                &sections_for(&t["sections"], t["title"].as_str().expect("a title"), "2026-12-01"),
                "2026-12-01T10:00:00.000Z",
            );
            assert_eq!(blocks.len(), note_count(&t["sections"]));
            assert!(!groups.is_empty());
        }
    }

    #[test]
    fn every_builtin_starts_clean_so_a_copy_of_it_changes_nothing() {
        for t in builtins() {
            let (_, _, bodies) = layout_sections(
                &sections_for(&t["sections"], t["title"].as_str().expect("a title"), "2026-12-01"),
                "2026-12-01T10:00:00.000Z",
            );
            for body in bodies.values() {
                assert_eq!(&crate::native::canvas::track_lines::fresh_body(body), body, "{}", t["id"]);
            }
        }
    }
}
