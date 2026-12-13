//! The media section: icon packs for diagrams with their search, and pictures from other sites
//! through the engine. Canvas uploads and their thumbnails stay with the canvases (`canvas/files.rs`), AVIF decoded here.

pub mod avif;
pub mod icon_search;
pub mod icons;
pub mod images;

use crate::native::Engine;
use crate::native::body::{Fail, reply};
use crate::native::canvas::format::js_num;
use crate::native::indexes::form_pairs;
use axum::body::Body;
use axum::extract::{Path, RawQuery, State};
use axum::http::{HeaderValue, Response, header};
use serde_json::{Value, json};
use std::sync::{Arc, LazyLock};

type Shared = State<Arc<Engine>>;

/// The bundled packs, read once, and the picture proxy with its cache: the engine's, one per process.
static ICONS: LazyLock<icons::Icons> = LazyLock::new(icons::Icons::default);
static PICTURES: LazyLock<Arc<images::ImageProxy>> = LazyLock::new(|| Arc::new(images::ImageProxy::new(false)));

fn failed(m: String) -> Response<Body> {
    eprintln!("icons: {m}");
    Fail::new(500, "Internal Server Error").reply()
}

/// Fastify's query values: a repeated key is a list, read where the route reads it as `String(list)`.
fn query(raw: Option<&str>) -> Vec<(String, String)> {
    form_pairs(raw.unwrap_or(""))
}

fn joined(q: &[(String, String)], key: &str) -> Option<String> {
    let all: Vec<&str> = q.iter().filter(|(k, _)| k == key).map(|(_, v)| v.as_str()).collect();
    (!all.is_empty()).then(|| all.join(","))
}

/// `findIcons` for agents: icons whose names hold every word of `q`, and the packs there are.
pub fn find_icons(db: &rusqlite::Connection, q: &str, limit: usize) -> Result<(Vec<Value>, Vec<Value>), String> {
    let icons = ICONS.search(db, q, limit, None)?;
    let packs = ICONS
        .packs(db)?
        .into_iter()
        .map(|p| json!({ "prefix": p["prefix"], "title": p["title"], "total": p["total"] }))
        .collect();
    Ok((icons, packs))
}

/// `GET /api/icons/search?q=&prefix=&limit=`.
pub async fn search(State(e): Shared, RawQuery(raw): RawQuery) -> Response<Body> {
    let q = query(raw.as_deref());
    let count = |k: &str| q.iter().filter(|(key, _)| key == k).count();
    // `Number(limit) || 48`, between 1 and 200; a repeated limit is NaN
    let limit = match count("limit") {
        1 => joined(&q, "limit").and_then(|l| js_num(Some(&Value::from(l)))),
        _ => None,
    }
    .filter(|n| !n.is_nan() && *n != 0.0)
    .unwrap_or(48.0)
    .clamp(1.0, 200.0) as usize;
    let text = crate::native::text::slice16(&joined(&q, "q").unwrap_or_default(), 80);
    // A repeated prefix names no pack
    let prefix = match count("prefix") {
        0 => None,
        1 => joined(&q, "prefix").filter(|p| !p.is_empty()),
        _ => Some("\u{0}".to_string()),
    };
    tokio::task::spawn_blocking(move || match ICONS.search(&e.db.lock().expect("db"), &text, limit, prefix.as_deref()) {
        Ok(found) => reply(200, &json!({ "icons": found })),
        Err(m) => failed(m),
    })
    .await
    .unwrap_or_else(|e| failed(e.to_string()))
}

/// `GET /api/icons/set/:prefix?names=a,b`: only the icons a diagram uses.
pub async fn set(State(e): Shared, Path(prefix): Path<String>, RawQuery(raw): RawQuery) -> Response<Body> {
    let gone = || reply(404, &json!({ "error": "No such pack" }));
    if !icons::is_prefix(&prefix) {
        return gone();
    }
    let names = joined(&query(raw.as_deref()), "names").unwrap_or_default();
    let got = tokio::task::spawn_blocking(move || {
        let names: Vec<&str> = names.split(',').collect();
        ICONS.subset(&e.db.lock().expect("db"), &prefix, &names)
    })
    .await
    .unwrap_or_else(|e| Err(e.to_string()));
    match got {
        Ok(Some(set)) => {
            let mut r = reply(200, &set);
            r.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("private, max-age=300"));
            r
        }
        Ok(None) => gone(),
        Err(m) => failed(m),
    }
}

/// Core's `webUrl`: http and https only.
fn web_url(u: &str) -> bool {
    url::Url::parse(u).is_ok_and(|p| p.scheme() == "http" || p.scheme() == "https")
}

/// `GET /api/image?u=`: a picture from another site, through the engine.
pub async fn image(RawQuery(raw): RawQuery) -> Response<Body> {
    let q = query(raw.as_deref());
    let us: Vec<&str> = q.iter().filter(|(k, _)| k == "u").map(|(_, v)| v.as_str()).collect();
    // The route's schema: `u` a string of 8 to 2000 characters
    let u = match us.as_slice() {
        [] => return Fail::invalid("querystring must have required property 'u'".into()).reply(),
        [u] => *u,
        _ => return Fail::invalid("querystring/u must be string".into()).reply(),
    };
    let n = u.chars().count();
    if n > 2000 {
        return Fail::invalid("querystring/u must NOT have more than 2000 characters".into()).reply();
    }
    if n < 8 {
        return Fail::invalid("querystring/u must NOT have fewer than 8 characters".into()).reply();
    }
    if !web_url(u) {
        return reply(400, &json!({ "error": "Only http and https pictures" }));
    }
    match PICTURES.get(u).await {
        Ok(p) => {
            let mut r = Response::new(Body::from(p.body.as_ref().clone()));
            let h = r.headers_mut();
            h.insert(header::CONTENT_TYPE, HeaderValue::from_str(&format!("image/{}", p.kind)).expect("type"));
            h.insert(header::CACHE_CONTROL, HeaderValue::from_static("private, max-age=3600"));
            h.insert(
                header::CONTENT_SECURITY_POLICY,
                HeaderValue::from_static("default-src 'none'; style-src 'unsafe-inline'; sandbox"),
            );
            r
        }
        Err(images::ImageError::Blocked) => reply(
            403,
            &json!({ "error": "Pictures from private addresses aren't shown: add the picture to the canvas instead" }),
        ),
        Err(images::ImageError::Said(status, m)) => reply(status, &json!({ "error": m })),
        Err(images::ImageError::Failed(m)) => {
            eprintln!("picture fetch failed: {m}");
            reply(502, &json!({ "error": "Couldn't fetch the picture" }))
        }
    }
}
