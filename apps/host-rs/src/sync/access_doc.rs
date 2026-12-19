//! The access doc (`access:<p>`), as core's `writeAccess` lays it out; the host alone writes it, engines open it read-only.
//!
//!   meta     Y.Map  name: the project's name; team and teamId: its team on the host
//!   members  Y.Map  account id → { name, role } (plain; docs from before kept an email, which the host drops)
//!
//! Only what differs changes, so an engine holding an older state merges to the host's list.

use crate::access::store::Person;
use crate::base::{is_safe_id, js_trim, limits};
use std::collections::HashMap;
use std::sync::Arc;
use yrs::{Any, Doc, Map, Out, Transact};

pub struct ProjectAccess {
    pub name: String,
    pub team: Option<String>,
    pub team_id: Option<String>,
    pub members: Vec<Person>,
}

fn clip(s: &str) -> String {
    let t = js_trim(s);
    let t = if t.is_empty() { "Someone" } else { t };
    String::from_utf16_lossy(&t.encode_utf16().take(limits::TITLE).collect::<Vec<u16>>())
}

fn str_of(v: Option<Out>) -> Option<String> {
    match v {
        Some(Out::Any(Any::String(s))) => Some(s.to_string()),
        _ => None,
    }
}

/// A member as the doc holds it: its name and role, and whether it still carries an email.
fn member_of(v: Option<Out>) -> Option<(Option<String>, Option<String>, bool)> {
    match v {
        Some(Out::Any(Any::Map(m))) => {
            let s = |k: &str| match m.get(k) {
                Some(Any::String(s)) => Some(s.to_string()),
                _ => None,
            };
            Some((s("name"), s("role"), m.contains_key("email")))
        }
        _ => None,
    }
}

/// Writes the host's view of a project into its access doc; true when anything changed.
pub fn write_access(doc: &Doc, access: &ProjectAccess) -> bool {
    let meta = doc.get_or_insert_map("meta");
    let members = doc.get_or_insert_map("members");
    let name = js_trim(&access.name).to_string();
    let team = access.team.as_deref().map(|t| js_trim(t).to_string());
    let want: Vec<(String, String, String)> = access
        .members
        .iter()
        .filter(|m| is_safe_id(&m.id))
        .map(|m| (m.id.clone(), clip(&m.name), m.role.clone()))
        .collect();
    let (gone, changed, meta_same) = {
        let txn = doc.transact();
        let gone: Vec<String> = members
            .keys(&txn)
            .filter(|k| !want.iter().any(|(id, _, _)| id == k))
            .map(String::from)
            .collect();
        let changed: Vec<&(String, String, String)> = want
            .iter()
            .filter(|(id, n, r)| !matches!(member_of(members.get(&txn, id)), Some((Some(hn), Some(hr), false)) if &hn == n && &hr == r))
            .collect();
        let meta_same = str_of(meta.get(&txn, "name")).as_deref() == Some(name.as_str())
            && str_of(meta.get(&txn, "team")) == team
            && str_of(meta.get(&txn, "teamId")) == access.team_id;
        (gone, changed.into_iter().cloned().collect::<Vec<_>>(), meta_same)
    };
    if meta_same && gone.is_empty() && changed.is_empty() {
        return false;
    }
    let mut txn = doc.transact_mut_with("lanka:host");
    if str_of(meta.get(&txn, "name")).as_deref() != Some(name.as_str()) {
        meta.insert(&mut txn, "name", name.as_str());
    }
    for (key, value) in [("team", team.as_deref()), ("teamId", access.team_id.as_deref())] {
        if str_of(meta.get(&txn, key)).as_deref() != value {
            if let Some(value) = value {
                meta.insert(&mut txn, key, value);
            } else {
                meta.remove(&mut txn, key);
            }
        }
    }
    for id in gone {
        members.remove(&mut txn, &id);
    }
    for (id, n, r) in changed {
        let value: HashMap<String, Any> = [
            ("name".to_string(), Any::String(Arc::from(n.as_str()))),
            ("role".to_string(), Any::String(Arc::from(r.as_str()))),
        ]
        .into();
        members.insert(&mut txn, id.as_str(), Any::Map(Arc::new(value)));
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    use yrs::updates::decoder::Decode;
    use yrs::{ReadTxn, StateVector, Update};

    fn person(id: &str, name: &str, role: &str) -> Person {
        Person {
            id: id.into(),
            name: name.into(),
            role: role.into(),
        }
    }

    fn any_json(a: &Any) -> serde_json::Value {
        match a {
            Any::String(s) => serde_json::Value::String(s.to_string()),
            Any::Map(m) => serde_json::Value::Object(m.iter().map(|(k, v)| (k.clone(), any_json(v))).collect()),
            Any::Bool(b) => serde_json::Value::Bool(*b),
            Any::Null | Any::Undefined => serde_json::Value::Null,
            other => serde_json::Value::String(format!("{other:?}")),
        }
    }

    fn read(doc: &Doc) -> serde_json::Value {
        let (meta, members) = (doc.get_or_insert_map("meta"), doc.get_or_insert_map("members"));
        let txn = doc.transact();
        let to = |m: &yrs::MapRef| any_json(&yrs::types::ToJson::to_json(m, &txn));
        serde_json::json!({ "meta": to(&meta), "members": to(&members) })
    }

    #[test]
    fn only_what_differs_changes() {
        let doc = Doc::new();
        let access = ProjectAccess {
            name: "Rocket".into(),
            team: Some("Team".into()),
            team_id: Some("team-1".into()),
            members: vec![person("ann", "Ann", "owner"), person("bea", "  ", "editor")],
        };
        assert!(write_access(&doc, &access));
        assert!(!write_access(&doc, &access), "nothing differs");
        assert_eq!(
            read(&doc),
            serde_json::json!({ "meta": { "name": "Rocket", "team": "Team", "teamId":"team-1" }, "members": { "ann": { "name": "Ann", "role": "owner" }, "bea": { "name": "Someone", "role": "editor" } } })
        );
        let less = ProjectAccess {
            name: "Rocket".into(),
            team: None,
            team_id: None,
            members: vec![person("ann", "Ann", "owner")],
        };
        assert!(write_access(&doc, &less));
        assert_eq!(
            read(&doc),
            serde_json::json!({ "meta": { "name": "Rocket" }, "members": { "ann": { "name": "Ann", "role": "owner" } } })
        );
    }

    #[test]
    fn an_old_email_is_dropped() {
        let doc = Doc::new();
        {
            let members = doc.get_or_insert_map("members");
            let mut txn = doc.transact_mut();
            let old: HashMap<String, Any> = [
                ("name".into(), Any::from("Ann")),
                ("role".into(), Any::from("owner")),
                ("email".into(), Any::from("a@x")),
            ]
            .into();
            members.insert(&mut txn, "ann", Any::Map(Arc::new(old)));
        }
        let access = ProjectAccess {
            name: "P".into(),
            team: None,
            team_id: None,
            members: vec![person("ann", "Ann", "owner")],
        };
        assert!(write_access(&doc, &access));
        assert_eq!(read(&doc)["members"]["ann"], serde_json::json!({ "name": "Ann", "role": "owner" }));
        // The state goes through Yjs's own encoding unchanged
        let bytes = doc.transact().encode_state_as_update_v1(&StateVector::default());
        let copy = Doc::new();
        copy.transact_mut().apply_update(Update::decode_v1(&bytes).unwrap()).unwrap();
        assert_eq!(read(&copy), read(&doc));
    }
}
