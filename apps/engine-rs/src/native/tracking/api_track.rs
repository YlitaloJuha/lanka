//! `apiTrack`: an item's facts written by Lanka itself (a renamed milestone, items moved at a close, refs to a renamed
//! shape): a note's fields, or a shape's `%% lanka` line in its diagram.

use crate::native::Engine;
use crate::native::canvas::diagram;
use crate::native::canvas::doc::{self, ORIGIN_SERVER};
use crate::native::canvas::format::{self, FolderDoc, track_ref};
use crate::native::canvas::history::{self, Version};
use crate::native::canvas::track_lines::{self, TrackLine};
use serde_json::{Value, json};

/// What to change: `Some(None)` clears, `None` leaves it.
#[derive(Default, Clone)]
pub struct Patch {
    /// The state (the auto-done rule's `done`).
    pub state: Option<Option<String>>,
    pub parent: Option<Option<String>>,
    pub blocked_by: Option<Option<Vec<String>>>,
    pub milestones: Option<Option<Vec<String>>>,
    /// A shape's links (its `%% lanka` line).
    pub links: Option<Option<Vec<String>>>,
}

impl Patch {
    pub fn is_empty(&self) -> bool {
        self.state.is_none() && self.parent.is_none() && self.blocked_by.is_none() && self.milestones.is_none() && self.links.is_none()
    }
}

/// `trackMilestones`: each once (any case), at most 4.
pub(crate) fn clean_milestones(v: &[String]) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    for m in v.iter().filter_map(|m| super::docs::track_milestone(m)) {
        if !out.iter().any(|o| o.to_lowercase() == m.to_lowercase()) && out.len() < 4 {
            out.push(m);
        }
    }
    out
}

pub(crate) fn clean_refs(v: &[String]) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    for r in v.iter().filter_map(|r| track_ref(Some(&json!(r)))) {
        if !out.contains(&r) {
            out.push(r);
        }
    }
    out.truncate(20);
    out
}

/// `patchedFact` for the facts Lanka rewrites.
fn patched(now_parent: Option<String>, now_blocked: Vec<String>, now_ms: Vec<String>, p: &Patch) -> (Option<String>, Vec<String>, Vec<String>) {
    let parent = match &p.parent {
        None => now_parent,
        Some(None) => None,
        Some(Some(r)) => track_ref(Some(&json!(r))).or(now_parent),
    };
    let blocked = match &p.blocked_by {
        None => now_blocked,
        Some(None) => vec![],
        Some(Some(l)) => clean_refs(l),
    };
    let ms = match &p.milestones {
        None => now_ms,
        Some(None) => vec![],
        Some(Some(l)) => clean_milestones(l),
    };
    (parent, blocked, ms)
}

/// `trackEdit`: a shape's line patched in a diagram's body (none of it changes when the shape isn't there).
fn track_edit(body: &str, id: &str, p: &Patch) -> Option<String> {
    let mut code: Vec<&str> = vec![];
    let mut lines: Vec<String> = vec![];
    for t in body.split('\n') {
        if track_lines::is_track_line(t) {
            lines.push(t.to_string());
        } else {
            code.push(t);
        }
    }
    let code = code.join("\n");
    diagram::shapes(&code)?.iter().find(|(s, _)| s == id)?;
    let line_id = |t: &str| track_lines::parse_track_line(t).map(|l| l.id);
    let at = lines.iter().position(|t| line_id(t).as_deref() == Some(id));
    let was = at.and_then(|k| track_lines::parse_track_line(&lines[k])).unwrap_or(TrackLine {
        id: id.to_string(),
        ..TrackLine::default()
    });
    let (parent, blocked_by, milestones) = patched(was.parent.clone(), was.blocked_by.clone(), was.milestones.clone(), p);
    let links = match &p.links {
        None => was.links.clone(),
        Some(None) => vec![],
        Some(Some(l)) => l.iter().filter(|u| track_lines::web_url(u)).cloned().collect(),
    };
    let state = match &p.state {
        None => was.state.clone(),
        Some(s) => s.clone(),
    };
    let next = TrackLine {
        state,
        parent,
        blocked_by,
        milestones,
        links,
        ..was
    };
    let indent = match at {
        Some(k) => lines[k][..lines[k].len() - lines[k].trim_start().len()].to_string(),
        None => {
            let content: Vec<&str> = code.split('\n').filter(|l| !l.trim().is_empty() && !l.trim().starts_with("%%")).collect();
            content.get(1).map_or("    ".to_string(), |l| l[..l.len() - l.trim_start().len()].to_string())
        }
    };
    let text = track_lines::track_line_text(&next, &indent);
    let mut kept: Vec<String> = lines
        .into_iter()
        .enumerate()
        .filter(|(k, t)| Some(*k) == at || line_id(t).as_deref() != Some(id))
        .map(|(_, t)| t)
        .collect();
    match (kept.iter().position(|t| line_id(t).as_deref() == Some(id)), text) {
        (Some(k), Some(t)) => kept[k] = t,
        (Some(k), None) => {
            kept.remove(k);
        }
        (None, Some(t)) => kept.push(t),
        (None, None) => {}
    }
    if kept.is_empty() {
        return Some(code);
    }
    let mut out: Vec<String> = code.split('\n').map(str::to_string).collect();
    let mut last = out.len();
    while last > 0 && out[last - 1].trim().is_empty() {
        last -= 1;
    }
    out.splice(last..last, kept);
    Some(out.join("\n"))
}

/// The note's text with diagram `n`'s shape line patched; None when there is no such shape.
fn patch_shape(body: &str, n: usize, shape: &str, p: &Patch) -> Option<String> {
    let mut pages = format::split_pages(body);
    let mut k = 0;
    for page in pages.iter_mut() {
        let lines: Vec<&str> = page.split('\n').collect();
        for (mermaid, start, end) in track_lines::diagram_blocks(&lines) {
            k += 1;
            if k != n {
                continue;
            }
            if !mermaid {
                return None;
            }
            let inner = lines[(start + 1).min(lines.len())..end.min(lines.len())].join("\n");
            let edited = track_edit(&inner, shape, p)?;
            let mut out: Vec<String> = lines[..=start].iter().map(|s| s.to_string()).collect();
            out.extend(edited.split('\n').map(str::to_string));
            out.extend(lines[end.min(lines.len())..].iter().map(|s| s.to_string()));
            *page = out.join("\n");
            return Some(format::join_pages(&pages));
        }
    }
    None
}

impl Engine {
    /// `apiTrack`: "ok", "no-node" or "no-shape"; an error when someone is editing the shape's note.
    pub fn api_track(&self, canvas: &str, node: &str, key: &str, p: &Patch, who: (Option<&str>, &str)) -> Result<&'static str, String> {
        let shape = key.split_once(':').and_then(|(d, s)| Some((d.parse::<usize>().ok()?, s.to_string())));
        if shape.is_some() && self.locks.lock().expect("locks").list(canvas).iter().any(|l| l["node"] == node) {
            return Err("Someone is editing this note; try again when they're done".into());
        }
        let now = format::iso_now_s();
        self.write_canvas(canvas, |d| {
            let mut folder: FolderDoc = doc::folder_doc_from_ydoc(d, &now);
            let Some(Value::Array(blocks)) = folder.manifest.get_mut("blocks") else {
                return "no-node";
            };
            let Some(b) = blocks.iter_mut().filter_map(Value::as_object_mut).find(|b| b["id"] == node) else {
                return "no-node";
            };
            let before = history::note_of(&doc::folder_doc_from_ydoc(d, &now), node);
            match &shape {
                None => {
                    let list = |k: &str| -> Vec<String> {
                        b.get(k)
                            .and_then(Value::as_array)
                            .map(|a| a.iter().filter_map(Value::as_str).map(str::to_string).collect())
                            .unwrap_or_default()
                    };
                    let (parent, blocked, ms) = patched(
                        b.get("parent").and_then(Value::as_str).map(str::to_string),
                        list("blockedBy"),
                        list("milestones"),
                        p,
                    );
                    let mut set = |k: &str, v: Option<Value>| match v {
                        Some(v) => {
                            b.insert(k.into(), v);
                        }
                        None => {
                            b.remove(k);
                        }
                    };
                    if let Some(s) = &p.state {
                        set("state", s.clone().map(Value::from));
                    }
                    set("parent", parent.map(Value::from));
                    set("blockedBy", (!blocked.is_empty()).then(|| json!(blocked)));
                    set("milestones", (!ms.is_empty()).then(|| json!(ms)));
                }
                Some((n, id)) => {
                    let body = folder.bodies.get(node).cloned().unwrap_or_default();
                    let Some(next) = patch_shape(&body, *n, id, p) else { return "no-shape" };
                    if let Some((title, text)) = &before {
                        self.checkpoint(canvas, node, title, text);
                    }
                    folder.bodies.insert(node.to_string(), next);
                }
            }
            doc::apply_folder_doc(d, &folder, ORIGIN_SERVER);
            self.edited_by(canvas, who.0, who.1);
            if let Some((title, text)) = history::note_of(&folder, node) {
                let db = self.db.lock().expect("db");
                history::record(
                    &db,
                    canvas,
                    node,
                    &Version {
                        source: "api",
                        user_id: Some(who.0.unwrap_or("")),
                        user_name: who.1,
                        title: &title,
                        text: &text,
                    },
                    None,
                );
            }
            "ok"
        })
    }

    /// `snapshot`: the note as it is, before Lanka writes into it.
    pub(crate) fn checkpoint(&self, canvas: &str, node: &str, title: &str, text: &str) {
        let db = self.db.lock().expect("db");
        let has = db
            .query_row(
                "SELECT 1 FROM node_version WHERE canvas_id = ?1 AND node_id = ?2 LIMIT 1",
                [canvas, node],
                |_| Ok(()),
            )
            .is_ok();
        let (source, name) = if has { ("other", "Unrecorded change") } else { ("base", "Before history") };
        history::record(
            &db,
            canvas,
            node,
            &Version {
                source,
                user_id: None,
                user_name: name,
                title,
                text,
            },
            None,
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_shape_line_is_patched_in_place() {
        let body = "Map\n\n```mermaid\nflowchart LR\n  A --> B\n  %% lanka A: planned, milestone Old\n```";
        let p = Patch {
            milestones: Some(Some(vec!["New".into()])),
            ..Default::default()
        };
        let out = patch_shape(body, 1, "A", &p).unwrap();
        assert!(out.contains("  %% lanka A: planned, milestone New\n```"), "{out}");
        let added = patch_shape(body, 1, "B", &p).unwrap();
        assert!(added.contains("  %% lanka B: milestone New\n```"), "{added}");
        assert!(patch_shape(body, 1, "Z", &p).is_none());
        let cleared = patch_shape(
            body,
            1,
            "A",
            &Patch {
                milestones: Some(None),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(cleared.contains("%% lanka A: planned\n"), "{cleared}");
    }
}
