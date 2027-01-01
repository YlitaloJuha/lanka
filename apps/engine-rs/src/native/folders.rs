//! The library's project folders (`canvases/library.ts`, core `project-file.ts`): a folder per project holding its
//! `project.json`, named after the project, renamed with it, and gone with it once nothing else is left in it.

use super::text::{is_safe_id, js_trim, new_id, slice16, stable_stringify};
use serde_json::{Map, Value, json};
use std::path::{Path, PathBuf};

pub const PROJECT_FILE: &str = "project.json";
pub const MANIFEST: &str = "canvas.json";
const FALLBACK_NAME: &str = "Project";
const MAX_PROJECT_NAME: usize = 80;

fn url_ok(u: &str, web_only: bool) -> bool {
    let Some((scheme, rest)) = u.split_once(':') else { return false };
    let scheme_ok = !scheme.is_empty()
        && scheme.chars().next().is_some_and(|c| c.is_ascii_alphabetic())
        && scheme.chars().all(|c| c.is_ascii_alphanumeric() || "+-.".contains(c));
    if web_only {
        let s = scheme.to_ascii_lowercase();
        return (s == "http" || s == "https") && rest.starts_with("//") && rest.len() > 2;
    }
    scheme_ok
}

fn host_of(v: Option<&Value>) -> Option<Value> {
    let m = v?.as_object()?;
    let url = m.get("url")?.as_str()?;
    if !m.get("projectId").and_then(Value::as_str).is_some_and(is_safe_id) || !url_ok(url, true) {
        return None;
    }
    let mut out: Map<String, Value> = m
        .iter()
        .filter(|(k, _)| *k != "role" && *k != "team")
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect();
    if let Some(r) = m.get("role").and_then(Value::as_str).filter(|r| ["owner", "editor", "viewer"].contains(r)) {
        out.insert("role".into(), json!(r));
    }
    if let Some(t) = m.get("team").and_then(Value::as_str).map(js_trim).filter(|t| !t.is_empty()) {
        out.insert("team".into(), json!(slice16(t, 200)));
    }
    Some(Value::Object(out))
}

fn detached_of(v: Option<&Value>) -> Option<Value> {
    let m = v?.as_object()?;
    let host = m.get("host").and_then(Value::as_str).filter(|h| url_ok(h, false)).unwrap_or("");
    let at = m
        .get("at")
        .and_then(Value::as_str)
        .filter(|a| super::super::web::parse_http_date(a).is_some() || a.len() >= 10 && a.as_bytes()[4] == b'-')
        .unwrap_or("");
    let reason = if m.get("reason").and_then(Value::as_str) == Some("deleted") {
        "deleted"
    } else {
        "removed"
    };
    Some(json!({ "host": host, "at": at, "reason": reason }))
}

/// `decodeProjectFile`: unknown keys kept; a missing or unsafe id gets a new one, a missing name the folder's.
pub fn decode_project(raw: &Value, folder: &str) -> Result<Map<String, Value>, String> {
    let Some(obj) = raw.as_object() else {
        return Err("project.json must be a JSON object".into());
    };
    let mut out: Map<String, Value> = obj
        .iter()
        .filter(|(k, _)| *k != "host" && *k != "detached")
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect();
    let named = obj.get("name").and_then(Value::as_str).map(js_trim).unwrap_or("");
    let name = [named, js_trim(folder)].into_iter().find(|n| !n.is_empty()).unwrap_or(FALLBACK_NAME);
    out.insert(
        "id".into(),
        json!(
            obj.get("id")
                .and_then(Value::as_str)
                .filter(|i| is_safe_id(i))
                .map(str::to_string)
                .unwrap_or_else(new_id)
        ),
    );
    out.insert("name".into(), json!(slice16(name, MAX_PROJECT_NAME)));
    if let Some(h) = host_of(obj.get("host")) {
        out.insert("host".into(), h);
    }
    if let Some(d) = detached_of(obj.get("detached")) {
        out.insert("detached".into(), d);
    }
    Ok(out)
}

/// core `sanitizeFolderName`: path and Windows-reserved characters become '-'.
pub fn sanitize_folder_name(title: &str) -> String {
    let replaced: String = title
        .chars()
        .map(|c| if "\\/:*?\"<>|".contains(c) || (c as u32) < 0x20 { '-' } else { c })
        .collect();
    let edge = |c: char| c == '.' || (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}';
    let mut units = 0;
    let truncated: String = replaced
        .trim_start_matches(edge)
        .chars()
        .take_while(|c| {
            units += c.len_utf16();
            units <= 120
        })
        .collect();
    let cleaned = truncated.trim_end_matches(edge);
    if cleaned.is_empty() {
        return "Untitled Canvas".into();
    }
    let lower = cleaned.to_lowercase();
    let stem = lower.split('.').next().unwrap_or("");
    let reserved = ["con", "prn", "aux", "nul"].contains(&stem)
        || ["com", "lpt"].iter().any(|p| {
            stem.strip_prefix(p)
                .is_some_and(|d| d.chars().count() == 1 && d.chars().all(|c| c.is_ascii_digit() || "¹²³".contains(c)))
        });
    let mut name = cleaned.to_owned();
    if reserved {
        name.insert(stem.len(), '-');
    }
    name
}

/// core `projectFolderName`.
pub fn project_folder_name(name: &str) -> String {
    let base = if js_trim(name).is_empty() {
        FALLBACK_NAME.to_string()
    } else {
        sanitize_folder_name(name)
    };
    if ["files", "text"].contains(&base.to_lowercase().as_str()) {
        format!("{base} project")
    } else {
        base
    }
}

/// `projectReadOnly`: detached, or a viewer's hosted project.
pub fn read_only(p: &Map<String, Value>) -> bool {
    p.contains_key("detached") || p.get("host").and_then(|h| h["role"].as_str()) == Some("viewer")
}

pub struct Folders {
    pub(crate) root: PathBuf,
    /// Project folders by name, in name order, with their project.json.
    pub(crate) folders: Vec<(String, Map<String, Value>)>,
    /// Canvas id → its folder (`<project>/<canvas>`, or `<canvas>` at the top).
    pub(crate) index: std::collections::HashMap<String, String>,
    /// Canvas id → its scan entry.
    pub(crate) entries: std::collections::HashMap<String, Value>,
}

pub(crate) fn subfolders(dir: &Path) -> Vec<String> {
    let mut out: Vec<String> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| !n.starts_with('.'))
        .collect();
    out.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
    out
}

impl Folders {
    pub fn new(root: &Path) -> Folders {
        Folders {
            root: root.to_path_buf(),
            folders: Vec::new(),
            index: Default::default(),
            entries: Default::default(),
        }
    }

    /// Reads the library again (`scan`): project folders (one without `project.json` isn't one; a broken one's canvases
    /// still count) and canvases (a folder with `canvas.json`), project folders' first, then those at the top; the first
    /// of two with one id wins. A project.json whose id had to be made is written back.
    pub fn scan(&mut self) -> super::canvas::library::Scan {
        let mut folders = Vec::new();
        let mut candidates = Vec::new();
        let mut loose = Vec::new();
        for name in subfolders(&self.root) {
            let dir = self.root.join(&name);
            if dir.join(MANIFEST).exists() {
                loose.push(name);
                continue;
            }
            let Ok(text) = std::fs::read_to_string(dir.join(PROJECT_FILE)) else {
                continue;
            };
            if let Ok(raw) = serde_json::from_str::<Value>(&text)
                && let Ok(project) = decode_project(&raw, &name)
            {
                if raw.get("id") != project.get("id") {
                    let _ = super::data::atomic_write(&dir.join(PROJECT_FILE), stable_stringify(&Value::Object(project.clone())).as_bytes());
                }
                folders.push((name.clone(), project));
            }
            for sub in subfolders(&dir) {
                candidates.push(format!("{name}/{sub}"));
            }
        }
        candidates.extend(loose);
        self.folders = folders;
        self.scan_canvases(candidates)
    }

    pub fn projects(&self) -> impl Iterator<Item = (&str, &Map<String, Value>)> {
        self.folders.iter().map(|(f, p)| (f.as_str(), p))
    }

    pub fn folder_of(&self, id: &str) -> Option<&str> {
        self.folders
            .iter()
            .find(|(_, p)| p.get("id").and_then(Value::as_str) == Some(id))
            .map(|(f, _)| f.as_str())
    }

    pub fn project(&self, id: &str) -> Option<&Map<String, Value>> {
        self.folders
            .iter()
            .find(|(_, p)| p.get("id").and_then(Value::as_str) == Some(id))
            .map(|(_, p)| p)
    }

    /// Canvas folders inside a project's folder.
    pub fn canvases_in(&self, id: &str) -> usize {
        let Some(folder) = self.folder_of(id) else { return 0 };
        subfolders(&self.root.join(folder))
            .iter()
            .filter(|s| self.root.join(folder).join(s).join(MANIFEST).exists())
            .count()
    }

    /// A free name in the library's root for `name`; `own` (its current name) counts as free.
    fn unique(&self, name: &str, own: Option<&str>) -> String {
        let base = project_folder_name(name);
        let taken: std::collections::HashSet<String> = std::fs::read_dir(&self.root)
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

    /// Changes a project's project.json (written when it changed).
    pub fn update_project(&mut self, folder: &str, change: impl FnOnce(&mut Map<String, Value>)) -> std::io::Result<()> {
        let Some(i) = self.folders.iter().position(|(f, _)| f == folder) else {
            return Ok(());
        };
        let mut p = self.folders[i].1.clone();
        change(&mut p);
        if p == self.folders[i].1 {
            return Ok(());
        }
        self.write_project(folder, &p)?;
        self.folders[i].1 = p;
        Ok(())
    }

    fn write_project(&self, folder: &str, project: &Map<String, Value>) -> std::io::Result<()> {
        super::data::atomic_write(
            &self.root.join(folder).join(PROJECT_FILE),
            stable_stringify(&Value::Object(project.clone())).as_bytes(),
        )
    }

    /// `syncProjects`: a folder for each live project, renamed with it; a gone project's folder once only project.json is left.
    pub fn sync(&mut self, live: &[(String, String)], gone: &[String]) -> std::io::Result<()> {
        self.scan();
        for (id, name) in live {
            let Some(folder) = self.folder_of(id).map(str::to_string) else {
                let folder = self.unique(name, None);
                let project = decode_project(&json!({ "id": id, "name": name }), &folder).map_err(std::io::Error::other)?;
                std::fs::create_dir(self.root.join(&folder))?;
                self.write_project(&folder, &project)?;
                self.folders.push((folder, project));
                continue;
            };
            let i = self.folders.iter().position(|(f, _)| *f == folder).expect("a folder");
            if self.folders[i].1.get("name").and_then(Value::as_str) == Some(name.as_str()) {
                continue;
            }
            self.folders[i].1.insert("name".into(), json!(name));
            self.write_project(&folder, &self.folders[i].1.clone())?;
            let desired = self.unique(name, Some(&folder));
            if desired != folder {
                std::fs::rename(self.root.join(&folder), self.root.join(&desired))?;
                self.folders[i].0 = desired;
            }
        }
        for id in gone {
            let Some(folder) = self.folder_of(id).map(str::to_string) else { continue };
            let left = std::fs::read_dir(self.root.join(&folder))?
                .flatten()
                .filter(|e| e.file_name() != PROJECT_FILE && e.file_name() != ".DS_Store")
                .count();
            if left == 0 {
                std::fs::remove_dir_all(self.root.join(&folder))?;
                self.folders.retain(|(f, _)| *f != folder);
            }
        }
        self.folders.sort_by(|a, b| a.0.encode_utf16().cmp(b.0.encode_utf16()));
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn project_files_decode_as_core_decodes_them() {
        let p = decode_project(&json!({ "id": "a b", "name": "  ", "x": 1, "host": { "url": "https://h", "projectId": "p", "role": "god", "team": " T ", "more": 2 }, "detached": 5 }), " Folder ").unwrap();
        assert_eq!(p["name"], "Folder");
        assert_eq!(p["x"], 1);
        assert_eq!(p["id"].as_str().unwrap().len(), 36);
        assert_eq!(p["host"], json!({ "url": "https://h", "projectId": "p", "more": 2, "team": "T" }));
        assert!(!p.contains_key("detached"));
        assert_eq!(
            decode_project(&json!({ "id": "P", "host": { "url": "ftp://h", "projectId": "p" } }), "").unwrap()["name"],
            "Project"
        );
        assert!(
            !decode_project(&json!({ "id": "P", "host": { "url": "ftp://h", "projectId": "p" } }), "")
                .unwrap()
                .contains_key("host")
        );
        assert_eq!(decode_project(&json!([]), "x").unwrap_err(), "project.json must be a JSON object");
        let d = decode_project(
            &json!({ "id": "P", "name": "n", "detached": { "host": "https://h", "at": "2026-12-01T00:00:00Z", "reason": "x" } }),
            "",
        )
        .unwrap();
        assert_eq!(d["detached"], json!({ "host": "https://h", "at": "2026-12-01T00:00:00Z", "reason": "removed" }));
        assert!(read_only(&d));
    }

    #[test]
    fn roles_names_and_detached_copies_read_as_they_were_written() {
        let host = |role: &str| json!({ "url": "https://x.test", "projectId": "a", "role": role });
        let p = |v: Value| decode_project(&v, "").unwrap();
        assert_eq!(p(json!({ "id": "a", "name": "A", "host": host("viewer") }))["host"], host("viewer"));
        assert!(read_only(&p(json!({ "id": "a", "name": "A", "host": host("viewer") }))));
        assert!(!read_only(&p(json!({ "id": "a", "name": "A", "host": host("editor") }))));
        assert!(!read_only(&p(json!({ "id": "a", "name": "A" }))));
        assert!(!p(json!({ "id": "a", "name": "A", "host": { "url": "file:///etc", "projectId": "h" } })).contains_key("host"));
        assert!(!p(json!({ "id": "a", "name": "A", "host": { "url": "https://x.test" } })).contains_key("host"));
        assert!(!p(json!({ "id": "a", "name": "A", "host": "https://x.test" })).contains_key("host"));
        assert_eq!(p(json!({ "id": "ok", "name": "x".repeat(200) }))["name"].as_str().unwrap().len(), 80);
        assert_ne!(p(json!({ "id": "../x", "name": "A" }))["id"], "../x");
        assert_eq!(
            p(json!({ "id": "a", "name": "A", "detached": { "host": "nope", "at": "x" } }))["detached"],
            json!({ "host": "", "at": "", "reason": "removed" })
        );
        assert_eq!(p(json!({ "id": "a", "name": "A", "colour": "teal" }))["colour"], "teal");
        assert!(decode_project(&json!("x"), "").is_err());
    }

    #[test]
    fn folder_names_as_core_makes_them() {
        assert_eq!(sanitize_folder_name(" a/b: c? "), "a-b- c-");
        assert_eq!(sanitize_folder_name("..."), "Untitled Canvas");
        assert_eq!(sanitize_folder_name("CON.txt"), "CON-.txt");
        assert_eq!(sanitize_folder_name("com1"), "com1-");
        assert_eq!(sanitize_folder_name("lPt².report.md"), "lPt²-.report.md");
        assert_eq!(sanitize_folder_name(&format!("{} .later", "a".repeat(118))), "a".repeat(118));
        assert_eq!(sanitize_folder_name(&format!("{}🦊", "a".repeat(119))), "a".repeat(119));
        assert_eq!(sanitize_folder_name("company"), "company");
        assert_eq!(project_folder_name("Files"), "Files project");
        assert_eq!(project_folder_name("  "), "Project");
    }

    #[test]
    fn folders_named_after_devices_can_be_renamed_and_reopened() {
        let d = tempfile::tempdir().unwrap();
        let initial = d.path().join(project_folder_name("CON.txt"));
        let renamed = d.path().join(project_folder_name("LPT2.notes"));
        std::fs::create_dir(&initial).unwrap();
        std::fs::write(initial.join("note.md"), "Title").unwrap();
        std::fs::rename(initial, &renamed).unwrap();
        assert_eq!(std::fs::read_to_string(renamed.join("note.md")).unwrap(), "Title");
    }

    #[test]
    fn folders_follow_the_projects() {
        let d = tempfile::tempdir().unwrap();
        std::fs::write(d.path().join("README.md"), "x").unwrap();
        let mut f = Folders::new(d.path());
        f.sync(
            &[
                ("A".into(), "Personal".into()),
                ("B".into(), "Personal".into()),
                ("C".into(), "readme.md".into()),
            ],
            &[],
        )
        .unwrap();
        assert_eq!(
            f.projects().map(|(n, _)| n.to_string()).collect::<Vec<_>>(),
            ["Personal", "Personal 2", "readme.md 2"]
        );
        assert_eq!(
            std::fs::read_to_string(d.path().join("Personal/project.json")).unwrap(),
            "{\n  \"id\": \"A\",\n  \"name\": \"Personal\"\n}\n"
        );
        f.sync(&[("A".into(), "Moon".into())], &["B".into()]).unwrap();
        assert!(d.path().join("Moon/project.json").exists() && !d.path().join("Personal").exists() && !d.path().join("Personal 2").exists());
        std::fs::create_dir(d.path().join("Moon/Plan")).unwrap();
        std::fs::write(d.path().join("Moon/Plan/canvas.json"), "{}").unwrap();
        assert_eq!(f.canvases_in("A"), 1);
        f.sync(&[], &["A".into()]).unwrap();
        assert!(d.path().join("Moon").exists(), "a folder with canvases stays");
    }
}
