//! Agent commands, run by the engine's executable (the desktop app execs it): `--mcp` (the stdio MCP server),
//! `--hook <kind> <plugin root> <plugin data>` and `--ring <plugin data> [saved]` /
//! `--ring save <plugin data> <key>` (the plugin's hooks and ring monitor). They reach the running engine
//! through `engine.json` (its port and this start's key, in the app's data folder), blocking, with nothing but std.
//! The app's data folder: `--lanka-data=<folder>`, else `LANKA_DESKTOP_DATA`, else the system's place for it.

use crate::native::agents::mcp_views::UI_HEADER;
use regex::Regex;
use serde_json::{Value, json};
use std::fs;
use std::io::{BufRead, Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime};

pub const NOT_RUNNING: &str = "Lanka isn’t running on this computer: open the Lanka app, then try again.";
const ENGINE_KEY_COOKIE: &str = "lanka-engine";
/// With the engine's key: this request is the local agent's, not the window's.
const LOCAL_AGENT_HEADER: &str = "x-lanka-agent";
/// `Lanka --mcp --as <cli>`: which CLI's agent the engine acts as on `/mcp`.
const AS_HEADER: &str = "x-lanka-as";
const DATA_FLAG: &str = "--lanka-data=";
/// How long a session counts as a Lanka session, and keeps its keyword mark.
const SESSION: Duration = Duration::from_secs(720 * 60);

const QUESTION_REFUSED: &str = "Your person reads only Lanka, not this terminal: nobody will see this question. Ask in Lanka instead: reply_to_request with the question in text and, for a choice, short answers in options (buttons in their chat). Then stop: their answer comes as their next message.";
const DENIED: &str = "Your person denied this in Lanka. Say so in your reply and stop; don’t try another way around it.";
const EXPIRED: &str = "Your person didn’t answer in Lanka in time, which counts as a no. Say so in your reply and stop.";

#[derive(Debug, PartialEq, Eq)]
pub enum Mode {
    Mcp,
    /// `--hook` or `--ring`, with what follows it.
    Cli(String, Vec<String>),
}

pub fn mode_of(args: &[String]) -> Option<Mode> {
    if let Some(at) = args.iter().position(|a| a == "--hook" || a == "--ring") {
        return Some(Mode::Cli(args[at].clone(), args[at + 1..].to_vec()));
    }
    args.iter().any(|a| a == "--mcp").then_some(Mode::Mcp)
}

/// The CLI after `--as`, when there is one.
pub fn as_of(args: &[String]) -> Option<String> {
    args.iter()
        .position(|a| a == "--as")
        .and_then(|at| args.get(at + 1))
        .filter(|c| !c.starts_with("--"))
        .cloned()
}

/// Runs a command of Claude Code's and gives its exit code; None: these arguments start the engine.
pub fn run(args: &[String]) -> Option<i32> {
    let mode = mode_of(args)?;
    let data = data_dir(args, |k| std::env::var(k).ok().filter(|v| !v.is_empty()));
    Some(match mode {
        Mode::Mcp => {
            serve_mcp_as(&data, std::io::stdin().lock(), Box::new(std::io::stdout()), as_of(args));
            0
        }
        Mode::Cli(kind, rest) => cli(&kind, &rest, &data),
    })
}

/// The desktop app's data folder (`apps/desktop-rs/src/paths.rs`).
fn data_dir(args: &[String], var: impl Fn(&str) -> Option<String>) -> PathBuf {
    if let Some(d) = args.iter().find_map(|a| a.strip_prefix(DATA_FLAG)).filter(|d| !d.is_empty()) {
        return d.into();
    }
    if let Some(d) = var("LANKA_DESKTOP_DATA") {
        return d.into();
    }
    let home = PathBuf::from(var(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).unwrap_or_default());
    let base = if cfg!(windows) {
        var("LOCALAPPDATA").map(PathBuf::from).unwrap_or_else(|| home.join("AppData").join("Local"))
    } else if cfg!(target_os = "macos") {
        home.join("Library").join("Application Support")
    } else {
        var("XDG_CONFIG_HOME").map(PathBuf::from).unwrap_or_else(|| home.join(".config"))
    };
    base.join("io.github.ylitalojuha.lanka")
}

// --- Talking to the engine ---

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct State {
    pub port: u16,
    pub key: String,
}

/// engine.json's port and key; None when it's missing or broken.
pub fn read_state(app_data: &Path) -> Option<State> {
    let v: Value = serde_json::from_str(&fs::read_to_string(app_data.join("engine.json")).ok()?).ok()?;
    let port = u16::try_from(v.get("port")?.as_u64()?).ok()?;
    let key = v.get("key")?.as_str().filter(|k| !k.is_empty())?.to_string();
    Some(State { port, key })
}

pub struct Answer {
    pub status: u16,
    pub kind: String,
    pub body: String,
}

/// One request to the engine, with no time limit (on silence) unless `ms`: a tool may wait for asks up to 55 minutes.
pub fn call(s: &State, method: &str, url: &str, body: Option<&str>, ms: Option<Duration>, headers: &[(&str, &str)]) -> std::io::Result<Answer> {
    let addr = SocketAddr::from(([127, 0, 0, 1], s.port));
    let mut sock = TcpStream::connect_timeout(&addr, Duration::from_secs(5))?;
    sock.set_read_timeout(ms)?;
    let mut head = format!(
        "{method} {url} HTTP/1.1\r\nhost: 127.0.0.1:{}\r\nconnection: close\r\ncookie: {ENGINE_KEY_COOKIE}={}\r\naccept: application/json, text/event-stream\r\n",
        s.port, s.key
    );
    for (k, v) in headers {
        head.push_str(&format!("{k}: {v}\r\n"));
    }
    if let Some(b) = body {
        head.push_str(&format!("content-type: application/json\r\ncontent-length: {}\r\n", b.len()));
    }
    head.push_str("\r\n");
    sock.write_all(head.as_bytes())?;
    if let Some(b) = body {
        sock.write_all(b.as_bytes())?;
    }
    let mut raw = Vec::new();
    sock.read_to_end(&mut raw)?;
    parse_answer(&raw).ok_or_else(|| std::io::Error::other("bad answer"))
}

fn find(hay: &[u8], needle: &[u8]) -> Option<usize> {
    hay.windows(needle.len()).position(|w| w == needle)
}

fn parse_answer(raw: &[u8]) -> Option<Answer> {
    let end = find(raw, b"\r\n\r\n")?;
    let head = String::from_utf8_lossy(&raw[..end]);
    let mut lines = head.split("\r\n");
    let status = lines.next()?.split_whitespace().nth(1)?.parse().ok()?;
    let (mut kind, mut chunked) = (String::new(), false);
    for l in lines {
        let Some((k, v)) = l.split_once(':') else { continue };
        match k.trim().to_ascii_lowercase().as_str() {
            "content-type" => kind = v.trim().to_string(),
            "transfer-encoding" => chunked = v.to_ascii_lowercase().contains("chunked"),
            _ => {}
        }
    }
    let rest = &raw[end + 4..];
    let body = if chunked { dechunk(rest) } else { rest.to_vec() };
    Some(Answer {
        status,
        kind,
        body: String::from_utf8_lossy(&body).into_owned(),
    })
}

fn dechunk(mut rest: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    while let Some(nl) = find(rest, b"\r\n") {
        let size = String::from_utf8_lossy(&rest[..nl]);
        let Ok(n) = usize::from_str_radix(size.split(';').next().unwrap_or("").trim(), 16) else {
            break;
        };
        rest = &rest[nl + 2..];
        if n == 0 || rest.len() < n {
            out.extend_from_slice(&rest[..rest.len().min(n)]);
            break;
        }
        out.extend_from_slice(&rest[..n]);
        rest = rest.get(n + 2..).unwrap_or(&[]);
    }
    out
}

fn answers(s: &State) -> bool {
    call(s, "GET", "/api/health", None, Some(Duration::from_secs(3)), &[]).is_ok_and(|a| a.status == 200)
}

// --- `--mcp` ---

struct Finder {
    app_data: PathBuf,
    found: Option<State>,
}

impl Finder {
    fn find(&mut self) -> Result<State, String> {
        if self.found.is_none() {
            self.found = read_state(&self.app_data).filter(answers);
        }
        self.found.clone().ok_or_else(|| NOT_RUNNING.into())
    }
}

/// JSON-RPC messages in an answer: a JSON body, or an event stream's data lines.
fn messages_in(a: &Answer) -> Vec<Value> {
    if a.body.trim().is_empty() {
        return vec![];
    }
    let texts: Vec<&str> = if a.kind.contains("text/event-stream") {
        a.body.lines().filter_map(|l| l.strip_prefix("data:")).map(str::trim).collect()
    } else {
        vec![a.body.as_str()]
    };
    texts
        .into_iter()
        .filter(|t| !t.is_empty())
        .filter_map(|t| serde_json::from_str::<Value>(t).ok())
        .flat_map(|v| match v {
            Value::Array(a) => a,
            v => vec![v],
        })
        .collect()
}

fn error_for(id: Option<&Value>, message: &str, code: i64) -> Value {
    json!({ "jsonrpc": "2.0", "id": id.cloned().unwrap_or(Value::Null), "error": { "code": code, "message": message } })
}

type Out = Arc<Mutex<Box<dyn Write + Send>>>;

fn write_line(out: &Out, v: &Value) {
    if let Ok(mut o) = out.lock() {
        let _ = writeln!(o, "{v}");
        let _ = o.flush();
    }
}

fn pass(finder: &Mutex<Finder>, out: &Out, m: &Value, line: &str, as_cli: Option<&str>, ui: bool) {
    let mut headers: Vec<(&str, &str)> = as_cli.map(|c| (AS_HEADER, c)).into_iter().collect();
    static SESSION: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    headers.push(("x-lanka-session", SESSION.get_or_init(|| uuid::Uuid::new_v4().to_string())));
    if ui {
        headers.push((UI_HEADER, "1"));
    }
    let expects = m.get("id").is_some() && m.get("method").is_some();
    let id = m.get("id");
    let find = || finder.lock().map_err(|_| "Lanka’s bridge failed".to_string())?.find();
    let attempt = || -> Result<(), String> {
        let mut s = find()?;
        let mut a = call(&s, "POST", "/mcp", Some(line), None, &headers).ok();
        // The app started again (a new key) or stopped: find it once more
        if a.as_ref().is_none_or(|a| a.status == 403) {
            if let Ok(mut f) = finder.lock() {
                f.found = None;
            }
            s = find()?;
            a = Some(call(&s, "POST", "/mcp", Some(line), None, &headers).map_err(|e| e.to_string())?);
        }
        let a = a.expect("an answer");
        if (200..300).contains(&a.status) {
            for v in messages_in(&a) {
                write_line(out, &v);
            }
            return Ok(());
        }
        if !expects {
            return Ok(());
        }
        let said = serde_json::from_str::<Value>(&a.body)
            .ok()
            .and_then(|v| v.pointer("/error/message")?.as_str().map(str::to_string));
        write_line(out, &error_for(id, &said.unwrap_or_else(|| format!("Lanka answered {}", a.status)), -32000));
        Ok(())
    };
    if let Err(e) = attempt()
        && let (Some(id), Some(method)) = (id, m["method"].as_str())
    {
        let reply = if e == NOT_RUNNING && method != "tools/call" {
            crate::native::agents::mcp::discovery(method, id, &m["params"], ui || takes_views(&m["params"]), None)
        } else {
            error_for(Some(id), &e, -32000)
        };
        write_line(out, &reply);
    }
}

/// One stdio session, including calls made after a manual restart of Lanka.
pub fn serve_mcp_as(app_data: &Path, input: impl BufRead, output: Box<dyn Write + Send>, as_cli: Option<String>) {
    let out: Out = Arc::new(Mutex::new(output));
    let mut ui = false;
    let finder = Arc::new(Mutex::new(Finder {
        app_data: app_data.to_path_buf(),
        found: None,
    }));
    for raw in input.lines() {
        let Ok(raw) = raw else { break };
        let line = raw.trim().to_string();
        if line.is_empty() {
            continue;
        }
        let Ok(m) = serde_json::from_str::<Value>(&line) else {
            write_line(&out, &error_for(None, "Parse error", -32700));
            continue;
        };
        if m.get("id").is_none() {
            continue;
        }
        // Each on its own: a tool waiting for asks mustn't hold the others up
        let (finder, out, as_cli, now) = (finder.clone(), out.clone(), as_cli.clone(), ui);
        if m["method"] == "initialize" {
            let params = &m["params"];
            // Codex Desktop shares the CLI registration and can discover views from the tool metadata.
            ui = takes_views(params)
                || (as_cli.as_deref() == Some("codex") && params["capabilities"]["extensions"][crate::native::agents::mcp_views::UI_EXT].is_null());
        }
        std::thread::spawn(move || pass(&finder, &out, &m, &line, as_cli.as_deref(), now));
    }
}

/// The client's `initialize` advertised MCP App views: the engine hears it on every later call (`/mcp` keeps no session).
fn takes_views(params: &Value) -> bool {
    crate::native::agents::mcp_views::asks_for_ui(&Default::default(), params)
}

// --- Small file marks ---

fn touch(file: &Path) {
    let now = SystemTime::now();
    let done = fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(false)
        .open(file)
        .and_then(|f| f.set_modified(now));
    if done.is_err() {
        let _ = fs::write(file, "");
    }
}

fn fresh(file: &Path, within: Duration) -> bool {
    fs::metadata(file)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| SystemTime::now().duration_since(t).ok())
        .is_some_and(|age| age < within)
}

fn prune(folder: &Path, within: Duration, matches: impl Fn(&str) -> bool) {
    let Ok(read) = fs::read_dir(folder) else { return };
    for e in read.flatten() {
        if matches(&e.file_name().to_string_lossy()) && !fresh(&e.path(), within) {
            let _ = fs::remove_file(e.path());
        }
    }
}

fn private_dir(dir: &Path) -> std::io::Result<()> {
    fs::create_dir_all(dir)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(dir, fs::Permissions::from_mode(0o700));
    }
    Ok(())
}

fn write_private(file: &Path, text: &str) -> std::io::Result<()> {
    fs::write(file, text)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(file, fs::Permissions::from_mode(0o600))?;
    }
    Ok(())
}

// --- The hooks ---

/// One call to the engine's agent API as the local agent; None when no engine answers.
fn v1(app_data: &Path, method: &str, route: &str, body: Option<Value>, ms: Duration) -> Option<Answer> {
    let s = read_state(app_data)?;
    call(
        &s,
        method,
        &format!("/api/v1/{route}"),
        body.map(|b| b.to_string()).as_deref(),
        Some(ms),
        &[(LOCAL_AGENT_HEADER, "local")],
    )
    .ok()
}

fn ok(a: &Option<Answer>) -> bool {
    a.as_ref().is_some_and(|a| (200..300).contains(&a.status))
}

fn parsed(a: &Option<Answer>) -> Value {
    a.as_ref().and_then(|a| serde_json::from_str(&a.body).ok()).unwrap_or(Value::Null)
}

const KINDS: [&str; 9] = ["keyword", "after", "notify", "stop", "limit", "compact", "compacted", "question", "approve"];

fn tool(name: &str) -> String {
    format!("mcp__plugin_lanka_lanka__{name}")
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct Ran {
    pub code: i32,
    pub stdout: String,
    pub stderr: String,
}

pub struct Hook<'a> {
    pub kind: &'a str,
    /// The hook's JSON, from stdin.
    pub input: &'a str,
    pub plugin_root: &'a str,
    pub plugin_data: &'a str,
    /// The app's data folder, with engine.json.
    pub app_data: &'a Path,
    pub unattended: bool,
}

fn safe_id(s: &str) -> String {
    s.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-').collect()
}

/// One hook call; never fails: a hook that fails must not stop Claude Code.
pub fn run_hook(o: &Hook) -> Ran {
    let mut out = Ran::default();
    let Ok(input) = serde_json::from_str::<Value>(o.input) else { return out };
    let str_of = |k: &str| input.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    let sid = safe_id(&str_of("session_id"));
    if o.kind == "keyword" {
        out.stdout = keyword(&str_of("prompt"), &sid, o);
        return out;
    }
    if sid.is_empty() || o.plugin_data.is_empty() {
        return out;
    }
    let dir = Path::new(o.plugin_data).join("attention");
    if private_dir(&dir).is_err() {
        return out;
    }
    let lanka_file = dir.join(format!("{sid}.lanka"));
    let raised = dir.join(format!("{sid}.raised"));
    let answering = dir.join(format!("{sid}.answering"));
    let lanka_session = || fresh(&lanka_file, SESSION);
    let five = Duration::from_secs(5);
    let clear_raise = || {
        if raised.exists() {
            let _ = fs::remove_file(&raised);
            v1(o.app_data, "DELETE", "attention", Some(json!({})), five);
        }
    };
    match o.kind {
        "after" => {
            let t = str_of("tool_name");
            if t == tool("wait_for_requests") || t == tool("list_requests") {
                touch(&lanka_file);
                touch(&answering);
            } else if t.starts_with(&tool("")) {
                touch(&lanka_file);
            }
            clear_raise();
        }
        "stop" => {
            let _ = fs::remove_file(&answering);
            clear_raise();
            prune(&dir, SESSION, |n| n.ends_with(".lanka"));
        }
        "question" => {
            if answering.exists() {
                out = Ran {
                    code: 2,
                    stdout: String::new(),
                    stderr: format!("{QUESTION_REFUSED}\n"),
                };
            }
        }
        "approve" => {
            if !o.unattended && answering.exists() {
                out.stdout = approve(o.app_data, &input);
            }
        }
        "notify" => {
            let kind: String = str_of("notification_type").chars().filter(|c| c.is_ascii_lowercase() || *c == '_').collect();
            if lanka_session() && !kind.is_empty() {
                let body = json!({ "kind": kind, "title": str_of("title"), "message": str_of("message") });
                if ok(&v1(o.app_data, "POST", "attention", Some(body), five)) {
                    touch(&raised);
                }
            }
        }
        "limit" => {
            if lanka_session() && ok(&v1(o.app_data, "POST", "attention", Some(json!({ "kind": "usage_limit" })), five)) {
                touch(&raised);
            }
        }
        "compact" if lanka_session() => {
            v1(o.app_data, "POST", "compacting", Some(json!({})), five);
        }
        "compacted" if lanka_session() => {
            v1(o.app_data, "DELETE", "compacting", Some(json!({})), five);
        }
        _ => {}
    }
    out
}

/// The whole word "lanka" brings Lanka's context in once a session; "lanka listen" asks for /lanka:listen.
fn keyword(prompt: &str, sid: &str, o: &Hook) -> String {
    let text = prompt.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase();
    let word = Regex::new(r"(^|[^a-z0-9_])lanka([^a-z0-9_]|$)").expect("regex");
    if text.starts_with("/lanka:") || !word.is_match(&text) {
        return String::new();
    }
    let mut first = true;
    if !o.plugin_data.is_empty() && !sid.is_empty() {
        let folder = Path::new(o.plugin_data).join("keyword");
        if private_dir(&folder).is_ok() {
            let mark = folder.join(sid);
            first = !mark.exists();
            touch(&mark);
            prune(&folder, SESSION, |_| true);
        }
    }
    let read = |name: &str| fs::read_to_string(Path::new(o.plugin_root).join("hooks").join(name)).unwrap_or_default();
    let listen = Regex::new(r"(^|[^a-z0-9_])lanka[^a-z0-9_]+listen([^a-z0-9_]|$)")
        .expect("regex")
        .is_match(&text);
    [
        if first { read("keyword-context.txt") } else { String::new() },
        if listen { read("keyword-listen.txt") } else { String::new() },
    ]
    .into_iter()
    .filter(|s| !s.is_empty())
    .collect::<Vec<_>>()
    .join("\n")
}

fn decision(behavior: &str, message: Option<&str>) -> String {
    let mut d = json!({ "behavior": behavior });
    if let Some(m) = message {
        d["message"] = json!(m);
    }
    format!("{}\n", json!({ "hookSpecificOutput": { "hookEventName": "PermissionRequest", "decision": d } }))
}

/// Asks the person in their chat; Lanka gives up after 4 minutes, inside the hook's 5. Nothing printed: the terminal's own dialog.
fn approve(app_data: &Path, input: &Value) -> String {
    let sixty = Duration::from_secs(60);
    let tool_input = input.get("tool_input").filter(|t| t.is_object()).cloned().unwrap_or_else(|| json!({}));
    let made = v1(
        app_data,
        "POST",
        "approvals",
        Some(json!({ "tool_name": input.get("tool_name"), "tool_input": tool_input })),
        sixty,
    );
    let id: String = parsed(&made)
        .get("id")
        .map(|v| v.as_str().map_or(v.to_string(), str::to_string))
        .unwrap_or_default()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
        .collect();
    if !ok(&made) || id.is_empty() {
        return String::new();
    }
    for _ in 0..5 {
        let got = v1(app_data, "GET", &format!("approvals/{id}?wait=50"), None, sixty);
        if !ok(&got) {
            return String::new();
        }
        match parsed(&got).get("state").and_then(Value::as_str) {
            Some("allowed") => return decision("allow", None),
            Some("denied") => return decision("deny", Some(DENIED)),
            Some("expired") => return decision("deny", Some(EXPIRED)),
            _ => {}
        }
    }
    String::new()
}

// --- The ring ---

/// The ring's waits; tests shorten them.
#[derive(Clone)]
pub struct Timings {
    pub first: Duration,
    pub max: Duration,
    pub file_poll: Duration,
    pub remind: Duration,
    /// Down at least this long: say Lanka is back.
    pub back: Duration,
    /// How long the engine holds a poll (seconds); its own default when unset.
    pub hold_s: Option<u64>,
}

impl Default for Timings {
    fn default() -> Self {
        Timings {
            first: Duration::from_secs(2),
            max: Duration::from_secs(60),
            file_poll: Duration::from_secs(2),
            remind: Duration::from_secs(600),
            back: Duration::from_secs(60),
            hold_s: None,
        }
    }
}

fn valid_key(k: &str) -> bool {
    (1..=100).contains(&k.len()) && k.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

fn read_key(file: &Path) -> String {
    fs::read_to_string(file).map(|s| s.trim().to_string()).unwrap_or_default()
}

/// Saves the ring key, owner only, then waits up to `take` for a running monitor to take it.
pub fn save_ring(plugin_data: &str, key: &str, take: Duration) -> Ran {
    if !valid_key(key) {
        return Ran {
            code: 1,
            stdout: String::new(),
            stderr: "That isn’t a Lanka ring key.\n".into(),
        };
    }
    let dir = Path::new(plugin_data);
    let saved = private_dir(dir).and_then(|_| {
        let _ = fs::remove_file(dir.join("ring.taken"));
        write_private(&dir.join("ring.tmp"), &format!("{key}\n"))?;
        fs::rename(dir.join("ring.tmp"), dir.join("ring"))
    });
    if let Err(e) = saved {
        return Ran {
            code: 1,
            stdout: String::new(),
            stderr: format!("{e}\n"),
        };
    }
    let end = Instant::now() + take;
    loop {
        if read_key(&dir.join("ring.taken")) == key {
            return Ran {
                code: 0,
                stdout: "Saved. Lanka's monitor rings here when an ask waits.\n".into(),
                stderr: String::new(),
            };
        }
        if Instant::now() >= end {
            break;
        }
        std::thread::sleep(Duration::from_millis(250));
    }
    Ran {
        code: 0,
        stdout: "Saved, but no ring monitor took the key: this Claude Code didn't start Lanka's plugin monitor. Start the ring with the Monitor tool, as the skill says.\n".into(),
        stderr: String::new(),
    }
}

fn nap(ms: Duration, stopped: &AtomicBool) {
    let end = Instant::now() + ms;
    while !stopped.load(Ordering::SeqCst) && Instant::now() < end {
        std::thread::sleep(Duration::from_millis(50).min(end.saturating_duration_since(Instant::now())));
    }
}

fn plural(n: u64, one: &str, many: &str) -> String {
    if n == 1 { format!("1 {one}") } else { format!("{n} {many}") }
}

fn waiting(asks: u64, events: u64) -> String {
    if asks > 0 && events > 0 {
        format!(
            "{} and {} wait",
            plural(asks, "ask", "asks"),
            plural(events, "watched change", "watched changes")
        )
    } else if asks > 0 {
        plural(asks, "ask waits", "asks wait")
    } else {
        plural(events, "watched change waits", "watched changes wait")
    }
}

fn fetch_hint(asks: u64, events: u64) -> &'static str {
    if asks > 0 && events > 0 {
        "Fetch asks with wait_for_requests, then changes with wait_for_events (timeoutSeconds 0)."
    } else if asks > 0 {
        "Fetch with wait_for_requests (timeoutSeconds 0) and answer."
    } else {
        "Fetch with wait_for_events (timeoutSeconds 0) and report."
    }
}

pub struct Ring<'a> {
    pub plugin_data: &'a str,
    pub app_data: &'a Path,
    /// The skill's own Monitor run: take the key saved now, however old.
    pub saved: bool,
    pub timings: Timings,
}

/// Waits for its key, then long-polls the engine's ring; a dropped engine only pauses it. Returns the exit code.
pub fn run_ring(o: &Ring, out: &mut dyn FnMut(&str), stopped: &AtomicBool) -> i32 {
    let t = &o.timings;
    let file = Path::new(o.plugin_data).join("ring");
    // A plugin monitor starts on the skill, before it saves a new key: an older one (over a minute) isn't this session's
    let old = if !o.saved && file.exists() && !fresh(&file, Duration::from_secs(60)) {
        read_key(&file)
    } else {
        String::new()
    };
    let key = loop {
        if stopped.load(Ordering::SeqCst) {
            return 0;
        }
        let key = read_key(&file);
        if !key.is_empty() && key != old && valid_key(&key) {
            break key;
        }
        nap(t.file_poll, stopped);
    };
    let _ = write_private(&Path::new(o.plugin_data).join("ring.taken"), &format!("{key}\n"));

    let mut wait = t.first;
    let (mut last_asks, mut last_events) = (0u64, 0u64);
    let mut told_at: Option<Instant> = None;
    let mut reminders = 0;
    let mut down_since: Option<Instant> = None;
    let mut after = String::new();
    while !stopped.load(Ordering::SeqCst) {
        let a = read_state(o.app_data).and_then(|s| call(&s, "GET", &format!("/api/ring/{key}{after}"), None, Some(Duration::from_secs(40)), &[]).ok());
        if stopped.load(Ordering::SeqCst) {
            break;
        }
        match a.as_ref().map(|a| a.status) {
            Some(200) => {
                let now = Instant::now();
                if let Some(since) = down_since.take() {
                    let down = now.duration_since(since);
                    if down >= t.back {
                        let s = down.as_secs_f64().round() as u64;
                        let how = if s < 90 {
                            format!("{s} s")
                        } else {
                            format!("{} min", (s as f64 / 60.0).round() as u64)
                        };
                        out(&format!(
                            "Lanka is back after {how}. Check with wait_for_requests and wait_for_events; if Lanka's tools are missing, the person runs /mcp reconnect all."
                        ));
                    }
                }
                wait = t.first;
                let got = parsed(&a);
                let asks = got.get("asks").and_then(Value::as_u64).unwrap_or(0);
                let events = got.get("events").and_then(Value::as_u64).unwrap_or(0);
                if asks > last_asks || events > last_events {
                    out(&format!("Lanka: {} for you. {}", waiting(asks, events), fetch_hint(asks, events)));
                    told_at = Some(now);
                    reminders = 0;
                } else if asks + events > 0 && reminders < 3 && told_at.is_none_or(|at| now.duration_since(at) >= t.remind) {
                    out(&format!("Lanka: still {} for you. {}", waiting(asks, events), fetch_hint(asks, events)));
                    told_at = Some(now);
                    reminders += 1;
                }
                (last_asks, last_events) = (asks, events);
                after = format!("?after={asks}.{events}{}", t.hold_s.map(|h| format!("&wait={h}")).unwrap_or_default());
            }
            Some(404) => {
                out("This Lanka ring key no longer works: another session took over listening, or the token was revoked. The ring stopped.");
                return 0;
            }
            _ => {
                down_since.get_or_insert_with(Instant::now);
                nap(wait, stopped);
                wait = (wait * 2).min(t.max);
            }
        }
    }
    0
}

// --- The command line ---

static STOP: AtomicBool = AtomicBool::new(false);

#[cfg(unix)]
extern "C" fn on_signal(_: libc::c_int) {
    STOP.store(true, Ordering::SeqCst);
}

fn cli(mode: &str, args: &[String], app_data: &Path) -> i32 {
    let arg = |i: usize| args.get(i).map(String::as_str).unwrap_or("");
    let print = |r: &Ran| {
        print!("{}", r.stdout);
        eprint!("{}", r.stderr);
        let _ = std::io::stdout().flush();
        r.code
    };
    if mode == "--hook" {
        if !KINDS.contains(&arg(0)) {
            eprintln!("Lanka --hook: unknown kind {}", arg(0));
            return 0;
        }
        let mut input = String::new();
        let _ = std::io::stdin().read_to_string(&mut input);
        let unattended = std::env::var("LANKA_UNATTENDED").is_ok_and(|v| !v.is_empty());
        return print(&run_hook(&Hook {
            kind: arg(0),
            input: &input,
            plugin_root: arg(1),
            plugin_data: arg(2),
            app_data,
            unattended,
        }));
    }
    if arg(0) == "save" {
        return print(&save_ring(arg(1), arg(2), Duration::from_secs(5)));
    }
    #[cfg(unix)]
    unsafe {
        libc::signal(libc::SIGINT, on_signal as *const () as libc::sighandler_t);
        libc::signal(libc::SIGTERM, on_signal as *const () as libc::sighandler_t);
    }
    let mut say = |line: &str| {
        println!("{line}");
        let _ = std::io::stdout().flush();
    };
    run_ring(
        &Ring {
            plugin_data: arg(0),
            app_data,
            saved: arg(1) == "saved",
            timings: Timings::default(),
        },
        &mut say,
        &STOP,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;
    use std::net::TcpListener;

    fn s(a: &[&str]) -> Vec<String> {
        a.iter().map(|x| x.to_string()).collect()
    }

    /// A stand-in engine: answers each request with `reply(request text)` and keeps what it was asked.
    fn engine(reply: impl Fn(&str) -> String + Send + 'static) -> (u16, Arc<Mutex<Vec<String>>>) {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        let seen = Arc::new(Mutex::new(vec![]));
        let keep = seen.clone();
        std::thread::spawn(move || {
            for mut c in l.incoming().flatten() {
                let mut buf = vec![0u8; 65536];
                let mut n = 0;
                // The whole request: its head, then the body its content-length names
                loop {
                    n += c.read(&mut buf[n..]).unwrap_or(0);
                    let text = String::from_utf8_lossy(&buf[..n]).into_owned();
                    let Some((head, body)) = text.split_once("\r\n\r\n") else { continue };
                    let want = head
                        .to_lowercase()
                        .split("content-length: ")
                        .nth(1)
                        .and_then(|r| r.split("\r\n").next()?.trim().parse::<usize>().ok())
                        .unwrap_or(0);
                    if body.len() >= want {
                        break;
                    }
                }
                let req = String::from_utf8_lossy(&buf[..n]).into_owned();
                let r = reply(&req);
                keep.lock().unwrap().push(req);
                let _ = c.write_all(r.as_bytes());
            }
        });
        (port, seen)
    }

    fn state_in(dir: &Path, port: u16) {
        fs::write(dir.join("engine.json"), json!({ "port": port, "key": "k3y" }).to_string()).unwrap();
    }

    fn http(status: &str, kind: &str, body: &str) -> String {
        format!(
            "HTTP/1.1 {status}\r\ncontent-type: {kind}\r\nconnection: close\r\ncontent-length: {}\r\n\r\n{body}",
            body.len()
        )
    }

    #[test]
    fn which_command() {
        assert_eq!(mode_of(&s(&["lanka-engine"])), None);
        assert_eq!(mode_of(&s(&["x", "--mcp"])), Some(Mode::Mcp));
        assert_eq!(
            mode_of(&s(&["x", "--lanka-data=/d", "--hook", "keyword", "/r", "/p"])),
            Some(Mode::Cli("--hook".into(), s(&["keyword", "/r", "/p"])))
        );
        assert_eq!(
            mode_of(&s(&["x", "--ring", "/pd", "saved"])),
            Some(Mode::Cli("--ring".into(), s(&["/pd", "saved"])))
        );
    }

    #[test]
    fn the_data_folder_as_the_app_picks_it() {
        let none = |_: &str| None;
        assert_eq!(data_dir(&s(&["--lanka-data=/flag"]), none), PathBuf::from("/flag"));
        let var = |k: &str| (k == "LANKA_DESKTOP_DATA").then(|| "/env".to_string());
        assert_eq!(data_dir(&[], var), PathBuf::from("/env"));
        assert!(data_dir(&[], |k| (k == "HOME").then(|| "/h".to_string())).ends_with("io.github.ylitalojuha.lanka"));
    }

    #[test]
    fn chunked_answers_are_whole() {
        let raw = b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n6\r\ndata: \r\n9\r\n{\"id\":1}\n\r\n0\r\n\r\n";
        let a = parse_answer(raw).unwrap();
        assert_eq!((a.status, a.body.as_str()), (200, "data: {\"id\":1}\n"));
        assert_eq!(messages_in(&a), vec![json!({ "id": 1 })]);
    }

    #[test]
    fn state_needs_a_port_and_a_key() {
        let d = tempfile::tempdir().unwrap();
        assert_eq!(read_state(d.path()), None);
        fs::write(d.path().join("engine.json"), r#"{"port":3000,"key":""}"#).unwrap();
        assert_eq!(read_state(d.path()), None);
        fs::write(d.path().join("engine.json"), r#"{"port":3000,"key":"abc"}"#).unwrap();
        assert_eq!(read_state(d.path()), Some(State { port: 3000, key: "abc".into() }));
    }

    #[test]
    fn mcp_passes_lines_to_the_engine_with_its_key() {
        let d = tempfile::tempdir().unwrap();
        let (port, seen) = engine(|req| {
            if req.starts_with("GET /api/health") {
                http("200 OK", "application/json", "{}")
            } else {
                http("200 OK", "application/json", r#"{"jsonrpc":"2.0","id":1,"result":{}}"#)
            }
        });
        state_in(d.path(), port);
        let out = Arc::new(Mutex::new(Vec::<u8>::new()));
        struct Sink(Arc<Mutex<Vec<u8>>>);
        impl Write for Sink {
            fn write(&mut self, b: &[u8]) -> std::io::Result<usize> {
                self.0.lock().unwrap().extend_from_slice(b);
                Ok(b.len())
            }
            fn flush(&mut self) -> std::io::Result<()> {
                Ok(())
            }
        }
        serve_mcp_as(
            d.path(),
            Cursor::new("not json\n{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}\n"),
            Box::new(Sink(out.clone())),
            None,
        );
        for _ in 0..100 {
            if out.lock().unwrap().iter().filter(|b| **b == b'\n').count() >= 2 {
                break;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        let text = String::from_utf8(out.lock().unwrap().clone()).unwrap();
        assert!(text.contains("-32700") && text.contains(r#""result":{}"#), "{text}");
        let posted = seen.lock().unwrap().iter().find(|r| r.starts_with("POST /mcp")).cloned().unwrap();
        assert!(posted.contains("cookie: lanka-engine=k3y"));
    }

    #[test]
    fn as_names_the_cli_and_the_engine_hears_it() {
        assert_eq!(as_of(&s(&["x", "--mcp", "--as", "codex"])), Some("codex".into()));
        assert_eq!(as_of(&s(&["x", "--mcp"])), None);
        assert_eq!(as_of(&s(&["x", "--as"])), None);
        assert_eq!(mode_of(&s(&["x", "--mcp", "--as", "codex"])), Some(Mode::Mcp));
        let d = tempfile::tempdir().unwrap();
        let (port, seen) = engine(|req| {
            if req.starts_with("GET /api/health") {
                http("200 OK", "application/json", "{}")
            } else {
                http("200 OK", "application/json", r#"{"jsonrpc":"2.0","id":1,"result":{}}"#)
            }
        });
        state_in(d.path(), port);
        let line = "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}\n";
        serve_mcp_as(d.path(), Cursor::new(line), Box::new(std::io::sink()), Some("codex".into()));
        serve_mcp_as(d.path(), Cursor::new(line), Box::new(std::io::sink()), None);
        for _ in 0..100 {
            if seen.lock().unwrap().iter().filter(|r| r.starts_with("POST /mcp")).count() >= 2 {
                break;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        let posts: Vec<String> = seen.lock().unwrap().iter().filter(|r| r.starts_with("POST /mcp")).cloned().collect();
        assert_eq!(posts.iter().filter(|r| r.contains("x-lanka-as: codex")).count(), 1, "{posts:?}");
        assert_eq!(posts.len(), 2);
    }

    #[test]
    fn a_client_that_takes_views_is_told_to_the_engine_after_its_initialize() {
        let d = tempfile::tempdir().unwrap();
        let (port, seen) = engine(|req| {
            if req.starts_with("GET /api/health") {
                http("200 OK", "application/json", "{}")
            } else {
                http("200 OK", "application/json", r#"{"jsonrpc":"2.0","id":1,"result":{}}"#)
            }
        });
        state_in(d.path(), port);
        let init = |caps: &str| format!("{{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{{\"capabilities\":{caps}}}}}\n");
        let ping = "{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"tools/list\"}\n";
        let ext = r#"{"extensions":{"io.modelcontextprotocol/ui":{"mimeTypes":["text/html;profile=mcp-app"]}}}"#;
        let run = |input: String| {
            seen.lock().unwrap().clear();
            serve_mcp_as(d.path(), Cursor::new(input), Box::new(std::io::sink()), Some("claude".into()));
            for _ in 0..100 {
                if seen.lock().unwrap().iter().filter(|r| r.starts_with("POST /mcp")).count() >= 2 {
                    break;
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            let posts: Vec<String> = seen.lock().unwrap().iter().filter(|r| r.starts_with("POST /mcp")).cloned().collect();
            assert_eq!(posts.len(), 2, "{posts:?}");
            assert!(posts.iter().all(|p| p.contains("x-lanka-as: claude")));
            posts.iter().filter(|r| r.contains("x-lanka-ui: 1")).cloned().collect::<Vec<_>>()
        };
        let with = run(format!("{}{ping}", init(ext)));
        assert_eq!(with.len(), 1);
        assert!(with[0].contains("tools/list"));
        assert!(run(format!("{}{ping}", init("{}"))).is_empty());
    }

    #[test]
    fn discovery_and_tool_calls_leave_a_closed_app_closed() {
        let d = tempfile::tempdir().unwrap();
        let mut f = Finder {
            app_data: d.path().into(),
            found: None,
        };
        assert_eq!(f.find().unwrap_err(), NOT_RUNNING);
        let (port, _) = engine(|_| http("200 OK", "application/json", "{}"));
        state_in(d.path(), port);
        assert_eq!(f.find().unwrap().port, port);
    }

    fn hook<'a>(kind: &'a str, input: &'a str, root: &'a str, data: &'a str, app: &'a Path) -> Hook<'a> {
        Hook {
            kind,
            input,
            plugin_root: root,
            plugin_data: data,
            app_data: app,
            unattended: false,
        }
    }

    #[test]
    fn the_keyword_brings_context_once_a_session() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path().join("root");
        fs::create_dir_all(root.join("hooks")).unwrap();
        fs::write(root.join("hooks/keyword-context.txt"), "CONTEXT").unwrap();
        fs::write(root.join("hooks/keyword-listen.txt"), "LISTEN").unwrap();
        let (r, data) = (root.to_str().unwrap(), d.path().join("data"));
        let data = data.to_str().unwrap();
        let ask = |prompt: &str| {
            run_hook(&hook(
                "keyword",
                &json!({ "prompt": prompt, "session_id": "s1" }).to_string(),
                r,
                data,
                d.path(),
            ))
            .stdout
        };
        assert_eq!(ask("open Lanka please"), "CONTEXT");
        assert_eq!(ask("lanka listen"), "LISTEN");
        assert_eq!(ask("planka"), "");
        assert_eq!(ask("/lanka:listen"), "");
    }

    #[test]
    fn a_question_is_refused_while_answering() {
        let d = tempfile::tempdir().unwrap();
        let data = d.path().join("data");
        let (data_s, input) = (
            data.to_str().unwrap(),
            json!({ "session_id": "s1", "tool_name": tool("wait_for_requests") }).to_string(),
        );
        assert_eq!(run_hook(&hook("question", &input, "", data_s, d.path())).code, 0);
        run_hook(&hook("after", &input, "", data_s, d.path()));
        let q = run_hook(&hook("question", &input, "", data_s, d.path()));
        assert_eq!((q.code, q.stderr.starts_with("Your person reads only Lanka")), (2, true));
        run_hook(&hook("stop", &input, "", data_s, d.path()));
        assert_eq!(run_hook(&hook("question", &input, "", data_s, d.path())).code, 0);
    }

    #[test]
    fn a_notice_reaches_the_engine_as_the_local_agent() {
        let d = tempfile::tempdir().unwrap();
        let (port, seen) = engine(|_| http("200 OK", "application/json", "{}"));
        state_in(d.path(), port);
        let data = d.path().join("data");
        let data_s = data.to_str().unwrap();
        let after = json!({ "session_id": "s1", "tool_name": tool("list_requests") }).to_string();
        run_hook(&hook("after", &after, "", data_s, d.path()));
        let note = json!({ "session_id": "s1", "notification_type": "idle_prompt", "title": "t", "message": "m" }).to_string();
        run_hook(&hook("notify", &note, "", data_s, d.path()));
        assert!(data.join("attention/s1.raised").exists());
        let req = seen.lock().unwrap().iter().find(|r| r.starts_with("POST /api/v1/attention")).cloned().unwrap();
        assert!(req.contains("x-lanka-agent: local") && req.contains("idle_prompt"));
    }

    #[test]
    fn a_ring_key_is_saved_owner_only() {
        let d = tempfile::tempdir().unwrap();
        let data = d.path().join("pd");
        let data_s = data.to_str().unwrap();
        assert_eq!(save_ring(data_s, "bad key", Duration::ZERO).code, 1);
        let r = save_ring(data_s, "abc_123", Duration::ZERO);
        assert!(r.stdout.starts_with("Saved, but no ring monitor"));
        assert_eq!(read_key(&data.join("ring")), "abc_123");
        let taken = data.join("ring.taken");
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(400));
            fs::write(taken, "abc_123\n").unwrap();
        });
        assert!(
            save_ring(data_s, "abc_123", Duration::from_secs(1))
                .stdout
                .starts_with("Saved. Lanka's monitor")
        );
    }

    #[test]
    fn the_ring_speaks_when_asks_wait_and_stops_on_a_dead_key() {
        let d = tempfile::tempdir().unwrap();
        let hits = Arc::new(Mutex::new(0));
        let h = hits.clone();
        let (port, _) = engine(move |_| {
            let mut n = h.lock().unwrap();
            *n += 1;
            if *n == 1 {
                http("200 OK", "application/json", r#"{"asks":2,"events":0}"#)
            } else {
                http("404 Not Found", "application/json", "{}")
            }
        });
        state_in(d.path(), port);
        let pd = d.path().join("pd");
        fs::create_dir_all(&pd).unwrap();
        fs::write(pd.join("ring"), "key1\n").unwrap();
        let mut said = vec![];
        let code = run_ring(
            &Ring {
                plugin_data: pd.to_str().unwrap(),
                app_data: d.path(),
                saved: true,
                timings: Timings {
                    file_poll: Duration::from_millis(10),
                    ..Timings::default()
                },
            },
            &mut |l| said.push(l.to_string()),
            &AtomicBool::new(false),
        );
        assert_eq!(code, 0);
        assert_eq!(
            said[0],
            "Lanka: 2 asks wait for you. Fetch with wait_for_requests (timeoutSeconds 0) and answer."
        );
        assert!(said[1].starts_with("This Lanka ring key no longer works"));
        assert_eq!(read_key(&pd.join("ring.taken")), "key1");
    }
}
