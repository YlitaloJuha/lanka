//! The engine's one person (`access/person.ts`): `person.json` in the data folder; the first start after accounts went takes
//! the old account's id and name; a fresh one gets a new id and no name (the first start asks).

use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

const SOLO_EMAIL: &str = "me@this-computer.lanka";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PersonInfo {
    pub id: String,
    pub name: String,
    pub email: String,
}

pub fn person_file(data: &Path) -> PathBuf {
    data.join("person.json")
}

fn read(file: &Path) -> Option<PersonInfo> {
    let v: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(file).ok()?).ok()?;
    let id = v["id"].as_str().filter(|s| !s.is_empty())?.to_string();
    let name = v["name"].as_str()?.to_string();
    Some(PersonInfo {
        id,
        name,
        email: v["email"].as_str().unwrap_or("").to_string(),
    })
}

/// The old solo account, else the oldest admin, else the oldest account.
fn legacy_account(db: &Connection) -> Option<PersonInfo> {
    db.query_row("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'user'", [], |_| Ok(()))
        .ok()?;
    db.query_row(
        r#"SELECT id, name, email FROM "user" ORDER BY email = ?1 DESC, role = 'admin' DESC, createdAt, id LIMIT 1"#,
        [SOLO_EMAIL],
        |r| {
            let email: String = r.get(2)?;
            Ok(PersonInfo {
                id: r.get(0)?,
                name: r.get(1)?,
                email: if email == SOLO_EMAIL { String::new() } else { email },
            })
        },
    )
    .ok()
}

pub struct Person {
    file: PathBuf,
    pub info: PersonInfo,
}

impl Person {
    pub fn open(data: &Path, db: &Connection) -> std::io::Result<Person> {
        let file = person_file(data);
        let kept = read(&file);
        let info = kept.clone().or_else(|| legacy_account(db)).unwrap_or_else(|| PersonInfo {
            id: uuid::Uuid::new_v4().to_string(),
            name: String::new(),
            email: String::new(),
        });
        let p = Person { file, info };
        if kept.is_none() {
            p.save()?;
        }
        Ok(p)
    }

    pub fn unnamed(&self) -> bool {
        self.info.name.trim().is_empty()
    }

    pub fn rename(&mut self, name: &str) -> std::io::Result<()> {
        self.info.name = name.trim().to_string();
        self.save()
    }

    fn save(&self) -> std::io::Result<()> {
        let tmp = self.file.with_file_name("person.json.tmp");
        std::fs::write(&tmp, format!("{}\n", serde_json::to_string(&self.info).expect("json")))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600))?;
        }
        std::fs::rename(&tmp, &self.file)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_fresh_start_makes_an_unnamed_person_that_keeps_its_id() {
        let d = tempfile::tempdir().unwrap();
        let db = Connection::open_in_memory().unwrap();
        let mut p = Person::open(d.path(), &db).unwrap();
        assert!(p.unnamed());
        let id = p.info.id.clone();
        p.rename("  Ann ").unwrap();
        let again = Person::open(d.path(), &db).unwrap();
        assert_eq!(
            again.info,
            PersonInfo {
                id,
                name: "Ann".into(),
                email: String::new()
            }
        );
        assert_eq!(
            std::fs::read_to_string(person_file(d.path())).unwrap(),
            format!("{}\n", serde_json::to_string(&again.info).unwrap())
        );
    }

    #[test]
    fn the_first_start_after_accounts_takes_the_solo_account() {
        let d = tempfile::tempdir().unwrap();
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            r#"CREATE TABLE "user" (id TEXT, name TEXT, email TEXT, role TEXT, createdAt TEXT);
               INSERT INTO "user" VALUES ('a', 'Admin', 'a@x', 'admin', '1'), ('s', 'Solo', 'me@this-computer.lanka', 'user', '2');"#,
        )
        .unwrap();
        let p = Person::open(d.path(), &db).unwrap();
        assert_eq!(
            p.info,
            PersonInfo {
                id: "s".into(),
                name: "Solo".into(),
                email: String::new()
            }
        );
    }
}
