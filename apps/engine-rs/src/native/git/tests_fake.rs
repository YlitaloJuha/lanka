//! Linking, the board, issues and branches against fake GitLab and Gitea servers on 127.0.0.1 (never the internet).
//! The fakes answer from the fixtures in `tests/fixtures/git` and refuse a request without the host's own token header.

use crate::config::{Env, engine_config};
use crate::native::Engine;
use axum::Router;
use axum::extract::Request;
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use serde_json::{Value, json};
use std::sync::{Arc, Mutex};

type Reply = fn(&str, &str, &str, &HeaderMap) -> (u16, Value);
type Seen = Arc<Mutex<Vec<String>>>;

async fn serve(reply: Reply) -> (String, Seen) {
    let seen: Seen = Arc::default();
    let log = seen.clone();
    let app = Router::new().fallback(move |req: Request| {
        let log = log.clone();
        async move {
            let (method, path, query) = (
                req.method().to_string(),
                req.uri().path().to_string(),
                req.uri().query().unwrap_or("").to_string(),
            );
            log.lock().unwrap().push(format!("{method} {path}?{query}"));
            let (status, body) = reply(&method, &path, &query, req.headers());
            let r: Response = (StatusCode::from_u16(status).unwrap(), axum::Json(body)).into_response();
            r
        }
    });
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (base, seen)
}

fn engine(dir: &std::path::Path) -> Engine {
    let mut c = engine_config(&Env::new());
    c.db = dir.join("journal.sqlite");
    c.library = dir.join("library");
    c.data = dir.to_path_buf();
    c.git_loopback = true;
    Engine::open(&c, &Env::new()).expect("an engine")
}

fn fixture(name: &str) -> Value {
    let text = match name {
        "gitlab" => include_str!("../../../tests/fixtures/git/gitlab.json"),
        _ => include_str!("../../../tests/fixtures/git/gitea.json"),
    };
    serde_json::from_str(text).unwrap()
}

// --- GitLab ---

fn gitlab(method: &str, path: &str, query: &str, headers: &HeaderMap) -> (u16, Value) {
    let fx = fixture("gitlab");
    if headers
        .get("private-token")
        .and_then(|t| t.to_str().ok())
        .is_none_or(|t| !t.starts_with("glpat-"))
    {
        return (401, json!({ "message": "401 Unauthorized" }));
    }
    let Some(rest) = path.strip_prefix("/api/v4/projects/acme%2Ftools%2Fwidget") else {
        return (404, json!({ "message": "404 Project Not Found" }));
    };
    match (method, rest) {
        ("GET", "") => (200, fx["repo"].clone()),
        ("GET", "/pipelines") => (200, fx["runs"].clone()),
        ("GET", "/merge_requests") => (200, fx["pulls"].clone()),
        ("GET", "/merge_requests/4/commits") | ("GET", "/repository/commits") => (200, fx["commits"].clone()),
        ("GET", "/issues") => (200, fx["issues"].clone()),
        ("POST", "/issues") => (
            201,
            json!({ "iid": 10, "title": "New one", "web_url": "https://gitlab.example.test/acme/tools/widget/-/issues/10" }),
        ),
        ("GET", "/events") => (200, fx["events"].clone()),
        ("GET", "/releases") => (200, fx["releases"].clone()),
        ("GET", "/repository/tags") => (200, fx["tags"].clone()),
        ("GET", "/repository/branches") => (200, fx["branches"].clone()),
        ("POST", "/repository/branches") if query.contains("branch=taken") => (400, json!({ "message": "Branch already exists" })),
        ("POST", "/repository/branches") => (
            201,
            json!({ "name": "lk-feature", "commit": { "id": "aaaa111111111111111111111111111111111111" } }),
        ),
        ("GET", "/repository/branches/taken") => (200, json!({ "name": "taken", "commit": { "id": "bbbb222222222222222222222222222222222222" } })),
        ("GET", r) if r.ends_with("/statuses") => (200, fx["statuses"].clone()),
        _ => (404, json!({ "message": "404 Not Found" })),
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn gitlab_links_shows_its_board_and_writes_issues_and_branches() {
    let dir = tempfile::tempdir().unwrap();
    let e = engine(dir.path());
    let (base, seen) = serve(gitlab).await;
    let host = e.git_host_add("gitlab", "Team GitLab", &base, None, None, "ann").unwrap();
    assert_eq!(host.web_base, base);
    assert!(
        e.git_link("p1", "acme/tools/widget", Some("glpat-read"), "commits", "ann", Some(&host.id), false)
            .await
            .is_ok()
    );

    let board = e.git_board("p1", true, false);
    let link = &board["link"];
    assert_eq!(link["repo"], "acme/tools/widget");
    assert_eq!(link["branch"], "main");
    assert_eq!(
        (link["host"]["kind"].as_str(), link["host"]["name"].as_str()),
        (Some("gitlab"), Some("Team GitLab"))
    );
    assert_eq!(link["words"]["request"], "merge request");
    assert_eq!(link["words"]["requestMark"], "!");
    assert_eq!(link["private"], true);
    assert_eq!(board["pulls"].as_array().unwrap().len(), 3);
    assert_eq!(board["pulls"][0]["state"], "open");
    assert_eq!(board["pulls"][1]["state"], "merged");
    assert_eq!(board["runs"][0]["status"], "in_progress");
    assert_eq!(board["releases"][0]["tag"], "v1.0.0");
    assert_eq!(board["commits"][0]["author"], "Ann");

    let paths = seen.lock().unwrap().join("\n");
    assert!(paths.contains("GET /api/v4/projects/acme%2Ftools%2Fwidget?"), "{paths}");
    assert!(paths.contains("merge_requests?state=all"), "{paths}");

    assert!(e.git_set_write_token("p1", "glpat-write", "ann").await.is_ok());
    let (n, url, title) = e.git_create_issue("p1", "New one", "Body").await.ok().unwrap();
    assert_eq!((n, title.as_str()), (10, "New one"));
    assert!(url.ends_with("/-/issues/10"));
    let (name, sha, existed, link) = e.git_create_branch("p1", "lk-feature").await.ok().unwrap();
    assert_eq!((name.as_str(), sha.starts_with("aaaa"), existed), ("lk-feature", true, false));
    assert!(link.unwrap().ends_with("/-/tree/lk-feature"));
    let (_, sha, existed, _) = e.git_create_branch("p1", "taken").await.ok().unwrap();
    assert_eq!((sha.starts_with("bbbb"), existed), (true, true));

    let (issues, more, path) = e.git_issues_for_import("p1", "open", None, None, 10).await.unwrap();
    assert_eq!((issues.len(), more, path.as_str()), (2, false, "acme/tools/widget"));
    assert_eq!(issues[0]["labels"], json!(["bug", "p1"]));
    assert_eq!(issues[0]["milestone"], json!({ "title": "v1", "due": "2026-12-31" }));
    assert!(
        seen.lock()
            .unwrap()
            .iter()
            .any(|p| p.contains("/issues?state=opened&order_by=created_at&sort=asc"))
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_gitlab_token_the_host_refuses_does_not_link() {
    let dir = tempfile::tempdir().unwrap();
    let e = engine(dir.path());
    let (base, _) = serve(gitlab).await;
    let host = e.git_host_add("gitlab", "Team GitLab", &base, None, None, "ann").unwrap();
    let Err(refused) = e
        .git_link("p1", "acme/tools/widget", Some("wrong"), "activity", "ann", Some(&host.id), false)
        .await
    else {
        panic!("linked with a refused token");
    };
    assert!(refused.0.contains("refused this token"), "{}", refused.0);
    assert!(e.git_board("p1", true, false)["link"].is_null());
}

// --- Gitea ---

fn gitea(method: &str, path: &str, _query: &str, headers: &HeaderMap) -> (u16, Value) {
    let fx = fixture("gitea");
    if headers
        .get("authorization")
        .and_then(|t| t.to_str().ok())
        .is_none_or(|t| !t.starts_with("token "))
    {
        return (401, json!({ "message": "token is required" }));
    }
    let Some(rest) = path.strip_prefix("/api/v1/repos/ann/widget") else {
        return (404, json!({ "message": "The target couldn't be found." }));
    };
    match (method, rest) {
        ("GET", "") => (200, fx["repo"].clone()),
        ("GET", "/actions/runs") => (200, fx["runs"].clone()),
        ("GET", "/pulls") => (200, fx["pulls"].clone()),
        ("GET", "/issues") => (200, fx["issues"].clone()),
        ("POST", "/issues") => (
            201,
            json!({ "number": 8, "title": "New one", "html_url": "https://gitea.example.test/ann/widget/issues/8" }),
        ),
        ("GET", "/commits") | ("GET", "/pulls/5/commits") => (200, fx["commits"].clone()),
        ("GET", "/commits/trunk/status") => (200, fx["statuses"].clone()),
        ("GET", "/releases") => (200, fx["releases"].clone()),
        ("GET", "/tags") => (200, fx["tags"].clone()),
        ("GET", "/branches") => (200, fx["branches"].clone()),
        ("POST", "/branches") => (
            201,
            json!({ "name": "lk-feature", "commit": { "id": "aaaa111111111111111111111111111111111111" } }),
        ),
        _ => (404, json!({ "message": "not found" })),
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn gitea_links_shows_its_board_and_writes_issues_and_branches() {
    let dir = tempfile::tempdir().unwrap();
    let e = engine(dir.path());
    let (base, seen) = serve(gitea).await;
    let host = e.git_host_add("gitea", "Team Gitea", &base, None, None, "ann").unwrap();
    assert!(
        e.git_link("p1", "ann/widget", Some("0123456789abcdef"), "commits", "ann", Some(&host.id), false)
            .await
            .is_ok()
    );

    let board = e.git_board("p1", true, false);
    let link = &board["link"];
    assert_eq!((link["repo"].as_str(), link["branch"].as_str()), (Some("ann/widget"), Some("trunk")));
    assert_eq!(
        (link["host"]["kind"].as_str(), link["words"]["request"].as_str()),
        (Some("gitea"), Some("pull request"))
    );
    assert_eq!(board["pulls"].as_array().unwrap().len(), 2);
    assert_eq!(board["pulls"][0]["draft"], true);
    assert_eq!(board["pulls"][1]["state"], "merged");
    assert_eq!(board["runs"][0]["conclusion"], "success");
    assert_eq!(board["releases"][0]["tag"], "v1.0.0");
    assert_eq!(board["commits"][0]["sha"].as_str().map(|s| s.len()), Some(40));
    assert!(
        seen.lock()
            .unwrap()
            .iter()
            .any(|p| p.starts_with("GET /api/v1/repos/ann/widget/pulls?state=all&sort=recentupdate&limit=30"))
    );

    assert!(e.git_set_write_token("p1", "fedcba9876543210", "ann").await.is_ok());
    let (n, _, _) = e.git_create_issue("p1", "New one", "Body").await.ok().unwrap();
    assert_eq!(n, 8);
    let (name, _, existed, _) = e.git_create_branch("p1", "lk-feature").await.ok().unwrap();
    assert_eq!((name.as_str(), existed), ("lk-feature", false));
    let (issues, _, _) = e.git_issues_for_import("p1", "open", None, None, 10).await.unwrap();
    assert_eq!(issues.len(), 1);
    assert_eq!(issues[0]["milestone"]["title"], "v1");
}

#[tokio::test(flavor = "multi_thread")]
async fn a_fresh_engine_has_no_hosts_and_a_host_exists_once_someone_uses_its_address() {
    let dir = tempfile::tempdir().unwrap();
    let e = engine(dir.path());
    assert!(e.git_hosts().is_empty() && e.git_host_choices().is_empty() && e.git_admin_hosts().is_empty());
    assert!(e.git_host_for(None).is_none());
    let (gh, made) = e.git_host_ensure("github", "https://github.com", "ann").unwrap();
    assert!(made && gh.name == "GitHub" && gh.kind == "github" && gh.web_base == "https://github.com");
    let (again, made) = e.git_host_ensure("github", "https://github.com/", "bea").unwrap();
    assert!(!made && again.id == gh.id);
    let (gl, _) = e.git_host_ensure("gitlab", "https://gitlab.com", "ann").unwrap();
    assert_eq!(gl.name, "GitLab");
    let (own, _) = e.git_host_ensure("gitea", "https://git.example.test/team", "ann").unwrap();
    assert_eq!(own.name, "git.example.test/team");
    assert_eq!(e.git_host_for(Some(&gh.id)).map(|h| (h.kind, h.provider)), Some(("github".to_string(), true)));
    assert!(e.git_host_remove(&gh.id).is_ok() && e.git_host_for(Some(&gh.id)).is_none());
}

#[tokio::test(flavor = "multi_thread")]
async fn hosts_on_this_machine_need_the_test_switch_and_https() {
    let dir = tempfile::tempdir().unwrap();
    let mut c = engine_config(&Env::new());
    c.db = dir.path().join("journal.sqlite");
    c.library = dir.path().join("library");
    c.data = dir.path().to_path_buf();
    let e = Engine::open(&c, &Env::new()).unwrap();
    let local = e.git_host_add("gitlab", "Local", "http://127.0.0.1:9", None, None, "ann");
    assert!(local.is_err_and(|e| e.0.contains("HTTPS only")));
    let loopback = e.git_host_add("gitlab", "Local", "https://127.0.0.1", None, None, "ann");
    assert!(loopback.is_err_and(|e| e.0.contains("off limits")));
    assert!(e.git_host_add("gitlab", "GitLab", "https://gitlab.com", None, None, "ann").is_ok());
    assert!(e.git_host_add("github", "GH", "https://github.com", None, None, "ann").is_ok());
    assert!(e.git_host_add("github", "Enterprise", "https://ghe.example.test", None, None, "ann").is_ok());
}

// --- Implement… on this computer ---

#[tokio::test(flavor = "multi_thread")]
async fn implement_here_puts_the_whole_prompt_in_a_private_file_in_the_agent_folder() {
    let dir = tempfile::tempdir().unwrap();
    let e = engine(dir.path());
    let (base, _) = serve(gitea).await;
    let host = e.git_host_add("gitea", "Team Gitea", &base, None, None, "ann").unwrap();
    let project = e.create_project("Mine");
    let me = crate::native::agents::Caller::default();
    let canvas = e.agent_create(&me, "Spec", Some(&project), None).unwrap()["id"].as_str().unwrap().to_string();
    let note = e.agent_add_note(&me, &canvas, &json!({ "text": "# Brake light\nIt lights." })).unwrap();
    let lanka = "https://localhost:47443";
    let unlinked = e.claude_implement(&canvas, &note, "", None, lanka).err().unwrap();
    assert_eq!((unlinked.0.as_str(), unlinked.1), ("This project has no linked repository", 404));

    assert!(
        e.git_link(&project, "ann/widget", Some("0123456789abcdef"), "commits", "ann", Some(&host.id), false)
            .await
            .is_ok()
    );
    let first = e.claude_implement(&canvas, &note, "", Some("It lights"), lanka).ok().unwrap();
    let file = regex::Regex::new(r"implement-[0-9a-f]{8}\.md")
        .unwrap()
        .find(&first)
        .unwrap()
        .as_str()
        .to_string();
    assert_eq!(first, super::super::agents::claude::implement_first_line(&file));
    let prompt = std::fs::read_to_string(e.claude_agent_dir().join(&file)).unwrap();
    for s in [
        "# Implement \"Brake light\" from Lanka",
        "hard requirement",
        "> It lights",
        &format!("{lanka}/c/{canvas}?node={note}"),
        &format!("{base}/ann/widget"),
        "from the newest `trunk`",
        "never search the computer",
    ] {
        assert!(prompt.contains(s), "{s}");
    }
    assert_eq!(e.claude_implement(&canvas, "no-such-note", "", None, lanka).err().unwrap().1, 404);
    assert_eq!(e.claude_implement(&canvas, &note, "nope", None, lanka).err().unwrap().1, 400);
}
