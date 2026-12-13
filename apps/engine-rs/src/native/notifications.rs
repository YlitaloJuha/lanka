//! Notifications (`notifications/notifications.ts`, `notifier.ts`) in the person's own doc (core `me-doc.ts`):
//! `notifications` id → { kind, at, data }, `read` and `agentRead` marks, `notifyLevels`, `unfollowed`, `prefs.digest`.
//! Kept 90 days. Sections tell the person with `Engine::notify` (their choices apply) or `notify_send` (whatever they chose).

use super::Engine;
use super::canvas::doc::{any_of, value_of};
use super::text::{is_safe_id, js_stringify, new_id, slice16};
use axum::body::Body;
use axum::extract::State;
use axum::http::Response;
use serde_json::{Map as JMap, Value, json};
use std::collections::{BTreeSet, HashMap};
use std::sync::{Arc, Mutex};
use yrs::{Any, Doc, Map, MapRef, Out, ReadTxn, Transact, TransactionMut};

const ORIGIN_ME: &str = "lanka:me";
pub const KEEP_DAYS: i64 = 90;
/// A change this soon after making someone owner, by the same person, joins that notice.
const JOINS_ASSIGNED_MS: i64 = 10 * 60_000;
/// core `LIMITS.text`.
const TEXT_LIMIT: usize = 8000;
const LIST_LIMIT: usize = 50;

/// Includes `agree`, which Lanka no longer writes: old notices stay readable.
pub const KINDS: [&str; 17] = [
    "mention",
    "reply",
    "shared",
    "project",
    "update",
    "backup",
    "alert",
    "admin",
    "git",
    "assigned",
    "changed",
    "digest",
    "watch",
    "agent",
    "agree",
    "chat",
    "milestone",
];
/// Kinds a project's level applies to.
const PROJECT_KINDS: [&str; 8] = ["mention", "reply", "shared", "git", "assigned", "changed", "digest", "milestone"];
/// What `mentions` keeps.
const MENTION_KINDS: [&str; 5] = ["mention", "shared", "assigned", "changed", "milestone"];

/// One notice as the API gives it (core `AppNotification`).
#[derive(Debug, Clone, PartialEq)]
pub struct Item {
    pub id: String,
    pub kind: String,
    pub at: String,
    pub data: JMap<String, Value>,
    pub read: bool,
    pub agent_read: bool,
}

impl Item {
    pub fn json(&self) -> Value {
        json!({ "id": self.id, "kind": self.kind, "at": self.at, "read": self.read, "data": self.data })
    }
}

/// The time given out last: each notice gets a later one, so newest first holds within a millisecond.
static LAST: Mutex<String> = Mutex::new(String::new());

fn next_at() -> String {
    let now = super::db::iso_now();
    let mut last = LAST.lock().unwrap_or_else(|e| e.into_inner());
    *last = if now > *last {
        now
    } else {
        let ms = super::canvas::format::js_date_ms(&last).unwrap_or(0) + 1;
        super::db::iso(std::time::UNIX_EPOCH + std::time::Duration::from_millis(ms.max(0) as u64))
    };
    last.clone()
}

fn utf16_len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// What a personal doc holds of one notice: a long quote is cut to fit.
pub(crate) fn fit(data: JMap<String, Value>) -> JMap<String, Value> {
    let over = utf16_len(&js_stringify(&Value::Object(data.clone()))) as i64 - TEXT_LIMIT as i64;
    let Some(text) = data.get("text").and_then(Value::as_str).filter(|t| !t.is_empty() && over > 0) else {
        return data;
    };
    let keep = (utf16_len(text) as i64 - over - 1).max(0) as usize;
    let mut out = data.clone();
    out.insert("text".into(), json!(format!("{}…", slice16(text, keep))));
    out
}

pub(crate) fn too_long(data: &JMap<String, Value>) -> bool {
    utf16_len(&js_stringify(&Value::Object(data.clone()))) > TEXT_LIMIT
}

fn map(doc: &Doc, name: &str) -> MapRef {
    doc.get_or_insert_map(name)
}

fn plain<T: ReadTxn>(m: &MapRef, txn: &T, key: &str) -> Option<Value> {
    match m.get(txn, key)? {
        Out::Any(Any::Undefined) => None,
        Out::Any(a) => Some(value_of(&a)),
        _ => None,
    }
}

fn record(v: Option<Value>) -> Option<JMap<String, Value>> {
    match v? {
        Value::Object(o) => Some(o),
        _ => None,
    }
}

/// core `agentMarks`: an old single time is the local agent's.
fn agent_marks(v: Option<Value>) -> JMap<String, Value> {
    match v {
        Some(Value::String(at)) => JMap::from_iter([("local".to_string(), json!(at))]),
        Some(Value::Object(o)) => o.into_iter().filter(|(_, at)| at.is_string()).collect(),
        _ => JMap::new(),
    }
}

/// `localeCompare` for ids and times: letters before case, then lower case first.
fn locale_cmp(a: &str, b: &str) -> std::cmp::Ordering {
    a.to_lowercase()
        .cmp(&b.to_lowercase())
        .then_with(|| a.chars().map(char::is_uppercase).cmp(b.chars().map(char::is_uppercase)))
}

/// core `notificationsOf`: newest first; `unread`: the person hasn't read them.
pub fn list(doc: &Doc, unread: bool) -> Vec<Item> {
    let (all, read, agent_read) = (map(doc, "notifications"), map(doc, "read"), map(doc, "agentRead"));
    let txn = doc.transact();
    let mut out: Vec<Item> = all
        .keys(&txn)
        .filter_map(|id| {
            let r = record(plain(&all, &txn, id))?;
            let kind = r.get("kind").and_then(Value::as_str).filter(|k| KINDS.contains(k))?;
            let at = r.get("at").and_then(Value::as_str).filter(|a| !a.is_empty())?;
            let data = record(r.get("data").cloned())?;
            Some(Item {
                id: id.to_string(),
                kind: kind.to_string(),
                at: at.to_string(),
                data,
                read: read.contains_key(&txn, id),
                agent_read: agent_read.contains_key(&txn, id),
            })
        })
        .filter(|n| !unread || !n.read)
        .collect();
    out.sort_by(|a, b| locale_cmp(&b.at, &a.at).then_with(|| locale_cmp(&a.id, &b.id)));
    out
}

fn tx<R>(doc: &Doc, f: impl FnOnce(&mut TransactionMut) -> R) -> R {
    let mut txn = doc.transact_mut_with(ORIGIN_ME);
    f(&mut txn)
}

fn put(m: &MapRef, txn: &mut TransactionMut, key: &str, v: Option<Value>) {
    match v {
        Some(v) => {
            m.insert(txn, key, any_of(&v));
        }
        None => {
            m.remove(txn, key);
        }
    }
}

/// core `addNotification`; None when the data says too much.
pub fn add(doc: &Doc, kind: &str, data: &JMap<String, Value>, at: &str) -> Option<String> {
    if !KINDS.contains(&kind) || too_long(data) {
        return None;
    }
    let id = new_id();
    let notifications = map(doc, "notifications");
    tx(doc, |t| put(&notifications, t, &id, Some(json!({ "kind": kind, "at": at, "data": data }))));
    Some(id)
}

/// core `setNotificationData`: its time and read marks stay.
pub fn set_data(doc: &Doc, id: &str, data: &JMap<String, Value>) {
    let notifications = map(doc, "notifications");
    let Some(mut r) = record(plain(&notifications, &doc.transact(), id)) else {
        return;
    };
    if too_long(data) {
        return;
    }
    r.insert("data".into(), Value::Object(data.clone()));
    tx(doc, |t| put(&notifications, t, id, Some(Value::Object(r))));
}

/// core `dropNotifications`.
pub fn drop_ids(doc: &Doc, ids: &[String]) {
    let all = map(doc, "notifications");
    let todo: Vec<&String> = {
        let txn = doc.transact();
        ids.iter().filter(|id| all.contains_key(&txn, id)).collect()
    };
    if todo.is_empty() {
        return;
    }
    let maps = [all, map(doc, "read"), map(doc, "agentRead")];
    tx(doc, |t| {
        for id in todo {
            for m in &maps {
                m.remove(t, id);
            }
        }
    });
}

/// core `markNotificationsRead`: the given ones, or all (None).
pub fn mark_read(doc: &Doc, ids: Option<&[String]>, at: &str) {
    let (all, marks) = (map(doc, "notifications"), map(doc, "read"));
    let todo: Vec<String> = {
        let txn = doc.transact();
        let pool: Vec<String> = ids.map_or_else(|| all.keys(&txn).map(str::to_string).collect(), <[String]>::to_vec);
        pool.into_iter()
            .filter(|id| all.contains_key(&txn, id) && !marks.contains_key(&txn, id))
            .collect()
    };
    if !todo.is_empty() {
        tx(doc, |t| todo.iter().for_each(|id| put(&marks, t, id, Some(json!(at)))));
    }
}

/// core `markAgentRead`: an agent read its person's notices for itself; the bell stays.
pub fn mark_agent_read(doc: &Doc, ids: Option<&[String]>, agent: &str, at: &str) {
    if !is_safe_id(agent) {
        return;
    }
    let (all, marks) = (map(doc, "notifications"), map(doc, "agentRead"));
    let todo: Vec<(String, JMap<String, Value>)> = {
        let txn = doc.transact();
        let pool: Vec<String> = ids.map_or_else(|| all.keys(&txn).map(str::to_string).collect(), <[String]>::to_vec);
        pool.into_iter()
            .filter(|id| all.contains_key(&txn, id))
            .map(|id| {
                let m = agent_marks(plain(&marks, &txn, &id));
                (id, m)
            })
            .filter(|(_, m)| !m.contains_key(agent))
            .collect()
    };
    if !todo.is_empty() {
        tx(doc, |t| {
            for (id, mut m) in todo {
                m.insert(agent.to_string(), json!(at));
                put(&marks, t, &id, Some(Value::Object(m)));
            }
        });
    }
}

/// core `agentReadOf`.
pub fn agent_read_of(doc: &Doc, agent: &str) -> BTreeSet<String> {
    let marks = map(doc, "agentRead");
    let txn = doc.transact();
    marks
        .keys(&txn)
        .filter(|id| agent_marks(plain(&marks, &txn, id)).contains_key(agent))
        .map(str::to_string)
        .collect()
}

/// core `forgetAgentReads`: an agent that went.
pub fn forget_agent_reads(doc: &Doc, agent: &str) -> bool {
    let marks = map(doc, "agentRead");
    let mine: Vec<(String, JMap<String, Value>)> = {
        let txn = doc.transact();
        marks
            .keys(&txn)
            .map(|id| (id.to_string(), agent_marks(plain(&marks, &txn, id))))
            .filter(|(_, m)| m.contains_key(agent))
            .collect()
    };
    if mine.is_empty() {
        return false;
    }
    tx(doc, |t| {
        for (id, mut m) in mine {
            m.remove(agent);
            put(&marks, t, &id, (!m.is_empty()).then_some(Value::Object(m)));
        }
    });
    true
}

/// core `pruneNotifications`: those from before `before` go, with their read marks.
pub fn prune(doc: &Doc, before: &str) {
    let all = map(doc, "notifications");
    let marks = [map(doc, "read"), map(doc, "agentRead")];
    let (old, orphans): (Vec<String>, Vec<Vec<String>>) = {
        let txn = doc.transact();
        let old: Vec<String> = all
            .keys(&txn)
            .filter(|id| {
                let at = record(plain(&all, &txn, id)).and_then(|r| r.get("at").and_then(Value::as_str).map(str::to_string));
                at.unwrap_or_default().as_str() < before
            })
            .map(str::to_string)
            .collect();
        let gone = |id: &str| old.iter().any(|o| o == id) || !all.contains_key(&txn, id);
        let orphans = marks.iter().map(|m| m.keys(&txn).filter(|id| gone(id)).map(str::to_string).collect()).collect();
        (old, orphans)
    };
    if old.is_empty() && orphans.iter().all(Vec::is_empty) {
        return;
    }
    tx(doc, |t| {
        for id in &old {
            all.remove(t, id);
        }
        for (m, ids) in marks.iter().zip(&orphans) {
            for id in ids {
                m.remove(t, id);
            }
        }
    });
}

// --- Choices ---

/// core `notifyPrefsOf`.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Prefs {
    pub levels: HashMap<String, String>,
    pub unfollowed: Vec<String>,
    pub digest: bool,
}

pub fn prefs(doc: &Doc) -> Prefs {
    let (levels, unfollowed, prefs) = (map(doc, "notifyLevels"), map(doc, "unfollowed"), map(doc, "prefs"));
    let txn = doc.transact();
    let mut out = Prefs {
        levels: levels
            .keys(&txn)
            .filter_map(|p| {
                let l = plain(&levels, &txn, p)?;
                let l = l.as_str().filter(|l| *l == "mentions" || *l == "off")?;
                Some((p.to_string(), l.to_string()))
            })
            .collect(),
        unfollowed: unfollowed.keys(&txn).map(str::to_string).collect(),
        digest: !matches!(plain(&prefs, &txn, "digest"), Some(Value::Bool(false))),
    };
    out.unfollowed.sort();
    out
}

/// core `setNotifyLevel`: `all` is no entry.
pub fn set_level(doc: &Doc, project: &str, level: &str) {
    if !is_safe_id(project) || !["all", "mentions", "off"].contains(&level) {
        return;
    }
    let levels = map(doc, "notifyLevels");
    tx(doc, |t| put(&levels, t, project, (level != "all").then(|| json!(level))));
}

/// core `setFollowing`.
pub fn set_following(doc: &Doc, thread: &str, follow: bool, at: &str) {
    if !is_safe_id(thread) {
        return;
    }
    let unfollowed = map(doc, "unfollowed");
    tx(doc, |t| put(&unfollowed, t, thread, (!follow).then(|| json!(at))));
}

pub fn set_digest(doc: &Doc, on: bool) {
    let prefs = map(doc, "prefs");
    tx(doc, |t| put(&prefs, t, "digest", Some(json!(on))));
}

/// Whether a notice gets through someone's choices (`NotificationStore.wants`).
pub fn wants(p: &Prefs, kind: &str, project: Option<&str>, thread: Option<&str>) -> bool {
    if kind == "reply" && thread.is_some_and(|t| p.unfollowed.iter().any(|u| u == t)) {
        return false;
    }
    if kind == "digest" && !p.digest {
        return false;
    }
    let Some(project) = project.filter(|_| PROJECT_KINDS.contains(&kind)) else {
        return true;
    };
    match p.levels.get(project).map_or("all", String::as_str) {
        "all" => true,
        "mentions" => MENTION_KINDS.contains(&kind),
        _ => false,
    }
}

/// `addOrFold`: a `changed` notice takes the place of the unread ones about the same canvas (counting notes, with a new
/// id); one right after making someone owner of the same note, by the same person, joins that notice.
pub fn add_or_fold(doc: &Doc, kind: &str, data: JMap<String, Value>, now_ms: i64) -> Option<Item> {
    let canvas = data.get("canvasId").and_then(Value::as_str).filter(|c| !c.is_empty()).map(str::to_string);
    let Some(canvas) = canvas.filter(|_| kind == "changed") else {
        return add_item(doc, kind, data);
    };
    let unread = list(doc, true);
    let since = super::db::iso(std::time::UNIX_EPOCH + std::time::Duration::from_millis((now_ms - JOINS_ASSIGNED_MS).max(0) as u64));
    let s = |d: &JMap<String, Value>, k: &str| d.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    let node = data.get("nodeId").and_then(Value::as_str).filter(|n| !n.is_empty());
    let assigned = node.and_then(|node| {
        unread.iter().find(|n| {
            n.kind == "assigned" && n.at > since && s(&n.data, "canvasId") == canvas && s(&n.data, "nodeId") == node && s(&n.data, "by") == s(&data, "by")
        })
    });
    if let Some(a) = assigned {
        let text = s(&data, "text");
        let said = match text.strip_prefix('“').and_then(|r| r.find("”: ").map(|i| r[i + "”: ".len()..].to_string())) {
            Some(rest) => rest,
            None => text,
        };
        let mut also: Vec<String> = a
            .data
            .get("also")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|v| v.as_str().map(str::to_string))
            .collect();
        also.push(said);
        let mut unique: Vec<String> = Vec::new();
        for x in also.into_iter().filter(|x| !x.is_empty()) {
            if !unique.contains(&x) {
                unique.push(x);
            }
        }
        let tail = unique.split_off(unique.len().saturating_sub(4));
        let mut next = a.data.clone();
        next.insert("also".into(), json!(tail));
        set_data(doc, &a.id, &fit(next.clone()));
        return Some(Item { data: next, ..a.clone() });
    }
    let same: Vec<&Item> = unread.iter().filter(|n| n.kind == "changed" && s(&n.data, "canvasId") == canvas).collect();
    if same.is_empty() {
        return add_item(doc, kind, data);
    }
    let mut nodes: Vec<String> = Vec::new();
    let mut seen = |id: String| {
        if !nodes.contains(&id) {
            nodes.push(id);
        }
    };
    for n in &same {
        match n.data.get("nodes").and_then(Value::as_array) {
            Some(ids) => ids.iter().filter_map(Value::as_str).for_each(|id| seen(id.to_string())),
            None => {
                if let Some(id) = n.data.get("nodeId").and_then(Value::as_str).filter(|i| !i.is_empty()) {
                    seen(id.to_string());
                }
            }
        }
    }
    if let Some(n) = node {
        seen(n.to_string());
    }
    drop_ids(doc, &same.iter().map(|n| n.id.clone()).collect::<Vec<_>>());
    let mut next = data;
    let count = nodes.len().max(1);
    next.insert("nodes".into(), json!(nodes));
    next.insert("count".into(), json!(count));
    add_item(doc, kind, next)
}

fn add_item(doc: &Doc, kind: &str, data: JMap<String, Value>) -> Option<Item> {
    let at = next_at();
    let data = fit(data);
    let id = add(doc, kind, &data, &at)?;
    Some(Item {
        id,
        kind: kind.to_string(),
        at,
        data,
        read: false,
        agent_read: false,
    })
}

// --- The engine's person ---

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

impl Engine {
    fn me_name(&self) -> String {
        format!("me:{}", self.person.lock().expect("person").info.id)
    }

    /// Runs `f` on the person's own doc, then tells its windows and saves it in a while.
    pub(crate) fn with_me<R>(&self, f: impl FnOnce(&Doc) -> R) -> R {
        let (shared, _) = self.docs.load(&self.me_name());
        let mut live = shared.lock().expect("doc");
        let out = f(&live.doc);
        live.changed();
        out
    }

    /// The engine's person for an id that is them (their host accounts too); None for anyone else (`notifier.only`).
    fn only(&self, user_id: &str) -> Option<String> {
        let me = self.person_id();
        self.ids_of_me().iter().any(|id| id == user_id).then_some(me)
    }

    fn mine(&self, user_ids: &[String]) -> Vec<String> {
        let mut out: Vec<String> = Vec::new();
        for u in user_ids.iter().filter_map(|u| self.only(u)) {
            if !out.contains(&u) {
                out.push(u);
            }
        }
        out
    }

    /// The people who want this kind of notice now (levels per project, unfollowed threads).
    pub fn notify_wanting(&self, user_ids: &[String], kind: &str, data: &Value) -> Vec<String> {
        let project = data["projectId"]
            .as_str()
            .map(str::to_string)
            .or_else(|| data["canvasId"].as_str().filter(|c| !c.is_empty()).map(|c| self.placement(c)));
        let thread = data["threadId"].as_str();
        let people = self.mine(user_ids);
        let p = self.with_me(prefs);
        people.into_iter().filter(|_| wants(&p, kind, project.as_deref(), thread)).collect()
    }

    /// To these people, whatever their choices: kept, and their open windows hear it.
    pub fn notify_send(&self, user_ids: &[String], kind: &str, data: Value) {
        let Value::Object(data) = data else { return };
        for _ in self.mine(user_ids) {
            let item = self.with_me(|doc| add_or_fold(doc, kind, data.clone(), now_ms()));
            match item {
                Some(item) => self.to_me("notify", &item.json()),
                None => eprintln!("Lanka: a {kind} notice said too much and wasn't kept"),
            }
        }
    }

    /// To the people who want it.
    pub fn notify(&self, user_ids: &[String], kind: &str, data: Value) {
        let to = self.notify_wanting(user_ids, kind, &data);
        self.notify_send(&to, kind, data);
    }

    /// Notices were marked read elsewhere: open windows count again.
    pub fn bell_changed(&self) {
        self.to_me("notify-read", &json!({}));
    }

    /// A hint to the person's open windows (`events.toUsers`).
    pub(crate) fn to_me(&self, event: &str, data: &Value) {
        if let Some(d) = self.docs.get(&self.me_name()) {
            d.lock()
                .expect("doc")
                .broadcast_stateless(&json!({ "t": "event", "event": event, "data": data }).to_string());
        }
    }

    /// Retention: notices older than 90 days go (at start, then every 6 hours).
    pub fn prune_notifications(&self) {
        let name = self.me_name();
        if self.docs.get(&name).is_none() && self.docs.store.get(&name).is_none() {
            return;
        }
        let before = super::db::iso(std::time::UNIX_EPOCH + std::time::Duration::from_millis((now_ms() - KEEP_DAYS * 86_400_000).max(0) as u64));
        self.with_me(|doc| prune(doc, &before));
    }

    /// A revoked token: its own read marks go.
    pub fn forget_token_reads(&self, token: &str) {
        if self.docs.get(&self.me_name()).is_some() || self.docs.store.get(&self.me_name()).is_some() {
            self.with_me(|doc| forget_agent_reads(doc, token));
        }
    }

    /// A purged project: its level goes back to everything.
    pub fn forget_project_levels(&self, project: &str) {
        if self.docs.get(&self.me_name()).is_none() && self.docs.store.get(&self.me_name()).is_none() {
            return;
        }
        self.with_me(|doc| {
            if prefs(doc).levels.contains_key(project) {
                set_level(doc, project, "all");
            }
        });
    }

    /// Prunes now and every 6 hours.
    pub fn start_notifications(self: &Arc<Self>) {
        super::tracking::notices::remember(self);
        let me = Arc::downgrade(self);
        tokio::spawn(async move {
            loop {
                let Some(e) = me.upgrade() else { return };
                let _ = tokio::task::spawn_blocking(move || e.prune_notifications()).await;
                tokio::time::sleep(std::time::Duration::from_secs(6 * 3600)).await;
            }
        });
    }
}

/// Your notifications, as the engine reads them from your own doc.
pub async fn route(State(e): State<Arc<Engine>>) -> Response<Body> {
    let all = tokio::task::spawn_blocking(move || e.with_me(|doc| list(doc, false))).await.unwrap_or_default();
    let unread = all.iter().filter(|n| !n.read).count();
    let items: Vec<Value> = all.iter().take(LIST_LIMIT).map(Item::json).collect();
    super::body::reply(200, &json!({ "items": items, "unread": unread }))
}

// --- Needs you ---

const NEEDS_KINDS: [&str; 3] = ["mention", "reply", "assigned"];
const NEEDS_LIMIT: usize = 100;

/// Needs you (core `NeedsMeItem`, the top of My tasks): unread mentions, replies and items given to you, newest first.
pub fn needs_me(all: &[Item]) -> Vec<Value> {
    let said = |t: &str| {
        super::comments::store::MENTION
            .replace_all(t, "@$1")
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
    };
    all.iter()
        .filter(|n| !n.read && NEEDS_KINDS.contains(&n.kind.as_str()))
        .take(NEEDS_LIMIT)
        .map(|n| {
            let s = |k: &str| n.data.get(k).and_then(Value::as_str).filter(|v| !v.is_empty());
            let by = s("by").unwrap_or("Someone");
            let (title, detail) = match n.kind.as_str() {
                "mention" => (format!("Mention: {}", s("text").map(said).unwrap_or_default()), by.to_string()),
                "reply" => (format!("Reply: {}", s("text").map(said).unwrap_or_default()), by.to_string()),
                _ => {
                    let also = n.data.get("also").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str);
                    let detail = std::iter::once(format!("from {by}"))
                        .chain(also.map(str::to_string))
                        .collect::<Vec<_>>()
                        .join(" · ");
                    (format!("New task: “{}”", s("text").unwrap_or("an item")), detail)
                }
            };
            let mut v = json!({
                "kind": n.kind,
                "title": title,
                "detail": detail,
                "where": s("canvasTitle").or(s("projectName")).unwrap_or(""),
                "at": n.at,
                "notificationId": n.id,
            });
            for k in ["canvasId", "nodeId", "threadId", "projectId"] {
                if let Some(x) = s(k) {
                    v[k] = json!(x);
                }
            }
            v
        })
        .collect()
}

pub async fn needs_me_route(State(e): State<Arc<Engine>>) -> Response<Body> {
    let all = tokio::task::spawn_blocking(move || e.with_me(|doc| list(doc, false))).await.unwrap_or_default();
    super::body::reply(200, &json!({ "items": needs_me(&all) }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn doc() -> Doc {
        super::super::canvas::doc::new_doc()
    }

    fn d(v: Value) -> JMap<String, Value> {
        v.as_object().unwrap().clone()
    }

    const NOW: i64 = 1_800_000_000_000;

    #[test]
    fn changed_notices_fold_into_an_unread_one_about_the_same_canvas_counting() {
        let doc = doc();
        let first = add_or_fold(&doc, "changed", d(json!({ "canvasId": "c1", "nodeId": "n1", "by": "Ann", "text": "a" })), NOW).unwrap();
        add_or_fold(&doc, "changed", d(json!({ "canvasId": "c1", "nodeId": "n2", "by": "Bea", "text": "b" })), NOW);
        let second = add_or_fold(&doc, "changed", d(json!({ "canvasId": "c1", "nodeId": "n2", "by": "Bea", "text": "b" })), NOW).unwrap();
        assert_ne!(second.id, first.id);
        mark_read(&doc, Some(std::slice::from_ref(&first.id)), "t");
        let all = list(&doc, false);
        assert_eq!(all.len(), 1);
        assert_eq!(
            (all[0].id.clone(), all[0].read, all[0].data["by"].clone(), all[0].data["count"].clone()),
            (second.id, false, json!("Bea"), json!(2))
        );
        add_or_fold(&doc, "changed", d(json!({ "canvasId": "c2", "by": "Ann" })), NOW);
        mark_read(&doc, None, "t");
        assert_eq!(
            add_or_fold(&doc, "changed", d(json!({ "canvasId": "c1", "by": "Cai" })), NOW)
                .unwrap()
                .data
                .get("count"),
            None
        );
        assert_eq!(list(&doc, true).len(), 1);
    }

    #[test]
    fn a_change_right_after_making_someone_owner_joins_that_notice() {
        let doc = doc();
        let now = now_ms();
        let assigned = add_item(&doc, "assigned", d(json!({ "canvasId": "c1", "nodeId": "n1", "by": "Ann", "text": "“Login”" }))).unwrap();
        add_or_fold(
            &doc,
            "changed",
            d(json!({ "canvasId": "c1", "nodeId": "n1", "by": "Ann", "text": "“Login”: due Friday" })),
            now,
        );
        let all = list(&doc, false);
        assert_eq!(
            (all.len(), all[0].id.clone(), all[0].data["also"].clone()),
            (1, assigned.id, json!(["due Friday"]))
        );
    }

    #[test]
    fn newest_first_even_in_the_same_millisecond_and_old_ones_prune() {
        let doc = doc();
        let ids: Vec<String> = (1..=3)
            .map(|n| add_item(&doc, "reply", d(json!({ "text": n.to_string() }))).unwrap().id)
            .collect();
        assert_eq!(list(&doc, false).iter().map(|n| n.id.clone()).rev().collect::<Vec<_>>(), ids);
        mark_read(&doc, Some(&ids[..1]), "t");
        prune(&doc, "9999");
        assert!(list(&doc, false).is_empty());
        assert_eq!(map(&doc, "read").len(&doc.transact()), 0);
    }

    #[test]
    fn agents_read_for_themselves_and_a_gone_agents_marks_go() {
        let doc = doc();
        let a = add_item(&doc, "mention", d(json!({ "by": "Bea" }))).unwrap();
        let b = add_item(&doc, "mention", d(json!({ "by": "Cai" }))).unwrap();
        mark_agent_read(&doc, Some(std::slice::from_ref(&a.id)), "t1", "x");
        mark_agent_read(&doc, None, "t2", "x");
        assert_eq!(agent_read_of(&doc, "t1"), BTreeSet::from([a.id.clone()]));
        assert_eq!(agent_read_of(&doc, "t2"), BTreeSet::from([a.id.clone(), b.id.clone()]));
        assert_eq!(list(&doc, true).len(), 2);
        assert!(forget_agent_reads(&doc, "t2"));
        assert!(agent_read_of(&doc, "t2").is_empty());
        assert_eq!(agent_read_of(&doc, "t1").len(), 1);
    }

    #[test]
    fn levels_follows_and_the_digest() {
        let doc = doc();
        set_level(&doc, "p1", "mentions");
        set_following(&doc, "t1", false, "x");
        set_digest(&doc, false);
        let p = prefs(&doc);
        assert_eq!(
            (p.levels.get("p1").cloned(), p.unfollowed.clone(), p.digest),
            (Some("mentions".into()), vec!["t1".to_string()], false)
        );
        assert!(!wants(&p, "reply", Some("p1"), None));
        assert!(wants(&p, "mention", Some("p1"), None));
        assert!(!wants(&p, "reply", None, Some("t1")));
        assert!(!wants(&p, "digest", Some("p2"), None));
        assert!(wants(
            &Prefs {
                digest: true,
                ..Prefs::default()
            },
            "reply",
            Some("p1"),
            None
        ));
        set_level(&doc, "p1", "off");
        assert!(!wants(&prefs(&doc), "mention", Some("p1"), None));
        assert!(wants(&prefs(&doc), "alert", Some("p1"), None));
        set_level(&doc, "p1", "all");
        assert!(prefs(&doc).levels.is_empty());
    }

    #[test]
    fn the_engine_writes_them_and_the_person_and_the_agent_read_them_apart() {
        let doc = doc();
        let a = add(
            &doc,
            "mention",
            &d(json!({ "by": "Bea", "canvasId": "C1", "text": "Look" })),
            "2026-11-01T10:00:00.000Z",
        )
        .unwrap();
        let b = add(&doc, "reply", &d(json!({ "by": "Bea" })), "2026-11-02T10:00:00.000Z").unwrap();
        let ids = |unread: bool| list(&doc, unread).into_iter().map(|n| n.id).collect::<Vec<_>>();
        assert_eq!(ids(false), vec![b.clone(), a.clone()]);
        mark_agent_read(&doc, Some(std::slice::from_ref(&a)), "t1", "x");
        assert_eq!(ids(true), vec![b.clone(), a.clone()]);
        assert_eq!(
            list(&doc, false).iter().map(|n| (n.read, n.agent_read)).collect::<Vec<_>>(),
            vec![(false, false), (false, true)]
        );
        mark_read(&doc, Some(std::slice::from_ref(&a)), "x");
        assert_eq!(ids(true), vec![b]);
        mark_read(&doc, None, "x");
        assert!(ids(true).is_empty());
        assert_eq!(add(&doc, "nope", &d(json!({})), "t"), None);
        assert_eq!(add(&doc, "mention", &d(json!({ "text": "x".repeat(TEXT_LIMIT * 2) })), "t"), None);
    }

    #[test]
    fn new_data_keeps_the_time_and_the_read_mark_and_dropped_ones_go_with_their_marks() {
        let doc = doc();
        let a = add(&doc, "assigned", &d(json!({ "by": "Bea" })), "2026-11-01T10:00:00.000Z").unwrap();
        mark_read(&doc, Some(std::slice::from_ref(&a)), "x");
        set_data(&doc, &a, &d(json!({ "by": "Bea", "also": ["due Friday"] })));
        let n = &list(&doc, false)[0];
        assert_eq!(
            (n.at.as_str(), n.read, n.data["also"].clone()),
            ("2026-11-01T10:00:00.000Z", true, json!(["due Friday"]))
        );
        mark_agent_read(&doc, Some(std::slice::from_ref(&a)), "t1", "x");
        drop_ids(&doc, &[a, "nope".into()]);
        assert!(list(&doc, false).is_empty());
        let read = map(&doc, "read").len(&doc.transact());
        let agent_read = map(&doc, "agentRead").len(&doc.transact());
        assert_eq!((read, agent_read), (0, 0));
    }

    #[test]
    fn needs_me_lists_unread_mentions_replies_and_items_given_to_you_newest_first() {
        let doc = doc();
        let at = |day: u32| format!("2026-11-0{day}T10:00:00.000Z");
        let mention = d(json!({ "by": "Bea", "text": "hi  @[Ann](user:a1)\nlook", "canvasId": "C1", "canvasTitle": "Plan", "nodeId": "n1", "threadId": "t1" }));
        let m = add(&doc, "mention", &mention, &at(1)).unwrap();
        let r = add(
            &doc,
            "reply",
            &d(json!({ "text": "Looks good", "projectName": "Shared", "projectId": "p1" })),
            &at(2),
        )
        .unwrap();
        let assigned = d(json!({ "by": "Bea", "text": "Write the spec", "also": ["due Friday"], "canvasId": "C1", "canvasTitle": "Plan", "nodeId": "n2" }));
        let a = add(&doc, "assigned", &assigned, &at(3)).unwrap();
        let read = add(&doc, "mention", &mention, &at(4)).unwrap();
        mark_read(&doc, Some(&[read]), "x");
        add(&doc, "changed", &d(json!({ "by": "Bea", "text": "Edited", "canvasId": "C1" })), &at(5)).unwrap();
        add(&doc, "assigned", &d(json!({})), &at(6)).unwrap();

        let got = needs_me(&list(&doc, false));
        assert_eq!(
            got,
            vec![
                json!({ "kind": "assigned", "title": "New task: “an item”", "detail": "from Someone", "where": "", "at": at(6), "notificationId": got[0]["notificationId"] }),
                json!({ "kind": "assigned", "title": "New task: “Write the spec”", "detail": "from Bea · due Friday", "where": "Plan", "at": at(3), "notificationId": a, "canvasId": "C1", "nodeId": "n2" }),
                json!({ "kind": "reply", "title": "Reply: Looks good", "detail": "Someone", "where": "Shared", "at": at(2), "notificationId": r, "projectId": "p1" }),
                json!({ "kind": "mention", "title": "Mention: hi @Ann look", "detail": "Bea", "where": "Plan", "at": at(1), "notificationId": m, "canvasId": "C1", "nodeId": "n1", "threadId": "t1" }),
            ]
        );
        for i in 0..NEEDS_LIMIT {
            add(
                &doc,
                "reply",
                &d(json!({ "text": format!("r{i}") })),
                &format!("2026-12-01T10:00:{:02}.{:03}Z", i / 1000, i % 1000),
            )
            .unwrap();
        }
        let got = needs_me(&list(&doc, false));
        assert_eq!(got.len(), NEEDS_LIMIT);
        assert_eq!(got[0]["title"], format!("Reply: r{}", NEEDS_LIMIT - 1));
    }

    #[test]
    fn a_long_quote_is_cut_to_fit() {
        let doc = doc();
        let n = add_item(&doc, "mention", d(json!({ "by": "Bea", "text": "x".repeat(9000) }))).unwrap();
        let text = n.data["text"].as_str().unwrap();
        assert!(text.ends_with('…'));
        assert_eq!(js_stringify(&Value::Object(n.data.clone())).encode_utf16().count(), TEXT_LIMIT);
        assert_eq!(add(&doc, "nonsense", &JMap::new(), "t"), None);
    }
}
