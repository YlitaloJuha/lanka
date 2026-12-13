//! The `/sync` socket engines connect to, one per host with many docs over it, as Hocuspocus's `ClientConnection` runs one: frames for a
//! doc wait until its Auth message has signed in and opened it; then they go to the doc's task. A browser's socket must come from the
//! host's own address. Nothing heard for 60 s (before a first sign-in: 60 s from the start) closes it.

use super::doc::Cmd;
use super::protocol::{self, Decoder, kind};
use super::{CLOSED_REMOVED, Match, Out, REFUSED_NO_ACCESS, REFUSED_SIGN_IN, SyncContext};
use crate::access::http::Shared;
use crate::base::origin::from_own_origin;
use axum::extract::State;
use axum::extract::ws::{CloseFrame, Message, WebSocket, WebSocketUpgrade};
use axum::http::HeaderMap;
use axum::response::Response;
use futures_util::{SinkExt, StreamExt};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};
use tokio::sync::{mpsc, oneshot};

const TIMEOUT: Duration = Duration::from_secs(60);
const MAX_PAYLOAD: usize = 16 * 1024 * 1024;
const MAX_QUEUE_BYTES: usize = 5 * 1024 * 1024;
const MAX_QUEUE_MESSAGES: usize = 1000;
const MAX_PENDING_DOCS: usize = 100;

static NEXT_CONN: AtomicU64 = AtomicU64::new(1);

pub async fn sync_route(State(host): State<Shared>, headers: HeaderMap, ws: WebSocketUpgrade) -> Response {
    let own = from_own_origin(&headers, host.url.as_deref());
    ws.max_message_size(MAX_PAYLOAD)
        .max_frame_size(MAX_PAYLOAD)
        .on_upgrade(move |socket| run(socket, host, own))
}

struct Established {
    handle: super::doc::DocHandle,
    conn: u64,
}

#[derive(Default)]
struct Pending {
    queue: Vec<Vec<u8>>,
    bytes: usize,
    /// Its Auth message came.
    started: bool,
}

struct Socket {
    host: Shared,
    out: mpsc::UnboundedSender<Out>,
    established: HashMap<String, Established>,
    pending: HashMap<String, Pending>,
    authenticated: bool,
}

/// Why the socket closes.
struct Terminate(u16, &'static str);

async fn run(socket: WebSocket, host: Shared, own: bool) {
    let (mut sink, mut stream) = socket.split();
    if !own {
        let _ = sink
            .send(Message::Close(Some(CloseFrame {
                code: 1008,
                reason: "Cross-site connection refused".into(),
            })))
            .await;
        return;
    }
    let (out, mut out_rx) = mpsc::unbounded_channel::<Out>();
    let mut shutdown = host.sync.shutdown.subscribe();
    let mut s = Socket {
        host: host.clone(),
        out,
        established: HashMap::new(),
        pending: HashMap::new(),
        authenticated: false,
    };
    let opened = Instant::now();
    let mut last_heard = Instant::now();
    let mut check = tokio::time::interval_at(tokio::time::Instant::now() + TIMEOUT, TIMEOUT);
    let ended: Option<Terminate> = loop {
        tokio::select! {
            msg = stream.next() => {
                let data = match msg {
                    Some(Ok(Message::Binary(b))) => b.to_vec(),
                    Some(Ok(Message::Text(t))) => t.as_bytes().to_vec(),
                    Some(Ok(Message::Ping(_) | Message::Pong(_))) => {
                        last_heard = Instant::now();
                        continue;
                    }
                    Some(Ok(Message::Close(_))) | Some(Err(_)) | None => break None,
                };
                last_heard = Instant::now();
                if let Err(t) = s.frame(data, &mut sink).await {
                    break Some(t);
                }
            }
            sent = out_rx.recv() => match sent {
                Some(Out::Frame(f)) => {
                    if sink.send(Message::Binary(f.into())).await.is_err() {
                        break None;
                    }
                }
                Some(Out::Closed { address, conn }) => {
                    if s.established.get(&address).is_some_and(|e| e.conn == conn) {
                        s.established.remove(&address);
                    }
                }
                None => break None,
            },
            _ = check.tick() => {
                let since = if s.authenticated { last_heard } else { opened };
                if since.elapsed() > TIMEOUT {
                    break Some(Terminate(4408, "Connection Timeout"));
                }
            }
            _ = shutdown.changed() => break Some(Terminate(1001, "The host is stopping")),
        }
    };
    for (_, e) in s.established.drain() {
        e.handle.send(Cmd::Leave { conn: e.conn });
    }
    // What the docs still had for this socket (their close messages) goes before it closes
    while let Ok(Out::Frame(f)) = out_rx.try_recv() {
        let _ = sink.send(Message::Binary(f.into())).await;
    }
    if let Some(Terminate(code, reason)) = ended {
        let _ = sink.send(Message::Close(Some(CloseFrame { code, reason: reason.into() }))).await;
    }
}

type Sink = futures_util::stream::SplitSink<WebSocket, Message>;

impl Socket {
    async fn frame(&mut self, data: Vec<u8>, sink: &mut Sink) -> Result<(), Terminate> {
        let mut d = Decoder::new(&data);
        // A frame that doesn't even name its doc closes the socket
        let address = d.var_string().map_err(|_| Terminate(4401, "Unauthorized"))?;
        let name = protocol::doc_name_of(&address).to_string();
        if let Some(e) = self.established.get(&address).or_else(|| self.established.get(&name)) {
            e.handle.send(Cmd::Message { conn: e.conn, frame: data });
            return Ok(());
        }
        if !self.pending.contains_key(&address) {
            if self.pending.len() >= MAX_PENDING_DOCS {
                eprintln!("Lanka host: closing a socket: too many docs waiting for sign-in");
                return Err(Terminate(4205, "Reset Connection"));
            }
            self.pending.insert(address.clone(), Pending::default());
        }
        let t = d.var_uint().map_err(|_| Terminate(4205, "Reset Connection"))?;
        let started = self.pending.get(&address).is_some_and(|p| p.started);
        if t != kind::AUTH || started {
            let bytes: usize = self.pending.values().map(|p| p.bytes).sum();
            let count: usize = self.pending.values().map(|p| p.queue.len()).sum();
            if bytes + data.len() > MAX_QUEUE_BYTES || count + 1 > MAX_QUEUE_MESSAGES {
                eprintln!("Lanka host: closing a socket: too much sent before sign-in");
                return Err(Terminate(4205, "Reset Connection"));
            }
            let p = self.pending.get_mut(&address).expect("pending");
            p.bytes += data.len();
            p.queue.push(data);
            return Ok(());
        }
        if let Some(p) = self.pending.get_mut(&address) {
            p.started = true;
        }
        let _sub = d.var_uint().map_err(|_| Terminate(4205, "Reset Connection"))?;
        let token = d.var_string().map_err(|_| Terminate(4205, "Reset Connection"))?;
        self.open(address, name, token, sink).await
    }

    /// Signs the doc in (Hocuspocus's `onAuthenticate`), then opens it and hands it what waited.
    async fn open(&mut self, address: String, name: String, token: String, sink: &mut Sink) -> Result<(), Terminate> {
        let host = self.host.clone();
        let checked = (|| -> Result<(crate::access::auth::HostUser, String, bool), &'static str> {
            let user = host.auth.user_from_token(&token).ok().flatten().ok_or(REFUSED_SIGN_IN)?;
            let (project, read_only) = host.access.can_open(&user.id, &name).ok().flatten().ok_or(REFUSED_NO_ACCESS)?;
            Ok((user, project, read_only))
        })();
        let (user, project, read_only) = match checked {
            Ok(v) => v,
            Err(reason) => {
                self.pending.remove(&address);
                let _ = sink.send(Message::Binary(protocol::permission_denied(&address, reason).into())).await;
                return Ok(());
            }
        };
        self.authenticated = true;
        if sink.send(Message::Binary(protocol::authenticated(&address, read_only).into())).await.is_err() {
            return Err(Terminate(1000, ""));
        }
        let conn = NEXT_CONN.fetch_add(1, Ordering::SeqCst);
        let ctx = SyncContext {
            user_id: user.id.clone(),
            user_name: user.name.clone(),
            session: user.session.clone(),
            project_id: project,
        };
        let handle = host.sync.core.hold(&name);
        let (tx, joined) = oneshot::channel();
        handle.send(Cmd::Join {
            conn,
            address: address.clone(),
            ctx,
            read_only,
            out: self.out.clone(),
            done: tx,
        });
        let _ = joined.await;
        handle.release();
        let waiting = self.pending.remove(&address).map(|p| p.queue).unwrap_or_default();
        for frame in waiting {
            handle.send(Cmd::Message { conn, frame });
        }
        // Access may have gone while the connection was being set up
        if !matches!(host.access.can_open(&user.id, &name), Ok(Some(_))) {
            handle.send(Cmd::Close {
                which: Match::Conn(conn),
                reason: CLOSED_REMOVED.into(),
            });
        }
        self.established.insert(address, super::socket::Established { handle, conn });
        Ok(())
    }
}
