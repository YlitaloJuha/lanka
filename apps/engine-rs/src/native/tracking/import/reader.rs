//! Readers (core `tracker-import.ts`): Jira's and Linear's CSV exports, any CSV with a column mapping, and a Git host's
//! issues, each turned into `Item`s before the mapping. Another tracker's CSV is one more `PROFILES` entry.

use super::csv::{Limits, parse_csv};
use super::markup::{Markup, guess_markup, to_markdown};
use crate::native::canvas::format::{self, collapse, len16};
use crate::native::text::{js_trim, slice16};
use crate::native::tracking::docs::track_milestone;
use regex::Regex;
use serde_json::json;
use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

pub const MAX_BYTES: usize = 10_000_000;
pub const MAX_ITEMS: usize = 2000;
pub const MAX_COLUMNS: usize = 300;
pub const MAX_TEXT: usize = 50_000;
pub const MAX_ROWS: usize = 200;
pub const MAX_ESTIMATE: f64 = 10_000.0;
const TITLE: usize = 200;
const ID: usize = 80;

pub const FIELDS: [&str; 18] = [
    "key",
    "title",
    "description",
    "status",
    "statusCategory",
    "type",
    "assignee",
    "priority",
    "estimate",
    "labels",
    "start",
    "due",
    "parent",
    "blockedBy",
    "blocks",
    "release",
    "url",
    "altId",
];

pub fn source_label(source: &str) -> &'static str {
    match source {
        "jira" => "Jira",
        "linear" => "Linear",
        "github" => "GitHub issues",
        _ => "CSV",
    }
}

/// One issue as a reader gives it, before the mapping.
#[derive(Clone, Default)]
pub struct Item {
    pub key: String,
    pub alt_id: Option<String>,
    pub url: Option<String>,
    pub title: String,
    pub text: String,
    pub status: String,
    pub category: Option<&'static str>,
    pub kind: Option<String>,
    pub assignee: Option<String>,
    pub priority: Option<String>,
    pub estimate: Option<f64>,
    pub labels: Vec<String>,
    pub start: Option<String>,
    pub due: Option<String>,
    pub parent: Option<String>,
    pub blocked_by: Vec<String>,
    pub blocks: Vec<String>,
    pub release: Option<String>,
    pub release_due: Option<String>,
}

/// A CSV field → the header of the column that holds it, in `FIELDS` order.
pub type Mapping = Vec<(&'static str, String)>;

pub struct Read {
    pub source: &'static str,
    pub items: Vec<Item>,
    pub columns: Option<Vec<String>>,
    pub mapping: Option<Mapping>,
    pub keyless: bool,
    pub warnings: Vec<String>,
}

struct Profile {
    source: &'static str,
    marks: &'static [&'static str],
    columns: &'static [(&'static str, &'static [&'static str])],
    markup: Option<Markup>,
    link_hint: Option<&'static str>,
}

const PROFILES: [Profile; 3] = [
    Profile {
        source: "jira",
        marks: &[
            "issue key",
            "summary",
            "issue type",
            "issue id",
            "status category",
            "fix versions",
            "fix version/s",
            "custom field (story points)",
            "project key",
        ],
        columns: &[
            ("key", &["issue key"]),
            ("altId", &["issue id"]),
            ("title", &["summary"]),
            ("parent", &["parent", "parent id", "parent key", "custom field (epic link)"]),
        ],
        markup: Some(Markup::Jira),
        link_hint: Some("https://your-site.atlassian.net/browse/{key}"),
    },
    Profile {
        source: "linear",
        marks: &[
            "team",
            "cycle number",
            "cycle name",
            "project milestone",
            "parent issue",
            "triage",
            "sla status",
            "project id",
        ],
        columns: &[
            ("key", &["id"]),
            ("title", &["title"]),
            ("parent", &["parent issue"]),
            ("start", &["started"]),
            ("due", &["due date"]),
            ("release", &["project milestone"]),
        ],
        markup: Some(Markup::Markdown),
        link_hint: Some("https://linear.app/your-team/issue/{key}"),
    },
    Profile {
        source: "csv",
        marks: &[],
        columns: &[],
        markup: None,
        link_hint: None,
    },
];

fn generic(field: &str) -> &'static [&'static str] {
    match field {
        "key" => &["key", "issue key", "identifier", "id", "issue id", "number", "ticket", "issue", "#"],
        "title" => &["title", "summary", "name", "subject", "task"],
        "description" => &["description", "body", "details", "notes", "content", "text"],
        "status" => &["status", "state", "stage", "column"],
        "statusCategory" => &["status category"],
        "type" => &["issue type", "type", "work item type", "kind"],
        "assignee" => &["assignee", "assignee email", "assigned to", "owner", "responsible"],
        "priority" => &["priority"],
        "estimate" => &["estimate", "original estimate", "size", "effort"],
        "labels" => &["labels", "label", "tags", "tag"],
        "start" => &["start date", "custom field (start date)", "start", "started", "begin"],
        "due" => &["due date", "due", "deadline", "target date", "due on"],
        "parent" => &[
            "parent",
            "parent key",
            "parent issue",
            "parent id",
            "custom field (epic link)",
            "epic link",
            "epic",
        ],
        "blockedBy" => &["inward issue link (blocks)", "blocked by", "is blocked by", "depends on", "dependencies"],
        "blocks" => &["outward issue link (blocks)", "blocks"],
        "release" => &[
            "fix versions",
            "fix version/s",
            "fix version",
            "release",
            "version",
            "milestone",
            "project milestone",
            "target version",
        ],
        "url" => &["url", "link", "issue url", "web url", "html url"],
        _ => &[],
    }
}

fn profile_of(source: &str) -> &'static Profile {
    PROFILES.iter().find(|p| p.source == source).unwrap_or(&PROFILES[2])
}

/// An issue address hint for the source (`{key}` stands for the key).
pub fn link_hint(source: &str) -> Option<&'static str> {
    profile_of(source).link_hint
}

/// Which tracker wrote a CSV, from its header.
pub fn detect_csv_source(header: &[String]) -> &'static str {
    let names: HashSet<String> = header.iter().map(|h| js_trim(h).to_lowercase()).collect();
    let mut best = profile_of("csv");
    let mut score = 1;
    for p in PROFILES.iter() {
        let n = p.marks.iter().filter(|m| names.contains(**m)).count();
        if n > score {
            best = p;
            score = n;
        }
    }
    best.source
}

/// The columns each field most likely sits in, by header names; one column per field.
pub fn guess_csv_mapping(header: &[String], source: &str) -> Mapping {
    let p = profile_of(source);
    let lower: Vec<String> = header.iter().map(|h| js_trim(h).to_lowercase()).collect();
    let mut used: HashSet<String> = HashSet::new();
    let mut out: Mapping = vec![];
    for f in FIELDS {
        let own = p.columns.iter().find(|(k, _)| *k == f).map(|(_, v)| *v).unwrap_or(&[]);
        for alias in own.iter().chain(generic(f).iter()) {
            if let Some(at) = lower.iter().position(|h| h == alias)
                && !used.contains(&lower[at])
            {
                out.push((f, header[at].clone()));
                used.insert(lower[at].clone());
                break;
            }
        }
    }
    out
}

fn rx(p: &str) -> Regex {
    Regex::new(p).unwrap_or_else(|e| panic!("{p}: {e}"))
}

pub fn cut(s: &str, n: usize) -> String {
    if len16(s) > n {
        format!("{}…", js_trim(&slice16(s, n - 1)).trim_end_matches(|c: char| c.is_whitespace()))
    } else {
        s.to_string()
    }
}

fn split_list(v: &str) -> Vec<String> {
    v.split([',', ';', '\n']).map(|x| js_trim(x).to_string()).filter(|x| !x.is_empty()).collect()
}

static KEY_SPLIT: LazyLock<Regex> = LazyLock::new(|| rx(r"[\s,;]+"));

fn split_keys(v: &str) -> Vec<String> {
    KEY_SPLIT.split(v).map(|x| js_trim(x).to_string()).filter(|x| !x.is_empty()).collect()
}

const MONTHS: [&str; 12] = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

fn track_date(s: &str) -> Option<String> {
    format::track_date(Some(&json!(s)))
}

/// A date as trackers write it: ISO (a time is cut), Jira's `26/Oct/26 2:15 PM`, `Oct 26, 2026`, `26 Oct 2026`,
/// `26.10.2026` or `2026/10/26`. None when it isn't sure (`03/04/2026`).
pub fn import_date(raw: Option<&str>) -> Option<String> {
    static ISO: LazyLock<Regex> = LazyLock::new(|| rx(r"^(\d{4})-(\d{2})-(\d{2})(?:[T ][\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?$"));
    static DMY_NAME: LazyLock<Regex> = LazyLock::new(|| rx(r"^(\d{1,2})[/ -]([A-Za-z]{3,9})[/ -](\d{2}|\d{4})\b"));
    static NAME_DMY: LazyLock<Regex> = LazyLock::new(|| rx(r"^([A-Za-z]{3,9})\.? (\d{1,2}),? (\d{4})\b"));
    static DOTS: LazyLock<Regex> = LazyLock::new(|| rx(r"^(\d{1,2})\.(\d{1,2})\.(\d{4})\b"));
    static SLASHES: LazyLock<Regex> = LazyLock::new(|| rx(r"^(\d{4})/(\d{1,2})/(\d{1,2})\b"));
    let v = js_trim(raw?);
    if v.is_empty() {
        return None;
    }
    if let Some(m) = ISO.captures(v) {
        return track_date(&format!("{}-{}-{}", &m[1], &m[2], &m[3]));
    }
    let ymd = |y: i64, m: usize, d: i64| track_date(&format!("{:04}-{:02}-{:02}", if y < 100 { 2000 + y } else { y }, m, d));
    let mon = |s: &str| MONTHS.iter().position(|x| *x == slice16(s, 3).to_lowercase()).map(|i| i + 1).unwrap_or(0);
    let num = |s: &str| s.parse::<i64>().unwrap_or(0);
    if let Some(m) = DMY_NAME.captures(v)
        && mon(&m[2]) > 0
    {
        return ymd(num(&m[3]), mon(&m[2]), num(&m[1]));
    }
    if let Some(m) = NAME_DMY.captures(v)
        && mon(&m[1]) > 0
    {
        return ymd(num(&m[3]), mon(&m[1]), num(&m[2]));
    }
    if let Some(m) = DOTS.captures(v) {
        return ymd(num(&m[3]), num(&m[2]) as usize, num(&m[1]));
    }
    if let Some(m) = SLASHES.captures(v) {
        return ymd(num(&m[1]), num(&m[2]) as usize, num(&m[3]));
    }
    None
}

/// A number of days or hours as written (`3`, `2.5`, `2,5`).
fn import_estimate(raw: Option<&str>) -> Option<f64> {
    static COMMA: LazyLock<Regex> = LazyLock::new(|| rx(r"^(\d+),(\d+)$"));
    let t = js_trim(raw?);
    let v = COMMA.replace(t, "$1.$2").into_owned();
    if v.is_empty() {
        return None;
    }
    let j = json!(v);
    format::track_estimate(Some(&j)).or_else(|| format::js_num(Some(&j)).filter(|n| *n > MAX_ESTIMATE).map(|_| MAX_ESTIMATE))
}

static PLAIN_TYPES: LazyLock<Regex> = LazyLock::new(|| rx(r"(?i)^(story|task|sub-?task|epic|issue|feature|user story|improvement|work item)$"));

/// An item's type as a label (Bug, Spike), unless every tracker has it.
pub fn type_label(kind: Option<&str>) -> Option<String> {
    let t = js_trim(kind?);
    (!t.is_empty() && !PLAIN_TYPES.is_match(t)).then(|| t.to_lowercase())
}

/// Reads a CSV export: Jira's, Linear's (told apart by their columns) or any other with `mapping` (else guessed).
pub fn read_tracker_csv(text: &str, source: Option<&str>, given: Option<&HashMap<String, String>>) -> Result<Read, String> {
    let table = parse_csv(
        text,
        &Limits {
            rows: MAX_ITEMS,
            columns: MAX_COLUMNS,
            field: MAX_TEXT * 2,
        },
    )?;
    let source = match source {
        None | Some("auto") | Some("github") => detect_csv_source(&table.header),
        Some(s) => profile_of(s).source,
    };
    let profile = profile_of(source);
    let guessed = guess_csv_mapping(&table.header, source);
    let mut mapping: Mapping = vec![];
    for f in FIELDS {
        let col = match given.and_then(|m| m.get(f)) {
            Some(c) => Some(c.clone()),
            None => guessed.iter().find(|(k, _)| *k == f).map(|(_, c)| c.clone()),
        };
        if let Some(c) = col
            && !c.is_empty()
            && table.header.contains(&c)
        {
            mapping.push((f, c));
        }
    }
    let has = |f: &str| mapping.iter().any(|(k, _)| *k == f);
    let mut warnings: Vec<String> = vec![];
    if !has("title") {
        return Err("No column for the title: pick one under Columns".into());
    }
    let lower: Vec<String> = table.header.iter().map(|h| h.to_lowercase()).collect();
    let cols = |f: &str| -> Vec<usize> {
        match mapping.iter().find(|(k, _)| *k == f) {
            Some((_, h)) => table.header.iter().enumerate().filter(|(_, x)| *x == h).map(|(k, _)| k).collect(),
            None => vec![],
        }
    };
    let keyless = !has("key");
    if keyless {
        warnings.push("No column for the key: items are matched by their titles when you import again.".into());
    }
    let mut seen: HashMap<String, usize> = HashMap::new();
    let mut items: Vec<Item> = vec![];
    let mut undated = 0;
    for row in &table.rows {
        let all = |f: &str| -> Vec<String> {
            cols(f)
                .iter()
                .map(|k| js_trim(&row.get(*k).cloned().unwrap_or_default().replace("\r\n", "\n").replace('\r', "\n")).to_string())
                .filter(|s| !s.is_empty())
                .collect()
        };
        let one = |f: &str| all(f).into_iter().next();
        let title = cut(&collapse(&one("title").unwrap_or_default()), TITLE);
        if title.is_empty() {
            continue;
        }
        let mut key = if keyless {
            format!("title:{}", title.to_lowercase())
        } else {
            cut(js_trim(&one("key").unwrap_or_default()), ID)
        };
        if key.is_empty() {
            warnings.push(format!("“{}” has no key: left out.", cut(&title, 60)));
            continue;
        }
        let n = seen.get(&key).copied().unwrap_or(0) + 1;
        seen.insert(key.clone(), n);
        if n > 1 {
            if !keyless {
                warnings.push(format!("{key} is in the file twice: the first one counts."));
                continue;
            }
            key = format!("{key}#{n}");
        }
        let description = one("description").unwrap_or_default();
        let markup = guess_markup(&description, profile.markup.unwrap_or(Markup::Markdown));
        let category = one("statusCategory").map(|c| c.to_lowercase());
        let mut date_of = |f: &str| {
            let v = one(f);
            let d = import_date(v.as_deref());
            if v.is_some() && d.is_none() {
                undated += 1;
            }
            d
        };
        let mut item = Item {
            key,
            title,
            text: cut(&to_markdown(&description, markup), MAX_TEXT),
            status: one("status").unwrap_or_default(),
            category: category.map(|c| {
                if c.contains("done") || c.contains("complete") {
                    "done"
                } else if c.contains("progress") {
                    "progress"
                } else {
                    "todo"
                }
            }),
            alt_id: one("altId"),
            url: one("url").filter(|u| web_url(u)),
            kind: one("type"),
            assignee: one("assignee").map(|a| cut(&a, 200)),
            priority: one("priority"),
            ..Item::default()
        };
        item.estimate = import_estimate(one("estimate").as_deref());
        let mut labels: Vec<String> = all("labels").iter().flat_map(|l| split_list(l)).collect();
        labels.extend(type_label(one("type").as_deref()));
        item.labels = format::track_labels(&labels).unwrap_or_default();
        item.start = date_of("start");
        item.due = date_of("due");
        item.parent = one("parent").and_then(|p| KEY_SPLIT.split(&p).next().map(str::to_string));
        let uniq = |v: Vec<String>| {
            let mut out: Vec<String> = vec![];
            for x in v {
                if !out.contains(&x) {
                    out.push(x);
                }
            }
            out
        };
        item.blocked_by = uniq(all("blockedBy").iter().flat_map(|l| split_keys(l)).collect());
        item.blocks = uniq(all("blocks").iter().flat_map(|l| split_keys(l)).collect());
        item.release = all("release").iter().flat_map(|l| split_list(l)).next().and_then(|r| track_milestone(&r));
        if profile.source == "linear" {
            let cell = |h: &str| {
                lower
                    .iter()
                    .position(|x| x == h)
                    .and_then(|k| row.get(k))
                    .map(|c| js_trim(c))
                    .filter(|c| !c.is_empty())
            };
            if cell("canceled").is_some() {
                item.category = Some("cancelled");
            }
        }
        items.push(item);
    }
    if undated > 0 {
        warnings.push(format!(
            "{undated} date{} couldn't be read for sure (write them as YYYY-MM-DD): left out.",
            if undated == 1 { "" } else { "s" }
        ));
    }
    if items.is_empty() {
        return Err("No rows with a title".into());
    }
    Ok(Read {
        source,
        items,
        columns: Some(table.header),
        mapping: Some(mapping),
        keyless,
        warnings,
    })
}

/// `webUrl`: an http(s) address.
pub fn web_url(u: &str) -> bool {
    url::Url::parse(u).is_ok_and(|p| p.scheme() == "http" || p.scheme() == "https")
}

/// An issue as a Git host gives it for an import (pull requests left out).
#[derive(Clone)]
pub struct HostIssue {
    pub number: u64,
    pub title: String,
    pub body: String,
    pub open: bool,
    pub reason: Option<String>,
    pub url: String,
    pub labels: Vec<String>,
    pub assignees: Vec<String>,
    pub milestone: Option<(String, Option<String>)>,
}

/// Issues from a linked repository. A body line "Part of #12" names the parent, "Blocked by #3, #4" (or "Depends on")
/// the blockers; a priority label (`priority: high`, `P1`) the priority.
pub fn host_issue_of(v: &serde_json::Value) -> HostIssue {
    let strs = |k: &str| -> Vec<String> {
        v[k].as_array()
            .map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect())
            .unwrap_or_default()
    };
    HostIssue {
        number: v["number"].as_u64().unwrap_or(0),
        title: v["title"].as_str().unwrap_or("").to_string(),
        body: v["body"].as_str().unwrap_or("").to_string(),
        open: v["state"].as_str() != Some("closed"),
        reason: v["reason"].as_str().map(str::to_string),
        url: v["url"].as_str().unwrap_or("").to_string(),
        labels: strs("labels"),
        assignees: strs("assignees"),
        milestone: v["milestone"]["title"]
            .as_str()
            .map(|t| (t.to_string(), v["milestone"]["due"].as_str().map(str::to_string))),
    }
}

pub fn read_host_issues(issues: &[HostIssue]) -> Read {
    static PRIORITY: LazyLock<Regex> = LazyLock::new(|| rx(r"(?i)^(?:(?:priority|prio)\s*[:/_-]?\s*(.+)|(p[0-4]))$"));
    static PARENT: LazyLock<Regex> = LazyLock::new(|| rx(r"(?im)^[ \t]*(?:part of|parent)[ \t]*:?[ \t]+#(\d+)\b"));
    static BLOCKERS: LazyLock<Regex> = LazyLock::new(|| rx(r"(?im)^[ \t]*(?:blocked by|depends on)[ \t]*:?[ \t]+((?:#\d+[ \t,]*(?:and[ \t]+)?)+)"));
    static REFS: LazyLock<Regex> = LazyLock::new(|| rx(r"#(\d+)"));
    let items = issues
        .iter()
        .take(MAX_ITEMS)
        .map(|i| {
            let body = to_markdown(&i.body, Markup::Markdown);
            let prio = i.labels.iter().find_map(|l| PRIORITY.captures(js_trim(l)));
            let labels: Vec<String> = i.labels.iter().filter(|l| !PRIORITY.is_match(js_trim(l))).cloned().collect();
            let parent = PARENT.captures(&body).map(|m| format!("#{}", &m[1]));
            let blockers = BLOCKERS.captures(&body).map(|m| {
                let mut out: Vec<String> = vec![];
                for r in REFS.captures_iter(&m[1]) {
                    let k = format!("#{}", &r[1]);
                    if !out.contains(&k) {
                        out.push(k);
                    }
                }
                out
            });
            let dropped = !i.open && matches!(i.reason.as_deref(), Some("not_planned") | Some("duplicate"));
            let title = collapse(&i.title);
            Item {
                key: format!("#{}", i.number),
                url: Some(i.url.clone()),
                title: cut(&if title.is_empty() { format!("#{}", i.number) } else { title }, TITLE),
                text: cut(&body, MAX_TEXT),
                status: if i.open {
                    "Open"
                } else if dropped {
                    "Closed as not planned"
                } else {
                    "Closed"
                }
                .into(),
                category: Some(if i.open {
                    "todo"
                } else if dropped {
                    "cancelled"
                } else {
                    "done"
                }),
                assignee: i.assignees.first().cloned(),
                priority: prio.map(|m| js_trim(m.get(1).or_else(|| m.get(2)).map_or("", |x| x.as_str())).to_string()),
                labels: format::track_labels(&labels).unwrap_or_default(),
                parent,
                blocked_by: blockers.unwrap_or_default(),
                release: i.milestone.as_ref().and_then(|(t, _)| track_milestone(t)),
                release_due: i.milestone.as_ref().and_then(|(_, d)| d.as_deref().and_then(track_date)),
                ..Item::default()
            }
        })
        .collect();
    Read {
        source: "github",
        items,
        columns: None,
        mapping: None,
        keyless: false,
        warnings: if issues.len() > MAX_ITEMS {
            vec![format!("Only the first {MAX_ITEMS} issues are read.")]
        } else {
            vec![]
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates_and_estimates() {
        assert_eq!(import_date(Some("26/Oct/26 2:15 PM")).as_deref(), Some("2026-10-26"));
        assert_eq!(import_date(Some("Oct 26, 2026")).as_deref(), Some("2026-10-26"));
        assert_eq!(import_date(Some("26.10.2026")).as_deref(), Some("2026-10-26"));
        assert_eq!(import_date(Some("2026-10-26T10:00:00Z")).as_deref(), Some("2026-10-26"));
        assert_eq!(import_date(Some("03/04/2026")), None);
        assert_eq!(import_estimate(Some("2,5")), Some(2.5));
        assert_eq!(import_estimate(Some("99999")), Some(MAX_ESTIMATE));
        assert_eq!(import_estimate(Some("soon")), None);
    }

    #[test]
    fn a_csv_is_told_by_its_columns() {
        let csv = "Issue key,Summary,Issue type,Status,Description\nA-1,First,Bug,Done,h2. Why\nA-2,Second,Story,To Do,\n";
        let r = read_tracker_csv(csv, None, None).ok().unwrap();
        assert_eq!(r.source, "jira");
        assert_eq!(r.items.len(), 2);
        assert_eq!(r.items[0].labels, vec!["bug"]);
        assert!(r.items[0].text.starts_with("## Why"));
        assert!(r.items[1].labels.is_empty());
    }

    const JIRA: &str = include_str!("../../../../../../packages/core/fixtures/tracker/jira.csv");
    const LINEAR: &str = include_str!("../../../../../../packages/core/fixtures/tracker/linear.csv");
    const PLAIN: &str = include_str!("../../../../../../packages/core/fixtures/tracker/plain.csv");

    fn read(text: &str) -> Read {
        read_tracker_csv(text, None, None).ok().unwrap()
    }

    fn mapped<'a>(r: &'a Read, field: &str) -> Option<&'a str> {
        r.mapping.as_ref().and_then(|m| m.iter().find(|(f, _)| *f == field)).map(|(_, c)| c.as_str())
    }

    #[test]
    fn csv_sources_are_told_apart() {
        let h = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert_eq!(detect_csv_source(&h(&["Summary", "Issue key", "Issue id"])), "jira");
        assert_eq!(detect_csv_source(&h(&["ID", "Team", "Title", "Cycle Name"])), "linear");
        assert_eq!(detect_csv_source(&h(&["Key", "Title"])), "csv");
    }

    #[test]
    fn jira_reads_repeated_columns_links_both_ways_the_parent_by_id_and_jira_markup() {
        let r = read(JIRA);
        assert_eq!(r.source, "jira");
        assert_eq!(mapped(&r, "estimate"), None);
        assert_eq!(mapped(&r, "key"), Some("Issue key"));
        assert_eq!(mapped(&r, "title"), Some("Summary"));
        assert_eq!(mapped(&r, "altId"), Some("Issue id"));
        assert_eq!(mapped(&r, "parent"), Some("Parent"));
        assert_eq!(mapped(&r, "blockedBy"), Some("Inward issue link (Blocks)"));
        assert_eq!(mapped(&r, "blocks"), Some("Outward issue link (Blocks)"));
        assert_eq!(mapped(&r, "release"), Some("Fix versions"));
        let (epic, card, api, coupon, receipts) = (&r.items[0], &r.items[1], &r.items[2], &r.items[3], &r.items[4]);
        assert_eq!(
            (
                epic.key.as_str(),
                epic.alt_id.as_deref(),
                epic.kind.as_deref(),
                epic.status.as_str(),
                epic.category
            ),
            ("ATL-1", Some("10001"), Some("Epic"), "In Progress", Some("progress"))
        );
        assert_eq!(
            (epic.assignee.as_deref(), epic.priority.as_deref(), epic.release.as_deref()),
            (Some("Ann Admin"), Some("High"), Some("2.0"))
        );
        assert_eq!(epic.text, "## Goal\nPay in **two** clicks.");
        assert_eq!(
            (card.key.as_str(), card.parent.as_deref(), card.blocked_by.clone(), card.labels.clone()),
            (
                "ATL-2",
                Some("10001"),
                vec!["ATL-3".to_string()],
                vec!["ui".to_string(), "payments".to_string()]
            )
        );
        assert_eq!(
            (card.due.as_deref(), card.assignee.as_deref(), card.estimate),
            (Some("2026-11-20"), Some("bea@example.com"), None)
        );
        assert_eq!(card.text, "- Number, expiry, CVC\n- Show errors *inline*\n\n```js\nvalidate(card)\n```");
        assert_eq!(api.blocks, vec!["ATL-2"]);
        assert_eq!(api.text, "See [the spec](https://example.com/spec) and `POST /pay`.");
        assert_eq!((coupon.status.as_str(), coupon.labels.clone()), ("Won't Do", vec!["bug".to_string()]));
        assert_eq!(receipts.text, "| Field | Value |\n| --- | --- |\n| From | shop |");
    }

    #[test]
    fn linear_keeps_markdown_and_numbered_priorities() {
        let r = read(LINEAR);
        assert_eq!(r.source, "linear");
        let (index, box_, ranking, old) = (&r.items[0], &r.items[1], &r.items[2], &r.items[3]);
        assert_eq!(
            (index.key.as_str(), index.status.as_str(), index.estimate, index.priority.as_deref()),
            ("ENG-10", "In Progress", Some(3.0), Some("2"))
        );
        assert_eq!(
            (
                index.assignee.as_deref(),
                index.due.as_deref(),
                index.start.as_deref(),
                index.release.as_deref()
            ),
            (Some("ann@example.com"), Some("2026-11-30"), Some("2026-10-20"), Some("Beta"))
        );
        assert_eq!(index.labels, vec!["Backend", "Search"]);
        assert_eq!(
            index.text,
            "Rebuild the **index** every night.\n\n- keep the old one until the new one is ready"
        );
        assert_eq!(box_.parent.as_deref(), Some("ENG-10"));
        assert_eq!((ranking.status.as_str(), ranking.priority.as_deref()), ("Backlog", Some("0")));
        assert_eq!(old.category, Some("cancelled"));
    }

    #[test]
    fn any_csv_reads_with_a_mapping_html_descriptions_and_decimal_commas() {
        let guessed = read(PLAIN);
        for (f, c) in [
            ("key", "Ticket"),
            ("title", "Name"),
            ("description", "Notes"),
            ("status", "State"),
            ("labels", "Tags"),
            ("estimate", "Effort"),
            ("due", "Deadline"),
        ] {
            assert_eq!(mapped(&guessed, f), Some(c), "{f}");
        }
        assert_eq!(mapped(&guessed, "assignee"), None);
        let mut given: HashMap<String, String> = guessed.mapping.clone().unwrap().into_iter().map(|(f, c)| (f.to_string(), c)).collect();
        given.insert("assignee".into(), "Who".into());
        let r = read_tracker_csv(PLAIN, Some("csv"), Some(&given)).ok().unwrap();
        let i = &r.items[0];
        assert_eq!(
            (i.key.as_str(), i.assignee.as_deref(), i.due.as_deref(), i.estimate),
            ("T-1", Some("Ann Admin"), Some("2026-12-01"), Some(2.0))
        );
        assert_eq!(i.text, "First **draft**\n\n- intro\n- setup");
        assert_eq!(
            (r.items[1].labels.clone(), r.items[1].estimate),
            (vec!["docs".to_string(), "review".to_string()], Some(1.5))
        );
        assert_eq!(
            read_tracker_csv("Key,Body\n1,x", Some("csv"), None).err().as_deref(),
            Some("No column for the title: pick one under Columns")
        );
    }

    #[test]
    fn without_a_key_column_items_match_by_title_and_warn() {
        let r = read("Title,Status\nOne,Open\nOne,Done\nTwo,");
        assert!(r.keyless);
        assert_eq!(
            r.items.iter().map(|i| i.key.as_str()).collect::<Vec<_>>(),
            vec!["title:one", "title:one#2", "title:two"]
        );
        assert!(r.warnings[0].contains("matched by their titles"));
    }

    #[test]
    fn github_issues_give_state_priority_labels_milestone_parents_and_blockers() {
        let r = read_host_issues(&[
            HostIssue {
                number: 4,
                title: "Board".into(),
                body: "Part of #2\nBlocked by #3, #5\n<!-- template -->".into(),
                open: true,
                reason: None,
                url: "https://github.com/o/r/issues/4".into(),
                labels: vec!["priority: high".into(), "ui".into()],
                assignees: vec!["bea".into()],
                milestone: Some(("1.2".into(), Some("2026-12-01T08:00:00Z".into()))),
            },
            HostIssue {
                number: 3,
                title: "Dropped".into(),
                body: String::new(),
                open: false,
                reason: Some("not_planned".into()),
                url: "https://github.com/o/r/issues/3".into(),
                labels: vec!["P0".into()],
                assignees: vec![],
                milestone: None,
            },
        ]);
        let a = &r.items[0];
        assert_eq!(
            (a.key.as_str(), a.status.as_str(), a.priority.as_deref(), a.labels.clone()),
            ("#4", "Open", Some("high"), vec!["ui".to_string()])
        );
        assert_eq!(
            (a.parent.as_deref(), a.blocked_by.clone(), a.release.as_deref(), a.release_due.as_deref()),
            (Some("#2"), vec!["#3".to_string(), "#5".to_string()], Some("1.2"), Some("2026-12-01"))
        );
        assert_eq!((a.assignee.as_deref(), a.text.as_str()), (Some("bea"), "Part of #2\nBlocked by #3, #5"));
        assert_eq!(
            (r.items[1].status.as_str(), r.items[1].priority.as_deref()),
            ("Closed as not planned", Some("P0"))
        );
    }

    #[test]
    fn dates_trackers_write_are_read_without_guessing_day_from_month() {
        for d in [
            "2026-10-26",
            "2026-10-26T14:00:00Z",
            "26/Oct/26 2:15 PM",
            "Oct 26, 2026",
            "26 Oct 2026",
            "26.10.2026",
            "2026/10/26",
        ] {
            assert_eq!(import_date(Some(d)).as_deref(), Some("2026-10-26"), "{d}");
        }
        assert_eq!(import_date(Some("31/Feb/26")), None);
    }
}
