//! One loaded doc: a task that owns its yrs `Doc`, its awareness and the connections that opened it, and answers their frames as
//! Hocuspocus's `Document`, `Connection` and `MessageReceiver` do. It stores the doc a debounce after the last change (at most five
//! debounces after the first), and at once when its last connection leaves, then unloads.

use super::awareness::{self, Awareness};
use super::presence::{guard, presence_user};
use super::protocol::{self, Decoder, kind, step};
use super::{Core, Match, Out, OutTx, SyncContext};
use crate::sync::access_doc::{ProjectAccess, write_access};
use crate::sync::names::{DocKind, parse_doc_name};
use lanka_sync::locks::{Locks, Send as LockSend, Who};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::{mpsc, oneshot};
use yrs::updates::decoder::Decode;
use yrs::updates::encoder::Encode;
use yrs::{Doc, ReadTxn, StateVector, Transact, Update};

pub enum Cmd {
    Join {
        conn: u64,
        address: String,
        ctx: SyncContext,
        read_only: bool,
        out: OutTx,
        done: oneshot::Sender<()>,
    },
    Message {
        conn: u64,
        frame: Vec<u8>,
    },
    /// The socket closed.
    Leave {
        conn: u64,
    },
    Close {
        which: Match,
        reason: String,
    },
    WriteAccess {
        access: ProjectAccess,
        done: oneshot::Sender<()>,
    },
    Store {
        done: oneshot::Sender<()>,
    },
    /// Its project was purged: go without storing.
    Drop {
        done: oneshot::Sender<()>,
    },
    /// The host stops: every connection closes, the doc is stored.
    Shutdown {
        done: oneshot::Sender<()>,
    },
    /// A user let go: unload if nobody holds it.
    Released,
}

/// A loaded doc's address. `users` counts those about to use it (a join, a direct write), so it doesn't unload under them.
#[derive(Clone)]
pub struct DocHandle {
    pub tx: mpsc::UnboundedSender<Cmd>,
    pub users: Arc<AtomicUsize>,
}

impl DocHandle {
    pub fn send(&self, cmd: Cmd) {
        let _ = self.tx.send(cmd);
    }

    pub fn release(&self) {
        if self.users.fetch_sub(1, Ordering::SeqCst) == 1 {
            self.send(Cmd::Released);
        }
    }
}

struct Conn {
    address: String,
    ctx: SyncContext,
    read_only: bool,
    out: OutTx,
    /// The awareness clients this connection speaks for.
    clients: HashSet<u64>,
}

pub const RESET: &str = "Reset Connection";

struct DocTask {
    name: String,
    project_id: Option<String>,
    doc: Doc,
    updates: Arc<Mutex<Vec<Vec<u8>>>>,
    awareness: Awareness,
    locks: Locks,
    conns: HashMap<u64, Conn>,
    pending_since: Option<Instant>,
    last_change: Instant,
    core: Arc<Core>,
    handle_users: Arc<AtomicUsize>,
}

/// Loads a doc and starts its task.
pub fn spawn(core: Arc<Core>, name: String) -> DocHandle {
    let (tx, rx) = mpsc::unbounded_channel();
    let users = Arc::new(AtomicUsize::new(1));
    let doc = Doc::new();
    let updates: Arc<Mutex<Vec<Vec<u8>>>> = Arc::default();
    let sink = updates.clone();
    let _ = doc.observe_update_v1("host", move |_: &yrs::TransactionMut, e: &yrs::UpdateEvent| {
        sink.lock().unwrap_or_else(|e| e.into_inner()).push(e.update.clone());
    });
    let task = DocTask {
        project_id: parse_doc_name(&name).filter(|d| d.kind != DocKind::Me).map(|d| d.project_id),
        name,
        doc,
        updates,
        awareness: Awareness::default(),
        locks: Locks::new(crate::base::now_iso),
        conns: HashMap::new(),
        pending_since: None,
        last_change: Instant::now(),
        core: core.clone(),
        handle_users: users.clone(),
    };
    core.loaded.fetch_add(1, Ordering::SeqCst);
    tokio::spawn(task.run(rx));
    DocHandle { tx, users }
}

impl DocTask {
    async fn run(mut self, mut rx: mpsc::UnboundedReceiver<Cmd>) {
        self.load();
        let mut tick = tokio::time::interval(Duration::from_secs(3));
        tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            let store_at = self.store_deadline();
            tokio::select! {
                cmd = rx.recv() => {
                    let Some(cmd) = cmd else { break };
                    if self.handle(cmd) {
                        break;
                    }
                }
                _ = sleep_until(store_at) => {
                    self.store();
                }
                _ = tick.tick() => {
                    self.expire_awareness();
                    for (_, sends) in self.locks.tick(|_| true) {
                        self.lock_events(sends);
                    }
                }
            }
            if self.conns.is_empty() && self.handle_users.load(Ordering::SeqCst) == 0 && self.try_unload() {
                break;
            }
        }
        self.core.loaded.fetch_sub(1, Ordering::SeqCst);
    }

    fn load(&mut self) {
        let state = self.core.docs.get(&self.name);
        if let Some(state) = state
            && let Ok(update) = Update::decode_v1(&state)
            && let Err(e) = self.doc.transact_mut().apply_update(update)
        {
            eprintln!("Lanka host: the stored state of {} didn't apply: {e}", self.name);
        }
        self.updates.lock().unwrap_or_else(|e| e.into_inner()).clear();
        // The database is the truth for members: an access doc catches up as it loads
        if let Some(p) = self.project_id.clone()
            && self.name.starts_with("access:")
            && let Some(access) = self.core.project_access(&p)
            && write_access(&self.doc, &access)
        {
            self.updates.lock().unwrap_or_else(|e| e.into_inner()).clear();
            self.store();
        }
    }

    /// Handles one command; true when the task should end.
    fn handle(&mut self, cmd: Cmd) -> bool {
        match cmd {
            Cmd::Join {
                conn,
                address,
                ctx,
                read_only,
                out,
                done,
            } => {
                let c = Conn {
                    address,
                    ctx,
                    read_only,
                    out,
                    clients: HashSet::new(),
                };
                if self.awareness.has_states() {
                    let update = self.awareness.update_for(&self.awareness.clients());
                    let _ = c.out.send(Out::Frame(protocol::awareness(&c.address, &update)));
                }
                if self.name.starts_with("canvas:") {
                    let welcome = json!({ "t": "lock-server", "prefix": format!("{conn}:"), "locks": self.locks.list(&self.name) });
                    Self::stateless(&c, &welcome.to_string());
                }
                self.conns.insert(conn, c);
                self.core.connections.fetch_add(1, Ordering::SeqCst);
                let _ = done.send(());
            }
            Cmd::Message { conn, frame } => self.message(conn, &frame),
            Cmd::Leave { conn } => self.remove(conn, None),
            Cmd::Close { which, reason } => {
                let ids: Vec<u64> = self
                    .conns
                    .iter()
                    .filter(|(id, c)| which.matches(**id, &c.ctx, c.read_only, &self.name))
                    .map(|(id, _)| *id)
                    .collect();
                for id in ids {
                    self.remove(id, Some(&reason));
                }
            }
            Cmd::WriteAccess { access, done } => {
                if write_access(&self.doc, &access) {
                    self.changed(None);
                    self.store();
                }
                let _ = done.send(());
            }
            Cmd::Store { done } => {
                if self.pending_since.is_some() {
                    self.store();
                }
                let _ = done.send(());
            }
            Cmd::Drop { done } => {
                let ids: Vec<u64> = self.conns.keys().copied().collect();
                for id in ids {
                    self.remove(id, Some(super::CLOSED_DELETED));
                }
                self.pending_since = None;
                self.unregister();
                let _ = done.send(());
                return true;
            }
            Cmd::Shutdown { done } => {
                let ids: Vec<u64> = self.conns.keys().copied().collect();
                for id in ids {
                    self.remove(id, Some(RESET));
                }
                self.store();
                self.unregister();
                let _ = done.send(());
                return true;
            }
            Cmd::Released => {}
        }
        false
    }

    // --- Frames from a connection (Hocuspocus's MessageReceiver) ---

    fn message(&mut self, conn: u64, frame: &[u8]) {
        let Some(c) = self.conns.get(&conn) else { return };
        let address = c.address.clone();
        let mut d = Decoder::new(frame);
        let parsed = (|| -> Result<(), &'static str> {
            let at = d.var_string().map_err(|_| "decode")?;
            if protocol::doc_name_of(&at) != self.name {
                return Ok(());
            }
            let t = d.var_uint().map_err(|_| "decode")?;
            match t {
                kind::SYNC | kind::SYNC_REPLY => self.sync(conn, &address, &mut d),
                kind::AWARENESS => {
                    let update = d.var_bytes().map_err(|_| "decode")?;
                    let entries = awareness::decode(update).map_err(|_| "decode")?;
                    self.awareness_from(conn, entries);
                    Ok(())
                }
                kind::QUERY_AWARENESS => Ok(()),
                kind::STATELESS => {
                    if self.name.starts_with("canvas:")
                        && frame.len() <= 2048
                        && let Ok(raw) = d.var_string()
                        && let Ok(request) = serde_json::from_str(&raw)
                    {
                        self.lock_request(conn, request);
                    }
                    Ok(())
                }
                kind::BROADCAST_STATELESS => Err("BroadcastStateless is a server-internal opcode and cannot be sent from a client"),
                kind::CLOSE => {
                    self.remove(conn, Some("provider_initiated"));
                    Ok(())
                }
                kind::AUTH => {
                    eprintln!("Lanka host: an authentication message on {address}, which is already open");
                    Ok(())
                }
                other => {
                    eprintln!("Lanka host: no handler for message type {other} on {address}");
                    Ok(())
                }
            }
        })();
        if let Err(why) = parsed {
            eprintln!("Lanka host: closing {address} on connection {conn}: {why}");
            self.remove(conn, Some(RESET));
        }
    }

    fn send(&self, conn: u64, frame: Vec<u8>) {
        if let Some(c) = self.conns.get(&conn) {
            let _ = c.out.send(Out::Frame(frame));
        }
    }

    fn sync(&mut self, conn: u64, address: &str, d: &mut Decoder) -> Result<(), &'static str> {
        let read_only = self.conns.get(&conn).is_some_and(|c| c.read_only);
        match d.var_uint().map_err(|_| "decode")? {
            step::ONE => {
                let sv = StateVector::decode_v1(d.var_bytes().map_err(|_| "decode")?).map_err(|_| "a state vector that isn't one")?;
                let (ours, diff) = {
                    let txn = self.doc.transact();
                    (txn.state_vector().encode_v1(), txn.encode_state_as_update_v1(&sv))
                };
                // SyncStep1 answers with our step 1, then the step 2 the client asked for
                self.send(conn, protocol::sync_step1(address, &ours));
                self.send(conn, protocol::sync_step2(address, &diff));
            }
            step::TWO => {
                let update = d.var_bytes().map_err(|_| "decode")?;
                // Reconnect proposals include the exact host version reviewed by the editor.
                if d.has_content() {
                    let expected = yrs::Snapshot::decode_v1(d.var_bytes().map_err(|_| "decode")?).map_err(|_| "invalid snapshot")?;
                    if self.doc.transact().snapshot() != expected {
                        self.send(conn, protocol::sync_status(address, false));
                        return Ok(());
                    }
                }
                if read_only {
                    let contained = self.contains(update);
                    self.send(conn, protocol::sync_status(address, contained));
                } else {
                    self.apply(conn, update)?;
                    self.send(conn, protocol::sync_status(address, true));
                }
            }
            step::UPDATE => {
                let update = d.var_bytes().map_err(|_| "decode")?;
                if read_only {
                    self.send(conn, protocol::sync_status(address, false));
                } else {
                    self.apply(conn, update)?;
                    self.send(conn, protocol::sync_status(address, true));
                }
            }
            _ => return Err("a sync message of an unknown type"),
        }
        Ok(())
    }

    fn apply(&mut self, conn: u64, update: &[u8]) -> Result<(), &'static str> {
        let update = Update::decode_v1(update).map_err(|_| "an update that isn't one")?;
        self.doc.transact_mut().apply_update(update).map_err(|_| "an update that doesn't apply")?;
        self.changed(Some(conn));
        Ok(())
    }

    /// Y.snapshotContainsUpdate: would this update add anything?
    fn contains(&self, update: &[u8]) -> bool {
        let Ok(decoded) = Update::decode_v1(update) else { return false };
        let (before, state) = {
            let txn = self.doc.transact();
            (txn.snapshot(), txn.encode_state_as_update_v1(&StateVector::default()))
        };
        let copy = Doc::new();
        let mut txn = copy.transact_mut();
        let Ok(mine) = Update::decode_v1(&state) else { return false };
        if txn.apply_update(mine).is_err() || txn.apply_update(decoded).is_err() {
            return false;
        }
        txn.snapshot() == before
    }

    /// The doc changed: every connection gets the update (its sender too, as Hocuspocus broadcasts), and the store is due.
    fn changed(&mut self, _from: Option<u64>) {
        let updates: Vec<Vec<u8>> = std::mem::take(&mut *self.updates.lock().unwrap_or_else(|e| e.into_inner()));
        if updates.is_empty() {
            return;
        }
        for update in &updates {
            for c in self.conns.values() {
                let _ = c.out.send(Out::Frame(protocol::sync_update(&c.address, update)));
            }
        }
        let now = Instant::now();
        self.last_change = now;
        self.pending_since.get_or_insert(now);
        if now.duration_since(self.pending_since.unwrap_or(now)) >= self.core.debounce * 5 {
            self.store();
        }
    }

    fn store_deadline(&self) -> Option<Instant> {
        let since = self.pending_since?;
        Some((self.last_change + self.core.debounce).min(since + self.core.debounce * 5))
    }

    fn store(&mut self) {
        self.pending_since = None;
        let Some(project) = &self.project_id else { return };
        let state = self.doc.transact().encode_state_as_update_v1(&StateVector::default());
        self.core.store(&self.name, project, &state);
    }

    // --- Canvas note locks ---

    fn stateless(c: &Conn, payload: &str) {
        let frame = protocol::Encoder::to(&c.address).var_uint(kind::STATELESS).var_string(payload).done();
        let _ = c.out.send(Out::Frame(frame));
    }

    fn lock_request(&mut self, conn: u64, message: Value) {
        let Some(c) = self.conns.get(&conn) else { return };
        let Some(window) = message["window"].as_str().filter(|s| crate::base::is_safe_id(s)) else {
            return;
        };
        // One authenticated engine speaks for multiple windows. Other engines cannot impersonate any of them.
        let socket = format!("{conn}:{window}");
        let req = &message["request"];
        let sends = if req["t"] == "leave" {
            self.locks.disconnect(&self.name, |who| who.socket == socket)
        } else {
            if !req["node"].as_str().is_some_and(crate::base::is_safe_id) {
                return;
            }
            if req["t"] == "break" && self.core.access.role_of(&c.ctx.project_id, &c.ctx.user_id).ok().flatten().as_deref() != Some("owner") {
                return;
            }
            let who = Who {
                conn,
                socket,
                user_id: c.ctx.user_id.clone(),
                name: c.ctx.user_name.clone(),
                read_only: c.read_only,
            };
            self.locks.handle(&self.name, &who, &req.to_string())
        };
        self.lock_events(sends);
    }

    fn lock_events(&mut self, sends: Vec<LockSend>) {
        self.locks.events.clear();
        for send in sends {
            match send {
                LockSend::To(who, payload) => {
                    if let Some(c) = self.conns.get(&who.conn)
                        && let Some((_, window)) = who.socket.split_once(':')
                        && let Ok(event) = serde_json::from_str::<Value>(&payload)
                    {
                        Self::stateless(c, &json!({ "window": window, "event": event }).to_string());
                    }
                }
                LockSend::All(payload) => {
                    for c in self.conns.values() {
                        Self::stateless(c, &payload);
                    }
                }
            }
        }
    }

    // --- Awareness ---

    fn awareness_from(&mut self, conn: u64, entries: Vec<awareness::Entry>) {
        let others: HashSet<u64> = self
            .conns
            .iter()
            .filter(|(id, _)| **id != conn)
            .flat_map(|(_, c)| c.clients.iter().copied())
            .collect();
        let user = self.conns.get(&conn).map(|c| presence_user(&c.ctx.user_id, &c.ctx.user_name));
        let entries = guard(entries, &others, user.as_ref());
        let changes = self.awareness.apply(entries, Instant::now());
        if let Some(c) = self.conns.get_mut(&conn) {
            c.clients.extend(changes.added.iter().chain(&changes.updated).copied());
            for r in &changes.removed {
                c.clients.remove(r);
            }
        }
        self.broadcast_awareness(&changes.all());
    }

    fn broadcast_awareness(&self, clients: &[u64]) {
        if clients.is_empty() {
            return;
        }
        let update = self.awareness.update_for(clients);
        for c in self.conns.values() {
            let _ = c.out.send(Out::Frame(protocol::awareness(&c.address, &update)));
        }
    }

    fn expire_awareness(&mut self) {
        let gone = self.awareness.outdated(Instant::now());
        if gone.is_empty() {
            return;
        }
        let removed = self.awareness.remove(&gone);
        self.broadcast_awareness(&removed);
    }

    // --- Connections closing, unloading ---

    /// A connection goes: its presence goes with it; `reason`: the host closed it, so it's told why.
    fn remove(&mut self, conn: u64, reason: Option<&str>) {
        let Some(c) = self.conns.remove(&conn) else { return };
        self.core.connections.fetch_sub(1, Ordering::SeqCst);
        let sends = self.locks.disconnect(&self.name, |who| who.conn == conn);
        self.lock_events(sends);
        let clients: Vec<u64> = c.clients.iter().copied().collect();
        let removed = self.awareness.remove(&clients);
        self.broadcast_awareness(&removed);
        if let Some(reason) = reason {
            // The socket forgets the address first, so whatever the client sends after the close signs in again
            let _ = c.out.send(Out::Closed {
                address: c.address.clone(),
                conn,
            });
            let _ = c.out.send(Out::Frame(protocol::close(&c.address, reason)));
        }
    }

    /// The last connection left: store now, then unload unless someone is about to use it.
    fn try_unload(&mut self) -> bool {
        if self.pending_since.is_some() {
            self.store();
        }
        let mut registry = self.core.registry.lock().unwrap_or_else(|e| e.into_inner());
        if self.handle_users.load(Ordering::SeqCst) != 0 {
            return false;
        }
        if registry.get(&self.name).is_some_and(|h| Arc::ptr_eq(&h.users, &self.handle_users)) {
            registry.remove(&self.name);
        }
        true
    }

    fn unregister(&self) {
        let mut registry = self.core.registry.lock().unwrap_or_else(|e| e.into_inner());
        if registry.get(&self.name).is_some_and(|h| Arc::ptr_eq(&h.users, &self.handle_users)) {
            registry.remove(&self.name);
        }
    }
}

async fn sleep_until(at: Option<Instant>) {
    match at {
        Some(at) => tokio::time::sleep_until(at.into()).await,
        None => std::future::pending().await,
    }
}

#[cfg(test)]
mod tests {
    use super::super::SyncService;
    use super::*;
    use crate::access::store::AccessStore;
    use serde_json::{Value, json};

    const DOC: &str = "canvas:P:C";

    async fn join(doc: &DocHandle, conn: u64, name: &str, read_only: bool) -> mpsc::UnboundedReceiver<Out> {
        let (out, rx) = mpsc::unbounded_channel();
        let (done, wait) = oneshot::channel();
        let ctx = SyncContext {
            user_id: name.into(),
            user_name: name.into(),
            session: name.into(),
            project_id: "P".into(),
        };
        doc.send(Cmd::Join {
            conn,
            address: DOC.into(),
            ctx,
            read_only,
            out,
            done,
        });
        wait.await.unwrap();
        rx
    }

    fn request(doc: &DocHandle, conn: u64, action: &str) {
        let wire = json!({"window": "same", "request": {"t": action, "node": "N", "name": "Spoofed"}});
        let frame = protocol::Encoder::to(DOC).var_uint(kind::STATELESS).var_string(&wire.to_string()).done();
        doc.send(Cmd::Message { conn, frame });
    }

    async fn next(rx: &mut mpsc::UnboundedReceiver<Out>) -> Value {
        let Some(Out::Frame(f)) = tokio::time::timeout(Duration::from_secs(2), rx.recv()).await.expect("a lock frame") else {
            panic!("closed")
        };
        let mut d = Decoder::new(&f);
        assert_eq!(d.var_string().unwrap(), DOC);
        assert_eq!(d.var_uint().unwrap(), kind::STATELESS);
        serde_json::from_str(&d.var_string().unwrap()).unwrap()
    }

    #[tokio::test]
    async fn reviewed_update_is_refused_even_when_only_a_delete_changed_the_host() {
        use yrs::Map;
        let db = crate::base::db::memory();
        let sync = SyncService::new(db.clone(), AccessStore::new(db), Duration::from_secs(1));
        let doc = sync.core.hold(DOC);
        let mut a = join(&doc, 1, "Ann", false).await;
        assert_eq!(next(&mut a).await["t"], "lock-server");
        let team = Doc::new();
        let notes = team.get_or_insert_map("nodes");
        notes.insert(&mut team.transact_mut(), "N", "Original");
        let reviewed = team.transact().snapshot();
        let send = |update: &[u8], expected: &yrs::Snapshot| {
            let frame = protocol::Encoder::to(DOC)
                .var_uint(kind::SYNC)
                .var_uint(step::TWO)
                .var_bytes(update)
                .var_bytes(&expected.encode_v1())
                .done();
            doc.send(Cmd::Message { conn: 1, frame });
        };
        // Same state vector, different deletion set.
        notes.remove(&mut team.transact_mut(), "N");
        let after = team.transact().snapshot();
        let state = team.transact().encode_state_as_update_v1(&StateVector::default());
        doc.send(Cmd::Message {
            conn: 1,
            frame: protocol::sync_update(DOC, &state),
        });
        async fn status(rx: &mut mpsc::UnboundedReceiver<Out>) -> bool {
            loop {
                let Some(Out::Frame(f)) = tokio::time::timeout(Duration::from_secs(2), rx.recv()).await.unwrap() else {
                    panic!("closed")
                };
                if f == protocol::sync_status(DOC, true) {
                    return true;
                }
                if f == protocol::sync_status(DOC, false) {
                    return false;
                }
            }
        }
        assert!(status(&mut a).await);
        let local = Doc::new();
        local.get_or_insert_map("nodes").insert(&mut local.transact_mut(), "N", "Reviewed");
        let add = local.transact().encode_state_as_update_v1(&StateVector::default());
        send(&add, &reviewed);
        assert!(!status(&mut a).await);
        send(&add, &after);
        assert!(status(&mut a).await);
        doc.send(Cmd::Leave { conn: 1 });
        doc.release();
        sync.close().await;
    }

    #[tokio::test]
    async fn hosted_locks_arbitrate_between_engines_and_release_on_disconnect() {
        let db = crate::base::db::memory();
        let sync = SyncService::new(db.clone(), AccessStore::new(db), Duration::from_secs(1));
        let doc = sync.core.hold(DOC);
        let mut a = join(&doc, 1, "Ann", false).await;
        let mut b = join(&doc, 2, "Bea", false).await;
        let mut viewer = join(&doc, 3, "Viewer", true).await;
        for rx in [&mut a, &mut b, &mut viewer] {
            assert_eq!(next(rx).await["t"], "lock-server");
        }
        request(&doc, 3, "lock");
        assert_eq!(next(&mut viewer).await["event"]["t"], "denied");
        request(&doc, 1, "lock");
        request(&doc, 2, "lock");
        for rx in [&mut a, &mut b, &mut viewer] {
            assert_eq!(next(rx).await["locks"][0]["name"], "Ann");
        }
        assert_eq!(next(&mut a).await["event"]["t"], "granted");
        assert_eq!(next(&mut b).await["event"]["by"], "Ann");
        request(&doc, 2, "unlock"); // the same window id on another engine cannot release Ann's lock
        request(&doc, 2, "takeover");
        assert_eq!(next(&mut a).await["event"]["from"], "Bea");
        doc.send(Cmd::Leave { conn: 1 });
        assert_eq!(next(&mut b).await["locks"][0]["name"], "Bea");
        assert_eq!(next(&mut b).await["event"]["t"], "granted");
        doc.send(Cmd::Leave { conn: 2 });
        assert_eq!(next(&mut viewer).await["locks"][0]["name"], "Bea");
        assert_eq!(next(&mut viewer).await["locks"], json!([]));
        doc.release();
        sync.close().await;
    }
}
