//! Icon packs for diagrams (`media/icons.ts`): the bundled open packs, read on first use from the same `@iconify-json`
//! files the earlier engine reads, and team packs an older Lanka made (small PNGs in `icon_pack` and `team_icon`).
//! The browser asks only for the icons a diagram uses.

use super::icon_search::{IconIndex, index_pack, search_icons};
use rusqlite::Connection;
use serde_json::{Map, Value, json};
use std::path::PathBuf;
use std::sync::{Arc, OnceLock};

/// Core's `BUNDLED_ICON_PACKS`: prefix, title, licence, about.
pub const BUNDLED: [(&str, &str, &str, &str); 3] = [
    (
        "logos",
        "Logos",
        "CC0-1.0",
        "Products and companies, including AWS, Azure and Google Cloud services",
    ),
    (
        "mdi",
        "Material Design Icons",
        "Apache-2.0",
        "General symbols: servers, databases, people, devices",
    ),
    ("carbon", "Carbon", "Apache-2.0", "Cloud, data and infrastructure symbols"),
];

/// Core's `ICON_PREFIX`: `^[a-z0-9]+(?:-[a-z0-9]+)*$`.
pub fn is_prefix(s: &str) -> bool {
    !s.is_empty()
        && s.split('-')
            .all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit()))
}

/// Core's `ICON_LOCAL`: `^[a-z0-9]+(?:[-_][a-z0-9]+)*$`.
pub fn is_local(s: &str) -> bool {
    !s.is_empty()
        && s.split(['-', '_'])
            .all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit()))
}

/// A bundled pack's `icons.json`: its icons as they are (objects in the file's order), aliases and default size.
pub struct Pack {
    icons: Map<String, Value>,
    aliases: Vec<(String, String)>,
    width: Option<Value>,
    height: Option<Value>,
}

/// Where the packs are (`<prefix>/icons.json` in it): `LANKA_ICON_PACKS` (the desktop app's resources), beside the engine
/// (`node_modules/@iconify-json`), else this checkout's.
fn packs_dir() -> Option<PathBuf> {
    let mut places = vec![];
    if let Some(p) = std::env::var_os("LANKA_ICON_PACKS").filter(|p| !p.is_empty()) {
        places.push(PathBuf::from(p));
    }
    if let Ok(exe) = std::env::current_exe() {
        places.extend(exe.ancestors().skip(1).take(3).map(|d| d.join("node_modules/@iconify-json")));
    }
    let root = crate::config::repo_root();
    places.push(root.join("node_modules/@iconify-json"));
    places.into_iter().find(|p| p.is_dir())
}

fn read_pack(prefix: &str) -> Result<Pack, String> {
    let file = packs_dir().ok_or("No icon packs found")?.join(prefix).join("icons.json");
    let text = std::fs::read_to_string(&file).map_err(|e| format!("{}: {e}", file.display()))?;
    let mut set: Map<String, Value> = serde_json::from_str(&text).map_err(|e| e.to_string())?;
    let icons = match set.remove("icons") {
        Some(Value::Object(m)) => m,
        _ => Map::new(),
    };
    let aliases = match set.remove("aliases") {
        Some(Value::Object(m)) => m
            .into_iter()
            .filter_map(|(k, v)| v.get("parent").and_then(Value::as_str).map(|p| (k, p.to_string())))
            .collect(),
        _ => vec![],
    };
    let truthy = |v: Option<Value>| v.filter(|v| v.as_f64().is_some_and(|n| n != 0.0));
    Ok(Pack {
        icons,
        aliases,
        width: truthy(set.remove("width")),
        height: truthy(set.remove("height")),
    })
}

/// A bundled pack's categories (`metadata.json`, when it has one).
fn read_categories(prefix: &str) -> Vec<(String, Vec<String>)> {
    let Some(file) = packs_dir().map(|d| d.join(prefix).join("metadata.json")) else {
        return vec![];
    };
    let Ok(meta) = std::fs::read_to_string(file).map(|t| serde_json::from_str::<Value>(&t).unwrap_or(Value::Null)) else {
        return vec![];
    };
    meta.get("categories")
        .and_then(Value::as_object)
        .map(|c| {
            c.iter()
                .map(|(k, v)| {
                    (
                        k.clone(),
                        v.as_array().into_iter().flatten().filter_map(Value::as_str).map(str::to_string).collect(),
                    )
                })
                .collect()
        })
        .unwrap_or_default()
}

type Loaded<T> = OnceLock<Result<Arc<T>, String>>;

/// The bundled packs and their search indexes, read once.
#[derive(Default)]
pub struct Icons {
    packs: [Loaded<Pack>; 3],
    indexes: [Loaded<IconIndex>; 3],
}

fn bundled_at(prefix: &str) -> Option<usize> {
    BUNDLED.iter().position(|b| b.0 == prefix)
}

impl Icons {
    fn pack(&self, at: usize) -> Result<Arc<Pack>, String> {
        self.packs[at].get_or_init(|| read_pack(BUNDLED[at].0).map(Arc::new)).clone()
    }

    fn index(&self, at: usize) -> Result<Arc<IconIndex>, String> {
        self.indexes[at]
            .get_or_init(|| {
                let set = self.pack(at)?;
                let (prefix, title, ..) = BUNDLED[at];
                let names: Vec<String> = set.icons.keys().cloned().collect();
                Ok(Arc::new(index_pack(prefix, title, false, &names, &set.aliases, &read_categories(prefix))))
            })
            .clone()
    }

    /// The packs `find_icons` lists: team packs (by title), then the bundled ones.
    pub fn packs(&self, db: &Connection) -> Result<Vec<Value>, String> {
        let mut out = team_packs(db)?
            .into_iter()
            .map(|(prefix, title, total)| json!({ "prefix": prefix, "title": title, "total": total, "team": true }))
            .collect::<Vec<_>>();
        for (at, (prefix, title, licence, about)) in BUNDLED.iter().enumerate() {
            let total = self.pack(at)?.icons.len();
            out.push(json!({ "prefix": prefix, "title": title, "licence": licence, "about": about, "total": total, "team": false }));
        }
        Ok(out)
    }

    /// Just the named icons of a pack (unknown names left out); None for a pack that doesn't exist.
    pub fn subset(&self, db: &Connection, prefix: &str, names: &[&str]) -> Result<Option<Value>, String> {
        let mut wanted: Vec<&str> = vec![];
        for n in names {
            if !wanted.contains(n) {
                wanted.push(n);
            }
        }
        let wanted: Vec<&str> = wanted.into_iter().filter(|n| is_local(n)).take(200).collect();
        let mut icons = Map::new();
        if let Some(at) = bundled_at(prefix) {
            let set = self.pack(at)?;
            for n in wanted {
                let own = set
                    .icons
                    .get(n)
                    .or_else(|| set.aliases.iter().find(|(a, _)| a == n).and_then(|(_, p)| set.icons.get(p)));
                if let Some(own) = own {
                    icons.insert(n.into(), own.clone());
                }
            }
            let mut out = Map::new();
            out.insert("prefix".into(), json!(prefix));
            out.insert("icons".into(), Value::Object(icons));
            if let Some(w) = &set.width {
                out.insert("width".into(), w.clone());
            }
            if let Some(h) = &set.height {
                out.insert("height".into(), h.clone());
            }
            return Ok(Some(Value::Object(out)));
        }
        let known: bool = has_team_packs(db)
            && db
                .query_row("SELECT COUNT(*) FROM icon_pack WHERE prefix = ?", [prefix], |r| r.get::<_, i64>(0))
                .map_err(|e| e.to_string())?
                > 0;
        if !known {
            return Ok(None);
        }
        let mut get = db
            .prepare("SELECT body, width, height FROM team_icon WHERE prefix = ? AND name = ?")
            .map_err(|e| e.to_string())?;
        for n in wanted {
            let row = get.query_row([prefix, n], |r| {
                Ok(json!({ "body": r.get::<_, String>(0)?, "width": r.get::<_, i64>(1)?, "height": r.get::<_, i64>(2)? }))
            });
            if let Ok(v) = row {
                icons.insert(n.into(), v);
            }
        }
        Ok(Some(json!({ "prefix": prefix, "icons": icons })))
    }

    /// Icons for plain words; team packs first, then the bundled ones; `prefix` keeps one pack's.
    pub fn search(&self, db: &Connection, q: &str, limit: usize, prefix: Option<&str>) -> Result<Vec<Value>, String> {
        let mut owned: Vec<Arc<IconIndex>> = vec![];
        for (p, title, _) in team_packs(db)? {
            if prefix.is_some_and(|x| x != p) {
                continue;
            }
            let mut names = db
                .prepare("SELECT name FROM team_icon WHERE prefix = ? ORDER BY name")
                .map_err(|e| e.to_string())?;
            let names: Vec<String> = names.query_map([&p], |r| r.get(0)).map_err(|e| e.to_string())?.filter_map(Result::ok).collect();
            owned.push(Arc::new(index_pack(&p, &title, true, &names, &[], &[])));
        }
        for (at, b) in BUNDLED.iter().enumerate() {
            // `packs()` reads every bundled pack first, as the earlier engine does
            self.pack(at)?;
            if prefix.is_none_or(|x| x == b.0) {
                owned.push(self.index(at)?);
            }
        }
        let refs: Vec<&IconIndex> = owned.iter().map(Arc::as_ref).collect();
        Ok(search_icons(&refs, q, limit))
    }
}

/// Whether this journal has the cut team packs' tables (older ones do; a fresh one doesn't).
fn has_team_packs(db: &Connection) -> bool {
    db.query_row("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'team_icon'", [], |_| Ok(()))
        .is_ok()
}

/// Team packs by title, with how many icons each holds.
fn team_packs(db: &Connection) -> Result<Vec<(String, String, i64)>, String> {
    if !has_team_packs(db) {
        return Ok(vec![]);
    }
    let mut st = db
        .prepare("SELECT p.prefix, p.title, (SELECT COUNT(*) FROM team_icon t WHERE t.prefix = p.prefix) FROM icon_pack p ORDER BY p.title")
        .map_err(|e| e.to_string())?;
    let rows = st
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .map_err(|e| e.to_string())?
        .filter_map(Result::ok)
        .collect();
    Ok(rows)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prefixes_and_names_as_core_has_them() {
        for (s, p, l) in [
            ("mdi", true, true),
            ("a-b", true, true),
            ("a_b", false, true),
            ("a--b", false, false),
            ("-a", false, false),
            ("A", false, false),
            ("", false, false),
            ("a-", false, false),
        ] {
            assert_eq!((is_prefix(s), is_local(s)), (p, l), "{s}");
        }
    }

    #[test]
    fn the_bundled_packs_are_read_from_iconify_json() {
        let icons = Icons::default();
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE icon_pack (prefix TEXT PRIMARY KEY, title TEXT, created_by TEXT, created_at TEXT); CREATE TABLE team_icon (prefix TEXT, name TEXT, body TEXT, width INTEGER, height INTEGER, at TEXT);")
            .unwrap();
        let packs = icons.packs(&db).unwrap();
        assert_eq!(
            packs.iter().map(|p| p["prefix"].as_str().unwrap()).collect::<Vec<_>>(),
            ["logos", "mdi", "carbon"]
        );
        assert!(packs[1]["total"].as_u64().unwrap() > 1000);
        let set = icons.subset(&db, "logos", &["aws-lambda", "no-such-icon"]).unwrap().unwrap();
        assert_eq!(set["icons"].as_object().unwrap().keys().collect::<Vec<_>>(), ["aws-lambda"]);
        assert_eq!(icons.search(&db, "aws lambda", 3, None).unwrap()[0]["name"], "logos:aws-lambda");
        assert_eq!(icons.subset(&db, "nope", &["x"]).unwrap(), None);
    }

    #[test]
    fn a_journal_without_team_pack_tables_has_the_bundled_packs() {
        let icons = Icons::default();
        let db = Connection::open_in_memory().unwrap();
        assert_eq!(icons.packs(&db).unwrap().len(), BUNDLED.len());
        assert_eq!(icons.search(&db, "aws lambda", 3, None).unwrap()[0]["name"], "logos:aws-lambda");
        assert_eq!(icons.subset(&db, "nope", &["x"]).unwrap(), None);
    }
}
