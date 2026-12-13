//! GitLab's answers, from fixtures written by hand from the v4 API's shapes (`tests/fixtures/git/gitlab.json`).

use super::gitcore::{Spec, parse_ref_key};
use super::github::{self, Link};
use super::gitlab::*;
use serde_json::{Value, json};

fn fx() -> Value {
    serde_json::from_str(include_str!("../../../tests/fixtures/git/gitlab.json")).unwrap()
}

fn link() -> Link {
    Link {
        spec: Spec {
            kind: "gitlab".into(),
            web_base: "https://gitlab.example.test".into(),
            path: "acme/tools/widget".into(),
        },
        api_base: "https://gitlab.example.test/api/v4".into(),
        branch: "main".into(),
    }
}

fn feed(name: &str) -> Value {
    trim(&link(), name, &fx()[name])
}

#[test]
fn a_project_is_asked_for_by_its_path_encoded() {
    assert_eq!(project_path(&link()), "/projects/acme%2Ftools%2Fwidget");
    assert_eq!(
        feed_target(&link(), "pulls", None),
        "/projects/acme%2Ftools%2Fwidget/merge_requests?state=all&order_by=updated_at&sort=desc&per_page=30"
    );
    assert_eq!(
        feed_target(&link(), "commits", None),
        "/projects/acme%2Ftools%2Fwidget/repository/commits?ref_name=main&per_page=30"
    );
    assert_eq!(
        feed_target(&link(), "pullCommits", Some("4")),
        "/projects/acme%2Ftools%2Fwidget/merge_requests/4/commits?per_page=30"
    );
}

#[test]
fn the_repo_is_named_by_its_namespace_and_private_unless_public() {
    let r = feed("repo");
    assert_eq!(
        (r["fullName"].as_str(), r["branch"].as_str(), r["private"].as_bool()),
        (Some("acme/tools/widget"), Some("main"), Some(true))
    );
}

#[test]
fn merge_requests_become_pulls() {
    let p = feed("pulls");
    assert_eq!(
        (p[0]["number"].as_i64(), p[0]["state"].as_str(), p[0]["draft"].as_bool()),
        (Some(4), Some("open"), Some(true))
    );
    assert_eq!(
        (p[0]["title"].as_str(), p[0]["head"].as_str(), p[0]["base"].as_str(), p[0]["author"].as_str()),
        (Some("Add the gizmo"), Some("gizmo"), Some("main"), Some("ann"))
    );
    assert_eq!(p[0]["notes"], json!([{ "canvasId": "canvas-abc1", "nodeId": "n1" }]));
    assert_eq!(
        (p[1]["state"].as_str(), p[1]["mergedAt"].as_str()),
        (Some("merged"), Some("2026-11-29T09:00:00.000Z"))
    );
    assert_eq!(
        (p[2]["state"].as_str(), p[2]["closedAt"].as_str()),
        (Some("closed"), Some("2026-11-20T09:00:00.000Z"))
    );
    assert!(p[2].get("mergedAt").is_none() && p[0]["headSha"].as_str().unwrap().starts_with("bbbb"));
}

#[test]
fn issues_use_their_project_numbers() {
    let i = feed("issues");
    assert_eq!((i[0]["number"].as_i64(), i[0]["state"].as_str()), (Some(9), Some("open")));
    assert!(i[0]["url"].as_str().unwrap().ends_with("/-/issues/9"));
    assert_eq!(
        (i[1]["state"].as_str(), i[1]["closedAt"].as_str()),
        (Some("closed"), Some("2026-12-01T08:00:00.000Z"))
    );
}

#[test]
fn pipelines_are_runs_and_merge_request_pipelines_are_pull_events() {
    let r = feed("runs");
    assert_eq!(
        (r[0]["status"].as_str(), r[0].get("conclusion"), r[0]["event"].as_str()),
        (Some("in_progress"), None, Some("push"))
    );
    assert_eq!(r[0]["title"], "Pipeline #12 on main");
    assert_eq!(
        (r[1]["status"].as_str(), r[1]["conclusion"].as_str(), r[1]["event"].as_str()),
        (Some("completed"), Some("failure"), Some("pull_request"))
    );
    assert_eq!(github::ci_of_runs(&r.as_array().unwrap()[1..]), "failure");
    assert_eq!(github::ci_of_runs(&r.as_array().unwrap()[..1]), "pending");
}

#[test]
fn commits_pushes_statuses_releases_tags_and_branches() {
    let c = feed("commits");
    assert_eq!(
        (c[0]["author"].as_str(), c[0]["email"].as_str(), c[0]["at"].as_str()),
        (Some("Ann"), Some("ann@example.test"), Some("2026-12-01T09:59:00.000Z"))
    );
    assert!(c[0]["message"].as_str().unwrap().starts_with("Ship it\n"));
    let e = feed("events");
    assert_eq!(e.as_array().unwrap().len(), 1);
    assert_eq!((e[0]["ref"].as_str(), e[0]["by"].as_str()), (Some("refs/heads/main"), Some("ann")));
    assert_eq!(feed("statuses"), json!({ "state": "pending", "total": 2 }));
    let rel = feed("releases");
    assert_eq!(rel[0]["url"], "https://gitlab.example.test/acme/tools/widget/-/releases/v1.0.0");
    assert_eq!(rel[1]["prerelease"], true);
    assert!(rel[1].get("name").is_none());
    assert_eq!(rel[1]["url"], "https://gitlab.example.test/acme/tools/widget/-/releases/v1.1.0-rc1");
    assert_eq!(feed("tags"), json!([{ "name": "v1.0.0", "sha": "eeee555555555555555555555555555555555555" }]));
    assert_eq!(
        feed("branches")[0],
        json!({ "name": "main", "sha": "aaaa111111111111111111111111111111111111", "protected": true })
    );
}

#[test]
fn chips_say_merge_request_marks_and_states() {
    let ci = |_: &str| "success".to_string();
    let r = parse_ref_key("pull:4").unwrap();
    assert_eq!(
        look_path(&link(), &r, &|_| true).as_deref(),
        Some("/projects/acme%2Ftools%2Fwidget/merge_requests/4")
    );
    let chip = ref_of(&r, &fx()["pulls"][0], &link(), &ci).unwrap();
    assert_eq!(
        (chip["label"].as_str(), chip["state"].as_str(), chip["ci"].as_str(), chip["kind"].as_str()),
        (Some("!4"), Some("draft"), Some("success"), Some("pull"))
    );
    let issue = ref_of(&parse_ref_key("issue:9").unwrap(), &fx()["issues"][0], &link(), &ci).unwrap();
    assert_eq!((issue["label"].as_str(), issue["state"].as_str()), (Some("#9"), Some("open")));
    let rel = ref_of(&parse_ref_key("release:v1.0.0").unwrap(), &fx()["releases"][0], &link(), &ci).unwrap();
    assert_eq!(rel["url"], "https://gitlab.example.test/acme/tools/widget/-/releases/v1.0.0");
    let commit = ref_of(&parse_ref_key("commit:aaaa111").unwrap(), &fx()["commits"][0], &link(), &ci).unwrap();
    assert_eq!((commit["label"].as_str(), commit["title"].as_str()), (Some("aaaa111"), Some("Ship it")));
}
