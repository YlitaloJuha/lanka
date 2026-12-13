//! One loaded doc: a task that owns its yrs `Doc`, its awareness and the connections that opened it, and answers their frames as
//! Hocuspocus's `Document`, `Connection` and `MessageReceiver` do. It stores the doc a debounce after the last change (at most five
//! debounces after the first), and at once when its last connection leaves, then unloads.

use super::awareness::{self, Awareness};
use super::presence::{guard, presence_user};
use super::protocol::{self, Decoder, kind, step};
use super::{Core, Match, Out, OutTx, SyncContext};
use crate::sync::access_doc::{ProjectAccess, write_access};
use crate::sync::names::{DocKind, parse_doc_name};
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
                kind::QUERY_AWARENESS | kind::STATELESS => Ok(()),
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
            c.clients.extend(changes.added.iter().copied());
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
