//! Local canvas locks and the host's authoritative list. Both use the same arbitration rules.
pub use lanka_sync::locks::{Event, Send, Who};
use lanka_sync::locks::{HeldNotes, Locks as Manager};
use lanka_sync::protocol::{Encoder, kind};
use serde_json::{Value, json};
use std::collections::HashMap;
use tokio::sync::mpsc::UnboundedSender;

struct Host {
    address: String,
    prefix: String,
    tx: UnboundedSender<Vec<u8>>,
    windows: HashMap<String, Who>,
    claiming: Vec<(String, String)>,
}

impl Host {
    fn send(&self, socket: &str, request: Value) -> bool {
        let wire = json!({ "window": socket, "request": request });
        self.tx
            .send(Encoder::to(&self.address).var_uint(kind::STATELESS).var_string(&wire.to_string()).done())
            .is_ok()
    }

    fn request(&mut self, who: &Who, request: Value) -> bool {
        self.windows.insert(who.socket.clone(), who.clone());
        if let Some(node) = request["node"].as_str() {
            if request["t"] == "lock" || request["t"] == "unlock" {
                self.claiming.retain(|(w, n)| w != &who.socket || n != node);
            }
            if request["t"] == "lock" {
                self.claiming.push((who.socket.clone(), node.to_string()));
            }
        }
        self.send(&who.socket, request)
    }

    fn owner(&self, lock: &Value) -> Option<(String, Who, String)> {
        let socket = lock["socketId"].as_str()?;
        let who = if let Some(window) = socket.strip_prefix(&self.prefix) {
            self.windows.get(window)?.clone()
        } else {
            Who {
                conn: 0,
                socket: socket.into(),
                user_id: lock["userId"].as_str()?.into(),
                name: lock["name"].as_str()?.into(),
                read_only: false,
            }
        };
        Some((lock["node"].as_str()?.into(), who, lock["since"].as_str()?.into()))
    }
}

pub struct Locks {
    table: Manager,
    hosts: HashMap<String, Host>,
}

impl Default for Locks {
    fn default() -> Self {
        Self {
            table: Manager::new(crate::native::db::iso_now),
            hosts: HashMap::new(),
        }
    }
}

impl Locks {
    pub fn list(&self, canvas: &str) -> Vec<Value> {
        self.table.list(canvas)
    }

    pub fn held(&self) -> HeldNotes {
        self.table.held()
    }

    pub fn take_events(&mut self) -> Vec<Event> {
        std::mem::take(&mut self.table.events)
    }

    pub fn tick(&mut self) -> Vec<(String, Vec<Send>)> {
        self.table.tick(|id| !self.hosts.contains_key(id))
    }

    pub fn unload(&mut self, canvas: &str) -> bool {
        if let Some(host) = self.hosts.get_mut(canvas) {
            host.claiming.clear();
            for window in std::mem::take(&mut host.windows).keys() {
                host.send(window, json!({ "t": "leave" }));
            }
        }
        self.table.unload(canvas)
    }

    pub fn handle(&mut self, canvas: &str, who: &Who, raw: &str) -> Vec<Send> {
        if let Some(host) = self.hosts.get_mut(canvas)
            && !who.read_only
            && let Ok(request) = serde_json::from_str::<Value>(raw)
            && matches!(request["t"].as_str(), Some("lock" | "unlock" | "takeover" | "break" | "touch" | "answer"))
            && host.request(who, request)
        {
            return Vec::new();
        }
        // A window's hello always gets its local socket id and the latest list.
        self.table.handle(canvas, who, raw)
    }

    pub fn disconnect(&mut self, canvas: &str, socket: &str) -> Vec<Send> {
        if let Some(host) = self.hosts.get_mut(canvas)
            && host.windows.remove(socket).is_some()
        {
            host.claiming.retain(|(w, _)| w != socket);
            host.send(socket, json!({ "t": "leave" }));
        }
        self.table.disconnect(canvas, |who| who.socket == socket)
    }

    /// Keep local editors open through a partition, release other engines' locks.
    pub fn offline(&mut self, canvas: &str, address: &str) -> Vec<Send> {
        if self.hosts.get(canvas).is_none_or(|h| h.address != address) {
            return Vec::new();
        }
        let host = self.hosts.remove(canvas).expect("the canvas link");
        let mut out = self.table.disconnect(canvas, |who| who.conn == 0);
        // The socket may have dropped between asking for a lock and getting an answer.
        for (window, node) in host.claiming {
            if let Some(who) = host.windows.get(&window) {
                out.extend(self.table.handle(canvas, who, &json!({ "t":"lock", "node":node }).to_string()));
            }
        }
        out
    }

    /// An older host sends no lock-server frame, so the engine keeps local arbitration.
    pub fn receive(&mut self, canvas: &str, address: &str, tx: UnboundedSender<Vec<u8>>, message: Value) -> Vec<Send> {
        if message["t"] == "lock-server"
            && let Some(prefix) = message["prefix"].as_str()
        {
            let mut host = Host {
                address: address.into(),
                prefix: prefix.into(),
                tx,
                windows: HashMap::new(),
                claiming: Vec::new(),
            };
            for (node, who, _) in self.table.owners(canvas) {
                if who.conn != 0 {
                    host.request(&who, json!({ "t": "lock", "node": node }));
                }
            }
            self.hosts.insert(canvas.into(), host);
        }
        let Some(host) = self.hosts.get_mut(canvas).filter(|h| h.address == address) else {
            return Vec::new();
        };
        if let Some(list) = message["locks"].as_array() {
            return self.table.follow(canvas, list.iter().filter_map(|lock| host.owner(lock)).collect());
        }
        if let Some(who) = message["window"].as_str().and_then(|w| host.windows.get(w))
            && matches!(
                message["event"]["t"].as_str(),
                Some("granted" | "denied" | "takeover-request" | "takeover-declined" | "revoked")
            )
        {
            if matches!(message["event"]["t"].as_str(), Some("granted" | "denied")) {
                host.claiming
                    .retain(|(window, node)| window != &who.socket || message["event"]["node"] != *node);
            }
            return vec![Send::To(who.clone(), message["event"].to_string())];
        }
        Vec::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::sync::mpsc;

    #[test]
    fn online_claims_wait_for_the_host_and_inflight_claims_continue_offline() {
        let mut locks = Locks::default();
        let (tx, mut rx) = mpsc::unbounded_channel();
        let address = "canvas:P:C";
        locks.receive("C", address, tx, json!({"t":"lock-server", "prefix":"1:", "locks":[]}));
        let who = Who {
            conn: 5,
            socket: "window".into(),
            name: "Ann".into(),
            user_id: "A".into(),
            read_only: false,
        };
        assert!(locks.handle("C", &who, r#"{"t":"lock","node":"N"}"#).is_empty());
        assert!(rx.try_recv().is_ok());
        assert!(locks.list("C").is_empty());
        let sends = locks.offline("C", address);
        assert!(
            sends
                .iter()
                .any(|s| matches!(s, Send::To(recipient, p) if recipient == &who && p.contains("granted")))
        );
        assert_eq!(locks.list("C")[0]["socketId"], "window");
        let (tx, mut rx) = mpsc::unbounded_channel();
        locks.receive("C", address, tx, json!({"t":"lock-server", "prefix":"2:", "locks":[]}));
        assert!(rx.try_recv().is_ok(), "reclaims its lock");
        locks.disconnect("C", "window");
        locks.offline("C", address);
        assert!(locks.list("C").is_empty(), "a closed window is not reclaimed");
    }
}
