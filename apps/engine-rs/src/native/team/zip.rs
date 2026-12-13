//! Zips as `canvases/transfer.ts` reads and makes them: a zip's files within limits, without folders and macOS litter, and
//! entries (a folder on disk, walked without dotfiles and unfinished uploads, or bytes made here) packed, already-compressed
//! files stored as they are.

use std::io::{Read, Write};
use std::path::{Path, PathBuf};

pub struct ImportFile {
    pub path: String,
    pub data: Vec<u8>,
}

/// One zip entry.
pub enum Entry {
    Dir { name: String, dir: PathBuf },
    Data { name: String, data: Vec<u8> },
}

pub enum UnzipError {
    /// `ImportTooLarge`.
    TooLarge(String),
    Bad(String),
}

impl UnzipError {
    pub fn message(&self) -> &str {
        match self {
            UnzipError::TooLarge(m) | UnzipError::Bad(m) => m,
        }
    }
}

/// `posix`: slashes forward, none leading.
pub fn posix(p: &str) -> String {
    p.replace('\\', "/").trim_start_matches('/').to_string()
}

/// `unzipLimited`: the claimed sizes are checked before anything is inflated.
pub fn unzip_limited(zip: &[u8], bytes: u64, files: usize) -> Result<Vec<ImportFile>, UnzipError> {
    fn bad<E>(_: E) -> UnzipError {
        UnzipError::Bad("invalid zip data".into())
    }
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(zip)).map_err(bad)?;
    let (mut total, mut count) = (0u64, 0usize);
    for i in 0..archive.len() {
        let size = archive.by_index_raw(i).map_err(bad)?.size();
        total = total.saturating_add(size);
        count += 1;
        if total > bytes || count > files {
            return Err(UnzipError::TooLarge(format!(
                "it unpacks to more than {} MB or {files} files",
                (bytes as f64 / 1e6).round()
            )));
        }
    }
    let mut out = Vec::new();
    for i in 0..archive.len() {
        let mut f = archive.by_index(i).map_err(bad)?;
        let Ok(name) = f.name().map(|n| n.to_string()) else { continue };
        if name.ends_with('/') || name.split('/').any(|s| s == "__MACOSX" || s == ".DS_Store") {
            continue;
        }
        let size = f.size();
        let mut data = Vec::with_capacity(size.min(1 << 24) as usize);
        f.by_ref().take(size.saturating_add(1)).read_to_end(&mut data).map_err(bad)?;
        out.push(ImportFile { path: posix(&name), data });
    }
    Ok(out)
}

/// A folder's files by path inside it, in name order, without dotfiles and `.upload` files.
fn walk(dir: &Path, base: &str, out: &mut Vec<(String, PathBuf)>) {
    let mut entries: Vec<_> = std::fs::read_dir(dir).into_iter().flatten().flatten().collect();
    entries.sort_by_key(|e| e.file_name());
    for e in entries {
        let name = e.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') || name.ends_with(".upload") {
            continue;
        }
        let rel = if base.is_empty() { name } else { format!("{base}/{name}") };
        match e.file_type() {
            Ok(t) if t.is_dir() => walk(&e.path(), &rel, out),
            Ok(t) if t.is_file() => out.push((rel, e.path())),
            _ => {}
        }
    }
}

fn already_packed(name: &str) -> bool {
    let lower = name.to_lowercase();
    ["png", "jpg", "jpeg", "gif", "webp", "avif", "mp4", "webm", "mp3", "m4a", "zip", "pdf"]
        .iter()
        .any(|e| lower.ends_with(&format!(".{e}")))
}

/// `zipEntries`: the entries as one zip.
pub fn pack(entries: &[Entry]) -> std::io::Result<Vec<u8>> {
    let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let fail = |e: zip::result::ZipError| std::io::Error::other(e.to_string());
    let mut add = |name: &str, data: &mut dyn Read| -> std::io::Result<()> {
        use zip::CompressionMethod::{Deflated, Stored};
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(if already_packed(name) { Stored } else { Deflated })
            .compression_level(if already_packed(name) { None } else { Some(6) });
        zip.start_file(name, options).map_err(fail)?;
        std::io::copy(data, &mut zip)?;
        Ok(())
    };
    for e in entries {
        match e {
            Entry::Data { name, data } => add(name, &mut data.as_slice())?,
            Entry::Dir { name, dir } => {
                let mut files = Vec::new();
                walk(dir, "", &mut files);
                for (rel, abs) in files {
                    add(&format!("{name}/{rel}"), &mut std::fs::File::open(abs)?)?;
                }
            }
        }
    }
    zip.flush()?;
    Ok(zip.finish().map_err(fail)?.into_inner())
}
