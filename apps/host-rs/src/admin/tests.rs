//! The admin against a test host: subcommands and the admin page (over HTTP) through a running host's admin socket,
//! and on a stopped host's folder.

use super::cli::{Context, Io, run_cli};
use super::page::{PageState, parse_args, router};
use super::session::{LocalOptions, Session};
use crate::base::lock::folder_in_use;
use crate::{Host, HostOptions, create_host};
use serde_json::{Value, json};
use std::sync::Arc;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::runtime::Runtime;

struct TestHost {
    rt: Runtime,
    dir: tempfile::TempDir,
    host: Option<Arc<Host>>,
}

impl TestHost {
    fn start() -> Self {
        let rt = Runtime::new().unwrap();
        let dir = tempfile::tempdir().unwrap();
        let host = rt.block_on(create_host(HostOptions {
            data: dir.path().to_path_buf(),
            url: Some("https://lanka.example".into()),
            debounce_ms: 20,
            max_file_mb: None,
            admin_socket: true,
            backups: None,
        }));
        Self {
            rt,
            dir,
            host: Some(host.unwrap()),
        }
    }

    fn host(&self) -> &Arc<Host> {
        self.host.as_ref().unwrap()
    }

    /// Stops the host: the admin then opens its folder itself.
    fn stop(&mut self) {
        let h = self.host.take().unwrap();
        self.rt.block_on(h.close());
        drop(h);
    }

    fn ctx(&self) -> Context {
        Context {
            data: self.dir.path().to_path_buf(),
            backups: self.dir.path().join("backups"),
            local: LocalOptions {
                url: Some("https://lanka.example".into()),
                max_file_mb: None,
                backups: self.dir.path().join("backups"),
                keep: 7,
            },
        }
    }

    fn cli(&self, argv: &str) -> (i32, String, String) {
        let mut io = Captured::default();
        let argv: Vec<String> = argv.split(' ').map(String::from).collect();
        let code = self.rt.block_on(run_cli(&argv, &self.ctx(), &mut io));
        (code, io.out, io.err)
    }

    /// The admin page on a free port of 127.0.0.1, served on this host's runtime.
    fn page(&self) -> Page {
        let listener = self.rt.block_on(tokio::net::TcpListener::bind(("127.0.0.1", 0))).unwrap();
        let port = listener.local_addr().unwrap().port();
        let state = PageState::new(self.ctx(), port);
        let app = router(state.clone());
        self.rt.spawn(async move { axum::serve(listener, app).await });
        Page { port, state, session: None }
    }
}

#[derive(Default)]
struct Captured {
    out: String,
    err: String,
}

impl Io for Captured {
    fn out(&mut self, text: &str) {
        self.out.push_str(text);
        self.out.push('\n');
    }
    fn err(&mut self, text: &str) {
        self.err.push_str(text);
        self.err.push('\n');
    }
}

struct Answer {
    status: u16,
    /// The status line and headers, lower case.
    head: String,
    body: String,
}

impl Answer {
    fn json(&self) -> Value {
        serde_json::from_str(&self.body).unwrap_or(Value::Null)
    }
}

struct Page {
    port: u16,
    state: Arc<PageState>,
    session: Option<String>,
}

impl Page {
    fn own(&self) -> String {
        format!("127.0.0.1:{}", self.port)
    }

    /// One HTTP/1.1 request, as the browser on the admin's machine sends it unless `headers` say otherwise.
    async fn send(&self, method: &str, path: &str, headers: &[(&str, &str)], body: Option<Value>) -> Answer {
        let mut s = tokio::net::TcpStream::connect(("127.0.0.1", self.port)).await.unwrap();
        let body = body.map(|b| b.to_string()).unwrap_or_default();
        let origin = format!("http://{}", self.own());
        let mut all: Vec<(&str, String)> = vec![("host", self.own()), ("connection", "close".into())];
        if method != "GET" {
            all.push(("origin", origin));
            all.push(("content-type", "application/json".into()));
        }
        if let Some(s) = &self.session {
            all.push(("x-lanka-admin", s.clone()));
        }
        for (k, v) in headers {
            all.retain(|(name, _)| name != k);
            if !v.is_empty() {
                all.push((k, v.to_string()));
            }
        }
        let mut req = format!("{method} {path} HTTP/1.1\r\ncontent-length: {}\r\n", body.len());
        for (k, v) in all {
            req.push_str(&format!("{k}: {v}\r\n"));
        }
        req.push_str("\r\n");
        req.push_str(&body);
        s.write_all(req.as_bytes()).await.unwrap();
        let mut out = String::new();
        s.read_to_string(&mut out).await.unwrap();
        let (head, body) = out.split_once("\r\n\r\n").unwrap();
        Answer {
            status: head[9..12].parse().unwrap(),
            head: head.to_lowercase(),
            body: body.to_string(),
        }
    }

    /// Signs in with a fresh link, as opening it does.
    async fn sign_in(&mut self) {
        let link = self.state.new_link();
        let token = link.split_once("#t=").unwrap().1.to_string();
        let a = self.send("POST", "/api/sign-in", &[], Some(json!({ "token": token }))).await;
        assert_eq!(a.status, 200, "{}", a.body);
        self.session = Some(a.json()["session"].as_str().unwrap().to_string());
    }

    async fn call(&self, op: &str, args: Value) -> Value {
        let a = self.send("POST", "/api/call", &[], Some(json!({ "op": op, "args": args }))).await;
        assert_eq!(a.status, 200, "{}", a.body);
        a.json()
    }
}

// --- Subcommands ---

#[test]
fn subcommands_round_trip_over_the_admin_socket() {
    let t = TestHost::start();
    let (code, out, _) = t.cli("status");
    assert_eq!((code, out.as_str()), (0, "Running; 0 accounts (make the first admin)\n"));

    let (code, out, err) = t.cli("first-admin Ann --team Alpha");
    assert_eq!(code, 0, "{err}");
    assert!(
        out.starts_with("Ann is the host's admin and Alpha's.\nPass on this link and its password, until "),
        "{out}"
    );
    assert!(out.contains("https://lanka.example/join/"));
    assert!(!out.contains("LANKA_HOST_URL isn't set"));
    assert_eq!(t.cli("first-admin Bob").0, 1, "a host with accounts has its first admin");

    assert_eq!(t.cli("teams create Bravo").1, "Bravo is a team.\n");
    let (code, out, _) = t.cli("people add Bea --team Bravo --json");
    assert_eq!(code, 0);
    let made: Value = serde_json::from_str(&out).unwrap();
    assert!(made["link"].as_str().unwrap().starts_with("https://lanka.example/join/"));
    assert!(t.cli("teams members Bravo").1.contains("Bea"));
    assert_eq!(t.cli("people suspend Bea").1, "Bea is suspended.\n");
    assert!(t.host().auth.list_users().unwrap().iter().any(|u| u.name == "Bea" && u.suspended));

    let ann = t.host().auth.list_users().unwrap().into_iter().find(|u| u.name == "Ann").unwrap();
    let alpha = t.host().access.find_team("Alpha").unwrap().unwrap();
    t.host().access.create_project(Some("p1"), "Rocket", &ann.id, &alpha.id).unwrap();
    assert!(t.cli("projects list").1.contains("Rocket  p1  Alpha  1 member  owner Ann"));
    let (code, out, _) = t.cli("invites create p1 --role viewer --days 3 --uses 2");
    assert_eq!(code, 0);
    assert!(out.starts_with("Invite link (viewer, 2 uses, until "), "{out}");

    // Refusals are exit 1 with the host's words; mistyped commands exit 2
    let (code, _, err) = t.cli("people remove Ann");
    assert_eq!(
        (code, err.as_str()),
        (1, "They are the last admin. Make someone else admin before you remove them.\n")
    );
    assert_eq!(t.cli("people frobnicate").0, 2);
    assert_eq!(t.cli("people add").0, 2);
    assert_eq!(t.cli("teams remove Bravo").0, 2);
    assert!(t.cli("help").1.contains("teams invite <team>"));
}

#[test]
fn backups_run_list_and_restore_with_the_host_stopped() {
    let mut t = TestHost::start();
    t.host().auth.create_account("Ann", "admin", None).unwrap();
    let (code, out, err) = t.cli("backup run");
    assert_eq!(code, 0, "{err}");
    assert!(out.starts_with("Backed up to "), "{out}");
    let name = out.trim_start_matches("Backed up to ").split(' ').next().unwrap().to_string();
    assert!(t.cli("backup list").1.starts_with(&name));
    assert!(t.cli(&format!("backup restore {name}")).2.starts_with("Stop the host first"));
    t.host().auth.create_account("Bea", "user", None).unwrap();
    t.stop();

    let (code, out, err) = t.cli(&format!("backup restore {name}"));
    assert_eq!(code, 0, "{err}");
    assert!(out.starts_with(&format!("Restored {name} (")) && out.contains("before-restore-"), "{out}");
    assert!(!t.cli("people list").1.contains("Bea"), "Bea came after the backup");
    assert_eq!(t.cli("backup restore nothing-here").0, 1);
}

#[test]
fn what_the_host_lacks_says_so() {
    let t = TestHost::start();
    let mut a = super::session::Args::new();
    a.insert("x".into(), Value::Bool(true));
    let s = t.rt.block_on(Session::open(t.dir.path(), &t.ctx().local)).unwrap();
    let e = t.rt.block_on(s.call("frobnicate", a)).unwrap_err();
    assert_eq!(e.message(), "frobnicate: not yet in the Rust host.");
    t.rt.block_on(s.close());
}

#[test]
fn a_stopped_hosts_folder_is_opened_in_place() {
    let mut t = TestHost::start();
    t.host().auth.create_account("Ann", "admin", None).unwrap();
    t.stop();
    let (code, out, _) = t.cli("status");
    assert_eq!((code, out.as_str()), (0, "Stopped; 1 account\n"));
    // The folder was let go of: the next command opens it again
    assert_eq!(t.cli("people add Bea").0, 0);
    assert!(t.cli("people list").1.contains("Bea"));
}

// --- The admin page ---

#[test]
fn the_page_takes_its_port_and_whether_to_open_a_browser() {
    let v = |s: &[&str]| s.iter().map(|x| x.to_string()).collect::<Vec<_>>();
    let o = parse_args(&v(&[]), 3401).unwrap();
    assert_eq!((o.port, o.open), (3401, true));
    let o = parse_args(&v(&["--port", "4000", "--no-open"]), 3401).unwrap();
    assert_eq!((o.port, o.open), (4000, false));
    assert_eq!(parse_args(&v(&["--port=0"]), 3401).unwrap().port, 0);
    assert!(parse_args(&v(&["--port", "x"]), 3401).is_err());
    assert!(parse_args(&v(&["--port"]), 3401).is_err());
    assert!(parse_args(&v(&["--open-wide"]), 3401).is_err());
}

#[test]
fn the_page_signs_in_once_per_link() {
    let t = TestHost::start();
    let mut p = t.page();
    t.rt.block_on(async {
        // Without a session the page's requests are refused
        let a = p.call_raw("status").await;
        assert_eq!(a.status, 401);
        assert!(a.body.contains("lanka-host admin"), "{}", a.body);

        let link = p.state.new_link();
        assert!(link.starts_with(&format!("http://127.0.0.1:{}/#t=", p.port)), "{link}");
        let token = link.split_once("#t=").unwrap().1.to_string();
        let wrong = p.send("POST", "/api/sign-in", &[], Some(json!({ "token": "nope" }))).await;
        assert_eq!(wrong.status, 403);
        let first = p.send("POST", "/api/sign-in", &[], Some(json!({ "token": token }))).await;
        assert_eq!(first.status, 200, "{}", first.body);
        let again = p.send("POST", "/api/sign-in", &[], Some(json!({ "token": token }))).await;
        assert_eq!(again.status, 403, "a link signs in once");
        assert!(again.json()["error"].as_str().unwrap().contains("Enter"), "{}", again.body);

        p.session = Some(first.json()["session"].as_str().unwrap().to_string());
        let st = p.call("status", json!({})).await;
        assert_eq!(st["ok"], true, "{st}");
        assert_eq!(st["result"]["running"], true);

        // A newer link stops an unused older one, and signs out every tab (someone else may have used the last one)
        let old = p.state.new_link();
        let new = p.state.new_link();
        assert_eq!(p.call_raw("status").await.status, 401, "a new link ends earlier sessions");
        let tok = |l: &str| l.split_once("#t=").unwrap().1.to_string();
        assert_eq!(p.send("POST", "/api/sign-in", &[], Some(json!({ "token": tok(&old) }))).await.status, 403);
        let fresh = p.send("POST", "/api/sign-in", &[], Some(json!({ "token": tok(&new) }))).await;
        assert_eq!(fresh.status, 200);
        p.session = Some(fresh.json()["session"].as_str().unwrap().to_string());
        assert_eq!(p.call("status", json!({})).await["ok"], true);
        p.session = Some("forged".into());
        assert_eq!(p.call_raw("status").await.status, 401);
    });
}

#[test]
fn a_closed_host_lets_go_of_its_database() {
    let mut t = TestHost::start();
    let db = t.host().db.clone();
    t.stop();
    t.rt.block_on(async {
        for _ in 0..100 {
            if db.holders() == 1 {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
        }
    });
    assert_eq!(
        db.holders(),
        1,
        "the page opens a stopped host's folder for every request: each must close its connection"
    );
}

#[test]
fn the_page_answers_only_its_own_address_and_origin() {
    let t = TestHost::start();
    let mut p = t.page();
    t.rt.block_on(async {
        p.sign_in().await;
        // Another name for 127.0.0.1 (a rebinding site) is refused, pages and requests alike
        assert_eq!(p.send("GET", "/", &[("host", "evil.example")], None).await.status, 403);
        let a = p
            .send("POST", "/api/call", &[("host", "evil.example:80")], Some(json!({ "op": "status" })))
            .await;
        assert_eq!(a.status, 403);
        // A write from another site, or with no origin, is refused even with the session
        let a = p
            .send("POST", "/api/call", &[("origin", "http://evil.example")], Some(json!({ "op": "status" })))
            .await;
        assert_eq!(a.status, 403);
        let a = p.send("POST", "/api/call", &[("origin", "")], Some(json!({ "op": "status" }))).await;
        assert_eq!(a.status, 403);
        // localhost is the same machine
        let local = format!("localhost:{}", p.port);
        let lo = format!("http://localhost:{}", p.port);
        let a = p
            .send("POST", "/api/call", &[("host", &local), ("origin", &lo)], Some(json!({ "op": "status" })))
            .await;
        assert_eq!(a.status, 200, "{}", a.body);
    });
}

#[test]
fn the_page_serves_its_files_under_a_strict_policy() {
    let t = TestHost::start();
    let p = t.page();
    t.rt.block_on(async {
        let a = p.send("GET", "/", &[], None).await;
        assert_eq!(a.status, 200);
        assert!(a.head.contains("content-type: text/html"));
        assert!(a.head.contains("content-security-policy: default-src 'none'; script-src 'self'"), "{}", a.head);
        assert!(a.head.contains("frame-ancestors 'none'"));
        assert!(a.head.contains("x-frame-options: deny"));
        assert!(a.head.contains("referrer-policy: no-referrer"));
        assert!(a.head.contains("cache-control: no-store"));
        assert!(a.body.contains("<script src=\"/admin.js\""), "the page loads its script from itself");
        let js = p.send("GET", "/admin.js", &[], None).await;
        assert_eq!(js.status, 200);
        assert!(js.head.contains("content-type: text/javascript"));
        assert!(p.send("GET", "/admin.css", &[], None).await.head.contains("content-type: text/css"));
        assert_eq!(p.send("GET", "/nothing", &[], None).await.status, 404);
    });
}

#[test]
fn the_page_runs_the_admins_requests_through_a_running_host() {
    let t = TestHost::start();
    let mut p = t.page();
    t.rt.block_on(async {
        p.sign_in().await;
        let made = p.call("firstAdmin", json!({ "name": "Ann", "team": "Alpha" })).await;
        assert_eq!(made["ok"], true, "{made}");
        assert!(made["result"]["link"].as_str().unwrap().starts_with("https://lanka.example/join/"));
        assert!(!made["result"]["password"].as_str().unwrap().is_empty());
        let people = p.call("people.list", json!({})).await;
        assert_eq!(people["result"]["people"][0]["name"], "Ann");
        assert_eq!(people["result"]["people"][0]["teams"], json!(["Alpha"]));
        // A refusal comes back in the host's words
        let no = p.call("people.remove", json!({ "person": "Ann" })).await;
        assert_eq!(
            no,
            json!({ "ok": false, "error": "They are the last admin. Make someone else admin before you remove them." })
        );
        let ctx = p.send("GET", "/api/context", &[], None).await;
        assert_eq!(ctx.json()["data"], t.dir.path().display().to_string());
    });
    assert_eq!(t.host().auth.list_users().unwrap()[0].name, "Ann");
}

#[test]
fn the_page_opens_a_stopped_hosts_folder_for_each_request() {
    let mut t = TestHost::start();
    t.host().auth.create_account("Ann", "admin", None).unwrap();
    t.stop();
    let mut p = t.page();
    t.rt.block_on(async {
        p.sign_in().await;
        let st = p.call("status", json!({})).await;
        assert_eq!((st["result"]["running"].clone(), st["result"]["accounts"].clone()), (json!(false), json!(1)));
        assert_eq!(p.call("people.add", json!({ "name": "Bea" })).await["ok"], true);
    });
    // Let go between requests, so the host can start again while the page is open
    assert_eq!(folder_in_use(t.dir.path()), None);
    assert_eq!(t.cli("people list").0, 0);
    assert!(t.cli("people list").1.contains("Bea"));
}

#[test]
fn the_page_restores_a_backup_only_with_the_host_stopped() {
    let mut t = TestHost::start();
    t.host().auth.create_account("Ann", "admin", None).unwrap();
    let mut p = t.page();
    let name = t.rt.block_on(async {
        p.sign_in().await;
        let made = p.call("backups.run", json!({})).await;
        let name = made["result"]["name"].as_str().unwrap().to_string();
        let a = p.send("POST", "/api/restore", &[], Some(json!({ "backup": name }))).await;
        assert_eq!(a.status, 200);
        assert_eq!(a.json()["ok"], false);
        assert!(a.json()["error"].as_str().unwrap().starts_with("Stop the host first"), "{}", a.body);
        name
    });
    t.host().auth.create_account("Bea", "user", None).unwrap();
    t.stop();
    t.rt.block_on(async {
        let a = p.send("POST", "/api/restore", &[], Some(json!({ "backup": "../../etc" }))).await;
        assert_eq!(a.json()["ok"], false, "only a backup's name");
        let a = p.send("POST", "/api/restore", &[], Some(json!({ "backup": name }))).await;
        assert_eq!(a.json()["ok"], true, "{}", a.body);
        assert!(a.json()["result"]["aside"].as_str().unwrap().contains("before-restore-"));
        let people = p.call("people.list", json!({})).await;
        assert_eq!(people["result"]["people"].as_array().unwrap().len(), 1, "Bea came after the backup");
    });
}

impl Page {
    /// A call whose answer the test reads whole (refusals before the host is asked).
    async fn call_raw(&self, op: &str) -> Answer {
        self.send("POST", "/api/call", &[], Some(json!({ "op": op, "args": {} }))).await
    }
}

#[test]
fn web_admin_stays_opt_in() {
    let t = TestHost::start();
    let (code, _, error) = t.cli("admin-link");
    assert_eq!(code, 1, "{error}");
    assert!(error.contains("LANKA_HOST_WEB_ADMIN"), "{error}");
    let cfg = |url: &str| crate::base::config::env_problems(&[("LANKA_HOST_WEB_ADMIN".into(), "1".into()), ("LANKA_HOST_URL".into(), url.into())].into());
    for bad in [
        "",
        "http://host.example",
        "https://user@host.example",
        "https://host.example/lanka",
        "https://host.example:bad",
    ] {
        assert!(!cfg(bad).is_empty(), "{bad}");
    }
    for good in ["http://127.0.0.1:3400", "http://localhost:3000", "https://lanka.example:8443/"] {
        assert!(cfg(good).is_empty(), "{good}");
    }
}

#[test]
fn web_dashboard_requires_a_one_time_operator_link_and_matching_origin() {
    let t = TestHost::start();
    let mut p = t.page();
    let listener = t.rt.block_on(tokio::net::TcpListener::bind(("127.0.0.1", 0))).unwrap();
    p.port = listener.local_addr().unwrap().port();
    t.host().enable_web_admin().unwrap();
    let app = crate::router(t.host().clone());
    t.rt.spawn(async move { axum::serve(listener, app).await });
    let (code, link, err) = t.cli("admin-link --json");
    assert_eq!(code, 0, "{err}");
    let info: Value = serde_json::from_str(&link).unwrap();
    let token = info["link"].as_str().unwrap().strip_prefix("https://lanka.example/admin/#t=").unwrap();
    let headers = [("host", "lanka.example"), ("origin", "https://lanka.example")];
    let signin = "/admin/api/sign-in";
    let call = "/admin/api/call";
    let status = Some(json!({"op":"status"}));
    t.rt.block_on(async {
        let request = "/api/access-requests";
        let person = Some(json!({"name":"Elli","email":"elli@example.test","message":"Pilot"}));
        assert_eq!(p.send("POST", request, &[headers[0], ("origin", "")], person.clone()).await.status, 403);
        assert_eq!(p.send("POST", request, &headers, person.clone()).await.status, 202);
        assert_eq!(p.send("POST", request, &headers, person.clone()).await.status, 202);
        assert_eq!(p.send("GET", "/admin/", &headers, None).await.status, 200);
        assert_eq!(p.send("GET", "/admin/api/context", &headers, None).await.status, 401);
        assert_eq!(p.send("POST", call, &headers, status.clone()).await.status, 401);
        for bad in [
            [headers[0], ("origin", "")],
            [headers[0], ("origin", "https://elsewhere.example")],
            [("host", "other.example"), headers[1]],
        ] {
            assert_eq!(p.send("POST", signin, &bad, Some(json!({"token":token}))).await.status, 403);
        }
        let large = json!({"token":"x".repeat(33_000)});
        assert_eq!(p.send("POST", signin, &headers, Some(large)).await.status, 413);
        let login = p.send("POST", signin, &headers, Some(json!({"token":token}))).await;
        assert_eq!(login.status, 200, "{}", login.body);
        assert!(login.head.contains("cache-control: no-store"));
        assert!(login.head.contains("x-lanka-session-ttl: 1800"));
        p.session = Some(login.json()["session"].as_str().unwrap().to_string());
        assert_eq!(p.send("POST", signin, &headers, Some(json!({"token":token}))).await.status, 403);
        let foreign = [headers[0], ("origin", "https://elsewhere.example"), ("x-forwarded-host", "elsewhere.example")];
        assert_eq!(p.send("POST", call, &foreign, status.clone()).await.status, 403);
        assert_eq!(p.send("POST", call, &headers, status.clone()).await.json()["result"]["needsFirstAdmin"], true);
        assert_eq!(p.send("POST", call, &headers, Some(json!({"op":"adminLink"}))).await.status, 403);
        assert_ne!(p.send("POST", "/admin/api/restore", &headers, Some(json!({}))).await.status, 200);
        let inbox = p.send("POST", call, &headers, Some(json!({"op":"requests.list"}))).await.json();
        assert_eq!(inbox["result"]["requests"].as_array().unwrap().len(), 1);
        let policy = json!({"op":"host.setProfile","args":{"title":"<Test>","logo":"","requests":false}});
        assert_eq!(p.send("POST", call, &headers, Some(policy)).await.json()["ok"], true);
        assert_eq!(p.send("POST", request, &headers, person).await.status, 403);
        let html = p.send("GET", "/", &headers, None).await.body;
        assert!(html.contains("&lt;Test&gt;") && !html.contains("<Test>") && !html.contains("elli@example.test") && !html.contains("Request access"));
        let create = json!({"op":"firstAdmin","args":{"name":"Ann","team":"Pilot"}});
        assert_eq!(p.send("POST", call, &headers, Some(create)).await.json()["ok"], true);
        let invite = json!({"op":"teams.invite","args":{"team":"Pilot"}});
        let made = p.send("POST", call, &headers, Some(invite)).await.json();
        assert!(made["result"]["link"].as_str().unwrap().starts_with("https://lanka.example/join/"));
        let health = p.send("POST", call, &headers, Some(json!({"op":"health"}))).await.json();
        assert_eq!(health["result"]["accounts"], 1);
        assert_eq!(p.send("POST", "/admin/api/sign-out", &headers, Some(json!({}))).await.status, 200);
        assert_eq!(p.send("POST", call, &headers, status).await.status, 401);
    });
}

#[test]
fn web_profile_is_explicit_and_never_uses_private_team_names() {
    let t = TestHost::start();
    let service = super::AdminService::new(t.host().clone(), true);
    let args = |v: Value| v.as_object().unwrap().clone();
    t.host().access.create_team("Private team", Some("tea")).unwrap();
    t.rt.block_on(async {
        let profile = service.call("host.profile", Default::default()).await.unwrap();
        assert_eq!(profile, json!({"title":"Lanka","logo":"","requests":true}));
        for logo in ["https://tracking.example/a", "data:image/svg+xml;base64,abc", "data:image/png;base64,Zm9v"] {
            assert!(
                service
                    .call("host.setProfile", args(json!({"title":"Test","logo":logo,"requests":true})))
                    .await
                    .is_err()
            );
        }
        let updated = json!({"title":"Harbor","logo":"","requests":false});
        assert_eq!(service.call("host.setProfile", args(updated.clone())).await.unwrap(), updated);
        assert_eq!(service.call("host.profile", Default::default()).await.unwrap(), updated);
        assert!(service.call("teams.setBrand", args(json!({"team":"missing","logo":""}))).await.is_err());
    });
}
