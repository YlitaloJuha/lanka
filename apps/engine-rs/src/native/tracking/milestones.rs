//! `MilestoneService`: a project's milestones (its doc's `milestones`) with their progress over the items, what happened to
//! them (`milestone_event`) and each day's progress per canvas (`milestone_day`). A rename rewrites the items' names (as
//! "Lanka"), closing one can move its unfinished items to another, a delete takes the name off its items.

use super::docs::{self, Milestone, Patch};
use super::service::{MilestoneName, Query, find_milestone};
use crate::native::Engine;
use crate::native::canvas::format::{jnum, js_date_ms};
use crate::native::text::js_stringify;
use rusqlite::params;
use serde_json::{Map, Value, json};
use std::collections::HashMap;
use std::time::{Duration, Instant};

/// A refusal: status and message.
pub type Refusal = (u16, String);

thread_local! {
    static ACTOR: std::cell::RefCell<Option<String>> = const { std::cell::RefCell::new(None) };
}

/// Runs `f` with milestone changes written under `name` (an agent's "Claude (Ann)").
pub fn as_agent<R>(name: String, f: impl FnOnce() -> R) -> R {
    ACTOR.with(|a| *a.borrow_mut() = Some(name));
    let out = f();
    ACTOR.with(|a| *a.borrow_mut() = None);
    out
}

fn refuse(status: u16, m: impl Into<String>) -> Refusal {
    (status, m.into())
}

/// `milestoneState`.
fn state_of(m: &Milestone, today: &str) -> &'static str {
    if m.closed_at.is_some() {
        "closed"
    } else if m.start.as_deref().is_some_and(|s| !s.is_empty() && s > today) {
        "upcoming"
    } else {
        "current"
    }
}

fn days_between(a: &str, b: &str) -> i64 {
    let ms = |d: &str| js_date_ms(&format!("{d}T00:00:00.000Z")).unwrap_or(0);
    ((ms(b) - ms(a)) as f64 / 86_400_000.0).round() as i64
}

/// An item as progress counts it.
struct Progress {
    key: String,
    state: Option<String>,
    due: Option<String>,
    estimate: Option<f64>,
    blocked: bool,
    parent: Option<String>,
}

fn progress_item(i: &Value) -> Progress {
    let p = &i["parent"];
    let parent = (p["found"] == true && p["nodeId"].is_string()).then(|| {
        format!(
            "{}/{}/{}",
            p["canvasId"].as_str().unwrap_or(""),
            p["nodeId"].as_str().unwrap_or(""),
            p["key"].as_str().unwrap_or("")
        )
    });
    Progress {
        key: format!(
            "{}/{}/{}",
            i["canvasId"].as_str().unwrap_or(""),
            i["nodeId"].as_str().unwrap_or(""),
            i["key"].as_str().unwrap_or("")
        ),
        state: i["state"].as_str().map(str::to_string),
        due: i["due"].as_str().map(str::to_string),
        estimate: i["estimate"].as_f64(),
        blocked: i["blocked"] == true,
        parent,
    }
}

/// `milestoneProgress`: proposals left out; a parent's estimate counts only when none of its children has one.
fn progress(items: &[&Progress], all: &[&Progress], today: &str) -> Value {
    let counted: Vec<&&Progress> = items.iter().filter(|i| i.state.as_deref() != Some("not-planned")).collect();
    let whole: Vec<&&Progress> = all.iter().filter(|i| i.state.as_deref() != Some("not-planned")).collect();
    let by_key: HashMap<&str, &&Progress> = whole.iter().map(|i| (i.key.as_str(), *i)).collect();
    let split: std::collections::HashSet<&str> = whole
        .iter()
        .filter_map(|i| {
            (i.estimate.is_some() && i.parent.as_deref().is_some_and(|p| by_key.contains_key(p)))
                .then_some(i.parent.as_deref())
                .flatten()
        })
        .collect();
    let covered = |i: &Progress| {
        let mut p = i.parent.as_deref().and_then(|k| by_key.get(k));
        let mut depth = 0;
        while let Some(x) = p {
            if depth >= 12 {
                break;
            }
            if x.estimate.is_some() {
                return !split.contains(x.key.as_str());
            }
            p = x.parent.as_deref().and_then(|k| by_key.get(k));
            depth += 1;
        }
        false
    };
    let (mut n, mut done, mut ip, mut est, mut est_done, mut unest, mut late, mut blocked) = (0, 0, 0, 0.0, 0.0, 0, 0, 0);
    for i in counted {
        n += 1;
        if i.state.as_deref() == Some("done") {
            done += 1;
        }
        if i.state.as_deref() == Some("in-progress") {
            ip += 1;
        }
        if super::track::is_late(i.state.as_deref(), i.due.as_deref(), today) {
            late += 1;
        }
        if i.blocked && i.state.as_deref() != Some("done") {
            blocked += 1;
        }
        if split.contains(i.key.as_str()) {
            continue;
        }
        match i.estimate {
            None => unest += usize::from(!covered(i)),
            Some(e) => {
                est += e;
                if i.state.as_deref() == Some("done") {
                    est_done += e;
                }
            }
        }
    }
    let r = |x: f64| jnum((x * 100.0).round() / 100.0);
    json!({ "items": n, "done": done, "inProgress": ip, "estimate": r(est), "estimateDone": r(est_done), "unestimated": unest, "late": late, "blocked": blocked })
}

/// `cleanText`: spaces tidied, at most `max` characters, else null.
fn clean_text(v: Option<&str>, max: usize) -> Option<String> {
    let t = v?.split_whitespace().collect::<Vec<_>>().join(" ");
    let t = crate::native::text::slice16(&t, max);
    (!t.is_empty()).then_some(t)
}

/// What the routes send: a milestone's fields, `Some(None)` for null.
#[derive(Default)]
pub struct Input {
    pub name: Option<String>,
    pub start: Option<Option<String>>,
    pub due: Option<Option<String>>,
    pub tag: Option<Option<String>>,
    pub goal: Option<Option<String>>,
}

/// Renamed shapes whose refs wait to be rewritten: canvas, before, after, (note, from, to).
pub type Follow = (
    String,
    crate::native::canvas::format::FolderDoc,
    crate::native::canvas::format::FolderDoc,
    Vec<(String, String, String)>,
);

/// Snapshots waiting to be written, per project.
#[derive(Default)]
pub struct State {
    due: HashMap<String, Instant>,
    pub follow: Vec<Follow>,
}

impl Engine {
    fn milestones_in(&self, project: &str) -> Vec<Milestone> {
        self.project_doc(project)
            .map(|d| docs::milestones_of(&d.lock().expect("doc").doc))
            .unwrap_or_default()
    }

    /// Changes the project's doc; what the doc refuses is a 400.
    fn write_milestones<T>(&self, project: &str, f: impl FnOnce(&yrs::Doc) -> Result<T, String>) -> Result<T, Refusal> {
        let d = self.project_doc(project).ok_or_else(|| refuse(404, "No such project"))?;
        let mut live = d.lock().expect("doc");
        let out = f(&live.doc).map_err(|m| refuse(400, m))?;
        live.changed();
        Ok(out)
    }

    /// `names`: the project's milestones as item names resolve to them.
    pub fn milestone_names(&self, project: &str, today: &str) -> Vec<MilestoneName> {
        self.milestones_in(project)
            .into_iter()
            .map(|m| MilestoneName {
                state: state_of(&m, today).into(),
                id: m.id,
                name: m.name,
                kind: m.kind,
                aliases: m.aliases,
            })
            .collect()
    }

    pub(crate) fn estimate_unit(&self, project: &str) -> String {
        self.all_projects()
            .into_iter()
            .find(|p| p.id == project)
            .and_then(|p| p.estimate_unit)
            .filter(|u| u == "hours")
            .unwrap_or_else(|| "days".into())
    }

    fn view(&self, project: &str, m: &Milestone, progress: Value, today: &str, unit: &str) -> Value {
        let mut o = Map::new();
        o.insert("id".into(), json!(m.id));
        o.insert("projectId".into(), json!(project));
        o.insert("name".into(), json!(m.name));
        o.insert("kind".into(), json!(m.kind));
        for (k, v) in [("start", &m.start), ("due", &m.due), ("tag", &m.tag), ("goal", &m.goal)] {
            if let Some(v) = v.as_ref().filter(|v| !v.is_empty()) {
                o.insert(k.into(), json!(v));
            }
        }
        o.insert("state".into(), json!(state_of(m, today)));
        if let Some(d) = m.due.as_ref().filter(|d| !d.is_empty() && m.closed_at.is_none()) {
            o.insert("daysLeft".into(), json!(days_between(today, d)));
        }
        if let Some(c) = m.closed_at.as_ref().filter(|c| !c.is_empty()) {
            o.insert("closedAt".into(), json!(c));
        }
        if let Some((_, name)) = &m.closed_by {
            o.insert("closedBy".into(), json!(name));
        }
        if let Some((tag, url)) = &m.shipped {
            o.insert("shipped".into(), json!({ "tag": tag, "url": url }));
        }
        if !m.aliases.is_empty() {
            o.insert("aliases".into(), json!(m.aliases));
        }
        o.insert("progress".into(), progress);
        if unit != "days" {
            o.insert("estimateUnit".into(), json!(unit));
        }
        o.insert("createdAt".into(), json!(m.created_at.clone().unwrap_or_default()));
        o.insert(
            "updatedAt".into(),
            json!(m.updated_at.clone().or_else(|| m.created_at.clone()).unwrap_or_default()),
        );
        Value::Object(o)
    }

    pub(super) fn project_items(&self, project: &str, today: &str) -> Vec<Value> {
        self.track_list(
            &|_| true,
            &Query {
                project: Some(project.to_string()),
                ..Query::default()
            },
            "",
            today,
            true,
        )
    }

    fn progress_of(items: &[Value], today: &str) -> HashMap<String, Value> {
        let all: Vec<(Progress, Vec<String>)> = items
            .iter()
            .map(|i| {
                let ids = i["milestones"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|m| m["id"].as_str().map(str::to_string))
                    .collect();
                (progress_item(i), ids)
            })
            .collect();
        let mut by: Vec<(String, Vec<&Progress>)> = vec![];
        for (p, ids) in &all {
            for id in ids {
                match by.iter_mut().find(|(x, _)| x == id) {
                    Some(e) => e.1.push(p),
                    None => by.push((id.clone(), vec![p])),
                }
            }
        }
        by.into_iter().map(|(id, list)| (id, progress(&list, &list, today))).collect()
    }

    /// `list`: in the project's order (closed ones last, newest closed first), with progress.
    pub fn milestone_list(&self, project: &str, today: &str) -> Vec<Value> {
        let rows = self.milestones_in(project);
        if rows.is_empty() {
            return vec![];
        }
        let p = Self::progress_of(&self.project_items(project, today), today);
        let empty = progress(&[], &[], today);
        let unit = self.estimate_unit(project);
        let mut open = vec![];
        let mut closed = vec![];
        for m in &rows {
            let v = self.view(project, m, p.get(&m.id).cloned().unwrap_or_else(|| empty.clone()), today, &unit);
            if m.closed_at.is_some() { closed.push(v) } else { open.push(v) }
        }
        closed.sort_by(|a, b| b["closedAt"].as_str().unwrap_or("").cmp(a["closedAt"].as_str().unwrap_or("")));
        open.extend(closed);
        open
    }

    /// `find`: a milestone by id or name (any case, former names too).
    pub fn milestone_find(&self, project: &str, id_or_name: &str) -> Option<Milestone> {
        let all = self.milestones_in(project);
        if let Some(m) = all.iter().find(|m| m.id == id_or_name) {
            return Some(m.clone());
        }
        let names: Vec<MilestoneName> = all
            .iter()
            .map(|m| MilestoneName {
                id: m.id.clone(),
                name: m.name.clone(),
                kind: m.kind.clone(),
                state: String::new(),
                aliases: m.aliases.clone(),
            })
            .collect();
        let id = find_milestone(&names, id_or_name)?.id.clone();
        all.into_iter().find(|m| m.id == id)
    }

    /// `events`: what happened to a milestone, oldest first.
    pub fn milestone_events(&self, id: &str) -> Vec<Value> {
        let db = self.db.lock().expect("db");
        db.prepare("SELECT id, milestone_id, kind, data, by_name, at FROM milestone_event WHERE milestone_id = ?1 ORDER BY id")
            .and_then(|mut st| {
                st.query_map([id], |r| {
                    let mut v = json!({ "id": r.get::<_, i64>(0)?, "milestoneId": r.get::<_, String>(1)?, "kind": r.get::<_, String>(2)? });
                    if let Ok(Value::Object(d)) = serde_json::from_str::<Value>(&r.get::<_, String>(3)?) {
                        for (k, x) in d {
                            v[k] = x;
                        }
                    }
                    v["by"] = json!(r.get::<_, String>(4)?);
                    v["at"] = json!(r.get::<_, String>(5)?);
                    Ok(v)
                })
                .map(|r| r.flatten().collect())
            })
            .unwrap_or_default()
    }

    /// `days`: each day's progress per canvas, oldest first.
    pub fn milestone_days(&self, id: &str) -> Vec<Value> {
        let db = self.db.lock().expect("db");
        db.prepare("SELECT milestone_id, day, canvas_id, items, done, estimate, estimate_done, late, blocked FROM milestone_day WHERE milestone_id = ?1 ORDER BY day, canvas_id")
            .and_then(|mut st| {
                st.query_map([id], |r| {
                    Ok(json!({
                        "milestoneId": r.get::<_, String>(0)?, "day": r.get::<_, String>(1)?, "canvasId": r.get::<_, String>(2)?,
                        "items": r.get::<_, i64>(3)?, "done": r.get::<_, i64>(4)?, "estimate": jnum(r.get::<_, f64>(5)?),
                        "estimateDone": jnum(r.get::<_, f64>(6)?), "late": r.get::<_, i64>(7)?, "blocked": r.get::<_, i64>(8)?,
                    }))
                })
                .map(|r| r.flatten().collect())
            })
            .unwrap_or_default()
    }

    /// The person, or the agent they speak through while `as_agent` runs.
    fn actor(&self) -> (String, String) {
        let (id, name) = self.me();
        (id, ACTOR.with(|a| a.borrow().clone()).unwrap_or(name))
    }

    fn milestone_log(&self, id: &str, project: &str, kind: &str, data: Value, by: (Option<&str>, &str)) {
        let _ = self.db.lock().expect("db").execute(
            "INSERT INTO milestone_event (milestone_id, project_id, kind, data, by_id, by_name, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                id,
                project,
                kind,
                js_stringify(&data),
                by.0.filter(|b| !b.is_empty()),
                if by.1.is_empty() { "Someone" } else { by.1 },
                crate::native::db::iso_now()
            ],
        );
    }

    fn milestone_view(&self, project: &str, id: &str) -> Value {
        self.milestone_list(project, &super::today_iso())
            .into_iter()
            .find(|m| m["id"] == id)
            .unwrap_or(Value::Null)
    }

    /// `create`.
    pub fn milestone_create(&self, project: &str, input: &Input) -> Result<Value, Refusal> {
        let name =
            docs::track_milestone(input.name.as_deref().unwrap_or("")).ok_or_else(|| refuse(400, "A milestone’s name is 1 to 60 characters, no commas"))?;
        if name.to_lowercase() == "none" {
            return Err(refuse(400, "“none” means no milestone: pick another name"));
        }
        let all = self.milestones_in(project);
        if all.iter().any(|m| m.name.to_lowercase() == name.to_lowercase()) {
            return Err(refuse(409, format!("The project already has a milestone named {name}")));
        }
        if all.len() >= docs::MAX_PROJECT_MILESTONES {
            return Err(refuse(
                409,
                format!("A project keeps at most {} milestones: delete old ones first", docs::MAX_PROJECT_MILESTONES),
            ));
        }
        let date = |v: &Option<Option<String>>| v.clone().flatten().filter(|s| !s.is_empty()).map(|s| clean_date(&s));
        let (start, due) = (date(&input.start), date(&input.due));
        if let Some(p) = docs::dates_problem(start.as_deref(), due.as_deref()) {
            return Err(refuse(400, p));
        }
        let tag = clean_text(input.tag.clone().flatten().as_deref(), docs::MAX_MILESTONE_TAG);
        let goal = clean_text(input.goal.clone().flatten().as_deref(), docs::MAX_MILESTONE_GOAL);
        let (me, my_name) = self.actor();
        let at = crate::native::db::iso_now();
        let id = self.write_milestones(project, |d| {
            docs::add_milestone(
                d,
                &Patch {
                    name: Some(&name),
                    start: Some(start.clone()),
                    due: Some(due.clone()),
                    tag: Some(tag.as_deref()),
                    goal: Some(goal.as_deref()),
                },
                Some(&me),
                &at,
            )
        })?;
        self.milestone_log(&id, project, "created", json!({ "to": name }), (Some(&me), &my_name));
        if tag.is_some() {
            self.milestones_shipped(project);
        }
        self.milestones_changed(project);
        Ok(self.milestone_view(project, &id))
    }

    /// `update`: name, dates, tag and goal; a new name is written into the items that use the old one.
    pub fn milestone_update(&self, project: &str, id: &str, input: &Input) -> Result<Value, Refusal> {
        let r = self
            .milestones_in(project)
            .into_iter()
            .find(|m| m.id == id)
            .ok_or_else(|| refuse(404, "No such milestone in this project"))?;
        let name = match &input.name {
            None => r.name.clone(),
            Some(n) => {
                let n = docs::track_milestone(n).ok_or_else(|| refuse(400, "A milestone’s name is 1 to 60 characters, no commas"))?;
                if n.to_lowercase() == "none" {
                    return Err(refuse(400, "“none” means no milestone: pick another name"));
                }
                n
            }
        };
        if name != r.name
            && self
                .milestones_in(project)
                .iter()
                .any(|m| m.id != id && m.name.to_lowercase() == name.to_lowercase())
        {
            return Err(refuse(409, format!("The project already has a milestone named {name}")));
        }
        let pick = |v: &Option<Option<String>>, now: &Option<String>| match v {
            None => now.clone().filter(|s| !s.is_empty()),
            Some(None) => None,
            Some(Some(s)) => Some(clean_date(s)),
        };
        let (start, due) = (pick(&input.start, &r.start), pick(&input.due, &r.due));
        if let Some(p) = docs::dates_problem(start.as_deref(), due.as_deref()) {
            return Err(refuse(400, p));
        }
        let tag = match &input.tag {
            None => r.tag.clone(),
            Some(v) => clean_text(v.as_deref(), docs::MAX_MILESTONE_TAG),
        };
        let goal = match &input.goal {
            None => r.goal.clone(),
            Some(v) => clean_text(v.as_deref(), docs::MAX_MILESTONE_GOAL),
        };
        let (me, my_name) = self.actor();
        let by = (Some(me.as_str()), my_name.as_str());
        let at = crate::native::db::iso_now();
        self.write_milestones(project, |d| {
            docs::update_milestone(
                d,
                id,
                &Patch {
                    name: Some(&name),
                    start: Some(start.clone()),
                    due: Some(due.clone()),
                    tag: Some(tag.as_deref()),
                    goal: Some(goal.as_deref()),
                },
                &at,
            )
        })?;
        if name != r.name {
            self.milestone_log(id, project, "renamed", json!({ "from": r.name, "to": name }), by);
        }
        if tag.clone().unwrap_or_default() != r.tag.clone().unwrap_or_default() {
            let mut d = Map::new();
            if let Some(t) = &r.tag {
                d.insert("from".into(), json!(t));
            }
            if let Some(t) = &tag {
                d.insert("to".into(), json!(t));
            }
            self.milestone_log(id, project, "tag", Value::Object(d), by);
            self.milestones_shipped(project);
        }
        let span = |s: &Option<String>, d: &Option<String>| format!("{}…{}", s.clone().unwrap_or_default(), d.clone().unwrap_or_default());
        if span(&start, &due) != span(&r.start, &r.due) {
            self.milestone_log(id, project, "dates", json!({ "from": span(&r.start, &r.due), "to": span(&start, &due) }), by);
        }
        if name != r.name {
            let mut from = vec![r.name.clone()];
            from.extend(r.aliases.clone());
            self.milestone_rewrite(project, &from, Some(&name));
        }
        if span(&start, &due) != span(&r.start, &r.due) && r.closed_at.is_none() {
            let words = |s: &Option<String>, d: &Option<String>| match (s, d) {
                (Some(s), Some(d)) => format!("{s} to {d}"),
                (None, Some(d)) => format!("due {d}"),
                (Some(s), None) => format!("from {s}"),
                _ => "no dates".to_string(),
            };
            let text = format!("dates moved: {} (was {})", words(&start, &due), words(&r.start, &r.due));
            self.milestone_tell_owners(project, id, Some(&me), &my_name, &text, false);
        }
        self.milestones_changed(project);
        Ok(self.milestone_view(project, id))
    }

    /// `close`: with `moveTo`, its unfinished items move to that milestone.
    pub fn milestone_close(&self, project: &str, id: &str, move_to: Option<&str>) -> Result<Value, Refusal> {
        let all = self.milestones_in(project);
        let r = all
            .iter()
            .find(|m| m.id == id)
            .cloned()
            .ok_or_else(|| refuse(404, "No such milestone in this project"))?;
        if r.closed_at.is_some() {
            return Err(refuse(409, format!("{} is closed already", r.name)));
        }
        let target = match move_to {
            Some(t) => Some(
                all.iter()
                    .find(|m| m.id == t)
                    .cloned()
                    .ok_or_else(|| refuse(404, "No such milestone in this project"))?,
            ),
            None => None,
        };
        if target.as_ref().is_some_and(|t| t.id == id || t.closed_at.is_some()) {
            return Err(refuse(400, "Move its items to another open milestone"));
        }
        self.milestone_snapshot(project, &super::today_iso());
        let (me, my_name) = self.actor();
        let at = crate::native::db::iso_now();
        self.write_milestones(project, |d| docs::close_milestone(d, id, &at, (Some(me.clone()), my_name.clone())))?;
        self.milestone_log(
            id,
            project,
            "closed",
            target.as_ref().map_or(json!({}), |t| json!({ "to": t.name })),
            (Some(&me), &my_name),
        );
        let (mut moved, mut skipped) = (0, 0);
        if let Some(target) = &target {
            let mut mine = vec![r.name.to_lowercase()];
            mine.extend(r.aliases.iter().map(|a| a.to_lowercase()));
            for (row, names) in self.named_in(project, &mine) {
                if row.state.as_deref() == Some("done") {
                    continue;
                }
                let mut keep: Vec<String> = names
                    .into_iter()
                    .filter(|n| !mine.contains(&n.to_lowercase()))
                    .filter(|n| n.to_lowercase() != target.name.to_lowercase() && !all.iter().any(|m| m.name.to_lowercase() == n.to_lowercase()))
                    .collect();
                keep.push(target.name.clone());
                if self.write_item_milestones(&row.canvas_id, &row.node_id, &row.item_key, keep, (Some(&me), &my_name)) {
                    moved += 1;
                } else {
                    skipped += 1;
                }
            }
            if moved > 0 {
                self.milestone_log(id, project, "moved", json!({ "to": target.name, "count": moved }), (Some(&me), &my_name));
            }
        }
        self.milestones_changed(project);
        Ok(json!({ "moved": moved, "skipped": skipped, "milestone": self.milestone_view(project, id) }))
    }

    pub fn milestone_reopen(&self, project: &str, id: &str) -> Result<Value, Refusal> {
        let r = self
            .milestones_in(project)
            .into_iter()
            .find(|m| m.id == id)
            .ok_or_else(|| refuse(404, "No such milestone in this project"))?;
        if r.closed_at.is_none() {
            return Err(refuse(409, format!("{} is open", r.name)));
        }
        let at = crate::native::db::iso_now();
        self.write_milestones(project, |d| docs::reopen_milestone(d, id, &at))?;
        let (me, my_name) = self.actor();
        self.milestone_log(id, project, "reopened", json!({}), (Some(&me), &my_name));
        self.milestones_changed(project);
        Ok(self.milestone_view(project, id))
    }

    pub fn milestone_reorder(&self, project: &str, ids: &[String]) -> Result<(), Refusal> {
        self.write_milestones(project, |d| {
            docs::order_milestones(d, ids);
            Ok(())
        })?;
        self.milestones_changed(project);
        Ok(())
    }

    /// `remove`: with its history; items that name it lose the name.
    pub fn milestone_remove(&self, project: &str, id: &str) -> Result<Value, Refusal> {
        let r = self
            .milestones_in(project)
            .into_iter()
            .find(|m| m.id == id)
            .ok_or_else(|| refuse(404, "No such milestone in this project"))?;
        self.write_milestones(project, |d| docs::delete_milestone(d, id))?;
        {
            let db = self.db.lock().expect("db");
            let _ = db.execute("DELETE FROM milestone_event WHERE milestone_id = ?1", [id]);
            let _ = db.execute("DELETE FROM milestone_day WHERE milestone_id = ?1", [id]);
        }
        let mut names = vec![r.name.clone()];
        names.extend(r.aliases.clone());
        let items = self.milestone_rewrite(project, &names, None);
        self.milestones_changed(project);
        Ok(json!({ "items": items }))
    }

    /// Writes an item's milestone names; false when its note is being edited or is gone.
    fn write_item_milestones(&self, canvas: &str, node: &str, key: &str, names: Vec<String>, who: (Option<&str>, &str)) -> bool {
        let p = super::api_track::Patch {
            milestones: Some((!names.is_empty()).then_some(names)),
            ..Default::default()
        };
        matches!(self.api_track(canvas, node, key, &p, who), Ok("ok"))
    }

    /// `rewrite`: items naming one of `from` name `to` instead (or lose it); how many changed.
    fn milestone_rewrite(&self, project: &str, from: &[String], to: Option<&str>) -> usize {
        let old: Vec<String> = from.iter().map(|n| n.to_lowercase()).collect();
        let mut n = 0;
        for (row, names) in self.named_in(project, &old) {
            let mut keep: Vec<String> = names.into_iter().filter(|m| !old.contains(&m.to_lowercase())).collect();
            if let Some(t) = to {
                keep.push(t.to_string());
            }
            if self.write_item_milestones(&row.canvas_id, &row.node_id, &row.item_key, keep, (None, "Lanka")) {
                n += 1;
            }
        }
        n
    }

    /// `followed`: a window wrote milestones straight into the project doc; what the API's changes do besides, here too
    /// (history, the items that name it, the owners of its items when its dates move).
    pub fn milestones_followed(&self, project: &str, before: &[Milestone], after: &[Milestone]) {
        let (me, name) = self.me();
        let by = (Some(me.as_str()), name.as_str());
        let mut touched = false;
        let mut shipping = false;
        for a in after {
            match before.iter().find(|b| b.id == a.id) {
                None => {
                    self.milestone_log(&a.id, project, "created", json!({ "to": a.name }), by);
                    shipping |= a.tag.is_some();
                    touched = true;
                }
                Some(b) if b != a => {
                    if a.name != b.name {
                        self.milestone_log(&a.id, project, "renamed", json!({ "from": b.name, "to": a.name }), by);
                    }
                    if a.kind != b.kind {
                        self.milestone_log(&a.id, project, "kind", json!({ "from": b.kind, "to": a.kind }), by);
                    }
                    if a.tag.clone().unwrap_or_default() != b.tag.clone().unwrap_or_default() && a.shipped.is_none() {
                        let mut d = Map::new();
                        if let Some(t) = &b.tag {
                            d.insert("from".into(), json!(t));
                        }
                        if let Some(t) = &a.tag {
                            d.insert("to".into(), json!(t));
                        }
                        self.milestone_log(&a.id, project, "tag", Value::Object(d), by);
                        shipping = true;
                    }
                    let span = |m: &Milestone| format!("{}…{}", m.start.clone().unwrap_or_default(), m.due.clone().unwrap_or_default());
                    let moved = span(a) != span(b);
                    if moved {
                        self.milestone_log(&a.id, project, "dates", json!({ "from": span(b), "to": span(a) }), by);
                    }
                    if b.closed_at.is_some() && a.closed_at.is_none() {
                        self.milestone_log(&a.id, project, "reopened", json!({}), by);
                    }
                    if b.closed_at.is_none() && a.closed_at.is_some() {
                        self.milestone_log(&a.id, project, "closed", json!({}), by);
                    }
                    if a.name != b.name {
                        let mut from = vec![b.name.clone()];
                        from.extend(b.aliases.clone());
                        self.milestone_rewrite(project, &from, Some(&a.name));
                    }
                    if moved && a.closed_at.is_none() {
                        let words = |s: &Option<String>, d: &Option<String>| match (s, d) {
                            (Some(s), Some(d)) => format!("{s} to {d}"),
                            (None, Some(d)) => format!("due {d}"),
                            (Some(s), None) => format!("from {s}"),
                            _ => "no dates".to_string(),
                        };
                        let text = format!("dates moved: {} (was {})", words(&a.start, &a.due), words(&b.start, &b.due));
                        self.milestone_tell_owners(project, &a.id, Some(&me), &name, &text, false);
                    }
                    touched = true;
                }
                Some(_) => {}
            }
        }
        for b in before.iter().filter(|b| !after.iter().any(|a| a.id == b.id)) {
            {
                let db = self.db.lock().expect("db");
                let _ = db.execute("DELETE FROM milestone_event WHERE milestone_id = ?1", [&b.id]);
                let _ = db.execute("DELETE FROM milestone_day WHERE milestone_id = ?1", [&b.id]);
            }
            let mut names = vec![b.name.clone()];
            names.extend(b.aliases.clone());
            self.milestone_rewrite(project, &names, None);
            touched = true;
        }
        if shipping {
            self.milestones_shipped(project);
        }
        if touched {
            self.milestones_changed(project);
        }
    }

    /// `shipped`: an open milestone whose tag the linked repository has published closes as shipped (history by Git, its items' owners told).
    pub fn milestones_shipped(&self, project: &str) {
        let open: Vec<Milestone> = self
            .milestones_in(project)
            .into_iter()
            .filter(|m| m.closed_at.is_none() && m.tag.is_some())
            .collect();
        if open.is_empty() {
            return;
        }
        let Some(row) = self.git_row(project) else { return };
        let releases = self.git_releases_of(&row);
        let mut any = false;
        for m in open {
            let tag = m.tag.clone().unwrap_or_default();
            let Some(rel) = releases.iter().find(|r| r["tag"].as_str() == Some(tag.as_str())) else {
                continue;
            };
            self.milestone_snapshot(project, &super::today_iso());
            let at = crate::native::db::iso_now();
            let url = rel["url"].as_str().unwrap_or("");
            if self.write_milestones(project, |d| docs::ship_milestone(d, &m.id, &tag, url, &at)).is_err() {
                continue;
            }
            self.milestone_log(&m.id, project, "shipped", json!({ "to": tag }), (None, "Git"));
            self.milestone_tell_owners(project, &m.id, None, "Git", &format!("shipped: {tag} is out"), true);
            any = true;
        }
        if any {
            self.milestones_changed(project);
        }
    }

    /// A project's milestones changed: its snapshot soon, and open pages reload them.
    fn milestones_changed(&self, project: &str) {
        self.milestone_schedule(project, Duration::from_secs(1));
        self.user_event("milestones", json!({ "projectId": project }));
    }

    /// `schedule`: today's progress written soon after a change (none pending yet, an open milestone there).
    pub fn milestone_schedule(&self, project: &str, delay: Duration) {
        let mut s = self.tracking.lock().expect("tracking");
        if s.due.contains_key(project) {
            return;
        }
        drop(s);
        if !self.milestones_in(project).iter().any(|m| m.closed_at.is_none()) {
            return;
        }
        s = self.tracking.lock().expect("tracking");
        s.due.entry(project.to_string()).or_insert_with(|| Instant::now() + delay);
    }

    /// Due snapshots and ref rewrites, from the background loop.
    pub fn tracking_tick(&self) {
        let (due, follow): (Vec<String>, Vec<_>) = {
            let mut s = self.tracking.lock().expect("tracking");
            let now = Instant::now();
            let due: Vec<String> = s.due.iter().filter(|(_, at)| **at <= now).map(|(p, _)| p.clone()).collect();
            for p in &due {
                s.due.remove(p);
            }
            (due, std::mem::take(&mut s.follow))
        };
        for p in due {
            self.milestone_snapshot(&p, &super::today_iso());
        }
        for (id, prev, next, moved) in follow {
            self.follow_renames(&id, &prev, &next, &moved);
        }
    }

    /// `snapshot`: today's rows for the project's open milestones, over every item.
    pub fn milestone_snapshot(&self, project: &str, today: &str) {
        let open: Vec<Milestone> = self.milestones_in(project).into_iter().filter(|m| m.closed_at.is_none()).collect();
        if open.is_empty() {
            return;
        }
        let items = self.project_items(project, today);
        let db = self.db.lock().expect("db");
        if db.execute_batch("BEGIN").is_err() {
            return;
        }
        for m in &open {
            let _ = db.execute("DELETE FROM milestone_day WHERE milestone_id = ?1 AND day = ?2", params![m.id, today]);
            let in_it: Vec<&Value> = items
                .iter()
                .filter(|i| i["milestones"].as_array().is_some_and(|l| l.iter().any(|x| x["id"] == m.id.as_str())))
                .collect();
            let all: Vec<Progress> = in_it.iter().map(|i| progress_item(i)).collect();
            let all_refs: Vec<&Progress> = all.iter().collect();
            let mut canvases: Vec<&str> = vec![];
            for i in &in_it {
                let c = i["canvasId"].as_str().unwrap_or("");
                if !canvases.contains(&c) {
                    canvases.push(c);
                }
            }
            let mut counted = false;
            for c in canvases {
                let here: Vec<&Progress> = in_it.iter().zip(all.iter()).filter(|(i, _)| i["canvasId"] == c).map(|(_, p)| p).collect();
                let p = progress(&here, &all_refs, today);
                if p["items"] == 0 {
                    continue;
                }
                let _ = db.execute(
                    "INSERT INTO milestone_day (milestone_id, day, canvas_id, items, done, estimate, estimate_done, late, blocked) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                    params![m.id, today, c, p["items"].as_i64(), p["done"].as_i64(), p["estimate"].as_f64(), p["estimateDone"].as_f64(), p["late"].as_i64(), p["blocked"].as_i64()],
                );
                counted = true;
            }
            if !counted {
                let _ = db.execute(
                    "INSERT INTO milestone_day (milestone_id, day, canvas_id, items, done, estimate, estimate_done, late, blocked) VALUES (?1, ?2, '', 0, 0, 0, 0, 0, 0)",
                    params![m.id, today],
                );
            }
        }
        let _ = db.execute_batch("COMMIT");
    }

    /// A deleted project's milestone history goes with it.
    pub fn milestones_forget_project(&self, project: &str) {
        let ids: Vec<String> = self.milestones_in(project).into_iter().map(|m| m.id).collect();
        let db = self.db.lock().expect("db");
        for id in ids {
            let _ = db.execute("DELETE FROM milestone_day WHERE milestone_id = ?1", [id]);
        }
        let _ = db.execute(
            "DELETE FROM milestone_day WHERE milestone_id IN (SELECT milestone_id FROM milestone_event WHERE project_id = ?1)",
            [project],
        );
        let _ = db.execute("DELETE FROM milestone_event WHERE project_id = ?1", [project]);
    }
}

/// `trackDate(v) ?? v`.
fn clean_date(v: &str) -> String {
    crate::native::canvas::format::track_date(Some(&json!(v))).unwrap_or_else(|| v.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn progress_counts_estimates_once() {
        let p = |key: &str, state: &str, est: Option<f64>, parent: Option<&str>| Progress {
            key: key.into(),
            state: Some(state.into()),
            due: None,
            estimate: est,
            blocked: false,
            parent: parent.map(str::to_string),
        };
        let list = [
            p("E", "planned", Some(5.0), None),
            p("A", "done", Some(2.0), Some("E")),
            p("B", "planned", None, Some("E")),
            p("X", "not-planned", Some(9.0), None),
        ];
        let refs: Vec<&Progress> = list.iter().collect();
        let v = progress(&refs, &refs, "2026-01-01");
        assert_eq!(
            v,
            json!({ "items": 3, "done": 1, "inProgress": 0, "estimate": 2, "estimateDone": 2, "unestimated": 1, "late": 0, "blocked": 0 })
        );
        assert_eq!(days_between("2026-01-30", "2026-02-02"), 3);
    }

    fn engine_with_release(tag: &str) -> (tempfile::TempDir, Engine, String) {
        let dir = tempfile::tempdir().expect("dir");
        let at = |n: &str| dir.path().join(n).display().to_string();
        let env: crate::config::Env = [
            ("LANKA_DB", at("journal.sqlite")),
            ("LANKA_LIBRARY", at("library")),
            ("LANKA_DATA_DIR", at("data")),
            ("LANKA_ENGINE_KEY", "0123456789abcdef".into()),
        ]
        .into_iter()
        .map(|(k, v)| (k.to_string(), v))
        .collect();
        let engine = Engine::open(&crate::config::engine_config(&env), &env).expect("engine");
        let project = engine.create_project("Ship");
        {
            let db = engine.db.lock().expect("db");
            db.execute(
                "INSERT INTO project_repo (id, project_id, owner, name, html_url, auth, linked_by, linked_at) VALUES ('r1', ?1, 'ann', 'demo', 'https://github.com/ann/demo', 'none', 'ann', '2026-01-01T00:00:00.000Z')",
                [&project],
            )
            .expect("link");
            db.execute(
                "INSERT INTO repo_cache (repo_id, key, path, body, hash, fetched_at) VALUES ('r1', 'releases', '', ?1, 'h', '2026-01-01T00:00:00.000Z')",
                [json!([{ "tag": tag, "url": format!("https://github.com/ann/demo/releases/tag/{tag}"), "at": "2026-01-01T00:00:00.000Z" }]).to_string()],
            )
            .expect("releases");
        }
        (dir, engine, project)
    }

    fn shipped_tag(engine: &Engine, project: &str, name: &str) -> Option<String> {
        engine
            .milestones_in(project)
            .into_iter()
            .find(|m| m.name == name)
            .and_then(|m| m.shipped.map(|s| s.0))
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_milestone_whose_tag_is_out_ships_when_the_api_makes_it() {
        let (_dir, engine, project) = engine_with_release("v1");
        engine
            .milestone_create(
                &project,
                &Input {
                    name: Some("One".into()),
                    tag: Some(Some("v1".into())),
                    ..Default::default()
                },
            )
            .expect("created");
        let m = engine.milestones_in(&project).remove(0);
        assert_eq!(m.shipped.map(|s| s.0), Some("v1".into()));
        assert!(m.closed_at.is_some());
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_milestone_a_window_wrote_with_a_tag_that_is_out_ships_too() {
        let (_dir, engine, project) = engine_with_release("v1");
        let doc = engine.project_doc(&project).expect("doc");
        let before = docs::milestones_of(&doc.lock().expect("doc").doc);
        let patch = Patch {
            name: Some("One"),
            tag: Some(Some("v1")),
            ..Default::default()
        };
        docs::add_milestone(&doc.lock().expect("doc").doc, &patch, Some("ann"), "2026-02-01T00:00:00.000Z").expect("added");
        let after = docs::milestones_of(&doc.lock().expect("doc").doc);
        engine.milestones_followed(&project, &before, &after);
        assert_eq!(shipped_tag(&engine, &project, "One"), Some("v1".into()));
        let events = engine.milestone_events(&after[0].id);
        assert!(events.iter().any(|e| e["kind"] == "shipped"), "{events:?}");
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_tag_set_later_by_a_window_ships_once_and_a_tag_not_out_waits() {
        let (_dir, engine, project) = engine_with_release("v1");
        let doc = engine.project_doc(&project).expect("doc");
        let plain = Patch {
            name: Some("One"),
            ..Default::default()
        };
        let id = docs::add_milestone(&doc.lock().expect("doc").doc, &plain, Some("ann"), "2026-02-01T00:00:00.000Z").expect("added");
        let before = docs::milestones_of(&doc.lock().expect("doc").doc);
        docs::update_milestone(
            &doc.lock().expect("doc").doc,
            &id,
            &Patch {
                tag: Some(Some("v2")),
                ..Default::default()
            },
            "2026-02-02T00:00:00.000Z",
        )
        .expect("tag");
        let mid = docs::milestones_of(&doc.lock().expect("doc").doc);
        engine.milestones_followed(&project, &before, &mid);
        assert_eq!(shipped_tag(&engine, &project, "One"), None);
        docs::update_milestone(
            &doc.lock().expect("doc").doc,
            &id,
            &Patch {
                tag: Some(Some("v1")),
                ..Default::default()
            },
            "2026-02-03T00:00:00.000Z",
        )
        .expect("tag");
        let after = docs::milestones_of(&doc.lock().expect("doc").doc);
        engine.milestones_followed(&project, &mid, &after);
        assert_eq!(shipped_tag(&engine, &project, "One"), Some("v1".into()));
    }
}
