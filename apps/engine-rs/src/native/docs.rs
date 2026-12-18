//! The docs the engine keeps loaded (`CanvasService`'s Hocuspocus and cold copies, `MeDocs`): each one's yrs doc, the
//! windows connected to it and their presence, and when it is due to be saved to `ydocs/`. A project doc with windows on
//! it saves a debounce after the last change (at most five debounces after the first), one without at once; a person's doc
//! 250 ms after its first unsaved change.

use super::ydocs::YdocStore;
use lanka_sync::awareness::{self, Awareness};
use lanka_sync::protocol;
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::mpsc;
use yrs::updates::decoder::Decode;
use yrs::updates::encoder::Encode;
use yrs::{Doc, ReadTxn, StateVector, Transact, Update};

pub const ORIGIN_CONNECTION: &str = "connection";
const ME_DELAY: Duration = Duration::from_millis(250);
/// A failed save waits this long before the background tries again.
const SAVE_RETRY: Duration = Duration::from_secs(2);

/// What a socket is sent.
pub enum Out {
    Frame(Vec<u8>),
    /// The engine closed one of its docs: forget the address.
    Closed(String),
}

pub type OutTx = mpsc::UnboundedSender<Out>;

pub struct Conn {
    pub address: String,
    pub read_only: bool,
    pub out: OutTx,
    /// The socket's id (Hocuspocus's `socketId`), and who is on it.
    pub socket: String,
    pub user_id: String,
    pub user_name: String,
    clients: HashSet<u64>,
}

/// What a window's frame did.
pub enum Outcome {
    Nothing,
    Changed,
    Stateless(String),
    /// The window closed the doc: its connection left, the socket forgets the address.
    Closed,
}

pub struct LiveDoc {
    /// Its store name: `project:<id>`, `me:<person>`.
    pub name: String,
    pub doc: Doc,
    updates: Arc<Mutex<Vec<Vec<u8>>>>,
    pub conns: HashMap<u64, Conn>,
    awareness: Awareness,
    dirty_since: Option<Instant>,
    last_change: Instant,
    retry_at: Option<Instant>,
}

impl LiveDoc {
    fn new(name: &str) -> LiveDoc {
        let doc = super::canvas::doc::new_doc();
        let updates: Arc<Mutex<Vec<Vec<u8>>>> = Arc::default();
        let sink = updates.clone();
        let _ = doc.observe_update_v1("engine", move |_: &yrs::TransactionMut, e: &yrs::UpdateEvent| {
            sink.lock().unwrap_or_else(|e| e.into_inner()).push(e.update.clone());
        });
        LiveDoc {
            name: name.to_string(),
            doc,
            updates,
            conns: HashMap::new(),
            awareness: Awareness::default(),
            dirty_since: None,
            last_change: Instant::now(),
            retry_at: None,
        }
    }

    fn is_me(&self) -> bool {
        self.name.starts_with("me:")
    }

    /// After a write: every window gets the update (its sender too, as Hocuspocus broadcasts), and a save is due.
    pub fn changed(&mut self) -> bool {
        let updates: Vec<Vec<u8>> = std::mem::take(&mut *self.updates.lock().unwrap_or_else(|e| e.into_inner()));
        if updates.is_empty() {
            return false;
        }
        for u in &updates {
            for c in self.conns.values() {
                let _ = c.out.send(Out::Frame(protocol::sync_update(&c.address, u)));
            }
        }
        self.last_change = Instant::now();
        self.dirty_since.get_or_insert(self.last_change);
        true
    }

    /// A save is due without a change (a canvas started from its host's state, its files behind).
    pub fn touch(&mut self) {
        self.last_change = Instant::now();
        self.dirty_since.get_or_insert(self.last_change);
    }

    /// Forgets updates made while loading.
    pub fn settle_load(&mut self) {
        self.updates.lock().unwrap_or_else(|e| e.into_inner()).clear();
    }

    pub fn state(&self) -> Vec<u8> {
        self.doc.transact().encode_state_as_update_v1(&StateVector::default())
    }

    fn due(&self, debounce: Duration) -> bool {
        let Some(since) = self.dirty_since else { return false };
        let now = Instant::now();
        if self.retry_at.is_some_and(|at| now < at) {
            return false;
        }
        if self.is_me() {
            return now >= since + ME_DELAY;
        }
        self.conns.is_empty() || now >= self.last_change + debounce || now >= since + debounce * 5
    }

    /// A window's frame on this doc.
    pub fn frame(&mut self, conn: u64, d: &mut protocol::Decoder) -> Result<Outcome, &'static str> {
        use protocol::{kind, step};
        let Some(c) = self.conns.get(&conn) else { return Ok(Outcome::Nothing) };
        let (address, read_only) = (c.address.clone(), c.read_only);
        match d.var_uint().map_err(|_| "decode")? {
            kind::SYNC | kind::SYNC_REPLY => match d.var_uint().map_err(|_| "decode")? {
                step::ONE => {
                    let sv = StateVector::decode_v1(d.var_bytes().map_err(|_| "decode")?).map_err(|_| "a state vector that isn't one")?;
                    let (ours, diff) = {
                        let txn = self.doc.transact();
                        (txn.state_vector().encode_v1(), txn.encode_state_as_update_v1(&sv))
                    };
                    self.send(conn, protocol::sync_step1(&address, &ours));
                    self.send(conn, protocol::sync_step2(&address, &diff));
                    Ok(Outcome::Nothing)
                }
                s @ (step::TWO | step::UPDATE) => {
                    let bytes = d.var_bytes().map_err(|_| "decode")?;
                    if read_only {
                        self.send(conn, protocol::sync_status(&address, s == step::TWO));
                        return Ok(Outcome::Nothing);
                    }
                    let update = Update::decode_v1(bytes).map_err(|_| "an update that isn't one")?;
                    self.doc
                        .transact_mut_with(ORIGIN_CONNECTION)
                        .apply_update(update)
                        .map_err(|_| "an update that doesn't apply")?;
                    self.send(conn, protocol::sync_status(&address, true));
                    Ok(if self.changed() { Outcome::Changed } else { Outcome::Nothing })
                }
                _ => Err("a sync message of an unknown type"),
            },
            kind::AWARENESS => {
                let entries = awareness::decode(d.var_bytes().map_err(|_| "decode")?).map_err(|_| "decode")?;
                let others: HashSet<u64> = self
                    .conns
                    .iter()
                    .filter(|(id, _)| **id != conn)
                    .flat_map(|(_, c)| c.clients.iter().copied())
                    .collect();
                let user = self.conns.get(&conn).map(|c| lanka_sync::presence::presence_user(&c.user_id, &c.user_name));
                let entries = lanka_sync::presence::guard(entries, &others, user.as_ref());
                let changes = self.awareness.apply(entries, Instant::now());
                if let Some(c) = self.conns.get_mut(&conn) {
                    c.clients.extend(changes.added.iter().chain(&changes.updated).copied());
                    for r in &changes.removed {
                        c.clients.remove(r);
                    }
                }
                self.broadcast_awareness(&changes.all());
                Ok(Outcome::Nothing)
            }
            kind::QUERY_AWARENESS => {
                let update = self.awareness.update_for(&self.awareness.clients());
                self.send(conn, protocol::awareness(&address, &update));
                Ok(Outcome::Nothing)
            }
            kind::STATELESS => Ok(Outcome::Stateless(d.var_string().map_err(|_| "decode")?)),
            kind::BROADCAST_STATELESS => Err("BroadcastStateless is a server-internal opcode and cannot be sent from a client"),
            kind::CLOSE => {
                self.leave(conn);
                Ok(Outcome::Closed)
            }
            _ => Ok(Outcome::Nothing),
        }
    }

    fn send(&self, conn: u64, frame: Vec<u8>) {
        if let Some(c) = self.conns.get(&conn) {
            let _ = c.out.send(Out::Frame(frame));
        }
    }

    pub fn join(&mut self, conn: u64, c: Conn) {
        if self.awareness.has_states() {
            let update = self.awareness.update_for(&self.awareness.clients());
            let _ = c.out.send(Out::Frame(protocol::awareness(&c.address, &update)));
        }
        self.conns.insert(conn, c);
    }

    /// Presence relayed on a connection's behalf (the host's people, `host/sync.rs`): no guard, the relay's clocks.
    pub fn relay_awareness(&mut self, conn: u64, entries: Vec<awareness::Entry>) {
        let changes = self.awareness.apply(entries, Instant::now());
        if let Some(c) = self.conns.get_mut(&conn) {
            c.clients.extend(changes.added.iter().chain(&changes.updated).copied());
            for r in &changes.removed {
                c.clients.remove(r);
            }
        }
        self.broadcast_awareness(&changes.all());
    }

    /// Every client's presence, as one awareness update.
    pub fn presence(&self) -> Vec<u8> {
        self.awareness.update_for(&self.awareness.clients())
    }

    /// A new connection's place on this doc.
    pub fn conn(address: String, read_only: bool, out: OutTx, socket: &str, user_id: &str, user_name: &str) -> Conn {
        Conn {
            address,
            read_only,
            out,
            socket: socket.to_string(),
            user_id: user_id.to_string(),
            user_name: user_name.to_string(),
            clients: HashSet::new(),
        }
    }

    /// A stateless message to one window.
    pub fn send_stateless(&self, conn: u64, payload: &str) {
        if let Some(c) = self.conns.get(&conn) {
            let _ = c.out.send(Out::Frame(
                protocol::Encoder::to(&c.address).var_uint(protocol::kind::STATELESS).var_string(payload).done(),
            ));
        }
    }

    /// The engine closes every window on this doc (Hocuspocus's `closeConnections`), telling each why; their sockets.
    pub fn close_all(&mut self, reason: &str) -> Vec<String> {
        let ids: Vec<u64> = self.conns.keys().copied().collect();
        let mut sockets = Vec::new();
        for id in ids {
            if let Some(c) = self.conns.get(&id) {
                let _ = c.out.send(Out::Closed(c.address.clone()));
                let _ = c.out.send(Out::Frame(protocol::close(&c.address, reason)));
                sockets.push(c.socket.clone());
            }
            self.leave(id);
        }
        sockets
    }

    /// Replacing a rejected draft must also retire every window that could resend it.
    pub fn replace_after_review(&mut self, state: &[u8]) -> Result<(), &'static str> {
        let fresh = Self::new(&self.name);
        fresh
            .doc
            .transact_mut_with(super::host::sync::FROM_HOST)
            .apply_update(Update::decode_v1(state).map_err(|_| "Invalid team document")?)
            .map_err(|_| "Could not load team document")?;
        self.broadcast_stateless(r#"{"t":"sync-replaced"}"#);
        self.close_all("Reset Connection");
        *self = fresh;
        self.settle_load();
        self.touch();
        Ok(())
    }

    pub fn is_dirty(&self) -> bool {
        self.dirty_since.is_some()
    }

    /// Saved by the caller (a canvas writes its folder first): nothing is due any more.
    pub fn mark_saved(&mut self) {
        self.dirty_since = None;
        self.updates.lock().unwrap_or_else(|e| e.into_inner()).clear();
    }

    pub fn leave(&mut self, conn: u64) {
        let Some(c) = self.conns.remove(&conn) else { return };
        let removed = self.awareness.remove(&c.clients.iter().copied().collect::<Vec<_>>());
        self.broadcast_awareness(&removed);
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

    /// A stateless message to every window on this doc (Hocuspocus's `broadcastStateless`).
    pub fn broadcast_stateless(&self, payload: &str) {
        for c in self.conns.values() {
            let _ = c.out.send(Out::Frame(
                protocol::Encoder::to(&c.address).var_uint(protocol::kind::STATELESS).var_string(payload).done(),
            ));
        }
    }

    pub fn expire_awareness(&mut self) {
        let gone = self.awareness.outdated(Instant::now());
        if !gone.is_empty() {
            let removed = self.awareness.remove(&gone);
            self.broadcast_awareness(&removed);
        }
    }
}

pub type Shared = Arc<Mutex<LiveDoc>>;

pub struct Docs {
    pub store: YdocStore,
    loaded: Mutex<HashMap<String, Shared>>,
    debounce: Duration,
}

impl Docs {
    pub fn new(store: YdocStore, debounce: Duration) -> Docs {
        Docs {
            store,
            loaded: Mutex::default(),
            debounce,
        }
    }

    pub fn get(&self, name: &str) -> Option<Shared> {
        self.loaded.lock().expect("docs").get(name).cloned()
    }

    /// The loaded doc, or a new one from its saved state (a damaged one set aside); `true` when it was just loaded.
    pub fn load(&self, name: &str) -> (Shared, bool) {
        let mut loaded = self.loaded.lock().expect("docs");
        if let Some(d) = loaded.get(name) {
            return (d.clone(), false);
        }
        let mut live = LiveDoc::new(name);
        if let Some((_, state)) = self.store.get(name) {
            let trial = Doc::new();
            let ok = Update::decode_v1(&state).ok().is_some_and(|u| trial.transact_mut().apply_update(u).is_ok());
            match Update::decode_v1(&state) {
                Ok(u) if ok => {
                    let _ = live.doc.transact_mut_with(super::projectdoc::ORIGIN_DISK).apply_update(u);
                }
                _ => {
                    eprintln!("Lanka: the saved state of {name} was damaged and set aside; it starts empty");
                    self.store.set_aside(name);
                }
            }
        }
        live.settle_load();
        let shared = Arc::new(Mutex::new(live));
        loaded.insert(name.to_string(), shared.clone());
        (shared, true)
    }

    pub fn all(&self) -> Vec<Shared> {
        self.loaded.lock().expect("docs").values().cloned().collect()
    }

    /// Saved once the write works; a failed one stays due, tried again after `SAVE_RETRY` (a stop's `flush` at once).
    pub fn save(&self, live: &mut LiveDoc) {
        match self.store.put(&live.name, &live.state(), None) {
            Ok(()) => {
                live.dirty_since = None;
                live.retry_at = None;
            }
            Err(e) => {
                eprintln!("Lanka: couldn't save {}: {e}", live.name);
                live.retry_at = Some(Instant::now() + SAVE_RETRY);
            }
        }
    }

    /// Saves what is due; canvases are the caller's (their folder is written first).
    pub fn save_due(&self) -> Vec<String> {
        let mut canvases = Vec::new();
        for d in self.all() {
            let mut live = d.lock().expect("doc");
            if live.due(self.debounce) {
                if live.name.starts_with("canvas:") {
                    canvases.push(live.name.clone());
                } else {
                    self.save(&mut live);
                }
            }
        }
        canvases
    }

    /// Forgets a loaded doc.
    pub fn unload(&self, name: &str) {
        self.loaded.lock().expect("docs").remove(name);
    }

    /// Saves everything unsaved (a stop).
    pub fn flush(&self) -> Vec<String> {
        let mut canvases = Vec::new();
        for d in self.all() {
            let mut live = d.lock().expect("doc");
            if live.dirty_since.is_some() {
                if live.name.starts_with("canvas:") {
                    canvases.push(live.name.clone());
                } else {
                    self.save(&mut live);
                }
            }
        }
        canvases
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use yrs::Map;

    #[test]
    fn a_doc_loads_its_saved_state_and_saves_when_due() {
        let d = tempfile::tempdir().unwrap();
        let docs = Docs::new(YdocStore::new(d.path()), Duration::from_millis(20));
        let (p, fresh) = docs.load("project:P");
        assert!(fresh);
        {
            let mut live = p.lock().unwrap();
            let meta = live.doc.get_or_insert_map("meta");
            meta.insert(&mut live.doc.transact_mut(), "name", "Rocket");
            assert!(live.changed());
        }
        docs.save_due();
        let again = Docs::new(YdocStore::new(d.path()), Duration::from_millis(20));
        let (p2, _) = again.load("project:P");
        assert_eq!(super::super::projectdoc::read_meta(&p2.lock().unwrap().doc).name, "Rocket");
        std::fs::write(d.path().join("project.Q.bin"), b"LYD1\n{}\n\xff\xff\xff").unwrap();
        let (q, _) = again.load("project:Q");
        assert_eq!(super::super::projectdoc::read_meta(&q.lock().unwrap().doc).name, "");
        assert!(d.path().join(".bad").exists());
    }

    #[test]
    fn a_failed_save_stays_unsaved_until_one_works() {
        let d = tempfile::tempdir().unwrap();
        let dir = d.path().join("ydocs");
        std::fs::write(&dir, "in the way").unwrap();
        let docs = Docs::new(YdocStore::new(&dir), Duration::from_millis(20));
        let (p, _) = docs.load("project:P");
        {
            let mut live = p.lock().unwrap();
            let meta = live.doc.get_or_insert_map("meta");
            meta.insert(&mut live.doc.transact_mut(), "name", "Rocket");
            assert!(live.changed());
        }
        docs.flush();
        assert!(p.lock().unwrap().is_dirty());
        std::fs::remove_file(&dir).unwrap();
        // The background waits a while before it tries again; a stop doesn't
        docs.save_due();
        assert!(p.lock().unwrap().is_dirty());
        docs.flush();
        assert!(!p.lock().unwrap().is_dirty());
        let again = Docs::new(YdocStore::new(&dir), Duration::from_millis(20));
        assert_eq!(
            super::super::projectdoc::read_meta(&again.load("project:P").0.lock().unwrap().doc).name,
            "Rocket"
        );
    }
}
