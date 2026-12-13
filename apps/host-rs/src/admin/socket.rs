//! The admin socket: a Unix socket in the data folder (0600), a named pipe on Windows, plus a per-start key in `admin.key` (0600) that each
//! request carries. Only the host machine's user reaches it. One JSON request per connection, one JSON answer.

use crate::base::lock::set_private;
use crate::base::{b64url, random_bytes, sha256_hex};
use serde_json::{Value, json};
use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::Arc;
use subtle::ConstantTimeEq;
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader};

const SOCKET: &str = "admin.sock";
const KEY: &str = "admin.key";
const MAX_REQUEST: usize = 1_000_000;
/// Unix socket paths are short (104 bytes on macOS).
const MAX_SOCKET_PATH: usize = 100;

pub fn key_file(data: &Path) -> PathBuf {
    data.join(KEY)
}

/// Node's `path.resolve`: absolute, without `.` and `..` (no symlinks followed).
fn resolve(p: &Path) -> PathBuf {
    let abs = if p.is_absolute() {
        p.to_path_buf()
    } else {
        std::env::current_dir().unwrap_or_default().join(p)
    };
    let mut out = PathBuf::new();
    for c in abs.components() {
        match c {
            std::path::Component::ParentDir => {
                out.pop();
            }
            std::path::Component::CurDir => {}
            other => out.push(other),
        }
    }
    out
}

/// Where a data folder's host listens for its admin.
pub fn admin_address(data: &Path) -> PathBuf {
    let resolved = resolve(data);
    let id = &sha256_hex(resolved.to_string_lossy().as_bytes())[..16];
    if cfg!(windows) {
        return PathBuf::from(format!(r"\\.\pipe\lanka-host-{id}"));
    }
    let in_folder = data.join(SOCKET);
    if in_folder.as_os_str().len() <= MAX_SOCKET_PATH {
        in_folder
    } else {
        let tmp = std::env::var("TMPDIR").map(PathBuf::from).unwrap_or_else(|_| PathBuf::from("/tmp"));
        PathBuf::from(tmp.to_string_lossy().trim_end_matches('/')).join(format!("lanka-host-{id}.sock"))
    }
}

pub type Handle = Arc<dyn Fn(String, serde_json::Map<String, Value>) -> Pin<Box<dyn Future<Output = Result<Value, String>> + Send>> + Send + Sync>;

/// Answers one connection: a line of JSON in, a line of JSON out.
async fn serve_one<S: AsyncRead + AsyncWrite + Unpin>(stream: S, key: Arc<String>, handle: Handle) {
    let (read, mut write) = tokio::io::split(stream);
    let mut reader = BufReader::new(read);
    let mut line = Vec::new();
    let got = tokio::time::timeout(std::time::Duration::from_secs(60), async {
        loop {
            let buf = reader.fill_buf().await?;
            if buf.is_empty() {
                return Ok::<bool, std::io::Error>(false);
            }
            if let Some(nl) = buf.iter().position(|b| *b == b'\n') {
                line.extend_from_slice(&buf[..nl]);
                return Ok(true);
            }
            line.extend_from_slice(buf);
            let n = buf.len();
            reader.consume(n);
            if line.len() > MAX_REQUEST {
                return Ok(false);
            }
        }
    })
    .await;
    let answer = |v: Value| format!("{v}\n");
    let reply = match got {
        Ok(Ok(true)) => match serde_json::from_slice::<Value>(&line) {
            Ok(Value::Object(req)) => {
                let given = req.get("key").and_then(|k| k.as_str()).unwrap_or("");
                if given.len() != key.len() || !bool::from(given.as_bytes().ct_eq(key.as_bytes())) {
                    answer(json!({ "ok": false, "error": "Wrong admin key" }))
                } else {
                    let op = match req.get("op") {
                        Some(Value::String(s)) => s.clone(),
                        Some(other) => other.to_string(),
                        None => "undefined".into(),
                    };
                    let args = match req.get("args") {
                        Some(Value::Object(a)) => a.clone(),
                        _ => serde_json::Map::new(),
                    };
                    match handle(op, args).await {
                        Ok(result) => answer(json!({ "ok": true, "result": result })),
                        Err(e) => answer(json!({ "ok": false, "error": if e.is_empty() { "Something went wrong on the host".to_string() } else { e } })),
                    }
                }
            }
            _ => answer(json!({ "ok": false, "error": "Send one JSON request" })),
        },
        Ok(Ok(false)) if line.len() > MAX_REQUEST => answer(json!({ "ok": false, "error": "Request too long" })),
        _ => return,
    };
    let _ = write.write_all(reply.as_bytes()).await;
    let _ = write.shutdown().await;
}

pub struct AdminSocket {
    key_path: PathBuf,
    address: PathBuf,
    stop: tokio::sync::watch::Sender<bool>,
    task: tokio::task::JoinHandle<()>,
}

impl AdminSocket {
    pub async fn close(self) {
        let _ = std::fs::remove_file(&self.key_path);
        let _ = self.stop.send(true);
        let _ = self.task.await;
        if !cfg!(windows) {
            let _ = std::fs::remove_file(&self.address);
        }
    }
}

/// Listens for the admin; `close` stops and removes the socket and the key.
pub async fn serve_admin(data: &Path, handle: Handle) -> std::io::Result<AdminSocket> {
    let address = admin_address(data);
    let key = Arc::new(b64url(&random_bytes::<32>()));
    let key_path = key_file(data);
    let (stop, mut stopped) = tokio::sync::watch::channel(false);

    #[cfg(unix)]
    let task = {
        use std::os::unix::fs::FileTypeExt;
        // The folder's lock is held: a socket left here is a crashed host's
        if std::fs::symlink_metadata(&address).is_ok_and(|m| m.file_type().is_socket()) {
            let _ = std::fs::remove_file(&address);
        }
        let listener = tokio::net::UnixListener::bind(&address)?;
        set_private(&address);
        let key = key.clone();
        tokio::spawn(async move {
            loop {
                tokio::select! {
                    accepted = listener.accept() => {
                        if let Ok((stream, _)) = accepted {
                            tokio::spawn(serve_one(stream, key.clone(), handle.clone()));
                        }
                    }
                    _ = stopped.changed() => break,
                }
            }
        })
    };

    #[cfg(windows)]
    let task = {
        use tokio::net::windows::named_pipe::ServerOptions;
        let name = address.to_string_lossy().into_owned();
        let mut server = ServerOptions::new().first_pipe_instance(true).create(&name)?;
        let key = key.clone();
        tokio::spawn(async move {
            loop {
                tokio::select! {
                    connected = server.connect() => {
                        if connected.is_err() {
                            break;
                        }
                        let Ok(next) = ServerOptions::new().create(&name) else { break };
                        let current = std::mem::replace(&mut server, next);
                        tokio::spawn(serve_one(current, key.clone(), handle.clone()));
                    }
                    _ = stopped.changed() => break,
                }
            }
        })
    };

    std::fs::write(&key_path, format!("{key}\n"))?;
    set_private(&key_path);
    Ok(AdminSocket { key_path, address, stop, task })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_address_matches_the_typescript_hosts() {
        // createHash('sha256').update(path.resolve('/srv/lanka/host')).digest('hex').slice(0, 16)
        let a = admin_address(Path::new("/srv/lanka/host"));
        assert_eq!(a, PathBuf::from("/srv/lanka/host/admin.sock"));
        let long = "/".to_string() + &"x".repeat(120);
        let id = &sha256_hex(long.as_bytes())[..16];
        assert!(admin_address(Path::new(&long)).to_string_lossy().ends_with(&format!("lanka-host-{id}.sock")));
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn one_request_per_connection_with_the_key() {
        let dir = tempfile::tempdir().unwrap();
        let handle: Handle = Arc::new(|op, args| {
            Box::pin(async move {
                if op == "fail" {
                    Err("No".into())
                } else {
                    Ok(json!({ "op": op, "args": args }))
                }
            })
        });
        let admin = serve_admin(dir.path(), handle).await.unwrap();
        let key = std::fs::read_to_string(key_file(dir.path())).unwrap().trim().to_string();
        let ask = |body: String| {
            let address = admin_address(dir.path());
            async move {
                let mut s = tokio::net::UnixStream::connect(address).await.unwrap();
                s.write_all(body.as_bytes()).await.unwrap();
                let mut out = String::new();
                tokio::io::AsyncReadExt::read_to_string(&mut s, &mut out).await.unwrap();
                serde_json::from_str::<Value>(&out).unwrap()
            }
        };
        assert_eq!(
            ask(format!("{}\n", json!({ "key": key, "op": "status", "args": { "a": 1 } }))).await,
            json!({ "ok": true, "result": { "op": "status", "args": { "a": 1 } } })
        );
        assert_eq!(
            ask(format!("{}\n", json!({ "key": key, "op": "fail" }))).await,
            json!({ "ok": false, "error": "No" })
        );
        assert_eq!(
            ask(format!("{}\n", json!({ "key": "wrong", "op": "status" }))).await,
            json!({ "ok": false, "error": "Wrong admin key" })
        );
        assert_eq!(ask("nonsense\n".into()).await, json!({ "ok": false, "error": "Send one JSON request" }));
        admin.close().await;
        assert!(!key_file(dir.path()).exists());
    }
}
