//! The last state of each doc the engine serves (`canvases/ydocs.ts` `YdocStore`): `ydocs/<kind>.<id>.bin`, written whole as
//! `LYD1\n{header}\n` and a Yjs v1 update; a damaged one goes aside to `.bad/`.

use std::path::{Path, PathBuf};

const MAGIC: &[u8] = b"LYD1\n";

pub struct YdocStore {
    dir: PathBuf,
    aside: std::sync::atomic::AtomicU64,
}

/// `me`, or `canvas:` / `project:` / `me:` and a safe id.
pub fn kept_name(name: &str) -> bool {
    if name == "me" {
        return true;
    }
    name.split_once(':')
        .is_some_and(|(k, id)| ["canvas", "project", "me"].contains(&k) && super::text::is_safe_id(id))
}

impl YdocStore {
    pub fn new(dir: &Path) -> YdocStore {
        YdocStore {
            dir: dir.to_path_buf(),
            aside: Default::default(),
        }
    }

    fn file(&self, name: &str) -> PathBuf {
        assert!(kept_name(name), "Not a doc Lanka keeps: {name}");
        self.dir.join(format!("{}.bin", name.replacen(':', ".", 1)))
    }

    /// The saved state and its header, or None (none saved, or not in the format).
    pub fn get(&self, name: &str) -> Option<(serde_json::Value, Vec<u8>)> {
        let bytes = std::fs::read(self.file(name)).ok()?;
        let rest = bytes.strip_prefix(MAGIC)?;
        let end = rest.iter().position(|b| *b == b'\n')?;
        let header: serde_json::Value = serde_json::from_slice(&rest[..end]).ok()?;
        Some((header, rest[end + 1..].to_vec()))
    }

    /// Writes a state whole (0600, synced, renamed into place).
    pub fn put(&self, name: &str, state: &[u8], fingerprint: Option<&str>) -> std::io::Result<()> {
        use std::io::Write;
        std::fs::create_dir_all(&self.dir)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&self.dir, std::fs::Permissions::from_mode(0o700));
        }
        let file = self.file(name);
        let tmp = file.with_file_name(format!("{}.{}.tmp", file.file_name().expect("a name").to_string_lossy(), uuid::Uuid::new_v4()));
        let header = match fingerprint {
            Some(f) => serde_json::json!({ "fingerprint": f }),
            None => serde_json::json!({}),
        };
        let mut opts = std::fs::OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut f = opts.open(&tmp)?;
        let result = (|| {
            f.write_all(MAGIC)?;
            f.write_all(header.to_string().as_bytes())?;
            f.write_all(b"\n")?;
            f.write_all(state)?;
            f.sync_all()?;
            drop(f);
            std::fs::rename(&tmp, &file)
        })();
        if result.is_err() {
            let _ = std::fs::remove_file(tmp);
        }
        result
    }

    pub fn delete(&self, name: &str) {
        let _ = std::fs::remove_file(self.file(name));
    }

    /// The state and every copy of it set aside.
    pub fn forget(&self, name: &str) {
        self.delete(name);
        let base = self.file(name).file_name().expect("a name").to_string_lossy().into_owned();
        for e in std::fs::read_dir(self.dir.join(".bad")).into_iter().flatten().flatten() {
            if e.file_name().to_string_lossy().starts_with(&format!("{base}.")) {
                let _ = std::fs::remove_file(e.path());
            }
        }
    }

    /// A state set aside earlier (the old `canvas_state_bad`), raw.
    pub fn put_aside(&self, name: &str, state: &[u8]) -> std::io::Result<()> {
        let bad = self.dir.join(".bad");
        super::data::private_dir(&bad)?;
        // A failed migration can be retried before the source table is dropped.
        use sha2::{Digest, Sha256};
        let digest = Sha256::digest(state);
        let file = bad.join(format!("{}.legacy-{digest:x}", self.file(name).file_name().expect("a name").to_string_lossy()));
        if std::fs::read(&file).is_ok_and(|bytes| bytes == state) {
            return Ok(());
        }
        let tmp = bad.join(format!("{}.tmp", uuid::Uuid::new_v4()));
        let mut opts = std::fs::OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        use std::io::Write;
        let mut out = opts.open(&tmp)?;
        let result = (|| {
            out.write_all(state)?;
            out.sync_all()?;
            drop(out);
            if std::fs::read(&tmp)? != state {
                return Err(std::io::Error::other("Quarantine verification failed"));
            }
            std::fs::rename(&tmp, &file)
        })();
        if result.is_err() {
            let _ = std::fs::remove_file(tmp);
        }
        result
    }

    /// A damaged state goes to `.bad/<file>.<time>-<n>`.
    pub fn set_aside(&self, name: &str) {
        let file = self.file(name);
        if !file.exists() {
            return;
        }
        let bad = self.dir.join(".bad");
        let _ = std::fs::create_dir_all(&bad);
        let n = self.aside.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
        let stamp = super::db::iso_now().replace([':', '.'], "-");
        let _ = std::fs::rename(&file, bad.join(format!("{}.{stamp}-{n}", file.file_name().expect("a name").to_string_lossy())));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn states_are_kept_as_the_typescript_engine_keeps_them() {
        let d = tempfile::tempdir().unwrap();
        let s = YdocStore::new(d.path());
        assert!(s.get("project:P").is_none());
        s.put("project:P", &[1, 2, 10, 3], None).unwrap();
        assert_eq!(std::fs::read(d.path().join("project.P.bin")).unwrap(), b"LYD1\n{}\n\x01\x02\x0a\x03");
        assert_eq!(s.get("project:P"), Some((serde_json::json!({}), vec![1, 2, 10, 3])));
        s.put("canvas:C", &[], Some("ab")).unwrap();
        assert_eq!(s.get("canvas:C").unwrap().0["fingerprint"], "ab");
        s.set_aside("project:P");
        assert!(s.get("project:P").is_none());
        assert_eq!(std::fs::read_dir(d.path().join(".bad")).unwrap().count(), 1);
        assert!(kept_name("me") && kept_name("me:abc") && !kept_name("project:a b") && !kept_name("x:y"));
    }
}
