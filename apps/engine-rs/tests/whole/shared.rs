//! Two people on one hosted project: Ann and Bea each with an engine, joined to a `lanka-host`.

use crate::harness::*;
use serde_json::{Value, json};

struct Pair {
    _world: World,
    _host: Host,
    ann: Engine,
    bea: Engine,
    bea_id: String,
    project: String,
}

/// Ann's project on the host, Bea an editor of it: both engines signed in, Bea's through an invite.
fn pair() -> Pair {
    let world = World::new();
    let host = world.host();
    let ids = host.team_of("team-a", &["Ann Admin", "Bea Builder"]);
    let (ann, bea) = (world.engine("ann"), world.engine("bea"));
    ann.start_as("Ann Admin");
    bea.start_as("Bea Builder");
    host.join(&ann, &ids[0]);
    host.join(&bea, &ids[1]);
    let project = ann.project("Shared");
    ann.post(&format!("/api/projects/{project}/publish"), json!({ "host": host.url() })).ok(200);
    let invite = ann.post(&format!("/api/projects/{project}/host/invites"), json!({ "role": "editor" })).ok(201);
    bea.post(
        "/api/join",
        json!({ "host": host.url(), "token": invite["token"], "password": invite["password"] }),
    )
    .ok(200);
    Pair {
        bea_id: ids[1].clone(),
        _world: world,
        _host: host,
        ann,
        bea,
        project,
    }
}

fn arrived(engine: &Engine, canvas: &str) {
    eventually("the canvas to arrive", 20, || {
        engine.get("/api/canvases").json()["canvases"]
            .as_array()?
            .iter()
            .any(|c| c["id"] == json!(canvas))
            .then_some(())
    });
}

fn notices(engine: &Engine, kind: &str) -> Vec<Value> {
    engine.get("/api/notifications").json()["items"]
        .as_array()
        .cloned()
        .unwrap_or_default()
        .into_iter()
        .filter(|n| n["kind"] == json!(kind))
        .collect()
}

#[test]
fn bea_sees_anns_note_and_its_item() {
    let p = pair();
    let canvas = p.ann.canvas("Plan", Some(&p.project));
    arrived(&p.bea, &canvas);
    let ann = p.ann.token("ann", false);
    let note = ann.note(&canvas, "Build the thing");
    ann.patch(&format!("/canvases/{canvas}/notes/{note}"), json!({ "state": "planned", "due": "2031-03-01" }))
        .ok(200);
    let bea = p.bea.token("bea", false);
    let seen = eventually("the note on Bea's engine", 20, || {
        let read = bea.get(&format!("/canvases/{canvas}"));
        (read.status == 200)
            .then(|| read.json())
            .filter(|c| c["notes"].as_array().is_some_and(|n| n.iter().any(|n| n["id"] == json!(note))))
    });
    let item = seen["notes"]
        .as_array()
        .and_then(|l| l.iter().find(|i| i["id"] == json!(note)))
        .expect("the item");
    assert_eq!((item["state"].as_str(), item["due"].as_str()), (Some("planned"), Some("2031-03-01")));
    let listed = eventually("the item in Bea's list", 20, || {
        Some(bea.get(&format!("/items?canvas={canvas}")).json()["items"].clone()).filter(|l| l.as_array().is_some_and(|l| !l.is_empty()))
    });
    assert_eq!(listed[0]["state"], "planned");
}

#[test]
fn assigning_an_item_to_bea_tells_bea_on_her_own_engine() {
    let p = pair();
    let canvas = p.ann.canvas("Plan", Some(&p.project));
    arrived(&p.bea, &canvas);
    let ann = p.ann.token("ann", false);
    let note = ann.note(&canvas, "Write the spec");
    ann.patch(&format!("/canvases/{canvas}/notes/{note}"), json!({ "state": "planned", "owner": p.bea_id }))
        .ok(200);
    let told = eventually("Bea's assigned notice", 20, || Some(notices(&p.bea, "assigned")).filter(|n| !n.is_empty()));
    assert!(told[0]["data"]["text"].as_str().unwrap_or_default().contains("Write the spec"), "{told:?}");
    assert!(notices(&p.ann, "assigned").is_empty(), "Ann made it: she is not told");
    let needs = p.bea.get("/api/needs-me").ok(200)["items"].clone();
    assert_eq!(
        (needs[0]["kind"].as_str(), needs[0]["title"].as_str()),
        (Some("assigned"), Some("New task: “Write the spec”")),
        "{needs}"
    );
    assert_eq!(
        (needs[0]["canvasId"].as_str(), needs[0]["nodeId"].as_str()),
        (Some(canvas.as_str()), Some(note.as_str()))
    );
}

#[test]
fn a_mention_tells_bea_and_her_reply_tells_ann() {
    let p = pair();
    let canvas = p.ann.canvas("Plan", Some(&p.project));
    arrived(&p.bea, &canvas);
    let note = p.ann.token("ann", false).note(&canvas, "Discuss");
    let bea = p.bea.token("bea", false);
    eventually("the note on Bea's engine", 20, || {
        bea.get(&format!("/canvases/{canvas}")).json()["notes"]
            .as_array()
            .filter(|n| !n.is_empty())
            .cloned()
    });
    let mention = format!("@[Bea Builder](user:{}) what do you think?", p.bea_id);
    let started = p
        .ann
        .post(&format!("/api/canvases/{canvas}/comments"), json!({ "nodeId": note, "text": mention }))
        .ok(201);
    let told = eventually("Bea's mention", 20, || Some(notices(&p.bea, "mention")).filter(|n| !n.is_empty()));
    assert!(told[0]["data"]["canvasId"] == json!(canvas), "{told:?}");
    let needs = p.bea.get("/api/needs-me").ok(200)["items"].clone();
    assert_eq!(needs[0]["title"], "Mention: @Bea Builder what do you think?", "{needs}");
    assert_eq!(
        (needs[0]["threadId"].clone(), needs[0]["notificationId"].clone()),
        (started["threadId"].clone(), told[0]["id"].clone())
    );
    p.bea
        .post(
            &format!("/api/canvases/{canvas}/comments"),
            json!({ "threadId": started["threadId"], "text": "Looks good" }),
        )
        .ok(201);
    let heard = eventually("Ann's reply notice", 20, || Some(notices(&p.ann, "reply")).filter(|n| !n.is_empty()));
    assert!(heard[0]["data"]["canvasId"] == json!(canvas), "{heard:?}");
    assert!(notices(&p.bea, "reply").is_empty());
}
