//! Canvas and comment files as content-addressed blobs: on disk once by SHA-256
//! (`blobs/<ab>/<hash>`), with an index of which project holds which. A file never changes once stored. A project reaches only its own.

use crate::access::http::{Answer, Call, Shared, json_response, role_in};
use crate::access::{AccessError, Result};
use crate::base::db::Db;
use crate::base::now_iso;
use axum::body::Body;
use axum::extract::{Path, State};
use axum::http::header;
use axum::response::{IntoResponse, Response};
use futures_util::StreamExt;
use rusqlite::{OptionalExtension, params};
use serde::Serialize;
use serde_json::json;
use sha2::{Digest, Sha256};
use std::path::PathBuf;
use tokio::io::AsyncWriteExt;

pub fn hash_ok(hash: &str) -> bool {
    hash.len() == 64 && hash.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct BlobInfo {
    pub hash: String,
    pub size: i64,
}

#[derive(Clone)]
pub struct BlobStore {
    pub dir: PathBuf,
    pub max_bytes: u64,
    db: Db,
}

fn bad(message: &str, status: u16) -> AccessError {
    AccessError::status(message, status)
}

impl BlobStore {
    pub fn new(db: Db, dir: PathBuf, max_bytes: u64) -> Self {
        Self { dir, max_bytes, db }
    }

    pub fn path_of(&self, hash: &str) -> Result<PathBuf> {
        if !hash_ok(hash) {
            return Err(bad("A blob is named by its SHA-256, in lowercase hex", 400));
        }
        Ok(self.dir.join(&hash[..2]).join(hash))
    }

    pub fn has(&self, project_id: &str, hash: &str) -> Result<bool> {
        Ok(self
            .db
            .lock()
            .query_row("SELECT 1 FROM blob WHERE project_id = ? AND hash = ?", params![project_id, hash], |_| Ok(()))
            .optional()?
            .is_some())
    }

    pub fn list(&self, project_id: &str) -> Result<Vec<BlobInfo>> {
        let c = self.db.lock();
        let mut q = c.prepare("SELECT hash, size FROM blob WHERE project_id = ? ORDER BY hash")?;
        let rows = q.query_map([project_id], |r| {
            Ok(BlobInfo {
                hash: r.get(0)?,
                size: r.get(1)?,
            })
        })?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    /// A project's blob on disk, or None.
    pub fn open(&self, project_id: &str, hash: &str) -> Result<Option<(PathBuf, u64)>> {
        if !hash_ok(hash) || !self.has(project_id, hash)? {
            return Ok(None);
        }
        let file = self.path_of(hash)?;
        Ok(std::fs::metadata(&file).ok().map(|m| (file, m.len())))
    }

    /// Stores bytes under their hash for a project. Always reads the whole body: holding a hash isn't holding the file.
    pub async fn put(&self, project_id: &str, hash: &str, body: Body, by: &str) -> Result<(BlobInfo, bool)> {
        let file = self.path_of(hash)?;
        let tmp_dir = self.dir.join(".tmp");
        crate::base::lock::make_private_dir(&tmp_dir).map_err(|e| bad(&e.to_string(), 500))?;
        let tmp = tmp_dir.join(uuid::Uuid::new_v4().to_string());
        let written = self.write(&tmp, &file, hash, body).await;
        let size = match written {
            Ok(size) => size,
            Err(e) => {
                let _ = tokio::fs::remove_file(&tmp).await;
                return Err(e);
            }
        };
        let created = self.db.lock().execute(
            "INSERT INTO blob (project_id, hash, size, added_by, added_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING",
            params![project_id, hash, size, by, now_iso()],
        )? > 0;
        Ok((BlobInfo { hash: hash.to_string(), size }, created))
    }

    async fn write(&self, tmp: &PathBuf, file: &PathBuf, hash: &str, body: Body) -> Result<i64> {
        let io = |e: std::io::Error| bad(&e.to_string(), 500);
        let mut out = open_private(tmp).await.map_err(io)?;
        let mut sha = Sha256::new();
        let mut size: u64 = 0;
        let mut stream = body.into_data_stream();
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|e| bad(&e.to_string(), 400))?;
            size += chunk.len() as u64;
            if size > self.max_bytes {
                return Err(bad(&format!("Files can be at most {} MB", (self.max_bytes as f64 / 1e6).round()), 413));
            }
            sha.update(&chunk);
            out.write_all(&chunk).await.map_err(io)?;
        }
        out.flush().await.map_err(io)?;
        drop(out);
        if hex::encode(sha.finalize()) != hash {
            return Err(bad("The bytes don't match their hash", 400));
        }
        if file.exists() {
            tokio::fs::remove_file(tmp).await.map_err(io)?;
        } else {
            if let Some(dir) = file.parent() {
                crate::base::lock::make_private_dir(dir).map_err(io)?;
            }
            tokio::fs::rename(tmp, file).await.map_err(io)?;
        }
        Ok(size as i64)
    }

    /// Every blob the index names, once each.
    pub fn indexed(&self) -> Result<Vec<BlobInfo>> {
        let c = self.db.lock();
        let mut q = c.prepare("SELECT hash, MAX(size) FROM blob GROUP BY hash ORDER BY hash")?;
        let rows = q.query_map([], |r| {
            Ok(BlobInfo {
                hash: r.get(0)?,
                size: r.get(1)?,
            })
        })?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    /// Deletes the files of these hashes that no project indexes any more (after a purge).
    pub fn remove_unused(&self, hashes: &[String]) -> Result<usize> {
        let mut removed = 0;
        for hash in hashes {
            if !hash_ok(hash)
                || self
                    .db
                    .lock()
                    .query_row("SELECT 1 FROM blob WHERE hash = ?", [hash], |_| Ok(()))
                    .optional()?
                    .is_some()
            {
                continue;
            }
            let _ = std::fs::remove_file(self.path_of(hash)?);
            removed += 1;
        }
        Ok(removed)
    }

    /// Files on disk: how many and their bytes.
    pub fn usage(&self) -> (u64, u64) {
        let (mut count, mut bytes) = (0, 0);
        let Ok(subs) = std::fs::read_dir(&self.dir) else { return (0, 0) };
        for sub in subs.flatten() {
            if !sub.file_type().is_ok_and(|t| t.is_dir()) || sub.file_name().len() != 2 {
                continue;
            }
            for f in std::fs::read_dir(sub.path()).into_iter().flatten().flatten() {
                count += 1;
                bytes += f.metadata().map(|m| m.len()).unwrap_or(0);
            }
        }
        (count, bytes)
    }

    /// Removes half-written uploads (a crash mid-upload).
    pub fn clear_partial(&self) {
        let _ = std::fs::remove_dir_all(self.dir.join(".tmp"));
    }
}

async fn open_private(path: &PathBuf) -> std::io::Result<tokio::fs::File> {
    let mut o = tokio::fs::OpenOptions::new();
    o.write(true).create_new(true);
    #[cfg(unix)]
    o.mode(0o600);
    o.open(path).await
}

// --- Routes: members read, editors and owners upload (raw bytes, named by their SHA-256) ---

fn scoped(host: &Shared, call: &mut Call) -> Result<crate::access::auth::HostUser> {
    call.same_origin(host.url.as_deref())?;
    call.signed_in(host)
}

pub async fn list_route(State(host): State<Shared>, Path(id): Path<String>, mut call: Call) -> Answer {
    let me = scoped(&host, &mut call)?;
    role_in(&host, &me, &id, "viewer")?;
    Ok(json_response(200, json!({ "blobs": host.blobs.list(&id)? })))
}

pub async fn get_route(State(host): State<Shared>, Path((id, hash)): Path<(String, String)>, mut call: Call) -> Answer {
    let me = scoped(&host, &mut call)?;
    role_in(&host, &me, &id, "viewer")?;
    let Some((file, size)) = host.blobs.open(&id, &hash)? else {
        return Err(AccessError::status("No such file in this project", 404));
    };
    let f = tokio::fs::File::open(&file)
        .await
        .map_err(|_| AccessError::status("No such file in this project", 404))?;
    let mut res: Response = Body::from_stream(tokio_util_stream(f)).into_response();
    let h = res.headers_mut();
    h.insert(header::CONTENT_TYPE, "application/octet-stream".parse().expect("header"));
    h.insert(header::CONTENT_LENGTH, size.into());
    h.insert(header::CONTENT_DISPOSITION, "attachment".parse().expect("header"));
    h.insert(header::CONTENT_SECURITY_POLICY, "default-src 'none'; sandbox".parse().expect("header"));
    Ok(res)
}

/// A file as a stream of chunks.
fn tokio_util_stream(mut f: tokio::fs::File) -> impl futures_util::Stream<Item = std::io::Result<Vec<u8>>> {
    use tokio::io::AsyncReadExt;
    async_stream(move |tx| async move {
        loop {
            let mut buf = vec![0u8; 64 * 1024];
            match f.read(&mut buf).await {
                Ok(0) => break,
                Ok(n) => {
                    buf.truncate(n);
                    if tx.send(Ok(buf)).await.is_err() {
                        break;
                    }
                }
                Err(e) => {
                    let _ = tx.send(Err(e)).await;
                    break;
                }
            }
        }
    })
}

fn async_stream<T: Send + 'static, F: std::future::Future<Output = ()> + Send + 'static>(
    make: impl FnOnce(tokio::sync::mpsc::Sender<T>) -> F,
) -> impl futures_util::Stream<Item = T> {
    let (tx, mut rx) = tokio::sync::mpsc::channel(4);
    tokio::spawn(make(tx));
    futures_util::stream::poll_fn(move |cx| rx.poll_recv(cx))
}

pub async fn put_route(State(host): State<Shared>, Path((id, hash)): Path<(String, String)>, mut call: Call) -> Answer {
    let me = scoped(&host, &mut call)?;
    let kind = call
        .headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_lowercase();
    let octet = kind
        .strip_prefix("application/octet-stream")
        .is_some_and(|rest| !rest.starts_with(|c: char| c.is_ascii_alphanumeric() || c == '_'));
    // Fastify's parsers run before the route: a body of a type it has no parser for is refused there
    let base = kind.split(';').next().unwrap_or("").trim();
    let has_body = call.headers.get(header::CONTENT_LENGTH).is_some_and(|v| v != "0") || call.headers.get(header::TRANSFER_ENCODING).is_some();
    if !octet && has_body && !base.is_empty() && base != "application/json" && base != "text/plain" {
        return Err(AccessError::status(format!("Unsupported Media Type: {base}"), 415));
    }
    role_in(&host, &me, &id, "editor")?;
    if !octet {
        return Err(AccessError::status("Send the bytes as application/octet-stream", 415));
    }
    let length: u64 = call
        .headers
        .get(header::CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    let max = host.blobs.max_bytes;
    if length > max {
        return Err(AccessError::status(format!("Files can be at most {} MB", (max as f64 / 1e6).round()), 413));
    }
    let (info, created) = host.blobs.put(&id, &hash, call.take_body(), &me.id).await?;
    Ok(json_response(if created { 201 } else { 200 }, json!({ "hash": info.hash, "size": info.size })))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sha(b: &[u8]) -> String {
        crate::base::sha256_hex(b)
    }

    #[tokio::test]
    async fn blobs_by_hash_per_project() {
        let dir = tempfile::tempdir().unwrap();
        let db = crate::base::db::memory();
        db.lock().execute_batch("INSERT INTO team (id, name, created_at) VALUES ('t', 'T', 'x'); INSERT INTO project (id, name, created_at, team_id) VALUES ('p1', 'P', 'x', 't'), ('p2', 'Q', 'x', 't');").unwrap();
        let blobs = BlobStore::new(db, dir.path().join("blobs"), 10);
        let h = sha(b"hello");
        let (info, created) = blobs.put("p1", &h, Body::from("hello"), "u").await.unwrap();
        assert_eq!((info.size, created), (5, true));
        assert!(!blobs.put("p1", &h, Body::from("hello"), "u").await.unwrap().1);
        assert!(blobs.open("p1", &h).unwrap().is_some());
        assert!(blobs.open("p2", &h).unwrap().is_none(), "a project reaches only its own");
        assert_eq!(blobs.put("p2", &h, Body::from("other"), "u").await.unwrap_err().status, 400);
        assert_eq!(
            blobs
                .put("p2", &sha(b"0123456789ab"), Body::from("0123456789ab"), "u")
                .await
                .unwrap_err()
                .status,
            413
        );
        assert_eq!(blobs.put("p2", "XYZ", Body::from("x"), "u").await.unwrap_err().status, 400);
        assert_eq!(blobs.usage(), (1, 5));
        assert!(!dir.path().join("blobs/.tmp").read_dir().unwrap().any(|_| true), "no partial files left");
        assert_eq!(blobs.remove_unused(std::slice::from_ref(&h)).unwrap(), 0, "still indexed");
    }
}
