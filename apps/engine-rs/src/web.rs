//! The built web app, as `@fastify/static` serves it (wildcard off: the files there at start) with the SPA fallback of
//! `app.ts`: a GET outside `/api/`, `/assets/` and `/.well-known/` that names no file gets `index.html`.

use axum::body::{Body, Bytes};
use axum::http::{HeaderMap, HeaderValue, Method, Response, StatusCode, header};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// What the front serves itself: the files at start, keyed by their address.
pub struct WebApp {
    files: HashMap<String, WebFile>,
}

#[derive(Clone)]
struct WebFile {
    path: PathBuf,
    // Keep lazy chunks and index.html from the same build when a running desktop bundle is replaced.
    bundled: Option<(SystemTime, Bytes)>,
}

/// Whether the earlier engine has a route here: `/api/…`, `/mcp` and `/collab`.
pub fn engine_route(path: &str) -> bool {
    path.starts_with("/api/") || path == "/mcp" || path == "/collab"
}

fn walk(root: &Path, dir: &Path, desktop: bool, out: &mut HashMap<String, WebFile>) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        let p = e.path();
        let Ok(kind) = e.file_type() else { continue };
        if kind.is_dir() {
            walk(root, &p, desktop, out);
        } else if kind.is_file()
            && let Ok(rel) = p.strip_prefix(root)
        {
            let bundled = if desktop {
                let Ok(bytes) = std::fs::read(&p) else { continue };
                Some((e.metadata().and_then(|m| m.modified()).unwrap_or(UNIX_EPOCH), Bytes::from(bytes)))
            } else {
                None
            };
            let rel = rel.components().map(|c| c.as_os_str().to_string_lossy()).collect::<Vec<_>>().join("/");
            let file = WebFile { path: p, bundled };
            if let Some(dir) = rel.strip_suffix("index.html").filter(|d| d.is_empty() || d.ends_with('/')) {
                out.insert(format!("/{dir}"), file.clone());
            }
            out.insert(format!("/{rel}"), file);
        }
    }
}

impl WebApp {
    /// None when the folder has no `index.html`: then every address goes to the engine, as without a web build.
    pub fn open(root: &Path, desktop: bool) -> Option<WebApp> {
        let index = root.join("index.html");
        if !root.is_dir() || !index.is_file() {
            return None;
        }
        let mut files = HashMap::new();
        walk(root, root, desktop, &mut files);
        files.contains_key("/").then_some(WebApp { files })
    }

    /// The reply for an address the engine has no route for.
    pub async fn reply(&self, method: &Method, path: &str, request: &HeaderMap) -> Response<Body> {
        let get_or_head = method == Method::GET || method == Method::HEAD;
        if get_or_head && let Some(file) = self.files.get(path) {
            return send(file, method == Method::HEAD, request).await;
        }
        let asset = ["/api/", "/assets/", "/.well-known/"].iter().any(|p| path.starts_with(p));
        if method == Method::GET && !asset {
            return send(&self.files["/"], false, request).await;
        }
        json(StatusCode::NOT_FOUND, r#"{"error":"not found"}"#)
    }
}

pub fn json(status: StatusCode, body: &'static str) -> Response<Body> {
    let mut r = Response::new(Body::from(body));
    *r.status_mut() = status;
    r.headers_mut()
        .insert(header::CONTENT_TYPE, HeaderValue::from_static("application/json; charset=utf-8"));
    r
}

/// The `mime` package's names (what `@fastify/send` uses), with UTF-8 on text, JavaScript and JSON.
pub fn content_type(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).map(str::to_ascii_lowercase).as_deref() {
        Some("html" | "htm") => "text/html; charset=utf-8",
        Some("js" | "mjs") => "application/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("txt") => "text/plain; charset=utf-8",
        Some("json" | "map") => "application/json; charset=utf-8",
        Some("webmanifest") => "application/manifest+json",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("ico") => "image/vnd.microsoft.icon",
        Some("woff2") => "font/woff2",
        Some("woff") => "font/woff",
        Some("ttf") => "font/ttf",
        Some("wasm") => "application/wasm",
        Some("pdf") => "application/pdf",
        _ => "application/octet-stream",
    }
}

const DAYS: [&str; 7] = ["Thu", "Fri", "Sat", "Sun", "Mon", "Tue", "Wed"];
const MONTHS: [&str; 12] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/// `Date.prototype.toUTCString`: `Tue, 01 Dec 2026 10:00:00 GMT`.
pub fn http_date(t: SystemTime) -> String {
    let secs = t.duration_since(UNIX_EPOCH).unwrap_or_default().as_secs() as i64;
    let (days, rem) = (secs.div_euclid(86_400), secs.rem_euclid(86_400));
    // Howard Hinnant's civil_from_days
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!(
        "{}, {:02} {} {} {:02}:{:02}:{:02} GMT",
        DAYS[days.rem_euclid(7) as usize],
        d,
        MONTHS[(m - 1) as usize],
        y,
        rem / 3600,
        rem % 3600 / 60,
        rem % 60
    )
}

/// `Date.parse` of an HTTP date, to the second.
pub fn parse_http_date(s: &str) -> Option<SystemTime> {
    let parts: Vec<&str> = s.split_whitespace().collect();
    let [_, d, mon, y, hms, "GMT"] = parts.as_slice() else { return None };
    let d: i64 = d.parse().ok()?;
    let m = MONTHS.iter().position(|x| x == mon)? as i64 + 1;
    let y: i64 = y.parse().ok()?;
    let mut t = hms.split(':').map(|x| x.parse::<i64>());
    let (h, mi, se) = (t.next()?.ok()?, t.next()?.ok()?, t.next()?.ok()?);
    // days_from_civil
    let y2 = if m <= 2 { y - 1 } else { y };
    let era = y2.div_euclid(400);
    let yoe = y2 - era * 400;
    let mp = if m > 2 { m - 3 } else { m + 9 };
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    let secs = days * 86_400 + h * 3600 + mi * 60 + se;
    Some(UNIX_EPOCH + Duration::from_secs(u64::try_from(secs).ok()?))
}

/// A file time as Node's `stat` gives it: rounded to the millisecond.
pub fn node_ms(t: SystemTime) -> u128 {
    (t.duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos() + 500_000) / 1_000_000
}

/// The client's copy is still good (`@fastify/send` `isFresh`).
fn fresh(request: &HeaderMap, etag: &str, modified: SystemTime) -> bool {
    let get = |n: header::HeaderName| request.get(n).and_then(|v| v.to_str().ok());
    if request
        .get(header::CACHE_CONTROL)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|c| c.contains("no-cache"))
    {
        return false;
    }
    if let Some(inm) = get(header::IF_NONE_MATCH) {
        return inm.trim() == "*" || inm.split(',').map(str::trim).any(|m| m == etag || format!("W/{m}") == etag);
    }
    if let Some(ims) = get(header::IF_MODIFIED_SINCE).and_then(parse_http_date) {
        let to_second = UNIX_EPOCH + Duration::from_secs(modified.duration_since(UNIX_EPOCH).unwrap_or_default().as_secs());
        return to_second <= ims;
    }
    false
}

/// One `bytes=a-b` range in a file of `len` bytes; anything else is the whole file.
fn range(request: &HeaderMap, len: u64) -> Option<Result<(u64, u64), ()>> {
    let spec = request.get(header::RANGE)?.to_str().ok()?.strip_prefix("bytes=")?;
    if spec.contains(',') {
        return None;
    }
    let (a, b) = spec.split_once('-')?;
    let r = match (a.trim(), b.trim()) {
        ("", n) => n.parse::<u64>().ok().filter(|&n| n > 0).map(|n| (len.saturating_sub(n), len.saturating_sub(1))),
        (a, "") => a.parse::<u64>().ok().map(|a| (a, len.saturating_sub(1))),
        (a, b) => a.parse::<u64>().ok().zip(b.parse::<u64>().ok()).map(|(a, b)| (a, b.min(len.saturating_sub(1)))),
    };
    Some(r.filter(|(a, b)| a <= b && *a < len).ok_or(()))
}

async fn send(file: &WebFile, head: bool, request: &HeaderMap) -> Response<Body> {
    let (modified, len) = if let Some((modified, bytes)) = &file.bundled {
        (*modified, bytes.len() as u64)
    } else {
        let Ok(meta) = tokio::fs::metadata(&file.path).await else {
            return json(StatusCode::NOT_FOUND, r#"{"error":"not found"}"#);
        };
        (meta.modified().unwrap_or(UNIX_EPOCH), meta.len())
    };
    let ms = node_ms(modified);
    let etag = format!("W/\"{:x}-{:x}\"", len, ms);
    let mut r = Response::new(Body::empty());
    let h = r.headers_mut();
    h.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("public, max-age=0"));
    h.insert(header::LAST_MODIFIED, HeaderValue::from_str(&http_date(modified)).expect("a date"));
    h.insert(header::ETAG, HeaderValue::from_str(&etag).expect("an etag"));
    h.insert(header::CONTENT_TYPE, HeaderValue::from_static(content_type(&file.path)));
    if fresh(request, &etag, modified) {
        for n in [header::CONTENT_TYPE, header::CONTENT_LENGTH] {
            r.headers_mut().remove(n);
        }
        *r.status_mut() = StatusCode::NOT_MODIFIED;
        return r;
    }
    let (start, end) = match range(request, len) {
        Some(Ok((a, b))) => {
            *r.status_mut() = StatusCode::PARTIAL_CONTENT;
            let v = format!("bytes {a}-{b}/{len}");
            r.headers_mut().insert(header::CONTENT_RANGE, HeaderValue::from_str(&v).expect("a range"));
            (a, b + 1)
        }
        Some(Err(())) => {
            *r.status_mut() = StatusCode::RANGE_NOT_SATISFIABLE;
            r.headers_mut()
                .insert(header::CONTENT_RANGE, HeaderValue::from_str(&format!("bytes */{len}")).expect("a range"));
            return r;
        }
        None => (0, len),
    };
    r.headers_mut().insert(header::CONTENT_LENGTH, HeaderValue::from(end - start));
    if !head {
        let bytes = match &file.bundled {
            Some((_, bytes)) => bytes.clone(),
            None => match tokio::fs::read(&file.path).await {
                Ok(bytes) if bytes.len() as u64 == len => Bytes::from(bytes),
                _ => return json(StatusCode::NOT_FOUND, r#"{"error":"not found"}"#),
            },
        };
        *r.body_mut() = Body::from(bytes.slice(start as usize..end as usize));
    }
    r
}

#[cfg(test)]
mod tests {
    use super::*;
    use http_body_util::BodyExt;

    fn dist() -> tempfile::TempDir {
        let d = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(d.path().join("assets")).unwrap();
        std::fs::write(d.path().join("index.html"), "<!doctype html>app").unwrap();
        std::fs::write(d.path().join("assets/app.js"), "console.log(1)").unwrap();
        std::fs::write(d.path().join("favicon.svg"), "<svg/>").unwrap();
        d
    }

    async fn text(r: Response<Body>) -> String {
        String::from_utf8(r.into_body().collect().await.unwrap().to_bytes().to_vec()).unwrap()
    }

    #[test]
    fn routes_of_the_engine_are_its_own() {
        for p in ["/api/health", "/api/", "/mcp", "/collab"] {
            assert!(engine_route(p), "{p}");
        }
        for p in ["/", "/api", "/mcp/", "/collab/x", "/p/x", "/assets/a.js"] {
            assert!(!engine_route(p), "{p}");
        }
    }

    #[tokio::test]
    async fn files_index_and_the_fallback() {
        let d = dist();
        let web = WebApp::open(d.path(), false).unwrap();
        let none = HeaderMap::new();
        let js = web.reply(&Method::GET, "/assets/app.js", &none).await;
        assert_eq!(js.status(), 200);
        assert_eq!(js.headers()[header::CONTENT_TYPE], "application/javascript; charset=utf-8");
        assert_eq!(js.headers()[header::CONTENT_LENGTH], "14");
        assert_eq!(text(js).await, "console.log(1)");
        assert_eq!(text(web.reply(&Method::GET, "/", &none).await).await, "<!doctype html>app");
        assert_eq!(text(web.reply(&Method::GET, "/p/abc/board", &none).await).await, "<!doctype html>app");
        assert_eq!(text(web.reply(&Method::GET, "/api", &none).await).await, "<!doctype html>app");
        for (m, p) in [
            (Method::GET, "/assets/old.js"),
            (Method::GET, "/.well-known/x"),
            (Method::POST, "/x"),
            (Method::HEAD, "/x"),
        ] {
            let r = web.reply(&m, p, &none).await;
            assert_eq!(r.status(), 404, "{m} {p}");
            assert_eq!(text(r).await, r#"{"error":"not found"}"#);
        }
        let head = web.reply(&Method::HEAD, "/favicon.svg", &none).await;
        assert_eq!((head.status(), head.headers()[header::CONTENT_LENGTH].to_str().unwrap()), (StatusCode::OK, "6"));
        assert_eq!(text(head).await, "");
        assert!(WebApp::open(&d.path().join("assets"), false).is_none());
    }

    #[tokio::test]
    async fn desktop_settings_and_reload_keep_one_build_until_restart() {
        let d = dist();
        let root = d.path().join("web");
        std::fs::create_dir_all(root.join("assets")).unwrap();
        std::fs::write(root.join("index.html"), "first").unwrap();
        std::fs::write(root.join("assets/settings-old.js"), "old settings").unwrap();
        let running = WebApp::open(&root, true).unwrap();

        std::fs::rename(&root, d.path().join("previous")).unwrap();
        std::fs::create_dir_all(root.join("assets")).unwrap();
        std::fs::write(root.join("index.html"), "second").unwrap();
        std::fs::write(root.join("assets/settings-new.js"), "new settings").unwrap();

        let none = HeaderMap::new();
        assert_eq!(text(running.reply(&Method::GET, "/assets/settings-old.js", &none).await).await, "old settings");
        for path in ["/", "/index.html", "/settings"] {
            assert_eq!(text(running.reply(&Method::GET, path, &none).await).await, "first");
        }
        assert_eq!(running.reply(&Method::GET, "/assets/settings-new.js", &none).await.status(), 404);
        let reopened = WebApp::open(&root, true).unwrap();
        assert_eq!(text(reopened.reply(&Method::GET, "/settings", &none).await).await, "second");
        assert_eq!(text(reopened.reply(&Method::GET, "/assets/settings-new.js", &none).await).await, "new settings");
    }

    #[tokio::test]
    async fn a_fresh_copy_is_not_sent_again_and_ranges_are_cut() {
        let d = dist();
        let web = WebApp::open(d.path(), false).unwrap();
        let first = web.reply(&Method::GET, "/favicon.svg", &HeaderMap::new()).await;
        let etag = first.headers()[header::ETAG].clone();
        let modified = first.headers()[header::LAST_MODIFIED].clone();
        assert!(etag.to_str().unwrap().starts_with("W/\"6-"));
        let mut h = HeaderMap::new();
        h.insert(header::IF_NONE_MATCH, etag);
        assert_eq!(web.reply(&Method::GET, "/favicon.svg", &h).await.status(), 304);
        let mut h = HeaderMap::new();
        h.insert(header::IF_MODIFIED_SINCE, modified);
        assert_eq!(web.reply(&Method::GET, "/favicon.svg", &h).await.status(), 304);
        let mut h = HeaderMap::new();
        h.insert(header::RANGE, HeaderValue::from_static("bytes=1-3"));
        let part = web.reply(&Method::GET, "/favicon.svg", &h).await;
        assert_eq!(
            (part.status(), part.headers()[header::CONTENT_RANGE].to_str().unwrap()),
            (StatusCode::PARTIAL_CONTENT, "bytes 1-3/6")
        );
        assert_eq!(text(part).await, "svg");
        h.insert(header::RANGE, HeaderValue::from_static("bytes=9-"));
        assert_eq!(web.reply(&Method::GET, "/favicon.svg", &h).await.status(), 416);
    }

    #[test]
    fn file_times_round_to_the_millisecond_as_node_does() {
        assert_eq!(node_ms(UNIX_EPOCH + Duration::from_nanos(1_499_999)), 1);
        assert_eq!(node_ms(UNIX_EPOCH + Duration::from_nanos(1_500_000)), 2);
    }

    #[test]
    fn dates_are_written_and_read_as_javascript_does() {
        let t = UNIX_EPOCH + Duration::from_secs(1_796_119_200);
        assert_eq!(http_date(t), "Tue, 01 Dec 2026 10:00:00 GMT");
        assert_eq!(parse_http_date("Tue, 01 Dec 2026 10:00:00 GMT"), Some(t));
        assert_eq!(http_date(UNIX_EPOCH + Duration::from_secs(951_782_400)), "Tue, 29 Feb 2000 00:00:00 GMT");
        assert_eq!(parse_http_date("nonsense"), None);
    }
}
