//! What an item offers for write-back and the writes (`git/git-write.ts`): an issue's title and body, a branch name and git
//! line, the issue made and its address written into the item (a line in its note, or its shape's `%% lanka` line).

use super::board::RepoError;
use super::code::CodeItem;
use super::gitcore::{self as core, Spec};
use super::write::{Target, WriteError};
use crate::native::Engine;
use crate::native::canvas::doc;
use crate::native::canvas::format::{self, FolderDoc};
use crate::native::canvas::history::{self, Version};
use crate::native::tracking::api_track::Patch;
use regex::Regex;
use serde_json::{Value, json};
use std::sync::OnceLock;

struct Texts {
    spec: Spec,
    title: String,
    body: String,
    name: String,
    new_url: Option<String>,
}

/// core `appendText`: `add` after `text` on a new line; a paragraph after a list or quote gets a blank line.
pub(crate) fn append_text(text: &str, add: &str) -> String {
    if text.is_empty() {
        return add.to_string();
    }
    static LIST: OnceLock<Regex> = OnceLock::new();
    static QUOTE: OnceLock<Regex> = OnceLock::new();
    static LAZY_NOT: OnceLock<Regex> = OnceLock::new();
    let list = LIST.get_or_init(|| Regex::new(r"^\s*([-*+]|\d+[.)])\s").expect("a pattern"));
    let quote = QUOTE.get_or_init(|| Regex::new(r"^\s{0,3}>").expect("a pattern"));
    let lazy_not = LAZY_NOT.get_or_init(|| Regex::new(r"^\s{0,3}(#{1,6}\s|>|\||```|~~~|<|\s)").expect("a pattern"));
    let base = if text.ends_with('\n') { text.to_string() } else { format!("{text}\n") };
    let last = base[..base.len() - 1].rsplit('\n').next().unwrap_or("");
    let first = add.split('\n').next().unwrap_or("");
    let lazy = !first.trim().is_empty() && !list.is_match(first) && !lazy_not.is_match(first);
    if (list.is_match(last) || quote.is_match(last)) && lazy {
        format!("{base}\n{add}")
    } else {
        format!("{base}{add}")
    }
}

/// An agent's write-back: its writer's name, whether its token only reads, and whether the branch is made on the host.
pub struct ByAgent {
    pub who: (String, String),
    pub read_only: bool,
    pub editor: bool,
    pub on_host: bool,
}

impl Engine {
    /// The canvas's project, when its board may be used: the canvas exists and the project links a repository.
    fn git_item_project(&self, canvas_id: &str) -> Result<String, WriteError> {
        let project_id = self.placement(canvas_id);
        if self.git_row(&project_id).is_none() {
            return Err(WriteError("This project has no linked repository".into(), 404));
        }
        Ok(project_id)
    }

    fn git_why_not(&self, project_id: &str) -> Option<String> {
        (!self.git_can_write(project_id)).then(|| "The project has no write token.".to_string())
    }

    fn git_texts(&self, project_id: &str, t: &Target, base: &str) -> Texts {
        let (spec, _, _) = self.git_link_spec(project_id).expect("a link");
        let note_url = format!("{base}/c/{}?node={}", core::enc(&t.canvas_id), core::enc(&t.node_id));
        let (title, body) = core::issue_draft(&t.label, &t.note, &t.canvas_title, &t.excerpt, &note_url, t.shape.is_some());
        let new_url = core::new_issue_url(&spec, &title, &body);
        Texts {
            spec,
            title,
            body,
            name: core::item_branch_name(&t.label, &t.node_id),
            new_url,
        }
    }

    /// What to offer for an item: an issue's title and body, a branch name and git line, and whether Lanka can write them.
    pub fn git_draft(&self, canvas_id: &str, node_id: &str, shape: &str, base: &str) -> Result<Value, WriteError> {
        let project_id = self.git_item_project(canvas_id)?;
        let t = self.git_target(canvas_id, node_id, shape)?;
        let x = self.git_texts(&project_id, &t, base);
        let why = self.git_why_not(&project_id);
        let summary = self.git_summary(&project_id).unwrap_or(Value::Null);
        let (_, host_name, words) = self.git_link_spec(&project_id).expect("a link");
        let row = self.git_row(&project_id).expect("a link");
        let host = self.git_host_info(&row);
        let item = CodeItem {
            canvas_id: t.canvas_id.clone(),
            node_id: t.node_id.clone(),
            key: t.key.clone(),
            label: t.label.clone(),
            state: t.state.clone(),
            links: t.links.clone(),
            files: vec![],
        };
        let issues = self
            .git_code_for_items(&project_id, std::slice::from_ref(&item))
            .remove(&format!("{canvas_id}/{node_id}/{shape}"))
            .and_then(|c| c.get("issues").cloned())
            .unwrap_or(json!([]));
        let mut issue = json!({ "title": x.title, "body": x.body });
        if let Some(u) = &x.new_url {
            issue["newUrl"] = json!(u);
        }
        let mut out = json!({
            "repo": x.spec.path,
            "host": { "kind": host["kind"], "name": if host_name.is_empty() { host["name"].clone() } else { json!(host_name) }, "webBase": host["webBase"] },
            "words": words,
            "label": t.label,
            "canWrite": why.is_none(),
            "issue": issue,
            "branch": { "name": x.name, "from": summary["branch"], "command": core::switch_line(&x.name, false) },
            "issues": issues,
            "mayImplement": true,
        });
        if let Some(w) = why.filter(|_| self.git_can_write(&project_id)) {
            out["why"] = json!(w);
        }
        Ok(out)
    }

    fn git_free(&self, canvas_id: &str, node_id: &str, mine: bool) -> Result<(), WriteError> {
        let me = if mine {
            self.person.lock().expect("person").info.id.clone()
        } else {
            String::new()
        };
        let held = self
            .locks
            .lock()
            .expect("locks")
            .list(canvas_id)
            .into_iter()
            .find(|l| l["node"] == node_id && l["userId"] != me.as_str());
        match held {
            Some(h) => Err(WriteError(
                format!("{} is editing this note; try again when they're done", h["name"].as_str().unwrap_or("")),
                409,
            )),
            None => Ok(()),
        }
    }

    fn git_agent_may(&self, a: &ByAgent) -> Result<(), WriteError> {
        if a.read_only {
            return Err(WriteError("This token can read and comment, not write.".into(), 403));
        }
        if !a.editor {
            return Err(WriteError("Only people who edit this canvas open issues and branches from it.".into(), 403));
        }
        Ok(())
    }

    /// Opens an issue for an item and writes its address into the item (`createIssue`: a person in the browser, or an agent).
    #[allow(clippy::too_many_arguments)]
    pub async fn git_item_issue(
        &self,
        canvas_id: &str,
        node_id: &str,
        shape: &str,
        title: Option<&str>,
        body: Option<&str>,
        base: &str,
        agent: Option<&ByAgent>,
    ) -> Result<Value, WriteError> {
        let project_id = self.git_item_project(canvas_id)?;
        let t = self.git_target(canvas_id, node_id, shape)?;
        let x = self.git_texts(&project_id, &t, base);
        let title = crate::native::text::slice16(
            crate::native::text::js_trim(&title.unwrap_or(&x.title).split_whitespace().collect::<Vec<_>>().join(" ")),
            core::WRITE_TITLE,
        );
        let body = crate::native::text::slice16(body.unwrap_or(&x.body), core::WRITE_BODY);
        if title.is_empty() {
            return Err(WriteError("An issue needs a title".into(), 400));
        }
        if agent.is_some() && !self.git_can_write(&project_id) {
            let new_url = core::new_issue_url(&x.spec, &title, &body);
            let mut issue = json!({ "title": title, "body": body });
            if let Some(u) = new_url {
                issue["newUrl"] = json!(u);
            }
            return Ok(
                json!({ "created": false, "why": "The project has no write token: open the issue by hand, then add its link to the item.", "issue": issue }),
            );
        }
        if let Some(why) = self.git_why_not(&project_id) {
            return Err(WriteError(why, 409));
        }
        if let Some(a) = agent {
            self.git_agent_may(a)?;
        }
        self.git_free(canvas_id, node_id, agent.is_none())?;
        let (number, url, _) = self.git_create_issue(&project_id, &title, &body).await?;
        Ok(match self.git_link_into(&t, &url, agent.map(|a| &a.who)).await {
            Ok(()) => json!({ "created": true, "number": number, "url": url, "linked": true }),
            Err(e) if e.1 == 404 || e.1 == 409 => {
                json!({ "created": true, "number": number, "url": url, "linked": false, "why": format!("{}. Paste the issue's link into the item.", e.0) })
            }
            Err(e) => return Err(e),
        })
    }

    /// The issue's address in the item: a line at the end of its note, or a link on its shape's `%% lanka` line.
    async fn git_link_into(&self, t: &Target, url: &str, who: Option<&(String, String)>) -> Result<(), WriteError> {
        if t.links.iter().any(|l| l == url) {
            return Ok(());
        }
        let (me, name) = match who {
            Some(w) => w.clone(),
            None => {
                let p = self.person.lock().expect("person");
                (p.info.id.clone(), p.info.name.clone())
            }
        };
        let (canvas, node, key, add) = (t.canvas_id.clone(), t.node_id.clone(), t.key.clone(), core::issue_line(url));
        let mut links = t.links.clone();
        links.push(url.to_string());
        let has_shape = t.shape.is_some();
        tokio::task::block_in_place(|| {
            if !has_shape {
                let done = self.git_append_note(&canvas, &node, &add, (&me, &name)).map_err(|m| WriteError(m, 409))?;
                return if done { Ok(()) } else { Err(WriteError("The note is gone".into(), 404)) };
            }
            let patch = Patch {
                links: Some(Some(links)),
                ..Default::default()
            };
            match self.api_track(&canvas, &node, &key, &patch, (Some(&me), &name)) {
                Ok("ok") => Ok(()),
                Ok(_) => Err(WriteError("The shape is gone".into(), 404)),
                Err(m) => Err(WriteError(m, 409)),
            }
        })
    }

    /// `apiUpdateNode` with `append`: the note's text with a line added (a version before, and one after, by `who`).
    pub fn git_append_note(&self, canvas: &str, node: &str, add: &str, who: (&str, &str)) -> Result<bool, String> {
        let now = format::iso_now_s();
        self.write_canvas(canvas, |d| {
            let folder: FolderDoc = doc::folder_doc_from_ydoc(d, &now);
            let Some((title, text)) = history::note_of(&folder, node) else { return false };
            {
                let db = self.db.lock().expect("db");
                let has = db
                    .query_row(
                        "SELECT 1 FROM node_version WHERE canvas_id = ?1 AND node_id = ?2 LIMIT 1",
                        [canvas, node],
                        |_| Ok(()),
                    )
                    .is_ok();
                let (source, name) = if has { ("other", "Unrecorded change") } else { ("base", "Before history") };
                history::record(
                    &db,
                    canvas,
                    node,
                    &Version {
                        source,
                        user_id: None,
                        user_name: name,
                        title: &title,
                        text: &text,
                    },
                    None,
                );
            }
            let next = append_text(&text, add);
            doc::set_node_text(d, node, &next, &title, doc::ORIGIN_SERVER);
            self.edited_by(canvas, Some(who.0), who.1);
            let db = self.db.lock().expect("db");
            history::record(
                &db,
                canvas,
                node,
                &Version {
                    source: "api",
                    user_id: Some(who.0),
                    user_name: who.1,
                    title: &title,
                    text: &next,
                },
                None,
            );
            true
        })
    }

    /// A branch for an item, made on the host at the default branch's newest commit, or only its name and git line.
    pub async fn git_item_branch(
        &self,
        canvas_id: &str,
        node_id: &str,
        shape: &str,
        name: Option<&str>,
        base: &str,
        agent: Option<&ByAgent>,
    ) -> Result<Value, WriteError> {
        let project_id = self.git_item_project(canvas_id)?;
        let t = self.git_target(canvas_id, node_id, shape)?;
        let name = match name {
            None => self.git_texts(&project_id, &t, base).name,
            Some(n) => core::clean_branch_name(n)
                .ok_or_else(|| RepoError::new("That isn't a branch name Git accepts: letters, digits, dots, dashes, underscores and slashes."))?,
        };
        if let Some(a) = agent {
            let local = json!({ "name": name, "command": core::switch_line(&name, false) });
            if !a.on_host {
                return Ok(json!({ "created": false, "why": "Not made on the host: switch to it locally.", "branch": local }));
            }
            if !self.git_can_write(&project_id) {
                return Ok(json!({ "created": false, "why": "The project has no write token: make the branch locally and push it.", "branch": local }));
            }
        }
        if let Some(why) = self.git_why_not(&project_id) {
            return Err(WriteError(why, 409));
        }
        if let Some(a) = agent {
            self.git_agent_may(a)?;
        }
        let (made, sha, existed, url) = self.git_create_branch(&project_id, &name).await?;
        let mut out = json!({ "created": true, "name": made, "sha": sha, "command": core::switch_line(&made, true) });
        if let Some(u) = url {
            out["url"] = json!(u);
        }
        if existed {
            out["existed"] = json!(true);
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::append_text;

    #[test]
    fn appends_on_a_new_line_keeping_a_paragraph_out_of_the_list_or_quote_above() {
        assert_eq!(append_text("", "x"), "x");
        assert_eq!(append_text("- one\n", "- two"), "- one\n- two");
        assert_eq!(append_text("- one", "Next steps"), "- one\n\nNext steps");
        assert_eq!(append_text("1. one\n", "Done."), "1. one\n\nDone.");
        assert_eq!(append_text("> said", "Reply"), "> said\n\nReply");
        assert_eq!(append_text("- one", "## Next"), "- one\n## Next");
        assert_eq!(append_text("- one", "  more of one"), "- one\n  more of one");
        assert_eq!(append_text("Text", "More"), "Text\nMore");
        assert_eq!(append_text("- one\n\n", "Next"), "- one\n\nNext");
    }
}
