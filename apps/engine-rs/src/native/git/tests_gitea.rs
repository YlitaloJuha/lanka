//! Gitea's and Forgejo's answers, from fixtures written by hand from the v1 API's shapes (`tests/fixtures/git/gitea.json`).

use super::gitcore::{Spec, parse_ref_key};
use super::gitea::*;
use super::github::{self, Ask, Link, feed_target, trim};
use serde_json::{Value, json};

fn fx() -> Value {
    serde_json::from_str(include_str!("../../../tests/fixtures/git/gitea.json")).unwrap()
}

fn link(kind: &str) -> Link {
    Link {
        spec: Spec {
            kind: kind.into(),
            web_base: "https://gitea.example.test".into(),
            path: "ann/widget".into(),
        },
        api_base: "https://gitea.example.test/api/v1".into(),
        branch: "trunk".into(),
    }
}

fn feed(name: &str) -> Value {
    trim(name, &prepare(name, &fx()[name]))
}

#[test]
fn addresses_use_limit_and_forgejo_lists_actions_as_tasks() {
    let ask = |feed| Ask { feed, arg: None };
    assert_eq!(
        feed_target(&link("gitea"), &ask("pulls")),
        "/repos/ann/widget/pulls?state=all&sort=recentupdate&limit=30"
    );
    assert_eq!(feed_target(&link("gitea"), &ask("runs")), "/repos/ann/widget/actions/runs?limit=30");
    assert_eq!(feed_target(&link("forgejo"), &ask("runs")), "/repos/ann/widget/actions/tasks?limit=30");
    assert_eq!(feed_target(&link("gitea"), &ask("releases")), "/repos/ann/widget/releases?limit=10");
    assert!(!has_feed("events") && has_feed("pulls"));
}

#[test]
fn repo_and_pulls_read_like_github_with_wip_titles_as_drafts() {
    let r = feed("repo");
    assert_eq!(
        (r["fullName"].as_str(), r["branch"].as_str(), r["private"].as_bool()),
        (Some("ann/widget"), Some("trunk"), Some(false))
    );
    let p = feed("pulls");
    assert_eq!(
        (p[0]["number"].as_i64(), p[0]["state"].as_str(), p[0]["draft"].as_bool()),
        (Some(5), Some("open"), Some(true))
    );
    assert_eq!(
        (p[1]["state"].as_str(), p[1]["mergedAt"].as_str(), p[1]["draft"].as_bool()),
        (Some("merged"), Some("2026-11-29T09:00:00Z"), Some(false))
    );
}

#[test]
fn issues_leave_pull_requests_out() {
    let i = feed("issues");
    assert_eq!(i.as_array().unwrap().len(), 1);
    assert_eq!((i[0]["number"].as_i64(), i[0]["state"].as_str()), (Some(7), Some("open")));
}

#[test]
fn actions_words_become_status_and_conclusion() {
    let r = feed("runs");
    assert_eq!(
        (r[0]["status"].as_str(), r[0]["conclusion"].as_str(), r[0]["name"].as_str()),
        (Some("completed"), Some("success"), Some("ci.yml"))
    );
    assert_eq!(
        (r[1]["status"].as_str(), r[1].get("conclusion"), r[1]["event"].as_str()),
        (Some("in_progress"), None, Some("pull_request"))
    );
    assert_eq!(r[0]["title"], "Ship it");
    assert_eq!(github::ci_of_runs(&r.as_array().unwrap()[..1]), "success");
}

#[test]
fn commits_statuses_releases_tags_and_branches() {
    assert_eq!(feed("commits")[0]["author"], "Ann");
    assert_eq!(feed("statuses"), json!({ "state": "failure", "total": 2 }));
    assert_eq!(feed("releases")[0]["tag"], "v1.0.0");
    assert_eq!(feed("tags")[0], json!({ "name": "v1.0.0", "sha": "eeee555555555555555555555555555555555555" }));
    assert_eq!(
        feed("branches")[0],
        json!({ "name": "trunk", "sha": "aaaa111111111111111111111111111111111111", "protected": true })
    );
}

#[test]
fn lookups_use_the_same_pages_and_forgejo_skips_a_single_run() {
    let on = |_: &str| true;
    assert_eq!(
        look_path(&link("gitea"), &parse_ref_key("pull:5").unwrap(), &on).as_deref(),
        Some("/repos/ann/widget/pulls/5")
    );
    assert_eq!(
        look_path(&link("gitea"), &parse_ref_key("run:21").unwrap(), &on).as_deref(),
        Some("/repos/ann/widget/actions/runs/21")
    );
    assert!(look_path(&link("forgejo"), &parse_ref_key("run:21").unwrap(), &on).is_none());
    assert_eq!(pull(&fx()["pulls"][0])["draft"], true);
    assert_eq!(pull(&fx()["pulls"][1])["draft"], false);
}
