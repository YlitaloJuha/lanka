//! The desktop e2e's way in (`--features e2e`, never in a release): a loopback port, its number and a token in
//! `<data>/window/e2e.json`. One JSON line in, one out: run script in the page, read the app's state, click a menu item,
//! hand it a link, quit. Links meant for the system's browser and downloads are noted here instead.

use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::path::Path;
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use serde_json::{Value, json};

use crate::app::{Shell, menu_action};
use crate::links;

#[derive(Default)]
pub struct Record {
    pub opened: Mutex<Vec<String>>,
    pub downloads: Mutex<Vec<Value>>,
}

impl Record {
    pub fn download_started(&self, url: &str, path: &Path) {
        self.downloads.lock().unwrap().push(json!({ "url": url, "path": path, "state": "started" }));
    }

    pub fn download_finished(&self, url: &str, success: bool) {
        let mut all = self.downloads.lock().unwrap();
        if let Some(d) = all.iter_mut().rev().find(|d| d["url"] == url && d["state"] == "started") {
            d["state"] = json!(if success { "completed" } else { "failed" });
        }
    }
}

pub fn serve(shell: Arc<Shell>) -> std::io::Result<()> {
    let listener = TcpListener::bind(("127.0.0.1", 0))?;
    let mut raw = [0u8; 18];
    getrandom::fill(&mut raw).map_err(|e| std::io::Error::other(e.to_string()))?;
    let token = URL_SAFE_NO_PAD.encode(raw);
    let file = shell_data(&shell).join("window").join("e2e.json");
    std::fs::write(&file, json!({ "port": listener.local_addr()?.port(), "token": token }).to_string())?;
    thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let (shell, token) = (shell.clone(), token.clone());
            thread::spawn(move || {
                let mut line = String::new();
                if BufReader::new(&stream).read_line(&mut line).is_err() {
                    return;
                }
                let answer = match serde_json::from_str::<Value>(&line) {
                    Ok(m) if m["token"] == token.as_str() => handle(&shell, &m).unwrap_or_else(|e| json!({ "error": e })),
                    _ => json!({ "error": "who?" }),
                };
                let _ = (&stream).write_all(format!("{answer}\n").as_bytes());
            });
        }
    });
    Ok(())
}

fn shell_data(shell: &Shell) -> std::path::PathBuf {
    shell.engine().map(|e| e.paths().state.parent().unwrap().to_path_buf()).unwrap_or_default()
}

fn handle(shell: &Arc<Shell>, m: &Value) -> Result<Value, String> {
    let w = shell.window().ok_or("no window")?;
    match m["op"].as_str().unwrap_or("") {
        // The script's value, as JSON; it may be a promise
        "eval" => {
            let js = m["js"].as_str().ok_or("js?")?;
            let id = format!("e{}", rand_id());
            let wrapped = format!(
                "(() => {{ const s = (window.__e2e ??= {{}}); const keep = (v) => {{ try {{ return JSON.stringify({{ value: v instanceof Node ? true : v === undefined ? null : v }}); }} catch {{ return JSON.stringify({{ value: String(v) }}); }} }}; s['{id}'] = '{{\"pending\":true}}'; Promise.resolve().then(async () => ({js})).then((v) => (s['{id}'] = keep(v)), (e) => (s['{id}'] = JSON.stringify({{ error: String(e && e.stack || e) }}))); }})()"
            );
            w.eval(wrapped).map_err(|e| e.to_string())?;
            let timeout = m["timeout"].as_u64().unwrap_or(30_000);
            for _ in 0..timeout / 50 {
                thread::sleep(Duration::from_millis(50));
                let (tx, rx) = mpsc::channel();
                let read = format!("(window.__e2e || {{}})['{id}'] || '{{\"gone\":true}}'");
                w.eval_with_callback(read, move |r| {
                    let _ = tx.send(r);
                })
                .map_err(|e| e.to_string())?;
                // A page on its way to another has no answer: ask again
                let Ok(r) = rx.recv_timeout(Duration::from_secs(5)) else { continue };
                let outer: Value = serde_json::from_str(&r).unwrap_or(Value::Null);
                let inner: Value = outer.as_str().and_then(|s| serde_json::from_str(s).ok()).unwrap_or(outer);
                // Another page now: this one's script went with the old
                if inner.get("gone").is_some() {
                    return Err("the page changed".into());
                }
                if inner.get("pending").is_none() && !inner.is_null() {
                    return Ok(inner);
                }
            }
            Err("the script didn't finish".into())
        }
        "state" => Ok(json!({
            "url": w.url().map(|u| u.to_string()).unwrap_or_default(),
            "title": w.title().unwrap_or_default(),
            "visible": w.is_visible().unwrap_or(false),
            "menu": menu_labels(&shell_app(shell)),
            "opened": *shell.record.opened.lock().unwrap(),
            "downloads": *shell.record.downloads.lock().unwrap(),
            "update": shell.update_state(),
            "engine": shell.engine().and_then(|e| e.pid()),
            "pid": std::process::id(),
        })),
        "menu" => {
            menu_action(shell, m["id"].as_str().ok_or("id?")?);
            Ok(json!({ "ok": true }))
        }
        "open-url" => {
            let url = m["url"].as_str().ok_or("url?")?;
            shell.open_link(links::desktop_link_in(&[url]));
            Ok(json!({ "ok": true }))
        }
        "quit" => {
            shell.quit();
            Ok(json!({ "ok": true }))
        }
        op => Err(format!("unknown op {op}")),
    }
}

fn shell_app(shell: &Shell) -> tauri::AppHandle {
    shell.window().map(|w| tauri::Manager::app_handle(&w).clone()).expect("window")
}

/// The app menu's submenus and their items' labels and ids.
fn menu_labels(app: &tauri::AppHandle) -> Value {
    let Some(menu) = app.menu() else { return Value::Null };
    let mut out = serde_json::Map::new();
    for item in menu.items().unwrap_or_default() {
        if let Some(sub) = item.as_submenu() {
            let items: Vec<Value> = sub
                .items()
                .unwrap_or_default()
                .iter()
                .filter_map(|i| i.as_menuitem().map(|m| json!({ "id": m.id().as_ref(), "label": m.text().unwrap_or_default() })))
                .collect();
            out.insert(sub.text().unwrap_or_default(), Value::Array(items));
        }
    }
    Value::Object(out)
}

fn rand_id() -> u64 {
    let mut b = [0u8; 8];
    let _ = getrandom::fill(&mut b);
    u64::from_le_bytes(b)
}
