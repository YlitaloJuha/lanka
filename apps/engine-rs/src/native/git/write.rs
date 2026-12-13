//! Write-back (G6): issues and branches with the link's own write token (never the read token or a host's), and what a
//! tracked item offers for them (`repo-board.ts`'s write half, `git/git-write.ts`).

use super::board::*;
use super::gitcore::{self as core};
use super::github::{self, Problem};
use super::now_ms;
use crate::native::Engine;
use crate::native::canvas::format::{self, FolderDoc};
use crate::native::tracking::track;
use serde_json::{Value, json};

pub struct WriteError(pub String, pub u16);

impl From<RepoError> for WriteError {
    fn from(e: RepoError) -> WriteError {
        WriteError(e.0, e.1)
    }
}

impl Engine {
    fn git_write_token(&self, row: &Row) -> Option<String> {
        self.git_sealer().open(row.write_secret.as_deref()?)
    }

    /// The project has a write token Lanka can open, on a host it can write to.
    pub fn git_can_write(&self, project_id: &str) -> bool {
        self.git_row(project_id)
            .is_some_and(|r| self.git_has_provider(&r.provider) && self.git_write_token(&r).is_some())
    }

    /// Checks a write token reaches the repo (one call), then keeps it sealed beside the read token.
    pub async fn git_set_write_token(&self, project_id: &str, token: &str, by: &str) -> Result<(), RepoError> {
        let Some(mut row) = self.git_row(project_id) else {
            return Err(RepoError("No repository linked".into(), 404));
        };
        let host = self.git_words_of(&row)["host"].as_str().unwrap_or("").to_string();
        if !self.git_has_provider(&row.provider) {
            return Err(RepoError::new(format!("This Lanka version can't write to {host} yet.")));
        }
        if let Some(why) = github::check_token(&row.provider, token) {
            return Err(RepoError::new(why));
        }
        let link = self.git_link_of(&row);
        let reply = {
            let _g = self.git.gate.lock().await;
            github::fetch(&link, Some(token), &github::Ask { feed: "repo", arg: None }, None).await
        };
        match reply.answer {
            github::Answer::Auth => {
                return Err(RepoError::new(format!(
                    "{host} refused this token. Check that you copied all of it and that it has not expired."
                )));
            }
            github::Answer::Gone | github::Answer::Off(_) => {
                return Err(RepoError::new(format!(
                    "{host} can't find {} with this token. Check that its repository access includes it.",
                    self.git_path_of(&row)
                )));
            }
            github::Answer::Limited(_) => return Err(RepoError(format!("{host} is rate-limiting this server. Try again later."), 429)),
            github::Answer::Error(m) => return Err(RepoError(m, 502)),
            _ => {}
        }
        row.write_expires_at = reply.pacing.token_expires.clone();
        self.git_set(
            &row.id,
            &[
                ("write_secret", tv(&self.git_sealer().seal(token))),
                ("write_by", tv(by)),
                ("write_at", tv(&super::iso_ms(now_ms()))),
                ("write_expires_at", ov(reply.pacing.token_expires.as_deref())),
                ("write_missing", tv("[]")),
            ],
        );
        Ok(())
    }

    pub fn git_clear_write_token(&self, project_id: &str) -> bool {
        let Some(row) = self.git_row(project_id).filter(|r| r.write_secret.is_some()) else {
            return false;
        };
        use rusqlite::types::Value as Sql;
        self.git_set(
            &row.id,
            &[
                ("write_secret", Sql::Null),
                ("write_by", Sql::Null),
                ("write_at", Sql::Null),
                ("write_expires_at", Sql::Null),
                ("write_missing", tv("[]")),
            ],
        );
        true
    }

    /// One write to the host: within the project's write budget; the answer's problems as errors in the host's words.
    async fn git_write<T>(&self, project_id: &str, what: &str, call: impl AsyncFnOnce(&github::Link, &str) -> github::Res<T>) -> Result<(T, Row), RepoError> {
        let row = self
            .git_row(project_id)
            .ok_or_else(|| RepoError("The project has no linked repository.".into(), 404))?;
        let host = self.git_words_of(&row)["host"].as_str().unwrap_or("").to_string();
        let token = self.git_write_token(&row);
        let Some(token) = token.filter(|_| self.git_has_provider(&row.provider)) else {
            return Err(RepoError(
                if row.write_secret.is_some() {
                    "Lanka can't read the write token any more. A project owner can paste it again.".into()
                } else {
                    format!("The project has no write token for {host}.")
                },
                409,
            ));
        };
        let now = now_ms();
        let full = self.git_live(&row.id, |s| {
            s.writes.retain(|at| now - at < WRITES_WINDOW);
            if s.writes.len() >= WRITES_MAX {
                return true;
            }
            s.writes.push(now);
            false
        });
        if full {
            return Err(RepoError(
                format!("Lanka made {WRITES_MAX} issues and branches here in the last few minutes. Try again later."),
                429,
            ));
        }
        let link = self.git_link_of(&row);
        let res = {
            let _g = self.git.gate.lock().await;
            call(&link, &token).await
        };
        if let Some(t) = &res.pacing.token_expires
            && Some(t) != row.write_expires_at.as_ref()
        {
            self.git_set(&row.id, &[("write_expires_at", tv(t))]);
        }
        let need = github::need_for(&link, what);
        let mut missing = strings_of(&row.write_missing);
        match res.out {
            Ok(v) => {
                if let Some(i) = missing.iter().position(|m| m == need) {
                    missing.remove(i);
                    self.git_set(&row.id, &[("write_missing", tv(&json!(missing).to_string()))]);
                }
                Ok((v, row))
            }
            Err(Problem { kind, missing: lacks, message }) => {
                let doing = if what == "issue" { "open issues" } else { "make branches" };
                let path = self.git_path_of(&row);
                Err(match kind {
                    "auth" => RepoError(
                        format!("{host} refused the write token: it expired or was revoked. A project owner can paste a new one on the Git page."),
                        409,
                    ),
                    "off" => {
                        let lacks = lacks.unwrap_or_else(|| need.to_string());
                        if !missing.contains(&lacks) {
                            missing.push(lacks.clone());
                            self.git_set(&row.id, &[("write_missing", tv(&json!(missing).to_string()))]);
                        }
                        RepoError(
                            format!("The write token can't {doing}: it needs {lacks}. A project owner can make a new one."),
                            409,
                        )
                    }
                    "missing" => RepoError(format!("{host} can't find {path} with the write token. Check its repository access."), 409),
                    "disabled" => RepoError(format!("Issues are turned off for {path} on {host}."), 409),
                    "invalid" => RepoError(
                        format!(
                            "{host} refused it{}.",
                            message.filter(|m| !m.is_empty()).map(|m| format!(": {m}")).unwrap_or_default()
                        ),
                        400,
                    ),
                    _ => RepoError(format!("{host} didn't answer. Try again in a minute."), 502),
                })
            }
        }
    }

    /// Opens an issue with the write token. The board knows it at once (a kept lookup) and reads issues again soon.
    pub async fn git_create_issue(&self, project_id: &str, title: &str, body: &str) -> Result<(i64, String, String), RepoError> {
        let (value, row) = self
            .git_write(project_id, "issue", async |link, token| github::create_issue(link, token, title, body).await)
            .await?;
        let now = now_ms();
        let r = json!({ "key": format!("issue:{}", value.0), "kind": "issue", "title": value.2, "state": "open", "label": format!("#{}", value.0), "url": value.1, "at": super::iso_ms(now) });
        let key = format!("ref:issue:{}", value.0);
        self.git_store(&row.id, &key, &key, None, &json!({ "ref": r, "until": now + 2 * M }));
        self.git_soon(&row, "issues");
        Ok(value)
    }

    /// Makes a branch at the default branch's newest commit with the write token.
    pub async fn git_create_branch(&self, project_id: &str, name: &str) -> Result<(String, String, bool, Option<String>), RepoError> {
        let clean = core::clean_branch_name(name)
            .ok_or_else(|| RepoError::new("That isn't a branch name Git accepts: letters, digits, dots, dashes, underscores and slashes."))?;
        let ((n, sha, existed), row) = self
            .git_write(project_id, "branch", async |link, token| github::create_branch(link, token, &clean).await)
            .await?;
        self.git_soon(&row, "branches");
        let url = core::branch_url(&self.git_spec_of(&row), &n);
        Ok((n, sha, existed, url))
    }

    fn git_soon(&self, row: &Row, feed: &str) {
        let now = now_ms();
        self.git_live(&row.id, |s| {
            s.next.insert(feed.to_string(), 0);
            s.watched_until = s.watched_until.max(now + WATCH_MS);
        });
    }

    // --- What an item offers (GitWriteService) ---

    /// The canvas's current doc: live when open, else from its folder.
    pub fn git_canvas_doc(&self, id: &str) -> Option<FolderDoc> {
        if let Some(d) = self.docs.get(&format!("canvas:{id}")) {
            let live = d.lock().expect("doc");
            return Some(crate::native::canvas::doc::folder_doc_from_ydoc(&live.doc, &format::iso_now_s()));
        }
        let folder = self.canvas_folder(id)?;
        self.folders.lock().expect("folders").read(&folder).ok()
    }

    /// The item: its label, its note's title and words, its facts and links. A shape need not be tracked yet.
    pub fn git_target(&self, canvas_id: &str, node_id: &str, shape_key: &str) -> Result<Target, WriteError> {
        let nf = || WriteError("No such note".into(), 404);
        let doc = self.git_canvas_doc(canvas_id).ok_or_else(nf)?;
        let block = format::blocks(&doc.manifest)
            .into_iter()
            .find(|b| b["id"].as_str() == Some(node_id))
            .ok_or_else(nf)?;
        let body = doc.bodies.get(node_id).cloned().unwrap_or_default();
        let title = block.get("text").and_then(|t| t.get("title")).and_then(Value::as_str).unwrap_or("");
        let note = crate::native::canvas::history::display_title(title, &body);
        let note = if note.is_empty() { "Untitled".to_string() } else { note };
        let canvas_title = doc.manifest.get("title").and_then(Value::as_str).unwrap_or("").to_string();
        let shape = parse_shape_key(shape_key);
        if !shape_key.is_empty() && shape.is_none() {
            return Err(WriteError("A shape is `<diagram>:<id>`, as read_canvas lists it".into(), 400));
        }
        let item = track::items_of(&doc).into_iter().find(|i| i.node_id == node_id && i.key == shape_key);
        let state = item.as_ref().and_then(|i| i.state.clone());
        let links = item.as_ref().map(|i| i.links.clone()).unwrap_or_default();
        let t = |label: String, excerpt: String| Target {
            canvas_id: canvas_id.into(),
            canvas_title: canvas_title.clone(),
            node_id: node_id.into(),
            key: shape_key.into(),
            shape: shape.clone(),
            label,
            note: note.clone(),
            excerpt,
            state: state.clone(),
            links: links.clone(),
        };
        let Some(shape) = shape.clone() else {
            let stripped = strip_heading(&body);
            let first = format::split_pages(&stripped).into_iter().next().unwrap_or_default();
            return Ok(t(note.clone(), quotable_text(&first)));
        };
        let label = match item.as_ref().map(|i| i.label.clone()) {
            Some(l) => l,
            None => shape_label(&body, &shape).ok_or_else(|| WriteError(format!("No shape {shape_key} in this note"), 404))?,
        };
        Ok(t(label, String::new()))
    }
}

/// An item as write-back sees it.
#[derive(Clone)]
pub struct Target {
    pub canvas_id: String,
    pub canvas_title: String,
    pub node_id: String,
    pub key: String,
    pub shape: Option<(usize, String)>,
    pub label: String,
    pub note: String,
    pub excerpt: String,
    pub state: Option<String>,
    pub links: Vec<String>,
}

/// `parseShapeKey`: `<diagram>:<id>`.
pub fn parse_shape_key(key: &str) -> Option<(usize, String)> {
    if key.is_empty() {
        return None;
    }
    let (d, s) = key.split_once(':')?;
    Some((
        d.parse::<usize>().ok().filter(|n| *n > 0 && d.bytes().all(|b| b.is_ascii_digit()))?,
        s.to_string(),
    ))
    .filter(|(_, s)| !s.is_empty())
}

/// The note's text without a first heading line (`body.replace(/^\s*#{1,6}\s+.*(\n|$)/, '')`).
fn strip_heading(body: &str) -> String {
    let t = body.trim_start_matches(|c: char| c.is_whitespace());
    let hashes = t.chars().take_while(|c| *c == '#').count();
    if (1..=6).contains(&hashes) && t[hashes..].starts_with(char::is_whitespace) {
        let rest = &t[hashes..];
        // `\s+.*`: whitespace (even a newline) then the rest of the line
        let after_ws = rest.trim_start_matches(char::is_whitespace);
        return match after_ws.find('\n') {
            Some(i) => after_ws[i + 1..].to_string(),
            None => String::new(),
        };
    }
    body.to_string()
}

use crate::native::comments::quote::quotable_text;

fn shape_label(body: &str, shape: &(usize, String)) -> Option<String> {
    use crate::native::canvas::{diagram, track_lines};
    let mut k = 0;
    for page in format::split_pages(body) {
        let lines: Vec<&str> = page.split('\n').collect();
        for (mermaid, start, end) in track_lines::diagram_blocks(&lines) {
            k += 1;
            if k != shape.0 || !mermaid {
                continue;
            }
            let block = lines[(start + 1).min(end).min(lines.len())..end.min(lines.len())].join("\n");
            let shapes = diagram::shapes(&track_lines::code_of(&block))?;
            let (id, label) = shapes.into_iter().find(|(id, _)| *id == shape.1)?;
            return Some(if label.is_empty() { id } else { label });
        }
    }
    None
}
