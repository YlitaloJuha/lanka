//! The trash (`canvases/trash.ts`, `routes/trash.ts`): deleted canvases in `.trash/` with their `canvas_trash` row, deleted
//! projects in `project_gone`, restored or purged by request, and purged after 30 days (hourly); history thinned every 6 h.

use crate::native::Engine;
use crate::native::body::reply;
use axum::body::Body;
use axum::extract::{Path, State};
use axum::http::Response;
use rusqlite::{OptionalExtension, params};
use serde_json::{Value, json};
use std::sync::Arc;
use std::time::Duration;

const KEEP_DAYS: i64 = 30;

fn error(status: u16, m: &str) -> Response<Body> {
    reply(status, &json!({ "error": m }))
}

fn no_content() -> Response<Body> {
    let mut r = Response::new(Body::empty());
    *r.status_mut() = axum::http::StatusCode::NO_CONTENT;
    r
}

pub struct Row {
    pub id: String,
    pub folder: String,
    pub title: String,
    pub project: String,
    pub by_name: String,
    pub at: String,
}

type Entries = std::collections::BTreeMap<String, serde_json::Map<String, Value>>;

pub(crate) static FOLLOW: std::sync::Mutex<()> = std::sync::Mutex::new(());

impl Engine {
    /// `canvases.delete` and `trash.trashCanvas`: the folder into `.trash/`, its row, and its project's list.
    pub fn trash_canvas(&self, id: &str) -> Result<(), String> {
        let _turn = FOLLOW.lock().unwrap_or_else(|p| p.into_inner());
        self.trash_canvas_now(id)
    }

    fn trash_canvas_now(&self, id: &str) -> Result<(), String> {
        let project = self.placement(id);
        self.place(id, &project);
        let (trashed, title) = self.delete_canvas(id)?;
        let (person, name) = {
            let p = self.person.lock().expect("person");
            (p.info.id.clone(), p.info.name.clone())
        };
        let _ = self.db.lock().expect("db").execute(
            "INSERT OR REPLACE INTO canvas_trash (canvas_id, folder, title, project_id, deleted_by, deleted_by_name, deleted_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            rusqlite::params![id, trashed, title, project, person, name, crate::native::db::iso_now()],
        );
        if let Some(doc) = self.project_doc(&project) {
            let mut live = doc.lock().expect("doc");
            let creator: Option<String> = self
                .db
                .lock()
                .expect("db")
                .query_row("SELECT user_id FROM canvas_owner WHERE canvas_id = ?1", [id], |r| r.get(0))
                .ok();
            crate::native::projectdoc::mark_trashed(&live.doc, id, &title, &trashed, Some((&person, &name)), creator.as_deref().unwrap_or("lanka"));
            live.changed();
        }
        self.library_event();
        Ok(())
    }

    /// A window changed a project's canvas list (`DocWrites.canvasChanged`): the library follows, in order, off the socket's turn.
    pub fn canvases_followed(self: &Arc<Self>, project: &str, before: Entries, after: Entries) {
        let ids: Vec<String> = before
            .keys()
            .chain(after.keys())
            .filter(|k| before.get(*k) != after.get(*k))
            .cloned()
            .collect::<std::collections::BTreeSet<_>>()
            .into_iter()
            .collect();
        if ids.is_empty() {
            return;
        }
        let (e, project) = (self.clone(), project.to_string());
        let rt = tokio::runtime::Handle::try_current().ok();
        std::thread::spawn(move || {
            let _in = rt.as_ref().map(|r| r.enter());
            let _turn = FOLLOW.lock().unwrap_or_else(|p| p.into_inner());
            for id in ids {
                e.canvas_followed(&project, &id, before.get(&id), after.get(&id));
            }
        });
    }

    fn canvas_followed(&self, project: &str, id: &str, old: Option<&serde_json::Map<String, Value>>, now: Option<&serde_json::Map<String, Value>>) {
        // The REST routes' rule (`host/read_only.rs`): a viewer's or a detached copy's window writes change nothing here
        if self.project_read_only(project) {
            return;
        }
        let trashed = |m: &serde_json::Map<String, Value>| m.contains_key("trashedAt");
        match (old, now) {
            (Some(o), None) => {
                if trashed(o) && self.trash_row(id).is_some() {
                    self.purge_canvas(id);
                    self.library_event();
                }
            }
            (Some(o), Some(n)) if trashed(n) && !trashed(o) => {
                if self.canvas_folder(id).is_some() {
                    let _ = self.trash_canvas_now(id);
                }
            }
            (Some(o), Some(n)) if !trashed(n) && trashed(o) => {
                let Some(mut row) = self.trash_row(id) else { return };
                if let Some(t) = n.get("title").and_then(Value::as_str) {
                    row.title = t.to_string();
                }
                if self.untrash(&row).is_ok() {
                    self.library_event();
                }
            }
            (Some(o), Some(n)) if !trashed(n) => {
                let title = crate::native::text::js_trim(n.get("title").and_then(Value::as_str).unwrap_or("")).to_string();
                if Some(title.as_str()) == o.get("title").and_then(Value::as_str) {
                    return;
                }
                if title.is_empty() {
                    if let (Some(doc), Some(t)) = (self.project_doc(project), o.get("title")) {
                        let mut live = doc.lock().expect("doc");
                        let mut back = n.clone();
                        back.insert("title".into(), t.clone());
                        let canvases = live.doc.get_or_insert_map("canvases");
                        let mut txn = yrs::Transact::transact_mut_with(&live.doc, crate::native::projectdoc::ORIGIN_DISK);
                        yrs::Map::insert(&canvases, &mut txn, id, crate::native::canvas::doc::any_of(&Value::Object(back)));
                        drop(txn);
                        live.changed();
                    }
                } else if self.rename_canvas(id, &title).is_ok() {
                    self.library_event();
                }
            }
            _ => {}
        }
    }

    fn trash_row(&self, id: &str) -> Option<Row> {
        self.db
            .lock()
            .expect("db")
            .query_row(
                "SELECT canvas_id, folder, title, project_id, deleted_by_name, deleted_at FROM canvas_trash WHERE canvas_id = ?1",
                [id],
                |r| {
                    Ok(Row {
                        id: r.get(0)?,
                        folder: r.get(1)?,
                        title: r.get(2)?,
                        project: r.get(3)?,
                        by_name: r.get(4)?,
                        at: r.get(5)?,
                    })
                },
            )
            .optional()
            .ok()
            .flatten()
    }

    /// `toCanvas`: a trashed canvas as the trash shows it (hidden when its project lists it as not trashed).
    fn trashed(&self, row: &Row) -> Option<Value> {
        let entry = self
            .project_doc(&row.project)
            .and_then(|d| crate::native::projectdoc::canvas_entry(&d.lock().expect("doc").doc, &row.id));
        if entry.as_ref().is_some_and(|e| !e.contains_key("trashedAt")) {
            return None;
        }
        let e = entry.unwrap_or_default();
        Some(json!({
            "id": row.id, "folder": row.folder,
            "title": e.get("title").and_then(Value::as_str).unwrap_or(&row.title),
            "projectId": row.project,
            "deletedBy": e.get("trashedBy").and_then(|b| b["name"].as_str()).unwrap_or(&row.by_name),
            "deletedAt": e.get("trashedAt").and_then(Value::as_str).unwrap_or(&row.at),
        }))
    }

    pub fn trashed_canvases(&self) -> Vec<Value> {
        let rows: Vec<Row> = {
            let db = self.db.lock().expect("db");
            let mut st = db
                .prepare("SELECT canvas_id, folder, title, project_id, deleted_by_name, deleted_at FROM canvas_trash")
                .expect("a query");
            st.query_map([], |r| {
                Ok(Row {
                    id: r.get(0)?,
                    folder: r.get(1)?,
                    title: r.get(2)?,
                    project: r.get(3)?,
                    by_name: r.get(4)?,
                    at: r.get(5)?,
                })
            })
            .map(|r| r.flatten().collect())
            .unwrap_or_default()
        };
        let mut out: Vec<Value> = rows.iter().filter_map(|r| self.trashed(r)).collect();
        out.sort_by(|a, b| b["deletedAt"].as_str().cmp(&a["deletedAt"].as_str()));
        out
    }

    /// `forgetCanvas`: everything kept about a canvas goes.
    pub fn forget_canvas(&self, id: &str) {
        {
            let db = self.db.lock().expect("db");
            for t in [
                "canvas_trash",
                "deleted_node",
                "file_trash",
                "canvas_owner",
                "canvas_project",
                "node_version",
                "agent_edit",
                "activity",
                "change_event",
                "canvas_template",
                "tracker_item",
                "auto_done_mark",
                "index_stamp",
                "comment",
                "comment_file",
                "vote",
            ] {
                let exists = db
                    .query_row("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?1", [t], |_| Ok(()))
                    .is_ok();
                if exists {
                    let _ = db.execute(&format!("DELETE FROM {t} WHERE canvas_id = ?1"), [id]);
                }
            }
            let _ = db.execute("DELETE FROM idx.node_height WHERE canvas_id = ?1", [id]);
        }
        self.docs.store.forget(&format!("canvas:{id}"));
        let projects: Vec<String> = {
            let db = self.db.lock().expect("db");
            let mut st = db.prepare("SELECT id FROM project UNION SELECT id FROM project_gone").expect("a query");
            st.query_map([], |r| r.get::<_, String>(0)).map(|r| r.flatten().collect()).unwrap_or_default()
        };
        for p in projects {
            self.forget_sync_copy(&p, &format!("canvas:{id}"));
            if let Some(d) = self.project_doc(&p) {
                let mut live = d.lock().expect("doc");
                let entry = crate::native::projectdoc::drop_canvas(&live.doc, id);
                if crate::native::comments::doc::drop_canvas_data(&live.doc, id) || entry {
                    live.changed();
                }
            }
        }
    }

    fn purge_canvas(&self, id: &str) {
        let Some(row) = self.trash_row(id) else { return };
        if !row.folder.contains(['/', '\\']) && !row.folder.starts_with('.') {
            let _ = std::fs::remove_dir_all(self.config.library.join(".trash").join(&row.folder));
        }
        self.forget_canvas(id);
    }

    /// `restoreProject`: a deleted project back as it was named (none when a live one has its id).
    pub fn restore_project(&self, id: &str) -> bool {
        if self.project_exists(id) {
            return false;
        }
        let gone: Option<(String, i64)> = self
            .db
            .lock()
            .expect("db")
            .query_row("SELECT name, auto_join FROM project_gone WHERE id = ?1", [id], |r| Ok((r.get(0)?, r.get(1)?)))
            .optional()
            .ok()
            .flatten();
        let Some((name, auto)) = gone else { return false };
        {
            let db = self.db.lock().expect("db");
            let _ = db.execute(
                "INSERT INTO project (id, name, created_at, auto_join) VALUES (?1, ?2, ?3, ?4)",
                params![id, name, crate::native::db::iso_now(), auto],
            );
            let _ = db.execute("DELETE FROM project_gone WHERE id = ?1", [id]);
        }
        self.refresh_projects();
        true
    }

    fn forget_project(&self, id: &str) {
        let _ = self.db.lock().expect("db").execute("DELETE FROM project_gone WHERE id = ?1", [id]);
        self.docs.unload(&format!("project:{id}"));
        self.docs.store.forget(&format!("project:{id}"));
        self.forget_sync_copy(id, &format!("project:{id}"));
        self.forget_project_levels(id);
    }

    /// Reuse this computer's files and shared history on a restore from a teammate.
    pub(crate) fn restore_from_host(&self, project: &str, id: &str) -> bool {
        let Some(row) = self.trash_row(id) else { return false };
        if row.project != project || self.placement(id) != project || self.canvas_folder(id).is_some() {
            return true;
        }
        if !self.config.library.join(".trash").join(&row.folder).is_dir() {
            return false;
        }
        match self.untrash(&row) {
            Ok(()) => self.library_event(),
            Err(err) => eprintln!("Lanka: restoring the hosted canvas {id} failed: {err}"),
        }
        true
    }

    pub(crate) fn canvas_restored(&self, id: &str) {
        self.canvases.lock().expect("canvases").deleted.remove(id);
        let _ = self.db.lock().expect("db").execute("DELETE FROM canvas_trash WHERE canvas_id = ?1", [id]);
    }

    /// A trashed canvas back into its project (a deleted project comes back, or a live one of the same name takes it).
    fn untrash(&self, row: &Row) -> Result<(), String> {
        let placed: Option<String> = self
            .db
            .lock()
            .expect("db")
            .query_row("SELECT project_id FROM canvas_project WHERE canvas_id = ?1", [&row.id], |r| r.get(0))
            .optional()
            .ok()
            .flatten();
        if let Some(p) = placed.filter(|p| !self.project_exists(p)) {
            let gone: Option<String> = self
                .db
                .lock()
                .expect("db")
                .query_row("SELECT name FROM project_gone WHERE id = ?1", [&p], |r| r.get(0))
                .optional()
                .ok()
                .flatten();
            if let Some(name) = gone {
                let key = crate::native::text::js_trim(&name).to_lowercase();
                match self
                    .all_projects()
                    .into_iter()
                    .find(|x| crate::native::text::js_trim(&x.name).to_lowercase() == key)
                {
                    Some(same) => self.place(&row.id, &same.id),
                    None => {
                        self.restore_project(&p);
                    }
                }
            }
        }
        let project = self.placement(&row.id);
        let name = self.all_projects().into_iter().find(|p| p.id == project).map(|p| p.name).unwrap_or_default();
        let to = {
            let mut f = self.folders.lock().expect("folders");
            let pf = f.project_folder(&project, &name).map_err(|e| e.to_string())?;
            let to = format!("{pf}/{}", f.unique_in(&pf, &row.title, None));
            std::fs::rename(self.config.library.join(".trash").join(&row.folder), self.config.library.join(&to)).map_err(|e| e.to_string())?;
            to
        };
        self.canvas_restored(&row.id);
        self.index_folder(&to);
        self.refresh_projects();
        Ok(())
    }

    /// The hourly purge: canvases and files trashed over 30 days ago, deleted projects no canvas is placed in.
    pub fn purge_expired(&self) {
        let cutoff = super::history::cutoff(KEEP_DAYS);
        for c in self.trashed_canvases() {
            if c["deletedAt"].as_str().is_some_and(|a| a < cutoff.as_str())
                && let Some(id) = c["id"].as_str()
            {
                self.purge_canvas(id);
            }
        }
        let files: Vec<(String, String, String)> = {
            let db = self.db.lock().expect("db");
            let mut st = db.prepare("SELECT canvas_id, name, path FROM file_trash WHERE at < ?1").expect("a query");
            st.query_map([&cutoff], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
                .map(|r| r.flatten().collect())
                .unwrap_or_default()
        };
        for (c, name, path) in files {
            let _ = std::fs::remove_file(&path);
            let _ = self
                .db
                .lock()
                .expect("db")
                .execute("DELETE FROM file_trash WHERE canvas_id = ?1 AND name = ?2", [&c, &name]);
        }
        let projects: Vec<String> = {
            let db = self.db.lock().expect("db");
            let mut st = db
                .prepare("SELECT id FROM project_gone WHERE deleted_at < ?1 AND id NOT IN (SELECT project_id FROM canvas_project)")
                .expect("a query");
            st.query_map([&cutoff], |r| r.get::<_, String>(0))
                .map(|r| r.flatten().collect())
                .unwrap_or_default()
        };
        for p in projects {
            self.forget_project(&p);
        }
    }
}

/// The purge at start and hourly; history thinned at start and every 6 h.
pub fn start_timers(engine: &Arc<Engine>) {
    let weak = Arc::downgrade(engine);
    tokio::spawn(async move {
        let mut n: u64 = 0;
        loop {
            let Some(e) = weak.upgrade() else { return };
            let thin = n.is_multiple_of(6);
            let _ = tokio::task::spawn_blocking(move || {
                e.purge_expired();
                if thin {
                    super::history::thin(&e.db.lock().expect("db"));
                }
            })
            .await;
            n += 1;
            tokio::time::sleep(Duration::from_secs(3600)).await;
        }
    });
}

type Shared = State<Arc<Engine>>;

pub async fn list(State(e): Shared) -> Response<Body> {
    tokio::task::spawn_blocking(move || {
        let canvases: Vec<Value> = e
            .trashed_canvases()
            .into_iter()
            .map(|mut c| {
                c.as_object_mut().expect("an object").remove("folder");
                c
            })
            .collect();
        let projects: Vec<Value> = {
            let db = e.db.lock().expect("db");
            let mut st = db
                .prepare("SELECT id, name, deleted_at FROM project_gone ORDER BY deleted_at DESC")
                .expect("a query");
            st.query_map([], |r| {
                Ok(json!({ "id": r.get::<_, String>(0)?, "name": r.get::<_, String>(1)?, "deletedAt": r.get::<_, String>(2)? }))
            })
            .map(|r| r.flatten().collect())
            .unwrap_or_default()
        };
        reply(200, &json!({ "canvases": canvases, "projects": projects }))
    })
    .await
    .unwrap_or_else(|_| error(500, "failed"))
}

pub async fn restore(State(e): Shared, Path(id): Path<String>) -> Response<Body> {
    tokio::task::spawn_blocking(move || {
        let _turn = FOLLOW.lock().unwrap_or_else(|p| p.into_inner());
        let Some(row) = e.trash_row(&id) else { return error(404, "Not in the trash") };
        if e.canvas_folder(&id).is_some() {
            return error(404, "Not in the trash");
        }
        if e.project_read_only(&row.project) {
            return error(403, "You can view this project, not edit it");
        }
        if let Err(err) = e.untrash(&row) {
            return error(500, &err);
        }
        if let Some(doc) = e.project_doc(&row.project) {
            let mut live = doc.lock().expect("doc");
            if let Some(mut entry) = crate::native::projectdoc::canvas_entry(&live.doc, &id)
                && entry.remove("trashedAt").is_some()
            {
                entry.remove("trashedBy");
                let canvases = live.doc.get_or_insert_map("canvases");
                let mut txn = yrs::Transact::transact_mut_with(&live.doc, crate::native::projectdoc::ORIGIN_DISK);
                yrs::Map::insert(&canvases, &mut txn, id.as_str(), crate::native::canvas::doc::any_of(&Value::Object(entry)));
                drop(txn);
                live.changed();
            }
        }
        e.library_event();
        reply(200, &json!({ "ok": true }))
    })
    .await
    .unwrap_or_else(|_| error(500, "failed"))
}

pub async fn purge(State(e): Shared, Path(id): Path<String>) -> Response<Body> {
    tokio::task::spawn_blocking(move || {
        let _turn = FOLLOW.lock().unwrap_or_else(|p| p.into_inner());
        if e.trash_row(&id).is_none() || e.canvas_folder(&id).is_some() {
            return error(404, "Not in the trash");
        }
        e.purge_canvas(&id);
        no_content()
    })
    .await
    .unwrap_or_else(|_| error(500, "failed"))
}

fn gone(e: &Engine, id: &str) -> bool {
    e.db.lock()
        .expect("db")
        .query_row("SELECT 1 FROM project_gone WHERE id = ?1", [id], |_| Ok(()))
        .is_ok()
}

pub async fn restore_project(State(e): Shared, Path(id): Path<String>) -> Response<Body> {
    tokio::task::spawn_blocking(move || {
        if !gone(&e, &id) || !e.restore_project(&id) {
            return error(404, "Not in the trash");
        }
        e.library_event();
        reply(200, &json!({ "ok": true }))
    })
    .await
    .unwrap_or_else(|_| error(500, "failed"))
}

pub async fn purge_project(State(e): Shared, Path(id): Path<String>) -> Response<Body> {
    tokio::task::spawn_blocking(move || {
        if !gone(&e, &id) {
            return error(404, "Not in the trash");
        }
        e.forget_project(&id);
        no_content()
    })
    .await
    .unwrap_or_else(|_| error(500, "failed"))
}

/// `GET /api/canvases/:id/deleted`: notes and files deleted in the last 30 days.
pub async fn deleted(State(e): Shared, Path(id): Path<String>) -> Response<Body> {
    tokio::task::spawn_blocking(move || {
        let db = e.db.lock().expect("db");
        let notes = super::history::deleted_notes(&db, &id);
        let mut st = db
            .prepare("SELECT name, at FROM file_trash WHERE canvas_id = ?1 AND at >= ?2 ORDER BY at DESC")
            .expect("a query");
        let files: Vec<Value> = st
            .query_map(params![id, super::history::cutoff(KEEP_DAYS)], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            })
            .map(|r| {
                r.flatten()
                    .filter(|(n, _)| !n.ends_with("-thumb.webp"))
                    .map(|(n, a)| json!({ "name": n, "at": a }))
                    .collect()
            })
            .unwrap_or_default();
        reply(200, &json!({ "notes": notes, "files": files }))
    })
    .await
    .unwrap_or_else(|_| error(500, "failed"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::native::testing::{canvas_in, open};

    fn entry(title: &str, trashed: bool) -> serde_json::Map<String, Value> {
        let mut m = serde_json::Map::new();
        m.insert("title".into(), json!(title));
        if trashed {
            m.insert("trashedAt".into(), json!("2026-12-05T10:00:00.000Z"));
        }
        m
    }

    fn role(e: &Engine, project: &str, role: &str) {
        let mut f = e.folders.lock().expect("folders");
        let folder = f.folder_of(project).expect("folder").to_string();
        f.update_project(&folder, |p| {
            p["host"]["role"] = json!(role);
        })
        .expect("a role");
    }

    fn title_of(e: &Engine, id: &str) -> Option<String> {
        e.folders
            .lock()
            .expect("folders")
            .entries
            .get(id)
            .and_then(|v| v["title"].as_str().map(str::to_string))
    }

    #[tokio::test]
    async fn purging_a_canvas_takes_its_comments_votes_and_agreements_along() {
        use crate::native::comments::doc::{CommentInput, ThreadInput, add_thread, threads_of};
        use crate::native::projectdoc::reconcile_canvases;
        use crate::native::tracking::docs::{all_votes, vote};
        use yrs::{Map as _, Transact};

        let dir = tempfile::tempdir().expect("a dir");
        let e = open(dir.path());
        let project = e.create_project("Plan");
        let (a, b) = (canvas_in(&e, &project, "Plan", "A"), canvas_in(&e, &project, "Plan", "B"));
        let at = "2026-11-01T10:00:00.000Z";
        let doc = e.project_doc(&project).expect("a doc");
        {
            let live = doc.lock().expect("doc");
            let here = vec![(a.clone(), "A".to_string(), "A".to_string()), (b.clone(), "B".to_string(), "B".to_string())];
            reconcile_canvases(&live.doc, &here, &Default::default(), &Default::default());
            for (canvas, text) in [(&a, "Goes"), (&b, "Stays")] {
                let comment = CommentInput {
                    by: "ann".into(),
                    text: text.into(),
                    ..Default::default()
                };
                add_thread(
                    &live.doc,
                    &ThreadInput {
                        comment,
                        canvas_id: canvas.clone(),
                        node_id: "N1".into(),
                        ..Default::default()
                    },
                    at,
                )
                .expect("a thread");
                vote(&live.doc, canvas, "N1", "", ("ann", "Ann"), at);
            }
            let agreements = live.doc.get_or_insert_map("agreements");
            agreements.insert(&mut live.doc.transact_mut(), format!("{a}/N1/ann/Api"), "h1");
        }
        e.trash_canvas(&a).expect("trashed");
        e.purge_canvas(&a);
        let live = doc.lock().expect("doc");
        assert_eq!(
            threads_of(&live.doc, None).iter().map(|t| t.canvas_id.clone()).collect::<Vec<_>>(),
            vec![b.clone()]
        );
        assert_eq!(all_votes(&live.doc).iter().map(|v| v.canvas.clone()).collect::<Vec<_>>(), vec![b]);
        assert_eq!(live.doc.get_or_insert_map("agreements").len(&live.doc.transact()), 0);
    }

    #[tokio::test]
    async fn rejoin_covers_trashed_canvases_and_purge_forgets_their_sync_copies() {
        let dir = tempfile::tempdir().unwrap();
        let e = open(dir.path());
        let project = e.create_project("Shared");
        let id = canvas_in(&e, &project, "Shared", "Plan");
        let local = format!("canvas:{id}");
        let marker = format!("sync-review:{project}:{local}");
        let host = "https://team.example";
        e.set_host(&project, Some(host), None).unwrap();
        let bases = crate::native::ydocs::YdocStore::new(&e.config.data.join("sync-base").join(&project));
        bases.put(&local, &e.open_canvas(&id).unwrap().lock().unwrap().state(), None).unwrap();
        e.trash_canvas(&id).unwrap();
        e.detach(&project, host, "removed");
        e.require_rejoin_review(&project).unwrap();
        let review = || crate::native::db::get_setting(&e.db.lock().unwrap(), &marker);
        assert_eq!(review().as_deref(), Some("rejoin"));
        assert!(bases.get(&local).is_some());
        e.purge_canvas(&id);
        assert!(bases.get(&local).is_none());
        assert!(review().is_none());
    }

    #[tokio::test]
    async fn a_hosted_restore_clears_the_shared_trash_marker_and_reopens_a_fetched_copy() {
        let dir = tempfile::tempdir().expect("a dir");
        let e = Arc::new(open(dir.path()));
        let project = e.create_project("Shared");
        let id = canvas_in(&e, &project, "Shared", "Plan");
        let doc = e.project_doc(&project).unwrap();
        e.set_host(&project, Some("http://127.0.0.1:1"), None).unwrap();
        let (state, generation) = {
            let canvas = e.open_canvas(&id).unwrap();
            let mut live = canvas.lock().unwrap();
            let meta = live.doc.get_or_insert_map("meta");
            yrs::Map::insert(&meta, &mut yrs::Transact::transact_mut(&live.doc), "title", "Unflushed change");
            assert!(live.changed());
            (live.state(), super::super::doc::generation(&live.doc))
        };
        e.trash_canvas(&id).unwrap();
        role(&e, &project, "viewer");
        let restore_here = || restore(State(e.clone()), Path(id.clone()));
        assert_eq!(restore_here().await.status(), 403);
        role(&e, &project, "editor");
        assert_eq!(restore_here().await.status(), 200);
        let entry = crate::native::projectdoc::canvas_entry(&doc.lock().unwrap().doc, &id).unwrap();
        assert!(!entry.contains_key("trashedAt") && !entry.contains_key("trashedBy"));

        assert_eq!(title_of(&e, &id).as_deref(), Some("Unflushed change"));
        assert_eq!(super::super::doc::generation(&e.open_canvas(&id).unwrap().lock().unwrap().doc), generation);
        crate::native::projectdoc::mark_trashed(&doc.lock().unwrap().doc, &id, "Plan", "Plan", None, "ann");
        e.delete_from_host(&id, &project, None);
        assert!(e.trash_row(&id).is_some());
        e.write_fetched(&project, &id, &state);
        assert!(e.canvas_folder(&id).is_none());
        {
            let d = doc.lock().unwrap();
            let canvases = d.doc.get_or_insert_map("canvases");
            yrs::Map::insert(
                &canvases,
                &mut yrs::Transact::transact_mut(&d.doc),
                id.as_str(),
                super::super::doc::any_of(&Value::Object(entry)),
            );
        }
        e.write_fetched(&project, &id, &state);
        e.delete_from_host(&id, &project, None);
        assert!(e.open_canvas(&id).is_ok());
        assert!(e.trash_row(&id).is_none());
        assert_eq!(restore_here().await.status(), 404);
    }

    #[tokio::test]
    async fn a_viewers_window_write_does_not_trash_or_rename() {
        let dir = tempfile::tempdir().expect("a dir");
        let e = open(dir.path());
        let project = e.create_project("Shared");
        let id = canvas_in(&e, &project, "Shared", "Plan");
        e.set_host(&project, Some("http://127.0.0.1:1"), None).expect("hosted");
        role(&e, &project, "viewer");

        e.canvas_followed(&project, &id, Some(&entry("Plan", false)), Some(&entry("Plan", true)));
        assert!(e.trash_row(&id).is_none());
        assert!(e.canvas_folder(&id).is_some());

        e.canvas_followed(&project, &id, Some(&entry("Plan", false)), Some(&entry("Renamed", false)));
        assert_eq!(title_of(&e, &id).as_deref(), Some("Plan"));

        role(&e, &project, "editor");
        e.canvas_followed(&project, &id, Some(&entry("Plan", false)), Some(&entry("Renamed", false)));
        assert_eq!(title_of(&e, &id).as_deref(), Some("Renamed"));
    }
}
