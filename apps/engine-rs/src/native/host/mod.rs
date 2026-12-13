//! The engine's `host` section: its accounts on team hosts (`accounts.rs`), the sync of hosted
//! projects (`sync.rs`), publishing, invites, members and joining (`hosting.rs`), and their routes (`routes.rs`).

pub mod accounts;
pub mod backups;
pub mod blobs;
pub mod hosting;
pub mod people;
pub mod read_only;
pub mod routes;
pub mod sync;
pub mod tar;
pub mod upgrade;

use super::Engine;
use super::canvas::doc::{any_of, folder_doc_from_ydoc, new_doc};
use accounts::{AccountStore, Sealer};
use serde_json::{Map, Value, json};
use std::sync::Arc;
use sync::HostSync;
use yrs::updates::decoder::Decode;
use yrs::{Map as _, Transact};

pub struct Host {
    pub accounts: Arc<AccountStore>,
    pub sync: Arc<HostSync>,
}

impl Engine {
    /// The accounts, sealed with the vault key the app handed over (none: they last until the stop), and the sync;
    /// ended sessions sign in again in the background.
    pub fn open_host(self: &Arc<Self>, vault: Option<&[u8]>) {
        let accounts = Arc::new(AccountStore::new(self.config.data.join("accounts.json"), vault.and_then(Sealer::new)));
        let sync = Arc::new(HostSync::new(Arc::downgrade(self), accounts.clone()));
        let _ = sync.blobs.set(Arc::new(blobs::Blobs::new(Arc::downgrade(self), Arc::downgrade(&sync))));
        if self
            .host
            .set(Host {
                accounts: accounts.clone(),
                sync: sync.clone(),
            })
            .is_ok()
        {
            sync.start();
            self.start_backups();
            tokio::spawn(async move { accounts.resume().await });
        }
    }

    pub fn accounts(&self) -> Option<&Arc<AccountStore>> {
        self.host.get().map(|h| &h.accounts)
    }

    pub fn host_sync(&self) -> Option<&Arc<HostSync>> {
        self.host.get().map(|h| &h.sync)
    }

    /// Who a project can name (`peopleIn`): the person (as their account there, when hosted), then the other members of a hosted one.
    pub fn people_in(&self, project: &str) -> Vec<Value> {
        let mut out = vec![self.user()];
        if let Some((id, name)) = self.person_in(project) {
            out[0]["id"] = json!(id);
            out[0]["name"] = json!(name);
        }
        let mine = out[0]["id"].as_str().unwrap_or("").to_string();
        if let Some(s) = self.host_sync() {
            for (id, name) in s.members_of(project).unwrap_or_default() {
                if id != mine {
                    out.push(json!({ "id": id, "name": name, "email": "" }));
                }
            }
        }
        out
    }

    /// Every id that is the person (`idsOf`): their own and their account on each host of a hosted project.
    pub fn ids_of_me(&self) -> Vec<String> {
        let mut ids = vec![self.person_id()];
        for p in self.all_projects() {
            if let Some((id, _)) = self.person_in(&p.id)
                && !ids.contains(&id)
            {
                ids.push(id);
            }
        }
        ids
    }

    /// Everyone Lanka can name (`people`): its person, and the other members of its hosted projects.
    pub fn people_all(&self) -> Vec<Value> {
        let mut out = vec![self.user()];
        let mut mine: Vec<String> = vec![out[0]["id"].as_str().unwrap_or("").to_string()];
        let projects: Vec<String> = self.all_projects().into_iter().map(|p| p.id).collect();
        for p in projects {
            if let Some((id, _)) = self.person_in(&p) {
                mine.push(id);
            }
        }
        if let Some(s) = self.host_sync() {
            let mut seen: Vec<String> = Vec::new();
            for p in self.all_projects() {
                for (id, name) in s.members_of(&p.id).unwrap_or_default() {
                    if !mine.contains(&id) && !seen.contains(&id) {
                        seen.push(id.clone());
                        out.push(json!({ "id": id, "name": name, "email": "" }));
                    }
                }
            }
        }
        out
    }

    /// Who the person is in a hosted project: their account on its host (`personIn`); None in a local one.
    pub fn person_in(&self, project: &str) -> Option<(String, String)> {
        let url = self.host_of(project)?.get("url")?.as_str()?.to_string();
        self.accounts()?.person_at(&url)
    }

    /// `stateFor`: the host's state of a hosted canvas, when its link has synced and the host has one.
    pub fn host_start(&self, canvas: &str) -> Option<Vec<u8>> {
        let project = self.placement(canvas);
        let url = self.host_of(&project)?.get("url")?.as_str()?.to_string();
        self.host_sync()?.state_for(&url, &sync::canvas_doc(&project, canvas))
    }

    /// project.json's `host`, for a hosted project.
    pub fn host_of(&self, project: &str) -> Option<Map<String, Value>> {
        self.folders.lock().expect("folders").project(project)?.get("host")?.as_object().cloned()
    }

    /// `ProjectInfo`'s `me` and `hosted` for a hosted project: the account there, and the host and team.
    pub fn hosted_info(&self, project: &str) -> Option<(Option<Value>, Value)> {
        let h = self.host_of(project)?;
        let url = h.get("url")?.as_str()?.to_string();
        let me = self
            .accounts()
            .and_then(|a| a.person_at(&url))
            .map(|(id, name)| json!({ "id": id, "name": name }));
        let mut hosted = json!({ "host": url });
        if let Some(t) = h.get("team").and_then(Value::as_str) {
            hosted["team"] = json!(t);
        }
        Some((me, hosted))
    }

    /// `Library.setHost`: where a project syncs (none: local), its folder made when it has none; a link ends a detached copy.
    pub fn set_host(&self, project: &str, url: Option<&str>, name: Option<&str>) -> Result<(), String> {
        let mut f = self.folders.lock().expect("folders");
        let folder = match f.folder_of(project) {
            Some(x) => x.to_string(),
            None => f.project_folder(project, name.unwrap_or(project)).map_err(|e| e.to_string())?,
        };
        f.update_project(&folder, |p| {
            p.shift_remove("host");
            p.shift_remove("detached");
            if let Some(u) = url {
                p.insert("host".into(), json!({ "url": u, "projectId": project }));
            }
        })
        .map_err(|e| e.to_string())
    }

    /// `Library.setHostRole`: this engine's role on the host, and the project's team there.
    pub fn set_host_role(&self, project: &str, role: &str, team: Option<&str>) {
        let mut f = self.folders.lock().expect("folders");
        let Some(folder) = f.folder_of(project).map(str::to_string) else { return };
        let Some(h) = f.project(project).and_then(|p| p.get("host")).and_then(Value::as_object).cloned() else {
            return;
        };
        if h.get("role").and_then(Value::as_str) == Some(role) && team.is_none_or(|t| h.get("team").and_then(Value::as_str) == Some(t)) {
            return;
        }
        let _ = f.update_project(&folder, |p| {
            if let Some(Value::Object(h)) = p.get_mut("host") {
                h.insert("role".into(), json!(role));
                if let Some(t) = team {
                    h.insert("team".into(), json!(t));
                }
            }
        });
        drop(f);
        // A viewer's windows open read-only from now on, an editor's not
        if (h.get("role").and_then(Value::as_str) == Some("viewer")) != (role == "viewer") {
            self.reconnect_project(project);
        }
        self.library_event();
    }

    /// A hosted canvas this library hasn't got: its folder written from the host's state, which becomes its saved state.
    pub fn write_fetched(&self, project: &str, id: &str, state: &[u8]) {
        let doc = new_doc();
        let Ok(u) = yrs::Update::decode_v1(state) else { return };
        if doc.transact_mut().apply_update(u).is_err() {
            return;
        }
        let mut files = folder_doc_from_ydoc(&doc, &super::canvas::format::iso_now_s());
        files.manifest.insert("id".into(), json!(id));
        let made = {
            let mut f = self.folders.lock().expect("folders");
            if f.folder_for(id).is_some() {
                return;
            }
            let name = f
                .project(project)
                .and_then(|p| p.get("name"))
                .and_then(Value::as_str)
                .unwrap_or(project)
                .to_string();
            let made = f.project_folder(project, &name).map_err(|e| e.to_string()).and_then(|pf| f.create(&pf, &files));
            f.scan();
            made
        };
        let entry = match made {
            Ok(e) => e,
            Err(err) => return eprintln!("Lanka: writing the hosted canvas {id} failed: {err}"),
        };
        let _ = self
            .docs
            .store
            .put(&format!("canvas:{id}"), state, Some(&super::canvas::format::fingerprint(&files)));
        self.place(id, project);
        self.index_folder(entry["folder"].as_str().unwrap_or(""));
        self.library_event();
    }

    /// `reconcileHosted`: the canvases made here join the shared list; one moved to another project leaves it. Canvases
    /// listed and not here are the sync's to fetch.
    pub fn reconcile_hosted(&self, doc: &yrs::Doc, project: &str) {
        let (here, elsewhere): (Vec<(String, String, String)>, std::collections::HashSet<String>) = {
            let f = self.folders.lock().expect("folders");
            let here = f
                .canvases_of(project)
                .into_iter()
                .filter_map(|e| {
                    let folder = e["folder"].as_str()?.to_string();
                    Some((
                        e["id"].as_str()?.to_string(),
                        e["title"].as_str()?.to_string(),
                        folder.rsplit('/').next().unwrap_or(&folder).to_string(),
                    ))
                })
                .collect();
            let elsewhere = f.canvas_ids().into_iter().filter(|c| f.project_of(c).is_some_and(|p| p != project)).collect();
            (here, elsewhere)
        };
        let owner = |id: &str| -> String {
            let db = self.db.lock().expect("db");
            db.query_row("SELECT user_id FROM canvas_owner WHERE canvas_id = ?1", [id], |r| r.get::<_, String>(0))
                .ok()
                .filter(|o| super::text::is_safe_id(o))
                .unwrap_or_else(|| "lanka".into())
        };
        let canvases = doc.get_or_insert_map("canvases");
        let mut txn = doc.transact_mut_with(super::canvas::doc::ORIGIN_DISK);
        for (id, title, folder) in &here {
            if canvases.get(&txn, id).is_some() {
                continue;
            }
            let title = super::text::js_trim(title);
            if title.is_empty() || title.encode_utf16().count() > 200 {
                continue;
            }
            let v = json!({ "title": title, "folder": folder, "createdBy": owner(id), "createdAt": super::canvas::format::iso_now_s() });
            canvases.insert(&mut txn, id.as_str(), any_of(&v));
        }
        let listed: Vec<String> = canvases.keys(&txn).map(str::to_string).collect();
        for id in listed {
            if !here.iter().any(|(h, _, _)| *h == id) && elsewhere.contains(&id) {
                canvases.remove(&mut txn, &id);
            }
        }
    }
}

impl Engine {
    /// `Library.detach`: the host took this engine's access away; the project stays here, local and read-only.
    pub fn detach(&self, project: &str, host: &str, reason: &str) {
        {
            let mut f = self.folders.lock().expect("folders");
            let Some(folder) = f.folder_of(project).map(str::to_string) else { return };
            let _ = f.update_project(&folder, |p| {
                p.shift_remove("host");
                p.insert("detached".into(), json!({ "host": host, "at": super::db::iso_now(), "reason": reason }));
            });
        }
        self.reconnect_project(project);
        self.library_event();
    }

    /// Windows on a project's docs connect again, under its new read-only rule (`reconnectProject`).
    pub fn reconnect_project(&self, project: &str) {
        let canvases: Vec<String> = self
            .folders
            .lock()
            .expect("folders")
            .canvases_of(project)
            .iter()
            .filter_map(|c| c["id"].as_str().map(|id| format!("canvas:{id}")))
            .collect();
        for name in std::iter::once(format!("project:{project}")).chain(canvases) {
            if let Some(d) = self.docs.get(&name) {
                d.lock().expect("doc").close_all("Reset Connection");
            }
        }
    }

    /// `resetToHost`: an engine doc forked from its host's is closed and its state set aside (`.bad/`); it opens again
    /// from the host's, its folder in as a diff over it.
    pub fn reset_to_host(&self, local: &str) {
        if let Some(id) = local.strip_prefix("canvas:") {
            let _turn = self.canvas_turns.lock().expect("turns");
            if let Some(d) = self.docs.get(local) {
                if d.lock().expect("doc").is_dirty() {
                    let _ = self.write_out(id);
                }
                d.lock().expect("doc").close_all("Reset Connection");
            }
            self.unload_canvas_now(id);
        } else if let Some(d) = self.docs.get(local) {
            d.lock().expect("doc").close_all("Reset Connection");
            self.docs.unload(local);
        }
        self.docs.store.set_aside(local);
    }

    /// A canvas trashed on the host goes to the trash here too.
    pub fn delete_from_host(&self, id: &str, project: &str, by: Option<&Value>) {
        let Ok((trashed, title)) = self.delete_canvas(id) else { return };
        let (who, name) = by.map_or((String::new(), String::new()), |b| {
            (b["id"].as_str().unwrap_or("").to_string(), b["name"].as_str().unwrap_or("").to_string())
        });
        let _ = self.db.lock().expect("db").execute(
            "INSERT OR REPLACE INTO canvas_trash (canvas_id, folder, title, project_id, deleted_by, deleted_by_name, deleted_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            rusqlite::params![id, trashed, title, project, who, name, super::db::iso_now()],
        );
        self.library_event();
    }
}
