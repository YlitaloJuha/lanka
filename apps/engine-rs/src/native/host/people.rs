//! Publishing turns the engine's own person into the host account: core `mapPerson` (the project doc) and
//! `mapPersonInCanvas` (mentions in a canvas's pages and fields).

use crate::native::canvas::doc::{any_of, apply_folder_doc, folder_doc_from_ydoc, value_of};
use serde_json::{Map, Value};
use yrs::types::ToJson;
use yrs::{Array, ArrayRef, Doc, Map as _, MapRef, Out, ReadTxn, Transact, TransactionMut};

const PERSON_KEYS: [&str; 4] = ["by", "createdBy", "to", "id"];
pub const ORIGIN_PROJECT: &str = "lanka:project";

/// core `swapMentions`.
fn swap_mentions(t: &str, from: &str, to: &str) -> String {
    t.replace(&format!("](user:{from})"), &format!("](user:{to})"))
}

/// core `swapPerson`: mentions moved deep; `keys` hold person ids. None when unchanged.
fn swap_person(v: &Value, from: &str, to: &str, keys: &[&str]) -> Option<Value> {
    match v {
        Value::String(s) => {
            let n = swap_mentions(s, from, to);
            (n != *s).then_some(Value::String(n))
        }
        Value::Array(a) => {
            let out: Vec<Option<Value>> = a.iter().map(|x| swap_person(x, from, to, keys)).collect();
            out.iter()
                .any(Option::is_some)
                .then(|| Value::Array(out.into_iter().zip(a).map(|(n, o)| n.unwrap_or_else(|| o.clone())).collect()))
        }
        Value::Object(o) => {
            let mut changed = false;
            let out: Map<String, Value> = o
                .iter()
                .map(|(k, x)| {
                    let y = if keys.contains(&k.as_str()) && x.as_str() == Some(from) {
                        Some(Value::String(to.into()))
                    } else {
                        swap_person(x, from, to, keys)
                    };
                    changed |= y.is_some();
                    (k.clone(), y.unwrap_or_else(|| x.clone()))
                })
                .collect();
            changed.then_some(Value::Object(out))
        }
        _ => None,
    }
}

/// A plain value (not a shared type) as JSON.
fn plain<T: ReadTxn>(v: &Out, txn: &T) -> Option<Value> {
    match v {
        Out::Any(a) => Some(value_of(a)),
        Out::YMap(_) | Out::YArray(_) | Out::YText(_) | Out::YXmlElement(_) | Out::YXmlFragment(_) | Out::YXmlText(_) | Out::YDoc(_) | Out::UndefinedRef(_) => {
            let _ = txn;
            None
        }
    }
}

fn remap(txn: &mut TransactionMut, map: &MapRef, swap: &dyn Fn(&Value) -> Option<Value>) -> bool {
    let entries: Vec<(String, Value)> = map.iter(txn).filter_map(|(k, v)| Some((k.to_string(), plain(&v, txn)?))).collect();
    let mut changed = false;
    for (k, v) in entries {
        if let Some(n) = swap(&v) {
            map.insert(txn, k, any_of(&n));
            changed = true;
        }
    }
    changed
}

fn relist(txn: &mut TransactionMut, list: &ArrayRef, swap: &dyn Fn(&Value) -> Option<Value>) -> bool {
    let items: Vec<Option<Value>> = list.iter(txn).map(|v| plain(&v, txn)).collect();
    let mut changed = false;
    for (i, v) in items.into_iter().enumerate() {
        let Some(n) = v.as_ref().and_then(swap) else { continue };
        list.remove(txn, i as u32);
        list.insert(txn, i as u32, any_of(&n));
        changed = true;
    }
    changed
}

/// core `splitKey`: `<canvas>/<node>/<who>/<what>`.
fn split_key(key: &str) -> Option<(&str, &str, &str, &str)> {
    let mut it = key.splitn(4, '/');
    let (c, n, w, what) = (it.next()?, it.next()?, it.next()?, it.next()?);
    (!c.is_empty() && !n.is_empty() && !w.is_empty()).then_some((c, n, w, what))
}

/// core `mapPerson`: every trace of `from` in a project doc moved to `to`. True when anything changed.
pub fn map_person(doc: &Doc, from: &str, to: &str) -> bool {
    if from == to {
        return false;
    }
    let swap = |v: &Value| swap_person(v, from, to, &PERSON_KEYS);
    let (meta, canvases, milestones, comments, votes, agreements, reviews, updates, notices) = (
        doc.get_or_insert_map("meta"),
        doc.get_or_insert_map("canvases"),
        doc.get_or_insert_map("milestones"),
        doc.get_or_insert_map("comments"),
        doc.get_or_insert_map("votes"),
        doc.get_or_insert_map("agreements"),
        doc.get_or_insert_map("reviews"),
        doc.get_or_insert_array("updates"),
        doc.get_or_insert_array("notices"),
    );
    let mut txn = doc.transact_mut_with(ORIGIN_PROJECT);
    let mut changed = remap(&mut txn, &milestones, &swap) | remap(&mut txn, &canvases, &swap) | remap(&mut txn, &meta, &swap);
    let threads: Vec<MapRef> = comments
        .iter(&txn)
        .filter_map(|(_, v)| match v {
            Out::YMap(m) => Some(m),
            _ => None,
        })
        .collect();
    for t in threads {
        let fields: Vec<(String, Value)> = t
            .iter(&txn)
            .filter(|(k, _)| *k != "comments" && *k != "ask")
            .filter_map(|(k, v)| Some((k.to_string(), plain(&v, &txn)?)))
            .collect();
        for (k, v) in fields {
            if let Some(n) = swap(&v) {
                t.insert(&mut txn, k, any_of(&n));
                changed = true;
            }
        }
        if let Some(Out::YArray(list)) = t.get(&txn, "comments") {
            changed |= relist(&mut txn, &list, &swap);
        }
    }
    for map in [&votes, &agreements, &reviews] {
        let keys: Vec<(String, Out)> = map.iter(&txn).map(|(k, v)| (k.to_string(), v)).collect();
        for (key, v) in keys {
            let Some((c, n, who, what)) = split_key(&key) else { continue };
            if who != from {
                continue;
            }
            let moved = format!("{c}/{n}/{to}/{what}");
            map.remove(&mut txn, &key);
            if map.get(&txn, &moved).is_none()
                && let Some(p) = plain(&v, &txn).or_else(|| Some(v.to_json(&txn)).map(|a| value_of(&a)))
            {
                map.insert(&mut txn, moved, any_of(&p));
            }
            changed = true;
        }
    }
    changed |= relist(&mut txn, &updates, &swap);
    changed |= relist(&mut txn, &notices, &swap);
    changed
}

/// core `mapPersonInCanvas`: mentions of `from` in a canvas's pages and fields point at `to`. True when any changed.
pub fn map_person_in_canvas(doc: &Doc, from: &str, to: &str, origin: &str) -> bool {
    if from == to {
        return false;
    }
    let old = format!("](user:{from})");
    let folder = folder_doc_from_ydoc(doc, "1970-01-01T00:00:00Z");
    let text = serde_json::to_string(&Value::Object(folder.manifest.clone())).unwrap_or_default();
    if !text.contains(&old) && !folder.bodies.values().any(|b| b.contains(&old)) {
        return false;
    }
    let mut next = folder.clone();
    if let Some(Value::Object(m)) = swap_person(&Value::Object(folder.manifest.clone()), from, to, &[]) {
        next.manifest = m;
    }
    for b in next.bodies.values_mut() {
        *b = swap_mentions(b, from, to);
    }
    apply_folder_doc(doc, &next, origin);
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    use yrs::WriteTxn;

    #[test]
    fn a_person_moves_to_their_host_account() {
        let doc = Doc::new();
        {
            let mut txn = doc.transact_mut();
            let canvases = txn.get_or_insert_map("canvases");
            canvases.insert(
                &mut txn,
                "c1",
                any_of(&serde_json::json!({ "title": "T", "createdBy": "me", "note": "hi @[Me](user:me)" })),
            );
            let votes = txn.get_or_insert_map("votes");
            votes.insert(&mut txn, "c1/n1/me/up", any_of(&serde_json::json!({ "at": "x" })));
            let reviews = txn.get_or_insert_map("reviews");
            reviews.insert(&mut txn, "c1/n1/me/r1", any_of(&serde_json::json!({ "at": "x" })));
        }
        assert!(map_person(&doc, "me", "acc"));
        let txn = doc.transact();
        let c = txn.get_map("canvases").unwrap().get(&txn, "c1").unwrap().to_json(&txn);
        assert_eq!(
            value_of(&c),
            serde_json::json!({ "title": "T", "createdBy": "acc", "note": "hi @[Me](user:acc)" })
        );
        assert!(txn.get_map("votes").unwrap().get(&txn, "c1/n1/acc/up").is_some());
        assert!(txn.get_map("reviews").unwrap().get(&txn, "c1/n1/acc/r1").is_some());
        drop(txn);
        assert!(!map_person(&doc, "me", "acc"));
    }

    #[test]
    fn a_person_moves_in_milestones_threads_resolutions_and_agreements_and_their_mentions_with_them() {
        use crate::native::comments::doc::{CommentInput, ThreadInput, add_comment, add_thread, resolve_thread, thread_of};
        use crate::native::tracking::docs::{Patch, add_milestone, close_milestone, milestones_of};
        let at = "2026-11-01T10:00:00.000Z";
        let doc = crate::native::canvas::doc::new_doc();
        {
            let mut txn = doc.transact_mut();
            let canvases = txn.get_or_insert_map("canvases");
            canvases.insert(
                &mut txn,
                "C1",
                any_of(&serde_json::json!({ "title": "One", "folder": "one", "createdBy": "me", "createdAt": at })),
            );
            let agreements = txn.get_or_insert_map("agreements");
            agreements.insert(&mut txn, "C1/N1/me/api", any_of(&serde_json::json!({ "hash": "h", "at": at })));
        }
        let m = add_milestone(
            &doc,
            &Patch {
                name: Some("A"),
                ..Default::default()
            },
            Some("me"),
            at,
        )
        .unwrap();
        close_milestone(&doc, &m, at, (Some("me".into()), "Ann".into())).unwrap();
        let comment = CommentInput {
            by: "me".into(),
            name: Some("Ann".into()),
            text: "Ask @[Ann](user:me) and @[Bea](user:bea)".into(),
            ..Default::default()
        };
        let (thread, _) = add_thread(
            &doc,
            &ThreadInput {
                comment,
                canvas_id: "C1".into(),
                node_id: "N1".into(),
                ..Default::default()
            },
            at,
        )
        .unwrap();
        add_comment(
            &doc,
            &thread,
            &CommentInput {
                by: "bea".into(),
                text: "Sure".into(),
                ..Default::default()
            },
            at,
        )
        .unwrap();
        resolve_thread(&doc, &thread, ("me", "Ann"), at).unwrap();

        assert!(map_person(&doc, "me", "acc"));
        let milestone = &milestones_of(&doc)[0];
        assert_eq!(
            (milestone.created_by.as_deref(), milestone.closed_by.clone()),
            (Some("acc"), Some((Some("acc".into()), "Ann".into())))
        );
        let t = thread_of(&doc, &thread).unwrap();
        assert_eq!(
            t.comments.iter().map(|c| (c.by.as_str(), c.text.as_str())).collect::<Vec<_>>(),
            vec![("acc", "Ask @[Ann](user:acc) and @[Bea](user:bea)"), ("bea", "Sure")]
        );
        assert_eq!(t.resolved.unwrap().by, "acc");
        let txn = doc.transact();
        let keys: Vec<String> = txn.get_map("agreements").unwrap().keys(&txn).map(str::to_string).collect();
        assert_eq!(keys, vec!["C1/N1/acc/api"]);
    }

    #[test]
    fn publishing_rewrites_mentions_in_a_canvas_pages_and_fields_and_nothing_else() {
        use crate::native::canvas::format::{FolderDoc, decode_manifest};
        use yrs::Map;
        let manifest = decode_manifest(
            &serde_json::json!({ "id": "C", "title": "Plan", "createdAt": "2026-01-01T00:00:00Z", "updatedAt": "2026-01-01T00:00:00Z",
                "blocks": [{ "id": "N1", "x": 1, "createdAt": "2026-01-01T00:00:00Z", "updatedAt": "2026-01-01T00:00:00Z", "text": { "title": "Hi" } }] }),
            "2026-01-01T00:00:00Z",
        )
        .unwrap();
        let body = "Ask @[Ann](user:local) or @[Bea](user:bea)\n<!-- page -->\n@[Ann](user:local) again";
        let doc = crate::native::canvas::doc::new_doc();
        apply_folder_doc(
            &doc,
            &FolderDoc {
                manifest,
                bodies: [("N1".to_string(), body.to_string())].into(),
            },
            ORIGIN_PROJECT,
        );
        {
            let nodes = doc.get_or_insert_map("nodes");
            let mut txn = doc.transact_mut();
            let Some(Out::YMap(node)) = nodes.get(&txn, "N1") else { panic!("a node") };
            node.insert(&mut txn, "owner", "@[Ann](user:local)");
            node.insert(
                &mut txn,
                "shapes",
                any_of(&serde_json::json!([{ "id": "s1", "owner": "@[Ann](user:local)", "label": "local" }])),
            );
        }
        assert!(map_person_in_canvas(&doc, "local", "acct", ORIGIN_PROJECT));
        let back = folder_doc_from_ydoc(&doc, "2026-01-01T00:00:00Z");
        assert_eq!(
            back.bodies["N1"],
            "Ask @[Ann](user:acct) or @[Bea](user:bea)\n<!-- page -->\n@[Ann](user:acct) again"
        );
        let nodes = doc.get_or_insert_map("nodes");
        let txn = doc.transact();
        let Some(Out::YMap(node)) = nodes.get(&txn, "N1") else { panic!("a node") };
        assert_eq!(plain(&node.get(&txn, "owner").unwrap(), &txn), Some(Value::from("@[Ann](user:acct)")));
        assert_eq!(
            plain(&node.get(&txn, "shapes").unwrap(), &txn),
            Some(serde_json::json!([{ "id": "s1", "owner": "@[Ann](user:acct)", "label": "local" }]))
        );
        drop(txn);
        assert!(!map_person_in_canvas(&doc, "local", "acct", ORIGIN_PROJECT));
    }
}
