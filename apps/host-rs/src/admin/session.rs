//! The admin's way to the host: the running host's admin socket, else the stopped host's data folder opened in this process.

use crate::admin::AdminService;
use crate::admin::socket::{admin_address, key_file};
use crate::base::lock::folder_in_use;
use crate::{BackupOptions, Host, HostOptions, create_host};
use serde_json::{Map, Value, json};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

pub type Args = Map<String, Value>;

#[derive(Debug, Clone, PartialEq)]
pub enum CallError {
    /// No host answers on the socket: it isn't running.
    Unreachable,
    /// The host doesn't know this request (the Rust host before a later stage).
    NotYet(String),
    /// The host refused, with its message.
    Refused(String),
}

impl CallError {
    pub fn message(&self) -> String {
        match self {
            CallError::Unreachable => "The host is not running".into(),
            CallError::NotYet(op) => format!("{}: not yet in the Rust host.", not_yet_label(op)),
            CallError::Refused(m) => m.clone(),
        }
    }
}

/// What an admin request is, for "not yet in the Rust host".
fn not_yet_label(op: &str) -> &str {
    match op {
        "health" => "Health",
        other => other,
    }
}

/// A refusal that means the host has no such request (yet): the Rust host's two answers for one it doesn't do.
fn classify(op: &str, message: String) -> CallError {
    let unknown = message.starts_with("Unknown admin request");
    let later = message.starts_with("The Rust host can't do") && message.contains(" yet");
    if unknown || later {
        CallError::NotYet(op.to_string())
    } else {
        CallError::Refused(message)
    }
}

/// One request to the running host over its admin socket.
pub async fn call_admin(data: &Path, op: &str, args: &Args) -> Result<Value, CallError> {
    let key = std::fs::read_to_string(key_file(data)).map_err(|_| CallError::Unreachable)?;
    let body = format!("{}\n", json!({ "key": key.trim(), "op": op, "args": args }));
    let answer = exchange(&admin_address(data), body.as_bytes()).await?;
    let res: Value = serde_json::from_slice(&answer).map_err(|_| CallError::Refused("The host gave no answer".into()))?;
    if res.get("ok") == Some(&Value::Bool(true)) {
        Ok(res.get("result").cloned().unwrap_or(Value::Null))
    } else {
        let m = res.get("error").and_then(|e| e.as_str()).unwrap_or("The host refused").to_string();
        Err(classify(op, m))
    }
}

#[cfg(unix)]
async fn exchange(address: &Path, body: &[u8]) -> Result<Vec<u8>, CallError> {
    let mut s = tokio::net::UnixStream::connect(address).await.map_err(|_| CallError::Unreachable)?;
    talk(&mut s, body).await
}

#[cfg(windows)]
async fn exchange(address: &Path, body: &[u8]) -> Result<Vec<u8>, CallError> {
    use tokio::net::windows::named_pipe::ClientOptions;
    let name = address.to_string_lossy().into_owned();
    let mut tries = 0;
    let mut s = loop {
        match ClientOptions::new().open(&name) {
            Ok(s) => break s,
            // All instances busy: the host makes the next one at once
            Err(e) if e.raw_os_error() == Some(231) && tries < 50 => {
                tries += 1;
                tokio::time::sleep(std::time::Duration::from_millis(20)).await;
            }
            Err(_) => return Err(CallError::Unreachable),
        }
    };
    talk(&mut s, body).await
}

async fn talk<S: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin>(s: &mut S, body: &[u8]) -> Result<Vec<u8>, CallError> {
    let lost = |e: std::io::Error| CallError::Refused(format!("The host's admin socket failed: {e}"));
    s.write_all(body).await.map_err(lost)?;
    let mut out = Vec::new();
    s.read_to_end(&mut out).await.map_err(lost)?;
    Ok(out)
}

enum Way {
    Remote,
    Local { host: Arc<Host>, admin: AdminService },
}

pub struct Session {
    pub data: PathBuf,
    way: Way,
}

/// What opening a stopped host's folder needs (the host's own settings).
#[derive(Clone)]
pub struct LocalOptions {
    pub url: Option<String>,
    pub max_file_mb: Option<u64>,
    /// The backups folder and how many stay (no nightly schedule: the host isn't running).
    pub backups: PathBuf,
    pub keep: usize,
}

impl Session {
    /// The running host's socket, else the folder itself (refused when a host holds it but doesn't answer).
    pub async fn open(data: &Path, local: &LocalOptions) -> Result<Session, String> {
        match call_admin(data, "status", &Args::new()).await {
            Ok(_) => {
                return Ok(Session {
                    data: data.to_path_buf(),
                    way: Way::Remote,
                });
            }
            Err(CallError::Unreachable) => {}
            Err(e) => return Err(e.message()),
        }
        if let Some(pid) = folder_in_use(data) {
            return Err(format!(
                "A host (process {pid}) uses {} but its admin socket doesn't answer. Restart it, then try again.",
                data.display()
            ));
        }
        let host = create_host(HostOptions {
            data: data.to_path_buf(),
            url: local.url.clone(),
            debounce_ms: 0,
            max_file_mb: local.max_file_mb,
            admin_socket: false,
            backups: Some(BackupOptions {
                dir: local.backups.clone(),
                keep: local.keep,
                hour: None,
            }),
        })
        .await?;
        let admin = AdminService::new(host.clone(), false);
        Ok(Session {
            data: data.to_path_buf(),
            way: Way::Local { host, admin },
        })
    }

    /// Over the socket of a running host.
    pub fn remote(&self) -> bool {
        matches!(self.way, Way::Remote)
    }

    pub async fn call(&self, op: &str, args: Args) -> Result<Value, CallError> {
        match &self.way {
            Way::Remote => call_admin(&self.data, op, &args).await,
            Way::Local { admin, .. } => admin.call(op, args).await.map_err(|e| classify(op, e.message)),
        }
    }

    /// Lets go of a folder opened here (its docs stored, its lock gone).
    pub async fn close(self) {
        if let Way::Local { host, admin } = self.way {
            drop(admin);
            host.close().await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_request_the_host_lacks_is_not_yet() {
        assert_eq!(classify("health", "Unknown admin request: health".into()), CallError::NotYet("health".into()));
        let later = "The Rust host can't do health yet.";
        assert_eq!(classify("health", later.into()).message(), "Health: not yet in the Rust host.");
        assert_eq!(classify("people.add", "Give name".into()), CallError::Refused("Give name".into()));
    }
}
