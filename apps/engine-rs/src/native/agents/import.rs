//! `importMarkdown` (`agents/agent.ts`): a folder of Markdown files as one new canvas, as people's Import makes it.

use super::{ApiErr, Caller, R};
use crate::native::Engine;
use crate::native::team::transfer::from_markdown_folder;
use crate::native::team::zip::ImportFile;
use base64::Engine as _;
use serde_json::{Value, json};

pub const IMPORT_FILES: usize = 500;
const IMPORT_BYTES: usize = 25_000_000;

impl Engine {
    pub fn agent_import(&self, c: &Caller, title: &str, project: Option<&str>, files: &[Value]) -> R<Value> {
        c.may_change()?;
        let project = project.map(str::to_string).unwrap_or_else(|| self.default_project());
        if !self.all_projects().iter().any(|p| p.id == project) || self.project_read_only(&project) {
            return Err(ApiErr::forbidden("That project is read-only for your person"));
        }
        if files.len() > IMPORT_FILES {
            return Err(ApiErr::bad(format!("An import holds at most {IMPORT_FILES} files")));
        }
        let mut bytes = 0;
        let mut input = vec![];
        for f in files {
            let data = match f["base64"].as_str() {
                Some(b) => base64::engine::general_purpose::STANDARD
                    .decode(b.trim_end_matches('='))
                    .or_else(|_| base64::engine::general_purpose::STANDARD_NO_PAD.decode(b.trim_end_matches('=')))
                    .unwrap_or_default(),
                None => f["text"].as_str().unwrap_or("").as_bytes().to_vec(),
            };
            bytes += data.len();
            input.push(ImportFile {
                path: f["path"].as_str().unwrap_or("").to_string(),
                data,
            });
        }
        if bytes > IMPORT_BYTES {
            return Err(ApiErr::bad("An import can be at most 25 MB"));
        }
        let t = crate::native::text::js_trim(title);
        let title = if t.is_empty() { "Imported" } else { t };
        let imported = from_markdown_folder(title, input).map_err(|r| ApiErr::bad(r.message))?;
        if imported.doc.bodies.is_empty() {
            return Err(ApiErr::bad("No Markdown files found (.md, .markdown or .txt)"));
        }
        let skipped = imported.skipped;
        let made = self.write_imported(imported, &project, Some(title), None).map_err(|m| ApiErr::new(500, m))?;
        self.imported(&made, &project);
        Ok(json!({ "id": made.id, "title": made.title, "projectId": project, "notes": made.notes, "files": made.files, "skipped": skipped }))
    }
}
