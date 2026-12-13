//! The canvas folder format (core `canvases/format.ts`): `canvas.json` decoded forgivingly (unknown keys pass through,
//! bad values fall back or drop), encoded canonically (sorted keys, notes' `content` paths, a stable order), and the
//! notes' Markdown in `text/<id>.md`, pages split at `<!-- page -->` lines.

use crate::native::text::{is_safe_id, js_trim, new_id, stable_stringify};
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

pub const MANIFEST: &str = "canvas.json";
pub const TEXT_NODE: &str = "smartNode";
pub const FILE_NODE: &str = "file";
pub const CANVAS_NODE: &str = "canvas";
pub const DEFAULT_TITLE: &str = "Untitled Canvas";
pub const PAGE_BREAK: &str = "<!-- page -->";

/// A canvas folder's content: the manifest and the notes' bodies by node id.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct FolderDoc {
    pub manifest: Map<String, Value>,
    pub bodies: BTreeMap<String, String>,
}

// --- Times ---

/// `toISOString` without the milliseconds.
pub fn iso_s(ms: i64) -> String {
    let t = if ms >= 0 {
        std::time::UNIX_EPOCH + std::time::Duration::from_millis(ms as u64)
    } else {
        std::time::UNIX_EPOCH
    };
    format!("{}Z", &crate::native::db::iso(t)[..19])
}

fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y2 = if m <= 2 { y - 1 } else { y };
    let era = y2.div_euclid(400);
    let yoe = y2 - era * 400;
    let mp = if m > 2 { m - 3 } else { m + 9 };
    let doy = (153 * mp + 2) / 5 + d - 1;
    era * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468
}

/// Local time to epoch ms (what `new Date('2026-12-01T10:00')` reads it as).
fn local_ms(y: i64, mo: i64, d: i64, h: i64, mi: i64, s: i64, ms: i64) -> Option<i64> {
    #[cfg(unix)]
    {
        let mut tm: libc::tm = unsafe { std::mem::zeroed() };
        tm.tm_year = (y - 1900) as i32;
        tm.tm_mon = (mo - 1) as i32;
        tm.tm_mday = d as i32;
        tm.tm_hour = h as i32;
        tm.tm_min = mi as i32;
        tm.tm_sec = s as i32;
        tm.tm_isdst = -1;
        let t = unsafe { libc::mktime(&mut tm) };
        (t != -1).then_some(t as i64 * 1000 + ms)
    }
    #[cfg(not(unix))]
    {
        Some((days_from_civil(y, mo, d) * 86_400 + h * 3600 + mi * 60 + s) * 1000 + ms)
    }
}

/// `new Date(s).getTime()` for the forms V8 reads: ISO dates and times (no offset: local time; a bare date: UTC), and
/// RFC dates (`Tue, 01 Dec 2026 10:00:00 GMT`).
pub fn js_date_ms(s: &str) -> Option<i64> {
    let t = s.trim();
    let b = t.as_bytes();
    let digits = |r: std::ops::Range<usize>| -> Option<i64> {
        t.get(r.clone())
            .filter(|x| x.bytes().all(|c| c.is_ascii_digit()) && x.len() == r.len())?
            .parse()
            .ok()
    };
    if b.len() >= 4
        && let Some(y) = digits(0..4)
    {
        let (mo, d, mut i) = match b.len() {
            4 => (1, 1, 4),
            n if n >= 7 && b[4] == b'-' => {
                let mo = digits(5..7)?;
                if n >= 10 && b[7] == b'-' { (mo, digits(8..10)?, 10) } else { (mo, 1, 7) }
            }
            _ => return None,
        };
        if !(1..=12).contains(&mo) || !(1..=31).contains(&d) {
            return None;
        }
        let date_ms = days_from_civil(y, mo, d) * 86_400_000;
        if i == b.len() {
            return Some(date_ms);
        }
        if b[i] != b'T' && b[i] != b' ' {
            return None;
        }
        i += 1;
        let h = digits(i..i + 2)?;
        if b.get(i + 2) != Some(&b':') {
            return None;
        }
        let mi = digits(i + 3..i + 5)?;
        i += 5;
        let (mut sec, mut ms) = (0, 0);
        if b.get(i) == Some(&b':') {
            sec = digits(i + 1..i + 3)?;
            i += 3;
            if b.get(i) == Some(&b'.') {
                let start = i + 1;
                let mut j = start;
                while j < b.len() && b[j].is_ascii_digit() {
                    j += 1;
                }
                if j == start {
                    return None;
                }
                let frac = &t[start..j.min(start + 3)];
                ms = format!("{frac:0<3}").parse().ok()?;
                i = j;
            }
        }
        if h > 24 || mi > 59 || sec > 59 || (h == 24 && (mi, sec, ms) != (0, 0, 0)) {
            return None;
        }
        let rest = &t[i..];
        let offset = match rest {
            "" => return local_ms(y, mo, d, h, mi, sec, ms),
            "Z" | "z" => 0,
            r if (r.starts_with('+') || r.starts_with('-')) && (r.len() == 6 || r.len() == 5) => {
                let sign = if r.starts_with('-') { -1 } else { 1 };
                let (oh, om) = if r.len() == 6 && &r[3..4] == ":" {
                    (&r[1..3], &r[4..6])
                } else if r.len() == 5 {
                    (&r[1..3], &r[3..5])
                } else {
                    return None;
                };
                sign * (oh.parse::<i64>().ok()? * 60 + om.parse::<i64>().ok()?)
            }
            _ => return None,
        };
        return Some(date_ms + ((h * 60 + mi - offset) * 60 + sec) * 1000 + ms);
    }
    let t2 = crate::web::parse_http_date(t)?;
    Some(t2.duration_since(std::time::UNIX_EPOCH).ok()?.as_millis() as i64)
}

fn date(v: Option<&Value>, fallback: &str) -> String {
    let ms = match v {
        Some(Value::String(s)) => js_date_ms(s),
        Some(Value::Number(n)) => n.as_f64().filter(|f| f.is_finite() && f.abs() <= 8.64e15).map(|f| f.trunc() as i64),
        _ => None,
    };
    ms.map_or_else(|| fallback.to_string(), iso_s)
}

pub fn iso_now_s() -> String {
    crate::native::text::iso_now_s()
}

// --- Primitive coercion ---

/// `Number(s)` for a JSON value: a number, or a string JavaScript reads as one.
pub fn js_num(v: Option<&Value>) -> Option<f64> {
    match v? {
        Value::Number(n) => n.as_f64(),
        Value::String(s) if !js_trim(s).is_empty() => {
            let t = js_trim(s);
            if let Some(h) = t.strip_prefix("0x").or_else(|| t.strip_prefix("0X")) {
                u64::from_str_radix(h, 16).ok().map(|n| n as f64)
            } else if let Some(o) = t.strip_prefix("0o").or_else(|| t.strip_prefix("0O")) {
                u64::from_str_radix(o, 8).ok().map(|n| n as f64)
            } else if let Some(bin) = t.strip_prefix("0b").or_else(|| t.strip_prefix("0B")) {
                u64::from_str_radix(bin, 2).ok().map(|n| n as f64)
            } else if t == "Infinity" || t == "+Infinity" {
                Some(f64::INFINITY)
            } else if t == "-Infinity" {
                Some(f64::NEG_INFINITY)
            } else if t.bytes().all(|c| c.is_ascii_digit() || b"+-.eE".contains(&c)) && !t.contains("inf") {
                t.parse::<f64>().ok()
            } else {
                None
            }
        }
        _ => None,
    }
}

fn num(v: Option<&Value>, def: f64) -> f64 {
    js_num(v).filter(|n| n.is_finite()).unwrap_or(def)
}

fn opt_num(v: Option<&Value>) -> Option<f64> {
    js_num(v).filter(|n| n.is_finite())
}

/// A JSON number for `f`: an integer when it is one.
pub fn jnum(f: f64) -> Value {
    if f.fract() == 0.0 && f.abs() < 9.007_199_254_740_992e15 {
        json!(f as i64)
    } else {
        json!(f)
    }
}

fn bool_of(v: Option<&Value>, def: bool) -> bool {
    match v {
        Some(Value::Bool(b)) => *b,
        Some(Value::String(s)) if s == "true" => true,
        Some(Value::String(s)) if s == "false" => false,
        _ => def,
    }
}

fn str_of(v: Option<&Value>, def: &str) -> String {
    v.and_then(Value::as_str).unwrap_or(def).to_string()
}

fn id_of(v: Option<&Value>) -> String {
    v.and_then(Value::as_str).filter(|s| is_safe_id(s)).map(str::to_string).unwrap_or_else(new_id)
}

fn obj(v: Option<&Value>) -> Map<String, Value> {
    v.and_then(Value::as_object).cloned().unwrap_or_default()
}

/// Sets `k` to `v`, or removes it (JSON.stringify drops undefined).
fn put(m: &mut Map<String, Value>, k: &str, v: Option<Value>) {
    match v {
        Some(v) => {
            m.insert(k.into(), v);
        }
        None => {
            m.remove(k);
        }
    }
}

fn opt_str(v: Option<&Value>) -> Option<Value> {
    v.and_then(Value::as_str).map(|s| json!(s))
}

// --- Tracking facts (format.ts) ---

pub(crate) fn len16(s: &str) -> usize {
    s.encode_utf16().count()
}

pub(crate) fn collapse(s: &str) -> String {
    js_trim(
        &s.split(|c: char| (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}')
            .filter(|p| !p.is_empty())
            .collect::<Vec<_>>()
            .join(" "),
    )
    .to_string()
}

pub fn track_date(v: Option<&Value>) -> Option<String> {
    let t = js_trim(v?.as_str()?);
    let b = t.as_bytes();
    if b.len() < 10
        || b[4] != b'-'
        || b[7] != b'-'
        || !t[..4].bytes().all(|c| c.is_ascii_digit())
        || !t[5..7].bytes().all(|c| c.is_ascii_digit())
        || !t[8..10].bytes().all(|c| c.is_ascii_digit())
    {
        return None;
    }
    if b.len() > 10 {
        let rest = &t[10..];
        let body = rest.strip_prefix('T')?;
        let end = body.find(|c: char| !(c.is_ascii_digit() || c == ':' || c == '.')).unwrap_or(body.len());
        if end == 0 {
            return None;
        }
        let zone = &body[end..];
        let ok = zone.is_empty()
            || zone == "Z"
            || ((zone.starts_with('+') || zone.starts_with('-')) && {
                let z = &zone[1..];
                (z.len() == 4 && z.bytes().all(|c| c.is_ascii_digit()))
                    || (z.len() == 5 && &z[2..3] == ":" && z[..2].bytes().chain(z[3..].bytes()).all(|c| c.is_ascii_digit()))
            });
        if !ok {
            return None;
        }
    }
    let (y, m, d): (i64, i64, i64) = (t[..4].parse().ok()?, t[5..7].parse().ok()?, t[8..10].parse().ok()?);
    let days = days_from_civil(y, m, d);
    let back = iso_s(days * 86_400_000);
    (back[..10] == t[..10] && (1..=12).contains(&m)).then(|| t[..10].to_string())
}

pub(crate) fn owner(v: Option<&Value>) -> Option<String> {
    let t = collapse(v?.as_str()?);
    (!t.is_empty() && len16(&t) <= 200).then_some(t)
}

pub fn track_priority(v: Option<&Value>) -> Option<String> {
    let s = js_trim(v?.as_str()?).to_lowercase();
    let mut id = String::new();
    let mut gap = false;
    for c in s.chars() {
        if c.is_whitespace() || c == '_' {
            gap = true;
        } else {
            if gap {
                id.push('-');
                gap = false;
            }
            id.push(c);
        }
    }
    if gap {
        id.push('-');
    }
    ["very-high", "high", "medium", "low", "very-low"].contains(&id.as_str()).then_some(id)
}

pub fn track_estimate(v: Option<&Value>) -> Option<f64> {
    let n = match v? {
        Value::String(s) if !js_trim(s).is_empty() => js_num(Some(&json!(js_trim(s))))?,
        Value::Number(n) => n.as_f64()?,
        _ => return None,
    };
    (n.is_finite() && (0.0..=10_000.0).contains(&n)).then(|| (n * 100.0).round() / 100.0)
}

pub(crate) fn clean_label(v: &Value, max: usize) -> Option<String> {
    let s = v.as_str()?.replace([',', '\n', '\r'], " ");
    let t = collapse(&s);
    (!t.is_empty() && len16(&t) <= max).then_some(t)
}

/// `trackLabels` of a list of strings.
pub fn track_labels(list: &[String]) -> Option<Vec<String>> {
    labels(Some(&json!(list)))
}

fn labels(v: Option<&Value>) -> Option<Vec<String>> {
    let raw: Vec<Value> = match v {
        Some(Value::Array(a)) => a.clone(),
        Some(Value::String(s)) => s.split(',').map(|x| json!(x)).collect(),
        _ => vec![],
    };
    let mut out: Vec<String> = Vec::new();
    for x in &raw {
        if let Some(l) = clean_label(x, 40)
            && !out.iter().any(|o| o.to_lowercase() == l.to_lowercase())
            && out.len() < 10
        {
            out.push(l);
        }
    }
    (!out.is_empty()).then_some(out)
}

fn milestones(v: Option<&Value>) -> Option<Vec<String>> {
    let mut out: Vec<String> = Vec::new();
    for x in v.and_then(Value::as_array).into_iter().flatten() {
        if let Some(m) = clean_label(x, 60)
            && !out.iter().any(|o| o.to_lowercase() == m.to_lowercase())
            && out.len() < 4
        {
            out.push(m);
        }
    }
    (!out.is_empty()).then_some(out)
}

/// `<noteId>`, `#<shape>`, `#<n>:<shape>` or `<noteId>#<shape>`.
pub fn track_ref(v: Option<&Value>) -> Option<String> {
    let t = js_trim(v?.as_str()?);
    let (note, rest) = match t.find('#') {
        Some(i) => (&t[..i], Some(&t[i + 1..])),
        None => (t, None),
    };
    let note_ok = note.is_empty() || is_safe_id(note);
    let shape = match rest {
        None => None,
        Some(r) => {
            let (num, shape) = match r.split_once(':') {
                Some((n, s)) if (1..=4).contains(&n.len()) && n.bytes().all(|c| c.is_ascii_digit()) => (Some(n), s),
                Some(_) => return None,
                None => (None, r),
            };
            let _ = num;
            let ok = !shape.is_empty() && shape.chars().count() <= 80 && !shape.chars().any(|c| c.is_whitespace() || ",#:".contains(c));
            if !ok {
                return None;
            }
            Some(shape)
        }
    };
    (note_ok && (!note.is_empty() || shape.is_some())).then(|| t.to_string())
}

fn track_refs(v: Option<&Value>) -> Option<Vec<String>> {
    let mut out: Vec<String> = Vec::new();
    for x in v.and_then(Value::as_array).into_iter().flatten() {
        if let Some(r) = track_ref(Some(x))
            && !out.contains(&r)
        {
            out.push(r);
        }
    }
    out.truncate(20);
    (!out.is_empty()).then_some(out)
}

fn plain_char(c: char) -> bool {
    c.is_alphabetic() || c.is_numeric() || "_@+.,=()[]&'#%!~-".contains(c)
}

/// core `cleanSourcePath` with spaces allowed inside a name.
pub fn clean_source_path(p: &str) -> Option<String> {
    let t = js_trim(p);
    let t = t.strip_prefix("./").or_else(|| t.strip_prefix('.').filter(|r| r.starts_with('/'))).unwrap_or(t);
    let path = t.trim_start_matches('/');
    if path.is_empty() || len16(path) > 300 {
        return None;
    }
    for seg in path.split('/') {
        let chars: Vec<char> = seg.chars().collect();
        let ok = !chars.is_empty() && plain_char(chars[0]) && plain_char(*chars.last().expect("a char")) && chars.iter().all(|c| plain_char(*c) || *c == ' ');
        if !ok || seg == ".." || seg == "." {
            return None;
        }
    }
    Some(path.to_string())
}

pub(crate) fn track_file(v: &Value) -> Option<String> {
    let t = js_trim(v.as_str()?);
    let folder = t.ends_with('/');
    let path = clean_source_path(t.trim_end_matches('/'))?;
    (len16(&path) + usize::from(folder) <= 300).then(|| format!("{path}{}", if folder { "/" } else { "" }))
}

pub(crate) fn track_files(v: Option<&Value>) -> Option<Vec<String>> {
    let mut out: Vec<String> = Vec::new();
    for x in v.and_then(Value::as_array).into_iter().flatten() {
        if let Some(f) = track_file(x)
            && !out.contains(&f)
            && out.len() < 20
        {
            out.push(f);
        }
    }
    (!out.is_empty()).then_some(out)
}

/// A relative path that stays inside the canvas folder.
pub fn is_safe_rel_path(v: &str) -> bool {
    if v.is_empty() || len16(v) > 255 || v.starts_with('/') || v.contains('\\') || v.contains('\0') {
        return false;
    }
    let b = v.as_bytes();
    if b.len() >= 2 && b[0].is_ascii_alphabetic() && b[1] == b':' {
        return false;
    }
    v.split('/').all(|s| !s.is_empty() && s != "." && s != "..")
}

// --- Decode ---

fn without_ink(raw: &Map<String, Value>) -> Map<String, Value> {
    raw.iter().filter(|(k, _)| *k != "ink").map(|(k, v)| (k.clone(), v.clone())).collect()
}

/// `decodeManifest`.
pub fn decode_manifest(raw: &Value, fallback: &str) -> Result<Map<String, Value>, String> {
    let Some(raw) = raw.as_object() else {
        return Err("canvas.json must be a JSON object".into());
    };
    let vp = obj(raw.get("viewport"));
    let ov = obj(raw.get("overrides"));
    let mut m = without_ink(raw);
    m.insert("format".into(), jnum(num(raw.get("format"), 1.0)));
    m.insert("id".into(), json!(id_of(raw.get("id"))));
    m.insert("title".into(), json!(str_of(raw.get("title"), DEFAULT_TITLE)));
    m.insert("createdAt".into(), json!(date(raw.get("createdAt"), fallback)));
    m.insert("updatedAt".into(), json!(date(raw.get("updatedAt"), fallback)));
    m.insert("isPinned".into(), json!(bool_of(raw.get("isPinned"), false)));
    let mut viewport = vp.clone();
    viewport.insert("centerX".into(), jnum(num(vp.get("centerX"), 0.0)));
    viewport.insert("centerY".into(), jnum(num(vp.get("centerY"), 0.0)));
    viewport.insert("zoom".into(), jnum(num(vp.get("zoom"), 1.0)));
    m.insert("viewport".into(), Value::Object(viewport));
    for k in ["accentColorHex", "backgroundStyleRaw", "canvasColorHex"] {
        put(&mut m, k, opt_str(raw.get(k)));
    }
    let mut overrides = ov.clone();
    for k in ["mathAngleMode", "blockShadows", "snapToGrid", "pushNodes"] {
        put(&mut overrides, k, opt_str(ov.get(k)));
    }
    m.insert("overrides".into(), Value::Object(overrides));
    type Decode<'a> = &'a dyn Fn(&Map<String, Value>) -> Map<String, Value>;
    let list = |k: &str, f: Decode| -> Value {
        Value::Array(
            raw.get(k)
                .and_then(Value::as_array)
                .map(|a| a.iter().filter_map(Value::as_object).map(|o| Value::Object(f(o))).collect())
                .unwrap_or_default(),
        )
    };
    m.insert("groups".into(), list("groups", &|g| decode_group(g, fallback)));
    m.insert("blocks".into(), list("blocks", &|b| decode_block(b, fallback)));
    Ok(m)
}

fn decode_group(raw: &Map<String, Value>, fallback: &str) -> Map<String, Value> {
    let mut g = raw.clone();
    g.insert("id".into(), json!(id_of(raw.get("id"))));
    g.insert("title".into(), json!(str_of(raw.get("title"), "")));
    g.insert("accentColorHex".into(), json!(str_of(raw.get("accentColorHex"), "")));
    g.insert("createdAt".into(), json!(date(raw.get("createdAt"), fallback)));
    let members: Vec<Value> = raw
        .get("memberIDs")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter(|v| v.as_str().is_some_and(is_safe_id)).cloned().collect())
        .unwrap_or_default();
    g.insert("memberIDs".into(), Value::Array(members));
    g
}

/// `decodeBlock`.
pub fn decode_block(raw: &Map<String, Value>, fallback: &str) -> Map<String, Value> {
    let st = obj(raw.get("style"));
    let mut b = without_ink(raw);
    b.insert("id".into(), json!(id_of(raw.get("id"))));
    b.insert("type".into(), json!(str_of(raw.get("type"), TEXT_NODE)));
    for (k, d) in [("x", 0.0), ("y", 0.0), ("w", 280.0), ("h", 0.0)] {
        b.insert(k.into(), jnum(num(raw.get(k), d)));
    }
    b.insert("z".into(), jnum(num(raw.get("z"), 0.0).trunc()));
    b.insert("pinnedToFront".into(), json!(bool_of(raw.get("pinnedToFront"), false)));
    b.insert("createdAt".into(), json!(date(raw.get("createdAt"), fallback)));
    b.insert("updatedAt".into(), json!(date(raw.get("updatedAt"), fallback)));
    b.insert("markdownMode".into(), json!(str_of(raw.get("markdownMode"), "auto")));
    let mut style = st.clone();
    for k in ["accentHex", "backgroundHex", "fontFamily", "borderStyle"] {
        put(&mut style, k, opt_str(st.get(k)));
    }
    for k in ["hideHeader", "isLocked", "isCollapsed"] {
        style.insert(k.into(), json!(bool_of(st.get(k), false)));
    }
    b.insert("style".into(), Value::Object(style));
    put(
        &mut b,
        "content",
        raw.get("content").and_then(Value::as_str).filter(|c| is_safe_rel_path(c)).map(|c| json!(c)),
    );
    b.remove("text");
    put(&mut b, "file", raw.get("file").filter(|f| f.is_object()).cloned());
    put(
        &mut b,
        "state",
        raw.get("state")
            .and_then(Value::as_str)
            .filter(|s| ["not-planned", "planned", "in-progress", "done"].contains(s))
            .map(|s| json!(s)),
    );
    put(&mut b, "start", track_date(raw.get("start")).map(Value::from));
    put(&mut b, "due", track_date(raw.get("due")).map(Value::from));
    put(&mut b, "owner", owner(raw.get("owner")).map(Value::from));
    put(&mut b, "priority", track_priority(raw.get("priority")).map(Value::from));
    put(&mut b, "estimate", track_estimate(raw.get("estimate")).map(jnum));
    put(&mut b, "labels", labels(raw.get("labels")).map(|l| json!(l)));
    put(&mut b, "milestones", milestones(raw.get("milestones")).map(|l| json!(l)));
    put(&mut b, "parent", track_ref(raw.get("parent")).map(Value::from));
    put(&mut b, "blockedBy", track_refs(raw.get("blockedBy")).map(|l| json!(l)));
    put(&mut b, "files", track_files(raw.get("files")).map(|l| json!(l)));
    let lens = raw
        .get("lens")
        .and_then(Value::as_object)
        .and_then(|l| l.get("canvas"))
        .and_then(Value::as_str)
        .filter(|c| is_safe_id(c));
    put(&mut b, "lens", lens.map(|c| json!({ "canvas": c })));
    if let Some(t) = raw.get("text").and_then(Value::as_object) {
        let mut text = t.clone();
        put(&mut text, "title", opt_str(t.get("title")));
        put(&mut text, "customWidth", opt_num(t.get("customWidth")).map(jnum));
        put(&mut text, "customHeight", opt_num(t.get("customHeight")).map(jnum));
        b.insert("text".into(), Value::Object(text));
    }
    b
}

// --- Bodies and pages ---

pub fn normalize_newlines(s: &str) -> String {
    s.replace("\r\n", "\n").replace('\r', "\n")
}

fn page_line(line: &str) -> bool {
    let t = line.trim_matches(|c| c == ' ' || c == '\t');
    let Some(inner) = t.strip_prefix("<!--").and_then(|r| r.strip_suffix("-->")) else {
        return false;
    };
    js_trim(inner) == "page" && inner.trim_matches(|c: char| c.is_whitespace()) == "page"
}

pub fn split_pages(md: &str) -> Vec<String> {
    let mut pages = Vec::new();
    let mut current: Vec<&str> = Vec::new();
    let text = normalize_newlines(md);
    for line in text.split('\n') {
        if page_line(line) {
            pages.push(current.join("\n"));
            current.clear();
        } else {
            current.push(line);
        }
    }
    pages.push(current.join("\n"));
    pages
}

pub fn join_pages(pages: &[String]) -> String {
    pages.join(&format!("\n{PAGE_BREAK}\n"))
}

/// Where a node's body is read from: its `content` path, else `text/<id>.md` (notes) or `files/<id>.json` (files).
pub fn body_path(b: &Map<String, Value>) -> Option<String> {
    b.get("content").and_then(Value::as_str).map(str::to_string).or_else(|| default_content_path(b))
}

pub fn default_content_path(b: &Map<String, Value>) -> Option<String> {
    let id = b.get("id").and_then(Value::as_str)?;
    match b.get("type").and_then(Value::as_str) {
        Some(TEXT_NODE) => Some(format!("text/{id}.md")),
        Some(FILE_NODE) => Some(format!("files/{id}.json")),
        _ => None,
    }
}

pub fn is_text(b: &Map<String, Value>) -> bool {
    b.get("type").and_then(Value::as_str) == Some(TEXT_NODE)
}

// --- Canonical encode ---

fn cmp_str(a: &Value, b: &Value) -> std::cmp::Ordering {
    let s = |v: &Value| v.as_str().unwrap_or("").encode_utf16().collect::<Vec<u16>>();
    s(a).cmp(&s(b))
}

/// `canonicalManifest`: notes get their `content` path; blocks by z, then created, then id; groups by created, then id.
pub fn canonical_manifest(m: &Map<String, Value>) -> Map<String, Value> {
    let mut out = m.clone();
    let mut blocks: Vec<Map<String, Value>> = m
        .get("blocks")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_object)
        .cloned()
        .collect();
    for b in &mut blocks {
        if is_text(b) {
            let p = default_content_path(b);
            put(b, "content", p.map(Value::from));
        }
    }
    blocks.sort_by(|a, b| {
        let z = |x: &Map<String, Value>| x.get("z").and_then(Value::as_f64).unwrap_or(0.0);
        z(a).partial_cmp(&z(b))
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| cmp_str(&a["createdAt"], &b["createdAt"]))
            .then_with(|| cmp_str(&a["id"], &b["id"]))
    });
    let mut groups: Vec<Value> = m.get("groups").and_then(Value::as_array).cloned().unwrap_or_default();
    groups.sort_by(|a, b| cmp_str(&a["createdAt"], &b["createdAt"]).then_with(|| cmp_str(&a["id"], &b["id"])));
    out.insert("format".into(), json!(1));
    out.insert("blocks".into(), Value::Array(blocks.into_iter().map(Value::Object).collect()));
    out.insert("groups".into(), Value::Array(groups));
    out
}

pub fn encode_manifest(m: &Map<String, Value>) -> String {
    stable_stringify(&Value::Object(canonical_manifest(m)))
}

/// What a FolderDoc writes, in one string: the fingerprint's input.
pub fn canonical_content(doc: &FolderDoc) -> String {
    let mut out = encode_manifest(&doc.manifest);
    for (id, body) in &doc.bodies {
        out.push('\0');
        out.push_str(id);
        out.push('\0');
        out.push_str(body);
    }
    out
}

pub fn fingerprint(doc: &FolderDoc) -> String {
    Sha256::digest(canonical_content(doc).as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

/// `newManifest`.
pub fn new_manifest(title: &str, now: &str) -> Map<String, Value> {
    decode_manifest(&json!({ "id": new_id(), "title": title, "createdAt": now, "updatedAt": now }), now).expect("an object")
}

/// A canvas folder's blocks.
pub fn blocks(m: &Map<String, Value>) -> Vec<&Map<String, Value>> {
    m.get("blocks")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_object)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates_read_as_v8_reads_them() {
        assert_eq!(js_date_ms("2026-12-01T10:00:00Z"), Some(1_796_119_200_000));
        assert_eq!(js_date_ms("2026-12-01T10:00:00.5+02:00"), Some(1_796_119_200_000 - 7_200_000 + 500));
        assert_eq!(js_date_ms("2026-12-01"), Some(1_796_083_200_000));
        assert_eq!(js_date_ms("2026"), Some(days_from_civil(2026, 1, 1) * 86_400_000));
        assert_eq!(js_date_ms("Tue, 01 Dec 2026 10:00:00 GMT"), Some(1_796_119_200_000));
        assert_eq!(js_date_ms("nope"), None);
        assert_eq!(date(Some(&json!(1_796_119_200_123i64)), "F"), "2026-12-01T10:00:00Z");
        assert_eq!(date(Some(&json!(true)), "F"), "F");
    }

    #[test]
    fn tracking_facts_are_cleaned_as_core_cleans_them() {
        assert_eq!(track_date(Some(&json!(" 2026-02-28T10:00Z "))), Some("2026-02-28".into()));
        assert_eq!(track_date(Some(&json!("2026-02-30"))), None);
        assert_eq!(track_priority(Some(&json!(" Very_High "))), Some("very-high".into()));
        assert_eq!(track_estimate(Some(&json!("2.345"))), Some(2.35));
        assert_eq!(track_estimate(Some(&json!(10001))), None);
        assert_eq!(labels(Some(&json!("a, A ,b\nc"))), Some(vec!["a".into(), "b c".into()]));
        assert_eq!(track_ref(Some(&json!("N1#2:shape"))), Some("N1#2:shape".into()));
        assert_eq!(track_ref(Some(&json!("#"))), None);
        assert_eq!(
            track_files(Some(&json!(["./src/a b.ts", "src/", "../x", " src/a b.ts"]))),
            Some(vec!["src/a b.ts".into(), "src/".into()])
        );
    }

    #[test]
    fn a_manifest_decodes_forgivingly_and_encodes_canonically() {
        let raw = json!({
            "id": "C1", "title": "Plan", "ink": [1], "extra": { "b": 1, "a": 2 },
            "viewport": { "zoom": "2" },
            "blocks": [
                { "id": "B", "z": 2.7, "w": "300", "text": { "title": "T", "customWidth": "x" }, "owner": "  Ann   Lee ", "content": "../x", "style": { "isLocked": "true" } },
                { "id": "A", "type": "file", "content": "files/a.png", "createdAt": "2026-01-01T00:00:00.999Z" },
                "junk"
            ],
            "groups": [ { "memberIDs": ["A", "a b"] } ]
        });
        let m = decode_manifest(&raw, "2026-12-01T10:00:00Z").unwrap();
        let text = encode_manifest(&m);
        let v: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(v["blocks"][0]["id"], "A", "z order");
        assert_eq!(v["blocks"][1]["content"], "text/B.md");
        assert_eq!(v["blocks"][1]["z"], 2);
        assert_eq!(v["blocks"][1]["w"], 300);
        assert_eq!(v["blocks"][1]["text"], json!({ "title": "T" }));
        assert_eq!(v["blocks"][1]["owner"], "Ann Lee");
        assert_eq!(v["blocks"][1]["style"]["isLocked"], true);
        assert_eq!(v["blocks"][0]["createdAt"], "2026-01-01T00:00:00Z");
        assert_eq!(v["groups"][0]["memberIDs"], json!(["A"]));
        assert_eq!(v["viewport"], json!({ "centerX": 0, "centerY": 0, "zoom": 2 }));
        assert!(v.get("ink").is_none());
        assert!(text.contains("\"extra\": {\n    \"a\": 2,\n    \"b\": 1\n  }"));
        assert!(text.ends_with("}\n"));
        let doc = FolderDoc {
            manifest: m,
            bodies: [("B".to_string(), "hi".to_string())].into(),
        };
        assert_eq!(fingerprint(&doc).len(), 64);
    }

    #[test]
    fn encoding_is_stable_across_decode_and_the_content_changes_with_any_body() {
        let mut m = new_manifest("Stable", "2026-01-01T00:00:00Z");
        m.insert("blocks".into(), json!([{ "id": "A", "text": { "title": "T" } }]));
        let m = decode_manifest(&Value::Object(m), "2026-01-01T00:00:00Z").unwrap();
        let once = encode_manifest(&m);
        let again = decode_manifest(&serde_json::from_str::<Value>(&once).unwrap(), "2026-01-01T00:00:00Z").unwrap();
        assert_eq!(encode_manifest(&again), once);
        let doc = |body: &str| FolderDoc {
            manifest: m.clone(),
            bodies: [("A".to_string(), body.to_string())].into(),
        };
        assert_ne!(canonical_content(&doc("one")), canonical_content(&doc("two")));
        assert_ne!(fingerprint(&doc("one")), fingerprint(&doc("two")));
    }

    #[test]
    fn pages_split_at_page_lines() {
        assert_eq!(split_pages("a\r\n <!--  page --> \nb"), vec!["a", "b"]);
        assert_eq!(split_pages(""), vec![""]);
        assert_eq!(join_pages(&["a".into(), "b".into()]), "a\n<!-- page -->\nb");
    }
}
