//! One host per data folder: `host.lock` holds the running host's process id.

use std::fs;
use std::path::{Path, PathBuf};

const LOCK: &str = "host.lock";

fn alive(pid: u32) -> bool {
    #[cfg(unix)]
    {
        // kill(pid, 0): alive, or alive but someone else's (EPERM)
        let r = unsafe { libc::kill(pid as libc::pid_t, 0) };
        r == 0 || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM)
    }
    #[cfg(not(unix))]
    {
        let _ = pid;
        true
    }
}

/// The process id of the host using this data folder, if one runs.
pub fn folder_in_use(data: &Path) -> Option<u32> {
    let text = fs::read_to_string(data.join(LOCK)).ok()?;
    let pid: u32 = text.trim().parse().ok()?;
    (pid > 0 && alive(pid)).then_some(pid)
}

/// Holds the folder until dropped.
#[derive(Debug)]
pub struct FolderLock {
    file: PathBuf,
}

impl FolderLock {
    pub fn hold(data: &Path) -> Result<Self, String> {
        let file = data.join(LOCK);
        if let Some(pid) = folder_in_use(data) {
            return Err(format!(
                "Another Lanka host (process {pid}) already uses {}. Stop it first, or delete {} if no host runs.",
                data.display(),
                file.display()
            ));
        }
        fs::write(&file, std::process::id().to_string()).map_err(|e| e.to_string())?;
        set_private(&file);
        Ok(Self { file })
    }
}

impl Drop for FolderLock {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.file);
    }
}

/// Only the host's user reads it (a disk without Unix modes keeps what it has).
pub fn set_private(path: &Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
    }
    #[cfg(not(unix))]
    let _ = path;
}

/// A folder only the host's user opens.
pub fn make_private_dir(path: &Path) -> std::io::Result<()> {
    fs::create_dir_all(path)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o700));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_host_per_folder() {
        let dir = tempfile::tempdir().unwrap();
        let held = FolderLock::hold(dir.path()).unwrap();
        assert_eq!(folder_in_use(dir.path()), Some(std::process::id()));
        assert!(FolderLock::hold(dir.path()).unwrap_err().contains("already uses"));
        drop(held);
        assert_eq!(folder_in_use(dir.path()), None);
        fs::write(dir.path().join(LOCK), "999999999").unwrap();
        assert!(FolderLock::hold(dir.path()).is_ok(), "a dead host's lock is taken over");
    }
}
