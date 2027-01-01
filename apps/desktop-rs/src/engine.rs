//! Your own Lanka: the engine, a sidecar process the window reaches over loopback with this start's key. It is
//! the Rust engine (`lanka-engine`, apps/engine-rs), bundled as the app's externalBin; it speaks this protocol:
//!
//! - settings in the environment (`LANKA_PORT`, `LANKA_ENGINE_KEY`, the data paths, `LANKA_ENGINE_REPORT=stdio`);
//! - JSON lines in on stdin: `{"t":"vault","key"?}` (with `LANKA_VAULT=app`, before it opens), `{"t":"stop"}`;
//!   stdin closing means the app is gone, and it stops;
//! - `lanka:{"t":"ready","url"}` or `lanka:{"t":"error","text"}` lines on stdout, among its logs (the contract
//!   `apps/engine-rs/src/report.rs` keeps).
//!
//! The key is new each start and only the window holds it (a cookie); the port stays between starts (Claude Code's plugin
//! names it). Both go to engine.json (owner only) for Claude Code's side. A crash starts it again; one that keeps
//! crashing stops at the starting page. Logs go to `<data>/logs/engine.log`.

use std::fs::{self, File, OpenOptions};
use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use base64::Engine as _;
use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};

/// What a page must hold to reach the engine.
pub const ENGINE_KEY_COOKIE: &str = "lanka-engine";
const CONTROL_PREFIX: &str = "lanka:";
const STOP: Duration = Duration::from_secs(15);
/// Crashes this close together stop the restarts.
const CRASHES: usize = 3;
const CRASH_WINDOW: Duration = Duration::from_secs(60);

/// What runs the engine: a program and its arguments (the bundled `lanka-engine`).
#[derive(Clone, Debug)]
pub struct Sidecar {
    pub program: PathBuf,
    pub args: Vec<String>,
}

impl Sidecar {
    /// `LANKA_DESKTOP_SIDECAR`: another engine's command as a JSON list (`["…/lanka-engine"]`), over the bundled one.
    pub fn from_env() -> Option<Sidecar> {
        let list: Vec<String> = serde_json::from_str(&std::env::var("LANKA_DESKTOP_SIDECAR").ok()?).ok()?;
        let (program, args) = list.split_first()?;
        Some(Sidecar {
            program: program.into(),
            args: args.to_vec(),
        })
    }

    pub fn bundled(engine: &Path) -> Sidecar {
        Sidecar {
            program: engine.to_path_buf(),
            args: vec![],
        }
    }
}

/// The folders under the app's data folder.
#[derive(Clone, Debug)]
pub struct EnginePaths {
    pub data: PathBuf,
    pub db: PathBuf,
    pub library: PathBuf,
    pub logs: PathBuf,
    pub state: PathBuf,
}

impl EnginePaths {
    pub fn of(app_data: &Path) -> EnginePaths {
        let data = app_data.join("data");
        EnginePaths {
            db: data.join("journal.sqlite"),
            library: data.join("library"),
            logs: app_data.join("logs"),
            state: app_data.join("engine.json"),
            data,
        }
    }
}

/// A port to listen on: `wanted` when it's free, else any free one.
pub fn free_port(wanted: Option<u16>) -> std::io::Result<u16> {
    choose_port(wanted, |port| TcpListener::bind(("127.0.0.1", port)))
}

fn choose_port(wanted: Option<u16>, bind: impl Fn(u16) -> std::io::Result<TcpListener>) -> std::io::Result<u16> {
    let listener = match wanted {
        Some(port) => bind(port).or_else(|_| bind(0))?,
        None => bind(0)?,
    };
    listener.local_addr().map(|a| a.port())
}

pub fn saved_port(file: &Path) -> Option<u16> {
    let v: serde_json::Value = serde_json::from_str(&fs::read_to_string(file).ok()?).ok()?;
    v.get("port")?.as_u64().filter(|p| (1..65536).contains(p)).map(|p| p as u16)
}

/// engine.json, owner only, written whole.
pub fn save_state(file: &Path, port: u16, key: &str) -> std::io::Result<()> {
    let temp = file.with_extension("json.tmp");
    let _ = fs::remove_file(&temp);
    let mut o = OpenOptions::new();
    o.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut o, 0o600);
    let mut f = o.open(&temp)?;
    f.write_all(format!("{}\n", serde_json::json!({ "port": port, "key": key })).as_bytes())?;
    drop(f);
    fs::rename(&temp, file)
}

pub fn new_key() -> String {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).expect("the system's random numbers");
    URL_SAFE_NO_PAD.encode(bytes)
}

/// What the app hears.
pub trait Listener: Send + Sync {
    /// Lanka answers at `url`; pages there need the cookie `ENGINE_KEY_COOKIE` = `key`.
    fn ready(&self, url: &str, key: &str);
    /// It stopped for good, in words for the starting page.
    fn failed(&self, text: &str);
    fn save_blocked(&self) {}
}

struct Running {
    child: Arc<Mutex<Child>>,
    stdin: ChildStdin,
    pid: u32,
}

#[derive(Default)]
struct State {
    run: Option<Running>,
    stopping: bool,
    save_blocked: bool,
    crashes: Vec<Instant>,
    /// Bumped by every start: a waiter from an older one doesn't restart anything.
    generation: u64,
}

pub struct Engine {
    pub key: String,
    app_data: PathBuf,
    sidecar: Sidecar,
    /// Extra settings: the app's own place for Claude Code's plugin.
    env: Vec<(String, String)>,
    vault: Box<dyn Fn() -> Option<Vec<u8>> + Send + Sync>,
    on: Box<dyn Listener>,
    state: Mutex<State>,
}

impl Engine {
    pub fn new(
        app_data: PathBuf,
        sidecar: Sidecar,
        env: Vec<(String, String)>,
        vault: Box<dyn Fn() -> Option<Vec<u8>> + Send + Sync>,
        on: Box<dyn Listener>,
    ) -> Arc<Engine> {
        Arc::new(Engine {
            key: new_key(),
            app_data,
            sidecar,
            env,
            vault,
            on,
            state: Mutex::new(State::default()),
        })
    }

    pub fn paths(&self) -> EnginePaths {
        EnginePaths::of(&self.app_data)
    }

    /// The engine's process now, if one runs (the e2e's state).
    #[cfg_attr(not(any(test, feature = "e2e")), allow(dead_code))]
    pub fn pid(&self) -> Option<u32> {
        self.state.lock().unwrap().run.as_ref().map(|r| r.pid)
    }

    pub fn start(self: &Arc<Self>) -> Result<(), String> {
        self.stop();
        let paths = self.paths();
        for d in [&paths.data, &paths.logs] {
            fs::create_dir_all(d).map_err(|e| format!("Lanka can't make {}: {e}", d.display()))?;
        }
        let port = free_port(saved_port(&paths.state)).map_err(|_| "No free port on this computer".to_string())?;
        save_state(&paths.state, port, &self.key).map_err(|e| format!("Lanka can't save engine.json: {e}"))?;
        let url = format!("http://127.0.0.1:{port}");
        let log = OpenOptions::new()
            .create(true)
            .append(true)
            .open(paths.logs.join("engine.log"))
            .map_err(|e| e.to_string())?;
        let mut cmd = Command::new(&self.sidecar.program);
        cmd.args(&self.sidecar.args)
            .envs([
                ("LANKA_ENGINE_REPORT", "stdio"),
                ("LANKA_HOST_BIND", "127.0.0.1"),
                ("LANKA_VAULT", "app"),
                ("LANKA_ENGINE_KEY", self.key.as_str()),
                ("LANKA_PORT", &port.to_string()),
                ("LANKA_PUBLIC_URL", &url),
            ])
            .env("LANKA_DATA_DIR", &paths.data)
            .env("LANKA_DB", &paths.db)
            .env("LANKA_LIBRARY", &paths.library)
            .envs(self.env.iter().map(|(k, v)| (k.as_str(), v.as_str())))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(log.try_clone().map_err(|e| e.to_string())?);
        #[cfg(windows)]
        std::os::windows::process::CommandExt::creation_flags(&mut cmd, 0x0800_0000); // CREATE_NO_WINDOW
        let mut child = cmd.spawn().map_err(|e| format!("{}: {e}", self.sidecar.program.display()))?;
        let mut stdin = child.stdin.take().expect("piped");
        let stdout = child.stdout.take().expect("piped");
        let pid = child.id();
        let vault = (self.vault)();
        let hello = match vault {
            Some(k) => serde_json::json!({ "t": "vault", "key": STANDARD.encode(k) }),
            None => serde_json::json!({ "t": "vault" }),
        };
        let _ = writeln!(stdin, "{hello}");
        let child = Arc::new(Mutex::new(child));
        let generation = {
            let mut s = self.state.lock().unwrap();
            s.stopping = false;
            s.save_blocked = false;
            s.generation += 1;
            s.run = Some(Running {
                child: child.clone(),
                stdin,
                pid,
            });
            s.generation
        };
        let said: Arc<Mutex<Option<String>>> = Arc::default();
        let reader = {
            let (me, said) = (self.clone(), said.clone());
            thread::spawn(move || me.read(stdout, log, &said))
        };
        let me = self.clone();
        thread::spawn(move || me.wait(child, reader, said, generation));
        Ok(())
    }

    fn read(&self, stdout: impl std::io::Read, mut log: File, said: &Mutex<Option<String>>) {
        for line in BufReader::new(stdout).split(b'\n') {
            let Ok(line) = line else { break };
            let text = String::from_utf8_lossy(&line);
            let Some(msg) = text.strip_prefix(CONTROL_PREFIX) else {
                if !line.is_empty() {
                    let _ = log.write_all(&line);
                    let _ = log.write_all(b"\n");
                }
                continue;
            };
            let Ok(m) = serde_json::from_str::<serde_json::Value>(msg) else { continue };
            match (m["t"].as_str(), m["url"].as_str(), m["text"].as_str()) {
                (Some("saveBlocked"), _, _) => {
                    self.state.lock().unwrap().save_blocked = true;
                    self.on.save_blocked();
                }
                (Some("ready"), Some(url), _) => self.on.ready(url, &self.key),
                (Some("error"), _, Some(text)) => *said.lock().unwrap() = Some(text.to_string()),
                _ => {}
            }
        }
    }

    fn wait(self: Arc<Self>, child: Arc<Mutex<Child>>, reader: thread::JoinHandle<()>, said: Arc<Mutex<Option<String>>>, generation: u64) {
        let code = loop {
            if let Ok(Some(status)) = child.lock().unwrap().try_wait() {
                break status.code();
            }
            thread::sleep(Duration::from_millis(100));
        };
        let _ = reader.join();
        let failed = {
            let mut s = self.state.lock().unwrap();
            if s.generation != generation || s.stopping {
                return;
            }
            s.run = None;
            let now = Instant::now();
            s.crashes.retain(|t| now.duration_since(*t) < CRASH_WINDOW);
            s.crashes.push(now);
            let said = said.lock().unwrap().clone();
            match said {
                Some(text) => Some(text),
                None if s.crashes.len() >= CRASHES => Some(format!(
                    "Lanka stopped ({}). See logs/engine.log in its data folder.",
                    code.map_or("a signal".into(), |c| c.to_string())
                )),
                None => None,
            }
        };
        if let Some(text) = failed {
            return self.on.failed(&text);
        }
        thread::sleep(Duration::from_secs(1));
        if self.state.lock().unwrap().stopping {
            return;
        }
        if let Err(e) = self.start() {
            self.on.failed(&format!("Lanka didn't start: {e}"));
        }
    }

    /// Asks it to stop and waits; after `STOP` end an unresponsive engine unless it is retrying unsaved work.
    pub fn stop(&self) {
        let run = {
            let mut s = self.state.lock().unwrap();
            s.stopping = true;
            s.run.take()
        };
        let Some(mut run) = run else { return };
        let _ = writeln!(run.stdin, "{}", serde_json::json!({ "t": "stop" }));
        let until = Instant::now() + STOP;
        loop {
            let mut child = run.child.lock().unwrap();
            if !matches!(child.try_wait(), Ok(None)) {
                return;
            }
            if Instant::now() > until && !self.state.lock().unwrap().save_blocked {
                let _ = child.kill();
                let _ = child.wait();
                return;
            }
            drop(child);
            thread::sleep(Duration::from_millis(50));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_saved_port_comes_back_when_free() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("engine.json");
        assert_eq!(saved_port(&file), None);
        // Keep ownership throughout. A port released for a later bind can be taken by another process.
        let held = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = held.local_addr().unwrap().port();
        save_state(&file, port, "k").unwrap();
        let saved = saved_port(&file);
        assert_eq!(saved, Some(port));
        // Model a successful first bind with our own listener, then try the occupied port for real.
        let chosen = choose_port(saved, |requested| {
            assert_eq!(requested, port);
            held.try_clone()
        });
        assert_eq!(chosen.unwrap(), port);
        assert_ne!(free_port(saved).unwrap(), port);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o600);
        }
        fs::write(&file, r#"{"port":70000}"#).unwrap();
        assert_eq!(saved_port(&file), None);
    }

    #[test]
    fn keys_are_new_each_time() {
        let (a, b) = (new_key(), new_key());
        assert_ne!(a, b);
        assert_eq!(a.len(), 43);
    }

    /// A stand-in engine (sh), speaking the protocol: says ready, then stops when asked.
    #[cfg(unix)]
    #[test]
    fn ready_stop_and_a_crash_restarts() {
        use std::sync::mpsc;
        struct Heard(Mutex<mpsc::Sender<String>>);
        impl Listener for Heard {
            fn ready(&self, url: &str, key: &str) {
                let _ = self.0.lock().unwrap().send(format!("ready {url} {}", key.len()));
            }
            fn failed(&self, text: &str) {
                let _ = self.0.lock().unwrap().send(format!("failed {text}"));
            }
        }
        let dir = tempfile::tempdir().unwrap();
        let script = r#"read hello; echo "log line"; echo "lanka:{\"t\":\"ready\",\"url\":\"http://127.0.0.1:$LANKA_PORT\"}"; while read m; do case "$m" in *stop*) exit 0;; esac; done"#;
        let (tx, rx) = mpsc::channel();
        let engine = Engine::new(
            dir.path().into(),
            Sidecar {
                program: "sh".into(),
                args: vec!["-c".into(), script.into()],
            },
            vec![],
            Box::new(|| None),
            Box::new(Heard(Mutex::new(tx))),
        );
        engine.start().unwrap();
        let port = saved_port(&dir.path().join("engine.json")).unwrap();
        assert_eq!(rx.recv_timeout(Duration::from_secs(10)).unwrap(), format!("ready http://127.0.0.1:{port} 43"));
        let pid = engine.pid().unwrap();
        unsafe { libc::kill(pid as i32, libc::SIGKILL) };
        assert_eq!(rx.recv_timeout(Duration::from_secs(10)).unwrap(), format!("ready http://127.0.0.1:{port} 43"));
        assert_ne!(engine.pid().unwrap(), pid);
        engine.stop();
        assert_eq!(engine.pid(), None);
        assert!(fs::read_to_string(dir.path().join("logs/engine.log")).unwrap().contains("log line"));
    }

    #[cfg(unix)]
    #[test]
    fn an_engine_that_says_why_stops_at_the_starting_page() {
        use std::sync::mpsc;
        struct Heard(Mutex<mpsc::Sender<String>>);
        impl Listener for Heard {
            fn ready(&self, _: &str, _: &str) {}
            fn failed(&self, text: &str) {
                let _ = self.0.lock().unwrap().send(text.to_string());
            }
        }
        let dir = tempfile::tempdir().unwrap();
        let (tx, rx) = mpsc::channel();
        let script = r#"echo "lanka:{\"t\":\"error\",\"text\":\"Lanka can't start: no\"}"; exit 1"#;
        let engine = Engine::new(
            dir.path().into(),
            Sidecar {
                program: "sh".into(),
                args: vec!["-c".into(), script.into()],
            },
            vec![],
            Box::new(|| None),
            Box::new(Heard(Mutex::new(tx))),
        );
        engine.start().unwrap();
        assert_eq!(rx.recv_timeout(Duration::from_secs(10)).unwrap(), "Lanka can't start: no");
    }
}
