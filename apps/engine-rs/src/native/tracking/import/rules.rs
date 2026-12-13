//! What an import decides (core `tracker-import.ts`): states and priorities from a tracker's words, who an assignee is, a
//! note's text, what a re-import changes field by field, and how new notes are laid out (epics framed with children).

use super::reader::Item;
use crate::native::canvas::templates::layout_sections;
use crate::native::text::js_trim;
use crate::native::tracking::track::Person;
use regex::Regex;
use serde_json::{Map, Value, json};
use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

fn rx(p: &str) -> Regex {
    Regex::new(p).unwrap_or_else(|e| panic!("{p}: {e}"))
}

/// Where a tracker's status most likely stands in Lanka; cancelled ones aren't brought in.
pub fn default_state(status: &str, category: Option<&str>) -> &'static str {
    static SKIP: LazyLock<Regex> = LazyLock::new(|| rx(r"cancel|won'?t|(?-u:\b)wont(?-u:\b)|duplicate|rejected|invalid|obsolete|declined|not planned"));
    static DONE: LazyLock<Regex> =
        LazyLock::new(|| rx(r"(?-u:\b)(done|closed|resolved|complete|completed|shipped|released|fixed|merged|verified|finished)(?-u:\b)"));
    static PLANNED: LazyLock<Regex> = LazyLock::new(|| {
        rx(
            r"(?-u:\b)selected(?-u:\b)|(?-u:\b)to ?do(?-u:\b)|^open$|^ready$|^reopened$|(?-u:\b)planned(?-u:\b)|(?-u:\b)scheduled(?-u:\b)|(?-u:\b)committed(?-u:\b)|(?-u:\b)next(?-u:\b)|(?-u:\b)up next(?-u:\b)",
        )
    });
    static PROGRESS: LazyLock<Regex> =
        LazyLock::new(|| rx(r"progress|review|testing|(?-u:\b)qa(?-u:\b)|doing|started|develop|implement|working|blocked|staging|validat"));
    static BACKLOG: LazyLock<Regex> =
        LazyLock::new(|| rx(r"backlog|triage|icebox|(?-u:\b)ideas?(?-u:\b)|proposal|proposed|suggest|(?-u:\b)new(?-u:\b)|wish|later|someday"));
    let s = js_trim(status).to_lowercase();
    if category == Some("cancelled") || SKIP.is_match(&s) {
        return "skip";
    }
    if DONE.is_match(&s) {
        return "done";
    }
    if PLANNED.is_match(&s) {
        return "planned";
    }
    if PROGRESS.is_match(&s) {
        return "in-progress";
    }
    if BACKLOG.is_match(&s) {
        return "not-planned";
    }
    match category {
        Some("done") => "done",
        Some("progress") => "in-progress",
        _ => "planned",
    }
}

/// A tracker's priority on Lanka's five. Linear writes 0 (none) to 4 (low); `P0`-`P4` reads most urgent first.
pub fn default_priority(raw: &str, source: &str) -> &'static str {
    static NONE: LazyLock<Regex> = LazyLock::new(|| rx(r"^(no priority|none|-|0)$"));
    static PN: LazyLock<Regex> = LazyLock::new(|| rx(r"^p([0-4])$"));
    static VERY_HIGH: LazyLock<Regex> = LazyLock::new(|| rx(r"highest|blocker|critical|urgent|very high|immediate|showstopper"));
    static VERY_LOW: LazyLock<Regex> = LazyLock::new(|| rx(r"lowest|trivial|very low"));
    static HIGH: LazyLock<Regex> = LazyLock::new(|| rx(r"high|major|important"));
    static MEDIUM: LazyLock<Regex> = LazyLock::new(|| rx(r"medium|normal|moderate|default"));
    static LOW: LazyLock<Regex> = LazyLock::new(|| rx(r"low|minor"));
    let p = js_trim(raw).to_lowercase();
    if p.is_empty() || NONE.is_match(&p) {
        return "none";
    }
    if source == "linear" && p.len() == 1 && ('1'..='4').contains(&p.chars().next().unwrap_or('0')) {
        return ["very-high", "high", "medium", "low"][p.parse::<usize>().unwrap_or(1) - 1];
    }
    if let Some(m) = PN.captures(&p) {
        return ["very-high", "high", "medium", "low", "very-low"][m[1].parse::<usize>().unwrap_or(0)];
    }
    if VERY_HIGH.is_match(&p) {
        "very-high"
    } else if VERY_LOW.is_match(&p) {
        "very-low"
    } else if HIGH.is_match(&p) {
        "high"
    } else if MEDIUM.is_match(&p) {
        "medium"
    } else if LOW.is_match(&p) {
        "low"
    } else {
        "none"
    }
}

fn squash(s: &str) -> String {
    s.to_lowercase().chars().filter(|c| c.is_alphabetic() || c.is_numeric()).collect()
}

/// Someone an assignee names, among `people`: by email, then a name only one person has, then a handle that is one
/// person's name or email name. Never a guess between two. The second is how it matched.
pub fn match_person<'a>(raw: &str, people: &'a [Person]) -> Option<(&'a Person, &'static str)> {
    static EMAIL: LazyLock<Regex> = LazyLock::new(|| rx(r"^[^\s@]+@[^\s@]+$"));
    let v = js_trim(raw);
    if v.is_empty() {
        return None;
    }
    let lower = v.to_lowercase();
    let one = |list: Vec<&'a Person>| if list.len() == 1 { Some(list[0]) } else { None };
    if EMAIL.is_match(v)
        && let Some(p) = one(people.iter().filter(|x| !x.email.is_empty() && x.email.to_lowercase() == lower).collect())
    {
        return Some((p, "email"));
    }
    if let Some(p) = one(people.iter().filter(|x| js_trim(&x.name).to_lowercase() == lower).collect()) {
        return Some((p, "name"));
    }
    let handle = squash(v.split('@').next().unwrap_or(""));
    if handle.is_empty() {
        return None;
    }
    one(people
        .iter()
        .filter(|x| squash(&x.name) == handle || (!x.email.is_empty() && squash(x.email.split('@').next().unwrap_or("")) == handle))
        .collect())
    .map(|p| (p, "handle"))
}

fn link_word(source: &str) -> &'static str {
    match source {
        "jira" => "Jira",
        "linear" => "Linear",
        "github" => "Issue",
        _ => "Source",
    }
}

/// An issue's address from a pattern with `{key}`; http(s) only.
pub fn link_for(pattern: Option<&str>, key: &str) -> Option<String> {
    let p = pattern.filter(|p| p.contains("{key}"))?;
    let u = p.replace("{key}", &encode_uri_component(key));
    super::reader::web_url(&u).then_some(u)
}

fn encode_uri_component(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// A note's text for an issue: its description, then a line back to the original (GitHub's is the `Issue:` line, so the
/// Git board ties the two).
pub fn import_body(item: &Item, source: &str, pattern: Option<&str>, keyless: bool) -> String {
    let url = item.url.clone().filter(|u| super::reader::web_url(u)).or_else(|| link_for(pattern, &item.key));
    let word = link_word(source);
    let line = if source == "github" && url.is_some() {
        format!("Issue: {}", url.as_deref().unwrap_or(""))
    } else if keyless {
        url.map(|u| format!("{word}: {u}")).unwrap_or_default()
    } else if let Some(u) = url {
        format!("{word}: [{}]({u})", item.key)
    } else {
        format!("{word}: {}", item.key)
    };
    let text = js_trim(&item.text);
    [text.to_string(), line].into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join("\n\n")
}

pub fn import_hash(text: &str) -> String {
    hash_text(js_trim(&text.replace("\r\n", "\n").replace('\r', "\n")))
}

pub const FACT_KEYS: [&str; 10] = [
    "state",
    "owner",
    "priority",
    "estimate",
    "labels",
    "start",
    "due",
    "milestones",
    "parent",
    "blockedBy",
];

/// The facts an import writes on a note (refs as note ids), by their names.
pub type Facts = Map<String, Value>;

fn number_of(v: &Value) -> Option<f64> {
    v.as_f64()
}

fn same_value(a: Option<&Value>, b: Option<&Value>) -> bool {
    let list = |v: Option<&Value>| -> Option<Vec<String>> {
        match v {
            Some(Value::Array(l)) => {
                let mut out: Vec<String> = l
                    .iter()
                    .map(|x| x.as_str().map(str::to_lowercase).unwrap_or_else(|| x.to_string().to_lowercase()))
                    .collect();
                out.sort();
                Some(out)
            }
            None | Some(Value::Null) => Some(vec![]),
            Some(Value::String(s)) if s.is_empty() => Some(vec![]),
            _ => None,
        }
    };
    match (list(a), list(b)) {
        (Some(x), Some(y)) => x == y,
        _ => match (a, b) {
            (Some(x), Some(y)) => match (number_of(x), number_of(y)) {
                (Some(m), Some(n)) => m == n,
                _ => x == y,
            },
            _ => false,
        },
    }
}

/// What an import wrote last into a note: its title, a fingerprint of its text, its facts.
pub struct Last {
    pub title: String,
    pub hash: String,
    pub facts: Facts,
}

pub struct Side<'a> {
    pub title: &'a str,
    pub text: &'a str,
    pub facts: &'a Facts,
}

#[derive(Default)]
pub struct Changes {
    pub title: Option<String>,
    pub text: Option<String>,
    /// Null clears.
    pub facts: Facts,
    pub changed: Vec<&'static str>,
    pub kept: Vec<&'static str>,
}

/// A re-import's change to one note: a field the tracker changed comes in unless Lanka changed it too (`kept`).
pub fn import_changes(last: &Last, next: &Side, now: &Side) -> Changes {
    let mut out = Changes::default();
    let look = |field: &'static str, was: Option<&Value>, src: Option<&Value>, here: Option<&Value>, out: &mut Changes, apply: &dyn Fn(&mut Changes)| {
        if same_value(src, was) || same_value(here, src) {
            return;
        }
        if same_value(here, was) {
            apply(out);
            out.changed.push(field);
        } else {
            out.kept.push(field);
        }
    };
    let (lt, nt, ct) = (json!(last.title), json!(next.title), json!(now.title));
    look("title", Some(&lt), Some(&nt), Some(&ct), &mut out, &|o| o.title = Some(next.title.to_string()));
    let (lh, nh, ch) = (json!(last.hash), json!(import_hash(next.text)), json!(import_hash(now.text)));
    look("text", Some(&lh), Some(&nh), Some(&ch), &mut out, &|o| o.text = Some(next.text.to_string()));
    for k in FACT_KEYS {
        look(k, last.facts.get(k), next.facts.get(k), now.facts.get(k), &mut out, &|o| {
            o.facts.insert(k.to_string(), next.facts.get(k).cloned().unwrap_or(Value::Null));
        });
    }
    out
}

/// A note an import lays out.
pub struct LaidNote {
    pub id: String,
    pub key: String,
    pub title: String,
    pub body: String,
    pub facts: Facts,
    pub parent_key: Option<String>,
}

pub type Laid = (Vec<Map<String, Value>>, Vec<Value>, HashMap<String, String>);

const ROW_COLUMNS: usize = 10;
const NOTE_W: f64 = 320.0;

/// Notes and frames for imported items at the origin (the caller moves them): each item with children in a frame with
/// all of them, the others in one frame named `rest`. Frames of one note are left out.
pub fn import_layout(notes: &[LaidNote], rest: &str, now: &str) -> Laid {
    let by_key: HashMap<&str, usize> = notes.iter().enumerate().map(|(i, n)| (n.key.as_str(), i)).collect();
    let mut kids: HashSet<&str> = HashSet::new();
    for n in notes {
        if let Some(p) = n.parent_key.as_deref()
            && by_key.contains_key(p)
            && p != n.key
        {
            kids.insert(p);
        }
    }
    let top = |i: usize| -> usize {
        let mut seen: HashSet<&str> = HashSet::new();
        let mut at = i;
        while let Some(p) = notes[at].parent_key.as_deref() {
            if !by_key.contains_key(p) || seen.contains(notes[at].key.as_str()) {
                break;
            }
            seen.insert(notes[at].key.as_str());
            at = by_key[p];
        }
        at
    };
    let mut framed: Vec<(usize, Vec<usize>)> = vec![];
    let mut loose: Vec<usize> = vec![];
    for (i, n) in notes.iter().enumerate() {
        let t = top(i);
        if t == i && !kids.contains(n.key.as_str()) {
            loose.push(i);
        } else if let Some(f) = framed.iter_mut().find(|(k, _)| *k == t) {
            f.1.push(i);
        } else {
            framed.push((t, vec![i]));
        }
    }
    let section = |title: &str, list: &[usize]| -> (Value, usize) {
        let cols = ((list.len() as f64 / 2.0).sqrt().ceil() as usize).clamp(1, 16);
        let per = list.len().div_ceil(cols);
        let columns: Vec<Value> = list
            .chunks(per)
            .map(|c| {
                Value::Array(
                    c.iter()
                        .map(|&i| json!({ "id": notes[i].id, "title": notes[i].title, "body": notes[i].body, "w": NOTE_W, "track": notes[i].facts }))
                        .collect(),
                )
            })
            .collect();
        let n = columns.len();
        (json!({ "title": title, "accent": "64748b", "columns": columns }), n)
    };
    let sections: Vec<(Value, usize)> = framed
        .iter()
        .map(|(head, list)| {
            let mut ordered = vec![*head];
            ordered.extend(list.iter().copied().filter(|i| i != head));
            section(&notes[*head].title, &ordered)
        })
        .collect();
    let mut rows: Vec<(Vec<Value>, usize)> = vec![];
    for (s, cols) in sections {
        match rows.last_mut() {
            Some((row, used)) if *used + cols <= ROW_COLUMNS => {
                row.push(s);
                *used += cols;
            }
            _ => rows.push((vec![s], cols)),
        }
    }
    if !loose.is_empty() {
        let (s, cols) = section(rest, &loose);
        rows.push((vec![s], cols));
    }
    let content = json!({ "title": rest, "rows": rows.into_iter().map(|(r, _)| Value::Array(r)).collect::<Vec<_>>() });
    let (blocks, groups, bodies) = layout_sections(&content, now);
    let groups = groups.into_iter().filter(|g| g["memberIDs"].as_array().is_some_and(|m| m.len() > 1)).collect();
    (blocks, groups, bodies)
}

/// `hashText`: cyrb53 twice over UTF-16 units, 28 hex digits.
pub fn hash_text(s: &str) -> String {
    let units: Vec<u16> = s.encode_utf16().collect();
    let half = |seed: u32| {
        let mut h1: u32 = 0xdeadbeef ^ seed;
        let mut h2: u32 = 0x41c6ce57 ^ seed;
        for &ch in &units {
            h1 = (h1 ^ u32::from(ch)).wrapping_mul(2654435761);
            h2 = (h2 ^ u32::from(ch)).wrapping_mul(1597334677);
        }
        h1 = (h1 ^ (h1 >> 16)).wrapping_mul(2246822507) ^ (h2 ^ (h2 >> 13)).wrapping_mul(3266489909);
        h2 = (h2 ^ (h2 >> 16)).wrapping_mul(2246822507) ^ (h1 ^ (h1 >> 13)).wrapping_mul(3266489909);
        let n = (u64::from(h2 & 2097151) << 32) | u64::from(h1);
        format!("{n:014x}")
    };
    half(0) + &half(0x9e3779b9)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn states_priorities_and_people() {
        assert_eq!(default_state("Won't do", None), "skip");
        assert_eq!(default_state("In Review", None), "in-progress");
        assert_eq!(default_state("Backlog", None), "not-planned");
        assert_eq!(default_state("", Some("done")), "done");
        assert_eq!(default_priority("2", "linear"), "high");
        assert_eq!(default_priority("P0", "csv"), "very-high");
        assert_eq!(default_priority("Minor", "jira"), "low");
        let ann = Person {
            id: "a".into(),
            name: "Ann Lee".into(),
            email: "ann@x.io".into(),
        };
        let all = [ann];
        assert_eq!(match_person("ANN@x.io", &all).map(|m| m.1), Some("email"));
        assert_eq!(match_person("annlee", &all).map(|m| m.1), Some("handle"));
        assert!(match_person("bob", &all).is_none());
    }

    #[test]
    fn a_tracker_change_comes_in_unless_lanka_changed_it() {
        let mut last = Facts::new();
        last.insert("state".into(), json!("planned"));
        let mut next = Facts::new();
        next.insert("state".into(), json!("done"));
        let mut now = Facts::new();
        now.insert("state".into(), json!("planned"));
        let l = Last {
            title: "T".into(),
            hash: import_hash("x"),
            facts: last,
        };
        let c = import_changes(
            &l,
            &Side {
                title: "T",
                text: "x",
                facts: &next,
            },
            &Side {
                title: "T",
                text: "x",
                facts: &now,
            },
        );
        assert_eq!(c.changed, vec!["state"]);
        now.insert("state".into(), json!("in-progress"));
        let c = import_changes(
            &l,
            &Side {
                title: "T",
                text: "x",
                facts: &next,
            },
            &Side {
                title: "T",
                text: "x",
                facts: &now,
            },
        );
        assert_eq!(c.kept, vec!["state"]);
    }

    #[test]
    fn statuses_map_to_states() {
        let got: Vec<&str> = [
            "To Do",
            "Selected for Development",
            "In Progress",
            "In Review",
            "Done",
            "Won't Do",
            "Backlog",
            "Triage",
            "Open",
            "Closed",
            "Duplicate",
            "Something else",
        ]
        .iter()
        .map(|s| default_state(s, None))
        .collect();
        assert_eq!(
            got,
            vec![
                "planned",
                "planned",
                "in-progress",
                "in-progress",
                "done",
                "skip",
                "not-planned",
                "not-planned",
                "planned",
                "done",
                "skip",
                "planned"
            ]
        );
        assert_eq!(default_state("Shipping", Some("done")), "done");
        assert_eq!(default_state("Closed as not planned", Some("cancelled")), "skip");
    }

    #[test]
    fn priorities_map_by_source() {
        let got: Vec<&str> = [
            "Highest",
            "Blocker",
            "High",
            "Major",
            "Medium",
            "Low",
            "Minor",
            "Lowest",
            "Trivial",
            "No priority",
            "Whatever",
        ]
        .iter()
        .map(|p| default_priority(p, "jira"))
        .collect();
        assert_eq!(
            got,
            vec![
                "very-high",
                "very-high",
                "high",
                "high",
                "medium",
                "low",
                "low",
                "very-low",
                "very-low",
                "none",
                "none"
            ]
        );
        assert_eq!(default_priority("0", "linear"), "none");
        assert_eq!(default_priority("P0", "github"), "very-high");
    }

    #[test]
    fn people_match_by_email_then_a_name_only_one_has_then_a_handle() {
        let p = |id: &str, name: &str, email: &str| Person {
            id: id.into(),
            name: name.into(),
            email: email.into(),
        };
        let people = [
            p("a", "Ann Admin", "ann@example.com"),
            p("b", "Bea Builder", "bea@example.com"),
            p("c", "Sam", "sam.one@example.com"),
            p("d", "Sam", "sam.two@example.com"),
        ];
        let id_how = |raw: &str| match_person(raw, &people).map(|(p, h)| (p.id.clone(), h));
        assert_eq!(id_how("BEA@example.com"), Some(("b".into(), "email")));
        assert_eq!(id_how("ann admin"), Some(("a".into(), "name")));
        assert_eq!(id_how("ann"), Some(("a".into(), "handle")));
        assert_eq!(id_how("beabuilder"), Some(("b".into(), "handle")));
        assert_eq!(id_how("Sam"), None);
        assert_eq!(id_how("Dee Outsider"), None);
    }

    #[test]
    fn a_note_ends_with_a_line_back_to_the_original() {
        let item = |key: &str, url: Option<&str>, text: &str| Item {
            key: key.into(),
            url: url.map(String::from),
            text: text.into(),
            ..Default::default()
        };
        assert_eq!(
            import_body(&item("ATL-2", None, "Body"), "jira", Some("https://atlas.example/browse/{key}"), false),
            "Body\n\nJira: [ATL-2](https://atlas.example/browse/ATL-2)"
        );
        assert_eq!(import_body(&item("ATL-2", None, ""), "jira", Some("javascript:{key}"), false), "Jira: ATL-2");
        assert_eq!(
            import_body(&item("#4", Some("https://github.com/o/r/issues/4"), "x"), "github", None, false),
            "x\n\nIssue: https://github.com/o/r/issues/4"
        );
        assert_eq!(import_body(&item("title:one", None, "x"), "csv", None, true), "x");
    }

    fn facts_of(v: Value) -> Facts {
        v.as_object().unwrap().clone()
    }

    #[test]
    fn a_reimport_clears_a_dropped_fact_and_does_nothing_when_both_agree() {
        let l = Last {
            title: "Card form".into(),
            hash: import_hash("Body"),
            facts: facts_of(json!({ "state": "planned", "labels": ["ui"], "estimate": 3 })),
        };
        let next = facts_of(json!({ "state": "planned", "labels": ["ui"] }));
        let same = l.facts.clone();
        let c = import_changes(
            &l,
            &Side {
                title: "Card form",
                text: "Body",
                facts: &next,
            },
            &Side {
                title: "Card form",
                text: "Body",
                facts: &same,
            },
        );
        assert_eq!(c.changed, vec!["estimate"]);
        assert_eq!(c.facts.get("estimate"), Some(&Value::Null));
        let c = import_changes(
            &l,
            &Side {
                title: "X",
                text: "Body",
                facts: &same,
            },
            &Side {
                title: "X",
                text: "Body",
                facts: &same,
            },
        );
        assert!(c.changed.is_empty());
    }

    #[test]
    fn a_reimport_takes_what_changed_only_in_the_tracker_and_keeps_what_changed_here() {
        let l = Last {
            title: "Card form".into(),
            hash: import_hash("Body"),
            facts: facts_of(json!({ "state": "planned", "labels": ["ui"], "estimate": 3 })),
        };
        let next = facts_of(json!({ "state": "in-progress", "labels": ["UI"], "estimate": 5, "due": "2026-12-01" }));
        let now = facts_of(json!({ "state": "planned", "labels": ["ui"], "estimate": 8 }));
        let c = import_changes(
            &l,
            &Side {
                title: "Card form",
                text: "Body v2",
                facts: &next,
            },
            &Side {
                title: "Card form (ours)",
                text: "Body",
                facts: &now,
            },
        );
        assert_eq!(c.changed, vec!["text", "state", "due"]);
        assert_eq!(c.kept, vec!["estimate"]);
        assert_eq!(c.text.as_deref(), Some("Body v2"));
        assert_eq!(c.facts.get("state"), Some(&json!("in-progress")));
        assert!(c.title.is_none());
    }

    #[test]
    fn a_layout_frames_each_epic_with_its_children_and_the_rest_together() {
        let note = |key: &str, parent: Option<&str>| LaidNote {
            id: format!("id-{key}"),
            key: key.into(),
            title: key.into(),
            body: format!("Body of {key}"),
            facts: facts_of(json!({ "state": "planned" })),
            parent_key: parent.map(String::from),
        };
        let notes = [
            note("E", None),
            note("A", Some("E")),
            note("B", Some("A")),
            note("L1", None),
            note("L2", None),
            note("Lone", Some("Missing")),
        ];
        let (blocks, groups, bodies) = import_layout(&notes, "Jira items", "2026-10-26T00:00:00Z");
        let g: Vec<(String, Vec<String>)> = groups
            .iter()
            .map(|g| {
                (
                    g["title"].as_str().unwrap().to_string(),
                    g["memberIDs"].as_array().unwrap().iter().map(|v| v.as_str().unwrap().to_string()).collect(),
                )
            })
            .collect();
        let ids = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert_eq!(
            g,
            vec![
                ("E".to_string(), ids(&["id-E", "id-A", "id-B"])),
                ("Jira items".to_string(), ids(&["id-L1", "id-L2", "id-Lone"]))
            ]
        );
        let block = |id: &str| blocks.iter().find(|b| b["id"] == id).unwrap();
        assert_eq!(
            (block("id-A")["state"].as_str(), block("id-A")["text"]["title"].as_str()),
            (Some("planned"), Some("A"))
        );
        assert_eq!(bodies["id-B"], "Body of B");
        assert!(block("id-L1")["y"].as_f64() > block("id-B")["y"].as_f64());
        assert!(import_layout(&[note("Only", None)], "Items", "").1.is_empty());
    }
}
