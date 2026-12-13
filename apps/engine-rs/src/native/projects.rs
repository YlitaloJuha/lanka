//! Projects (`access/access.ts` `AccessStore`, `team/routes/projects.ts`): a row each in the journal (and `project_gone` once
//! deleted), a folder each in the library, and a project doc each, whose `meta` wins once it has started. The engine is one
//! person's: they own every local project.

use super::Engine;
use super::docs::Shared;
use super::projectdoc::{self, Meta, MetaPatch, ORIGIN_DISK, ORIGIN_PROJECT};
use rusqlite::{OptionalExtension, params};
use serde_json::{Value, json};
use std::sync::Arc;

/// What a window's write to a project doc is compared against: its settings, milestones and canvas list as they were.
pub struct Before {
    meta: Meta,
    milestones: Vec<super::tracking::docs::Milestone>,
    canvases: std::collections::BTreeMap<String, serde_json::Map<String, Value>>,
    comments: Vec<super::comments::doc::DocThread>,
}

impl Before {
    pub fn of(doc: &yrs::Doc) -> Before {
        Before {
            meta: projectdoc::read_meta(doc),
            milestones: super::tracking::docs::milestones_of(doc),
            canvases: projectdoc::read_canvases(doc),
            comments: super::comments::doc::threads_of(doc, None),
        }
    }
}

pub const STARTER: &str = "Personal";

#[derive(Debug, Clone)]
pub struct Row {
    pub id: String,
    pub name: String,
    pub created_at: String,
    pub auto_join: bool,
    pub watch_off: bool,
    pub auto_done: bool,
    pub estimate_unit: Option<String>,
}

fn row_of(r: &rusqlite::Row) -> rusqlite::Result<Row> {
    Ok(Row {
        id: r.get("id")?,
        name: r.get("name")?,
        created_at: r.get("created_at")?,
        auto_join: r.get::<_, i64>("auto_join")? != 0,
        watch_off: r.get::<_, i64>("watch_off")? != 0,
        auto_done: r.get::<_, i64>("auto_done")? != 0,
        estimate_unit: r.get("estimate_unit")?,
    })
}

impl Engine {
    fn rows(&self) -> Vec<Row> {
        let db = self.db.lock().expect("db");
        let mut st = db.prepare("SELECT * FROM project ORDER BY created_at, name").expect("a query");
        st.query_map([], row_of).expect("rows").flatten().collect()
    }

    fn row(&self, id: &str) -> Option<Row> {
        self.db
            .lock()
            .expect("db")
            .query_row("SELECT * FROM project WHERE id = ?1", [id], row_of)
            .optional()
            .ok()
            .flatten()
    }

    pub fn project_exists(&self, id: &str) -> bool {
        self.row(id).is_some()
    }

    fn gone_name(&self, id: &str) -> Option<String> {
        self.db
            .lock()
            .expect("db")
            .query_row("SELECT name FROM project_gone WHERE id = ?1", [id], |r| r.get(0))
            .optional()
            .ok()
            .flatten()
    }

    fn known(&self, id: &str) -> bool {
        self.project_exists(id) || self.gone_name(id).is_some()
    }

    /// The row's copy of the name, or a deleted project's.
    pub(crate) fn stored_name(&self, id: &str) -> Option<String> {
        self.row(id).map(|r| r.name).or_else(|| self.gone_name(id))
    }

    pub(crate) fn known_ids(&self) -> Vec<String> {
        let db = self.db.lock().expect("db");
        let mut st = db.prepare("SELECT id FROM project UNION SELECT id FROM project_gone").expect("a query");
        st.query_map([], |r| r.get::<_, String>(0)).expect("ids").flatten().collect()
    }

    fn gone_ids(&self) -> Vec<String> {
        let db = self.db.lock().expect("db");
        let mut st = db.prepare("SELECT id FROM project_gone").expect("a query");
        st.query_map([], |r| r.get::<_, String>(0)).expect("ids").flatten().collect()
    }

    /// `projectDoc`: the project's doc, loaded from its saved state (a new one is started from project.json's name or the
    /// row's) and saved at once when it loads; None for a project Lanka doesn't know.
    pub fn project_doc(&self, id: &str) -> Option<Shared> {
        let folder_name = self
            .folders
            .lock()
            .expect("folders")
            .project(id)
            .and_then(|p| p.get("name").and_then(Value::as_str).map(str::to_string));
        if folder_name.is_none() && !self.known(id) {
            return None;
        }
        let name = format!("project:{id}");
        let (doc, fresh) = self.docs.load(&name);
        {
            let mut live = doc.lock().expect("doc");
            let named = folder_name.or_else(|| self.stored_name(id));
            // A hosted project's doc with no state here waits for the host's: nothing local goes in first
            let hosted = self.host_of(id).is_some();
            let empty = yrs::ReadTxn::state_vector(&yrs::Transact::transact(&live.doc)).is_empty();
            if !hosted
                && projectdoc::read_meta(&live.doc).created_at.is_empty()
                && let Some(n) = named
            {
                let _ = projectdoc::start_project(&live.doc, &n, ORIGIN_DISK);
            }
            if self.folders.lock().expect("folders").folder_of(id).is_some() {
                if !hosted {
                    self.reconcile_canvases(&live.doc, id);
                } else if !empty {
                    self.reconcile_hosted(&live.doc, id);
                }
            }
            if fresh {
                live.settle_load();
                self.docs.save(&mut live);
            } else {
                live.changed();
            }
        }
        Some(doc)
    }

    /// `reconcileProject`'s canvas list: an entry per canvas in the project's folder (title and folder from disk), trashed
    /// when its canvas went, dropped when it moved to another project.
    fn reconcile_canvases(&self, doc: &yrs::Doc, project: &str) {
        let (here, elsewhere) = {
            let f = self.folders.lock().expect("folders");
            let sessions = self.canvases.lock().expect("canvases");
            let here: Vec<(String, String, String)> = f
                .canvases_of(project)
                .into_iter()
                .filter_map(|e| {
                    let id = e["id"].as_str()?.to_string();
                    let s = sessions.sessions.get(&id);
                    let title = s
                        .and_then(|s| s.last_written.manifest.get("title").and_then(Value::as_str))
                        .or(e["title"].as_str())?
                        .to_string();
                    let folder = s.map(|s| s.folder.clone()).or_else(|| e["folder"].as_str().map(str::to_string))?;
                    Some((id, title, folder.rsplit('/').next().unwrap_or(&folder).to_string()))
                })
                .collect();
            let elsewhere: std::collections::HashSet<String> = f.canvas_ids().into_iter().filter(|c| f.project_of(c).is_some_and(|p| p != project)).collect();
            (here, elsewhere)
        };
        let owners: std::collections::HashMap<String, String> = {
            let db = self.db.lock().expect("db");
            let mut st = db.prepare("SELECT canvas_id, user_id FROM canvas_owner").expect("a query");
            st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
                .expect("rows")
                .flatten()
                .collect()
        };
        projectdoc::reconcile_canvases(doc, &here, &elsewhere, &owners);
    }

    /// `syncPlacements`: each canvas's project row follows its folder; one at the top keeps its row, else the default project.
    pub fn sync_placements(&self, placed: &[(String, Option<String>)]) {
        let rows: std::collections::HashMap<String, String> = {
            let db = self.db.lock().expect("db");
            let mut st = db.prepare("SELECT canvas_id, project_id FROM canvas_project").expect("a query");
            st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
                .expect("rows")
                .flatten()
                .collect()
        };
        let writes: Vec<(String, String)> = placed
            .iter()
            .filter_map(|(id, p)| match p {
                Some(p) if rows.get(id) != Some(p) => Some((id.clone(), p.clone())),
                None if !rows.contains_key(id) => Some((id.clone(), self.default_project())),
                _ => None,
            })
            .collect();
        if writes.is_empty() {
            return;
        }
        let db = self.db.lock().expect("db");
        let _ = db.execute_batch("BEGIN");
        for (id, p) in writes {
            let _ = db.execute(
                "INSERT INTO canvas_project (canvas_id, project_id) VALUES (?1, ?2) ON CONFLICT(canvas_id) DO UPDATE SET project_id = excluded.project_id",
                params![id, p],
            );
        }
        let _ = db.execute_batch("COMMIT");
    }

    /// The project new canvases go to: the first that takes everyone, else the first; a first one made when there is none.
    pub fn default_project(&self) -> String {
        let rows = self.rows();
        if let Some(p) = rows.iter().find(|p| p.auto_join).or(rows.first()) {
            return p.id.clone();
        }
        self.insert_project(STARTER, true)
    }

    /// Where a canvas belongs: its folder's project, else its row, else the default project.
    pub fn placement(&self, canvas: &str) -> String {
        if let Some(p) = self.folders.lock().expect("folders").project_of(canvas) {
            return p;
        }
        let row: Option<String> = self
            .db
            .lock()
            .expect("db")
            .query_row("SELECT project_id FROM canvas_project WHERE canvas_id = ?1", [canvas], |r| r.get(0))
            .optional()
            .ok()
            .flatten();
        row.unwrap_or_else(|| self.default_project())
    }

    /// `access.place`.
    pub fn place(&self, canvas: &str, project: &str) {
        let _ = self.db.lock().expect("db").execute(
            "INSERT INTO canvas_project (canvas_id, project_id) VALUES (?1, ?2) ON CONFLICT(canvas_id) DO UPDATE SET project_id = excluded.project_id",
            params![canvas, project],
        );
    }

    fn meta(&self, id: &str) -> Option<Meta> {
        let doc = self.project_doc(id)?;
        let m = projectdoc::read_meta(&doc.lock().expect("doc").doc);
        (!m.created_at.is_empty()).then_some(m)
    }

    /// Rows with their doc's meta over them, in the rows' order.
    pub fn all_projects(&self) -> Vec<Row> {
        self.rows()
            .into_iter()
            .map(|r| match self.meta(&r.id) {
                Some(m) => Row {
                    name: if m.name.is_empty() { r.name.clone() } else { m.name },
                    watch_off: m.watch_off,
                    auto_done: m.auto_done,
                    estimate_unit: m.estimate_unit,
                    ..r
                },
                None => r,
            })
            .collect()
    }

    /// `ProjectInfo` for each project (a local one is the person's: owner, may manage and create).
    pub fn projects_for(&self) -> Vec<Value> {
        self.all_projects()
            .into_iter()
            .map(|p| {
                let owner = !self.project_read_only(&p.id);
                let mut v = json!({ "id": p.id, "name": p.name, "myRole": if owner { "owner" } else { "member" } });
                if p.watch_off {
                    v["watchOff"] = json!(true);
                }
                if p.auto_done {
                    v["autoDone"] = json!(true);
                }
                if let Some(u) = p.estimate_unit.filter(|u| u == "days" || u == "hours") {
                    v["estimateUnit"] = json!(u);
                }
                v["canManage"] = json!(owner);
                v["canCreate"] = json!(owner);
                if let Some(summary) = self.git_summary(&p.id) {
                    v["repo"] = summary;
                }
                if let Some((me, hosted)) = self.hosted_info(&p.id) {
                    if let Some(me) = me {
                        v["me"] = me;
                    }
                    v["hosted"] = hosted;
                }
                v
            })
            .collect()
    }

    pub fn project_info(&self, id: &str) -> Option<Value> {
        self.projects_for().into_iter().find(|p| p["id"] == id)
    }

    /// The folders follow the projects, folders that appeared become projects, and every project's doc is loaded
    /// (`syncProjects`, then the scan's `registerProject` and `refreshProjects`).
    pub fn refresh_projects(&self) {
        let live: Vec<(String, String)> = self.all_projects().into_iter().map(|p| (p.id, p.name)).collect();
        let gone = self.gone_ids();
        if let Err(e) = self.folders.lock().expect("folders").sync(&live, &gone) {
            eprintln!("Lanka: project folders: sync failed: {e}");
        }
        let found: Vec<(String, String)> = self
            .folders
            .lock()
            .expect("folders")
            .projects()
            .filter_map(|(_, p)| Some((p.get("id")?.as_str()?.to_string(), p.get("name")?.as_str()?.to_string())))
            .collect();
        let mut registered = false;
        for (id, name) in &found {
            if !self.known(id) {
                let _ = self.db.lock().expect("db").execute(
                    "INSERT INTO project (id, name, created_at, auto_join) VALUES (?1, ?2, ?3, 0)",
                    params![id, name, super::db::iso_now()],
                );
                registered = true;
            }
        }
        if registered {
            return self.refresh_projects();
        }
        let placed = self.folders.lock().expect("folders").scan().placed;
        self.sync_placements(&placed);
        let mut ids: Vec<String> = found.into_iter().map(|(id, _)| id).collect();
        for id in self.known_ids() {
            if !ids.contains(&id) {
                ids.push(id);
            }
        }
        for id in ids {
            self.project_doc(&id);
        }
    }

    /// `ensureStarter`: a first start's project.
    /// `upgradeLibrary`: canvas folders at the library's top go into their project's folder (the project Lanka last had
    /// them in, else the default one), after a backup when the library is v1 (no project folders yet).
    pub fn upgrade_library(&self) -> Result<(), String> {
        let (loose, v2) = {
            let mut f = self.folders.lock().expect("folders");
            let scan = f.scan();
            let loose: Vec<(String, String, String)> = scan
                .canvases
                .iter()
                .filter_map(|c| {
                    let folder = c["folder"].as_str()?;
                    (!folder.contains('/')).then(|| {
                        (
                            c["id"].as_str().unwrap_or("").to_string(),
                            folder.to_string(),
                            c["title"].as_str().unwrap_or("").to_string(),
                        )
                    })
                })
                .collect();
            (loose, f.projects().next().is_some())
        };
        // A v1 library (no project folders yet) is backed up first; a failure stops the move before anything changes
        if !loose.is_empty() && !v2 {
            self.upgrade_backup("your canvases into project folders")?;
        }
        self.refresh_projects();
        for (id, folder, title) in &loose {
            let recorded: Option<String> = self
                .db
                .lock()
                .expect("db")
                .query_row("SELECT project_id FROM canvas_project WHERE canvas_id = ?1", [id], |r| r.get(0))
                .ok();
            let project = recorded.unwrap_or_else(|| self.default_project());
            let name = self
                .all_projects()
                .into_iter()
                .find(|p| p.id == project)
                .map(|p| p.name)
                .or_else(|| self.gone_name(&project))
                .unwrap_or_default();
            let mut f = self.folders.lock().expect("folders");
            let moved = f.project_folder(&project, &name).and_then(|pf| f.move_to_project(folder, &pf, Some(title)));
            if let Err(e) = moved {
                return Err(format!("Lanka couldn't move the canvas folder {folder} into its project: {e}"));
            }
        }
        if !loose.is_empty() {
            self.refresh_projects();
        }
        Ok(())
    }

    pub fn ensure_starter(&self) {
        if self.rows().is_empty() {
            self.insert_project(STARTER, true);
        }
    }

    fn insert_project(&self, name: &str, starter: bool) -> String {
        let id = uuid::Uuid::new_v4().to_string();
        let _ = self.db.lock().expect("db").execute(
            "INSERT INTO project (id, name, created_at, auto_join) VALUES (?1, ?2, ?3, ?4)",
            params![id, name, super::db::iso_now(), i64::from(starter)],
        );
        id
    }

    pub fn create_project(&self, name: &str) -> String {
        let id = self.insert_project(name, false);
        self.refresh_projects();
        id
    }

    /// `updateProject`: the name into the row (it keeps the order and names a doc that starts later) and the doc's meta;
    /// before the doc has started, the settings into the row.
    pub fn update_project(&self, id: &str, name: Option<&str>, watch_off: Option<bool>, auto_done: Option<bool>, unit: Option<&str>) {
        if !self.project_exists(id) {
            return;
        }
        let patch = MetaPatch {
            name: name.map(str::to_string),
            estimate_unit: unit.map(|u| (u == "hours").then(|| "hours".to_string())),
            auto_done,
            watch_off,
        };
        if let Some(n) = name {
            let _ = self
                .db
                .lock()
                .expect("db")
                .execute("UPDATE project SET name = ?1 WHERE id = ?2", params![n, id]);
        }
        let written = !patch.is_empty()
            && match (self.project_doc(id), self.stored_name(id)) {
                (Some(doc), Some(stored)) => {
                    let mut live = doc.lock().expect("doc");
                    let _ = projectdoc::start_project(&live.doc, &stored, ORIGIN_PROJECT);
                    let ok = projectdoc::set_meta(&live.doc, &patch, ORIGIN_PROJECT).is_ok();
                    live.changed();
                    ok
                }
                _ => false,
            };
        if !written && !patch.is_empty() {
            let db = self.db.lock().expect("db");
            if let Some(u) = unit {
                let _ = db.execute(
                    "UPDATE project SET estimate_unit = ?1 WHERE id = ?2",
                    params![(u == "hours").then_some("hours"), id],
                );
            }
            if let Some(w) = watch_off {
                let _ = db.execute("UPDATE project SET watch_off = ?1 WHERE id = ?2", params![i64::from(w), id]);
            }
            if let Some(a) = auto_done {
                let _ = db.execute("UPDATE project SET auto_done = ?1 WHERE id = ?2", params![i64::from(a), id]);
            }
        }
        if name.is_some() {
            self.refresh_projects();
        }
    }

    /// `deleteProject`: into `project_gone` (its doc stays, for the trash), its folder gone once empty.
    pub fn delete_project(&self, id: &str) {
        let Some(p) = self.all_projects().into_iter().find(|p| p.id == id) else {
            return;
        };
        {
            let db = self.db.lock().expect("db");
            let _ = db.execute(
                "INSERT OR REPLACE INTO project_gone (id, name, auto_join, deleted_at) VALUES (?1, ?2, ?3, ?4)",
                params![id, p.name, i64::from(p.auto_join), super::db::iso_now()],
            );
            let _ = db.execute("DELETE FROM project WHERE id = ?1", [id]);
            drop(db);
            self.git_forget_project(id);
        }
        self.refresh_projects();
    }

    /// Canvases in a project's folder.
    pub fn canvases_in(&self, id: &str) -> usize {
        self.folders.lock().expect("folders").canvases_in(id)
    }

    /// The person's window (`by`, their id there) wrote a project doc, `before` → `after`: a new name is followed into
    /// the row and the folder; a blank one is put back.
    pub fn after_window_write(self: &Arc<Self>, id: &str, before: &Before, after: &Before, by: &str) {
        let Some(doc) = self.docs.get(&format!("project:{id}")) else { return };
        self.ask_seal_window(&before.comments, &after.comments, by);
        if after.milestones != before.milestones {
            self.milestones_followed(id, &before.milestones, &after.milestones);
        }
        if after.canvases != before.canvases {
            self.canvases_followed(id, before.canvases.clone(), after.canvases.clone());
        }
        for (canvas, view, participants) in super::comments::store::fresh_comments(&before.comments, &after.comments) {
            self.comment_notify(&canvas, &view, &participants, false);
        }
        self.after_meta_write(id, &before.meta, &after.meta, &doc);
    }

    fn after_meta_write(&self, id: &str, before: &Meta, now: &Meta, doc: &Shared) {
        if now.name == before.name {
            return;
        }
        if super::text::js_trim(&now.name).is_empty() {
            let back = if before.name.is_empty() {
                "New project".to_string()
            } else {
                before.name.clone()
            };
            let mut live = doc.lock().expect("doc");
            let _ = projectdoc::set_meta(
                &live.doc,
                &MetaPatch {
                    name: Some(back),
                    ..Default::default()
                },
                ORIGIN_DISK,
            );
            live.changed();
            return;
        }
        self.update_project(id, Some(&now.name), None, None, None);
        self.library_event();
    }
}
