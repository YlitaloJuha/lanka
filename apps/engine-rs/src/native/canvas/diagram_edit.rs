//! Diagram edits agents make (core `applyDiagramEdit`'s `track` and `arrowLine`, and `diagrams/track-lines.ts`): a shape's
//! `%% lanka` line, an arrow's type and mark found among the arrows of its diagram, and what a note says of its arrows.

use super::diagram::{self, Edge};
use super::format::{self, collapse, track_date, track_estimate, track_priority, track_ref};
use super::track_lines::{self, ARROW_TYPES, ArrowLine, MARKS, TrackLine, indent_of, skip_space, starts_word};
use crate::native::text::js_trim;
use crate::native::tracking::api_track::{clean_milestones, clean_refs};
use serde_json::{Map, Value, json};
use std::collections::{HashMap, HashSet};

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

// --- Blocks of a page ---

/// `DiagramBlock`: a Mermaid fence or a shorthand block, by its first and last line and its code.
pub struct Block {
    pub mermaid: bool,
    pub start: usize,
    pub end: usize,
    pub body: String,
}

/// `findDiagramBlocks`.
pub fn blocks_of(page: &str) -> Vec<Block> {
    let lines: Vec<&str> = page.split('\n').collect();
    track_lines::diagram_blocks(&lines)
        .into_iter()
        .map(|(mermaid, start, end)| {
            let body = if mermaid {
                lines[(start + 1).min(end).min(lines.len())..end.min(lines.len())].join("\n")
            } else {
                let joined = lines[start..=end].join("\n");
                let t = js_trim(&joined);
                t[1..t.len() - 1].to_string()
            };
            Block { mermaid, start, end, body }
        })
        .collect()
}

// --- Shorthand ---

/// `parseShorthand`'s parts: `a -> b -> c` as its names.
fn shorthand_parts(body: &str) -> Vec<Vec<String>> {
    body.split([',', '\n'])
        .map(js_trim)
        .filter(|p| !p.is_empty())
        .map(|p| p.split("->").map(js_trim).filter(|n| !n.is_empty()).map(str::to_string).collect())
        .collect()
}

/// `mermaidFromShorthand` and the id each label got.
fn mermaid_from_shorthand(body: &str) -> (String, Vec<String>) {
    let mut labels: Vec<String> = vec![];
    let mut edges: Vec<String> = vec![];
    let mut id = |label: &str| -> String {
        let at = labels.iter().position(|l| l == label).unwrap_or_else(|| {
            labels.push(label.to_string());
            labels.len() - 1
        });
        format!("n{at}")
    };
    for nodes in shorthand_parts(body) {
        if nodes.len() == 1 {
            id(&nodes[0]);
        }
        for k in 0..nodes.len().saturating_sub(1) {
            let (a, b) = (id(&nodes[k]), id(&nodes[k + 1]));
            edges.push(format!("{a} --> {b}"));
        }
    }
    let mut lines = vec!["graph LR".to_string()];
    for (k, label) in labels.iter().enumerate() {
        lines.push(format!("n{k}[\"{}\"]", label.replace('"', "'")));
    }
    lines.extend(edges);
    (lines.join("\n"), labels)
}

/// `shorthandModel(...).edges`: one per `->`, by label.
fn shorthand_edges(body: &str) -> Vec<Edge> {
    let mut out: Vec<Edge> = vec![];
    for nodes in shorthand_parts(body) {
        for k in 0..nodes.len().saturating_sub(1) {
            out.push(Edge {
                index: out.len(),
                from: nodes[k].clone(),
                to: nodes[k + 1].clone(),
                label: None,
            });
        }
    }
    out
}

/// `diagramModel(block)?.edges ?? []`.
pub fn block_edges(b: &Block) -> Vec<Edge> {
    if b.mermaid {
        diagram::edges(&b.body).unwrap_or_default()
    } else {
        shorthand_edges(&b.body)
    }
}

// --- A shape's line ---

/// `splitTrackLines`: the code, and the `%% lanka` lines as written.
fn split_track_lines(body: &str) -> (String, Vec<String>) {
    let (mut code, mut lines): (Vec<&str>, Vec<String>) = (vec![], vec![]);
    for t in body.split('\n') {
        if track_lines::is_track_line(t) {
            lines.push(t.to_string());
        } else {
            code.push(t);
        }
    }
    (code.join("\n"), lines)
}

/// `joinTrackLines`: the lines after the last one with content.
fn join_track_lines(code: &str, lines: Vec<String>) -> String {
    if lines.is_empty() {
        return code.to_string();
    }
    let mut out: Vec<String> = code.split('\n').map(str::to_string).collect();
    let mut last = out.len();
    while last > 0 && out[last - 1].trim().is_empty() {
        last -= 1;
    }
    out.splice(last..last, lines);
    out.join("\n")
}

/// `indentOf`: like the first line after the diagram's header.
fn indent_for(code: &str) -> String {
    let content: Vec<&str> = code.split('\n').filter(|l| !l.trim().is_empty() && !l.trim().starts_with("%%")).collect();
    content.get(1).map_or("    ".to_string(), |l| indent_of(l).to_string())
}

fn strs(v: &Value) -> Vec<String> {
    v.as_array().into_iter().flatten().filter_map(|x| x.as_str().map(str::to_string)).collect()
}

/// `patchTrackLine`: each fact a patch names (`null` clears it), the highlighter and the canvas.
fn patch_track_line(line: &mut TrackLine, set: &Map<String, Value>) {
    for k in FACTS {
        let Some(v) = set.get(k) else { continue };
        let clear = v.is_null();
        match k {
            "state" => {
                line.state = if clear {
                    None
                } else {
                    v.as_str().filter(|s| STATES.contains(s)).map(str::to_string).or(line.state.take())
                }
            }
            "start" => line.start = if clear { None } else { track_date(Some(v)).or(line.start.take()) },
            "due" => line.due = if clear { None } else { track_date(Some(v)).or(line.due.take()) },
            "owner" => line.owner = if clear { None } else { format::owner(Some(v)).or(line.owner.take()) },
            "priority" => line.priority = if clear { None } else { track_priority(Some(v)).or(line.priority.take()) },
            "estimate" => line.estimate = if clear { None } else { track_estimate(Some(v)).or(line.estimate) },
            "labels" if clear => line.labels.clear(),
            "labels" if v.is_array() => line.labels = format::track_labels(&strs(v)).unwrap_or_default(),
            "milestones" if clear => line.milestones.clear(),
            "milestones" if v.is_array() => line.milestones = clean_milestones(&strs(v)),
            "parent" => line.parent = if clear { None } else { track_ref(Some(v)).or(line.parent.take()) },
            "blockedBy" if clear => line.blocked_by.clear(),
            "blockedBy" if v.is_array() => line.blocked_by = clean_refs(&strs(v)),
            "files" if clear => line.files.clear(),
            "files" if v.is_array() => line.files = format::track_files(Some(v)).unwrap_or_default(),
            _ => {}
        }
    }
    if let Some(v) = set.get("canvas") {
        let ok = v.as_str().filter(|c| is_canvas_ref(c));
        if v.is_null() || ok.is_some() {
            line.other.retain(|p| !starts_word(p, "canvas"));
            line.canvas = ok.map(str::to_string);
        }
    }
    if let Some(v) = set.get("mark") {
        let ok = v.as_str().filter(|c| MARKS.contains(c));
        if v.is_null() || ok.is_some() {
            line.other.retain(|p| !starts_word(p, "mark"));
            line.mark = ok.map(str::to_string);
        }
    }
}

/// `isCanvasRef`.
pub fn is_canvas_ref(v: &str) -> bool {
    !v.is_empty() && v.encode_utf16().count() <= 80 && v.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

/// `trackEdit`: a flowchart shape's facts in a Mermaid body; the body itself when it has no such shape.
pub fn track_edit(body: &str, id: &str, set: &Map<String, Value>, today: &str) -> String {
    let (code, mut lines) = split_track_lines(body);
    if !diagram::shapes(&code).is_some_and(|s| s.iter().any(|(s, _)| s == id)) {
        return body.to_string();
    }
    let id_of = |t: &str| track_lines::parse_track_line(t).map(|l| l.id);
    let at = lines.iter().position(|t| id_of(t).as_deref() == Some(id));
    let mut line = at.and_then(|k| track_lines::parse_track_line(&lines[k])).unwrap_or(TrackLine {
        id: id.to_string(),
        ..Default::default()
    });
    let mut set = set.clone();
    if set.get("state").and_then(Value::as_str) == Some("in-progress")
        && !set.contains_key("start")
        && track_date(line.start.as_ref().map(|s| json!(s)).as_ref()).is_none()
    {
        set.insert("start".into(), json!(today));
    }
    patch_track_line(&mut line, &set);
    let text = track_lines::track_line_text(&line, &at.map_or_else(|| indent_for(&code), |k| indent_of(&lines[k]).to_string()));
    lines = lines
        .into_iter()
        .enumerate()
        .filter(|(i, t)| Some(*i) == at || id_of(t).as_deref() != Some(id))
        .map(|(_, t)| t)
        .collect();
    match (lines.iter().position(|t| id_of(t).as_deref() == Some(id)), text) {
        (Some(k), Some(t)) => lines[k] = t,
        (Some(k), None) => {
            lines.remove(k);
        }
        (None, Some(t)) => lines.push(t),
        (None, None) => {}
    }
    join_track_lines(&code, lines)
}

// --- An arrow's line ---

/// What to change on an arrow's line: `Some(None)` clears, `None` leaves it.
#[derive(Default, Clone)]
pub struct ArrowPatch {
    pub kind: Option<Option<String>>,
    pub mark: Option<Option<String>>,
}

/// An arrow as a line names it: the ends, the label and its number among its twins.
#[derive(Clone, Debug, PartialEq)]
pub struct Anchor {
    pub from: String,
    pub to: String,
    pub label: Option<String>,
    pub nth: u32,
}

/// `arrowWords`: a label as anchors compare it.
fn words(label: Option<&str>) -> String {
    collapse(label.unwrap_or(""))
}

fn same_ends(a: &Edge, from: &str, to: &str) -> bool {
    a.from == from && a.to == to
}

fn twins_of(from: &str, to: &str, label: Option<&str>, edges: &[Edge]) -> Vec<usize> {
    let w = words(label);
    edges
        .iter()
        .filter(|e| same_ends(e, from, to) && words(e.label.as_deref()) == w)
        .map(|e| e.index)
        .collect()
}

/// `anchorOf`: how a line names this arrow now.
fn anchor_of(edge: &Edge, edges: &[Edge]) -> Anchor {
    let w = words(edge.label.as_deref());
    let twins = twins_of(&edge.from, &edge.to, edge.label.as_deref(), edges);
    Anchor {
        from: edge.from.clone(),
        to: edge.to.clone(),
        label: (!w.is_empty()).then_some(w),
        nth: twins.iter().position(|i| *i == edge.index).map_or(1, |p| p as u32 + 1),
    }
}

fn anchor_text(from: &str, to: &str, label: Option<&str>, nth: u32) -> String {
    format!(
        "{from} -> {to}{}{}",
        label.map(|l| format!(" |{l}|")).unwrap_or_default(),
        if nth > 1 { format!(" #{nth}") } else { String::new() }
    )
}

fn line_anchor(l: &ArrowLine) -> String {
    anchor_text(&l.from, &l.to, l.label.as_deref(), l.nth)
}

/// `matchArrowLines`: the arrow (its number) each line (its position) means; a line that finds none isn't in the map.
fn match_arrow_lines(lines: &[ArrowLine], edges: &[Edge]) -> HashMap<usize, usize> {
    let mut out: HashMap<usize, usize> = HashMap::new();
    let mut taken: HashSet<usize> = HashSet::new();
    let mut wanted: HashSet<String> = HashSet::new();
    let unique: Vec<usize> = (0..lines.len()).filter(|k| wanted.insert(line_anchor(&lines[*k]))).collect();
    let claim = |l: usize, e: Option<usize>, out: &mut HashMap<usize, usize>, taken: &mut HashSet<usize>| {
        if let Some(e) = e
            && taken.insert(e)
        {
            out.insert(l, e);
        }
    };
    for &k in &unique {
        let l = &lines[k];
        let twins = twins_of(&l.from, &l.to, l.label.as_deref(), edges);
        let pick = (l.nth as usize).min(twins.len()).checked_sub(1).map(|p| twins[p]);
        claim(k, pick, &mut out, &mut taken);
    }
    for &k in &unique {
        if out.contains_key(&k) {
            continue;
        }
        let l = &lines[k];
        let left: Vec<usize> = edges
            .iter()
            .filter(|e| same_ends(e, &l.from, &l.to) && !taken.contains(&e.index))
            .map(|e| e.index)
            .collect();
        if left.len() == 1 {
            claim(k, Some(left[0]), &mut out, &mut taken);
        }
    }
    out
}

/// `patchArrowLine`.
fn patch_arrow_line(line: &mut ArrowLine, p: &ArrowPatch) {
    line.other
        .retain(|x| !(p.kind.is_some() && starts_word(x, "type")) && !(p.mark.is_some() && starts_word(x, "mark")));
    if let Some(k) = &p.kind {
        line.kind = k.clone();
    }
    if let Some(m) = &p.mark {
        line.mark = m.clone();
    }
}

/// `arrowEdit`: the type or the highlighter on arrow number `edge` of a Mermaid body (its `%% lanka arrow` line).
pub fn arrow_edit(body: &str, edge: usize, p: &ArrowPatch) -> String {
    if p.mark.as_ref().is_some_and(|m| m.as_ref().is_some_and(|m| !MARKS.contains(&m.as_str()))) {
        return body.to_string();
    }
    if p.kind.as_ref().is_some_and(|k| k.as_ref().is_some_and(|k| !ARROW_TYPES.contains(&k.as_str()))) {
        return body.to_string();
    }
    let (code, lines) = split_track_lines(body);
    let Some(edges) = diagram::edges(&code) else { return body.to_string() };
    let Some(arrow) = edges.get(edge) else { return body.to_string() };
    let parsed: Vec<(usize, ArrowLine)> = lines
        .iter()
        .enumerate()
        .filter_map(|(k, t)| track_lines::parse_arrow_line(t).map(|a| (k, a)))
        .collect();
    let found = match_arrow_lines(&parsed.iter().map(|(_, a)| a.clone()).collect::<Vec<_>>(), &edges);
    let at = (0..parsed.len()).find(|k| found.get(k) == Some(&edge));
    let was = at.map(|k| parsed[k].clone());
    let mut line = was.as_ref().map_or_else(
        || ArrowLine {
            from: arrow.from.clone(),
            to: arrow.to.clone(),
            nth: 1,
            ..Default::default()
        },
        |(_, a)| a.clone(),
    );
    patch_arrow_line(&mut line, p);
    let a = anchor_of(arrow, &edges);
    line.from = a.from;
    line.to = a.to;
    line.label = a.label;
    line.nth = a.nth;
    let indent = was.as_ref().map_or_else(|| indent_for(&code), |(k, _)| indent_of(&lines[*k]).to_string());
    let text = track_lines::arrow_line_text(&line, &indent);
    let mut out = lines.clone();
    if let Some((k, _)) = &was {
        out.splice(*k..=*k, text);
    } else if let Some(t) = text {
        out.push(t);
    }
    join_track_lines(&code, out)
}

// --- Naming an arrow ---

/// A ref an agent gives: `<from>-><to>`, `|label|`, `#n`, and `<diagram>:` first.
pub struct ArrowRef {
    pub diagram: Option<usize>,
    pub anchor: Anchor,
}

/// `parseArrowRef`.
pub fn parse_arrow_ref(text: &str) -> Option<ArrowRef> {
    let t = js_trim(text);
    let digits = t.bytes().take_while(u8::is_ascii_digit).count();
    let (diagram, t) = if (1..=4).contains(&digits) && t[digits..].starts_with(':') {
        (t[..digits].parse().ok(), &t[digits + 1..])
    } else {
        (None, t)
    };
    let (from, t) = track_lines::shape_id(t);
    let t = skip_space(t).strip_prefix("->")?;
    let (to, mut t) = track_lines::shape_id(skip_space(t));
    if from.is_empty() || to.is_empty() || from.encode_utf16().count() > 80 || to.encode_utf16().count() > 80 {
        return None;
    }
    let mut label = None;
    if let Some(r) = skip_space(t).strip_prefix('|')
        && let Some(end) = r.find('|')
    {
        label = Some(&r[..end]);
        t = &r[end + 1..];
    }
    let mut nth = 1u32;
    if let Some(r) = skip_space(t).strip_prefix('#') {
        let n = r.bytes().take_while(u8::is_ascii_digit).count();
        if !(1..=4).contains(&n) {
            return None;
        }
        nth = r[..n].parse().ok()?;
        t = &r[n..];
    }
    if !t.is_empty() {
        return None;
    }
    let w = label.map(collapse).filter(|w| !w.is_empty());
    Some(ArrowRef {
        diagram,
        anchor: Anchor {
            from: from.to_string(),
            to: to.to_string(),
            label: w,
            nth: nth.max(1),
        },
    })
}

pub enum Found {
    One(usize),
    Many(Vec<usize>),
    No,
}

/// `findArrow`: the arrow a ref names; several when it doesn't say which; none when no arrow fits.
pub fn find_arrow(a: &Anchor, edges: &[Edge]) -> Found {
    let twins = twins_of(&a.from, &a.to, a.label.as_deref(), edges);
    if !twins.is_empty() {
        return Found::One(twins[(a.nth as usize).min(twins.len()) - 1]);
    }
    let pair: Vec<usize> = edges.iter().filter(|e| same_ends(e, &a.from, &a.to)).map(|e| e.index).collect();
    if a.label.is_some() || pair.is_empty() {
        return Found::No;
    }
    if pair.len() == 1 { Found::One(pair[0]) } else { Found::Many(pair) }
}

/// `arrowRefText`: a ref for an arrow, as `find_arrow` reads it.
pub fn arrow_ref_text(edge: &Edge, edges: &[Edge], diagram: Option<usize>) -> String {
    let a = anchor_of(edge, edges);
    format!(
        "{}{}->{}{}{}",
        diagram.map(|d| format!("{d}:")).unwrap_or_default(),
        a.from,
        a.to,
        a.label.map(|l| format!("|{l}|")).unwrap_or_default(),
        if a.nth > 1 { format!("#{}", a.nth) } else { String::new() }
    )
}

// --- Applying an edit to a page ---

pub enum Op<'a> {
    Track { shape: &'a str, set: &'a Map<String, Value> },
    Arrow { edge: usize, patch: &'a ArrowPatch },
}

/// `applyDiagramEdit` for the two edits agents make: the page's text with the block's `%% lanka` line changed. A shorthand
/// becomes the flowchart it renders as.
pub fn apply(page: &str, block: &Block, op: &Op, today: &str) -> String {
    let lines: Vec<&str> = page.split('\n').collect();
    let replacement: Vec<String> = if block.mermaid {
        let edited = match op {
            Op::Track { shape, set } => track_edit(&block.body, shape, set, today),
            Op::Arrow { edge, patch } => arrow_edit(&block.body, *edge, patch),
        };
        let close = lines.get(block.end).map_or_else(
            || if skip_space(lines[block.start]).starts_with("```") { "```" } else { "~~~" }.to_string(),
            |l| l.to_string(),
        );
        std::iter::once(lines[block.start].to_string())
            .chain(edited.split('\n').map(str::to_string))
            .chain([close])
            .collect()
    } else {
        let (code, labels) = mermaid_from_shorthand(&block.body);
        let out = match op {
            Op::Track { shape, set } => {
                let id = labels.iter().position(|l| l == shape).map_or_else(|| shape.to_string(), |k| format!("n{k}"));
                track_edit(&code, &id, set, today)
            }
            Op::Arrow { edge, patch } => arrow_edit(&code, *edge, patch),
        };
        if out == code {
            return page.to_string();
        }
        std::iter::once("```mermaid".to_string())
            .chain(out.split('\n').map(str::to_string))
            .chain(["```".to_string()])
            .collect()
    };
    let head = lines[..block.start].iter().map(|s| s.to_string());
    let tail = lines[(block.end + 1).min(lines.len())..].iter().map(|s| s.to_string());
    head.chain(replacement).chain(tail).collect::<Vec<_>>().join("\n")
}

// --- What a note says of its arrows ---

/// `hasArrowLine`: `%%\s*lanka\s+arrow\s` somewhere.
pub fn has_arrow_line(text: &str) -> bool {
    text.match_indices("%%").any(|(at, _)| {
        let t = skip_space(&text[at + 2..]);
        t.strip_prefix("lanka")
            .filter(|r| r.starts_with(track_lines::space))
            .map(skip_space)
            .and_then(|r| r.strip_prefix("arrow"))
            .is_some_and(|r| r.starts_with(track_lines::space))
    })
}

/// Each arrow of a note that carries a `which` (`mark` or `type`): its key, ends, label and that.
fn arrows_of(body: &str, which: &str) -> Vec<Value> {
    let mut out = vec![];
    let mut diagram = 0;
    for page in format::split_pages(body) {
        for block in blocks_of(&page) {
            diagram += 1;
            if !block.mermaid || !has_arrow_line(&block.body) {
                continue;
            }
            let edges = block_edges(&block);
            let lines: Vec<ArrowLine> = block.body.split('\n').filter_map(track_lines::parse_arrow_line).collect();
            let found = match_arrow_lines(&lines, &edges);
            let mut by_edge: HashMap<usize, &ArrowLine> = HashMap::new();
            for (l, e) in &found {
                by_edge.insert(*e, &lines[*l]);
            }
            for e in &edges {
                let Some(l) = by_edge.get(&e.index) else { continue };
                let got = if which == "mark" { l.mark.as_ref() } else { l.kind.as_ref() };
                let Some(got) = got else { continue };
                let mut v = json!({ "key": arrow_ref_text(e, &edges, Some(diagram)), "from": e.from, "to": e.to });
                let w = words(e.label.as_deref());
                if !w.is_empty() {
                    v["label"] = json!(w);
                }
                v[which] = json!(got);
                out.push(v);
            }
        }
    }
    out
}

/// `arrowMarks`.
pub fn arrow_marks(body: &str) -> Vec<Value> {
    arrows_of(body, "mark")
}

/// `arrowTypes`.
pub fn arrow_types(body: &str) -> Vec<Value> {
    arrows_of(body, "type")
}

/// `lostArrowLines`: the `%% lanka arrow` lines of a Mermaid body that find no arrow, as they name them.
pub fn lost_arrow_lines(body: &str) -> Vec<String> {
    if !has_arrow_line(body) {
        return vec![];
    }
    let (code, lines) = split_track_lines(body);
    let Some(edges) = diagram::edges(&code) else { return vec![] };
    let arrows: Vec<ArrowLine> = lines.iter().filter_map(|t| track_lines::parse_arrow_line(t)).collect();
    let found = match_arrow_lines(&arrows, &edges);
    arrows
        .iter()
        .enumerate()
        .filter(|(k, _)| !found.contains_key(k))
        .map(|(_, a)| line_anchor(a))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn set(v: Value) -> Map<String, Value> {
        v.as_object().cloned().expect("an object")
    }

    #[test]
    fn a_shape_line_is_written_and_cleared() {
        let body = "flowchart LR\n  A --> B";
        let a = track_edit(
            body,
            "A",
            &set(json!({ "state": "in-progress", "labels": ["x"], "mark": "pink" })),
            "2026-12-05",
        );
        assert_eq!(a, "flowchart LR\n  A --> B\n  %% lanka A: in-progress, start 2026-12-05, label x, mark pink");
        assert_eq!(
            track_edit(
                &a,
                "A",
                &set(json!({ "state": null, "start": null, "labels": null, "mark": null })),
                "2026-12-05"
            ),
            body
        );
        assert_eq!(track_edit(body, "Z", &set(json!({ "state": "done" })), "2026-12-05"), body);
    }

    #[test]
    fn arrows_are_found_by_ends_label_and_twin_number() {
        let code = "flowchart LR\n  A -->|no| B\n  A -- no --> B\n  B -.->|x y| C";
        let edges = diagram::edges(code).expect("a flowchart");
        assert_eq!(edges.len(), 3);
        let r = parse_arrow_ref("1:A->B|no|#2").expect("a ref");
        assert_eq!(r.diagram, Some(1));
        assert!(matches!(find_arrow(&r.anchor, &edges), Found::One(1)));
        assert!(matches!(find_arrow(&parse_arrow_ref("A->B").expect("a ref").anchor, &edges), Found::Many(_)));
        assert_eq!(arrow_ref_text(&edges[1], &edges, Some(1)), "1:A->B|no|#2");
        let edited = arrow_edit(
            code,
            2,
            &ArrowPatch {
                kind: Some(Some("call".into())),
                mark: Some(Some("blue".into())),
            },
        );
        assert!(edited.ends_with("\n  %% lanka arrow B -> C |x y|: type call, mark blue"));
        assert_eq!(
            arrow_edit(
                &edited,
                2,
                &ArrowPatch {
                    kind: Some(None),
                    mark: Some(None)
                }
            ),
            code
        );
    }

    #[test]
    fn an_agents_arrow_ref_is_read() {
        let r = parse_arrow_ref("A->B").expect("a ref");
        assert_eq!(
            (r.diagram, r.anchor.from.as_str(), r.anchor.to.as_str(), r.anchor.label.clone(), r.anchor.nth),
            (None, "A", "B", None, 1)
        );
        let r = parse_arrow_ref(" 2:A -> B|no: go|#3 ").expect("a ref");
        assert_eq!((r.diagram, r.anchor.label.as_deref(), r.anchor.nth), (Some(2), Some("no: go"), 3));
        assert!(parse_arrow_ref("A").is_none() && parse_arrow_ref("A->").is_none());
    }

    #[test]
    fn a_line_that_finds_no_arrow_is_lost_and_a_second_line_for_the_same_arrow_does_nothing() {
        let chain = "flowchart LR\n  A[One] --> B[Two]\n  B --> C[Three]\n  B --> D[Four]";
        let twice = format!("{chain}\n  %% lanka arrow B -> C: mark pink\n  %% lanka arrow B -> C: mark blue");
        assert_eq!(lost_arrow_lines(&twice), vec!["B -> C"]);
        let marks = arrow_marks(&format!("```mermaid\n{twice}\n```"));
        assert_eq!(
            marks
                .iter()
                .map(|m| (m["key"].as_str().unwrap(), m["mark"].as_str().unwrap()))
                .collect::<Vec<_>>(),
            vec![("1:B->C", "pink")]
        );
        let two = "flowchart LR\n  A -->|sure| B\n  A -->|no| B\n  %% lanka arrow A -> B |yes|: mark green";
        assert_eq!(lost_arrow_lines(two), vec!["A -> B |yes|"]);
        assert!(arrow_marks(&format!("```mermaid\n{two}\n```")).is_empty());
        assert_eq!(lost_arrow_lines(&format!("{chain}\n  %% lanka arrow B -> Z: mark pink")), vec!["B -> Z"]);
        assert!(lost_arrow_lines(&format!("{chain}\n  %% lanka arrow B -> C: mark pink")).is_empty());
    }

    #[test]
    fn a_shorthand_becomes_a_flowchart() {
        let page = "Intro\n\n{ api -> db }\n";
        let block = &blocks_of(page)[0];
        let out = apply(
            page,
            block,
            &Op::Arrow {
                edge: 0,
                patch: &ArrowPatch {
                    mark: Some(Some("pink".into())),
                    ..Default::default()
                },
            },
            "2026-12-05",
        );
        assert_eq!(
            out,
            "Intro\n\n```mermaid\ngraph LR\nn0[\"api\"]\nn1[\"db\"]\nn0 --> n1\n%% lanka arrow n0 -> n1: mark pink\n```\n"
        );
    }
}
