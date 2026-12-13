//! What changed (`tracking/changes.ts`, core `tracking/changes.ts`): a note's change and its flags, the words for a
//! change, flagged edits in the change log, a canvas's changes since a time (the person's seen mark in their own doc), and
//! the badges. The morning check, the digest and the `changed` notices wait for the notifications area.

use crate::native::Engine;
use crate::native::canvas::diagram;
use crate::native::canvas::format::{self, js_date_ms};
use crate::native::canvas::history::{diff_lines, display_title};
use crate::native::canvas::track_lines;
use crate::native::text::js_stringify;
use rusqlite::params;
use serde_json::{Map, Value, json};
use std::collections::{HashMap, HashSet};
use yrs::{Array as _, Map as _, Out, Transact};

const DAY_MS: i64 = 86_400_000;
const KEEP_DAYS: i64 = 90;
const FIRST_DAYS: i64 = 7;
const MAX_CHANGES: usize = 500;
const MORNING: [&str; 6] = ["late", "stale", "unassigned", "votes", "drift", "pr"];
pub const FLAGS: [&str; 3] = ["architecture", "scope", "dates"];

fn plural(n: usize, w: &str) -> String {
    format!("{n} {w}{}", if n == 1 { "" } else { "s" })
}

// --- Words ---

fn state_label(s: &str) -> Option<&'static str> {
    Some(match s {
        "not-planned" => "Proposal",
        "planned" => "Planned",
        "in-progress" => "In progress",
        "done" => "Done",
        _ => return None,
    })
}

fn priority_label(s: &str) -> Option<&'static str> {
    Some(match s {
        "very-high" => "Very high",
        "high" => "High",
        "medium" => "Medium",
        "low" => "Low",
        "very-low" => "Very low",
        _ => return None,
    })
}

fn drift_label(rule: &str) -> Option<&'static str> {
    Some(match rule {
        "merged" => "Merged, not done",
        "spec-moved" => "Code may differ",
        "closed" => "Closed unmerged",
        "ci" => "CI failing",
        "issue-closed" => "Issue closed, not done",
        "file-changed" => "File changed after done",
        _ => return None,
    })
}

/// `trackChangeText`.
pub fn track_change_text(kind: &str, from: Option<&str>, to: Option<&str>) -> String {
    let name = |v: Option<&str>| -> String {
        match v.filter(|v| !v.is_empty()) {
            None => "none".into(),
            Some(v) => match kind {
                "state" => state_label(v).map_or(v.to_string(), str::to_string),
                "priority" => priority_label(v).map_or(v.to_string(), str::to_string),
                "owner" => super::track::owner_of(Some(v)).map_or(v.to_string(), |o| o.1),
                _ => v.to_string(),
            },
        }
    };
    let split = |v: Option<&str>, sep: &str| -> Vec<String> {
        v.filter(|v| !v.is_empty())
            .map(|v| v.split(sep).map(str::to_string).collect())
            .unwrap_or_default()
    };
    match kind {
        "state" => format!("{} → {}", name(from), name(to)),
        "due" | "start" | "owner" | "priority" | "estimate" | "parent" => format!("{kind} {} → {}", name(from), name(to)),
        "labels" => {
            let (a, b) = (split(from, ", "), split(to, ", "));
            let mut parts: Vec<String> = b.iter().filter(|l| !a.contains(l)).map(|l| format!("+{l}")).collect();
            parts.extend(a.iter().filter(|l| !b.contains(l)).map(|l| format!("−{l}")));
            format!(
                "labels {}",
                if parts.is_empty() {
                    to.unwrap_or("none").to_string()
                } else {
                    parts.join(" ")
                }
            )
        }
        "milestone" => {
            let (a, b) = (split(from, ", "), split(to, ", "));
            let low = |l: &[String]| l.iter().map(|x| x.to_lowercase()).collect::<Vec<_>>();
            let added: Vec<&String> = b.iter().filter(|m| !low(&a).contains(&m.to_lowercase())).collect();
            let gone: Vec<&String> = a.iter().filter(|m| !low(&b).contains(&m.to_lowercase())).collect();
            match (added.len(), gone.len()) {
                (1, 1) => format!("milestone {} → {}", gone[0], added[0]),
                (1, 0) => format!("milestone none → {}", added[0]),
                (0, 1) => format!("milestone {} → none", gone[0]),
                _ => {
                    let mut p: Vec<String> = added.iter().map(|m| format!("+{m}")).collect();
                    p.extend(gone.iter().map(|m| format!("−{m}")));
                    format!("milestones {}", p.join(" "))
                }
            }
        }
        "blocker" => match to {
            Some(t) => format!("blocked by {t}"),
            None => format!("no longer blocked by {}", from.unwrap_or("an item")),
        },
        "files" => {
            let (a, b) = (split(from, "\n"), split(to, "\n"));
            let mut parts: Vec<String> = b.iter().filter(|f| !a.contains(f)).map(|f| format!("+{f}")).collect();
            parts.extend(a.iter().filter(|f| !b.contains(f)).map(|f| format!("−{f}")));
            format!("files {}", if parts.is_empty() { "reordered".into() } else { parts.join(" ") })
        }
        "late" => format!("late: due {}", to.unwrap_or("")),
        "stale" => "in progress, no change in 14 days".into(),
        "unassigned" => format!("no owner, due {}", to.unwrap_or("")),
        "votes" => format!("{} votes", to.unwrap_or("5")),
        "drift" | "pr" => {
            let t = to.unwrap_or("");
            if let Some(r) = t.strip_prefix("file-changed:") {
                return format!("File changed after done: {r}");
            }
            let mut it = t.split(':');
            let rule = it.next().unwrap_or("");
            let pr = it.next().filter(|p| !p.is_empty());
            let label = drift_label(rule).map_or(rule.to_string(), str::to_string);
            match pr {
                Some(p) if rule == "issue-closed" => format!("{label} (issue #{p})"),
                Some(p) => format!("{label} (PR #{p})"),
                None => label,
            }
        }
        _ => kind.to_string(),
    }
}

/// `changeWords`: a change log row in a few words.
pub fn change_words(kind: &str, d: &Value) -> String {
    let s = |k: &str| d.get(k).and_then(Value::as_str);
    let text = match kind {
        "added" => "became a tracked item".to_string(),
        "removed" => "no longer tracked".to_string(),
        "edited" => format!("edited{}", s("summary").filter(|x| !x.is_empty()).map_or(String::new(), |x| format!(" · {x}"))),
        _ => track_change_text(kind, s("from"), s("to")),
    };
    let mut c = text.chars();
    c.next().map_or(String::new(), |f| f.to_uppercase().collect::<String>() + c.as_str())
}

/// `trackChangeFlags`.
pub fn track_change_flags(kind: &str, from: Option<&str>, to: Option<&str>) -> Vec<&'static str> {
    let plan = |v: Option<&str>| matches!(v, Some("planned" | "in-progress"));
    match kind {
        "added" | "removed" | "milestone" => vec!["scope"],
        "state" if plan(from) != plan(to) => vec!["scope"],
        "due" | "start" => vec!["dates"],
        _ => vec![],
    }
}

// --- A note's change ---

/// `withoutMarks`: the highlighter's parts off `%% lanka` lines.
pub fn without_marks(text: &str) -> String {
    text.split('\n')
        .filter_map(|t| {
            if !t.contains("%%") {
                return Some(t.to_string());
            }
            let indent = &t[..t.len() - t.trim_start().len()];
            if let Some(mut a) = track_lines::parse_arrow_line(t) {
                a.mark = None;
                a.other.retain(|p| !starts_word(p, "mark"));
                return track_lines::arrow_line_text(&a, indent);
            }
            match track_lines::parse_track_line(t) {
                Some(mut l) => {
                    l.mark = None;
                    l.other.retain(|p| !starts_word(p, "mark"));
                    track_lines::track_line_text(&l, indent)
                }
                None => Some(t.to_string()),
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}

fn starts_word(p: &str, w: &str) -> bool {
    p.len() >= w.len() && p[..w.len()].eq_ignore_ascii_case(w) && p[w.len()..].chars().next().is_none_or(char::is_whitespace)
}

/// Each diagram of a note (shapes, arrows), counted across pages.
fn diagrams_of(text: &str) -> Vec<(Vec<String>, Vec<String>)> {
    let mut out = vec![];
    for page in format::split_pages(text) {
        let lines: Vec<&str> = page.split('\n').collect();
        for (mermaid, start, end) in track_lines::diagram_blocks(&lines) {
            let body = lines[(start + 1).min(end).min(lines.len())..end.min(lines.len())].join("\n");
            let s = if mermaid { diagram::structure(&track_lines::code_of(&body)) } else { None };
            out.push(match s {
                Some((nodes, groups, edges)) => (
                    nodes.into_iter().chain(groups.into_iter().map(|g| format!("group:{g}"))).collect(),
                    edges.into_iter().map(|(a, b)| format!("{a}->{b}")).collect(),
                ),
                None => (vec![], vec![]),
            });
        }
    }
    out
}

/// How many of each key `a` has beyond `b`.
fn beyond(a: &[String], b: &[String]) -> usize {
    let mut left: HashMap<&str, usize> = HashMap::new();
    for k in b {
        *left.entry(k).or_default() += 1;
    }
    let mut n = 0;
    for k in a {
        match left.get_mut(k.as_str()) {
            Some(c) if *c > 0 => *c -= 1,
            _ => n += 1,
        }
    }
    n
}

// `datesIn`: the dates and date-like phrases in a text (core's `DATES`).

fn wc(c: Option<&char>) -> bool {
    c.is_some_and(|c| c.is_ascii_alphanumeric() || *c == '_')
}

fn boundary(c: &[char], e: usize) -> bool {
    wc(e.checked_sub(1).and_then(|k| c.get(k))) != wc(c.get(e))
}

fn digits(c: &[char], i: usize, min: usize, max: usize) -> Vec<usize> {
    let n = c[i.min(c.len())..].iter().take(max).take_while(|x| x.is_ascii_digit()).count();
    (min..=n).rev().map(|k| i + k).collect()
}

fn spaces(c: &[char], i: usize) -> usize {
    i + c[i.min(c.len())..].iter().take_while(|x| x.is_whitespace()).count()
}

fn month_ends(c: &[char], i: usize) -> Vec<usize> {
    const NAMES: [&str; 24] = [
        "january",
        "jan",
        "february",
        "feb",
        "march",
        "mar",
        "april",
        "apr",
        "may",
        "june",
        "jun",
        "july",
        "jul",
        "august",
        "aug",
        "september",
        "sept",
        "sep",
        "october",
        "oct",
        "november",
        "nov",
        "december",
        "dec",
    ];
    let mut out = vec![];
    for name in NAMES {
        let n = name.len();
        if i + n > c.len() || !c[i..i + n].iter().zip(name.chars()).all(|(a, b)| a.to_ascii_lowercase() == b) {
            continue;
        }
        for e in [i + n + 1, i + n] {
            if (e == i + n + 1 && c.get(i + n) != Some(&'.')) || out.contains(&e) {
                continue;
            }
            if !c.get(e).is_some_and(|x| x.is_ascii_alphabetic()) {
                out.push(e);
            }
        }
    }
    out
}

fn year_after(c: &[char], e: usize, comma: bool) -> Vec<usize> {
    let mut out = vec![];
    let starts = if comma && c.get(e) == Some(&',') { vec![e + 1, e] } else { vec![e] };
    for s in starts {
        let sp = spaces(c, s);
        if sp > s && sp + 4 <= c.len() && c[sp..sp + 4].iter().all(char::is_ascii_digit) {
            out.push(sp + 4);
        }
    }
    out.push(e);
    out
}

fn date_at(c: &[char], i: usize) -> Option<usize> {
    let ok = |e: usize| boundary(c, e).then_some(e);
    // 2026-11-20
    if i + 10 <= c.len()
        && digits(c, i, 4, 4).first() == Some(&(i + 4))
        && c[i + 4] == '-'
        && !digits(c, i + 5, 2, 2).is_empty()
        && c[i + 7] == '-'
        && !digits(c, i + 8, 2, 2).is_empty()
        && let Some(e) = ok(i + 10)
    {
        return Some(e);
    }
    // 20 Nov 2026
    for d in digits(c, i, 1, 2) {
        let dots = if c.get(d) == Some(&'.') { vec![d + 1, d] } else { vec![d] };
        for p in dots {
            let s = spaces(c, p);
            if s == p {
                continue;
            }
            for m in month_ends(c, s) {
                for y in year_after(c, m, false) {
                    if let Some(e) = ok(y) {
                        return Some(e);
                    }
                }
            }
        }
    }
    // Nov 20th, 2026
    for m in month_ends(c, i) {
        let s = spaces(c, m);
        if s == m {
            continue;
        }
        for d in digits(c, s, 1, 2) {
            let suffix = c.get(d..d + 2).map(|x| x.iter().collect::<String>().to_lowercase());
            let ends = if suffix.as_deref().is_some_and(|x| ["st", "nd", "rd", "th"].contains(&x)) {
                vec![d + 2, d]
            } else {
                vec![d]
            };
            for o in ends {
                for y in year_after(c, o, true) {
                    if let Some(e) = ok(y) {
                        return Some(e);
                    }
                }
            }
        }
    }
    // Q3 2026
    if c.get(i).is_some_and(|x| x.eq_ignore_ascii_case(&'q')) && c.get(i + 1).is_some_and(|x| ('1'..='4').contains(x)) {
        for y in year_after(c, i + 2, false) {
            if let Some(e) = ok(y) {
                return Some(e);
            }
        }
    }
    // week 12
    let lower: String = c[i..(i + 4).min(c.len())].iter().collect::<String>().to_lowercase();
    let w = if lower.starts_with("week") {
        Some(i + 4)
    } else if lower.starts_with("wk") {
        Some(i + 2)
    } else {
        None
    };
    if let Some(w) = w {
        for d in digits(c, spaces(c, w), 1, 2) {
            if let Some(e) = ok(d) {
                return Some(e);
            }
        }
    }
    // 20.11.2026
    for a in digits(c, i, 1, 2) {
        if c.get(a) != Some(&'.') {
            continue;
        }
        for b in digits(c, a + 1, 1, 2) {
            if c.get(b) == Some(&'.')
                && let Some(y) = digits(c, b + 1, 4, 4).first()
                && let Some(e) = ok(*y)
            {
                return Some(e);
            }
        }
    }
    None
}

/// `datesIn`.
pub fn dates_in(text: &str) -> Vec<String> {
    let c: Vec<char> = text.chars().collect();
    let mut out = vec![];
    let mut i = 0;
    while i < c.len() {
        if boundary(&c, i)
            && wc(c.get(i))
            && let Some(e) = date_at(&c, i)
        {
            let s: String = c[i..e].iter().collect::<String>().to_lowercase();
            out.push(s.split_whitespace().collect::<Vec<_>>().join(" "));
            i = e.max(i + 1);
            continue;
        }
        i += 1;
    }
    out
}

/// `noteChange`: lines added and removed, the flags, the summary.
pub fn note_change(before: &str, after: &str) -> (Vec<&'static str>, usize, usize, String) {
    let (b, a) = (without_marks(before), without_marks(after));
    let split = |t: &str| -> Vec<String> { if t.is_empty() { vec![] } else { t.split('\n').map(str::to_string).collect() } };
    let (x, y) = (split(&b), split(&a));
    let xr: Vec<&str> = x.iter().map(String::as_str).collect();
    let yr: Vec<&str> = y.iter().map(String::as_str).collect();
    let ops = diff_lines(&xr, &yr);
    let added = ops.iter().filter(|o| o.0 == '+').count();
    let removed = ops.iter().filter(|o| o.0 == '-').count();
    let mut flags: HashSet<&str> = HashSet::new();
    let mut parts: Vec<String> = vec![];
    let (da, db) = (diagrams_of(before), diagrams_of(after));
    let (mut si, mut so, mut ai, mut ao) = (0, 0, 0, 0);
    let empty = (vec![], vec![]);
    for k in 0..da.len().max(db.len()) {
        let (p, q) = (da.get(k).unwrap_or(&empty), db.get(k).unwrap_or(&empty));
        si += beyond(&q.0, &p.0);
        so += beyond(&p.0, &q.0);
        ai += beyond(&q.1, &p.1);
        ao += beyond(&p.1, &q.1);
    }
    if da.len() != db.len() {
        parts.push(if db.len() > da.len() {
            format!("+{}", plural(db.len() - da.len(), "diagram"))
        } else {
            format!("−{}", plural(da.len() - db.len(), "diagram"))
        });
    }
    for (n, w, sign) in [(si, "shape", "+"), (so, "shape", "−"), (ai, "arrow", "+"), (ao, "arrow", "−")] {
        if n > 0 {
            parts.push(format!("{sign}{}", plural(n, w)));
        }
    }
    if !parts.is_empty() {
        flags.insert("architecture");
    }
    let (dates_a, dates_b) = (dates_in(after), dates_in(before));
    if beyond(&dates_a, &dates_b) + beyond(&dates_b, &dates_a) > 0 {
        flags.insert("dates");
    }
    let lines = if added > 0 || removed > 0 {
        format!("+{added} −{removed} lines")
    } else {
        String::new()
    };
    let summary = [parts.join(", "), lines].into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join(" · ");
    (FLAGS.iter().copied().filter(|f| flags.contains(f)).collect(), added, removed, summary)
}

/// `parseSince`: an ISO time or date, at most 90 days back; None when missing, Err when bad.
pub fn parse_since(v: Option<&str>, now: i64) -> Result<Option<String>, &'static str> {
    let Some(v) = v.filter(|v| !v.is_empty()) else { return Ok(None) };
    let t = js_date_ms(v).ok_or("since is an ISO date or time")?;
    Ok(Some(iso_ms(now.min(t.max(now - KEEP_DAYS * DAY_MS)))))
}

fn iso_ms(ms: i64) -> String {
    crate::native::db::iso(std::time::UNIX_EPOCH + std::time::Duration::from_millis(ms.max(0) as u64))
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

// --- The change log and a canvas's changes ---

struct EventRow {
    node: String,
    key: String,
    kind: String,
    data: Value,
    by_id: Option<String>,
    by_name: String,
    at: String,
}

impl Engine {
    /// `versioned`: a new version of a note with a flagged change goes into the change log.
    pub fn track_versioned(
        db: &rusqlite::Connection,
        canvas: &str,
        node: &str,
        before: Option<(&str, &str)>,
        title: &str,
        text: &str,
        by: (Option<&str>, &str),
    ) {
        let Some((_, before_text)) = before else { return };
        let (flags, _, _, summary) = note_change(before_text, text);
        if flags.is_empty() {
            return;
        }
        let label = display_title(title, text);
        let label = if label.is_empty() { "Untitled".to_string() } else { label };
        let data = json!({ "label": label, "flags": flags, "summary": summary });
        let _ = db.execute(
            "INSERT INTO change_event (canvas_id, node_id, item_key, kind, data, by_id, by_name, at) VALUES (?1, ?2, '', 'edited', ?3, ?4, ?5, ?6)",
            params![canvas, node, js_stringify(&data), by.0, by.1, crate::native::db::iso_now()],
        );
        Engine::versioned_notice(
            db,
            canvas,
            node,
            &label,
            &flags,
            &summary,
            (by.0, if by.1.is_empty() { "Someone" } else { by.1 }),
        );
    }

    /// The person's own doc.
    pub(super) fn me_doc(&self) -> crate::native::docs::Shared {
        self.docs.load(&format!("me:{}", self.person_id())).0
    }

    pub(super) fn seen_at(&self, canvas: &str) -> Option<String> {
        let d = self.me_doc();
        let live = d.lock().expect("doc");
        let map = live.doc.get_or_insert_map("seen");
        let txn = live.doc.transact();
        match map.get(&txn, canvas) {
            Some(Out::Any(yrs::Any::String(s))) => Some(s.to_string()),
            _ => None,
        }
    }

    /// `markSeen`: never backwards, never past now. The mark.
    fn mark_seen(&self, canvas: &str, now: i64) -> String {
        let next = iso_ms(now);
        if let Some(was) = self.seen_at(canvas)
            && was >= next
        {
            return was;
        }
        let d = self.me_doc();
        let mut live = d.lock().expect("doc");
        {
            let map = live.doc.get_or_insert_map("seen");
            let mut txn = live.doc.transact_mut();
            map.insert(&mut txn, canvas, next.as_str());
        }
        live.changed();
        next
    }

    pub(super) fn title_of(&self, canvas: &str) -> String {
        self.db
            .lock()
            .expect("db")
            .query_row("SELECT title FROM track_canvas WHERE canvas_id = ?1", [canvas], |r| r.get(0))
            .unwrap_or_default()
    }

    /// Comments by others on a canvas since a time (the project doc's threads).
    fn comments_since(&self, canvas: &str, since: &str, exclude: &str) -> usize {
        let Some(d) = self.project_doc(&self.placement(canvas)) else { return 0 };
        let live = d.lock().expect("doc");
        let map = live.doc.get_or_insert_map("comments");
        let txn = live.doc.transact();
        let mut n = 0;
        for (_, v) in map.iter(&txn) {
            let Out::YMap(t) = v else { continue };
            let s = |k: &str| match t.get(&txn, k) {
                Some(Out::Any(yrs::Any::String(x))) => Some(x.to_string()),
                _ => None,
            };
            if s("canvasId").as_deref() != Some(canvas) || s("nodeId").is_none() {
                continue;
            }
            let Some(Out::YArray(list)) = t.get(&txn, "comments") else { continue };
            let mut ids = HashSet::new();
            for c in list.iter(&txn) {
                let Out::Any(a) = c else { continue };
                let c = crate::native::canvas::doc::value_of(&a);
                let (Some(id), Some(by), Some(at), Some(_)) = (c["id"].as_str(), c["by"].as_str(), c["at"].as_str(), c["text"].as_str()) else {
                    continue;
                };
                if id.is_empty() || by.is_empty() || at.is_empty() || !ids.insert(id.to_string()) {
                    continue;
                }
                if c["deleted"] != true && at > since && by != exclude {
                    n += 1;
                }
            }
        }
        n
    }

    /// `changesOf`: what changed on a canvas after `since`, newest first; what `exclude` did is left out.
    pub fn changes_of(&self, canvas: &str, since: &str, exclude: Option<&str>) -> (Vec<Value>, usize) {
        let not_me = |id: Option<&str>| exclude.is_none() || id != exclude;
        let mut out: Vec<Value> = vec![];
        let db = self.db.lock().expect("db");
        // Deleted notes: their edits don't show; someone else's deletion does
        let mut deleted: Vec<(String, String, String, Option<String>, String, Value)> = vec![];
        if let Ok(mut st) = db.prepare("SELECT node_id, at, by_id, by_name, block, text FROM deleted_node WHERE canvas_id = ?1 AND at > ?2 ORDER BY at") {
            let rows = st.query_map(params![canvas, since], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, Option<String>>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, String>(5)?,
                ))
            });
            for (node, at, by_id, by_name, block, text) in rows.into_iter().flatten().flatten() {
                let b: Value = serde_json::from_str(&block).unwrap_or(Value::Null);
                let title = b["text"]["title"].as_str().unwrap_or("");
                let mut label = display_title(title, &text);
                for f in ["fileName", "websiteTitle"] {
                    if label.is_empty() {
                        label = b["file"][f].as_str().unwrap_or("").to_string();
                    }
                }
                if label.is_empty() {
                    label = "Untitled".into();
                }
                let place = json!({ "x": b["x"], "y": b["y"], "w": b["w"], "h": b["h"] });
                match deleted.iter_mut().find(|d| d.0 == node) {
                    Some(d) => *d = (node, at, by_name, by_id, label, place),
                    None => deleted.push((node, at, by_name, by_id, label, place)),
                }
            }
        }
        // Notes: the newest version against the last one at or before `since`
        #[allow(clippy::type_complexity)]
        let versions: Vec<(String, i64, String, Option<String>, String, String, String, String)> = db
            .prepare(
                "SELECT node_id, seq, at, user_id, user_name, source, title, text FROM node_version WHERE canvas_id = ?1 AND at > ?2 ORDER BY node_id, seq",
            )
            .and_then(|mut st| {
                st.query_map(params![canvas, since], |r| {
                    Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?))
                })
                .map(|r| r.flatten().collect())
            })
            .unwrap_or_default();
        let mut by_node: Vec<(String, Vec<usize>)> = vec![];
        for (k, v) in versions.iter().enumerate() {
            match by_node.iter_mut().find(|(n, _)| *n == v.0) {
                Some(e) => e.1.push(k),
                None => by_node.push((v.0.clone(), vec![k])),
            }
        }
        let mut created: HashSet<String> = HashSet::new();
        for (node, rows) in &by_node {
            let real: Vec<usize> = rows.iter().copied().filter(|k| versions[*k].5 != "base").collect();
            let theirs: Vec<usize> = real.iter().copied().filter(|k| not_me(versions[*k].3.as_deref())).collect();
            if theirs.is_empty() {
                continue;
            }
            let before: Option<(String, String)> = db
                .query_row(
                    "SELECT title, text FROM node_version WHERE canvas_id = ?1 AND node_id = ?2 AND at <= ?3 ORDER BY seq DESC LIMIT 1",
                    params![canvas, node, since],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .ok();
            let mut base = before.or_else(|| (versions[rows[0]].5 == "base").then(|| (versions[rows[0]].6.clone(), versions[rows[0]].7.clone())));
            if base.is_none()
                && let Some(first) = real.iter().position(|k| not_me(versions[*k].3.as_deref()))
                && first > 0
            {
                let v = &versions[real[first - 1]];
                base = Some((v.6.clone(), v.7.clone()));
            }
            if base.is_none() {
                created.insert(node.clone());
            }
            if deleted.iter().any(|d| d.0 == *node) {
                continue;
            }
            let now = &versions[*rows.last().expect("a version")];
            if let Some((t, x)) = &base
                && *t == now.6
                && without_marks(x) == without_marks(&now.7)
            {
                continue;
            }
            let (nflags, added, removed, summary) = note_change(base.as_ref().map_or("", |b| b.1.as_str()), &now.7);
            let mut flags: HashSet<&str> = nflags.into_iter().collect();
            if base.is_none() {
                flags.insert("scope");
            }
            let renamed = base.as_ref().is_some_and(|b| b.0 != now.6);
            let summary = [if renamed { "renamed".to_string() } else { String::new() }, summary]
                .into_iter()
                .filter(|s| !s.is_empty())
                .collect::<Vec<_>>()
                .join(" · ");
            let mut names: Vec<String> = vec![];
            for k in &theirs {
                if !names.contains(&versions[*k].4) {
                    names.push(versions[*k].4.clone());
                }
            }
            let label = display_title(&now.6, &now.7);
            let entry = json!({
                "nodeId": node, "key": "", "kind": if base.is_some() { "edited" } else { "new" },
                "label": if label.is_empty() { "Untitled".to_string() } else { label },
                "flags": FLAGS.iter().filter(|f| flags.contains(*f)).collect::<Vec<_>>(),
                "summary": summary, "by": names, "at": versions[*theirs.last().expect("one")].2, "added": added, "removed": removed,
            });
            out.push(entry);
        }
        for (node, at, by_name, by_id, label, place) in &deleted {
            if created.contains(node) || !not_me(by_id.as_deref()) {
                continue;
            }
            out.push(json!({ "nodeId": node, "key": "", "kind": "deleted", "label": label, "flags": ["scope"], "summary": "", "by": [by_name], "at": at, "place": place }));
        }
        // Tracked items: the net change per item and kind; the morning check's signals as they are
        let events: Vec<EventRow> = db
            .prepare(
                "SELECT node_id, item_key, kind, data, by_id, by_name, at FROM change_event WHERE canvas_id = ?1 AND at > ?2 AND kind <> 'edited' ORDER BY id",
            )
            .and_then(|mut st| {
                st.query_map(params![canvas, since], |r| {
                    Ok(EventRow {
                        node: r.get(0)?,
                        key: r.get(1)?,
                        kind: r.get(2)?,
                        data: serde_json::from_str(&r.get::<_, String>(3)?).unwrap_or(Value::Null),
                        by_id: r.get(4)?,
                        by_name: r.get(5)?,
                        at: r.get(6)?,
                    })
                })
                .map(|r| r.flatten().collect())
            })
            .unwrap_or_default();
        drop(db);
        let mut groups: Vec<(String, Vec<&EventRow>)> = vec![];
        for e in &events {
            if !not_me(e.by_id.as_deref()) {
                continue;
            }
            let to = if e.kind == "drift" || e.kind == "pr" {
                e.data["to"].as_str().unwrap_or("")
            } else {
                ""
            };
            let rule = if to.is_empty() {
                String::new()
            } else if let Some(rest) = to.strip_prefix("file-changed:") {
                let r = match rest.rfind(" @") {
                    Some(k) if rest[k + 2..].chars().all(|c| c.is_ascii_alphanumeric() || c == '_') && k + 2 < rest.len() => &rest[..k],
                    _ => rest,
                };
                format!(":file-changed:{r}")
            } else {
                format!(":{}", to.split(':').next().unwrap_or(""))
            };
            let kind = if e.kind == "added" || e.kind == "removed" {
                "presence"
            } else {
                e.kind.as_str()
            };
            let k = format!("{}/{}/{kind}{rule}", e.node, e.key);
            match groups.iter_mut().find(|(x, _)| *x == k) {
                Some(g) => g.1.push(e),
                None => groups.push((k, vec![e])),
            }
        }
        for (_, list) in &groups {
            let (first, last) = (list[0], list[list.len() - 1]);
            let kind = last.kind.as_str();
            let morning = MORNING.contains(&kind);
            if kind == "added" || kind == "removed" {
                if list.iter().any(|e| e.kind != kind) {
                    continue;
                }
            } else if !morning && first.data["from"].as_str().unwrap_or("") == last.data["to"].as_str().unwrap_or("") {
                continue;
            }
            let from = if morning { None } else { first.data["from"].as_str() };
            let to = last.data["to"].as_str();
            let mut by: Vec<&str> = vec![];
            for e in list {
                if !by.contains(&e.by_name.as_str()) {
                    by.push(&e.by_name);
                }
            }
            out.push(json!({
                "nodeId": last.node, "key": last.key, "kind": kind, "label": last.data["label"],
                "flags": if morning { vec![] } else { track_change_flags(kind, from, to) },
                "summary": track_change_text(kind, from, to), "by": by, "at": last.at,
            }));
        }
        out.sort_by(|a, b| b["at"].as_str().unwrap_or("").cmp(a["at"].as_str().unwrap_or("")));
        out.truncate(MAX_CHANGES);
        let comments = self.comments_since(canvas, since, exclude.unwrap_or(""));
        (out, comments)
    }

    /// `forPerson`: since `since`, else since their mark; a first visit has none and starts the mark.
    pub fn changes_for_person(&self, canvas: &str, since: Option<String>) -> Value {
        let now = now_ms();
        let title = self.title_of(canvas);
        let seen = self.seen_at(canvas);
        let as_of = iso_ms(now);
        let Some(from) = since.or_else(|| seen.clone()) else {
            return json!({ "canvasId": canvas, "canvasTitle": title, "seenAt": self.mark_seen(canvas, now), "changes": [], "comments": 0, "asOf": as_of });
        };
        let me = self.person_id();
        let (changes, comments) = self.changes_of(canvas, &from, Some(&me));
        let mut v = json!({ "canvasId": canvas, "canvasTitle": title, "since": from });
        if let Some(s) = seen {
            v["seenAt"] = json!(s);
        }
        v["changes"] = Value::Array(changes);
        v["comments"] = json!(comments);
        v["asOf"] = json!(as_of);
        v
    }

    /// Anything by someone else on a canvas since a time? A cheap look before the full count.
    fn touched(&self, canvas: &str, since: &str, me: &str) -> bool {
        let q = |sql: &str| self.db.lock().expect("db").query_row(sql, params![canvas, since, me], |_| Ok(())).is_ok();
        q("SELECT 1 FROM node_version WHERE canvas_id = ?1 AND at > ?2 AND source <> 'base' AND (user_id IS NULL OR user_id <> ?3) LIMIT 1")
            || q("SELECT 1 FROM change_event WHERE canvas_id = ?1 AND at > ?2 AND kind <> 'edited' AND (by_id IS NULL OR by_id <> ?3) LIMIT 1")
            || self.comments_since(canvas, since, me) > 0
            || q("SELECT 1 FROM deleted_node WHERE canvas_id = ?1 AND at > ?2 AND (by_id IS NULL OR by_id <> ?3) LIMIT 1")
    }

    /// When the person last opened a project's Tasks (a week back when never).
    fn features_seen(&self, project: &str, now: i64) -> String {
        let d = self.me_doc();
        let live = d.lock().expect("doc");
        let map = live.doc.get_or_insert_map("featuresSeen");
        let txn = live.doc.transact();
        match map.get(&txn, project) {
            Some(Out::Any(yrs::Any::String(s))) => s.to_string(),
            _ => iso_ms(now - FIRST_DAYS * DAY_MS),
        }
    }

    /// `badges`: per canvas, changes since the mark (-1: someone else's, never opened); per project, canvases with
    /// changes and the person's items others touched since they opened Tasks.
    pub fn badges(&self) -> Value {
        let now = now_ms();
        let me = self.person_id();
        let week = iso_ms(now - FIRST_DAYS * DAY_MS);
        let ids: Vec<String> = self
            .db
            .lock()
            .expect("db")
            .prepare("SELECT canvas_id FROM track_canvas")
            .and_then(|mut st| st.query_map([], |r| r.get(0)).map(|r| r.flatten().collect()))
            .unwrap_or_default();
        let mut projects: Map<String, Value> = Map::new();
        let mut canvases: Map<String, Value> = Map::new();
        for c in ids {
            let project = self.placement(&c);
            let p = projects.entry(project.clone()).or_insert_with(|| json!({ "changes": 0, "features": 0 }));
            let mark = self.seen_at(&c);
            let owner: Option<String> = self
                .db
                .lock()
                .expect("db")
                .query_row("SELECT user_id FROM canvas_owner WHERE canvas_id = ?1", [&c], |r| r.get(0))
                .ok();
            if mark.is_none() && owner.as_deref() != Some(me.as_str()) {
                canvases.insert(c.clone(), json!(-1));
                if self.touched(&c, &week, &me) {
                    p["changes"] = json!(p["changes"].as_i64().unwrap_or(0) + 1);
                }
                continue;
            }
            let from = mark.unwrap_or_else(|| week.clone());
            if !self.touched(&c, &from, &me) {
                continue;
            }
            let (changes, comments) = self.changes_of(&c, &from, Some(&me));
            let n = changes
                .iter()
                .map(|x| format!("{}/{}", x["nodeId"].as_str().unwrap_or(""), x["key"].as_str().unwrap_or("")))
                .collect::<HashSet<_>>()
                .len()
                + comments;
            if n == 0 {
                continue;
            }
            canvases.insert(c.clone(), json!(n));
            let p = projects.get_mut(&project).expect("a project");
            p["changes"] = json!(p["changes"].as_i64().unwrap_or(0) + 1);
        }
        let keys: Vec<String> = projects.keys().cloned().collect();
        for project in keys {
            let since = self.features_seen(&project, now);
            let rows: Vec<String> = self
                .db
                .lock()
                .expect("db")
                .prepare(
                    "SELECT DISTINCT e.canvas_id, e.node_id, e.item_key FROM change_event e
                     JOIN track_item t ON t.canvas_id = e.canvas_id AND t.node_id = e.node_id AND t.item_key = e.item_key
                     WHERE t.owner_id = ?1 AND e.at > ?2 AND (e.by_id IS NULL OR e.by_id <> ?3) AND e.kind IN ('added', 'owner', 'state', 'due')",
                )
                .and_then(|mut st| st.query_map(params![me, since, me], |r| r.get(0)).map(|r| r.flatten().collect()))
                .unwrap_or_default();
            let n = rows.iter().filter(|c| self.placement(c) == project).count();
            projects[&project]["features"] = json!(n);
        }
        json!({ "projects": projects, "canvases": canvases })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn words_and_flags() {
        assert_eq!(track_change_text("state", Some("planned"), Some("in-progress")), "Planned → In progress");
        assert_eq!(track_change_text("labels", Some("a, b"), Some("b, c")), "labels +c −a");
        assert_eq!(track_change_text("milestone", None, Some("Beta")), "milestone none → Beta");
        assert_eq!(change_words("added", &json!({})), "Became a tracked item");
        assert_eq!(track_change_flags("state", Some("not-planned"), Some("planned")), vec!["scope"]);
    }

    #[test]
    fn dates_are_found_as_written() {
        assert_eq!(
            dates_in("By 2099-03-04, or 3 March 2026, Nov 20th, Q3 2026, week 12, 20.11.2026; marks 26"),
            vec!["2099-03-04", "3 march 2026", "nov 20th", "q3 2026", "week 12", "20.11.2026"]
        );
    }

    fn fence(code: &str) -> String {
        format!("```mermaid\n{code}\n```")
    }

    #[test]
    fn a_notes_change_counts_lines_and_flags_a_diagram_whose_structure_changed() {
        let a = format!("# Flow\n{}", fence("flowchart LR\n  A --> B"));
        let b = format!("# Flow\n{}", fence("flowchart LR\n  A --> B\n  B --> C\n  %% lanka C: planned"));
        assert_eq!(
            note_change(&a, &b),
            (vec!["architecture"], 2, 0, "+1 shape, +1 arrow · +2 −0 lines".to_string())
        );
    }

    #[test]
    fn a_renamed_label_a_message_text_or_tracking_lines_are_no_architecture_change() {
        let flags = |a: &str, b: &str| note_change(&fence(a), &fence(b)).0;
        assert!(flags("flowchart LR\n  A[Old] --> B", "flowchart LR\n  A[New] --> B").is_empty());
        assert!(flags("sequenceDiagram\n  A->>B: hi", "sequenceDiagram\n  A->>B: hello").is_empty());
        assert!(flags("mindmap\n  root((Plan))\n    Old", "mindmap\n  root((Plan))\n    New").is_empty());
        assert!(flags("flowchart LR\n  A --> B", "flowchart LR\n  A --> B\n  %% lanka A: done").is_empty());
    }

    #[test]
    fn reconnected_arrows_and_new_diagrams_are_flagged_and_other_mermaid_types_are_text() {
        let summary = |a: &str, b: &str| note_change(a, b).3;
        assert_eq!(
            summary(&fence("flowchart LR\n  A --> B\n  A --> C"), &fence("flowchart LR\n  A --> B\n  B --> C")),
            "+1 arrow, −1 arrow · +1 −1 lines"
        );
        assert!(
            note_change(&fence("sequenceDiagram\n  A->>B: hi"), &fence("sequenceDiagram\n  A->>B: hi\n  B->>C: on"))
                .0
                .is_empty()
        );
        assert!(summary("Text", &format!("Text\n{}", fence("flowchart LR\n  A --> B"))).starts_with("+1 diagram, +2 shapes, +1 arrow"));
        assert!(summary("Text", "Text\n```mermaid\nflowchart LR\n  A --> B").starts_with("+1 diagram, +2 shapes, +1 arrow"));
    }

    #[test]
    fn dates_written_in_the_text_are_flagged_and_read_in_many_forms() {
        assert_eq!(note_change("Launch on 12 Nov", "Launch on 3 Dec").0, vec!["dates"]);
        assert!(note_change("Ship 2026-11-20", "Ship 2026-11-20, then more").0.is_empty());
        assert!(note_change("Version 1.2.3", "Version 1.2.4").0.is_empty());
        assert_eq!(
            dates_in("2026-11-20, 12 Nov, Nov 12th, November 12, 2026, Q3 2026, week 4, 20.11.2026, at 14:05, v1.2.3"),
            vec!["2026-11-20", "12 nov", "nov 12th", "november 12, 2026", "q3 2026", "week 4", "20.11.2026"]
        );
    }

    #[test]
    fn the_highlighter_on_an_arrow_is_no_change_to_a_note_but_its_type_is_content() {
        let chain = "flowchart LR\n  A[One] --> B[Two]\n  B --> C[Three]\n  B --> D[Four]";
        let pink = format!("{chain}\n  %% lanka arrow B -> C: mark pink");
        let blue = format!("{chain}\n  %% lanka arrow B -> C: mark blue");
        assert_eq!(without_marks(&fence(&pink)), fence(chain));
        assert_eq!(note_change(&fence(chain), &fence(&pink)), (vec![], 0, 0, String::new()));
        let n = note_change(&fence(&pink), &fence(&blue));
        assert_eq!((n.1, n.2), (0, 0));
        let n = note_change(&fence(chain), &format!("{}\nA new line", fence(&pink)));
        assert_eq!((n.0, n.1, n.2), (vec![], 1, 0));
        let typed = format!("{chain}\n  %% lanka arrow B -> C: type call");
        let typed_marked = format!("{chain}\n  %% lanka arrow B -> C: type call, mark blue");
        assert_eq!(note_change(&fence(chain), &fence(&typed)).1, 1);
        let n = note_change(&fence(&typed), &fence(&typed_marked));
        assert_eq!((n.1, n.2), (0, 0));
        assert_eq!(without_marks(&fence(&typed)), fence(&typed));
        assert_eq!(without_marks(&fence(&typed_marked)), fence(&typed));
        assert_eq!(track_change_flags("milestone", None, None), vec!["scope"]);
    }

    #[test]
    fn a_tracked_items_change_is_scope_when_it_comes_goes_or_moves_in_or_out_of_the_plan() {
        assert_eq!(track_change_flags("added", None, None), vec!["scope"]);
        assert_eq!(track_change_flags("state", Some("not-planned"), Some("planned")), vec!["scope"]);
        assert!(track_change_flags("state", Some("planned"), Some("in-progress")).is_empty());
        assert_eq!(track_change_flags("state", Some("in-progress"), Some("done")), vec!["scope"]);
        assert_eq!(track_change_flags("due", Some("2026-11-20"), Some("2026-12-03")), vec!["dates"]);
        assert!(track_change_flags("owner", Some("a"), Some("b")).is_empty());
        assert_eq!(track_change_text("owner", Some("@[Ann Lee](user:u1)"), None), "owner Ann Lee → none");
        assert_eq!(track_change_text("due", None, Some("2026-12-03")), "due none → 2026-12-03");
        assert_eq!(change_words("edited", &json!({ "summary": "+1 arrow" })), "Edited · +1 arrow");
        assert_eq!(
            change_words("state", &json!({ "from": "planned", "to": "in-progress" })),
            "Planned → In progress"
        );
    }

    #[test]
    fn no_date_is_read_into_words_that_only_start_like_a_month() {
        assert!(dates_in("The station marks 26 codes for operators").is_empty());
        assert_eq!(dates_in("Decide 3 things; due 26 Mar and Sept 4"), vec!["26 mar", "sept 4"]);
    }

    #[test]
    fn a_notes_change_is_flagged() {
        let (flags, added, removed, summary) = note_change(
            "```mermaid\nflowchart LR\n  A --> B\n```",
            "```mermaid\nflowchart LR\n  A --> B --> C\n```\nDue 2026-01-01",
        );
        assert_eq!(flags, vec!["architecture", "dates"]);
        assert_eq!((added, removed), (2, 1));
        assert_eq!(summary, "+1 shape, +1 arrow · +2 −1 lines");
    }
}
