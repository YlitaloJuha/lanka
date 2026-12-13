//! The GitHub provider (`git/hosts/github.ts`, `base/github.ts`): GitHub's REST API, its answer shapes, fine-grained
//! tokens and permission names. What the board does with the answers lives in `board.rs`.

use super::gitcore::{self as core, Ref, Spec, enc, firstline};
use super::{gitea, gitlab, iso_ms, parse_ms};
use reqwest::header::HeaderMap;
use serde_json::{Map, Value, json};
use std::sync::OnceLock;
use std::time::Duration;

pub const GITHUB_API: &str = "https://api.github.com";
const API_VERSION: &str = "2026-03-10";
const S: i64 = 1000;
const M: i64 = 60 * S;

/// A linked repo as the provider reaches it.
#[derive(Debug, Clone)]
pub struct Link {
    pub spec: Spec,
    pub api_base: String,
    pub branch: String,
}

/// Which REST dialect a link speaks: GitHub (also GitHub Enterprise), GitLab v4, Gitea or Forgejo v1.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub enum Flavor {
    #[default]
    GitHub,
    GitLab,
    Gitea,
}

impl Link {
    pub fn flavor(&self) -> Flavor {
        match core::family(&self.spec.kind) {
            "gitlab" => Flavor::GitLab,
            "forgejo" => Flavor::Gitea,
            _ => Flavor::GitHub,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Rate {
    pub limit: i64,
    pub remaining: i64,
    pub used: i64,
    pub reset: i64,
}

#[derive(Debug, Clone, Default)]
pub struct Pacing {
    pub rate: Option<Rate>,
    pub poll_interval: Option<i64>,
    pub token_expires: Option<String>,
}

pub enum Answer {
    Body(Value, Option<String>),
    Same,
    Off(Option<String>),
    Auth,
    Gone,
    Limited(i64),
    Error(String),
}

pub struct Reply {
    pub answer: Answer,
    pub pacing: Pacing,
}

/// A feed to ask for.
#[derive(Debug, Clone)]
pub struct Ask {
    pub feed: &'static str,
    pub arg: Option<String>,
}

pub const FEEDS: [&str; 11] = [
    "repo",
    "runs",
    "pulls",
    "issues",
    "commits",
    "events",
    "statuses",
    "releases",
    "tags",
    "branches",
    "pullCommits",
];

/// Why a file or write call failed: `auth`, `off`, `retry`, `missing`, `big`, `disabled`, `invalid`, `paced`, `no-milestone`.
#[derive(Debug, Clone)]
pub struct Problem {
    pub kind: &'static str,
    pub missing: Option<String>,
    pub message: Option<String>,
}

pub struct Res<T> {
    pub pacing: Pacing,
    pub out: Result<T, Problem>,
}

pub(super) fn problem<T>(kind: &'static str, pacing: Pacing) -> Res<T> {
    Res {
        pacing,
        out: Err(Problem {
            kind,
            missing: None,
            message: None,
        }),
    }
}

// --- The client ---

pub(super) struct Resp {
    pub(super) status: u16,
    pub(super) headers: HeaderMap,
    pub(super) body: Vec<u8>,
}

fn client() -> &'static reqwest::Client {
    static C: OnceLock<reqwest::Client> = OnceLock::new();
    C.get_or_init(|| {
        let _ = crate::native::fetch::ring_provider().install_default();
        reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .no_proxy()
            .timeout(Duration::from_secs(15))
            .user_agent("Lanka")
            .build()
            .expect("a client")
    })
}

#[derive(Default)]
pub(super) struct Opts<'a> {
    pub(super) flavor: Flavor,
    pub(super) token: Option<&'a str>,
    pub(super) etag: Option<&'a str>,
    pub(super) accept: Option<&'a str>,
    pub(super) post: Option<&'a Value>,
}

/// `ghFetch` with `sameOrigin`: redirects followed only within the API's own origin (a POST only on 307 and 308).
pub(super) async fn gh_fetch(base: &str, path: &str, o: Opts<'_>) -> Result<Resp, String> {
    let mut url = format!("{base}{path}");
    let origin = crate::config::origin_of(&url);
    for hops in 0.. {
        let mut req = if let Some(p) = o.post {
            client().post(&url).body(p.to_string()).header("content-type", "application/json")
        } else {
            client().get(&url)
        };
        req = match o.flavor {
            Flavor::GitHub => req
                .header("accept", o.accept.unwrap_or("application/vnd.github+json"))
                .header("x-github-api-version", API_VERSION),
            _ => req.header("accept", o.accept.unwrap_or("application/json")),
        };
        if let Some(t) = o.token {
            req = match o.flavor {
                Flavor::GitHub => req.header("authorization", format!("Bearer {t}")),
                Flavor::GitLab => req.header("private-token", t),
                Flavor::Gitea => req.header("authorization", format!("token {t}")),
            };
        }
        if let Some(e) = o.etag {
            req = req.header("if-none-match", e);
        }
        let res = req.send().await.map_err(|e| format!("Couldn't reach the Git host: {e}"))?;
        let status = res.status().as_u16();
        let headers = res.headers().clone();
        let to = ((300..400).contains(&status) && (o.post.is_none() || status == 307 || status == 308))
            .then(|| headers.get("location").and_then(|l| l.to_str().ok()).map(str::to_string))
            .flatten();
        let body = res.bytes().await.map_err(|e| format!("Couldn't reach the Git host: {e}"))?.to_vec();
        let Some(to) = to.filter(|_| hops < 3) else {
            return Ok(Resp { status, headers, body });
        };
        let Some(next) = url::Url::parse(&url).ok().and_then(|u| u.join(&to).ok()) else {
            return Ok(Resp { status, headers, body });
        };
        if crate::config::origin_of(next.as_str()) != origin {
            return Ok(Resp { status, headers, body });
        }
        url = next.to_string();
    }
    unreachable!()
}

fn int(h: &HeaderMap, k: &str) -> Option<i64> {
    let v = h.get(k)?.to_str().ok()?.trim();
    (!v.is_empty() && v.bytes().all(|b| b.is_ascii_digit())).then(|| v.parse().ok()).flatten()
}

fn rate_of(h: &HeaderMap) -> Option<Rate> {
    let either = |a: &str, b: &str| int(h, a).or_else(|| int(h, b));
    let limit = either("x-ratelimit-limit", "ratelimit-limit")?;
    let remaining = either("x-ratelimit-remaining", "ratelimit-remaining")?;
    let reset = either("x-ratelimit-reset", "ratelimit-reset")?;
    Some(Rate {
        limit,
        remaining,
        used: int(h, "x-ratelimit-used").unwrap_or(limit - remaining),
        reset,
    })
}

pub(super) struct Meta {
    pub(super) etag: Option<String>,
    pub(super) rate: Option<Rate>,
    pub(super) poll_interval: Option<i64>,
    pub(super) retry_after: Option<i64>,
    pub(super) accepted: Option<String>,
    pub(super) token_expires: Option<String>,
}

pub(super) fn meta_of(h: &HeaderMap) -> Meta {
    let text = |k: &str| h.get(k).and_then(|v| v.to_str().ok()).map(str::to_string);
    let expires = text("github-authentication-token-expiration").and_then(|e| {
        let e = e.trim_end_matches(" UTC").to_string() + if e.ends_with(" UTC") { "Z" } else { "" };
        let e = e.replacen(' ', "T", 1);
        let e = match e.rfind(' ') {
            Some(i) if e.len() == i + 6 => format!("{}{}:{}", &e[..i], &e[i + 1..i + 4], &e[i + 4..]),
            _ => e,
        };
        parse_ms(&e)
    });
    Meta {
        etag: text("etag"),
        rate: rate_of(h),
        poll_interval: int(h, "x-poll-interval").filter(|n| *n != 0),
        retry_after: int(h, "retry-after"),
        accepted: text("x-accepted-github-permissions"),
        token_expires: expires.map(iso_ms),
    }
}

pub(super) fn limited(status: u16, m: &Meta) -> bool {
    status == 429 || (status == 403 && (m.rate.is_some_and(|r| r.remaining == 0) || m.retry_after.is_some()))
}

/// "contents=read" → "Contents: read".
fn permission_label(accepted: &str) -> String {
    let first = accepted.split(';').next().unwrap_or("").split(',').next().unwrap_or("").trim();
    let (name, level) = match first.split_once('=') {
        Some((n, l)) => (n, Some(l)),
        None => (first, None),
    };
    if name.is_empty() {
        return accepted.to_string();
    }
    let words = name.replace('_', " ");
    let label = if name == "statuses" {
        "Commit statuses".to_string()
    } else {
        let mut c = words.chars();
        c.next().map(|f| f.to_uppercase().collect::<String>() + c.as_str()).unwrap_or_default()
    };
    match level {
        Some(l) if !l.is_empty() => format!("{label}: {l}"),
        _ => label,
    }
}

pub(super) fn pacing_of(h: &HeaderMap) -> Pacing {
    let m = meta_of(h);
    Pacing {
        rate: m.rate,
        poll_interval: m.poll_interval,
        token_expires: m.token_expires,
    }
}

// --- Trimming GitHub's answers ---

pub(super) fn st<'a>(j: &'a Value, path: &[&str]) -> Option<&'a str> {
    let mut v = j;
    for p in path {
        v = v.get(*p)?;
    }
    v.as_str()
}

pub(super) fn s_or(j: &Value, path: &[&str]) -> String {
    st(j, path).unwrap_or("").to_string()
}

pub(super) fn put(o: &mut Map<String, Value>, k: &str, v: Option<Value>) {
    if let Some(v) = v {
        o.insert(k.into(), v);
    }
}

pub(super) fn run(r: &Value) -> Value {
    let title = r
        .get("display_title")
        .and_then(Value::as_str)
        .or_else(|| st(r, &["head_commit", "message"]))
        .unwrap_or("");
    let mut o = Map::new();
    o.insert("id".into(), r.get("id").cloned().unwrap_or(Value::Null));
    o.insert("name".into(), json!(s_or(r, &["name"])));
    o.insert("title".into(), json!(firstline(title)));
    o.insert("branch".into(), json!(s_or(r, &["head_branch"])));
    o.insert("event".into(), json!(s_or(r, &["event"])));
    o.insert("status".into(), json!(s_or(r, &["status"])));
    put(&mut o, "conclusion", st(r, &["conclusion"]).filter(|c| !c.is_empty()).map(|c| json!(c)));
    o.insert("sha".into(), r.get("head_sha").cloned().unwrap_or(Value::Null));
    o.insert("actor".into(), json!(s_or(r, &["actor", "login"])));
    o.insert(
        "startedAt".into(),
        r.get("run_started_at")
            .filter(|v| !v.is_null())
            .or_else(|| r.get("created_at"))
            .cloned()
            .unwrap_or(Value::Null),
    );
    o.insert("updatedAt".into(), r.get("updated_at").cloned().unwrap_or(Value::Null));
    o.insert("url".into(), r.get("html_url").cloned().unwrap_or(Value::Null));
    if let Some(h) = r.get("head_commit").filter(|v| !v.is_null()) {
        let mut c = Map::new();
        c.insert("message".into(), json!(s_or(h, &["message"])));
        c.insert("author".into(), json!(s_or(h, &["author", "name"])));
        put(&mut c, "email", h.get("author").and_then(|a| a.get("email")).filter(|v| !v.is_null()).cloned());
        c.insert("at".into(), h.get("timestamp").cloned().unwrap_or(Value::Null));
        o.insert("commit".into(), Value::Object(c));
    }
    Value::Object(o)
}

pub(super) fn commit(c: &Value) -> Value {
    let mut o = Map::new();
    o.insert("sha".into(), c.get("sha").cloned().unwrap_or(Value::Null));
    o.insert("message".into(), json!(s_or(c, &["commit", "message"])));
    let author = st(c, &["commit", "author", "name"]).or_else(|| st(c, &["author", "login"])).unwrap_or("");
    o.insert("author".into(), json!(author));
    put(
        &mut o,
        "email",
        c.get("commit")
            .and_then(|x| x.get("author"))
            .and_then(|x| x.get("email"))
            .filter(|v| !v.is_null())
            .cloned(),
    );
    let at = st(c, &["commit", "author", "date"])
        .or_else(|| st(c, &["commit", "committer", "date"]))
        .unwrap_or("");
    o.insert("at".into(), json!(at));
    o.insert("url".into(), c.get("html_url").cloned().unwrap_or(Value::Null));
    Value::Object(o)
}

pub(super) fn list(j: &Value) -> &[Value] {
    j.as_array().map(Vec::as_slice).unwrap_or(&[])
}

pub(super) fn notes(body: &Value) -> Value {
    let found = core::find_note_links(body.as_str().unwrap_or(""));
    Value::Array(found.into_iter().map(|(c, n)| json!({ "canvasId": c, "nodeId": n })).collect())
}

pub fn trim(feed: &str, j: &Value) -> Value {
    match feed {
        "repo" => json!({ "fullName": j.get("full_name").cloned().unwrap_or(Value::Null), "branch": j.get("default_branch").cloned().unwrap_or(Value::Null), "private": j.get("private").is_some_and(|p| p.as_bool().unwrap_or(!p.is_null())), "url": j.get("html_url").cloned().unwrap_or(Value::Null) }),
        "runs" => Value::Array(list(&j["workflow_runs"]).iter().map(run).collect()),
        "pulls" => Value::Array(
            list(j)
                .iter()
                .map(|p| {
                    let merged = p.get("merged_at").filter(|v| !v.is_null() && v.as_str() != Some(""));
                    let state = if merged.is_some() { "merged" } else if st(p, &["state"]) == Some("open") { "open" } else { "closed" };
                    let mut o = Map::new();
                    o.insert("number".into(), p["number"].clone());
                    o.insert("title".into(), json!(firstline(st(p, &["title"]).unwrap_or(""))));
                    o.insert("state".into(), json!(state));
                    o.insert("draft".into(), json!(p["draft"].as_bool().unwrap_or(false)));
                    o.insert("author".into(), json!(s_or(p, &["user", "login"])));
                    o.insert("head".into(), json!(s_or(p, &["head", "ref"])));
                    o.insert("base".into(), json!(s_or(p, &["base", "ref"])));
                    o.insert("headSha".into(), json!(s_or(p, &["head", "sha"])));
                    o.insert("updatedAt".into(), p["updated_at"].clone());
                    o.insert("url".into(), p["html_url"].clone());
                    put(&mut o, "mergedAt", merged.cloned());
                    put(&mut o, "closedAt", p.get("closed_at").filter(|v| !v.is_null() && v.as_str() != Some("")).cloned());
                    o.insert("notes".into(), notes(p.get("body").unwrap_or(&Value::Null)));
                    Value::Object(o)
                })
                .collect(),
        ),
        "issues" => Value::Array(
            list(j)
                .iter()
                .filter(|i| i.get("pull_request").is_none_or(Value::is_null))
                .map(|i| {
                    let mut o = Map::new();
                    o.insert("number".into(), i["number"].clone());
                    o.insert("title".into(), json!(firstline(st(i, &["title"]).unwrap_or(""))));
                    o.insert("state".into(), json!(if st(i, &["state"]) == Some("open") { "open" } else { "closed" }));
                    o.insert("author".into(), json!(s_or(i, &["user", "login"])));
                    o.insert("updatedAt".into(), i["updated_at"].clone());
                    put(&mut o, "closedAt", i.get("closed_at").filter(|v| !v.is_null() && v.as_str() != Some("")).cloned());
                    o.insert("url".into(), i["html_url"].clone());
                    o.insert("notes".into(), notes(i.get("body").unwrap_or(&Value::Null)));
                    Value::Object(o)
                })
                .collect(),
        ),
        "commits" | "pullCommits" => Value::Array(list(j).iter().map(commit).collect()),
        "events" => Value::Array(
            list(j)
                .iter()
                .filter(|e| st(e, &["type"]) == Some("PushEvent") && e["payload"]["head"].as_str().is_some_and(|h| !h.is_empty()))
                .map(|e| json!({ "ref": s_or(e, &["payload", "ref"]), "head": e["payload"]["head"].clone(), "by": s_or(e, &["actor", "login"]), "at": e["created_at"].clone() }))
                .collect(),
        ),
        "statuses" => json!({ "state": st(j, &["state"]).unwrap_or("pending"), "total": j.get("total_count").and_then(Value::as_i64).unwrap_or(0) }),
        "releases" => Value::Array(
            list(j)
                .iter()
                .map(|r| {
                    let mut o = Map::new();
                    o.insert("tag".into(), r["tag_name"].clone());
                    put(&mut o, "name", st(r, &["name"]).filter(|n| !n.is_empty()).map(|n| json!(n)));
                    o.insert("at".into(), r.get("published_at").filter(|v| !v.is_null()).or_else(|| r.get("created_at")).cloned().unwrap_or(Value::Null));
                    o.insert("prerelease".into(), json!(r["prerelease"].as_bool().unwrap_or(false)));
                    o.insert("url".into(), r["html_url"].clone());
                    Value::Object(o)
                })
                .collect(),
        ),
        "tags" => Value::Array(list(j).iter().map(|t| json!({ "name": t["name"].clone(), "sha": t["commit"]["sha"].clone() })).collect::<Vec<_>>().into_iter().map(drop_nulls).collect()),
        "branches" => Value::Array(list(j).iter().map(|b| json!({ "name": b["name"].clone(), "sha": s_or(b, &["commit", "sha"]), "protected": b["protected"].as_bool().unwrap_or(false) })).collect()),
        _ => Value::Null,
    }
}

pub(super) fn drop_nulls(v: Value) -> Value {
    match v {
        Value::Object(o) => Value::Object(o.into_iter().filter(|(_, v)| !v.is_null()).collect()),
        v => v,
    }
}

pub(super) fn host_issue(i: &Value) -> Value {
    let mut o = Map::new();
    o.insert("number".into(), i["number"].clone());
    o.insert("title".into(), json!(s_or(i, &["title"])));
    o.insert("body".into(), json!(s_or(i, &["body"])));
    o.insert("state".into(), json!(if st(i, &["state"]) == Some("closed") { "closed" } else { "open" }));
    put(&mut o, "reason", st(i, &["state_reason"]).filter(|r| !r.is_empty()).map(|r| json!(r)));
    o.insert("url".into(), i["html_url"].clone());
    let labels: Vec<Value> = list(&i["labels"])
        .iter()
        .map(|l| l.as_str().map(str::to_string).unwrap_or_else(|| s_or(l, &["name"])))
        .filter(|l| !l.is_empty())
        .map(Value::from)
        .collect();
    o.insert("labels".into(), Value::Array(labels));
    let many = list(&i["assignees"]);
    let people: Vec<Value> = if !many.is_empty() {
        many.to_vec()
    } else if i.get("assignee").is_some_and(|a| !a.is_null()) {
        vec![i["assignee"].clone()]
    } else {
        vec![]
    };
    o.insert(
        "assignees".into(),
        Value::Array(people.iter().map(|a| s_or(a, &["login"])).filter(|l| !l.is_empty()).map(Value::from).collect()),
    );
    if let Some(t) = st(i, &["milestone", "title"]).filter(|t| !t.is_empty()) {
        let mut m = Map::new();
        m.insert("title".into(), json!(t));
        put(&mut m, "due", st(i, &["milestone", "due_on"]).filter(|d| !d.is_empty()).map(|d| json!(d)));
        o.insert("milestone".into(), Value::Object(m));
    }
    Value::Object(o)
}

// --- Where things live ---

pub(super) fn repo_path(link: &Link) -> String {
    format!("/repos/{}", link.spec.path.split('/').map(enc).collect::<Vec<_>>().join("/"))
}

pub fn feed_target(link: &Link, ask: &Ask) -> String {
    match link.flavor() {
        Flavor::GitLab => return gitlab::feed_target(link, ask.feed, ask.arg.as_deref()),
        Flavor::Gitea => return gitea::feed_target(link, ask.feed, ask.arg.as_deref()),
        Flavor::GitHub => {}
    }
    let r = repo_path(link);
    let arg = |d: &str| enc(ask.arg.as_deref().unwrap_or(d));
    match ask.feed {
        "repo" => r,
        "runs" => format!("{r}/actions/runs?per_page=30"),
        "pulls" => format!("{r}/pulls?state=all&sort=updated&direction=desc&per_page=30"),
        "issues" => format!("{r}/issues?state=all&sort=updated&direction=desc&per_page=30"),
        "commits" => format!("{r}/commits?sha={}&per_page=30", arg(&link.branch)),
        "events" => format!("{r}/events?per_page=30"),
        "statuses" => format!("{r}/commits/{}/status", arg(&link.branch)),
        "releases" => format!("{r}/releases?per_page=10"),
        "tags" => format!("{r}/tags?per_page=10"),
        "branches" => format!("{r}/branches?per_page=100"),
        _ => format!("{r}/pulls/{}/commits?per_page=30", arg("")),
    }
}

pub fn default_api() -> String {
    GITHUB_API.to_string()
}

/// Where a host's REST API lives when its admin gave no address: github.com, or `/api/v3` (GitHub Enterprise), `/api/v4`, `/api/v1`.
pub fn api_for(kind: &str, web_base: &str, github_api: Option<&str>) -> String {
    match core::family(kind) {
        "gitlab" => format!("{web_base}/api/v4"),
        "forgejo" => format!("{web_base}/api/v1"),
        _ if web_base == core::GITHUB_WEB => github_api.map(str::to_string).unwrap_or_else(default_api),
        _ => format!("{web_base}/api/v3"),
    }
}

/// GitHub: fine-grained tokens only (`github_pat_`). GitLab and Gitea: any personal access token.
pub fn check_token(kind: &str, token: &str) -> Option<&'static str> {
    if core::family(kind) != "github" || token.starts_with("github_pat_") {
        None
    } else {
        Some("Use a fine-grained personal access token (it starts with github_pat_). Classic tokens reach every repository you can see.")
    }
}

pub fn parse_repo(kind: &str, input: &str, web_base: &str) -> Result<String, &'static str> {
    let host = web_base.trim_start_matches("https://").trim_start_matches("http://");
    let host = host.trim_start_matches("HTTPS://").trim_start_matches("HTTP://");
    let t = super::core_trim(input);
    let re = regex::Regex::new(&format!("(?i)^https?://(www\\.)?{}/", regex::escape(host))).expect("a pattern");
    let bare = re.replace(t, "");
    core::clean_repo_path(kind, bare.trim_end_matches('/')).ok_or(if core::family(kind) == "gitlab" {
        "Write the repository as group/project (or group/subgroup/project), for example gitlab-org/gitlab"
    } else {
        "Write the repository as owner/name, for example octocat/hello-world"
    })
}

/// A feed's answer in the board's shape, whichever host sent it.
fn trim_for(link: &Link, feed: &str, j: &Value) -> Value {
    match link.flavor() {
        Flavor::GitHub => trim(feed, j),
        Flavor::GitLab => gitlab::trim(link, feed, j),
        Flavor::Gitea => trim(feed, &gitea::prepare(feed, j)),
    }
}

pub async fn fetch(link: &Link, token: Option<&str>, ask: &Ask, etag: Option<&str>) -> Reply {
    if link.flavor() == Flavor::Gitea && !gitea::has_feed(ask.feed) {
        return Reply {
            answer: Answer::Body(json!([]), None),
            pacing: Pacing::default(),
        };
    }
    let res = match gh_fetch(
        &link.api_base,
        &feed_target(link, ask),
        Opts {
            flavor: link.flavor(),
            token,
            etag,
            ..Default::default()
        },
    )
    .await
    {
        Ok(r) => r,
        Err(m) => {
            return Reply {
                answer: Answer::Error(m),
                pacing: Pacing::default(),
            };
        }
    };
    let p = meta_of(&res.headers);
    let kept = pacing_of(&res.headers);
    let reply = |answer| Reply { answer, pacing: kept.clone() };
    if res.status == 304 {
        return reply(Answer::Same);
    }
    if (200..300).contains(&res.status) {
        let j: Value = serde_json::from_slice(&res.body).unwrap_or(Value::Null);
        return reply(Answer::Body(trim_for(link, ask.feed, &j), p.etag));
    }
    if res.status == 401 {
        return reply(Answer::Auth);
    }
    if limited(res.status, &p) {
        let until = match (p.retry_after, p.rate) {
            (Some(r), _) => super::now_ms() + r * S,
            (None, Some(rate)) => rate.reset * S,
            _ => super::now_ms() + M,
        };
        return reply(Answer::Limited(until));
    }
    if ask.feed == "repo" && res.status == 404 {
        return reply(Answer::Gone);
    }
    if ask.feed == "statuses" && (res.status == 404 || res.status == 422) {
        return reply(Answer::Same);
    }
    if matches!(res.status, 403 | 404) || (link.flavor() != Flavor::GitHub && matches!(res.status, 405 | 501)) {
        return reply(Answer::Off(p.accepted.as_deref().map(permission_label)));
    }
    reply(Answer::Error(format!(
        "{} answered {}",
        if link.flavor() == Flavor::GitHub { "GitHub" } else { "The Git host" },
        res.status
    )))
}

// --- Chip lookups ---

pub struct LookReply {
    /// `Ok(Some(ref))`, `Ok(None)` for null; `Err("skip")` or `Err("retry")`.
    pub out: Result<Option<Value>, &'static str>,
    pub pacing: Pacing,
    pub target: Option<String>,
}

pub async fn look_up(link: &Link, token: Option<&str>, r: &Ref, feeds: &Value, ci_of: &(dyn Fn(&str) -> String + Sync)) -> LookReply {
    let base = repo_path(link);
    let on = |k: &str| feeds.get(k).and_then(Value::as_bool).unwrap_or(false);
    let flavor = link.flavor();
    let path: Option<String> = match flavor {
        Flavor::GitLab => gitlab::look_path(link, r, &on),
        Flavor::Gitea => gitea::look_path(link, r, &on),
        Flavor::GitHub => match r.kind.as_str() {
            "pull" => Some(format!("{base}/pulls/{}", enc(&r.id))),
            "issue" => Some(format!("{base}/issues/{}", enc(&r.id))),
            "run" => on("runs").then(|| format!("{base}/actions/runs/{}", enc(&r.id))),
            "release" => on("releases").then(|| format!("{base}/releases/tags/{}", enc(&r.id))),
            _ => {
                if on("commits") {
                    Some(format!("{base}/commits/{}", enc(&r.id)))
                } else {
                    (on("runs") && r.id.len() == 40).then(|| format!("{base}/actions/runs?head_sha={}&per_page=10", enc(&r.id)))
                }
            }
        },
    };
    let Some(path) = path else {
        return LookReply {
            out: Err("skip"),
            pacing: Pacing::default(),
            target: None,
        };
    };
    let res = match gh_fetch(
        &link.api_base,
        &path,
        Opts {
            flavor,
            token,
            ..Default::default()
        },
    )
    .await
    {
        Ok(r) => r,
        Err(_) => {
            return LookReply {
                out: Err("retry"),
                pacing: Pacing::default(),
                target: Some(path),
            };
        }
    };
    let p = pacing_of(&res.headers);
    let m = meta_of(&res.headers);
    if res.status == 401 || limited(res.status, &m) || res.status >= 500 {
        return LookReply {
            out: Err("retry"),
            pacing: p,
            target: Some(path),
        };
    }
    if !(200..300).contains(&res.status) {
        return LookReply {
            out: Ok(None),
            pacing: p,
            target: Some(path),
        };
    }
    let j: Value = serde_json::from_slice(&res.body).unwrap_or(Value::Null);
    let found = match flavor {
        Flavor::GitLab => gitlab::ref_of(r, &j, link, ci_of),
        Flavor::Gitea => {
            let j = match r.kind.as_str() {
                "pull" => gitea::pull(&j),
                "run" => gitea::run(&j),
                _ if j.get("workflow_runs").is_some() => gitea::prepare("runs", &j),
                _ => j,
            };
            ref_of_answer(r, &j, link, ci_of)
        }
        Flavor::GitHub => ref_of_answer(r, &j, link, ci_of),
    };
    LookReply {
        out: Ok(found),
        pacing: p,
        target: Some(path),
    }
}

fn ref_of_answer(r: &Ref, j: &Value, link: &Link, ci_of: &dyn Fn(&str) -> String) -> Option<Value> {
    let mut o = Map::new();
    o.insert("key".into(), json!(r.key));
    let common = |o: &mut Map<String, Value>, kind: &str| {
        o.insert("kind".into(), json!(kind));
    };
    let author = |o: &mut Map<String, Value>| put(o, "author", st(j, &["user", "login"]).map(|a| json!(a)));
    match r.kind.as_str() {
        "pull" => {
            let merged = j.get("merged_at").is_some_and(|v| !v.is_null() && v.as_str() != Some(""));
            let state = if merged {
                "merged"
            } else if st(j, &["state"]) == Some("open") {
                if j["draft"].as_bool().unwrap_or(false) { "draft" } else { "open" }
            } else {
                "closed"
            };
            common(&mut o, "pull");
            o.insert("title".into(), json!(firstline(st(j, &["title"]).unwrap_or(""))));
            o.insert("state".into(), json!(state));
            o.insert("ci".into(), json!(ci_of(st(j, &["head", "sha"]).unwrap_or(""))));
            o.insert("label".into(), json!(format!("#{}", j["number"])));
            o.insert("url".into(), j["html_url"].clone());
            author(&mut o);
            put(&mut o, "at", j.get("updated_at").filter(|v| !v.is_null()).cloned());
        }
        "issue" => {
            let pr = j.get("pull_request").filter(|v| !v.is_null());
            common(&mut o, if pr.is_some() { "pull" } else { "issue" });
            o.insert("title".into(), json!(firstline(st(j, &["title"]).unwrap_or(""))));
            let merged = pr.is_some_and(|p| p.get("merged_at").is_some_and(|v| !v.is_null() && v.as_str() != Some("")));
            o.insert(
                "state".into(),
                json!(if merged {
                    "merged"
                } else if st(j, &["state"]) == Some("open") {
                    "open"
                } else {
                    "closed"
                }),
            );
            o.insert("label".into(), json!(format!("#{}", j["number"])));
            o.insert("url".into(), j["html_url"].clone());
            author(&mut o);
            put(&mut o, "at", j.get("updated_at").filter(|v| !v.is_null()).cloned());
        }
        "run" => {
            let x = run(j);
            common(&mut o, "run");
            let title = x["title"].as_str().filter(|t| !t.is_empty()).or_else(|| x["name"].as_str()).unwrap_or("");
            o.insert("title".into(), json!(title));
            o.insert("ci".into(), json!(ci_of_runs(std::slice::from_ref(&x))));
            o.insert("label".into(), json!(x["name"].as_str().filter(|n| !n.is_empty()).unwrap_or("Run")));
            o.insert("url".into(), x["url"].clone());
            put(&mut o, "author", x["actor"].as_str().map(|a| json!(a)));
            put(&mut o, "at", Some(x["startedAt"].clone()).filter(|v| !v.is_null()));
        }
        "release" => {
            common(&mut o, "release");
            o.insert(
                "title".into(),
                json!(st(j, &["name"]).filter(|n| !n.is_empty()).or_else(|| st(j, &["tag_name"])).unwrap_or("")),
            );
            o.insert("label".into(), j["tag_name"].clone());
            o.insert("url".into(), j["html_url"].clone());
            put(
                &mut o,
                "at",
                j.get("published_at").filter(|v| !v.is_null()).or_else(|| j.get("created_at")).cloned(),
            );
        }
        _ => {
            if j.get("workflow_runs").is_some_and(Value::is_array) {
                let found: Vec<Value> = list(&j["workflow_runs"]).iter().map(run).collect();
                let c = found.iter().find_map(|x| x.get("commit"))?;
                common(&mut o, "commit");
                o.insert("title".into(), json!(firstline(c["message"].as_str().unwrap_or(""))));
                o.insert("ci".into(), json!(ci_of_runs(&found)));
                o.insert("label".into(), json!(&r.id[..7.min(r.id.len())]));
                o.insert("url".into(), json!(core::ref_url(&link.spec, "commit", &r.id)));
                put(&mut o, "author", c["author"].as_str().map(|a| json!(a)));
                put(&mut o, "at", Some(c["at"].clone()).filter(|v| !v.is_null()));
            } else {
                let c = commit(j);
                common(&mut o, "commit");
                o.insert("title".into(), json!(firstline(c["message"].as_str().unwrap_or(""))));
                o.insert("ci".into(), json!(ci_of(c["sha"].as_str().unwrap_or(""))));
                let sha = c["sha"].as_str().unwrap_or("");
                o.insert("label".into(), json!(&sha[..7.min(sha.len())]));
                o.insert("url".into(), c["url"].clone());
                put(&mut o, "author", c["author"].as_str().map(|a| json!(a)));
                put(&mut o, "at", Some(c["at"].clone()).filter(|v| !v.is_null() && v.as_str() != Some("")));
            }
        }
    }
    Some(Value::Object(o))
}

// --- CI ---

pub fn worst(states: &[&str]) -> &'static str {
    let rank = |s: &str| match s {
        "success" => 1,
        "pending" => 2,
        "failure" => 3,
        _ => 0,
    };
    let mut best = "none";
    for s in states {
        if rank(s) > rank(best) {
            best = s;
        }
    }
    match best {
        "success" => "success",
        "pending" => "pending",
        "failure" => "failure",
        _ => "none",
    }
}

pub fn ci_of_runs(runs: &[Value]) -> &'static str {
    let mut seen: Vec<&str> = vec![];
    let mut states: Vec<&str> = vec![];
    for r in runs {
        let name = r["name"].as_str().unwrap_or("");
        if seen.contains(&name) {
            continue;
        }
        seen.push(name);
        if r["status"].as_str() != Some("completed") {
            states.push("pending");
        } else {
            match r["conclusion"].as_str() {
                Some("failure" | "timed_out" | "startup_failure") => states.push("failure"),
                Some("success") => states.push("success"),
                _ => {}
            }
        }
    }
    worst(&states)
}

// --- Files ---

pub(super) async fn file_call<T>(
    link: &Link,
    token: Option<&str>,
    path: &str,
    accept: Option<&str>,
    read: impl FnOnce(&Resp) -> Result<T, &'static str>,
) -> Res<T> {
    let res = match gh_fetch(
        &link.api_base,
        path,
        Opts {
            flavor: link.flavor(),
            token,
            accept,
            ..Default::default()
        },
    )
    .await
    {
        Ok(r) => r,
        Err(_) => return problem("retry", Pacing::default()),
    };
    let p = pacing_of(&res.headers);
    if (200..300).contains(&res.status) {
        return Res {
            pacing: p,
            out: read(&res).map_err(|k| Problem {
                kind: k,
                missing: None,
                message: None,
            }),
        };
    }
    let m = meta_of(&res.headers);
    if res.status == 401 {
        return problem("auth", p);
    }
    if limited(res.status, &m) || res.status >= 500 {
        return problem("retry", p);
    }
    if res.status == 403 {
        return Res {
            pacing: p,
            out: Err(Problem {
                kind: "off",
                missing: m.accepted.as_deref().map(permission_label),
                message: None,
            }),
        };
    }
    problem("missing", p)
}

pub(super) fn json_of(r: &Resp) -> Value {
    serde_json::from_slice(&r.body).unwrap_or(Value::Null)
}

pub async fn file_commit(link: &Link, token: Option<&str>, path: &str) -> Res<Option<Value>> {
    match link.flavor() {
        Flavor::GitLab => return gitlab::file_commit(link, token, path).await,
        Flavor::Gitea => return gitea::file_commit(link, token, path).await,
        Flavor::GitHub => {}
    }
    let p = format!("{}/commits?sha={}&path={}&per_page=1", repo_path(link), enc(&link.branch), enc(path));
    file_call(link, token, &p, None, |r| {
        let j = json_of(r);
        Ok(list(&j).first().map(commit))
    })
    .await
}

pub async fn list_files(link: &Link, token: Option<&str>, git_ref: &str, max: usize) -> Res<(Vec<String>, bool)> {
    match link.flavor() {
        Flavor::GitLab => return gitlab::list_files(link, token, git_ref, max).await,
        Flavor::Gitea => return gitea::list_files(link, token, git_ref, max).await,
        Flavor::GitHub => {}
    }
    let p = format!("{}/git/trees/{}?recursive=1", repo_path(link), enc(git_ref));
    file_call(link, token, &p, None, |r| {
        let j = json_of(r);
        let mut paths: Vec<String> = vec![];
        let mut cut = j["truncated"].as_bool().unwrap_or(false);
        for e in list(&j["tree"]) {
            let Some(path) = e["path"].as_str() else { continue };
            let kind = e["type"].as_str();
            if kind != Some("tree") && kind != Some("blob") {
                continue;
            }
            if paths.len() >= max {
                cut = true;
                break;
            }
            paths.push(if kind == Some("tree") { format!("{path}/") } else { path.to_string() });
        }
        Ok((paths, cut))
    })
    .await
}

// --- Writes ---

pub const NEED_ISSUE: &str = "Issues: write";
pub const NEED_BRANCH: &str = "Contents: write";

/// What a token needs to write, in the host's own words ("issue" or "branch").
pub fn need_for(link: &Link, what: &str) -> &'static str {
    match (link.flavor(), what) {
        (Flavor::GitHub, "issue") => NEED_ISSUE,
        (Flavor::GitHub, _) => NEED_BRANCH,
        (Flavor::GitLab, _) => "the api scope",
        (Flavor::Gitea, "issue") => "write:issue",
        (Flavor::Gitea, _) => "write:repository",
    }
}

pub(super) async fn write_call<T>(link: &Link, token: &str, path: &str, post: Option<&Value>, need: &str, read: impl FnOnce(&Resp) -> T) -> Res<T> {
    let res = match gh_fetch(
        &link.api_base,
        path,
        Opts {
            flavor: link.flavor(),
            token: Some(token),
            post,
            ..Default::default()
        },
    )
    .await
    {
        Ok(r) => r,
        Err(_) => return problem("retry", Pacing::default()),
    };
    let p = pacing_of(&res.headers);
    if (200..300).contains(&res.status) {
        return Res {
            pacing: p,
            out: Ok(read(&res)),
        };
    }
    let m = meta_of(&res.headers);
    let invalid = res.status == 422 || (link.flavor() != Flavor::GitHub && matches!(res.status, 400 | 409));
    let said = if invalid {
        match &json_of(&res)["message"] {
            Value::String(s) => s.clone(),
            Value::Null => String::new(),
            other => other.to_string().chars().take(200).collect(),
        }
    } else {
        String::new()
    };
    if res.status == 401 {
        return problem("auth", p);
    }
    if limited(res.status, &m) || res.status >= 500 {
        return problem("retry", p);
    }
    if res.status == 403 {
        return Res {
            pacing: p,
            out: Err(Problem {
                kind: "off",
                missing: Some(need.into()),
                message: None,
            }),
        };
    }
    if res.status == 410 {
        return problem("disabled", p);
    }
    if invalid {
        return Res {
            pacing: p,
            out: Err(Problem {
                kind: "invalid",
                missing: None,
                message: Some(said),
            }),
        };
    }
    problem("missing", p)
}

pub async fn create_issue(link: &Link, token: &str, title: &str, body: &str) -> Res<(i64, String, String)> {
    if link.flavor() == Flavor::GitLab {
        return gitlab::create_issue(link, token, title, body, need_for(link, "issue")).await;
    }
    let post = json!({ "title": title, "body": body });
    write_call(link, token, &format!("{}/issues", repo_path(link)), Some(&post), NEED_ISSUE, |r| {
        let j = json_of(r);
        (
            j["number"].as_i64().unwrap_or(0),
            s_or(&j, &["html_url"]),
            firstline(st(&j, &["title"]).unwrap_or(title)),
        )
    })
    .await
}

/// A branch at the default branch's newest commit: (name, sha, existed).
pub async fn create_branch(link: &Link, token: &str, name: &str) -> Res<(String, String, bool)> {
    match link.flavor() {
        Flavor::GitLab => return gitlab::create_branch(link, token, name, need_for(link, "branch")).await,
        Flavor::Gitea => return gitea::create_branch(link, token, name, need_for(link, "branch")).await,
        Flavor::GitHub => {}
    }
    let ref_of = |b: &str| format!("{}/git/ref/heads/{}", repo_path(link), b.split('/').map(enc).collect::<Vec<_>>().join("/"));
    let sha_of = |r: &Resp| s_or(&json_of(r), &["object", "sha"]);
    let base = write_call(link, token, &ref_of(&link.branch), None, NEED_BRANCH, sha_of).await;
    let sha = match base.out {
        Ok(s) => s,
        Err(p) => {
            return Res {
                pacing: base.pacing,
                out: Err(p),
            };
        }
    };
    let post = json!({ "ref": format!("refs/heads/{name}"), "sha": sha });
    let made = write_call(link, token, &format!("{}/git/refs", repo_path(link)), Some(&post), NEED_BRANCH, |_| ()).await;
    match made.out {
        Ok(()) => Res {
            pacing: made.pacing,
            out: Ok((name.into(), sha, false)),
        },
        Err(p) if p.kind == "invalid" && p.message.as_deref().is_some_and(|m| m.to_lowercase().contains("already exists")) => {
            let there = write_call(link, token, &ref_of(name), None, NEED_BRANCH, sha_of).await;
            match there.out {
                Ok(s) => Res {
                    pacing: there.pacing,
                    out: Ok((name.into(), s, true)),
                },
                Err(p) => Res {
                    pacing: there.pacing,
                    out: Err(p),
                },
            }
        }
        Err(p) => Res {
            pacing: made.pacing,
            out: Err(p),
        },
    }
}

/// Tracker import's seam: issues (pull requests left out), oldest first, up to `max`; `call` is asked before each
/// request (false: out of budget).
pub async fn list_issues(
    link: &Link,
    token: Option<&str>,
    state: &str,
    label: Option<&str>,
    milestone: Option<&str>,
    max: usize,
    call: &mut (dyn FnMut() -> bool + Send),
) -> Res<(Vec<Value>, bool)> {
    match link.flavor() {
        Flavor::GitLab => return gitlab::list_issues(link, token, state, label, milestone, max, call).await,
        Flavor::Gitea => return gitea::list_issues(link, token, state, label, milestone, max, call).await,
        Flavor::GitHub => {}
    }
    let mut pacing = Pacing::default();
    let mut ms: Option<String> = None;
    if let Some(want) = milestone {
        if !call() {
            return problem("paced", pacing);
        }
        let found = file_call(link, token, &format!("{}/milestones?state=all&per_page=100", repo_path(link)), None, |r| {
            Ok(json_of(r))
        })
        .await;
        let v = match found.out {
            Ok(v) => v,
            Err(p) => {
                return Res {
                    pacing: found.pacing,
                    out: Err(p),
                };
            }
        };
        pacing = found.pacing;
        let Some(m) = list(&v)
            .iter()
            .find(|x| x["title"].as_str().unwrap_or("").to_lowercase() == want.to_lowercase())
        else {
            return problem("no-milestone", pacing);
        };
        ms = Some(m["number"].to_string());
    }
    let mut issues: Vec<Value> = vec![];
    for page in 1.. {
        if !call() {
            return problem("paced", pacing);
        }
        let query = {
            let mut qs = url::form_urlencoded::Serializer::new(String::new());
            qs.append_pair("state", state)
                .append_pair("sort", "created")
                .append_pair("direction", "asc")
                .append_pair("per_page", "100")
                .append_pair("page", &page.to_string());
            if let Some(l) = label {
                qs.append_pair("labels", l);
            }
            if let Some(m) = &ms {
                qs.append_pair("milestone", m);
            }
            qs.finish()
        };
        let got = file_call(link, token, &format!("{}/issues?{}", repo_path(link), query), None, |r| Ok(json_of(r))).await;
        let v = match got.out {
            Ok(v) => v,
            Err(p) => {
                return Res {
                    pacing: got.pacing,
                    out: Err(p),
                };
            }
        };
        pacing = got.pacing;
        let items = list(&v);
        for i in items {
            if i.get("pull_request").is_none_or(Value::is_null) {
                issues.push(host_issue(i));
            }
        }
        if issues.len() >= max {
            let more = issues.len() > max || items.len() == 100;
            issues.truncate(max);
            return Res {
                pacing,
                out: Ok((issues, more)),
            };
        }
        if items.len() < 100 {
            return Res {
                pacing,
                out: Ok((issues, false)),
            };
        }
    }
    unreachable!()
}
