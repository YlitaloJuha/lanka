//! The sign-in key (`base/secrets.ts` `loadKey`): `LANKA_AUTH_SECRET`, else `lanka.key` beside the database, made once; a key
//! an older journal kept moves to the file first (the one there before stays as `lanka.key.replaced-<time>`).

use base64::Engine;
use rusqlite::Connection;
use std::path::{Path, PathBuf};

pub fn key_file(db_file: &Path) -> PathBuf {
    db_file.with_file_name("lanka.key")
}

fn read_key(file: &Path) -> Option<String> {
    std::fs::read_to_string(file).ok().map(|k| k.trim().to_string()).filter(|k| !k.is_empty())
}

fn from_env(env: &crate::config::Env) -> Option<String> {
    ["LANKA_AUTH_SECRET", "BETTER_AUTH_SECRET"]
        .iter()
        .find_map(|k| env.get(*k).filter(|v| !v.is_empty()).cloned())
}

/// Writes the key (0600) through a synced file; a different key there moves aside, its name returned.
pub fn write_key(file: &Path, key: &str) -> std::io::Result<Option<PathBuf>> {
    let was = read_key(file);
    if was.as_deref() == Some(key) {
        return Ok(None);
    }
    let tmp = file.with_file_name(format!("lanka.key.{}.tmp", std::process::id()));
    {
        use std::io::Write;
        let mut opts = std::fs::OpenOptions::new();
        opts.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut f = opts.open(&tmp)?;
        f.write_all(format!("{key}\n").as_bytes())?;
        f.sync_all()?;
    }
    let aside = was.map(|_| file.with_file_name(format!("lanka.key.replaced-{}", super::db::iso_now().replace([':', '.'], "-"))));
    if let Some(a) = &aside {
        std::fs::rename(file, a)?;
    }
    std::fs::rename(&tmp, file)?;
    if let Some(dir) = file.parent().and_then(|d| std::fs::File::open(d).ok()) {
        let _ = dir.sync_all();
    }
    Ok(aside)
}

/// The key in use, and where a replaced one went.
pub fn load_key(db: &Connection, file: &Path, env: &crate::config::Env) -> std::io::Result<(String, Option<PathBuf>)> {
    let replaced = match super::db::get_setting(db, "auth_secret") {
        Some(old) => write_key(file, &old)?,
        None => None,
    };
    if let Some(k) = from_env(env).or_else(|| read_key(file)) {
        return Ok((k, replaced));
    }
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|e| std::io::Error::other(e.to_string()))?;
    write_key(file, &base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes))?;
    Ok((read_key(file).unwrap_or_default(), replaced))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_key_is_made_once_and_an_old_journals_moves_to_the_file() {
        let d = tempfile::tempdir().unwrap();
        let file = key_file(&d.path().join("journal.sqlite"));
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE app_setting (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
            .unwrap();
        let env = crate::config::Env::new();
        let (k, replaced) = load_key(&db, &file, &env).unwrap();
        assert_eq!((k.len(), replaced), (43, None));
        assert_eq!(load_key(&db, &file, &env).unwrap().0, k);
        db.execute("INSERT INTO app_setting VALUES ('auth_secret', 'old-key')", []).unwrap();
        let (k2, replaced) = load_key(&db, &file, &env).unwrap();
        assert_eq!(k2, "old-key");
        assert_eq!(std::fs::read_to_string(replaced.unwrap()).unwrap(), format!("{k}\n"));
        let env: crate::config::Env = [("LANKA_AUTH_SECRET".to_string(), "from-env".to_string())].into();
        db.execute("DELETE FROM app_setting", []).unwrap();
        assert_eq!(load_key(&db, &file, &env).unwrap().0, "from-env");
    }
}
