//! The desktop app's code folders (`agents/code-folders.ts`): where a project's code is on this computer, per person
//! (their personal doc's `codeFolders`). Agents work there (list_projects' codeFolder, Implement…, headless runs' --add-dir)
//! instead of searching the computer, which on a Mac asks for every protected folder. A folder must be the project's own:
//! never the home folder, a disk or one of their top folders.

use crate::native::Engine;
use crate::native::canvas::doc::any_of;
use serde_json::{Value, json};
use std::path::{Component, Path, PathBuf};
use yrs::{Any, Map, Out, Transact};

const ICLOUD: [&str; 3] = ["Library", "Mobile Documents", "com~apple~CloudDocs"];

pub fn home_dir() -> PathBuf {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("/"))
}

/// A refusal with the status the route answers.
#[derive(Debug)]
pub struct FolderError(pub u16, pub String);

fn bad<T>(m: impl Into<String>) -> Result<T, FolderError> {
    Err(FolderError(400, m.into()))
}

fn is_absolute(p: &str) -> bool {
    p.starts_with('/') || Path::new(p).is_absolute() || p.starts_with("\\\\")
}

/// The real path of a folder a person named, or why it can't be one.
pub fn check_folder(folder: &str, home: &Path) -> Result<String, FolderError> {
    let raw = crate::native::text::js_trim(folder);
    let named: PathBuf = if raw == "~" {
        home.to_path_buf()
    } else if let Some(rest) = raw.strip_prefix("~/").or_else(|| raw.strip_prefix("~\\")) {
        home.join(rest)
    } else {
        PathBuf::from(raw)
    };
    if !is_absolute(&named.to_string_lossy()) {
        return bad("Give the folder’s whole path, like ~/code/my-project.");
    }
    let Ok(real) = std::fs::canonicalize(&named) else {
        return bad(format!("There’s no folder at {}.", named.display()));
    };
    if !real.is_dir() {
        return bad(format!("{} is not a folder.", real.display()));
    }
    let real_home = std::fs::canonicalize(home).unwrap_or_else(|_| home.to_path_buf());
    let parts: Option<Vec<String>> = real.strip_prefix(&real_home).ok().filter(|rel| !rel.as_os_str().is_empty()).map(|rel| {
        rel.components()
            .filter_map(|c| {
                if let Component::Normal(s) = c {
                    Some(s.to_string_lossy().into_owned())
                } else {
                    None
                }
            })
            .collect()
    });
    let wide = match parts {
        Some(parts) => parts.len() < 2 || (parts.len() <= ICLOUD.len() && ICLOUD[..parts.len()].iter().zip(&parts).all(|(a, b)| a == b)),
        None => {
            let depth = real.components().filter(|c| matches!(c, Component::Normal(_))).count();
            let volumes = real.parent().is_some_and(|p| p == Path::new("/Volumes"));
            real == real_home || real_home.starts_with(&real) || depth < 2 || volumes
        }
    };
    if wide {
        return bad(format!(
            "Pick the project’s own folder, not {}: agents would look through everything in it.",
            real.display()
        ));
    }
    Ok(real.to_string_lossy().into_owned())
}

impl Engine {
    /// Project id → folder, for projects the person is still in.
    pub fn code_folders_of(&self) -> Vec<Value> {
        let mine: std::collections::HashSet<String> = self.all_projects().into_iter().map(|p| p.id).collect();
        let all = self.code_folders_all();
        all.into_iter()
            .filter(|(id, _)| mine.contains(id))
            .map(|(id, folder)| json!({ "projectId": id, "folder": folder }))
            .collect()
    }

    /// Every project's folder in the person's doc, by project id.
    pub fn code_folders_all(&self) -> Vec<(String, String)> {
        self.me_doc_do(|d| {
            let m = d.get_or_insert_map("codeFolders");
            let txn = d.transact();
            let mut out: Vec<(String, String)> = m
                .iter(&txn)
                .filter_map(|(k, v)| match v {
                    Out::Any(Any::String(s)) => Some((k.to_string(), s.to_string())),
                    _ => None,
                })
                .collect();
            out.sort();
            out
        })
    }

    pub fn code_folder(&self, project: &str) -> Option<String> {
        self.code_folders_all().into_iter().find(|(id, _)| id == project).map(|(_, f)| f)
    }

    fn code_folder_write(&self, project: &str, folder: Option<&str>) {
        self.me_doc_do(|d| {
            let m = d.get_or_insert_map("codeFolders");
            let mut txn = d.transact_mut_with(super::ORIGIN_ME);
            match folder {
                Some(f) => {
                    m.insert(&mut txn, project, any_of(&json!(f)));
                }
                None => {
                    m.remove(&mut txn, project);
                }
            }
        });
    }

    /// Sets or clears (None) where a project's code is on this computer.
    pub fn code_folder_set(&self, project: &str, folder: Option<&str>) -> Result<Value, FolderError> {
        if !self.all_projects().iter().any(|p| p.id == project) {
            return Err(FolderError(404, format!("Project {project} not found")));
        }
        match folder {
            None => {
                self.code_folder_write(project, None);
                Ok(json!({ "projectId": project }))
            }
            Some(f) => {
                let real = check_folder(f, &home_dir())?;
                if !real.starts_with('/') && !real.chars().nth(1).is_some_and(|c| c == ':') && !real.starts_with("\\\\") {
                    return bad("The folder is a full path");
                }
                self.code_folder_write(project, Some(&real));
                Ok(json!({ "projectId": project, "folder": real }))
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_project_folder_is_inside_the_home_folder_and_below_its_top_ones() {
        let dir = tempfile::tempdir().expect("temp");
        let home = dir.path().join("home");
        std::fs::create_dir_all(home.join("code/app")).unwrap();
        std::fs::create_dir_all(home.join("Library/Mobile Documents")).unwrap();
        let ok = check_folder("~/code/app", &home).expect("a project folder");
        assert_eq!(Path::new(&ok), std::fs::canonicalize(home.join("code/app")).unwrap());
        assert!(check_folder("~/code", &home).is_err());
        assert!(check_folder("~", &home).is_err());
        assert!(check_folder("~/Library/Mobile Documents", &home).is_err());
        assert!(check_folder("code/app", &home).unwrap_err().1.starts_with("Give the folder"));
        assert!(check_folder("~/nope/deeper", &home).unwrap_err().1.starts_with("There’s no folder"));
        assert!(check_folder("/", &home).is_err());
    }
}
