//! What notes' diagrams say (core `tracking/track.ts`): the shapes holding canvases, and the tracked items' states a
//! lens counts. The rest of tracking builds on these.

use super::format::{self, FolderDoc};
use super::track_lines::{self, TrackLine};
use serde_json::Value;

/// Each Mermaid diagram of a note (counted from 1 across its pages, shorthand blocks too) whose text passes `test`.
fn each_diagram(body: &str, test: impl Fn(&str) -> bool, mut f: impl FnMut(usize, &str)) {
    let mut diagram = 0;
    for page in format::split_pages(body) {
        let lines: Vec<&str> = page.split('\n').collect();
        for (mermaid, start, end) in track_lines::diagram_blocks(&lines) {
            diagram += 1;
            if !mermaid {
                continue;
            }
            let block = lines[(start + 1).min(end).min(lines.len())..end.min(lines.len())].join("\n");
            if test(&block) {
                f(diagram, &block);
            }
        }
    }
}

fn labels_of(block: &str) -> Vec<(String, String)> {
    super::diagram::shapes(&track_lines::code_of(block)).unwrap_or_default()
}

/// `shapeCanvases`: the shapes holding a canvas, as (canvas, key, label); the first line per shape counts.
pub fn shape_canvases(body: &str) -> Vec<(String, String, String)> {
    let mut out = vec![];
    each_diagram(
        body,
        |b| b.to_lowercase().contains("canvas"),
        |diagram, block| {
            let labels = labels_of(block);
            let mut seen = std::collections::HashSet::new();
            for l in track_lines::lines_of(block) {
                let Some(canvas) = &l.canvas else { continue };
                let Some((_, label)) = labels.iter().find(|(id, _)| *id == l.id) else {
                    continue;
                };
                if !seen.insert(l.id.clone()) {
                    continue;
                }
                out.push((
                    canvas.clone(),
                    format!("{diagram}:{}", l.id),
                    if label.is_empty() { l.id.clone() } else { label.clone() },
                ));
            }
        },
    );
    out
}

fn line_has_facts(l: &TrackLine) -> bool {
    l.state.is_some()
        || l.priority.is_some()
        || l.start.is_some()
        || l.due.is_some()
        || l.estimate.is_some()
        || l.owner.is_some()
        || !l.labels.is_empty()
        || !l.milestones.is_empty()
        || l.parent.is_some()
        || !l.blocked_by.is_empty()
        || !l.files.is_empty()
}

fn block_has_facts(b: &serde_json::Map<String, Value>) -> bool {
    [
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
    ]
    .iter()
    .any(|k| match b.get(*k) {
        None | Some(Value::Null) => false,
        Some(Value::String(s)) => !s.is_empty(),
        Some(Value::Array(a)) => !a.is_empty(),
        Some(_) => true,
    })
}

/// `itemsOf`'s states, in order: notes with facts, then their flowchart shapes with a `%% lanka` line.
pub fn item_states(doc: &FolderDoc) -> Vec<Option<String>> {
    let mut out = vec![];
    for b in format::blocks(&doc.manifest) {
        if block_has_facts(b) {
            out.push(b.get("state").and_then(Value::as_str).map(str::to_string));
        }
        if b.get("type").and_then(Value::as_str) != Some(format::TEXT_NODE) {
            continue;
        }
        let body = doc
            .bodies
            .get(b.get("id").and_then(Value::as_str).unwrap_or(""))
            .map(String::as_str)
            .unwrap_or("");
        each_diagram(
            body,
            |_| true,
            |_, block| {
                let code = track_lines::code_of(block);
                let lines = track_lines::lines_of(block);
                if !super::diagram::is_flowchart(&code) || lines.is_empty() {
                    return;
                }
                let mut by_id: Vec<&TrackLine> = vec![];
                for l in &lines {
                    if !by_id.iter().any(|x| x.id == l.id) {
                        by_id.push(l);
                    }
                }
                let shapes = super::diagram::shapes(&code).unwrap_or_default();
                let counts = |l: &TrackLine| line_has_facts(l) || !l.links.is_empty();
                for (id, _) in &shapes {
                    if let Some(l) = by_id.iter().find(|l| l.id == *id)
                        && counts(l)
                    {
                        out.push(l.state.clone());
                    }
                }
                for l in by_id {
                    if !shapes.iter().any(|(id, _)| *id == l.id) && counts(l) {
                        out.push(l.state.clone());
                    }
                }
            },
        );
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shapes_hold_canvases_by_their_diagram() {
        let body = "{ a -> b }\n```mermaid\nflowchart LR\n  A[Pay] --> B\n  %% lanka A: canvas X1\n  %% lanka A: canvas X2\n  %% lanka Z: canvas X3\n```";
        assert_eq!(shape_canvases(body), vec![("X1".to_string(), "2:A".to_string(), "Pay".to_string())]);
    }

    #[test]
    fn shapes_holding_canvases_are_listed_by_diagram_across_pages_and_ignore_what_is_not_there() {
        let note = |line: &str| format!("```mermaid\nflowchart LR\n  a[Pay] --> b[Ship]\n  {line}\n```\n");
        let two = format!("{}\n<!-- page -->\n{}", note("%% lanka a: canvas ID-1"), note("%% lanka b: canvas other-id"));
        assert_eq!(
            shape_canvases(&two),
            vec![
                ("ID-1".to_string(), "1:a".to_string(), "Pay".to_string()),
                ("other-id".to_string(), "2:b".to_string(), "Ship".to_string())
            ]
        );
        assert!(shape_canvases(&note("%% lanka nope: canvas ID-1")).is_empty());
        assert!(shape_canvases("```mermaid\nsequenceDiagram\n  A->>B: hi\n  %% lanka A: canvas ID-1\n```\n").is_empty());
    }
}
