//! The move from v1 (`host/upgrade.ts`): one backup before anything changes. `upgrade.json` in the data folder marks a move
//! under way, so a stopped one goes on at the next start with the backup it already has; once the steps are done, what
//! only v1 used goes, and the mark with it. The backup is an `update-` snapshot (the archive of the notes, the database
//! and the files); a failure stops the move before anything changes.

use super::backups::backups_dir;
use crate::native::Engine;
use serde_json::{Value, json};
use std::path::PathBuf;

const MARK: &str = "upgrade.json";
/// Only v1 used these, in the data folder: the solo sign-in (a password).
const V1_LEFTOVERS: [&str; 1] = ["desktop-solo.json"];
/// Only v1's desktop app used these, beside the data folder (the app's own folder): its update releases, Caddy and its log, the launcher's state.
const V1_APP_LEFTOVERS: [&str; 4] = ["releases", "caddy", "desktop.json", "logs/caddy.log"];

impl Engine {
    fn upgrade_mark_file(&self) -> PathBuf {
        self.config.data.join(MARK)
    }

    /// The backup of the move under way, if one is.
    pub fn upgrade_backup_name(&self) -> Option<String> {
        let v: Value = serde_json::from_slice(&std::fs::read(self.upgrade_mark_file()).ok()?).ok()?;
        v["backup"].as_str().filter(|b| !b.is_empty()).map(str::to_string)
    }

    /// Before the first step: a move that stopped goes on with the backup it took. Returns whether a move is under way.
    pub fn upgrade_begin(&self) -> Result<bool, String> {
        if self.upgrade_backup_name().is_none() {
            return Ok(false);
        }
        self.upgrade_backup("your data")?;
        Ok(true)
    }

    /// The move's backup: the one it already took (while that folder is there), else a new one. `what` names the step for the error.
    pub fn upgrade_backup(&self, what: &str) -> Result<String, String> {
        let root = backups_dir(&self.config.data);
        if let Some(had) = self.upgrade_backup_name().filter(|b| root.join(b).exists()) {
            return Ok(had);
        }
        self.take_upgrade_backup(&root).map_err(|e| {
            format!(
                "Lanka backs up before it moves {what} to this version, and the backup failed: {e}. Nothing was moved; free some space (or fix the backups folder) and start Lanka again."
            )
        })
    }

    fn take_upgrade_backup(&self, root: &std::path::Path) -> Result<String, String> {
        let at = crate::native::db::iso_now();
        let name = format!("update-{}", at.replace([':', '.'], "-"));
        std::fs::create_dir_all(root).map_err(|e| e.to_string())?;
        self.save_all()?;
        self.take_snapshot(&root.join(&name), None)?;
        let file = self.upgrade_mark_file();
        let tmp = file.with_extension("json.tmp");
        std::fs::write(&tmp, format!("{}\n", json!({ "backup": name, "startedAt": at }))).map_err(|e| e.to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600));
        }
        std::fs::rename(&tmp, &file).map_err(|e| e.to_string())?;
        Ok(name)
    }

    /// Every step is done: v1's leftovers go, then the mark. Returns the paths that went, none when no move was under way.
    pub fn upgrade_finish(&self) -> Vec<PathBuf> {
        let file = self.upgrade_mark_file();
        if !file.exists() {
            return vec![];
        }
        let mut gone = vec![];
        // The app's folder is the data folder's parent, only when that folder is the app's own `data`
        let app = self.config.data.parent().filter(|_| self.config.data.file_name().is_some_and(|n| n == "data"));
        let targets = V1_LEFTOVERS
            .iter()
            .map(|r| self.config.data.join(r))
            .chain(app.into_iter().flat_map(|a| V1_APP_LEFTOVERS.iter().map(|r| a.join(r))));
        for p in targets {
            if p.exists() && std::fs::remove_dir_all(&p).or_else(|_| std::fs::remove_file(&p)).is_ok() {
                gone.push(p);
            }
        }
        let _ = std::fs::remove_file(&file);
        gone
    }
}
