//! Pictures in notes from other sites, fetched by the engine (`media/images.ts`, `GET /api/image?u=`): the site never sees
//! who opens a note, and the page loads no images from elsewhere. Public addresses only; PNG, JPEG, GIF and WebP as they
//! are, SVG, TIFF and AVIF turned into PNG (sharp's job in the earlier engine: resvg, `image` and rav1d here).

use super::avif;
use crate::native::fetch::{FetchError, FetchOptions, safe_fetch};
use futures_util::FutureExt;
use futures_util::future::{BoxFuture, Shared};
use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};

/// The most a picture may weigh.
pub const IMAGE_MAX_BYTES: usize = 10 * 1024 * 1024;
/// What the cache keeps in all, and for how long.
const CACHE_BYTES: usize = 48 * 1024 * 1024;
const CACHE_FOR: Duration = Duration::from_secs(3600);
const MAX_PIXELS: u64 = 40_000_000;
const MAX_SIDE: u32 = 2576;

/// The kind of picture the bytes are, by their first bytes (never the sender's word): PNG, JPEG, GIF or WebP.
pub fn picture_kind(b: &[u8]) -> Option<&'static str> {
    if b.starts_with(&[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) {
        Some("png")
    } else if b.starts_with(&[0xff, 0xd8, 0xff]) {
        Some("jpeg")
    } else if b.len() >= 6 && b.starts_with(b"GIF8") {
        Some("gif")
    } else if b.len() >= 12 && b.starts_with(b"RIFF") && &b[8..12] == b"WEBP" {
        Some("webp")
    } else {
        None
    }
}

/// JS's `trimStart`'s white space, for the SVG test.
fn js_space(c: char) -> bool {
    c.is_whitespace() || c == '\u{feff}'
}

/// `^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]`, case-insensitive, on the first 2 KB.
pub fn looks_like_svg(b: &[u8]) -> bool {
    let head = String::from_utf8_lossy(&b[..b.len().min(2048)]);
    let mut s = head.trim_start_matches(js_space);
    let starts = |s: &str, p: &str| s.get(..p.len()).is_some_and(|h| h.eq_ignore_ascii_case(p));
    if starts(s, "<?xml") {
        match s.find('>') {
            Some(i) => s = s[i + 1..].trim_start_matches(js_space),
            None => return false,
        }
    }
    while s.starts_with("<!--") {
        match s[4..].find("-->") {
            Some(i) => s = s[4 + i + 3..].trim_start_matches(js_space),
            None => return false,
        }
    }
    starts(s, "<svg") && s[4..].chars().next().is_some_and(|c| c == '>' || js_space(c))
}

/// An SVG that reaches outside itself or runs something (as for team icons): entities, scripts, foreign objects,
/// handlers, or links that aren't `#…` or `data:image/…`.
pub fn unsafe_svg(b: &[u8]) -> bool {
    static PLAIN: LazyLock<regex::bytes::Regex> =
        LazyLock::new(|| regex::bytes::Regex::new(r"(?i-u)<!DOCTYPE|<!ENTITY|<script|<foreignObject|\bon\w+\s*=").expect("regex"));
    static LINK: LazyLock<regex::bytes::Regex> = LazyLock::new(|| regex::bytes::Regex::new(r#"(?i-u)(?:href|src)\s*=\s*["']"#).expect("regex"));
    if PLAIN.is_match(b) {
        return true;
    }
    // `\s*(?!#|data:image\/)` after the quote: any space before the value makes it a match, as JS backtracks
    LINK.find_iter(b).any(|m| {
        let rest = &b[m.end()..];
        let starts = |p: &[u8]| rest.len() >= p.len() && rest[..p.len()].eq_ignore_ascii_case(p);
        !(starts(b"#") || starts(b"data:image/"))
    })
}

#[derive(Debug, Clone)]
pub enum ImageError {
    /// A private address, by number or by name (`BlockedError`).
    Blocked,
    /// An answer of its own (`ImageError`).
    Said(u16, String),
    /// Anything else: a site that couldn't be reached.
    Failed(String),
}

#[derive(Clone)]
pub struct Picture {
    pub kind: &'static str,
    pub body: Arc<Vec<u8>>,
}

/// The size a picture fits in at most `MAX_SIDE` each way, never larger (sharp's `fit: 'inside'`).
fn fitted(w: u32, h: u32) -> (u32, u32) {
    if w <= MAX_SIDE && h <= MAX_SIDE {
        return (w, h);
    }
    if w >= h {
        (MAX_SIDE, ((f64::from(h) * f64::from(MAX_SIDE) / f64::from(w)).round() as u32).max(1))
    } else {
        (((f64::from(w) * f64::from(MAX_SIDE) / f64::from(h)).round() as u32).max(1), MAX_SIDE)
    }
}

fn png_of(img: &image::RgbaImage) -> Option<Vec<u8>> {
    let mut out = std::io::Cursor::new(Vec::new());
    img.write_to(&mut out, image::ImageFormat::Png).ok()?;
    Some(out.into_inner())
}

/// The fonts SVG text is drawn with: the system's, read once.
fn fonts() -> Arc<resvg::usvg::fontdb::Database> {
    static DB: LazyLock<Arc<resvg::usvg::fontdb::Database>> = LazyLock::new(|| {
        let mut db = resvg::usvg::fontdb::Database::new();
        db.load_system_fonts();
        Arc::new(db)
    });
    DB.clone()
}

fn svg_to_png(b: &[u8]) -> Option<Vec<u8>> {
    let font = resvg::usvg::FontdbResolver::new(fonts);
    let resolvers = resvg::usvg::Resolvers {
        font: &font,
        ..Default::default()
    };
    let tree = resvg::usvg::Tree::from_data(b, &Default::default(), &resolvers).ok()?;
    let size = tree.size().to_int_size();
    if u64::from(size.width()) * u64::from(size.height()) > MAX_PIXELS {
        return None;
    }
    let (w, h) = fitted(size.width(), size.height());
    let mut pixmap = resvg::tiny_skia::Pixmap::new(w, h)?;
    let scale = resvg::tiny_skia::Transform::from_scale(w as f32 / size.width() as f32, h as f32 / size.height() as f32);
    resvg::render(&tree, scale, &mut pixmap.as_mut());
    let mut img = image::RgbaImage::new(w, h);
    for (px, c) in img.pixels_mut().zip(pixmap.pixels()) {
        let c = c.demultiply();
        *px = image::Rgba([c.red(), c.green(), c.blue(), c.alpha()]);
    }
    png_of(&img)
}

/// TIFF and AVIF (what sharp reads besides the four kept as they are and SVG) as RGBA.
fn decode_other(b: &[u8]) -> Option<image::RgbaImage> {
    if avif::is_avif(b) {
        return avif::decode(b, MAX_PIXELS);
    }
    let reader = image::ImageReader::new(std::io::Cursor::new(b)).with_guessed_format().ok()?;
    if reader.format() != Some(image::ImageFormat::Tiff) {
        return None;
    }
    let (w, h) = reader.into_dimensions().ok()?;
    if u64::from(w) * u64::from(h) > MAX_PIXELS {
        return None;
    }
    let reader = image::ImageReader::new(std::io::Cursor::new(b)).with_guessed_format().ok()?;
    Some(reader.decode().ok()?.to_rgba8())
}

/// What isn't PNG, JPEG, GIF or WebP, as a PNG at most 2576 px each way.
pub fn convert(b: &[u8]) -> Result<Vec<u8>, ImageError> {
    let refused = || ImageError::Said(415, "Not a picture Lanka can show".into());
    if looks_like_svg(b) {
        if unsafe_svg(b) {
            return Err(ImageError::Said(415, "This SVG links or runs something".into()));
        }
        return svg_to_png(b).ok_or_else(refused);
    }
    let img = decode_other(b).ok_or_else(refused)?;
    let (w, h) = fitted(img.width(), img.height());
    let img = if (w, h) == img.dimensions() {
        img
    } else {
        image::imageops::resize(&img, w, h, image::imageops::FilterType::Lanczos3)
    };
    png_of(&img).ok_or_else(refused)
}

type Fetching = Shared<BoxFuture<'static, Result<Picture, ImageError>>>;

/// The proxy: one fetch per address at a time, the last 48 MB of pictures kept for an hour.
pub struct ImageProxy {
    cache: Mutex<VecDeque<(String, Instant, Picture)>>,
    waiting: Mutex<HashMap<String, Fetching>>,
    allow_private: bool,
}

impl ImageProxy {
    /// `allow_private`: tests only (a local fixture server).
    pub fn new(allow_private: bool) -> ImageProxy {
        ImageProxy {
            cache: Mutex::default(),
            waiting: Mutex::default(),
            allow_private,
        }
    }

    pub async fn get(self: &Arc<Self>, url: &str) -> Result<Picture, ImageError> {
        {
            let mut cache = self.cache.lock().expect("cache");
            if let Some(at) = cache.iter().position(|(u, t, _)| u == url && t.elapsed() < CACHE_FOR) {
                // Most recent last: the oldest go first when the cache is full
                let hit = cache.remove(at).expect("hit");
                let picture = hit.2.clone();
                cache.push_back(hit);
                return Ok(picture);
            }
        }
        let fetching = {
            let mut waiting = self.waiting.lock().expect("waiting");
            waiting
                .entry(url.to_string())
                .or_insert_with(|| {
                    let me = self.clone();
                    let url = url.to_string();
                    async move {
                        let got = me.fetch(&url).await;
                        me.waiting.lock().expect("waiting").remove(&url);
                        if let Ok(p) = &got {
                            me.keep(&url, p.clone());
                        }
                        got
                    }
                    .boxed()
                    .shared()
                })
                .clone()
        };
        fetching.await
    }

    fn keep(&self, url: &str, picture: Picture) {
        let mut cache = self.cache.lock().expect("cache");
        cache.retain(|(u, ..)| u != url);
        if picture.body.len() > CACHE_BYTES / 4 {
            return;
        }
        cache.push_back((url.to_string(), Instant::now(), picture));
        let mut bytes: usize = cache.iter().map(|(_, _, p)| p.body.len()).sum();
        while bytes > CACHE_BYTES
            && let Some((_, _, p)) = cache.pop_front()
        {
            bytes -= p.body.len();
        }
    }

    async fn fetch(&self, url: &str) -> Result<Picture, ImageError> {
        let opts = FetchOptions {
            max_bytes: IMAGE_MAX_BYTES + 1,
            timeout: Duration::from_secs(8),
            max_redirects: 4,
            allow_private: self.allow_private,
        };
        let res = safe_fetch(url, &opts).await.map_err(|e| match e {
            FetchError::Blocked(_) => ImageError::Blocked,
            FetchError::Failed(m) => ImageError::Failed(m),
        })?;
        if !(200..300).contains(&res.status) {
            return Err(ImageError::Said(502, format!("The site answered {}", res.status)));
        }
        if res.body.len() > IMAGE_MAX_BYTES {
            return Err(ImageError::Said(413, "The picture is larger than 10 MB".into()));
        }
        if let Some(kind) = picture_kind(&res.body) {
            return Ok(Picture {
                kind,
                body: Arc::new(res.body),
            });
        }
        let body = tokio::task::spawn_blocking(move || convert(&res.body))
            .await
            .map_err(|e| ImageError::Failed(e.to_string()))??;
        Ok(Picture {
            kind: "png",
            body: Arc::new(body),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::Router;
    use axum::routing::get;
    use image::GenericImageView;

    #[test]
    fn kinds_by_their_first_bytes() {
        assert_eq!(picture_kind(b"\x89PNG\r\n\x1a\n...."), Some("png"));
        assert_eq!(picture_kind(b"\xff\xd8\xff\xe0"), Some("jpeg"));
        assert_eq!(picture_kind(b"GIF89a"), Some("gif"));
        assert_eq!(picture_kind(b"GIF8"), None);
        assert_eq!(picture_kind(b"RIFF\0\0\0\0WEBPVP8 "), Some("webp"));
        assert_eq!(picture_kind(b"<svg"), None);
    }

    #[test]
    fn svgs_are_told_and_checked_as_the_typescript_engine_does() {
        for s in [
            "<svg>",
            " \n<SVG width='1'>",
            "<?xml version='1.0'?>\n<!-- a -->\n<!--b--><svg\n>",
            "\u{feff}<svg>",
        ] {
            assert!(looks_like_svg(s.as_bytes()), "{s}");
        }
        for s in ["<svgx>", "<html><svg>", "<!-- open <svg>", "<?xml <svg>", "svg"] {
            assert!(!looks_like_svg(s.as_bytes()), "{s}");
        }
        for s in [
            "<svg><script>x</script></svg>",
            "<svg onload =\"x\">",
            "<svg><image href=\"https://e.com/a.png\"/></svg>",
            "<svg><use xlink:href=' #a'/></svg>",
            "<!doctype svg><svg>",
            "<svg><foreignobject/></svg>",
        ] {
            assert!(unsafe_svg(s.as_bytes()), "{s}");
        }
        for s in [
            "<svg><use href=\"#a\"/></svg>",
            "<svg><image href='DATA:image/png;base64,AA'/></svg>",
            "<svg><text>bonjour</text></svg>",
        ] {
            assert!(!unsafe_svg(s.as_bytes()), "{s}");
        }
    }

    #[test]
    fn other_formats_become_pngs_that_fit() {
        let png = convert(br#"<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="red"/></svg>"#).unwrap();
        let img = image::load_from_memory(&png).unwrap().to_rgba8();
        assert_eq!(img.dimensions(), (40, 20));
        assert_eq!(img.get_pixel(5, 5).0, [255, 0, 0, 255]);
        let big = convert(br#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 5152 1000"><rect width="5152" height="1000"/></svg>"#).unwrap();
        assert_eq!(image::load_from_memory(&big).unwrap().dimensions(), (2576, 500));

        let mut tiff = std::io::Cursor::new(vec![]);
        image::RgbImage::from_pixel(30, 10, image::Rgb([0, 128, 0]))
            .write_to(&mut tiff, image::ImageFormat::Tiff)
            .unwrap();
        assert_eq!(image::load_from_memory(&convert(tiff.get_ref()).unwrap()).unwrap().dimensions(), (30, 10));
        let avif = include_bytes!("../../../tests/fixtures/split.avif");
        assert_eq!(image::load_from_memory(&convert(avif).unwrap()).unwrap().dimensions(), (48, 32));

        let mut bmp = std::io::Cursor::new(vec![]);
        image::RgbImage::new(4, 4).write_to(&mut bmp, image::ImageFormat::Bmp).unwrap();
        assert!(matches!(convert(bmp.get_ref()), Err(ImageError::Said(415, m)) if m == "Not a picture Lanka can show"));
        assert!(matches!(convert(b"<svg><script/></svg>"), Err(ImageError::Said(415, m)) if m == "This SVG links or runs something"));
    }

    #[tokio::test]
    async fn fetches_keeps_and_refuses() {
        let png = b"\x89PNG\r\n\x1a\nrest".to_vec();
        let hits = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let counted = hits.clone();
        let app = Router::new()
            .route(
                "/a.png",
                get(move || {
                    counted.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                    let png = png.clone();
                    async move { png }
                }),
            )
            .route("/moved", get(|| async { axum::response::Redirect::temporary("/a.png") }))
            .route("/gone", get(|| async { axum::http::StatusCode::NOT_FOUND }))
            .route("/text", get(|| async { "plain words" }))
            .route("/big", get(|| async { vec![0u8; IMAGE_MAX_BYTES + 10] }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let at = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await });

        let open = Arc::new(ImageProxy::new(true));
        let a_png = format!("{at}/a.png");
        let (a, b) = tokio::join!(open.get(&a_png), open.get(&a_png));
        assert_eq!(a.unwrap().kind, "png");
        assert_eq!(b.unwrap().body.as_slice(), b"\x89PNG\r\n\x1a\nrest");
        open.get(&format!("{at}/a.png")).await.unwrap();
        assert_eq!(hits.load(std::sync::atomic::Ordering::SeqCst), 1);
        assert_eq!(open.get(&format!("{at}/moved")).await.unwrap().kind, "png");
        let said = |r: Result<Picture, ImageError>| match r {
            Err(ImageError::Said(s, m)) => (s, m),
            _ => (0, String::new()),
        };
        assert_eq!(said(open.get(&format!("{at}/gone")).await), (502, "The site answered 404".into()));
        assert_eq!(said(open.get(&format!("{at}/text")).await), (415, "Not a picture Lanka can show".into()));
        assert_eq!(said(open.get(&format!("{at}/big")).await), (413, "The picture is larger than 10 MB".into()));

        let guarded = Arc::new(ImageProxy::new(false));
        assert!(matches!(guarded.get(&format!("{at}/a.png")).await, Err(ImageError::Blocked)));
    }
}
