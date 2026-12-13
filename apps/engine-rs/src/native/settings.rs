//! This engine's own settings (`base/settings.ts`): stored as JSON in `app_setting` `hosting_settings`; an env var fixes a value.

use crate::config::EngineConfig;
use rusqlite::Connection;
use serde_json::{Map, Value, json};

const KEY: &str = "hosting_settings";
pub const KEYS: [&str; 5] = ["maxUploadMb", "watchPoll", "backupHour", "backupKeep", "snapshotHours"];
pub const DEFAULT_UPLOAD_MB: u64 = 100;
pub const SNAPSHOT_HOURS: [u64; 8] = [0, 1, 2, 3, 4, 6, 8, 12];

fn stored(db: &Connection) -> Map<String, Value> {
    super::db::get_setting(db, KEY)
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default()
}

fn fixed(config: &EngineConfig, key: &str) -> Option<Value> {
    match key {
        "maxUploadMb" => config.max_upload_mb.map(Value::from),
        "watchPoll" => config.watch_poll.map(Value::from),
        "backupHour" => config.backup_hour.map(Value::from),
        "backupKeep" => config.backup_keep.map(Value::from),
        "snapshotHours" => config.snapshot_hours.map(Value::from),
        _ => None,
    }
}

pub fn locked(config: &EngineConfig) -> Vec<&'static str> {
    KEYS.iter().copied().filter(|k| fixed(config, k).is_some()).collect()
}

/// The effective values: the environment's, else the stored ones, else the defaults.
pub fn get(db: &Connection, config: &EngineConfig) -> Map<String, Value> {
    let s = stored(db);
    let defaults = [json!(DEFAULT_UPLOAD_MB), json!(false), json!(3), json!(14), json!(4)];
    let mut out = Map::new();
    out.insert("publicUrl".into(), json!(config.public_url.clone().unwrap_or_default()));
    for (k, d) in KEYS.iter().zip(defaults) {
        out.insert((*k).into(), fixed(config, k).or_else(|| s.get(*k).cloned()).unwrap_or(d));
    }
    out
}

/// `GET /api/settings`.
pub fn view(db: &Connection, config: &EngineConfig) -> Value {
    let mut v = get(db, config);
    v.remove("publicUrl");
    v.insert("locked".into(), json!(locked(config)));
    Value::Object(v)
}

/// A patch of keys; one an env var fixes is refused (409). What an older Lanka saved keeps its other keys until then.
pub fn update(db: &Connection, config: &EngineConfig, patch: &Map<String, Value>) -> Result<(), (u16, String)> {
    let blocked: Vec<&str> = locked(config).into_iter().filter(|k| patch.get(*k).is_some_and(|v| !v.is_null())).collect();
    if !blocked.is_empty() {
        return Err((409, format!("Set by an environment variable: {}", blocked.join(", "))));
    }
    let s = stored(db);
    let mut next = Map::new();
    for k in KEYS {
        if let Some(v) = patch.get(k).filter(|v| !v.is_null()).or_else(|| s.get(k)) {
            next.insert(k.into(), v.clone());
        }
    }
    super::db::set_setting(db, KEY, &Value::Object(next).to_string()).map_err(|e| (500, e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stored_values_over_defaults_and_the_environment_over_both() {
        let d = tempfile::tempdir().unwrap();
        let db = super::super::db::open_db(&d.path().join("journal.sqlite")).unwrap();
        let mut config = crate::config::engine_config(&crate::config::Env::new());
        assert_eq!(
            view(&db, &config),
            json!({ "maxUploadMb": 100, "watchPoll": false, "backupHour": 3, "backupKeep": 14, "snapshotHours": 4, "locked": [] })
        );
        update(&db, &config, json!({ "backupHour": 5, "watchPoll": true }).as_object().unwrap()).unwrap();
        update(&db, &config, json!({ "backupKeep": 7 }).as_object().unwrap()).unwrap();
        assert_eq!(
            super::super::db::get_setting(&db, KEY).unwrap(),
            r#"{"watchPoll":true,"backupHour":5,"backupKeep":7}"#
        );
        config.max_upload_mb = Some(2);
        assert_eq!(view(&db, &config)["maxUploadMb"], 2);
        assert_eq!(view(&db, &config)["locked"], json!(["maxUploadMb"]));
        assert_eq!(
            update(&db, &config, json!({ "maxUploadMb": 5 }).as_object().unwrap()),
            Err((409, "Set by an environment variable: maxUploadMb".into()))
        );
    }
}
