//! The library's canvas folders (`canvases/library.ts`): scanning them, reading and writing one (notes first, then
//! canvas.json, then what went), making one in its project's folder, renaming it with its title, moving it to another
//! project, and moving it to `.trash/`.

use super::format::{self, FolderDoc, MANIFEST};
use crate::native::data::atomic_write;
use crate::native::folders::{Folders, sanitize_folder_name};
use crate::native::text::{is_safe_id, js_stringify_pretty, new_id};
use serde_json::{Value, json};
use std::path::Path;

/// What a scan found.
#[derive(Default)]
pub struct Scan {
    /// Scan entries, the most recently updated first.
    pub canvases: Vec<Value>,
    /// Folders that couldn't be read, and second copies of one id.
    pub issues: Vec<Value>,
    /// Each canvas and the project its folder is in.
    pub placed: Vec<(String, Option<String>)>,
    /// Canvases whose project changed since the last scan.
    pub moved: Vec<String>,
}

fn mtime_iso(file: &Path) -> String {
    std::fs::metadata(file)
        .and_then(|m| m.modified())
        .map(|t| format::iso_s(t.duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as i64))
        .unwrap_or_else(|_| format::iso_now_s())
}

/// `entryFor`.
pub fn entry_for(m: &serde_json::Map<String, Value>, folder: &str) -> Value {
    json!({
        "id": m["id"], "title": m["title"], "folder": folder,
        "createdAt": m["createdAt"], "updatedAt": m["updatedAt"], "nodeCount": format::blocks(m).len(),
    })
}

enum Read {
    None,
    Issue(String),
    Found(serde_json::Map<String, Value>),
}

pub struct FolderGone;

impl Folders {
    fn read_manifest(&self, folder: &str) -> Read {
        let file = self.root.join(folder).join(MANIFEST);
        let Ok(text) = std::fs::read_to_string(&file) else { return Read::None };
        let mut raw: Value = match serde_json::from_str(&text) {
            Ok(v) => v,
            Err(e) => return Read::Issue(e.to_string()),
        };
        if let Some(o) = raw.as_object_mut()
            && !o.get("id").and_then(Value::as_str).is_some_and(is_safe_id)
        {
            o.insert("id".into(), json!(new_id()));
            let _ = atomic_write(&file, format!("{}\n", js_stringify_pretty(&raw)).as_bytes());
        }
        match format::decode_manifest(&raw, &mtime_iso(&file)) {
            Ok(m) => Read::Found(m),
            Err(e) => Read::Issue(e),
        }
    }

    fn project_in(&self, folder: &str) -> Option<String> {
        let parent = folder.split_once('/')?.0;
        self.folders
            .iter()
            .find(|(f, _)| f == parent)
            .and_then(|(_, p)| p.get("id")?.as_str().map(str::to_string))
    }

    pub(crate) fn scan_canvases(&mut self, candidates: Vec<String>) -> Scan {
        let mut scan = Scan::default();
        let mut index: std::collections::HashMap<String, String> = Default::default();
        let mut unreadable = Vec::new();
        for folder in candidates {
            match self.read_manifest(&folder) {
                Read::None => {}
                Read::Issue(message) => {
                    unreadable.push(folder.clone());
                    scan.issues.push(json!({ "folder": folder, "message": message }));
                }
                Read::Found(m) => {
                    let id = m["id"].as_str().unwrap_or("").to_string();
                    if let Some(first) = index.get(&id) {
                        scan.issues
                            .push(json!({ "folder": folder, "message": format!("Same canvas id as \"{first}\""), "duplicateOf": first }));
                    } else {
                        index.insert(id, folder.clone());
                        scan.canvases.push(entry_for(&m, &folder));
                    }
                }
            }
        }
        scan.canvases.sort_by(|a, b| b["updatedAt"].as_str().cmp(&a["updatedAt"].as_str()));
        scan.issues.sort_by(|a, b| a["folder"].as_str().cmp(&b["folder"].as_str()));
        for (id, folder) in &self.index {
            if !index.contains_key(id) && unreadable.contains(folder) {
                index.insert(id.clone(), folder.clone());
            }
        }
        let old: Vec<(String, Option<String>)> = self.index.iter().map(|(id, f)| (id.clone(), self.project_in(f))).collect();
        let mut entries: std::collections::HashMap<String, Value> =
            scan.canvases.iter().map(|c| (c["id"].as_str().unwrap_or("").to_string(), c.clone())).collect();
        for id in index.keys() {
            if !entries.contains_key(id)
                && let Some(e) = self.entries.get(id)
            {
                entries.insert(id.clone(), e.clone());
            }
        }
        self.entries = entries;
        self.index = index;
        scan.placed = self.index.iter().map(|(id, f)| (id.clone(), self.project_in(f))).collect();
        scan.moved = scan
            .placed
            .iter()
            .filter(|(id, p)| old.iter().any(|(o, op)| o == id && op != p))
            .map(|(id, _)| id.clone())
            .collect();
        scan
    }

    /// The project a canvas's folder is in (none for one at the top).
    pub fn project_of(&self, canvas: &str) -> Option<String> {
        self.project_in(self.index.get(canvas)?)
    }

    /// Scan entries of a project's canvases.
    pub fn canvases_of(&self, project: &str) -> Vec<Value> {
        self.index
            .iter()
            .filter(|(_, f)| self.project_in(f).as_deref() == Some(project))
            .filter_map(|(id, _)| self.entries.get(id).cloned())
            .collect()
    }

    /// The canvas's folder, from the last scan while its canvas.json is there, else from a new one.
    pub fn folder_for(&mut self, id: &str) -> Option<String> {
        if let Some(f) = self.index.get(id)
            && self.root.join(f).join(MANIFEST).exists()
        {
            return Some(f.clone());
        }
        self.scan();
        self.index.get(id).cloned()
    }

    /// A canvas folder's content: its manifest and its notes' Markdown.
    pub fn read(&self, folder: &str) -> Result<FolderDoc, String> {
        let dir = self.root.join(folder);
        let text = std::fs::read_to_string(dir.join(MANIFEST)).map_err(|e| e.to_string())?;
        let raw: Value = serde_json::from_str(&text).map_err(|e| e.to_string())?;
        let manifest = format::decode_manifest(&raw, &mtime_iso(&dir.join(MANIFEST)))?;
        let mut bodies = std::collections::BTreeMap::new();
        for b in format::blocks(&manifest) {
            if !format::is_text(b) {
                continue;
            }
            let Some(p) = format::body_path(b) else { continue };
            if let Ok(body) = std::fs::read_to_string(dir.join(&p)) {
                bodies.insert(b["id"].as_str().unwrap_or("").to_string(), format::normalize_newlines(&body));
            }
        }
        Ok(FolderDoc { manifest, bodies })
    }

    /// Writes a canvas folder: changed notes first, then canvas.json, then the files of notes that went.
    pub fn write(&mut self, folder: &str, doc: &FolderDoc, prev: Option<&FolderDoc>) -> Result<(), Result<FolderGone, String>> {
        let dir = self.root.join(folder);
        if prev.is_some() && !dir.exists() {
            return Err(Ok(FolderGone));
        }
        let err = |e: std::io::Error| Err(e.to_string());
        std::fs::create_dir_all(dir.join("text")).or_else(err).map_err(Err)?;
        let prev_blocks: std::collections::HashMap<&str, &serde_json::Map<String, Value>> = prev
            .map(|p| {
                format::blocks(&p.manifest)
                    .into_iter()
                    .filter_map(|b| Some((b.get("id")?.as_str()?, b)))
                    .collect()
            })
            .unwrap_or_default();
        let mut keep = std::collections::HashSet::new();
        for b in format::blocks(&doc.manifest).into_iter().filter(|b| format::is_text(b)) {
            let id = b["id"].as_str().unwrap_or("");
            let rel = format!("text/{id}.md");
            keep.insert(rel.clone());
            let body = doc.bodies.get(id).map(String::as_str).unwrap_or("");
            let same = prev_blocks.get(id).is_some_and(|pb| format::body_path(pb).as_deref() == Some(rel.as_str()))
                && prev.and_then(|p| p.bodies.get(id)).map(String::as_str) == Some(body);
            if !same {
                atomic_write(&dir.join(&rel), body.as_bytes()).or_else(err).map_err(Err)?;
            }
        }
        let text = format::encode_manifest(&doc.manifest);
        if prev.is_none_or(|p| format::encode_manifest(&p.manifest) != text) || !dir.join(MANIFEST).exists() {
            atomic_write(&dir.join(MANIFEST), text.as_bytes()).or_else(err).map_err(Err)?;
        }
        for b in prev_blocks.values().filter(|b| format::is_text(b)) {
            for p in [format::body_path(b), format::default_content_path(b)].into_iter().flatten() {
                if !keep.contains(&p) && super::format::is_safe_rel_path(&p) {
                    let _ = std::fs::remove_file(dir.join(&p));
                }
            }
        }
        let id = doc.manifest["id"].as_str().unwrap_or("").to_string();
        self.index.insert(id.clone(), folder.to_string());
        self.entries.insert(id, entry_for(&doc.manifest, folder));
        Ok(())
    }

    /// A free folder name for `title` inside `parent`; `own` counts as free.
    pub fn unique_in(&self, parent: &str, title: &str, own: Option<&str>) -> String {
        let base = sanitize_folder_name(title);
        let taken: std::collections::HashSet<String> = std::fs::read_dir(self.root.join(parent))
            .into_iter()
            .flatten()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().to_lowercase())
            .collect();
        let free = |n: &str| own.is_some_and(|o| o.to_lowercase() == n.to_lowercase()) || !taken.contains(&n.to_lowercase());
        if free(&base) {
            return base;
        }
        (2..).map(|n| format!("{base} {n}")).find(|c| free(c)).expect("a free name")
    }

    /// Makes a canvas in its project's folder: `<project>/<title>`, written whole.
    pub fn create(&mut self, project_folder: &str, doc: &FolderDoc) -> Result<Value, String> {
        self.create_with(project_folder, doc, |_| {})
    }

    /// `create` with `prepare` run on the new folder first (a copy's files).
    pub fn create_with(&mut self, project_folder: &str, doc: &FolderDoc, prepare: impl FnOnce(&std::path::Path)) -> Result<Value, String> {
        let title = doc.manifest["title"].as_str().unwrap_or("");
        let name = self.unique_in(project_folder, title, None);
        let folder = format!("{project_folder}/{name}");
        std::fs::create_dir(self.root.join(&folder)).map_err(|e| e.to_string())?;
        prepare(&self.root.join(&folder));
        self.write(&folder, doc, None)
            .map_err(|e| e.err().unwrap_or_else(|| "The folder went".into()))?;
        Ok(entry_for(&doc.manifest, &folder))
    }

    fn rename_canvas(&mut self, from: &str, to: &str) -> std::io::Result<()> {
        std::fs::rename(self.root.join(from), self.root.join(to))?;
        for f in self.index.values_mut() {
            if f == from {
                *f = to.to_string();
            }
        }
        for e in self.entries.values_mut() {
            if e["folder"] == from {
                e["folder"] = json!(to);
            }
        }
        Ok(())
    }

    /// A canvas's folder follows its title.
    pub fn move_folder(&mut self, folder: &str, title: &str) -> std::io::Result<String> {
        let (parent, own) = folder.rsplit_once('/').unwrap_or(("", folder));
        let name = self.unique_in(parent, title, Some(own));
        let desired = if parent.is_empty() { name } else { format!("{parent}/{name}") };
        if desired != folder {
            self.rename_canvas(folder, &desired)?;
        }
        Ok(desired)
    }

    /// Into another project's folder.
    pub fn move_to_project(&mut self, folder: &str, project_folder: &str, title: Option<&str>) -> std::io::Result<String> {
        if folder.rsplit_once('/').map(|(p, _)| p) == Some(project_folder) {
            return Ok(folder.to_string());
        }
        let own = folder.rsplit('/').next().unwrap_or(folder);
        let name = self.unique_in(project_folder, title.unwrap_or(own), None);
        let to = format!("{project_folder}/{name}");
        self.rename_canvas(folder, &to)?;
        Ok(to)
    }

    /// Into `.trash/<name> <time>`; its name there.
    pub fn trash(&mut self, folder: &str) -> std::io::Result<String> {
        std::fs::create_dir_all(self.root.join(".trash"))?;
        let base = folder.rsplit('/').next().unwrap_or(folder);
        let name = format!("{base} {}", crate::native::db::iso_now().replace([':', '.'], "-"));
        std::fs::rename(self.root.join(folder), self.root.join(".trash").join(&name))?;
        self.index.retain(|_, f| f != folder);
        self.entries.retain(|_, e| e["folder"] != folder);
        Ok(name)
    }

    /// The project's folder, made when it has none yet.
    pub fn project_folder(&mut self, project: &str, name: &str) -> std::io::Result<String> {
        if let Some(f) = self.folder_of(project)
            && self.root.join(f).join(crate::native::folders::PROJECT_FILE).exists()
        {
            return Ok(f.to_string());
        }
        self.scan();
        if let Some(f) = self.folder_of(project) {
            return Ok(f.to_string());
        }
        self.sync(&[(project.to_string(), name.to_string())], &[])?;
        self.folder_of(project)
            .map(str::to_string)
            .ok_or_else(|| std::io::Error::other("no project folder"))
    }

    /// Canvas folders by id, every one (for the tidy-up of placements).
    pub fn canvas_ids(&self) -> Vec<String> {
        self.index.keys().cloned().collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_canvas_is_made_written_renamed_and_trashed() {
        let d = tempfile::tempdir().unwrap();
        let mut f = Folders::new(d.path());
        f.sync(&[("P".into(), "Rocket".into())], &[]).unwrap();
        let now = "2026-12-01T10:00:00Z";
        let m = format::new_manifest("Plan", now);
        let id = m["id"].as_str().unwrap().to_string();
        let entry = f
            .create(
                "Rocket",
                &FolderDoc {
                    manifest: m.clone(),
                    bodies: Default::default(),
                },
            )
            .unwrap();
        assert_eq!(entry["folder"], "Rocket/Plan");
        assert!(d.path().join("Rocket/Plan/text").is_dir());
        let scan = f.scan();
        assert_eq!(scan.canvases.len(), 1);
        assert_eq!(f.project_of(&id).as_deref(), Some("P"));
        let mut doc = f.read("Rocket/Plan").unwrap();
        let prev = doc.clone();
        doc.manifest["blocks"] = json!([{ "id": "N", "type": "smartNode", "createdAt": now, "updatedAt": now }]);
        doc.bodies.insert("N".into(), "hello".into());
        assert!(f.write("Rocket/Plan", &doc, Some(&prev)).is_ok());
        assert_eq!(std::fs::read_to_string(d.path().join("Rocket/Plan/text/N.md")).unwrap(), "hello");
        let again = f.read("Rocket/Plan").unwrap();
        assert_eq!(again.bodies["N"], "hello");
        let mut none = again.clone();
        none.manifest["blocks"] = json!([]);
        none.bodies.clear();
        assert!(f.write("Rocket/Plan", &none, Some(&again)).is_ok());
        assert!(!d.path().join("Rocket/Plan/text/N.md").exists());
        assert_eq!(f.move_folder("Rocket/Plan", "Plan B").unwrap(), "Rocket/Plan B");
        assert_eq!(f.folder_for(&id).as_deref(), Some("Rocket/Plan B"));
        let name = f.trash("Rocket/Plan B").unwrap();
        assert!(d.path().join(".trash").join(name).join("canvas.json").exists());
        assert_eq!(f.folder_for(&id), None);
    }

    #[test]
    fn a_second_copy_of_an_id_is_an_issue_and_a_missing_id_is_written() {
        let d = tempfile::tempdir().unwrap();
        let mut f = Folders::new(d.path());
        f.sync(&[("P".into(), "Rocket".into())], &[]).unwrap();
        for name in ["Rocket/A", "Rocket/B"] {
            std::fs::create_dir_all(d.path().join(name)).unwrap();
            std::fs::write(d.path().join(name).join("canvas.json"), r#"{"id":"SAME","title":"x"}"#).unwrap();
        }
        std::fs::create_dir_all(d.path().join("Rocket/C")).unwrap();
        std::fs::write(d.path().join("Rocket/C/canvas.json"), r#"{"title":"no id"}"#).unwrap();
        let scan = f.scan();
        assert_eq!(scan.canvases.len(), 2);
        assert_eq!(scan.issues[0]["message"], "Same canvas id as \"Rocket/A\"");
        let written: Value = serde_json::from_str(&std::fs::read_to_string(d.path().join("Rocket/C/canvas.json")).unwrap()).unwrap();
        assert_eq!(written["title"], "no id");
        assert_eq!(written["id"].as_str().unwrap().len(), 36);
    }
}
