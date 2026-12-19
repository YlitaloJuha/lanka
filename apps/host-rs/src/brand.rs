//! Public host identity and member-only workspace logos.
use crate::Host;
use crate::access::{AccessError, Result};
use base64::{Engine, engine::general_purpose::STANDARD};
use rusqlite::{OptionalExtension, params};
use serde::Serialize;
use serde_json::{Map, Value, json};
use std::io::Cursor;

#[derive(Serialize)]
pub(crate) struct Profile {
    pub title: String,
    pub logo: String,
    pub requests: bool,
}

pub(crate) fn profile(h: &Host) -> Result<Profile> {
    Ok(h.db
        .lock()
        .query_row("SELECT title, logo, requests FROM host_profile WHERE id=1", [], |row| {
            Ok(Profile {
                title: row.get(0)?,
                logo: row.get(1)?,
                requests: row.get(2)?,
            })
        })
        .optional()?
        .unwrap_or_else(|| Profile {
            title: "Lanka".into(),
            logo: String::new(),
            requests: true,
        }))
}

const PNG: &str = "data:image/png;base64,";

/// Accept static square PNGs from the dashboard. Decode and re-encode only pixels.
fn logo(value: &str) -> Option<String> {
    if value.is_empty() {
        return Some(String::new());
    }
    if value.len() > 102_400 {
        return None;
    }
    let bytes = STANDARD.decode(value.strip_prefix(PNG)?).ok()?;
    let mut decoder = png::Decoder::new(Cursor::new(bytes));
    decoder.set_limits(png::Limits { bytes: 1_048_576 });
    decoder.set_ignore_text_chunk(true);
    decoder.set_ignore_iccp_chunk(true);
    decoder.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut reader = decoder.read_info().ok()?;
    if reader.info().size() != (128, 128) || reader.info().animation_control.is_some() {
        return None;
    }
    let mut pixels = vec![0; reader.output_buffer_size()?];
    let frame = reader.next_frame(&mut pixels).ok()?;
    let mut buf = vec![];
    let mut writer = png::Encoder::new(&mut buf, 128, 128);
    writer.set_color(frame.color_type);
    writer.set_depth(frame.bit_depth);
    writer.write_header().ok()?.write_image_data(&pixels[..frame.buffer_size()]).ok()?;
    Some(format!("{PNG}{}", STANDARD.encode(buf)))
}

fn team_logo(h: &Host, team: &str) -> Result<String> {
    Ok(h.db
        .lock()
        .query_row("SELECT logo FROM workspace_brand WHERE team_id=?", [team], |r| r.get(0))
        .optional()?
        .unwrap_or_default())
}

pub(crate) fn with_logos(h: &Host, mut list: Value) -> Result<Value> {
    let site = profile(h)?;
    if let Some(teams) = list["teams"].as_array_mut() {
        for team in teams {
            if let Some(id) = team["id"].as_str() {
                let custom = team_logo(h, id)?;
                let logo = if custom.is_empty() { &site.logo } else { &custom };
                if !logo.is_empty() {
                    team["logo"] = json!(logo);
                }
            }
        }
    }
    Ok(list)
}

pub(crate) fn admin(h: &Host, op: &str, a: &Map<String, Value>) -> Result<Value> {
    let updated = || {
        a.get("logo")
            .and_then(Value::as_str)
            .and_then(logo)
            .ok_or_else(|| AccessError::new("Use a 128 × 128 PNG logo or remove the image"))
    };
    match op {
        "host.profile" => Ok(json!(profile(h)?)),
        "host.setProfile" => {
            let title = a
                .get("title")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty() && s.encode_utf16().count() <= 80 && !s.chars().any(char::is_control))
                .ok_or_else(|| AccessError::new("Choose a server name of 1 to 80 characters"))?;
            let requests = a
                .get("requests")
                .and_then(Value::as_bool)
                .ok_or_else(|| AccessError::new("Choose an access policy"))?;
            let image = updated()?;
            h.db.lock().execute(
                "INSERT OR REPLACE INTO host_profile (id,title,logo,requests) VALUES (1,?,?,?)",
                params![title, image, requests],
            )?;
            Ok(json!(profile(h)?))
        }
        "teams.brand" | "teams.setBrand" => {
            let id = a.get("team").and_then(Value::as_str).unwrap_or("");
            if h.access.team(id)?.is_none() {
                return Err(AccessError::new("Choose an existing team"));
            }
            if op == "teams.setBrand" {
                let logo = updated()?;
                h.db.lock()
                    .execute("INSERT OR REPLACE INTO workspace_brand(team_id,logo) VALUES (?,?)", params![id, logo])?;
            }
            Ok(json!({"logo":team_logo(h,id)?}))
        }
        _ => Err(AccessError::new("Unknown branding request")),
    }
}

#[test]
fn accepts_static_tiles_and_rejects_bad_dimensions() {
    let tile = |n: u32| {
        let mut bytes = Vec::new();
        png::Encoder::new(&mut bytes, n, n)
            .write_header()
            .unwrap()
            .write_image_data(&vec![128; (n * n) as usize])
            .unwrap();
        format!("{PNG}{}", STANDARD.encode(bytes))
    };
    assert!(logo(&tile(128)).is_some());
    assert!(logo(&tile(129)).is_none());
    assert!(logo("data:image/png;base64,abcD").is_none());
}
