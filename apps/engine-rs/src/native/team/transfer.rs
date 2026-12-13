//! `canvases/transfer.ts` and its routes (`team/routes/transfer.ts`): a Markdown folder or a Lanka canvas zip imported as a
//! new canvas, and a canvas exported as a zip or one Markdown file. A whole project's zip is `project.rs`.

use super::zip::{Entry, ImportFile, UnzipError, pack, posix, unzip_limited};
use crate::native::Engine;
use crate::native::body::reply;
use crate::native::canvas::files::{canvas_file_path, mime_of, round4, thumbnail};
use crate::native::canvas::format::{self, CANVAS_NODE, FILE_NODE, FolderDoc, PAGE_BREAK, TEXT_NODE, jnum};
use crate::native::canvas::history::display_title;
use crate::native::canvas::layout::estimate_note_height;
use crate::native::canvas::track_lines::without_canvases;
use crate::native::text::{js_number, js_trim, new_id};
use crate::native::tracking::{locale_cmp, today_iso};
use axum::body::Body;
use axum::extract::{Multipart, Path, State};
use axum::http::{HeaderMap, HeaderValue, Response, header};
use regex::Regex;
use serde_json::{Map, Value, json};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::{Arc, LazyLock, Mutex};

type Shared = State<Arc<Engine>>;

const NOTE_W: f64 = 360.0;
const GRID: f64 = 26.0;
const GAP: f64 = 2.0 * GRID;
const MAX_FILES: usize = 3000;
const MAX_IMPORTS: usize = 3;
const DEFAULT_GROUP_ACCENT: &str = "64748b";

pub struct Asset {
    pub rel: String,
    pub data: Vec<u8>,
    pub node_id: Option<String>,
}

pub struct Imported {
    pub doc: FolderDoc,
    pub assets: Vec<Asset>,
    pub skipped: usize,
}

/// Why an import was refused: `ImportTooLarge` is a 413, anything else a 400.
pub struct Refused {
    pub too_large: bool,
    pub message: String,
}

impl Refused {
    pub fn bad(message: impl Into<String>) -> Refused {
        Refused {
            too_large: false,
            message: message.into(),
        }
    }
}

impl From<UnzipError> for Refused {
    fn from(e: UnzipError) -> Refused {
        Refused {
            too_large: matches!(e, UnzipError::TooLarge(_)),
            message: e.message().to_string(),
        }
    }
}

static MARKDOWN: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\.(md|markdown|txt)$").expect("a regex"));
static IMAGE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\.(png|jpe?g|gif|webp|svg|avif|bmp)$").expect("a regex"));
static EMBED: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]").expect("a regex"));
static LINK: LazyLock<fancy_regex::Regex> =
    LazyLock::new(|| fancy_regex::Regex::new(r#"!\[([^\]]*)\]\((?!https?:|data:|files/)([^)\s]+)(\s+"[^"]*")?\)"#).expect("a regex"));
static FILE_LINK: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\]\((files/[^)\s]+)").expect("a regex"));
static MANIFEST_PATH: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(^|/)canvas\.json$").expect("a regex"));

pub fn js_trim_end(s: &str) -> &str {
    s.trim_end_matches(|c: char| (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}')
}

fn snap(v: f64) -> f64 {
    (v / GRID).round() * GRID
}

/// `encodeURIComponent`.
pub fn encode_uri_component(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// `decodeURIComponent`: none for a malformed sequence.
fn decode_uri_component(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let hex = s.get(i + 1..i + 3)?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

fn dirname(p: &str) -> &str {
    match p.rfind('/') {
        None => ".",
        Some(0) => "/",
        Some(i) => &p[..i],
    }
}

fn basename(p: &str) -> &str {
    p.trim_end_matches('/').rsplit('/').next().unwrap_or("")
}

fn extname(p: &str) -> &str {
    let b = basename(p);
    match b.rfind('.') {
        Some(i) if i > 0 => &b[i..],
        _ => "",
    }
}

/// `path.posix.normalize`.
fn normalize(p: &str) -> String {
    let absolute = p.starts_with('/');
    let mut out: Vec<&str> = Vec::new();
    for s in p.split('/') {
        match s {
            "" | "." => {}
            ".." => {
                if out.last().is_some_and(|l| *l != "..") {
                    out.pop();
                } else if !absolute {
                    out.push("..");
                }
            }
            s => out.push(s),
        }
    }
    let joined = out.join("/");
    let mut r = if absolute { format!("/{joined}") } else { joined };
    if r.is_empty() {
        r = ".".into();
    }
    if p.ends_with('/') && r != "/" && r != "." {
        r.push('/');
    }
    r
}

fn stem(p: &str) -> String {
    let b = basename(p);
    match b.rfind('.') {
        Some(i) if i + 1 < b.len() => b[..i].to_string(),
        _ => b.to_string(),
    }
}

/// `stripCommonRoot`: one top folder every path shares.
pub fn strip_common_root(files: Vec<ImportFile>) -> (Option<String>, Vec<ImportFile>) {
    let firsts: HashSet<&str> = files.iter().map(|f| f.path.split('/').next().unwrap_or("")).collect();
    if firsts.len() != 1 || files.iter().any(|f| !f.path.contains('/')) {
        return (None, files);
    }
    let root = firsts.into_iter().next().unwrap_or("").to_string();
    let n = root.len() + 1;
    (
        Some(root),
        files
            .into_iter()
            .map(|f| ImportFile {
                path: f.path[n..].to_string(),
                data: f.data,
            })
            .collect(),
    )
}

/// `newBlock`.
pub fn new_block(fields: Value) -> Map<String, Value> {
    let now = format::iso_now_s();
    let mut raw = Map::new();
    raw.insert("createdAt".into(), json!(now));
    raw.insert("updatedAt".into(), json!(now));
    for (k, v) in fields.as_object().into_iter().flatten() {
        raw.insert(k.clone(), v.clone());
    }
    if !raw.get("id").is_some_and(Value::is_string) {
        raw.insert("id".into(), json!(new_id()));
    }
    format::decode_block(&raw, &now)
}

fn text_of(data: &[u8]) -> String {
    let s = String::from_utf8_lossy(data);
    s.strip_prefix('\u{feff}').unwrap_or(&s).to_string()
}

/// A folder of Markdown files (Obsidian vaults too): a note per file, a group per subfolder, images attached.
pub fn from_markdown_folder(title: &str, input: Vec<ImportFile>) -> Result<Imported, Refused> {
    let usable: Vec<ImportFile> = input
        .into_iter()
        .map(|f| ImportFile {
            path: posix(&f.path),
            data: f.data,
        })
        .filter(|f| !f.path.split('/').any(|s| s.starts_with('.') || s == "__MACOSX"))
        .collect();
    let (_, files) = strip_common_root(usable);
    let total = files.len();
    let (mut notes, images): (Vec<&ImportFile>, Vec<&ImportFile>) = {
        let notes = files.iter().filter(|f| MARKDOWN.is_match(&f.path)).collect();
        let images = files.iter().filter(|f| IMAGE.is_match(&f.path)).collect();
        (notes, images)
    };
    notes.sort_by(|a, b| locale_cmp(&a.path, &b.path));
    let skipped = total - notes.len() - images.len();

    let mut assets: Vec<Asset> = Vec::new();
    let mut by_path: HashMap<String, String> = HashMap::new();
    let mut by_name: HashMap<String, String> = HashMap::new();
    for img in &images {
        let rel = format!("files/{}{}", new_id(), extname(&img.path).to_lowercase());
        assets.push(Asset {
            rel: rel.clone(),
            data: img.data.clone(),
            node_id: None,
        });
        by_path.insert(img.path.to_lowercase(), rel.clone());
        by_name.insert(basename(&img.path).to_lowercase(), rel);
    }
    let mut used: HashSet<String> = HashSet::new();
    let mut resolve = |from: &str, target: &str| -> Result<Option<String>, Refused> {
        let head = target.split(['?', '#']).next().unwrap_or("");
        let clean = decode_uri_component(js_trim(head)).ok_or_else(|| Refused::bad("URI malformed"))?;
        let joined = normalize(&format!("{}/{clean}", dirname(from))).to_lowercase();
        let rel = by_path.get(&joined).or_else(|| by_name.get(&basename(&clean).to_lowercase())).cloned();
        if let Some(r) = &rel {
            used.insert(r.clone());
        }
        Ok(rel)
    };

    let mut columns: Vec<(String, Vec<Map<String, Value>>)> = Vec::new();
    let mut bodies: BTreeMap<String, String> = BTreeMap::new();
    for f in &notes {
        let mut text = text_of(&f.data).replace("\r\n", "\n");
        if text.starts_with("---\n")
            && let Some(end) = text[4..].find("\n---\n")
        {
            let rest = &text[4 + end + 5..];
            text = rest.trim_start_matches('\n').to_string();
        }
        let mut failed = None;
        text = EMBED
            .replace_all(&text, |c: &regex::Captures| match resolve(&f.path, &c[1]) {
                Ok(Some(rel)) => format!("![{}]({rel})", &c[1]),
                Ok(None) => c[0].to_string(),
                Err(e) => {
                    failed = Some(e);
                    c[0].to_string()
                }
            })
            .into_owned();
        let mut rewritten = String::new();
        let mut last = 0;
        for m in LINK.captures_iter(&text).flatten() {
            let whole = m.get(0).expect("a match");
            rewritten.push_str(&text[last..whole.start()]);
            last = whole.end();
            match resolve(&f.path, m.get(2).map_or("", |g| g.as_str())) {
                Ok(Some(rel)) => rewritten.push_str(&format!(
                    "![{}]({rel}{})",
                    m.get(1).map_or("", |g| g.as_str()),
                    m.get(3).map_or("", |t| t.as_str())
                )),
                Ok(None) => rewritten.push_str(whole.as_str()),
                Err(e) => {
                    failed = Some(e);
                    rewritten.push_str(whole.as_str());
                }
            }
        }
        rewritten.push_str(&text[last..]);
        if let Some(e) = failed {
            return Err(e);
        }
        let dir = dirname(&f.path).to_string();
        let block = new_block(json!({ "type": TEXT_NODE, "w": NOTE_W, "text": { "title": stem(&f.path) } }));
        bodies.insert(block["id"].as_str().unwrap_or("").to_string(), js_trim_end(&rewritten).to_string());
        match columns.iter_mut().find(|(d, _)| *d == dir) {
            Some((_, list)) => list.push(block),
            None => columns.push((dir, vec![block])),
        }
    }

    columns.sort_by(|(a, _), (b, _)| {
        if a == "." {
            std::cmp::Ordering::Less
        } else if b == "." {
            std::cmp::Ordering::Greater
        } else {
            locale_cmp(a, b)
        }
    });
    let height = |bodies: &BTreeMap<String, String>, b: &Map<String, Value>| {
        estimate_note_height(bodies.get(b["id"].as_str().unwrap_or("")).map_or("", String::as_str), 280.0)
    };
    let mut blocks: Vec<Map<String, Value>> = Vec::new();
    let mut groups: Vec<Value> = Vec::new();
    let mut x = 0.0;
    for (dir, list) in columns {
        let (mut y, mut col_x) = (0.0, x);
        let ids: Vec<Value> = list.iter().map(|b| b["id"].clone()).collect();
        for mut b in list {
            let h = height(&bodies, &b);
            if y > 0.0 && y + h > 2400.0 {
                col_x += NOTE_W + GAP;
                y = 0.0;
            }
            b.insert("x".into(), jnum(snap(col_x)));
            b.insert("y".into(), jnum(snap(y)));
            blocks.push(b);
            y += h + GAP;
        }
        if dir != "." {
            groups.push(
                json!({ "id": new_id(), "title": dir, "accentColorHex": DEFAULT_GROUP_ACCENT, "createdAt": crate::native::db::iso_now(), "memberIDs": ids }),
            );
        }
        x = col_x + NOTE_W + GAP * 2.0;
    }

    // Images no note shows become file nodes in a row underneath, so nothing is lost
    let bottom = blocks.iter().map(|b| b["y"].as_f64().unwrap_or(0.0) + height(&bodies, b)).fold(0.0, f64::max) + GAP * 2.0;
    let mut fx = 0.0;
    for a in assets.iter_mut() {
        if used.contains(&a.rel) {
            continue;
        }
        let id = new_id();
        let name = images
            .iter()
            .find(|i| by_name.get(&basename(&i.path).to_lowercase()) == Some(&a.rel))
            .map_or(a.rel.as_str(), |i| i.path.as_str());
        let ext = extname(&a.rel).trim_start_matches('.').to_string();
        let rel = format!("files/{id}.{ext}");
        let file_name = basename(name).to_string();
        a.rel = rel.clone();
        a.node_id = Some(id.clone());
        blocks.push(new_block(json!({ "id": id, "type": FILE_NODE, "x": snap(fx), "y": snap(bottom), "w": 280, "content": rel, "file": { "fileName": file_name, "fileType": ext } })));
        fx += 280.0 + GAP;
    }

    let mut manifest = format::new_manifest(title, &format::iso_now_s());
    manifest.insert("blocks".into(), Value::Array(blocks.into_iter().map(Value::Object).collect()));
    manifest.insert("groups".into(), Value::Array(groups));
    Ok(Imported {
        doc: FolderDoc { manifest, bodies },
        assets,
        skipped,
    })
}

/// `isProjectZip`.
pub fn is_project_zip(files: &[ImportFile]) -> bool {
    static CANVASES: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[^/]+/canvases/[^/]+/canvas\.json$").expect("a regex"));
    static FOLDER: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[^/]+/project\.json$").expect("a regex"));
    static CANVAS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[^/]+/[^/]+/canvas\.json$").expect("a regex"));
    files.iter().any(|f| CANVASES.is_match(&f.path))
        || files.iter().any(|f| {
            FOLDER.is_match(&f.path) && {
                let prefix = f.path.trim_end_matches("project.json");
                files.iter().any(|g| g.path.starts_with(prefix) && CANVAS.is_match(&g.path))
            }
        })
}

/// A canvas note as a plain note naming it (core `plainCanvasNote`).
pub fn plain_canvas_note(b: &Map<String, Value>) -> (Map<String, Value>, String) {
    let body = b
        .get("text")
        .and_then(|t| t.get("title"))
        .and_then(Value::as_str)
        .map(js_trim)
        .filter(|t| !t.is_empty())
        .unwrap_or("A canvas")
        .to_string();
    let mut block = b.clone();
    block.remove("lens");
    block.remove("text");
    block.insert("type".into(), json!(TEXT_NODE));
    block.insert("content".into(), json!(format!("text/{}.md", b["id"].as_str().unwrap_or(""))));
    (block, body)
}

/// A Lanka canvas from its folder's files (paths inside the folder). Canvases it names that didn't come along leave.
/// `kept`: old id → new for those that did.
pub fn from_canvas_files(inside: &[ImportFile], kept: Option<&HashMap<String, String>>) -> Result<Imported, Refused> {
    let text: HashMap<&str, &[u8]> = inside.iter().map(|e| (e.path.as_str(), e.data.as_slice())).collect();
    let raw: Value = serde_json::from_str(&text_of(text.get("canvas.json").copied().unwrap_or_default())).map_err(|e| Refused::bad(e.to_string()))?;
    let mut manifest = format::decode_manifest(&raw, &format::iso_now_s()).map_err(Refused::bad)?;
    let mut bodies: BTreeMap<String, String> = BTreeMap::new();
    let blocks: Vec<Map<String, Value>> = format::blocks(&manifest)
        .into_iter()
        .map(|b| {
            if b.get("type").and_then(Value::as_str) != Some(CANVAS_NODE) {
                return b.clone();
            }
            let to = b.get("lens").and_then(|l| l.get("canvas")).and_then(Value::as_str).and_then(|c| kept?.get(c));
            if let Some(to) = to {
                let mut moved = b.clone();
                moved.insert("lens".into(), json!({ "canvas": to }));
                return moved;
            }
            let (block, body) = plain_canvas_note(b);
            bodies.insert(b["id"].as_str().unwrap_or("").to_string(), body);
            block
        })
        .collect();
    for b in &blocks {
        let id = b["id"].as_str().unwrap_or("");
        if b.get("type").and_then(Value::as_str) != Some(TEXT_NODE) || bodies.contains_key(id) {
            continue;
        }
        let own = b.get("content").and_then(Value::as_str).map_or_else(|| format!("text/{id}.md"), str::to_string);
        let data = text.get(own.as_str()).or_else(|| text.get(format!("text/{id}.md").as_str()));
        bodies.insert(id.to_string(), data.map_or(String::new(), |d| without_canvases(&text_of(d), kept)));
    }
    manifest.insert("blocks".into(), Value::Array(blocks.into_iter().map(Value::Object).collect()));
    let assets = inside
        .iter()
        .filter(|e| e.path.starts_with("files/") && !e.path.ends_with(".upload"))
        .map(|e| Asset {
            rel: e.path.clone(),
            data: e.data.clone(),
            node_id: None,
        })
        .collect();
    Ok(Imported {
        doc: FolderDoc { manifest, bodies },
        assets,
        skipped: 0,
    })
}

/// A zip: a Lanka canvas (it has a canvas.json) or a zipped Markdown folder. A whole project's zip is refused.
pub fn from_zip(fallback_title: &str, zip: &[u8], bytes: u64) -> Result<Imported, Refused> {
    let entries = unzip_limited(zip, bytes, MAX_FILES)?;
    if is_project_zip(&entries) {
        return Err(Refused::bad("it’s a whole project: import it with New project → Import a project"));
    }
    let manifests: Vec<&ImportFile> = entries
        .iter()
        .filter(|e| MANIFEST_PATH.is_match(&e.path) && e.path.split('/').count() <= 2)
        .collect();
    if manifests.len() != 1 {
        let (root, files) = strip_common_root(entries);
        return from_markdown_folder(root.as_deref().unwrap_or(fallback_title), files);
    }
    let prefix = manifests[0].path.trim_end_matches("canvas.json").to_string();
    let inside: Vec<ImportFile> = entries
        .into_iter()
        .filter(|e| e.path.starts_with(&prefix))
        .map(|e| ImportFile {
            path: e.path[prefix.len()..].to_string(),
            data: e.data,
        })
        .collect();
    from_canvas_files(&inside, None)
}

/// An old link card as a note (core `linkCardAsNote`), the page's title as its title and the link as its body.
fn link_cards_as_notes(doc: &mut FolderDoc) {
    let web = |u: &str| {
        url::Url::parse(u)
            .ok()
            .filter(|p| ["http", "https"].contains(&p.scheme()))
            .map(|p| (u.to_string(), p))
    };
    let blocks: Vec<Value> = format::blocks(&doc.manifest).into_iter().map(|b| Value::Object(b.clone())).collect();
    let mut changed = false;
    let mut out = Vec::new();
    for mut b in blocks {
        let url = b
            .get("file")
            .and_then(|f| f.get("websiteURL"))
            .and_then(Value::as_str)
            .filter(|u| !u.is_empty())
            .map(str::to_string);
        if b.get("type").and_then(Value::as_str) != Some(FILE_NODE) || url.is_none() {
            out.push(b);
            continue;
        }
        changed = true;
        let (url, f) = (url.unwrap_or_default(), b["file"].clone());
        let title = f.get("websiteTitle").and_then(Value::as_str).map_or("", js_trim).to_string();
        let parsed = web(&url);
        let named = !title.is_empty() && title != url && Some(title.as_str()) != parsed.as_ref().and_then(|(_, p)| p.host_str());
        let desc = f.get("websiteDescription").and_then(Value::as_str).map_or("", js_trim).to_string();
        let link = parsed.map_or_else(|| format!("`{}`", url.replace('`', "")), |(u, _)| u);
        let body = if desc.is_empty() { link } else { format!("{link}\n\n{desc}") };
        let o = b.as_object_mut().expect("a block");
        o.insert("type".into(), json!(TEXT_NODE));
        o.remove("file");
        o.remove("content");
        o.insert("h".into(), json!(0));
        if named {
            let mut text = o.get("text").and_then(Value::as_object).cloned().unwrap_or_default();
            text.insert("title".into(), json!(title));
            o.insert("text".into(), Value::Object(text));
        }
        doc.bodies.insert(o["id"].as_str().unwrap_or("").to_string(), body);
        out.push(b);
    }
    if changed {
        doc.manifest.insert("blocks".into(), Value::Array(out));
    }
}

pub struct Made {
    pub id: String,
    pub title: String,
    pub folder: String,
    pub notes: usize,
    pub files: usize,
}

impl Engine {
    /// `writeImported`: a new canvas folder in the project's folder (always a new id: a zip's may belong to a canvas in the
    /// trash): its files, the thumbnails and details of images that became file nodes, then the canvas.
    pub fn write_imported(&self, mut imported: Imported, project: &str, title: Option<&str>, id: Option<&str>) -> Result<Made, String> {
        link_cards_as_notes(&mut imported.doc);
        let doc = &mut imported.doc;
        if let Some(t) = title {
            doc.manifest.insert("title".into(), json!(t));
        }
        let new = id.map_or_else(new_id, str::to_string);
        doc.manifest.insert("id".into(), json!(new));
        let p = self
            .all_projects()
            .into_iter()
            .find(|p| p.id == project)
            .ok_or("That project is read-only for you")?;
        let mut folders = self.folders.lock().expect("folders");
        let project_folder = folders.project_folder(&p.id, &p.name).map_err(|e| e.to_string())?;
        let name = folders.unique_in(&project_folder, doc.manifest["title"].as_str().unwrap_or(""), None);
        let folder = format!("{project_folder}/{name}");
        let dir = self.config.library.join(&folder);
        std::fs::create_dir_all(dir.join("files")).map_err(|e| e.to_string())?;
        for a in &imported.assets {
            if let Some(target) = canvas_file_path(&dir, &a.rel) {
                let _ = std::fs::write(target, &a.data);
            }
        }
        let mut blocks: Vec<Value> = format::blocks(&doc.manifest).into_iter().map(|b| Value::Object(b.clone())).collect();
        for a in imported.assets.iter().filter(|a| a.node_id.is_some()) {
            let node = a.node_id.as_deref().unwrap_or("");
            let Some(b) = blocks.iter_mut().find(|b| b["id"] == node && b["type"] == FILE_NODE) else {
                continue;
            };
            let ext = extname(&a.rel).trim_start_matches('.').to_string();
            let mut file = b.get("file").and_then(Value::as_object).cloned().unwrap_or_default();
            file.insert("fileSize".into(), json!(a.data.len()));
            file.insert("mime".into(), json!(mime_of(&ext)));
            let thumb = format!("files/{node}-thumb.webp");
            if let Some((w, h)) = thumbnail(&dir.join(&a.rel), &dir.join(&thumb)) {
                file.insert("thumbnailPath".into(), json!(thumb));
                file.insert("thumbnailAspectRatio".into(), jnum(round4(w / h)));
            }
            b["file"] = Value::Object(file);
        }
        doc.manifest.insert("blocks".into(), Value::Array(blocks));
        folders
            .write(&folder, doc, None)
            .map_err(|e| e.err().unwrap_or_else(|| "The folder went".into()))?;
        Ok(Made {
            id: new,
            title: doc.manifest["title"].as_str().unwrap_or("").to_string(),
            folder,
            notes: doc.bodies.len(),
            files: imported.assets.len(),
        })
    }

    /// What a new canvas folder needs once it exists: its owner, its project, search and the sidebar.
    pub fn imported(&self, made: &Made, project: &str) {
        let person = self.person_id();
        let _ = self
            .db
            .lock()
            .expect("db")
            .execute("INSERT OR IGNORE INTO canvas_owner (canvas_id, user_id) VALUES (?1, ?2)", [&made.id, &person]);
        self.place(&made.id, project);
        self.index_folder(&made.folder);
        self.library_event();
    }
}

// --- Export ---

/// A note's tracking as one line (`trackLine`).
fn track_line(b: &Map<String, Value>, today: &str, name_of: &dyn Fn(&str) -> String) -> Option<String> {
    let get = |k: &str| b.get(k).and_then(Value::as_str);
    let state = get("state");
    let label = |s: &str| match s {
        "not-planned" => "Proposal",
        "planned" => "Planned",
        "in-progress" => "In progress",
        _ => "Done",
    };
    let priority = |s: &str| match s {
        "very-high" => "Very high",
        "high" => "High",
        "medium" => "Medium",
        "low" => "Low",
        _ => "Very low",
    };
    let list = |k: &str| -> Vec<&str> { b.get(k).and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str).collect() };
    let mut parts: Vec<String> = Vec::new();
    parts.extend(state.map(|s| label(s).to_string()));
    parts.extend(get("priority").map(|p| format!("{} priority", priority(p))));
    parts.extend(get("start").map(|s| format!("started {s}")));
    if let Some(due) = get("due") {
        parts.push(if crate::native::tracking::track::is_late(state, Some(due), today) {
            format!("late, due {due}")
        } else {
            format!("due {due}")
        });
    }
    parts.extend(crate::native::tracking::track::owner_of(get("owner")).map(|(_, n)| n).filter(|n| !n.is_empty()));
    parts.extend(b.get("estimate").and_then(Value::as_f64).map(|e| format!("estimate {}", js_number(e))));
    let (labels, milestones, blocked, files) = (list("labels"), list("milestones"), list("blockedBy"), list("files"));
    if !labels.is_empty() {
        parts.push(format!("labels {}", labels.join(", ")));
    }
    if !milestones.is_empty() {
        parts.push(format!("in {}", milestones.join(", ")));
    }
    parts.extend(get("parent").filter(|p| !p.is_empty()).map(|p| format!("part of {}", name_of(p))));
    if !blocked.is_empty() {
        parts.push(format!("blocked by {}", blocked.iter().map(|r| name_of(r)).collect::<Vec<_>>().join(", ")));
    }
    if !files.is_empty() {
        parts.push(format!("files {}", files.join("; ")));
    }
    (!parts.is_empty()).then(|| format!("*{}*", parts.join(" · ")))
}

/// All notes in reading order (top to bottom, then left to right) as one Markdown file.
pub fn canvas_markdown(doc: &FolderDoc, file_url: &dyn Fn(&str) -> String) -> String {
    let title_of = |b: &Map<String, Value>| {
        display_title(
            b.get("text").and_then(|t| t.get("title")).and_then(Value::as_str).unwrap_or(""),
            doc.bodies.get(b["id"].as_str().unwrap_or("")).map_or("", String::as_str),
        )
    };
    let mut out: Vec<String> = vec![format!("# {}", doc.manifest["title"].as_str().unwrap_or("")), String::new()];
    let mut ordered = format::blocks(&doc.manifest);
    let num = |b: &Map<String, Value>, k: &str| b.get(k).and_then(Value::as_f64).unwrap_or(0.0);
    ordered.sort_by(|a, b| {
        num(a, "y")
            .partial_cmp(&num(b, "y"))
            .unwrap_or(std::cmp::Ordering::Equal)
            .then(num(a, "x").partial_cmp(&num(b, "x")).unwrap_or(std::cmp::Ordering::Equal))
    });
    let titles: HashMap<String, String> = format::blocks(&doc.manifest)
        .into_iter()
        .map(|b| (b["id"].as_str().unwrap_or("").to_string(), title_of(b)))
        .collect();
    let name_of = |r: &str| titles.get(r).filter(|t| !t.is_empty()).cloned().unwrap_or_else(|| r.to_string());
    let today = today_iso();
    for b in ordered {
        match b.get("type").and_then(Value::as_str) {
            Some(TEXT_NODE) => {
                let body = js_trim(doc.bodies.get(b["id"].as_str().unwrap_or("")).map_or("", String::as_str)).to_string();
                let title = display_title(b.get("text").and_then(|t| t.get("title")).and_then(Value::as_str).unwrap_or(""), &body);
                let pages = format::split_pages(&body).iter().map(|p| js_trim(p)).collect::<Vec<_>>().join("\n\n---\n\n");
                let first_line = pages.split('\n').next().unwrap_or("");
                let heading = Regex::new(&format!(r"^#{{1,6}}\s+{}\s*$", regex::escape(&title))).expect("a regex");
                let starts_with_title = heading.is_match(first_line);
                let state = track_line(b, &today, &name_of);
                let text = FILE_LINK
                    .replace_all(&pages, |c: &regex::Captures| format!("]({}", file_url(&c[1])))
                    .into_owned();
                let mut lines = text.split('\n');
                let first = lines.next().unwrap_or("");
                let rest: Vec<&str> = lines.collect();
                let with_state = match (&state, starts_with_title) {
                    (Some(s), true) => {
                        let mut v = vec![first.to_string(), String::new(), s.clone()];
                        if !rest.is_empty() && !rest[0].is_empty() {
                            v.push(String::new());
                        }
                        v.extend(rest.iter().map(|r| r.to_string()));
                        v.join("\n")
                    }
                    (Some(s), false) => format!("{s}\n\n{text}"),
                    _ => text,
                };
                if !title.is_empty() && !starts_with_title {
                    out.push(format!("## {title}"));
                    out.push(String::new());
                }
                out.push(with_state);
                out.push(String::new());
            }
            Some(FILE_NODE) => {
                if let Some(content) = b.get("content").and_then(Value::as_str).filter(|c| !c.is_empty()) {
                    let name = b.get("file").and_then(|f| f.get("fileName")).and_then(Value::as_str).unwrap_or(content);
                    out.push(format!("- [{name}]({})", file_url(content)));
                    out.push(String::new());
                }
            }
            _ => {}
        }
    }
    format!("{}\n", js_trim_end(&out.join("\n").replace(PAGE_BREAK, "---")))
}

// --- Routes ---

pub fn error_reply(status: u16, m: impl Into<String>) -> Response<Body> {
    reply(status, &json!({ "error": m.into() }))
}

pub fn download(kind: &'static str, disposition: String, body: Vec<u8>) -> Response<Body> {
    let mut r = Response::new(Body::from(body));
    r.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static(kind));
    if let Ok(v) = HeaderValue::from_str(&disposition) {
        r.headers_mut().insert(header::CONTENT_DISPOSITION, v);
    }
    r
}

pub fn attachment(name: &str, ext: &str) -> String {
    format!("attachment; filename*=UTF-8''{}{ext}", encode_uri_component(name))
}

/// `${origin}/api/canvases/<id>/raw/<rel>`.
pub fn raw_url(origin: &str, canvas: &str, rel: &str) -> String {
    format!("{origin}/api/canvases/{}/raw/{rel}", encode_uri_component(canvas))
}

pub async fn export_zip(State(e): Shared, Path(id): Path<String>) -> Response<Body> {
    tokio::task::spawn_blocking(move || {
        let _ = e.write_out_now(&id);
        let Some(folder) = e.canvas_folder(&id) else {
            return error_reply(404, "Canvas not found");
        };
        let name = basename(&folder).to_string();
        let entry = Entry::Dir {
            name: name.clone(),
            dir: e.config.library.join(&folder),
        };
        match pack(&[entry]) {
            Ok(zip) => download("application/zip", attachment(&name, ".zip"), zip),
            Err(err) => error_reply(500, err.to_string()),
        }
    })
    .await
    .unwrap_or_else(|_| error_reply(500, "failed"))
}

pub async fn export_md(State(e): Shared, Path(id): Path<String>, headers: HeaderMap) -> Response<Body> {
    let origin = crate::native::tracking::routes::base_of(&e, &headers);
    tokio::task::spawn_blocking(move || {
        let Some(doc) = e.current_doc(&id) else {
            return error_reply(404, "Canvas not found");
        };
        let md = canvas_markdown(&doc, &|rel| raw_url(&origin, &id, rel));
        let title = doc.manifest["title"].as_str().unwrap_or("");
        download("text/markdown; charset=utf-8", attachment(title, ".md"), md.into_bytes())
    })
    .await
    .unwrap_or_else(|_| error_reply(500, "failed"))
}

static IMPORTING: Mutex<Vec<String>> = Mutex::new(Vec::new());

/// One import per person at a time, a few in all: each is held in memory.
pub struct Turn(String);

impl Turn {
    pub fn take(user: &str) -> Option<Turn> {
        let mut running = IMPORTING.lock().expect("imports");
        if running.iter().any(|u| u == user) || running.len() >= MAX_IMPORTS {
            return None;
        }
        running.push(user.to_string());
        Some(Turn(user.to_string()))
    }
}

impl Drop for Turn {
    fn drop(&mut self) {
        let mut running = IMPORTING.lock().expect("imports");
        if let Some(i) = running.iter().position(|u| *u == self.0) {
            running.remove(i);
        }
    }
}

pub fn busy() -> Response<Body> {
    let mut r = error_reply(429, "Another import is still running. Try again when it ends.");
    r.headers_mut().insert(header::RETRY_AFTER, HeaderValue::from_static("10"));
    r
}

/// What an upload holds: its fields, its files and its zip, held in memory within the limits.
pub struct Upload {
    pub fields: HashMap<String, String>,
    pub files: Vec<ImportFile>,
    pub zip: Option<Vec<u8>>,
    pub total: u64,
}

/// `received`: an `Err` is the refusal to send.
pub async fn receive(e: &Engine, multipart: Result<Multipart, axum::extract::multipart::MultipartRejection>) -> Result<Upload, Box<Response<Body>>> {
    let Ok(mut m) = multipart else {
        return Err(Box::new(reply(
            406,
            &json!({ "statusCode": 406, "code": "FST_INVALID_MULTIPART_CONTENT_TYPE", "error": "Not Acceptable", "message": "the request is not multipart" }),
        )));
    };
    let upload = crate::native::settings::get(&e.db.lock().expect("db"), &e.config)["maxUploadMb"]
        .as_u64()
        .unwrap_or(100)
        * 1_000_000;
    let total = (2 * upload).max(256_000_000);
    let mut got = Upload {
        fields: HashMap::new(),
        files: Vec::new(),
        zip: None,
        total,
    };
    let (mut next_path, mut bytes) = (None::<String>, 0u64);
    while let Ok(Some(field)) = m.next_field().await {
        let name = field.name().unwrap_or("").to_string();
        let Some(filename) = field.file_name().map(str::to_string) else {
            let value = field.text().await.unwrap_or_default();
            if name == "path" {
                next_path = Some(value);
            } else {
                got.fields.insert(name, value);
            }
            continue;
        };
        let data = field.bytes().await.map_err(|_| Box::new(error_reply(400, "No file")))?.to_vec();
        if data.len() as u64 > upload {
            return Err(Box::new(error_reply(413, format!("Files can be at most {} MB", (upload as f64 / 1e6).round()))));
        }
        bytes += data.len() as u64;
        if bytes > total {
            return Err(Box::new(error_reply(
                413,
                format!("An import can be at most {} MB in all", (total as f64 / 1e6).round()),
            )));
        }
        if got.fields.get("kind").map(String::as_str) == Some("zip") {
            got.zip = Some(data);
        } else {
            got.files.push(ImportFile {
                path: next_path.take().unwrap_or(filename),
                data,
            });
        }
        next_path = None;
    }
    Ok(got)
}

pub async fn import_one(State(e): Shared, multipart: Result<Multipart, axum::extract::multipart::MultipartRejection>) -> Response<Body> {
    let Some(_turn) = Turn::take(&e.person_id()) else { return busy() };
    let got = match receive(&e, multipart).await {
        Ok(g) => g,
        Err(r) => return *r,
    };
    tokio::task::spawn_blocking(move || {
        let project = got
            .fields
            .get("projectId")
            .filter(|p| !p.is_empty())
            .cloned()
            .unwrap_or_else(|| e.default_project());
        if !e.all_projects().iter().any(|p| p.id == project) {
            return error_reply(403, "You can only import into your own projects");
        }
        let given = got.fields.get("title").filter(|t| !t.is_empty()).cloned();
        let imported = match &got.zip {
            Some(zip) => from_zip(given.as_deref().unwrap_or("Imported"), zip, got.total),
            None => from_markdown_folder(given.as_deref().unwrap_or("Imported"), got.files),
        };
        let imported = match imported {
            Ok(i) => i,
            Err(r) => return error_reply(if r.too_large { 413 } else { 400 }, format!("Couldn't import that: {}", r.message)),
        };
        if format::blocks(&imported.doc.manifest).is_empty() && imported.assets.is_empty() {
            return error_reply(400, "No Markdown files or images found");
        }
        let skipped = imported.skipped;
        match e.write_imported(imported, &project, given.as_deref(), None) {
            Ok(made) => {
                e.imported(&made, &project);
                reply(
                    201,
                    &json!({ "id": made.id, "title": made.title, "notes": made.notes, "files": made.files, "skipped": skipped }),
                )
            }
            Err(m) => error_reply(500, m),
        }
    })
    .await
    .unwrap_or_else(|_| error_reply(500, "failed"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn card(file: Value) -> FolderDoc {
        let blocks = json!([{ "id": "L1", "type": "file", "x": 40, "y": 80, "w": 320, "h": 200, "z": 3, "state": "planned", "owner": "Ann", "file": file }]);
        FolderDoc {
            manifest: format::decode_manifest(&json!({ "title": "Old", "blocks": blocks }), "2026-01-01T00:00:00Z").unwrap(),
            bodies: Default::default(),
        }
    }

    fn first(doc: &FolderDoc) -> Map<String, Value> {
        format::blocks(&doc.manifest)[0].clone()
    }

    #[test]
    fn an_old_link_card_loads_as_a_note_holding_its_link_in_the_same_place_with_the_same_facts() {
        let mut doc = card(
            json!({ "websiteURL": "https://example.com/a", "websiteTitle": "Example [docs]", "websiteDescription": "All about it", "thumbnailPath": "files/L1-thumb.webp" }),
        );
        link_cards_as_notes(&mut doc);
        let b = first(&doc);
        assert_eq!(
            (b["id"].as_str(), b["type"].as_str(), b["state"].as_str(), b["owner"].as_str()),
            (Some("L1"), Some("smartNode"), Some("planned"), Some("Ann"))
        );
        assert_eq!(
            (b["x"].as_f64(), b["y"].as_f64(), b["w"].as_f64(), b["z"].as_f64()),
            (Some(40.0), Some(80.0), Some(320.0), Some(3.0))
        );
        assert_eq!(b["text"]["title"], "Example [docs]");
        assert!(b.get("file").is_none() && b.get("content").is_none());
        assert_eq!(doc.bodies["L1"], "https://example.com/a\n\nAll about it");
    }

    #[test]
    fn a_link_card_keeps_an_address_that_is_not_http_as_plain_text_and_takes_no_title_for_its_bare_host() {
        let mut doc = card(json!({ "websiteURL": "javascript:alert(1)", "websiteTitle": "Trap" }));
        link_cards_as_notes(&mut doc);
        assert_eq!(first(&doc)["text"]["title"], "Trap");
        assert_eq!(doc.bodies["L1"], "`javascript:alert(1)`");
        let mut doc = card(json!({ "websiteURL": "https://example.com/", "websiteTitle": "example.com" }));
        link_cards_as_notes(&mut doc);
        assert!(first(&doc).get("text").is_none_or(|t| t.get("title").is_none()));
        assert_eq!(doc.bodies["L1"], "https://example.com/");
    }

    #[test]
    fn files_notes_and_a_canvas_without_link_cards_stay_as_they_are() {
        let m = format::decode_manifest(
            &json!({ "blocks": [{ "id": "F", "type": "file", "file": { "fileName": "a.pdf" } }, { "id": "N", "type": "smartNode" }] }),
            "2026-01-01T00:00:00Z",
        )
        .unwrap();
        let mut doc = FolderDoc {
            manifest: m.clone(),
            bodies: [("N".to_string(), "Hi".to_string())].into(),
        };
        link_cards_as_notes(&mut doc);
        assert_eq!(doc.manifest, m);
        assert_eq!(doc.bodies.len(), 1);
    }

    #[test]
    fn paths_and_names_as_node_has_them() {
        assert_eq!(normalize("a/./b/../c.png"), "a/c.png");
        assert_eq!(normalize("./map.png"), "map.png");
        assert_eq!(normalize("../img/x.png"), "../img/x.png");
        assert_eq!(
            (dirname("Plan.md"), dirname("a/b.md"), basename("a/b.md"), extname("a/b.tar.gz")),
            (".", "a", "b.md", ".gz")
        );
        assert_eq!((stem("a/My.notes.md"), stem("README")), ("My.notes".to_string(), "README".to_string()));
        assert_eq!(encode_uri_component("A b/é(1)"), "A%20b%2F%C3%A9(1)");
        assert_eq!(decode_uri_component("a%20b").as_deref(), Some("a b"));
        assert!(decode_uri_component("a%zz").is_none());
    }

    #[test]
    fn a_zip_comes_back_without_folders_and_litter() {
        let zip = pack(&[
            Entry::Data {
                name: "Trip/Plan.md".into(),
                data: b"# Plan".to_vec(),
            },
            Entry::Data {
                name: "__MACOSX/x".into(),
                data: vec![],
            },
            Entry::Data {
                name: "Trip/.DS_Store".into(),
                data: vec![],
            },
        ])
        .expect("a zip");
        let files = unzip_limited(&zip, 1_000_000, 10).ok().expect("files");
        assert_eq!(files.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(), vec!["Trip/Plan.md"]);
        assert!(matches!(unzip_limited(&zip, 1_000_000, 2), Err(UnzipError::TooLarge(_))));
        assert!(matches!(unzip_limited(b"nope", 1_000_000, 2), Err(UnzipError::Bad(_))));
    }

    #[test]
    fn a_canvas_note_the_zip_did_not_bring_becomes_a_plain_note() {
        let manifest = json!({ "id": "OUT", "title": "Outer", "blocks": [{ "id": "c", "type": "canvas", "lens": { "canvas": "INNER" }, "text": { "title": "Gearbox" } }], "groups": [] });
        let inside = vec![ImportFile {
            path: "canvas.json".into(),
            data: manifest.to_string().into_bytes(),
        }];
        let imported = from_canvas_files(&inside, None).ok().expect("a canvas");
        let block = format::blocks(&imported.doc.manifest)[0].clone();
        assert_eq!(block["type"], TEXT_NODE);
        assert!(block.get("lens").is_none());
        assert_eq!(imported.doc.bodies["c"], "Gearbox");
    }

    #[test]
    fn a_markdown_folder_is_notes_and_groups() {
        let md = |p: &str, t: &str| ImportFile {
            path: p.into(),
            data: t.as_bytes().to_vec(),
        };
        let imported = from_markdown_folder("Order", vec![md("B.md", "second"), md("A.md", "# A\nfirst"), md("Sub/C.md", "third")])
            .ok()
            .expect("folder");
        let titles: Vec<&str> = format::blocks(&imported.doc.manifest)
            .iter()
            .filter_map(|b| b["text"]["title"].as_str())
            .collect();
        assert_eq!(titles, vec!["A", "B", "C"]);
        assert_eq!(imported.doc.manifest["groups"].as_array().map(Vec::len), Some(1));
        let md = canvas_markdown(&imported.doc, &|rel| format!("https://lanka/{rel}"));
        assert!(md.starts_with("# Order\n\n"));
    }
}
