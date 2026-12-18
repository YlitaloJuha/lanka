//! Three-way comparison of canvas fields. Keep the CRDT merge for independent edits.
use crate::native::canvas::{
    doc,
    format::{self, FolderDoc},
};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};
use yrs::Doc;

pub(super) fn folder(d: &Doc) -> FolderDoc {
    doc::folder_doc_from_ydoc(d, "1970-01-01T00:00:00Z")
}

/// Compare what the editor can choose. A delayed save or writer stamp can
/// advance the Yjs clock without changing any of the values being reviewed.
pub(super) fn fingerprint(mut f: FolderDoc) -> String {
    f.manifest.remove("updatedAt");
    if let Some(Value::Array(blocks)) = f.manifest.get_mut("blocks") {
        for b in blocks.iter_mut().filter_map(Value::as_object_mut) {
            b.remove("updatedAt");
        }
    }
    format::fingerprint(&f)
}

fn change(base: &str, next: &str) -> (usize, usize) {
    let start = base
        .chars()
        .zip(next.chars())
        .take_while(|(a, b)| a == b)
        .map(|(a, _)| a.len_utf8())
        .sum::<usize>();
    let end = base[start..]
        .chars()
        .rev()
        .zip(next[start..].chars().rev())
        .take_while(|(a, b)| a == b)
        .map(|(a, _)| a.len_utf8())
        .sum::<usize>();
    (start, base.len() - end)
}

fn overlap(base: &str, mine: &str, team: &str) -> bool {
    let (a, b) = change(base, mine);
    let (c, d) = change(base, team);
    a == c || (a < d && c < b)
}

fn nodes(f: &FolderDoc) -> BTreeMap<String, Value> {
    format::blocks(&f.manifest)
        .into_iter()
        .filter_map(|b| {
            let id = b.get("id")?.as_str()?;
            let mut v = Value::Object(b.clone());
            v.as_object_mut()?.remove("updatedAt");
            if let Some(text) = f.bodies.get(id) {
                v["$body"] = json!(text);
            }
            Some((id.into(), v))
        })
        .collect()
}

pub(super) fn same(a: &FolderDoc, b: &FolderDoc) -> bool {
    a.manifest.get("title") == b.manifest.get("title") && a.manifest.get("groups") == b.manifest.get("groups") && nodes(a) == nodes(b)
}

fn label(v: &Value) -> String {
    v["text"]["title"]
        .as_str()
        .filter(|s| !s.is_empty())
        .or_else(|| v["$body"].as_str()?.lines().next().filter(|s| !s.is_empty()))
        .or_else(|| v["file"]["fileName"].as_str())
        .unwrap_or("Untitled note")
        .chars()
        .take(80)
        .collect()
}

fn display(v: &Value) -> Value {
    match v {
        Value::Null | Value::String(_) => v.clone(),
        _ if v["$body"].is_string() => v["$body"].clone(),
        _ if v["title"].is_string() && v.as_object().is_some_and(|o| o.len() == 1) => v["title"].clone(),
        _ => json!(v.to_string()),
    }
}

pub(super) struct Item {
    node: Option<String>,
    key: String,
    pub(super) editable: bool,
    values: [Value; 3],
    label: String,
}

impl Item {
    /// Only replace the losing title in the project list. A third title is a newer rename.
    pub(super) fn title_change(&self, folder: &FolderDoc) -> Option<(String, String)> {
        if self.node.is_some() || self.key != "title" {
            return None;
        }
        let [_, mine, team] = &self.values;
        let chosen = folder.manifest.get("title")?;
        let previous = if chosen == mine { team } else { mine };
        Some((previous.as_str()?.to_owned(), chosen.as_str()?.to_owned()))
    }

    pub(super) fn view(&self, index: usize) -> Value {
        let field = match self.key.as_str() {
            "$body" => "Note text",
            "$node" => "Deleted note or file",
            "text" => "Note title",
            "title" => "Canvas title",
            "state" => "Task status",
            "w" => "Width",
            "x" => "Horizontal position",
            "y" => "Vertical position",
            "$group" => "Frame",
            k => k,
        };
        let [base, mine, team] = &self.values;
        json!({"id":index.to_string(),"nodeId":self.node,"label":self.label,"field":field,
        "editable":self.editable,"base":display(base),"mine":display(mine),"theirs":display(team)})
    }

    pub(super) fn apply(&self, f: &mut FolderDoc, c: &Value) -> Result<(), &'static str> {
        let v = match c["choice"].as_str() {
            Some("mine") => self.values[1].clone(),
            Some("theirs") => self.values[2].clone(),
            Some("manual") if self.editable && c["text"].is_string() => c["text"].clone(),
            _ => return Err("Choose a version for each conflict."),
        };
        let Some(id) = &self.node else {
            f.manifest.insert(self.key.clone(), v);
            return Ok(());
        };
        let list = if self.key == "$group" { "groups" } else { "blocks" };
        let blocks = f.manifest.get_mut(list).and_then(Value::as_array_mut).ok_or("Missing canvas data")?;
        match self.key.as_str() {
            "$node" | "$group" => {
                blocks.retain(|b| b["id"] != *id);
                if list == "blocks" {
                    f.bodies.remove(id);
                }
                if let Value::Object(mut block) = v {
                    if let Some(Value::String(body)) = block.remove("$body") {
                        f.bodies.insert(id.clone(), body);
                    }
                    blocks.push(Value::Object(block));
                }
            }
            "$body" => {
                f.bodies.insert(id.clone(), v.as_str().ok_or("Expected note text")?.into());
            }
            k => {
                let block = blocks
                    .iter_mut()
                    .find(|b| b["id"] == *id)
                    .and_then(Value::as_object_mut)
                    .ok_or("The note was deleted")?;
                if v.is_null() {
                    block.remove(k);
                } else {
                    block.insert(k.into(), v);
                }
            }
        }
        Ok(())
    }
}

pub(super) fn compare(base: Option<&FolderDoc>, mine: &FolderDoc, team: &FolderDoc, merged: &mut FolderDoc) -> Vec<Item> {
    let mut items = Vec::new();
    let orig = base.map(nodes).unwrap_or_default();
    let here = nodes(mine);
    let there = nodes(team);
    let title = |f: &FolderDoc| f.manifest.get("title").cloned().unwrap_or_default();
    let (a, b, c) = (base.map(title).unwrap_or_default(), title(mine), title(team));
    if a != b && a != c && b != c {
        items.push(Item {
            node: None,
            key: "title".into(),
            editable: false,
            values: [a, b, c],
            label: "Canvas".into(),
        });
    }
    for id in here.keys().chain(there.keys()).collect::<BTreeSet<_>>() {
        let o = orig.get(id).unwrap_or(&Value::Null);
        let m = here.get(id).unwrap_or(&Value::Null);
        let t = there.get(id).unwrap_or(&Value::Null);
        if m == o || t == o {
            continue;
        }
        let make = |k: &str, values: [Value; 3]| Item {
            node: Some(id.clone()),
            key: k.into(),
            editable: k == "$body",
            values,
            label: label(if m.is_null() { t } else { m }),
        };
        if m.is_null() || t.is_null() {
            if !o.is_null() {
                items.push(make("$node", [o.clone(), m.clone(), t.clone()]));
            }
            continue;
        }
        let keys = |v: &Value| v.as_object().map(|b| b.keys().cloned().collect::<Vec<_>>()).unwrap_or_default();
        for k in keys(m).into_iter().chain(keys(t)).collect::<BTreeSet<_>>() {
            let (before, left, right) = (&o[&k], &m[&k], &t[&k]);
            if before == left || before == right || matches!(k.as_str(), "updatedAt" | "createdAt" | "z" | "id" | "content") {
                continue;
            }
            if left == right {
                // Concurrent identical insertions can occur twice in the Y.Text.
                if k == "$body"
                    && let Some(s) = left.as_str()
                {
                    merged.bodies.insert(id.clone(), s.into());
                }
                continue;
            }
            if k == "$body"
                && let (Some(a), Some(b), Some(c)) = (before.as_str(), left.as_str(), right.as_str())
                && !overlap(a, b, c)
            {
                continue;
            }
            items.push(make(&k, [before.clone(), left.clone(), right.clone()]));
        }
    }
    if let Some(base) = base {
        let groups = |f: &FolderDoc| {
            f.manifest
                .get("groups")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(|v| Some((v["id"].as_str()?.to_owned(), v.clone())))
                .collect::<BTreeMap<_, _>>()
        };
        let (here, there) = (groups(mine), groups(team));
        for (id, original) in groups(base) {
            let (m, t) = (here.get(&id).cloned().unwrap_or_default(), there.get(&id).cloned().unwrap_or_default());
            if m != original && t != original && m != t {
                items.push(Item {
                    node: Some(id),
                    key: "$group".into(),
                    editable: false,
                    label: original["title"].as_str().unwrap_or("Frame").into(),
                    values: [original, m, t],
                });
            }
        }
    }
    items
}
#[cfg(test)]
mod tests {
    use super::*;
    fn plan(text: &str) -> FolderDoc {
        let mut f = FolderDoc::default();
        f.manifest
            .insert("blocks".into(), json!([{"id":"a","text":{"title":"Release"},"state":"planned","x":0}]));
        f.bodies.insert("a".into(), text.into());
        f
    }

    #[test]
    fn saving_does_not_invalidate_a_decision_but_a_new_edit_does() {
        let mut f = plan("Tuesday");
        f.manifest["blocks"][0]["createdAt"] = json!("2026-01-01");
        let before = fingerprint(f.clone());
        f.manifest.insert("updatedAt".into(), json!("2026-01-02"));
        f.manifest["blocks"][0]["updatedAt"] = json!("2026-01-02");
        assert_eq!(before, fingerprint(f.clone()));
        f.bodies.insert("a".into(), "Friday".into());
        assert_ne!(before, fingerprint(f));
    }

    #[test]
    fn replacements_and_same_position_inserts_need_review_but_independent_spans_merge() {
        assert!(overlap("Ship Monday", "Ship Tuesday", "Ship Friday"));
        assert!(overlap("🌊 here", "🌊 A here", "🌊 B here"));
        assert!(!overlap("Plan here", "New Plan here", "Plan here today"));
        assert!(!overlap("hello world", "world", "hello "));
        assert!(overlap("one two", "two", "ONE two"));
    }

    #[test]
    fn resolving_text_and_task_conflicts_preserves_independent_fields() {
        let base = plan("Ship Monday");
        let mut mine = plan("Ship Tuesday");
        let mut team = plan("Ship Friday");
        mine.manifest["blocks"][0]["state"] = json!("done");
        team.manifest["blocks"][0]["state"] = json!("in-progress");
        mine.manifest["blocks"][0]["x"] = json!(30);
        let mut merged = mine.clone();
        let items = compare(Some(&base), &mine, &team, &mut merged);
        assert_eq!(items.len(), 2);
        for item in &items {
            if item.editable {
                item.apply(&mut merged, &json!({"choice":"manual","text":"Ship Sunday"})).unwrap();
            } else {
                item.apply(&mut merged, &json!({"choice":"theirs"})).unwrap();
            }
        }
        assert_eq!(merged.bodies["a"], "Ship Sunday");
        assert_eq!(merged.manifest["blocks"][0]["state"], "in-progress");
        assert_eq!(merged.manifest["blocks"][0]["x"], 30);
    }

    #[test]
    fn editing_a_deleted_note_can_restore_it_or_keep_the_deletion() {
        let base = plan("Before");
        let mine = plan("Saved offline");
        let mut team = FolderDoc::default();
        team.manifest.insert("blocks".into(), json!([]));
        let mut merged = team.clone();
        let items = compare(Some(&base), &mine, &team, &mut merged);
        assert_eq!(items.len(), 1);
        items[0].apply(&mut merged, &json!({"choice":"mine"})).unwrap();
        assert_eq!(merged.bodies["a"], "Saved offline");
        items[0].apply(&mut merged, &json!({"choice":"theirs"})).unwrap();
        assert!(merged.bodies.is_empty());
    }
}
