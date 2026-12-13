//! `TrackingService`: the index of tracked items (`track_item`, `track_mark`, `track_canvas`, rebuilt from the files, with
//! `index_stamp` times), the change log (`change_event`) from saves and outside edits, and the item lists with their
//! parents, blockers, children, milestones and votes.

use super::docs;
use super::track::{self, Change, Item, ItemIndex, LinkItem, Person};
use crate::native::Engine;
use crate::native::canvas::format::{self, FolderDoc};
use crate::native::git::code::CodeItem;
use crate::native::text::js_stringify;
use base64::Engine as _;
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Map, Value, json};
use sha1::Digest;
use std::collections::{HashMap, HashSet};

const KEEP_DAYS: i64 = 90;
const RECENT: usize = 3;

/// A row of `track_item` (or of `track_mark`, `untracked`) with its canvas's title.
#[derive(Debug, Clone, Default)]
pub struct Row {
    pub canvas_id: String,
    pub node_id: String,
    pub item_key: String,
    pub label: String,
    pub state: Option<String>,
    pub start: Option<String>,
    pub due: Option<String>,
    pub owner: Option<String>,
    pub owner_id: Option<String>,
    pub links: String,
    pub missing: bool,
    pub updated_at: String,
    pub priority: Option<String>,
    pub estimate: Option<f64>,
    pub labels: String,
    pub parent: Option<String>,
    pub parent_node: Option<String>,
    pub blocked_by: String,
    pub milestones: String,
    pub files: String,
    pub marks: String,
    pub title: String,
    pub untracked: bool,
}

fn row_of(r: &rusqlite::Row) -> rusqlite::Result<Row> {
    Ok(Row {
        canvas_id: r.get("canvas_id")?,
        node_id: r.get("node_id")?,
        item_key: r.get("item_key")?,
        label: r.get("label")?,
        state: r.get("state")?,
        start: r.get("start")?,
        due: r.get("due")?,
        owner: r.get("owner")?,
        owner_id: r.get("owner_id")?,
        links: r.get("links")?,
        missing: r.get::<_, i64>("missing")? != 0,
        updated_at: r.get("updated_at")?,
        priority: r.get("priority")?,
        estimate: r.get("estimate")?,
        labels: r.get("labels")?,
        parent: r.get("parent")?,
        parent_node: r.get("parent_node")?,
        blocked_by: r.get("blocked_by")?,
        milestones: r.get("milestones")?,
        files: r.get("files")?,
        marks: r.get("marks")?,
        title: r.get("title").unwrap_or_default(),
        untracked: false,
    })
}

pub fn strs(json: &str) -> Vec<String> {
    serde_json::from_str::<Vec<String>>(json).unwrap_or_default()
}

fn query_rows(db: &Connection, sql: &str, args: &[&dyn rusqlite::ToSql]) -> Vec<Row> {
    db.prepare(sql)
        .and_then(|mut st| st.query_map(args, row_of).map(|r| r.flatten().collect()))
        .unwrap_or_default()
}

impl Row {
    fn link_item(&self) -> LinkItem {
        LinkItem {
            canvas: self.canvas_id.clone(),
            node: self.node_id.clone(),
            key: self.item_key.clone(),
            label: self.label.clone(),
            state: self.state.clone(),
            parent: self.parent.clone(),
            blocked_by: strs(&self.blocked_by),
        }
    }
    fn key3(&self) -> String {
        format!("{}/{}/{}", self.canvas_id, self.node_id, self.item_key)
    }
}

/// `sigOf`: SHA-1 of the facts' JSON, in base64.
pub fn sig_of(facts: &Value) -> String {
    let h = sha1::Sha1::digest(js_stringify(facts).as_bytes());
    base64::engine::general_purpose::STANDARD.encode(h)
}

/// `IndexStamps.at`: the stamp's time while `sig` matches it, else `then` (kept as the new stamp).
fn stamp_at(db: &Connection, kind: &str, canvas: &str, node: &str, key: &str, sig: &str, then: &str) -> String {
    let row: Option<(String, String)> = db
        .query_row(
            "SELECT sig, at FROM index_stamp WHERE kind = ?1 AND canvas_id = ?2 AND node_id = ?3 AND key = ?4",
            params![kind, canvas, node, key],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .ok()
        .flatten();
    if let Some((s, at)) = row
        && s == sig
    {
        return at;
    }
    let _ = db.execute(
        "INSERT OR REPLACE INTO index_stamp (kind, canvas_id, node_id, key, sig, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![kind, canvas, node, key, sig, then],
    );
    then.to_string()
}

/// `refNode`: the note a parent ref names, for finding children.
fn ref_node(r: &str, node: &str, shapes_here: &HashSet<String>, notes: &HashSet<String>) -> Option<String> {
    let (n, _, shape) = track::item_ref_parts(r)?;
    let Some(n) = n else { return Some(node.to_string()) };
    Some(if shape.is_none() && !notes.contains(&n) && shapes_here.contains(&n) {
        node.to_string()
    } else {
        n
    })
}

fn opt(v: &Option<String>) -> Value {
    v.as_ref().map_or(Value::Null, |s| json!(s))
}

/// `encodeURIComponent`.
pub fn encode_uri(s: &str) -> String {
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

/// `ItemQuery`.
#[derive(Default, Clone)]
pub struct Query {
    pub canvas: Option<String>,
    pub project: Option<String>,
    pub state: Option<String>,
    pub priority: Option<String>,
    pub filter: Option<String>,
    pub label: Option<String>,
    pub parent: Option<String>,
    pub milestone: Option<String>,
    pub file: Option<String>,
    pub sort: Option<String>,
}

/// A project as the lists name it.
#[derive(Clone)]
pub struct ProjectOf {
    pub id: String,
    pub name: String,
    pub unit: Option<String>,
}

/// A milestone as item names resolve to it (`MilestoneName`).
#[derive(Clone)]
pub struct MilestoneName {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub state: String,
    pub aliases: Vec<String>,
}

/// `findMilestone`: a current name first, then a former one (any case).
pub fn find_milestone<'a>(list: &'a [MilestoneName], name: &str) -> Option<&'a MilestoneName> {
    let key = crate::native::text::js_trim(name).to_lowercase();
    list.iter()
        .find(|m| m.name.to_lowercase() == key)
        .or_else(|| list.iter().find(|m| m.aliases.iter().any(|a| a.to_lowercase() == key)))
}

impl Engine {
    /// Everyone Lanka can name here: its person.
    pub fn people(&self) -> Vec<Person> {
        let p = self.person.lock().expect("person");
        vec![Person {
            id: p.info.id.clone(),
            name: p.info.name.clone(),
            email: p.info.email.clone(),
        }]
    }

    /// Who can be named on a canvas: the person and, in a hosted project, its other members.
    pub fn people_of(&self, canvas: &str) -> Vec<Person> {
        let text = |p: &Value, k: &str| p[k].as_str().unwrap_or("").to_string();
        self.people_in(&self.placement(canvas))
            .iter()
            .map(|p| Person {
                id: text(p, "id"),
                name: text(p, "name"),
                email: text(p, "email"),
            })
            .collect()
    }

    pub(crate) fn me(&self) -> (String, String) {
        let p = self.person.lock().expect("person");
        (p.info.id.clone(), p.info.name.clone())
    }

    pub fn person_id(&self) -> String {
        self.person.lock().expect("person").info.id.clone()
    }

    /// `access.placement(c).projectId`, with its name and estimate unit.
    pub fn project_of(&self, canvas: &str, cache: &mut HashMap<String, Option<ProjectOf>>) -> Option<ProjectOf> {
        if let Some(p) = cache.get(canvas) {
            return p.clone();
        }
        let pid = self.placement(canvas);
        let row = self.all_projects().into_iter().find(|p| p.id == pid);
        let p = Some(ProjectOf {
            id: pid,
            name: row.as_ref().map(|r| r.name.clone()).unwrap_or_default(),
            unit: Some(row.and_then(|r| r.estimate_unit).filter(|u| u == "hours").unwrap_or_else(|| "days".into())),
        });
        cache.insert(canvas.to_string(), p.clone());
        p
    }

    // --- The index ---

    /// `index`: a canvas's rows rebuilt from what is on disk (skipped when nothing changed).
    pub fn track_index(&self, id: &str, doc: &FolderDoc, fp: &str) -> rusqlite::Result<()> {
        let people = self.people();
        let db = self.db.lock().expect("db");
        let known: Option<String> = db
            .query_row("SELECT fingerprint FROM track_canvas WHERE canvas_id = ?1", [id], |r| r.get(0))
            .optional()?;
        if known.as_deref() == Some(fp) {
            return Ok(());
        }
        let now = crate::native::db::iso_now();
        let mut before: HashMap<String, Row> = query_rows(&db, "SELECT * FROM track_item WHERE canvas_id = ?1", &[&id])
            .into_iter()
            .map(|r| (format!("{}/{}", r.node_id, r.item_key), r))
            .collect();
        let items = track::items_of(doc);
        let notes: HashSet<String> = format::blocks(&doc.manifest)
            .iter()
            .filter_map(|b| b.get("id").and_then(Value::as_str).map(str::to_string))
            .collect();
        let mut shapes: HashMap<String, HashSet<String>> = HashMap::new();
        for i in &items {
            if let Some(s) = &i.shape {
                shapes.entry(i.node_id.clone()).or_default().insert(s.clone());
            }
        }
        let mut touched: HashSet<String> = HashSet::new();
        db.execute_batch("BEGIN")?;
        let mut run = || -> rusqlite::Result<()> {
            db.execute("DELETE FROM track_item WHERE canvas_id = ?1", [id])?;
            let mut insert = db.prepare(
                "INSERT INTO track_item (canvas_id, node_id, item_key, label, state, start, due, owner, owner_id, links, missing, updated_at, priority, estimate, labels, parent, parent_node, blocked_by, milestones, files, marks)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21)",
            )?;
            for i in &items {
                let k = format!("{}/{}", i.node_id, i.key);
                let was = before.remove(&k);
                let links = js_stringify(&json!(i.links));
                let labels = js_stringify(&json!(i.labels));
                let blocked = js_stringify(&json!(i.blocked_by));
                let milestones = js_stringify(&json!(i.milestones));
                let files = js_stringify(&json!(i.files));
                let same = was.as_ref().is_some_and(|w| {
                    w.label == i.label
                        && w.state == i.state
                        && w.start == i.start
                        && w.due == i.due
                        && w.owner == i.owner
                        && w.links == links
                        && w.priority == i.priority
                        && w.estimate == i.estimate
                        && w.labels == labels
                        && w.parent == i.parent
                        && w.blocked_by == blocked
                        && w.milestones == milestones
                        && w.files == files
                });
                let oid = track::owner_id(i.owner.as_deref(), &people);
                if !same {
                    for o in [oid.clone(), was.as_ref().and_then(|w| w.owner_id.clone())].into_iter().flatten() {
                        touched.insert(o);
                    }
                }
                let sig = sig_of(&json!([
                    i.label,
                    opt(&i.state),
                    opt(&i.start),
                    opt(&i.due),
                    opt(&i.owner),
                    links,
                    opt(&i.priority),
                    i.estimate.map_or(Value::Null, format::jnum),
                    labels,
                    opt(&i.parent),
                    blocked,
                    milestones,
                    files
                ]));
                let then = if same {
                    was.as_ref().map(|w| w.updated_at.clone()).unwrap_or_default()
                } else {
                    now.clone()
                };
                let at = stamp_at(&db, "item", id, &i.node_id, &i.key, &sig, &then);
                let parent_node = i
                    .parent
                    .as_ref()
                    .and_then(|p| ref_node(p, &i.node_id, shapes.get(&i.node_id).unwrap_or(&HashSet::new()), &notes));
                insert.execute(params![
                    id,
                    i.node_id,
                    i.key,
                    i.label,
                    i.state,
                    i.start,
                    i.due,
                    i.owner,
                    oid,
                    links,
                    i.missing as i64,
                    at,
                    i.priority,
                    i.estimate,
                    labels,
                    i.parent,
                    parent_node,
                    blocked,
                    milestones,
                    files,
                    js_stringify(&json!(i.marks)),
                ])?;
            }
            for gone in before.values() {
                if let Some(o) = &gone.owner_id {
                    touched.insert(o.clone());
                }
            }
            let marked: HashMap<String, (String, String)> = db
                .prepare("SELECT node_id, item_key, marks, updated_at FROM track_mark WHERE canvas_id = ?1")?
                .query_map([id], |r| {
                    Ok((format!("{}/{}", r.get::<_, String>(0)?, r.get::<_, String>(1)?), (r.get(2)?, r.get(3)?)))
                })?
                .flatten()
                .collect();
            db.execute("DELETE FROM track_mark WHERE canvas_id = ?1", [id])?;
            for m in track::untracked_marks(doc, &items) {
                let marks = js_stringify(&json!(m.marks));
                let was = marked.get(&format!("{}/{}", m.node_id, m.key));
                let then = match was {
                    Some((wm, at)) if *wm == marks => at.clone(),
                    _ => now.clone(),
                };
                let at = stamp_at(&db, "mark", id, &m.node_id, &m.key, &marks, &then);
                db.execute(
                    "INSERT INTO track_mark (canvas_id, node_id, item_key, label, marks, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                    params![id, m.node_id, m.key, m.label, marks, at],
                )?;
            }
            db.execute(
                "INSERT OR REPLACE INTO track_canvas (canvas_id, title, fingerprint) VALUES (?1, ?2, ?3)",
                params![id, doc.manifest.get("title").and_then(Value::as_str).unwrap_or(""), fp],
            )?;
            Ok(())
        };
        match run() {
            Ok(()) => db.execute_batch("COMMIT")?,
            Err(e) => {
                let _ = db.execute_batch("ROLLBACK");
                return Err(e);
            }
        }
        drop(db);
        if !touched.is_empty() && known.is_some() {
            self.user_event("items", json!({ "canvasId": id }));
        }
        Ok(())
    }

    /// `remove`: a canvas off the lists (its change log stays until the purge).
    pub fn track_remove(&self, db: &Connection, id: &str) {
        for t in ["track_item", "track_mark", "track_canvas"] {
            let _ = db.execute(&format!("DELETE FROM {t} WHERE canvas_id = ?1"), [id]);
        }
    }

    /// `keepOnly`: rows of canvases no longer in the library go.
    pub fn track_keep_only(&self, db: &Connection, ids: &HashSet<String>) {
        let known: Vec<String> = db
            .prepare("SELECT canvas_id FROM track_canvas")
            .and_then(|mut st| st.query_map([], |r| r.get(0)).map(|r| r.flatten().collect()))
            .unwrap_or_default();
        for id in known.into_iter().filter(|i| !ids.contains(i)) {
            self.track_remove(db, &id);
        }
    }

    /// The engine's hint that something changed (`events.toUsers`): on the person's own doc.
    pub fn user_event(&self, event: &str, data: Value) {
        let payload = json!({ "t": "event", "event": event, "data": data }).to_string();
        for d in self.docs.all() {
            let live = d.lock().expect("doc");
            if live.name.starts_with("me:") {
                live.broadcast_stateless(&payload);
            }
        }
    }

    // --- Changes ---

    /// `record`: what changed in tracked items from `prev` to `next`, logged; votes follow renamed shapes, and refs to
    /// them are rewritten after.
    pub fn track_record(&self, id: &str, prev: &FolderDoc, next: &FolderDoc, by: (Option<&str>, &str)) -> Vec<Change> {
        let changes = self.log_changes(id, prev, next, by);
        self.tell_tracked(id, prev, next, &changes, by);
        changes
    }

    fn log_changes(&self, id: &str, prev: &FolderDoc, next: &FolderDoc, by: (Option<&str>, &str)) -> Vec<Change> {
        let people = self.people();
        let same = |a: &str, b: &str| {
            let x = track::owner_id(Some(a), &people);
            x.is_some() && x == track::owner_id(Some(b), &people)
        };
        let label_of = |r: &str, from: &str| self.label_of(r, id, from);
        let changes = track::track_diff(prev, next, &same, &label_of);
        if changes.is_empty() {
            return changes;
        }
        let at = crate::native::db::iso_now();
        {
            let db = self.db.lock().expect("db");
            for c in &changes {
                let mut data = Map::new();
                data.insert("label".into(), json!(c.label));
                if let Some(f) = &c.from {
                    data.insert("from".into(), json!(f));
                }
                if let Some(t) = &c.to {
                    data.insert("to".into(), json!(t));
                }
                let _ = db.execute(
                    "INSERT INTO change_event (canvas_id, node_id, item_key, kind, data, by_id, by_name, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                    params![
                        id,
                        c.node_id,
                        c.key,
                        c.kind,
                        js_stringify(&Value::Object(data)),
                        by.0,
                        if by.1.is_empty() { "Someone" } else { by.1 },
                        at
                    ],
                );
            }
        }
        self.tell_assigned(
            id,
            &changes,
            &track::items_of(next),
            next.manifest.get("title").and_then(Value::as_str).unwrap_or(""),
            by,
        );
        let moved = renames(prev, next, &changes);
        if !moved.is_empty() {
            if let Some(doc) = self.project_doc(&self.placement(id)) {
                let mut live = doc.lock().expect("doc");
                for (node, from, to) in &moved {
                    docs::rename_vote_shape(&live.doc, id, node, from, to);
                }
                live.changed();
            }
            self.follow_renames_later(id, prev.clone(), next.clone(), moved);
        }
        changes
    }

    /// `labelOf`: what an item on another canvas a ref names is called.
    fn label_of(&self, r: &str, canvas: &str, from: &str) -> Option<String> {
        let (node, _, _) = track::item_ref_parts(r)?;
        let node = node?;
        let rows = self.rows_where("i.node_id", &[node]);
        let items: Vec<LinkItem> = rows.iter().map(Row::link_item).collect();
        let ix = ItemIndex::new(&items);
        ix.resolve(r, (canvas, from, "")).map(|k| items[k].label.clone())
    }

    /// Rows (with their canvas's title) where `column` is one of `values`.
    pub fn rows_where(&self, column: &str, values: &[String]) -> Vec<Row> {
        let db = self.db.lock().expect("db");
        let mut out = vec![];
        for part in values.chunks(400) {
            let marks = vec!["?"; part.len()].join(", ");
            let sql = format!("SELECT i.*, c.title FROM track_item i JOIN track_canvas c ON c.canvas_id = i.canvas_id WHERE {column} IN ({marks})");
            let args: Vec<&dyn rusqlite::ToSql> = part.iter().map(|v| v as &dyn rusqlite::ToSql).collect();
            out.extend(query_rows(&db, &sql, &args));
        }
        out
    }

    /// Rows whose blockers mention one of these notes.
    fn rows_like(&self, nodes: &[String]) -> Vec<Row> {
        let db = self.db.lock().expect("db");
        nodes
            .iter()
            .flat_map(|n| {
                let pat = format!("%{}%", n.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_"));
                query_rows(
                    &db,
                    "SELECT i.*, c.title FROM track_item i JOIN track_canvas c ON c.canvas_id = i.canvas_id WHERE i.blocked_by LIKE ?1 ESCAPE '\\'",
                    &[&pat],
                )
            })
            .collect()
    }

    /// `followRenames`, a moment after the save (the background loop's next turn).
    fn follow_renames_later(&self, id: &str, prev: FolderDoc, next: FolderDoc, moved: Vec<(String, String, String)>) {
        self.tracking.lock().expect("tracking").follow.push((id.to_string(), prev, next, moved));
    }

    pub fn follow_renames(&self, id: &str, prev: &FolderDoc, next: &FolderDoc, moved: &[(String, String, String)]) {
        let before_items: Vec<LinkItem> = track::items_of(prev).iter().map(|i| LinkItem::of(id, i)).collect();
        let before = ItemIndex::new(&before_items);
        let next_items = track::items_of(next);
        let nodes: Vec<String> = moved.iter().map(|m| m.0.clone()).collect::<HashSet<_>>().into_iter().collect();
        let others: Vec<LinkItem> = self
            .rows_where("i.parent_node", &nodes)
            .into_iter()
            .chain(self.rows_like(&nodes))
            .filter(|r| r.canvas_id != id)
            .map(|r| r.link_item())
            .collect();
        let mut seen = HashSet::new();
        let all: Vec<LinkItem> = next_items.iter().map(|i| LinkItem::of(id, i)).chain(others).collect();
        for i in &all {
            if !seen.insert(i.link_key()) {
                continue;
            }
            let fix = |r: &str| -> String {
                let was = (i.canvas == id).then(|| before.resolve(r, (&i.canvas, &i.node, &i.key))).flatten();
                let parts = track::item_ref_parts(r);
                let m = moved.iter().find(|(node, from, _)| match was {
                    Some(w) => before_items[w].node == *node && before_items[w].key == *from,
                    None => {
                        let (n, _, shape) = parts.clone().unwrap_or((None, None, None));
                        n.unwrap_or_else(|| i.node.clone()) == *node && shape.as_deref() == Some(&from[from.find(':').map_or(0, |k| k + 1)..])
                    }
                });
                match m {
                    Some((node, _, to)) => track::item_ref_for(node, to, &i.node, track::shape_id_shared(&next_items, node, to)),
                    None => r.to_string(),
                }
            };
            let mut patch = super::api_track::Patch::default();
            if let Some(p) = &i.parent
                && fix(p) != *p
            {
                patch.parent = Some(Some(fix(p)));
            }
            if i.blocked_by.iter().any(|r| fix(r) != *r) {
                patch.blocked_by = Some(Some(i.blocked_by.iter().map(|r| fix(r)).collect()));
            }
            if patch.is_empty() {
                continue;
            }
            let _ = self.api_track(&i.canvas, &i.node, &i.key, &patch, (None, "Lanka"));
        }
    }

    /// The change log of the canvas, newest first.
    pub fn prune_changes(&self) {
        let cutoff = crate::native::db::iso(std::time::SystemTime::now() - std::time::Duration::from_secs((KEEP_DAYS * 86_400) as u64));
        let db = self.db.lock().expect("db");
        let _ = db.execute("DELETE FROM change_event WHERE at < ?1", [cutoff]);
        let _ = db.execute("DELETE FROM agent_edit WHERE at < ?1", [crate::native::canvas::history::cutoff(30)]);
    }

    // --- Lists ---

    /// `list`: tracked items on canvases `can` opens, filtered and sorted; `lean` for counting (no votes, no recent).
    pub fn track_list(&self, can: &dyn Fn(&str) -> bool, q: &Query, base: &str, today: &str, lean: bool) -> Vec<Value> {
        let me = self.person_id();
        let filter = q.filter.clone().unwrap_or_else(|| "all".into());
        let mut where_: Vec<String> = vec![];
        let mut args: Vec<String> = vec![];
        if let Some(c) = &q.canvas {
            where_.push("i.canvas_id = ?".into());
            args.push(c.clone());
        }
        if let Some(s) = &q.state {
            where_.push("i.state = ?".into());
            args.push(s.clone());
        }
        if let Some(p) = &q.priority {
            where_.push("i.priority = ?".into());
            args.push(p.clone());
        }
        if q.file.is_some() {
            where_.push("i.files != '[]'".into());
        }
        match filter.as_str() {
            "mine" => {
                let ids = self.ids_of_me();
                where_.push(format!("i.owner_id IN ({})", vec!["?"; ids.len()].join(", ")));
                args.extend(ids);
            }
            "unassigned" => where_.push("i.owner IS NULL AND i.state IN ('planned', 'in-progress')".into()),
            "late" => {
                where_.push("i.due < ? AND i.state IN ('planned', 'in-progress')".into());
                args.push(today.to_string());
            }
            "proposals" => where_.push("i.state = 'not-planned'".into()),
            "marked" => where_.push("i.marks != '[]'".into()),
            _ => {}
        }
        let sql = format!(
            "SELECT i.*, c.title FROM track_item i JOIN track_canvas c ON c.canvas_id = i.canvas_id {} ORDER BY c.title, i.node_id, i.item_key",
            if where_.is_empty() {
                String::new()
            } else {
                format!("WHERE {}", where_.join(" AND "))
            }
        );
        let items = {
            let db = self.db.lock().expect("db");
            let a: Vec<&dyn rusqlite::ToSql> = args.iter().map(|v| v as &dyn rusqlite::ToSql).collect();
            let mut rows = query_rows(&db, &sql, &a);
            if filter == "marked" && q.state.is_none() && q.priority.is_none() {
                rows.extend(marks_only(&db, q.canvas.as_deref()));
                rows.sort_by(|a, b| {
                    a.title
                        .encode_utf16()
                        .cmp(b.title.encode_utf16())
                        .then(a.node_id.encode_utf16().cmp(b.node_id.encode_utf16()))
                        .then(a.item_key.encode_utf16().cmp(b.item_key.encode_utf16()))
                });
            }
            rows
        };
        let mut open: HashMap<String, bool> = HashMap::new();
        let mut may = |c: &str| *open.entry(c.to_string()).or_insert_with(|| can(c));
        let mut projects: HashMap<String, Option<ProjectOf>> = HashMap::new();
        let mut rows: Vec<Row> = vec![];
        for r in items {
            if !may(&r.canvas_id) {
                continue;
            }
            if let Some(p) = &q.project
                && self.project_of(&r.canvas_id, &mut projects).map(|x| x.id).as_ref() != Some(p)
            {
                continue;
            }
            rows.push(r);
        }

        // Parents, blockers and children: the rows refs name, and rows whose parent is on a listed note
        let listed: HashSet<String> = rows.iter().map(Row::key3).collect();
        let mut named: Vec<String> = vec![];
        let add_named = |n: String, named: &mut Vec<String>| {
            if !named.contains(&n) {
                named.push(n);
            }
        };
        for r in &rows {
            for rf in r.parent.iter().cloned().chain(strs(&r.blocked_by)) {
                add_named(track::item_ref_parts(&rf).and_then(|p| p.0).unwrap_or_else(|| r.node_id.clone()), &mut named);
                add_named(r.node_id.clone(), &mut named);
            }
        }
        let mut row_nodes: Vec<String> = vec![];
        for r in &rows {
            if !row_nodes.contains(&r.node_id) {
                row_nodes.push(r.node_id.clone());
            }
        }
        let mut related: Vec<Row> = self
            .rows_where("i.node_id", &named)
            .into_iter()
            .chain(self.rows_where("i.parent_node", &row_nodes))
            .filter(|r| !listed.contains(&r.key3()) && may(&r.canvas_id))
            .collect();
        let mut fetched: HashSet<String> = named.iter().cloned().collect();
        let mut frontier = related.clone();
        for _ in 0..8 {
            if frontier.is_empty() {
                break;
            }
            let mut up: Vec<String> = vec![];
            for r in &frontier {
                if let Some(p) = &r.parent {
                    let n = track::item_ref_parts(p).and_then(|x| x.0).unwrap_or_else(|| r.node_id.clone());
                    if !fetched.contains(&n) && !up.contains(&n) {
                        up.push(n);
                    }
                }
            }
            for n in &up {
                fetched.insert(n.clone());
            }
            let have: HashSet<String> = related.iter().map(Row::key3).collect();
            frontier = if up.is_empty() {
                vec![]
            } else {
                self.rows_where("i.node_id", &up)
                    .into_iter()
                    .filter(|r| !listed.contains(&r.key3()) && !have.contains(&r.key3()) && may(&r.canvas_id))
                    .collect()
            };
            related.extend(frontier.iter().cloned());
        }
        let mut known: Vec<(LinkItem, Row)> = vec![];
        let mut known_keys: HashSet<String> = HashSet::new();
        for r in rows.iter().chain(related.iter()) {
            if r.untracked {
                continue;
            }
            let it = r.link_item();
            if known_keys.insert(it.link_key()) {
                known.push((it, r.clone()));
            }
        }
        let all: Vec<LinkItem> = known.iter().map(|(i, _)| i.clone()).collect();
        let index = ItemIndex::new(&all);
        let links = track::relate(&all, &index);
        let pos: HashMap<String, usize> = all.iter().enumerate().map(|(k, i)| (i.link_key(), k)).collect();
        let link_to = |r: &str, to: Option<usize>| -> Value {
            match to {
                Some(k) => {
                    let row = &known[k].1;
                    let mut v = json!({ "ref": r, "found": true, "label": row.label });
                    if let Some(s) = &row.state {
                        v["state"] = json!(s);
                    }
                    v["canvasId"] = json!(row.canvas_id);
                    v["canvasTitle"] = json!(row.title);
                    v["nodeId"] = json!(row.node_id);
                    v["key"] = json!(row.item_key);
                    v["url"] = json!(url_of(base, &row.canvas_id, &row.node_id));
                    v
                }
                None => json!({ "ref": r, "found": false }),
            }
        };

        // Milestones: the names each item gives, resolved in its project; a parent in the same project passes its own on
        let mut defs: HashMap<String, Vec<MilestoneName>> = HashMap::new();
        let mut pids: Vec<Option<String>> = vec![];
        for (_, r) in &known {
            pids.push(self.project_of(&r.canvas_id, &mut projects).map(|p| p.id));
        }
        for p in pids.iter().flatten() {
            if !defs.contains_key(p) {
                defs.insert(p.clone(), self.milestone_names(p, today));
            }
        }
        let parent_of = |k: usize| -> Option<usize> {
            let p = links[k].parent.as_ref()?.1?;
            (pids[p] == pids[k]).then_some(p)
        };
        let own = |k: usize| -> Vec<Value> {
            strs(&known[k].1.milestones)
                .iter()
                .map(|name| {
                    let d = pids[k].as_ref().and_then(|p| defs.get(p)).and_then(|list| find_milestone(list, name));
                    match d {
                        Some(d) => json!({ "name": d.name, "id": d.id, "kind": d.kind, "state": d.state }),
                        None => json!({ "name": name }),
                    }
                })
                .collect()
        };
        let milestones_of = |k: usize| -> Vec<Value> {
            let mut list = own(k);
            let mut have: HashSet<String> = list.iter().filter_map(|m| m["kind"].as_str().map(str::to_string)).collect();
            let mut seen: HashSet<usize> = [k].into();
            let mut p = parent_of(k);
            let mut depth = 0;
            while let Some(pk) = p {
                if have.len() >= 2 || depth >= 12 || seen.contains(&pk) {
                    break;
                }
                seen.insert(pk);
                for m in own(pk) {
                    let Some(kind) = m["kind"].as_str() else { continue };
                    if have.contains(kind) || list.iter().any(|x| x.get("id") == m.get("id")) {
                        continue;
                    }
                    have.insert(kind.to_string());
                    let mut m = m.clone();
                    m["via"] = json!(known[pk].1.label);
                    list.push(m);
                }
                p = parent_of(pk);
                depth += 1;
            }
            list
        };

        let people = self.people();
        let votes = (!lean).then(|| self.vote_counts(&rows, &me));
        let target = q
            .parent
            .as_ref()
            .and_then(|p| index.resolve(p, (q.canvas.as_deref().unwrap_or(""), "\u{0}", "")));
        let label = q.label.as_ref().map(|l| crate::native::text::js_trim(l).to_lowercase());
        let file = q.file.as_ref().map(|f| {
            let t = crate::native::text::js_trim(f);
            let t = t.strip_prefix('.').filter(|r| r.starts_with('/')).unwrap_or(t);
            t.trim_start_matches('/').to_string()
        });
        let mut out: Vec<Value> = vec![];
        for r in &rows {
            let k3 = r.key3();
            let rel = pos.get(&k3).map(|k| &links[*k]);
            if filter == "blocked" && !rel.is_some_and(|x| x.blocked) {
                continue;
            }
            if q.parent.is_some() && (target.is_none() || rel.and_then(|x| x.parent.as_ref()).and_then(|p| p.1) != target) {
                continue;
            }
            if let Some(l) = &label
                && !strs(&r.labels).iter().any(|x| x.to_lowercase() == *l)
            {
                continue;
            }
            if let Some(f) = &file
                && !strs(&r.files).iter().any(|x| x == f || (x.ends_with('/') && f.starts_with(x.as_str())))
            {
                continue;
            }
            let ms = pos.get(&k3).map(|k| milestones_of(*k)).filter(|m| !m.is_empty());
            if let Some(m) = &q.milestone
                && !in_milestone(ms.as_deref(), m)
            {
                continue;
            }
            let project = self.project_of(&r.canvas_id, &mut projects);
            let mut item = to_item(r, project.as_ref().map_or("", |p| p.name.as_str()), base, &people, today);
            if item.get("estimate").is_some()
                && let Some(u) = project.as_ref().and_then(|p| p.unit.clone()).filter(|u| u != "days")
            {
                item.insert("estimateUnit".into(), json!(u));
            }
            if let Some(rel) = rel {
                if let Some((rf, to)) = &rel.parent {
                    item.insert("parent".into(), link_to(rf, *to));
                }
                if !rel.blocked_by.is_empty() {
                    item.insert(
                        "blockedBy".into(),
                        Value::Array(rel.blocked_by.iter().map(|(rf, to)| link_to(rf, *to)).collect()),
                    );
                }
                if rel.blocked {
                    item.insert("blocked".into(), json!(true));
                }
                if !rel.children.is_empty() {
                    let done = rel.children.iter().filter(|c| all[**c].state.as_deref() == Some("done")).count();
                    item.insert("children".into(), json!({ "done": done, "total": rel.children.len() }));
                }
            }
            if let Some(ms) = ms {
                item.insert("milestones".into(), Value::Array(ms));
            }
            let n = votes.as_ref().and_then(|v| v.0.get(&k3)).copied();
            if n.is_some() || (r.state.as_deref() == Some("not-planned") && !lean) {
                item.insert("votes".into(), json!(n.unwrap_or(0)));
            }
            if let Some(names) = votes.as_ref().and_then(|v| v.1.get(&k3)) {
                item.insert("voters".into(), json!(names));
            }
            if votes.as_ref().is_some_and(|v| v.2.contains(&k3)) {
                item.insert("voted".into(), json!(true));
            }
            out.push(Value::Object(item));
        }
        sort_items(&mut out, q.sort.as_deref());
        if filter == "mine" && !lean {
            self.add_recent(&mut out);
        }
        if !lean {
            self.add_code(&mut out, &rows, &mut projects);
        }
        out
    }

    /// Pull requests and drift on each item, per project with a linked repository.
    fn add_code(&self, out: &mut [Value], rows: &[Row], projects: &mut HashMap<String, Option<ProjectOf>>) {
        let untracked: HashSet<String> = rows.iter().filter(|r| r.untracked).map(Row::key3).collect();
        let mut by_project: Vec<(String, Vec<usize>)> = vec![];
        for (at, i) in out.iter().enumerate() {
            let canvas = i["canvasId"].as_str().unwrap_or("");
            let k3 = format!("{canvas}/{}/{}", i["nodeId"].as_str().unwrap_or(""), i["key"].as_str().unwrap_or(""));
            let Some(pid) = self.project_of(canvas, projects).map(|p| p.id) else {
                continue;
            };
            if untracked.contains(&k3) {
                continue;
            }
            match by_project.iter_mut().find(|(p, _)| *p == pid) {
                Some(e) => e.1.push(at),
                None => by_project.push((pid, vec![at])),
            }
        }
        let strings = |v: &Value| -> Vec<String> {
            v.as_array()
                .map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect())
                .unwrap_or_default()
        };
        for (pid, at) in by_project {
            let items: Vec<CodeItem> = at
                .iter()
                .map(|k| {
                    let i = &out[*k];
                    CodeItem {
                        canvas_id: i["canvasId"].as_str().unwrap_or("").into(),
                        node_id: i["nodeId"].as_str().unwrap_or("").into(),
                        key: i["key"].as_str().unwrap_or("").into(),
                        label: i["label"].as_str().unwrap_or("").into(),
                        state: i["state"].as_str().map(str::to_string),
                        links: strings(&i["links"]),
                        files: strings(&i["files"]),
                    }
                })
                .collect();
            let code = self.git_code_for_items(&pid, &items);
            for (k, item) in at.iter().zip(&items) {
                if let Some(c) = code.get(&format!("{}/{}/{}", item.canvas_id, item.node_id, item.key)) {
                    out[*k]["code"] = c.clone();
                }
            }
        }
    }

    /// Votes per `canvas/node/key` on the rows' canvases: counts, voters' names, which are the person's.
    fn vote_counts(&self, rows: &[Row], me: &str) -> VoteCounts {
        let mut count = HashMap::new();
        let mut names: HashMap<String, Vec<String>> = HashMap::new();
        let mut mine = HashSet::new();
        let mut canvases: Vec<&str> = vec![];
        for r in rows {
            if !canvases.contains(&r.canvas_id.as_str()) {
                canvases.push(&r.canvas_id);
            }
        }
        for c in canvases {
            for v in self.canvas_votes(c, me) {
                let k = format!("{c}/{}/{}", v["nodeId"].as_str().unwrap_or(""), v["key"].as_str().unwrap_or(""));
                count.insert(k.clone(), v["count"].as_u64().unwrap_or(0) as usize);
                names.insert(
                    k.clone(),
                    v["voters"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter_map(|p| p["name"].as_str().map(str::to_string))
                        .collect(),
                );
                if v["mine"] == true {
                    mine.insert(k);
                }
            }
        }
        (count, names, mine)
    }

    /// `canvasVotes`: votes per item of a canvas, first voted first, the person's marked.
    pub fn canvas_votes(&self, canvas: &str, me: &str) -> Vec<Value> {
        let Some(doc) = self.project_doc(&self.placement(canvas)) else {
            return vec![];
        };
        let all = docs::all_votes(&doc.lock().expect("doc").doc);
        let mut items: Vec<(String, String, Vec<&docs::Vote>)> = vec![];
        for v in all.iter().filter(|v| v.canvas == canvas) {
            match items.iter_mut().find(|(n, s, _)| *n == v.node && *s == v.shape) {
                Some(e) => e.2.push(v),
                None => items.push((v.node.clone(), v.shape.clone(), vec![v])),
            }
        }
        items.sort_by(|a, b| super::locale_cmp(&a.0, &b.0).then_with(|| super::locale_cmp(&a.1, &b.1)));
        let mut out: Vec<(String, Value)> = items
            .into_iter()
            .map(|(node, shape, list)| {
                let first = list[0].at.clone();
                (
                    first,
                    json!({
                        "nodeId": node,
                        "key": shape,
                        "count": list.len(),
                        "mine": list.iter().any(|v| v.person == me),
                        "voters": list.iter().map(|v| json!({ "id": v.person, "name": v.name.clone().unwrap_or_else(|| v.person.clone()) })).collect::<Vec<_>>(),
                    }),
                )
            })
            .collect();
        out.sort_by(|a, b| a.0.cmp(&b.0));
        out.into_iter().map(|(_, v)| v).collect()
    }

    /// Each item's newest changes (`RECENT` of them), for My tasks' hovers.
    fn add_recent(&self, items: &mut [Value]) {
        if items.is_empty() {
            return;
        }
        let mut canvases: Vec<String> = vec![];
        for i in items.iter() {
            let c = i["canvasId"].as_str().unwrap_or("").to_string();
            if !canvases.contains(&c) {
                canvases.push(c);
            }
        }
        let kinds = [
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
            "edited",
        ];
        let sql = format!(
            "SELECT node_id, item_key, canvas_id, kind, data, by_name, at FROM change_event WHERE canvas_id IN ({}) AND kind IN ({}) ORDER BY id DESC LIMIT 5000",
            vec!["?"; canvases.len()].join(", "),
            vec!["?"; kinds.len()].join(", ")
        );
        let rows: Vec<(String, String, String, String, String, String, String)> = {
            let db = self.db.lock().expect("db");
            let mut args: Vec<&dyn rusqlite::ToSql> = canvases.iter().map(|c| c as &dyn rusqlite::ToSql).collect();
            args.extend(kinds.iter().map(|k| k as &dyn rusqlite::ToSql));
            db.prepare(&sql)
                .and_then(|mut st| {
                    st.query_map(args.as_slice(), |r| {
                        Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?))
                    })
                    .map(|r| r.flatten().collect())
                })
                .unwrap_or_default()
        };
        for (node, key, canvas, kind, data, by, at) in rows {
            let Some(item) = items
                .iter_mut()
                .find(|i| i["canvasId"] == canvas.as_str() && i["nodeId"] == node.as_str() && i["key"] == key.as_str())
            else {
                continue;
            };
            let recent = item.as_object_mut().expect("an item").entry("recent").or_insert_with(|| json!([]));
            let list = recent.as_array_mut().expect("a list");
            if list.len() >= RECENT {
                continue;
            }
            let d: Value = serde_json::from_str(&data).unwrap_or(Value::Null);
            list.push(json!({ "by": by, "what": super::changes::change_words(&kind, &d), "at": at }));
        }
    }

    /// `namedIn`: items in a project whose own facts name one of `names` (any case), as written.
    pub fn named_in(&self, project: &str, names: &[String]) -> Vec<(Row, Vec<String>)> {
        let keys: HashSet<String> = names.iter().map(|n| n.to_lowercase()).collect();
        if keys.is_empty() {
            return vec![];
        }
        let rows = query_rows(&self.db.lock().expect("db"), "SELECT * FROM track_item WHERE milestones != '[]'", &[]);
        let mut placed: HashMap<String, bool> = HashMap::new();
        let mut out = vec![];
        for r in rows {
            let ms = strs(&r.milestones);
            if !ms.iter().any(|m| keys.contains(&m.to_lowercase())) {
                continue;
            }
            let here = *placed.entry(r.canvas_id.clone()).or_insert_with(|| self.placement(&r.canvas_id) == project);
            if here {
                out.push((r, ms));
            }
        }
        out
    }

    /// `elsewhere`: items on other canvases this canvas's refs name (`nodes`), and those whose parent is here.
    pub fn elsewhere(&self, canvas: &str, nodes: &[String]) -> Vec<Value> {
        let here: Vec<String> = self
            .db
            .lock()
            .expect("db")
            .prepare("SELECT DISTINCT node_id FROM track_item WHERE canvas_id = ?1")
            .and_then(|mut st| st.query_map([canvas], |r| r.get(0)).map(|r| r.flatten().collect()))
            .unwrap_or_default();
        let mut seen = HashSet::new();
        let mut out = vec![];
        for r in self.rows_where("i.node_id", nodes).into_iter().chain(self.rows_where("i.parent_node", &here)) {
            if r.canvas_id == canvas || !seen.insert(r.key3()) {
                continue;
            }
            let mut v = json!({ "canvasId": r.canvas_id, "nodeId": r.node_id, "key": r.item_key, "label": r.label });
            if let Some(s) = &r.state {
                v["state"] = json!(s);
            }
            if let Some(p) = &r.parent {
                v["parent"] = json!(p);
            }
            let b = strs(&r.blocked_by);
            if !b.is_empty() {
                v["blockedBy"] = json!(b);
            }
            v["canvasTitle"] = json!(r.title);
            let ms = strs(&r.milestones);
            if !ms.is_empty() {
                v["milestones"] = json!(ms);
            }
            v["projectId"] = json!(self.placement(&r.canvas_id));
            out.push(v);
        }
        out
    }
}

/// Votes per item: counts, voters' names, the person's.
type VoteCounts = (HashMap<String, usize>, HashMap<String, Vec<String>>, HashSet<String>);

/// `marksOnly`: what is highlighted without being an item, as rows with no facts.
fn marks_only(db: &Connection, canvas: Option<&str>) -> Vec<Row> {
    let sql = format!(
        "SELECT m.*, c.title FROM track_mark m JOIN track_canvas c ON c.canvas_id = m.canvas_id {}",
        if canvas.is_some() { "WHERE m.canvas_id = ?1" } else { "" }
    );
    let map = |r: &rusqlite::Row| -> rusqlite::Result<Row> {
        Ok(Row {
            canvas_id: r.get("canvas_id")?,
            node_id: r.get("node_id")?,
            item_key: r.get("item_key")?,
            label: r.get("label")?,
            marks: r.get("marks")?,
            updated_at: r.get("updated_at")?,
            title: r.get("title")?,
            links: "[]".into(),
            labels: "[]".into(),
            blocked_by: "[]".into(),
            milestones: "[]".into(),
            files: "[]".into(),
            untracked: true,
            ..Row::default()
        })
    };
    db.prepare(&sql)
        .and_then(|mut st| match canvas {
            Some(c) => st.query_map([c], map).map(|r| r.flatten().collect()),
            None => st.query_map([], map).map(|r| r.flatten().collect()),
        })
        .unwrap_or_default()
}

/// `inMilestone`: an item's milestones hold `m` (an id or a name, any case), or for `none`, hold none.
fn in_milestone(ms: Option<&[Value]>, m: &str) -> bool {
    if m == "none" {
        return ms.is_none_or(|x| x.is_empty());
    }
    let key = crate::native::text::js_trim(m).to_lowercase();
    ms.is_some_and(|x| x.iter().any(|v| v["id"] == m || v["name"].as_str().is_some_and(|n| n.to_lowercase() == key)))
}

pub fn url_of(base: &str, canvas: &str, node: &str) -> String {
    format!("{base}/c/{}?node={}", encode_uri(canvas), encode_uri(node))
}

/// `ownerFor`: the account's current name when Lanka knows the person.
pub fn owner_for(owner: Option<&str>, people: &[Person]) -> Option<Value> {
    let (id, name) = track::owner_of(owner)?;
    let p = match &id {
        Some(id) => people.iter().find(|p| p.id == *id),
        None => track::resolve_person(owner, people),
    };
    Some(match (p, id) {
        (Some(p), _) => json!({ "id": p.id, "name": p.name }),
        (None, Some(id)) => json!({ "id": id, "name": name }),
        (None, None) => json!({ "name": name }),
    })
}

fn to_item(r: &Row, project: &str, base: &str, people: &[Person], today: &str) -> Map<String, Value> {
    let mut o = Map::new();
    o.insert("canvasId".into(), json!(r.canvas_id));
    o.insert("canvasTitle".into(), json!(r.title));
    o.insert("project".into(), json!(project));
    o.insert("nodeId".into(), json!(r.node_id));
    o.insert("key".into(), json!(r.item_key));
    o.insert(
        "ref".into(),
        json!(if r.item_key.is_empty() {
            r.node_id.clone()
        } else {
            format!("{}#{}", r.node_id, r.item_key)
        }),
    );
    o.insert("kind".into(), json!(if r.item_key.is_empty() { "note" } else { "shape" }));
    o.insert("label".into(), json!(r.label));
    for (k, v) in [("state", &r.state), ("start", &r.start), ("due", &r.due)] {
        if let Some(v) = v {
            o.insert(k.into(), json!(v));
        }
    }
    if let Some(owner) = owner_for(r.owner.as_deref(), people) {
        o.insert("owner".into(), owner);
    }
    if let Some(p) = &r.priority {
        o.insert("priority".into(), json!(p));
    }
    if let Some(e) = r.estimate {
        o.insert("estimate".into(), format::jnum(e));
    }
    for (k, v) in [("labels", &r.labels), ("files", &r.files), ("marks", &r.marks)] {
        let l = strs(v);
        if !l.is_empty() {
            o.insert(k.into(), json!(l));
        }
    }
    if track::is_late(r.state.as_deref(), r.due.as_deref(), today) {
        o.insert("late".into(), json!(true));
    }
    o.insert("links".into(), json!(strs(&r.links)));
    o.insert("url".into(), json!(url_of(base, &r.canvas_id, &r.node_id)));
    o.insert("changedAt".into(), json!(r.updated_at));
    o
}

/// `sortItems`: by canvas as listed, by priority (then due), by due (then priority), or newest change first.
pub fn sort_items(items: &mut [Value], sort: Option<&str>) {
    let due = |i: &Value| i["due"].as_str().unwrap_or("9999").to_string();
    let rank = |i: &Value| track::priority_rank(i["priority"].as_str());
    let label = |i: &Value| i["label"].as_str().unwrap_or("").to_string();
    match sort {
        Some("priority") => items.sort_by(|a, b| {
            rank(a)
                .cmp(&rank(b))
                .then_with(|| super::locale_cmp(&due(a), &due(b)))
                .then_with(|| super::locale_cmp(&label(a), &label(b)))
        }),
        Some("due") => items.sort_by(|a, b| {
            super::locale_cmp(&due(a), &due(b))
                .then_with(|| rank(a).cmp(&rank(b)))
                .then_with(|| super::locale_cmp(&label(a), &label(b)))
        }),
        Some("changed") => items.sort_by(|a, b| b["changedAt"].as_str().unwrap_or("").cmp(a["changedAt"].as_str().unwrap_or(""))),
        _ => {}
    }
}

/// `renames`: shapes renamed in one save, as (note, from, to).
fn renames(prev: &FolderDoc, next: &FolderDoc, changes: &[Change]) -> Vec<(String, String, String)> {
    let removed: Vec<&Change> = changes.iter().filter(|c| c.kind == "removed" && !c.key.is_empty()).collect();
    let added: Vec<&Change> = changes.iter().filter(|c| c.kind == "added" && !c.key.is_empty()).collect();
    if removed.is_empty() || added.is_empty() {
        return vec![];
    }
    let facts = |i: Option<&Item>| {
        i.map(|i| {
            (
                i.state.clone(),
                i.start.clone(),
                i.due.clone(),
                i.owner.clone(),
                i.priority.clone(),
                i.estimate.map(crate::native::text::js_number),
                i.labels.clone(),
                i.milestones.clone(),
                i.parent.clone(),
                i.blocked_by.clone(),
                i.files.clone(),
                i.links.clone(),
            )
        })
    };
    let before = track::items_of(prev);
    let after = track::items_of(next);
    let find = |list: &[Item], node: &str, key: &str| list.iter().find(|i| i.node_id == node && i.key == key).cloned();
    let diagram = |k: &str| k.split(':').next().unwrap_or("").to_string();
    let mut out = vec![];
    for r in &removed {
        let same = |c: &&&Change| c.node_id == r.node_id && diagram(&c.key) == diagram(&r.key);
        let ins: Vec<&&Change> = added.iter().filter(same).collect();
        if removed.iter().filter(same).count() != 1 || ins.len() != 1 {
            continue;
        }
        if facts(find(&before, &r.node_id, &r.key).as_ref()) == facts(find(&after, &ins[0].node_id, &ins[0].key).as_ref()) {
            out.push((r.node_id.clone(), r.key.clone(), ins[0].key.clone()));
        }
    }
    out
}
