//! The Git board and write-back over `/api/v1` (`agents/agent.ts`: `repoBoard`, `repoProjects`, `createIssue`, `startBranch`,
//! `importTracker`) and the remote matching of `git/git-remote.ts`.

use super::{ApiErr, Caller, R};
use crate::native::Engine;
use crate::native::git::gitcore::branch_note_mark;
use crate::native::git::item::ByAgent;
use crate::native::git::write::WriteError;
use regex::Regex;
use rusqlite::params;
use serde_json::{Value, json};
use std::sync::LazyLock;

fn clean(path: &str) -> String {
    static GIT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\.git$").expect("a pattern"));
    let p = path.trim_matches('/');
    GIT.replace(p, "").trim_end_matches('/').to_string()
}

fn alias(host: &str) -> String {
    match host {
        "ssh.github.com" => "github.com".into(),
        "altssh.gitlab.com" => "gitlab.com".into(),
        h => h.into(),
    }
}

fn decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            match s.get(i + 1..i + 3).and_then(|h| u8::from_str_radix(h, 16).ok()) {
                Some(v) => {
                    out.push(v);
                    i += 3;
                    continue;
                }
                None => return s.to_string(),
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8(out).unwrap_or_else(|_| s.to_string())
}

/// `parseRemote`: `(host, path)` of a remote URL, as `git remote get-url origin` prints it.
pub fn parse_remote(remote: &str) -> Option<(String, String)> {
    static SCHEME: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^[a-z][a-z0-9+.-]*://").expect("a pattern"));
    static SCP: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^(?:[^@/]+@)?([^:/]+):(.+)$").expect("a pattern"));
    let r = crate::native::text::js_trim(remote);
    if r.is_empty() || r.chars().any(char::is_whitespace) {
        return None;
    }
    let (host, path) = if SCHEME.is_match(r) {
        let u = url::Url::parse(r).ok()?;
        if !["https", "http", "ssh", "git", "git+ssh", "ssh+git"].contains(&u.scheme()) {
            return None;
        }
        (u.host_str()?.to_string(), decode(u.path()))
    } else {
        let m = SCP.captures(r)?;
        (m[1].to_string(), m[2].to_string())
    };
    let host = alias(host.to_lowercase().trim_start_matches('[').trim_end_matches(']'));
    let path = clean(&path);
    (!host.is_empty() && !path.is_empty() && !path.split('/').any(|s| s == ".." || s == ".")).then_some((host, path))
}

/// `remoteMatches`: does this remote name the linked repo?
pub fn remote_matches(remote: &str, web_base: &str, path: &str, remote_url: Option<&str>) -> bool {
    let Some(r) = parse_remote(remote) else { return false };
    let same = |h: &str, p: &str| h == r.0 && p.to_lowercase() == r.1.to_lowercase();
    if let Some(own) = remote_url.filter(|u| !u.is_empty()).and_then(parse_remote)
        && same(&own.0, &own.1)
    {
        return true;
    }
    let Ok(base) = url::Url::parse(web_base) else { return false };
    let host = alias(&base.host_str().unwrap_or("").to_lowercase());
    let sub = clean(base.path());
    same(&host, path) || (!sub.is_empty() && same(&host, &format!("{sub}/{path}")))
}

fn write_err(WriteError(m, s): WriteError) -> ApiErr {
    ApiErr::new(s, m)
}

fn block<T>(f: impl std::future::Future<Output = T>) -> T {
    tokio::runtime::Handle::current().block_on(f)
}

impl Engine {
    fn agent_by(&self, c: &Caller, canvas: &str, on_host: bool) -> R<ByAgent> {
        let who = self.agent_who(c);
        Ok(ByAgent {
            who: (who.user_id, who.name),
            read_only: c.agent.as_ref().is_some_and(|a| a.read_only),
            editor: self.agent_role(c, canvas)? == "editor",
            on_host,
        })
    }

    /// `repoBoard`: a project's Git board as its members see it; `since` keeps what happened after it.
    pub fn agent_repo_board(&self, project: &str, since: Option<&str>) -> R<Value> {
        if !self.all_projects().iter().any(|p| p.id == project) {
            return Err(ApiErr::not_found(format!("Project {project} not found")));
        }
        if self.git_row(project).is_none() {
            return Err(ApiErr::not_found("This project has no linked repository"));
        }
        let mut board = self.git_board(project, false, false);
        let Some(since) = since.filter(|s| !s.is_empty()) else { return Ok(board) };
        let Some(ms) = crate::native::canvas::format::js_date_ms(since) else {
            return Err(ApiErr::bad("since is an ISO date or time"));
        };
        let since = crate::native::db::iso(std::time::UNIX_EPOCH + std::time::Duration::from_millis(ms.max(0) as u64));
        let mut more = false;
        for (key, field) in [("commits", "at"), ("pulls", "updatedAt"), ("runs", "updatedAt"), ("releases", "at")] {
            let list = board[key].as_array().cloned().unwrap_or_default();
            let times: Vec<&str> = list.iter().filter_map(|x| x[field].as_str()).collect();
            if !times.is_empty() && times.iter().all(|t| *t > since.as_str()) {
                more = true;
            }
            board[key] = Value::Array(list.iter().filter(|x| x[field].as_str().unwrap_or("") > since.as_str()).cloned().collect());
        }
        board["since"] = json!(since);
        if more {
            board["more"] = json!(true);
        }
        Ok(board)
    }

    /// `repoProjects`: the projects a coding session's repo belongs to, and the notes its branch names.
    pub fn agent_repo_projects(&self, base: &str, remote: &str, branch: Option<&str>) -> Value {
        let mine = self.all_projects();
        let mut projects = vec![];
        for row in self.git_rows() {
            let Some(p) = mine.iter().find(|p| p.id == row.project_id) else { continue };
            let Some((spec, name, words)) = self.git_link_spec(&row.project_id) else {
                continue;
            };
            let remote_url: Option<String> = self
                .db
                .lock()
                .expect("db")
                .query_row("SELECT remote_url FROM project_repo WHERE project_id = ?1", params![row.project_id], |r| {
                    r.get(0)
                })
                .ok()
                .flatten();
            if remote_matches(remote, &spec.web_base, &spec.path, remote_url.as_deref()) {
                projects.push(json!({ "id": p.id, "name": p.name, "repo": spec.path, "host": name, "request": words["request"], "autoDone": p.auto_done }));
            }
        }
        let mark = branch.and_then(branch_note_mark);
        let Some(mark) = mark.filter(|_| !projects.is_empty()) else {
            return json!({ "projects": projects, "notes": [] });
        };
        let ids: Vec<String> = projects.iter().filter_map(|p| p["id"].as_str().map(str::to_string)).collect();
        let mut notes = vec![];
        if mark.len() >= 4 && mark.chars().all(|ch| ch.is_ascii_hexdigit() || ch == '-') {
            let rows: Vec<(String, String, String, String)> = {
                let db = self.db.lock().expect("db");
                let mut st = db
                    .prepare(
                        "SELECT n.canvas_id, n.node_id, f.title, c.title FROM search_node n JOIN search_fts f ON f.rowid = n.row JOIN search_canvas c ON c.canvas_id = n.canvas_id WHERE n.node_id LIKE ?1 LIMIT 50",
                    )
                    .expect("a query");
                st.query_map(params![format!("{mark}%")], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
                    .map(|it| it.flatten().collect())
                    .unwrap_or_default()
            };
            for (canvas, node, title, canvas_title) in rows {
                let project = self.placement(&canvas);
                if !ids.contains(&project) || self.canvas_folder(&canvas).is_none() {
                    continue;
                }
                notes.push(json!({
                    "projectId": project,
                    "canvasId": canvas,
                    "canvasTitle": canvas_title,
                    "nodeId": node,
                    "title": title,
                    "url": format!("{base}/c/{}?node={}", crate::native::git::gitcore::enc(&canvas), crate::native::git::gitcore::enc(&node)),
                }));
                if notes.len() == 10 {
                    break;
                }
            }
        }
        json!({ "projects": projects, "notes": notes })
    }

    /// `createIssue`: an issue for an item, its address written into the item; the text to use without a write token.
    #[allow(clippy::too_many_arguments)]
    pub fn agent_create_issue(&self, c: &Caller, base: &str, canvas: &str, node: &str, shape: &str, title: Option<&str>, body: Option<&str>) -> R<Value> {
        c.may_change()?;
        self.agent_role(c, canvas)?;
        let by = self.agent_by(c, canvas, true)?;
        block(self.git_item_issue(canvas, node, shape, title, body, base, Some(&by))).map_err(write_err)
    }

    /// `startBranch`: a branch for an item, made on the host when the project has a write token (and `on_host` isn't false).
    #[allow(clippy::too_many_arguments)]
    pub fn agent_start_branch(&self, c: &Caller, base: &str, canvas: &str, node: &str, shape: &str, name: Option<&str>, on_host: bool) -> R<Value> {
        c.may_change()?;
        self.agent_role(c, canvas)?;
        let by = self.agent_by(c, canvas, on_host)?;
        block(self.git_item_branch(canvas, node, shape, name, base, Some(&by))).map_err(write_err)
    }

    /// `importTracker`: issues from a CSV or the project's GitHub repository as tracked notes; a preview unless `dryRun` is false.
    pub fn agent_import_tracker_v1(&self, c: &Caller, project: &str, body: &Value) -> R<Value> {
        block(self.agent_import_tracker(project, body, |dry| if dry { Ok(()) } else { c.may_change().map_err(|e| (e.0, e.1)) }))
            .map_err(|(s, m)| ApiErr::new(s, m))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_remote_is_read_in_every_form_git_prints() {
        for r in [
            "https://github.com/ann/demo.git",
            "https://github.com/ann/demo",
            "https://ann:secret@github.com/ann/demo/",
            "git@github.com:ann/demo.git",
            "ssh://git@github.com/ann/demo.git",
            "ssh://git@ssh.github.com:443/ann/demo.git",
            "git://github.com/ann/demo",
        ] {
            assert_eq!(parse_remote(r), Some(("github.com".to_string(), "ann/demo".to_string())), "{r}");
        }
        for r in ["", "not a url", "file:///tmp/demo", "/tmp/demo", "https://github.com/", "git@github.com:../x"] {
            assert_eq!(parse_remote(r), None, "{r}");
        }
    }

    #[test]
    fn a_remote_matches_the_linked_repo_by_host_and_path_without_case_users_or_ports() {
        let gh = |r: &str| remote_matches(r, "https://github.com", "ann/demo", None);
        assert!(gh("git@github.com:Ann/Demo.git"));
        assert!(!gh("https://www.github.com/ann/demo"));
        assert!(!gh("git@github.com:ann/other.git"));
        assert!(!gh("git@gitlab.com:ann/demo.git"));
        // A subpath install: HTTPS keeps the subpath, SSH usually doesn't
        let fj = |r: &str| remote_matches(r, "https://example.lan/git", "team/app", None);
        assert!(fj("https://example.lan/git/team/app.git"));
        assert!(fj("ssh://git@example.lan:2222/team/app.git"));
        assert!(!fj("https://example.lan/team/other.git"));
        // GitLab nests groups
        let gl = |r: &str| remote_matches(r, "https://gitlab.example.lan", "group/sub/project", None);
        assert!(gl("git@gitlab.example.lan:group/sub/project.git"));
        assert!(!gl("git@gitlab.example.lan:group/project.git"));
        // Plain Git: the URL Lanka fetches from
        assert!(remote_matches(
            "git@git.example.lan:srv/git/app.git",
            "https://git.example.lan",
            "app",
            Some("ssh://git@git.example.lan/srv/git/app.git")
        ));
    }
}
