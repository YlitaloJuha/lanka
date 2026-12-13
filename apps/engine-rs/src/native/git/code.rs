//! Items and the code (`git/item-code.ts`): the pull requests and issues tied to each tracked item from the board's cache,
//! and the drift rules, logged once each as `drift` or `pr` change events. Never a host call of its own, except
//! `git_check_files`: the newest commit of each repo file a done item links, through the board's budget.

use super::gitcore::{self as core, Spec};
use super::parse_ms;
use crate::native::Engine;
use crate::native::tracking::changes::without_marks;
use rusqlite::{OptionalExtension, params};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};

const IN_PLAN: [&str; 2] = ["planned", "in-progress"];

/// An item as the rules see it.
#[derive(Clone)]
pub struct CodeItem {
    pub canvas_id: String,
    pub node_id: String,
    pub key: String,
    pub label: String,
    pub state: Option<String>,
    pub links: Vec<String>,
    pub files: Vec<String>,
}

struct Pulls {
    project_id: String,
    repo: String,
    spec: Spec,
    pulls: Vec<Value>,
    mentions: HashMap<String, Vec<i64>>,
    branches: Vec<(String, Vec<i64>)>,
    issue_mentions: HashMap<String, Vec<i64>>,
}

pub struct CodeOf {
    pub pulls: Vec<Value>,
    pub issues: Vec<Value>,
    pub drift: Vec<&'static str>,
    heads: HashMap<i64, String>,
    merged: Vec<(i64, Option<String>)>,
    changed_files: Vec<(String, String)>,
}

fn note_key(n: &Value) -> Option<String> {
    Some(format!("{}/{}", n["canvasId"].as_str()?, n["nodeId"].as_str()?))
}

impl Engine {
    fn git_code_pulls(&self, project_id: &str) -> Option<Pulls> {
        let (spec, _, _) = self.git_link_spec(project_id)?;
        let list = self.git_pulls_of(project_id);
        let mut mentions: HashMap<String, Vec<i64>> = HashMap::new();
        let mut branches: Vec<(String, Vec<i64>)> = vec![];
        for p in &list {
            let n = p["number"].as_i64().unwrap_or(0);
            for k in p["notes"].as_array().into_iter().flatten().filter_map(note_key) {
                mentions.entry(k).or_default().push(n);
            }
            if let Some(mark) = core::branch_note_mark(p["head"].as_str().unwrap_or("")) {
                match branches.iter_mut().find(|(m, _)| *m == mark) {
                    Some((_, v)) => v.push(n),
                    None => branches.push((mark, vec![n])),
                }
            }
        }
        let mut issue_mentions: HashMap<String, Vec<i64>> = HashMap::new();
        for i in self.git_issues_of(project_id) {
            let n = i["number"].as_i64().unwrap_or(0);
            for k in i["notes"].as_array().into_iter().flatten().filter_map(note_key) {
                issue_mentions.entry(k).or_default().push(n);
            }
        }
        Some(Pulls {
            project_id: project_id.into(),
            repo: spec.path.clone(),
            spec,
            pulls: list,
            mentions,
            branches,
            issue_mentions,
        })
    }

    fn git_code_known_pull(&self, p: &Pulls, n: i64) -> Option<(Value, String)> {
        let k = self.git_known_pull(&p.project_id, n)?;
        let head = p
            .pulls
            .iter()
            .find(|x| x["number"].as_i64() == Some(n))
            .and_then(|x| x["headSha"].as_str())
            .unwrap_or("")
            .to_string();
        Some((k, head))
    }

    /// Issues a note's shapes link to (so the note itself doesn't count them as mentions).
    fn git_shape_issues(&self, canvas_id: &str, node_id: &str, spec: &Spec) -> HashSet<i64> {
        let db = self.db.lock().expect("db");
        let mut st = db
            .prepare("SELECT links FROM track_item WHERE canvas_id = ?1 AND node_id = ?2 AND item_key != '' AND missing = 0")
            .expect("a query");
        let rows: Vec<String> = st.query_map(params![canvas_id, node_id], |r| r.get(0)).expect("rows").flatten().collect();
        rows.iter()
            .flat_map(|l| {
                let links: Vec<String> = serde_json::from_str(l).unwrap_or_default();
                core::find_refs(&links.join(" "), spec)
                    .into_iter()
                    .filter(|r| r.kind == "issue")
                    .filter_map(|r| r.id.parse::<i64>().ok())
                    .collect::<Vec<_>>()
            })
            .collect()
    }

    fn git_spec_moved(&self, canvas_id: &str, node_id: &str, merged_at: &str) -> bool {
        let db = self.db.lock().expect("db");
        let at = |sql: &str, p: &[&dyn rusqlite::ToSql]| db.query_row(sql, p, |r| r.get::<_, String>(0)).optional().ok().flatten();
        let Some(then) = at(
            "SELECT text FROM node_version WHERE canvas_id = ?1 AND node_id = ?2 AND at <= ?3 ORDER BY seq DESC LIMIT 1",
            &[&canvas_id, &node_id, &merged_at],
        ) else {
            return false;
        };
        let now = at(
            "SELECT text FROM node_version WHERE canvas_id = ?1 AND node_id = ?2 ORDER BY seq DESC LIMIT 1",
            &[&canvas_id, &node_id],
        )
        .unwrap_or_default();
        let url = regex::Regex::new(r"https?://\S+").expect("a pattern");
        let plain = |t: &str| url.replace_all(&without_marks(t), "").split_whitespace().collect::<Vec<_>>().join(" ");
        plain(&then) != plain(&now)
    }

    fn git_done_at(&self, item: &CodeItem) -> Option<String> {
        let db = self.db.lock().expect("db");
        let ev: Option<String> = db
            .query_row(
                "SELECT MAX(at) FROM change_event WHERE canvas_id = ?1 AND node_id = ?2 AND item_key = ?3 AND kind = 'state' AND json_extract(data, '$.to') = 'done'",
                params![item.canvas_id, item.node_id, item.key],
                |r| r.get(0),
            )
            .optional()
            .ok()
            .flatten();
        if ev.is_some() {
            return ev;
        }
        db.query_row(
            "SELECT updated_at FROM track_item WHERE canvas_id = ?1 AND node_id = ?2 AND item_key = ?3",
            params![item.canvas_id, item.node_id, item.key],
            |r| r.get(0),
        )
        .optional()
        .ok()
        .flatten()
    }

    fn git_changed_files(&self, item: &CodeItem, project_id: &str) -> Vec<(String, String)> {
        if item.state.as_deref() != Some("done") || item.files.is_empty() {
            return vec![];
        }
        let Some(done) = self.git_done_at(item).and_then(|d| parse_ms(&d)) else {
            return vec![];
        };
        item.files
            .iter()
            .filter_map(|path| {
                let c = self.git_known_file_commit(project_id, path)?;
                (c["at"].as_str().and_then(parse_ms)? > done).then(|| (path.clone(), c["sha"].as_str().unwrap_or("").to_string()))
            })
            .collect()
    }

    /// An item's pull requests and issues, and what is out of step.
    fn git_code_of(&self, item: &CodeItem, p: &Pulls) -> CodeOf {
        let mut pulls: Vec<Value> = vec![];
        let mut heads = HashMap::new();
        let mut merged: Vec<(i64, Option<String>)> = vec![];
        let mut add = |n: i64, via: &str, pulls: &mut Vec<Value>| {
            if pulls.iter().any(|x| x["number"].as_i64() == Some(n)) {
                return;
            }
            let Some((k, head)) = self.git_code_known_pull(p, n) else { return };
            let mut o = json!({ "number": k["number"], "title": k["title"], "state": k["state"], "url": k["url"], "via": via });
            if let Some(ci) = k["ci"].as_str().filter(|c| *c != "none") {
                o["ci"] = json!(ci);
            }
            pulls.push(o);
            heads.insert(n, head);
            if k["state"].as_str() == Some("merged") {
                merged.push((n, k["mergedAt"].as_str().map(str::to_string)));
            }
        };
        let mut issues: Vec<Value> = vec![];
        let add_issue = |n: i64, via: &str, issues: &mut Vec<Value>| {
            if issues.iter().any(|x| x["number"].as_i64() == Some(n)) {
                return;
            }
            if let Some(k) = self.git_known_issue(&p.project_id, n) {
                issues.push(json!({ "number": k["number"], "title": k["title"], "state": k["state"], "url": k["url"], "via": via }));
            }
        };
        let refs = core::find_refs(&item.links.join(" "), &p.spec);
        for r in refs.iter().filter(|r| r.kind == "pull") {
            add(r.id.parse().unwrap_or(0), "link", &mut pulls);
        }
        for r in refs.iter().filter(|r| r.kind == "issue") {
            add_issue(r.id.parse().unwrap_or(0), "link", &mut issues);
        }
        if item.key.is_empty() {
            let at = format!("{}/{}", item.canvas_id, item.node_id);
            for n in p.mentions.get(&at).cloned().unwrap_or_default() {
                add(n, "mention", &mut pulls);
            }
            let id = item.node_id.to_lowercase();
            for (mark, numbers) in &p.branches {
                if id.starts_with(mark.as_str()) {
                    for n in numbers {
                        add(*n, "branch", &mut pulls);
                    }
                }
            }
            let mentioned = p.issue_mentions.get(&at).cloned().unwrap_or_default();
            let of_shapes = if mentioned.is_empty() {
                HashSet::new()
            } else {
                self.git_shape_issues(&item.canvas_id, &item.node_id, &p.spec)
            };
            for n in mentioned {
                if !of_shapes.contains(&n) {
                    add_issue(n, "mention", &mut issues);
                }
            }
        }
        let in_plan = item.state.as_deref().is_some_and(|s| IN_PLAN.contains(&s));
        let state_of = |x: &Value| x["state"].as_str().unwrap_or("").to_string();
        let mut drift: Vec<&'static str> = vec![];
        if !merged.is_empty() && in_plan {
            drift.push("merged");
        }
        if merged
            .iter()
            .any(|(_, at)| at.as_deref().is_some_and(|at| self.git_spec_moved(&item.canvas_id, &item.node_id, at)))
        {
            drift.push("spec-moved");
        }
        if pulls.iter().any(|x| state_of(x) == "closed") && !pulls.iter().any(|x| state_of(x) != "closed") {
            drift.push("closed");
        }
        if pulls
            .iter()
            .any(|x| matches!(state_of(x).as_str(), "open" | "draft") && x["ci"].as_str() == Some("failure"))
        {
            drift.push("ci");
        }
        if !issues.is_empty()
            && issues.iter().all(|x| state_of(x) == "closed")
            && in_plan
            && !pulls.iter().any(|x| matches!(state_of(x).as_str(), "open" | "draft"))
        {
            drift.push("issue-closed");
        }
        let changed_files = self.git_changed_files(item, &p.project_id);
        if !changed_files.is_empty() {
            drift.push("file-changed");
        }
        CodeOf {
            pulls,
            issues,
            drift,
            heads,
            merged,
            changed_files,
        }
    }

    /// What the lists show: requests, issues when there are any, changed files, and what is out of step.
    fn git_code_shown(c: &CodeOf) -> Option<Value> {
        if c.pulls.is_empty() && c.issues.is_empty() && c.changed_files.is_empty() {
            return None;
        }
        let mut o = json!({ "pulls": c.pulls, "drift": c.drift });
        if !c.issues.is_empty() {
            o["issues"] = json!(c.issues);
        }
        if !c.changed_files.is_empty() {
            o["changed"] = json!(c.changed_files.iter().map(|f| f.0.clone()).collect::<Vec<_>>());
        }
        Some(o)
    }

    /// Code for items of one project (lists, agents, an item's draft): the shown part for each, by `<canvas>/<node>/<key>`.
    pub fn git_code_for_items(&self, project_id: &str, items: &[CodeItem]) -> HashMap<String, Value> {
        let Some(p) = self.git_code_pulls(project_id) else { return HashMap::new() };
        items
            .iter()
            .filter_map(|i| {
                Some((
                    format!("{}/{}/{}", i.canvas_id, i.node_id, i.key),
                    Self::git_code_shown(&self.git_code_of(i, &p))?,
                ))
            })
            .collect()
    }

    fn git_items_on(&self, canvas_id: &str) -> Vec<CodeItem> {
        let db = self.db.lock().expect("db");
        let mut st = db
            .prepare("SELECT node_id, item_key, label, state, links, files FROM track_item WHERE canvas_id = ?1 AND missing = 0")
            .expect("a query");
        st.query_map([canvas_id], |r| {
            let list = |s: Option<String>| serde_json::from_str::<Vec<String>>(&s.unwrap_or_default()).unwrap_or_default();
            Ok(CodeItem {
                canvas_id: canvas_id.into(),
                node_id: r.get(0)?,
                key: r.get(1)?,
                label: r.get(2)?,
                state: r.get(3)?,
                links: list(r.get(4)?),
                files: list(r.get(5)?),
            })
        })
        .expect("rows")
        .flatten()
        .collect()
    }

    /// A canvas's items and the pull requests linking to its notes.
    pub fn git_code_canvas(&self, canvas_id: &str) -> Value {
        let Some(p) = self.git_code_pulls(&self.placement(canvas_id)) else {
            return json!({ "items": {}, "notes": {} });
        };
        let mut items = serde_json::Map::new();
        for i in self.git_items_on(canvas_id) {
            if let Some(c) = Self::git_code_shown(&self.git_code_of(&i, &p)) {
                items.insert(format!("{}/{}", i.node_id, i.key), c);
            }
        }
        let mut notes = serde_json::Map::new();
        for (k, numbers) in &p.mentions {
            let Some((c, node)) = k.split_once('/') else { continue };
            if c != canvas_id {
                continue;
            }
            let list: Vec<Value> = numbers
                .iter()
                .filter_map(|n| {
                    let (pr, _) = self.git_code_known_pull(&p, *n)?;
                    let mut o = json!({ "number": n, "title": pr["title"], "state": pr["state"], "url": pr["url"], "via": "mention" });
                    if let Some(ci) = pr["ci"].as_str().filter(|c| *c != "none") {
                        o["ci"] = json!(ci);
                    }
                    Some(o)
                })
                .collect();
            notes.insert(node.to_string(), json!(list));
        }
        json!({ "repo": p.repo, "items": items, "notes": notes })
    }

    fn git_project_canvases(&self, project_id: &str) -> Vec<String> {
        let ids: Vec<String> = {
            let db = self.db.lock().expect("db");
            let mut st = db.prepare("SELECT DISTINCT canvas_id FROM track_item").expect("a query");
            st.query_map([], |r| r.get(0)).expect("rows").flatten().collect()
        };
        ids.into_iter().filter(|c| self.placement(c) == project_id).collect()
    }

    /// The drift rules over a project's items: each signal goes into the change log once. Returns how many were new.
    pub fn git_code_check(&self, project_id: &str) -> usize {
        let Some(p) = self.git_code_pulls(project_id) else { return 0 };
        let at = super::iso_ms(super::now_ms());
        let auto_done = self.git_auto_done_on(project_id);
        let mut added = 0;
        for canvas_id in self.git_project_canvases(project_id) {
            for item in self.git_items_on(&canvas_id) {
                let code = self.git_code_of(&item, &p);
                let leave_to_auto_done = auto_done && !self.git_due_for_done(&item, &code).is_empty();
                let mut signal = |kind: &str, mark: &str, data: Value| {
                    let db = self.db.lock().expect("db");
                    let known = db
                        .query_row(
                            "SELECT 1 FROM change_event WHERE canvas_id = ?1 AND node_id = ?2 AND item_key = ?3 AND kind = ?4 AND json_extract(data, '$.mark') = ?5",
                            params![canvas_id, item.node_id, item.key, kind, mark],
                            |_| Ok(()),
                        )
                        .is_ok();
                    if known {
                        return;
                    }
                    let _ = db.execute(
                        "INSERT INTO change_event (canvas_id, node_id, item_key, kind, data, by_id, by_name, at) VALUES (?1, ?2, ?3, ?4, ?5, NULL, 'Lanka', ?6)",
                        params![canvas_id, item.node_id, item.key, kind, data.to_string(), at],
                    );
                    added += 1;
                };
                for (path, sha) in &code.changed_files {
                    let mark = format!("file-changed:{path}:{sha}");
                    let short: String = sha.chars().take(7).collect();
                    signal(
                        "drift",
                        &mark,
                        json!({ "label": item.label, "to": format!("file-changed:{path} @{short}"), "mark": mark, "path": path, "sha": sha }),
                    );
                }
                for rule in &code.drift {
                    if *rule == "file-changed" || (*rule == "merged" && leave_to_auto_done) {
                        continue;
                    }
                    let pull = match *rule {
                        "merged" | "spec-moved" => code.merged.first().map(|m| m.0),
                        "closed" => code
                            .pulls
                            .iter()
                            .find(|x| x["state"].as_str() == Some("closed"))
                            .and_then(|x| x["number"].as_i64()),
                        "issue-closed" => code.issues.first().and_then(|x| x["number"].as_i64()),
                        _ => code
                            .pulls
                            .iter()
                            .find(|x| x["ci"].as_str() == Some("failure"))
                            .and_then(|x| x["number"].as_i64()),
                    };
                    let Some(pull) = pull else { continue };
                    let mark = if *rule == "ci" {
                        format!("ci:{pull}:{}", code.heads.get(&pull).cloned().unwrap_or_default())
                    } else {
                        format!("{rule}:{pull}")
                    };
                    let kind = if matches!(*rule, "closed" | "ci") { "pr" } else { "drift" };
                    signal(kind, &mark, json!({ "label": item.label, "to": format!("{rule}:{pull}"), "mark": mark }));
                }
            }
        }
        added
    }

    /// The newest commit of each repo path a done item links (cached while the head stays, within the board's budget),
    /// then the drift rules. One pass per project at a time. Returns how many signals were new.
    pub async fn git_check_files(&self, project_id: &str) -> usize {
        if project_id.is_empty() || self.git_row(project_id).is_none() {
            return 0;
        }
        let mut paths: Vec<String> = vec![];
        for canvas_id in self.git_project_canvases(project_id) {
            for i in self.git_items_on(&canvas_id).into_iter().filter(|i| i.state.as_deref() == Some("done")) {
                for f in i.files {
                    if !paths.contains(&f) {
                        paths.push(f);
                    }
                }
            }
        }
        if paths.is_empty() || !self.git.file_passes.lock().expect("passes").insert(project_id.to_string()) {
            return 0;
        }
        for path in &paths {
            self.git_source_commit(project_id, path, true).await;
        }
        let added = self.git_code_check(project_id);
        self.git.file_passes.lock().expect("passes").remove(project_id);
        if added > 0 {
            self.git_repo_event(project_id);
        }
        added
    }

    /// A project's board summary reaches the windows: the items and the code changed.
    pub fn git_repo_event(&self, project_id: &str) {
        self.to_me("repo", &json!({ "projectId": project_id, "summary": self.git_summary(project_id) }));
    }

    /// The project's code changed or a canvas was saved: the drift signals now, the files pass on the next tick.
    pub fn git_code_changed(&self, project_id: &str) {
        if project_id.is_empty() || self.git_row(project_id).is_none() {
            return;
        }
        self.git.files_wanted.lock().expect("wanted").insert(project_id.to_string());
        if self.git_auto_done_on(project_id) {
            self.git.auto_wanted.lock().expect("wanted").insert(project_id.to_string());
        } else {
            self.git_code_check(project_id);
        }
    }

    fn git_auto_done_on(&self, project_id: &str) -> bool {
        self.all_projects().iter().any(|p| p.id == project_id && p.auto_done)
    }

    /// An item the rule would mark done now: planned or in progress, a linked request merged and none still open or
    /// draft, and a merged one it hasn't acted on yet (so setting the state back by hand sticks). Those requests.
    fn git_due_for_done(&self, item: &CodeItem, code: &CodeOf) -> Vec<i64> {
        if !IN_PLAN.contains(&item.state.as_deref().unwrap_or("")) || code.merged.is_empty() {
            return vec![];
        }
        if code.pulls.iter().any(|x| matches!(x["state"].as_str(), Some("open" | "draft"))) {
            return vec![];
        }
        let marked: HashSet<i64> = {
            let db = self.db.lock().expect("db");
            let mut st = db
                .prepare("SELECT pull FROM auto_done_mark WHERE canvas_id = ?1 AND node_id = ?2 AND item_key = ?3")
                .expect("a query");
            st.query_map(params![item.canvas_id, item.node_id, item.key], |r| r.get(0))
                .expect("rows")
                .flatten()
                .collect()
        };
        let merged: Vec<i64> = code.merged.iter().map(|m| m.0).collect();
        if merged.iter().any(|n| !marked.contains(n)) { merged } else { vec![] }
    }

    /// Marks the project's items done whose requests merged, as a recorded edit by "Git"; an item someone is editing waits
    /// for the next pass. Returns how many were marked.
    pub fn git_auto_done(&self, project_id: &str) -> usize {
        if !self.git_auto_done_on(project_id) {
            return 0;
        }
        let Some(p) = self.git_code_pulls(project_id) else { return 0 };
        let at = super::iso_ms(super::now_ms());
        let mut done = 0;
        for canvas_id in self.git_project_canvases(project_id) {
            for item in self.git_items_on(&canvas_id) {
                let pulls = self.git_due_for_done(&item, &self.git_code_of(&item, &p));
                if pulls.is_empty() {
                    continue;
                }
                let patch = crate::native::tracking::api_track::Patch {
                    state: Some(Some("done".into())),
                    ..Default::default()
                };
                match self.api_track(&canvas_id, &item.node_id, &item.key, &patch, (None, "Git")) {
                    Err(_) => {
                        self.git.auto_wanted.lock().expect("wanted").insert(project_id.to_string());
                        continue;
                    }
                    Ok(out) => {
                        let db = self.db.lock().expect("db");
                        for n in &pulls {
                            let _ = db.execute(
                                "INSERT OR IGNORE INTO auto_done_mark (canvas_id, node_id, item_key, pull, at) VALUES (?1, ?2, ?3, ?4, ?5)",
                                params![canvas_id, item.node_id, item.key, n, at],
                            );
                        }
                        if out == "ok" {
                            done += 1;
                        }
                    }
                }
            }
        }
        done
    }

    /// The auto-done rule over the projects waiting for it, then their drift signals.
    pub fn git_auto_pass(&self) {
        let wanted: Vec<String> = self.git.auto_wanted.lock().expect("wanted").drain().collect();
        for p in wanted {
            self.git_auto_done(&p);
            self.git_code_check(&p);
        }
    }
}
