//! Pictures and PDFs on comments (`comment-files.ts`): pictures are cleaned on upload (turned upright, metadata dropped,
//! WebP, at most 2576 px on the long edge) and kept in `<data>/comment-files/<canvas>/<id>.webp`; PDFs are read once and
//! kept as sent, as `<id>.pdf`. Uploaded first, then taken by a comment (its row moves into the project doc, `take`);
//! unsent ones go after a day. Their bytes live and die with their comment.
//!
//! Host blobs (a later step): every path goes through `abs`, and a comment's files carry their SHA-256 already, so
//! fetching a missing one from the host plugs in where `get_file` finds no bytes.

use super::doc::{ALT_MAX, DocFile};
use super::pdf::{is_pdf_bytes, read_pdf};
use crate::native::canvas::format::jnum;
use crate::native::media::images::picture_kind;
use crate::native::text::{is_safe_id, slice16};
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};

pub const PICTURE_BYTES: usize = 10_000_000;
pub const PDF_BYTES: usize = 20_000_000;
pub const LONG_EDGE: u32 = 2576;
pub const PDF_MIME: &str = "application/pdf";
const UNSENT: std::time::Duration = std::time::Duration::from_secs(86_400);
const MAX_PIXELS: u64 = 60_000_000;

/// A refusal with the status the route answers.
#[derive(Debug)]
pub struct PictureError(pub u16, pub String);

fn refuse<T>(status: u16, m: impl Into<String>) -> Result<T, PictureError> {
    Err(PictureError(status, m.into()))
}

/// A row of `comment_file`.
#[derive(Debug, Clone)]
pub struct Row {
    pub id: String,
    pub canvas_id: String,
    pub comment_id: Option<String>,
    pub uploader: String,
    pub name: String,
    pub mime: String,
    pub bytes: i64,
    pub width: i64,
    pub height: i64,
    pub alt: Option<String>,
    pub pages: Option<i64>,
}

pub(crate) const COLUMNS: &str = "id, canvas_id, comment_id, uploader, name, mime, bytes, width, height, alt, pages";

pub(crate) fn row_of(r: &rusqlite::Row) -> rusqlite::Result<Row> {
    Ok(Row {
        id: r.get(0)?,
        canvas_id: r.get(1)?,
        comment_id: r.get(2)?,
        uploader: r.get(3)?,
        name: r.get(4)?,
        mime: r.get(5)?,
        bytes: r.get(6)?,
        width: r.get(7)?,
        height: r.get(8)?,
        alt: r.get(9)?,
        pages: r.get(10)?,
    })
}

fn row(db: &Connection, sql: &str, args: impl rusqlite::Params) -> Option<Row> {
    db.query_row(&format!("SELECT {COLUMNS} FROM comment_file WHERE {sql}"), args, row_of)
        .optional()
        .ok()
        .flatten()
}

/// `toFile`: what the API says of a file.
pub fn to_file(r: &Row) -> Value {
    let mut o = serde_json::Map::new();
    o.insert("id".into(), json!(r.id));
    o.insert("name".into(), json!(r.name));
    o.insert("mime".into(), json!(r.mime));
    for (k, v) in [("bytes", r.bytes), ("width", r.width), ("height", r.height)] {
        o.insert(k.into(), jnum(v as f64));
    }
    if let Some(a) = r.alt.as_ref().filter(|a| !a.is_empty()) {
        o.insert("alt".into(), json!(a));
    }
    if let Some(p) = r.pages.filter(|p| *p != 0) {
        o.insert("pages".into(), jnum(p as f64));
    }
    Value::Object(o)
}

fn doc_file(r: &Row, sha256: String) -> DocFile {
    let mut f = to_file(r).as_object().cloned().unwrap_or_default();
    // the hash sits second, as core's `checkFile` writes it
    let mut o = serde_json::Map::new();
    o.insert("id".into(), json!(r.id));
    o.insert("sha256".into(), json!(sha256));
    f.remove("id");
    o.extend(f);
    o
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

pub fn sha256_hex(data: &[u8]) -> String {
    hex(&Sha256::digest(data))
}

/// Where a file's bytes are.
pub fn abs(dir: &Path, canvas: &str, id: &str, mime: &str) -> Result<PathBuf, PictureError> {
    if !is_safe_id(canvas) || !is_safe_id(id) {
        return refuse(400, "Bad picture id");
    }
    Ok(dir.join(canvas).join(format!("{id}.{}", if mime == PDF_MIME { "pdf" } else { "webp" })))
}

/// `cleanPicture`: upright, no EXIF, GPS or XMP, WebP, the long edge capped; screenshots and drawings (PNG, GIF) stay
/// lossless, photos are WebP at quality 88.
pub fn clean_picture(input: &[u8]) -> Result<(Vec<u8>, u32, u32), PictureError> {
    use image::ImageDecoder;
    let Some(kind) = picture_kind(input) else {
        return refuse(415, "Pictures can be PNG, JPEG, WebP or GIF");
    };
    let unreadable = || PictureError(415, "That picture couldn't be read".into());
    let reader = image::ImageReader::new(std::io::Cursor::new(input))
        .with_guessed_format()
        .map_err(|_| unreadable())?;
    let mut decoder = reader.into_decoder().map_err(|_| unreadable())?;
    let (w, h) = decoder.dimensions();
    if u64::from(w) * u64::from(h) > MAX_PIXELS {
        return Err(unreadable());
    }
    let orientation = decoder.orientation().map_err(|_| unreadable())?;
    let mut img = image::DynamicImage::from_decoder(decoder).map_err(|_| unreadable())?;
    img.apply_orientation(orientation);
    let (w, h) = (img.width(), img.height());
    if w.max(h) > LONG_EDGE {
        let scale = f64::from(LONG_EDGE) / f64::from(w.max(h));
        let (nw, nh) = (((f64::from(w) * scale).round() as u32).max(1), ((f64::from(h) * scale).round() as u32).max(1));
        img = img.resize_exact(nw, nh, image::imageops::FilterType::Lanczos3);
    }
    let rgba = img.to_rgba8();
    let encoder = webp::Encoder::from_rgba(rgba.as_raw(), rgba.width(), rgba.height());
    let data = if kind == "png" || kind == "gif" {
        encoder.encode_lossless()
    } else {
        encoder.encode(88.0)
    };
    Ok((data.to_vec(), rgba.width(), rgba.height()))
}

/// `path.basename(name).replace(/\.[^.]*$/, '')` or the fallback, at most 120 characters.
fn base_name(name: &str, fallback: &str) -> String {
    let given = if name.is_empty() { fallback } else { name };
    let base = given.trim_end_matches('/').rsplit('/').next().unwrap_or("");
    let stem = match base.rfind('.') {
        Some(i) => &base[..i],
        None => base,
    };
    slice16(if stem.is_empty() { fallback } else { stem }, 120)
}

/// `upload`: cleans (a picture) or reads (a PDF) and keeps an upload, with its SHA-256; it stays unsent until a comment takes it.
pub fn upload(db: &Connection, dir: &Path, canvas: &str, uploader: &str, name: &str, input: &[u8]) -> Result<DocFile, PictureError> {
    let pdf = is_pdf_bytes(input);
    if pdf && input.len() > PDF_BYTES {
        return refuse(413, format!("PDFs can be at most {} MB", PDF_BYTES / 1_000_000));
    }
    if !pdf && picture_kind(input).is_none() {
        return refuse(415, "Files can be PNG, JPEG, WebP, GIF or PDF");
    }
    if !pdf && input.len() > PICTURE_BYTES {
        return refuse(413, format!("Pictures can be at most {} MB", PICTURE_BYTES / 1_000_000));
    }
    let (data, width, height, pages, mime, ext) = if pdf {
        let f = read_pdf(input).map_err(|m| PictureError(415, m))?;
        (input.to_vec(), f.width, f.height, Some(i64::from(f.pages)), PDF_MIME, "pdf")
    } else {
        let (d, w, h) = clean_picture(input)?;
        (d, i64::from(w), i64::from(h), None, "image/webp", "webp")
    };
    let id = uuid::Uuid::new_v4().to_string();
    let file = abs(dir, canvas, &id, mime)?;
    let io = |_: std::io::Error| PictureError(500, "Can't write the file".into());
    crate::native::data::private_dir(file.parent().expect("a folder")).map_err(io)?;
    std::fs::write(&file, &data).map_err(io)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o600));
    }
    let fallback = if pdf { "document" } else { "picture" };
    let stored = format!("{}.{ext}", base_name(name, fallback));
    db.execute(
        "INSERT INTO comment_file (id, canvas_id, comment_id, uploader, name, mime, bytes, width, height, alt, at, pages) VALUES (?1, ?2, NULL, ?3, ?4, ?5, ?6, ?7, ?8, NULL, ?9, ?10)",
        params![id, canvas, uploader, stored, mime, data.len() as i64, width, height, crate::native::db::iso_now(), pages],
    )
    .map_err(|e| PictureError(500, e.to_string()))?;
    let r = row(db, "id = ?1", [&id]).ok_or_else(|| PictureError(500, "Can't keep the file".into()))?;
    Ok(doc_file(&r, sha256_hex(&data)))
}

/// An upload or agent chat picture with its row here (not a doc's comment file).
pub fn holds(db: &Connection, id: &str) -> bool {
    row(db, "id = ?1", [id]).is_some()
}

/// How many of these uploads are PDFs.
pub fn pdf_count(db: &Connection, ids: &[String]) -> usize {
    ids.iter()
        .filter(|i| row(db, "id = ?1 AND mime = ?2", [i.as_str(), PDF_MIME]).is_some())
        .count()
}

/// Unsent pictures this person uploaded to this canvas, among `ids`.
pub fn unsent(db: &Connection, canvas: &str, uploader: &str, ids: &[String]) -> Vec<String> {
    ids.iter()
        .filter(|i| {
            row(
                db,
                "id = ?1 AND canvas_id = ?2 AND uploader = ?3 AND comment_id IS NULL",
                [i.as_str(), canvas, uploader],
            )
            .is_some()
        })
        .cloned()
        .collect()
}

/// `take`: a comment takes these uploads, each with its description: their rows leave for the project doc (with each file's SHA-256), the bytes stay.
pub fn take(db: &Connection, dir: &Path, canvas: &str, files: &[(String, Option<String>)]) -> Vec<DocFile> {
    let mut out = vec![];
    for (id, alt) in files {
        let Some(mut r) = row(db, "id = ?1 AND canvas_id = ?2 AND comment_id IS NULL", [id.as_str(), canvas]) else {
            continue;
        };
        let Ok(path) = abs(dir, canvas, &r.id, &r.mime) else { continue };
        let Ok(bytes) = std::fs::read(path) else { continue };
        let alt = alt
            .as_deref()
            .map(|a| slice16(crate::native::text::js_trim(a), ALT_MAX))
            .filter(|a| !a.is_empty());
        r.alt = alt;
        out.push(doc_file(&r, sha256_hex(&bytes)));
    }
    for f in &out {
        let _ = db.execute("DELETE FROM comment_file WHERE id = ?1", [f.get("id").and_then(Value::as_str)]);
    }
    out
}

/// Uploads a comment written straight into its doc carries (the web app): they're sent now, not swept as unsent.
pub fn claim(db: &Connection, canvas: &str, ids: &[String]) {
    for id in ids {
        let _ = db.execute(
            "DELETE FROM comment_file WHERE id = ?1 AND canvas_id = ?2 AND comment_id IS NULL",
            params![id, canvas],
        );
    }
}

/// The bytes of files that left their comment (or went with it).
pub fn drop_bytes(dir: &Path, canvas: &str, files: &[(String, String)]) {
    for (id, mime) in files {
        if let Ok(p) = abs(dir, canvas, id, mime) {
            let _ = std::fs::remove_file(p);
        }
    }
}

/// One upload on a canvas with where its bytes are; unsent ones only for their uploader.
pub struct Found {
    pub row: Row,
    pub abs: PathBuf,
}

/// `get`.
pub fn get_file(db: &Connection, dir: &Path, canvas: &str, id: &str, viewer: &str) -> Option<Found> {
    let r = row(db, "id = ?1 AND canvas_id = ?2", [id, canvas])?;
    if r.comment_id.is_none() && r.uploader != viewer {
        return None;
    }
    let abs = abs(dir, canvas, id, &r.mime).ok()?;
    Some(Found { row: r, abs })
}

/// `remove`.
pub fn remove(db: &Connection, dir: &Path, canvas: &str, id: &str) {
    let mime: Option<String> = db
        .query_row("SELECT mime FROM comment_file WHERE id = ?1 AND canvas_id = ?2", [id, canvas], |r| r.get(0))
        .optional()
        .ok()
        .flatten();
    let _ = db.execute("DELETE FROM comment_file WHERE id = ?1 AND canvas_id = ?2", [id, canvas]);
    if let Ok(p) = abs(dir, canvas, id, mime.as_deref().unwrap_or("image/webp")) {
        let _ = std::fs::remove_file(p);
    }
}

/// `sweepUnsent`: uploads no comment took within a day.
pub fn sweep_unsent(db: &Connection, dir: &Path) -> usize {
    let before = crate::native::db::iso(std::time::SystemTime::now() - UNSENT);
    let old: Vec<(String, String)> = db
        .prepare("SELECT id, canvas_id FROM comment_file WHERE comment_id IS NULL AND at < ?1")
        .and_then(|mut st| st.query_map([&before], |r| Ok((r.get(0)?, r.get(1)?)))?.collect())
        .unwrap_or_default();
    for (id, canvas) in &old {
        remove(db, dir, canvas, id);
    }
    old.len()
}

/// A note moved to another canvas: its comments' files go along (`moveBytes`).
pub fn move_bytes(dir: &Path, from: &str, to: &str, files: &[(String, String)]) {
    if files.is_empty() || !is_safe_id(to) {
        return;
    }
    let target = dir.join(to);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        let _ = std::fs::DirBuilder::new().recursive(true).mode(0o700).create(&target);
    }
    #[cfg(not(unix))]
    let _ = std::fs::create_dir_all(&target);
    for (id, mime) in files {
        if let (Ok(a), Ok(b)) = (abs(dir, from, id, mime), abs(dir, to, id, mime)) {
            let _ = std::fs::rename(a, b);
        }
    }
}

/// A removed person's unsent uploads go; sent ones stay with their comments (`forgetUser`).
pub fn forget_user(db: &Connection, dir: &Path, user: &str) {
    let rows: Vec<(String, String)> = db
        .prepare("SELECT id, canvas_id FROM comment_file WHERE uploader = ?1 AND comment_id IS NULL")
        .and_then(|mut st| st.query_map([user], |r| Ok((r.get(0)?, r.get(1)?)))?.collect())
        .unwrap_or_default();
    for (id, canvas) in rows {
        remove(db, dir, &canvas, &id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn png(w: u32, h: u32) -> Vec<u8> {
        let img = image::RgbaImage::from_pixel(w, h, image::Rgba([32, 80, 224, 255]));
        let mut out = std::io::Cursor::new(vec![]);
        img.write_to(&mut out, image::ImageFormat::Png).unwrap();
        out.into_inner()
    }

    #[test]
    fn pictures_are_cleaned_and_capped() {
        let (data, w, h) = clean_picture(&png(3000, 1000)).unwrap();
        assert_eq!((w, h), (2576, 859));
        assert_eq!(picture_kind(&data), Some("webp"));
        assert_eq!(clean_picture(b"<svg xmlns='http://www.w3.org/2000/svg'/>").err().map(|e| e.0), Some(415));
        assert_eq!(
            clean_picture(&[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
                .err()
                .map(|e| e.1)
                .as_deref(),
            Some("That picture couldn't be read")
        );
    }

    #[test]
    fn names_lose_their_folders_and_extension() {
        assert_eq!(base_name("../../etc/photo.jpeg", "picture"), "photo");
        assert_eq!(base_name("", "picture"), "picture");
        assert_eq!(base_name(".png", "picture"), "picture");
        assert_eq!(base_name("a.b.c", "x"), "a.b");
    }
}
