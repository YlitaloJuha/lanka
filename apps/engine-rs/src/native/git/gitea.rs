//! Gitea and Forgejo (REST v1, `/api/v1`): both speak GitHub's shapes for most things, so `github.rs` trims their answers
//! after `prepare` bends the few that differ (Actions status words, draft pull requests, branch commits, status states).
//! Here are their addresses, the feeds with no GitHub twin, and the writes and file reads that differ.

use super::gitcore::{Ref, enc};
use super::github::{self, Link, Pacing, Res, file_call, json_of, list, problem, repo_path, s_or, st, write_call};
use serde_json::{Value, json};

const PAGE: usize = 50;

fn forgejo(link: &Link) -> bool {
    link.spec.kind == "forgejo"
}

/// A feed's address. Forgejo lists Actions as `actions/tasks`, Gitea as `actions/runs`; neither has a repo events feed.
pub fn feed_target(link: &Link, feed: &str, arg: Option<&str>) -> String {
    let r = repo_path(link);
    let arg = |d: &str| enc(arg.unwrap_or(d));
    match feed {
        "repo" => r,
        "runs" => format!("{r}/actions/{}?limit=30", if forgejo(link) { "tasks" } else { "runs" }),
        "pulls" => format!("{r}/pulls?state=all&sort=recentupdate&limit=30"),
        "issues" => format!("{r}/issues?state=all&type=issues&limit=30"),
        "commits" => format!("{r}/commits?sha={}&limit=30&stat=false&verification=false&files=false", arg(&link.branch)),
        "events" => format!("{r}/events:none"),
        "statuses" => format!("{r}/commits/{}/status", arg(&link.branch)),
        "releases" => format!("{r}/releases?limit=10"),
        "tags" => format!("{r}/tags?limit=10"),
        "branches" => format!("{r}/branches?limit={PAGE}"),
        _ => format!("{r}/pulls/{}/commits?limit=30&stat=false&verification=false&files=false", arg("")),
    }
}

/// Gitea has no repo events feed: an empty one, and the board falls back to commits and Actions.
pub fn has_feed(feed: &str) -> bool {
    feed != "events"
}

/// "success" / "failure" / "cancelled" / "skipped" are conclusions; the rest are still going.
pub fn run(r: &Value) -> Value {
    let mut o = r.clone();
    let word = st(r, &["status"]).unwrap_or("");
    let given = st(r, &["conclusion"]).filter(|c| !c.is_empty());
    let (status, conclusion) = match (word, given) {
        ("completed", c) => ("completed", c.map(str::to_string)),
        (w @ ("success" | "failure" | "cancelled" | "skipped"), _) => ("completed", Some(w.to_string())),
        (_, Some(c)) => ("completed", Some(c.to_string())),
        _ => ("in_progress", None),
    };
    o["status"] = json!(status);
    if let Some(c) = conclusion {
        o["conclusion"] = json!(c);
    }
    if st(r, &["name"]).is_none_or(str::is_empty) {
        let file = st(r, &["path"])
            .and_then(|p| p.split('@').next())
            .and_then(|p| p.rsplit('/').next())
            .filter(|n| !n.is_empty());
        o["name"] = json!(file.unwrap_or("Actions"));
    }
    o
}

fn wip(title: &str) -> bool {
    let t = title.trim_start().to_lowercase();
    t.starts_with("wip:") || t.starts_with("[wip]") || t.starts_with("draft:") || t.starts_with("[draft]")
}

/// The answer in GitHub's shape.
pub fn prepare(feed: &str, j: &Value) -> Value {
    match feed {
        "runs" => {
            let runs: Vec<Value> = list(&j["workflow_runs"]).iter().map(run).collect();
            json!({ "workflow_runs": runs })
        }
        "pulls" => Value::Array(list(j).iter().map(pull).collect()),
        "branches" => Value::Array(
            list(j)
                .iter()
                .map(|b| json!({ "name": b["name"].clone(), "protected": b["protected"].clone(), "commit": { "sha": b["commit"]["id"].clone() } }))
                .collect(),
        ),
        "statuses" => json!({ "state": status_state(st(j, &["state"]).unwrap_or("pending")), "total_count": j["total_count"].clone() }),
        _ => j.clone(),
    }
}

pub fn pull(p: &Value) -> Value {
    let mut o = p.clone();
    if o.get("draft").is_none_or(Value::is_null) {
        o["draft"] = json!(wip(st(p, &["title"]).unwrap_or("")));
    }
    o
}

fn status_state(s: &str) -> &'static str {
    match s {
        "success" => "success",
        "failure" | "error" | "warning" => "failure",
        _ => "pending",
    }
}

/// A chip lookup's address; Forgejo can't read one run.
pub fn look_path(link: &Link, r: &Ref, on: &dyn Fn(&str) -> bool) -> Option<String> {
    let base = repo_path(link);
    match r.kind.as_str() {
        "pull" => Some(format!("{base}/pulls/{}", enc(&r.id))),
        "issue" => Some(format!("{base}/issues/{}", enc(&r.id))),
        "run" => (on("runs") && !forgejo(link)).then(|| format!("{base}/actions/runs/{}", enc(&r.id))),
        "release" => on("releases").then(|| format!("{base}/releases/tags/{}", enc(&r.id))),
        _ => {
            if on("commits") {
                Some(format!("{base}/commits/{}?stat=false&verification=false&files=false", enc(&r.id)))
            } else {
                (on("runs") && !forgejo(link) && r.id.len() == 40).then(|| format!("{base}/actions/runs?head_sha={}&limit=10", enc(&r.id)))
            }
        }
    }
}

pub async fn file_commit(link: &Link, token: Option<&str>, path: &str) -> Res<Option<Value>> {
    let p = format!(
        "{}/commits?sha={}&path={}&limit=1&stat=false&verification=false&files=false",
        repo_path(link),
        enc(&link.branch),
        enc(path)
    );
    file_call(link, token, &p, None, |r| {
        let j = json_of(r);
        Ok(list(&j).first().map(github::commit))
    })
    .await
}

pub async fn list_files(link: &Link, token: Option<&str>, git_ref: &str, max: usize) -> Res<(Vec<String>, bool)> {
    let mut paths: Vec<String> = vec![];
    let mut pacing = Pacing::default();
    for page in 1..=40 {
        let p = format!("{}/git/trees/{}?recursive=true&per_page=1000&page={page}", repo_path(link), enc(git_ref));
        let got = file_call(link, token, &p, None, |r| Ok(json_of(r))).await;
        pacing = got.pacing;
        let j = match got.out {
            Ok(j) => j,
            Err(e) => return Res { pacing, out: Err(e) },
        };
        let entries = list(&j["tree"]);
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
        if entries.is_empty() || !j["truncated"].as_bool().unwrap_or(false) {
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

/// A branch from the default branch: (name, sha, existed).
pub async fn create_branch(link: &Link, token: &str, name: &str, need: &str) -> Res<(String, String, bool)> {
    let base = repo_path(link);
    let post = json!({ "new_branch_name": name, "old_branch_name": link.branch });
    let sha_of = |r: &github::Resp| s_or(&json_of(r), &["commit", "id"]);
    let made = write_call(link, token, &format!("{base}/branches"), Some(&post), need, sha_of).await;
    match made.out {
        Ok(sha) => Res {
            pacing: made.pacing,
            out: Ok((name.into(), sha, false)),
        },
        Err(p) if p.kind == "invalid" && p.message.as_deref().is_some_and(|m| m.to_lowercase().contains("already exists")) => {
            let there = write_call(
                link,
                token,
                &format!("{base}/branches/{}", name.split('/').map(enc).collect::<Vec<_>>().join("/")),
                None,
                need,
                sha_of,
            )
            .await;
            Res {
                pacing: there.pacing,
                out: there.out.map(|sha| (name.into(), sha, true)),
            }
        }
        Err(p) => Res {
            pacing: made.pacing,
            out: Err(p),
        },
    }
}

/// Issues, oldest first, up to `max`. The API pages newest first, so every page is read, then the oldest kept.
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
    let mut ms: Option<String> = None;
    if let Some(want) = milestone {
        if !call() {
            return problem("paced", pacing);
        }
        let found = file_call(link, token, &format!("{}/milestones?state=all&limit={PAGE}", repo_path(link)), None, |r| {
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
        ms = Some(m["id"].to_string());
    }
    let mut all: Vec<Value> = vec![];
    for page in 1..=200 {
        if !call() {
            return problem("paced", pacing);
        }
        let query = {
            let mut qs = url::form_urlencoded::Serializer::new(String::new());
            qs.append_pair("state", state)
                .append_pair("type", "issues")
                .append_pair("limit", &PAGE.to_string())
                .append_pair("page", &page.to_string());
            if let Some(l) = label {
                qs.append_pair("labels", l);
            }
            if let Some(m) = &ms {
                qs.append_pair("milestones", m);
            }
            qs.finish()
        };
        let got = file_call(link, token, &format!("{}/issues?{query}", repo_path(link)), None, |r| Ok(json_of(r))).await;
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
        all.extend(items.iter().filter(|i| i.get("pull_request").is_none_or(Value::is_null)).cloned());
        if items.len() < PAGE {
            break;
        }
    }
    all.sort_by_key(|i| i["number"].as_i64().unwrap_or(0));
    let more = all.len() > max;
    all.truncate(max);
    Res {
        pacing,
        out: Ok((all.iter().map(github::host_issue).collect(), more)),
    }
}
