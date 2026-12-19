//! Canvas files of hosted projects sync as blobs (`host/blob-sync.ts`): a canvas doc's `files` map names each file's
//! SHA-256, the bytes go through the host's `/api/projects/<p>/blobs`. Nothing is queued on disk: what to send is what
//! the docs name and this engine holds that the host hasn't confirmed, worked out again on each change and reconnect.
//! Comment files of the project's threads go the same way, kept private to this machine's person.

use super::sync::HostSync;
use crate::native::Engine;
use crate::native::canvas::doc::{any_of, folder_doc_from_ydoc, value_of};
use crate::native::canvas::files::{canvas_file_path, mime_of, referenced};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, Weak};
use std::time::{Duration, SystemTime};
use yrs::types::ToJson;
use yrs::{Map as _, ReadTxn, Transact};

/// `LIMITS.fileBytes`: larger files stay on their engine.
const MAX_BYTES: u64 = 100_000_000;
const DEBOUNCE: Duration = Duration::from_millis(100);
const TRANSFER: Duration = Duration::from_secs(60);
const RETRY_FIRST: Duration = Duration::from_millis(500);
const RETRY_MAX: Duration = Duration::from_secs(30);

#[derive(Default)]
struct State {
    /// A file's hash, while its time and size stay.
    hashes: HashMap<PathBuf, (SystemTime, u64, String)>,
    /// The hash each file had when this engine last saw it match its doc: a later difference is a change made here.
    known: HashMap<PathBuf, String>,
    /// `<project> <hash>` the host confirmed it has.
    on_host: HashSet<String>,
    /// Per project, files not confirmed on the host yet (hash → where).
    unsent: HashMap<String, HashMap<String, PathBuf>>,
    dirty: HashSet<String>,
    running: HashSet<String>,
    retry: HashMap<String, Duration>,
    /// Files being fetched now (one fetch per file).
    fetching: HashSet<PathBuf>,
}

/// What a file's fetch came to.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Fetched {
    Fetched,
    Waiting,
    None,
}

/// How long a request for a file still on its way waits before answering 503.
const FETCH_WAIT: Duration = Duration::from_secs(8);

/// A file to fetch: its hash, where it goes, and whether it is private to this machine's person (a comment's).
type Want = (String, PathBuf, bool);

pub struct Blobs {
    engine: Weak<Engine>,
    sync: Weak<HostSync>,
    state: Mutex<State>,
    client: reqwest::Client,
}

fn is_blob_path(p: &str) -> bool {
    p.strip_prefix("files/").is_some_and(|n| {
        let b = n.as_bytes();
        !b.is_empty() && b.len() <= 200 && b[0].is_ascii_alphanumeric() && b.iter().all(|c| c.is_ascii_alphanumeric() || b"._-".contains(c))
    })
}

fn sha_ok(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}

/// core `docFiles`: the doc's well-formed file entries (path → hash, size).
fn doc_files(doc: &yrs::Doc) -> HashMap<String, (String, u64)> {
    let txn = doc.transact();
    let Some(m) = txn.get_map("files") else { return HashMap::new() };
    m.iter(&txn)
        .filter_map(|(k, v)| {
            let v = value_of(&v.to_json(&txn));
            let sha = v["sha256"].as_str().filter(|s| sha_ok(s))?.to_string();
            let size = v["size"].as_u64()?;
            (is_blob_path(k) && v["mime"].as_str().is_some_and(|m| m.len() <= 200)).then(|| (k.to_string(), (sha, size)))
        })
        .collect()
}

impl Blobs {
    pub fn new(engine: Weak<Engine>, sync: Weak<HostSync>) -> Blobs {
        Blobs {
            engine,
            sync,
            state: Mutex::default(),
            client: reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .expect("an HTTP client"),
        }
    }

    /// Files added here that the host hasn't confirmed yet.
    pub fn pending(&self, project: &str) -> bool {
        self.state.lock().expect("blobs").unsent.get(project).is_some_and(|u| !u.is_empty())
    }

    /// A doc of the project changed, or its host came back: look again soon (one run per project at a time).
    pub fn changed(self: &Arc<Self>, project: &str) {
        let mut s = self.state.lock().expect("blobs");
        s.dirty.insert(project.to_string());
        if !s.running.insert(project.to_string()) {
            return;
        }
        drop(s);
        let me = self.clone();
        let project = project.to_string();
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(DEBOUNCE).await;
                if !me.state.lock().expect("blobs").dirty.remove(&project) {
                    break;
                }
                let missing = me.run(&project).await;
                if missing {
                    let wait = {
                        let mut s = me.state.lock().expect("blobs");
                        let next = s.retry.get(&project).map_or(RETRY_FIRST, |d| (*d * 2).min(RETRY_MAX));
                        s.retry.insert(project.clone(), next);
                        next
                    };
                    let again = Arc::downgrade(&me);
                    let p = project.clone();
                    tokio::spawn(async move {
                        tokio::time::sleep(wait).await;
                        if let Some(b) = again.upgrade() {
                            b.changed(&p);
                        }
                    });
                } else {
                    me.state.lock().expect("blobs").retry.remove(&project);
                }
            }
            me.state.lock().expect("blobs").running.remove(&project);
        });
    }

    /// Where the project's blobs go and the session to send; None while it doesn't sync.
    fn endpoint(&self, e: &Engine, project: &str) -> Option<(String, String)> {
        let url = e.host_of(project)?.get("url")?.as_str()?.to_string();
        let accounts = e.accounts()?;
        if !accounts.tunnel.available(&url) {
            return None;
        }
        let token = accounts.token_of(&accounts.for_host(&url)?)?;
        Some((url, token))
    }

    fn hash_of(&self, abs: &Path) -> Option<(String, u64)> {
        let meta = std::fs::metadata(abs).ok().filter(|m| m.is_file())?;
        let (mtime, size) = (meta.modified().ok()?, meta.len());
        if let Some((t, s, h)) = self.state.lock().expect("blobs").hashes.get(abs)
            && *t == mtime
            && *s == size
        {
            return Some((h.clone(), size));
        }
        if size > MAX_BYTES {
            return Some((String::new(), size));
        }
        let hash = format!("{:x}", Sha256::digest(std::fs::read(abs).ok()?));
        self.state.lock().expect("blobs").hashes.insert(abs.to_path_buf(), (mtime, size, hash.clone()));
        Some((hash, size))
    }

    /// One look at a project: records, sends and fetches what its canvases call for. True when files the docs name are
    /// still missing (tried again later).
    async fn run(self: &Arc<Self>, project: &str) -> bool {
        let (Some(e), Some(sync)) = (self.engine.upgrade(), self.sync.upgrade()) else {
            return false;
        };
        let Some((url, token)) = self.endpoint(&e, project) else { return false };
        let writable = sync.writable(project, &url);
        let me = self.clone();
        let (p, e2) = (project.to_string(), e.clone());
        let Ok((wants, offers)) = tokio::task::spawn_blocking(move || me.look(&e2, &p, writable)).await else {
            return false;
        };
        let mut missing = 0;
        for (hash, abs, private) in wants {
            if !self.download(&url, &token, project, &hash, &abs, private).await {
                missing += 1;
            }
        }
        if writable && sync.writable(project, &url) {
            self.upload(&url, &token, project, offers).await;
        }
        sync.status_changed();
        missing > 0
    }

    /// The canvases' files: what to record in their docs, to fetch, and to offer the host.
    fn look(&self, e: &Arc<Engine>, project: &str, writable: bool) -> (Vec<Want>, HashMap<String, PathBuf>) {
        let mut wants: Vec<Want> = Vec::new();
        let mut offers = HashMap::new();
        let mut canvas_ids = Vec::new();
        let canvases: Vec<(String, String)> = e
            .folders
            .lock()
            .expect("folders")
            .canvases_of(project)
            .iter()
            .filter_map(|c| Some((c["id"].as_str()?.to_string(), c["folder"].as_str()?.to_string())))
            .collect();
        for (id, folder) in canvases {
            let Some(doc) = e.docs.get(&format!("canvas:{id}")) else { continue };
            let dir = e.config.library.join(&folder);
            let (entries, files) = {
                let live = doc.lock().expect("doc");
                (
                    doc_files(&live.doc),
                    folder_doc_from_ydoc(&live.doc, &crate::native::canvas::format::iso_now_s()),
                )
            };
            let mut records = Vec::new();
            for rel in referenced(&dir, &files) {
                if !rel.starts_with("files/") {
                    continue;
                }
                let Some(abs) = canvas_file_path(&dir, &rel) else { continue };
                let local = self.hash_of(&abs);
                let entry = entries.get(&rel);
                if local.as_ref().is_some_and(|(_, size)| *size > MAX_BYTES) {
                    continue;
                }
                let known = self.state.lock().expect("blobs").known.get(&abs).cloned();
                match (&local, entry) {
                    (Some((sha, size)), entry) if entry.is_none_or(|(h, _)| h != sha && known.as_deref() == Some(h.as_str())) => {
                        // Added or changed here
                        if !writable {
                            continue;
                        }
                        let ext = rel.rsplit_once('.').map_or("", |(_, x)| x).to_lowercase();
                        records.push((rel.clone(), json!({ "sha256": sha, "size": size, "mime": mime_of(&ext) })));
                        self.state.lock().expect("blobs").known.insert(abs.clone(), sha.clone());
                        offers.insert(sha.clone(), abs);
                    }
                    (Some((sha, _)), Some((h, _))) if sha == h => {
                        self.state.lock().expect("blobs").known.insert(abs.clone(), sha.clone());
                        if writable {
                            offers.insert(sha.clone(), abs);
                        }
                    }
                    (_, Some((h, size))) if *size <= MAX_BYTES => wants.push((h.clone(), abs, false)),
                    _ => {}
                }
            }
            if !records.is_empty() {
                let mut live = doc.lock().expect("doc");
                {
                    let map = live.doc.get_or_insert_map("files");
                    let mut txn = live.doc.transact_mut_with(crate::native::canvas::doc::ORIGIN_SERVER);
                    for (rel, b) in &records {
                        map.insert(&mut txn, rel.as_str(), any_of(b));
                    }
                }
                live.changed();
            }
            e.sweep_orphans(&id, &folder, &files);
            canvas_ids.push(id);
        }
        self.comment_files(e, project, &canvas_ids, writable, &mut wants, &mut offers);
        (wants, offers)
    }

    /// The project's comment files: those its threads name that aren't here are wanted, those here are offered, and files a deleted comment left go.
    fn comment_files(&self, e: &Arc<Engine>, project: &str, canvases: &[String], writable: bool, wants: &mut Vec<Want>, offers: &mut HashMap<String, PathBuf>) {
        let Some(doc) = e.project_doc(project) else { return };
        let dir = e.comment_dir();
        let mut named: HashMap<String, HashSet<String>> = HashMap::new();
        let threads = crate::native::comments::doc::threads_of(&doc.lock().expect("doc").doc, None);
        for t in threads {
            for c in t.comments {
                for f in c.files {
                    let s = |k: &str| f.get(k).and_then(Value::as_str).unwrap_or("").to_string();
                    let (id, mime, sha) = (s("id"), s("mime"), s("sha256"));
                    named.entry(t.canvas_id.clone()).or_default().insert(id.clone());
                    let Ok(abs) = crate::native::comments::files::abs(&dir, &t.canvas_id, &id, &mime) else {
                        continue;
                    };
                    match self.hash_of(&abs) {
                        None => {
                            if f.get("bytes").and_then(Value::as_u64).unwrap_or(0) <= MAX_BYTES && sha_ok(&sha) {
                                wants.push((sha, abs, true));
                            }
                        }
                        Some((local, size)) => {
                            if writable && local == sha && size <= MAX_BYTES {
                                offers.insert(sha, abs);
                            }
                        }
                    }
                }
            }
        }
        // A comment deleted elsewhere takes its files here too (uploads and chat pictures stay)
        let now = SystemTime::now();
        for canvas in canvases {
            for entry in std::fs::read_dir(dir.join(canvas)).into_iter().flatten().flatten() {
                let name = entry.file_name().to_string_lossy().into_owned();
                let id = name.rsplit_once('.').map_or(name.as_str(), |(i, _)| i).to_string();
                if name.contains(".download")
                    || named.get(canvas).is_some_and(|n| n.contains(&id))
                    || crate::native::comments::files::holds(&e.db.lock().expect("db"), &id)
                {
                    continue;
                }
                let old = entry
                    .metadata()
                    .and_then(|m| m.modified())
                    .is_ok_and(|t| now.duration_since(t).unwrap_or_default() >= Duration::from_secs(600));
                if old {
                    let _ = std::fs::remove_file(entry.path());
                }
            }
        }
    }

    async fn upload(&self, url: &str, token: &str, project: &str, offers: HashMap<String, PathBuf>) {
        let key = |h: &str| format!("{project} {h}");
        let mut waiting: HashMap<String, PathBuf> = {
            let s = self.state.lock().expect("blobs");
            // Only retry files still referenced after review. A rejected attachment
            // may have been discarded since the previous attempt.
            offers.into_iter().filter(|(h, _)| !s.on_host.contains(&key(h))).collect()
        };
        self.set_waiting(project, &waiting);
        if waiting.is_empty() {
            return;
        }
        let base = format!("{url}/api/projects/{}/blobs", project);
        let listed = self.client.get(&base).bearer_auth(token).timeout(TRANSFER).send().await;
        let Ok(res) = listed else { return };
        if !res.status().is_success() {
            return;
        }
        let have: Value = res.bytes().await.ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(Value::Null);
        for b in have["blobs"].as_array().into_iter().flatten() {
            if let Some(h) = b["hash"].as_str() {
                self.state.lock().expect("blobs").on_host.insert(key(h));
                waiting.remove(h);
            }
        }
        for (hash, abs) in waiting.clone() {
            let Some(bytes) = std::fs::read(&abs).ok().filter(|b| format!("{:x}", Sha256::digest(b)) == hash) else {
                waiting.remove(&hash);
                continue;
            };
            let put = self
                .client
                .put(format!("{base}/{hash}"))
                .bearer_auth(token)
                .header("content-type", "application/octet-stream")
                .body(bytes)
                .timeout(TRANSFER)
                .send()
                .await;
            if put.is_ok_and(|r| r.status().is_success()) {
                self.state.lock().expect("blobs").on_host.insert(key(&hash));
                waiting.remove(&hash);
            }
        }
        self.set_waiting(project, &waiting);
    }

    fn set_waiting(&self, project: &str, waiting: &HashMap<String, PathBuf>) {
        self.state.lock().expect("blobs").unsent.insert(project.to_string(), waiting.clone());
    }

    /// Fetches a blob into place, checked against its hash. True once it is there.
    async fn download(&self, url: &str, token: &str, project: &str, hash: &str, abs: &Path, private: bool) -> bool {
        if !self.state.lock().expect("blobs").fetching.insert(abs.to_path_buf()) {
            while self.state.lock().expect("blobs").fetching.contains(abs) {
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
            return abs.is_file();
        }
        let done = self.fetch_into(url, token, project, hash, abs, private).await;
        self.state.lock().expect("blobs").fetching.remove(abs);
        done
    }

    async fn fetch_into(&self, url: &str, token: &str, project: &str, hash: &str, abs: &Path, private: bool) -> bool {
        let res = self
            .client
            .get(format!("{url}/api/projects/{project}/blobs/{hash}"))
            .bearer_auth(token)
            .timeout(TRANSFER)
            .send()
            .await;
        let Ok(res) = res else { return false };
        if !res.status().is_success() || res.content_length().is_some_and(|n| n > MAX_BYTES) {
            return false;
        }
        let Ok(bytes) = res.bytes().await else { return false };
        if bytes.len() as u64 > MAX_BYTES || format!("{:x}", Sha256::digest(&bytes)) != hash {
            eprintln!("Lanka: a file of {project}: bytes are not their hash");
            return false;
        }
        let tmp = abs.with_file_name(format!("{}.download", abs.file_name().map(|n| n.to_string_lossy()).unwrap_or_default()));
        let placed = abs.parent().is_some_and(|d| make_dir(d, private)) && write_file(&tmp, &bytes, private) && std::fs::rename(&tmp, abs).is_ok();
        if !placed {
            let _ = std::fs::remove_file(&tmp);
            return false;
        }
        self.state.lock().expect("blobs").known.insert(abs.to_path_buf(), hash.to_string());
        true
    }
}

fn make_dir(d: &Path, private: bool) -> bool {
    #[cfg(unix)]
    if private {
        use std::os::unix::fs::DirBuilderExt;
        return std::fs::DirBuilder::new().recursive(true).mode(0o700).create(d).is_ok();
    }
    let _ = private;
    std::fs::create_dir_all(d).is_ok()
}

fn write_file(p: &Path, bytes: &[u8], private: bool) -> bool {
    #[cfg(unix)]
    if private {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        return std::fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(p)
            .and_then(|mut f| f.write_all(bytes))
            .is_ok();
    }
    let _ = private;
    std::fs::write(p, bytes).is_ok()
}

impl Blobs {
    /// A file a hosted canvas's doc names that isn't here yet, fetched from the host (`fetchCanvasFile`).
    async fn fetch_canvas_file(self: &Arc<Self>, canvas: &str, rel: &str) -> Fetched {
        let Some(e) = self.engine.upgrade() else { return Fetched::None };
        let project = e.placement(canvas);
        let Some((url, token)) = self.endpoint(&e, &project) else {
            return Fetched::None;
        };
        let Some(abs) = e.canvas_folder(canvas).and_then(|f| canvas_file_path(&e.config.library.join(f), rel)) else {
            return Fetched::None;
        };
        let Some(doc) = e.docs.get(&format!("canvas:{canvas}")) else {
            return Fetched::None;
        };
        let (hash, size) = {
            let live = doc.lock().expect("doc");
            let Some(entry) = doc_files(&live.doc).remove(rel) else {
                // A reconnect can deliver the file node just before its hash is
                // recorded. Let the browser retry this reference while it arrives.
                let folder = folder_doc_from_ydoc(&live.doc, &crate::native::canvas::format::iso_now_s());
                let arriving = crate::native::canvas::format::blocks(&folder.manifest).iter().any(|b| {
                    b.get("file").is_some_and(|file| {
                        file["thumbnailPath"] == rel
                            || (b.get("content").and_then(Value::as_str) == Some(rel) && file["fileSize"].as_u64().is_none_or(|n| n <= MAX_BYTES))
                    })
                });
                return if arriving { Fetched::Waiting } else { Fetched::None };
            };
            entry
        };
        if size > MAX_BYTES {
            return Fetched::None;
        }
        if self.download(&url, &token, &project, &hash, &abs, false).await {
            Fetched::Fetched
        } else {
            Fetched::Waiting
        }
    }

    /// The same for a comment's file (`fetchCommentFile`).
    async fn fetch_comment_file(self: &Arc<Self>, canvas: &str, file: &crate::native::comments::doc::DocFile) -> Fetched {
        let Some(e) = self.engine.upgrade() else { return Fetched::None };
        let project = e.placement(canvas);
        let Some((url, token)) = self.endpoint(&e, &project) else {
            return Fetched::None;
        };
        let s = |k: &str| file.get(k).and_then(Value::as_str).unwrap_or("").to_string();
        let Ok(abs) = crate::native::comments::files::abs(&e.comment_dir(), canvas, &s("id"), &s("mime")) else {
            return Fetched::None;
        };
        if !sha_ok(&s("sha256")) {
            return Fetched::None;
        }
        if self.download(&url, &token, &project, &s("sha256"), &abs, true).await {
            Fetched::Fetched
        } else {
            Fetched::Waiting
        }
    }
}

/// A fetch within `FETCH_WAIT` (it goes on after that), else `Waiting`.
async fn within(fetch: impl std::future::Future<Output = Fetched> + Send + 'static) -> Fetched {
    let task = tokio::spawn(fetch);
    match tokio::time::timeout(FETCH_WAIT, task).await {
        Ok(Ok(f)) => f,
        _ => Fetched::Waiting,
    }
}

impl Engine {
    fn blobs(&self) -> Option<Arc<Blobs>> {
        self.host_sync()?.blobs.get().cloned()
    }

    /// A missing canvas file of a hosted project, fetched from the host when its doc names it.
    pub async fn fetch_missing_canvas_file(&self, canvas: &str, rel: &str) -> Fetched {
        let Some(b) = self.blobs() else { return Fetched::None };
        let (canvas, rel) = (canvas.to_string(), rel.to_string());
        within(async move { b.fetch_canvas_file(&canvas, &rel).await }).await
    }

    /// A missing comment file of a hosted project.
    pub async fn fetch_missing_comment_file(&self, canvas: &str, file: &crate::native::comments::doc::DocFile) -> Fetched {
        let Some(b) = self.blobs() else { return Fetched::None };
        let (canvas, file) = (canvas.to_string(), file.clone());
        within(async move { b.fetch_comment_file(&canvas, &file).await }).await
    }
}

/// A file on its way from the host: the page shows a placeholder and asks again.
pub fn still_coming() -> axum::http::Response<axum::body::Body> {
    let mut r = crate::native::body::reply(503, &json!({ "error": "This file is on its way from the host", "waiting": true }));
    r.headers_mut().insert("retry-after", axum::http::HeaderValue::from_static("2"));
    r.headers_mut().insert("cache-control", axum::http::HeaderValue::from_static("no-store"));
    r
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_doc_files_are_only_well_formed_entries_under_files() {
        let doc = yrs::Doc::new();
        let hash = "a".repeat(64);
        let files = doc.get_or_insert_map("files");
        {
            let mut txn = doc.transact_mut();
            let entry = |sha: &str, size: i64| any_of(&json!({ "sha256": sha, "size": size, "mime": "image/png" }));
            files.insert(&mut txn, "files/N9.png", entry(&hash, 12));
            files.insert(&mut txn, "../escape.png", entry(&hash, 1));
            files.insert(&mut txn, "files/bad.png", entry("nope", 1));
            files.insert(&mut txn, "files/neg.png", entry(&hash, -1));
        }
        assert_eq!(doc_files(&doc), HashMap::from([("files/N9.png".to_string(), (hash, 12))]));
    }
}
