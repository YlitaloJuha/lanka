//! The project doc's `meta` (core `data/project-doc.ts`): its name, when it started, and its settings, each a key in the
//! `meta` map holding a plain value. Its canvas list moves over with the canvases.

use super::text::{iso_now_s, js_trim};
use yrs::{Any, Doc, Map, Out, Transact};

pub const ORIGIN_PROJECT: &str = "lanka:project";
pub const ORIGIN_DISK: &str = "lanka:disk";

#[derive(Debug, Default, Clone, PartialEq)]
pub struct Meta {
    pub name: String,
    pub created_at: String,
    pub estimate_unit: Option<String>,
    pub auto_done: bool,
    pub watch_off: bool,
}

fn out_str(v: Option<Out>) -> Option<String> {
    match v {
        Some(Out::Any(Any::String(s))) => Some(s.to_string()),
        _ => None,
    }
}

/// `projectMeta`.
pub fn read_meta(doc: &Doc) -> Meta {
    let meta = doc.get_or_insert_map("meta");
    let txn = doc.transact();
    let unit = out_str(meta.get(&txn, "estimateUnit")).filter(|u| u == "days" || u == "hours");
    Meta {
        name: out_str(meta.get(&txn, "name")).unwrap_or_default(),
        created_at: out_str(meta.get(&txn, "createdAt")).unwrap_or_default(),
        estimate_unit: unit,
        auto_done: matches!(meta.get(&txn, "autoDone"), Some(Out::Any(Any::Bool(true)))),
        watch_off: matches!(meta.get(&txn, "watchOff"), Some(Out::Any(Any::Bool(true)))),
    }
}

/// core `text(v, 200, 'The project name')`: trimmed, not empty, at most 200 characters.
pub fn project_name(v: &str) -> Result<String, String> {
    let t = js_trim(v);
    if t.is_empty() {
        return Err("The project name is empty".into());
    }
    if t.encode_utf16().count() > 200 {
        return Err("The project name is longer than 200 characters".into());
    }
    Ok(t.to_string())
}

/// `startProject`: a name and `createdAt`, once.
pub fn start_project(doc: &Doc, name: &str, origin: &str) -> Result<bool, String> {
    let name = project_name(name)?;
    let meta = doc.get_or_insert_map("meta");
    if meta.contains_key(&doc.transact(), "createdAt") {
        return Ok(false);
    }
    let mut txn = doc.transact_mut_with(origin);
    meta.insert(&mut txn, "name", name.as_str());
    meta.insert(&mut txn, "createdAt", iso_now_s().as_str());
    Ok(true)
}

/// A patch of `setProjectMeta`: `None` leaves a key, `Some(None)` deletes it.
#[derive(Default)]
pub struct MetaPatch {
    pub name: Option<String>,
    pub estimate_unit: Option<Option<String>>,
    pub auto_done: Option<bool>,
    pub watch_off: Option<bool>,
}

impl MetaPatch {
    pub fn is_empty(&self) -> bool {
        self.name.is_none() && self.estimate_unit.is_none() && self.auto_done.is_none() && self.watch_off.is_none()
    }
}

/// `setProjectMeta`: checked first, then written in one transaction (a `false` deletes its key).
pub fn set_meta(doc: &Doc, patch: &MetaPatch, origin: &str) -> Result<(), String> {
    let name = patch.name.as_deref().map(project_name).transpose()?;
    let meta = doc.get_or_insert_map("meta");
    let mut txn = doc.transact_mut_with(origin);
    if let Some(n) = name {
        meta.insert(&mut txn, "name", n.as_str());
    }
    match &patch.estimate_unit {
        Some(Some(u)) => {
            meta.insert(&mut txn, "estimateUnit", u.as_str());
        }
        Some(None) => {
            meta.remove(&mut txn, "estimateUnit");
        }
        None => {}
    }
    for (key, v) in [("autoDone", patch.auto_done), ("watchOff", patch.watch_off)] {
        match v {
            Some(true) => {
                meta.insert(&mut txn, key, true);
            }
            Some(false) => {
                meta.remove(&mut txn, key);
            }
            None => {}
        }
    }
    Ok(())
}

// --- The canvas list (`canvases` map: canvas id → a plain object) ---

fn entry(v: Option<Out>) -> Option<serde_json::Map<String, serde_json::Value>> {
    match v? {
        Out::Any(a) => crate::native::canvas::doc::value_of(&a).as_object().cloned(),
        _ => None,
    }
}

/// The canvas list as it is: id to entry.
pub fn read_canvases(doc: &Doc) -> std::collections::BTreeMap<String, serde_json::Map<String, serde_json::Value>> {
    let canvases = doc.get_or_insert_map("canvases");
    let txn = doc.transact();
    canvases.iter(&txn).filter_map(|(k, v)| Some((k.to_string(), entry(Some(v))?))).collect()
}

/// core `folderName`: a folder name the list accepts.
fn folder_ok(f: &str) -> bool {
    let t = js_trim(f);
    !t.is_empty() && t.encode_utf16().count() <= 200 && !t.starts_with('.') && !t.chars().any(|c| "\\/:*?\"<>|".contains(c) || (c as u32) < 0x20)
}

fn title_ok(t: &str) -> Option<String> {
    let t = js_trim(t);
    (!t.is_empty() && t.encode_utf16().count() <= 200).then(|| t.to_string())
}

/// The list follows the project's folder: `here` is (id, title, folder name) for each canvas in it, `elsewhere` the
/// canvases in other projects, `owners` who made each.
pub fn reconcile_canvases(
    doc: &Doc,
    here: &[(String, String, String)],
    elsewhere: &std::collections::HashSet<String>,
    owners: &std::collections::HashMap<String, String>,
) {
    use serde_json::{Value, json};
    let canvases = doc.get_or_insert_map("canvases");
    let mut txn = doc.transact_mut_with(ORIGIN_DISK);
    let put = |txn: &mut yrs::TransactionMut, id: &str, v: Value| {
        canvases.insert(txn, id, crate::native::canvas::doc::any_of(&v));
    };
    for (id, title, folder) in here {
        let (Some(title), true, true) = (title_ok(title), folder_ok(folder), crate::native::text::is_safe_id(id)) else {
            continue;
        };
        match entry(canvases.get(&txn, id)) {
            None => {
                let by = owners
                    .get(id)
                    .filter(|o| crate::native::text::is_safe_id(o))
                    .cloned()
                    .unwrap_or_else(|| "lanka".into());
                put(
                    &mut txn,
                    id,
                    json!({ "title": title, "folder": js_trim(folder), "createdBy": by, "createdAt": iso_now_s() }),
                );
            }
            Some(mut e) => {
                let differs =
                    e.get("title").and_then(Value::as_str) != Some(title.as_str()) || e.get("folder").and_then(Value::as_str) != Some(js_trim(folder));
                let trashed = e.contains_key("trashedAt");
                if differs || trashed {
                    e.insert("title".into(), json!(title));
                    e.insert("folder".into(), json!(js_trim(folder)));
                    e.remove("trashedAt");
                    e.remove("trashedBy");
                    put(&mut txn, id, Value::Object(e));
                }
            }
        }
    }
    let listed: Vec<(String, serde_json::Map<String, Value>)> = canvases.iter(&txn).filter_map(|(k, v)| Some((k.to_string(), entry(Some(v))?))).collect();
    for (id, mut e) in listed {
        if here.iter().any(|(h, _, _)| *h == id) {
            continue;
        }
        if elsewhere.contains(&id) {
            canvases.remove(&mut txn, &id);
        } else if !e.contains_key("trashedAt") {
            e.insert("trashedAt".into(), json!(iso_now_s()));
            put(&mut txn, &id, Value::Object(e));
        }
    }
}

/// A canvas's entry in the list.
pub fn canvas_entry(doc: &Doc, id: &str) -> Option<serde_json::Map<String, serde_json::Value>> {
    let canvases = doc.get_or_insert_map("canvases");
    entry(canvases.get(&doc.transact(), id))
}

/// `dropCanvas`.
pub fn drop_canvas(doc: &Doc, id: &str) -> bool {
    let canvases = doc.get_or_insert_map("canvases");
    let mut txn = doc.transact_mut_with(ORIGIN_DISK);
    canvases.remove(&mut txn, id).is_some()
}

/// `markTrashed`: an entry trashed by someone, kept when it was trashed already.
pub fn mark_trashed(doc: &Doc, id: &str, title: &str, folder: &str, by: Option<(&str, &str)>, created_by: &str) {
    use serde_json::{Value, json};
    let canvases = doc.get_or_insert_map("canvases");
    let mut txn = doc.transact_mut_with(ORIGIN_DISK);
    let mut e = entry(canvases.get(&txn, id)).unwrap_or_else(|| {
        let mut m = serde_json::Map::new();
        m.insert("title".into(), json!(title_ok(title).unwrap_or_else(|| "Untitled Canvas".into())));
        m.insert("folder".into(), json!(folder));
        m.insert("createdBy".into(), json!(created_by));
        m.insert("createdAt".into(), json!(iso_now_s()));
        m
    });
    if !e.contains_key("trashedAt") {
        e.insert("trashedAt".into(), json!(iso_now_s()));
    }
    if let Some((id, name)) = by.filter(|(_, n)| !js_trim(n).is_empty()) {
        e.insert("trashedBy".into(), json!({ "id": id, "name": js_trim(name) }));
    }
    canvases.insert(&mut txn, id, crate::native::canvas::doc::any_of(&Value::Object(e)));
}

/// The folder a trashed one had in its project: `.trash/Plan 2026-11-29T20-24-12-817Z` was `Plan`.
fn library_folder(trashed: &str) -> String {
    static STAMP: std::sync::LazyLock<regex::Regex> =
        std::sync::LazyLock::new(|| regex::Regex::new(r" \d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$").expect("a pattern"));
    let base = trashed.rsplit('/').next().unwrap_or(trashed);
    STAMP.replace(base, "").into_owned()
}

/// `canvasTrashMove`'s write: a trashed canvas's row into its project doc's entry, with its own date and who did it.
/// A date the doc gave it when it noticed the folder gone gives way to the row's. True when the entry is trashed after.
pub fn trash_row(doc: &Doc, canvas: &str, title: &str, folder: &str, at: &str, by: Option<(Option<&str>, &str)>) -> bool {
    use serde_json::{Value, json};
    let canvases = doc.get_or_insert_map("canvases");
    let mut e = entry(canvases.get(&doc.transact(), canvas));
    if let Some(en) = e.as_mut()
        && en.get("trashedAt").and_then(Value::as_str).is_some_and(|t| t != at)
        && !en.contains_key("trashedBy")
    {
        en.remove("trashedAt");
    }
    let by = by.filter(|(_, n)| !js_trim(n).is_empty()).map(|(id, n)| {
        let mut m = serde_json::Map::new();
        if let Some(id) = id {
            m.insert("id".into(), json!(id));
        }
        m.insert("name".into(), json!(js_trim(n)));
        Value::Object(m)
    });
    let mut e = match e {
        Some(e) => e,
        None => {
            let (Some(title), folder) = (title_ok(title), library_folder(folder)) else {
                return false;
            };
            if !folder_ok(&folder) {
                return false;
            }
            let mut m = serde_json::Map::new();
            m.insert("title".into(), json!(title));
            m.insert("folder".into(), json!(js_trim(&folder)));
            m.insert("createdBy".into(), json!(by.as_ref().and_then(|b| b["id"].as_str()).unwrap_or("lanka")));
            m.insert("createdAt".into(), json!(at));
            m
        }
    };
    if !e.contains_key("trashedAt") {
        e.insert("trashedAt".into(), json!(at));
        if let Some(b) = by {
            e.insert("trashedBy".into(), b);
        } else {
            e.remove("trashedBy");
        }
    } else if let Some(b) = by
        && !e.contains_key("trashedBy")
    {
        e.insert("trashedBy".into(), b);
    }
    let mut txn = doc.transact_mut_with(ORIGIN_PROJECT);
    canvases.insert(&mut txn, canvas, crate::native::canvas::doc::any_of(&Value::Object(e)));
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    const T1: &str = "2026-11-02T10:00:00.000Z";
    const T2: &str = "2026-11-03T10:00:00.000Z";

    fn here(rows: &[(&str, &str, &str)]) -> Vec<(String, String, String)> {
        rows.iter().map(|(a, b, c)| (a.to_string(), b.to_string(), c.to_string())).collect()
    }

    fn list(doc: &Doc, rows: &[(&str, &str, &str)]) {
        reconcile_canvases(doc, &here(rows), &Default::default(), &Default::default());
    }

    #[test]
    fn the_canvas_list_follows_the_folder_with_who_made_each_and_skips_bad_entries() {
        let doc = Doc::new();
        let owners = [("C1".to_string(), "bea".to_string())].into();
        reconcile_canvases(
            &doc,
            &here(&[("C1", "API", "api"), ("C2", "", "x"), ("C3", "X", "../x"), ("bad id", "X", "x")]),
            &Default::default(),
            &owners,
        );
        let all = read_canvases(&doc);
        assert_eq!(all.keys().cloned().collect::<Vec<_>>(), vec!["C1"]);
        let c = canvas_entry(&doc, "C1").unwrap();
        assert_eq!(
            (c["title"].clone(), c["folder"].clone(), c["createdBy"].clone()),
            (serde_json::json!("API"), serde_json::json!("api"), serde_json::json!("bea"))
        );
        list(&doc, &[("C1", "API v2", "api"), ("C4", "Other", "other")]);
        assert_eq!(canvas_entry(&doc, "C1").unwrap()["title"], "API v2");
        assert_eq!(canvas_entry(&doc, "C4").unwrap()["createdBy"], "lanka");
    }

    #[test]
    fn a_canvas_gone_from_the_folder_is_trashed_a_returning_one_is_restored_and_one_moved_to_another_project_leaves() {
        let doc = Doc::new();
        list(&doc, &[("C1", "One", "one"), ("C2", "Two", "two")]);
        list(&doc, &[("C2", "Two", "two")]);
        let trashed = canvas_entry(&doc, "C1").unwrap();
        assert!(trashed.contains_key("trashedAt"));
        list(&doc, &[("C1", "One", "one"), ("C2", "Two", "two")]);
        let back = canvas_entry(&doc, "C1").unwrap();
        assert!(!back.contains_key("trashedAt") && !back.contains_key("trashedBy"));
        reconcile_canvases(&doc, &here(&[("C2", "Two", "two")]), &["C1".to_string()].into(), &Default::default());
        assert!(canvas_entry(&doc, "C1").is_none());
        assert!(!drop_canvas(&doc, "C1"));
        assert!(drop_canvas(&doc, "C2"));
    }

    #[test]
    fn trashing_keeps_the_first_date_and_names_who_did_it_once() {
        let doc = Doc::new();
        list(&doc, &[("C1", "One", "one")]);
        assert!(trash_row(&doc, "C1", "One", "one", T1, Some((Some("bea"), "Bea"))));
        let c = canvas_entry(&doc, "C1").unwrap();
        assert_eq!(
            (c["trashedAt"].clone(), c["trashedBy"].clone()),
            (serde_json::json!(T1), serde_json::json!({ "id": "bea", "name": "Bea" }))
        );
        assert!(trash_row(&doc, "C1", "One", "one", T1, Some((Some("cai"), "Cai"))));
        assert_eq!(canvas_entry(&doc, "C1").unwrap()["trashedBy"]["id"], "bea");
        list(&doc, &[("C1", "One", "one")]);
        mark_trashed(&doc, "C1", "One", "one", None, "lanka");
        mark_trashed(&doc, "C1", "One", "one", Some(("ann", "Ann")), "lanka");
        let c = canvas_entry(&doc, "C1").unwrap();
        assert_eq!(c["trashedBy"], serde_json::json!({ "id": "ann", "name": "Ann" }));
        assert!(!trash_row(&doc, "C9", "Nine", "", T2, None));
        assert!(trash_row(&doc, "C9", "Nine", ".trash/Nine 2026-11-29T20-24-12-817Z", T2, None));
        let nine = canvas_entry(&doc, "C9").unwrap();
        assert_eq!(
            (nine["folder"].clone(), nine["createdBy"].clone(), nine["trashedAt"].clone()),
            (serde_json::json!("Nine"), serde_json::json!("lanka"), serde_json::json!(T2))
        );
    }

    #[test]
    fn a_project_starts_once_and_takes_its_settings() {
        let doc = Doc::new();
        assert!(start_project(&doc, "  Rocket ", ORIGIN_DISK).unwrap());
        assert!(!start_project(&doc, "Other", ORIGIN_DISK).unwrap());
        let m = read_meta(&doc);
        assert_eq!(m.name, "Rocket");
        assert!(m.created_at.ends_with('Z') && m.created_at.len() == 20);
        set_meta(
            &doc,
            &MetaPatch {
                estimate_unit: Some(Some("hours".into())),
                auto_done: Some(true),
                ..Default::default()
            },
            ORIGIN_PROJECT,
        )
        .unwrap();
        assert_eq!((read_meta(&doc).estimate_unit.as_deref(), read_meta(&doc).auto_done), (Some("hours"), true));
        set_meta(
            &doc,
            &MetaPatch {
                estimate_unit: Some(None),
                auto_done: Some(false),
                ..Default::default()
            },
            ORIGIN_PROJECT,
        )
        .unwrap();
        assert_eq!((read_meta(&doc).estimate_unit, read_meta(&doc).auto_done), (None, false));
        assert_eq!(
            set_meta(
                &doc,
                &MetaPatch {
                    name: Some(" ".into()),
                    ..Default::default()
                },
                ORIGIN_PROJECT
            ),
            Err("The project name is empty".into())
        );
    }
}
