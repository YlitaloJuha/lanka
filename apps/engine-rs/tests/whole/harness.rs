//! A temp world per test: stub CLIs and a temp HOME (never the real ones), engines started as the desktop app does, an optional host, and a small blocking HTTP client.

use serde_json::{Value, json};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::OnceLock;
use std::time::{Duration, Instant};

pub const KEY: &str = "whole-test-engine-key-0123456789";

pub struct World {
    pub dir: tempfile::TempDir,
}

impl World {
    pub fn new() -> World {
        let dir = tempfile::Builder::new().prefix("lw-").tempdir().expect("a temp dir");
        let bin = dir.path().join("bin");
        std::fs::create_dir_all(&bin).expect("bin");
        for name in ["claude", "codex"] {
            let p = bin.join(name);
            std::fs::write(&p, "#!/bin/sh\nexit 0\n").expect("a stub");
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).expect("chmod");
            }
        }
        World { dir }
    }

    pub fn path(&self, name: &str) -> PathBuf {
        self.dir.path().join(name)
    }

    /// The environment every child gets: no inherited LANKA_*, the stub CLIs first on PATH, temp homes.
    fn env(&self) -> Vec<(String, String)> {
        let mut env: Vec<(String, String)> = std::env::vars().filter(|(k, _)| !k.starts_with("LANKA_")).collect();
        let path = std::env::join_paths(std::iter::once(self.path("bin")).chain(std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default())))
            .expect("a PATH");
        let home = self.path("home").display().to_string();
        let mine = [
            ("PATH", path.display().to_string()),
            ("CLAUDE_CONFIG_DIR", self.path("claude-home").display().to_string()),
            ("CODEX_HOME", self.path("codex-home").display().to_string()),
            ("HOME", home.clone()),
            ("USERPROFILE", home),
            ("LANKA_TEST_TERMINAL", self.path("terminal.log").display().to_string()),
        ];
        for (k, v) in mine {
            env.retain(|(n, _)| n != k);
            env.push((k.into(), v));
        }
        env
    }

    pub fn engine(&self, name: &str) -> Engine {
        self.engine_with(name, &[])
    }

    pub fn engine_with(&self, name: &str, extra: &[(&str, &str)]) -> Engine {
        for _ in 0..5 {
            match Engine::spawn(self, name, extra) {
                Ok(e) => return e,
                Err(m) if m.starts_with("port:") => continue,
                Err(m) => panic!("{name}'s engine: {m}"),
            }
        }
        panic!("{name}'s engine found no free port");
    }

    /// What an engine says when it refuses to start.
    pub fn engine_refused(&self, name: &str, extra: &[(&str, &str)]) -> String {
        Engine::spawn(self, name, extra).err().expect("the engine to refuse the start")
    }

    pub fn host(&self) -> Host {
        Host::spawn(self)
    }
}

fn free_port() -> u16 {
    TcpListener::bind("127.0.0.1:0").expect("a free port").local_addr().expect("an address").port()
}

/// Reads a child's stdout until `until` matches a line, then drains the rest so the child never blocks on a full pipe. Err: what it said before it stopped.
fn wait_for_line(child: &mut Child, until: impl Fn(&str) -> bool) -> Result<(), String> {
    let out = child.stdout.take().expect("stdout");
    let mut lines = BufReader::new(out);
    let mut seen = String::new();
    loop {
        let mut line = String::new();
        if lines.read_line(&mut line).unwrap_or(0) == 0 {
            let mut err = String::new();
            if let Some(mut e) = child.stderr.take() {
                let _ = e.read_to_string(&mut err);
            }
            return Err(format!("{seen}{err}"));
        }
        seen.push_str(&line);
        if until(&line) {
            std::thread::spawn(move || {
                let mut sink = String::new();
                while lines.read_line(&mut sink).unwrap_or(0) > 0 {
                    sink.clear();
                }
            });
            return Ok(());
        }
    }
}

pub struct Engine {
    child: Child,
    pub port: u16,
}

impl Drop for Engine {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

pub struct Reply {
    pub status: u16,
    pub body: String,
}

impl Reply {
    pub fn json(&self) -> Value {
        serde_json::from_str(&self.body).unwrap_or_else(|_| panic!("not JSON ({}): {}", self.status, self.body))
    }

    /// The JSON body of an answer that must have this status (Null when it has no body).
    pub fn ok(&self, status: u16) -> Value {
        assert_eq!(self.status, status, "{}", self.body);
        if self.body.is_empty() { Value::Null } else { self.json() }
    }
}

impl Engine {
    fn spawn(world: &World, name: &str, extra: &[(&str, &str)]) -> Result<Engine, String> {
        let data = world.path(name);
        std::fs::create_dir_all(&data).expect("a data folder");
        let port = free_port();
        let mut cmd = Command::new(env!("CARGO_BIN_EXE_lanka-engine"));
        cmd.env_clear().envs(world.env());
        cmd.env("LANKA_DB", data.join("journal.sqlite"))
            .env("LANKA_LIBRARY", data.join("library"))
            .env("LANKA_DATA_DIR", &data)
            .env("LANKA_PORT", port.to_string())
            .env("LANKA_HOST_BIND", "127.0.0.1")
            .env("LANKA_ENGINE_KEY", KEY)
            .env("LANKA_GIT_LOOPBACK", "1")
            .env("LANKA_WEB_DIST", world.path("no-web"));
        for (k, v) in extra {
            cmd.env(k, v);
        }
        let mut child = cmd
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .expect("the engine to start");
        match wait_for_line(&mut child, |l| l.contains("listening on")) {
            Ok(()) => Ok(Engine { child, port }),
            Err(m) => {
                let _ = child.wait();
                Err(if m.contains("Something else listens") { format!("port: {m}") } else { m })
            }
        }
    }

    /// As the app's own window: the engine key cookie.
    fn window(&self, method: &str, path: &str, body: Option<Value>) -> Reply {
        request(self.port, method, path, &[("Cookie", format!("lanka-engine={KEY}"))], body.as_ref())
    }

    pub fn get(&self, path: &str) -> Reply {
        self.window("GET", path, None)
    }

    pub fn post(&self, path: &str, body: Value) -> Reply {
        self.window("POST", path, Some(body))
    }

    pub fn put(&self, path: &str, body: Value) -> Reply {
        self.window("PUT", path, Some(body))
    }

    pub fn delete(&self, path: &str) -> Reply {
        self.window("DELETE", path, None)
    }

    /// A request with headers of its own (the key only if given).
    pub fn raw(&self, method: &str, path: &str, headers: &[(&str, &str)], body: Option<&Value>) -> Reply {
        let headers: Vec<(&str, String)> = headers.iter().map(|(k, v)| (*k, v.to_string())).collect();
        request(self.port, method, path, &headers, body)
    }

    /// First start done: the person has a name.
    pub fn start_as(&self, name: &str) {
        self.put("/api/me/name", json!({ "name": name })).ok(200);
    }

    pub fn my_id(&self) -> String {
        self.get("/api/me").ok(200)["id"].as_str().expect("an id").to_string()
    }

    pub fn project(&self, name: &str) -> String {
        self.post("/api/projects", json!({ "name": name })).ok(201)["id"]
            .as_str()
            .expect("an id")
            .to_string()
    }

    pub fn canvas(&self, title: &str, project: Option<&str>) -> String {
        let mut body = json!({ "title": title });
        if let Some(p) = project {
            body["projectId"] = json!(p);
        }
        self.post("/api/canvases", body).ok(201)["id"].as_str().expect("an id").to_string()
    }

    /// An API token of this person (an agent): `/api/v1` and `/mcp` with it.
    pub fn token(&self, name: &str, read_only: bool) -> Agent {
        let made = self.post("/api/tokens", json!({ "name": name, "readOnly": read_only })).ok(201);
        Agent {
            port: self.port,
            token: made["token"].as_str().expect("a token").to_string(),
        }
    }
}

/// An agent on the engine, by its API token.
pub struct Agent {
    port: u16,
    pub token: String,
}

impl Agent {
    fn send(&self, method: &str, path: &str, body: Option<Value>) -> Reply {
        request(
            self.port,
            method,
            &format!("/api/v1{path}"),
            &[("Authorization", format!("Bearer {}", self.token))],
            body.as_ref(),
        )
    }

    pub fn get(&self, path: &str) -> Reply {
        self.send("GET", path, None)
    }

    pub fn post(&self, path: &str, body: Value) -> Reply {
        self.send("POST", path, Some(body))
    }

    pub fn patch(&self, path: &str, body: Value) -> Reply {
        self.send("PATCH", path, Some(body))
    }

    pub fn delete(&self, path: &str) -> Reply {
        self.send("DELETE", path, None)
    }

    pub fn note(&self, canvas: &str, text: &str) -> String {
        self.post(&format!("/canvases/{canvas}/notes"), json!({ "text": text })).ok(201)["id"]
            .as_str()
            .expect("an id")
            .to_string()
    }

    /// One JSON-RPC message to `/mcp`.
    pub fn rpc(&self, message: Value) -> Reply {
        mcp_post(self.port, Some(&self.token), message)
    }

    /// A tool's text result and whether it is an error.
    pub fn tool(&self, name: &str, arguments: Value) -> (String, bool) {
        let answer = self
            .rpc(json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": name, "arguments": arguments } }))
            .ok(200);
        let result = &answer["result"];
        (
            result["content"][0]["text"].as_str().unwrap_or_default().to_string(),
            result["isError"] == json!(true),
        )
    }
}

pub fn mcp_post(port: u16, token: Option<&str>, message: Value) -> Reply {
    let mut headers = vec![("Accept", "application/json, text/event-stream".to_string())];
    if let Some(t) = token {
        headers.push(("Authorization", format!("Bearer {t}")));
    }
    request(port, "POST", "/mcp", &headers, Some(&message))
}

/// One HTTP/1.1 request (`Connection: close`). An engine that refuses before it reads the body may reset the connection before the answer is read: the request goes again.
pub fn request(port: u16, method: &str, path: &str, headers: &[(&str, String)], body: Option<&Value>) -> Reply {
    let payload = body.map(Value::to_string).unwrap_or_default();
    let mut head = format!("{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n");
    for (k, v) in headers {
        head.push_str(&format!("{k}: {v}\r\n"));
    }
    if body.is_some() {
        head.push_str(&format!("Content-Type: application/json\r\nContent-Length: {}\r\n", payload.len()));
    }
    head.push_str("\r\n");
    for _ in 0..5 {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).expect("to connect");
        stream.set_read_timeout(Some(Duration::from_secs(30))).ok();
        let mut raw = Vec::new();
        let sent = stream.write_all(head.as_bytes()).and_then(|_| stream.write_all(payload.as_bytes()));
        let read = stream.read_to_end(&mut raw);
        let Some(split) = raw.windows(4).position(|w| w == b"\r\n\r\n") else {
            assert!(sent.is_err() || read.is_err(), "no answer to {method} request");
            continue;
        };
        let head = String::from_utf8_lossy(&raw[..split]).into_owned();
        let status = head.split_whitespace().nth(1).and_then(|s| s.parse().ok()).expect("a status");
        let rest = &raw[split + 4..];
        let bytes = if head.to_ascii_lowercase().contains("transfer-encoding: chunked") {
            unchunk(rest)
        } else {
            rest.to_vec()
        };
        return Reply {
            status,
            body: String::from_utf8_lossy(&bytes).into_owned(),
        };
    }
    panic!("connection reset repeatedly during {method} request");
}

fn unchunk(mut rest: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    while let Some(at) = rest.windows(2).position(|w| w == b"\r\n") {
        let size = usize::from_str_radix(String::from_utf8_lossy(&rest[..at]).trim(), 16).unwrap_or(0);
        if size == 0 {
            break;
        }
        out.extend_from_slice(&rest[at + 2..at + 2 + size]);
        rest = &rest[at + 2 + size + 2..];
    }
    out
}

/// Polls until `f` gives Some, or panics after `secs`.
pub fn eventually<T>(what: &str, secs: u64, mut f: impl FnMut() -> Option<T>) -> T {
    let end = Instant::now() + Duration::from_secs(secs);
    loop {
        if let Some(v) = f() {
            return v;
        }
        assert!(Instant::now() < end, "timed out waiting for {what}");
        std::thread::sleep(Duration::from_millis(50));
    }
}

// --- The host ---

pub struct Host {
    child: Child,
    pub port: u16,
    data: PathBuf,
}

impl Drop for Host {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// `target/<profile>/lanka-host`, built once per test run (cargo builds only a package's own binaries for its tests).
fn host_bin() -> &'static Path {
    static BIN: OnceLock<PathBuf> = OnceLock::new();
    BIN.get_or_init(|| {
        let profile = Path::new(env!("CARGO_BIN_EXE_lanka-engine")).parent().expect("target/<profile>").to_path_buf();
        let mut build = Command::new(std::env::var("CARGO").unwrap_or_else(|_| "cargo".into()));
        build.args(["build", "-q", "-p", "lanka-host"]);
        if profile.file_name().is_some_and(|n| n == "release") {
            build.arg("--release");
        }
        assert!(build.status().expect("cargo").success(), "cargo build -p lanka-host failed");
        profile.join(if cfg!(windows) { "lanka-host.exe" } else { "lanka-host" })
    })
}

fn unescape(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < b.len() {
        match (
            b[i],
            b.get(i + 1..i + 3).and_then(|h| u8::from_str_radix(std::str::from_utf8(h).ok()?, 16).ok()),
        ) {
            (b'%', Some(n)) => {
                out.push(n);
                i += 3;
            }
            (c, _) => {
                out.push(c);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

impl Host {
    fn spawn(world: &World) -> Host {
        let data = world.path("host");
        for _ in 0..5 {
            let port = free_port();
            let mut cmd = Command::new(host_bin());
            cmd.env_clear().envs(world.env());
            cmd.env("LANKA_HOST_DATA", &data)
                .env("LANKA_HOST_PORT", port.to_string())
                .env("LANKA_HOST_DEBOUNCE_MS", "50")
                .env("LANKA_HOST_BACKUP_HOUR", "off");
            let mut child = cmd
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .spawn()
                .expect("the host to start");
            if wait_for_line(&mut child, |l| l.contains("listening on")).is_ok() {
                return Host { child, port, data };
            }
            let _ = child.wait();
        }
        panic!("the host found no free port");
    }

    pub fn url(&self) -> String {
        format!("http://127.0.0.1:{}", self.port)
    }

    /// One request to the host's admin socket: the key file in the data folder, one JSON line.
    #[cfg(unix)]
    pub fn admin(&self, op: &str, args: Value) -> Value {
        use std::os::unix::net::UnixStream;
        let sock = self.data.join("admin.sock");
        assert!(sock.as_os_str().len() <= 100, "the temp folder's path is too long for the host's admin socket");
        let key = eventually("the admin key", 10, || std::fs::read_to_string(self.data.join("admin.key")).ok())
            .trim()
            .to_string();
        let mut s = UnixStream::connect(&sock).expect("the admin socket");
        s.write_all(format!("{}\n", json!({ "key": key, "op": op, "args": args })).as_bytes())
            .expect("to write");
        let mut got = String::new();
        s.read_to_string(&mut got).expect("an answer");
        let res: Value = serde_json::from_str(&got).expect("JSON from the admin");
        assert_eq!(res["ok"], json!(true), "{op}: {}", res["error"]);
        res["result"].clone()
    }

    #[cfg(not(unix))]
    pub fn admin(&self, _op: &str, _args: Value) -> Value {
        unimplemented!("the host's admin pipe on Windows")
    }

    /// A team and its people, the first one its admin, each with an account on the host: their ids.
    pub fn team_of(&self, team: &str, people: &[&str]) -> Vec<String> {
        self.admin("teams.create", json!({ "id": team, "name": team }));
        people
            .iter()
            .enumerate()
            .map(|(i, name)| {
                let id = self.admin("people.add", json!({ "name": name }))["id"].as_str().expect("an id").to_string();
                self.admin("teams.add", json!({ "team": team, "person": id, "admin": i == 0 }));
                id
            })
            .collect()
    }

    /// Joins an engine to the host as that person: a recovery link and password, as e2e/setup.ts does.
    pub fn join(&self, engine: &Engine, person: &str) {
        let made = self.admin("people.recover", json!({ "person": person }));
        let token = unescape(made["link"].as_str().and_then(|l| l.split("/join/").nth(1)).expect("a link"));
        engine
            .post("/api/join", json!({ "host": self.url(), "token": token, "password": made["password"] }))
            .ok(200);
    }
}
