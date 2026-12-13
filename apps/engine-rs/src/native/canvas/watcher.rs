//! Outside edits (`canvases/watcher.ts`): the library watched (polled with `watchPoll`) as chokidar watches it there:
//! dot paths, temp files and canvases' `files/` ignored; a canvas's `canvas.json` or a note's Markdown changing merges
//! into the open canvas; folders and `project.json` changing rescan the library. Each key waits 300 ms after its last event.

use crate::native::Engine;
use notify::{EventKind, RecursiveMode, Watcher};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Weak};
use std::time::{Duration, Instant};

const DEBOUNCE: Duration = Duration::from_millis(300);

#[derive(Clone, Debug, PartialEq)]
pub enum Action {
    Library,
    Canvas(String),
    Removed(String),
}

impl Action {
    fn key(&self) -> String {
        match self {
            Action::Library => "*library".into(),
            Action::Canvas(f) => format!("c:{f}"),
            Action::Removed(f) => format!("rm:{f}"),
        }
    }
}

/// What a changed path means (`watchLibrary`'s rules); `exists` and `dir` as the path is now.
pub fn actions(root: &Path, path: &Path, exists: bool, dir: bool) -> Vec<Action> {
    let Ok(rel) = path.strip_prefix(root) else { return vec![] };
    let parts: Vec<String> = rel
        .components()
        .map(|c| c.as_os_str().to_string_lossy().into_owned())
        .filter(|p| !p.is_empty())
        .collect();
    if parts.is_empty() {
        return vec![];
    }
    let name = parts.last().expect("a name");
    if parts.iter().any(|p| p.starts_with('.')) || name.ends_with(".tmp") || name.ends_with(".upload") {
        return vec![];
    }
    for i in 1..parts.len() {
        if parts[i] == "files" && root.join(parts[..i].join("/")).join(super::format::MANIFEST).exists() {
            return vec![];
        }
    }
    let folder = |drop: usize| parts[..parts.len() - drop].join("/");
    if name == super::format::MANIFEST && parts.len() <= 3 {
        return vec![Action::Canvas(folder(1)), Action::Library];
    }
    if name.ends_with(".md") && (3..=4).contains(&parts.len()) && parts[parts.len() - 2] == "text" {
        return vec![Action::Canvas(folder(2))];
    }
    if name == crate::native::folders::PROJECT_FILE && parts.len() == 2 {
        return vec![Action::Library];
    }
    let gone_dir = !exists && !name.contains('.');
    if (dir || gone_dir) && parts.len() <= 2 {
        let mut out = vec![Action::Library];
        if !exists {
            out.push(Action::Removed(parts.join("/")));
        }
        return out;
    }
    vec![]
}

fn run(engine: &Engine, a: &Action) {
    match a {
        Action::Library => {
            engine.refresh_projects();
            engine.library_event();
        }
        Action::Canvas(f) => {
            if !engine.external_change(f) {
                engine.index_folder(f);
            }
        }
        Action::Removed(_) => {
            engine.external_removal();
            engine.refresh_projects();
            let scan = engine.folders.lock().expect("folders").scan();
            engine.index_keep_only(&scan.canvases.iter().filter_map(|c| c["id"].as_str().map(str::to_string)).collect());
        }
    }
}

/// Watches the library until the engine goes; the watcher is kept by the returned handle.
pub fn start(engine: &Arc<Engine>) -> Option<Box<dyn Watcher + Send>> {
    let root: PathBuf = engine.config.library.clone();
    // The system may name the library by its real path (macOS's /private/var for /var)
    let real = std::fs::canonicalize(&root).unwrap_or_else(|_| root.clone());
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<PathBuf>();
    let handler = move |res: notify::Result<notify::Event>| {
        if let Ok(e) = res
            && !matches!(e.kind, EventKind::Access(_))
        {
            for p in e.paths {
                let _ = tx.send(p);
            }
        }
    };
    let mut watcher: Box<dyn Watcher + Send> = if engine
        .config
        .watch_poll
        .unwrap_or_else(|| crate::native::settings::get(&engine.db.lock().expect("db"), &engine.config)["watchPoll"] == true)
    {
        Box::new(notify::PollWatcher::new(handler, notify::Config::default().with_poll_interval(Duration::from_secs(1))).ok()?)
    } else {
        Box::new(notify::recommended_watcher(handler).ok()?)
    };
    watcher.watch(&root, RecursiveMode::Recursive).ok()?;
    let weak: Weak<Engine> = Arc::downgrade(engine);
    tokio::spawn(async move {
        let mut due: HashMap<String, (Instant, Action)> = HashMap::new();
        let mut tick = tokio::time::interval(Duration::from_millis(50));
        loop {
            tokio::select! {
                p = rx.recv() => {
                    let Some(p) = p else { return };
                    let (exists, dir) = std::fs::metadata(&p).map(|m| (true, m.is_dir())).unwrap_or((false, false));
                    let p = p.strip_prefix(&real).map(|rel| root.join(rel)).unwrap_or(p);
                    for a in actions(&root, &p, exists, dir) {
                        due.insert(a.key(), (Instant::now() + DEBOUNCE, a));
                    }
                }
                _ = tick.tick() => {
                    let now = Instant::now();
                    let ready: Vec<String> = due.iter().filter(|(_, (at, _))| *at <= now).map(|(k, _)| k.clone()).collect();
                    for k in ready {
                        let Some((_, a)) = due.remove(&k) else { continue };
                        let Some(e) = weak.upgrade() else { return };
                        let _ = tokio::task::spawn_blocking(move || run(&e, &a)).await;
                    }
                }
            }
        }
    });
    Some(watcher)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_mean_what_chokidar_s_rules_make_them_mean() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path();
        std::fs::create_dir_all(root.join("P/C/files")).unwrap();
        std::fs::write(root.join("P/C/canvas.json"), "{}").unwrap();
        let a = |p: &str, exists: bool, dir: bool| actions(root, &root.join(p), exists, dir);
        assert_eq!(a("P/C/canvas.json", true, false), [Action::Canvas("P/C".into()), Action::Library]);
        assert_eq!(a("P/C/text/N.md", true, false), [Action::Canvas("P/C".into())]);
        assert_eq!(a("P/project.json", true, false), [Action::Library]);
        assert_eq!(a("P/C", false, false), [Action::Library, Action::Removed("P/C".into())]);
        assert_eq!(a("P/New", true, true), [Action::Library]);
        assert!(a("P/C/files/a.png", true, false).is_empty());
        assert!(a(".trash/x/canvas.json", true, false).is_empty());
        assert!(a("P/C/text/N.md.1234.tmp", true, false).is_empty());
        assert!(a("P/C/other.txt", true, false).is_empty());
    }
}
