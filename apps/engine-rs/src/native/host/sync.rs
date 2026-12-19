//! Hosted projects sync through their host (`host/sync.ts`): one socket per host this engine is signed in to, speaking
//! Hocuspocus's client side (`crates/lanka-sync`), a link per doc of each hosted project (`project:`, `access:`, every
//! `canvas:`), each on a mirror doc. A link with an engine doc joins it as a connection of its own, so the doc stays
//! loaded and every change made here comes to the mirror, which sends what the host hasn't got; the host's changes go to
//! the mirror and the engine's doc. A canvas the project lists and this library hasn't got is written from the host's.

mod compare;
#[path = "locks.rs"]
mod locks;
pub(super) mod review;

use super::accounts::AccountStore;
use crate::native::Engine;
use crate::native::comments::doc as comments_doc;
use crate::native::docs::{LiveDoc, Out as DocOut, Shared};
use futures_util::{SinkExt, StreamExt};
use lanka_sync::protocol::{self, Decoder, Encoder, kind, step};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, Weak};
use std::time::Duration;
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::Message;
use yrs::updates::decoder::Decode;
use yrs::updates::encoder::Encode;
use yrs::{Doc, ReadTxn, StateVector, Transact, Update};

/// The origin of the host's writes, on the mirror and on the engine's doc.
pub const FROM_HOST: &str = "lanka:from-host";
const AUTH_TOKEN: u64 = 0;
const SIGNED_OUT: &str = "unauthorized";
const NO_ACCESS: &str = "forbidden";
const CLOSED_REMOVED: &str = "Removed from the project";
const CLOSED_DELETED: &str = "Project deleted";
const PING: Duration = Duration::from_secs(20);

static NEXT_CONN: AtomicU64 = AtomicU64::new(1 << 40);

struct Bridge {
    doc: Shared,
    conn: u64,
}

struct Link {
    project: String,
    /// The engine's doc for it (`project:<p>`, `canvas:<c>`); none for `access:`.
    local: Option<String>,
    remote: Doc,
    /// Updates made to the mirror from here, for the host.
    outbox: Arc<Mutex<Vec<Vec<u8>>>>,
    authed: bool,
    writable: bool,
    synced: bool,
    unsynced: usize,
    review: Option<&'static str>,
    sending: Option<review::Sending>,
    bridge: Option<Bridge>,
    opening: bool,
    /// Clients of the host's updates whose writer isn't stamped yet (`syncedEdits`).
    unnamed: Vec<u64>,
    /// Presence relayed up (this engine's windows) and down (the host's people), with the relay's own clocks.
    up: HashMap<u64, u64>,
    down: HashMap<u64, u64>,
    /// Active peers on the current socket, retained when a proposal replaces the bridge.
    held: HashMap<u64, lanka_sync::awareness::Entry>,
    /// Times its state was set aside for the host's.
    resets: u32,
}

impl Link {
    fn new(project: &str) -> Link {
        let remote = Doc::new();
        let outbox: Arc<Mutex<Vec<Vec<u8>>>> = Arc::default();
        let sink = outbox.clone();
        remote
            .observe_update_v1("mirror", move |txn: &yrs::TransactionMut, e: &yrs::UpdateEvent| {
                if txn.origin().is_none_or(|o| o.as_ref() != FROM_HOST.as_bytes()) {
                    sink.lock().expect("outbox").push(e.update.clone());
                }
            })
            .expect("a mirror");
        Link {
            project: project.to_string(),
            local: None,
            remote,
            outbox,
            authed: false,
            writable: false,
            synced: false,
            unsynced: 0,
            review: None,
            sending: None,
            bridge: None,
            opening: false,
            unnamed: Vec::new(),
            up: HashMap::new(),
            down: HashMap::new(),
            held: HashMap::new(),
            resets: 0,
        }
    }

    fn has_content(&self) -> bool {
        !self.remote.transact().state_vector().is_empty()
    }
}

struct Conn {
    host: String,
    account: String,
    state: Mutex<&'static str>,
    tx: Mutex<Option<mpsc::UnboundedSender<Vec<u8>>>>,
    links: Mutex<HashMap<String, Link>>,
    stop: tokio::sync::watch::Sender<bool>,
}

impl Conn {
    fn send(&self, frame: Vec<u8>) -> bool {
        self.tx.lock().expect("tx").as_ref().is_some_and(|t| t.send(frame).is_ok())
    }

    fn auth_frame(&self, name: &str, token: &str) -> Vec<u8> {
        Encoder::to(name).var_uint(kind::AUTH).var_uint(AUTH_TOKEN).var_string(token).done()
    }

    /// What the mirror got from here goes up (dropped while not signed in: the next handshake carries it).
    fn flush(&self, name: &str, link: &mut Link) {
        let out: Vec<Vec<u8>> = std::mem::take(&mut *link.outbox.lock().expect("outbox"));
        if !link.authed || !link.writable || link.paused() {
            return;
        }
        for u in out {
            if self.send(protocol::sync_update(name, &u)) {
                link.unsynced += 1;
            }
        }
    }
}

pub struct HostSync {
    engine: Weak<Engine>,
    accounts: Arc<AccountStore>,
    hosts: Mutex<HashMap<String, Arc<Conn>>>,
    /// Projects the host refused: they stop syncing.
    refused: Mutex<HashSet<String>>,
    /// Canvas files of hosted projects, as blobs.
    pub blobs: std::sync::OnceLock<Arc<super::blobs::Blobs>>,
    /// The status windows were last told (`sync` events).
    told: Mutex<Option<Value>>,
    reviews_dirty: std::sync::atomic::AtomicBool,
}

pub fn canvas_doc(project: &str, canvas: &str) -> String {
    format!("canvas:{project}:{canvas}")
}

impl HostSync {
    pub fn new(engine: Weak<Engine>, accounts: Arc<AccountStore>) -> HostSync {
        HostSync {
            engine,
            accounts,
            hosts: Mutex::default(),
            refused: Mutex::default(),
            blobs: std::sync::OnceLock::new(),
            told: Mutex::default(),
            reviews_dirty: Default::default(),
        }
    }

    /// Keeps the links in step with hosted projects and accounts, four times a second.
    pub fn start(self: &Arc<Self>) {
        let me = Arc::downgrade(self);
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(Duration::from_millis(250)).await;
                let Some(s) = me.upgrade() else { return };
                let s2 = s.clone();
                let _ = tokio::task::spawn_blocking(move || {
                    s2.refresh();
                    s2.status_changed();
                    s2.notify_reviews();
                })
                .await;
            }
        });
    }

    /// A project's files are looked at again soon.
    fn files_changed(&self, project: &str) {
        if let Some(b) = self.blobs.get() {
            b.changed(project);
        }
    }

    /// Tells the windows (`sync` event) when the status differs from what they were last told.
    pub fn status_changed(&self) {
        let now = self.status();
        {
            let mut told = self.told.lock().expect("told");
            if told.as_ref() == Some(&now) {
                return;
            }
            *told = Some(now.clone());
        }
        let Some(e) = self.engine() else { return };
        let payload = json!({ "t": "event", "event": "sync", "data": now }).to_string();
        for d in e.docs.all() {
            let live = d.lock().expect("doc");
            if live.name.starts_with("me:") {
                live.broadcast_stateless(&payload);
            }
        }
    }

    pub fn unrefuse(&self, project: &str) {
        self.refused.lock().expect("refused").remove(project);
    }

    fn engine(&self) -> Option<Arc<Engine>> {
        self.engine.upgrade()
    }

    /// Whether the host lets this engine write the project.
    pub fn writable(&self, project: &str, host: &str) -> bool {
        let conn = self.hosts.lock().expect("hosts").get(host).cloned();
        conn.is_some_and(|c| {
            let links = c.links.lock().expect("links");
            links.get(&format!("project:{project}")).is_some_and(|l| l.writable && l.authed)
                && links
                    .values()
                    .filter(|l| l.project == project && l.local.is_some())
                    .all(|l| l.synced && !l.paused() && l.bridge.is_some())
        })
    }

    /// `/api/sync`: each host's state, what waits to go up, and the read-only projects.
    pub fn status(&self) -> Value {
        let Some(e) = self.engine() else {
            return json!({ "hosts": [], "readOnly": [] });
        };
        let projects: Vec<serde_json::Map<String, Value>> = e.folders.lock().expect("folders").projects().map(|(_, p)| p.clone()).collect();
        let mut hosts: Vec<(String, Value)> = Vec::new();
        let conns = self.hosts.lock().expect("hosts").clone();
        for p in &projects {
            let (Some(id), Some(url)) = (p.get("id").and_then(Value::as_str), p.get("host").and_then(|h| h["url"].as_str())) else {
                continue;
            };
            let conn = conns.get(url);
            let at = match hosts.iter().position(|(h, _)| h == url) {
                Some(i) => i,
                None => {
                    let state = conn.map_or("signed-out", |c| *c.state.lock().expect("state"));
                    hosts.push((url.to_string(), json!({ "host": url, "state": state, "pending": false, "projects": [] })));
                    hosts.len() - 1
                }
            };
            let entry = &mut hosts[at].1;
            entry["projects"].as_array_mut().expect("a list").push(json!(id));
            let pending = conn.is_some_and(|c| {
                c.links
                    .lock()
                    .expect("links")
                    .values()
                    .any(|l| l.project == id && (l.paused() || l.unsynced > 0 || !l.outbox.lock().expect("outbox").is_empty()))
            });
            if pending || self.blobs.get().is_some_and(|b| b.pending(id)) {
                entry["pending"] = json!(true);
            }
        }
        let mut read_only = Vec::new();
        for p in &projects {
            let id = p.get("id").cloned().unwrap_or(Value::Null);
            if let Some(h) = p.get("host").filter(|h| h["role"] == "viewer") {
                read_only.push(json!({ "projectId": id, "host": h["url"], "why": "viewer" }));
            } else if let Some(d) = p.get("detached") {
                read_only.push(json!({ "projectId": id, "host": d["host"], "why": d["reason"] }));
            }
        }
        json!({ "hosts": hosts.into_iter().map(|(_, v)| v).collect::<Vec<_>>(), "readOnly": read_only })
    }

    /// The host's state of a doc, once its link has synced; None while it hasn't, or when the host has none.
    pub fn state_for(&self, host: &str, name: &str) -> Option<Vec<u8>> {
        let conn = self.hosts.lock().expect("hosts").get(host).cloned()?;
        let links = conn.links.lock().expect("links");
        let link = links.get(name).filter(|l| l.synced && l.has_content())?;
        Some(link.remote.transact().encode_state_as_update_v1(&StateVector::default()))
    }

    // --- Keeping links in step ---

    /// Opens what hosted projects need and closes what they no longer do.
    pub fn refresh(self: &Arc<Self>) {
        let Some(e) = self.engine() else { return };
        let refused = self.refused.lock().expect("refused").clone();
        let projects: Vec<(String, String)> = e
            .folders
            .lock()
            .expect("folders")
            .projects()
            .filter_map(|(_, p)| Some((p.get("id")?.as_str()?.to_string(), p.get("host")?.get("url")?.as_str()?.to_string())))
            .filter(|(id, _)| !refused.contains(id))
            .collect();
        let mut wanted: HashMap<String, (String, Vec<String>)> = HashMap::new();
        for (id, url) in projects {
            let Some(account) = self.accounts.for_host(&url) else { continue };
            wanted.entry(url).or_insert_with(|| (account, Vec::new())).1.push(id);
        }
        let open: Vec<Arc<Conn>> = self.hosts.lock().expect("hosts").values().cloned().collect();
        for c in open {
            if wanted.get(&c.host).map(|w| &w.0) != Some(&c.account) {
                self.close_host(&c);
            }
        }
        for (url, (account, ids)) in wanted {
            let conn = self.conn_for(&url, &account);
            let mut names = HashSet::new();
            for p in &ids {
                names.insert(format!("project:{p}"));
                names.insert(format!("access:{p}"));
                self.ensure(&conn, p, &format!("project:{p}"), Some(format!("project:{p}")));
                self.ensure(&conn, p, &format!("access:{p}"), None);
                let canvases: Vec<String> = e
                    .folders
                    .lock()
                    .expect("folders")
                    .canvases_of(p)
                    .iter()
                    .filter_map(|c| c["id"].as_str().map(str::to_string))
                    .collect();
                for c in canvases {
                    names.insert(canvas_doc(p, &c));
                    self.ensure(&conn, p, &canvas_doc(p, &c), Some(format!("canvas:{c}")));
                }
                self.fetch_listed(&e, &conn, p, &mut names);
                self.learn_role(&e, &conn, p);
            }
            let gone: Vec<String> = conn
                .links
                .lock()
                .expect("links")
                .iter()
                .filter(|(n, _)| !names.contains(*n))
                .map(|(n, _)| n.clone())
                .collect();
            for n in gone {
                self.drop_link(&conn, &n);
            }
            self.bridge_ready(&e, &conn);
        }
    }

    fn conn_for(self: &Arc<Self>, url: &str, account: &str) -> Arc<Conn> {
        let mut hosts = self.hosts.lock().expect("hosts");
        if let Some(c) = hosts.get(url) {
            return c.clone();
        }
        let (stop, stopped) = tokio::sync::watch::channel(false);
        let c = Arc::new(Conn {
            host: url.to_string(),
            account: account.to_string(),
            state: Mutex::new("connecting"),
            tx: Mutex::default(),
            links: Mutex::default(),
            stop,
        });
        hosts.insert(url.to_string(), c.clone());
        let me = self.clone();
        let conn = c.clone();
        tokio::spawn(async move { me.run(conn, stopped).await });
        c
    }

    fn close_host(&self, conn: &Arc<Conn>) {
        {
            let mut hosts = self.hosts.lock().expect("hosts");
            if hosts.get(&conn.host).is_some_and(|c| Arc::ptr_eq(c, conn)) {
                hosts.remove(&conn.host);
            }
        }
        let names: Vec<String> = conn.links.lock().expect("links").keys().cloned().collect();
        for n in names {
            self.drop_link(conn, &n);
        }
        let _ = conn.stop.send(true);
    }

    /// The link for a doc, opened on first need; `local` bridges it to the engine's doc once synced.
    fn ensure(&self, conn: &Arc<Conn>, project: &str, name: &str, local: Option<String>) {
        let mut links = conn.links.lock().expect("links");
        let link = links.entry(name.to_string()).or_insert_with(|| {
            let token = self.accounts.token_of(&conn.account).unwrap_or_default();
            conn.send(conn.auth_frame(name, &token));
            Link::new(project)
        });
        if local.is_some() && link.local.is_none() {
            link.local = local;
        }
    }

    fn drop_link(&self, conn: &Arc<Conn>, name: &str) {
        let Some(link) = conn.links.lock().expect("links").remove(name) else { return };
        self.locks_offline(name);
        if let Some(e) = self.engine() {
            link.checkpoint(&e);
        }
        if link.paused() {
            self.review_changed();
        }
        if let Some(b) = link.bridge {
            b.doc.lock().expect("doc").leave(b.conn);
            if let Some(id) = link.local.as_deref().and_then(|l| l.strip_prefix("canvas:"))
                && let Some(e) = self.engine()
            {
                e.last_left(id);
            }
        }
        conn.send(Encoder::to(name).var_uint(kind::CLOSE).done());
    }

    // --- The socket ---

    async fn run(self: Arc<Self>, conn: Arc<Conn>, mut stopped: tokio::sync::watch::Receiver<bool>) {
        let url = format!("{}/sync", conn.host.replacen("http", "ws", 1));
        let mut delay = Duration::from_secs(1);
        loop {
            if *stopped.borrow() {
                return;
            }
            let tls = <rustls::ClientConfig as rustls_platform_verifier::ConfigVerifierExt>::with_platform_verifier()
                .ok()
                .map(|c| tokio_tungstenite::Connector::Rustls(Arc::new(c)));
            let connected = if self.accounts.tunnel.available(&conn.host) {
                tokio::select! {
                    c = tokio_tungstenite::connect_async_tls_with_config(url.as_str(), None, false, tls) => c.ok(),
                    _ = stopped.changed() => return,
                }
            } else {
                None
            };
            if let Some((ws, _)) = connected {
                delay = Duration::from_secs(1);
                if self.socket(&conn, ws, &mut stopped).await {
                    return;
                }
            }
            {
                let mut s = conn.state.lock().expect("state");
                if *s != "signed-out" {
                    *s = "offline";
                }
            }
            tokio::select! {
                _ = tokio::time::sleep(delay) => {}
                _ = stopped.changed() => return,
            }
            delay = (delay * 2).min(Duration::from_secs(15));
        }
    }

    /// One connected socket; true when the sync stops for good.
    async fn socket(
        self: &Arc<Self>,
        conn: &Arc<Conn>,
        ws: tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>,
        stopped: &mut tokio::sync::watch::Receiver<bool>,
    ) -> bool {
        let (mut sink, mut stream) = ws.split();
        let (tx, mut rx) = mpsc::unbounded_channel::<Vec<u8>>();
        *conn.tx.lock().expect("tx") = Some(tx);
        *conn.state.lock().expect("state") = "online";
        {
            let token = self.accounts.token_of(&conn.account).unwrap_or_default();
            let names: Vec<String> = conn.links.lock().expect("links").keys().cloned().collect();
            for n in names {
                conn.send(conn.auth_frame(&n, &token));
            }
        }
        let mut ping = tokio::time::interval(PING);
        let done = loop {
            tokio::select! {
                msg = stream.next() => match msg {
                    Some(Ok(Message::Binary(b))) => {
                        let me = self.clone();
                        let c = conn.clone();
                        let _ = tokio::task::spawn_blocking(move || me.frame(&c, &b)).await;
                    }
                    Some(Ok(_)) => {}
                    _ => break false,
                },
                out = rx.recv() => match out {
                    Some(f) => {
                        if sink.send(Message::Binary(f.into())).await.is_err() {
                            break false;
                        }
                    }
                    None => break false,
                },
                _ = ping.tick() => {
                    if conn.links.lock().expect("links").values().any(Link::timed_out){break false}
                    if sink.send(Message::Ping(Vec::new().into())).await.is_err() {
                        break false;
                    }
                }
                _ = stopped.changed() => break true,
            }
        };
        *conn.tx.lock().expect("tx") = None;
        let addresses: Vec<_> = conn.links.lock().expect("links").keys().cloned().collect();
        for name in addresses {
            self.locks_offline(&name);
        }
        let me = self.clone();
        let host = conn.clone();
        let _ = tokio::task::spawn_blocking(move || {
            for l in host.links.lock().expect("links").values_mut() {
                if let Some(e) = me.engine() {
                    l.checkpoint(&e);
                }
                if let Some(b) = l.bridge.take() {
                    b.doc.lock().expect("doc").leave(b.conn);
                }
                // Both peers remember the last relay clocks even after removing a
                // disconnected window. Keep those clocks, never its old presence.
                let mut next = Link::new(&l.project);
                next.local = l.local.take();
                next.up = std::mem::take(&mut l.up);
                next.down = std::mem::take(&mut l.down);
                *l = next;
            }
            me.review_changed();
        })
        .await;
        if done {
            let _ = sink.send(Message::Close(None)).await;
        }
        done
    }

    /// A frame from the host.
    fn frame(self: &Arc<Self>, conn: &Arc<Conn>, data: &[u8]) {
        let mut d = Decoder::new(data);
        let Ok(name) = d.var_string() else { return };
        let name = protocol::doc_name_of(&name).to_string();
        let Ok(t) = d.var_uint() else { return };
        match t {
            kind::AUTH => match d.var_uint() {
                Ok(2) => {
                    let scope = d.var_string().unwrap_or_default();
                    let mut links = conn.links.lock().expect("links");
                    let Some(link) = links.get_mut(&name) else { return };
                    link.authed = true;
                    link.writable = scope == "read-write";
                    self.files_changed(&link.project);
                    let sv = link.remote.transact().state_vector().encode_v1();
                    conn.send(protocol::sync_step1(&name, &sv));
                    link.outbox.lock().expect("outbox").clear();
                    // Back online: the host dropped this engine's presence with the old socket, so it goes up again
                    let here = link.bridge.as_ref().map(|b| b.doc.lock().expect("doc").presence());
                    if let Some(entries) = here.and_then(|u| lanka_sync::awareness::decode(&u).ok()) {
                        link_up(conn, &name, link, entries.into_iter().filter(|e| e.state.is_some()).collect());
                    }
                }
                Ok(1) => {
                    let reason = d.var_string().unwrap_or_default();
                    self.refused_by(conn, &name, &reason, false);
                }
                _ => {}
            },
            kind::SYNC | kind::SYNC_REPLY => {
                let Ok(s) = d.var_uint() else { return };
                let Ok(bytes) = d.var_bytes() else { return };
                let mut links = conn.links.lock().expect("links");
                let Some(link) = links.get_mut(&name) else { return };
                match s {
                    // The reply waits until the complete host copy has been compared with our local edits.
                    step::ONE => {}
                    step::TWO | step::UPDATE => {
                        let Ok(u) = Update::decode_v1(bytes) else { return };
                        if link.remote.transact_mut_with(FROM_HOST).apply_update(u).is_err() {
                            return;
                        }
                        if s == step::TWO {
                            link.synced = true;
                        }
                        if link.paused() {
                            if link.review.is_some() {
                                self.review_changed();
                            }
                            return;
                        }
                        if let Some(doc) = link.bridge.as_ref().map(|b| b.doc.clone()) {
                            // `syncedEdit`: the save is the writer's whose clients made it, once their engine stamped them
                            let project_doc = link.local.as_deref().is_some_and(|l| l.starts_with("project:"));
                            let before = project_doc.then(|| comments_doc::threads_of(&doc.lock().expect("doc").doc, None));
                            let clients = to_local(&doc, bytes);
                            if let (Some(before), Some(e)) = (before, self.engine()) {
                                let after = comments_doc::threads_of(&doc.lock().expect("doc").doc, None);
                                notify_synced_comments(e, before, after);
                            }
                            link.unnamed.extend(clients);
                            let writer = writer_of(&doc.lock().expect("doc").doc, &link.unnamed);
                            if let (Some((id, who)), Some(canvas), Some(e)) =
                                (writer, link.local.as_deref().and_then(|l| l.strip_prefix("canvas:")), self.engine())
                            {
                                link.unnamed.clear();
                                e.edited_by(canvas, Some(&id), &who);
                            }
                            link.unnamed.truncate(50);
                            self.files_changed(&link.project);
                        }
                    }
                    _ => {}
                }
            }
            kind::STATELESS => self.lock_frame(conn, &name, &mut d),
            kind::AWARENESS => {
                let Ok(update) = d.var_bytes() else { return };
                let Ok(entries) = lanka_sync::awareness::decode(update) else { return };
                let mut links = conn.links.lock().expect("links");
                let Some(link) = links.get_mut(&name) else { return };
                let down = relayed(entries.into_iter().filter(|e| !link.up.contains_key(&e.client)).collect(), &mut link.down);
                for e in &down {
                    if e.state.is_some() {
                        link.held.insert(e.client, e.clone());
                    } else {
                        link.held.remove(&e.client);
                    }
                }
                if let Some(b) = &link.bridge
                    && !down.is_empty()
                {
                    b.doc.lock().expect("doc").relay_awareness(b.conn, down);
                }
            }
            kind::SYNC_STATUS => {
                let mut links = conn.links.lock().expect("links");
                if let Some(link) = links.get_mut(&name) {
                    link.acknowledged(d.var_uint() == Ok(1), self);
                    if !link.synced {
                        drop(links);
                        self.drop_link(conn, &name);
                    }
                }
            }
            kind::CLOSE => {
                self.locks_offline(&name);
                let reason = d.var_string().unwrap_or_default();
                if reason == CLOSED_REMOVED || reason == CLOSED_DELETED {
                    self.refused_by(conn, &name, NO_ACCESS, reason == CLOSED_DELETED);
                } else {
                    // Opened again on the next refresh: with the new role, or this account's other session
                    let local = conn.links.lock().expect("links").remove(&name);
                    if let (Some(l), Some(e)) = (&local, self.engine()) {
                        l.checkpoint(&e);
                    }
                    if local.as_ref().is_some_and(Link::paused) {
                        self.review_changed();
                    }
                    if let Some(b) = local.and_then(|l| l.bridge) {
                        b.doc.lock().expect("doc").leave(b.conn);
                    }
                }
            }
            _ => {}
        }
    }

    fn refused_by(self: &Arc<Self>, conn: &Arc<Conn>, name: &str, reason: &str, why_deleted: bool) {
        if reason == SIGNED_OUT {
            *conn.state.lock().expect("state") = "signed-out";
            let me = self.clone();
            let c = conn.clone();
            tokio::spawn(async move {
                me.accounts.ended(&c.account).await;
                me.close_host(&c);
            });
            return;
        }
        let project = conn.links.lock().expect("links").get(name).map(|l| l.project.clone());
        if let Some(p) = project {
            self.refused_project(conn, &p, if why_deleted { "deleted" } else { "removed" });
        }
    }

    /// No longer a member (or the project went): it stops syncing here; once a member, it stays as a read-only copy.
    fn refused_project(self: &Arc<Self>, conn: &Arc<Conn>, project: &str, reason: &str) {
        self.refused.lock().expect("refused").insert(project.to_string());
        let names: Vec<String> = conn
            .links
            .lock()
            .expect("links")
            .iter()
            .filter(|(_, l)| l.project == project)
            .map(|(n, _)| n.clone())
            .collect();
        for n in names {
            self.drop_link(conn, &n);
        }
        let Some(e) = self.engine() else { return };
        if e.host_of(project).is_some_and(|h| h.contains_key("role")) {
            e.detach(project, &conn.host, reason);
            eprintln!(
                "Lanka: {project}: {} {}; kept here as a read-only copy",
                if reason == "deleted" { "deleted on" } else { "removed from" },
                conn.host
            );
            self.refused.lock().expect("refused").remove(project);
        }
    }

    // --- The engine's docs ---

    /// Bridges each synced link with an engine doc that isn't yet; what each side lacks goes across first.
    fn bridge_ready(self: &Arc<Self>, e: &Arc<Engine>, conn: &Arc<Conn>) {
        let ready: Vec<(String, String)> = conn
            .links
            .lock()
            .expect("links")
            .iter_mut()
            .filter(|(_, l)| l.synced && l.sending.is_none() && l.bridge.is_none() && !l.opening && l.local.is_some())
            .map(|(n, l)| {
                l.opening = true;
                (n.clone(), l.local.clone().expect("local"))
            })
            .collect();
        let mut resets = Vec::new();
        for (name, local) in ready {
            let opened = if let Some(id) = local.strip_prefix("canvas:") {
                let _turn = e.canvas_turns.lock().expect("turns");
                e.open_canvas(id).ok().map(|d| (d, self.join(conn, &name, &local)))
            } else {
                let id = local.strip_prefix("project:").unwrap_or("");
                e.project_doc(id).map(|d| (d, self.join(conn, &name, &local)))
            };
            let mut links = conn.links.lock().expect("links");
            let Some(link) = links.get_mut(&name) else {
                if let Some((d, (c, _))) = opened {
                    d.lock().expect("doc").leave(c);
                }
                continue;
            };
            if !link.opening || !link.synced {
                continue;
            }
            link.opening = false;
            link.review = None;
            let Some((doc, (c, out))) = opened else {
                continue;
            };
            {
                let mut live = doc.lock().expect("doc");
                if forked(&live.doc, &link.remote) {
                    if link.resets >= 2 {
                        // Left apart (opening stays set: not tried again until the link opens anew)
                        eprintln!("Lanka: {local}: still forked from the host after a reset; left as it is");
                        link.opening = true;
                    } else {
                        eprintln!("Lanka: {name}: the state here has no history in common with the host's; set aside, the host's wins");
                        link.resets += 1;
                        resets.push(local.clone());
                    }
                    continue;
                }
                if !link.synced || !link.authed || !link.reconcile(self, e, conn, &name, &mut live) {
                    continue;
                }
                live.join(c, LiveDoc::conn(local.clone(), false, out, &format!("host:{}", conn.host), "", ""));
                let held = relayed(link.held.values().cloned().collect(), &mut link.down);
                if !held.is_empty() {
                    live.relay_awareness(c, held);
                }
            }
            link.bridge = Some(Bridge { doc, conn: c });
            if !link.paused() {
                let presence = link.bridge.as_ref().expect("joined").doc.lock().expect("doc").presence();
                if let Ok(entries) = lanka_sync::awareness::decode(&presence) {
                    link_up(conn, &name, link, entries.into_iter().filter(|e| e.state.is_some()).collect());
                }
            }
            self.files_changed(&link.project);
            conn.flush(&name, link);
        }
        for local in resets {
            e.reset_to_host(&local);
        }
    }

    /// A connection of the sync's own on an engine doc: what it hears goes to the mirror.
    fn join(self: &Arc<Self>, conn: &Arc<Conn>, name: &str, local: &str) -> (u64, mpsc::UnboundedSender<DocOut>) {
        let c = NEXT_CONN.fetch_add(1, Ordering::SeqCst);
        let (tx, mut rx) = mpsc::unbounded_channel::<DocOut>();
        let me = Arc::downgrade(self);
        let host = Arc::downgrade(conn);
        let name = name.to_string();
        let local = local.to_string();
        tokio::spawn(async move {
            while let Some(out) = rx.recv().await {
                let (Some(_), Some(conn)) = (me.upgrade(), host.upgrade()) else { return };
                match out {
                    DocOut::Frame(f) => {
                        let mut d = Decoder::new(&f);
                        let (Ok(_), Ok(t)) = (d.var_string(), d.var_uint()) else { continue };
                        if t == kind::AWARENESS {
                            let Some(entries) = d.var_bytes().ok().and_then(|u| lanka_sync::awareness::decode(u).ok()) else {
                                continue;
                            };
                            let mut links = conn.links.lock().expect("links");
                            let Some(link) = links.get_mut(&name) else { return };
                            if link.bridge.as_ref().is_none_or(|b| b.conn != c) {
                                return;
                            }
                            link_up(&conn, &name, link, entries);
                            continue;
                        }
                        if t != kind::SYNC {
                            continue;
                        }
                        let (Ok(s), Ok(bytes)) = (d.var_uint(), d.var_bytes()) else { continue };
                        if s != step::UPDATE {
                            continue;
                        }
                        let mut links = conn.links.lock().expect("links");
                        let Some(link) = links.get_mut(&name) else { return };
                        if link.bridge.as_ref().is_none_or(|b| b.conn != c) {
                            return;
                        }
                        if link.paused() || !link.writable {
                            if link.review.is_some()
                                && let Some(s) = me.upgrade()
                            {
                                s.review_changed();
                            }
                            continue;
                        }
                        let before = link.outbox.lock().expect("outbox").len();
                        let Ok(u) = Update::decode_v1(bytes) else { continue };
                        let clients: Vec<u64> = u.state_vector().iter().map(|(c, _)| c.get()).collect();
                        let _ = link.remote.transact_mut().apply_update(u);
                        if let Some(s) = me.upgrade() {
                            s.files_changed(&link.project);
                        }
                        // `stampHosted`: what a window wrote here is this account's, for the other members' engines
                        let fresh = link.outbox.lock().expect("outbox").len() > before;
                        if fresh
                            && local.starts_with("canvas:")
                            && let (Some(b), Some(me)) = (&link.bridge, me.upgrade())
                            && let Some(who) = me.accounts.person_at(&conn.host)
                        {
                            let mut live = b.doc.lock().expect("doc");
                            let own = live.doc.client_id().get();
                            let windows: Vec<u64> = clients.into_iter().filter(|c| *c != own).collect();
                            if stamp_writer(&live.doc, &windows, &who) {
                                live.changed();
                            }
                        }
                        conn.flush(&name, link);
                    }
                    DocOut::Closed(_) => {
                        if let Some(link) = conn.links.lock().expect("links").get_mut(&name)
                            && link.bridge.as_ref().is_some_and(|b| b.conn == c)
                            && link.local.as_deref() == Some(local.as_str())
                        {
                            link.bridge = None;
                        }
                        return;
                    }
                }
            }
        });
        (c, tx)
    }

    /// The members of a hosted project, from its access doc once synced, sorted by name (`membersOf`): (id, name).
    pub fn members_of(&self, project: &str) -> Option<Vec<(String, String)>> {
        let e = self.engine()?;
        let url = e.host_of(project)?.get("url")?.as_str()?.to_string();
        let conn = self.hosts.lock().expect("hosts").get(&url).cloned()?;
        let links = conn.links.lock().expect("links");
        let link = links.get(&format!("access:{project}")).filter(|l| l.synced)?;
        let txn = link.remote.transact();
        let map = txn.get_map("members")?;
        let mut out: Vec<(String, String)> = yrs::Map::iter(&map, &txn)
            .filter_map(|(id, v)| {
                let v = crate::native::canvas::doc::value_of(&yrs::types::ToJson::to_json(&v, &txn));
                v["role"].as_str()?;
                Some((id.to_string(), v["name"].as_str().unwrap_or("").to_string()))
            })
            .collect();
        out.sort_by(|a, b| a.1.cmp(&b.1).then_with(|| a.0.cmp(&b.0)));
        Some(out)
    }

    /// The access doc's team and this account's role go to project.json.
    fn learn_role(&self, e: &Arc<Engine>, conn: &Arc<Conn>, project: &str) {
        let Some(user) = self.accounts.host_user_of(&conn.account) else { return };
        let (role, team, team_id) = {
            let links = conn.links.lock().expect("links");
            let Some(link) = links.get(&format!("access:{project}")).filter(|l| l.synced) else {
                return;
            };
            let txn = link.remote.transact();
            let member = txn
                .get_map("members")
                .and_then(|m| yrs::Map::get(&m, &txn, &user))
                .map(|v| crate::native::canvas::doc::value_of(&yrs::types::ToJson::to_json(&v, &txn)));
            let role = member.and_then(|m| m["role"].as_str().filter(|r| ["owner", "editor", "viewer"].contains(r)).map(str::to_string));
            let meta = |key: &str| {
                txn.get_map("meta")
                    .and_then(|m| yrs::Map::get(&m, &txn, key))
                    .and_then(|v| {
                        crate::native::canvas::doc::value_of(&yrs::types::ToJson::to_json(&v, &txn))
                            .as_str()
                            .map(str::to_string)
                    })
                    .filter(|t| !t.is_empty())
            };
            (role, meta("team"), meta("teamId"))
        };
        let Some(role) = role else { return };
        e.set_host_role(project, &role, team.as_deref(), team_id.as_deref());
    }

    /// Canvases the project doc lists that this library hasn't got: their links open, and once the host's state is here
    /// their folders are written from it.
    fn fetch_listed(&self, e: &Arc<Engine>, conn: &Arc<Conn>, project: &str, names: &mut HashSet<String>) {
        let bridged = conn
            .links
            .lock()
            .expect("links")
            .get(&format!("project:{project}"))
            .is_some_and(|l| l.bridge.is_some());
        if !bridged {
            return;
        }
        let Some(doc) = e.docs.get(&format!("project:{project}")) else { return };
        let (listed, trashed): (Vec<String>, Vec<(String, Option<Value>)>) = {
            let live = doc.lock().expect("doc");
            let txn = live.doc.transact();
            let entries: Vec<(String, Value)> = txn
                .get_map("canvases")
                .map(|m| {
                    yrs::Map::iter(&m, &txn)
                        .map(|(k, v)| (k.to_string(), crate::native::canvas::doc::value_of(&yrs::types::ToJson::to_json(&v, &txn))))
                        .collect()
                })
                .unwrap_or_default();
            let gone = |v: &Value| v.get("trashedAt").is_some_and(|t| !t.is_null());
            (
                entries.iter().filter(|(_, v)| !gone(v)).map(|(k, _)| k.clone()).collect(),
                entries
                    .iter()
                    .filter(|(_, v)| gone(v))
                    .map(|(k, v)| (k.clone(), v.get("trashedBy").cloned()))
                    .collect(),
            )
        };
        for (id, by) in trashed {
            if conn
                .links
                .lock()
                .expect("links")
                .get(&canvas_doc(project, &id))
                .is_some_and(|l| l.paused() || l.bridge.is_none())
            {
                continue;
            }
            if e.placement(&id) == project && e.canvas_folder(&id).is_some() {
                e.delete_from_host(&id, project, by.as_ref());
            }
        }
        for id in listed {
            if !crate::native::text::is_safe_id(&id) || e.folders.lock().expect("folders").folder_for(&id).is_some() {
                continue;
            }
            let name = canvas_doc(project, &id);
            names.insert(name.clone());
            self.ensure(conn, project, &name, None);
            let state = {
                let links = conn.links.lock().expect("links");
                links
                    .get(&name)
                    .filter(|l| l.synced && l.has_content())
                    .map(|l| l.remote.transact().encode_state_as_update_v1(&StateVector::default()))
            };
            if let Some(state) = state {
                e.write_fetched(project, &id, &state);
            }
        }
    }
}

/// `syncedThread`'s notices: comments that came from the host (not an agent's) tell this engine's person, as `onComment` does.
fn notify_synced_comments(e: Arc<Engine>, before: Vec<comments_doc::DocThread>, after: Vec<comments_doc::DocThread>) {
    let fresh = crate::native::comments::store::fresh_comments(&before, &after);
    if fresh.is_empty() {
        return;
    }
    tokio::task::spawn_blocking(move || {
        for (canvas, view, participants) in fresh {
            e.comment_notify(&canvas, &view, &participants, false);
        }
    });
}

/// The host's update into the engine's doc: windows get it and a save is due. The clients that made it.
fn to_local(doc: &Shared, update: &[u8]) -> Vec<u64> {
    let Ok(u) = Update::decode_v1(update) else { return Vec::new() };
    let clients: Vec<u64> = u.state_vector().iter().map(|(c, _)| c.get()).collect();
    let mut live = doc.lock().expect("doc");
    if live.doc.transact_mut_with(FROM_HOST).apply_update(u).is_err() {
        return Vec::new();
    }
    live.changed();
    clients
}

/// Engine clients serve multiple writers. Their stamp expires on the next change to that client’s clock.
pub(crate) fn stamp_engine_writer(doc: &Doc, who: &(String, String)) -> bool {
    stamp_writer_at(doc, &[doc.client_id().get()], who, &crate::native::canvas::format::iso_now_s(), true)
}

/// core `stampWriter`: records who writes with these clients (at most 200, the oldest go); true when anything changed.
fn stamp_writer(doc: &Doc, clients: &[u64], who: &(String, String)) -> bool {
    stamp_writer_at(doc, clients, who, &crate::native::canvas::format::iso_now_s(), false)
}

const MAX_WRITERS: usize = 200;

fn stamp_writer_at(doc: &Doc, clients: &[u64], who: &(String, String), at: &str, engine: bool) -> bool {
    use yrs::Map as _;
    if clients.is_empty() {
        return false;
    }
    let writers = doc.get_or_insert_map("writers");
    let mut txn = doc.transact_mut_with(crate::native::canvas::doc::ORIGIN_SERVER);
    let todo: Vec<u64> = clients
        .iter()
        .copied()
        .filter(|c| {
            let had = writers
                .get(&txn, &c.to_string())
                .map(|v| crate::native::canvas::doc::value_of(&yrs::types::ToJson::to_json(&v, &txn)));
            engine || had.is_none_or(|h| h["id"].as_str() != Some(who.0.as_str()) || h["name"].as_str() != Some(who.1.as_str()))
        })
        .collect();
    if todo.is_empty() {
        return false;
    }
    let mut stamp = json!({ "id": who.0, "name": who.1, "at": at });
    if engine {
        stamp["clock"] = json!(txn.state_vector().get(&doc.client_id()) + 1);
    }
    for c in todo {
        writers.insert(&mut txn, c.to_string(), crate::native::canvas::doc::any_of(&stamp));
    }
    let len = writers.len(&txn) as usize;
    if len > MAX_WRITERS {
        let mut by_age: Vec<(String, String)> = writers
            .iter(&txn)
            .map(|(k, v)| {
                (
                    k.to_string(),
                    crate::native::canvas::doc::value_of(&yrs::types::ToJson::to_json(&v, &txn))["at"]
                        .as_str()
                        .unwrap_or("")
                        .to_string(),
                )
            })
            .collect();
        by_age.sort_by(|a, b| a.1.cmp(&b.1));
        for (k, _) in by_age.into_iter().take(len - MAX_WRITERS) {
            writers.remove(&mut txn, &k);
        }
    }
    true
}

/// core `writerOf`: who writes with any of these clients, as stamped in `writers`.
fn writer_of(doc: &Doc, clients: &[u64]) -> Option<(String, String)> {
    let txn = doc.transact();
    let writers = txn.get_map("writers")?;
    clients.iter().find_map(|c| {
        let v = crate::native::canvas::doc::value_of(&yrs::types::ToJson::to_json(&yrs::Map::get(&writers, &txn, &c.to_string())?, &txn));
        if let Some(clock) = v["clock"].as_f64()
            && f64::from(txn.state_vector().get(&yrs::ClientID::new(*c))) != clock
        {
            return None;
        }
        let id = v["id"].as_str().filter(|i| crate::native::text::is_safe_id(i))?;
        Some((id.to_string(), crate::native::text::slice16(v["name"].as_str()?, 200)))
    })
}

/// Both have content and no writer in common: merging them would fork the doc.
fn forked(local: &Doc, remote: &Doc) -> bool {
    let (a, b) = (local.transact().state_vector(), remote.transact().state_vector());
    !a.is_empty() && !b.is_empty() && !a.iter().any(|(client, _)| b.contains_client(client))
}

/// Entries with the relay's own clocks for their clients, so either side's removals never block the other's updates.
fn relayed(entries: Vec<lanka_sync::awareness::Entry>, clocks: &mut HashMap<u64, u64>) -> Vec<lanka_sync::awareness::Entry> {
    entries
        .into_iter()
        .map(|mut e| {
            let clock = clocks.entry(e.client).or_insert(0);
            *clock += 1;
            e.clock = *clock;
            e
        })
        .collect()
}

/// This engine's windows' presence (not what came down from the host) goes up.
fn link_up(conn: &Conn, name: &str, link: &mut Link, entries: Vec<lanka_sync::awareness::Entry>) {
    let up = relayed(entries.into_iter().filter(|e| !link.down.contains_key(&e.client)).collect(), &mut link.up);
    if up.is_empty() || !link.authed {
        return;
    }
    conn.send(protocol::awareness(name, &lanka_sync::awareness::encode(&up)));
}

#[cfg(test)]
mod tests {
    use super::*;
    use yrs::{Map as _, Text as _};

    fn who(id: &str, name: &str) -> (String, String) {
        (id.to_string(), name.to_string())
    }

    #[test]
    fn a_writer_is_named_by_its_clients_once_per_client_and_writer() {
        let (bea, ann) = (Doc::new(), Doc::new());
        let sent: Vec<u8> = {
            let t = bea.get_or_insert_text("t");
            t.insert(&mut bea.transact_mut(), 0, "Plan");
            bea.transact().encode_state_as_update_v1(&StateVector::default())
        };
        let clients: Vec<u64> = Update::decode_v1(&sent).unwrap().state_vector().iter().map(|(c, _)| c.get()).collect();
        assert_eq!(clients, vec![bea.client_id().get()]);
        assert!(stamp_writer(&bea, &clients, &who("acct-bea", "Bea")));
        assert!(!stamp_writer(&bea, &clients, &who("acct-bea", "Bea")));
        let all = bea.transact().encode_state_as_update_v1(&StateVector::default());
        ann.transact_mut().apply_update(Update::decode_v1(&all).unwrap()).unwrap();
        assert_eq!(writer_of(&ann, &clients), Some(who("acct-bea", "Bea")));
        assert_eq!(writer_of(&ann, &[12345]), None);
    }

    #[test]
    fn an_engine_write_does_not_inherit_the_last_agents_name() {
        let doc = Doc::new();
        let clients = [doc.client_id().get()];
        let actor = who("acct-bea", "Planner (Bea)");
        assert!(stamp_engine_writer(&doc, &actor));
        assert_eq!(writer_of(&doc, &clients), Some(actor.clone()));
        doc.get_or_insert_text("t").insert(&mut doc.transact_mut(), 0, "Restored by a person");
        assert_eq!(writer_of(&doc, &clients), None);
        assert!(stamp_engine_writer(&doc, &actor));
        assert_eq!(writer_of(&doc, &clients), Some(actor));
    }

    #[test]
    fn a_canvas_keeps_the_newest_writers_only() {
        let doc = Doc::new();
        for i in 1..=(MAX_WRITERS + 5) as u64 {
            stamp_writer_at(
                &doc,
                &[i],
                &who(&format!("p{i}"), &format!("P{i}")),
                &format!("2026-11-01T10:{:02}:{:02}Z", i / 60, i % 60),
                false,
            );
        }
        assert_eq!(writer_of(&doc, &[1]), None);
        let last = (MAX_WRITERS + 5) as u64;
        assert_eq!(writer_of(&doc, &[last]), Some(who(&format!("p{last}"), &format!("P{last}"))));
        assert_eq!(doc.get_or_insert_map("writers").len(&doc.transact()) as usize, MAX_WRITERS);
    }
}
