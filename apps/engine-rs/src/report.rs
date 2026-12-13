//! The engine's channel to whoever started it: `{t:'ready', url}` or `{t:'error', text}`
//! out; `{t:'stop'}` and `{t:'vault', key}` in. Node's IPC channel when Node started it (`NODE_CHANNEL_FD`: JSON lines);
//! with `LANKA_ENGINE_REPORT=stdio` (a Rust shell's sidecar) `lanka:`-prefixed JSON lines on stdout and JSON lines on stdin.
//! The channel closing is a stop: the app went away.

use serde_json::Value;
use std::sync::Arc;
use tokio::io::{AsyncBufReadExt, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::sync::{Mutex, mpsc};

/// How lines in the stdio mode are marked, so logs on stdout don't mix in.
pub const STDIO_PREFIX: &str = "lanka:";

type Writer = Arc<Mutex<Box<dyn AsyncWrite + Send + Unpin>>>;

#[derive(Clone)]
pub struct Parent {
    out: Option<(Writer, &'static str)>,
}

impl Parent {
    /// No channel: the engine was started by hand.
    pub fn none() -> (Parent, mpsc::Receiver<Value>) {
        let (_, rx) = mpsc::channel(1);
        (Parent { out: None }, rx)
    }

    /// The channel the environment names, and what comes in on it (closed when it ends).
    pub fn from_env(env: &crate::config::Env) -> (Parent, mpsc::Receiver<Value>) {
        #[cfg(unix)]
        if let Some(fd) = env.get("NODE_CHANNEL_FD").and_then(|v| v.parse::<i32>().ok()) {
            use std::os::fd::FromRawFd;
            unsafe { libc::fcntl(fd, libc::F_SETFD, libc::FD_CLOEXEC) };
            let std = unsafe { std::os::unix::net::UnixStream::from_raw_fd(fd) };
            if std.set_nonblocking(true).is_ok()
                && let Ok(stream) = tokio::net::UnixStream::from_std(std)
            {
                let (read, write) = stream.into_split();
                return Parent::lines(read, Box::new(write), "");
            }
        }
        if env.get("LANKA_ENGINE_REPORT").is_some_and(|v| v == "stdio") {
            return Parent::lines(tokio::io::stdin(), Box::new(tokio::io::stdout()), STDIO_PREFIX);
        }
        Parent::none()
    }

    fn lines(
        read: impl tokio::io::AsyncRead + Send + Unpin + 'static,
        write: Box<dyn AsyncWrite + Send + Unpin>,
        prefix: &'static str,
    ) -> (Parent, mpsc::Receiver<Value>) {
        let (tx, rx) = mpsc::channel(16);
        tokio::spawn(async move {
            let mut lines = BufReader::new(read).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                if let Ok(v) = serde_json::from_str::<Value>(&line)
                    && tx.send(v).await.is_err()
                {
                    break;
                }
            }
        });
        (
            Parent {
                out: Some((Arc::new(Mutex::new(write)), prefix)),
            },
            rx,
        )
    }

    pub async fn say(&self, message: Value) {
        if let Some((w, prefix)) = &self.out {
            let mut w = w.lock().await;
            let _ = w.write_all(format!("{prefix}{message}\n").as_bytes()).await;
            let _ = w.flush().await;
        }
    }
}
