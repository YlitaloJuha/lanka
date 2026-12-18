//! A watching agent (`agents/watching.ts`; spec tracking W1): a person lets one of their agents (an API token) follow
//! projects or canvases. The queue is the change log itself (`change_event`, its id the cursor): each watch keeps a cursor,
//! the ids acked beyond it, and the batch it handed out last, so a restart loses nothing and an unacked batch comes
//! again. Batches go out per canvas once it has been quiet for the settle time, filtered by the person's own access at
//! hand-out, within the day's wakes and outside quiet hours. Agents write reports to their person. The token's ring
//! (`rings.rs`) counts what would go out now, for the Claude Code plugin's monitor.

use super::now_ms;
use crate::native::Engine;
use crate::native::canvas::history::{diff_lines, display_title};
use crate::native::text::{js_trim, slice16};
use crate::native::tokens::Agent;
use crate::native::tracking::changes::{track_change_flags, track_change_text};
use crate::native::tracking::track::owner_of;
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Map as JMap, Value, json};
use std::collections::{HashMap, HashSet};
use std::time::{Duration, UNIX_EPOCH};

const MAX_EVENTS: usize = 20;
const MAX_CANVASES: usize = 10;
const MAX_DIFF_LINES: usize = 40;
const SCAN: i64 = 2000;
const MAX_DONE: usize = 5000;
const MAX_REFS: usize = 10;
const REPORTS_A_DAY: i64 = 10;
const KINDS: [&str; 4] = ["flagged", "mine", "drift", "morning"];
const SIGNALS: [&str; 4] = ["late", "stale", "unassigned", "votes"];
const CODE: [&str; 2] = ["drift", "pr"];
const TRACK: [&str; 13] = [
    "added",
    "removed",
    "state",
    "start",
    "due",
    "owner",
    "priority",
    "estimate",
    "labels",
    "milestone",
    "parent",
    "blocker",
    "files",
];
const CHANGE_FLAGS: [&str; 3] = ["architecture", "scope", "dates"];

/// A refusal with the status the route answers (`WatchError`).
#[derive(Debug)]
pub struct WatchError(pub u16, pub String);

fn fail<T>(m: impl Into<String>) -> Result<T, WatchError> {
    Err(WatchError(400, m.into()))
}

struct SubRow {
    id: String,
    user_id: String,
    token_id: String,
    scope: String,
    kinds: String,
    settle_min: i64,
    max_wakes: i64,
    quiet: Option<String>,
    cursor: i64,
    done_ids: String,
    pending: Option<String>,
    wakes_day: Option<String>,
    wakes: i64,
    paused: bool,
    created_at: String,
}

const SUB: &str = "id, user_id, token_id, scope, kinds, settle_min, max_wakes, quiet, cursor, done_ids, pending, wakes_day, wakes, paused, created_at";

fn sub_of(r: &rusqlite::Row) -> rusqlite::Result<SubRow> {
    Ok(SubRow {
        id: r.get(0)?,
        user_id: r.get(1)?,
        token_id: r.get(2)?,
        scope: r.get(3)?,
        kinds: r.get(4)?,
        settle_min: r.get(5)?,
        max_wakes: r.get(6)?,
        quiet: r.get(7)?,
        cursor: r.get(8)?,
        done_ids: r.get(9)?,
        pending: r.get(10)?,
        wakes_day: r.get(11)?,
        wakes: r.get(12)?,
        paused: r.get::<_, i64>(13)? != 0,
        created_at: r.get(14)?,
    })
}

struct EventRow {
    id: i64,
    canvas_id: String,
    node_id: String,
    item_key: String,
    kind: String,
    data: Value,
    by_id: Option<String>,
    by_name: String,
    at: String,
}

#[derive(Default)]
struct Scope {
    projects: Vec<String>,
    canvases: Vec<String>,
    muted: Vec<String>,
}

fn scope_of(r: &SubRow) -> Scope {
    let v: Value = serde_json::from_str(&r.scope).unwrap_or(Value::Null);
    let list = |k: &str| strs(v.get(k));
    Scope {
        projects: list("projects"),
        canvases: list("canvases"),
        muted: list("muted"),
    }
}

fn strs(v: Option<&Value>) -> Vec<String> {
    v.and_then(Value::as_array)
        .map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect())
        .unwrap_or_default()
}

fn kinds_of(r: &SubRow) -> Vec<String> {
    strs(serde_json::from_str::<Value>(&r.kinds).ok().as_ref())
}

fn is_quiet(s: &str) -> bool {
    let b = s.as_bytes();
    let num = |i: usize| -> Option<u32> { Some(u32::from(*b.get(i)? - b'0') * 10 + u32::from(*b.get(i + 1)? - b'0')) };
    s.len() == 11
        && b[2] == b':'
        && b[5] == b'-'
        && b[8] == b':'
        && s.bytes().enumerate().all(|(i, c)| [2, 5, 8].contains(&i) || c.is_ascii_digit())
        && matches!((num(0), num(3), num(6), num(9)), (Some(a), Some(b2), Some(c), Some(d)) if a < 24 && b2 < 60 && c < 24 && d < 60)
}

/// The local hour and minute.
fn local_hm(ms: i64) -> (u32, u32) {
    #[cfg(unix)]
    {
        let mut tm: libc::tm = unsafe { std::mem::zeroed() };
        let at: libc::time_t = (ms / 1000) as libc::time_t;
        // SAFETY: both pointers are to locals that live through the call
        if !unsafe { libc::localtime_r(&at, &mut tm) }.is_null() {
            return (tm.tm_hour as u32, tm.tm_min as u32);
        }
    }
    (((ms / 3_600_000) % 24) as u32, ((ms / 60_000) % 60) as u32)
}

/// Within quiet hours ("19:00-07:00" spans midnight), server time.
pub fn in_quiet(quiet: Option<&str>, now_ms: i64) -> bool {
    let Some(q) = quiet.filter(|q| is_quiet(q)) else { return false };
    let n = |i: usize| q[i..i + 2].parse::<u32>().unwrap_or(0);
    let (h, m) = local_hm(now_ms);
    let at = h * 60 + m;
    let (from, to) = (n(0) * 60 + n(3), n(6) * 60 + n(9));
    if from <= to { at >= from && at < to } else { at >= from || at < to }
}

fn iso(ms: i64) -> String {
    crate::native::db::iso(UNIX_EPOCH + Duration::from_millis(ms.max(0) as u64))
}

fn today(ms: i64) -> String {
    crate::native::tracking::day_of(UNIX_EPOCH + Duration::from_millis(ms.max(0) as u64))
}

/// What a collection found: batches of settled canvases, the cursor to ack, and how many wait in all.
struct Found {
    batches: Vec<Value>,
    ids: Vec<i64>,
    cursor: i64,
    waiting: i64,
}

#[derive(Default)]
struct Pending {
    cursor: i64,
    ids: Vec<i64>,
}

fn pending_of(r: &SubRow) -> Option<Pending> {
    let v: Value = serde_json::from_str(r.pending.as_deref()?).ok()?;
    Some(Pending {
        cursor: v["cursor"].as_i64()?,
        ids: v["ids"].as_array()?.iter().filter_map(Value::as_i64).collect(),
    })
}

fn same_batch(p: &Option<Pending>, found: &Found) -> bool {
    p.as_ref()
        .is_some_and(|p| p.ids.len() == found.ids.len() && found.ids.iter().all(|i| p.ids.contains(i)))
}

impl Engine {
    fn sub(&self, db: &Connection, sql: &str, args: impl rusqlite::Params) -> Option<SubRow> {
        db.query_row(&format!("SELECT {SUB} FROM watch_sub WHERE {sql}"), args, sub_of)
            .optional()
            .ok()
            .flatten()
    }

    fn subs(&self, db: &Connection, sql: &str, args: impl rusqlite::Params) -> Vec<SubRow> {
        db.prepare(&format!("SELECT {SUB} FROM watch_sub WHERE {sql}"))
            .and_then(|mut q| q.query_map(args, sub_of).map(|r| r.flatten().collect()))
            .unwrap_or_default()
    }

    /// The person's own ids: here and as their accounts on hosts (`access.idsOf`).
    fn watch_own_ids(&self) -> Vec<String> {
        self.ids_of_me()
    }

    fn watch_person(&self, user_id: &str) -> Option<(String, String)> {
        let (id, name) = self.me();
        (id == user_id).then_some((id, name))
    }

    /// Watching is on here: the canvas's project, and the person's own access (never break-glass).
    fn watch_may(&self, canvas: &str, s: &Scope, projects: &HashMap<String, (String, bool)>) -> bool {
        if s.muted.iter().any(|m| m == canvas) {
            return false;
        }
        let project = self.placement(canvas);
        if !s.projects.contains(&project) && !s.canvases.iter().any(|c| c == canvas) {
            return false;
        }
        if projects.get(&project).is_some_and(|p| p.1) {
            return false;
        }
        true
    }

    fn watch_projects(&self) -> HashMap<String, (String, bool)> {
        self.all_projects().into_iter().map(|p| (p.id, (p.name, p.watch_off))).collect()
    }

    fn watch_tokens(&self) -> Vec<Value> {
        crate::native::tokens::list(&self.db.lock().expect("db"), &self.person_id())
    }

    fn watch_view(&self, r: &SubRow, now: i64) -> Value {
        let token = self.watch_tokens().into_iter().find(|t| t["id"] == json!(r.token_id));
        let s = scope_of(r);
        let mut o = JMap::new();
        o.insert("id".into(), json!(r.id));
        o.insert("tokenId".into(), json!(r.token_id));
        o.insert(
            "agentName".into(),
            json!(token.as_ref().and_then(|t| t["name"].as_str()).unwrap_or("A removed agent")),
        );
        if token.as_ref().is_some_and(|t| t["readOnly"] == json!(true)) {
            o.insert("readOnly".into(), json!(true));
        }
        if self.agent_listening(&r.token_id) {
            o.insert("listening".into(), json!(true));
        }
        o.insert("projects".into(), json!(s.projects));
        o.insert("canvases".into(), json!(s.canvases));
        o.insert("muted".into(), json!(s.muted));
        o.insert("kinds".into(), json!(kinds_of(r)));
        o.insert("settleMin".into(), json!(r.settle_min));
        o.insert("maxWakes".into(), json!(r.max_wakes));
        if let Some(q) = r.quiet.as_deref().filter(|q| !q.is_empty()) {
            o.insert("quiet".into(), json!(q));
        }
        o.insert("paused".into(), json!(r.paused));
        o.insert("wakesToday".into(), json!(self.wakes_today(r, now)));
        let waiting = if self.watch_person(&r.user_id).is_some() {
            self.watch_collect(r, now, "").waiting
        } else {
            0
        };
        o.insert("waiting".into(), json!(waiting));
        o.insert("createdAt".into(), json!(r.created_at));
        Value::Object(o)
    }

    fn wakes_today(&self, r: &SubRow, now: i64) -> i64 {
        if r.wakes_day.as_deref() == Some(today(now).as_str()) { r.wakes } else { 0 }
    }

    fn watch_changed(&self) {
        self.agents_around.emit(super::Event::Wake);
        self.to_me("reports", &json!({}));
    }

    pub fn watch_subs_of(&self, user_id: &str) -> Vec<Value> {
        let rows = self.subs(&self.db.lock().expect("db"), "user_id = ?1 ORDER BY created_at", [user_id]);
        rows.iter().map(|r| self.watch_view(r, now_ms())).collect()
    }

    /// Starts or changes the watch of one of your agents.
    pub fn watch_save(&self, setup: &Value) -> Result<Value, WatchError> {
        let user = self.person_id();
        let token_id = setup["tokenId"].as_str().unwrap_or("");
        let Some(token) = self.watch_tokens().into_iter().find(|t| t["id"] == json!(token_id)) else {
            return fail("Pick one of your agents (Settings → Advanced → API tokens)");
        };
        let projects_all = self.watch_projects();
        let mut projects: Vec<String> = vec![];
        for p in strs(setup.get("projects")) {
            if projects_all.contains_key(&p) && !projects.contains(&p) {
                projects.push(p);
            }
        }
        let mut canvases: Vec<String> = vec![];
        for c in strs(setup.get("canvases")) {
            if !canvases.contains(&c) {
                canvases.push(c);
            }
        }
        if projects.is_empty() && canvases.is_empty() {
            return fail("Pick at least one project to follow");
        }
        let off: Vec<&String> = projects.iter().filter(|p| projects_all.get(*p).is_some_and(|x| x.1)).collect();
        if !off.is_empty() {
            let names: Vec<&str> = off.iter().map(|p| projects_all[*p].0.as_str()).collect();
            return Err(WatchError(409, format!("Its owners turned watching off for {}", names.join(", "))));
        }
        let wanted = strs(setup.get("kinds"));
        let kinds: Vec<&str> = KINDS.iter().copied().filter(|k| wanted.iter().any(|w| w == k)).collect();
        if kinds.is_empty() {
            return fail("Pick at least one thing to be told about");
        }
        let quiet = setup.get("quiet").and_then(Value::as_str).filter(|q| !q.is_empty()).map(str::to_string);
        if let Some(q) = &quiet
            && !is_quiet(q)
        {
            return fail("Quiet hours look like 19:00-07:00");
        }
        let settle = setup["settleMin"].as_f64().unwrap_or(10.0).round().clamp(0.0, 240.0) as i64;
        let wakes = setup["maxWakes"].as_f64().unwrap_or(20.0).round().clamp(1.0, 100.0) as i64;
        let tid = token["id"].as_str().unwrap_or("");
        {
            let db = self.db.lock().expect("db");
            let was = self.sub(&db, "user_id = ?1 AND token_id = ?2", [&user, tid]);
            let muted = was.as_ref().map(|w| scope_of(w).muted).unwrap_or_default();
            let scope = json!({ "projects": projects, "canvases": canvases, "muted": muted }).to_string();
            let kinds_json = json!(kinds).to_string();
            if let Some(w) = was {
                let _ = db.execute(
                    "UPDATE watch_sub SET scope = ?1, kinds = ?2, settle_min = ?3, max_wakes = ?4, quiet = ?5, ring_key = ?6, paused = 0 WHERE id = ?7",
                    params![scope, kinds_json, settle, wakes, quiet, "", w.id],
                );
            } else {
                // A new watch starts from now: nothing that happened before it
                let top: i64 = db.query_row("SELECT COALESCE(MAX(id), 0) FROM change_event", [], |r| r.get(0)).unwrap_or(0);
                let _ = db.execute(
                    "INSERT INTO watch_sub (id, user_id, token_id, scope, kinds, settle_min, max_wakes, quiet, cursor, ring_key, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
                    params![new_uuid(), user, tid, scope, kinds_json, settle, wakes, quiet, top, "", iso(now_ms())],
                );
            }
        }
        self.watch_changed();
        let r = self
            .sub(&self.db.lock().expect("db"), "user_id = ?1 AND token_id = ?2", [&user, tid])
            .expect("saved");
        Ok(json!({ "sub": self.watch_view(&r, now_ms()) }))
    }

    fn watch_mine(&self, id: &str) -> Result<SubRow, WatchError> {
        let user = self.person_id();
        match self.sub(&self.db.lock().expect("db"), "id = ?1", [id]) {
            Some(r) if r.user_id == user => Ok(r),
            _ => Err(WatchError(404, "No such watch".into())),
        }
    }

    /// Pause, resume, or mute a canvas (from a report).
    pub fn watch_update(&self, id: &str, patch: &Value) -> Result<Value, WatchError> {
        let r = self.watch_mine(id)?;
        {
            let db = self.db.lock().expect("db");
            if let Some(p) = patch.get("paused").and_then(Value::as_bool) {
                let _ = db.execute("UPDATE watch_sub SET paused = ?1 WHERE id = ?2", params![i64::from(p), id]);
            }
            let (mute, unmute) = (patch.get("mute").and_then(Value::as_str), patch.get("unmute").and_then(Value::as_str));
            if mute.is_some() || unmute.is_some() {
                let s = scope_of(&r);
                let mut muted: Vec<String> = s.muted.clone();
                if let Some(m) = mute
                    && !muted.iter().any(|x| x == m)
                {
                    muted.push(m.to_string());
                }
                if let Some(u) = unmute {
                    muted.retain(|x| x != u);
                }
                muted.truncate(200);
                let scope = json!({ "projects": s.projects, "canvases": s.canvases, "muted": muted }).to_string();
                let _ = db.execute("UPDATE watch_sub SET scope = ?1 WHERE id = ?2", params![scope, id]);
            }
        }
        self.watch_changed();
        let r = self.sub(&self.db.lock().expect("db"), "id = ?1", [id]).expect("sub");
        Ok(self.watch_view(&r, now_ms()))
    }

    pub fn watch_remove(&self, id: &str) -> Result<(), WatchError> {
        self.watch_mine(id)?;
        let _ = self.db.lock().expect("db").execute("DELETE FROM watch_sub WHERE id = ?1", [id]);
        self.watch_changed();
        Ok(())
    }

    /// A revoked token takes its watch and reports along.
    pub fn watch_forget_token(&self, token_id: &str) {
        let Some(r) = self.sub(&self.db.lock().expect("db"), "token_id = ?1", [token_id]) else {
            return;
        };
        {
            let db = self.db.lock().expect("db");
            let _ = db.execute("DELETE FROM agent_report WHERE sub_id = ?1", [&r.id]);
            let _ = db.execute("DELETE FROM watch_sub WHERE id = ?1", [&r.id]);
        }
        self.watch_changed();
    }

    /// Retention: reports older than `days` go (0 keeps them).
    pub fn watch_prune(&self, days: i64) {
        if days > 0 {
            let _ = self
                .db
                .lock()
                .expect("db")
                .execute("DELETE FROM agent_report WHERE at < ?1", [iso(now_ms() - days * 86_400_000)]);
        }
    }

    /// Agents watching a canvas, for the eye in its people row: "Claude for Juha".
    pub fn watchers(&self, canvas: &str) -> Vec<String> {
        let rows = self.subs(&self.db.lock().expect("db"), "paused = 0", []);
        let projects = self.watch_projects();
        let tokens = self.watch_tokens();
        let mut out = vec![];
        for r in rows {
            let Some((_, name)) = self.watch_person(&r.user_id) else { continue };
            let Some(token) = tokens.iter().find(|t| t["id"] == json!(r.token_id)) else {
                continue;
            };
            let expired = token["expiresAt"]
                .as_str()
                .and_then(crate::native::canvas::format::js_date_ms)
                .is_some_and(|e| e <= now_ms());
            if expired {
                continue;
            }
            if self.watch_may(canvas, &scope_of(&r), &projects) {
                out.push(format!("{} for {}", token["name"].as_str().unwrap_or(""), name));
            }
        }
        out
    }

    // --- The queue ---

    /// Does an event matter to this watch?
    fn watch_wanted(&self, e: &EventRow, kinds: &HashSet<String>, own: &[String], owned: &dyn Fn(&EventRow) -> bool) -> bool {
        if e.by_id.as_deref().is_some_and(|b| own.iter().any(|o| o == b)) {
            return false;
        }
        let has = |k: &str| kinds.contains(k);
        if CODE.contains(&e.kind.as_str()) {
            return has("drift");
        }
        if SIGNALS.contains(&e.kind.as_str()) {
            return has("morning");
        }
        if e.kind == "edited" {
            return has("flagged") || (has("mine") && owned(e));
        }
        if !TRACK.contains(&e.kind.as_str()) {
            return false;
        }
        let (from, to) = (e.data["from"].as_str(), e.data["to"].as_str());
        if has("flagged") && !track_change_flags(&e.kind, from, to).is_empty() {
            return true;
        }
        if !has("mine") {
            return false;
        }
        let me = self.person_id();
        let away = e.kind == "owner" && owner_of(from).and_then(|o| o.0).as_deref() == Some(me.as_str());
        away || owned(e)
    }

    /// What would go out now: batches of settled canvases, the cursor to ack, and how many wait in all.
    fn watch_collect(&self, r: &SubRow, now: i64, base: &str) -> Found {
        let s = scope_of(r);
        let kinds: HashSet<String> = kinds_of(r).into_iter().collect();
        let done: HashSet<i64> = serde_json::from_str::<Vec<i64>>(&r.done_ids).unwrap_or_default().into_iter().collect();
        let own = self.watch_own_ids();
        let me = self.person_id();
        let projects = self.watch_projects();
        let rows: Vec<EventRow> = {
            let db = self.db.lock().expect("db");
            db.prepare("SELECT id, canvas_id, node_id, item_key, kind, data, by_id, by_name, at FROM change_event WHERE id > ?1 ORDER BY id LIMIT ?2")
                .and_then(|mut q| {
                    q.query_map(params![r.cursor, SCAN], |x| {
                        Ok(EventRow {
                            id: x.get(0)?,
                            canvas_id: x.get(1)?,
                            node_id: x.get(2)?,
                            item_key: x.get(3)?,
                            kind: x.get(4)?,
                            data: serde_json::from_str(&x.get::<_, String>(5)?).unwrap_or(Value::Null),
                            by_id: x.get(6)?,
                            by_name: x.get(7)?,
                            at: x.get(8)?,
                        })
                    })
                    .map(|r| r.flatten().collect())
                })
                .unwrap_or_default()
        };
        // Who may watch where, and each canvas's project, before the journal is held again
        let mut allowed: HashMap<String, bool> = HashMap::new();
        let mut project_of: HashMap<String, String> = HashMap::new();
        for e in &rows {
            if !allowed.contains_key(&e.canvas_id) {
                let ok = self.watch_may(&e.canvas_id, &s, &projects);
                allowed.insert(e.canvas_id.clone(), ok);
                project_of.insert(e.canvas_id.clone(), self.placement(&e.canvas_id));
            }
        }
        let db = self.db.lock().expect("db");
        let owned = |e: &EventRow| {
            db.query_row(
                "SELECT 1 FROM track_item WHERE canvas_id = ?1 AND node_id = ?2 AND (item_key = ?3 OR item_key = '') AND owner_id = ?4",
                params![e.canvas_id, e.node_id, e.item_key, me],
                |_| Ok(()),
            )
            .is_ok()
        };
        let mut by_canvas: Vec<(String, Vec<&EventRow>)> = vec![];
        for e in &rows {
            if done.contains(&e.id) {
                continue;
            }
            if !allowed[&e.canvas_id] || !self.watch_wanted(e, &kinds, &own, &owned) {
                continue;
            }
            match by_canvas.iter_mut().find(|(c, _)| *c == e.canvas_id) {
                Some((_, l)) => l.push(e),
                None => by_canvas.push((e.canvas_id.clone(), vec![e])),
            }
        }
        let settle_ms = r.settle_min * 60_000;
        let mut batches = vec![];
        let mut ids: Vec<i64> = vec![];
        let mut held = i64::MAX;
        let mut waiting = 0;
        for (canvas, events) in &by_canvas {
            waiting += events.len() as i64;
            let last: Option<String> = db
                .query_row(
                    "SELECT MAX(at) FROM (SELECT MAX(at) AS at FROM change_event WHERE canvas_id = ?1 AND by_id IS NOT NULL UNION ALL SELECT MAX(at) AS at FROM node_version WHERE canvas_id = ?1)",
                    [canvas],
                    |x| x.get(0),
                )
                .ok()
                .flatten();
            let settled = last
                .as_deref()
                .is_none_or(|l| crate::native::canvas::format::js_date_ms(l).is_some_and(|ms| now - ms >= settle_ms));
            if !settled || batches.len() >= MAX_CANVASES {
                held = held.min(events[0].id);
                continue;
            }
            let take = &events[..events.len().min(MAX_EVENTS * 3)];
            if take.len() < events.len() {
                held = held.min(events[take.len()].id);
            }
            let folded: Vec<(Vec<i64>, Value)> = fold(&db, take, base, canvas).into_iter().take(MAX_EVENTS).collect();
            let kept: HashSet<i64> = folded.iter().flat_map(|f| f.0.iter().copied()).collect();
            for e in take {
                if !kept.contains(&e.id) {
                    held = held.min(e.id);
                }
            }
            for f in &folded {
                ids.extend(&f.0);
            }
            let title: String = db
                .query_row("SELECT title FROM track_canvas WHERE canvas_id = ?1", [canvas], |x| x.get(0))
                .unwrap_or_default();
            let project = project_of.get(canvas).and_then(|p| projects.get(p)).map(|p| p.0.clone()).unwrap_or_default();
            batches.push(json!({
                "canvas": { "id": canvas, "title": title, "project": project, "url": format!("{base}/c/{}", enc(canvas)) },
                "events": folded.into_iter().map(|f| f.1).collect::<Vec<_>>(),
            }));
        }
        let top = rows.last().map_or(r.cursor, |e| e.id);
        let cursor = if held == i64::MAX { r.cursor.max(top) } else { r.cursor.max(held - 1) };
        Found { batches, ids, cursor, waiting }
    }

    fn watch_sub_of(&self, agent: &Agent) -> Result<SubRow, WatchError> {
        self.sub(&self.db.lock().expect("db"), "token_id = ?1", [&agent.token_id]).ok_or_else(|| {
            WatchError(
                404,
                "This agent watches nothing yet: its person sets that up in Lanka (Assistant → Watch with an agent)".into(),
            )
        })
    }

    /// Batches that would go out now, or why none do. Counts a wake when a batch is new.
    pub fn watch_next(&self, agent: &Agent, base: &str, now: i64) -> Result<Value, WatchError> {
        let r = self.watch_sub_of(agent)?;
        let mut wakes_today = self.wakes_today(&r, now);
        let who = json!({ "person": self.me().1 });
        let budget = |w: i64| json!({ "wakesToday": w, "max": r.max_wakes });
        let empty = |why: Option<&str>, held: i64, w: i64| {
            let mut o = json!({ "cursor": r.cursor, "budget": budget(w), "agent": who, "batches": [] });
            if held != 0 {
                o["held"] = json!(held);
            }
            if let Some(why) = why {
                o["why"] = json!(why);
            }
            o
        };
        let found = self.watch_collect(&r, now, base);
        if r.paused {
            return Ok(empty(Some("paused"), found.waiting, wakes_today));
        }
        if found.batches.is_empty() {
            // Nothing to hand out: move past what doesn't matter
            if found.cursor > r.cursor && r.pending.is_none() {
                let _ = self
                    .db
                    .lock()
                    .expect("db")
                    .execute("UPDATE watch_sub SET cursor = ?1 WHERE id = ?2", params![found.cursor, r.id]);
            }
            return Ok(empty(None, found.waiting, wakes_today));
        }
        if in_quiet(r.quiet.as_deref(), now) {
            return Ok(empty(Some("quiet"), found.waiting, wakes_today));
        }
        if !same_batch(&pending_of(&r), &found) {
            if wakes_today >= r.max_wakes {
                return Ok(empty(Some("cap"), found.waiting, wakes_today));
            }
            wakes_today += 1;
            let p = json!({ "cursor": found.cursor, "ids": found.ids }).to_string();
            let _ = self.db.lock().expect("db").execute(
                "UPDATE watch_sub SET pending = ?1, wakes = ?2, wakes_day = ?3 WHERE id = ?4",
                params![p, wakes_today, today(now), r.id],
            );
        }
        Ok(json!({ "cursor": found.cursor, "budget": budget(wakes_today), "agent": who, "batches": found.batches }))
    }

    /// Long-polls for batches (up to `timeout_ms`), checking every few seconds; `gone` ends it early (the caller left).
    pub async fn watch_wait(
        self: &std::sync::Arc<Self>,
        agent: &Agent,
        base: &str,
        timeout_ms: i64,
        gone: impl std::future::Future<Output = ()>,
    ) -> Result<Value, WatchError> {
        let token = agent.token_id.clone();
        {
            let mut w = self.agents_around.watch_waits.lock().expect("waits");
            w.entry(token.clone()).or_default().open += 1;
        }
        let end = now_ms() + timeout_ms;
        tokio::pin!(gone);
        let out = loop {
            if !self.token_alive(&token) {
                break Err(WatchError(401, "This token no longer works (revoked or expired)".into()));
            }
            let e = self.clone();
            let (a, b) = (agent.clone(), base.to_string());
            let out = tokio::task::spawn_blocking(move || e.watch_next(&a, &b, now_ms()))
                .await
                .expect("a blocking task");
            let out = match out {
                Ok(o) => o,
                Err(err) => break Err(err),
            };
            let left = end - now_ms();
            if out["batches"].as_array().is_some_and(|b| !b.is_empty()) || left <= 0 || out["why"] == json!("off") {
                break Ok(out);
            }
            let mut quit = false;
            tokio::select! {
                () = tokio::time::sleep(Duration::from_millis(left.min(3000) as u64)) => {}
                () = &mut gone => quit = true,
            }
            if quit {
                break Ok(self.watch_next(agent, base, now_ms())?);
            }
        };
        let mut w = self.agents_around.watch_waits.lock().expect("waits");
        if let Some(x) = w.get_mut(&token) {
            x.open = x.open.saturating_sub(1);
            x.last = now_ms();
        }
        out
    }

    /// Done with the batch: the cursor moves past it. Acking an older batch does nothing.
    pub fn watch_ack(&self, agent: &Agent, cursor: i64) -> Result<Value, WatchError> {
        let r = self.watch_sub_of(agent)?;
        let Some(p) = pending_of(&r).filter(|p| p.cursor == cursor) else {
            return Ok(json!({ "cursor": r.cursor }));
        };
        let next = r.cursor.max(p.cursor);
        let mut done: Vec<i64> = serde_json::from_str(&r.done_ids).unwrap_or_default();
        for id in p.ids {
            if !done.contains(&id) {
                done.push(id);
            }
        }
        done.retain(|id| *id > next);
        if done.len() > MAX_DONE {
            done.drain(..done.len() - MAX_DONE);
        }
        let _ = self.db.lock().expect("db").execute(
            "UPDATE watch_sub SET cursor = ?1, done_ids = ?2, pending = NULL WHERE id = ?3",
            params![next, json!(done).to_string(), r.id],
        );
        self.watch_changed();
        Ok(json!({ "cursor": next }))
    }

    /// A token waits for events now, or did within the last minute.
    pub fn watching_now(&self, token_id: &str, now: i64) -> bool {
        let w = self.agents_around.watch_waits.lock().expect("waits");
        w.get(token_id).is_some_and(|w| w.open > 0 || now - w.last < 70_000)
    }

    /// For the ring (the plugin's monitor): how many changes the token's agent would get now. Settled, its own access, not
    /// paused, outside quiet hours, within the day's wakes (a batch it already holds counts until acked).
    pub fn watch_ready_count(&self, token_id: &str, now: i64) -> i64 {
        let Some(r) = self.sub(&self.db.lock().expect("db"), "token_id = ?1", [token_id]) else {
            return 0;
        };
        if self.watch_person(&r.user_id).is_none() || r.paused || in_quiet(r.quiet.as_deref(), now) {
            return 0;
        }
        let found = self.watch_collect(&r, now, "");
        if found.batches.is_empty() {
            return 0;
        }
        if !same_batch(&pending_of(&r), &found) && self.wakes_today(&r, now) >= r.max_wakes {
            return 0;
        }
        found.batches.iter().map(|b| b["events"].as_array().map_or(0, Vec::len) as i64).sum()
    }

    // --- Reports ---

    fn report_json(r: &rusqlite::Row) -> rusqlite::Result<Value> {
        let refs: Value = serde_json::from_str(&r.get::<_, String>("refs")?).unwrap_or(json!([]));
        Ok(json!({
            "id": r.get::<_, String>("id")?, "subId": r.get::<_, String>("sub_id")?, "agentName": r.get::<_, String>("agent_name")?,
            "title": r.get::<_, String>("title")?, "body": r.get::<_, String>("body")?, "refs": refs, "importance": r.get::<_, String>("importance")?,
            "at": r.get::<_, String>("at")?, "read": r.get::<_, Option<String>>("read_at")?.is_some_and(|t| !t.is_empty()),
        }))
    }

    /// An agent writes to its person: at most 10 a day; refs only to canvases the person can open.
    pub fn watch_report(&self, agent: &Agent, input: &Value, now: i64) -> Result<Value, WatchError> {
        let r = self.watch_sub_of(agent)?;
        let title = slice16(js_trim(input["title"].as_str().unwrap_or("")), 200);
        let body = slice16(js_trim(input["text"].as_str().unwrap_or("")), 8000);
        if title.is_empty() || body.is_empty() {
            return fail("A report needs a title and some text");
        }
        // The local day's start
        let since = {
            let (h, m) = local_hm(now);
            iso(now - (i64::from(h) * 60 + i64::from(m)) * 60_000 - (now / 1000 % 60) * 1000 - now % 1000)
        };
        let n: i64 = self
            .db
            .lock()
            .expect("db")
            .query_row("SELECT COUNT(*) FROM agent_report WHERE sub_id = ?1 AND at >= ?2", params![r.id, since], |x| {
                x.get(0)
            })
            .unwrap_or(0);
        if n >= REPORTS_A_DAY {
            return Err(WatchError(
                429,
                format!("At most {REPORTS_A_DAY} reports a day; the rest can wait for tomorrow"),
            ));
        }
        let mut refs: Vec<Value> = vec![];
        {
            let db = self.db.lock().expect("db");
            for rf in input["refs"]
                .as_array()
                .map(|a| a.iter().take(MAX_REFS).collect::<Vec<_>>())
                .unwrap_or_default()
            {
                let canvas = slice16(rf["canvasId"].as_str().unwrap_or(""), 80);
                let title: Option<String> = db
                    .query_row("SELECT title FROM track_canvas WHERE canvas_id = ?1", [&canvas], |x| x.get(0))
                    .optional()
                    .ok()
                    .flatten();
                let Some(canvas_title) = title.filter(|_| !canvas.is_empty()) else { continue };
                let node = rf["nodeId"].as_str().filter(|n| !n.is_empty()).map(|n| slice16(n, 80));
                let v: Option<(String, String)> = node.as_ref().and_then(|n| {
                    db.query_row(
                        "SELECT title, text FROM node_version WHERE canvas_id = ?1 AND node_id = ?2 ORDER BY seq DESC LIMIT 1",
                        params![canvas, n],
                        |x| Ok((x.get(0)?, x.get(1)?)),
                    )
                    .optional()
                    .ok()
                    .flatten()
                });
                let mut o = JMap::new();
                o.insert("canvasId".into(), json!(canvas));
                if let Some(n) = &node {
                    o.insert("nodeId".into(), json!(n));
                }
                if !canvas_title.is_empty() {
                    o.insert("canvasTitle".into(), json!(canvas_title));
                }
                if let Some(l) = v.map(|(t, x)| display_title(&t, &x)).filter(|l| !l.is_empty()) {
                    o.insert("label".into(), json!(l));
                }
                refs.push(Value::Object(o));
            }
        }
        let id = new_uuid();
        let important = input["importance"] == json!("important");
        let importance = if important { "important" } else { "info" };
        {
            let db = self.db.lock().expect("db");
            let _ = db.execute(
                "INSERT INTO agent_report (id, sub_id, user_id, agent_name, title, body, refs, importance, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                params![id, r.id, r.user_id, agent.name, title, body, json!(refs).to_string(), importance, iso(now)],
            );
        }
        self.watch_changed();
        if important {
            let mut d = json!({ "by": agent.name, "text": title, "threadId": id });
            if let Some(first) = refs.first() {
                d["canvasId"] = first["canvasId"].clone();
                if first.get("canvasTitle").is_some() {
                    d["canvasTitle"] = first["canvasTitle"].clone();
                }
            }
            self.notify(std::slice::from_ref(&r.user_id), "watch", d);
        }
        let db = self.db.lock().expect("db");
        db.query_row("SELECT * FROM agent_report WHERE id = ?1", [&id], Self::report_json)
            .map_err(|e| WatchError(500, e.to_string()))
    }

    pub fn watch_reports(&self, limit: i64) -> Value {
        let user = self.person_id();
        let db = self.db.lock().expect("db");
        let reports: Vec<Value> = db
            .prepare("SELECT * FROM agent_report WHERE user_id = ?1 ORDER BY at DESC LIMIT ?2")
            .and_then(|mut q| q.query_map(params![user, limit], Self::report_json).map(|r| r.flatten().collect()))
            .unwrap_or_default();
        let unread: i64 = db
            .query_row("SELECT COUNT(*) FROM agent_report WHERE user_id = ?1 AND read_at IS NULL", [&user], |x| {
                x.get(0)
            })
            .unwrap_or(0);
        json!({ "reports": reports, "unread": unread })
    }

    pub fn watch_report_for(&self, id: &str) -> Result<Value, WatchError> {
        let user = self.person_id();
        let db = self.db.lock().expect("db");
        db.query_row(
            "SELECT * FROM agent_report WHERE id = ?1 AND user_id = ?2",
            params![id, user],
            Self::report_json,
        )
        .optional()
        .ok()
        .flatten()
        .ok_or_else(|| WatchError(404, "No such report".into()))
    }

    pub fn watch_mark_read(&self, ids: Option<&[String]>) {
        let user = self.person_id();
        let at = iso(now_ms());
        {
            let db = self.db.lock().expect("db");
            match ids {
                None => {
                    let _ = db.execute("UPDATE agent_report SET read_at = ?1 WHERE user_id = ?2 AND read_at IS NULL", params![at, user]);
                }
                Some(ids) => {
                    for id in ids.iter().take(200) {
                        let _ = db.execute(
                            "UPDATE agent_report SET read_at = ?1 WHERE id = ?2 AND user_id = ?3 AND read_at IS NULL",
                            params![at, id, user],
                        );
                    }
                }
            }
        }
        self.watch_changed();
    }
}

fn new_uuid() -> String {
    uuid::Uuid::new_v4().to_string()
}

/// `encodeURIComponent`.
fn enc(s: &str) -> String {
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

/// One entry per note or item and kind (the newest wins); edited notes carry their changed lines.
fn fold(db: &Connection, events: &[&EventRow], base: &str, canvas: &str) -> Vec<(Vec<i64>, Value)> {
    let mut groups: Vec<(String, Vec<&EventRow>)> = vec![];
    for e in events {
        let rule = if CODE.contains(&e.kind.as_str()) {
            format!(":{}", e.data["to"].as_str().unwrap_or("").split(':').next().unwrap_or(""))
        } else {
            String::new()
        };
        let k = format!("{}/{}/{}{}", e.node_id, e.item_key, e.kind, rule);
        match groups.iter_mut().find(|(g, _)| *g == k) {
            Some((_, l)) => l.push(e),
            None => groups.push((k, vec![e])),
        }
    }
    groups
        .into_iter()
        .map(|(_, list)| {
            let first = list[0];
            let e = list[list.len() - 1];
            let d = &e.data;
            let from = first.data["from"].as_str();
            let kind = e.kind.as_str();
            let flags: Vec<String> = if kind == "edited" {
                d["flags"]
                    .as_array()
                    .map(|a| {
                        a.iter()
                            .filter_map(|f| f.as_str().filter(|f| CHANGE_FLAGS.contains(f)).map(str::to_string))
                            .collect()
                    })
                    .unwrap_or_default()
            } else if TRACK.contains(&kind) {
                track_change_flags(kind, from, d["to"].as_str()).into_iter().map(str::to_string).collect()
            } else {
                vec![]
            };
            let v: Option<(String, String)> = db
                .query_row(
                    "SELECT title, text FROM node_version WHERE canvas_id = ?1 AND node_id = ?2 ORDER BY seq DESC LIMIT 1",
                    params![canvas, e.node_id],
                    |x| Ok((x.get(0)?, x.get(1)?)),
                )
                .optional()
                .ok()
                .flatten();
            let note_title = v
                .as_ref()
                .map(|(t, x)| display_title(t, x))
                .filter(|t| !t.is_empty())
                .or_else(|| d["label"].as_str().filter(|l| !l.is_empty()).map(str::to_string))
                .unwrap_or_else(|| "Untitled".into());
            let diff = if kind == "edited" {
                diff_since(db, canvas, &e.node_id, &first.at)
            } else {
                None
            };
            let mut by: Vec<&str> = vec![];
            for x in &list {
                if !by.contains(&x.by_name.as_str()) {
                    by.push(&x.by_name);
                }
            }
            let mut o = JMap::new();
            o.insert("id".into(), json!(e.id));
            o.insert("ids".into(), json!(list.iter().map(|x| x.id).collect::<Vec<_>>()));
            o.insert("kind".into(), json!(kind));
            o.insert("flags".into(), json!(flags));
            o.insert(
                "label".into(),
                json!(d["label"].as_str().filter(|l| !l.is_empty()).map_or(note_title.clone(), str::to_string)),
            );
            o.insert("key".into(), json!(e.item_key));
            o.insert(
                "note".into(),
                json!({ "id": e.node_id, "title": note_title, "url": format!("{base}/c/{}?node={}", enc(canvas), enc(&e.node_id)) }),
            );
            o.insert("by".into(), json!(by.join(", ")));
            o.insert("at".into(), json!(e.at));
            o.insert(
                "summary".into(),
                json!(if kind == "edited" {
                    d["summary"].as_str().unwrap_or("").to_string()
                } else {
                    track_change_text(kind, from, d["to"].as_str())
                }),
            );
            if let Some(diff) = diff {
                o.insert("diff".into(), json!(diff));
            }
            (list.iter().map(|x| x.id).collect(), Value::Object(o))
        })
        .collect()
}

/// Changed lines of a note from its last version before `at` to its newest: + and − lines only, at most 40.
fn diff_since(db: &Connection, canvas: &str, node: &str, at: &str) -> Option<String> {
    // The version the first event came with is the newest at or before it; the one before that is where it started
    let before: Vec<String> = db
        .prepare("SELECT text FROM node_version WHERE canvas_id = ?1 AND node_id = ?2 AND at <= ?3 ORDER BY seq DESC LIMIT 2")
        .and_then(|mut q| q.query_map(params![canvas, node, at], |x| x.get(0)).map(|r| r.flatten().collect()))
        .unwrap_or_default();
    let before = before.get(1)?;
    let now: String = db
        .query_row(
            "SELECT text FROM node_version WHERE canvas_id = ?1 AND node_id = ?2 ORDER BY seq DESC LIMIT 1",
            params![canvas, node],
            |x| x.get(0),
        )
        .optional()
        .ok()
        .flatten()?;
    let (a, b): (Vec<&str>, Vec<&str>) = (before.split('\n').collect(), now.split('\n').collect());
    let lines: Vec<String> = diff_lines(&a, &b)
        .into_iter()
        .filter(|(op, _)| *op != '=')
        .map(|(op, t)| format!("{} {t}", if op == '+' { '+' } else { '−' }))
        .collect();
    if lines.is_empty() {
        return None;
    }
    Some(if lines.len() > MAX_DIFF_LINES {
        let mut l: Vec<String> = lines[..MAX_DIFF_LINES].to_vec();
        l.push(format!("… {} more lines", lines.len() - MAX_DIFF_LINES));
        l.join("\n")
    } else {
        lines.join("\n")
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::native::tokens::{self, Source};

    fn engine() -> (tempfile::TempDir, Engine, String, Agent) {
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
        let e = Engine::open(&crate::config::engine_config(&env), &env).expect("engine");
        let project = e.create_project("Plan");
        let (_, token) = tokens::create(&e.db.lock().expect("db"), &e.person_id(), "Claude (Ann)", None, false, Source::Browser);
        let agent = Agent {
            token_id: token["id"].as_str().unwrap().to_string(),
            name: "Claude (Ann)".into(),
            read_only: false,
        };
        (dir, e, project, agent)
    }

    fn setup(project: &str, agent: &Agent) -> Value {
        json!({ "tokenId": agent.token_id, "projects": [project], "kinds": ["flagged", "mine"], "settleMin": 10, "maxWakes": 20 })
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_watch_is_saved_paused_muted_and_deleted() {
        let (_dir, e, project, agent) = engine();
        let w = e.watch_save(&json!({ "quiet": "19:00-07:00", "tokenId": agent.token_id, "projects": [project], "kinds": ["mine", "flagged"], "settleMin": 10, "maxWakes": 20 })).unwrap()["sub"].clone();
        let id = w["id"].as_str().unwrap().to_string();
        assert_eq!(
            (
                w["projects"].clone(),
                w["canvases"].clone(),
                w["muted"].clone(),
                w["kinds"].clone(),
                w["settleMin"].clone(),
                w["maxWakes"].clone(),
                w["quiet"].clone(),
                w["paused"].clone()
            ),
            (
                json!([project]),
                json!([]),
                json!([]),
                json!(["flagged", "mine"]),
                json!(10),
                json!(20),
                json!("19:00-07:00"),
                json!(false)
            )
        );
        e.watch_update(&id, &json!({ "paused": true })).unwrap();
        e.watch_update(&id, &json!({ "mute": "C1" })).unwrap();
        let again = e
            .watch_save(&json!({ "tokenId": agent.token_id, "projects": [project], "kinds": ["drift"], "settleMin": 30 }))
            .unwrap()["sub"]
            .clone();
        assert_eq!(
            (
                again["id"].clone(),
                again["kinds"].clone(),
                again["settleMin"].clone(),
                again["muted"].clone(),
                again.get("quiet").cloned()
            ),
            (json!(id), json!(["drift"]), json!(30), json!(["C1"]), None)
        );
        assert_eq!(e.watch_update(&id, &json!({ "unmute": "C1" })).unwrap()["muted"], json!([]));
        assert_eq!(e.watch_subs_of(&e.person_id()).len(), 1);
        e.watch_remove(&id).unwrap();
        assert!(e.watch_subs_of(&e.person_id()).is_empty());
        assert_eq!(e.watch_remove(&id).unwrap_err().0, 404);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_watch_needs_a_project_and_a_kind_and_takes_quiet_hours_only_as_a_range() {
        let (_dir, e, project, agent) = engine();
        let with = |k: &str, v: Value| {
            let mut s = setup(&project, &agent);
            s[k] = v;
            s
        };
        assert_eq!(e.watch_save(&with("kinds", json!([]))).unwrap_err().0, 400);
        assert_eq!(e.watch_save(&with("projects", json!([]))).unwrap_err().0, 400);
        assert_eq!(e.watch_save(&with("quiet", json!("evenings"))).unwrap_err().0, 400);
        assert_eq!(e.watch_save(&with("tokenId", json!("nope"))).unwrap_err().0, 400);
        let w = e.watch_save(&with("canvases", json!(["C2"]))).unwrap()["sub"].clone();
        assert_eq!(w["canvases"], json!(["C2"]));
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn reports_come_newest_first_with_read_marks_and_need_a_title_and_text() {
        let (_dir, e, project, agent) = engine();
        e.watch_save(&setup(&project, &agent)).unwrap();
        let a = e
            .watch_report(
                &agent,
                &json!({ "title": "Morning", "text": "3 late items", "refs": [], "importance": "important" }),
                1_800_000_000_000,
            )
            .unwrap();
        let b = e
            .watch_report(&agent, &json!({ "title": "Drift", "text": "A PR merged" }), 1_800_000_100_000)
            .unwrap();
        let all = e.watch_reports(10);
        let rows = all["reports"].as_array().unwrap();
        assert_eq!(
            rows.iter().map(|r| r["title"].clone()).collect::<Vec<_>>(),
            vec![json!("Drift"), json!("Morning")]
        );
        assert_eq!(
            (
                rows[0]["importance"].clone(),
                rows[1]["importance"].clone(),
                rows[0]["read"].clone(),
                all["unread"].clone()
            ),
            (json!("info"), json!("important"), json!(false), json!(2))
        );
        e.watch_mark_read(Some(&[a["id"].as_str().unwrap().to_string()]));
        assert_eq!(e.watch_report_for(a["id"].as_str().unwrap()).unwrap()["read"], json!(true));
        assert_eq!(e.watch_report_for(b["id"].as_str().unwrap()).unwrap()["read"], json!(false));
        assert_eq!(
            e.watch_report(&agent, &json!({ "title": "", "text": "x" }), 1_800_000_200_000).unwrap_err().0,
            400
        );
        assert_eq!(
            e.watch_report(&agent, &json!({ "title": "x", "text": "" }), 1_800_000_200_000).unwrap_err().0,
            400
        );
    }
}
