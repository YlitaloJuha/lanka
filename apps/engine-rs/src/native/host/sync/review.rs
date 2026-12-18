//! Reconnect decisions are local to this computer and survive a role change or restart.
use super::*;
use crate::native::db::{get_setting, set_setting};

use crate::native::{
    body,
    canvas::{doc, format::FolderDoc},
    ydocs::YdocStore,
};
use axum::{
    Router,
    body::Body,
    extract::{Query, Request, State},
    http::Response,
    routing::{get, post},
};
use sha2::{Digest, Sha256};
use std::time::Instant;
use tokio::sync::oneshot;

fn guard(project: &str, name: &str) -> String {
    format!("sync-review:{project}:{name}")
}

impl Engine {
    pub fn require_rejoin_review(&self, project: &str) -> Result<(), String> {
        let _turn = crate::native::canvas::trash::FOLLOW.lock().unwrap_or_else(|p| p.into_inner());
        let mut names: Vec<_> = self
            .folders
            .lock()
            .expect("folders")
            .canvases_of(project)
            .into_iter()
            .filter_map(|c| Some(format!("canvas:{}", c["id"].as_str()?)))
            .collect();
        names.push(format!("project:{project}"));
        let db = self.db.lock().expect("db");
        {
            let mut rows = db
                .prepare("SELECT canvas_id FROM canvas_trash WHERE project_id = ?1")
                .map_err(|e| e.to_string())?;
            for id in rows.query_map([project], |r| r.get::<_, String>(0)).map_err(|e| e.to_string())? {
                names.push(format!("canvas:{}", id.map_err(|e| e.to_string())?));
            }
        }
        for name in names {
            set_setting(&db, &guard(project, &name), "rejoin").map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    pub(crate) fn forget_sync_copy(&self, project: &str, name: &str) {
        if !crate::native::text::is_safe_id(project) {
            return;
        }
        self.bases(project).forget(name);
        let _ = self.db.lock().expect("db").execute(
            "DELETE FROM app_setting WHERE key IN (?1, ?2)",
            [guard(project, name), format!("sync-epoch:{name}")],
        );
    }
}

type Reply = oneshot::Sender<bool>;
pub(super) struct Sending {
    reply: Option<Reply>,
    at: Instant,
}

impl Engine {
    pub fn cache_epoch(&self, name: &str) -> Option<String> {
        get_setting(&self.db.lock().expect("db"), &format!("sync-epoch:{name}"))
    }

    fn bases(&self, project: &str) -> YdocStore {
        YdocStore::new(&self.config.data.join("sync-base").join(project))
    }

    pub(in crate::native::host) fn remember_base(&self, project: &str, name: &str, bytes: &[u8]) {
        if let Err(err) = self.bases(project).put(name, bytes, None) {
            eprintln!("Lanka: could not save shared version of {name}: {err}");
        }
    }

    fn marker(&self, link: &Link, reason: Option<&str>) -> Result<(), String> {
        let Some(local) = link.local.as_deref() else { return Ok(()) };
        let key = guard(&link.project, local);
        let db = self.db.lock().expect("db");
        match reason {
            Some(reason) => set_setting(&db, &key, reason),
            None => db.execute("DELETE FROM app_setting WHERE key=?1", [key]).map(|_| ()),
        }
        .map_err(|e| e.to_string())
    }
}

fn state(doc: &Doc) -> Vec<u8> {
    doc.transact().encode_state_as_update_v1(&StateVector::default())
}

fn copy(bytes: &[u8]) -> Option<Doc> {
    let d = doc::new_doc();
    d.transact_mut().apply_update(Update::decode_v1(bytes).ok()?).ok()?;
    Some(d)
}

fn merged(local: &Doc, team: &Doc) -> Option<Doc> {
    let d = copy(&state(team))?;
    let diff = local.transact().encode_state_as_update_v1(&d.transact().state_vector());
    d.transact_mut().apply_update(Update::decode_v1(&diff).ok()?).ok()?;
    Some(d)
}

fn summary(f: &FolderDoc) -> String {
    let mut notes = Vec::new();
    for b in crate::native::canvas::format::blocks(&f.manifest) {
        let Some(id) = b["id"].as_str() else { continue };
        let title = b
            .get("text")
            .and_then(|v| v["title"].as_str())
            .or_else(|| b.get("file")?["fileName"].as_str())
            .unwrap_or("");
        let text = f.bodies.get(id).map_or("", String::as_str);
        let mut lines = vec![title, text];
        for k in ["state", "owner", "due", "priority"] {
            if let Some(v) = b.get(k).and_then(Value::as_str) {
                lines.push(v)
            }
        }
        let note = lines.into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join("\n");
        if !note.is_empty() {
            notes.push(note)
        }
    }
    if notes.is_empty() { "Empty canvas".into() } else { notes.join("\n\n") }
}

fn describe(d: &Doc, canvas: bool) -> String {
    if canvas {
        return summary(&compare::folder(d));
    }
    let mut lines = vec![crate::native::projectdoc::read_meta(d).name];
    for entry in crate::native::projectdoc::read_canvases(d).values() {
        if let Some(title) = entry.get("title").and_then(Value::as_str) {
            lines.push(format!("{}{}", title, if entry.contains_key("trashedAt") { " (deleted)" } else { "" }));
        }
    }
    for t in comments_doc::threads_of(d, None) {
        for c in t.comments {
            lines.push(c.text)
        }
    }
    lines.join("\n")
}

struct Plan {
    candidate: Doc,
    folder: FolderDoc,
    items: Vec<compare::Item>,
}

impl Plan {
    fn new(e: &Engine, l: &Link, live: &LiveDoc) -> Option<Self> {
        let candidate = merged(&live.doc, &l.remote)?;
        let mut folder = FolderDoc::default();
        let mut items = Vec::new();
        if live.name.starts_with("canvas:")
            && l.has_content()
            && candidate.transact().snapshot() != live.doc.transact().snapshot()
            && candidate.transact().snapshot() != l.remote.transact().snapshot()
        {
            let base = e.bases(&l.project).get(&live.name).and_then(|(_, b)| copy(&b)).map(|d| compare::folder(&d));
            folder = compare::folder(&candidate);
            items = compare::compare(base.as_ref(), &compare::folder(&live.doc), &compare::folder(&l.remote), &mut folder);
        }
        Some(Self { candidate, folder, items })
    }

    fn prepare(&self, s: &HostSync, conn: &Conn, l: &Link, live: &LiveDoc) {
        if !live.name.starts_with("canvas:") {
            return;
        }
        if !self.folder.manifest.is_empty() {
            doc::apply_folder_doc(&self.candidate, &self.folder, doc::ORIGIN_SERVER);
        }
        if let Some(who) = s.accounts.person_at(&conn.host) {
            let theirs = l.remote.transact().state_vector();
            let own = live.doc.client_id();
            let windows: Vec<u64> = live
                .doc
                .transact()
                .state_vector()
                .iter()
                .filter(|(id, clock)| **id != own && theirs.get(id) < **clock)
                .map(|(id, _)| id.get())
                .collect();
            stamp_writer(&self.candidate, &windows, &who);
        }
    }
}

impl Link {
    pub(super) fn paused(&self) -> bool {
        self.review.is_some() || self.sending.is_some()
    }

    pub(super) fn checkpoint(&self, e: &Engine) {
        if let Some(local) = self.local.as_deref()
            && self.synced
            && !self.paused()
            && self.unsynced == 0
            && self.bridge.is_some()
            && self.has_content()
            && local.starts_with("canvas:")
        {
            e.remember_base(&self.project, local, &state(&self.remote));
        }
    }

    fn propose(&mut self, conn: &Conn, name: &str, plan: &Plan, reply: Option<Reply>) -> bool {
        if !self.authed || !self.writable || self.sending.is_some() {
            return false;
        }
        let team = self.remote.transact();
        let update = plan.candidate.transact().encode_state_as_update_v1(&team.state_vector());
        // The host checks both additions and deletions just before committing this decision.
        let frame = Encoder::to(name)
            .var_uint(kind::SYNC)
            .var_uint(step::TWO)
            .var_bytes(&update)
            .var_bytes(&team.snapshot().encode_v1())
            .done();
        if !conn.send(frame) {
            return false;
        }
        self.sending = Some(Sending { reply, at: Instant::now() });
        true
    }

    pub(super) fn acknowledged(&mut self, accepted: bool, s: &HostSync) {
        if let Some(pending) = self.sending.take() {
            if accepted || self.review.is_none() {
                if let Some(b) = self.bridge.take() {
                    b.doc.lock().expect("doc").leave(b.conn);
                    // The host broadcasts the committed update before acknowledging it.
                    // Incorporate it now, including the writer stamp. Keystrokes made
                    // while waiting are then local additions to that common version.
                    if accepted {
                        let vector = b.doc.lock().expect("doc").doc.transact().state_vector();
                        let accepted = self.remote.transact().encode_state_as_update_v1(&vector);
                        to_local(&b.doc, &accepted);
                        if let Some(local) = self.local.as_deref().filter(|n| n.starts_with("canvas:"))
                            && let Some(e) = s.engine()
                        {
                            e.remember_base(&self.project, local, &state(&self.remote));
                        }
                    }
                }
                self.review = None;
            }
            if let Some(reply) = pending.reply {
                let _ = reply.send(accepted);
                s.review_changed();
            }
        } else {
            self.unsynced = self.unsynced.saturating_sub(1);
            if !accepted
                && self.writable
                && let Some(e) = s.engine()
            {
                if let Err(err) = e.marker(self, Some("access")) {
                    eprintln!("Lanka: cannot store rejected write guard: {err}");
                }
                // A live mirror already contains the refused write. Never checkpoint
                // it as the shared version. Reopen with a fresh host copy.
                self.synced = false;
                self.writable = false;
                s.review_changed();
            }
        }
    }

    pub(super) fn timed_out(&self) -> bool {
        self.sending.as_ref().is_some_and(|p| p.at.elapsed() > Duration::from_secs(30))
    }

    /// The local and remote documents stay separate until the host accepts a single checked update.
    pub(super) fn reconcile(&mut self, s: &HostSync, e: &Engine, conn: &Conn, name: &str, live: &mut LiveDoc) -> bool {
        let Some(plan) = Plan::new(e, self, live) else { return false };
        let local_only = plan.candidate.transact().snapshot() != self.remote.transact().snapshot();
        let mark = get_setting(&e.db.lock().expect("db"), &guard(&self.project, &live.name));
        let access = if !self.writable {
            Some("access")
        } else {
            mark.as_deref().filter(|m| matches!(*m, "access" | "rejoin"))
        };
        if local_only
            && let Some(reason) = access
            && (!plan.items.is_empty()
                || !live.name.starts_with("canvas:")
                || !compare::same(&compare::folder(&plan.candidate), &compare::folder(&self.remote)))
        {
            if let Err(err) = e.marker(self, Some(reason)) {
                eprintln!("Lanka: cannot store review guard: {err}");
            }
            self.review = Some(if reason == "rejoin" { "rejoin" } else { "access" });
            s.review_changed();
            return true;
        }
        if local_only && self.writable {
            if !plan.items.is_empty() {
                self.review = Some("overlap");
                s.review_changed();
                return true;
            }
            plan.prepare(s, conn, self, live);
            return self.propose(conn, name, &plan, None);
        }
        let theirs = self.remote.transact().encode_state_as_update_v1(&live.doc.transact().state_vector());
        let Ok(update) = Update::decode_v1(&theirs) else { return false };
        let clients: Vec<_> = update.state_vector().iter().map(|(id, _)| id.get()).collect();
        if live.doc.transact_mut_with(FROM_HOST).apply_update(update).is_err() {
            return false;
        }
        if live.changed()
            && let Some(id) = live.name.strip_prefix("canvas:")
            && let Some((uid, who)) = writer_of(&live.doc, &clients)
        {
            e.edited_by(id, Some(&uid), &who);
        }
        if mark.is_some() {
            let _ = e.marker(self, None);
        }
        true
    }
}

fn revision(l: &Link, live: &LiveDoc) -> String {
    let mut sha = Sha256::new();
    sha.update(l.review.unwrap_or_default());
    sha.update([l.writable as u8]);
    if l.review == Some("overlap") {
        // The current merge plan is recomputed before publishing and the host
        // still checks its complete snapshot, including the deletion set.
        sha.update(compare::fingerprint(compare::folder(&live.doc)));
        sha.update(compare::fingerprint(compare::folder(&l.remote)));
    } else {
        sha.update(live.state());
        sha.update(state(&l.remote));
    }
    format!("{:x}", sha.finalize())
}

fn stale() -> (u16, &'static str) {
    (409, "This comparison changed. Refresh it before deciding.")
}
type Resolution = Result<Option<oneshot::Receiver<bool>>, (u16, &'static str)>;

impl HostSync {
    pub fn checkpoint(&self, e: &Engine) {
        for c in self.hosts.lock().expect("hosts").clone().values() {
            for l in c.links.lock().expect("links").values() {
                l.checkpoint(e);
            }
        }
    }

    pub(super) fn review_changed(&self) {
        self.reviews_dirty.store(true, Ordering::Release);
    }

    pub(super) fn notify_reviews(&self) {
        if !self.reviews_dirty.swap(false, Ordering::AcqRel) {
            return;
        }
        let Some(e) = self.engine() else { return };
        let payload = json!({"t":"event","event":"sync-conflicts","data":{}}).to_string();
        for d in e.docs.all() {
            let live = d.lock().expect("doc");
            if live.name.starts_with("me:") {
                live.broadcast_stateless(&payload);
            }
        }
    }

    fn conflicts(&self, e: &Engine) -> Vec<Value> {
        let mut out = Vec::new();
        for c in self.hosts.lock().expect("hosts").clone().values() {
            for (name, l) in c.links.lock().expect("links").iter() {
                let (Some(reason), Some(b)) = (l.review, &l.bridge) else { continue };
                let project = e
                    .folders
                    .lock()
                    .expect("folders")
                    .project(&l.project)
                    .and_then(|p| p.get("name")?.as_str().map(str::to_string))
                    .unwrap_or_else(|| l.project.clone());
                let live = b.doc.lock().expect("doc");
                let canvas = live.name.strip_prefix("canvas:");
                let title = canvas
                    .and_then(|_| compare::folder(&live.doc).manifest.get("title")?.as_str().map(str::to_string))
                    .unwrap_or_else(|| project.clone());
                let mut items = Vec::new();
                if reason == "overlap"
                    && let Some(plan) = Plan::new(e, l, &live)
                {
                    items = plan.items.iter().enumerate().map(|(i, item)| item.view(i)).collect();
                }
                if items.is_empty() {
                    items.push(json!({"id":"document","field":if canvas.is_some(){"Canvas"}else{"Project changes"},
                        "label":title,"base":null,"editable":false,"mine":describe(&live.doc,canvas.is_some()),"theirs":describe(&l.remote,canvas.is_some())}));
                }
                out.push(
                    json!({"id":name,"projectId":l.project,"project":project,"canvasId":canvas,"title":title,"reason":reason,
                    "writable":l.authed && l.writable && !e.project_read_only(&l.project),"revision":revision(l,&live),"items":items}),
                );
            }
        }
        out.sort_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
        out
    }

    fn resolve(&self, e: &Engine, req: &Value) -> Resolution {
        let name = req["id"].as_str().ok_or_else(stale)?;
        let choices = req["choices"].as_array().ok_or((400, "Choose a version."))?;
        let _turn = e.canvas_turns.lock().expect("turns");
        for c in self.hosts.lock().expect("hosts").clone().values() {
            let mut links = c.links.lock().expect("links");
            let Some(l) = links.get_mut(name) else { continue };
            let Some(reason) = l.review else { return Err(stale()) };
            if !l.authed || !l.synced || l.sending.is_some() {
                return Err(stale());
            }
            let b = l.bridge.as_ref().ok_or_else(stale)?;
            let mut live = b.doc.lock().expect("doc");
            if req["revision"] != revision(l, &live) {
                return Err(stale());
            }
            let mut plan = Plan::new(e, l, &live).ok_or_else(stale)?;
            let whole = reason != "overlap" || plan.items.is_empty();
            if whole && (choices.len() != 1 || choices[0]["id"] != "document") {
                return Err(stale());
            }
            if whole && choices[0]["choice"] == "theirs" {
                let epoch = crate::native::text::new_id();
                set_setting(&e.db.lock().expect("db"), &format!("sync-epoch:{}", live.name), &epoch).map_err(|_| (500, "Could not reset the local cache."))?;
                let local = live.name.clone();
                live.replace_after_review(&state(&l.remote)).map_err(|m| (500, m))?;
                if !local.starts_with("canvas:") {
                    e.docs.save(&mut live);
                }
                drop(live);
                l.review = None;
                l.bridge = None;
                drop(links);
                if let Some(id) = local.strip_prefix("canvas:") {
                    e.write_out(id).map_err(|_| (500, "Could not save the team copy."))?;
                }
                self.review_changed();
                return Ok(None);
            }
            if !l.writable || e.project_read_only(&l.project) {
                return Err((403, "You need edit access to share changes."));
            }
            if whole {
                if choices[0]["choice"] != "mine" {
                    return Err((400, "Choose whether to share your edits."));
                }
                if !plan.items.is_empty() {
                    drop(live);
                    l.review = Some("overlap");
                    self.review_changed();
                    return Ok(None);
                }
            } else {
                if choices.len() != plan.items.len() {
                    return Err(stale());
                }
                for (i, item) in plan.items.iter().enumerate() {
                    let id = i.to_string();
                    let choice = choices.iter().find(|c| c["id"] == id).ok_or_else(stale)?;
                    item.apply(&mut plan.folder, choice).map_err(|m| (400, m))?;
                }
            }
            plan.prepare(self, c, l, &live);
            drop(live);
            let (tx, rx) = super::super::review_reply(self.engine(), &l.project, name, plan.items.iter().find_map(|i| i.title_change(&plan.folder)));
            if !l.propose(c, name, &plan, Some(tx)) {
                return Err(stale());
            }
            return Ok(Some(rx));
        }
        Err(stale())
    }
}

async fn list(State(e): State<Arc<Engine>>) -> Response<Body> {
    let out = tokio::task::spawn_blocking(move || e.host_sync().map(|s| s.conflicts(&e)).unwrap_or_default()).await;
    match out {
        Ok(conflicts) => body::reply(200, &json!({"conflicts":conflicts})),
        _ => body::reply(500, &json!({"error":"Could not read the comparisons."})),
    }
}

async fn epoch(State(e): State<Arc<Engine>>, Query(query): Query<HashMap<String, String>>) -> Response<Body> {
    let name = query.get("name").map(String::as_str).unwrap_or_default();
    body::reply(200, &json!({"cacheEpoch":e.cache_epoch(name)}))
}

async fn resolve(State(e): State<Arc<Engine>>, req: Request) -> Response<Body> {
    let (parts, b) = req.into_parts();
    let v = match body::parse(&parts.headers, b).await {
        Ok(v) => v,
        Err(err) => return err.reply(),
    };
    let result = tokio::task::spawn_blocking(move || e.host_sync().ok_or_else(stale)?.resolve(&e, &v)).await;
    let err = match result {
        Ok(Ok(None)) => None,
        Ok(Ok(Some(rx))) => match tokio::time::timeout(Duration::from_secs(15), rx).await {
            Ok(Ok(true)) => None,
            _ => Some(stale()),
        },
        Ok(Err(err)) => Some(err),
        Err(_) => Some((500, "Could not resolve this conflict.")),
    };
    match err {
        None => body::reply(200, &json!({"ok":true})),
        Some((status, error)) => body::reply(status, &json!({"error":error})),
    }
}

pub(in crate::native::host) fn router() -> Router<Arc<Engine>> {
    Router::new()
        .route("/api/sync/conflicts", get(list))
        .route("/api/sync/conflicts/resolve", post(resolve))
        .route("/api/sync/epoch", get(epoch))
}
