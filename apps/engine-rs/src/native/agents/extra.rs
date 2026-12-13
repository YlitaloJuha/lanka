//! More of `/api/v1` (`agents/agent.ts`, `routes/v1.ts`): a project's milestones, what changed, and your person's inbox.

use super::schema::{S, obj};
use super::{ApiErr, Caller, R};
use crate::native::Engine;
use crate::native::comments::store::mentioned_ids;
use crate::native::notifications as notes;
use crate::native::text::{js_trim, slice16};
use crate::native::tracking::changes::parse_since;
use crate::native::tracking::milestones::{Input, Refusal, as_agent};
use regex::Regex;
use rusqlite::params;
use serde_json::{Map, Value, json};
use std::sync::LazyLock;

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn refused(r: Refusal) -> ApiErr {
    ApiErr::new(r.0, r.1)
}

fn truthy(v: &Value) -> Option<&str> {
    v.as_str().filter(|s| !s.is_empty())
}

pub fn milestone_fields() -> Vec<(&'static str, S)> {
    let or = |s: S| S::Or(Box::new(s));
    vec![
        ("name", S::Str(1, 240)),
        ("kind", S::Enum(&["release"])),
        ("start", or(S::Str(0, 30))),
        ("due", or(S::Str(0, 30))),
        ("tag", or(S::Str(0, 100))),
        ("goal", or(S::Str(0, 1200))),
    ]
}

pub fn milestone_schema(patch: bool) -> S {
    if patch {
        let mut f = milestone_fields();
        f.push(("open", S::Bool));
        S::Obj(f, &[], 1)
    } else {
        obj(milestone_fields(), &["name"])
    }
}

fn input_of(b: &Map<String, Value>) -> Input {
    let nullable = |k: &str| b.get(k).map(|v| v.as_str().map(str::to_string));
    Input {
        name: b.get("name").and_then(Value::as_str).map(str::to_string),
        start: nullable("start"),
        due: nullable("due"),
        tag: nullable("tag"),
        goal: nullable("goal"),
    }
}

impl Engine {
    fn agent_member_project(&self, id: &str) -> R<()> {
        if self.all_projects().iter().any(|p| p.id == id) {
            Ok(())
        } else {
            Err(ApiErr::not_found(format!("Project {id} not found")))
        }
    }

    fn agent_milestone_id(&self, project: &str, r: &str) -> R<String> {
        self.milestone_find(project, r)
            .map(|m| m.id)
            .ok_or_else(|| ApiErr::not_found(format!("No milestone {} in this project", slice16(r, 80))))
    }

    pub fn agent_milestones(&self, project: &str) -> R<Value> {
        self.agent_member_project(project)?;
        Ok(json!({ "milestones": self.milestone_list(project, &crate::native::tracking::today_iso()) }))
    }

    pub fn agent_milestone_create(&self, c: &Caller, project: &str, b: &Map<String, Value>) -> R<Value> {
        c.may_change()?;
        self.agent_member_project(project)?;
        as_agent(self.agent_who(c).name, || self.milestone_create(project, &input_of(b))).map_err(refused)
    }

    pub fn agent_milestone_update(&self, c: &Caller, project: &str, r: &str, b: &Map<String, Value>) -> R<Value> {
        c.may_change()?;
        self.agent_member_project(project)?;
        let mid = self.agent_milestone_id(project, slice16(r, 200).as_str())?;
        let mut out = None;
        if b.get("open") == Some(&json!(true)) {
            out = Some(as_agent(self.agent_who(c).name, || self.milestone_reopen(project, &mid)).map_err(refused)?);
        }
        let mut rest = b.clone();
        rest.remove("open");
        if !rest.is_empty() {
            out = Some(as_agent(self.agent_who(c).name, || self.milestone_update(project, &mid, &input_of(&rest))).map_err(refused)?);
        }
        out.ok_or_else(|| ApiErr::bad("Nothing to change: give a name, kind, start, due, tag, goal or open"))
    }

    pub fn agent_milestone_close(&self, c: &Caller, project: &str, r: &str, move_to: Option<&str>) -> R<Value> {
        c.may_change()?;
        self.agent_member_project(project)?;
        let mid = self.agent_milestone_id(project, &slice16(r, 200))?;
        let to = match move_to {
            Some(m) => Some(self.agent_milestone_id(project, m)?),
            None => None,
        };
        as_agent(self.agent_who(c).name, || self.milestone_close(project, &mid, to.as_deref())).map_err(refused)
    }

    // --- Changes ---

    /// `changes`: everyone's changes since `since` (a day by default) on canvases you can open.
    pub fn agent_changes(&self, c: &Caller, canvas: Option<&str>, project: Option<&str>, since: Option<String>) -> R<Vec<Value>> {
        if let Some(id) = canvas {
            self.agent_role(c, id)?;
        }
        let now = now_ms();
        let since = since.unwrap_or_else(|| crate::native::db::iso(std::time::UNIX_EPOCH + std::time::Duration::from_millis((now - 86_400_000).max(0) as u64)));
        let rows: Vec<(String, String)> = {
            let db = self.db.lock().expect("db");
            let mut st = db.prepare("SELECT canvas_id, title FROM track_canvas ORDER BY title").expect("a query");
            st.query_map(params![], |r| Ok((r.get(0)?, r.get(1)?)))
                .map(|r| r.flatten().collect())
                .unwrap_or_default()
        };
        let mut out = vec![];
        for (id, title) in rows {
            if canvas.is_some_and(|c| c != id) || project.is_some_and(|p| self.placement(&id) != p) {
                continue;
            }
            let (changes, comments) = self.changes_of(&id, &since, None);
            if !changes.is_empty() || comments > 0 || canvas.is_some() {
                let mut v = json!({ "canvasId": id, "canvasTitle": title, "since": since, "changes": changes, "comments": comments, "asOf": crate::native::db::iso(std::time::UNIX_EPOCH + std::time::Duration::from_millis(now.max(0) as u64)) });
                if comments > 0 {
                    v["commentList"] = json!(self.agent_new_comments(&id, &since));
                }
                out.push(v);
            }
        }
        Ok(out)
    }

    /// The newest 40 comments on a canvas since a time: who wrote what, where, and whom it mentions.
    fn agent_new_comments(&self, id: &str, since: &str) -> Vec<Value> {
        static MENTION: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"@\[([^\]\n]{1,80})\]\(user:([^)\s]{1,80})\)").expect("a pattern"));
        let doc = self.current_doc(id);
        let title_of = |node: &str| -> String {
            let block = doc
                .as_ref()
                .and_then(|d| crate::native::canvas::format::blocks(&d.manifest).into_iter().find(|b| b["id"] == node));
            match block {
                Some(b) => {
                    let t = crate::native::canvas::history::display_title(
                        b["text"]["title"].as_str().unwrap_or(""),
                        doc.as_ref().and_then(|d| d.bodies.get(node)).map(String::as_str).unwrap_or(""),
                    );
                    if t.is_empty() { "Untitled".into() } else { t }
                }
                None if !node.is_empty() => "A deleted note".into(),
                None => "The canvas".into(),
            }
        };
        let mut all: Vec<(String, Value)> = vec![];
        for t in self.comment_threads(id) {
            let tid = t["id"].as_str().unwrap_or("").to_string();
            let node = t["nodeId"].as_str().unwrap_or("").to_string();
            for cm in t["comments"].as_array().into_iter().flatten() {
                let at = cm["at"].as_str().unwrap_or("");
                if at <= since || cm["deleted"] == true {
                    continue;
                }
                let text = cm["text"].as_str().unwrap_or("");
                let plain = MENTION.replace_all(text, "@$1").split_whitespace().collect::<Vec<_>>().join(" ");
                all.push((
                    at.to_string(),
                    json!({
                        "id": cm["id"], "threadId": tid, "reply": cm["id"] != json!(tid), "noteId": node, "noteTitle": title_of(&node),
                        "by": cm["authorName"], "at": at, "text": slice16(&plain, 300), "mentions": mentioned_ids(text),
                    }),
                ));
            }
        }
        all.sort_by(|a, b| b.0.cmp(&a.0));
        all.into_iter().take(40).map(|(_, v)| v).collect()
    }

    // --- Your person's inbox ---

    fn notice_words(n: &notes::Item) -> String {
        let d = &n.data;
        let s = |k: &str| d.get(k).and_then(truthy);
        let by = s("by").unwrap_or("Someone");
        let where_ = s("canvasTitle")
            .map(|t| format!(" on “{t}”"))
            .or_else(|| s("projectName").map(|p| format!(" in {p}")))
            .unwrap_or_default();
        let count = d.get("count").and_then(Value::as_f64).unwrap_or(0.0);
        let said = if s("text").is_some() && !quotes(n) {
            format!(": {}", s("text").unwrap_or(""))
        } else {
            String::new()
        };
        let text = s("text");
        match n.kind.as_str() {
            "mention" => format!("{by} mentioned you{where_}"),
            "reply" => format!("{by} replied{where_}, in a thread you're in"),
            "assigned" if count > 1.0 => format!(
                "{by} made you owner of {}{where_}",
                text.map(str::to_string).unwrap_or_else(|| format!("{} items", count))
            ),
            "assigned" => {
                let also = d
                    .get("also")
                    .and_then(Value::as_array)
                    .filter(|a| !a.is_empty())
                    .map(|a| format!(" ({})", a.iter().map(|x| x.as_str().unwrap_or("").to_string()).collect::<Vec<_>>().join(", ")))
                    .unwrap_or_default();
                format!("{by} made you owner of “{}”{where_}{also}", text.unwrap_or("an item"))
            }
            "changed" if count > 1.0 => format!(
                "{} notes changed{where_} (a note of yours, or a canvas you made), the latest by {by}{said}",
                count
            ),
            "changed" => format!("{by} changed{where_} (a note of yours, or a canvas you made){said}"),
            "shared" => format!("{by} shared “{}” with you", s("canvasTitle").unwrap_or("a canvas")),
            "project" => format!("{by} added you to the project {}", s("projectName").unwrap_or("")),
            "milestone" => format!(
                "{} in {}, which has items of yours, {} (by {by})",
                s("label").unwrap_or("A milestone"),
                s("projectName").unwrap_or("a project"),
                text.unwrap_or("changed")
            ),
            k => format!("{k}{where_}{said}"),
        }
    }

    /// `notices`: what Lanka told your person, newest first; an agent's `read` is its own mark.
    pub fn agent_notices(&self, c: &Caller, base: &str, since: Option<&str>, before: Option<&str>, unread: bool, kinds: &[String]) -> Vec<Value> {
        let token = c.agent.as_ref().map(|a| a.token_id.clone());
        let (all, own) = self.with_me(|doc| (notes::list(doc, false), token.as_deref().map(|t| notes::agent_read_of(doc, t))));
        all.into_iter()
            .take(500)
            .map(|mut n| {
                if let Some(o) = &own {
                    n.read = o.contains(&n.id);
                }
                n
            })
            .filter(|n| since.is_none_or(|s| n.at.as_str() > s) && before.is_none_or(|b| n.at.as_str() < b) && (!unread || !n.read) && (kinds.is_empty() || kinds.contains(&n.kind)))
            .take(100)
            .map(|n| {
                let d = &n.data;
                let s = |k: &str| d.get(k).and_then(truthy);
                let enc = |v: &str| crate::native::tracking::service::encode_uri(v);
                let url = if let Some(c) = s("canvasId") {
                    Some(format!("{base}/c/{}{}", enc(c), s("nodeId").map(|n| format!("?node={}", enc(n))).unwrap_or_default()))
                } else {
                    s("projectId").map(|p| format!("{base}/p/{}/features", enc(p)))
                };
                let mut v = json!({ "id": n.id, "kind": n.kind, "at": n.at, "read": n.read, "text": Self::notice_words(&n).split_whitespace().collect::<Vec<_>>().join(" ") });
                if quotes(&n) {
                    v["said"] = d["text"].clone();
                }
                for (k, f) in [("by", "by"), ("canvasId", "canvasId"), ("noteId", "nodeId"), ("threadId", "threadId"), ("projectId", "projectId")] {
                    if let Some(x) = s(f) {
                        v[k] = json!(x);
                    }
                }
                if let Some(u) = url {
                    v["url"] = json!(u);
                }
                v
            })
            .collect()
    }

    pub fn agent_read_notices(&self, c: &Caller, ids: Option<&[String]>) -> Value {
        let ids = ids.filter(|i| !i.is_empty());
        let at = crate::native::db::iso_now();
        match &c.agent {
            Some(a) => self.with_me(|doc| notes::mark_agent_read(doc, ids, &a.token_id, &at)),
            None => {
                self.with_me(|doc| notes::mark_read(doc, ids, &at));
                self.bell_changed();
            }
        }
        json!({ "ok": true })
    }
}

fn quotes(n: &notes::Item) -> bool {
    const OWN: [&str; 11] = [
        "assigned",
        "changed",
        "agree",
        "shared",
        "project",
        "update",
        "backup",
        "alert",
        "admin",
        "digest",
        "milestone",
    ];
    n.data.get("text").is_some_and(|t| t.as_str().is_none_or(|s| !s.is_empty()) && !t.is_null()) && !OWN.contains(&n.kind.as_str())
}

const ICON_USAGE: &str = include_str!("icon-usage.txt");

impl Engine {
    /// `findIcons`.
    pub fn agent_icons(&self, q: &str, limit: f64) -> R<Value> {
        let limit = limit.clamp(1.0, 100.0) as usize;
        let (icons, packs) = crate::native::media::find_icons(&self.db.lock().expect("db"), q, limit).map_err(|m| ApiErr::new(500, m))?;
        Ok(json!({ "icons": icons, "packs": packs, "usage": ICON_USAGE }))
    }
}

pub fn since_of(v: Option<&str>) -> Result<Option<String>, &'static str> {
    parse_since(v, now_ms())
}

pub fn kinds_of(v: Option<&str>) -> Vec<String> {
    v.map(|k| k.split(',').map(|s| js_trim(s).to_string()).filter(|s| !s.is_empty()).take(20).collect())
        .unwrap_or_default()
}
