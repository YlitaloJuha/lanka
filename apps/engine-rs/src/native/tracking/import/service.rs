//! `TrackerImportService` and its route: a CSV export as tracked notes on a new canvas or an existing one. A preview first;
//! running it again updates what it made (`tracker_item` keeps each issue's note and what the import wrote last), field by
//! field. Owners match people who can open the canvas, never made up; missing milestones are made only when asked. The
//! GitHub source answers 404 until the Git board's issue reader is wired in.

use super::reader::{self, HostIssue, Item, MAX_BYTES, MAX_ITEMS, MAX_ROWS, Read};
use super::rules::{self, Facts, LaidNote, Last, Side};
use crate::native::Engine;
use crate::native::body::{self, Fail, reply};
use crate::native::canvas::doc::{self, ORIGIN_SERVER};
use crate::native::canvas::format::{self, FolderDoc, jnum};
use crate::native::canvas::history::{self, Version};
use crate::native::canvas::layout::{self, Bx};
use crate::native::text::{js_trim, new_id, slice16};
use crate::native::tracking::milestones::Input as MilestoneInput;
use crate::native::tracking::notices::hush;
use crate::native::tracking::track::{self, Person};
use axum::body::Body;
use axum::extract::{Path, Request, State};
use axum::http::Response;
use rusqlite::params;
use serde_json::{Map, Value, json};
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

type Shared = State<Arc<Engine>>;
type Refusal = (u16, String);

const STASH: Duration = Duration::from_secs(15 * 60);
const STASHES_PER_PERSON: usize = 3;
/// JSON text of a CSV may be about twice its size (quotes and line ends escaped).
const BODY_LIMIT: usize = 2 * MAX_BYTES + 200_000;

fn refuse(status: u16, m: impl Into<String>) -> Refusal {
    (status, m.into())
}

#[derive(Clone)]
enum Source {
    Csv {
        text: String,
        file_name: Option<String>,
    },
    Github {
        issues: Vec<HostIssue>,
        more: bool,
        repo: String,
        query: String,
    },
}

struct Stash {
    project: String,
    source: Source,
    at: Instant,
}

fn stashes() -> &'static Mutex<HashMap<String, Stash>> {
    static S: OnceLock<Mutex<HashMap<String, Stash>>> = OnceLock::new();
    S.get_or_init(Default::default)
}

#[derive(Default)]
struct Input {
    source: Option<String>,
    text: Option<String>,
    file_name: Option<String>,
    stash: Option<String>,
    github: (bool, Option<String>, Option<String>),
    columns: Option<HashMap<String, String>>,
    canvas_id: Option<String>,
    title: Option<String>,
    states: HashMap<String, String>,
    priorities: HashMap<String, String>,
    owners: HashMap<String, String>,
    link_pattern: Option<String>,
    create: Create,
}

#[derive(Default)]
enum Create {
    #[default]
    No,
    All,
    List(Vec<(String, Option<String>, Option<String>)>),
}

/// One planned item: what the tracker gives, mapped.
struct Planned {
    item: Item,
    change: &'static str,
    node: Option<String>,
    canvas: Option<String>,
    title: String,
    body: String,
    facts: Facts,
    owner_name: Option<String>,
    fields: Vec<&'static str>,
    kept: Vec<&'static str>,
    patch: Option<Patch>,
}

struct Patch {
    title: Option<String>,
    text: Option<String>,
    track: Facts,
}

struct Prior {
    canvas: String,
    node: String,
    data: Value,
}

/// An assignee as written, its items, and the person it matched and how.
type Matched = (String, usize, Option<(String, &'static str)>);

struct Wanted {
    name: String,
    items: usize,
    exists: bool,
    closed: bool,
    due: Option<String>,
    start: Option<String>,
    create: bool,
    can_create: bool,
}

fn stem(name: &str) -> String {
    let base = name.rsplit(['\\', '/']).next().unwrap_or(name);
    let cut = match base.rfind('.') {
        Some(i) if i > 0 || base.len() > 1 => &base[..i],
        _ => base,
    };
    js_trim(cut).to_string()
}

fn facts_of(b: &Map<String, Value>) -> Facts {
    rules::FACT_KEYS.iter().filter_map(|k| b.get(*k).map(|v| (k.to_string(), v.clone()))).collect()
}

fn owner_token(p: &Person) -> String {
    let name: String = p.name.chars().map(|c| if matches!(c, '[' | ']' | '\n' | '\r') { ' ' } else { c }).collect();
    let name = slice16(js_trim(&format::collapse(&name)), 80);
    format!("@[{}](user:{})", if name.is_empty() { "Someone" } else { &name }, p.id)
}

impl Engine {
    /// Where a project's canvas is editable: every local one, unless the project is read-only.
    fn import_editable(&self, canvas: &str) -> bool {
        !self.project_read_only(&self.placement(canvas))
    }

    /// What an import would do (`dry_run`), or does it.
    fn import_run(&self, project: &str, input: &Input, dry_run: bool, fetched: Option<Source>) -> Result<Value, Refusal> {
        if !self.all_projects().iter().any(|p| p.id == project) {
            return Err(refuse(404, "No such project"));
        }
        let may_create = !self.project_read_only(project);
        if !may_create && input.canvas_id.is_none() {
            return Err(refuse(403, "That project is read-only for you"));
        }
        let (stash_id, source) = self.import_stash(project, input, fetched)?;
        let (read, source_id, file_name): (Read, String, Option<String>) = match &source {
            Source::Github { issues, more, repo, query } => {
                let mut read = reader::read_host_issues(issues);
                if *more {
                    read.warnings
                        .insert(0, format!("Only the first {MAX_ITEMS} issues are read: narrow it with a label or milestone."));
                }
                if read.items.is_empty() {
                    return Err(refuse(404, format!("{repo} has no {query}")));
                }
                (read, format!("github:{}", repo.to_lowercase()), None)
            }
            Source::Csv { text, file_name } => {
                let read = reader::read_tracker_csv(text, input.source.as_deref().filter(|s| *s != "github"), input.columns.as_ref())
                    .map_err(|e| refuse(400, format!("Couldn't read that CSV: {e}")))?;
                let id = read.source.to_string();
                (read, id, file_name.clone())
            }
        };
        let label = reader::source_label(read.source);
        let mut warnings = read.warnings.clone();
        let (me, my_name) = self.me();

        let prior_rows = self.prior_imports(project, &source_id);
        let mut docs: HashMap<String, Option<FolderDoc>> = HashMap::new();
        let doc_of = |id: &str, docs: &mut HashMap<String, Option<FolderDoc>>| -> Option<FolderDoc> {
            docs.entry(id.to_string())
                .or_insert_with(|| if self.canvas_folder(id).is_some() { self.current_doc(id) } else { None })
                .clone()
        };
        let block_of = |p: &Prior, docs: &mut HashMap<String, Option<FolderDoc>>| -> Option<Map<String, Value>> {
            let d = doc_of(&p.canvas, docs)?;
            format::blocks(&d.manifest)
                .into_iter()
                .find(|b| b.get("id").and_then(Value::as_str) == Some(&p.node))
                .cloned()
        };
        let mut live: Vec<(String, &Prior)> = vec![];
        for (k, p) in &prior_rows {
            if block_of(p, &mut docs).is_some() {
                live.push((k.clone(), p));
            }
        }
        let is_live = |k: &str| live.iter().any(|(x, _)| x == k);

        // Where new items go
        let (target_canvas, target_title, is_new) = if let Some(c) = &input.canvas_id {
            let Some(d) = doc_of(c, &mut docs) else {
                return Err(refuse(404, "No such canvas"));
            };
            if self.placement(c) != project {
                return Err(refuse(400, "That canvas is in another project"));
            }
            if !self.import_editable(c) {
                return Err(refuse(403, "You can only import into canvases you can edit"));
            }
            (
                Some(c.clone()),
                d.manifest.get("title").and_then(Value::as_str).unwrap_or("").to_string(),
                false,
            )
        } else {
            let mut counts: Vec<(String, usize)> = vec![];
            for (_, p) in &live {
                match counts.iter_mut().find(|(c, _)| *c == p.canvas) {
                    Some(e) => e.1 += 1,
                    None => counts.push((p.canvas.clone(), 1)),
                }
            }
            counts.sort_by_key(|a| std::cmp::Reverse(a.1));
            let home = counts.iter().find(|(c, _)| self.import_editable(c)).map(|(c, _)| c.clone());
            let asked = input.title.as_deref().map(js_trim).filter(|t| !t.is_empty());
            match home {
                Some(h) if asked.is_none() => {
                    let t = doc_of(&h, &mut docs)
                        .and_then(|d| d.manifest.get("title").and_then(Value::as_str).map(str::to_string))
                        .unwrap_or_default();
                    (Some(h), t, false)
                }
                _ => {
                    if !may_create {
                        return Err(refuse(403, "That project is read-only for you"));
                    }
                    let named = asked
                        .map(str::to_string)
                        .or_else(|| file_name.as_deref().map(stem).filter(|s| !s.is_empty()))
                        .unwrap_or_else(|| format!("{label} import"));
                    (None, slice16(&named, 200), true)
                }
            }
        };
        let mut earlier: Vec<Value> = vec![];
        let mut earlier_titles: HashMap<String, String> = HashMap::new();
        for (_, p) in &live {
            if let Some(e) = earlier.iter_mut().find(|e| e["canvasId"] == p.canvas.as_str()) {
                e["items"] = json!(e["items"].as_u64().unwrap_or(0) + 1);
            } else {
                let title = doc_of(&p.canvas, &mut docs)
                    .and_then(|d| d.manifest.get("title").and_then(Value::as_str).map(str::to_string))
                    .unwrap_or_default();
                earlier_titles.insert(p.canvas.clone(), title.clone());
                earlier.push(json!({ "canvasId": p.canvas, "title": title, "items": 1, "editable": self.import_editable(&p.canvas) }));
            }
        }

        // Owners come from those who can open the canvas
        let everyone = self.people();
        let candidates = everyone.clone();
        let mut people: Vec<Matched> = vec![];
        for i in &read.items {
            let Some(a) = &i.assignee else { continue };
            if let Some(p) = people.iter_mut().find(|p| p.0 == *a) {
                p.1 += 1;
                continue;
            }
            let found = match input.owners.get(a) {
                Some(chosen) => candidates.iter().find(|c| c.id == *chosen).map(|c| (c.id.clone(), "chosen")),
                None => rules::match_person(a, &candidates).map(|(p, how)| (p.id.clone(), how)),
            };
            people.push((a.clone(), 1, found));
        }
        let unmatched: Vec<&Matched> = people.iter().filter(|p| p.2.is_none()).collect();
        if !unmatched.is_empty() {
            warnings.push(format!(
                "No owner for {}: no one who can open the canvas matches. Pick someone, or leave them without an owner.",
                if unmatched.len() == 1 {
                    format!("“{}”", unmatched[0].0)
                } else {
                    format!("{} assignees", unmatched.len())
                }
            ));
        }

        // Statuses and priorities
        let mut statuses: Vec<(String, usize, String)> = vec![];
        for i in &read.items {
            let name = if i.status.is_empty() { "No status".to_string() } else { i.status.clone() };
            match statuses.iter_mut().find(|s| s.0 == name) {
                Some(s) => s.1 += 1,
                None => {
                    let state = input
                        .states
                        .get(&name)
                        .cloned()
                        .unwrap_or_else(|| rules::default_state(&i.status, i.category).to_string());
                    statuses.push((name, 1, state));
                }
            }
        }
        let mut priorities: Vec<(String, usize, String)> = vec![];
        for i in &read.items {
            let Some(p) = &i.priority else { continue };
            match priorities.iter_mut().find(|x| x.0 == *p) {
                Some(x) => x.1 += 1,
                None => {
                    let v = input
                        .priorities
                        .get(p)
                        .cloned()
                        .unwrap_or_else(|| rules::default_priority(p, read.source).to_string());
                    priorities.push((p.clone(), 1, v));
                }
            }
        }
        let state_of = |i: &Item| -> String {
            let name = if i.status.is_empty() { "No status" } else { i.status.as_str() };
            statuses.iter().find(|s| s.0 == name).map(|s| s.2.clone()).unwrap_or_default()
        };

        // Milestones: the project's, or made when asked
        let can_edit_milestones = !self.project_read_only(project);
        let mut wanted: Vec<(String, Wanted)> = vec![];
        for i in &read.items {
            if state_of(i) == "skip" {
                continue;
            }
            let Some(name) = &i.release else { continue };
            let k = name.to_lowercase();
            if let Some((_, w)) = wanted.iter_mut().find(|(x, _)| *x == k) {
                w.items += 1;
                continue;
            }
            let found = self.milestone_find(project, name);
            let ask: Option<(Option<String>, Option<String>)> = match &input.create {
                Create::No => None,
                Create::All => Some((None, None)),
                Create::List(l) => l.iter().find(|m| m.0.to_lowercase() == k).map(|m| (m.1.clone(), m.2.clone())),
            };
            let due = ask.as_ref().and_then(|a| a.1.clone()).or_else(|| i.release_due.clone());
            let start = ask.as_ref().and_then(|a| a.0.clone());
            wanted.push((
                k,
                Wanted {
                    name: found.as_ref().map_or_else(|| name.clone(), |f| f.name.clone()),
                    items: 1,
                    exists: found.is_some(),
                    closed: found.as_ref().is_some_and(|f| f.closed_at.is_some()),
                    due,
                    start,
                    create: found.is_none() && ask.is_some() && can_edit_milestones,
                    can_create: found.is_none() && can_edit_milestones,
                },
            ));
        }
        let mut milestones_made: Vec<String> = vec![];
        if !dry_run {
            for (_, m) in wanted.iter_mut() {
                if !m.create {
                    continue;
                }
                let made = self.milestone_create(
                    project,
                    &MilestoneInput {
                        name: Some(m.name.clone()),
                        start: m.start.clone().map(Some),
                        due: m.due.clone().map(Some),
                        ..Default::default()
                    },
                );
                match made {
                    Ok(_) => {
                        milestones_made.push(m.name.clone());
                        m.exists = true;
                    }
                    Err((_, msg)) => {
                        warnings.push(format!("Couldn't make {}: {msg}", m.name));
                        m.create = false;
                    }
                }
            }
        }
        let usable = |name: Option<&String>| -> Option<String> {
            let key = name?.to_lowercase();
            let w = &wanted.iter().find(|(k, _)| *k == key)?.1;
            (w.exists || w.create).then(|| w.name.clone())
        };
        let dropped: Vec<&str> = wanted.iter().filter(|(_, m)| !m.exists && !m.create).map(|(_, m)| m.name.as_str()).collect();
        if !dropped.is_empty() {
            warnings.push(format!(
                "{} {} of this project: {}.",
                dropped.join(", "),
                if dropped.len() == 1 { "isn't a milestone" } else { "aren't milestones" },
                if can_edit_milestones {
                    "make them here, or the items go without"
                } else {
                    "the items go without"
                }
            ));
        }

        // Each item: new, an update of what an earlier import made, or left as it is
        let mut plan: Vec<Planned> = vec![];
        let mut node_of_key: HashMap<String, String> = HashMap::new();
        for (k, p) in &live {
            node_of_key.insert(k.clone(), p.node.clone());
        }
        for item in &read.items {
            let state = state_of(item);
            let base = |change: &'static str, node: Option<String>, canvas: Option<String>| Planned {
                item: item.clone(),
                change,
                node,
                canvas,
                title: item.title.clone(),
                body: rules::import_body(item, read.source, input.link_pattern.as_deref(), read.keyless),
                facts: Facts::new(),
                owner_name: None,
                fields: vec![],
                kept: vec![],
                patch: None,
            };
            let prior = prior_rows.get(&item.key);
            if state == "skip" {
                plan.push(base("skip", None, None));
            } else if prior.is_some() && !is_live(&item.key) {
                plan.push(base("gone", None, None));
            } else if let Some(p) = prior {
                plan.push(base("same", Some(p.node.clone()), Some(p.canvas.clone())));
            } else {
                let node = new_id();
                node_of_key.insert(item.key.clone(), node.clone());
                plan.push(base("add", Some(node), target_canvas.clone()));
            }
        }
        let key_of_alt: HashMap<String, String> = read.items.iter().filter_map(|i| i.alt_id.clone().map(|a| (a, i.key.clone()))).collect();
        let resolve = |raw: &str| key_of_alt.get(raw).cloned().unwrap_or_else(|| raw.to_string());
        let mut blockers_of: HashMap<String, Vec<String>> = HashMap::new();
        for i in &read.items {
            for b in &i.blocks {
                let e = blockers_of.entry(resolve(b)).or_default();
                if !e.contains(&i.key) {
                    e.push(i.key.clone());
                }
            }
        }
        let mut missing_refs: Vec<String> = vec![];
        let ref_of = |raw: Option<&str>, me_key: &str, missing: &mut Vec<String>| -> Option<String> {
            let key = resolve(raw?);
            if key == me_key {
                return None;
            }
            let node = node_of_key.get(&key).cloned();
            if node.is_none() && !missing.contains(&key) {
                missing.push(key);
            }
            node
        };
        let by_id: HashMap<String, &Person> = everyone.iter().map(|p| (p.id.clone(), p)).collect();
        for p in plan.iter_mut() {
            if p.change == "skip" || p.change == "gone" {
                continue;
            }
            let i = p.item.clone();
            let owner = i
                .assignee
                .as_ref()
                .and_then(|a| people.iter().find(|x| x.0 == *a))
                .and_then(|x| x.2.as_ref())
                .map(|x| x.0.clone());
            let person = owner.as_ref().and_then(|o| by_id.get(o)).copied();
            let prio = i
                .priority
                .as_ref()
                .and_then(|x| priorities.iter().find(|y| y.0 == *x))
                .map_or("none".to_string(), |y| y.2.clone());
            let ms: Vec<String> = usable(i.release.as_ref()).into_iter().collect();
            let mut blockers: Vec<String> = vec![];
            let listed: Vec<String> = i.blocked_by.clone();
            let from_others: Vec<String> = blockers_of.get(&i.key).cloned().unwrap_or_default();
            for b in listed.iter().chain(from_others.iter()) {
                if let Some(n) = ref_of(Some(b), &i.key, &mut missing_refs)
                    && !blockers.contains(&n)
                {
                    blockers.push(n);
                }
            }
            blockers.truncate(20);
            let parent = ref_of(i.parent.as_deref(), &i.key, &mut missing_refs);
            let mut f = Facts::new();
            f.insert("state".into(), json!(state_of(&i)));
            if let Some(pe) = person {
                f.insert("owner".into(), json!(owner_token(pe)));
            }
            if prio != "none" {
                f.insert("priority".into(), json!(prio));
            }
            if let Some(e) = i.estimate {
                f.insert("estimate".into(), jnum(e));
            }
            if !i.labels.is_empty() {
                f.insert("labels".into(), json!(i.labels));
            }
            if let Some(s) = &i.start {
                f.insert("start".into(), json!(s));
            }
            if let Some(d) = &i.due {
                f.insert("due".into(), json!(d));
            }
            if !ms.is_empty() {
                f.insert("milestones".into(), json!(ms));
            }
            if let Some(pa) = parent {
                f.insert("parent".into(), json!(pa));
            }
            if !blockers.is_empty() {
                f.insert("blockedBy".into(), json!(blockers));
            }
            p.facts = f;
            p.owner_name = person.map(|x| x.name.clone());
            if p.change != "same" {
                continue;
            }
            let prior = prior_rows.get(&i.key).expect("a prior");
            let Some(block) = block_of(prior, &mut docs) else { continue };
            let d = doc_of(&prior.canvas, &mut docs).expect("a doc");
            let last = Last {
                title: prior.data["title"].as_str().unwrap_or("").to_string(),
                hash: prior.data["hash"].as_str().unwrap_or("").to_string(),
                facts: prior.data["facts"].as_object().cloned().unwrap_or_default(),
            };
            let now_title = block.get("text").and_then(|t| t.get("title")).and_then(Value::as_str).unwrap_or("").to_string();
            let now_text = d.bodies.get(block.get("id").and_then(Value::as_str).unwrap_or("")).cloned().unwrap_or_default();
            let now_facts = facts_of(&block);
            let c = rules::import_changes(
                &last,
                &Side {
                    title: &p.title,
                    text: &p.body,
                    facts: &p.facts,
                },
                &Side {
                    title: &now_title,
                    text: &now_text,
                    facts: &now_facts,
                },
            );
            if !c.kept.is_empty() {
                p.kept = c.kept.clone();
            }
            if c.changed.is_empty() {
                continue;
            }
            p.change = "update";
            p.fields = c.changed;
            p.patch = Some(Patch {
                title: c.title,
                text: c.text,
                track: c.facts,
            });
        }
        if !missing_refs.is_empty() {
            warnings.push(format!(
                "{}{}: named as a parent or blocker but neither in this import nor imported before, so left out.",
                missing_refs.iter().take(5).cloned().collect::<Vec<_>>().join(", "),
                if missing_refs.len() > 5 {
                    format!(" and {} more", missing_refs.len() - 5)
                } else {
                    String::new()
                }
            ));
        }
        let gone = plan.iter().filter(|p| p.change == "gone").count();
        if gone > 0 {
            warnings.push(format!(
                "{gone} item{} imported before and deleted here since: left out.",
                if gone == 1 { " was" } else { "s were" }
            ));
        }

        // The new notes' layout, epics framed with their children
        let now = crate::native::db::iso_now();
        let add_keys: HashSet<&str> = plan.iter().filter(|p| p.change == "add").map(|p| p.item.key.as_str()).collect();
        let laid_notes: Vec<LaidNote> = plan
            .iter()
            .filter(|p| p.change == "add")
            .map(|p| {
                let parent_key = p.item.parent.as_ref().map(|x| resolve(x)).filter(|k| add_keys.contains(k.as_str()));
                LaidNote {
                    id: p.node.clone().unwrap_or_default(),
                    key: p.item.key.clone(),
                    title: p.title.clone(),
                    body: p.body.clone(),
                    facts: p.facts.clone(),
                    parent_key,
                }
            })
            .collect();
        let rest = if is_new { format!("{label} items") } else { format!("Imported from {label}") };
        let (blocks, groups, bodies) = rules::import_layout(&laid_notes, &rest, &now);

        let mut counts = json!({ "add": 0, "update": 0, "same": 0, "gone": 0, "skip": 0, "kept": 0 });
        for p in &plan {
            counts[p.change] = json!(counts[p.change].as_u64().unwrap_or(0) + 1);
            if !p.kept.is_empty() {
                counts["kept"] = json!(counts["kept"].as_u64().unwrap_or(0) + 1);
            }
        }
        let key_of_node: HashMap<String, String> = node_of_key.iter().map(|(k, n)| (n.clone(), k.clone())).collect();
        let order = |c: &str| match c {
            "add" | "update" => 0,
            "same" => 1,
            "gone" => 2,
            _ => 3,
        };
        let mut sorted: Vec<&Planned> = plan.iter().collect();
        sorted.sort_by_key(|p| order(p.change));
        let rows_out: Vec<Value> = sorted
            .iter()
            .take(MAX_ROWS)
            .map(|p| {
                let mut r = Map::new();
                r.insert("key".into(), json!(p.item.key));
                r.insert("title".into(), json!(p.title));
                r.insert("change".into(), json!(p.change));
                if !p.fields.is_empty() {
                    r.insert("fields".into(), json!(p.fields));
                }
                if !p.kept.is_empty() {
                    r.insert("kept".into(), json!(p.kept));
                }
                if let Some(s) = p.facts.get("state") {
                    r.insert("state".into(), s.clone());
                }
                if let Some(o) = &p.owner_name {
                    r.insert("owner".into(), json!(o));
                }
                for k in ["priority", "estimate", "labels", "due", "milestones"] {
                    if let Some(v) = p.facts.get(k) {
                        r.insert(k.into(), v.clone());
                    }
                }
                if let Some(Value::String(pa)) = p.facts.get("parent") {
                    r.insert("parent".into(), json!(key_of_node.get(pa).cloned().unwrap_or_else(|| pa.clone())));
                }
                if let Some(Value::Array(b)) = p.facts.get("blockedBy") {
                    r.insert(
                        "blockedBy".into(),
                        json!(
                            b.iter()
                                .filter_map(Value::as_str)
                                .map(|n| key_of_node.get(n).cloned().unwrap_or_else(|| n.to_string()))
                                .collect::<Vec<_>>()
                        ),
                    );
                }
                if let Some(u) = &p.item.url {
                    r.insert("url".into(), json!(u));
                }
                if let Some(c) = &p.canvas
                    && Some(c) != target_canvas.as_ref()
                    && let Some(t) = earlier_titles.get(c)
                {
                    r.insert("canvasTitle".into(), json!(t));
                }
                Value::Object(r)
            })
            .collect();

        let mut people_out: Vec<&Matched> = people.iter().collect();
        people_out.sort_by(|a, b| (a.2.is_some() as u8).cmp(&(b.2.is_some() as u8)).then(b.1.cmp(&a.1)));
        let mut target = Map::new();
        if let Some(c) = &target_canvas {
            target.insert("canvasId".into(), json!(c));
        }
        target.insert("title".into(), json!(target_title));
        target.insert("isNew".into(), json!(is_new));
        let mut preview = Map::new();
        preview.insert("stash".into(), json!(stash_id));
        preview.insert("source".into(), json!(read.source));
        if let (Some(cols), Some(map)) = (&read.columns, &read.mapping) {
            preview.insert("columns".into(), json!(cols));
            preview.insert("mapping".into(), Value::Object(map.iter().map(|(k, v)| (k.to_string(), json!(v))).collect()));
        }
        if let Some(l) = &input.link_pattern {
            preview.insert("linkPattern".into(), json!(l));
        }
        if let Some(h) = reader::link_hint(read.source) {
            preview.insert("linkHint".into(), json!(h));
        }
        preview.insert("total".into(), json!(read.items.len()));
        preview.insert("target".into(), Value::Object(target));
        preview.insert("earlier".into(), json!(earlier));
        preview.insert("counts".into(), counts.clone());
        preview.insert(
            "statuses".into(),
            json!(statuses.iter().map(|s| json!({ "name": s.0, "items": s.1, "state": s.2 })).collect::<Vec<_>>()),
        );
        preview.insert(
            "priorities".into(),
            json!(
                priorities
                    .iter()
                    .map(|s| json!({ "name": s.0, "items": s.1, "priority": s.2 }))
                    .collect::<Vec<_>>()
            ),
        );
        preview.insert(
            "people".into(),
            json!(
                people_out
                    .iter()
                    .map(|p| {
                        let mut v = json!({ "name": p.0, "items": p.1 });
                        if let Some((id, how)) = &p.2 {
                            v["userId"] = json!(id);
                            v["how"] = json!(how);
                        }
                        v
                    })
                    .collect::<Vec<_>>()
            ),
        );
        preview.insert(
            "candidates".into(),
            json!(
                candidates
                    .iter()
                    .map(|c| {
                        let mut v = json!({ "id": c.id, "name": c.name });
                        if !c.email.is_empty() {
                            v["email"] = json!(c.email);
                        }
                        v
                    })
                    .collect::<Vec<_>>()
            ),
        );
        preview.insert(
            "milestones".into(),
            json!(
                wanted
                    .iter()
                    .map(|(_, m)| {
                        let mut v = json!({ "name": m.name, "kind": "release", "items": m.items, "exists": m.exists });
                        if m.closed {
                            v["closed"] = json!(true);
                        }
                        if let Some(d) = &m.due {
                            v["due"] = json!(d);
                        }
                        if m.create {
                            v["create"] = json!(true);
                        }
                        v["canCreate"] = json!(m.can_create);
                        v
                    })
                    .collect::<Vec<_>>()
            ),
        );
        preview.insert("rows".into(), json!(rows_out));
        preview.insert("frames".into(), json!(groups.len()));
        preview.insert("warnings".into(), json!(warnings));
        if dry_run {
            return Ok(Value::Object(preview));
        }
        let n = |k: &str| counts[k].as_u64().unwrap_or(0);
        if n("add") == 0 && n("update") == 0 && !plan.iter().any(|p| p.change == "same") {
            return Err(refuse(
                400,
                if n("gone") > 0 {
                    "Every item was imported before and deleted here since: nothing to bring in"
                } else {
                    "Every item is left out by its status: nothing to bring in"
                },
            ));
        }

        // Writing: a new canvas from files, or one live write per canvas
        let mut canvas_id = target_canvas.clone();
        let mut canvas_title = target_title.clone();
        let mut held: Vec<String> = vec![];
        let adds: Vec<&Planned> = plan.iter().filter(|p| p.change == "add").collect();
        let updates: Vec<&Planned> = plan.iter().filter(|p| p.change == "update").collect();
        let mut owned: Vec<(String, String, Vec<String>)> = vec![];
        let mut tell = |canvas: &str, node: &str, owner: Option<&str>| {
            let id = owner.and_then(|o| track::owner_of(Some(o))).and_then(|(id, _)| id);
            if let Some(id) = id
                && id != me
            {
                match owned.iter_mut().find(|(p, c, _)| *p == id && c == canvas) {
                    Some(e) => e.2.push(node.to_string()),
                    None => owned.push((id, canvas.to_string(), vec![node.to_string()])),
                }
            }
        };
        let owner_of_facts = |f: &Facts| f.get("owner").and_then(Value::as_str).map(str::to_string);
        if is_new {
            if !adds.is_empty() {
                let mut manifest = format::new_manifest(&target_title, &now);
                manifest.insert("blocks".into(), Value::Array(blocks.iter().cloned().map(Value::Object).collect()));
                manifest.insert("groups".into(), Value::Array(groups.clone()));
                let folder_doc = FolderDoc {
                    manifest,
                    bodies: bodies.clone().into_iter().collect(),
                };
                let made = self.import_new_canvas(project, &folder_doc, &me)?;
                canvas_id = Some(made.0.clone());
                canvas_title = made.1;
                for p in &adds {
                    tell(&made.0, p.node.as_deref().unwrap_or(""), owner_of_facts(&p.facts).as_deref());
                }
            }
        } else if !adds.is_empty() {
            for p in &adds {
                tell(
                    canvas_id.as_deref().unwrap_or(""),
                    p.node.as_deref().unwrap_or(""),
                    owner_of_facts(&p.facts).as_deref(),
                );
            }
        }
        let mut by_canvas: Vec<(String, Vec<&Planned>)> = vec![];
        for p in &updates {
            let c = p.canvas.clone().unwrap_or_default();
            match by_canvas.iter_mut().find(|(x, _)| *x == c) {
                Some(e) => e.1.push(p),
                None => by_canvas.push((c, vec![p])),
            }
        }
        if !is_new
            && !adds.is_empty()
            && let Some(c) = &canvas_id
            && !by_canvas.iter().any(|(x, _)| x == c)
        {
            by_canvas.push((c.clone(), vec![]));
        }
        for (c, list) in &by_canvas {
            if !self.import_editable(c) {
                held.extend(list.iter().map(|p| p.item.key.clone()));
                warnings.push(format!(
                    "{} item{} on {} left as they are: you can't edit it.",
                    list.len(),
                    if list.len() == 1 { "" } else { "s" },
                    earlier_titles.get(c).cloned().unwrap_or_else(|| "another canvas".into())
                ));
                continue;
            }
            for p in list {
                if let Some(o) = p.patch.as_ref().and_then(|x| x.track.get("owner")).and_then(Value::as_str) {
                    tell(c, p.node.as_deref().unwrap_or(""), Some(o));
                }
            }
            let here = Some(c) == canvas_id.as_ref() && !is_new;
            let mut nodes: Vec<String> = vec![];
            if here {
                nodes.extend(adds.iter().filter_map(|p| p.node.clone()));
            }
            nodes.extend(list.iter().filter_map(|p| p.node.clone()));
            hush(c, &nodes, 120_000);
            let no_bodies: HashMap<String, String> = HashMap::new();
            let ups: Vec<(&str, &Patch)> = list.iter().filter_map(|p| Some((p.node.as_deref()?, p.patch.as_ref()?))).collect();
            let (h, missing) = self.import_write(
                c,
                if here { &blocks } else { &[] },
                if here { &bodies } else { &no_bodies },
                if here { &groups } else { &[] },
                &ups,
                (&me, &my_name),
            )?;
            for node in h.iter().chain(missing.iter()) {
                if let Some(k) = key_of_node.get(node) {
                    held.push(k.clone());
                }
            }
        }

        // What this import wrote, for the next run
        let at = now.clone();
        {
            let db = self.db.lock().expect("db");
            for p in &plan {
                if !["add", "update", "same"].contains(&p.change) || held.contains(&p.item.key) {
                    continue;
                }
                if p.change == "add" && canvas_id.is_none() {
                    continue;
                }
                let data = json!({ "title": p.title, "hash": rules::import_hash(&p.body), "facts": p.facts });
                let canvas = if p.change == "add" {
                    canvas_id.clone().unwrap_or_default()
                } else {
                    p.canvas.clone().unwrap_or_default()
                };
                let _ = db.execute(
                    "INSERT OR REPLACE INTO tracker_item (project_id, source, key, canvas_id, node_id, data, imported_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                    params![
                        project,
                        source_id,
                        p.item.key,
                        canvas,
                        p.node.clone().unwrap_or_default(),
                        crate::native::text::js_stringify(&data),
                        at
                    ],
                );
            }
        }

        // One notice per person and canvas for the items they now own
        for (person, c, nodes) in &owned {
            if nodes.iter().all(|n| held.contains(&key_of_node.get(n).cloned().unwrap_or_default())) {
                continue;
            }
            let title = if Some(c) == canvas_id.as_ref() {
                canvas_title.clone()
            } else {
                earlier_titles.get(c).cloned().unwrap_or_else(|| canvas_title.clone())
            };
            let text = if nodes.len() == 1 {
                plan.iter()
                    .find(|p| p.node.as_deref() == Some(nodes[0].as_str()))
                    .map_or("an item".to_string(), |p| p.title.clone())
            } else {
                format!("{} items from {label}", nodes.len())
            };
            self.notify(
                std::slice::from_ref(person),
                "assigned",
                json!({ "canvasId": c, "canvasTitle": title, "nodeId": nodes[0], "by": my_name, "count": nodes.len(), "text": text }),
            );
        }

        // Only updates, with a new canvas asked for: the result points at where they went
        if canvas_id.is_none() && !updates.is_empty() {
            canvas_id = updates[0].canvas.clone();
            canvas_title = canvas_id.as_ref().and_then(|c| earlier_titles.get(c).cloned()).unwrap_or(canvas_title);
        }
        let made = adds.len();
        let updated = updates.iter().filter(|p| !held.contains(&p.item.key)).count();
        preview.insert("warnings".into(), json!(warnings));
        preview.insert("done".into(), json!(true));
        preview.insert("canvasId".into(), json!(canvas_id.unwrap_or_default()));
        preview.insert("canvasTitle".into(), json!(canvas_title));
        preview.insert("made".into(), json!(made));
        preview.insert("updated".into(), json!(updated));
        preview.insert("held".into(), json!(held));
        preview.insert("milestonesMade".into(), json!(milestones_made));
        Ok(Value::Object(preview))
    }

    /// Whether the stash the input names is still kept.
    fn stash_kept(project: &str, input: &Input) -> bool {
        let all = stashes().lock().expect("stashes");
        input
            .stash
            .as_ref()
            .and_then(|id| all.get(id))
            .is_some_and(|s| s.project == project && s.at.elapsed() <= STASH)
    }

    /// A GitHub import's issues, read before the blocking part (none when the source is not GitHub or a stash holds them).
    async fn import_fetch(&self, project: &str, input: &Input) -> Result<Option<Source>, Refusal> {
        if input.source.as_deref() != Some("github") || Self::stash_kept(project, input) {
            return Ok(None);
        }
        if self.project_read_only(project) && input.canvas_id.is_none() {
            return Err(refuse(403, "That project is read-only for you"));
        }
        let (all, label, milestone) = &input.github;
        let state = if *all { "all" } else { "open" };
        let (issues, more, repo) = self
            .git_issues_for_import(project, state, label.as_deref(), milestone.as_deref(), MAX_ITEMS)
            .await
            .map_err(|m| refuse(409, m))?;
        let query = [
            Some(if *all { "all issues".to_string() } else { "open issues".to_string() }),
            label.as_ref().map(|l| format!("label {l}")),
            milestone.as_ref().map(|m| format!("milestone {m}")),
        ]
        .into_iter()
        .flatten()
        .collect::<Vec<_>>()
        .join(", ");
        Ok(Some(Source::Github {
            issues: issues.iter().map(reader::host_issue_of).collect(),
            more,
            repo,
            query,
        }))
    }

    /// The source of a run: the kept one, or the one sent or read (and kept for the next).
    fn import_stash(&self, project: &str, input: &Input, fetched: Option<Source>) -> Result<(String, Source), Refusal> {
        if let Some(id) = &input.stash
            && Self::stash_kept(project, input)
        {
            let mut all = stashes().lock().expect("stashes");
            let s = all.get_mut(id).expect("a stash");
            s.at = Instant::now();
            return Ok((id.clone(), s.source.clone()));
        }
        let source = if let Some(f) = fetched {
            f
        } else if input.source.as_deref() == Some("github") {
            return Err(refuse(404, "Lanka has no Git board here"));
        } else {
            let Some(text) = input.text.clone() else {
                return Err(if input.stash.is_some() {
                    refuse(410, "The preview expired: send the file again")
                } else {
                    refuse(400, "Send the CSV file’s text")
                });
            };
            if text.len() > MAX_BYTES {
                return Err(refuse(413, format!("A CSV file can be at most {} MB", MAX_BYTES / 1_000_000)));
            }
            Source::Csv {
                text,
                file_name: input.file_name.as_ref().map(|f| slice16(f, 200)),
            }
        };
        let mut all = stashes().lock().expect("stashes");
        let now = Instant::now();
        all.retain(|_, s| now.duration_since(s.at) <= STASH);
        let mut mine: Vec<(String, Instant)> = all.iter().filter(|(_, s)| s.project == project).map(|(k, s)| (k.clone(), s.at)).collect();
        mine.sort_by_key(|(_, at)| *at);
        while mine.len() >= STASHES_PER_PERSON {
            all.remove(&mine.remove(0).0);
        }
        let id = uuid::Uuid::new_v4().to_string();
        all.insert(
            id.clone(),
            Stash {
                project: project.to_string(),
                source: source.clone(),
                at: now,
            },
        );
        Ok((id, source))
    }

    fn prior_imports(&self, project: &str, source: &str) -> HashMap<String, Prior> {
        let db = self.db.lock().expect("db");
        let mut st = db
            .prepare("SELECT key, canvas_id, node_id, data FROM tracker_item WHERE project_id = ?1 AND source = ?2")
            .expect("a query");
        st.query_map(params![project, source], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?))
        })
        .map(|rows| {
            rows.flatten()
                .map(|(k, canvas, node, data)| {
                    (
                        k,
                        Prior {
                            canvas,
                            node,
                            data: serde_json::from_str(&data).unwrap_or(Value::Null),
                        },
                    )
                })
                .collect()
        })
        .unwrap_or_default()
    }

    /// `writeImported`: a new canvas folder in the project, owned and placed.
    fn import_new_canvas(&self, project: &str, doc: &FolderDoc, person: &str) -> Result<(String, String), Refusal> {
        let Some(p) = self.all_projects().into_iter().find(|p| p.id == project) else {
            return Err(refuse(403, "That project is read-only for you"));
        };
        let entry = {
            let mut f = self.folders.lock().expect("folders");
            let folder = f.project_folder(&p.id, &p.name).map_err(|e| refuse(500, e.to_string()))?;
            f.create_with(&folder, doc, |_| {}).map_err(|e| refuse(500, e))?
        };
        let id = entry["id"].as_str().unwrap_or("").to_string();
        let _ = self
            .db
            .lock()
            .expect("db")
            .execute("INSERT OR IGNORE INTO canvas_owner (canvas_id, user_id) VALUES (?1, ?2)", [&id, person]);
        self.place(&id, &p.id);
        self.index_folder(entry["folder"].as_str().unwrap_or(""));
        self.library_event();
        Ok((id, entry["title"].as_str().unwrap_or("").to_string()))
    }

    /// `apiImport`: new notes and frames moved together to free room right of what is there, and updates of notes an
    /// import made before, in one write. Returns the notes held (someone is editing them) and the gone ones.
    fn import_write(
        &self,
        canvas: &str,
        blocks: &[Map<String, Value>],
        bodies: &HashMap<String, String>,
        groups: &[Value],
        updates: &[(&str, &Patch)],
        who: (&str, &str),
    ) -> Result<(Vec<String>, Vec<String>), Refusal> {
        let known = self.heights(canvas);
        let now = format::iso_now_s();
        let mut missing: Vec<String> = vec![];
        let mut held: Vec<String> = vec![];
        let mut checkpoints: Vec<(String, String, String)> = vec![];
        let locked: HashSet<String> = self
            .locks
            .lock()
            .expect("locks")
            .list(canvas)
            .iter()
            .filter_map(|l| l["node"].as_str().map(str::to_string))
            .collect();
        let done = self
            .write_canvas(canvas, |d| {
                let mut folder = doc::folder_doc_from_ydoc(d, &now);
                if !blocks.is_empty() {
                    let occupied: Vec<Bx> = layout::boxes(d, &known);
                    let num = |b: &Map<String, Value>, k: &str| b.get(k).and_then(Value::as_f64).unwrap_or(0.0);
                    let left = blocks.iter().map(|b| num(b, "x")).fold(f64::INFINITY, f64::min);
                    let top = blocks.iter().map(|b| num(b, "y")).fold(f64::INFINITY, f64::min);
                    let w = blocks.iter().map(|b| num(b, "x") + num(b, "w")).fold(f64::NEG_INFINITY, f64::max) - left;
                    let h = blocks
                        .iter()
                        .map(|b| num(b, "y") + layout::estimate_note_height(bodies.get(b["id"].as_str().unwrap_or("")).map_or("", String::as_str), num(b, "w")))
                        .fold(f64::NEG_INFINITY, f64::max)
                        - top;
                    let at = if occupied.is_empty() {
                        (0.0, 0.0)
                    } else {
                        layout::free_spot_gap(&occupied, w, h, 120.0)
                    };
                    let mut z = format::blocks(&folder.manifest).iter().map(|b| num(b, "z")).fold(0.0, f64::max);
                    let list = folder.manifest.entry("blocks").or_insert_with(|| json!([]));
                    if let Value::Array(a) = list {
                        for b in blocks {
                            let mut b = b.clone();
                            z += 1.0;
                            b.insert("x".into(), jnum(num(&b, "x") - left + at.0));
                            b.insert("y".into(), jnum(num(&b, "y") - top + at.1));
                            b.insert("z".into(), jnum(z));
                            if let Some(body) = bodies.get(b["id"].as_str().unwrap_or("")) {
                                folder.bodies.insert(b["id"].as_str().unwrap_or("").to_string(), body.clone());
                            }
                            a.push(Value::Object(b));
                        }
                    }
                    if let Value::Array(a) = folder.manifest.entry("groups").or_insert_with(|| json!([])) {
                        a.extend(groups.iter().cloned());
                    }
                }
                for (node, patch) in updates {
                    let Some(b) = folder
                        .manifest
                        .get_mut("blocks")
                        .and_then(Value::as_array_mut)
                        .and_then(|a| a.iter_mut().filter_map(Value::as_object_mut).find(|b| b["id"] == *node))
                    else {
                        missing.push(node.to_string());
                        continue;
                    };
                    if locked.contains(*node) {
                        held.push(node.to_string());
                        continue;
                    }
                    for (k, v) in &patch.track {
                        if v.is_null() {
                            b.remove(k);
                        } else {
                            b.insert(k.clone(), v.clone());
                        }
                    }
                    if let Some(t) = &patch.title {
                        let mut text = b.get("text").and_then(Value::as_object).cloned().unwrap_or_default();
                        text.insert("title".into(), json!(t));
                        b.insert("text".into(), Value::Object(text));
                    }
                    if patch.text.is_some() || patch.title.is_some() {
                        let before = history::note_of(&doc::folder_doc_from_ydoc(d, &now), node);
                        if let Some((t, x)) = before {
                            checkpoints.push((node.to_string(), t, x));
                        }
                    }
                    if let Some(x) = &patch.text {
                        folder.bodies.insert(node.to_string(), x.clone());
                    }
                }
                doc::apply_folder_doc(d, &folder, ORIGIN_SERVER);
                self.edited_by(canvas, Some(who.0), who.1);
                let changed: Vec<String> = blocks
                    .iter()
                    .filter_map(|b| b["id"].as_str().map(str::to_string))
                    .chain(updates.iter().map(|(n, _)| n.to_string()).filter(|n| !held.contains(n) && !missing.contains(n)))
                    .collect();
                let mut seen: Vec<(String, String, String)> = vec![];
                for n in changed {
                    if let Some((t, x)) = history::note_of(&folder, &n) {
                        seen.push((n, t, x));
                    }
                }
                seen
            })
            .map_err(|e| refuse(500, e))?;
        for (node, title, text) in checkpoints {
            self.checkpoint(canvas, &node, &title, &text);
        }
        let db = self.db.lock().expect("db");
        for (node, title, text) in &done {
            history::record(
                &db,
                canvas,
                node,
                &Version {
                    source: "import",
                    user_id: Some(who.0),
                    user_name: who.1,
                    title,
                    text,
                },
                None,
            );
        }
        Ok((held, missing))
    }
}

/// The body of `POST /api/projects/:id/tracker-import`, as its schema reads it.
fn checked(v: &Value) -> Result<(Input, bool), Fail> {
    const KEYS: [&str; 14] = [
        "dryRun",
        "source",
        "text",
        "fileName",
        "stash",
        "columns",
        "github",
        "canvasId",
        "title",
        "visibility",
        "states",
        "priorities",
        "owners",
        "linkPattern",
    ];
    let Some(obj) = v.as_object() else {
        return Err(Fail::invalid("body must be object".into()));
    };
    if obj.keys().any(|k| !KEYS.contains(&k.as_str()) && k != "createMilestones") {
        return Err(Fail::invalid("body must NOT have additional properties".into()));
    }
    let text = |k: &str, max: usize| -> Result<Option<String>, Fail> {
        let Some(v) = obj.get(k) else { return Ok(None) };
        let s = match v {
            Value::String(s) => s.clone(),
            Value::Number(n) => n.to_string(),
            Value::Bool(b) => b.to_string(),
            _ => return Err(Fail::invalid(format!("body/{k} must be string"))),
        };
        if max > 0 && s.encode_utf16().count() > max {
            return Err(Fail::invalid(format!("body/{k} must NOT have more than {max} characters")));
        }
        Ok(Some(s))
    };
    let one_of = |name: String, s: &str, list: &[&str]| -> Result<(), Fail> {
        if list.contains(&s) {
            Ok(())
        } else {
            Err(Fail::invalid(format!("{name} must be equal to one of the allowed values")))
        }
    };
    let mut input = Input {
        text: text("text", 0)?,
        file_name: text("fileName", 300)?,
        stash: text("stash", 80)?,
        canvas_id: text("canvasId", 80)?,
        title: text("title", 200)?,
        link_pattern: text("linkPattern", 300)?,
        ..Input::default()
    };
    if let Some(s) = text("source", 0)? {
        one_of("body/source".into(), &s, &["jira", "linear", "csv", "github", "auto"])?;
        input.source = Some(s);
    }
    if let Some(s) = text("visibility", 0)? {
        one_of("body/visibility".into(), &s, &["private", "project"])?;
    }
    if let Some(g) = obj.get("github") {
        let Some(o) = g.as_object() else {
            return Err(Fail::invalid("body/github must be object".into()));
        };
        if o.keys().any(|k| !["state", "label", "milestone"].contains(&k.as_str())) {
            return Err(Fail::invalid("body/github must NOT have additional properties".into()));
        }
        let field = |k: &str| -> Result<Option<String>, Fail> {
            let Some(v) = o.get(k) else { return Ok(None) };
            let Some(s) = v.as_str() else {
                return Err(Fail::invalid(format!("body/github/{k} must be string")));
            };
            if s.encode_utf16().count() > 100 {
                return Err(Fail::invalid(format!("body/github/{k} must NOT have more than 100 characters")));
            }
            Ok(Some(slice16(js_trim(s), 100)).filter(|s| !s.is_empty()))
        };
        let all = match o.get("state") {
            None => false,
            Some(v) => match v.as_str() {
                Some("open") => false,
                Some("all") => true,
                Some(_) => return Err(Fail::invalid("body/github/state must be equal to one of the allowed values".into())),
                None => return Err(Fail::invalid("body/github/state must be string".into())),
            },
        };
        input.github = (all, field("label")?, field("milestone")?);
    }
    let map = |k: &str, max: usize, list: Option<&[&str]>, fields: Option<&[&str]>| -> Result<HashMap<String, String>, Fail> {
        let mut out = HashMap::new();
        let Some(v) = obj.get(k) else { return Ok(out) };
        let Some(o) = v.as_object() else {
            return Err(Fail::invalid(format!("body/{k} must be object")));
        };
        for (name, val) in o {
            if let Some(f) = fields
                && !f.contains(&name.as_str())
            {
                return Err(Fail::invalid(format!("body/{k} must NOT have additional properties")));
            }
            if name.encode_utf16().count() > 200 && fields.is_none() {
                return Err(Fail::invalid(format!("body/{k} must NOT have more than 200 characters")));
            }
            let at = format!("body/{k}/{name}");
            let Some(s) = val.as_str() else {
                return Err(Fail::invalid(format!("{at} must be string")));
            };
            if s.encode_utf16().count() > max {
                return Err(Fail::invalid(format!("{at} must NOT have more than {max} characters")));
            }
            if let Some(l) = list {
                one_of(at, s, l)?;
            }
            out.insert(name.clone(), s.to_string());
        }
        Ok(out)
    };
    input.columns = obj
        .contains_key("columns")
        .then(|| map("columns", 200, None, Some(&reader::FIELDS)))
        .transpose()?;
    input.states = map("states", 40, Some(&["not-planned", "planned", "in-progress", "done", "skip"]), None)?;
    input.priorities = map("priorities", 40, Some(&["very-high", "high", "medium", "low", "very-low", "none"]), None)?;
    input.owners = map("owners", 80, None, None)?;
    if let Some(c) = obj.get("createMilestones") {
        input.create = match c {
            Value::Array(a) => {
                if a.len() > 500 {
                    return Err(Fail::invalid("body/createMilestones must NOT have more than 500 items".into()));
                }
                let mut l = vec![];
                for (k, m) in a.iter().enumerate() {
                    let at = format!("body/createMilestones/{k}");
                    let Some(o) = m.as_object() else {
                        return Err(Fail::invalid(format!("{at} must be object")));
                    };
                    let Some(name) = o.get("name").and_then(Value::as_str) else {
                        return Err(Fail::invalid(format!("{at} must have required property 'name'")));
                    };
                    l.push((
                        name.to_string(),
                        o.get("start").and_then(Value::as_str).map(str::to_string),
                        o.get("due").and_then(Value::as_str).map(str::to_string),
                    ));
                }
                Create::List(l)
            }
            Value::String(s) if s == "all" => Create::All,
            _ => return Err(Fail::invalid("body/createMilestones must be array".into())),
        };
    }
    let dry = match obj.get("dryRun") {
        None => true,
        Some(Value::Bool(b)) => *b,
        Some(Value::String(s)) => s != "false",
        Some(_) => return Err(Fail::invalid("body/dryRun must be boolean".into())),
    };
    Ok((input, dry))
}

/// `POST /api/projects/:id/tracker-import`.
pub async fn route(State(e): Shared, Path(id): Path<String>, req: Request) -> Response<Body> {
    let (parts, b) = req.into_parts();
    let parsed = body::parse_limit(&parts.headers, b, BODY_LIMIT).await.and_then(|v| checked(&v));
    let (input, dry) = match parsed {
        Ok(x) => x,
        Err(f) => return f.reply(),
    };
    if !e.all_projects().iter().any(|p| p.id == id) {
        return reply(404, &json!({ "error": "No such project" }));
    }
    let fetched = match e.import_fetch(&id, &input).await {
        Ok(f) => f,
        Err((status, m)) => return reply(status, &json!({ "error": m })),
    };
    tokio::task::spawn_blocking(move || match e.import_run(&id, &input, dry, fetched) {
        Ok(v) => reply(200, &v),
        Err((status, m)) => reply(status, &json!({ "error": m })),
    })
    .await
    .expect("a blocking task")
}

impl Engine {
    /// `importTracker` (agent API): the body checked as the route checks it, `allow(dry_run)` for the token's powers, then the run.
    pub async fn agent_import_tracker(&self, project: &str, body: &Value, allow: impl FnOnce(bool) -> Result<(), Refusal>) -> Result<Value, Refusal> {
        let (input, dry) = checked(body).map_err(|f| (f.status, f.message))?;
        allow(dry)?;
        if !self.all_projects().iter().any(|p| p.id == project) {
            return Err(refuse(404, "No such project"));
        }
        let fetched = self.import_fetch(project, &input).await?;
        self.import_run(project, &input, dry, fetched)
    }
}
