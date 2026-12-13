//! What agents write into diagrams (`agents/agent.ts` `setItem` for a shape and `setArrow`, `canvases.ts` `apiTrack` and
//! `apiSetArrow`): a shape's `%% lanka` line and an arrow's type and highlighter, through the note's own text.

use super::{ApiErr, Caller, R};
use crate::native::Engine;
use crate::native::canvas::diagram_edit::{self as de, Anchor, ArrowPatch, Found, Op};
use crate::native::canvas::doc::{self, ORIGIN_SERVER};
use crate::native::canvas::{diagram, format, history, track_lines};
use serde_json::{Map, Value};

/// `parseShapeKey`: `<diagram>:<id>`.
fn parse_shape_key(key: &str) -> Option<(usize, String)> {
    let digits = key.bytes().take_while(u8::is_ascii_digit).count();
    let id = key
        .get(digits + 1..)
        .filter(|id| !id.is_empty() && !id.contains(['\n', '\r', '\u{2028}', '\u{2029}']))?;
    ((1..=4).contains(&digits) && key[digits..].starts_with(':')).then(|| (key[..digits].parse().unwrap_or(0), id.to_string()))
}

/// `trackShape`: the note's text with diagram `n`'s shape line set.
fn track_shape(body: &str, n: usize, shape: &str, set: &Map<String, Value>, today: &str, expected: Option<&str>) -> R<String> {
    let mut pages = format::split_pages(body);
    let mut k = 0;
    for page in pages.iter_mut() {
        for b in de::blocks_of(page) {
            k += 1;
            if k != n {
                continue;
            }
            if b.mermaid && !diagram::shapes(&track_lines::code_of(&b.body)).is_some_and(|s| s.iter().any(|(id, _)| id == shape)) {
                break;
            }
            if expected.is_some() {
                let line = track_lines::lines_of(&b.body).into_iter().find(|line| line.id == shape);
                super::write::check_state(expected, line.and_then(|l| l.state).as_deref())?;
            }
            let next = de::apply(page, &b, &Op::Track { shape, set }, today);
            if !b.mermaid && next == *page {
                break;
            }
            *page = next;
            return Ok(format::join_pages(&pages));
        }
    }
    Err(ApiErr::not_found(format!("No shape {shape} in this note")))
}

/// `setArrow`: the note's text with the arrow `anchor` names in diagram `n` changed; none when it finds no one arrow.
fn set_arrow(body: &str, n: usize, anchor: &Anchor, patch: &ArrowPatch, today: &str) -> Option<String> {
    let mut pages = format::split_pages(body);
    let mut k = 0;
    for page in pages.iter_mut() {
        for b in de::blocks_of(page) {
            k += 1;
            if k != n {
                continue;
            }
            let Found::One(edge) = de::find_arrow(anchor, &de::block_edges(&b)) else {
                return None;
            };
            *page = de::apply(page, &b, &Op::Arrow { edge, patch }, today);
            return Some(format::join_pages(&pages));
        }
    }
    None
}

impl Engine {
    /// `shapeIn`: the diagram number a shape is in: the one named, or the only one in the note that has it.
    pub(super) fn agent_shape_in(&self, id: &str, node: &str, shape: &str) -> R<(usize, String)> {
        if let Some(k) = parse_shape_key(shape) {
            return Ok(k);
        }
        let body = self
            .current_doc(id)
            .and_then(|d| d.bodies.get(node).cloned())
            .ok_or_else(|| ApiErr::not_found("No such note"))?;
        let mut found: Vec<usize> = vec![];
        let mut k = 0;
        for page in format::split_pages(&body) {
            for b in de::blocks_of(&page) {
                k += 1;
                if b.mermaid && diagram::shapes(&track_lines::code_of(&b.body)).is_some_and(|s| s.iter().any(|(i, _)| i == shape)) {
                    found.push(k);
                }
            }
        }
        match found.as_slice() {
            [] => Err(ApiErr::not_found(format!("No shape {shape} in this note"))),
            [one] => Ok((*one, shape.to_string())),
            many => Err(ApiErr::bad(format!(
                "Several diagrams in this note have {shape}: say which, as {}",
                many.iter().map(|n| format!("{n}:{shape}")).collect::<Vec<_>>().join(" or ")
            ))),
        }
    }

    /// `apiTrack` for a shape: its `%% lanka` line set from `set` (the facts, `mark`, `canvas`; `null` clears).
    pub(super) fn agent_track_shape(
        &self,
        c: &Caller,
        id: &str,
        node: &str,
        (n, shape): (usize, String),
        set: &Map<String, Value>,
        expected: Option<&str>,
    ) -> R<()> {
        let who = self.agent_who(c);
        self.refuse_if_locked(id, node)?;
        let today = crate::native::tracking::today_iso();
        self.review_write(c, id, node, |d| {
            let folder = doc::folder_doc_from_ydoc(d, &format::iso_now_s());
            let Some((title, text)) = history::note_of(&folder, node) else {
                return Err(ApiErr::not_found("No such note"));
            };
            let next = track_shape(&text, n, &shape, set, &today, expected)?;
            self.checkpoint(id, node, &title, &text);
            doc::set_node_text(d, node, &next, &title, ORIGIN_SERVER);
            self.agent_wrote(d, id, node, &who);
            Ok(())
        })?
    }

    /// `setArrow`: an arrow's type and highlighter; `arrow` is `<from>-><to>` (core `parseArrowRef`). It takes nothing else.
    pub fn agent_set_arrow(&self, c: &Caller, id: &str, node: &str, arrow: &str, patch: &Map<String, Value>) -> R<()> {
        self.agent_editable(c, id)?;
        let who = self.agent_who(c);
        if !(patch.contains_key("type") || patch.contains_key("mark")) || patch.keys().any(|k| k != "type" && k != "mark") {
            return Err(ApiErr::bad("An arrow takes type and mark, and nothing else"));
        }
        let pick = |k: &str| patch.get(k).map(|v| v.as_str().map(str::to_string));
        let (mark, kind) = (pick("mark"), pick("type"));
        if patch
            .get("mark")
            .is_some_and(|m| !m.is_null() && !m.as_str().is_some_and(|m| track_lines::MARKS.contains(&m)))
        {
            return Err(ApiErr::bad(format!("mark is {} (null clears it)", track_lines::MARKS.join(", "))));
        }
        if patch
            .get("type")
            .is_some_and(|t| !t.is_null() && !t.as_str().is_some_and(|t| track_lines::ARROW_TYPES.contains(&t)))
        {
            return Err(ApiErr::bad(format!(
                "type is {} (null makes it a plain flow line)",
                track_lines::ARROW_TYPES.join(", ")
            )));
        }
        let Some(r) = de::parse_arrow_ref(arrow) else {
            return Err(ApiErr::bad(
                "An arrow is <from>-><to> by its shapes' Mermaid ids, with |label| or #2 after it to tell arrows between the same shapes apart, and <diagram>: first when several diagrams have it",
            ));
        };
        let body = self
            .current_doc(id)
            .and_then(|d| d.bodies.get(node).cloned())
            .ok_or_else(|| ApiErr::not_found("No such note"))?;
        let mut found: Vec<usize> = vec![];
        let mut k = 0;
        for page in format::split_pages(&body) {
            for b in de::blocks_of(&page) {
                k += 1;
                if r.diagram.is_some_and(|d| d != 0 && d != k) {
                    continue;
                }
                let edges = de::block_edges(&b);
                match de::find_arrow(&r.anchor, &edges) {
                    Found::Many(many) => {
                        return Err(ApiErr::bad(format!(
                            "Several arrows go from {} to {}: say which, as {}",
                            r.anchor.from,
                            r.anchor.to,
                            many.iter()
                                .map(|i| de::arrow_ref_text(&edges[*i], &edges, Some(k)))
                                .collect::<Vec<_>>()
                                .join(" or ")
                        )));
                    }
                    Found::One(_) => found.push(k),
                    Found::No => {}
                }
            }
        }
        let n = match found.as_slice() {
            [] => return Err(ApiErr::not_found(format!("No arrow {arrow} in this note"))),
            [one] => *one,
            many => {
                return Err(ApiErr::bad(format!(
                    "Several diagrams in this note have {arrow}: say which, as {}",
                    many.iter().map(|n| format!("{n}:{arrow}")).collect::<Vec<_>>().join(" or ")
                )));
            }
        };
        self.refuse_if_locked(id, node)?;
        let patch = ArrowPatch { kind, mark };
        let today = crate::native::tracking::today_iso();
        let done = self.review_write(c, id, node, |d| {
            let folder = doc::folder_doc_from_ydoc(d, &format::iso_now_s());
            let Some((title, text)) = history::note_of(&folder, node) else {
                return "no-node";
            };
            self.checkpoint(id, node, &title, &text);
            let Some(next) = set_arrow(&text, n, &r.anchor, &patch, &today) else {
                return "no-arrow";
            };
            doc::set_node_text(d, node, &next, &title, ORIGIN_SERVER);
            self.agent_wrote(d, id, node, &who);
            "ok"
        })?;
        match done {
            "no-node" => Err(ApiErr::not_found("No such note")),
            "no-arrow" => Err(ApiErr::not_found(format!("No arrow {arrow} in this note"))),
            _ => Ok(()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shape_keys() {
        assert_eq!(parse_shape_key("2:A"), Some((2, "A".into())));
        assert_eq!(parse_shape_key("A"), None);
        assert_eq!(parse_shape_key("12345:A"), None);
        assert_eq!(parse_shape_key("1:"), None);
    }
}
