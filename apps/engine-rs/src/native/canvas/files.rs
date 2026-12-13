//! A canvas's files (`canvases/files.ts`, `routes/files.ts`): served from its `files/` (sandboxed, inline only for types
//! that run no script), uploaded as `files/<node>.<ext>` with a WebP thumbnail for pictures (sharp's job in the earlier engine
//! engine: `image` decodes and resizes, AVIF through `media/avif.rs`, libwebp encodes), and swept into the trash at load when nothing refers to them.

use super::format::{self, FolderDoc};
use super::service::not_found;
use crate::native::Engine;
use crate::native::body::reply;
use axum::body::Body;
use axum::extract::{Multipart, Path, Query, State};
use axum::http::{HeaderMap, HeaderValue, Response, header};
use serde_json::{Map, Value, json};
use std::collections::{HashMap, HashSet};
use std::path::{Path as FsPath, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime};

pub const THUMB_WIDTH: u32 = 640;
const ORPHAN_GRACE: Duration = Duration::from_secs(600);
const MAX_PIXELS: u64 = 60_000_000;

const MIME: [(&str, &str); 22] = [
    ("png", "image/png"),
    ("jpg", "image/jpeg"),
    ("jpeg", "image/jpeg"),
    ("gif", "image/gif"),
    ("webp", "image/webp"),
    ("avif", "image/avif"),
    ("svg", "image/svg+xml"),
    ("bmp", "image/bmp"),
    ("tif", "image/tiff"),
    ("tiff", "image/tiff"),
    ("pdf", "application/pdf"),
    ("txt", "text/plain; charset=utf-8"),
    ("md", "text/markdown; charset=utf-8"),
    ("csv", "text/csv; charset=utf-8"),
    ("json", "application/json"),
    ("mp4", "video/mp4"),
    ("webm", "video/webm"),
    ("mov", "video/quicktime"),
    ("mp3", "audio/mpeg"),
    ("wav", "audio/wav"),
    ("m4a", "audio/mp4"),
    ("zip", "application/zip"),
];
const INLINE: [&str; 14] = [
    "png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "pdf", "mp4", "webm", "mp3", "wav", "m4a", "txt",
];
pub const THUMBNAILED: [&str; 8] = ["png", "jpg", "jpeg", "webp", "avif", "tif", "tiff", "bmp"];

pub fn mime_of(ext: &str) -> &'static str {
    MIME.iter().find(|(e, _)| *e == ext).map_or("application/octet-stream", |(_, m)| m)
}

/// The extension a file keeps: its name's (1–10 letters or digits), else its type's, else `bin`.
pub fn extension_of(name: &str, mime: Option<&str>) -> String {
    if let Some((_, ext)) = name.rsplit_once('.')
        && (1..=10).contains(&ext.len())
        && ext.bytes().all(|b| b.is_ascii_alphanumeric())
    {
        return ext.to_lowercase();
    }
    mime.and_then(|m| MIME.iter().find(|(_, t)| t.split(';').next() == Some(m)).map(|(e, _)| e.to_string()))
        .unwrap_or_else(|| "bin".into())
}

/// A file inside the canvas folder, never a dot path or outside it.
pub fn canvas_file_path(dir: &FsPath, rel: &str) -> Option<PathBuf> {
    if !format::is_safe_rel_path(rel) || rel.split('/').any(|s| s.starts_with('.')) {
        return None;
    }
    Some(dir.join(rel))
}

pub fn round4(v: f64) -> f64 {
    (v * 10_000.0).round() / 10_000.0
}

/// A thumbnail at most 640 wide (EXIF orientation applied), lossy WebP at 80; its path and aspect, or nothing.
pub fn thumbnail(src: &FsPath, out: &FsPath) -> Option<(f64, f64)> {
    use image::ImageDecoder;
    let bytes = std::fs::read(src).ok()?;
    let mut img = if crate::native::media::avif::is_avif(&bytes) {
        image::DynamicImage::ImageRgba8(crate::native::media::avif::decode(&bytes, MAX_PIXELS)?)
    } else {
        let reader = image::ImageReader::new(std::io::Cursor::new(&bytes)).with_guessed_format().ok()?;
        let mut decoder = reader.into_decoder().ok()?;
        let (w, h) = decoder.dimensions();
        if u64::from(w) * u64::from(h) > MAX_PIXELS {
            return None;
        }
        let orientation = decoder.orientation().ok()?;
        let mut img = image::DynamicImage::from_decoder(decoder).ok()?;
        img.apply_orientation(orientation);
        img
    };
    let (w, h) = (img.width(), img.height());
    if w > THUMB_WIDTH {
        let nh = ((f64::from(h) * f64::from(THUMB_WIDTH) / f64::from(w)).round() as u32).max(1);
        img = img.resize_exact(THUMB_WIDTH, nh, image::imageops::FilterType::Lanczos3);
    }
    let rgba = img.to_rgba8();
    let encoded = webp::Encoder::from_rgba(rgba.as_raw(), rgba.width(), rgba.height()).encode(80.0);
    std::fs::write(out, &*encoded).ok()?;
    Some((f64::from(rgba.width()), f64::from(rgba.height())))
}

/// A picture's size without a thumbnail (gif, svg).
pub fn dimensions(src: &FsPath, ext: &str) -> Option<(f64, f64)> {
    if ext == "svg" {
        let text = std::fs::read_to_string(src).ok()?;
        let tag = &text[text.find("<svg")?..];
        let tag = &tag[..tag.find('>')?];
        let attr = |n: &str| -> Option<f64> {
            let i = tag.find(&format!(" {n}=\""))? + n.len() + 3;
            let v = &tag[i..];
            v[..v.find('"')?].trim_end_matches("px").parse().ok()
        };
        if let (Some(w), Some(h)) = (attr("width"), attr("height")) {
            return Some((w, h));
        }
        let i = tag.find("viewBox=\"")? + 9;
        let parts: Vec<f64> = tag[i..]
            .split('"')
            .next()?
            .split([' ', ','])
            .filter(|p| !p.is_empty())
            .filter_map(|p| p.parse().ok())
            .collect();
        return (parts.len() == 4).then(|| (parts[2], parts[3]));
    }
    let (w, h) = image::ImageReader::open(src).ok()?.with_guessed_format().ok()?.into_dimensions().ok()?;
    Some((f64::from(w), f64::from(h)))
}

/// `describeFile`: what the window keeps of a stored file, with a thumbnail when asked.
pub fn describe_file(dir: &FsPath, node: &str, ext: &str, name: &str, size: u64, thumb: bool) -> Value {
    let clean: String = FsPath::new(name)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default()
        .chars()
        .filter(|c| (*c as u32) >= 0x20)
        .collect();
    let clean = crate::native::text::slice16(&clean, 200);
    let mut file = json!({ "fileName": if clean.is_empty() { "file".to_string() } else { clean }, "fileType": ext, "fileSize": size, "mime": mime_of(ext) });
    let rel = format!("files/{node}.{ext}");
    if thumb {
        if THUMBNAILED.contains(&ext) {
            let t = format!("files/{node}-thumb.webp");
            if let Some((w, h)) = thumbnail(&dir.join(&rel), &dir.join(&t)) {
                file["thumbnailPath"] = json!(t);
                file["thumbnailAspectRatio"] = format::jnum(round4(w / h));
            }
        } else if (ext == "gif" || ext == "svg")
            && let Some((w, h)) = dimensions(&dir.join(&rel), ext).filter(|(_, h)| *h > 0.0)
        {
            file["thumbnailAspectRatio"] = format::jnum(round4(w / h));
        }
    }
    json!({ "content": rel, "file": file })
}

/// `referencedFiles`: what the canvas refers to in `files/`.
pub fn referenced(dir: &FsPath, doc: &FolderDoc) -> HashSet<String> {
    let mut keep = HashSet::new();
    for body in doc.bodies.values() {
        let b = body.as_bytes();
        let mut i = 0;
        while let Some(at) = body[i..].find("files/") {
            let start = i + at;
            let word_before = start > 0 && (b[start - 1].is_ascii_alphanumeric() || b[start - 1] == b'_');
            let mut j = start + 6;
            let word = |c: u8| c.is_ascii_alphanumeric() || c == b'_' || c == b'-';
            let first = j;
            while j < b.len() && word(b[j]) {
                j += 1;
            }
            if !word_before && j > first {
                while j + 1 < b.len() && b[j] == b'.' && word(b[j + 1]) {
                    j += 1;
                    while j < b.len() && word(b[j]) {
                        j += 1;
                    }
                }
                keep.insert(body[start..j].to_string());
            }
            i = start + 6;
        }
    }
    for b in format::blocks(&doc.manifest) {
        if let Some(c) = b.get("content").and_then(Value::as_str) {
            keep.insert(c.to_string());
            if b.get("type").and_then(Value::as_str) == Some(format::FILE_NODE)
                && c.ends_with(".json")
                && let Some(rel) = std::fs::read_to_string(dir.join(c))
                    .ok()
                    .and_then(|t| serde_json::from_str::<Value>(&t).ok())
                    .and_then(|v| v["relativePath"].as_str().map(str::to_string))
                && format::is_safe_rel_path(&rel)
            {
                keep.insert(rel);
            }
        }
        if let Some(t) = b.get("file").and_then(|f| f.get("thumbnailPath")).and_then(Value::as_str) {
            keep.insert(t.to_string());
        }
    }
    keep
}

impl Engine {
    /// `sweepOrphansOf`: files nothing refers to, older than ten minutes, to the file trash.
    pub fn sweep_orphans(&self, id: &str, folder: &str, doc: &FolderDoc) {
        let dir = self.config.library.join(folder);
        let keep = referenced(&dir, doc);
        let now = SystemTime::now();
        let orphans: Vec<String> = std::fs::read_dir(dir.join("files"))
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|e| {
                let name = e.file_name().to_string_lossy().into_owned();
                let old = e
                    .metadata()
                    .and_then(|m| m.modified())
                    .is_ok_and(|t| now.duration_since(t).unwrap_or_default() >= ORPHAN_GRACE);
                (!keep.contains(&format!("files/{name}")) && !name.ends_with(".upload") && old).then_some(name)
            })
            .collect();
        if orphans.is_empty() {
            return;
        }
        let base = folder.rsplit('/').next().unwrap_or(folder);
        let trash = self
            .config
            .library
            .join(".trash")
            .join(format!("{base} files {}", crate::native::db::iso_now().replace([':', '.'], "-")));
        if std::fs::create_dir_all(&trash).is_err() {
            return;
        }
        for name in orphans {
            let to = trash.join(&name);
            if std::fs::rename(dir.join("files").join(&name), &to).is_ok() {
                let _ = self.db.lock().expect("db").execute(
                    "INSERT OR REPLACE INTO file_trash (canvas_id, name, path, at) VALUES (?1, ?2, ?3, ?4)",
                    rusqlite::params![id, name, to.to_string_lossy(), crate::native::db::iso_now()],
                );
            }
        }
    }
}

fn error(status: u16, m: impl Into<String>) -> Response<Body> {
    reply(status, &json!({ "error": m.into() }))
}

/// `GET /api/canvases/:id/raw/*`.
pub async fn raw(State(e): State<Arc<Engine>>, Path((id, rel)): Path<(String, String)>, headers: HeaderMap) -> Response<Body> {
    let Some(folder) = tokio::task::spawn_blocking({
        let e = e.clone();
        let id = id.clone();
        move || e.canvas_folder(&id)
    })
    .await
    .ok()
    .flatten() else {
        return error(404, not_found(&id));
    };
    let dir = e.config.library.join(&folder);
    let Some(abs) = canvas_file_path(&dir, &rel).filter(|p| p.file_name().is_some_and(|n| n != format::MANIFEST)) else {
        return error(404, "not found");
    };
    let mut found = tokio::fs::metadata(&abs).await.ok();
    if found.is_none() {
        use crate::native::host::blobs::{Fetched, still_coming};
        match e.fetch_missing_canvas_file(&id, &rel).await {
            Fetched::Waiting => return still_coming(),
            Fetched::Fetched => found = tokio::fs::metadata(&abs).await.ok(),
            Fetched::None => {}
        }
    }
    let Some(meta) = found else {
        return error(404, "not found");
    };
    if !meta.is_file() {
        return error(404, "not found");
    }
    let ext = extension_of(&abs.to_string_lossy(), None);
    let modified = crate::web::http_date(meta.modified().unwrap_or(SystemTime::UNIX_EPOCH));
    let name = abs.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let encoded: String = name
        .bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
                (b as char).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect();
    let mut r = Response::new(Body::empty());
    let h = r.headers_mut();
    h.insert(header::CONTENT_TYPE, HeaderValue::from_static(mime_of(&ext)));
    h.insert(header::CONTENT_LENGTH, HeaderValue::from(meta.len()));
    h.insert(header::LAST_MODIFIED, HeaderValue::from_str(&modified).expect("a date"));
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("private, no-cache"));
    h.insert("x-content-type-options", HeaderValue::from_static("nosniff"));
    h.insert(
        "content-security-policy",
        HeaderValue::from_static("sandbox; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'"),
    );
    let disposition = format!(
        "{}; filename*=UTF-8''{encoded}",
        if INLINE.contains(&ext.as_str()) { "inline" } else { "attachment" }
    );
    h.insert(header::CONTENT_DISPOSITION, HeaderValue::from_str(&disposition).expect("ascii"));
    if headers.get(header::IF_MODIFIED_SINCE).and_then(|v| v.to_str().ok()) == Some(modified.as_str()) {
        *r.status_mut() = axum::http::StatusCode::NOT_MODIFIED;
        return r;
    }
    match tokio::fs::read(&abs).await {
        Ok(bytes) => *r.body_mut() = Body::from(bytes),
        Err(_) => return error(404, "not found"),
    }
    r
}

/// `POST /api/canvases/:id/files?node=<id>[&inline=1]`: one file, stored, described.
pub async fn upload(
    State(e): State<Arc<Engine>>,
    Path(id): Path<String>,
    Query(q): Query<HashMap<String, String>>,
    multipart: Result<Multipart, axum::extract::multipart::MultipartRejection>,
) -> Response<Body> {
    let folder = {
        let e = e.clone();
        let id = id.clone();
        tokio::task::spawn_blocking(move || e.canvas_folder(&id)).await.ok().flatten()
    };
    // An early answer reads the request first: closing on a client still sending resets it
    async fn drained(multipart: Result<Multipart, axum::extract::multipart::MultipartRejection>, r: Response<Body>) -> Response<Body> {
        if let Ok(mut m) = multipart {
            while let Ok(Some(mut f)) = m.next_field().await {
                while let Ok(Some(_)) = f.chunk().await {}
            }
        }
        r
    }
    let Some(folder) = folder else {
        return drained(multipart, error(404, not_found(&id))).await;
    };
    let node = q.get("node").cloned().unwrap_or_default();
    if !crate::native::text::is_safe_id(&node) {
        return drained(multipart, error(400, "Missing or bad ?node=")).await;
    }
    let limit = crate::native::settings::get(&e.db.lock().expect("db"), &e.config)["maxUploadMb"]
        .as_u64()
        .unwrap_or(100)
        * 1_000_000;
    let Ok(mut multipart) = multipart else {
        return reply(
            406,
            &json!({ "statusCode": 406, "code": "FST_INVALID_MULTIPART_CONTENT_TYPE", "error": "Not Acceptable", "message": "the request is not multipart" }),
        );
    };
    let Ok(Some(mut field)) = multipart.next_field().await else {
        return error(400, "No file");
    };
    let name = field.file_name().unwrap_or("").to_string();
    let mime = field.content_type().map(str::to_string);
    let ext = extension_of(&name, mime.as_deref());
    let dir = e.config.library.join(&folder);
    let files = dir.join("files");
    if tokio::fs::create_dir_all(&files).await.is_err() {
        return error(500, "Can't write the file");
    }
    let tmp = files.join(format!("{node}.{ext}.upload"));
    let mut size: u64 = 0;
    let mut out = match tokio::fs::File::create(&tmp).await {
        Ok(f) => f,
        Err(_) => return error(500, "Can't write the file"),
    };
    use tokio::io::AsyncWriteExt;
    loop {
        match field.chunk().await {
            Ok(Some(chunk)) => {
                size += chunk.len() as u64;
                if size > limit {
                    drop(out);
                    let _ = tokio::fs::remove_file(&tmp).await;
                    return error(413, format!("Files can be at most {} MB", (limit as f64 / 1e6).round()));
                }
                if out.write_all(&chunk).await.is_err() {
                    return error(500, "Can't write the file");
                }
            }
            Ok(None) => break,
            Err(_) => return error(400, "No file"),
        }
    }
    let _ = out.flush().await;
    drop(out);
    let keep = format!("{node}.{ext}");
    for entry in std::fs::read_dir(&files).into_iter().flatten().flatten() {
        let n = entry.file_name().to_string_lossy().into_owned();
        if n.starts_with(&format!("{node}.")) && n != keep && !n.ends_with(".upload") {
            let _ = std::fs::remove_file(entry.path());
        }
    }
    if tokio::fs::rename(&tmp, files.join(&keep)).await.is_err() {
        return error(500, "Can't write the file");
    }
    let thumb = q.get("inline").map(String::as_str) != Some("1");
    let described = tokio::task::spawn_blocking(move || describe_file(&dir, &node, &ext, &name, size, thumb))
        .await
        .unwrap_or(Value::Null);
    reply(200, &described)
}

impl Engine {
    /// `ActivityStore.touch`: a minute of editing, counted once per canvas and person per clock minute.
    pub fn touch_activity(&self, canvas: &str, user_id: &str, name: &str) {
        let now = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).unwrap_or_default();
        let minute = now.as_secs() / 60;
        let key = format!("{canvas}|{user_id}");
        {
            let mut counted = self.activity_counted.lock().expect("activity");
            if counted.get(&key) == Some(&minute) {
                return;
            }
            counted.insert(key, minute);
        }
        let at = crate::native::db::iso_now();
        let _ = self.db.lock().expect("db").execute(
            "INSERT INTO activity (canvas_id, user_id, user_name, day, minutes, last_at) VALUES (?1, ?2, ?3, ?4, 1, ?5)
             ON CONFLICT (canvas_id, user_id, day) DO UPDATE SET minutes = minutes + 1, user_name = excluded.user_name, last_at = excluded.last_at",
            rusqlite::params![canvas, user_id, name, &at[..10], at],
        );
    }

    /// `HeightStore.report`: notes' measured heights from a window (`{t:'heights', h, all?}`).
    pub fn report_heights(&self, canvas: &str, payload: &str) {
        let Ok(v) = serde_json::from_str::<Value>(payload) else { return };
        let Some(h) = v.get("h").and_then(Value::as_object) else { return };
        let live: HashSet<String> = self
            .docs
            .get(&format!("canvas:{canvas}"))
            .map(|d| {
                let doc = &d.lock().expect("doc").doc;
                let nodes = doc.get_or_insert_map("nodes");
                yrs::Map::keys(&nodes, &yrs::Transact::transact(doc)).map(str::to_string).collect()
            })
            .unwrap_or_default();
        let kept: Map<String, Value> = h
            .iter()
            .take(5000)
            .filter(|(k, v)| k.encode_utf16().count() <= 80 && v.as_f64().is_some_and(|f| f.is_finite() && (0.0..=20_000.0).contains(&f)) && live.contains(*k))
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect();
        let at = crate::native::db::iso_now();
        let db = self.db.lock().expect("db");
        let _ = db.execute_batch("BEGIN");
        if v.get("all")
            .is_some_and(|a| a.as_bool() == Some(true) || a.as_f64().is_some_and(|n| n != 0.0) || a.as_str().is_some_and(|s| !s.is_empty()))
        {
            let stored: Vec<String> = db
                .prepare("SELECT node_id FROM idx.node_height WHERE canvas_id = ?1")
                .and_then(|mut st| st.query_map([canvas], |r| r.get::<_, String>(0)).map(|r| r.flatten().collect()))
                .unwrap_or_default();
            for n in stored.into_iter().filter(|n| !kept.contains_key(n)) {
                let _ = db.execute("DELETE FROM idx.node_height WHERE canvas_id = ?1 AND node_id = ?2", [canvas, &n]);
            }
        }
        for (k, v) in &kept {
            let h = (v.as_f64().unwrap_or(0.0) + 0.5).floor() as i64;
            let _ = db.execute(
                "INSERT INTO idx.node_height (canvas_id, node_id, h, at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (canvas_id, node_id) DO UPDATE SET h = excluded.h, at = excluded.at",
                rusqlite::params![canvas, k, h, at],
            );
        }
        let _ = db.execute_batch("COMMIT");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extensions_and_types_as_the_typescript_engine_has_them() {
        assert_eq!(extension_of("Wide picture.PNG", None), "png");
        assert_eq!(extension_of("README", Some("text/plain")), "txt");
        assert_eq!(extension_of("x", Some("application/x-nope")), "bin");
        assert_eq!(mime_of("md"), "text/markdown; charset=utf-8");
        assert!(canvas_file_path(FsPath::new("/c"), "files/.hidden").is_none());
        assert!(canvas_file_path(FsPath::new("/c"), "../x").is_none());
    }

    #[test]
    fn a_picture_gets_a_thumbnail_at_most_640_wide() {
        let d = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(d.path().join("files")).unwrap();
        image::RgbImage::from_pixel(800, 400, image::Rgb([128, 128, 128]))
            .save(d.path().join("files/P.png"))
            .unwrap();
        let v = describe_file(d.path(), "P", "png", "a\u{1}b.png", 10, true);
        assert_eq!(v["file"]["thumbnailPath"], "files/P-thumb.webp");
        assert_eq!(v["file"]["thumbnailAspectRatio"], 2);
        assert_eq!(v["file"]["fileName"], "ab.png");
        let t = image::open(d.path().join("files/P-thumb.webp")).unwrap();
        assert_eq!((t.width(), t.height()), (640, 320));
    }

    #[test]
    fn an_avif_picture_gets_its_thumbnail_too() {
        let d = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(d.path().join("files")).unwrap();
        std::fs::write(d.path().join("files/A.avif"), include_bytes!("../../../tests/fixtures/split.avif")).unwrap();
        let v = describe_file(d.path(), "A", "avif", "a.avif", 10, true);
        assert_eq!(v["file"]["thumbnailPath"], "files/A-thumb.webp");
        assert_eq!(v["file"]["thumbnailAspectRatio"], 1.5);
        let t = image::open(d.path().join("files/A-thumb.webp")).unwrap();
        assert_eq!((t.width(), t.height()), (48, 32));
    }

    #[test]
    fn references_are_found_in_bodies_and_blocks() {
        let doc = FolderDoc {
            manifest: format::decode_manifest(
                &json!({ "blocks": [{ "id": "F", "type": "file", "content": "files/F.png", "file": { "thumbnailPath": "files/F-thumb.webp" } }] }),
                "x",
            )
            .unwrap(),
            bodies: [("N".to_string(), "![a](files/pic.v2.png) and xfiles/no.png".to_string())].into(),
        };
        let r = referenced(FsPath::new("/none"), &doc);
        assert!(r.contains("files/pic.v2.png") && r.contains("files/F.png") && r.contains("files/F-thumb.webp"));
        assert!(!r.contains("files/no.png"));
    }
}
