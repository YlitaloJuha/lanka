//! Bringing things back onto a canvas (`CanvasService.restoreNode`, `restoreFile`, `placeStrays`): a deleted note at its
//! place, a deleted file in a free spot, both settled by the layout rules; and an older library's loose files placed in
//! a "Files" frame the first time a canvas opens.

use super::files::{self, THUMBNAILED};
use super::format::{self, FolderDoc};
use super::layout;
use crate::native::Engine;
use crate::native::body::reply;
use axum::body::Body;
use axum::extract::{Path, State};
use axum::http::Response;
use rusqlite::OptionalExtension;
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::path::Path as FsPath;
use std::sync::Arc;
use std::time::{Duration, SystemTime};
use yrs::{Doc, Map, Transact};

const STRAY_AGE: Duration = Duration::from_secs(600);

/// A loose file to place: its node, its facts, its path, its width and height.
type Loose = (String, Value, String, f64, f64);

impl Engine {
    /// The canvas's drawn heights (`node_height`).
    pub fn heights(&self, id: &str) -> HashMap<String, f64> {
        let db = self.db.lock().expect("db");
        let mut st = db.prepare("SELECT node_id, h FROM idx.node_height WHERE canvas_id = ?1").expect("a query");
        st.query_map([id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, f64>(1)?)))
            .map(|r| r.flatten().collect())
            .unwrap_or_default()
    }

    /// `write`: `act` on the live doc under the layout rules, then saved (unloaded when no window has it).
    pub fn write_canvas<R>(&self, id: &str, act: impl FnOnce(&Doc) -> R) -> Result<R, String> {
        let _turn = self.canvas_turns.lock().expect("turns");
        let d = self.open_canvas(id)?;
        let known = self.heights(id);
        let out = {
            let mut live = d.lock().expect("doc");
            let doc = live.doc.clone();
            let out = layout::with_layout(&doc, &known, || act(&doc));
            live.changed();
            out
        };
        self.write_out(id)?;
        if d.lock().expect("doc").conns.is_empty() {
            self.unload_canvas_now(id);
        }
        Ok(out)
    }

    /// `untrashFile`: a trashed file back into `files/` (and its thumbnail, once), unless something has its name.
    pub fn untrash_file(&self, id: &str, name: &str, thumb_too: bool) -> bool {
        let Some(folder) = self.canvas_folder(id) else { return false };
        let from: Option<String> = self
            .db
            .lock()
            .expect("db")
            .query_row("SELECT path FROM file_trash WHERE canvas_id = ?1 AND name = ?2", [id, name], |r| r.get(0))
            .optional()
            .ok()
            .flatten();
        let Some(from) = from else { return false };
        let to = self.config.library.join(&folder).join("files").join(name);
        if to.exists() || !FsPath::new(&from).exists() {
            return false;
        }
        let _ = std::fs::create_dir_all(to.parent().expect("a folder"));
        if std::fs::rename(&from, &to).is_err() {
            return false;
        }
        let _ = self
            .db
            .lock()
            .expect("db")
            .execute("DELETE FROM file_trash WHERE canvas_id = ?1 AND name = ?2", [id, name]);
        let stem = name.rsplit_once('.').map_or(name, |(s, _)| s);
        let thumb = format!("{stem}-thumb.webp");
        if thumb_too && thumb != name {
            self.untrash_file(id, &thumb, false);
        }
        true
    }

    /// `placeStrays`: an older library's loose files, placed once per canvas (marked first), in a "Files" frame.
    pub fn place_strays(&self, id: &str, folder: &str) -> bool {
        let key = format!("files_on_canvas:{id}");
        {
            let db = self.db.lock().expect("db");
            if crate::native::db::get_setting(&db, &key).is_some() {
                return false;
            }
            let _ = crate::native::db::set_setting(&db, &key, &crate::native::db::iso_now());
        }
        let hosted = {
            let f = self.folders.lock().expect("folders");
            f.project_of(id).is_some_and(|p| f.project(&p).is_some_and(|j| j.contains_key("host")))
        };
        if hosted {
            return false;
        }
        let Some(d) = self.docs.get(&format!("canvas:{id}")) else { return false };
        let dir = self.config.library.join(folder);
        let live_doc = d.lock().expect("doc").doc.clone();
        let current = super::doc::folder_doc_from_ydoc(&live_doc, &format::iso_now_s());
        let keep = files::referenced(&dir, &current);
        let deleted = self.deleted_files(id);
        let now = SystemTime::now();
        // `listFiles`: one entry per file, its thumbnail folded in, the newest first
        let mut list: Vec<(String, SystemTime)> = std::fs::read_dir(dir.join("files"))
            .into_iter()
            .flatten()
            .flatten()
            .filter(|e| e.file_type().is_ok_and(|t| t.is_file()))
            .map(|e| {
                (
                    e.file_name().to_string_lossy().into_owned(),
                    e.metadata().and_then(|m| m.modified()).unwrap_or(now),
                )
            })
            .filter(|(n, _)| !n.ends_with(".upload"))
            .collect();
        let names: HashSet<String> = list.iter().map(|(n, _)| n.clone()).collect();
        list.retain(|(n, _)| {
            !n.strip_suffix("-thumb.webp")
                .is_some_and(|stem| names.iter().any(|o| o != n && o.rsplit_once('.').is_some_and(|(s, _)| s == stem)))
        });
        // Newest first, to the millisecond as Node's `stat` gives it; ties in name order (as the directory lists them)
        list.sort_by(|a, b| a.0.cmp(&b.0));
        list.sort_by_key(|f| std::cmp::Reverse(crate::web::node_ms(f.1)));
        let loose: Vec<String> = list
            .into_iter()
            .filter(|(n, at)| {
                let path = format!("files/{n}");
                let thumb = format!("files/{}-thumb.webp", n.rsplit_once('.').map_or(n.as_str(), |(s, _)| s));
                !keep.contains(&path)
                    && !keep.contains(&thumb)
                    && !deleted.contains(&path)
                    && !deleted.contains(&thumb)
                    && now.duration_since(*at).unwrap_or_default() >= STRAY_AGE
            })
            .map(|(n, _)| n)
            .collect();
        if loose.is_empty() {
            return false;
        }
        let nodes: HashSet<String> = {
            // The map first: getting a root type takes a write transaction, which would wait on an open reader
            let map = live_doc.get_or_insert_map("nodes");
            let txn = live_doc.transact();
            map.keys(&txn).map(str::to_string).collect()
        };
        let mut placed: Vec<Loose> = Vec::new();
        for n in &loose {
            let stem = n.rsplit_once('.').map_or(n.as_str(), |(s, _)| s);
            let node = if crate::native::text::is_safe_id(stem) && !nodes.contains(stem) {
                stem.to_string()
            } else {
                crate::native::text::new_id()
            };
            let file = describe_existing(&dir, n);
            let w = layout::file_node_width(&file);
            let h = layout::js_round(w / file["thumbnailAspectRatio"].as_f64().unwrap_or(1.6)) + 50.0;
            placed.push((node, file, format!("files/{n}"), w, h));
        }
        let gap = 52.0;
        let rows: Vec<&[Loose]> = placed.chunks(4).collect();
        let width = rows
            .iter()
            .map(|r| r.iter().map(|f| f.3).sum::<f64>() + gap * (r.len() as f64 - 1.0))
            .fold(0.0, f64::max);
        let height = rows.iter().map(|r| r.iter().map(|f| f.4).fold(0.0, f64::max)).sum::<f64>() + gap * (rows.len() as f64 - 1.0);
        let known = self.heights(id);
        let frame = layout::free_spot(&layout::boxes(&live_doc, &known), width + 28.0, height + 28.0 + 30.0);
        let mut y = frame.1 + 14.0 + 30.0;
        let mut ids = Vec::new();
        for row in rows {
            let mut x = frame.0 + 14.0;
            for (node, file, content, w, _) in row {
                layout::add_file_node(&live_doc, node, x, y, file, content, *w);
                ids.push(node.clone());
                x += w + gap;
            }
            y += row.iter().map(|f| f.4).fold(0.0, f64::max) + gap;
        }
        layout::create_group(&live_doc, &ids, "Files");
        d.lock().expect("doc").changed();
        true
    }

    /// Paths a canvas's deleted notes refer to (`TrashStore.deletedFiles`).
    fn deleted_files(&self, id: &str) -> HashSet<String> {
        let rows: Vec<(String, String)> = {
            let db = self.db.lock().expect("db");
            let mut st = db.prepare("SELECT block, text FROM deleted_node WHERE canvas_id = ?1").expect("a query");
            st.query_map([id], |r| Ok((r.get(0)?, r.get(1)?)))
                .map(|r| r.flatten().collect())
                .unwrap_or_default()
        };
        let mut out = HashSet::new();
        for (block, text) in rows {
            let b: Value = serde_json::from_str(&block).unwrap_or(Value::Null);
            if let Some(c) = b["content"].as_str() {
                out.insert(c.to_string());
            }
            if let Some(t) = b["file"]["thumbnailPath"].as_str() {
                out.insert(t.to_string());
            }
            let doc = FolderDoc {
                manifest: Default::default(),
                bodies: [(String::new(), text)].into(),
            };
            out.extend(files::referenced(FsPath::new("/"), &doc));
        }
        out
    }
}

/// `describeFile` with `reuse`: a file already in `files/`, its thumbnail reused (or made).
fn describe_existing(dir: &FsPath, name: &str) -> Value {
    let ext = files::extension_of(name, None);
    let size = std::fs::metadata(dir.join("files").join(name)).map(|m| m.len()).unwrap_or(0);
    let clean: String = name.chars().filter(|c| (*c as u32) >= 0x20).collect();
    let mut file = json!({ "fileName": crate::native::text::slice16(&clean, 200), "fileType": ext, "fileSize": size, "mime": files::mime_of(&ext) });
    let stem = name.rsplit_once('.').map_or(name, |(s, _)| s);
    if THUMBNAILED.contains(&ext.as_str()) {
        let t = format!("files/{stem}-thumb.webp");
        let made = if dir.join(&t).exists() {
            image::ImageReader::open(dir.join(&t))
                .ok()
                .and_then(|r| r.with_guessed_format().ok())
                .and_then(|r| r.into_dimensions().ok())
                .map(|(w, h)| (f64::from(w), f64::from(h)))
        } else {
            files::thumbnail(&dir.join("files").join(name), &dir.join(&t))
        };
        if let Some((w, h)) = made {
            file["thumbnailPath"] = json!(t);
            file["thumbnailAspectRatio"] = format::jnum(files::round4(w / h));
        }
    } else if (ext == "gif" || ext == "svg")
        && let Some((w, h)) = files::dimensions(&dir.join("files").join(name), &ext).filter(|(_, h)| *h > 0.0)
    {
        file["thumbnailAspectRatio"] = format::jnum(files::round4(w / h));
    }
    file
}

fn error(status: u16, m: &str) -> Response<Body> {
    reply(status, &json!({ "error": m }))
}

/// `POST /api/canvases/:id/deleted/:node/restore`.
pub async fn restore_node(State(e): State<Arc<Engine>>, Path((id, node)): Path<(String, String)>) -> Response<Body> {
    tokio::task::spawn_blocking(move || {
        let row: Option<(String, String)> =
            e.db.lock()
                .expect("db")
                .query_row(
                    "SELECT block, text FROM deleted_node WHERE canvas_id = ?1 AND node_id = ?2 ORDER BY at DESC LIMIT 1",
                    [&id, &node],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()
                .ok()
                .flatten();
        let Some((block, text)) = row else { return error(404, "Nothing to restore") };
        let mut block: serde_json::Map<String, Value> = serde_json::from_str(&block).unwrap_or_default();
        for p in [
            block.get("content").and_then(Value::as_str).map(str::to_string),
            block.get("file").and_then(|f| f["thumbnailPath"].as_str()).map(str::to_string),
        ]
        .into_iter()
        .flatten()
        {
            if let Some(name) = p.strip_prefix("files/") {
                e.untrash_file(&id, name, true);
            }
        }
        let mut body = text;
        // An old link card comes back as a note with its link
        if block.get("type").and_then(Value::as_str) == Some(format::FILE_NODE)
            && let Some(url) = block
                .get("file")
                .and_then(|f| f["websiteURL"].as_str())
                .filter(|u| !u.is_empty())
                .map(str::to_string)
        {
            let file = block.get("file").cloned().unwrap_or(Value::Null);
            let web = (url.starts_with("http://") || url.starts_with("https://")).then(|| url.clone());
            let host = web.as_deref().and_then(|u| u.split("://").nth(1)).map(|r| {
                r.split(['/', '?', '#'])
                    .next()
                    .unwrap_or("")
                    .rsplit('@')
                    .next()
                    .unwrap_or("")
                    .split(':')
                    .next()
                    .unwrap_or("")
                    .to_lowercase()
            });
            let title = file["websiteTitle"]
                .as_str()
                .map(|t| crate::native::text::js_trim(t).to_string())
                .unwrap_or_default();
            let named = !title.is_empty() && title != url && Some(&title) != host.as_ref();
            block.insert("type".into(), json!(format::TEXT_NODE));
            block.remove("file");
            block.remove("content");
            block.insert("h".into(), json!(0));
            if named {
                let mut t = block.get("text").and_then(Value::as_object).cloned().unwrap_or_default();
                t.insert("title".into(), json!(title));
                block.insert("text".into(), Value::Object(t));
            }
            let link = web.unwrap_or_else(|| format!("`{}`", url.replace('`', "")));
            body = match file["websiteDescription"].as_str().map(crate::native::text::js_trim).filter(|d| !d.is_empty()) {
                Some(d) => format!("{link}\n\n{d}"),
                None => link,
            };
        }
        let (pid, pname) = {
            let p = e.person.lock().expect("person");
            (p.info.id.clone(), p.info.name.clone())
        };
        let present = e.write_canvas(&id, |doc| {
            let nodes = doc.get_or_insert_map("nodes");
            if nodes.get(&doc.transact(), &node).is_some() {
                return true;
            }
            super::doc::insert_node(doc, &block, &body);
            false
        });
        match present {
            Err(err) => return reply(500, &json!({ "error": err })),
            Ok(true) => return error(409, "That note is already on the canvas"),
            Ok(false) => {}
        }
        e.edited_by(&id, Some(&pid), &pname);
        let _ =
            e.db.lock()
                .expect("db")
                .execute("DELETE FROM deleted_node WHERE canvas_id = ?1 AND node_id = ?2", [&id, &node]);
        if let Some((title, text)) = e.current_note(&id, &node) {
            let db = e.db.lock().expect("db");
            super::history::record(
                &db,
                &id,
                &node,
                &super::history::Version {
                    source: "restore",
                    user_id: Some(&pid),
                    user_name: &pname,
                    title: &title,
                    text: &text,
                },
                None,
            );
        }
        reply(200, &json!({ "ok": true }))
    })
    .await
    .unwrap_or_else(|_| error(500, "failed"))
}

/// `POST /api/canvases/:id/deleted-files/:name/restore`.
pub async fn restore_file(State(e): State<Arc<Engine>>, Path((id, name)): Path<(String, String)>) -> Response<Body> {
    tokio::task::spawn_blocking(move || {
        if !e.untrash_file(&id, &name, true) {
            return error(409, "That file can\u{2019}t come back: it\u{2019}s gone, or a file of that name is there");
        }
        let Some(folder) = e.canvas_folder(&id) else {
            return error(404, &super::service::not_found(&id));
        };
        let dir = e.config.library.join(&folder);
        let size = std::fs::metadata(dir.join("files").join(&name)).map(|m| m.len()).unwrap_or(0);
        let stem = name.rsplit_once('.').map_or(name.as_str(), |(s, _)| s);
        let ext = name
            .rsplit_once('.')
            .filter(|(s, _)| !s.is_empty())
            .map(|(_, x)| x.to_lowercase())
            .unwrap_or_default();
        let mut file = json!({ "fileName": name, "fileType": ext, "fileSize": size });
        let thumb = format!("files/{stem}-thumb.webp");
        if dir.join(&thumb).exists() {
            file["thumbnailPath"] = json!(thumb);
        }
        let known = e.heights(&id);
        let content = format!("files/{name}");
        let placed = e.write_canvas(&id, |doc| {
            let w = layout::file_node_width(&file);
            let (x, y) = layout::free_spot(&layout::boxes(doc, &known), w, layout::js_round(w / 1.6) + 50.0);
            layout::add_file_node(doc, &crate::native::text::new_id(), x, y, &file, &content, w);
        });
        if let Err(err) = placed {
            return reply(500, &json!({ "error": err }));
        }
        let (pid, pname) = {
            let p = e.person.lock().expect("person");
            (p.info.id.clone(), p.info.name.clone())
        };
        e.edited_by(&id, Some(&pid), &pname);
        reply(200, &json!({ "ok": true }))
    })
    .await
    .unwrap_or_else(|_| error(500, "failed"))
}
