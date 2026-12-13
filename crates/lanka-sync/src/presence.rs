//! Presence comes from the account (core `presenceUser`): names can't be faked, a socket speaks only for its own clients, and a
//! state past 16 KB is someone sending more than an engine ever relays, so only its name goes on.

use crate::awareness::Entry;
use serde_json::{Map, Value, json};
use std::collections::HashSet;

/// core `PERSON_COLORS`.
pub const PERSON_COLORS: [&str; 10] = [
    "#e1292f", "#c54f07", "#926e08", "#278457", "#0e8375", "#0076d1", "#3e63dd", "#8e4ec6", "#d22d96", "#956c49",
];

const MAX_PRESENCE_BYTES: usize = 16 * 1024;

/// A string's length as JavaScript counts it (UTF-16 units).
fn js_len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// core `colorFor`: `h = (h * 31 + c.charCodeAt(0)) | 0` over the id's code points.
pub fn color_for(id: &str) -> &'static str {
    let mut h: i32 = 0;
    for c in id.chars() {
        let mut units = [0u16; 2];
        let first = c.encode_utf16(&mut units)[0];
        h = h.wrapping_mul(31).wrapping_add(first as i32);
    }
    PERSON_COLORS[(h.unsigned_abs() as usize) % PERSON_COLORS.len()]
}

pub fn presence_user(id: &str, name: &str) -> Value {
    let color = color_for(id);
    json!({ "id": id, "name": name, "color": color, "colorLight": format!("{color}33") })
}

/// The host's `beforeHandleAwareness`: drops other sockets' clients, caps states and writes the account's name in.
pub fn guard(entries: Vec<Entry>, others: &HashSet<u64>, user: Option<&Value>) -> Vec<Entry> {
    let mut out = Vec::new();
    for mut e in entries {
        if others.contains(&e.client) {
            continue;
        }
        if let Some(state) = e.state.as_mut() {
            let Some(obj) = state.as_object_mut() else {
                out.push(e);
                continue;
            };
            if js_len(&Value::Object(obj.clone()).to_string()) > MAX_PRESENCE_BYTES {
                *obj = Map::new();
            }
            if let Some(user) = user {
                obj.insert("user".into(), user.clone());
            }
        }
        out.push(e);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn colours_match_core() {
        // core colorFor of the same ids
        assert_eq!(color_for("ann"), COLOURS_FROM_CORE[0]);
        assert_eq!(color_for("B3A-1"), COLOURS_FROM_CORE[1]);
        assert_eq!(color_for("x"), COLOURS_FROM_CORE[2]);
    }

    const COLOURS_FROM_CORE: [&str; 3] = ["#8e4ec6", "#3e63dd", "#e1292f"];

    #[test]
    fn guarded_states() {
        let user = presence_user("u1", "Ann");
        let entries = vec![
            Entry {
                client: 1,
                clock: 1,
                state: Some(json!({ "cursor": 3, "user": { "name": "Mallory" } })),
            },
            Entry {
                client: 2,
                clock: 1,
                state: Some(json!({})),
            },
            Entry {
                client: 3,
                clock: 1,
                state: Some(json!({ "big": "x".repeat(20_000) })),
            },
            Entry {
                client: 4,
                clock: 2,
                state: None,
            },
        ];
        let others: HashSet<u64> = [2].into();
        let out = guard(entries, &others, Some(&user));
        assert_eq!(out.iter().map(|e| e.client).collect::<Vec<_>>(), [1, 3, 4]);
        assert_eq!(out[0].state, Some(json!({ "cursor": 3, "user": user })));
        assert_eq!(out[1].state, Some(json!({ "user": user })));
        assert_eq!(out[2].state, None);
    }
}
