//! Note locks are ephemeral, tied to this host connection rather than the persisted canvas.
use super::{Conn, HostSync};
use crate::native::Engine;
use crate::native::canvas::locks::Send;
use lanka_sync::protocol::Decoder;

impl HostSync {
    pub(super) fn lock_frame(&self, conn: &Conn, name: &str, d: &mut Decoder) {
        let Some((project, id)) = name.strip_prefix("canvas:").and_then(|s| s.split_once(':')) else {
            return;
        };
        let Some(e) = self.engine() else { return };
        if !conn.links.lock().expect("links").get(name).is_some_and(|l| l.authed && l.project == project)
            || e.canvas_folder(id).is_some() && e.placement(id) != project
        {
            return;
        }
        let Some(tx) = conn.tx.lock().expect("tx").clone() else { return };
        let Some(payload) = d.var_string().ok().and_then(|s| serde_json::from_str(&s).ok()) else {
            return;
        };
        let sends = e.locks.lock().expect("locks").receive(id, name, tx, payload);
        deliver(&e, id, sends);
    }

    pub(super) fn locks_offline(&self, name: &str) {
        let Some((_, id)) = name.strip_prefix("canvas:").and_then(|s| s.split_once(':')) else {
            return;
        };
        let Some(e) = self.engine() else { return };
        let sends = e.locks.lock().expect("locks").offline(id, name);
        deliver(&e, id, sends);
    }
}

fn deliver(e: &Engine, id: &str, sends: Vec<Send>) {
    if sends.is_empty() {
        return;
    }
    let changed = sends.iter().any(|s| matches!(s, Send::All(_)));
    e.deliver(id, sends);
    if changed {
        e.lock_events();
        let _ = e.write_locks();
    }
}
