//! The data folder beside the journal, as the earlier engine keeps it: the running marker (`host/snapshot.ts`
//! `holdLease`, `leaseHolder`), the data epoch shared with the library (`checkEpoch`), the library's root with its guides
//! (`Library.init`), the private comment-files folder, and the disks' free space (`base/problems.ts` `diskOf`).

use rusqlite::Connection;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

const LEASE: &str = ".lanka-running";
const LEASE_MS: u64 = 10_000;

pub const GUIDES: [(&str, &str); 3] = [
    ("README.md", include_str!("../../assets/library/README.md")),
    ("AGENTS.md", include_str!("../../assets/library/AGENTS.md")),
    ("canvas.schema.json", include_str!("../../assets/library/canvas.schema.json")),
];

/// Writes through a temporary file and a rename.
pub fn atomic_write(file: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let tmp = file.with_file_name(format!(
        "{}.{}.tmp",
        file.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
        std::process::id()
    ));
    std::fs::write(&tmp, bytes)?;
    std::fs::rename(&tmp, file)
}

// --- The running marker ---

pub fn lease_path(data: &Path) -> PathBuf {
    data.join(LEASE)
}

/// Did an engine touch the marker lately?
fn lease_held(data: &Path) -> bool {
    std::fs::metadata(lease_path(data))
        .and_then(|m| m.modified())
        .is_ok_and(|t| SystemTime::now().duration_since(t).unwrap_or_default() < Duration::from_millis(3 * LEASE_MS))
}

fn alive(pid: i32) -> bool {
    #[cfg(unix)]
    {
        let r = unsafe { libc::kill(pid, 0) };
        r == 0 || std::io::Error::last_os_error().raw_os_error() == Some(libc::EPERM)
    }
    #[cfg(not(unix))]
    {
        let _ = pid;
        true
    }
}

/// Another live process holding the marker: its pid. One left by a process that's gone holds nothing.
pub fn lease_holder(data: &Path) -> Option<i32> {
    if !lease_held(data) {
        return None;
    }
    let pid: i32 = std::fs::read_to_string(lease_path(data)).ok()?.trim().parse().ok()?;
    (pid > 0 && pid as u32 != std::process::id() && alive(pid)).then_some(pid)
}

/// Keeps the marker fresh while the engine runs; dropping the handle stops it, and `release` removes the marker.
pub struct Lease {
    file: PathBuf,
    task: tokio::task::JoinHandle<()>,
}

impl Lease {
    pub fn hold(data: &Path) -> Lease {
        let file = lease_path(data);
        let beat = file.clone();
        let task = tokio::spawn(async move {
            loop {
                let _ = tokio::fs::write(&beat, format!("{}\n", std::process::id())).await;
                tokio::time::sleep(Duration::from_millis(LEASE_MS)).await;
            }
        });
        Lease { file, task }
    }

    pub fn release(self) {
        self.task.abort();
        let _ = std::fs::remove_file(&self.file);
    }
}

// --- The data epoch ---

fn epoch_file(library: &Path) -> PathBuf {
    library.join(".lanka").join("epoch")
}

/// A new shared epoch (after each backup: a database or library put back on its own then no longer matches).
pub fn rotate_epoch(db: &Connection, library: &Path) -> Result<(), String> {
    set_epoch(db, library, &uuid::Uuid::new_v4().to_string())
}

fn set_epoch(db: &Connection, library: &Path, epoch: &str) -> Result<(), String> {
    super::db::set_setting(db, "data_epoch", epoch).map_err(|e| e.to_string())?;
    let file = epoch_file(library);
    std::fs::create_dir_all(file.parent().expect("a folder")).map_err(|e| e.to_string())?;
    atomic_write(&file, format!("{epoch}\n").as_bytes()).map_err(|e| e.to_string())
}

/// A database and library from different points in time count as a restore: the canvases' saved states go, a new epoch
/// starts. True when it bumped.
pub fn check_epoch(db: &Connection, library: &Path, data: &Path) -> Result<bool, String> {
    let a = super::db::get_setting(db, "data_epoch");
    let b = std::fs::read_to_string(epoch_file(library))
        .ok()
        .map(|t| t.trim().to_string())
        .filter(|t| !t.is_empty());
    if a.is_none() && b.is_none() {
        set_epoch(db, library, &uuid::Uuid::new_v4().to_string())?;
        return Ok(false);
    }
    if a == b {
        return Ok(false);
    }
    let ydocs = data.join("ydocs");
    for e in std::fs::read_dir(&ydocs).into_iter().flatten().flatten() {
        let n = e.file_name().to_string_lossy().into_owned();
        if n.starts_with("canvas.") && (n.ends_with(".bin") || n.ends_with(".tmp")) {
            let _ = std::fs::remove_file(e.path());
        }
    }
    set_epoch(db, library, &uuid::Uuid::new_v4().to_string())?;
    Ok(true)
}

// --- The library's root ---

/// The folder and its guides, rewritten only when they changed.
pub fn init_library(root: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(root)?;
    for (name, text) in GUIDES {
        let file = root.join(name);
        if std::fs::read_to_string(&file).ok().as_deref() != Some(text) {
            atomic_write(&file, text.as_bytes())?;
        }
    }
    Ok(())
}

/// A folder only the app's user opens (`keepPrivate`).
pub fn private_dir(dir: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700));
    }
    Ok(())
}

// --- Disks ---

/// Free and total bytes on the disk holding `dir`.
pub fn disk_of(dir: &Path) -> Option<(u64, u64)> {
    #[cfg(unix)]
    {
        use std::os::unix::ffi::OsStrExt;
        let c = std::ffi::CString::new(dir.as_os_str().as_bytes()).ok()?;
        let mut s: libc::statvfs = unsafe { std::mem::zeroed() };
        if unsafe { libc::statvfs(c.as_ptr(), &mut s) } != 0 {
            return None;
        }
        let unit = s.f_frsize as u64;
        Some((s.f_bavail as u64 * unit, s.f_blocks as u64 * unit))
    }
    #[cfg(not(unix))]
    {
        let _ = dir;
        None
    }
}

/// Low: under 10 % free, but never more than 10 GB counts as low, and under 1 GB always does.
pub fn is_low(free: u64, total: u64) -> bool {
    (free as f64) < (1e9f64).max((total as f64 * 0.1).min(1e10))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_marker_names_a_live_holder_and_not_a_gone_one_or_this_process() {
        let d = tempfile::tempdir().unwrap();
        assert_eq!(lease_holder(d.path()), None);
        std::fs::write(lease_path(d.path()), format!("{}\n", std::process::id())).unwrap();
        assert_eq!(lease_holder(d.path()), None, "this process");
        let mut child = std::process::Command::new("sleep").arg("5").spawn().unwrap();
        std::fs::write(lease_path(d.path()), format!("{}\n", child.id())).unwrap();
        assert_eq!(lease_holder(d.path()), Some(child.id() as i32));
        child.kill().unwrap();
        child.wait().unwrap();
        assert_eq!(lease_holder(d.path()), None, "gone");
    }

    #[tokio::test]
    async fn the_lease_beats_and_goes_on_release() {
        let d = tempfile::tempdir().unwrap();
        let lease = Lease::hold(d.path());
        tokio::time::sleep(Duration::from_millis(50)).await;
        assert_eq!(std::fs::read_to_string(lease_path(d.path())).unwrap(), format!("{}\n", std::process::id()));
        lease.release();
        assert!(!lease_path(d.path()).exists());
    }

    #[test]
    fn epochs_start_together_and_a_mismatch_drops_the_canvas_states() {
        let d = tempfile::tempdir().unwrap();
        let db = super::super::db::open_db(&d.path().join("journal.sqlite")).unwrap();
        let lib = d.path().join("library");
        assert!(!check_epoch(&db, &lib, d.path()).unwrap());
        let first = super::super::db::get_setting(&db, "data_epoch").unwrap();
        assert_eq!(std::fs::read_to_string(lib.join(".lanka/epoch")).unwrap(), format!("{first}\n"));
        assert!(!check_epoch(&db, &lib, d.path()).unwrap());
        std::fs::create_dir_all(d.path().join("ydocs")).unwrap();
        for f in ["canvas.a.bin", "project.p.bin", "me.m.bin"] {
            std::fs::write(d.path().join("ydocs").join(f), b"x").unwrap();
        }
        std::fs::write(lib.join(".lanka/epoch"), "other\n").unwrap();
        assert!(check_epoch(&db, &lib, d.path()).unwrap());
        assert!(!d.path().join("ydocs/canvas.a.bin").exists());
        assert!(d.path().join("ydocs/project.p.bin").exists());
        assert_ne!(super::super::db::get_setting(&db, "data_epoch").unwrap(), first);
    }

    #[test]
    fn the_library_gets_its_guides_once() {
        let d = tempfile::tempdir().unwrap();
        init_library(d.path()).unwrap();
        assert!(
            std::fs::read_to_string(d.path().join("README.md"))
                .unwrap()
                .starts_with("# Lanka canvas library")
        );
        let before = std::fs::metadata(d.path().join("AGENTS.md")).unwrap().modified().unwrap();
        init_library(d.path()).unwrap();
        assert_eq!(std::fs::metadata(d.path().join("AGENTS.md")).unwrap().modified().unwrap(), before);
    }

    #[test]
    fn low_disk_is_under_a_tenth_between_one_and_ten_gigabytes() {
        assert!(is_low(900_000_000, 2_000_000_000_000));
        assert!(!is_low(11_000_000_000, 2_000_000_000_000));
        assert!(is_low(4_000_000_000, 50_000_000_000));
        assert!(disk_of(Path::new("/")).is_some_and(|(f, t)| f <= t && t > 0));
    }
}
