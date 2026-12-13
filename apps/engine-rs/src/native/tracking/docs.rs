//! Tracking's part of a project doc (core `data/project-doc.ts`): `milestones` (one plain object per milestone, keyed by
//! its id) and `votes` (`<canvas>/<node>/<person>/<shape>` → when, with the voter's name).

use crate::native::canvas::doc::{any_of, value_of};
use crate::native::canvas::format::track_date;
use crate::native::projectdoc::ORIGIN_PROJECT;
use crate::native::text::{is_safe_id, js_trim};
use serde_json::{Map, Value, json};
use yrs::{Doc, Map as _, Out, Transact};

pub const MAX_PROJECT_MILESTONES: usize = 300;
pub const MAX_MILESTONE_GOAL: usize = 300;
pub const MAX_MILESTONE_TAG: usize = 100;
const MAX_ALIASES: usize = 10;

/// `ProjectMilestone`.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Milestone {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub start: Option<String>,
    pub due: Option<String>,
    pub goal: Option<String>,
    pub tag: Option<String>,
    pub aliases: Vec<String>,
    pub closed_at: Option<String>,
    pub closed_by: Option<(Option<String>, String)>,
    pub shipped_at: Option<String>,
    pub shipped: Option<(String, String)>,
    pub order: f64,
    pub created_by: Option<String>,
    pub created_at: Option<String>,
    pub updated_at: Option<String>,
}

fn plain(v: Option<Out>) -> Option<Value> {
    match v? {
        Out::Any(a) => Some(value_of(&a)),
        _ => None,
    }
}

fn st(r: &Map<String, Value>, k: &str) -> Option<String> {
    r.get(k).and_then(Value::as_str).map(str::to_string)
}

fn read_milestone(v: &Value, key: &str) -> Option<Milestone> {
    let r = v.as_object()?;
    let name = st(r, "name").filter(|n| !n.is_empty())?;
    let actor = r.get("closedBy").and_then(Value::as_object).and_then(|a| {
        let name = st(a, "name").filter(|n| !n.is_empty())?;
        Some((st(a, "id"), name))
    });
    let shipped = r
        .get("shipped")
        .and_then(Value::as_object)
        .and_then(|s| Some((st(s, "tag").filter(|t| !t.is_empty())?, st(s, "url")?)));
    Some(Milestone {
        id: key.to_string(),
        name,
        kind: st(r, "kind").filter(|k| k == "release").unwrap_or_else(|| "release".into()),
        start: st(r, "start"),
        due: st(r, "due"),
        goal: st(r, "goal"),
        tag: st(r, "tag"),
        aliases: r
            .get("aliases")
            .and_then(Value::as_array)
            .map(|a| a.iter().filter_map(Value::as_str).map(str::to_string).collect())
            .unwrap_or_default(),
        closed_at: st(r, "closedAt"),
        closed_by: actor,
        shipped_at: st(r, "shippedAt"),
        shipped,
        order: r.get("order").and_then(Value::as_f64).filter(|n| n.is_finite()).unwrap_or(0.0),
        created_by: st(r, "createdBy"),
        created_at: st(r, "createdAt"),
        updated_at: st(r, "updatedAt"),
    })
}

fn plain_of(m: &Milestone) -> Value {
    let mut o = Map::new();
    o.insert("name".into(), json!(m.name));
    o.insert("kind".into(), json!(m.kind));
    let mut put = |k: &str, v: &Option<String>| {
        if let Some(v) = v {
            o.insert(k.into(), json!(v));
        }
    };
    put("start", &m.start);
    put("due", &m.due);
    put("goal", &m.goal);
    put("tag", &m.tag);
    o.insert("aliases".into(), json!(m.aliases));
    if let Some(c) = &m.closed_at {
        o.insert("closedAt".into(), json!(c));
    }
    if let Some((id, name)) = &m.closed_by {
        let mut a = Map::new();
        if let Some(id) = id {
            a.insert("id".into(), json!(id));
        }
        a.insert("name".into(), json!(name));
        o.insert("closedBy".into(), Value::Object(a));
    }
    if let Some(s) = &m.shipped_at {
        o.insert("shippedAt".into(), json!(s));
    }
    if let Some((tag, url)) = &m.shipped {
        o.insert("shipped".into(), json!({ "tag": tag, "url": url }));
    }
    o.insert("order".into(), crate::native::canvas::format::jnum(m.order));
    for (k, v) in [("createdBy", &m.created_by), ("createdAt", &m.created_at), ("updatedAt", &m.updated_at)] {
        if let Some(v) = v {
            o.insert(k.into(), json!(v));
        }
    }
    Value::Object(o)
}

/// `milestonesOf`: in the project's order (then by name).
pub fn milestones_of(doc: &Doc) -> Vec<Milestone> {
    let map = doc.get_or_insert_map("milestones");
    let txn = doc.transact();
    let mut out: Vec<Milestone> = map.iter(&txn).filter_map(|(k, v)| read_milestone(&plain(Some(v))?, k)).collect();
    out.sort_by(|a, b| a.order.total_cmp(&b.order).then_with(|| crate::native::tracking::locale_cmp(&a.name, &b.name)));
    out
}

fn put(doc: &Doc, list: &[Milestone]) {
    let map = doc.get_or_insert_map("milestones");
    let mut txn = doc.transact_mut_with(ORIGIN_PROJECT);
    for m in list {
        map.insert(&mut txn, m.id.as_str(), any_of(&plain_of(m)));
    }
}

/// `trackMilestone`: commas and line breaks to spaces, spaces tidied, 1 to 60 characters.
pub fn track_milestone(v: &str) -> Option<String> {
    let t: String = v.replace([',', '\n', '\r'], " ").split_whitespace().collect::<Vec<_>>().join(" ");
    let t = js_trim(&t).to_string();
    (!t.is_empty() && t.encode_utf16().count() <= 60).then_some(t)
}

fn milestone_name(v: &str) -> Result<String, String> {
    let n = track_milestone(v).ok_or("A milestone’s name is 1 to 60 characters, no commas")?;
    if n.to_lowercase() == "none" {
        return Err("“none” means no milestone: pick another name".into());
    }
    Ok(n)
}

/// `milestoneDatesProblem`.
pub fn dates_problem(start: Option<&str>, due: Option<&str>) -> Option<&'static str> {
    if start.is_some_and(|s| track_date(Some(&json!(s))).is_none()) {
        return Some("start is a date, YYYY-MM-DD");
    }
    if due.is_some_and(|d| track_date(Some(&json!(d))).is_none()) {
        return Some("due is a date, YYYY-MM-DD");
    }
    if let (Some(s), Some(d)) = (start, due)
        && !s.is_empty()
        && !d.is_empty()
        && d < s
    {
        return Some("It ends before it starts");
    }
    None
}

fn checked_dates(start: Option<String>, due: Option<String>) -> Result<(Option<String>, Option<String>), String> {
    if let Some(p) = dates_problem(start.as_deref(), due.as_deref()) {
        return Err(p.into());
    }
    let d = |v: Option<String>| v.filter(|x| !x.is_empty()).and_then(|x| track_date(Some(&json!(x))));
    Ok((d(start), d(due)))
}

/// `optional`: as given (`None` leaves it, `Some(None)` clears), trimmed, checked.
fn optional(v: Option<Option<&str>>, now: Option<String>, max: usize, what: &str) -> Result<Option<String>, String> {
    match v {
        None => Ok(now),
        Some(None) => Ok(None),
        Some(Some(t)) => {
            let t = js_trim(t);
            if t.encode_utf16().count() > max {
                return Err(format!("{what} is longer than {max} characters"));
            }
            Ok((!t.is_empty()).then(|| t.to_string()))
        }
    }
}

fn free_name(all: &[Milestone], name: &str, me: &str) -> Result<Vec<Milestone>, String> {
    let lower = name.to_lowercase();
    if all.iter().any(|m| m.id != me && m.name.to_lowercase() == lower) {
        return Err(format!("The project already has a milestone named {name}"));
    }
    Ok(all
        .iter()
        .filter(|m| m.id != me && m.aliases.iter().any(|a| a.to_lowercase() == lower))
        .map(|m| Milestone {
            aliases: m.aliases.iter().filter(|a| a.to_lowercase() != lower).cloned().collect(),
            ..m.clone()
        })
        .collect())
}

/// `MilestoneInput` / `MilestonePatch`: `Some(None)` clears.
#[derive(Default)]
pub struct Patch<'a> {
    pub name: Option<&'a str>,
    pub start: Option<Option<String>>,
    pub due: Option<Option<String>>,
    pub goal: Option<Option<&'a str>>,
    pub tag: Option<Option<&'a str>>,
}

/// `importMilestone`: a milestone from a row, its id, order and dates kept; false when the doc has the id.
pub fn import_milestone(doc: &Doc, m: &Milestone) -> Result<bool, String> {
    if doc.get_or_insert_map("milestones").contains_key(&doc.transact(), m.id.as_str()) {
        return Ok(false);
    }
    if !is_safe_id(&m.id) {
        return Err("The milestone id is not usable".into());
    }
    let name = milestone_name(&m.name)?;
    let freed = free_name(&milestones_of(doc), &name, &m.id)?;
    let (start, due) = checked_dates(m.start.clone(), m.due.clone())?;
    let mut clean = Milestone {
        name,
        kind: "release".into(),
        start,
        due,
        ..m.clone()
    };
    clean.aliases.truncate(MAX_ALIASES);
    let mut list = vec![clean];
    list.extend(freed);
    put(doc, &list);
    Ok(true)
}

/// `addMilestone`: its id.
pub fn add_milestone(doc: &Doc, p: &Patch, by: Option<&str>, at: &str) -> Result<String, String> {
    let all = milestones_of(doc);
    let name = milestone_name(p.name.unwrap_or(""))?;
    let id = crate::native::text::new_id();
    let freed = free_name(&all, &name, &id)?;
    if all.len() >= MAX_PROJECT_MILESTONES {
        return Err(format!("A project keeps at most {MAX_PROJECT_MILESTONES} milestones: delete old ones first"));
    }
    let (start, due) = checked_dates(p.start.clone().flatten(), p.due.clone().flatten())?;
    let m = Milestone {
        id: id.clone(),
        name,
        kind: "release".into(),
        start,
        due,
        goal: optional(p.goal, None, MAX_MILESTONE_GOAL, "The goal")?,
        tag: optional(p.tag, None, MAX_MILESTONE_TAG, "The tag")?,
        order: all.iter().fold(0.0, |max: f64, x| max.max(x.order + 1.0)),
        created_by: by.map(str::to_string),
        created_at: Some(at.to_string()),
        updated_at: Some(at.to_string()),
        ..Default::default()
    };
    let mut list = vec![m];
    list.extend(freed);
    put(doc, &list);
    Ok(id)
}

fn must(doc: &Doc, id: &str) -> Result<Milestone, String> {
    milestones_of(doc)
        .into_iter()
        .find(|m| m.id == id)
        .ok_or_else(|| "The project has no such milestone".into())
}

/// `updateMilestone`: a new name keeps the old one as a former name.
pub fn update_milestone(doc: &Doc, id: &str, p: &Patch, at: &str) -> Result<(), String> {
    let all = milestones_of(doc);
    let m = must(doc, id)?;
    let name = match p.name {
        None => m.name.clone(),
        Some(n) => milestone_name(n)?,
    };
    let freed = if name == m.name { vec![] } else { free_name(&all, &name, id)? };
    let lower = |s: &str| s.to_lowercase();
    let aliases = if name == m.name {
        m.aliases.clone()
    } else {
        let mut a = vec![m.name.clone()];
        a.extend(m.aliases.iter().filter(|x| lower(x) != lower(&m.name) && lower(x) != lower(&name)).cloned());
        a.truncate(MAX_ALIASES);
        a
    };
    let start = match &p.start {
        None => m.start.clone(),
        Some(v) => v.clone(),
    };
    let due = match &p.due {
        None => m.due.clone(),
        Some(v) => v.clone(),
    };
    let (start, due) = checked_dates(start, due)?;
    let next = Milestone {
        name,
        start,
        due,
        goal: optional(p.goal, m.goal.clone(), MAX_MILESTONE_GOAL, "The goal")?,
        tag: optional(p.tag, m.tag.clone(), MAX_MILESTONE_TAG, "The tag")?,
        aliases,
        updated_at: Some(at.to_string()),
        ..m
    };
    let mut list = vec![next];
    list.extend(freed);
    put(doc, &list);
    Ok(())
}

pub fn close_milestone(doc: &Doc, id: &str, at: &str, by: (Option<String>, String)) -> Result<(), String> {
    let m = must(doc, id)?;
    if m.closed_at.is_some() {
        return Err(format!("{} is closed already", m.name));
    }
    // `checkActor`: the closer is kept by name
    let name = js_trim(&by.1).to_string();
    if name.is_empty() {
        return Err("The name is empty".into());
    }
    if name.encode_utf16().count() > 200 {
        return Err("The name is longer than 200 characters".into());
    }
    put(
        doc,
        &[Milestone {
            closed_at: Some(at.into()),
            closed_by: Some((by.0, name)),
            updated_at: Some(at.into()),
            ..m
        }],
    );
    Ok(())
}

/// `shipMilestone`: closed by Git (unless closed already) with the release that shipped it.
pub fn ship_milestone(doc: &Doc, id: &str, tag: &str, url: &str, at: &str) -> Result<(), String> {
    let m = must(doc, id)?;
    let (closed_at, closed_by) = match &m.closed_at {
        Some(c) => (Some(c.clone()), m.closed_by.clone()),
        None => (Some(at.to_string()), Some((None, "Git".to_string()))),
    };
    put(
        doc,
        &[Milestone {
            closed_at,
            closed_by,
            shipped_at: Some(at.into()),
            shipped: Some((tag.into(), url.into())),
            updated_at: Some(at.into()),
            ..m
        }],
    );
    Ok(())
}

pub fn reopen_milestone(doc: &Doc, id: &str, at: &str) -> Result<(), String> {
    let m = must(doc, id)?;
    if m.closed_at.is_none() {
        return Err(format!("{} is open", m.name));
    }
    let tag = if m.shipped.is_some() { None } else { m.tag.clone() };
    put(
        doc,
        &[Milestone {
            closed_at: None,
            closed_by: None,
            shipped_at: None,
            shipped: None,
            tag,
            updated_at: Some(at.into()),
            ..m
        }],
    );
    Ok(())
}

/// `orderMilestones`: the ids given first, the rest after as they were.
pub fn order_milestones(doc: &Doc, ids: &[String]) {
    let all = milestones_of(doc);
    let mut first: Vec<&str> = vec![];
    for i in ids {
        if all.iter().any(|m| m.id == *i) && !first.contains(&i.as_str()) {
            first.push(i);
        }
    }
    let mut order: Vec<&str> = first.clone();
    order.extend(all.iter().map(|m| m.id.as_str()).filter(|i| !first.contains(i)));
    let changed: Vec<Milestone> = order
        .iter()
        .enumerate()
        .filter_map(|(k, i)| {
            let m = all.iter().find(|m| m.id == *i)?;
            (m.order != k as f64).then(|| Milestone { order: k as f64, ..m.clone() })
        })
        .collect();
    put(doc, &changed);
}

pub fn delete_milestone(doc: &Doc, id: &str) -> Result<(), String> {
    must(doc, id)?;
    let map = doc.get_or_insert_map("milestones");
    let mut txn = doc.transact_mut_with(ORIGIN_PROJECT);
    map.remove(&mut txn, id);
    Ok(())
}

// --- Votes ---

/// One vote: who, their name then, when.
#[derive(Debug, Clone)]
pub struct Vote {
    pub canvas: String,
    pub node: String,
    pub shape: String,
    pub person: String,
    pub name: Option<String>,
    pub at: String,
}

fn split_key(key: &str) -> Option<(&str, &str, &str, &str)> {
    let mut it = key.splitn(4, '/');
    let (c, n, w, what) = (it.next()?, it.next()?, it.next()?, it.next()?);
    (is_safe_id(c) && is_safe_id(n) && is_safe_id(w)).then_some((c, n, w, what))
}

/// `allVotes`, by when they came (then by person).
pub fn all_votes(doc: &Doc) -> Vec<Vote> {
    let map = doc.get_or_insert_map("votes");
    let txn = doc.transact();
    let mut out: Vec<Vote> = map
        .iter(&txn)
        .filter_map(|(key, v)| {
            let (canvas, node, who, what) = split_key(key)?;
            let (at, name) = match plain(Some(v))? {
                Value::String(at) => (at, None),
                Value::Object(r) => (st(&r, "at").filter(|a| !a.is_empty())?, st(&r, "name")),
                _ => return None,
            };
            Some(Vote {
                canvas: canvas.into(),
                node: node.into(),
                shape: what.into(),
                person: who.into(),
                name,
                at,
            })
        })
        .collect();
    out.sort_by(|a, b| a.at.cmp(&b.at).then_with(|| crate::native::tracking::locale_cmp(&a.person, &b.person)));
    out
}

/// `vote`: one per person (voting again keeps the first).
pub fn vote(doc: &Doc, canvas: &str, node: &str, shape: &str, who: (&str, &str), at: &str) {
    let key = format!("{canvas}/{node}/{}/{shape}", who.0);
    let map = doc.get_or_insert_map("votes");
    let mut txn = doc.transact_mut_with(ORIGIN_PROJECT);
    if map.get(&txn, &key).is_none() {
        map.insert(&mut txn, key, any_of(&json!({ "at": at, "name": js_trim(who.1) })));
    }
}

pub fn unvote(doc: &Doc, canvas: &str, node: &str, shape: &str, who: &str) {
    let key = format!("{canvas}/{node}/{who}/{shape}");
    let map = doc.get_or_insert_map("votes");
    let mut txn = doc.transact_mut_with(ORIGIN_PROJECT);
    if map.get(&txn, &key).is_some() {
        map.remove(&mut txn, &key);
    }
}

/// `renameVoteShape`: each person's vote on `from` moves to `to`, unless they have one there.
pub fn rename_vote_shape(doc: &Doc, canvas: &str, node: &str, from: &str, to: &str) {
    if from == to {
        return;
    }
    let prefix = format!("{canvas}/{node}/");
    let map = doc.get_or_insert_map("votes");
    let mut txn = doc.transact_mut_with(ORIGIN_PROJECT);
    let entries: Vec<(String, Out)> = map.iter(&txn).map(|(k, v)| (k.to_string(), v)).collect();
    for (key, v) in entries {
        let Some((_, _, who, what)) = key.starts_with(&prefix).then(|| split_key(&key)).flatten() else {
            continue;
        };
        if what != from {
            continue;
        }
        let next = format!("{prefix}{who}/{to}");
        if map.get(&txn, &next).is_none()
            && let Out::Any(a) = v
        {
            map.insert(&mut txn, next, a);
        }
        map.remove(&mut txn, &key);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn milestones_keep_their_names_and_order() {
        let doc = crate::native::canvas::doc::new_doc();
        let at = "2026-01-01T00:00:00.000Z";
        let a = add_milestone(
            &doc,
            &Patch {
                name: Some(" Alpha "),
                ..Default::default()
            },
            Some("P"),
            at,
        )
        .unwrap();
        assert!(
            add_milestone(
                &doc,
                &Patch {
                    name: Some("ALPHA"),
                    ..Default::default()
                },
                None,
                at
            )
            .is_err()
        );
        let b = add_milestone(
            &doc,
            &Patch {
                name: Some("Beta"),
                due: Some(Some("2026-02-01".into())),
                ..Default::default()
            },
            None,
            at,
        )
        .unwrap();
        update_milestone(
            &doc,
            &a,
            &Patch {
                name: Some("Gamma"),
                ..Default::default()
            },
            at,
        )
        .unwrap();
        let all = milestones_of(&doc);
        assert_eq!(all.iter().map(|m| m.name.as_str()).collect::<Vec<_>>(), vec!["Gamma", "Beta"]);
        assert_eq!(all[0].aliases, vec!["Alpha"]);
        order_milestones(&doc, std::slice::from_ref(&b));
        assert_eq!(milestones_of(&doc)[0].id, b);
        assert_eq!(dates_problem(Some("2026-02-01"), Some("2026-01-01")), Some("It ends before it starts"));
    }

    const T0: &str = "2026-11-01T10:00:00.000Z";
    const T1: &str = "2026-11-02T10:00:00.000Z";
    const T2: &str = "2026-11-03T10:00:00.000Z";

    fn named(name: &str) -> Patch<'_> {
        Patch {
            name: Some(name),
            ..Default::default()
        }
    }

    fn names(doc: &Doc) -> Vec<String> {
        milestones_of(doc).into_iter().map(|m| m.name).collect()
    }

    fn milestone(doc: &Doc, id: &str) -> Milestone {
        milestones_of(doc).into_iter().find(|m| m.id == id).unwrap()
    }

    #[test]
    fn milestones_add_in_order_with_dates_goal_and_tag() {
        let doc = crate::native::canvas::doc::new_doc();
        let full = Patch {
            name: Some("Alpha"),
            start: Some(Some("2026-11-01".into())),
            due: Some(Some("2026-11-30".into())),
            goal: Some(Some("First cut")),
            tag: Some(Some("v0.1")),
        };
        let a = add_milestone(&doc, &full, Some("ann"), T0).unwrap();
        let b = add_milestone(&doc, &named("Beta"), None, T0).unwrap();
        assert_eq!(
            milestone(&doc, &a),
            Milestone {
                id: a.clone(),
                name: "Alpha".into(),
                kind: "release".into(),
                start: Some("2026-11-01".into()),
                due: Some("2026-11-30".into()),
                goal: Some("First cut".into()),
                tag: Some("v0.1".into()),
                order: 0.0,
                created_by: Some("ann".into()),
                created_at: Some(T0.into()),
                updated_at: Some(T0.into()),
                ..Default::default()
            }
        );
        assert_eq!(names(&doc), vec!["Alpha", "Beta"]);
        assert_eq!(milestone(&doc, &b).order, 1.0);
    }

    #[test]
    fn milestones_refuse_taken_names_bad_dates_long_text_and_too_many() {
        let doc = crate::native::canvas::doc::new_doc();
        add_milestone(&doc, &named("Alpha"), None, T0).unwrap();
        assert!(add_milestone(&doc, &named("alpha"), None, T0).unwrap_err().contains("already has"));
        let late = Patch {
            name: Some("Late"),
            start: Some(Some("2026-12-01".into())),
            due: Some(Some("2026-11-01".into())),
            ..Default::default()
        };
        assert!(add_milestone(&doc, &late, None, T0).unwrap_err().contains("ends before"));
        let soon = Patch {
            name: Some("Bad"),
            due: Some(Some("soon".into())),
            ..Default::default()
        };
        assert!(add_milestone(&doc, &soon, None, T0).is_err());
        let long = "x".repeat(MAX_MILESTONE_GOAL + 1);
        assert!(
            add_milestone(
                &doc,
                &Patch {
                    name: Some("Long"),
                    goal: Some(Some(&long)),
                    ..Default::default()
                },
                None,
                T0
            )
            .is_err()
        );
        for i in milestones_of(&doc).len()..MAX_PROJECT_MILESTONES {
            add_milestone(&doc, &named(&format!("M{i}")), None, T0).unwrap();
        }
        assert!(add_milestone(&doc, &named("One more"), None, T0).unwrap_err().contains("at most"));
    }

    #[test]
    fn a_rename_keeps_the_former_name_as_an_alias_which_no_other_milestone_keeps() {
        let doc = crate::native::canvas::doc::new_doc();
        let a = add_milestone(&doc, &named("Alpha"), None, T0).unwrap();
        update_milestone(&doc, &a, &named("First"), T0).unwrap();
        assert_eq!(milestone(&doc, &a).aliases, vec!["Alpha"]);
        let b = add_milestone(&doc, &named("Alpha"), None, T0).unwrap();
        assert!(milestone(&doc, &a).aliases.is_empty());
        let second = Patch {
            name: Some("Second"),
            due: Some(Some("2026-12-01".into())),
            goal: Some(None),
            tag: Some(Some("v1")),
            ..Default::default()
        };
        update_milestone(&doc, &b, &second, T1).unwrap();
        let m = milestone(&doc, &b);
        assert_eq!(
            (m.name.as_str(), m.aliases.clone(), m.due.as_deref(), m.tag.as_deref()),
            ("Second", vec!["Alpha".to_string()], Some("2026-12-01"), Some("v1"))
        );
        update_milestone(
            &doc,
            &b,
            &Patch {
                due: Some(None),
                tag: Some(None),
                ..Default::default()
            },
            T2,
        )
        .unwrap();
        let m = milestone(&doc, &b);
        assert_eq!((m.due, m.tag, m.goal, m.updated_at.as_deref(), m.order), (None, None, None, Some(T2), 1.0));
        assert!(update_milestone(&doc, &b, &named("First"), T2).unwrap_err().contains("already has"));
        for i in 0..MAX_ALIASES + 3 {
            update_milestone(&doc, &b, &named(&format!("Name {i}")), T2).unwrap();
        }
        let m = milestone(&doc, &b);
        assert_eq!((m.aliases.len(), m.aliases[0].clone()), (MAX_ALIASES, format!("Name {}", MAX_ALIASES + 1)));
    }

    #[test]
    fn milestones_close_ship_reopen_reorder_and_delete() {
        let doc = crate::native::canvas::doc::new_doc();
        let (a, b, c) = (
            add_milestone(&doc, &named("A"), None, T0).unwrap(),
            add_milestone(&doc, &named("B"), None, T0).unwrap(),
            add_milestone(&doc, &named("C"), None, T0).unwrap(),
        );
        close_milestone(&doc, &a, T1, (Some("ann".into()), "Ann".into())).unwrap();
        let m = milestone(&doc, &a);
        assert_eq!(
            (m.closed_at.as_deref(), m.closed_by.clone(), m.updated_at.as_deref()),
            (Some(T1), Some((Some("ann".into()), "Ann".into())), Some(T1))
        );
        assert!(close_milestone(&doc, &a, T1, (None, "Ann".into())).unwrap_err().contains("closed already"));
        ship_milestone(&doc, &a, "v1", "https://x/v1", T2).unwrap();
        let m = milestone(&doc, &a);
        assert_eq!(
            (m.closed_at.as_deref(), m.closed_by.clone(), m.shipped_at.as_deref(), m.shipped.clone()),
            (
                Some(T1),
                Some((Some("ann".into()), "Ann".into())),
                Some(T2),
                Some(("v1".into(), "https://x/v1".into()))
            )
        );
        update_milestone(
            &doc,
            &b,
            &Patch {
                tag: Some(Some("v2")),
                ..Default::default()
            },
            T0,
        )
        .unwrap();
        ship_milestone(&doc, &b, "v2", "", T2).unwrap();
        let m = milestone(&doc, &b);
        assert_eq!(
            (m.closed_at.as_deref(), m.shipped_at.as_deref(), m.closed_by, m.shipped),
            (Some(T2), Some(T2), Some((None, "Git".into())), Some(("v2".into(), String::new())))
        );
        reopen_milestone(&doc, &a, T2).unwrap();
        let m = milestone(&doc, &a);
        assert_eq!((m.closed_at, m.shipped_at, m.closed_by), (None, None, None));
        assert!(reopen_milestone(&doc, &a, T2).unwrap_err().contains("is open"));
        reopen_milestone(&doc, &b, T2).unwrap();
        let m = milestone(&doc, &b);
        assert_eq!((m.tag, m.shipped), (None, None));
        order_milestones(&doc, &[c.clone(), "unknown".into(), a.clone()]);
        assert_eq!(names(&doc), vec!["C", "A", "B"]);
        delete_milestone(&doc, &a).unwrap();
        assert_eq!(names(&doc), vec!["C", "B"]);
        assert!(delete_milestone(&doc, &a).is_err());
    }

    #[test]
    fn a_milestone_moved_in_keeps_its_id_and_dates_and_one_the_doc_has_stays_as_it_is() {
        let doc = crate::native::canvas::doc::new_doc();
        let m = Milestone {
            id: "M1".into(),
            name: "Alpha".into(),
            kind: "release".into(),
            aliases: vec!["Old".into()],
            order: 3.0,
            closed_at: Some(T1.into()),
            closed_by: Some((Some("ann".into()), "Ann".into())),
            created_by: Some("ann".into()),
            created_at: Some(T0.into()),
            updated_at: Some(T1.into()),
            ..Default::default()
        };
        assert_eq!(import_milestone(&doc, &m), Ok(true));
        assert_eq!(milestone(&doc, "M1"), m);
        assert_eq!(
            import_milestone(
                &doc,
                &Milestone {
                    name: "Changed".into(),
                    ..m.clone()
                }
            ),
            Ok(false)
        );
        assert_eq!(milestone(&doc, "M1").name, "Alpha");
        assert!(
            import_milestone(
                &doc,
                &Milestone {
                    id: "M2".into(),
                    name: "alpha".into(),
                    ..m.clone()
                }
            )
            .unwrap_err()
            .contains("already has")
        );
        assert!(
            import_milestone(
                &doc,
                &Milestone {
                    id: "M3".into(),
                    name: "none".into(),
                    ..m
                }
            )
            .is_err()
        );
    }

    #[test]
    fn votes_keep_the_name_given_and_a_renamed_shape_takes_its_votes_unless_the_new_name_has_some() {
        let doc = crate::native::canvas::doc::new_doc();
        vote(&doc, "C1", "N1", "a", ("ann", "Ann"), T0);
        vote(&doc, "C1", "N1", "a", ("bea", "Bea"), T0);
        vote(&doc, "C1", "N1", "b", ("bea", "Bea"), T1);
        rename_vote_shape(&doc, "C1", "N1", "a", "b");
        let got: Vec<(String, String, Option<String>, String)> = all_votes(&doc).into_iter().map(|v| (v.shape, v.person, v.name, v.at)).collect();
        assert_eq!(
            got,
            vec![
                ("b".into(), "ann".into(), Some("Ann".into()), T0.into()),
                ("b".into(), "bea".into(), Some("Bea".into()), T1.into())
            ]
        );
    }

    #[test]
    fn votes_are_one_per_person_the_note_itself_is_shape_empty_and_keys_that_cannot_be_read_are_skipped() {
        let doc = crate::native::canvas::doc::new_doc();
        vote(&doc, "C1", "N1", "", ("ann", ""), T1);
        vote(&doc, "C1", "N1", "", ("bea", ""), T0);
        vote(&doc, "C1", "N1", "", ("ann", ""), T2);
        vote(&doc, "C1", "N1", "A --> B/c", ("ann", ""), T0);
        let map = doc.get_or_insert_map("votes");
        {
            let mut txn = doc.transact_mut();
            for key in ["C1/N1", "C1/N1/ann", "C1//ann/", "C1/N1/bad id/", "C1/N 1/ann/"] {
                map.insert(&mut txn, key, T1);
            }
            map.insert(&mut txn, "C1/N1/cai/", 42);
        }
        let got: Vec<(String, String, String)> = all_votes(&doc).into_iter().map(|v| (v.person, v.shape, v.at)).collect();
        assert_eq!(
            got,
            vec![
                ("ann".into(), "A --> B/c".into(), T0.into()),
                ("bea".into(), String::new(), T0.into()),
                ("ann".into(), String::new(), T1.into())
            ]
        );
        unvote(&doc, "C1", "N1", "A --> B/c", "ann");
        assert_eq!(all_votes(&doc).len(), 2);
    }

    #[test]
    fn votes_are_one_per_person_and_follow_renames() {
        let doc = crate::native::canvas::doc::new_doc();
        vote(&doc, "C", "N", "1:A", ("P", "Ann"), "2026-01-01T00:00:00.000Z");
        vote(&doc, "C", "N", "1:A", ("P", "Ann"), "2026-01-02T00:00:00.000Z");
        rename_vote_shape(&doc, "C", "N", "1:A", "1:B");
        let all = all_votes(&doc);
        assert_eq!(all.len(), 1);
        assert_eq!((all[0].shape.as_str(), all[0].at.as_str()), ("1:B", "2026-01-01T00:00:00.000Z"));
        unvote(&doc, "C", "N", "1:B", "P");
        assert!(all_votes(&doc).is_empty());
    }
}
