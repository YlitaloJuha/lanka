//! Hosted projects' docs at `/sync`, speaking Hocuspocus's protocol to the engines' providers: every
//! doc is checked against its project's members, viewers and `access:` docs are read-only, states persist in `host.sqlite`'s `ydoc`
//! table, and losing access closes the connections at once.

pub mod access_doc;
pub use lanka_sync::awareness;
pub mod doc;
pub mod names;
pub use lanka_sync::presence;
pub use lanka_sync::protocol;
pub mod socket;

use crate::access::auth::AuthEvents;
use crate::access::store::{AccessChange, AccessEvents, AccessStore};
use crate::base::db::Db;
use crate::base::now_iso;
use access_doc::ProjectAccess;
use doc::{Cmd, DocHandle};
use names::{access_doc_name, parse_doc_name};
use rusqlite::{OptionalExtension, params};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::{mpsc, oneshot, watch};

/// Why a doc was refused (core `SYNC_REFUSED`): sign in again, or no access.
pub const REFUSED_SIGN_IN: &str = "unauthorized";
pub const REFUSED_NO_ACCESS: &str = "forbidden";
/// Why a connection closed (core `SYNC_CLOSED`).
pub const CLOSED_REMOVED: &str = "Removed from the project";
pub const CLOSED_ROLE: &str = "Your role changed";
pub const CLOSED_SIGNED_OUT: &str = "Signed out";
pub const CLOSED_DELETED: &str = "Project deleted";

/// Who is on a connection, and the project of its doc.
#[derive(Debug, Clone)]
pub struct SyncContext {
    pub user_id: String,
    pub user_name: String,
    pub session: String,
    pub project_id: String,
}

/// What a doc sends a socket.
pub enum Out {
    Frame(Vec<u8>),
    /// The host closed this doc's connection: frames for the address start over (a new sign-in).
    Closed {
        address: String,
        conn: u64,
    },
}

pub type OutTx = mpsc::UnboundedSender<Out>;

/// Which connections to close.
#[derive(Debug, Clone)]
pub enum Match {
    ProjectUser {
        project: String,
        user: String,
    },
    /// Theirs in the project whose read-only no longer fits the new role.
    RoleMismatch {
        project: String,
        user: String,
        viewer: bool,
    },
    Project(String),
    User(String),
    Session(String),
    Conn(u64),
}

impl Match {
    pub fn matches(&self, id: u64, ctx: &SyncContext, read_only: bool, doc: &str) -> bool {
        match self {
            Match::ProjectUser { project, user } => &ctx.project_id == project && &ctx.user_id == user,
            Match::RoleMismatch { project, user, viewer } => {
                &ctx.project_id == project && &ctx.user_id == user && read_only != (*viewer || doc.starts_with("access:"))
            }
            Match::Project(p) => &ctx.project_id == p,
            Match::User(u) => &ctx.user_id == u,
            Match::Session(s) => &ctx.session == s,
            Match::Conn(c) => *c == id,
        }
    }
}

/// Each doc's merged Yjs state, by name, with the project it belongs to.
#[derive(Clone)]
pub struct DocStore {
    db: Db,
}

impl DocStore {
    pub fn get(&self, name: &str) -> Option<Vec<u8>> {
        self.db
            .lock()
            .query_row("SELECT state FROM ydoc WHERE name = ?", [name], |r| r.get(0))
            .optional()
            .ok()
            .flatten()
    }

    pub fn put(&self, name: &str, project: &str, state: &[u8]) -> rusqlite::Result<()> {
        self.db.lock().execute(
            "INSERT INTO ydoc (name, project_id, state, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (name) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at",
            params![name, project, state, now_iso()],
        )?;
        Ok(())
    }

    pub fn project_of(&self, name: &str) -> Option<String> {
        self.db
            .lock()
            .query_row("SELECT project_id FROM ydoc WHERE name = ?", [name], |r| r.get(0))
            .optional()
            .ok()
            .flatten()
    }

    pub fn names(&self, project: &str) -> Vec<String> {
        let c = self.db.lock();
        let Ok(mut q) = c.prepare("SELECT name FROM ydoc WHERE project_id = ? ORDER BY name") else {
            return vec![];
        };
        q.query_map([project], |r| r.get(0)).map(|rows| rows.flatten().collect()).unwrap_or_default()
    }

    pub fn drop_project(&self, project: &str) -> rusqlite::Result<()> {
        self.db.lock().execute("DELETE FROM ydoc WHERE project_id = ?", [project])?;
        Ok(())
    }

    pub fn count(&self) -> i64 {
        self.db.lock().query_row("SELECT COUNT(*) FROM ydoc", [], |r| r.get(0)).unwrap_or(0)
    }
}

/// What the doc tasks share.
pub struct Core {
    pub docs: DocStore,
    pub access: AccessStore,
    pub debounce: Duration,
    pub closed: AtomicBool,
    pub registry: Mutex<HashMap<String, DocHandle>>,
    pub connections: AtomicUsize,
    pub loaded: AtomicUsize,
}

impl Core {
    /// A doc's handle, loading it if it isn't; the caller releases it when its command is answered.
    pub fn hold(self: &Arc<Self>, name: &str) -> DocHandle {
        let mut registry = self.registry.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(h) = registry.get(name) {
            h.users.fetch_add(1, Ordering::SeqCst);
            return h.clone();
        }
        let h = doc::spawn(self.clone(), name.to_string());
        registry.insert(name.to_string(), h.clone());
        h
    }

    fn loaded(&self) -> Vec<(String, DocHandle)> {
        self.registry
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .iter()
            .map(|(n, h)| (n.clone(), h.clone()))
            .collect()
    }

    pub fn store(&self, name: &str, project: &str, state: &[u8]) {
        if self.closed.load(Ordering::SeqCst) {
            return;
        }
        // A purged project's docs never come back from memory
        if !matches!(self.access.project(project, true), Ok(Some(_))) {
            return;
        }
        if let Err(e) = self.docs.put(name, project, state) {
            eprintln!("Lanka host: couldn't store {name}: {e}. It stays in memory.");
        }
    }

    /// The database's view of a project for its access doc.
    pub fn project_access(&self, project_id: &str) -> Option<ProjectAccess> {
        let project = self.access.project(project_id, false).ok()??;
        let members = self.access.members(project_id).ok()?;
        Some(ProjectAccess {
            name: project.name,
            team_id: project.team.as_ref().map(|t| t.id.clone()),
            team: project.team.map(|t| t.name),
            members,
        })
    }

    pub fn close_where(&self, which: Match, reason: &str) {
        for (_, h) in self.loaded() {
            h.send(Cmd::Close {
                which: which.clone(),
                reason: reason.to_string(),
            });
        }
    }
}

#[derive(Clone)]
pub struct SyncService {
    pub core: Arc<Core>,
    refresh: mpsc::UnboundedSender<(String, Option<oneshot::Sender<()>>)>,
    pub shutdown: watch::Sender<bool>,
}

impl SyncService {
    pub fn new(db: Db, access: AccessStore, debounce: Duration) -> Self {
        let core = Arc::new(Core {
            docs: DocStore { db },
            access,
            debounce,
            closed: AtomicBool::new(false),
            registry: Mutex::new(HashMap::new()),
            connections: AtomicUsize::new(0),
            loaded: AtomicUsize::new(0),
        });
        let (refresh, mut rx) = mpsc::unbounded_channel::<(String, Option<oneshot::Sender<()>>)>();
        let worker = Arc::downgrade(&core);
        // Access docs are written one after another
        tokio::spawn(async move {
            while let Some((project, done)) = rx.recv().await {
                if !project.is_empty()
                    && let Some(worker) = worker.upgrade()
                    && !worker.closed.load(Ordering::SeqCst)
                    && let Some(access) = worker.project_access(&project)
                {
                    let h = worker.hold(&access_doc_name(&project));
                    let (tx, wait) = oneshot::channel();
                    h.send(Cmd::WriteAccess { access, done: tx });
                    let _ = wait.await;
                    h.release();
                }
                if let Some(done) = done {
                    let _ = done.send(());
                }
            }
        });
        let (shutdown, _) = watch::channel(false);
        Self { core, refresh, shutdown }
    }

    pub fn docs(&self) -> &DocStore {
        &self.core.docs
    }

    /// Rewrites a project's access doc from the database, live or stored.
    pub fn refresh_access(&self, project_id: &str) {
        let _ = self.refresh.send((project_id.to_string(), None));
    }

    /// Waits for access docs being written.
    pub async fn settled(&self) {
        let (tx, rx) = oneshot::channel();
        if self.refresh.send((String::new(), Some(tx))).is_ok() {
            let _ = rx.await;
        }
    }

    /// After a deleted project was purged: its loaded docs go from memory and its stored ones from the database.
    pub async fn drop_project(&self, project_id: &str) {
        self.core.close_where(Match::Project(project_id.into()), CLOSED_DELETED);
        for (name, h) in self.core.loaded() {
            if parse_doc_name(&name).is_some_and(|d| d.project_id == project_id) {
                let (tx, rx) = oneshot::channel();
                h.send(Cmd::Drop { done: tx });
                let _ = rx.await;
            }
        }
        if let Err(e) = self.core.docs.drop_project(project_id) {
            eprintln!("Lanka host: couldn't drop the docs of {project_id}: {e}");
        }
    }

    /// Stores every loaded doc now (before a backup), without waiting for the debounce.
    pub async fn store_all(&self) {
        self.settled().await;
        for (_, h) in self.core.loaded() {
            let (tx, rx) = oneshot::channel();
            h.send(Cmd::Store { done: tx });
            let _ = rx.await;
        }
    }

    /// Open doc connections, and loaded docs.
    pub fn counts(&self) -> (usize, usize) {
        (self.core.connections.load(Ordering::SeqCst), self.core.loaded.load(Ordering::SeqCst))
    }

    pub fn disconnect_user(&self, user_id: &str) {
        self.core.close_where(Match::User(user_id.into()), CLOSED_SIGNED_OUT);
    }

    pub fn close_session(&self, session: &str) {
        self.core.close_where(Match::Session(session.into()), CLOSED_SIGNED_OUT);
    }

    /// Before the host stops: every connection closes and every doc is stored.
    pub async fn close(&self) {
        let _ = self.shutdown.send(true);
        self.settled().await;
        for (_, h) in self.core.loaded() {
            let (tx, rx) = oneshot::channel();
            h.send(Cmd::Shutdown { done: tx });
            let _ = rx.await;
        }
        // Anything after this would write to a closed database
        self.core.closed.store(true, Ordering::SeqCst);
    }
}

impl AccessEvents for SyncService {
    /// A membership changed: connections that lost access, or whose read-only no longer fits, close now; the access doc follows.
    fn changed(&self, c: AccessChange) {
        match &c.role {
            None => self.core.close_where(
                Match::ProjectUser {
                    project: c.project_id.clone(),
                    user: c.user_id.clone(),
                },
                CLOSED_REMOVED,
            ),
            Some(role) => self.core.close_where(
                Match::RoleMismatch {
                    project: c.project_id.clone(),
                    user: c.user_id.clone(),
                    viewer: role == "viewer",
                },
                CLOSED_ROLE,
            ),
        }
        self.refresh_access(&c.project_id);
    }

    /// A project was renamed, deleted or restored: a deleted one's connections close; the access doc follows the rest.
    fn project(&self, project_id: &str) {
        if matches!(self.core.access.project(project_id, false), Ok(Some(_))) {
            self.refresh_access(project_id);
        } else {
            self.core.close_where(Match::Project(project_id.into()), CLOSED_DELETED);
        }
    }
}

impl AuthEvents for SyncService {
    fn sessions_ended(&self, user_id: &str) {
        self.disconnect_user(user_id);
    }

    fn signed_out(&self, _user_id: &str, session: &str) {
        self.close_session(session);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn idle_access_worker_releases_the_database_before_restore() {
        let db = crate::base::db::memory();
        let sync = SyncService::new(db.clone(), AccessStore::new(db.clone()), Duration::from_millis(20));
        sync.close().await;
        drop(sync);
        assert_eq!(db.holders(), 1, "restore can start before the worker runs again");
    }
}
