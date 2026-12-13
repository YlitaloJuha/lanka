//! GitLab (REST v4, `/api/v4`, gitlab.com or a self-hosted instance): projects by their path-encoded id, merge requests
//! for pull requests, pipelines for runs. `trim` gives the board the same shapes GitHub's answers do.

use super::gitcore::{self as core, Ref, enc, firstline};
use super::github::{self, Link, Pacing, Res, file_call, json_of, list, notes, problem, put, s_or, st, write_call};
use serde_json::{Map, Value, json};

const PAGE: usize = 100;

pub fn project_path(link: &Link) -> String {
    format!("/projects/{}", enc(&link.spec.path))
}

/// A feed's address.
pub fn feed_target(link: &Link, feed: &str, arg: Option<&str>) -> String {
    let p = project_path(link);
    let arg = |d: &str| enc(arg.unwrap_or(d));
    match feed {
        "repo" => p,
        "runs" => format!("{p}/pipelines?order_by=updated_at&sort=desc&per_page=30"),
        "pulls" => format!("{p}/merge_requests?state=all&order_by=updated_at&sort=desc&per_page=30"),
        "issues" => format!("{p}/issues?state=all&order_by=updated_at&sort=desc&per_page=30"),
        "commits" => format!("{p}/repository/commits?ref_name={}&per_page=30", arg(&link.branch)),
        "events" => format!("{p}/events?action=pushed&per_page=30"),
        "statuses" => format!("{p}/repository/commits/{}/statuses?per_page=100", arg(&link.branch)),
        "releases" => format!("{p}/releases?per_page=10"),
        "tags" => format!("{p}/repository/tags?per_page=10"),
        "branches" => format!("{p}/repository/branches?per_page=100"),
        _ => format!("{p}/merge_requests/{}/commits?per_page=30", arg("")),
    }
}

/// A pipeline's status as GitHub's pair: (status, conclusion).
fn pipeline_state(s: &str) -> (&'static str, Option<&'static str>) {
    match s {
        "success" => ("completed", Some("success")),
        "failed" => ("completed", Some("failure")),
        "canceled" | "canceling" => ("completed", Some("cancelled")),
        "skipped" => ("completed", Some("skipped")),
        "manual" => ("completed", Some("neutral")),
        _ => ("in_progress", None),
    }
}

fn pipeline(p: &Value) -> Value {
    let (status, conclusion) = pipeline_state(st(p, &["status"]).unwrap_or(""));
    let source = st(p, &["source"]).unwrap_or("");
    let mut o = Map::new();
    o.insert("id".into(), p["id"].clone());
    o.insert("name".into(), json!("Pipeline"));
    o.insert(
        "title".into(),
        json!(format!(
            "Pipeline #{} on {}",
            p["iid"].as_i64().or_else(|| p["id"].as_i64()).unwrap_or(0),
            s_or(p, &["ref"])
        )),
    );
    o.insert("branch".into(), json!(s_or(p, &["ref"])));
    o.insert("event".into(), json!(if source == "merge_request_event" { "pull_request" } else { source }));
    o.insert("status".into(), json!(status));
    put(&mut o, "conclusion", conclusion.map(|c| json!(c)));
    o.insert("sha".into(), p["sha"].clone());
    o.insert("actor".into(), json!(s_or(p, &["user", "username"])));
    o.insert(
        "startedAt".into(),
        p.get("started_at")
            .filter(|v| !v.is_null())
            .or_else(|| p.get("created_at"))
            .cloned()
            .unwrap_or(Value::Null),
    );
    o.insert("updatedAt".into(), p["updated_at"].clone());
    o.insert("url".into(), p["web_url"].clone());
    Value::Object(o)
}

fn commit(c: &Value) -> Value {
    let mut o = Map::new();
    o.insert("sha".into(), c["id"].clone());
    o.insert("message".into(), json!(st(c, &["message"]).or_else(|| st(c, &["title"])).unwrap_or("")));
    o.insert("author".into(), json!(s_or(c, &["author_name"])));
    put(&mut o, "email", c.get("author_email").filter(|v| !v.is_null()).cloned());
    o.insert(
        "at".into(),
        json!(st(c, &["authored_date"]).or_else(|| st(c, &["committed_date"])).unwrap_or("")),
    );
    o.insert("url".into(), c["web_url"].clone());
    Value::Object(o)
}

fn merge_state(m: &Value) -> &'static str {
    match st(m, &["state"]) {
        Some("merged") => "merged",
        Some("opened") => "open",
        _ => "closed",
    }
}

fn nonempty(v: &Value, k: &str) -> Option<Value> {
    v.get(k).filter(|x| !x.is_null() && x.as_str() != Some("")).cloned()
}

/// A feed's answer in the board's shape.
pub fn trim(link: &Link, feed: &str, j: &Value) -> Value {
    match feed {
        "repo" => json!({
            "fullName": j["path_with_namespace"].clone(),
            "branch": j["default_branch"].clone(),
            "private": st(j, &["visibility"]).is_some_and(|v| v != "public"),
            "url": j["web_url"].clone(),
        }),
        "runs" => Value::Array(list(j).iter().map(pipeline).collect()),
        "pulls" => Value::Array(
            list(j)
                .iter()
                .map(|p| {
                    let mut o = Map::new();
                    o.insert("number".into(), p["iid"].clone());
                    o.insert("title".into(), json!(firstline(st(p, &["title"]).unwrap_or(""))));
                    o.insert("state".into(), json!(merge_state(p)));
                    o.insert(
                        "draft".into(),
                        json!(p["draft"].as_bool().or_else(|| p["work_in_progress"].as_bool()).unwrap_or(false)),
                    );
                    o.insert("author".into(), json!(s_or(p, &["author", "username"])));
                    o.insert("head".into(), json!(s_or(p, &["source_branch"])));
                    o.insert("base".into(), json!(s_or(p, &["target_branch"])));
                    o.insert("headSha".into(), json!(s_or(p, &["sha"])));
                    o.insert("updatedAt".into(), p["updated_at"].clone());
                    o.insert("url".into(), p["web_url"].clone());
                    put(&mut o, "mergedAt", nonempty(p, "merged_at"));
                    put(&mut o, "closedAt", nonempty(p, "closed_at"));
                    o.insert("notes".into(), notes(p.get("description").unwrap_or(&Value::Null)));
                    Value::Object(o)
                })
                .collect(),
        ),
        "issues" => Value::Array(
            list(j)
                .iter()
                .map(|i| {
                    let mut o = Map::new();
                    o.insert("number".into(), i["iid"].clone());
                    o.insert("title".into(), json!(firstline(st(i, &["title"]).unwrap_or(""))));
                    o.insert("state".into(), json!(if st(i, &["state"]) == Some("opened") { "open" } else { "closed" }));
                    o.insert("author".into(), json!(s_or(i, &["author", "username"])));
                    o.insert("updatedAt".into(), i["updated_at"].clone());
                    put(&mut o, "closedAt", nonempty(i, "closed_at"));
                    o.insert("url".into(), i["web_url"].clone());
                    o.insert("notes".into(), notes(i.get("description").unwrap_or(&Value::Null)));
                    Value::Object(o)
                })
                .collect(),
        ),
        "commits" | "pullCommits" => Value::Array(list(j).iter().map(commit).collect()),
        "events" => Value::Array(
            list(j)
                .iter()
                .filter(|e| st(e, &["push_data", "ref_type"]) == Some("branch") && e["push_data"]["commit_to"].as_str().is_some_and(|h| !h.is_empty()))
                .map(|e| {
                    json!({
                        "ref": format!("refs/heads/{}", s_or(e, &["push_data", "ref"])),
                        "head": e["push_data"]["commit_to"].clone(),
                        "by": s_or(e, &["author", "username"]),
                        "at": e["created_at"].clone(),
                    })
                })
                .collect(),
        ),
        "statuses" => {
            let all = list(j);
            let mut seen: Vec<&str> = vec![];
            let (mut failed, mut pending, mut ok) = (false, false, 0);
            for s in all {
                let name = s["name"].as_str().unwrap_or("");
                if seen.contains(&name) {
                    continue;
                }
                seen.push(name);
                match s["status"].as_str() {
                    Some("failed") => failed = true,
                    Some("pending" | "running" | "created") => pending = true,
                    Some("success") => ok += 1,
                    _ => {}
                }
            }
            let total = ok + usize::from(failed) + usize::from(pending);
            json!({ "state": if failed { "failure" } else if pending { "pending" } else { "success" }, "total": total })
        }
        "releases" => Value::Array(
            list(j)
                .iter()
                .map(|r| {
                    let mut o = Map::new();
                    o.insert("tag".into(), r["tag_name"].clone());
                    put(&mut o, "name", st(r, &["name"]).filter(|n| !n.is_empty()).map(|n| json!(n)));
                    o.insert(
                        "at".into(),
                        r.get("released_at")
                            .filter(|v| !v.is_null())
                            .or_else(|| r.get("created_at"))
                            .cloned()
                            .unwrap_or(Value::Null),
                    );
                    o.insert("prerelease".into(), json!(r["upcoming_release"].as_bool().unwrap_or(false)));
                    let page = st(r, &["_links", "self"]).map(str::to_string);
                    o.insert(
                        "url".into(),
                        json!(
                            page.or_else(|| core::item_url(&link.spec, "release", st(r, &["tag_name"]).unwrap_or("")))
                                .unwrap_or_default()
                        ),
                    );
                    Value::Object(o)
                })
                .collect(),
        ),
        "tags" => Value::Array(
            list(j)
                .iter()
                .map(|t| github::drop_nulls(json!({ "name": t["name"].clone(), "sha": t["commit"]["id"].clone() })))
                .collect(),
        ),
        "branches" => Value::Array(
            list(j)
                .iter()
                .map(|b| json!({ "name": b["name"].clone(), "sha": s_or(b, &["commit", "id"]), "protected": b["protected"].as_bool().unwrap_or(false) }))
                .collect(),
        ),
        _ => Value::Null,
    }
}

/// A chip lookup's address.
pub fn look_path(link: &Link, r: &Ref, on: &dyn Fn(&str) -> bool) -> Option<String> {
    let p = project_path(link);
    match r.kind.as_str() {
        "pull" => Some(format!("{p}/merge_requests/{}", enc(&r.id))),
        "issue" => Some(format!("{p}/issues/{}", enc(&r.id))),
        "run" => on("runs").then(|| format!("{p}/pipelines/{}", enc(&r.id))),
        "release" => on("releases").then(|| format!("{p}/releases/{}", enc(&r.id))),
        _ => {
            if on("commits") {
                Some(format!("{p}/repository/commits/{}", enc(&r.id)))
            } else {
                (on("runs") && r.id.len() == 40).then(|| format!("{p}/pipelines?sha={}&per_page=10", enc(&r.id)))
            }
        }
    }
}

/// A chip's ref from a lookup's answer.
pub fn ref_of(r: &Ref, j: &Value, link: &Link, ci_of: &dyn Fn(&str) -> String) -> Option<Value> {
    let mut o = Map::new();
    o.insert("key".into(), json!(r.key));
    let kind = |o: &mut Map<String, Value>, k: &str| {
        o.insert("kind".into(), json!(k));
    };
    let title = |j: &Value| json!(firstline(st(j, &["title"]).unwrap_or("")));
    match r.kind.as_str() {
        "pull" => {
            kind(&mut o, "pull");
            o.insert("title".into(), title(j));
            let state = match merge_state(j) {
                "open" if j["draft"].as_bool().or_else(|| j["work_in_progress"].as_bool()).unwrap_or(false) => "draft",
                s => s,
            };
            o.insert("state".into(), json!(state));
            o.insert("ci".into(), json!(ci_of(st(j, &["sha"]).unwrap_or(""))));
            o.insert("label".into(), json!(format!("!{}", j["iid"])));
            o.insert("url".into(), j["web_url"].clone());
            put(&mut o, "author", st(j, &["author", "username"]).map(|a| json!(a)));
            put(&mut o, "at", nonempty(j, "updated_at"));
        }
        "issue" => {
            kind(&mut o, "issue");
            o.insert("title".into(), title(j));
            o.insert("state".into(), json!(if st(j, &["state"]) == Some("opened") { "open" } else { "closed" }));
            o.insert("label".into(), json!(format!("#{}", j["iid"])));
            o.insert("url".into(), j["web_url"].clone());
            put(&mut o, "author", st(j, &["author", "username"]).map(|a| json!(a)));
            put(&mut o, "at", nonempty(j, "updated_at"));
        }
        "run" => {
            let x = pipeline(j);
            kind(&mut o, "run");
            o.insert("title".into(), x["title"].clone());
            o.insert("ci".into(), json!(github::ci_of_runs(std::slice::from_ref(&x))));
            o.insert("label".into(), json!(format!("Pipeline #{}", j["id"])));
            o.insert("url".into(), x["url"].clone());
            put(&mut o, "author", x["actor"].as_str().filter(|a| !a.is_empty()).map(|a| json!(a)));
            put(&mut o, "at", Some(x["startedAt"].clone()).filter(|v| !v.is_null()));
        }
        "release" => {
            kind(&mut o, "release");
            o.insert(
                "title".into(),
                json!(st(j, &["name"]).filter(|n| !n.is_empty()).or_else(|| st(j, &["tag_name"])).unwrap_or("")),
            );
            o.insert("label".into(), j["tag_name"].clone());
            o.insert(
                "url".into(),
                json!(core::item_url(&link.spec, "release", st(j, &["tag_name"]).unwrap_or("")).unwrap_or_default()),
            );
            put(
                &mut o,
                "at",
                j.get("released_at").filter(|v| !v.is_null()).or_else(|| j.get("created_at")).cloned(),
            );
        }
        _ => {
            kind(&mut o, "commit");
            let short = |s: &str| s[..7.min(s.len())].to_string();
            if j.is_array() {
                let first = list(j).first()?;
                let x = pipeline(first);
                o.insert("title".into(), json!(format!("Commit {}", short(&r.id))));
                o.insert("ci".into(), json!(github::ci_of_runs(&list(j).iter().map(pipeline).collect::<Vec<_>>())));
                o.insert("label".into(), json!(short(&r.id)));
                o.insert("url".into(), json!(core::item_url(&link.spec, "commit", &r.id).unwrap_or_default()));
                put(&mut o, "at", Some(x["startedAt"].clone()).filter(|v| !v.is_null()));
            } else {
                let c = commit(j);
                let sha = c["sha"].as_str().unwrap_or("");
                o.insert("title".into(), json!(firstline(c["message"].as_str().unwrap_or(""))));
                o.insert("ci".into(), json!(ci_of(sha)));
                o.insert("label".into(), json!(short(sha)));
                o.insert("url".into(), c["url"].clone());
                put(&mut o, "author", c["author"].as_str().filter(|a| !a.is_empty()).map(|a| json!(a)));
                put(&mut o, "at", Some(c["at"].clone()).filter(|v| !v.is_null() && v.as_str() != Some("")));
            }
        }
    }
    Some(Value::Object(o))
}

pub async fn file_commit(link: &Link, token: Option<&str>, path: &str) -> Res<Option<Value>> {
    let p = format!(
        "{}/repository/commits?ref_name={}&path={}&per_page=1",
        project_path(link),
        enc(&link.branch),
        enc(path)
    );
    file_call(link, token, &p, None, |r| {
        let j = json_of(r);
        Ok(list(&j).first().map(commit))
    })
    .await
}

pub async fn list_files(link: &Link, token: Option<&str>, git_ref: &str, max: usize) -> Res<(Vec<String>, bool)> {
    let mut paths: Vec<String> = vec![];
    let mut pacing = Pacing::default();
    for page in 1..=60 {
        let p = format!(
            "{}/repository/tree?recursive=true&ref={}&per_page={PAGE}&page={page}",
            project_path(link),
            enc(git_ref)
        );
        let got = file_call(link, token, &p, None, |r| Ok(json_of(r))).await;
        pacing = got.pacing;
        let j = match got.out {
            Ok(j) => j,
            Err(e) => return Res { pacing, out: Err(e) },
        };
        let entries = list(&j);
        for e in entries {
            let Some(path) = e["path"].as_str() else { continue };
            let kind = e["type"].as_str();
            if kind != Some("tree") && kind != Some("blob") {
                continue;
            }
            if paths.len() >= max {
                return Res {
                    pacing,
                    out: Ok((paths, true)),
                };
            }
            paths.push(if kind == Some("tree") { format!("{path}/") } else { path.to_string() });
        }
        if entries.len() < PAGE {
            return Res {
                pacing,
                out: Ok((paths, false)),
            };
        }
    }
    Res {
        pacing,
        out: Ok((paths, true)),
    }
}

pub async fn create_issue(link: &Link, token: &str, title: &str, body: &str, need: &str) -> Res<(i64, String, String)> {
    let post = json!({ "title": title, "description": body });
    write_call(link, token, &format!("{}/issues", project_path(link)), Some(&post), need, |r| {
        let j = json_of(r);
        (
            j["iid"].as_i64().unwrap_or(0),
            s_or(&j, &["web_url"]),
            firstline(st(&j, &["title"]).unwrap_or(title)),
        )
    })
    .await
}

/// A branch from the default branch: (name, sha, existed).
pub async fn create_branch(link: &Link, token: &str, name: &str, need: &str) -> Res<(String, String, bool)> {
    let p = project_path(link);
    let sha_of = |r: &github::Resp| s_or(&json_of(r), &["commit", "id"]);
    let query = url::form_urlencoded::Serializer::new(String::new())
        .append_pair("branch", name)
        .append_pair("ref", &link.branch)
        .finish();
    let made = write_call(link, token, &format!("{p}/repository/branches?{query}"), Some(&json!({})), need, sha_of).await;
    match made.out {
        Ok(sha) => Res {
            pacing: made.pacing,
            out: Ok((name.into(), sha, false)),
        },
        Err(e) if e.kind == "invalid" && e.message.as_deref().is_some_and(|m| m.to_lowercase().contains("already exists")) => {
            let there = write_call(link, token, &format!("{p}/repository/branches/{}", enc(name)), None, need, sha_of).await;
            Res {
                pacing: there.pacing,
                out: there.out.map(|sha| (name.into(), sha, true)),
            }
        }
        Err(e) => Res {
            pacing: made.pacing,
            out: Err(e),
        },
    }
}

/// Issues, oldest first, up to `max`.
pub async fn list_issues(
    link: &Link,
    token: Option<&str>,
    state: &str,
    label: Option<&str>,
    milestone: Option<&str>,
    max: usize,
    call: &mut (dyn FnMut() -> bool + Send),
) -> Res<(Vec<Value>, bool)> {
    let mut pacing = Pacing::default();
    let p = project_path(link);
    let mut title: Option<String> = None;
    if let Some(want) = milestone {
        if !call() {
            return problem("paced", pacing);
        }
        let q = url::form_urlencoded::Serializer::new(String::new())
            .append_pair("title", want)
            .append_pair("include_ancestors", "true")
            .finish();
        let found = file_call(link, token, &format!("{p}/milestones?{q}"), None, |r| Ok(json_of(r))).await;
        let v = match found.out {
            Ok(v) => v,
            Err(e) => {
                return Res {
                    pacing: found.pacing,
                    out: Err(e),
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
        title = m["title"].as_str().map(str::to_string);
    }
    let mut issues: Vec<Value> = vec![];
    for page in 1.. {
        if !call() {
            return problem("paced", pacing);
        }
        let query = {
            let mut qs = url::form_urlencoded::Serializer::new(String::new());
            qs.append_pair("state", if state == "open" { "opened" } else { state })
                .append_pair("order_by", "created_at")
                .append_pair("sort", "asc")
                .append_pair("per_page", &PAGE.to_string())
                .append_pair("page", &page.to_string());
            if let Some(l) = label {
                qs.append_pair("labels", l);
            }
            if let Some(t) = &title {
                qs.append_pair("milestone", t);
            }
            qs.finish()
        };
        let got = file_call(link, token, &format!("{p}/issues?{query}"), None, |r| Ok(json_of(r))).await;
        let v = match got.out {
            Ok(v) => v,
            Err(e) => {
                return Res {
                    pacing: got.pacing,
                    out: Err(e),
                };
            }
        };
        pacing = got.pacing;
        let items = list(&v);
        issues.extend(items.iter().map(host_issue));
        if issues.len() >= max {
            let more = issues.len() > max || items.len() == PAGE;
            issues.truncate(max);
            return Res {
                pacing,
                out: Ok((issues, more)),
            };
        }
        if items.len() < PAGE {
            return Res {
                pacing,
                out: Ok((issues, false)),
            };
        }
    }
    unreachable!()
}

/// An issue as tracker import reads it.
fn host_issue(i: &Value) -> Value {
    let mut o = Map::new();
    o.insert("number".into(), i["iid"].clone());
    o.insert("title".into(), json!(s_or(i, &["title"])));
    o.insert("body".into(), json!(s_or(i, &["description"])));
    o.insert("state".into(), json!(if st(i, &["state"]) == Some("closed") { "closed" } else { "open" }));
    o.insert("url".into(), i["web_url"].clone());
    let labels: Vec<Value> = list(&i["labels"])
        .iter()
        .filter_map(|l| l.as_str().map(str::to_string))
        .filter(|l| !l.is_empty())
        .map(Value::from)
        .collect();
    o.insert("labels".into(), Value::Array(labels));
    let people: Vec<Value> = list(&i["assignees"])
        .iter()
        .map(|a| s_or(a, &["username"]))
        .filter(|l| !l.is_empty())
        .map(Value::from)
        .collect();
    o.insert("assignees".into(), Value::Array(people));
    if let Some(t) = st(i, &["milestone", "title"]).filter(|t| !t.is_empty()) {
        let mut m = Map::new();
        m.insert("title".into(), json!(t));
        put(&mut m, "due", st(i, &["milestone", "due_date"]).filter(|d| !d.is_empty()).map(|d| json!(d)));
        o.insert("milestone".into(), Value::Object(m));
    }
    Value::Object(o)
}
