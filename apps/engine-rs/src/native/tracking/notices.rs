//! The notices tracking sends (`tracking.ts` `tellOwners`/`hush`, `changes.ts` `tell`/`tracked`/`versioned`, the
//! milestones' `tellOwners`) and the daily morning check and digest. In a solo engine they reach the person only when
//! someone else made the change: an outside edit, an agent, Git.

use super::changes::{track_change_flags, track_change_text};
use super::track::{self, Change, Item};
use crate::native::Engine;
use crate::native::canvas::format::FolderDoc;
use rusqlite::{Connection, params};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex, OnceLock, Weak};
use yrs::{Map as _, Out, Transact};

const DAY_MS: i64 = 86_400_000;
const MORNING_HOUR: i32 = 8;
const STALE_DAYS: i64 = 14;
const SOON_DAYS: i64 = 14;
const POPULAR_VOTES: usize = 5;
const DIGEST_DAYS: i64 = 7;
const DAY_KEY: &str = "changes_day";

/// Who made a change: an account id (if any) and a name.
pub type By<'a> = (Option<&'a str>, &'a str);

fn hushed() -> &'static Mutex<HashMap<String, i64>> {
    static H: OnceLock<Mutex<HashMap<String, i64>>> = OnceLock::new();
    H.get_or_init(Mutex::default)
}

fn engine() -> &'static Mutex<Option<Weak<Engine>>> {
    static E: OnceLock<Mutex<Option<Weak<Engine>>>> = OnceLock::new();
    E.get_or_init(Mutex::default)
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn iso(ms: i64) -> String {
    crate::native::db::iso(std::time::UNIX_EPOCH + std::time::Duration::from_millis(ms.max(0) as u64))
}

fn plural(n: usize, one: &str, many: &str) -> String {
    format!("{n} {}", if n == 1 { one } else { many })
}

fn name_of(by: &str) -> &str {
    if by.is_empty() { "Someone" } else { by }
}

/// The hour of the local day.
fn local_hour(ms: i64) -> i32 {
    #[cfg(unix)]
    {
        let mut tm: libc::tm = unsafe { std::mem::zeroed() };
        let at: libc::time_t = (ms / 1000) as libc::time_t;
        // SAFETY: both pointers are to locals that live through the call
        if !unsafe { libc::localtime_r(&at, &mut tm) }.is_null() {
            return tm.tm_hour;
        }
    }
    ((ms / 3_600_000) % 24) as i32
}

fn day_at(ms: i64) -> String {
    super::day_of(std::time::UNIX_EPOCH + std::time::Duration::from_millis(ms.max(0) as u64))
}

/// `hush`: no `assigned` notice per item for these notes for a while (an import sends one for them all).
pub fn hush(canvas: &str, nodes: &[String], ms: i64) {
    let until = now_ms() + ms;
    let mut h = hushed().lock().expect("hushed");
    for n in nodes {
        h.insert(format!("{canvas}/{n}"), until);
    }
}

fn is_hushed(canvas: &str, node: &str) -> bool {
    let mut h = hushed().lock().expect("hushed");
    if h.is_empty() {
        return false;
    }
    let k = format!("{canvas}/{node}");
    match h.get(&k) {
        Some(until) if *until > now_ms() => true,
        Some(_) => {
            h.remove(&k);
            false
        }
        None => false,
    }
}

/// Lets notices that start under the journal's lock (a new note version) go out after it.
pub fn remember(e: &Arc<Engine>) {
    *engine().lock().expect("engine") = Some(Arc::downgrade(e));
}

fn later(a: String, b: String) -> String {
    if a > b { a } else { b }
}

impl Engine {
    fn canvas_creator(&self, canvas: &str) -> Option<String> {
        let db = self.db.lock().expect("db");
        creator_in(&db, canvas)
    }

    /// `tellOwners` of tracking: someone else made a person the owner of an item (or added an item with them as owner).
    pub fn tell_assigned(&self, canvas: &str, changes: &[Change], items: &[Item], title: &str, by: By) {
        let people = self.people();
        let by_key: HashMap<String, &Item> = items.iter().map(|i| (format!("{}/{}", i.node_id, i.key), i)).collect();
        for c in changes {
            if is_hushed(canvas, &c.node_id) {
                continue;
            }
            let owner = match c.kind {
                "owner" => c.to.clone(),
                "added" => by_key.get(&format!("{}/{}", c.node_id, c.key)).and_then(|i| i.owner.clone()),
                _ => None,
            };
            let Some(id) = track::owner_id(owner.as_deref(), &people) else { continue };
            if Some(id.as_str()) == by.0 {
                continue;
            }
            self.notify(
                &[id],
                "assigned",
                json!({ "canvasId": canvas, "canvasTitle": title, "nodeId": c.node_id, "by": name_of(by.1), "text": c.label }),
            );
        }
    }

    /// `tell`: one `changed` per person, the first change and how many more.
    fn tell_changed(&self, canvas: &str, node: &str, by: By, texts: &[(String, Vec<String>)]) {
        if texts.is_empty() {
            return;
        }
        let people: HashSet<String> = self.people().into_iter().map(|p| p.id).collect();
        let title = self.title_of(canvas);
        for (user, list) in texts {
            if !people.contains(user) || Some(user.as_str()) == by.0 {
                continue;
            }
            let more = if list.len() > 1 {
                format!(" (+{} more)", list.len() - 1)
            } else {
                String::new()
            };
            self.notify(
                std::slice::from_ref(user),
                "changed",
                json!({ "canvasId": canvas, "canvasTitle": title, "nodeId": node, "by": name_of(by.1), "text": format!("{}{more}", list[0]) }),
            );
        }
    }

    /// `tracked` of the change log: owners hear of state, due and priority changes, of removal, and of the item
    /// moving away; the canvas's creator hears of flagged ones.
    pub fn tell_tracked(&self, canvas: &str, prev: &FolderDoc, next: &FolderDoc, changes: &[Change], by: By) {
        if changes.is_empty() {
            return;
        }
        let people = self.people();
        let owners = |d: &FolderDoc| -> HashMap<String, Option<String>> {
            track::items_of(d).into_iter().map(|i| (format!("{}/{}", i.node_id, i.key), i.owner)).collect()
        };
        let (was, now) = (owners(prev), owners(next));
        let creator = self.canvas_creator(canvas);
        let mut texts: Vec<(String, Vec<String>)> = vec![];
        let mut add = |user: Option<String>, text: String| {
            let Some(u) = user else { return };
            match texts.iter_mut().find(|t| t.0 == u) {
                Some(t) => {
                    if !t.1.contains(&text) {
                        t.1.push(text);
                    }
                }
                None => texts.push((u, vec![text])),
            }
        };
        let owner_of = |o: Option<&String>| track::owner_id(o.map(String::as_str), &people);
        for c in changes {
            let k = format!("{}/{}", c.node_id, c.key);
            let text = format!("“{}”: {}", c.label, track_change_text(c.kind, c.from.as_deref(), c.to.as_deref()));
            if matches!(c.kind, "state" | "due" | "priority") || (c.kind == "blocker" && c.to.is_some()) {
                add(owner_of(now.get(&k).and_then(Option::as_ref)), text.clone());
            }
            if c.kind == "removed" {
                add(owner_of(was.get(&k).and_then(Option::as_ref)), text.clone());
            }
            if c.kind == "owner" {
                add(track::owner_id(c.from.as_deref(), &people), text.clone());
            }
            let flags = track_change_flags(c.kind, c.from.as_deref(), c.to.as_deref());
            if !flags.is_empty() {
                add(creator.clone(), format!("{text} ({})", flags.join(", ")));
            }
        }
        self.tell_changed(canvas, &changes[0].node_id, by, &texts);
    }

    /// `versioned`'s notice: the owners of the note's own item and the canvas's creator hear of a flagged edit. Runs
    /// after the journal lock is let go.
    #[allow(clippy::too_many_arguments)]
    pub fn versioned_notice(db: &Connection, canvas: &str, node: &str, label: &str, flags: &[&str], summary: &str, by: By) {
        let owners: Vec<String> = db
            .prepare("SELECT DISTINCT owner_id FROM track_item WHERE canvas_id = ?1 AND node_id = ?2 AND item_key = '' AND owner_id IS NOT NULL")
            .and_then(|mut st| st.query_map(params![canvas, node], |r| r.get(0)).map(|r| r.flatten().collect()))
            .unwrap_or_default();
        let creator = creator_in(db, canvas);
        let text = format!("“{label}”: {} · {summary}", flags.join(", "));
        let mut users: Vec<String> = vec![];
        for id in owners.into_iter().chain(creator) {
            if !users.contains(&id) {
                users.push(id);
            }
        }
        let (canvas, node, by_id, by_name) = (canvas.to_string(), node.to_string(), by.0.map(str::to_string), by.1.to_string());
        let Some(e) = engine().lock().expect("engine").as_ref().and_then(Weak::upgrade) else {
            return;
        };
        std::thread::spawn(move || {
            let texts: Vec<(String, Vec<String>)> = users.into_iter().map(|u| (u, vec![text.clone()])).collect();
            e.tell_changed(&canvas, &node, (by_id.as_deref(), &by_name), &texts);
        });
    }

    /// The milestones' `tellOwners`: owners of the milestone's unfinished items (or all) hear `text`, except whoever did it.
    pub fn milestone_tell_owners(&self, project: &str, id: &str, by: Option<&str>, by_name: &str, text: &str, all: bool) {
        let items = self.project_items(project, &super::today_iso());
        let mut owners: Vec<String> = vec![];
        for i in &items {
            if !all && i["state"] == "done" {
                continue;
            }
            if !i["milestones"].as_array().is_some_and(|m| m.iter().any(|m| m["id"] == id)) {
                continue;
            }
            if let Some(o) = i["owner"]["id"].as_str()
                && Some(o) != by
                && !owners.iter().any(|x| x == o)
            {
                owners.push(o.to_string());
            }
        }
        let people: HashSet<String> = self.people().into_iter().map(|p| p.id).collect();
        owners.retain(|o| people.contains(o));
        if owners.is_empty() {
            return;
        }
        let name = self.milestone_find(project, id).map(|m| m.name).unwrap_or_default();
        let project_name = self.all_projects().into_iter().find(|p| p.id == project).map(|p| p.name).unwrap_or_default();
        self.notify(
            &owners,
            "milestone",
            json!({ "projectId": project, "projectName": project_name, "milestoneId": id, "label": name, "text": text, "by": if by_name.is_empty() { "Git" } else { by_name } }),
        );
    }

    // --- Once a day: the morning check, then the digest ---

    /// `tick`: the day's check and digest once, at or after the digest hour.
    pub fn changes_tick(&self) -> bool {
        let now = now_ms();
        if local_hour(now) < MORNING_HOUR {
            return false;
        }
        let day = day_at(now);
        {
            let db = self.db.lock().expect("db");
            if crate::native::db::get_setting(&db, DAY_KEY).as_deref() == Some(day.as_str()) {
                return false;
            }
            let _ = crate::native::db::set_setting(&db, DAY_KEY, &day);
        }
        self.morning(now);
        self.digest(now);
        true
    }

    /// `morning`: late, stale, unassigned and popular items become change-log entries by "Lanka", once each.
    pub fn morning(&self, now: i64) -> usize {
        let today = day_at(now);
        let soon = day_at(now + SOON_DAYS * DAY_MS);
        let stale_before = iso(now - STALE_DAYS * DAY_MS);
        let at = iso(now);
        type Hit = (String, String, String, String, String, String);
        let hits = |db: &Connection, sql: &str, args: &[&dyn rusqlite::ToSql]| -> Vec<Hit> {
            db.prepare(sql)
                .and_then(|mut st| {
                    st.query_map(args, |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)))
                        .map(|r| r.flatten().collect())
                })
                .unwrap_or_default()
        };
        let mut found: Vec<(&str, Vec<Hit>)> = vec![];
        {
            let db = self.db.lock().expect("db");
            found.push((
                "late",
                hits(
                    &db,
                    "SELECT canvas_id, node_id, item_key, label, due AS val, due AS mark FROM track_item WHERE missing = 0 AND state IN ('planned', 'in-progress') AND due < ?1",
                    &[&today],
                ),
            ));
            found.push((
                "unassigned",
                hits(
                    &db,
                    "SELECT canvas_id, node_id, item_key, label, due AS val, due AS mark FROM track_item WHERE missing = 0 AND state = 'planned' AND owner IS NULL AND due >= ?1 AND due <= ?2",
                    &[&today, &soon],
                ),
            ));
            found.push((
                "stale",
                hits(
                    &db,
                    "SELECT * FROM (SELECT canvas_id, node_id, item_key, label, '' AS val,
                       MAX(updated_at, COALESCE((SELECT MAX(v.at) FROM node_version v WHERE v.canvas_id = i.canvas_id AND v.node_id = i.node_id), '')) AS mark
                       FROM track_item i WHERE missing = 0 AND state = 'in-progress') WHERE mark < ?1",
                    &[&stale_before],
                ),
            ));
        }
        let mut counted: Vec<(String, String, String, usize)> = vec![];
        for (canvas, node, shape) in self.all_votes() {
            match counted.iter_mut().find(|c| c.0 == canvas && c.1 == node && c.2 == shape) {
                Some(c) => c.3 += 1,
                None => counted.push((canvas, node, shape, 1)),
            }
        }
        {
            let db = self.db.lock().expect("db");
            let mut votes: Vec<Hit> = vec![];
            for (canvas, node, key, n) in counted.iter().filter(|c| c.3 >= POPULAR_VOTES) {
                votes.extend(hits(
                    &db,
                    "SELECT i.canvas_id, i.node_id, i.item_key, i.label, CAST(?1 AS TEXT) AS val,
                       COALESCE((SELECT MAX(e.at) FROM change_event e WHERE e.canvas_id = i.canvas_id AND e.node_id = i.node_id AND e.item_key = i.item_key AND e.kind = 'state'), '') AS mark
                       FROM track_item i WHERE i.canvas_id = ?2 AND i.node_id = ?3 AND i.item_key = ?4 AND i.missing = 0 AND i.state = 'not-planned'",
                    &[&n.to_string(), canvas, node, key],
                ));
            }
            found.push(("votes", votes));
        }
        let db = self.db.lock().expect("db");
        let mut added = 0;
        for (kind, list) in found {
            for (canvas, node, key, label, val, mark) in list {
                let known = db
                    .query_row(
                        "SELECT 1 FROM change_event WHERE canvas_id = ?1 AND node_id = ?2 AND item_key = ?3 AND kind = ?4 AND json_extract(data, '$.mark') = ?5",
                        params![canvas, node, key, kind, mark],
                        |_| Ok(()),
                    )
                    .is_ok();
                if known {
                    continue;
                }
                let mut data = serde_json::Map::new();
                data.insert("label".into(), json!(label));
                if !val.is_empty() {
                    data.insert("to".into(), json!(val));
                }
                data.insert("mark".into(), json!(mark));
                let _ = db.execute(
                    "INSERT INTO change_event (canvas_id, node_id, item_key, kind, data, by_id, by_name, at) VALUES (?1, ?2, ?3, ?4, ?5, NULL, 'Lanka', ?6)",
                    params![canvas, node, key, kind, crate::native::text::js_stringify(&Value::Object(data)), at],
                );
                added += 1;
            }
        }
        added
    }

    /// Every vote in the project docs: (canvas, node, shape).
    fn all_votes(&self) -> Vec<(String, String, String)> {
        let mut out = vec![];
        for p in self.all_projects() {
            let Some(d) = self.project_doc(&p.id) else { continue };
            let live = d.lock().expect("doc");
            let map = live.doc.get_or_insert_map("votes");
            let txn = live.doc.transact();
            for (_, v) in map.iter(&txn) {
                let Out::Any(a) = v else { continue };
                let v = crate::native::canvas::doc::value_of(&a);
                if let (Some(c), Some(n), Some(s)) = (v["canvasId"].as_str(), v["nodeId"].as_str(), v["shape"].as_str()) {
                    out.push((c.to_string(), n.to_string(), s.to_string()));
                }
            }
        }
        out
    }

    /// `digest`: one per person and project, of canvases that changed since their mark and last digest.
    pub fn digest(&self, now: i64) -> usize {
        let floor = iso(now - DIGEST_DAYS * DAY_MS);
        let active: Vec<(String, String, String)> = {
            let db = self.db.lock().expect("db");
            let rows: Vec<(String, String)> = db
                .prepare(
                    "SELECT c.canvas_id, c.title FROM track_canvas c WHERE
                       EXISTS (SELECT 1 FROM node_version v WHERE v.canvas_id = c.canvas_id AND v.at > ?1) OR
                       EXISTS (SELECT 1 FROM change_event e WHERE e.canvas_id = c.canvas_id AND e.at > ?1) OR
                       EXISTS (SELECT 1 FROM deleted_node d WHERE d.canvas_id = c.canvas_id AND d.at > ?1)
                     ORDER BY c.title",
                )
                .and_then(|mut st| st.query_map([&floor], |r| Ok((r.get(0)?, r.get(1)?))).map(|r| r.flatten().collect()))
                .unwrap_or_default();
            drop(db);
            rows.into_iter().map(|(id, t)| (id.clone(), t, self.placement(&id))).collect()
        };
        let mut sent = 0;
        for person in self.people() {
            if self.notify_wanting(std::slice::from_ref(&person.id), "digest", &json!({})).is_empty() {
                continue;
            }
            let last = later(self.digest_at().unwrap_or_else(|| iso(now - DAY_MS)), floor.clone());
            self.set_digest_at(&iso(now));
            #[derive(Default)]
            struct P {
                canvases: usize,
                changed: usize,
                flagged: usize,
                late: usize,
                code: usize,
                top: Option<(String, String, usize)>,
            }
            let mut projects: Vec<(String, P)> = vec![];
            for (id, title, project) in &active {
                let since = later(self.seen_at(id).unwrap_or_else(|| last.clone()), last.clone());
                let (changes, _) = self.changes_of(id, &since, Some(&person.id));
                if changes.is_empty() {
                    continue;
                }
                let k = match projects.iter().position(|p| p.0 == *project) {
                    Some(k) => k,
                    None => {
                        projects.push((project.clone(), P::default()));
                        projects.len() - 1
                    }
                };
                let p = &mut projects[k].1;
                let kind = |c: &Value| c["kind"].as_str().unwrap_or("").to_string();
                p.canvases += 1;
                p.changed += changes.len();
                p.flagged += changes.iter().filter(|x| x["flags"].as_array().is_some_and(|f| !f.is_empty())).count();
                p.late += changes.iter().filter(|x| kind(x) == "late").count();
                p.code += changes.iter().filter(|x| matches!(kind(x).as_str(), "drift" | "pr")).count();
                if p.top.as_ref().is_none_or(|t| changes.len() > t.2) {
                    p.top = Some((id.clone(), title.clone(), changes.len()));
                }
            }
            for (project, p) in projects {
                let parts = [
                    plural(p.canvases, "canvas", "canvases"),
                    plural(p.changed, "change", "changes"),
                    if p.flagged > 0 { format!("{} flagged", p.flagged) } else { String::new() },
                    if p.late > 0 { format!("{} late", p.late) } else { String::new() },
                    if p.code > 0 {
                        format!("{} to check against the code", p.code)
                    } else {
                        String::new()
                    },
                ];
                let text = parts.into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join(", ");
                let (top_id, top_title, _) = p.top.expect("a top canvas");
                let project_name = self.all_projects().into_iter().find(|x| x.id == project).map(|x| x.name).unwrap_or_default();
                self.notify(
                    std::slice::from_ref(&person.id),
                    "digest",
                    json!({ "projectId": project, "projectName": project_name, "canvasId": top_id, "canvasTitle": top_title, "text": text }),
                );
                sent += 1;
            }
        }
        sent
    }

    fn digest_at(&self) -> Option<String> {
        let d = self.me_doc();
        let live = d.lock().expect("doc");
        let map = live.doc.get_or_insert_map("marks");
        let txn = live.doc.transact();
        match map.get(&txn, "digestAt") {
            Some(Out::Any(yrs::Any::String(s))) => Some(s.to_string()),
            _ => None,
        }
    }

    fn set_digest_at(&self, at: &str) {
        let d = self.me_doc();
        let mut live = d.lock().expect("doc");
        {
            let map = live.doc.get_or_insert_map("marks");
            let mut txn = live.doc.transact_mut();
            map.insert(&mut txn, "digestAt", at);
        }
        live.changed();
    }
}

fn creator_in(db: &Connection, canvas: &str) -> Option<String> {
    db.query_row("SELECT user_id FROM canvas_owner WHERE canvas_id = ?1", [canvas], |r| r.get(0))
        .ok()
}
