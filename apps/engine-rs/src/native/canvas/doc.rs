//! A canvas's live doc (core `canvases/ydoc.ts`): `meta` holds canvas.json's top-level facts, `nodes` a map per node
//! (plain values; a note's pages in `pages`, a list of texts), `groups` plain objects, `lanka` the generation. The folder
//! goes in as a minimal diff (`applyFolderDoc`) and comes out decoded (`folderDocFromYDoc`).

use super::format::{self, FolderDoc, TEXT_NODE, jnum};
use crate::native::text::{is_safe_id, stable_stringify};
use serde_json::{Map as JMap, Value};
use std::collections::HashMap;
use std::sync::Arc;
use yrs::types::text::TextPrelim;
use yrs::{Any, Array, ArrayPrelim, ArrayRef, Doc, GetString, Map, MapPrelim, MapRef, Out, ReadTxn, Text, TextRef, Transact, TransactionMut};

pub const ORIGIN_DISK: &str = "lanka:disk";
pub const ORIGIN_SERVER: &str = "lanka:server";

/// A doc as Yjs keeps them: text positions in UTF-16 units.
pub fn new_doc() -> Doc {
    Doc::with_options(yrs::Options {
        offset_kind: yrs::OffsetKind::Utf16,
        ..yrs::Options::default()
    })
}

pub fn any_of(v: &Value) -> Any {
    match v {
        Value::Null => Any::Null,
        Value::Bool(b) => Any::Bool(*b),
        Value::Number(n) => match n.as_i64() {
            Some(i) => Any::from(i),
            None => Any::from(n.as_f64().unwrap_or(0.0)),
        },
        Value::String(s) => Any::from(s.as_str()),
        Value::Array(a) => Any::Array(a.iter().map(any_of).collect::<Vec<_>>().into()),
        Value::Object(m) => Any::Map(Arc::new(m.iter().map(|(k, v)| (k.clone(), any_of(v))).collect::<HashMap<_, _>>())),
    }
}

pub fn value_of(a: &Any) -> Value {
    match a {
        Any::Null | Any::Undefined => Value::Null,
        Any::Bool(b) => Value::Bool(*b),
        Any::Number(yrs::any::Number::Int(i)) => Value::from(*i),
        Any::Number(yrs::any::Number::Float(f)) => jnum(*f),
        Any::String(s) => Value::String(s.to_string()),
        Any::Buffer(_) => Value::Null,
        Any::Array(a) => Value::Array(a.iter().map(value_of).collect()),
        Any::Map(m) => Value::Object(m.iter().map(|(k, v)| (k.clone(), value_of(v))).collect()),
    }
}

/// core `deepEqual`: the same canonical JSON.
fn deep_equal(a: &Value, b: &Value) -> bool {
    a == b || stable_stringify(a) == stable_stringify(b)
}

fn plain(out: Option<Out>) -> Option<Value> {
    match out? {
        Out::Any(a) => Some(value_of(&a)),
        _ => None,
    }
}

fn map_json<T: ReadTxn>(m: &MapRef, txn: &T, skip: &[&str]) -> JMap<String, Value> {
    m.iter(txn)
        .filter(|(k, _)| !skip.contains(k))
        .filter_map(|(k, v)| plain(Some(v)).map(|v| (k.to_string(), v)))
        .collect()
}

fn pages_of<T: ReadTxn>(node: &MapRef, txn: &T) -> Option<Vec<String>> {
    match node.get(txn, "pages")? {
        Out::YArray(a) => Some(
            a.iter(txn)
                .map(|p| if let Out::YText(t) = p { t.get_string(txn) } else { String::new() })
                .collect(),
        ),
        _ => None,
    }
}

/// `folderDocFromYDoc`.
pub fn folder_doc_from_ydoc(doc: &Doc, fallback: &str) -> FolderDoc {
    let meta = doc.get_or_insert_map("meta");
    let nodes = doc.get_or_insert_map("nodes");
    let groups = doc.get_or_insert_map("groups");
    let txn = doc.transact();
    let mut bodies = std::collections::BTreeMap::new();
    let mut blocks = Vec::new();
    for (id, v) in nodes.iter(&txn) {
        let Out::YMap(node) = v else { continue };
        if !is_safe_id(id) {
            continue;
        }
        let mut fields = JMap::new();
        fields.insert("id".into(), Value::from(id));
        fields.extend(map_json(&node, &txn, &["pages"]));
        let ty = fields.get("type").and_then(Value::as_str);
        if ty.is_none() || ty == Some(TEXT_NODE) {
            bodies.insert(
                id.to_string(),
                format::join_pages(&pages_of(&node, &txn).unwrap_or_else(|| vec![String::new()])),
            );
        }
        blocks.push(Value::Object(fields));
    }
    let group_list: Vec<Value> = groups
        .iter(&txn)
        .filter_map(|(id, v)| {
            let mut g = plain(Some(v))?.as_object()?.clone();
            g.insert("id".into(), Value::from(id));
            Some(Value::Object(g))
        })
        .collect();
    let mut raw = map_json(&meta, &txn, &[]);
    raw.insert("groups".into(), Value::Array(group_list));
    raw.insert("blocks".into(), Value::Array(blocks));
    FolderDoc {
        manifest: format::decode_manifest(&Value::Object(raw), fallback).expect("an object"),
        bodies,
    }
}

/// `syncPlainMap`: keys the fields lack go (but `reserved`), changed ones are set.
fn sync_plain_map(txn: &mut TransactionMut, m: &MapRef, fields: &JMap<String, Value>, reserved: &[&str]) {
    let gone: Vec<String> = m
        .keys(txn)
        .filter(|k| !reserved.contains(k) && !fields.contains_key(*k))
        .map(str::to_string)
        .collect();
    for k in gone {
        m.remove(txn, &k);
    }
    for (k, v) in fields {
        let same = plain(m.get(txn, k)).is_some_and(|cur| deep_equal(&cur, v));
        if !same {
            m.insert(txn, k.as_str(), any_of(v));
        }
    }
}

/// `applyTextDiff`: one delete and one insert around the common prefix and suffix (UTF-16, pairs kept whole).
fn apply_text_diff(txn: &mut TransactionMut, text: &TextRef, next: &str) {
    let cur: Vec<u16> = text.get_string(txn).encode_utf16().collect();
    let new: Vec<u16> = next.encode_utf16().collect();
    if cur == new {
        return;
    }
    let mut start = 0;
    while start < cur.len() && start < new.len() && cur[start] == new[start] {
        start += 1;
    }
    let mut end = 0;
    while end < cur.len() - start && end < new.len() - start && cur[cur.len() - 1 - end] == new[new.len() - 1 - end] {
        end += 1;
    }
    let high = |u: u16| (0xD800..0xDC00).contains(&u);
    let low = |u: u16| (0xDC00..0xE000).contains(&u);
    if start > 0 && high(cur[start - 1]) {
        start -= 1;
    }
    if end > 0 && low(cur[cur.len() - end]) {
        end -= 1;
    }
    let del = cur.len() - start - end;
    if del > 0 {
        text.remove_range(txn, start as u32, del as u32);
    }
    let ins = String::from_utf16_lossy(&new[start..new.len() - end]);
    if !ins.is_empty() {
        text.insert(txn, start as u32, &ins);
    }
}

fn sync_pages(txn: &mut TransactionMut, node: &MapRef, pages: &[String]) {
    let arr: ArrayRef = match node.get(txn, "pages") {
        Some(Out::YArray(a)) => a,
        _ => node.insert(txn, "pages", ArrayPrelim::default()),
    };
    let len = arr.len(txn) as usize;
    if len > pages.len() {
        arr.remove_range(txn, pages.len() as u32, (len - pages.len()) as u32);
    }
    for (i, page) in pages.iter().enumerate() {
        if i < len.min(pages.len()) {
            match arr.get(txn, i as u32) {
                Some(Out::YText(t)) => apply_text_diff(txn, &t, page),
                _ => {
                    arr.remove(txn, i as u32);
                    arr.insert(txn, i as u32, TextPrelim::new(page.as_str()));
                }
            }
        } else {
            arr.push_back(txn, TextPrelim::new(page.as_str()));
        }
    }
}

fn sync_node(txn: &mut TransactionMut, node: &MapRef, block: &JMap<String, Value>, body: Option<&str>) {
    let text = format::is_text(block);
    let fields: JMap<String, Value> = block
        .iter()
        .filter(|(k, _)| *k != "id" && !(text && *k == "content"))
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect();
    sync_plain_map(txn, node, &fields, &["pages"]);
    if text {
        if body.is_some() || node.get(txn, "pages").is_none() {
            sync_pages(txn, node, &format::split_pages(body.unwrap_or("")));
        }
    } else {
        node.remove(txn, "pages");
    }
}

/// `applyFolderDoc`: the folder into the doc as a minimal diff, in one transaction.
pub fn apply_folder_doc(doc: &Doc, folder: &FolderDoc, origin: &str) {
    let meta = doc.get_or_insert_map("meta");
    let nodes = doc.get_or_insert_map("nodes");
    let groups = doc.get_or_insert_map("groups");
    let m = &folder.manifest;
    let mut txn = doc.transact_mut_with(origin);
    let top: JMap<String, Value> = m
        .iter()
        .filter(|(k, _)| *k != "blocks" && *k != "groups")
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect();
    sync_plain_map(&mut txn, &meta, &top, &[]);
    let gs: Vec<&JMap<String, Value>> = m
        .get("groups")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_object)
        .collect();
    let keep: Vec<&str> = gs.iter().filter_map(|g| g.get("id").and_then(Value::as_str)).collect();
    let gone: Vec<String> = groups.keys(&txn).filter(|k| !keep.contains(k)).map(str::to_string).collect();
    for k in gone {
        groups.remove(&mut txn, &k);
    }
    for g in gs {
        let Some(id) = g.get("id").and_then(Value::as_str) else { continue };
        let rest: JMap<String, Value> = g.iter().filter(|(k, _)| *k != "id").map(|(k, v)| (k.clone(), v.clone())).collect();
        let rest = Value::Object(rest);
        if !plain(groups.get(&txn, id)).is_some_and(|cur| deep_equal(&cur, &rest)) {
            groups.insert(&mut txn, id, any_of(&rest));
        }
    }
    let bs = format::blocks(m);
    let keep: Vec<&str> = bs.iter().filter_map(|b| b.get("id").and_then(Value::as_str)).collect();
    let gone: Vec<String> = nodes.keys(&txn).filter(|k| !keep.contains(k)).map(str::to_string).collect();
    for k in gone {
        nodes.remove(&mut txn, &k);
    }
    for b in bs {
        let Some(id) = b.get("id").and_then(Value::as_str) else { continue };
        let node: MapRef = match nodes.get(&txn, id) {
            Some(Out::YMap(n)) => n,
            _ => nodes.insert(&mut txn, id, MapPrelim::default()),
        };
        sync_node(&mut txn, &node, b, folder.bodies.get(id).map(String::as_str));
    }
}

/// `insertNode`: a new node from a block (its z as given), a note's pages from `body`.
pub fn insert_node(doc: &Doc, block: &JMap<String, Value>, body: &str) {
    let nodes = doc.get_or_insert_map("nodes");
    let Some(id) = block.get("id").and_then(Value::as_str) else { return };
    let mut txn = doc.transact_mut_with(ORIGIN_SERVER);
    let node: MapRef = nodes.insert(&mut txn, id, MapPrelim::default());
    sync_node(&mut txn, &node, block, Some(body));
}

/// `stampChanges`: blocks that changed (or are new) take `now` as `updatedAt`, and so does the canvas when anything did.
pub fn stamp_changes(prev: Option<&FolderDoc>, mut next: FolderDoc, now: &str) -> (FolderDoc, bool) {
    let Some(prev) = prev else { return (next, true) };
    let key = |b: &JMap<String, Value>, body: Option<&String>| {
        let mut c = b.clone();
        c.remove("updatedAt");
        c.remove("content");
        format!("{}{}", stable_stringify(&Value::Object(c)), body.map_or("", String::as_str))
    };
    let before: HashMap<String, String> = format::blocks(&prev.manifest)
        .into_iter()
        .filter_map(|b| Some((b.get("id")?.as_str()?.to_string(), key(b, prev.bodies.get(b.get("id")?.as_str()?)))))
        .collect();
    let mut changed = false;
    let mut ids = Vec::new();
    if let Some(Value::Array(blocks)) = next.manifest.get_mut("blocks") {
        for b in blocks.iter_mut().filter_map(Value::as_object_mut) {
            let id = b.get("id").and_then(Value::as_str).unwrap_or("").to_string();
            let k = key(b, next.bodies.get(&id));
            if before.get(&id) != Some(&k) {
                b.insert("updatedAt".into(), Value::from(now));
                changed = true;
            }
            ids.push(id);
        }
    }
    if before.keys().any(|id| !ids.contains(id)) {
        changed = true;
    }
    let meta_key = |m: &JMap<String, Value>| {
        let c: JMap<String, Value> = m
            .iter()
            .filter(|(k, _)| *k != "blocks" && *k != "updatedAt")
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect();
        stable_stringify(&Value::Object(c))
    };
    if meta_key(&prev.manifest) != meta_key(&next.manifest) {
        changed = true;
    }
    if changed {
        next.manifest.insert("updatedAt".into(), Value::from(now));
    }
    (next, changed)
}

/// core `setNodeText`: a note's pages to `text` (page by page; extra pages go) and its header title, when it differs.
pub fn set_node_text(doc: &Doc, node: &str, text: &str, title: &str, origin: &str) -> bool {
    let nodes = doc.get_or_insert_map("nodes");
    let mut txn = doc.transact_mut_with(origin);
    let Some(Out::YMap(n)) = nodes.get(&txn, node) else { return false };
    sync_pages(&mut txn, &n, &format::split_pages(text));
    let meta = plain(n.get(&txn, "text")).and_then(|v| v.as_object().cloned()).unwrap_or_default();
    if meta.get("title").and_then(Value::as_str).unwrap_or("") != title {
        let mut m = meta;
        m.insert("title".into(), Value::from(title));
        n.insert(&mut txn, "text", any_of(&Value::Object(m)));
    }
    true
}

/// The canvas's generation (`lanka.generation`), a new one when a fresh doc starts.
pub fn generation(doc: &Doc) -> Option<String> {
    let lanka = doc.get_or_insert_map("lanka");
    let txn = doc.transact();
    match lanka.get(&txn, "generation") {
        Some(Out::Any(Any::String(s))) => Some(s.to_string()),
        _ => None,
    }
}

pub fn set_generation(doc: &Doc, generation: &str) {
    let lanka = doc.get_or_insert_map("lanka");
    let mut txn = doc.transact_mut();
    lanka.insert(&mut txn, "generation", generation);
}

// --- One assignee per task (core tracking/track.ts `oneAssigneeEach`) ---

/// core `ownerNames`: the people an owner field names (`, ; &` or ` and `; mentions kept whole).
pub fn owner_names(text: &str) -> Vec<String> {
    if crate::native::text::js_trim(text).is_empty() {
        return vec![];
    }
    // Mentions `@[Name](user:id)` out of the way first
    let mut tokens: Vec<String> = Vec::new();
    let mut masked = String::new();
    let mut rest = text;
    while let Some(i) = rest.find("@[") {
        masked.push_str(&rest[..i]);
        let after = &rest[i + 2..];
        let found = (|| {
            let close = after.find(']')?;
            let name = &after[..close];
            if name.is_empty() || name.chars().count() > 80 || name.contains('\n') {
                return None;
            }
            let tail = after[close + 1..].strip_prefix("(user:")?;
            let end = tail.find(')')?;
            let uid = &tail[..end];
            if uid.is_empty() || uid.chars().count() > 80 || uid.contains(char::is_whitespace) {
                return None;
            }
            Some(close + 1 + 6 + end + 1)
        })();
        match found {
            Some(len) => {
                tokens.push(rest[i..i + 2 + len].to_string());
                masked.push_str(&format!(",\u{0}{}\u{0},", tokens.len() - 1));
                rest = &after[len..];
            }
            None => {
                masked.push_str("@[");
                rest = after;
            }
        }
    }
    masked.push_str(rest);
    let mut parts: Vec<String> = Vec::new();
    let mut cur = String::new();
    let chars: Vec<char> = masked.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if c == ',' || c == ';' || c == '&' {
            parts.push(std::mem::take(&mut cur));
            i += 1;
            continue;
        }
        if c.is_whitespace() {
            let mut j = i;
            while j < chars.len() && chars[j].is_whitespace() {
                j += 1;
            }
            if chars[j..].starts_with(&['a', 'n', 'd']) && j + 3 < chars.len() && chars[j + 3].is_whitespace() {
                let mut k = j + 3;
                while k < chars.len() && chars[k].is_whitespace() {
                    k += 1;
                }
                parts.push(std::mem::take(&mut cur));
                i = k;
                continue;
            }
        }
        cur.push(c);
        i += 1;
    }
    parts.push(cur);
    parts
        .into_iter()
        .map(|p| crate::native::text::js_trim(&p).to_string())
        .filter(|p| !p.is_empty())
        .map(|p| {
            match p
                .strip_prefix('\u{0}')
                .and_then(|r| r.strip_suffix('\u{0}'))
                .and_then(|n| n.parse::<usize>().ok())
            {
                Some(k) => tokens.get(k).cloned().unwrap_or(p),
                None => p,
            }
        })
        .collect()
}

/// `oneAssigneeEach`: a task naming several owners keeps the first; the rest are noted at the end of its text.
pub fn one_assignee_each(doc: &Doc) -> bool {
    let nodes = doc.get_or_insert_map("nodes");
    let mut txn = doc.transact_mut_with(ORIGIN_SERVER);
    let list: Vec<(String, MapRef)> = nodes
        .iter(&txn)
        .filter_map(|(k, v)| if let Out::YMap(m) = v { Some((k.to_string(), m)) } else { None })
        .collect();
    let mut changed = false;
    for (_, n) in list {
        let Some(owner) = plain(n.get(&txn, "owner")).and_then(|v| v.as_str().map(str::to_string)) else {
            continue;
        };
        let names = owner_names(&owner);
        if names.len() < 2 {
            continue;
        }
        n.insert(&mut txn, "owner", names[0].as_str());
        if let Some(Out::YArray(pages)) = n.get(&txn, "pages") {
            let last = pages.len(&txn);
            if last > 0
                && let Some(Out::YText(t)) = pages.get(&txn, last - 1)
            {
                let now = t.get_string(&txn);
                let sep = if now.is_empty() {
                    ""
                } else if now.ends_with('\n') {
                    "\n"
                } else {
                    "\n\n"
                };
                let add = format!("{sep}Also assigned before Lanka kept one assignee per task: {}", names[1..].join(", "));
                let at = now.encode_utf16().count() as u32;
                t.insert(&mut txn, at, &add);
            }
        }
        changed = true;
    }
    changed
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn folder(text: &str) -> FolderDoc {
        let m = format::decode_manifest(
            &json!({ "id": "C", "title": "Plan", "createdAt": "2026-01-01T00:00:00Z", "updatedAt": "2026-01-01T00:00:00Z",
                     "blocks": [ { "id": "N", "x": 10, "createdAt": "2026-01-01T00:00:00Z", "updatedAt": "2026-01-01T00:00:00Z", "text": { "title": "Hi" } },
                                 { "id": "F", "type": "file", "content": "files/a.png", "createdAt": "2026-01-01T00:00:00Z", "updatedAt": "2026-01-01T00:00:00Z" } ],
                     "groups": [ { "id": "G", "title": "Box", "memberIDs": ["N"], "createdAt": "2026-01-01T00:00:00Z" } ] }),
            "2026-01-01T00:00:00Z",
        )
        .unwrap();
        FolderDoc {
            manifest: m,
            bodies: [("N".to_string(), text.to_string())].into(),
        }
    }

    #[test]
    fn a_folder_goes_in_and_comes_out_the_same() {
        let doc = new_doc();
        let f = folder("one 😀 two\n<!-- page -->\nsecond");
        apply_folder_doc(&doc, &f, ORIGIN_DISK);
        let back = folder_doc_from_ydoc(&doc, "2026-01-01T00:00:00Z");
        assert_eq!(format::encode_manifest(&back.manifest), format::encode_manifest(&f.manifest));
        assert_eq!(back.bodies, f.bodies);
        let nodes = doc.get_or_insert_map("nodes");
        let txn = doc.transact();
        let Some(Out::YMap(n)) = nodes.get(&txn, "N") else { panic!("a node") };
        assert!(n.get(&txn, "content").is_none(), "a note's content path stays out of the doc");
        assert_eq!(pages_of(&n, &txn).unwrap().len(), 2);
    }

    #[test]
    fn a_second_folder_is_a_minimal_diff() {
        let doc = new_doc();
        apply_folder_doc(&doc, &folder("one 😀 two"), ORIGIN_DISK);
        let sv = doc.transact().state_vector();
        apply_folder_doc(&doc, &folder("one 😀 three"), ORIGIN_DISK);
        let diff = doc.transact().encode_state_as_update_v1(&sv);
        assert!(diff.len() < 60, "only the text changed ({} bytes)", diff.len());
        assert_eq!(folder_doc_from_ydoc(&doc, "x").bodies["N"], "one 😀 three");
        let mut gone = folder("x");
        gone.manifest.insert("blocks".into(), json!([]));
        apply_folder_doc(&doc, &gone, ORIGIN_DISK);
        assert!(folder_doc_from_ydoc(&doc, "x").bodies.is_empty());
    }

    fn sync(a: &Doc, b: &Doc) {
        use yrs::updates::decoder::Decode;
        for (from, to) in [(a, b), (b, a)] {
            let update = from.transact().encode_state_as_update_v1(&yrs::StateVector::default());
            to.transact_mut().apply_update(yrs::Update::decode_v1(&update).unwrap()).unwrap();
        }
    }

    #[test]
    fn a_note_whose_body_file_is_missing_keeps_its_text_and_an_empty_body_empties_it() {
        let doc = new_doc();
        apply_folder_doc(&doc, &folder("one\n<!-- page -->\ntwo"), ORIGIN_DISK);
        let mut missing = folder("x");
        missing.bodies.clear();
        apply_folder_doc(&doc, &missing, ORIGIN_DISK);
        assert_eq!(folder_doc_from_ydoc(&doc, "x").bodies["N"], "one\n<!-- page -->\ntwo");
        apply_folder_doc(&doc, &folder(""), ORIGIN_DISK);
        assert_eq!(folder_doc_from_ydoc(&doc, "x").bodies["N"], "");
    }

    #[test]
    fn applying_the_same_folder_again_changes_nothing() {
        let doc = new_doc();
        apply_folder_doc(&doc, &folder("same"), ORIGIN_DISK);
        let updates = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let counted = updates.clone();
        let _sub = doc.observe_update_v1("count", move |_: &yrs::TransactionMut, _: &yrs::UpdateEvent| {
            counted.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        });
        apply_folder_doc(&doc, &folder("same"), ORIGIN_DISK);
        apply_folder_doc(&doc, &folder_doc_from_ydoc(&doc, "2026-01-01T00:00:00Z"), ORIGIN_DISK);
        assert_eq!(updates.load(std::sync::atomic::Ordering::SeqCst), 0);
    }

    #[test]
    fn nodes_and_groups_missing_from_the_folder_go() {
        let doc = new_doc();
        apply_folder_doc(&doc, &folder("x"), ORIGIN_DISK);
        let mut next = folder("x");
        next.manifest.insert(
            "blocks".into(),
            json!(format::blocks(&next.manifest).into_iter().filter(|b| b["id"] != "F").collect::<Vec<_>>()),
        );
        next.manifest.insert("groups".into(), json!([]));
        apply_folder_doc(&doc, &next, ORIGIN_DISK);
        let nodes = doc.get_or_insert_map("nodes");
        assert_eq!(nodes.keys(&doc.transact()).collect::<Vec<_>>(), vec!["N"]);
        assert!(folder_doc_from_ydoc(&doc, "x").manifest["groups"].as_array().unwrap().is_empty());
    }

    #[test]
    fn an_outside_edit_merges_with_a_concurrent_live_edit() {
        let server = new_doc();
        apply_folder_doc(&server, &folder("alpha\nbeta\ngamma"), ORIGIN_DISK);
        let client = new_doc();
        sync(&server, &client);
        {
            let nodes = client.get_or_insert_map("nodes");
            let mut txn = client.transact_mut();
            let Some(Out::YMap(n)) = nodes.get(&txn, "N") else { panic!("a node") };
            let Some(Out::YArray(pages)) = n.get(&txn, "pages") else { panic!("pages") };
            let Some(Out::YText(t)) = pages.get(&txn, 0) else { panic!("a page") };
            let end = t.len(&txn);
            t.insert(&mut txn, end, "\ndelta");
        }
        apply_folder_doc(&server, &folder("ALPHA\nbeta\ngamma"), ORIGIN_DISK);
        sync(&server, &client);
        for doc in [&server, &client] {
            assert_eq!(folder_doc_from_ydoc(doc, "x").bodies["N"], "ALPHA\nbeta\ngamma\ndelta");
        }
    }

    #[test]
    fn nodes_with_unsafe_ids_are_dropped_on_the_way_out() {
        let doc = new_doc();
        apply_folder_doc(&doc, &folder("x"), ORIGIN_DISK);
        let nodes = doc.get_or_insert_map("nodes");
        nodes.insert(&mut doc.transact_mut(), "../bad", MapPrelim::default());
        let ids: Vec<String> = format::blocks(&folder_doc_from_ydoc(&doc, "x").manifest)
            .iter()
            .map(|b| b["id"].as_str().unwrap().to_string())
            .collect();
        assert!(!ids.contains(&"../bad".to_string()));
    }

    #[test]
    fn a_text_diff_produces_the_target_and_keeps_surrogate_pairs_whole() {
        for (a, b) in [
            ("", "x"),
            ("x", ""),
            ("hello world", "hello brave world"),
            ("abc", "xbc"),
            ("aaa", "aa"),
            ("same", "same"),
            ("a😀b", "a😃b"),
            ("😀", "😀😀"),
        ] {
            let doc = new_doc();
            let text = doc.get_or_insert_text("t");
            text.insert(&mut doc.transact_mut(), 0, a);
            apply_text_diff(&mut doc.transact_mut(), &text, b);
            assert_eq!(text.get_string(&doc.transact()), b, "{a} to {b}");
        }
    }

    #[test]
    fn a_task_naming_several_owners_keeps_the_first_and_notes_the_rest_in_its_text() {
        let m = format::decode_manifest(
            &json!({ "id": "C", "title": "T", "blocks": [
                { "id": "n1", "state": "planned", "owner": "@[Ann](user:a1), @[Bea](user:b1) and Cal" },
                { "id": "n2", "owner": "@[Ann](user:a1)" },
                { "id": "f1", "type": "file", "owner": "Ann, Bea", "content": "files/f1.png" }
            ] }),
            "2026-01-01T00:00:00Z",
        )
        .unwrap();
        let bodies = [("n1", "# Pay\nBy card"), ("n2", "One")]
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        let doc = new_doc();
        apply_folder_doc(&doc, &FolderDoc { manifest: m, bodies }, ORIGIN_DISK);
        assert!(one_assignee_each(&doc));
        let back = folder_doc_from_ydoc(&doc, "x");
        let owner = |id: &str| {
            format::blocks(&back.manifest).iter().find(|b| b["id"] == id).unwrap()["owner"]
                .as_str()
                .unwrap()
                .to_string()
        };
        assert_eq!(
            (owner("n1").as_str(), owner("n2").as_str(), owner("f1").as_str()),
            ("@[Ann](user:a1)", "@[Ann](user:a1)", "Ann")
        );
        assert_eq!(
            back.bodies["n1"],
            "# Pay\nBy card\n\nAlso assigned before Lanka kept one assignee per task: @[Bea](user:b1), Cal"
        );
        assert_eq!(back.bodies["n2"], "One");
        assert!(!one_assignee_each(&doc), "run again: nothing more");
    }

    #[test]
    fn a_notes_text_sets_page_by_page_keeping_at_least_one_page() {
        let doc = new_doc();
        apply_folder_doc(&doc, &folder("one"), ORIGIN_DISK);
        assert!(set_node_text(&doc, "N", "zero\n<!-- page -->\none\n<!-- page -->\ntwo", "Hi", "t"));
        assert_eq!(folder_doc_from_ydoc(&doc, "x").bodies["N"], "zero\n<!-- page -->\none\n<!-- page -->\ntwo");
        assert!(set_node_text(&doc, "N", "two", "Renamed", "t"));
        let back = folder_doc_from_ydoc(&doc, "x");
        assert_eq!(back.bodies["N"], "two");
        assert_eq!(
            format::blocks(&back.manifest).iter().find(|b| b["id"] == "N").unwrap()["text"]["title"],
            "Renamed"
        );
        assert!(!set_node_text(&doc, "missing", "x", "t", "t"));
    }

    #[test]
    fn changes_are_stamped() {
        let prev = folder("a");
        let (same, changed) = stamp_changes(Some(&prev), prev.clone(), "2026-12-01T00:00:00Z");
        assert!(!changed);
        assert_eq!(same, prev);
        let (next, changed) = stamp_changes(Some(&prev), folder("b"), "2026-12-01T00:00:00Z");
        assert!(changed);
        assert_eq!(next.manifest["updatedAt"], "2026-12-01T00:00:00Z");
        assert_eq!(
            format::blocks(&next.manifest).iter().find(|b| b["id"] == "N").unwrap()["updatedAt"],
            "2026-12-01T00:00:00Z"
        );
        assert_eq!(
            format::blocks(&next.manifest).iter().find(|b| b["id"] == "F").unwrap()["updatedAt"],
            "2026-01-01T00:00:00Z"
        );
    }
}
