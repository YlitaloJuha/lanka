//! The start: a first start and its person, who may call the engine, what a bad setting does, what the input caps refuse.

use crate::harness::*;
use serde_json::json;

#[test]
fn first_start_names_the_person_and_makes_a_personal_project() {
    let w = World::new();
    let e = w.engine("ann");
    let before = e.get("/api/session").ok(200);
    assert_eq!(before["firstStart"], true);
    assert_eq!(before["user"]["name"], "");
    assert_eq!(e.put("/api/me/name", json!({ "name": "   " })).status, 400);
    let named = e.put("/api/me/name", json!({ "name": "Ann Admin" })).ok(200);
    assert_eq!(named["name"], "Ann Admin");
    let after = e.get("/api/session").ok(200);
    assert!(after.get("firstStart").is_none(), "{after}");
    assert_eq!(after["user"]["id"], before["user"]["id"]);
    assert_eq!(e.get("/api/me").ok(200)["name"], "Ann Admin");
    let projects = e.get("/api/projects").ok(200);
    assert_eq!(projects["projects"][0]["name"], "Personal");
    assert_eq!(projects["projects"][0]["myRole"], "owner");
    assert_eq!(e.get("/api/health").ok(200)["ok"], true);
}

#[test]
fn a_person_and_their_data_survive_a_restart() {
    let w = World::new();
    let id = {
        let e = w.engine("ann");
        e.start_as("Ann Admin");
        e.canvas("Kept", None);
        e.my_id()
    };
    let again = w.engine("ann");
    assert_eq!(again.get("/api/session").ok(200)["user"]["name"], "Ann Admin");
    assert_eq!(again.my_id(), id);
    assert_eq!(again.get("/api/canvases").ok(200)["canvases"][0]["title"], "Kept");
}

#[test]
fn only_the_apps_window_and_agent_tokens_may_call() {
    let w = World::new();
    let e = w.engine("ann");
    e.start_as("Ann");
    let none = e.raw("GET", "/api/projects", &[], None);
    assert_eq!(
        (none.status, none.json()["error"].as_str()),
        (403, Some("This Lanka answers only its own window"))
    );
    assert_eq!(e.raw("GET", "/api/projects", &[("Cookie", "lanka-engine=not-the-key")], None).status, 403);
    assert_eq!(e.raw("GET", "/api/projects", &[("Cookie", &format!("lanka-engine={KEY}"))], None).status, 200);
    let agent = e.token("agent", false);
    assert_eq!(agent.get("/projects").ok(200)["projects"][0]["name"], "Personal");
    let bearer = format!("Bearer {}", agent.token);
    let wrong_door = e.raw("GET", "/api/projects", &[("Authorization", &bearer)], None);
    assert_eq!(wrong_door.status, 403);
    let from_another_site = e.raw(
        "POST",
        "/api/projects",
        &[("Cookie", &format!("lanka-engine={KEY}")), ("Origin", "http://evil.example")],
        Some(&json!({ "name": "x" })),
    );
    assert_eq!(
        (from_another_site.status, from_another_site.json()["error"].as_str()),
        (403, Some("Cross-site request refused"))
    );
    let revoked = agent.delete("/token");
    assert_eq!(revoked.status, 204);
    assert_eq!(agent.get("/projects").status, 401);
}

#[test]
fn a_bad_setting_stops_the_start_with_what_to_fix() {
    let w = World::new();
    let said = w.engine_refused("a", &[("LANKA_BACKUP_HOUR", "27")]);
    assert!(said.contains("Lanka can't start") && said.contains("LANKA_BACKUP_HOUR=27"), "{said}");
    let said = w.engine_refused("b", &[("LANKA_ENGINE_KEY", "short")]);
    assert!(said.contains("LANKA_ENGINE_KEY: use at least 16 characters"), "{said}");
    let said = w.engine_refused("c", &[("LANKA_PUBLIC_URL", "lanka.example.com")]);
    assert!(said.contains("LANKA_PUBLIC_URL"), "{said}");
}

#[test]
fn one_engine_at_a_time_on_a_data_folder() {
    let w = World::new();
    let _first = w.engine("ann");
    let said = w.engine_refused("ann", &[]);
    assert!(said.contains("already open on this data folder"), "{said}");
}

#[test]
fn input_caps_are_refused() {
    let w = World::new();
    let e = w.engine("ann");
    e.start_as("Ann");
    let long = |n: usize| "x".repeat(n);
    assert_eq!(e.put("/api/me/name", json!({ "name": long(101) })).status, 400);
    assert_eq!(e.post("/api/projects", json!({ "name": long(81) })).status, 400);
    assert_eq!(e.post("/api/canvases", json!({ "title": long(201) })).status, 400);
    let canvas = e.canvas("Caps", None);
    let agent = e.token("agent", false);
    let note = agent.note(&canvas, "ok");
    let refused = agent.post(&format!("/canvases/{canvas}/notes"), json!({ "text": long(200_001) }));
    assert_eq!(refused.status, 400, "{}", refused.body);
    assert!(refused.json()["error"].as_str().unwrap_or_default().contains("200000"), "{}", refused.body);
    assert_eq!(
        agent.patch(&format!("/canvases/{canvas}/notes/{note}"), json!({ "title": long(201) })).status,
        400
    );
    assert_eq!(
        agent
            .patch(
                &format!("/canvases/{canvas}/notes/{note}"),
                json!({ "labels": ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k"] })
            )
            .status,
        400
    );
    assert_eq!(
        agent
            .post(&format!("/canvases/{canvas}/comments"), json!({ "noteId": note, "text": long(8001) }))
            .status,
        400
    );
    assert_eq!(
        e.post(&format!("/api/canvases/{canvas}/comments"), json!({ "nodeId": note, "text": long(8001) }))
            .status,
        400
    );
    let project = e.project("Caps");
    assert_eq!(agent.post(&format!("/projects/{project}/milestones"), json!({ "name": long(61) })).status, 400);
    assert_eq!(e.post("/api/tokens", json!({ "name": long(81) })).status, 400);
}
