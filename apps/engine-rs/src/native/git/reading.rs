//! The board from the cache, chips, items' pull requests and issues, git files (`repo-board.ts`'s
//! reading half). Host calls go through the board's cache and budget.

use super::board::*;
use super::gitcore::{self as core, Ref, Spec};
use super::github::{self, Problem, Res};
use super::{now_ms, parse_ms};
use crate::native::Engine;
use serde_json::{Map, Value, json};

const LOOKUPS_TOKEN: (usize, i64) = (30, 10 * M);
const LOOKUPS_NONE: (usize, i64) = (6, H);
const SOURCE_KEEP: i64 = 10 * M;
pub const FILES_MAX: usize = 20_000;
const SUGGESTIONS: usize = 12;

fn without(v: &Value, keys: &[&str]) -> Value {
    match v {
        Value::Object(o) => Value::Object(
            o.iter()
                .filter(|(k, _)| !keys.contains(&k.as_str()))
                .map(|(k, v)| (k.clone(), v.clone()))
                .collect(),
        ),
        v => v.clone(),
    }
}

fn id_is(v: Value, id: &str) -> bool {
    v.as_i64().is_some_and(|n| n.to_string() == id)
}

fn first_line(s: &str) -> String {
    core::firstline(s)
}

fn rest_of(s: &str) -> Option<String> {
    let rest: String = s.split('\n').skip(1).collect::<Vec<_>>().join("\n");
    let rest = crate::native::text::js_trim(&rest);
    let rest = crate::native::text::slice16(rest, 2000);
    (!rest.is_empty()).then_some(rest)
}

fn budget(r: Option<github::Rate>) -> Option<Value> {
    r.map(|r| json!({ "used": r.used, "limit": r.limit, "resetAt": super::iso_ms(r.reset * S) }))
}

fn gone_person(name: Option<String>, id: &str) -> Value {
    match name {
        Some(n) => json!({ "id": id, "name": n }),
        None => json!({ "id": id, "name": "Someone who left", "gone": true }),
    }
}

impl Engine {
    /// Hosts a project owner can pick: the ones anyone linked a repository on or added.
    pub fn git_host_choices(&self) -> Vec<Value> {
        self.git_hosts()
            .into_iter()
            .map(|h| json!({ "id": h.id, "kind": h.kind, "name": h.name, "webBase": h.web_base, "readable": self.git_has_provider(&h.kind), "hasToken": h.secret.is_some() }))
            .collect()
    }

    /// Settings → Git's hosts list.
    pub fn git_admin_hosts(&self) -> Vec<Value> {
        self.git_hosts()
            .into_iter()
            .map(|h| {
                let mut c = json!({ "id": h.id, "kind": h.kind, "name": h.name, "webBase": h.web_base, "readable": self.git_has_provider(&h.kind), "hasToken": h.secret.is_some() });
                c["links"] = json!(self.git_host_links(&h.id));
                if let Some(a) = h.api_base.as_ref().filter(|a| !a.is_empty()) {
                    c["apiBase"] = json!(a);
                }
                c["addedBy"] = json!(self.git_user_name(&h.added_by).unwrap_or_else(|| "Someone who left".into()));
                c["addedAt"] = json!(h.added_at);
                c
            })
            .collect()
    }

    /// Hosting → Git.
    pub fn git_admin_rows(&self) -> Vec<Value> {
        self.git_rows()
            .into_iter()
            .filter(|r| !r.project_id.starts_with("probe:"))
            .map(|r| {
                let mut o = self.git_summary_of(&r);
                o["projectId"] = json!(r.project_id);
                o["projectName"] = match self.project_name_of(&r.project_id) {
                    Value::Null => json!("A project in the trash"),
                    n => n,
                };
                o["auth"] = json!(r.auth);
                if r.credential_kind == "host" {
                    o["hostToken"] = json!(true);
                }
                o["linkedBy"] = json!(self.git_user_name(&r.linked_by).unwrap_or_else(|| "Someone who left".into()));
                if let Some(t) = &r.token_expires_at {
                    o["tokenExpiresAt"] = json!(t);
                }
                if let Some(t) = &r.synced_at {
                    o["syncedAt"] = json!(t);
                }
                if let Some(t) = &r.message {
                    o["message"] = json!(t);
                }
                if let Some(b) = budget(rate_of(&r)) {
                    o["budget"] = b;
                }
                o
            })
            .collect()
    }

    pub fn git_summary(&self, project_id: &str) -> Option<Value> {
        self.git_row(project_id).map(|r| self.git_summary_of(&r))
    }

    fn git_write_info(&self, row: &Row) -> Option<Value> {
        let at = row.write_at.as_ref()?;
        row.write_secret.as_ref()?;
        let by = row.write_by.clone().unwrap_or_default();
        let mut o = Map::new();
        o.insert("by".into(), gone_person(if by.is_empty() { None } else { self.git_user_name(&by) }, &by));
        o.insert("at".into(), json!(at));
        if let Some(e) = &row.write_expires_at {
            o.insert("expiresAt".into(), json!(e));
        }
        o.insert("missing".into(), json!(strings_of(&row.write_missing)));
        Some(Value::Object(o))
    }

    /// The board from the cache. Opening it puts the repo on the fast schedule (not when an agent reads it).
    pub fn git_board(&self, project_id: &str, can_manage: bool, watch: bool) -> Value {
        let Some(row) = self.git_row(project_id) else {
            return json!({ "link": null, "canManage": can_manage, "commits": [], "pulls": [], "runs": [], "releases": [], "ci": "none" });
        };
        let now = now_ms();
        if watch {
            self.git_live(&row.id, |s| {
                if s.watched_until <= now {
                    for v in s.next.values_mut() {
                        *v = (*v).min(now);
                    }
                }
                s.watched_until = now + WATCH_MS;
            });
        }
        let runs = self.git_cached_list(&row.id, "runs");
        let pulls: Vec<Value> = self
            .git_cached_list(&row.id, "pulls")
            .iter()
            .map(|p| {
                let mut o = without(p, &["notes", "mergedAt", "closedAt"]);
                o["ci"] = json!(self.git_ci_of(&row, p["headSha"].as_str().unwrap_or(""), Some(&runs)));
                o
            })
            .collect();
        let releases = self.git_releases_of(&row);
        let feeds = feeds_of(&row.feeds);
        let branches = feeds["branches"]
            .as_bool()
            .unwrap_or(false)
            .then(|| self.git_cached(&row.id, "branches"))
            .flatten();
        let rate = rate_of(&row).or_else(|| {
            if row.auth == "none" {
                *self.git.anon_rate.lock().expect("rate")
            } else {
                None
            }
        });
        let name = self.git_user_name(&row.linked_by);
        let mut link = Map::new();
        link.insert("repo".into(), json!(self.git_path_of(&row)));
        link.insert("host".into(), self.git_host_info(&row));
        link.insert("words".into(), self.git_words_of(&row));
        link.insert("url".into(), json!(row.html_url));
        link.insert("branch".into(), json!(row.branch));
        link.insert("private".into(), json!(row.private != 0));
        link.insert("auth".into(), json!(row.auth));
        link.insert("preset".into(), json!(row.preset));
        link.insert("hasToken".into(), json!(row.secret.is_some() || row.credential_kind == "host"));
        if row.credential_kind == "host" {
            link.insert("hostToken".into(), json!(true));
        }
        if let Some(t) = &row.token_expires_at {
            link.insert("tokenExpiresAt".into(), json!(t));
        }
        link.insert("feeds".into(), feeds);
        link.insert("missing".into(), json!(strings_of(&row.missing)));
        link.insert("status".into(), json!(row.status));
        if let Some(m) = &row.message.as_ref().filter(|m| !m.is_empty()) {
            link.insert("message".into(), json!(m));
        }
        if let Some(t) = &row.synced_at {
            link.insert("syncedAt".into(), json!(t));
        }
        link.insert("linkedBy".into(), gone_person(name, &row.linked_by));
        link.insert("linkedAt".into(), json!(row.linked_at));
        if let Some(b) = budget(rate) {
            link.insert("budget".into(), b);
        }
        if let Some(w) = self.git_write_info(&row) {
            link.insert("write".into(), w);
        }
        let commits: Vec<Value> = self.git_commits_of(&row, &runs).into_iter().take(50).collect();
        let mut out = Map::new();
        out.insert("link".into(), Value::Object(link));
        out.insert("canManage".into(), json!(can_manage));
        out.insert("commits".into(), json!(commits));
        out.insert("pulls".into(), json!(pulls));
        out.insert("runs".into(), Value::Array(runs.iter().map(|r| without(r, &["commit"])).collect()));
        out.insert("releases".into(), json!(releases));
        if let Some(b) = branches {
            out.insert("branches".into(), b);
        }
        out.insert("ci".into(), json!(row.ci));
        if let Some(h) = &row.head_sha {
            out.insert("head".into(), json!(h));
        }
        Value::Object(out)
    }

    pub(crate) fn git_releases_of(&self, row: &Row) -> Vec<Value> {
        if let Some(r) = self.git_cached(&row.id, "releases").and_then(|v| v.as_array().cloned()) {
            return r;
        }
        let spec = self.git_spec_of(row);
        self.git_cached_list(&row.id, "tags")
            .iter()
            .map(|t| json!({ "tag": t["name"].clone(), "url": core::ref_url(&spec, "release", t["name"].as_str().unwrap_or("")) }))
            .collect()
    }

    /// Every commit the cache knows, newest first: the log, CI runs' commits, PRs' commits and pushes, merged by SHA.
    #[allow(clippy::type_complexity)]
    pub fn git_commits_of(&self, row: &Row, runs: &[Value]) -> Vec<Value> {
        let spec = self.git_spec_of(row);
        let me = self.person.lock().expect("person").info.clone();
        let mut commits: Vec<Value> = vec![];
        let mut add = |sha: &str,
                       title: String,
                       body: Option<String>,
                       author: &str,
                       email: Option<&str>,
                       at: &str,
                       url: String,
                       branch: Option<&str>,
                       source: &str,
                       ci: String| {
            if sha.is_empty() || commits.iter().any(|c| c["sha"].as_str() == Some(sha)) {
                return;
            }
            let mut o = Map::new();
            o.insert("sha".into(), json!(sha));
            o.insert("title".into(), json!(title));
            if let Some(b) = body {
                o.insert("body".into(), json!(b));
            }
            o.insert("author".into(), json!(author));
            o.insert("at".into(), json!(at));
            o.insert("url".into(), json!(url));
            if let Some(b) = branch {
                o.insert("branch".into(), json!(b));
            }
            o.insert("source".into(), json!(source));
            if let Some(e) = email.filter(|e| !e.is_empty() && e.to_lowercase() == me.email.to_lowercase()) {
                let _ = e;
                o.insert("personId".into(), json!(me.id));
            }
            o.insert("ci".into(), json!(ci));
            commits.push(Value::Object(o));
        };
        let from_body =
            |c: &Value, source: &str, add: &mut dyn FnMut(&str, String, Option<String>, &str, Option<&str>, &str, String, Option<&str>, &str, String)| {
                let sha = c["sha"].as_str().unwrap_or("");
                let msg = c["message"].as_str().unwrap_or("");
                add(
                    sha,
                    first_line(msg),
                    rest_of(msg),
                    c["author"].as_str().unwrap_or(""),
                    c["email"].as_str(),
                    c["at"].as_str().unwrap_or(""),
                    c["url"].as_str().unwrap_or("").to_string(),
                    None,
                    source,
                    self.git_ci_of(row, sha, Some(runs)),
                );
            };
        for c in self.git_cached_list(&row.id, "commits") {
            from_body(&c, "log", &mut add);
        }
        for r in runs {
            if let Some(c) = r.get("commit").filter(|c| !c.is_null()) {
                let sha = r["sha"].as_str().unwrap_or("");
                let msg = c["message"].as_str().unwrap_or("");
                add(
                    sha,
                    first_line(msg),
                    rest_of(msg),
                    c["author"].as_str().unwrap_or(""),
                    c["email"].as_str(),
                    c["at"].as_str().unwrap_or(""),
                    core::ref_url(&spec, "commit", sha),
                    r["branch"].as_str(),
                    "run",
                    self.git_ci_of(row, sha, Some(runs)),
                );
            }
        }
        let keys: Vec<String> = {
            let db = self.db.lock().expect("db");
            let mut st = db
                .prepare("SELECT key FROM repo_cache WHERE repo_id = ?1 AND key LIKE 'pullCommits:%'")
                .expect("a query");
            st.query_map([&row.id], |r| r.get::<_, String>(0)).expect("rows").flatten().collect()
        };
        for k in keys {
            for c in self.git_cached_list(&row.id, &k) {
                from_body(&c, "pull", &mut add);
            }
        }
        for p in self.git_cached_list(&row.id, "events") {
            let branch = p["ref"].as_str().unwrap_or("").trim_start_matches("refs/heads/").to_string();
            let head = p["head"].as_str().unwrap_or("");
            add(
                head,
                format!("Pushed to {branch}"),
                None,
                p["by"].as_str().unwrap_or(""),
                None,
                p["at"].as_str().unwrap_or(""),
                core::ref_url(&spec, "commit", head),
                Some(&branch),
                "push",
                self.git_ci_of(row, head, Some(runs)),
            );
        }
        commits.sort_by(|a, b| {
            parse_ms(b["at"].as_str().unwrap_or(""))
                .unwrap_or(0)
                .cmp(&parse_ms(a["at"].as_str().unwrap_or("")).unwrap_or(0))
        });
        commits
    }

    // --- Chips ---

    /// Each key's item, from the board's cache, else from its host when the lookup budget allows; null when unknown.
    pub async fn git_refs(&self, project_id: &str, keys: &[String]) -> Value {
        let mut out = Map::new();
        let row = self.git_row(project_id);
        for key in keys {
            let r = core::parse_ref_key(key);
            let found = match (&row, r) {
                (Some(row), Some(r)) => match self.git_ref_from_board(row, &r) {
                    Some(v) => v,
                    None => self.git_look_up(row, &r).await.unwrap_or(Value::Null),
                },
                _ => Value::Null,
            };
            out.insert(key.clone(), found);
        }
        Value::Object(out)
    }

    fn git_ref_from_board(&self, row: &Row, r: &Ref) -> Option<Value> {
        let spec = self.git_spec_of(row);
        let runs = self.git_cached_list(&row.id, "runs");
        let mut o = Map::new();
        o.insert("key".into(), json!(r.key));
        o.insert("kind".into(), json!(r.kind));
        match r.kind.as_str() {
            "pull" => {
                let p = self.git_cached_list(&row.id, "pulls").into_iter().find(|x| id_is(x["number"].clone(), &r.id))?;
                let state = if p["draft"].as_bool().unwrap_or(false) && p["state"].as_str() == Some("open") {
                    "draft"
                } else {
                    p["state"].as_str().unwrap_or("")
                };
                o.insert("title".into(), p["title"].clone());
                o.insert("state".into(), json!(state));
                o.insert("ci".into(), json!(self.git_ci_of(row, p["headSha"].as_str().unwrap_or(""), Some(&runs))));
                o.insert("label".into(), json!(format!("#{}", p["number"])));
                o.insert("url".into(), p["url"].clone());
                o.insert("author".into(), p["author"].clone());
                o.insert("at".into(), p["updatedAt"].clone());
            }
            "commit" => {
                let want = Ref {
                    kind: "commit".into(),
                    id: r.id.clone(),
                    key: String::new(),
                };
                let c = self.git_commits_of(row, &runs).into_iter().find(|x| {
                    core::same_ref(
                        &want,
                        &Ref {
                            kind: "commit".into(),
                            id: x["sha"].as_str().unwrap_or("").to_string(),
                            key: String::new(),
                        },
                    )
                })?;
                o.insert("title".into(), c["title"].clone());
                o.insert("ci".into(), c["ci"].clone());
                o.insert(
                    "label".into(),
                    json!(&c["sha"].as_str().unwrap_or("")[..7.min(c["sha"].as_str().unwrap_or("").len())]),
                );
                o.insert("url".into(), c["url"].clone());
                o.insert("author".into(), c["author"].clone());
                o.insert("at".into(), c["at"].clone());
            }
            "run" => {
                let run = runs.iter().find(|x| id_is(x["id"].clone(), &r.id))?;
                let title = run["title"].as_str().filter(|t| !t.is_empty()).or_else(|| run["name"].as_str()).unwrap_or("");
                o.insert("title".into(), json!(title));
                o.insert("ci".into(), json!(github::ci_of_runs(std::slice::from_ref(run))));
                o.insert("label".into(), json!(run["name"].as_str().filter(|n| !n.is_empty()).unwrap_or("Run")));
                o.insert("url".into(), run["url"].clone());
                o.insert("author".into(), run["actor"].clone());
                o.insert("at".into(), run["startedAt"].clone());
            }
            "release" => {
                let rel = self.git_releases_of(row).into_iter().find(|x| x["tag"].as_str() == Some(&r.id))?;
                o.insert("title".into(), json!(rel["name"].as_str().or_else(|| rel["tag"].as_str()).unwrap_or("")));
                o.insert("label".into(), rel["tag"].clone());
                let url = rel["url"]
                    .as_str()
                    .filter(|u| !u.is_empty())
                    .map(str::to_string)
                    .unwrap_or_else(|| core::ref_url(&spec, "release", &r.id));
                o.insert("url".into(), json!(url));
                if let Some(at) = rel.get("at").filter(|a| !a.is_null() && a.as_str() != Some("")) {
                    o.insert("at".into(), at.clone());
                }
            }
            _ => {
                let i = self
                    .git_cached_list(&row.id, "issues")
                    .into_iter()
                    .find(|x| id_is(x["number"].clone(), &r.id))?;
                o.insert("title".into(), i["title"].clone());
                o.insert("state".into(), i["state"].clone());
                o.insert("label".into(), json!(format!("#{}", i["number"])));
                o.insert("url".into(), i["url"].clone());
                o.insert("author".into(), i["author"].clone());
                o.insert("at".into(), i["updatedAt"].clone());
            }
        }
        Some(Value::Object(o))
    }

    fn git_lookup_budget(&self, row: &Row) -> (usize, i64) {
        if row.auth == "none" { LOOKUPS_NONE } else { LOOKUPS_TOKEN }
    }

    fn git_stuck(&self, row: &Row, paused: i64, now: i64) -> bool {
        row.status == "auth" || row.status == "gone" || paused > now || (row.auth == "none" && *self.git.anon_paused.lock().expect("paused") > now)
    }

    /// One host call for an item the board doesn't hold. Answers are kept (`ref:` rows): open things 2 minutes, the rest an hour.
    async fn git_look_up(&self, row: &Row, r: &Ref) -> Option<Value> {
        let key = format!("ref:{}", r.key);
        let kept = self.git_cached(&row.id, &key);
        let kept_ref = || kept.as_ref().and_then(|k| k.get("ref")).filter(|v| !v.is_null()).cloned();
        let now = now_ms();
        if let Some(k) = &kept
            && k["until"].as_i64().unwrap_or(0) > now
        {
            return kept_ref();
        }
        if !self.git_has_provider(&row.provider) {
            return kept_ref();
        }
        let budget = self.git_lookup_budget(row);
        let stuck = {
            let paused = self.git_live(&row.id, |s| {
                s.lookups.retain(|at| now - at < budget.1);
                s.paused_until
            });
            self.git_stuck(row, paused, now) || self.git_live(&row.id, |s| s.lookups.len()) >= budget.0
        };
        if stuck {
            return kept_ref();
        }
        let token = self.git_token_of(row);
        if row.auth == "token" && token.is_none() {
            return None;
        }
        let runs = self.git_cached_list(&row.id, "runs");
        let feeds = feeds_of(&row.feeds);
        let link = self.git_link_of(row);
        let res = {
            let _gate = self.git.gate.lock().await;
            github::look_up(&link, token.as_deref(), r, &feeds, &|sha| self.git_ci_of(row, sha, Some(&runs))).await
        };
        let mut row2 = row.clone();
        self.git_record_pacing(&mut row2, &res.pacing);
        match res.out {
            Err("skip") => None,
            Err(_) => kept_ref(),
            Ok(found) => {
                self.git_live(&row.id, |s| s.lookups.push(now));
                let open = found
                    .as_ref()
                    .is_some_and(|f| matches!(f["state"].as_str(), Some("open" | "draft")) || f["ci"].as_str() == Some("pending"));
                let target = res.target.unwrap_or_else(|| key.clone());
                self.git_store(
                    &row.id,
                    &key,
                    &target,
                    None,
                    &json!({ "ref": found.clone().unwrap_or(Value::Null), "until": now + if open { 2 * M } else { H } }),
                );
                found
            }
        }
    }

    // --- Items and the code: the cache only, never a host call ---

    /// Pull requests in the cache, with CI.
    pub fn git_pulls_of(&self, project_id: &str) -> Vec<Value> {
        let Some(row) = self.git_row(project_id) else { return vec![] };
        let runs = self.git_cached_list(&row.id, "runs");
        self.git_cached_list(&row.id, "pulls")
            .into_iter()
            .map(|mut p| {
                if !p["notes"].is_array() {
                    p["notes"] = json!([]);
                }
                p["ci"] = json!(self.git_ci_of(&row, p["headSha"].as_str().unwrap_or(""), Some(&runs)));
                p
            })
            .collect()
    }

    /// A pull request the cache knows: the board's list, else an earlier chip lookup.
    pub fn git_known_pull(&self, project_id: &str, n: i64) -> Option<Value> {
        let row = self.git_row(project_id)?;
        if let Some(p) = self.git_pulls_of(project_id).into_iter().find(|x| x["number"].as_i64() == Some(n)) {
            let state = if p["draft"].as_bool().unwrap_or(false) && p["state"].as_str() == Some("open") {
                "draft"
            } else {
                p["state"].as_str().unwrap_or("open")
            };
            let mut o = json!({ "number": p["number"], "title": p["title"], "state": state, "ci": p["ci"], "url": p["url"] });
            if let Some(m) = p.get("mergedAt").filter(|m| !m.is_null()) {
                o["mergedAt"] = m.clone();
            }
            return Some(o);
        }
        let kept = self.git_cached(&row.id, &format!("ref:pull:{n}"))?;
        let r = kept.get("ref").filter(|r| !r.is_null() && r["kind"].as_str() == Some("pull"))?;
        let state = r["state"]
            .as_str()
            .filter(|s| matches!(*s, "open" | "draft" | "closed" | "merged"))
            .unwrap_or("open");
        let mut o = json!({ "number": n, "title": r["title"], "state": state, "url": r["url"] });
        if let Some(ci) = r.get("ci").filter(|c| !c.is_null()) {
            o["ci"] = ci.clone();
        }
        Some(o)
    }

    /// Issues in the cache (recently updated), with the notes they link to.
    pub fn git_issues_of(&self, project_id: &str) -> Vec<Value> {
        let Some(row) = self.git_row(project_id) else { return vec![] };
        self.git_cached_list(&row.id, "issues")
            .into_iter()
            .map(|mut i| {
                if !i["notes"].is_array() {
                    i["notes"] = json!([]);
                }
                i
            })
            .collect()
    }

    /// An issue the cache knows: the board's list, else an earlier chip lookup (or one Lanka opened).
    pub fn git_known_issue(&self, project_id: &str, n: i64) -> Option<Value> {
        let row = self.git_row(project_id)?;
        if let Some(i) = self.git_cached_list(&row.id, "issues").into_iter().find(|x| x["number"].as_i64() == Some(n)) {
            let mut o = json!({ "number": i["number"], "title": i["title"], "state": i["state"], "url": i["url"] });
            if let Some(c) = i.get("closedAt").filter(|c| !c.is_null()) {
                o["closedAt"] = c.clone();
            }
            return Some(o);
        }
        let kept = self.git_cached(&row.id, &format!("ref:issue:{n}"))?;
        let r = kept.get("ref").filter(|r| !r.is_null() && r["kind"].as_str() == Some("issue"))?;
        Some(json!({ "number": n, "title": r["title"], "state": if r["state"].as_str() == Some("closed") { "closed" } else { "open" }, "url": r["url"] }))
    }

    /// The digest's Git line: merged pull requests and releases since the last digest (from the cache).
    pub fn git_digest_line(&self, project_id: &str, since: &str) -> Option<String> {
        self.git_linked(project_id)?;
        let b = self.git_board(project_id, false, false);
        let merged = b["pulls"]
            .as_array()?
            .iter()
            .filter(|p| p["state"].as_str() == Some("merged") && p["updatedAt"].as_str().unwrap_or("") > since)
            .count();
        let releases = b["releases"].as_array()?.iter().filter(|r| r["at"].as_str().unwrap_or("") > since).count();
        if merged == 0 && releases == 0 {
            return None;
        }
        let words = &b["link"]["words"];
        let (req, reqs) = (
            words["request"].as_str().unwrap_or("pull request"),
            words["requests"].as_str().unwrap_or("pull requests"),
        );
        let mut parts: Vec<String> = vec![];
        if merged > 0 {
            parts.push(format!("{merged} {} merged", if merged == 1 { req } else { reqs }));
        }
        if releases > 0 {
            parts.push(format!("{releases} release{}", if releases == 1 { "" } else { "s" }));
        }
        Some(format!("Git: {}", parts.join(", ")))
    }

    /// The repo as links see it, with the host's name and words.
    pub fn git_link_spec(&self, project_id: &str) -> Option<(Spec, String, Value)> {
        let row = self.git_row(project_id)?;
        Some((
            self.git_spec_of(&row),
            self.git_host_info(&row)["name"].as_str().unwrap_or("").to_string(),
            self.git_words_of(&row),
        ))
    }

    // --- Git files ---

    /// Room for one more host call now (counted).
    fn git_may_call(&self, row: &Row) -> bool {
        let now = now_ms();
        let budget = self.git_lookup_budget(row);
        let paused = self.git_live(&row.id, |s| {
            s.lookups.retain(|at| now - at < budget.1);
            s.paused_until
        });
        if self.git_stuck(row, paused, now) || self.git_live(&row.id, |s| s.lookups.len()) >= budget.0 {
            return false;
        }
        self.git_live(&row.id, |s| s.lookups.push(now));
        true
    }

    fn git_files_refused(&self, row: &Row) -> Option<String> {
        let r = self.git_cached(&row.id, "files:off")?;
        (r["until"].as_i64().unwrap_or(0) > now_ms()).then(|| r["problem"].as_str().unwrap_or("").to_string())
    }

    fn git_file_problem(&self, p: &Problem, row: &Row, remember: bool) -> String {
        let host = self.git_host_info(row)["name"].as_str().unwrap_or("").to_string();
        match p.kind {
            "auth" => format!("{host} refused the project's token."),
            "off" => {
                let text = format!(
                    "The project's token can't read files{}.",
                    p.missing.as_ref().map(|m| format!(": it needs {m}")).unwrap_or_default()
                );
                if remember {
                    self.git_store(
                        &row.id,
                        "files:off",
                        "files:off",
                        None,
                        &json!({ "problem": text, "until": now_ms() + SOURCE_KEEP }),
                    );
                }
                text
            }
            "missing" => format!("{} has no such file.", self.git_path_of(row)),
            "big" => "The file is too big to read here (over 1 MB).".into(),
            _ => format!("{host} didn't answer. Try again in a few minutes."),
        }
    }

    fn git_pace<T>(&self, row: &Row, res: &Res<T>) {
        let mut r = row.clone();
        self.git_record_pacing(&mut r, &res.pacing);
    }

    /// The newest commit on the default branch that changed `path`, kept 10 minutes or until the board sees a new head.
    pub async fn git_source_commit(&self, project_id: &str, path: &str, steady: bool) -> Value {
        let Some(row) = self.git_row(project_id) else {
            return json!({ "linked": false });
        };
        let repo = self.git_path_of(&row);
        let Some(clean) = super::clean_source_path(path.trim_end_matches('/'), true) else {
            return json!({ "linked": true, "repo": repo, "problem": "That isn't a path in the repository." });
        };
        let key = format!("src:{clean}");
        let kept = self.git_cached(&row.id, &key);
        let now = now_ms();
        let head = self.git_head_of(&row);
        let info = |c: Option<&Value>, problem: Option<String>| {
            let mut o = json!({ "linked": true, "repo": repo });
            if let Some(c) = c {
                o["commit"] = if c.is_null() {
                    Value::Null
                } else {
                    json!({ "sha": c["sha"], "at": c["at"], "url": c["url"], "message": first_line(c["message"].as_str().unwrap_or("")), "author": c["author"] })
                };
            }
            if let Some(p) = problem {
                o["problem"] = json!(p);
            }
            o
        };
        let kept_commit = kept.as_ref().and_then(|k| k.get("commit"));
        let kept_head = kept.as_ref().and_then(|k| k.get("head")).and_then(Value::as_str).map(str::to_string);
        if let Some(k) = &kept
            && (k["until"].as_i64().unwrap_or(0) > now || (steady && head.is_some()))
            && kept_head == head
        {
            return info(kept_commit, None);
        }
        if !self.git_has_provider(&row.provider) {
            return info(kept_commit, Some("Lanka can't read files on this host yet.".into()));
        }
        if let Some(r) = self.git_files_refused(&row) {
            return info(kept_commit, Some(r));
        }
        let token = self.git_token_of(&row);
        if (row.auth == "token" && token.is_none()) || !self.git_may_call(&row) {
            return info(
                kept_commit,
                if kept.is_some() {
                    None
                } else {
                    Some("Lanka is pacing its calls to the host. Try again in a few minutes.".into())
                },
            );
        }
        let link = self.git_link_of(&row);
        let res = {
            let _g = self.git.gate.lock().await;
            github::file_commit(&link, token.as_deref(), &clean).await
        };
        self.git_pace(&row, &res);
        match res.out {
            Err(p) => info(kept_commit, Some(self.git_file_problem(&p, &row, true))),
            Ok(c) => {
                let c = c.unwrap_or(Value::Null);
                let mut body = json!({ "commit": c, "until": now + SOURCE_KEEP });
                if let Some(h) = &head {
                    body["head"] = json!(h);
                }
                self.git_store(&row.id, &key, &key, None, &body);
                info(Some(&c), None)
            }
        }
    }

    /// A path's newest commit as last looked up, from the cache alone: None when never looked up.
    pub fn git_known_file_commit(&self, project_id: &str, path: &str) -> Option<Value> {
        let row = self.git_row(project_id)?;
        let clean = super::clean_source_path(path.trim_end_matches('/'), true)?;
        self.git_cached(&row.id, &format!("src:{clean}"))
            .map(|k| k.get("commit").cloned().unwrap_or(Value::Null))
    }

    /// The repo's paths at the head commit (one tree call, kept while the head is the same).
    async fn git_tree(&self, row: &Row) -> Value {
        let key = "files:tree";
        let kept = self.git_cached(&row.id, key);
        let now = now_ms();
        let head = self.git_head_of(row);
        if let Some(k) = &kept {
            let same = k.get("head").and_then(Value::as_str).map(str::to_string) == head;
            let off = k["off"].as_bool().unwrap_or(false);
            if same
                && (if off || head.is_none() {
                    k["until"].as_i64().unwrap_or(0) > now
                } else {
                    true
                })
            {
                return k.clone();
            }
        }
        if !self.git_has_provider(&row.provider) || self.git_files_refused(row).is_some() {
            return json!({ "paths": [], "truncated": false, "off": true });
        }
        let token = self.git_token_of(row);
        if (row.auth == "token" && token.is_none()) || !self.git_may_call(row) {
            return kept.unwrap_or_else(
                || json!({ "paths": [], "truncated": false, "problem": "Lanka is pacing its calls to the host. Try again in a few minutes." }),
            );
        }
        let link = self.git_link_of(row);
        let res = {
            let _g = self.git.gate.lock().await;
            github::list_files(&link, token.as_deref(), head.as_deref().unwrap_or(&row.branch), FILES_MAX).await
        };
        self.git_pace(row, &res);
        match res.out {
            Err(p) => {
                if p.kind == "retry" {
                    return kept.unwrap_or_else(|| json!({ "paths": [], "truncated": false, "problem": self.git_file_problem(&p, row, false) }));
                }
                if p.kind == "off" {
                    self.git_file_problem(&p, row, true);
                }
                let mut none = json!({ "paths": [], "truncated": false, "off": true, "until": now + SOURCE_KEEP });
                if let Some(h) = &head {
                    none["head"] = json!(h);
                }
                self.git_store(&row.id, key, key, None, &none);
                none
            }
            Ok((paths, truncated)) => {
                let mut got = json!({ "paths": paths, "truncated": truncated, "until": now + SOURCE_KEEP });
                if let Some(h) = &head {
                    got["head"] = json!(h);
                }
                self.git_store(&row.id, key, key, None, &got);
                got
            }
        }
    }

    /// Paths for the Files field: those starting with `q` first, then names starting with it, then any holding it.
    pub async fn git_file_paths(&self, project_id: &str, q: &str) -> Value {
        let Some(row) = self.git_row(project_id) else {
            return json!({ "linked": false, "paths": [] });
        };
        let t = self.git_tree(&row).await;
        let want = crate::native::text::js_trim(q).trim_start_matches('.').trim_start_matches('/');
        let want = if want.len() != crate::native::text::js_trim(q).len()
            && crate::native::text::js_trim(q).starts_with('.')
            && !crate::native::text::js_trim(q).starts_with("./")
        {
            crate::native::text::js_trim(q).trim_start_matches('/')
        } else {
            want
        }
        .to_lowercase();
        let rank = |p: &str| -> i32 {
            let l = p.to_lowercase();
            let name = l.trim_end_matches('/').rsplit('/').next().unwrap_or("").to_string();
            if want.is_empty() || l.starts_with(&want) {
                0
            } else if name.starts_with(&want) {
                1
            } else if l.contains(&want) {
                2
            } else {
                -1
            }
        };
        let depth = |p: &str| p.trim_end_matches('/').split('/').count();
        let mut paths: Vec<(String, i32)> = t["paths"]
            .as_array()
            .cloned()
            .unwrap_or_default()
            .iter()
            .filter_map(|p| p.as_str().map(|p| (p.to_string(), rank(p))))
            .filter(|x| x.1 >= 0)
            .collect();
        paths.sort_by(|a, b| {
            a.1.cmp(&b.1)
                .then(depth(&a.0).cmp(&depth(&b.0)))
                .then_with(|| crate::native::tracking::locale_cmp(&a.0, &b.0))
        });
        let mut o = json!({ "linked": true, "repo": self.git_path_of(&row), "paths": paths.into_iter().take(SUGGESTIONS).map(|x| x.0).collect::<Vec<_>>() });
        if t["truncated"].as_bool().unwrap_or(false) {
            o["truncated"] = json!(true);
        }
        if t["off"].as_bool().unwrap_or(false) {
            o["off"] = json!(true);
        }
        if let Some(p) = t.get("problem").filter(|p| !p.is_null()) {
            o["problem"] = p.clone();
        }
        o
    }

    /// Each linked path's page on the host and newest commit (budgeted lookups).
    pub async fn git_file_info(&self, project_id: &str, paths: &[String]) -> Value {
        let Some(row) = self.git_row(project_id) else {
            return json!({ "linked": false, "files": [] });
        };
        let spec = self.git_spec_of(&row);
        let mut files = vec![];
        for path in paths {
            let got = self.git_source_commit(project_id, path, true).await;
            let mut o = json!({ "path": path });
            if let Some(u) = core::file_url(&spec, path, &row.branch) {
                o["url"] = json!(u);
            }
            if let Some(c) = got.get("commit") {
                o["commit"] = c.clone();
            }
            if let Some(p) = got.get("problem") {
                o["problem"] = p.clone();
            }
            files.push(o);
        }
        json!({ "linked": true, "files": files })
    }

    /// A tracker import's issue source: the repo's issues (pull requests left out) with the link's own token, each page
    /// on the chip lookups' budget. Not kept.
    #[allow(dead_code)]
    pub(crate) async fn git_issues_for_import(
        &self,
        project_id: &str,
        state: &str,
        label: Option<&str>,
        milestone: Option<&str>,
        max: usize,
    ) -> Result<(Vec<Value>, bool, String), String> {
        let Some(row) = self.git_row(project_id) else {
            return Err("The project has no linked repository.".into());
        };
        let host = self.git_host_info(&row)["name"].as_str().unwrap_or("").to_string();
        if !self.git_has_provider(&row.provider) {
            return Err(format!("Lanka can't read issues on {host} yet."));
        }
        let token = self.git_token_of(&row);
        if row.auth == "token" && token.is_none() {
            return Err(format!(
                "The project's token for {host} is missing. A project owner can link the repository again."
            ));
        }
        let link = self.git_link_of(&row);
        let mut call = || self.git_may_call(&row);
        let res = {
            let _g = self.git.gate.lock().await;
            github::list_issues(&link, token.as_deref(), state, label, milestone, max, &mut call).await
        };
        self.git_pace(&row, &res);
        let path = self.git_path_of(&row);
        match res.out {
            Ok((issues, more)) => Ok((issues, more, path)),
            Err(p) => Err(match p.kind {
                "paced" => "Lanka is pacing its calls to the host. Try again in a few minutes.".to_string(),
                "no-milestone" => format!("{path} has no milestone named {}.", milestone.unwrap_or("")),
                "off" => format!(
                    "The project's token can't read issues{}.",
                    p.missing.map(|m| format!(": it needs {m}")).unwrap_or_default()
                ),
                "missing" => format!("{host} can't find {path}, or its issues are turned off."),
                _ => self.git_file_problem(&p, &row, false),
            }),
        }
    }
}
