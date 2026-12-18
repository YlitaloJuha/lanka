//! `/api/canvases` (`canvases/routes/canvases.ts`): the list, making, renaming, moving and deleting a canvas, and its
//! generation. Its errors are `{error}` (the route's own handler), validation's too.

use super::format::{self, FolderDoc};
use super::service::not_found;
use crate::native::Engine;
use crate::native::body::{self, Field, reply};
use axum::body::Body;
use axum::extract::{Path, Request, State};
use axum::http::Response;
use serde_json::{Value, json};
use std::sync::Arc;

type Shared = State<Arc<Engine>>;

fn error(status: u16, message: impl Into<String>) -> Response<Body> {
    reply(status, &json!({ "error": message.into() }))
}

const TITLE: Field = Field::Str {
    min: 1,
    max: 200,
    nonblank: false,
};
const ID: Field = Field::Str {
    min: 1,
    max: 80,
    nonblank: false,
};

/// The body checked against the route's schema; an absent one is `{}`.
async fn checked(req: Request, fields: &[(&str, Field)]) -> Result<serde_json::Map<String, Value>, Box<Response<Body>>> {
    let (parts, b) = req.into_parts();
    let v = body::parse(&parts.headers, b).await.map_err(|f| Box::new(error(f.status, f.message)))?;
    let v = if v.is_null() { json!({}) } else { v };
    body::check_object(&v, fields, &[]).map_err(|f| Box::new(error(f.status, f.message)))
}

/// `forUser`: the entry with the person's role and its project (a local one is theirs to edit).
fn for_user(e: &Engine, entry: &Value) -> Value {
    let mut v = entry.clone();
    let id = entry["id"].as_str().unwrap_or("").to_string();
    let project = e.placement(&id);
    let writes = !e.project_read_only(&project);
    v["myRole"] = json!(if writes { "editor" } else { "viewer" });
    v["canManage"] = json!(writes);
    v["projectId"] = json!(project);
    if let Some(m) = e.template_mark(&id) {
        v["template"] = m;
    }
    v
}

pub async fn list(State(e): Shared) -> Response<Body> {
    tokio::task::spawn_blocking(move || {
        e.refresh_projects();
        let scan = e.folders.lock().expect("folders").scan();
        let edits: std::collections::HashMap<String, Value> = crate::native::canvas::history::last_edits(&e.db.lock().expect("db"), None)
            .into_iter()
            .collect();
        let listed: std::collections::HashSet<String> = scan.canvases.iter().filter_map(|c| c["id"].as_str().map(str::to_string)).collect();
        let holders = e.holders(&listed);
        let canvases: Vec<Value> = scan
            .canvases
            .iter()
            .map(|c| {
                let mut v = for_user(&e, c);
                if let Some(h) = c["id"].as_str().and_then(|id| holders.get(id)) {
                    v["holder"] = json!(h);
                }
                if let Some(le) = c["id"].as_str().and_then(|id| edits.get(id)) {
                    v["lastEdit"] = le.clone();
                }
                v
            })
            .collect();
        reply(200, &json!({ "canvases": canvases, "issues": scan.issues, "projects": e.projects_for() }))
    })
    .await
    .unwrap_or_else(|_| error(500, "failed"))
}

pub async fn create(State(e): Shared, req: Request) -> Response<Body> {
    let b = match checked(
        req,
        &[
            ("title", TITLE),
            (
                "projectId",
                Field::Str {
                    min: 1,
                    max: usize::MAX,
                    nonblank: false,
                },
            ),
            ("template", ID),
            ("inside", ID),
        ],
    )
    .await
    {
        Ok(b) => b,
        Err(r) => return *r,
    };
    let project = b.get("projectId").and_then(Value::as_str).map(str::to_string);
    let inside = b.get("inside").and_then(Value::as_str).map(str::to_string);
    let title = b.get("title").and_then(Value::as_str).map(str::to_string);
    let template = b.get("template").and_then(Value::as_str).map(str::to_string);
    tokio::task::spawn_blocking(move || {
        let mut project = project;
        if let Some(inside) = inside {
            if e.canvas_folder(&inside).is_none() {
                return error(404, not_found(&inside));
            }
            project.get_or_insert_with(|| e.placement(&inside));
        }
        make(&e, project, title, template.as_deref(), None)
    })
    .await
    .unwrap_or_else(|_| error(500, "failed"))
}

/// Duplicate, into a project they may create in.
pub async fn duplicate(State(e): Shared, Path(id): Path<String>, req: Request) -> Response<Body> {
    let b = match checked(
        req,
        &[
            ("title", TITLE),
            (
                "projectId",
                Field::Str {
                    min: 1,
                    max: usize::MAX,
                    nonblank: false,
                },
            ),
        ],
    )
    .await
    {
        Ok(b) => b,
        Err(r) => return *r,
    };
    tokio::task::spawn_blocking(move || {
        if e.canvas_folder(&id).is_none() {
            return error(404, not_found(&id));
        }
        let project = b
            .get("projectId")
            .and_then(Value::as_str)
            .map(str::to_string)
            .or_else(|| Some(e.placement(&id)));
        make(&e, project, b.get("title").and_then(Value::as_str).map(str::to_string), None, Some(&id))
    })
    .await
    .unwrap_or_else(|_| error(500, "failed"))
}

/// `TemplateService.make`: a new canvas, blank, from `template` or a copy of `from`, in `project` (else the first one).
fn make(e: &Engine, project: Option<String>, title: Option<String>, template: Option<&str>, from: Option<&str>) -> Response<Body> {
    match make_entry(e, project, title, template, from) {
        Ok(m) => reply(201, &for_user(e, &m.entry)),
        Err((status, message)) => error(status, message),
    }
}

/// A canvas `make` made: its entry, its project, and what it was copied from (a template's or canvas's title).
pub struct Made {
    pub entry: Value,
    pub project: String,
    pub source: Option<String>,
}

/// `make`'s work, for the agent API too.
pub fn make_entry(e: &Engine, project: Option<String>, title: Option<String>, template: Option<&str>, from: Option<&str>) -> Result<Made, (u16, String)> {
    make_with_notes(e, project, title, template, from, None)
}

pub(crate) fn make_with_notes(
    e: &Engine,
    project: Option<String>,
    title: Option<String>,
    template: Option<&str>,
    from: Option<&str>,
    draft: Option<FolderDoc>,
) -> Result<Made, (u16, String)> {
    let project = project.unwrap_or_else(|| e.default_project());
    let Some(p) = e.all_projects().into_iter().find(|p| p.id == project) else {
        return Err((403, "That project is read-only for you".into()));
    };
    let asked = title
        .map(|t| crate::native::text::slice16(crate::native::text::js_trim(&t), 200))
        .filter(|t| !t.is_empty());
    let content = match e.template_content(asked.as_deref(), template, from) {
        Ok(c) => c,
        Err((status, m)) => return Err((status, m)),
    };
    let made_from = content.is_some() || draft.is_some();
    let (doc, source, heights) = match content {
        Some((_, doc, source, heights)) => (doc, source, heights),
        None => {
            let title = asked.unwrap_or_else(|| format::DEFAULT_TITLE.into());
            let doc = draft.unwrap_or_else(|| FolderDoc {
                manifest: format::new_manifest(&title, &format::iso_now_s()),
                bodies: Default::default(),
            });
            (doc, None, vec![])
        }
    };
    let entry = {
        let mut f = e.folders.lock().expect("folders");
        let folder = match f.project_folder(&p.id, &p.name) {
            Ok(f) => f,
            Err(err) => return Err((500, err.to_string())),
        };
        let made = f.create_with(&folder, &doc, |dir| {
            if let Some((from_folder, from_doc)) = &source {
                super::templates::copy_files(&e.config.library.join(from_folder), from_doc, dir);
            }
        });
        match made {
            Ok(entry) => entry,
            Err(err) => return Err((500, err)),
        }
    };
    let id = entry["id"].as_str().unwrap_or("").to_string();
    let person = e.person.lock().expect("person").info.id.clone();
    {
        let db = e.db.lock().expect("db");
        let _ = db.execute("INSERT OR IGNORE INTO canvas_owner (canvas_id, user_id) VALUES (?1, ?2)", [&id, &person]);
        let at = crate::native::db::iso_now();
        for (node, h) in &heights {
            let _ = db.execute(
                "INSERT INTO idx.node_height (canvas_id, node_id, h, at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (canvas_id, node_id) DO UPDATE SET h = excluded.h, at = excluded.at",
                rusqlite::params![id, node, (h + 0.5).floor() as i64, at],
            );
        }
    }
    e.place(&id, &p.id);
    if made_from {
        e.index_folder(entry["folder"].as_str().unwrap_or(""));
    }
    e.library_event();
    let source_title = match (&source, template) {
        (Some((_, d)), _) => d.manifest["title"].as_str().map(str::to_string),
        (None, Some(t)) => super::templates::builtin_title(t),
        _ => None,
    };
    Ok(Made {
        entry,
        project: p.id.clone(),
        source: source_title,
    })
}

pub async fn patch(State(e): Shared, Path(id): Path<String>, req: Request) -> Response<Body> {
    let b = match checked(
        req,
        &[
            ("title", TITLE),
            (
                "projectId",
                Field::Str {
                    min: 1,
                    max: usize::MAX,
                    nonblank: false,
                },
            ),
        ],
    )
    .await
    {
        Ok(b) => b,
        Err(r) => return *r,
    };
    tokio::task::spawn_blocking(move || {
        if e.canvas_folder(&id).is_none() {
            return error(404, not_found(&id));
        }
        if let Some(project) = b.get("projectId").and_then(Value::as_str) {
            if !e.all_projects().iter().any(|p| p.id == project) {
                return error(403, "You can only move canvases into projects you can write to");
            }
            if e.placement(&id) != project
                && let Err(err) = e.move_canvas(&id, project)
            {
                return error(500, err);
            }
            e.place(&id, project);
            if let Some(d) = e.docs.get(&format!("canvas:{id}")) {
                d.lock().expect("doc").close_all("Reset Connection");
            }
            e.library_event();
        }
        let entry = if let Some(t) = b.get("title").and_then(Value::as_str) {
            let t = crate::native::text::js_trim(t);
            match e.rename_canvas(&id, if t.is_empty() { format::DEFAULT_TITLE } else { t }) {
                Ok(entry) => entry,
                Err(err) => return error(404, err),
            }
        } else {
            let scan = e.folders.lock().expect("folders").scan();
            match scan.canvases.into_iter().find(|c| c["id"] == id.as_str()) {
                Some(c) => c,
                None => return error(404, not_found(&id)),
            }
        };
        reply(200, &for_user(&e, &entry))
    })
    .await
    .unwrap_or_else(|_| error(500, "failed"))
}

pub async fn delete(State(e): Shared, Path(id): Path<String>) -> Response<Body> {
    tokio::task::spawn_blocking(move || {
        if e.canvas_folder(&id).is_none() {
            return error(404, not_found(&id));
        }
        if let Err(err) = e.trash_canvas(&id) {
            return error(404, err);
        }
        let mut r = Response::new(Body::empty());
        *r.status_mut() = axum::http::StatusCode::NO_CONTENT;
        r
    })
    .await
    .unwrap_or_else(|_| error(500, "failed"))
}

pub async fn generation(State(e): Shared, Path(id): Path<String>) -> Response<Body> {
    tokio::task::spawn_blocking(move || {
        if e.canvas_folder(&id).is_none() {
            return error(404, not_found(&id));
        }
        reply(
            200,
            &json!({ "generation": e.canvas_generation(&id), "cacheEpoch":e.cache_epoch(&format!("canvas:{id}")) }),
        )
    })
    .await
    .unwrap_or_else(|_| error(500, "failed"))
}
