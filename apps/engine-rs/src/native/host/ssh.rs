//! Optional, engine-owned SSH forwarding. OpenSSH sees only a fixed destination,
//! one device identity and a host key provided out of band by the operator.
use super::accounts::AccountStore;
use crate::native::{
    Engine,
    body::{self, Fail, reply},
    data::atomic_write,
};
use axum::{
    body::Body,
    extract::{ConnectInfo, Request, State},
    http::Response,
};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    fs,
    net::SocketAddr,
    path::{Path, PathBuf},
    process::Stdio,
    sync::{Arc, Weak},
    time::Duration,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    process::Command,
    sync::{Mutex, watch},
    task::{JoinHandle, JoinSet},
    time::{sleep, timeout},
};

pub const ORIGIN: &str = "http://127.0.0.1:3400";
const ADDRESS: &str = "127.0.0.1:3400";
const FILE: &str = "connection.json";
const INSTALL: &str = "Install the system OpenSSH client and try again.";
const SAVE: &str = "Could not save the SSH settings on this computer.";
const LOCKED: &str = "Remove the account and disconnect projects using 127.0.0.1:3400 before changing servers or forgetting this SSH key.";
const UNREACHABLE: &str = "Check the network, SSH address and port, then try reconnecting.";
type Result<T> = std::result::Result<T, &'static str>;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Profile {
    host: String,
    user: String,
    port: u16,
    host_key: String,
    auto: bool,
}

fn public(text: &str) -> Result<String> {
    let mut fields = text.split_whitespace();
    let key = fields.nth(1).unwrap_or_default();
    let bytes = STANDARD.decode(key).unwrap_or_default();
    if text.split_whitespace().next() != Some("ssh-ed25519") || bytes.len() != 51 || !bytes.starts_with(b"\0\0\0\x0bssh-ed25519\0\0\0\x20") {
        return Err("Ask your administrator for the full ssh-ed25519 public key.");
    }
    Ok(format!("ssh-ed25519 {key}"))
}

fn name(s: &str) -> bool {
    !s.is_empty() && s.len() <= 253 && !s.starts_with('-') && s.bytes().all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
}

impl Profile {
    fn validated(mut self) -> Result<Self> {
        if !(name(&self.host) || self.host.parse::<std::net::Ipv6Addr>().is_ok()) || !name(&self.user) || self.port == 0 {
            return Err("Enter a valid SSH hostname, username and port.");
        }
        self.host_key = public(&self.host_key)?;
        Ok(self)
    }
}

// Don't consult PATH, shell startup files, ssh_config, the user's agent or default keys.
fn tool(dir: &Path, name: &str) -> Command {
    #[cfg(windows)]
    let bin = PathBuf::from(std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into()))
        .join("System32/OpenSSH")
        .join(format!("{name}.exe"));
    #[cfg(not(windows))]
    let bin = Path::new("/usr/bin").join(name);
    let mut cmd = Command::new(bin);
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    cmd.current_dir(dir)
        .env_clear()
        .env("LC_ALL", "C")
        .kill_on_drop(true)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    for k in ["SystemRoot", "USERPROFILE", "TEMP", "TMP"] {
        if let Some(v) = std::env::var_os(k) {
            cmd.env(k, v);
        }
    }
    cmd
}

fn prepare(dir: &Path) -> Result<()> {
    fs::create_dir_all(dir).map_err(|_| SAVE)?;
    if !dir.symlink_metadata().is_ok_and(|m| m.is_dir()) {
        return Err(SAVE);
    }
    #[cfg(unix)]
    fs::set_permissions(dir, std::os::unix::fs::PermissionsExt::from_mode(0o700)).map_err(|_| SAVE)?;
    Ok(())
}
fn read_key(dir: &Path) -> Option<String> {
    if !dir.join("identity").is_file() {
        return None;
    }
    public(&fs::read_to_string(dir.join("identity.pub")).ok()?).ok()
}
async fn generate(dir: &Path) -> Result<()> {
    prepare(dir)?;
    if read_key(dir).is_some() {
        return Ok(());
    }
    if dir.join("identity").exists() {
        return Err("The SSH key is incomplete. Forget it before creating another.");
    }
    let output = timeout(
        Duration::from_secs(12),
        tool(dir, "ssh-keygen")
            .args(["-q", "-t", "ed25519", "-C", "Lanka", "-N", "", "-f", "identity"])
            .output(),
    )
    .await
    .map_err(|_| INSTALL)?
    .map_err(|_| INSTALL)?;
    if !output.status.success() || read_key(dir).is_none() {
        return Err("Could not create a dedicated SSH key.");
    }
    Ok(())
}

// One stdio forward per TCP stream. No remote command, no SSH daemon or persistent
// forwarding process left behind. The engine owns the listening socket throughout.
fn open(dir: &Path, c: &Profile) -> Result<tokio::process::Child> {
    tool(dir, "ssh")
        .args([
            "-F",
            "none",
            "-T",
            "-o",
            "BatchMode=yes",
            "-o",
            "IdentitiesOnly=yes",
            "-o",
            "IdentityAgent=none",
            "-o",
            "StrictHostKeyChecking=yes",
            "-o",
            "HostKeyAlias=lanka",
            "-o",
            "UserKnownHostsFile=known_hosts",
            "-o",
            "GlobalKnownHostsFile=none",
            "-o",
            "UpdateHostKeys=no",
            "-o",
            "HostKeyAlgorithms=ssh-ed25519",
            "-o",
            "ConnectTimeout=8",
            "-o",
            "ServerAliveInterval=15",
            "-o",
            "ServerAliveCountMax=2",
            "-i",
            "identity",
            "-p",
            &c.port.to_string(),
            "-l",
            &c.user,
            "-W",
            ADDRESS,
            "--",
            &c.host,
        ])
        .stdin(Stdio::piped())
        .spawn()
        .map_err(|_| INSTALL)
}
fn failure(stderr: &[u8]) -> &'static str {
    let msg = String::from_utf8_lossy(stderr);
    if msg.contains("Host key verification failed") || msg.contains("REMOTE HOST IDENTIFICATION") {
        "SSH host key mismatch. Verify the server key with your administrator."
    } else if msg.contains("Permission denied") {
        "Ask your administrator to authorize this computer’s public key for the SSH login."
    } else if msg.contains("open failed") || msg.contains("forwarding failed") {
        "Ask your administrator to check SSH forwarding and the Lanka service on port 3400."
    } else {
        UNREACHABLE
    }
}
async fn probe(dir: &Path, c: &Profile) -> Result<()> {
    let mut child = open(dir, c)?;
    let mut input = child.stdin.take().unwrap();
    let mut output = child.stdout.take().unwrap();
    input
        .write_all(b"GET /health HTTP/1.1\r\nHost: 127.0.0.1:3400\r\nConnection: close\r\n\r\n")
        .await
        .map_err(|_| UNREACHABLE)?;
    let mut bytes = Vec::new();
    (&mut output).take(8192).read_to_end(&mut bytes).await.map_err(|_| UNREACHABLE)?;
    if bytes.is_empty() {
        let mut err = Vec::new();
        let _ = child.stderr.take().unwrap().take(8192).read_to_end(&mut err).await;
        return Err(failure(&err));
    }
    let text = String::from_utf8_lossy(&bytes);
    if text.starts_with("HTTP/1.1 200 ")
        && text
            .split_once("\r\n\r\n")
            .and_then(|(_, b)| serde_json::from_str::<Value>(b).ok())
            .is_some_and(|v| v["ok"] == true)
    {
        Ok(())
    } else {
        Err("The SSH server did not return a healthy Lanka service.")
    }
}
async fn forward(mut tcp: TcpStream, mut child: tokio::process::Child) {
    let mut pipe = tokio::io::join(child.stdout.take().unwrap(), child.stdin.take().unwrap());
    let _ = tokio::io::copy_bidirectional(&mut tcp, &mut pipe).await;
}

type Status = (&'static str, Option<&'static str>);
struct StateData {
    config: Option<Profile>,
    task: Option<JoinHandle<()>>,
    status: watch::Receiver<Status>,
}
pub struct Tunnel {
    dir: PathBuf,
    inner: Mutex<StateData>,
}

impl Drop for StateData {
    fn drop(&mut self) {
        if let Some(task) = self.task.take() {
            task.abort();
        }
    }
}
impl StateData {
    async fn stop(&mut self) {
        if let Some(task) = self.task.take() {
            task.abort();
            let _ = task.await;
        }
        self.status = watch::channel((if self.config.is_some() { "paused" } else { "off" }, None)).1;
    }
    async fn start(&mut self, dir: &Path, c: Profile, accounts: Weak<AccountStore>) -> Result<()> {
        self.stop().await;
        prepare(dir)?;
        let listener = TcpListener::bind(ADDRESS)
            .await
            .map_err(|_| "Local port 3400 is in use. Close the other tunnel or local server and reconnect.")?;
        atomic_write(&dir.join("known_hosts"), format!("lanka {}\n", c.host_key).as_bytes()).map_err(|_| SAVE)?;
        let (tx, rx) = watch::channel(("connecting", None));
        self.status = rx;
        self.config = Some(c.clone());
        let dir = dir.to_owned();
        self.task = Some(tokio::spawn(async move {
            let mut streams = JoinSet::new();
            let monitor = async {
                let mut delay = 2;
                let mut online = false;
                loop {
                    let result = timeout(Duration::from_secs(12), probe(&dir, &c)).await.unwrap_or(Err(UNREACHABLE));
                    match result {
                        Ok(()) => {
                            tx.send_replace(("connected", None));
                            if !online && let Some(a) = accounts.upgrade() {
                                a.resume_tunnel().await;
                            }
                            online = true;
                            delay = 2;
                            sleep(Duration::from_secs(60)).await;
                        }
                        Err(reason) => {
                            tx.send_replace(("retrying", Some(reason)));
                            online = false;
                            sleep(Duration::from_secs(delay)).await;
                            delay = (delay * 2).min(60);
                        }
                    }
                }
            };
            tokio::pin!(monitor);
            loop {
                tokio::select! {
                    _ = &mut monitor => break,
                    _ = streams.join_next(), if !streams.is_empty() => {},
                    result = listener.accept(), if streams.len() < 24 => {
                        match result {
                            Ok((socket, _)) => {
                                if let Ok(child) = open(&dir, &c) {
                                    streams.spawn(forward(socket, child));
                                }
                            }
                            Err(_) => sleep(Duration::from_millis(250)).await,
                        }
                    }
                }
            }
        }));
        Ok(())
    }
}

impl Tunnel {
    pub fn new(data: &Path) -> Self {
        let dir = data.join("ssh");
        let config = fs::read(dir.join(FILE))
            .ok()
            .and_then(|b| serde_json::from_slice::<Profile>(&b).ok())
            .and_then(|v| v.validated().ok());
        let status = if config.is_some() {
            ("paused", None)
        } else if dir.join(FILE).exists() {
            ("off", Some("Invalid SSH profile."))
        } else {
            ("off", None)
        };
        Self {
            dir,
            inner: Mutex::new(StateData {
                config,
                task: None,
                status: watch::channel(status).1,
            }),
        }
    }
    pub async fn restore(&self, a: Weak<AccountStore>) {
        let mut state = self.inner.lock().await;
        if let Some(c) = state.config.clone()
            && c.auto
            && state.task.is_none()
            && let Err(e) = state.start(&self.dir, c, a).await
        {
            state.status = watch::channel(("paused", Some(e))).1;
        }
    }
    pub fn available(&self, host: &str) -> bool {
        if host != ORIGIN {
            return true;
        }
        let Ok(s) = self.inner.try_lock() else { return false };
        if s.config.is_none() {
            return !self.dir.join(FILE).exists();
        }
        s.status.borrow().0 == "connected"
    }
    pub fn close(&self) {
        if let Ok(mut state) = self.inner.try_lock()
            && let Some(task) = state.task.take()
        {
            task.abort();
        }
    }
}
#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "lowercase", deny_unknown_fields)]
enum Action {
    Key,
    Connect(Profile),
    Stop,
    Forget,
    Reconnect,
}

fn in_use(e: &Engine, a: &AccountStore) -> bool {
    a.person_at(ORIGIN).is_some()
        || e.all_projects()
            .iter()
            .any(|p| e.host_of(&p.id).is_some_and(|h| h.get("url").is_some_and(|v| v == ORIGIN)))
}
fn save(dir: &Path, c: &Profile) -> Result<()> {
    atomic_write(&dir.join(FILE), &serde_json::to_vec(c).map_err(|_| SAVE)?).map_err(|_| SAVE)
}

async fn change(e: &Engine, a: &Arc<AccountStore>, action: Option<Action>) -> Result<Value> {
    let t = &a.tunnel;
    let dir = &t.dir;
    let mut s = t.inner.lock().await;
    match action {
        None => {}
        Some(Action::Key) => generate(dir).await?,
        Some(Action::Stop) => {
            s.stop().await;
            if let Some(c) = &mut s.config {
                let mut paused = c.clone();
                paused.auto = false;
                save(dir, &paused)?;
                *c = paused;
            }
        }
        Some(Action::Forget) => {
            if dir.join(FILE).exists() && in_use(e, a) {
                return Err(LOCKED);
            }
            s.stop().await;
            for name in ["identity", "identity.pub", "known_hosts", FILE] {
                if let Err(err) = fs::remove_file(dir.join(name))
                    && err.kind() != std::io::ErrorKind::NotFound
                {
                    return Err(SAVE);
                }
            }
            s.config = None;
            s.stop().await;
        }
        Some(cmd) => {
            let c = match cmd {
                Action::Connect(c) => c.validated()?,
                _ => s.config.clone().ok_or("Set up the SSH connection first.")?,
            };
            let key = read_key(dir).ok_or("Create an SSH key on this computer first.")?;
            if key == c.host_key {
                return Err("Use the server public key, not this computer’s key.");
            }
            let mut old = s.config.clone();
            if let Some(old) = &mut old {
                old.auto = c.auto;
            }
            if old.as_ref() != Some(&c) && in_use(e, a) {
                return Err(LOCKED);
            }
            let previous = s.config.clone();
            s.start(dir, c.clone(), Arc::downgrade(a)).await?;
            if let Err(error) = save(dir, &c) {
                s.config = previous;
                s.stop().await;
                return Err(error);
            }
        }
    }
    let (status, message) = *s.status.borrow();
    let mut out = json!({"status":status});
    if let Some(m) = message {
        out["message"] = json!(m);
    }
    if let Some(k) = read_key(dir) {
        out["publicKey"] = json!(k);
    }
    if let Some(c) = &s.config {
        out["config"] = json!(c);
    }
    Ok(out)
}

pub async fn endpoint(State(e): State<Arc<Engine>>, ConnectInfo(peer): ConnectInfo<SocketAddr>, req: Request) -> Response<Body> {
    if !crate::edge::from_this_machine(peer, req.headers()) || !enabled(&e) {
        return Fail::new(403, "SSH settings are available on this computer only.").reply();
    }
    let Some(a) = e.accounts() else {
        return Fail::new(503, "The engine is starting.").reply();
    };
    let action = if req.method() == axum::http::Method::POST {
        let (parts, b) = req.into_parts();
        let value = match body::parse_limit(&parts.headers, b, 4096).await {
            Ok(v) => v,
            Err(err) => return err.reply(),
        };
        let Ok(cmd) = serde_json::from_value(value) else {
            return Fail::new(400, "Check the SSH settings.").reply();
        };
        Some(cmd)
    } else {
        None
    };
    match change(&e, a, action).await {
        Ok(v) => reply(200, &v),
        Err(msg) => Fail::new(400, msg).reply(),
    }
}
pub fn enabled(e: &Engine) -> bool {
    matches!(e.config.bind.as_str(), "127.0.0.1" | "::1" | "localhost") && e.config.engine_key.is_some()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn example() -> Profile {
        let mut bytes = b"\0\0\0\x0bssh-ed25519\0\0\0\x20".to_vec();
        bytes.extend_from_slice(&[42; 32]);
        Profile {
            host: "ssh.example.test".into(),
            port: 22,
            user: "tunnel".into(),
            host_key: format!("ssh-ed25519 {} admin", STANDARD.encode(bytes)),
            auto: false,
        }
    }

    #[test]
    fn options_and_unknown_fields_are_rejected() {
        let mut p = example();
        assert!(!p.clone().validated().unwrap().host_key.contains("admin"));
        for bad in ["-F", "-o", "x y", "a\nb", "x@host", "", "host/other"] {
            p.host = bad.into();
            assert!(p.clone().validated().is_err());
        }
        p = example();
        p.port = 0;
        assert!(p.validated().is_err());
        p = example();
        p.user = "-v".into();
        assert!(p.validated().is_err());
        p = example();
        p.host_key = "ssh-ed25519 invalid".into();
        assert!(p.validated().is_err());
        let mut profile = json!(example());
        profile["action"] = json!("connect");
        assert!(serde_json::from_value::<Action>(profile.clone()).is_ok());
        profile["destination"] = json!("elsewhere");
        assert!(serde_json::from_value::<Action>(profile).is_err());
    }

    #[tokio::test]
    async fn paused_and_corrupt_profiles_block_loopback_only() {
        let d = tempfile::tempdir().unwrap();
        let t = Tunnel::new(d.path());
        assert!(t.available(ORIGIN));
        prepare(&t.dir).unwrap();
        save(&t.dir, &example()).unwrap();
        let t = Tunnel::new(d.path());
        assert!(!t.available(ORIGIN));
        assert!(t.available("https://team.example"));
        let e = crate::native::testing::open(d.path());
        let a = Arc::new(AccountStore::new(d.path().join("accounts.json"), None));
        assert_eq!(change(&e, &a, None).await.unwrap()["status"], "paused");
        let project = e.create_project("Shared");
        e.set_host(&project, Some(ORIGIN), None).unwrap();
        assert_eq!(change(&e, &a, Some(Action::Forget)).await.unwrap_err(), LOCKED);
        fs::write(t.dir.join(FILE), b"bad profile").unwrap();
        assert!(!Tunnel::new(d.path()).available(ORIGIN));
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn isolated_key_is_private_stable_and_removable() {
        if !Path::new("/usr/bin/ssh-keygen").is_file() {
            return;
        }
        let d = tempfile::tempdir().unwrap();
        let e = crate::native::testing::open(d.path());
        let a = Arc::new(AccountStore::new(d.path().join("accounts.json"), None));
        let key = change(&e, &a, Some(Action::Key)).await.unwrap();
        assert_eq!(key, change(&e, &a, Some(Action::Key)).await.unwrap());
        assert!(key["publicKey"].as_str().unwrap().starts_with("ssh-ed25519 "));
        assert_eq!(key.as_object().unwrap().len(), 2);
        let file = a.tunnel.dir.join("identity");
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(file.metadata().unwrap().permissions().mode() & 0o077, 0);
        assert_eq!(change(&e, &a, Some(Action::Forget)).await.unwrap(), json!({"status":"off"}));
        assert!(!file.exists());
    }
}
