//! `/collab` (`canvases/routes/collab.ts`, Hocuspocus): one socket carries many docs, each address signing in with an Auth
//! frame first. The engine's guard (`app.ts`): `me` and `me:<id>` are the person's own doc; `project:<id>` a live project's
//! doc; anything else a canvas by its id, opened from its saved state and folder. On canvases, stateless messages are
//! note locks.

use super::Engine;
use super::canvas::locks::Who;
use super::docs::{LiveDoc, Out, OutTx, Outcome};
use super::own_origin;
use axum::extract::State;
use axum::extract::ws::{CloseFrame, Message, WebSocket, WebSocketUpgrade};
use axum::http::HeaderMap;
use axum::response::Response;
use futures_util::{SinkExt, StreamExt};
use lanka_sync::protocol::{self, Decoder, kind};
use std::collections::HashMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use tokio::sync::mpsc;

static NEXT_CONN: AtomicU64 = AtomicU64::new(1);
const MAX_PAYLOAD: usize = 16 * 1024 * 1024;

pub async fn route(State(engine): State<Arc<Engine>>, headers: HeaderMap, ws: WebSocketUpgrade) -> Response {
    let own = own_origin(&headers, engine.config.public_url.as_deref());
    ws.max_message_size(MAX_PAYLOAD)
        .max_frame_size(MAX_PAYLOAD)
        .on_upgrade(move |socket| run(socket, engine, own))
}

/// Which doc an address may open, or why not (Hocuspocus answers a thrown guard with `permission-denied`).
fn doc_for(engine: &Engine, name: &str) -> Option<String> {
    let person = engine.person.lock().expect("person").info.id.clone();
    if name == "me" {
        return Some(format!("me:{person}"));
    }
    if let Some(id) = name.strip_prefix("me:") {
        return (id == person).then(|| format!("me:{person}"));
    }
    if let Some(id) = name.strip_prefix("project:") {
        return (super::text::is_safe_id(id) && engine.project_exists(id) && engine.project_doc(id).is_some()).then(|| name.to_string());
    }
    engine.open_canvas(name).ok().map(|_| format!("canvas:{name}"))
}

struct Joined {
    doc: String,
    conn: u64,
}

async fn run(socket: WebSocket, engine: Arc<Engine>, own: bool) {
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
    let socket = uuid::Uuid::new_v4().to_string();
    let mut joined: HashMap<String, Joined> = HashMap::new();
    let mut pending: HashMap<String, Vec<Vec<u8>>> = HashMap::new();
    loop {
        tokio::select! {
            msg = stream.next() => {
                let data = match msg {
                    Some(Ok(Message::Binary(b))) => b.to_vec(),
                    Some(Ok(Message::Text(t))) => t.as_bytes().to_vec(),
                    Some(Ok(Message::Ping(_) | Message::Pong(_))) => continue,
                    _ => break,
                };
                if !frame(&engine, &out, &socket, &mut joined, &mut pending, data) {
                    break;
                }
            }
            sent = out_rx.recv() => match sent {
                Some(Out::Frame(f)) => {
                    if sink.send(Message::Binary(f.into())).await.is_err() {
                        break;
                    }
                }
                Some(Out::Closed(address)) => {
                    if let Some(j) = joined.remove(&address) {
                        leave(&engine, &j, &socket);
                    }
                }
                None => break,
            },
        }
    }
    for (_, j) in joined.drain() {
        leave(&engine, &j, &socket);
    }
}

/// A connection leaves its doc; on a canvas its locks end.
fn leave(engine: &Arc<Engine>, j: &Joined, socket: &str) {
    if let Some(d) = engine.docs.get(&j.doc) {
        d.lock().expect("doc").leave(j.conn);
    }
    if let Some(id) = j.doc.strip_prefix("canvas:") {
        let sends = engine.locks.lock().expect("locks").disconnect(id, socket);
        if !sends.is_empty() {
            engine.deliver(id, sends);
            engine.lock_events();
            let _ = engine.write_locks();
        }
        engine.last_left(id);
    }
}

/// One frame; false ends the socket.
fn frame(
    engine: &Arc<Engine>,
    out: &OutTx,
    socket: &str,
    joined: &mut HashMap<String, Joined>,
    pending: &mut HashMap<String, Vec<Vec<u8>>>,
    data: Vec<u8>,
) -> bool {
    let mut d = Decoder::new(&data);
    let Ok(address) = d.var_string() else { return false };
    let name = protocol::doc_name_of(&address).to_string();
    if let Some(key) = [&address, &name].into_iter().find(|k| joined.contains_key(*k)).cloned() {
        let j = &joined[&key];
        let Some(doc) = engine.docs.get(&j.doc) else { return true };
        let project = j.doc.strip_prefix("project:").map(str::to_string);
        // A project doc's state on both sides of the write, in one lock: an update synced from the host isn't the window's
        let (outcome, window) = {
            let mut live = doc.lock().expect("doc");
            let before = project.as_ref().map(|_| super::projects::Before::of(&live.doc));
            let outcome = live.frame(j.conn, &mut d);
            let by = live.conns.get(&j.conn).map(|c| c.user_id.clone()).unwrap_or_default();
            let window = before
                .filter(|_| matches!(outcome, Ok(Outcome::Changed)))
                .map(|b| (b, super::projects::Before::of(&live.doc), by));
            (outcome, window)
        };
        match outcome {
            Ok(Outcome::Changed) => {
                if let (Some(id), Some((before, after, by))) = (project, window) {
                    engine.after_window_write(&id, &before, &after, &by);
                }
                if let Some(id) = j.doc.strip_prefix("canvas:") {
                    let who = doc.lock().expect("doc").conns.get(&j.conn).map(|c| (c.user_id.clone(), c.user_name.clone()));
                    if let Some((uid, name)) = who {
                        engine.edited_by(id, Some(&uid), &name);
                        engine.touch_activity(id, &uid, &name);
                    }
                }
            }
            Ok(Outcome::Stateless(payload)) if payload.starts_with("{\"t\":\"heights\"") => {
                if let Some(id) = j.doc.strip_prefix("canvas:") {
                    engine.report_heights(id, &payload);
                }
            }
            Ok(Outcome::Stateless(payload)) => {
                if let Some(id) = j.doc.strip_prefix("canvas:") {
                    let who = {
                        let live = doc.lock().expect("doc");
                        live.conns.get(&j.conn).map(|c| Who {
                            conn: j.conn,
                            socket: c.socket.clone(),
                            user_id: c.user_id.clone(),
                            name: c.user_name.clone(),
                            read_only: c.read_only,
                        })
                    };
                    if let Some(who) = who {
                        let id = id.to_string();
                        let sends = engine.locks.lock().expect("locks").handle(&id, &who, &payload);
                        let changed = sends.iter().any(|s| matches!(s, super::canvas::locks::Send::All(_)));
                        engine.deliver(&id, sends);
                        engine.lock_events();
                        if changed {
                            let _ = engine.write_locks();
                        }
                    }
                }
            }
            Ok(Outcome::Nothing) => {}
            Ok(Outcome::Closed) => {
                if let Some(j) = joined.remove(&key) {
                    leave(engine, &j, socket);
                }
            }
            Err(why) => {
                eprintln!("Lanka: closing {address}: {why}");
                if let Some(j) = joined.remove(&key) {
                    leave(engine, &j, socket);
                }
                let _ = out.send(Out::Frame(protocol::close(&address, "Reset Connection")));
            }
        }
        return true;
    }
    let Ok(t) = d.var_uint() else { return false };
    if t != kind::AUTH {
        pending.entry(address).or_default().push(data);
        return true;
    }
    let (Ok(_), Ok(token)) = (d.var_uint(), d.var_string()) else { return false };
    let queued = pending.remove(&address).unwrap_or_default();
    // Opened and joined in one turn: an idle canvas isn't unloaded in between
    let turn = engine.canvas_turns.lock().expect("turns");
    let Some(doc_name) = doc_for(engine, &name) else {
        let _ = out.send(Out::Frame(protocol::permission_denied(&address, "permission-denied")));
        return true;
    };
    if let Some(epoch) = engine.cache_epoch(&doc_name)
        && token != format!("epoch:{epoch}")
    {
        let _ = out.send(Out::Frame(protocol::permission_denied(&address, "sync-replaced")));
        return true;
    }
    let read_only = doc_name
        .strip_prefix("project:")
        .map(str::to_string)
        .or_else(|| doc_name.strip_prefix("canvas:").map(|c| engine.placement(c)))
        .is_some_and(|p| engine.project_read_only(&p));
    let _ = out.send(Out::Frame(protocol::authenticated(&address, read_only)));
    let doc = if doc_name.starts_with("me:") {
        engine.docs.load(&doc_name).0
    } else {
        engine.docs.get(&doc_name).expect("a loaded doc")
    };
    let conn = NEXT_CONN.fetch_add(1, Ordering::SeqCst);
    // In a hosted project the person is their account there (`asIn`)
    let hosted = doc_name
        .strip_prefix("project:")
        .map(str::to_string)
        .or_else(|| doc_name.strip_prefix("canvas:").map(|c| engine.placement(c)))
        .and_then(|p| engine.person_in(&p));
    let (user_id, user_name) = hosted.unwrap_or_else(|| {
        let p = engine.person.lock().expect("person");
        (p.info.id.clone(), p.info.name.clone())
    });
    doc.lock()
        .expect("doc")
        .join(conn, LiveDoc::conn(address.clone(), read_only, out.clone(), socket, &user_id, &user_name));
    drop(turn);
    joined.insert(address, Joined { doc: doc_name, conn });
    for q in queued {
        if !frame(engine, out, socket, joined, pending, q) {
            return false;
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    use lanka_sync::protocol::{Encoder, auth};

    fn sign_in(address: &str) -> Vec<u8> {
        Encoder::to(address).var_uint(kind::AUTH).var_uint(auth::TOKEN).var_string("").done()
    }

    /// What the socket was sent: each frame's address, type and first number.
    fn sent(rx: &mut mpsc::UnboundedReceiver<Out>) -> Vec<(String, u64, u64)> {
        let mut frames = Vec::new();
        while let Ok(o) = rx.try_recv() {
            if let Out::Frame(f) = o {
                let mut d = Decoder::new(&f);
                let address = d.var_string().expect("an address");
                let t = d.var_uint().expect("a type");
                frames.push((address, t, d.var_uint().unwrap_or(0)));
            }
        }
        frames
    }

    #[tokio::test]
    async fn a_doc_its_window_closed_opens_again_on_the_same_socket() {
        let dir = tempfile::tempdir().expect("a dir");
        let e = Arc::new(super::super::testing::open(dir.path()));
        let (out, mut rx) = mpsc::unbounded_channel();
        let (mut joined, mut pending) = (HashMap::new(), HashMap::new());
        let signed_in = ("me".to_string(), kind::AUTH, auth::AUTHENTICATED);
        assert!(frame(&e, &out, "s1", &mut joined, &mut pending, sign_in("me")));
        assert!(sent(&mut rx).contains(&signed_in));
        assert!(frame(&e, &out, "s1", &mut joined, &mut pending, Encoder::to("me").var_uint(kind::CLOSE).done()));
        assert!(joined.is_empty());
        assert!(frame(&e, &out, "s1", &mut joined, &mut pending, sign_in("me")));
        assert!(sent(&mut rx).contains(&signed_in));
    }

    #[tokio::test]
    async fn a_bad_frame_on_a_session_address_closes_its_doc() {
        let dir = tempfile::tempdir().expect("a dir");
        let e = Arc::new(super::super::testing::open(dir.path()));
        let (out, mut rx) = mpsc::unbounded_channel();
        let (mut joined, mut pending) = (HashMap::new(), HashMap::new());
        assert!(frame(&e, &out, "s1", &mut joined, &mut pending, sign_in("me")));
        let bad = Encoder::to("me\0s1").var_uint(kind::BROADCAST_STATELESS).var_string("x").done();
        assert!(frame(&e, &out, "s1", &mut joined, &mut pending, bad));
        assert!(joined.is_empty());
        assert!(sent(&mut rx).iter().any(|(a, t, _)| a == "me\0s1" && *t == kind::CLOSE));
    }
}
