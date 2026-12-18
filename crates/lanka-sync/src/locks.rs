//! One editor per note (`canvases/locks.ts` `LockManager`), over stateless messages on canvas docs: the first claim wins;
//! a lock ends on unlock, on its socket closing, after five idle minutes, or by take-over (asked, or after a minute
//! unanswered) or a break. What to send comes back as `Send`s; the caller delivers them.

use serde_json::{Value, json};
use std::collections::HashMap;
use std::time::{Duration, Instant};

pub const IDLE: Duration = Duration::from_secs(5 * 60);
pub const TAKEOVER: Duration = Duration::from_secs(60);

/// A connection on a canvas doc, as the locks know it.
#[derive(Clone, Debug, PartialEq)]
pub struct Who {
    pub conn: u64,
    pub socket: String,
    pub user_id: String,
    pub name: String,
    pub read_only: bool,
}

/// A message for one connection, or for every connection on the canvas.
#[derive(Debug, PartialEq)]
pub enum Send {
    To(Who, String),
    All(String),
}

struct Pending {
    who: Who,
    until: Instant,
}

struct Held {
    node: String,
    who: Who,
    since: String,
    last_active: Instant,
    pending: Option<Pending>,
}

fn public(h: &Held) -> Value {
    json!({ "node": h.node, "userId": h.who.user_id, "name": h.who.name, "socketId": h.who.socket, "since": h.since })
}

/// A canvas's locks for the locks file: each note, its holder's name and when it started.
pub type HeldNotes = Vec<(String, Vec<(String, String, String)>)>;

/// A lock began or ended (history checkpoints the note on each).
#[derive(Debug, Clone)]
pub enum Event {
    Granted {
        canvas: String,
        node: String,
    },
    Released {
        canvas: String,
        node: String,
        user_id: String,
        name: String,
    },
}

pub struct Locks {
    now: fn() -> String,
    canvases: HashMap<String, Vec<Held>>,
    /// What happened since the caller last took them.
    pub events: Vec<Event>,
}

fn to(who: &Who, v: Value) -> Send {
    Send::To(who.clone(), v.to_string())
}

impl Locks {
    pub fn new(now: fn() -> String) -> Self {
        Self {
            now,
            canvases: HashMap::new(),
            events: Vec::new(),
        }
    }

    pub fn owners(&self, canvas: &str) -> Vec<(String, Who, String)> {
        self.canvases
            .get(canvas)
            .into_iter()
            .flatten()
            .map(|h| (h.node.clone(), h.who.clone(), h.since.clone()))
            .collect()
    }

    /// The server decides who holds each note. Mirror changes for the engine's history and local readers.
    pub fn follow(&mut self, canvas: &str, locks: Vec<(String, Who, String)>) -> Vec<Send> {
        if locks.is_empty() && self.canvases.get(canvas).is_none_or(Vec::is_empty) {
            return Vec::new();
        }
        let list = self.canvases.entry(canvas.into()).or_default();
        for held in list.iter() {
            if !locks.iter().any(|(node, who, _)| node == &held.node && who.socket == held.who.socket) {
                self.events.push(Event::Released {
                    canvas: canvas.into(),
                    node: held.node.clone(),
                    user_id: held.who.user_id.clone(),
                    name: held.who.name.clone(),
                });
            }
        }
        let mut next = Vec::new();
        for (node, who, since) in locks {
            if !list.iter().any(|h| h.node == node && h.who.socket == who.socket) {
                self.events.push(Event::Granted {
                    canvas: canvas.into(),
                    node: node.clone(),
                });
            }
            next.push(Held {
                node,
                who,
                since,
                last_active: Instant::now(),
                pending: None,
            });
        }
        *list = next;
        let mut out = Vec::new();
        self.broadcast(canvas, &mut out);
        out
    }

    pub fn list(&self, canvas: &str) -> Vec<Value> {
        self.canvases.get(canvas).map(|l| l.iter().map(public).collect()).unwrap_or_default()
    }

    /// Canvases with locks, and each lock's note, holder and start.
    pub fn held(&self) -> HeldNotes {
        let mut out: Vec<_> = self
            .canvases
            .iter()
            .filter(|(_, l)| !l.is_empty())
            .map(|(id, l)| (id.clone(), l.iter().map(|h| (h.node.clone(), h.who.name.clone(), h.since.clone())).collect()))
            .collect();
        out.sort_by(|a, b| a.0.cmp(&b.0));
        out
    }

    fn broadcast(&self, canvas: &str, out: &mut Vec<Send>) {
        out.push(Send::All(json!({ "t": "locks", "locks": self.list(canvas) }).to_string()));
    }

    fn grant(&mut self, canvas: &str, node: &str, who: &Who, out: &mut Vec<Send>) {
        self.canvases.entry(canvas.to_string()).or_default().push(Held {
            node: node.to_string(),
            who: who.clone(),
            since: (self.now)(),
            last_active: Instant::now(),
            pending: None,
        });
        self.events.push(Event::Granted {
            canvas: canvas.to_string(),
            node: node.to_string(),
        });
        self.broadcast(canvas, out);
    }

    fn release(&mut self, canvas: &str, node: &str, reason: Option<&str>, by: Option<&str>, out: &mut Vec<Send>) {
        let Some(list) = self.canvases.get_mut(canvas) else { return };
        let Some(i) = list.iter().position(|h| h.node == node) else { return };
        let held = list.remove(i);
        self.events.push(Event::Released {
            canvas: canvas.to_string(),
            node: node.to_string(),
            user_id: held.who.user_id.clone(),
            name: held.who.name.clone(),
        });
        let next = held.pending;
        if let Some(reason) = reason {
            let mut v = json!({ "t": "revoked", "node": node, "reason": reason });
            if let Some(b) = by.map(str::to_string).or_else(|| next.as_ref().map(|n| n.who.name.clone())) {
                v["by"] = json!(b);
            }
            out.push(to(&held.who, v));
        }
        match next {
            Some(n) if !n.who.read_only => {
                self.grant(canvas, node, &n.who, out);
                out.push(to(&n.who, json!({ "t": "granted", "node": node })));
            }
            _ => self.broadcast(canvas, out),
        }
    }

    /// A stateless message from a connection on a canvas.
    pub fn handle(&mut self, canvas: &str, who: &Who, raw: &str) -> Vec<Send> {
        let mut out = Vec::new();
        let Ok(msg) = serde_json::from_str::<Value>(raw) else { return out };
        let Some(t) = msg.get("t").and_then(Value::as_str) else { return out };
        if t == "hello" {
            out.push(to(who, json!({ "t": "welcome", "socketId": who.socket, "locks": self.list(canvas) })));
            return out;
        }
        let Some(node) = msg.get("node").and_then(Value::as_str).filter(|n| !n.is_empty()) else {
            return out;
        };
        let held = self.canvases.get(canvas).and_then(|l| l.iter().find(|h| h.node == node));
        let held_name = held.map(|h| h.who.name.clone());
        let mine = held.is_some_and(|h| h.who.socket == who.socket);
        let pending = held.is_some_and(|h| h.pending.is_some());
        let holder = held.map(|h| h.who.clone());
        let touch = |s: &mut Self| {
            if let Some(h) = s.canvases.get_mut(canvas).and_then(|l| l.iter_mut().find(|h| h.node == node)) {
                h.last_active = Instant::now();
            }
        };
        match t {
            "lock" => {
                if who.read_only {
                    out.push(to(who, json!({ "t": "denied", "node": node, "by": "" })));
                } else if held_name.is_some() && !mine {
                    out.push(to(who, json!({ "t": "denied", "node": node, "by": held_name })));
                } else {
                    if mine {
                        touch(self)
                    } else {
                        self.grant(canvas, node, who, &mut out)
                    }
                    out.push(to(who, json!({ "t": "granted", "node": node })));
                }
            }
            "unlock" if mine => self.release(canvas, node, None, None, &mut out),
            "touch" if mine => touch(self),
            "takeover" if !who.read_only && !mine => match holder {
                None => {
                    self.grant(canvas, node, who, &mut out);
                    out.push(to(who, json!({ "t": "granted", "node": node })));
                }
                Some(_) if pending => out.push(to(who, json!({ "t": "takeover-declined", "node": node, "by": held_name }))),
                Some(h) => {
                    if let Some(held) = self.canvases.get_mut(canvas).and_then(|l| l.iter_mut().find(|x| x.node == node)) {
                        held.pending = Some(Pending {
                            who: who.clone(),
                            until: Instant::now() + TAKEOVER,
                        });
                    }
                    out.push(to(
                        &h,
                        json!({ "t": "takeover-request", "node": node, "from": who.name, "ms": TAKEOVER.as_millis() as u64 }),
                    ));
                }
            },
            "answer" if mine && pending => {
                if msg.get("release").and_then(Value::as_bool) == Some(true) {
                    self.release(canvas, node, Some("takeover"), None, &mut out);
                } else if let Some(held) = self.canvases.get_mut(canvas).and_then(|l| l.iter_mut().find(|x| x.node == node))
                    && let Some(p) = held.pending.take()
                {
                    out.push(to(&p.who, json!({ "t": "takeover-declined", "node": node, "by": held.who.name })));
                }
            }
            "break" if !who.read_only && holder.is_some() && !mine => self.release(canvas, node, Some("break"), Some(&who.name), &mut out),
            _ => {}
        }
        out
    }

    /// A socket left the canvas: its requests lapse, its locks end.
    pub fn disconnect(&mut self, canvas: &str, gone: impl Fn(&Who) -> bool) -> Vec<Send> {
        let mut out = Vec::new();
        let Some(list) = self.canvases.get_mut(canvas) else { return out };
        for h in list.iter_mut() {
            if h.pending.as_ref().is_some_and(|p| gone(&p.who)) {
                h.pending = None;
            }
        }
        let mine: Vec<String> = list.iter().filter(|h| gone(&h.who)).map(|h| h.node.clone()).collect();
        for node in mine {
            self.release(canvas, &node, None, None, &mut out);
        }
        out
    }

    /// The canvas unloaded: its locks go without a word. True when it had any.
    pub fn unload(&mut self, canvas: &str) -> bool {
        self.canvases.remove(canvas).is_some_and(|l| !l.is_empty())
    }

    /// Idle locks end, unanswered take-overs go through.
    pub fn tick(&mut self, local: impl Fn(&str) -> bool) -> Vec<(String, Vec<Send>)> {
        let now = Instant::now();
        let mut all = Vec::new();
        let ids: Vec<String> = self.canvases.keys().filter(|id| local(id)).cloned().collect();
        for canvas in ids {
            let mut out = Vec::new();
            let due: Vec<(String, &'static str)> = self
                .canvases
                .get(&canvas)
                .map(|l| {
                    l.iter()
                        .filter_map(|h| {
                            if h.pending.as_ref().is_some_and(|p| now >= p.until) {
                                Some((h.node.clone(), "takeover"))
                            } else if now.duration_since(h.last_active) > IDLE {
                                Some((h.node.clone(), "idle"))
                            } else {
                                None
                            }
                        })
                        .collect()
                })
                .unwrap_or_default();
            for (node, reason) in due {
                self.release(&canvas, &node, Some(reason), None, &mut out);
            }
            if !out.is_empty() {
                all.push((canvas, out));
            }
        }
        all
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn who(conn: u64, name: &str) -> Who {
        Who {
            conn,
            socket: format!("s{conn}"),
            user_id: "u".into(),
            name: name.into(),
            read_only: false,
        }
    }

    fn kinds(out: &[Send]) -> Vec<String> {
        out.iter()
            .map(|s| match s {
                Send::To(c, p) => format!("{}:{}", c.conn, serde_json::from_str::<Value>(p).unwrap()["t"].as_str().unwrap()),
                Send::All(p) => format!("all:{}", serde_json::from_str::<Value>(p).unwrap()["t"].as_str().unwrap()),
            })
            .collect()
    }

    #[test]
    fn the_first_claim_wins_and_a_takeover_asks_the_holder() {
        let mut l = Locks::new(String::new);
        let (a, b) = (who(1, "Ann"), who(2, "Bea"));
        assert_eq!(kinds(&l.handle("C", &a, r#"{"t":"hello"}"#)), ["1:welcome"]);
        assert_eq!(kinds(&l.handle("C", &a, r#"{"t":"lock","node":"N"}"#)), ["all:locks", "1:granted"]);
        assert_eq!(kinds(&l.handle("C", &b, r#"{"t":"lock","node":"N"}"#)), ["2:denied"]);
        assert_eq!(kinds(&l.handle("C", &b, r#"{"t":"takeover","node":"N"}"#)), ["1:takeover-request"]);
        assert_eq!(kinds(&l.handle("C", &b, r#"{"t":"takeover","node":"N"}"#)), ["2:takeover-declined"]);
        assert_eq!(
            kinds(&l.handle("C", &a, r#"{"t":"answer","node":"N","release":true}"#)),
            ["1:revoked", "all:locks", "2:granted"]
        );
        assert_eq!(l.list("C")[0]["name"], "Bea");
        assert_eq!(kinds(&l.disconnect("C", |who| who.socket == "s2")), ["all:locks"]);
        assert!(l.list("C").is_empty());
        assert!(!l.unload("C"));
    }
}

#[cfg(test)]
mod expiry {
    use super::*;

    #[test]
    fn idle_and_takeover_deadlines_release_the_previous_editor() {
        let mut locks = Locks::new(String::new);
        let identity = |conn| Who {
            conn,
            socket: format!("s{conn}"),
            user_id: format!("u{conn}"),
            name: format!("editor{conn}"),
            read_only: false,
        };
        let (a, b) = (identity(1), identity(2));
        locks.handle("C", &a, r#"{"t":"lock","node":"N"}"#);
        locks.handle("C", &b, r#"{"t":"takeover","node":"N"}"#);
        locks.canvases.get_mut("C").unwrap()[0].pending.as_mut().unwrap().until = Instant::now();
        assert_eq!(locks.tick(|_| true).len(), 1);
        assert_eq!(locks.list("C")[0]["name"], "editor2");
        locks.canvases.get_mut("C").unwrap()[0].last_active = Instant::now() - IDLE;
        assert_eq!(locks.tick(|_| true).len(), 1);
        assert!(locks.list("C").is_empty());
    }
}
