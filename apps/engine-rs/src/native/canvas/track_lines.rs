//! The `%% lanka` lines (core `diagrams/track-lines.ts`): a flowchart shape's facts and a typed or marked arrow, one
//! comment line each inside a Mermaid fence. Reading and printing them, and a copy's fresh start (`tracking/copy.ts`).

use super::format::{self, clean_label, collapse, len16, owner, track_date, track_estimate, track_file, track_priority, track_ref};
use crate::native::text::js_trim;
use serde_json::Value;

const STATES: [&str; 4] = ["not-planned", "planned", "in-progress", "done"];
pub(crate) const MARKS: [&str; 4] = ["yellow", "green", "pink", "blue"];
pub(crate) const ARROW_TYPES: [&str; 9] = ["call", "event", "data", "depends", "error", "blocks", "handoff", "trigger", "physical"];

/// JavaScript's `\s`.
pub(crate) fn space(c: char) -> bool {
    (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}'
}

/// What `.` won't match.
fn breaks(s: &str) -> bool {
    s.contains(['\n', '\r', '\u{2028}', '\u{2029}'])
}

pub(crate) fn skip_space(s: &str) -> &str {
    s.trim_start_matches(space)
}

/// `^<kw>\s+(rest)$`, the keyword in any case when `ci`: the rest, from its first non-space.
fn keyword<'a>(part: &'a str, kw: &str, ci: bool) -> Option<&'a str> {
    let head = part.get(..kw.len())?;
    if !(if ci { head.eq_ignore_ascii_case(kw) } else { head == kw }) {
        return None;
    }
    let after = &part[kw.len()..];
    if !after.starts_with(space) {
        return None;
    }
    let rest = skip_space(after);
    (!rest.is_empty()).then_some(rest)
}

/// A keyword's one word (`\S+`).
fn word<'a>(part: &'a str, kw: &str, ci: bool) -> Option<&'a str> {
    keyword(part, kw, ci).filter(|r| !r.contains(space))
}

/// `%%\s*lanka\s+` after the indent: what follows.
fn lanka_prefix(text: &str) -> Option<&str> {
    let t = skip_space(text).strip_prefix("%%")?;
    let t = skip_space(t).strip_prefix("lanka")?;
    t.starts_with(space).then(|| skip_space(t))
}

pub(crate) fn indent_of(text: &str) -> &str {
    &text[..text.len() - skip_space(text).len()]
}

/// `MENTION`'s spans: `@[Name](user:<id>)`.
fn mentions(s: &str) -> Vec<(usize, usize)> {
    let mut out = vec![];
    let mut i = 0;
    while let Some(at) = s[i..].find("@[") {
        let start = i + at;
        let name_from = start + 2;
        let found = (|| {
            let close = s[name_from..].find([']', '\n'])?;
            let name = &s[name_from..name_from + close];
            if s[name_from + close..].starts_with('\n') || name.is_empty() || len16(name) > 80 {
                return None;
            }
            let rest = s[name_from + close..].strip_prefix("](user:")?;
            let id_from = s.len() - rest.len();
            let end = rest.find(|c: char| c == ')' || space(c)).unwrap_or(rest.len());
            let id = &rest[..end];
            if id.is_empty() || len16(id) > 80 || !rest[end..].starts_with(')') {
                return None;
            }
            Some(id_from + end + 1)
        })();
        match found {
            Some(end) => {
                out.push((start, end));
                i = end;
            }
            None => i = start + 1,
        }
    }
    out
}

/// `QUOTED_FILE`'s spans (`\bfile\s+` then a backticked path), outside `taken`.
fn quoted_files(s: &str, taken: &[(usize, usize)]) -> Vec<(usize, usize)> {
    let inside = |i: usize| taken.iter().any(|(a, b)| i >= *a && i < *b);
    let word_char = |c: char| c.is_ascii_alphanumeric() || c == '_';
    let mut out = vec![];
    let mut i = 0;
    while i < s.len() {
        let Some(at) = s[i..]
            .char_indices()
            .find(|(k, _)| s[i + k..].get(..4).is_some_and(|h| h.eq_ignore_ascii_case("file")))
        else {
            break;
        };
        let start = i + at.0;
        let before_ok = start == 0 || inside(start - 1) || !s[..start].chars().next_back().is_some_and(word_char);
        let after = &s[start + 4..];
        let rest = skip_space(after);
        let mut end = None;
        if before_ok && !inside(start) && after.starts_with(space) && rest.starts_with('`') {
            let from = s.len() - rest.len() + 1;
            let mut k = from;
            while k < s.len() {
                if inside(k) {
                    k = taken.iter().find(|(a, b)| k >= *a && k < *b).map(|(_, b)| *b).unwrap_or(k + 1);
                    continue;
                }
                let c = s[k..].chars().next().expect("a char");
                if c == '`' {
                    end = Some(k + 1);
                    break;
                }
                if c == '\n' {
                    break;
                }
                k += c.len_utf8();
            }
        }
        match end {
            Some(e) => {
                out.push((start, e));
                i = e;
            }
            None => i = start + 1,
        }
    }
    out
}

/// `splitParts`: on commas, never inside a mention or a quoted file path; trimmed, empty ones dropped.
pub(crate) fn split_parts(rest: &str) -> Vec<String> {
    let mut taken = mentions(rest);
    taken.extend(quoted_files(rest, &taken));
    let mut parts = vec![];
    let mut from = 0;
    for (i, c) in rest.char_indices() {
        if c == ',' && !taken.iter().any(|(a, b)| i >= *a && i < *b) {
            parts.push(&rest[from..i]);
            from = i + 1;
        }
    }
    parts.push(&rest[from..]);
    parts.into_iter().map(js_trim).filter(|p| !p.is_empty()).map(str::to_string).collect()
}

/// `webUrl` for a part that starts with `http(s)://`: a host, no spaces.
pub(crate) fn web_url(part: &str) -> bool {
    let lower = part.to_ascii_lowercase();
    let Some(rest) = lower.strip_prefix("https://").or_else(|| lower.strip_prefix("http://")) else {
        return false;
    };
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    !host.is_empty() && !part.contains(|c: char| c.is_whitespace() || c == '<' || c == '>' || c == '"')
}

fn is_canvas_ref(v: &str) -> bool {
    len16(v) <= 80 && !v.is_empty() && v.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

fn str_value(s: &str) -> Value {
    Value::from(s)
}

/// A shape's line (`TrackLine`).
#[derive(Debug, Clone, Default)]
pub struct TrackLine {
    pub id: String,
    pub state: Option<String>,
    pub start: Option<String>,
    pub due: Option<String>,
    pub owner: Option<String>,
    pub priority: Option<String>,
    pub estimate: Option<f64>,
    pub labels: Vec<String>,
    pub milestones: Vec<String>,
    pub parent: Option<String>,
    pub blocked_by: Vec<String>,
    pub files: Vec<String>,
    pub links: Vec<String>,
    pub mark: Option<String>,
    pub canvas: Option<String>,
    pub other: Vec<String>,
}

/// `parseTrackLine`.
pub fn parse_track_line(text: &str) -> Option<TrackLine> {
    let after = lanka_prefix(text)?;
    let id_len = after.find(|c: char| space(c) || c == ':').unwrap_or(after.len());
    let id = &after[..id_len];
    let rest = skip_space(&after[id_len..]).strip_prefix(':')?;
    if id.is_empty() || breaks(rest) || len16(id) > 80 {
        return None;
    }
    let mut line = TrackLine {
        id: id.to_string(),
        ..Default::default()
    };
    for part in split_parts(rest) {
        let p = part.as_str();
        let colour = word(p, "mark", true).map(str::to_lowercase);
        let inner = word(p, "canvas", true);
        if let Some(c) = colour.filter(|c| MARKS.contains(&c.as_str()) && line.mark.is_none()) {
            line.mark = Some(c);
        } else if let Some(c) = inner.filter(|c| is_canvas_ref(c) && line.canvas.is_none()) {
            line.canvas = Some(c.to_string());
        } else if STATES.contains(&p) && line.state.is_none() {
            line.state = Some(p.to_string());
        } else if let Some(d) = word(p, "start", false)
            .and_then(|v| track_date(Some(&str_value(v))))
            .filter(|_| line.start.is_none())
        {
            line.start = Some(d);
        } else if let Some(d) = word(p, "due", false)
            .and_then(|v| track_date(Some(&str_value(v))))
            .filter(|_| line.due.is_none())
        {
            line.due = Some(d);
        } else if let Some(o) = keyword(p, "owner", false)
            .and_then(|v| owner(Some(&str_value(v))))
            .filter(|_| line.owner.is_none())
        {
            line.owner = Some(o);
        } else if let Some(v) = keyword(p, "priority", true)
            .and_then(|v| track_priority(Some(&str_value(v))))
            .filter(|_| line.priority.is_none())
        {
            line.priority = Some(v);
        } else if let Some(v) = word(p, "estimate", true)
            .and_then(|v| track_estimate(Some(&str_value(v))))
            .filter(|_| line.estimate.is_none())
        {
            line.estimate = Some(v);
        } else if let Some(l) = keyword(p, "label", true).and_then(|v| clean_label(&str_value(v), 40)) {
            if !line.labels.iter().any(|x| x.to_lowercase() == l.to_lowercase()) && line.labels.len() < 10 {
                line.labels.push(l);
            }
        } else if let Some(m) = keyword(p, "milestone", true).and_then(|v| clean_label(&str_value(v), 60)) {
            if !line.milestones.iter().any(|x| x.to_lowercase() == m.to_lowercase()) && line.milestones.len() < 4 {
                line.milestones.push(m);
            }
        } else if let Some(r) = word(p, "parent", true)
            .and_then(|v| track_ref(Some(&str_value(v))))
            .filter(|_| line.parent.is_none())
        {
            line.parent = Some(r);
        } else if let Some(r) = keyword(p, "blocked", true)
            .and_then(|r| word(r, "by", true))
            .and_then(|v| track_ref(Some(&str_value(v))))
        {
            if !line.blocked_by.contains(&r) && line.blocked_by.len() < 20 {
                line.blocked_by.push(r);
            }
        } else if let Some(f) = keyword(p, "file", true).and_then(|v| {
            let quoted = v
                .strip_prefix('`')
                .and_then(|q| q.strip_suffix('`'))
                .filter(|q| !q.is_empty() && !q.contains('`'));
            track_file(&str_value(quoted.unwrap_or(v)))
        }) {
            if !line.files.contains(&f) && line.files.len() < 20 {
                line.files.push(f);
            }
        } else if (p.get(..7).is_some_and(|h| h.eq_ignore_ascii_case("http://")) || p.get(..8).is_some_and(|h| h.eq_ignore_ascii_case("https://")))
            && web_url(p)
        {
            line.links.push(part);
        } else {
            line.other.push(part);
        }
    }
    Some(line)
}

/// `trackLineText`: none when it holds nothing.
pub fn track_line_text(line: &TrackLine, indent: &str) -> Option<String> {
    let mut parts: Vec<String> = vec![];
    parts.extend(line.state.clone());
    parts.extend(line.priority.as_ref().map(|v| format!("priority {v}")));
    parts.extend(line.start.as_ref().map(|v| format!("start {v}")));
    parts.extend(line.due.as_ref().map(|v| format!("due {v}")));
    parts.extend(line.estimate.map(|v| format!("estimate {}", crate::native::text::js_number(v))));
    parts.extend(line.owner.as_ref().map(|v| format!("owner {v}")));
    parts.extend(line.labels.iter().map(|v| format!("label {v}")));
    parts.extend(line.milestones.iter().map(|v| format!("milestone {v}")));
    parts.extend(line.parent.as_ref().map(|v| format!("parent {v}")));
    parts.extend(line.blocked_by.iter().map(|v| format!("blocked by {v}")));
    parts.extend(
        line.files
            .iter()
            .map(|f| if f.contains(',') { format!("file `{f}`") } else { format!("file {f}") }),
    );
    parts.extend(line.mark.as_ref().map(|v| format!("mark {v}")));
    parts.extend(line.canvas.as_ref().map(|v| format!("canvas {v}")));
    parts.extend(line.links.iter().cloned());
    parts.extend(line.other.iter().cloned());
    (!parts.is_empty()).then(|| format!("{indent}%% lanka {}: {}", line.id, parts.join(", ")))
}

/// An arrow's line (`ArrowLine`).
#[derive(Debug, Clone, Default)]
pub struct ArrowLine {
    pub from: String,
    pub to: String,
    pub label: Option<String>,
    pub nth: u32,
    pub kind: Option<String>,
    pub mark: Option<String>,
    pub other: Vec<String>,
}

pub(crate) fn shape_id(s: &str) -> (&str, &str) {
    let n = s.find(|c: char| !(c.is_alphabetic() || c.is_numeric() || c == '_')).unwrap_or(s.len());
    (&s[..n], &s[n..])
}

type Anchor<'a> = (&'a str, &'a str, Option<&'a str>, Option<&'a str>, &'a str);

/// `ARROW_LINE`'s groups: the ends, the label, the twin number and the parts.
fn arrow_match(text: &str) -> Option<Anchor<'_>> {
    let t = lanka_prefix(text)?.strip_prefix("arrow")?;
    if !t.starts_with(space) {
        return None;
    }
    let (from, t) = shape_id(skip_space(t));
    let t = skip_space(t).strip_prefix("->")?;
    let (to, mut t) = shape_id(skip_space(t));
    if from.is_empty() || to.is_empty() {
        return None;
    }
    let mut label = None;
    if let Some(r) = skip_space(t).strip_prefix('|')
        && let Some(end) = r.find('|')
    {
        label = Some(&r[..end]);
        t = &r[end + 1..];
    }
    let mut nth = None;
    if let Some(r) = skip_space(t).strip_prefix('#') {
        let n = r.bytes().take_while(u8::is_ascii_digit).count();
        if (1..=4).contains(&n) {
            nth = Some(&r[..n]);
            t = &r[n..];
        }
    }
    let rest = skip_space(t).strip_prefix(':')?;
    (!breaks(rest)).then_some((from, to, label, nth, rest))
}

/// `parseArrowLine`.
pub fn parse_arrow_line(text: &str) -> Option<ArrowLine> {
    let (from, to, label, nth, rest) = arrow_match(text)?;
    if len16(from) > 80 || len16(to) > 80 {
        return None;
    }
    let words = label.map(collapse).filter(|w| !w.is_empty());
    let mut line = ArrowLine {
        from: from.into(),
        to: to.into(),
        label: words,
        nth: nth.and_then(|n| n.parse().ok()).unwrap_or(1).max(1),
        ..Default::default()
    };
    for part in split_parts(rest) {
        let colour = word(&part, "mark", true).map(str::to_lowercase);
        let kind = word(&part, "type", true).map(str::to_lowercase);
        if let Some(c) = colour.filter(|c| MARKS.contains(&c.as_str()) && line.mark.is_none()) {
            line.mark = Some(c);
        } else if let Some(k) = kind.filter(|k| ARROW_TYPES.contains(&k.as_str()) && line.kind.is_none()) {
            line.kind = Some(k);
        } else {
            line.other.push(part);
        }
    }
    Some(line)
}

/// `arrowLineText`: none when it holds nothing.
pub fn arrow_line_text(line: &ArrowLine, indent: &str) -> Option<String> {
    let mut parts: Vec<String> = vec![];
    parts.extend(line.kind.as_ref().map(|v| format!("type {v}")));
    parts.extend(line.mark.as_ref().map(|v| format!("mark {v}")));
    parts.extend(line.other.iter().cloned());
    let label = line.label.as_ref().map(|l| format!(" |{l}|")).unwrap_or_default();
    let nth = if line.nth > 1 { format!(" #{}", line.nth) } else { String::new() };
    (!parts.is_empty()).then(|| format!("{indent}%% lanka arrow {} -> {}{label}{nth}: {}", line.from, line.to, parts.join(", ")))
}

/// `splitTrackLines(body).code`: the diagram without its `%% lanka` lines.
pub fn code_of(body: &str) -> String {
    body.split('\n').filter(|l| !is_track_line(l)).collect::<Vec<_>>().join("\n")
}

/// `trackLinesOf`: every line that reads as a shape's.
pub fn lines_of(body: &str) -> Vec<TrackLine> {
    body.split('\n').filter_map(parse_track_line).collect()
}

pub fn is_track_line(text: &str) -> bool {
    let line = lanka_prefix(text).is_some_and(|after| {
        let id_len = after.find(|c: char| space(c) || c == ':').unwrap_or(after.len());
        id_len > 0 && skip_space(&after[id_len..]).strip_prefix(':').is_some_and(|r| !breaks(r))
    });
    line || arrow_match(text).is_some()
}

// --- Diagrams in a note ---

fn fence_of(line: &str) -> Option<&'static str> {
    let t = skip_space(line);
    if t.starts_with("```") {
        Some("```")
    } else if t.starts_with("~~~") {
        Some("~~~")
    } else {
        None
    }
}

/// `findShorthandBlocks`' spans (first and last line).
pub fn shorthand_blocks(lines: &[&str]) -> Vec<(usize, usize)> {
    let mut out = vec![];
    let mut in_fence = false;
    let mut i = 0;
    while i < lines.len() {
        let line = lines[i];
        if fence_of(line).is_some() {
            in_fence = !in_fence;
            i += 1;
            continue;
        }
        if in_fence || !js_trim(line).starts_with('{') {
            i += 1;
            continue;
        }
        let close = (i..lines.len())
            .take_while(|&j| j == i || fence_of(lines[j]).is_none())
            .find(|&j| js_trim(lines[j]).ends_with('}'));
        if let Some(j) = close {
            let joined = lines[i..=j].join("\n");
            let joined = js_trim(&joined);
            if joined[1..joined.len() - 1].contains("->") {
                out.push((i, j));
                i = j;
            }
        }
        i += 1;
    }
    out
}

fn mermaid_open(line: &str) -> bool {
    let Some(f) = fence_of(line) else { return false };
    let rest = &skip_space(line)[f.len()..];
    let rest = skip_space(rest);
    rest.get(..7).is_some_and(|m| m.eq_ignore_ascii_case("mermaid")) && skip_space(&rest[7..]).is_empty()
}

/// `findDiagramBlocks`' Mermaid fences: first and last line (the closing fence, or the page's line count).
pub fn mermaid_blocks(lines: &[&str]) -> Vec<(usize, usize)> {
    diagram_blocks(lines).into_iter().filter(|b| b.0).map(|b| (b.1, b.2)).collect()
}

/// `findDiagramBlocks`: Mermaid fences (true) and shorthand blocks (false), in order, with their first and last line.
pub fn diagram_blocks(lines: &[&str]) -> Vec<(bool, usize, usize)> {
    let short = shorthand_blocks(lines);
    let mut out = vec![];
    let mut s = 0;
    let mut i = 0;
    while i < lines.len() {
        if let Some(&(start, end)) = short.get(s)
            && start == i
        {
            out.push((false, start, end));
            i = end + 1;
            s += 1;
            continue;
        }
        let Some(fence) = fence_of(lines[i]) else {
            i += 1;
            continue;
        };
        let mut j = i + 1;
        while j < lines.len() && !(js_trim(lines[j]).starts_with(fence) && js_trim(lines[j]).replace(['`', '~'], "").is_empty()) {
            j += 1;
        }
        if mermaid_open(lines[i]) {
            out.push((true, i, j));
        }
        i = j + 1;
    }
    out
}

fn fresh_state(s: Option<String>) -> Option<String> {
    s.map(|s| if s == "in-progress" || s == "done" { "planned".into() } else { s })
}

/// `freshDiagram`: each line re-printed with no owner, dates, marks or canvas, work back to planned.
fn fresh_diagram(body: &str) -> String {
    if !body.split('\n').any(is_track_line) {
        return body.to_string();
    }
    let fresh = |text: &str| -> Option<String> {
        let indent = indent_of(text);
        if let Some(mut a) = parse_arrow_line(text) {
            a.mark = None;
            a.other.retain(|p| !starts_word(p, "mark"));
            return arrow_line_text(&a, indent);
        }
        let Some(mut l) = parse_track_line(text) else { return Some(text.to_string()) };
        l.state = fresh_state(l.state.take());
        l.owner = None;
        l.start = None;
        l.due = None;
        l.other.retain(|p| !starts_word(p, "canvas") && !starts_word(p, "mark"));
        l.canvas = None;
        l.mark = None;
        track_line_text(&l, indent)
    };
    body.split('\n').filter_map(fresh).collect::<Vec<_>>().join("\n")
}

/// `^<kw>(\s|$)`, any case.
pub(crate) fn starts_word(p: &str, kw: &str) -> bool {
    p.get(..kw.len()).is_some_and(|h| h.eq_ignore_ascii_case(kw)) && p[kw.len()..].chars().next().is_none_or(space)
}

/// `freshBody`: a note's Markdown as a copy has it, each Mermaid diagram's tracking reset.
pub fn fresh_body(body: &str) -> String {
    if !body.contains("%%") {
        return body.to_string();
    }
    each_diagram(body, &fresh_diagram)
}

/// `withoutCanvases`: a note's Markdown with no shape holding a canvas and its tracking kept: an imported zip names canvases
/// it didn't bring. `kept`: old id → new for canvases that came along.
pub fn without_canvases(body: &str, kept: Option<&std::collections::HashMap<String, String>>) -> String {
    if !body.contains("%%") {
        return body.to_string();
    }
    let clear = |text: &str| -> Option<String> {
        let Some(mut line) = parse_track_line(text).filter(|l| l.canvas.is_some()) else {
            return Some(text.to_string());
        };
        line.other.retain(|p| !starts_word(p, "canvas"));
        line.canvas = line.canvas.take().and_then(|c| kept.and_then(|k| k.get(&c).cloned()));
        track_line_text(&line, indent_of(text))
    };
    each_diagram(body, &|diagram| diagram.split('\n').filter_map(clear).collect::<Vec<_>>().join("\n"))
}

/// `eachDiagram`: a note's Markdown with `change` run over each Mermaid diagram; the same text when none changes.
fn each_diagram(body: &str, change: &dyn Fn(&str) -> String) -> String {
    let mut changed = false;
    let pages: Vec<String> = format::split_pages(body)
        .into_iter()
        .map(|page| {
            let mut lines: Vec<String> = page.split('\n').map(str::to_string).collect();
            let blocks = mermaid_blocks(&page.split('\n').collect::<Vec<_>>());
            for (start, end) in blocks.into_iter().rev() {
                let was = lines[start + 1..end].join("\n");
                let next = change(&was);
                if next == was {
                    continue;
                }
                lines.splice(start + 1..end, next.split('\n').map(str::to_string));
                changed = true;
            }
            lines.join("\n")
        })
        .collect();
    if changed { format::join_pages(&pages) } else { body.to_string() }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lines_read_and_print_as_core_does() {
        let l = parse_track_line("  %% lanka A: in-progress, owner @[Ann, B](user:u1), file `src/a,b.ts`, label  ui , odd").expect("a line");
        assert_eq!(l.owner.as_deref(), Some("@[Ann, B](user:u1)"));
        assert_eq!(l.files, vec!["src/a,b.ts"]);
        assert_eq!(
            track_line_text(&l, "  ").as_deref(),
            Some("  %% lanka A: in-progress, owner @[Ann, B](user:u1), label ui, file `src/a,b.ts`, odd")
        );
        let a = parse_arrow_line("%% lanka arrow A -> B |ok  go| #2: type call, mark pink").expect("an arrow");
        assert_eq!(
            arrow_line_text(&a, "").as_deref(),
            Some("%% lanka arrow A -> B |ok go| #2: type call, mark pink")
        );
        assert!(parse_track_line("%% lanka arrow A -> B: mark blue").is_none());
    }

    #[test]
    fn a_copy_starts_clean() {
        let body = "x\n```mermaid\nflowchart LR\n  A --> B\n  %% lanka A: done, owner Bea, due 2026-01-02, estimate 1.5\n  %% lanka B: owner Bea\n  %% lanka arrow A -> B: mark blue\n```";
        assert_eq!(
            fresh_body(body),
            "x\n```mermaid\nflowchart LR\n  A --> B\n  %% lanka A: planned, estimate 1.5\n```"
        );
        assert_eq!(fresh_body("no %% diagram"), "no %% diagram");
    }

    #[test]
    fn a_copy_takes_an_arrow_mark_off_but_keeps_its_type_and_parts_lanka_does_not_know() {
        let chain = "flowchart LR\n  A[One] --> B[Two]\n  B --> C[Three]\n  B --> D[Four]";
        let f = |extra: &str| format!("```mermaid\n{chain}{extra}\n```");
        assert_eq!(fresh_body(&f("\n  %% lanka arrow B -> C: mark pink")), f(""));
        assert_eq!(
            fresh_body(&f("\n  %% lanka arrow B -> C: type event, mark blue")),
            f("\n  %% lanka arrow B -> C: type event")
        );
        assert_eq!(
            fresh_body(&f("\n  %% lanka arrow B -> C: mark pink\n  %% lanka arrow A -> B: later")),
            f("\n  %% lanka arrow A -> B: later")
        );
    }

    fn fence(lines: &[&str]) -> String {
        format!("```mermaid\n{}\n```", lines.join("\n"))
    }

    #[test]
    fn a_copy_resets_shape_lines_in_place_and_keeps_the_rest_of_the_note() {
        let body = [
            "Intro",
            &fence(&[
                "flowchart LR",
                "  A --> B",
                "  %% lanka A: done, owner @[Bea](user:u1), due 2026-01-01, https://example.com/1",
                "  %% lanka B: in-progress, start 2026-01-01, contract Pay API",
                "  %% lanka C: owner Bea",
            ]),
            "Outro",
        ]
        .join("\n");
        let want = [
            "Intro",
            &fence(&[
                "flowchart LR",
                "  A --> B",
                "  %% lanka A: planned, https://example.com/1",
                "  %% lanka B: planned, contract Pay API",
            ]),
            "Outro",
        ]
        .join("\n");
        assert_eq!(fresh_body(&body), want);
        let flow = fence(&["flowchart LR", "  A[Build] --> B", "  %% lanka A: done, owner Bea, due 2026-01-04"]);
        assert_eq!(
            fresh_body(&format!("{flow}\n<!-- page -->\nPage two")),
            format!(
                "{}\n<!-- page -->\nPage two",
                fence(&["flowchart LR", "  A[Build] --> B", "  %% lanka A: planned"])
            )
        );
        let plain = "No diagrams %% here\r\n<!--page-->\nstill";
        assert_eq!(fresh_body(plain), plain);
    }

    #[test]
    fn an_imported_note_lets_go_of_the_canvases_its_shapes_held_and_keeps_the_rest_of_their_lines() {
        let body = fence(&[
            "flowchart LR",
            "  a[Pay] --> b[Ship]",
            "  %% lanka a: planned, owner Bea, canvas ABC-123",
            "  %% lanka b: canvas DEF-456",
        ]);
        let out = without_canvases(&format!("Words about canvas ABC-123\n\n{body}"), None);
        assert!(!out.lines().any(|l| l.contains("%% lanka") && l.contains("canvas")));
        assert!(out.contains("Words about canvas ABC-123") && out.contains("%% lanka a: planned, owner Bea") && out.contains("a[Pay] --> b[Ship]"));
        let kept: std::collections::HashMap<String, String> = [("ABC-123".to_string(), "NEW-1".to_string())].into();
        let out = without_canvases(&body, Some(&kept));
        assert!(out.contains("%% lanka a: planned, owner Bea, canvas NEW-1") && !out.contains("ABC-123") && !out.contains("canvas DEF-456"));
        let plain = fence(&["flowchart LR", "  a[Pay]", "  %% lanka a: done, owner Bea, due 2026-01-01"]);
        assert_eq!(without_canvases(&plain, None), plain);
        assert_eq!(without_canvases("No diagrams, and %% in the words", None), "No diagrams, and %% in the words");
    }
}
