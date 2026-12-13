//! One person's engine, driven over its API: canvases and notes, history, tracked items, milestones, comments, the trash.

use crate::harness::*;
use serde_json::{Value, json};

struct Setup {
    _world: World,
    e: Engine,
    a: Agent,
    project: String,
    canvas: String,
}

fn setup() -> Setup {
    let world = World::new();
    let e = world.engine("ann");
    e.start_as("Ann Admin");
    let project = e.project("Plan");
    let canvas = e.canvas("Spec", Some(&project));
    let a = e.token("agent", false);
    Setup {
        _world: world,
        e,
        a,
        project,
        canvas,
    }
}

impl Setup {
    fn note_path(&self, note: &str) -> String {
        format!("/canvases/{}/notes/{note}", self.canvas)
    }

    fn set(&self, note: &str, fields: Value) -> Value {
        self.a.patch(&self.note_path(note), fields).ok(200)
    }

    fn items(&self, query: &str) -> Vec<Value> {
        self.a.get(&format!("/items?{query}")).ok(200)["items"].as_array().cloned().unwrap_or_default()
    }

    fn read(&self) -> Value {
        self.a.get(&format!("/canvases/{}", self.canvas)).ok(200)
    }
}

fn labels(items: &[Value]) -> Vec<&str> {
    let mut l: Vec<&str> = items.iter().filter_map(|i| i["label"].as_str()).collect();
    l.sort();
    l
}

#[test]
fn notes_are_added_edited_moved_and_deleted_and_the_canvas_shows_it() {
    let s = setup();
    let one = s.a.note(&s.canvas, "First");
    let two = s.a.note(&s.canvas, "Second");
    let moved = s.set(&one, json!({ "x": 500, "y": 300 }));
    assert_eq!((moved["x"].as_f64(), moved["y"].as_f64()), (Some(500.0), Some(300.0)));
    let appended = s.set(&one, json!({ "append": "more" }));
    assert_eq!(appended["text"], "First\nmore");
    let replaced = s.set(&one, json!({ "replace": [{ "old": "more", "new": "less" }] }));
    assert_eq!(replaced["text"], "First\nless");
    // A whole new text needs the version just read; a stale one is refused
    let stale = s.a.patch(&s.note_path(&one), json!({ "text": "Overwritten", "baseVersion": "0000" }));
    assert_eq!(stale.status, 409, "{}", stale.body);
    let version = replaced["version"].as_str().unwrap();
    assert_eq!(s.set(&one, json!({ "text": "Rewritten", "baseVersion": version }))["text"], "Rewritten");

    assert_eq!(s.a.delete(&s.note_path(&two)).status, 204);
    let canvas = s.read();
    let ids: Vec<&str> = canvas["notes"].as_array().unwrap().iter().filter_map(|n| n["id"].as_str()).collect();
    assert_eq!(ids, [one.as_str()]);
    let deleted = s.e.get(&format!("/api/canvases/{}/deleted", s.canvas)).ok(200);
    assert_eq!(deleted["notes"][0]["title"], "Second");
    s.e.post(&format!("/api/canvases/{}/deleted/{two}/restore", s.canvas), json!({})).ok(200);
    assert_eq!(s.read()["notes"].as_array().unwrap().len(), 2);
}

#[test]
fn a_notes_history_keeps_each_version() {
    let s = setup();
    let note = s.a.note(&s.canvas, "v1");
    s.set(&note, json!({ "append": "v2" }));
    s.set(&note, json!({ "append": "v3" }));
    let versions = s.e.get(&format!("/api/canvases/{}/nodes/{note}/history", s.canvas)).ok(200);
    let list = versions["versions"].as_array().unwrap();
    assert_eq!(list.iter().filter_map(|v| v["seq"].as_i64()).collect::<Vec<_>>(), [3, 2, 1]);
    assert_eq!(list[0]["userName"], "agent (Ann Admin)");
    assert_eq!(s.e.get(&format!("/api/canvases/{}/nodes/{note}/history/1", s.canvas)).ok(200)["text"], "v1");
    assert_eq!(s.a.get(&format!("{}/history/2", s.note_path(&note))).ok(200)["text"], "v1\nv2");
    assert_eq!(s.e.get(&format!("/api/canvases/{}/nodes/{note}/history/9", s.canvas)).status, 404);
    s.e.post(&format!("/api/canvases/{}/nodes/{note}/restore", s.canvas), json!({ "seq": 1 }))
        .ok(200);
    assert_eq!(s.read()["notes"][0]["text"], "v1");
    let edits = s.e.get(&format!("/api/canvases/{}/edits", s.canvas)).ok(200);
    assert_eq!(edits["edits"][&note]["label"], "v1");
}

#[test]
fn undo_checks_the_current_state_of_each_note_and_shape() {
    let s = setup();
    let note = s.a.note(&s.canvas, "Flow\n\n```mermaid\nflowchart LR\n  a[Read] --> b[Send]\n```");
    for suffix in ["", "/shapes/1:a"] {
        let path = format!("{}{suffix}", s.note_path(&note));
        s.a.patch(&path, json!({ "state": "done" })).ok(200);
        s.a.patch(&path, json!({ "state": "in-progress" })).ok(200);
        let stale = s.a.patch(&path, json!({ "state": "planned", "expectedState": "done" }));
        assert_eq!(stale.status, 409, "{}", stale.body);
        s.a.patch(&path, json!({ "state": null, "expectedState": "in-progress" })).ok(200);
    }
}

#[test]
fn tracked_items_hold_state_owner_dates_parent_and_blockers() {
    let s = setup();
    let epic = s.a.note(&s.canvas, "Epic");
    let child = s.a.note(&s.canvas, "Child");
    let blocker = s.a.note(&s.canvas, "Blocker");
    s.a.note(&s.canvas, "Plain note");
    s.set(&epic, json!({ "state": "planned", "priority": "very-high" }));
    s.set(&blocker, json!({ "state": "planned" }));
    let tracked = s.set(
        &child,
        json!({ "state": "in-progress", "owner": "Ann Admin", "due": "2000-01-02", "parent": epic, "blockedBy": [blocker], "labels": ["api"], "estimate": 2 }),
    );
    assert_eq!(
        (tracked["state"].as_str(), tracked["due"].as_str(), tracked["priority"].as_str()),
        (Some("in-progress"), Some("2000-01-02"), None)
    );
    assert!(tracked["start"].is_string(), "going in progress sets the start to today: {tracked}");

    assert_eq!(labels(&s.items("filter=all")), ["Blocker", "Child", "Epic"]);
    let mine = s.items("filter=mine");
    assert_eq!(labels(&mine), ["Child"]);
    assert_eq!(mine[0]["owner"]["name"], "Ann Admin");
    assert_eq!(labels(&s.items("filter=late")), ["Child"]);
    assert_eq!(labels(&s.items("filter=blocked")), ["Child"]);
    assert_eq!(labels(&s.items(&format!("parent={epic}"))), ["Child"]);
    assert_eq!(labels(&s.items("state=planned")), ["Blocker", "Epic"]);
    assert_eq!(labels(&s.items("priority=very-high")), ["Epic"]);
    assert_eq!(labels(&s.items("label=api")), ["Child"]);
    let epic_row = s.items("filter=all").into_iter().find(|i| i["label"] == "Epic").unwrap();
    assert_eq!(epic_row["children"], json!({ "done": 0, "total": 1 }));

    // Done unblocks the child; clearing a field takes it away
    s.set(&blocker, json!({ "state": "done" }));
    assert!(s.items("filter=blocked").is_empty());
    s.set(&child, json!({ "state": "done", "due": null, "owner": null }));
    assert!(s.items("filter=late").is_empty() && s.items("filter=mine").is_empty());
    let epic_row = s.items("filter=all").into_iter().find(|i| i["label"] == "Epic").unwrap();
    assert_eq!(epic_row["children"], json!({ "done": 1, "total": 1 }));

    let bad_state = s.a.patch(&s.note_path(&child), json!({ "state": "finished" }));
    assert_eq!(bad_state.status, 400, "{}", bad_state.body);
    assert_eq!(s.a.patch(&s.note_path(&child), json!({ "due": "tomorrow" })).status, 400);
    assert_eq!(s.a.patch(&s.note_path(&child), json!({ "owner": "Nobody Here" })).status, 400);
}

#[test]
fn milestones_count_their_items_and_closing_moves_the_unfinished() {
    let s = setup();
    let base = format!("/projects/{}/milestones", s.project);
    let v1 = s.a.post(&base, json!({ "name": "v1", "due": "2031-01-01" })).ok(201);
    s.a.post(&base, json!({ "name": "v2" })).ok(201);
    assert_eq!(v1["state"], "current");
    assert_eq!(s.a.post(&base, json!({ "name": "V1" })).status, 409, "names are unique in a project, any case");
    let (a, b, c) = (s.a.note(&s.canvas, "Shipped"), s.a.note(&s.canvas, "Working"), s.a.note(&s.canvas, "Waiting"));
    s.set(&a, json!({ "state": "done", "milestones": ["v1"], "estimate": 2 }));
    s.set(&b, json!({ "state": "in-progress", "milestones": ["v1"], "estimate": 3 }));
    s.set(&c, json!({ "state": "planned", "milestones": ["v1"] }));
    let progress = |name: &str| {
        let list = s.e.get(&format!("/api/projects/{}/milestones", s.project)).ok(200);
        list["milestones"].as_array().unwrap().iter().find(|m| m["name"] == name).unwrap()["progress"].clone()
    };
    let p = progress("v1");
    assert_eq!((p["items"].as_u64(), p["done"].as_u64(), p["inProgress"].as_u64()), (Some(3), Some(1), Some(1)));
    assert_eq!(
        (p["estimate"].as_f64(), p["estimateDone"].as_f64(), p["unestimated"].as_u64()),
        (Some(5.0), Some(2.0), Some(1))
    );
    assert_eq!(progress("v2")["items"], 0);
    assert_eq!(labels(&s.items("milestone=v1")), ["Shipped", "Waiting", "Working"]);

    let closed = s.a.post(&format!("{base}/v1/close"), json!({ "moveTo": "v2" })).ok(200);
    assert_eq!((closed["moved"].as_u64(), closed["milestone"]["state"].as_str()), (Some(2), Some("closed")));
    assert_eq!(labels(&s.items("milestone=v2")), ["Waiting", "Working"]);
    assert_eq!(labels(&s.items("milestone=v1")), ["Shipped"]);
    assert_eq!(progress("v2")["items"], 2);
    let reopened = s.a.patch(&format!("{base}/v1"), json!({ "open": true })).ok(200);
    assert_eq!(reopened["state"], "current");
    assert_eq!(s.a.post(&format!("{base}/v2/close"), json!({ "moveTo": "nowhere" })).status, 404);
    let web =
        s.e.post(&format!("/api/projects/{}/milestones", s.project), json!({ "name": "v3", "goal": "Ship it" }))
            .ok(201);
    assert_eq!(web["goal"], "Ship it");
}

#[test]
fn comment_threads_are_added_replied_edited_resolved_and_deleted() {
    let s = setup();
    let note = s.a.note(&s.canvas, "Discuss the plan");
    let path = format!("/api/canvases/{}/comments", s.canvas);
    let first = s.e.post(&path, json!({ "nodeId": note, "text": "Why this way?" })).ok(201);
    let thread = first["threadId"].as_str().unwrap().to_string();
    let reply =
        s.a.post(&format!("/canvases/{}/comments", s.canvas), json!({ "threadId": thread, "text": "Because." }))
            .ok(201);
    let threads = s.e.get(&path).ok(200)["threads"].clone();
    assert_eq!(threads.as_array().unwrap().len(), 1);
    let texts: Vec<&str> = threads[0]["comments"].as_array().unwrap().iter().filter_map(|c| c["text"].as_str()).collect();
    assert_eq!(texts, ["Why this way?", "Because."]);

    let id = reply["id"].as_str().unwrap();
    s.a.patch(&format!("/canvases/{}/comments/{id}", s.canvas), json!({ "text": "Because of cost." }))
        .ok(200);
    assert_eq!(
        s.a.get(&format!("/canvases/{}/comments", s.canvas)).ok(200)["threads"][0]["comments"][1]["text"],
        "Because of cost."
    );
    s.a.post(&format!("/canvases/{}/comments/{thread}/resolve", s.canvas), json!({ "resolved": true }))
        .ok(200);
    assert!(s.a.get(&format!("/canvases/{}/comments", s.canvas)).ok(200)["threads"][0]["resolved"] == json!(true));
    s.a.post(&format!("/canvases/{}/comments/{thread}/resolve", s.canvas), json!({ "resolved": false }))
        .ok(200);
    assert!(s.a.get(&format!("/canvases/{}/comments", s.canvas)).ok(200)["threads"][0]["resolved"] != json!(true));
    assert_eq!(s.a.delete(&format!("/canvases/{}/comments/{id}", s.canvas)).status, 204);
    assert_eq!(s.e.get(&path).ok(200)["threads"][0]["comments"].as_array().unwrap().len(), 1);
    assert_eq!(s.e.post(&path, json!({ "nodeId": note, "text": "  " })).status, 400);
}

#[test]
fn the_trash_holds_a_canvas_until_it_is_restored_or_purged_and_purging_takes_its_comments_and_votes() {
    let s = setup();
    let note = s.a.note(&s.canvas, "Proposal");
    s.set(&note, json!({ "state": "not-planned" }));
    s.e.post(
        &format!("/api/canvases/{}/comments", s.canvas),
        json!({ "nodeId": note, "text": "Remember this" }),
    )
    .ok(201);
    s.e.put(&format!("/api/canvases/{}/votes", s.canvas), json!({ "node": note })).ok(200);
    assert_eq!(
        s.e.get(&format!("/api/canvases/{}/votes", s.canvas)).ok(200)["votes"].as_array().unwrap().len(),
        1
    );

    assert_eq!(s.a.delete(&format!("/canvases/{}", s.canvas)).ok(200)["trashed"], true);
    let trash = s.e.get("/api/trash").ok(200);
    assert_eq!(trash["canvases"][0]["id"], json!(s.canvas));
    assert!(s.e.get("/api/canvases").ok(200)["canvases"].as_array().unwrap().is_empty());
    s.e.post(&format!("/api/trash/{}/restore", s.canvas), json!({})).ok(200);
    assert_eq!(s.e.get("/api/canvases").ok(200)["canvases"][0]["id"], json!(s.canvas));
    assert_eq!(s.read()["notes"][0]["text"], "Proposal");
    assert_eq!(
        s.e.get(&format!("/api/canvases/{}/votes", s.canvas)).ok(200)["votes"].as_array().unwrap().len(),
        1
    );

    s.a.delete(&format!("/canvases/{}", s.canvas)).ok(200);
    assert_eq!(s.e.delete(&format!("/api/trash/{}", s.canvas)).status, 204);
    assert!(s.e.get("/api/trash").ok(200)["canvases"].as_array().unwrap().is_empty());
    assert_eq!(s.e.delete(&format!("/api/trash/{}", s.canvas)).status, 404);
    assert_eq!(s.e.post(&format!("/api/trash/{}/restore", s.canvas), json!({})).status, 404);
    assert!(
        s.e.get(&format!("/api/canvases/{}/comments", s.canvas)).ok(200)["threads"]
            .as_array()
            .unwrap()
            .is_empty()
    );
    assert!(
        s.e.get(&format!("/api/canvases/{}/votes", s.canvas)).ok(200)["votes"]
            .as_array()
            .unwrap()
            .is_empty()
    );
    assert_eq!(s.a.get(&format!("/canvases/{}", s.canvas)).status, 404);
}

#[test]
fn a_deleted_project_waits_in_the_trash_too() {
    let s = setup();
    assert_eq!(
        s.e.delete(&format!("/api/projects/{}", s.project)).status,
        409,
        "a project with canvases is not deleted"
    );
    let spare = s.e.project("Spare");
    assert_eq!(s.e.delete(&format!("/api/projects/{spare}")).status, 204);
    assert_eq!(s.e.get("/api/trash").ok(200)["projects"][0]["id"], json!(spare));
    s.e.post(&format!("/api/trash/projects/{spare}/restore"), json!({})).ok(200);
    let names: Vec<String> = s.e.get("/api/projects").ok(200)["projects"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["name"].as_str().unwrap().to_string())
        .collect();
    assert!(names.contains(&"Spare".to_string()), "{names:?}");
    s.e.delete(&format!("/api/projects/{spare}"));
    assert_eq!(s.e.delete(&format!("/api/trash/projects/{spare}")).status, 204);
    assert!(s.e.get("/api/trash").ok(200)["projects"].as_array().unwrap().is_empty());
}

#[test]
fn implement_starts_claude_code_only_from_this_computer_and_on_a_linked_repo() {
    let world = World::new();
    let e = world.engine("ann");
    e.start_as("Ann Admin");
    let canvas = e.canvas("Spec", Some(&e.project("Plan")));
    let note = e.token("agent", false).note(&canvas, "# Brake light\nIt lights.");
    let url = "/api/claude/local/implement";
    let unlinked = e.post(url, json!({ "canvasId": canvas, "node": note }));
    assert_eq!(
        (unlinked.status, unlinked.json()["error"].as_str()),
        (404, Some("This project has no linked repository"))
    );
    assert_eq!(e.post(url, json!({ "canvasId": canvas })).status, 400);
    let cookie = format!("lanka-engine={KEY}");
    let elsewhere = e.raw(
        "POST",
        url,
        &[("Cookie", &cookie), ("X-Forwarded-For", "192.168.1.20")],
        Some(&json!({ "canvasId": canvas, "node": note })),
    );
    assert_eq!(elsewhere.status, 404);
    assert!(!world.path("terminal.log").exists(), "no session started");
}
