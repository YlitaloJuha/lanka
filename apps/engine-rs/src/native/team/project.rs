//! A project as one zip for the person asking (`team/project-export.ts`: canvases in Lanka's format and as one Markdown file
//! each, their comments and the milestones, a README) and a project's zip (or a project folder zipped from a library) back as
//! a new project (`team/project-import.ts`): each canvas with new ids, links between them kept, and the milestones.

use super::transfer::{Made, Refused, Turn, attachment, busy, canvas_markdown, download, error_reply, from_canvas_files, js_trim_end, raw_url, receive};
use super::zip::{Entry, ImportFile, pack, unzip_limited};
use crate::native::Engine;
use crate::native::body::reply;
use crate::native::canvas::format;
use crate::native::canvas::history::display_title;
use crate::native::text::{js_number, js_stringify_pretty, js_trim, new_id, slice16};
use crate::native::tracking::milestones::Input;
use axum::body::Body;
use axum::extract::{Multipart, Path, State};
use axum::http::{HeaderMap, Response};
use regex::Regex;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::{Arc, LazyLock};

type Shared = State<Arc<Engine>>;

static MENTION: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"@\[([^\]\n]{1,80})\]\(user:([^)\s]{1,80})\)").expect("a regex"));
static UNSAFE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"[/\\:*?"<>|\x00-\x1f]+"#).expect("a regex"));

/// A safe file or folder name inside the zip.
pub fn zip_name(s: &str) -> String {
    let dashed = UNSAFE.replace_all(s, "-");
    let cleaned = slice16(js_trim(dashed.trim_start_matches('.')), 120);
    if cleaned.is_empty() { "untitled".into() } else { cleaned }
}

fn when(iso: &str) -> String {
    format!("{} UTC", iso.chars().take(16).collect::<String>().replacen('T', " ", 1))
}

fn quoted(text: &str) -> String {
    MENTION
        .replace_all(text, "@$1")
        .split('\n')
        .map(|l| format!("  {l}"))
        .collect::<Vec<_>>()
        .join("\n")
}

/// A canvas's comment threads, as the panel's Comments tab shows them.
fn comments_markdown(title: &str, threads: &[Value], note_title: &dyn Fn(&str) -> String) -> String {
    let mut out = vec![format!("# Comments on {title}"), String::new()];
    let s = |v: &Value, k: &str| v.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    for t in threads {
        let node = s(t, "nodeId");
        let at = if node.is_empty() {
            "On the canvas".to_string()
        } else {
            format!("On “{}”", note_title(&node))
        };
        let ask = t
            .get("ask")
            .filter(|a| a.is_object())
            .map(|a| format!(", asking {}", s(a, "agentName")))
            .unwrap_or_default();
        let resolved = if s(t, "resolvedAt").is_empty() {
            String::new()
        } else {
            let by = s(t, "resolvedBy");
            format!(" (resolved{})", if by.is_empty() { String::new() } else { format!(" by {by}") })
        };
        out.push(format!("## {at}{ask}{resolved}"));
        out.push(String::new());
        if let Some(q) = t.get("quote").filter(|q| q.is_object()) {
            out.push(format!("> {}", s(q, "text").replace('\n', " ")));
            out.push(String::new());
        }
        for c in t.get("comments").and_then(Value::as_array).into_iter().flatten() {
            if c.get("deleted") == Some(&json!(true)) {
                continue;
            }
            let agent = if c.get("agent").is_some_and(|a| a.as_bool() == Some(true)) {
                " (agent)"
            } else {
                ""
            };
            let edited = if s(c, "editedAt").is_empty() { "" } else { ", edited" };
            out.push(format!("- **{}**{agent}, {}{edited}:", s(c, "authorName"), when(&s(c, "at"))));
            out.push(quoted(&s(c, "text")));
            let files = c.get("files").and_then(Value::as_array).cloned().unwrap_or_default();
            if !files.is_empty() {
                let pdfs = files
                    .iter()
                    .filter(|f| f.get("mime").and_then(Value::as_str) == Some("application/pdf"))
                    .count();
                let pics = files.len() - pdfs;
                let plural = |n: usize, one: &str, many: &str| if n == 1 { format!("1 {one}") } else { format!("{n} {many}") };
                let parts: Vec<String> = [
                    (pics > 0).then(|| plural(pics, "picture", "pictures")),
                    (pdfs > 0).then(|| plural(pdfs, "PDF", "PDFs")),
                ]
                .into_iter()
                .flatten()
                .collect();
                out.push(format!("  {} (not in this export)", parts.join(" and ")));
            }
        }
        out.push(String::new());
    }
    format!("{}\n", js_trim_end(&out.join("\n")))
}

/// The project's milestones as a table, then each one's goal.
fn milestones_markdown(project: &str, list: &[Value]) -> String {
    let cell = |s: &str| s.replace('|', "\\|");
    let s = |v: &Value, k: &str| v.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    let n = |v: &Value, k: &str| js_number(v.get(k).and_then(Value::as_f64).unwrap_or(0.0));
    let mut out = vec![
        format!("# {project}: milestones"),
        String::new(),
        "Items belong to a milestone by name (`\"milestones\"` in canvas.json, `milestone <name>` in a `%% lanka` line); an item that names none of a kind counts in its parent’s. Progress counts what you can open.".to_string(),
        String::new(),
        "| Milestone | Kind | State | Start | End | Done | Estimate done |".to_string(),
        "| --- | --- | --- | --- | --- | --- | --- |".to_string(),
    ];
    for m in list {
        let p = &m["progress"];
        let tag = s(m, "tag");
        let state = match s(m, "state").as_str() {
            "upcoming" => "Upcoming",
            "closed" => "Closed",
            _ => "Current",
        };
        let shipped = m
            .get("shipped")
            .filter(|v| v.is_object())
            .map(|v| format!(", shipped {}", cell(&s(v, "tag"))))
            .unwrap_or_default();
        let unit = Some(s(m, "estimateUnit")).filter(|u| !u.is_empty()).unwrap_or_else(|| "points".into());
        out.push(format!(
            "| {} | Milestone{} | {state}{shipped} | {} | {} | {} of {} | {} of {} {unit} |",
            cell(&s(m, "name")),
            if tag.is_empty() { String::new() } else { format!(" (tag {})", cell(&tag)) },
            s(m, "start"),
            s(m, "due"),
            n(p, "done"),
            n(p, "items"),
            n(p, "estimateDone"),
            n(p, "estimate"),
        ));
    }
    let goals: Vec<&Value> = list.iter().filter(|m| !s(m, "goal").is_empty()).collect();
    if !goals.is_empty() {
        out.push(String::new());
        out.push("## Goals".into());
        out.push(String::new());
        out.extend(goals.iter().map(|m| format!("- **{}**: {}", s(m, "name"), s(m, "goal"))));
    }
    format!("{}\n", out.join("\n"))
}

pub struct ProjectExport {
    pub name: String,
    pub entries: Vec<Entry>,
}

impl Engine {
    /// Everything in the project the person may open.
    pub fn project_export(&self, project: &str, origin: &str) -> ProjectExport {
        let info = self.project_info(project).unwrap_or(Value::Null);
        let project_name = info["name"].as_str().unwrap_or("Project").to_string();
        let root = zip_name(&project_name);
        let mut entries: Vec<Entry> = Vec::new();
        let add = |entries: &mut Vec<Entry>, name: &str, text: String| {
            entries.push(Entry::Data {
                name: format!("{root}/{name}"),
                data: text.into_bytes(),
            })
        };

        let mut mine = self.project_canvases(project);
        mine.sort_by(|a, b| crate::native::tracking::locale_cmp(a["title"].as_str().unwrap_or(""), b["title"].as_str().unwrap_or("")));
        let mut listed: Vec<String> = Vec::new();
        for c in &mine {
            let (id, folder) = (c["id"].as_str().unwrap_or(""), c["folder"].as_str().unwrap_or(""));
            let _ = self.write_out_now(id);
            let Some(doc) = self.current_doc(id) else { continue };
            let name = zip_name(folder.rsplit('/').next().unwrap_or(""));
            entries.push(Entry::Dir {
                name: format!("{root}/canvases/{name}"),
                dir: self.config.library.join(folder),
            });
            add(
                &mut entries,
                &format!("markdown/{name}.md"),
                canvas_markdown(&doc, &|rel| raw_url(origin, id, rel)),
            );
            let threads = self.comment_threads(id);
            let title = doc.manifest["title"].as_str().unwrap_or("").to_string();
            if !threads.is_empty() {
                let titles: HashMap<String, String> = format::blocks(&doc.manifest)
                    .into_iter()
                    .map(|b| {
                        let t = display_title(
                            b.get("text").and_then(|t| t.get("title")).and_then(Value::as_str).unwrap_or(""),
                            doc.bodies.get(b["id"].as_str().unwrap_or("")).map_or("", String::as_str),
                        );
                        (b["id"].as_str().unwrap_or("").to_string(), if t.is_empty() { "a note".to_string() } else { t })
                    })
                    .collect();
                add(
                    &mut entries,
                    &format!("comments/{name}.md"),
                    comments_markdown(&title, &threads, &|n| titles.get(n).cloned().unwrap_or_else(|| "a deleted note".into())),
                );
            }
            let n = threads.len();
            listed.push(format!(
                "- {title}{}",
                if n > 0 {
                    format!(" ({n} comment thread{})", if n == 1 { "" } else { "s" })
                } else {
                    String::new()
                }
            ));
        }

        let milestones = self.milestone_list(project, &crate::native::tracking::today_iso());
        if !milestones.is_empty() {
            add(&mut entries, "milestones.md", milestones_markdown(&project_name, &milestones));
            let plain: Vec<Value> = milestones
                .iter()
                .map(|m| {
                    let mut m = m.clone();
                    if let Some(o) = m.as_object_mut() {
                        o.shift_remove("progress");
                        o.shift_remove("daysLeft");
                    }
                    m
                })
                .collect();
            add(
                &mut entries,
                "milestones.json",
                format!("{}\n", js_stringify_pretty(&json!({ "milestones": plain }))),
            );
        }

        let who = self.user()["name"].as_str().unwrap_or("").to_string();
        let now = format::iso_now_s();
        let mut readme = vec![
            format!("# {project_name}"),
            String::new(),
            format!("Exported from Lanka on {} by {who}. It holds what {who} can open in this project, nothing more.", when(&now)),
            String::new(),
            "- `canvases/`: each canvas in Lanka’s own format (`canvas.json`, one Markdown file per note in `text/`, its files). Zip one canvas folder to import it back.".into(),
            "- `markdown/`: each canvas as one Markdown file.".into(),
            "- `comments/`: each canvas’s comment threads.".into(),
        ];
        if !milestones.is_empty() {
            readme.push("- `milestones.md` and `milestones.json`: the project’s milestones.".into());
        }
        readme.extend([String::new(), format!("## Canvases ({})", listed.len()), String::new()]);
        if listed.is_empty() {
            readme.push("None you can open.".into());
        } else {
            readme.extend(listed);
        }
        readme.extend([
            String::new(),
            "## Not included".into(),
            String::new(),
            "- Canvases you can’t open yourself, even as an admin.".into(),
            "- History, votes, pictures and PDFs in comments, and agent chats.".into(),
            String::new(),
        ]);
        entries.insert(
            0,
            Entry::Data {
                name: format!("{root}/README.md"),
                data: readme.join("\n").into_bytes(),
            },
        );
        ProjectExport { name: root, entries }
    }
}

pub async fn export_zip(State(e): Shared, Path(id): Path<String>, headers: HeaderMap) -> Response<Body> {
    let origin = crate::native::tracking::routes::base_of(&e, &headers);
    tokio::task::spawn_blocking(move || {
        if e.project_info(&id).is_none() {
            return error_reply(404, "Only the project’s members export it");
        }
        let made = e.project_export(&id, &origin);
        match pack(&made.entries) {
            Ok(zip) => download("application/zip", attachment(&made.name, ".zip"), zip),
            Err(err) => error_reply(500, err.to_string()),
        }
    })
    .await
    .unwrap_or_else(|_| error_reply(500, "failed"))
}

// --- Import ---

pub struct ProjectZip {
    pub name: String,
    pub canvases: Vec<Vec<ImportFile>>,
    pub milestones: Vec<(Input, bool)>,
}

/// Each canvas's files, by path inside its folder: `pattern` picks the canvas folder's name and the rest.
fn canvas_folders(files: &[ImportFile], root: &str, pattern: &Regex) -> Vec<Vec<ImportFile>> {
    let mut folders: Vec<(String, Vec<ImportFile>)> = Vec::new();
    for f in files {
        let Some(m) = pattern.captures(&f.path) else { continue };
        if &m[1] != root {
            continue;
        }
        let file = ImportFile {
            path: m[3].to_string(),
            data: f.data.clone(),
        };
        match folders.iter_mut().find(|(n, _)| *n == m[2]) {
            Some((_, list)) => list.push(file),
            None => folders.push((m[2].to_string(), vec![file])),
        }
    }
    folders
        .into_iter()
        .map(|(_, l)| l)
        .filter(|c| c.iter().any(|f| f.path == "canvas.json"))
        .collect()
}

fn utf8(data: &[u8]) -> String {
    String::from_utf8_lossy(data).trim_start_matches('\u{feff}').to_string()
}

fn name_of(s: &str) -> String {
    s.chars().take(80).collect()
}

/// A project folder zipped from a library: `<project>/project.json` names it, `<project>/<canvas>/` are its canvases.
fn read_project_folder(files: &[ImportFile]) -> Option<ProjectZip> {
    static FILE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[^/]+/project\.json$").expect("a regex"));
    static CANVAS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^([^/]+)/([^/]+)/(.+)$").expect("a regex"));
    let file = files.iter().find(|f| FILE.is_match(&f.path))?;
    let root = file.path.split('/').next().unwrap_or("").to_string();
    let named = serde_json::from_str::<Value>(&utf8(&file.data))
        .ok()
        .filter(Value::is_object)
        .map(|v| v.get("name").and_then(Value::as_str).map_or("", js_trim).to_string())
        .map(|n| if n.is_empty() { js_trim(&root).to_string() } else { n })
        .map(|n| if n.is_empty() { "Project".to_string() } else { n })
        .unwrap_or_else(|| root.clone());
    let canvases = canvas_folders(files, &root, &CANVAS);
    (!canvases.is_empty()).then(|| ProjectZip {
        name: name_of(&named),
        canvases,
        milestones: vec![],
    })
}

/// The project in a zip's files, or none when they aren't a project's export (or a project folder).
pub fn read_project_zip(files: &[ImportFile]) -> Option<ProjectZip> {
    static FIRST: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[^/]+/canvases/[^/]+/canvas\.json$").expect("a regex"));
    static CANVAS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^([^/]+)/canvases/([^/]+)/(.+)$").expect("a regex"));
    static TITLE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?m)^# (.+)$").expect("a regex"));
    let Some(root) = files
        .iter()
        .find(|f| FIRST.is_match(&f.path))
        .map(|f| f.path.split('/').next().unwrap_or("").to_string())
    else {
        return read_project_folder(files);
    };
    let at = |rel: &str| files.iter().find(|f| f.path == format!("{root}/{rel}")).map(|f| f.data.as_slice());
    let title = at("README.md")
        .and_then(|d| TITLE.captures(&utf8(d)).map(|c| js_trim(&c[1]).to_string()))
        .unwrap_or_default();
    let mut milestones = Vec::new();
    if let Some(Ok(v)) = at("milestones.json").map(|d| serde_json::from_str::<Value>(&utf8(d))) {
        for m in v.get("milestones").and_then(Value::as_array).into_iter().flatten() {
            let Some(name) = m.get("name").and_then(Value::as_str).filter(|n| !js_trim(n).is_empty()) else {
                continue;
            };
            let text = |k: &str| m.get(k).and_then(Value::as_str).filter(|s| !s.is_empty()).map(|s| Some(s.to_string()));
            let input = Input {
                name: Some(name.to_string()),
                start: text("start"),
                due: text("due"),
                tag: text("tag"),
                goal: text("goal"),
            };
            let closed = m
                .get("closedAt")
                .is_some_and(|c| !c.is_null() && c != &json!("") && c != &json!(0) && c != &json!(false));
            milestones.push((input, closed));
        }
    }
    let named = if title.is_empty() { root.clone() } else { title };
    Some(ProjectZip {
        name: name_of(&named),
        canvases: canvas_folders(files, &root, &CANVAS),
        milestones,
    })
}

pub struct Brought {
    pub project: String,
    pub name: String,
    pub made: Vec<Made>,
    pub milestones: usize,
    pub skipped: usize,
}

impl Engine {
    /// `importProject`: `zip` as a new project, its canvases open to the project.
    pub fn import_project(&self, zip: ProjectZip) -> Brought {
        let old_ids: Vec<Option<String>> = zip
            .canvases
            .iter()
            .map(|files| {
                let data = files.iter().find(|f| f.path == "canvas.json")?;
                serde_json::from_str::<Value>(&utf8(&data.data)).ok()?.get("id")?.as_str().map(str::to_string)
            })
            .collect();
        let kept: HashMap<String, String> = old_ids.iter().flatten().filter(|id| !id.is_empty()).map(|id| (id.clone(), new_id())).collect();
        let project = self.create_project(&zip.name);
        let (mut made, mut skipped, mut used) = (Vec::new(), 0, std::collections::HashSet::new());
        for (i, files) in zip.canvases.iter().enumerate() {
            let id = old_ids[i].as_ref().and_then(|o| kept.get(o)).filter(|id| !used.contains(*id)).cloned();
            let done = from_canvas_files(files, Some(&kept))
                .map_err(|r: Refused| r.message)
                .and_then(|imp| self.write_imported(imp, &project, None, Some(&id.unwrap_or_else(new_id))));
            match done {
                Ok(m) => {
                    used.insert(m.id.clone());
                    self.imported(&m, &project);
                    made.push(m);
                }
                Err(_) => skipped += 1,
            }
        }
        let mut milestones = 0;
        for (input, closed) in &zip.milestones {
            match self.milestone_create(&project, input) {
                Ok(m) => {
                    if *closed && self.milestone_close(&project, m["id"].as_str().unwrap_or(""), None).is_err() {
                        skipped += 1;
                        continue;
                    }
                    milestones += 1;
                }
                Err(_) => skipped += 1,
            }
        }
        Brought {
            project,
            name: zip.name,
            made,
            milestones,
            skipped,
        }
    }
}

pub async fn import_whole(State(e): Shared, multipart: Result<Multipart, axum::extract::multipart::MultipartRejection>) -> Response<Body> {
    let Some(_turn) = Turn::take(&e.person_id()) else { return busy() };
    let got = match receive(&e, multipart).await {
        Ok(g) => g,
        Err(r) => return *r,
    };
    tokio::task::spawn_blocking(move || {
        let Some(zip) = got.zip else { return error_reply(400, "Choose the project’s zip") };
        let files = match unzip_limited(&zip, got.total, 3000) {
            Ok(f) => f,
            Err(r) => {
                let r = Refused::from(r);
                return error_reply(if r.too_large { 413 } else { 400 }, format!("Couldn't import that: {}", r.message));
            }
        };
        let Some(project) = read_project_zip(&files).filter(|p| !p.canvases.is_empty()) else {
            return error_reply(400, "That zip isn’t a project exported from Lanka (Export → Whole project as zip)");
        };
        let brought = e.import_project(project);
        reply(
            201,
            &json!({ "projectId": brought.project, "name": brought.name, "canvases": brought.made.len(), "milestones": brought.milestones, "skipped": brought.skipped }),
        )
    })
    .await
    .unwrap_or_else(|_| error_reply(500, "failed"))
}
