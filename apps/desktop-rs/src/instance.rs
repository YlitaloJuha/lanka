//! One running copy per data folder: the first start holds a lock in `<data>/window/`; a later one hands its arguments
//! over loopback (port and a one-off token in `instance.json`, owner only) and ends. Per folder,
//! so a test's app on a temp folder runs beside the person's own.

use std::fs::{self, File, OpenOptions};
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::thread;
use std::time::Duration;

use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;

/// Held while this copy runs.
pub struct Instance {
    _lock: File,
}

pub enum Start {
    /// This is the one: `listen` hears later starts.
    First(Instance, TcpListener, String),
    /// Another runs: the arguments went to it.
    Handed,
}

fn files(window: &Path) -> (PathBuf, PathBuf) {
    (window.join("lanka-app.lock"), window.join("instance.json"))
}

pub fn claim(window: &Path, args: &[String]) -> std::io::Result<Start> {
    fs::create_dir_all(window)?;
    let (lock_file, info_file) = files(window);
    let lock = OpenOptions::new().create(true).truncate(false).write(true).open(&lock_file)?;
    match lock.try_lock() {
        Ok(()) => {
            let listener = TcpListener::bind(("127.0.0.1", 0))?;
            let mut raw = [0u8; 24];
            getrandom::fill(&mut raw).map_err(|e| std::io::Error::other(e.to_string()))?;
            let token = URL_SAFE_NO_PAD.encode(raw);
            let info = serde_json::json!({ "port": listener.local_addr()?.port(), "token": token, "pid": std::process::id() });
            let temp = info_file.with_extension("json.tmp");
            let _ = fs::remove_file(&temp);
            let mut o = OpenOptions::new();
            o.write(true).create_new(true);
            #[cfg(unix)]
            std::os::unix::fs::OpenOptionsExt::mode(&mut o, 0o600);
            o.open(&temp)?.write_all(info.to_string().as_bytes())?;
            fs::rename(&temp, &info_file)?;
            Ok(Start::First(Instance { _lock: lock }, listener, token))
        }
        Err(_) => {
            // The first may still be writing its file
            for _ in 0..50 {
                if hand_over(&info_file, args).is_ok() {
                    return Ok(Start::Handed);
                }
                thread::sleep(Duration::from_millis(100));
            }
            Err(std::io::Error::other("Lanka is running, but didn't answer"))
        }
    }
}

fn hand_over(info_file: &Path, args: &[String]) -> std::io::Result<()> {
    let info: serde_json::Value = serde_json::from_str(&fs::read_to_string(info_file)?)?;
    let port = info["port"].as_u64().ok_or_else(|| std::io::Error::other("no port"))? as u16;
    let token = info["token"].as_str().unwrap_or_default();
    let mut s = TcpStream::connect_timeout(&([127, 0, 0, 1], port).into(), Duration::from_secs(2))?;
    s.set_read_timeout(Some(Duration::from_secs(5)))?;
    writeln!(s, "{}", serde_json::json!({ "token": token, "args": args }))?;
    let mut answer = String::new();
    BufReader::new(s).read_line(&mut answer)?;
    if answer.trim() == "ok" {
        Ok(())
    } else {
        Err(std::io::Error::other("refused"))
    }
}

/// Hears later starts: `heard` gets each one's arguments.
pub fn listen(listener: TcpListener, token: String, heard: impl Fn(Vec<String>) + Send + 'static) {
    thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
            let mut line = String::new();
            if BufReader::new(&stream).take_line(&mut line).is_err() {
                continue;
            }
            let Ok(m) = serde_json::from_str::<serde_json::Value>(&line) else { continue };
            if m["token"].as_str() != Some(token.as_str()) {
                continue;
            }
            let args = m["args"]
                .as_array()
                .map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect())
                .unwrap_or_default();
            let _ = (&stream).write_all(b"ok\n");
            heard(args);
        }
    });
}

trait TakeLine {
    fn take_line(&mut self, line: &mut String) -> std::io::Result<usize>;
}

impl<R: std::io::Read> TakeLine for BufReader<R> {
    /// One line, at most 64 KiB.
    fn take_line(&mut self, line: &mut String) -> std::io::Result<usize> {
        std::io::Read::take(self, 64 * 1024).read_line(line)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    #[test]
    fn a_second_start_hands_its_arguments_to_the_first() {
        let dir = tempfile::tempdir().unwrap();
        let Start::First(held, listener, token) = claim(dir.path(), &[]).unwrap() else {
            panic!("first")
        };
        let (tx, rx) = mpsc::channel();
        listen(listener, token, move |args| tx.send(args).unwrap());
        assert!(matches!(claim(dir.path(), &["Lanka".into(), "lanka://join?x".into()]).unwrap(), Start::Handed));
        assert_eq!(
            rx.recv_timeout(Duration::from_secs(5)).unwrap(),
            vec!["Lanka".to_string(), "lanka://join?x".to_string()]
        );
        // Another folder is another app
        let other = tempfile::tempdir().unwrap();
        assert!(matches!(claim(other.path(), &[]).unwrap(), Start::First(..)));
        drop(held);
    }

    #[test]
    fn a_wrong_token_is_ignored() {
        let dir = tempfile::tempdir().unwrap();
        let Start::First(_held, listener, token) = claim(dir.path(), &[]).unwrap() else {
            panic!("first")
        };
        let port = listener.local_addr().unwrap().port();
        let (tx, rx) = mpsc::channel();
        listen(listener, token, move |args| tx.send(args).unwrap());
        let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
        writeln!(s, "{}", serde_json::json!({ "token": "guess", "args": ["x"] })).unwrap();
        assert!(rx.recv_timeout(Duration::from_millis(500)).is_err());
    }
}
