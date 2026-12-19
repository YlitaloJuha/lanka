//! Canvases live (`canvases/canvases.ts` `CanvasService`): a canvas opens from its saved state with its folder applied
//! over it as a diff (the files win), saves a debounce after the last edit (stamps, the folder written as a diff, the
//! folder renamed with the title, then the saved state with the files' fingerprint), retries a failed save with backoff,
//! and unloads once no window is on it.

use super::doc::{self, ORIGIN_DISK, ORIGIN_SERVER};
use super::format::{self, FolderDoc};
use super::library::{FolderGone, entry_for};
use crate::native::Engine;
use crate::native::docs::Shared;
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::time::{Duration, Instant};
use yrs::Map;
use yrs::updates::decoder::Decode;

pub struct Session {
    pub folder: String,
    /// What is on disk.
    pub last_written: FolderDoc,
    /// The doc's state when it matched what is on disk: an outside edit is merged from here.
    pub base_state: Vec<u8>,
    /// Who changed it last (`editedBy`): the next save's writer.
    pub editor: Option<(Option<String>, String)>,
}

#[derive(Default)]
pub struct State {
    pub sessions: HashMap<String, Session>,
    pub deleted: HashSet<String>,
    /// Failed saves: how many in a row, and when to try again.
    unsaved: HashMap<String, (u32, Instant)>,
}

pub fn not_found(id: &str) -> String {
    format!("Canvas {id} not found")
}

impl Engine {
    fn state(&self) -> std::sync::MutexGuard<'_, State> {
        self.canvases.lock().expect("canvases")
    }

    pub fn canvas_folder(&self, id: &str) -> Option<String> {
        self.folders.lock().expect("folders").folder_for(id)
    }

    /// The canvas's live doc, opened from its saved state and folder when it isn't loaded.
    pub fn open_canvas(&self, id: &str) -> Result<Shared, String> {
        if self.state().deleted.contains(id) {
            return Err(format!("Canvas {id} was deleted"));
        }
        let name = format!("canvas:{id}");
        if let Some(d) = self.docs.get(&name) {
            return Ok(d);
        }
        let folder = self.canvas_folder(id).ok_or_else(|| not_found(id))?;
        let disk = self.folders.lock().expect("folders").read(&folder)?;
        let saved = self.docs.store.get(&name).map(|(h, _)| h["fingerprint"].as_str().map(str::to_string));
        let (d, fresh) = self.docs.load(&name);
        let mut base_state = Vec::new();
        let mut outside = None;
        if fresh {
            let mut live = d.lock().expect("doc");
            if let Some(fp) = &saved
                && fp.as_deref() != Some(format::fingerprint(&disk).as_str())
            {
                outside = Some(doc::folder_doc_from_ydoc(&live.doc, &format::iso_now_s()));
            }
            // A hosted canvas with no state here starts from the host's (`stateFor`), the folder in as a diff over it
            let from_host = saved.is_none()
                && self
                    .host_start(id)
                    .and_then(|state| yrs::Update::decode_v1(&state).ok())
                    .is_some_and(|u| yrs::Transact::transact_mut_with(&live.doc, ORIGIN_DISK).apply_update(u).is_ok());
            if !from_host {
                doc::apply_folder_doc(&live.doc, &disk, ORIGIN_DISK);
            }
            if (saved.is_none() && !from_host) || doc::generation(&live.doc).is_none() {
                doc::set_generation(&live.doc, &crate::native::text::new_id());
            }
            live.settle_load();
            // Started from the host's: its files follow at the next save
            if from_host {
                live.touch();
            }
            base_state = live.state();
        }
        if let Some(before) = outside {
            {
                let db = self.db.lock().expect("db");
                super::history::record_outside(&db, id, &before, &disk);
                super::history::record_removed(&db, id, &before, &disk, (None, "Outside edit"));
            }
            self.track_record(id, &before, &disk, (None, "Outside edit"));
        }
        let fixed = fresh && {
            let mut live = d.lock().expect("doc");
            let changed = doc::one_assignee_each(&live.doc);
            if changed {
                live.changed();
            }
            changed
        };
        let editor = fixed.then(|| (None, "Lanka".to_string()));
        self.state().sessions.insert(
            id.to_string(),
            Session {
                folder: folder.clone(),
                last_written: disk.clone(),
                base_state,
                editor,
            },
        );
        if fresh {
            if self.place_strays(id, &folder) {
                let live = super::doc::folder_doc_from_ydoc(&d.lock().expect("doc").doc, &format::iso_now_s());
                self.sweep_orphans(id, &folder, &live);
            } else {
                if !fixed {
                    self.index_canvas(id, &disk);
                }
                self.sweep_orphans(id, &folder, &disk);
            }
        }
        Ok(d)
    }

    /// The canvas's generation: the live doc's, else its saved state's.
    pub fn canvas_generation(&self, id: &str) -> Option<String> {
        if let Some(d) = self.docs.get(&format!("canvas:{id}")) {
            return doc::generation(&d.lock().expect("doc").doc);
        }
        let (_, state) = self.docs.store.get(&format!("canvas:{id}"))?;
        let tmp = doc::new_doc();
        let update = <yrs::Update as yrs::updates::decoder::Decode>::decode_v1(&state).ok()?;
        yrs::Transact::transact_mut(&tmp).apply_update(update).ok()?;
        doc::generation(&tmp)
    }

    fn close_canvas(&self, id: &str, reason: &str) {
        if let Some(d) = self.docs.get(&format!("canvas:{id}")) {
            let sockets = d.lock().expect("doc").close_all(reason);
            let mut locks = self.locks.lock().expect("locks");
            for s in sockets {
                let _ = locks.disconnect(id, &s);
            }
        }
    }

    /// The last window left a canvas: what is pending is saved at once, then it unloads (as Hocuspocus does).
    pub fn last_left(&self, id: &str) {
        let Some(d) = self.docs.get(&format!("canvas:{id}")) else { return };
        if !d.lock().expect("doc").conns.is_empty() {
            return;
        }
        if d.lock().expect("doc").is_dirty() {
            self.save_canvas(id);
        }
        let _turn = self.canvas_turns.lock().expect("turns");
        let idle = d.lock().expect("doc").conns.is_empty() && !d.lock().expect("doc").is_dirty();
        if idle && !self.state().unsaved.contains_key(id) {
            self.unload_canvas(id);
        }
    }

    /// Unloads now (the caller holds the turn).
    pub fn unload_canvas_now(&self, id: &str) {
        self.unload_canvas(id);
    }

    fn unload_canvas(&self, id: &str) {
        self.docs.unload(&format!("canvas:{id}"));
        self.state().sessions.remove(id);
        if self.locks.lock().expect("locks").unload(id) {
            let _ = self.write_locks();
        }
    }

    /// `writeOut`: the doc's content stamped, written to its folder as a diff, its state saved with the fingerprint. The
    /// caller holds the canvas turn (`write_out_now` takes it); a failure leaves the canvas due again.
    pub fn write_out(&self, id: &str) -> Result<(), String> {
        let written = self.write_out_once(id);
        if written.is_err()
            && let Some(d) = self.docs.get(&format!("canvas:{id}"))
        {
            d.lock().expect("doc").touch();
        }
        written
    }

    /// `write_out` in the canvas turn, so it doesn't cross the background save (a backup, an export).
    pub fn write_out_now(&self, id: &str) -> Result<(), String> {
        let _turn = self.canvas_turns.lock().expect("turns");
        self.write_out(id)
    }

    /// Every unsaved doc saved, each canvas in its turn (a stop, a backup).
    pub fn save_all(&self) -> Result<(), String> {
        let _turn = self.canvas_turns.lock().expect("turns");
        let mut errors = Vec::new();
        for name in self.docs.flush() {
            if let Some(id) = name.strip_prefix("canvas:")
                && let Err(error) = self.write_out(id)
            {
                errors.push(format!("{name}: {error}"));
            }
        }
        for d in self.docs.all() {
            let live = d.lock().expect("doc");
            if live.is_dirty() {
                errors.push(format!("{} has pending changes", live.name));
            }
        }
        if errors.is_empty() {
            Ok(())
        } else {
            Err(format!("Could not save {}. Check storage and retry.", errors.join(", ")))
        }
    }

    /// Keep a full update in the journal if the library cannot be written at shutdown.
    pub(crate) fn checkpoint_pending(&self) -> Result<(), String> {
        use base64::{Engine as _, engine::general_purpose::STANDARD};
        let _turn = self.canvas_turns.lock().expect("turns");
        let mut pending = serde_json::Map::new();
        for d in self.docs.all() {
            let (name, state) = {
                let live = d.lock().expect("doc");
                if !live.is_dirty() {
                    continue;
                }
                (live.name.clone(), STANDARD.encode(live.state()))
            };
            let base = if let Some(id) = name.strip_prefix("canvas:") {
                let folder = self.canvas_folder(id).ok_or_else(|| not_found(id))?;
                Some(format::fingerprint(&self.folders.lock().expect("folders").read(&folder)?))
            } else {
                None
            };
            pending.insert(name, json!({"state":state,"base":base}));
        }
        if pending.is_empty() {
            return Ok(());
        }
        crate::native::db::set_setting(&self.db.lock().expect("db"), "pending_shutdown", &Value::Object(pending).to_string()).map_err(|e| e.to_string())
    }

    /// Replay before opening documents. Keep the journal entry until every write has succeeded.
    pub(crate) fn recover_pending(&self) -> Result<(), String> {
        use base64::{Engine as _, engine::general_purpose::STANDARD};
        use rusqlite::OptionalExtension;
        use yrs::Transact;
        let saved: Option<String> = self
            .db
            .lock()
            .expect("db")
            .query_row("SELECT value FROM app_setting WHERE key='pending_shutdown'", [], |r| r.get(0))
            .optional()
            .map_err(|e| e.to_string())?;
        let Some(saved) = saved else { return Ok(()) };
        let pending: serde_json::Map<String, Value> = serde_json::from_str(&saved).map_err(|e| e.to_string())?;
        for (name, item) in pending {
            if !crate::native::ydocs::kept_name(&name) {
                return Err("Invalid recovery document".into());
            }
            let state = STANDARD
                .decode(item["state"].as_str().ok_or("Missing recovery state")?)
                .map_err(|e| e.to_string())?;
            let restored = doc::new_doc();
            restored
                .transact_mut()
                .apply_update(yrs::Update::decode_v1(&state).map_err(|e| e.to_string())?)
                .map_err(|e| e.to_string())?;
            let fingerprint = if let Some(id) = name.strip_prefix("canvas:") {
                let folder = self.canvas_folder(id).ok_or_else(|| not_found(id))?;
                let mut folders = self.folders.lock().expect("folders");
                let disk = folders.read(&folder)?;
                let next = doc::folder_doc_from_ydoc(&restored, &format::iso_now_s());
                let target = format::fingerprint(&next);
                let current = format::fingerprint(&disk);
                if next.manifest["id"] != id || (current != target && item["base"] != current) {
                    return Err(format!(
                        "Recovery paused for {name}. The folder changed after shutdown. Preserve the journal and folder before reconciling them."
                    ));
                }
                folders
                    .write(&folder, &next, Some(&disk))
                    .map_err(|e| e.err().unwrap_or_else(|| not_found(id)))?;
                Some(target)
            } else {
                None
            };
            self.docs
                .store
                .put(&name, &state, fingerprint.as_deref())
                .map_err(|e| format!("Cannot recover {name}: {e}. Check permissions and free space, then retry."))?;
        }
        self.db
            .lock()
            .expect("db")
            .execute("DELETE FROM app_setting WHERE key='pending_shutdown'", [])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    fn write_out_once(&self, id: &str) -> Result<(), String> {
        let name = format!("canvas:{id}");
        let Some(d) = self.docs.get(&name) else { return Ok(()) };
        let Some(prev) = self.state().sessions.get(id).map(|s| s.last_written.clone()) else {
            return Ok(());
        };
        if self.state().deleted.contains(id) {
            return Ok(());
        }
        let now = format::iso_now_s();
        let (next, snapshot) = {
            let mut live = d.lock().expect("doc");
            let current = doc::folder_doc_from_ydoc(&live.doc, &now);
            let (next, _) = doc::stamp_changes(Some(&prev), current, &now);
            doc::apply_folder_doc(&live.doc, &next, ORIGIN_SERVER);
            live.changed();
            live.mark_saved();
            (next, live.state())
        };
        let Some(mut folder) = self.canvas_folder(id) else {
            self.state().deleted.insert(id.to_string());
            self.close_canvas(id, "Reset Connection");
            return Ok(());
        };
        let before = folder.clone();
        let mut folders = self.folders.lock().expect("folders");
        if next.manifest.get("title") != prev.manifest.get("title") {
            folder = folders
                .move_folder(&folder, next.manifest["title"].as_str().unwrap_or(""))
                .map_err(|e| e.to_string())?;
        }
        match folders.write(&folder, &next, Some(&prev)) {
            Ok(()) => {}
            Err(Ok(FolderGone)) => match folders.folder_for(id) {
                None => {
                    drop(folders);
                    self.state().deleted.insert(id.to_string());
                    self.close_canvas(id, "Reset Connection");
                    return Ok(());
                }
                Some(f) => {
                    folder = f;
                    folders
                        .write(&folder, &next, Some(&prev))
                        .map_err(|e| e.err().unwrap_or_else(|| "The folder went".into()))?;
                }
            },
            Err(Err(e)) => return Err(e),
        }
        drop(folders);
        let by = self.state().sessions.get(id).and_then(|s| s.editor.clone()).unwrap_or((None, String::new()));
        let prev = super::history::without_moved(id, &prev, &next);
        let removed = {
            let held: std::collections::HashSet<String> = self
                .locks
                .lock()
                .expect("locks")
                .list(id)
                .iter()
                .filter_map(|l| l["node"].as_str().map(str::to_string))
                .collect();
            let db = self.db.lock().expect("db");
            super::history::record_unlocked(&db, id, &prev, &next, (by.0.as_deref(), &by.1), &|n| held.contains(n));
            super::history::record_removed(&db, id, &prev, &next, (by.0.as_deref(), &by.1))
        };
        if removed > 0 {
            d.lock().expect("doc").broadcast_stateless(&json!({ "t": "deleted" }).to_string());
        }
        self.track_record(id, &prev, &next, (by.0.as_deref(), &by.1));
        self.docs
            .store
            .put(&name, &snapshot, Some(&format::fingerprint(&next)))
            .map_err(|e| e.to_string())?;
        let renamed = folder != before || next.manifest.get("title") != prev.manifest.get("title");
        self.index_canvas(id, &next);
        if let Some(s) = self.state().sessions.get_mut(id) {
            s.folder = folder;
            s.last_written = next;
            s.base_state = snapshot;
        }
        if renamed {
            self.refresh_projects();
        }
        Ok(())
    }

    /// A save that failed tries again (2 s, doubling to a minute) and the windows hear of it; one that works after tells them too.
    fn save_canvas(&self, id: &str) {
        let _turn = self.canvas_turns.lock().expect("turns");
        if self.state().unsaved.get(id).is_some_and(|(_, at)| Instant::now() < *at) {
            return;
        }
        let result = self.write_out(id);
        let d = self.docs.get(&format!("canvas:{id}"));
        match result {
            Ok(()) => {
                if self.state().unsaved.remove(id).is_some()
                    && let Some(d) = &d
                {
                    d.lock().expect("doc").broadcast_stateless(&json!({ "t": "save", "ok": true }).to_string());
                }
            }
            Err(e) => {
                eprintln!("Lanka: canvas {id} couldn't be saved: {e}");
                let mut state = self.state();
                let attempts = state.unsaved.get(id).map_or(0, |(n, _)| *n) + 1;
                let wait = Duration::from_millis((2000u64 << (attempts - 1).min(5)).min(60_000));
                state.unsaved.insert(id.to_string(), (attempts, Instant::now() + wait));
                drop(state);
                if let Some(d) = &d {
                    d.lock().expect("doc").broadcast_stateless(&json!({ "t": "save", "ok": false }).to_string());
                }
            }
        }
    }

    /// The background's turn: due canvases saved, those without windows and nothing to save unloaded.
    pub fn tend_canvases(&self, due: Vec<String>) {
        for name in due {
            if let Some(id) = name.strip_prefix("canvas:") {
                self.save_canvas(id);
            }
        }
        for d in self.docs.all() {
            let _turn = self.canvas_turns.lock().expect("turns");
            let (name, idle) = {
                let live = d.lock().expect("doc");
                (live.name.clone(), live.conns.is_empty() && !live.is_dirty())
            };
            if let Some(id) = name.strip_prefix("canvas:")
                && idle
                && !self.state().unsaved.contains_key(id)
            {
                self.unload_canvas(id);
            }
        }
        let ticks = self.locks.lock().expect("locks").tick();
        if !ticks.is_empty() {
            for (canvas, sends) in ticks {
                self.deliver(&canvas, sends);
            }
            self.lock_events();
            let _ = self.write_locks();
        }
    }

    /// `editedBy`: the next save is theirs.
    pub fn edited_by(&self, id: &str, user_id: Option<&str>, name: &str) {
        if let Some(s) = self.state().sessions.get_mut(id) {
            s.editor = Some((user_id.map(str::to_string), name.to_string()));
        }
    }

    /// A note's live title and text (`nodeText`).
    pub fn live_note(&self, id: &str, node: &str) -> Option<(String, String)> {
        let d = self.docs.get(&format!("canvas:{id}"))?;
        let live = d.lock().expect("doc");
        super::history::note_of(&doc::folder_doc_from_ydoc(&live.doc, "1970-01-01T00:00:00Z"), node)
    }

    /// History's checkpoints on lock grants and releases.
    pub fn lock_events(&self) {
        let events = self.locks.lock().expect("locks").take_events();
        for e in events {
            let (canvas, node, who) = match &e {
                super::locks::Event::Granted { canvas, node } => (canvas, node, None),
                super::locks::Event::Released { canvas, node, user_id, name } => (canvas, node, Some((user_id.clone(), name.clone()))),
            };
            let Some((title, text)) = self.live_note(canvas, node) else { continue };
            let db = self.db.lock().expect("db");
            let has: bool = db
                .query_row(
                    "SELECT 1 FROM node_version WHERE canvas_id = ?1 AND node_id = ?2 LIMIT 1",
                    [canvas, node],
                    |_| Ok(()),
                )
                .is_ok();
            let (source, uid, name) = match &who {
                Some((u, n)) => ("editor", Some(u.as_str()), n.as_str()),
                None if has => ("other", None, "Unrecorded change"),
                None => ("base", None, "Before history"),
            };
            super::history::record(
                &db,
                canvas,
                node,
                &super::history::Version {
                    source,
                    user_id: uid,
                    user_name: name,
                    title: &title,
                    text: &text,
                },
                None,
            );
        }
    }

    /// `externalChange`: an open canvas's folder changed outside Lanka; merged as a three-way edit from what was on disk.
    pub fn external_change(&self, folder: &str) -> bool {
        let id = {
            let state = self.state();
            state.sessions.iter().find(|(_, s)| s.folder == folder).map(|(id, _)| id.clone())
        }
        .or_else(|| {
            self.folders
                .lock()
                .expect("folders")
                .read(folder)
                .ok()
                .and_then(|d| d.manifest.get("id").and_then(Value::as_str).map(str::to_string))
        });
        let Some(id) = id else { return false };
        let Some(d) = self.docs.get(&format!("canvas:{id}")) else { return false };
        let _turn = self.canvas_turns.lock().expect("turns");
        let Some((prev, base)) = self.state().sessions.get(&id).map(|s| (s.last_written.clone(), s.base_state.clone())) else {
            return false;
        };
        if self.state().deleted.contains(&id) {
            return false;
        }
        let mut folder = folder.to_string();
        let disk = match self.folders.lock().expect("folders").read(&folder) {
            Ok(d) => d,
            Err(_) => {
                let Some(now) = self.canvas_folder(&id).filter(|f| *f != folder) else {
                    return false;
                };
                folder = now;
                match self.folders.lock().expect("folders").read(&folder) {
                    Ok(d) => d,
                    Err(_) => return false,
                }
            }
        };
        if let Some(s) = self.state().sessions.get_mut(&id) {
            s.folder = folder.clone();
        }
        if disk.manifest.get("id").and_then(Value::as_str) != Some(id.as_str()) || format::fingerprint(&disk) == format::fingerprint(&prev) {
            return false;
        }
        let removed = {
            let db = self.db.lock().expect("db");
            super::history::record_outside(&db, &id, &prev, &disk);
            super::history::record_removed(&db, &id, &prev, &disk, (None, "Outside edit"))
        };
        self.track_record(&id, &prev, &disk, (None, "Outside edit"));
        let fork = doc::new_doc();
        let Ok(base_update) = <yrs::Update as yrs::updates::decoder::Decode>::decode_v1(&base) else {
            return false;
        };
        let base_sv = base_update.state_vector();
        if yrs::Transact::transact_mut(&fork).apply_update(base_update).is_err() {
            return false;
        }
        doc::apply_folder_doc(&fork, &disk, ORIGIN_DISK);
        let diff = yrs::ReadTxn::encode_state_as_update_v1(&yrs::Transact::transact(&fork), &base_sv);
        let fork_state = yrs::ReadTxn::encode_state_as_update_v1(&yrs::Transact::transact(&fork), &yrs::StateVector::default());
        {
            let mut live = d.lock().expect("doc");
            if let Ok(u) = <yrs::Update as yrs::updates::decoder::Decode>::decode_v1(&diff) {
                let _ = yrs::Transact::transact_mut_with(&live.doc, ORIGIN_DISK).apply_update(u);
            }
            live.changed();
            if removed > 0 {
                live.broadcast_stateless(&json!({ "t": "deleted" }).to_string());
            }
        }
        if let Some(s) = self.state().sessions.get_mut(&id) {
            s.last_written = disk;
            s.base_state = fork_state;
        }
        true
    }

    /// `externalRemoval`: open canvases whose folder is gone close.
    pub fn external_removal(&self) {
        let ids: Vec<String> = {
            let state = self.state();
            state.sessions.keys().filter(|id| !state.deleted.contains(*id)).cloned().collect()
        };
        for id in ids {
            if self.canvas_folder(&id).is_none() {
                self.state().deleted.insert(id.clone());
                self.close_canvas(&id, "Reset Connection");
            }
        }
    }

    /// Lock messages to their windows.
    pub fn deliver(&self, canvas: &str, sends: Vec<super::locks::Send>) {
        let Some(d) = self.docs.get(&format!("canvas:{canvas}")) else { return };
        let live = d.lock().expect("doc");
        for s in sends {
            match s {
                super::locks::Send::To(who, p) => live.send_stateless(who.conn, &p),
                super::locks::Send::All(p) => live.broadcast_stateless(&p),
            }
        }
    }

    /// `updateMeta`: a new title through the live doc, saved at once (the folder follows).
    pub fn rename_canvas(&self, id: &str, title: &str) -> Result<Value, String> {
        let _turn = self.canvas_turns.lock().expect("turns");
        let d = self.open_canvas(id)?;
        {
            let mut live = d.lock().expect("doc");
            let meta = live.doc.get_or_insert_map("meta");
            meta.insert(&mut yrs::Transact::transact_mut_with(&live.doc, ORIGIN_SERVER), "title", title);
            live.changed();
        }
        self.write_out(id)?;
        if d.lock().expect("doc").conns.is_empty() {
            let entry = self.state().sessions.get(id).map(|s| entry_for(&s.last_written.manifest, &s.folder));
            self.unload_canvas(id);
            return entry.ok_or_else(|| not_found(id));
        }
        self.state()
            .sessions
            .get(id)
            .map(|s| entry_for(&s.last_written.manifest, &s.folder))
            .ok_or_else(|| not_found(id))
    }

    /// Into another project's folder.
    pub fn move_canvas(&self, id: &str, project: &str) -> Result<(), String> {
        let _turn = self.canvas_turns.lock().expect("turns");
        let folder = self.canvas_folder(id).ok_or_else(|| not_found(id))?;
        let name = self.all_projects().into_iter().find(|p| p.id == project).map(|p| p.name).unwrap_or_default();
        let title = self
            .state()
            .sessions
            .get(id)
            .and_then(|s| s.last_written.manifest.get("title").and_then(Value::as_str).map(str::to_string));
        let moved = {
            let mut f = self.folders.lock().expect("folders");
            let pf = f.project_folder(project, &name).map_err(|e| e.to_string())?;
            f.move_to_project(&folder, &pf, title.as_deref()).map_err(|e| e.to_string())?
        };
        if let Some(s) = self.state().sessions.get_mut(id) {
            s.folder = moved;
        }
        self.refresh_projects();
        Ok(())
    }

    fn canvas_title_or(&self, id: &str, fallback: impl FnOnce() -> String) -> String {
        // Reconciliation locks folders before sessions. Release sessions before reading the folder.
        let cached = self
            .state()
            .sessions
            .get(id)
            .and_then(|s| s.last_written.manifest.get("title").and_then(Value::as_str).map(str::to_string));
        cached.unwrap_or_else(fallback)
    }

    /// Keep a hosted canvas's shared history until purge, so an offline restore can sync with the same doc.
    pub fn delete_canvas(&self, id: &str) -> Result<(String, String), String> {
        let _turn = self.canvas_turns.lock().expect("turns");
        let name = format!("canvas:{id}");
        let loaded = self.docs.get(&name);
        if loaded.as_ref().is_some_and(|d| d.lock().expect("doc").is_dirty()) {
            self.write_out(id)?;
        }
        let hosted = self.host_of(&self.placement(id)).is_some();
        let folder = self.canvas_folder(id).ok_or_else(|| not_found(id))?;
        self.close_canvas(id, "Reset Connection");
        let title = self.canvas_title_or(id, || {
            self.folders
                .lock()
                .expect("folders")
                .read(&folder)
                .ok()
                .and_then(|d| d.manifest.get("title").and_then(Value::as_str).map(str::to_string))
                .unwrap_or_else(|| folder.clone())
        });
        let trashed = self.folders.lock().expect("folders").trash(&folder).map_err(|e| e.to_string())?;
        if loaded.is_some() {
            self.state().deleted.insert(id.to_string());
        }
        if !hosted {
            self.docs.store.delete(&name);
        }
        self.unload_canvas(id);
        self.index_remove(id);
        self.refresh_projects();
        Ok((trashed, title))
    }
}

#[cfg(test)]
mod tests {
    use crate::native::testing::{canvas_in, open};

    #[tokio::test]
    async fn a_closed_canvas_releases_sessions_before_looking_up_its_title_on_disk() {
        let dir = tempfile::tempdir().expect("a dir");
        let e = open(dir.path());
        let project = e.create_project("Plan");
        let id = canvas_in(&e, &project, "Plan", "Pay");
        let title = e.canvas_title_or(&id, || {
            // Project reconciliation takes these locks in this order. Fail instead of hanging on a reversed order.
            let _folders = e.folders.lock().expect("folders");
            let _sessions = e.canvases.try_lock().expect("sessions must be free during title fallback");
            "Pay".to_string()
        });
        assert_eq!(title, "Pay");
        assert_eq!(e.delete_canvas(&id).expect("trash the closed canvas").1, title);
    }

    #[tokio::test]
    async fn a_failed_save_stays_due_and_a_stop_saves_it() {
        let dir = tempfile::tempdir().expect("a dir");
        let e = open(dir.path());
        let project = e.create_project("Plan");
        let id = canvas_in(&e, &project, "Plan", "A");
        let d = e.open_canvas(&id).expect("a canvas");
        d.lock().expect("doc").touch();
        // A folder in the way of its saved state
        let saved = e.config.data.join("ydocs").join(format!("canvas.{id}.bin"));
        std::fs::create_dir_all(&saved).expect("in the way");
        e.tend_canvases(vec![format!("canvas:{id}")]);
        assert!(d.lock().expect("doc").is_dirty());
        std::fs::remove_dir(&saved).expect("out of the way");
        e.close().unwrap();
        assert!(e.docs.store.get(&format!("canvas:{id}")).is_some());
    }

    #[tokio::test]
    async fn blocked_canvas_refuses_backup_and_recovers_on_restart() {
        let dir = tempfile::tempdir().unwrap();
        let e = open(dir.path());
        let project = e.create_project("Plan");
        let id = canvas_in(&e, &project, "Plan", "Pay");
        let d = e.open_canvas(&id).unwrap();
        let file = e.config.data.join("ydocs").join(format!("canvas.{id}.bin"));
        std::fs::create_dir(&file).unwrap();
        d.lock().unwrap().touch();
        assert!(e.run_backup("manual").is_err());
        assert!(d.lock().unwrap().is_dirty());
        // A second failure in the fallback journal must leave the live edit available for retry.
        e.db.lock()
            .unwrap()
            .execute_batch(
                "CREATE TEMP TRIGGER block_checkpoint BEFORE INSERT ON app_setting
             WHEN NEW.key = 'pending_shutdown' BEGIN SELECT RAISE(ABORT, 'journal unavailable'); END;",
            )
            .unwrap();
        assert!(e.close().unwrap_err().contains("journal unavailable"));
        assert!(d.lock().unwrap().is_dirty());
        e.db.lock().unwrap().execute_batch("DROP TRIGGER block_checkpoint").unwrap();
        e.close().unwrap();
        drop(e);
        std::fs::remove_dir(&file).unwrap();
        let e = open(dir.path());
        assert!(file.is_file());
        assert!(e.run_backup("manual").is_ok());
    }

    #[tokio::test]
    async fn unwritable_note_recovers_once_without_overwriting_an_outside_edit() {
        use super::{doc, format};
        let dir = tempfile::tempdir().unwrap();
        let e = open(dir.path());
        let project = e.create_project("Plan");
        let id = canvas_in(&e, &project, "Plan", "Pay");
        let folder = e.config.library.join(e.canvas_folder(&id).unwrap());
        let file = folder.join("text/N1.md");
        let manifest = folder.join("canvas.json");
        let original = std::fs::read(&manifest).unwrap();
        std::fs::create_dir_all(&file).unwrap();
        let d = e.open_canvas(&id).unwrap();
        {
            let mut live = d.lock().unwrap();
            let raw = serde_json::json!({"id":"N1", "text":{"title":"First"}});
            let block = format::decode_block(raw.as_object().unwrap(), &format::iso_now_s());
            doc::insert_node(&live.doc, &block, "Pending note");
            live.changed();
        }
        assert!(e.run_backup("manual").unwrap_err().contains(&id));
        e.close().unwrap();
        drop(e);
        std::fs::remove_dir(&file).unwrap();
        let changed = String::from_utf8(original.clone()).unwrap().replace("Pay", "Outside");
        std::fs::write(&manifest, &changed).unwrap();
        let env: crate::config::Env = [("LANKA_DB", dir.path().join("journal.sqlite")), ("LANKA_LIBRARY", dir.path().join("library"))]
            .into_iter()
            .map(|(k, v)| (k.to_string(), v.display().to_string()))
            .collect();
        let error = crate::native::Engine::open(&crate::config::engine_config(&env), &env).err().unwrap();
        assert!(error.contains("Recovery paused"), "{error}");
        assert_eq!(std::fs::read_to_string(&manifest).unwrap(), changed);
        std::fs::write(&manifest, original).unwrap();
        for _ in 0..2 {
            let e = open(dir.path());
            assert_eq!(std::fs::read_to_string(&file).unwrap(), "Pending note");
            let contents: serde_json::Value = serde_json::from_slice(&std::fs::read(&manifest).unwrap()).unwrap();
            assert_eq!(contents["blocks"].as_array().unwrap().len(), 1);
            e.run_backup("manual").unwrap();
            e.close().unwrap();
        }
    }
}
