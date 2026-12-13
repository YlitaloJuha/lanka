//! A doc's awareness as y-protocols keeps it on the server (no state of its own): each client's clock, JSON state and when it was
//! last heard. Updates are `[n, (client, clock, JSON)…]`; a `null` state removes a client. States not renewed for 30 s time out.

use crate::protocol::{DecodeError, Decoder, Encoder};
use serde_json::Value;
use std::collections::HashMap;
use std::time::{Duration, Instant};

pub const OUTDATED: Duration = Duration::from_secs(30);

/// One entry of an update: a client, its clock and its state (None: removed).
#[derive(Debug, Clone, PartialEq)]
pub struct Entry {
    pub client: u64,
    pub clock: u64,
    pub state: Option<Value>,
}

pub fn decode(update: &[u8]) -> Result<Vec<Entry>, DecodeError> {
    let mut d = Decoder::new(update);
    let n = d.var_uint()?;
    let mut out = Vec::new();
    for _ in 0..n {
        let client = d.var_uint()?;
        let clock = d.var_uint()?;
        let text = d.var_string()?;
        let state: Value = serde_json::from_str(&text).map_err(|_| DecodeError)?;
        out.push(Entry {
            client,
            clock,
            state: if state.is_null() { None } else { Some(state) },
        });
    }
    Ok(out)
}

pub fn encode(entries: &[Entry]) -> Vec<u8> {
    let mut e = Encoder::new();
    e.var_uint(entries.len() as u64);
    for entry in entries {
        e.var_uint(entry.client).var_uint(entry.clock);
        e.var_string(&entry.state.as_ref().map(|s| s.to_string()).unwrap_or_else(|| "null".into()));
    }
    e.done()
}

#[derive(Debug, Default, PartialEq)]
pub struct Changes {
    pub added: Vec<u64>,
    pub updated: Vec<u64>,
    pub removed: Vec<u64>,
}

impl Changes {
    pub fn all(&self) -> Vec<u64> {
        self.added.iter().chain(&self.updated).chain(&self.removed).copied().collect()
    }

    pub fn is_empty(&self) -> bool {
        self.added.is_empty() && self.updated.is_empty() && self.removed.is_empty()
    }
}

#[derive(Default)]
pub struct Awareness {
    states: HashMap<u64, Value>,
    meta: HashMap<u64, (u64, Instant)>,
}

impl Awareness {
    pub fn has_states(&self) -> bool {
        !self.states.is_empty()
    }

    pub fn clients(&self) -> Vec<u64> {
        self.states.keys().copied().collect()
    }

    /// y-protocols `applyAwarenessUpdate`.
    pub fn apply(&mut self, entries: Vec<Entry>, now: Instant) -> Changes {
        let mut changes = Changes::default();
        for Entry { client, clock, state } in entries {
            let known = self.meta.get(&client).map(|m| m.0);
            let current = known.unwrap_or(0);
            if current < clock || (current == clock && state.is_none() && self.states.contains_key(&client)) {
                match &state {
                    None => self.states.remove(&client),
                    Some(s) => self.states.insert(client, s.clone()),
                };
                self.meta.insert(client, (clock, now));
                match (known, &state) {
                    (None, Some(_)) => changes.added.push(client),
                    (Some(_), None) => changes.removed.push(client),
                    (_, Some(_)) => changes.updated.push(client),
                    (None, None) => {}
                }
            }
        }
        changes
    }

    /// y-protocols `removeAwarenessStates` for other clients (their clocks stay).
    pub fn remove(&mut self, clients: &[u64]) -> Vec<u64> {
        clients.iter().copied().filter(|c| self.states.remove(c).is_some()).collect()
    }

    /// Clients not heard from for 30 s.
    pub fn outdated(&self, now: Instant) -> Vec<u64> {
        self.meta
            .iter()
            .filter(|(c, (_, at))| self.states.contains_key(c) && now.duration_since(*at) >= OUTDATED)
            .map(|(c, _)| *c)
            .collect()
    }

    /// An update naming these clients, as `encodeAwarenessUpdate` writes it.
    pub fn update_for(&self, clients: &[u64]) -> Vec<u8> {
        let entries: Vec<Entry> = clients
            .iter()
            .map(|c| Entry {
                client: *c,
                clock: self.meta.get(c).map(|m| m.0).unwrap_or(0),
                state: self.states.get(c).cloned(),
            })
            .collect();
        encode(&entries)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn entry(client: u64, clock: u64, state: Option<Value>) -> Entry {
        Entry { client, clock, state }
    }

    #[test]
    fn clocks_decide_and_null_removes() {
        let mut a = Awareness::default();
        let now = Instant::now();
        assert_eq!(a.apply(vec![entry(1, 1, Some(json!({ "x": 1 })))], now).added, [1]);
        assert!(a.apply(vec![entry(1, 1, Some(json!({ "x": 2 })))], now).is_empty(), "an old clock is ignored");
        assert_eq!(a.apply(vec![entry(1, 2, Some(json!({ "x": 2 })))], now).updated, [1]);
        assert_eq!(a.apply(vec![entry(1, 2, None)], now).removed, [1], "null at the same clock removes");
        assert!(!a.has_states());
        let bytes = a.update_for(&[1]);
        assert_eq!(decode(&bytes).unwrap(), [entry(1, 2, None)]);
    }

    #[test]
    fn states_time_out() {
        let mut a = Awareness::default();
        let then = Instant::now();
        a.apply(vec![entry(7, 1, Some(json!({})))], then);
        assert!(a.outdated(then).is_empty());
        assert_eq!(a.outdated(then + OUTDATED), [7]);
        assert_eq!(a.remove(&[7, 8]), [7]);
    }

    #[test]
    fn a_js_update_decodes() {
        // new Awareness(doc) with clientID 5 and state { user: { name: 'Ann' } }, encodeAwarenessUpdate(a, [5])
        let mut e = Encoder::new();
        e.var_uint(1).var_uint(5).var_uint(1).var_string(r#"{"user":{"name":"Ann"}}"#);
        assert_eq!(decode(&e.buf).unwrap(), [entry(5, 1, Some(json!({ "user": { "name": "Ann" } })))]);
        assert_eq!(encode(&decode(&e.buf).unwrap()), e.buf);
    }
}
