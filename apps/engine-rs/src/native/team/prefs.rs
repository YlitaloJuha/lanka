//! A person's look (`team/look.ts`, prefs `look` and `lookAt`) and getting started (`team/onboarding.ts`, prefs
//! `onboarding`) in their personal doc, with the checks Fastify's ajv makes on each body: strings coerced, enums and
//! patterns, `anyOf` errors joined as it joins them.

use crate::native::Engine;
use crate::native::body::{self, Fail, Field, reply};
use crate::native::canvas::doc::{any_of, value_of};
use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::Response;
use serde_json::{Map, Value, json};
use std::sync::Arc;
use yrs::{Any, Map as _, MapRef, Out, Transact};

type Shared = State<Arc<Engine>>;

const THEMES: [&str; 4] = ["system", "light", "dark", "black"];
const SURFACES: [&str; 8] = ["cool", "neutral", "warm", "ocean", "forest", "clay", "rose", "plum"];
const PATTERNS: [&str; 5] = ["dots", "lines", "graph", "cross", "none"];
const PARTS: [&str; 4] = ["canvas", "notes", "windows", "frame"];
const LANKA_BLUE: &str = "#1f57e0";
const COLOUR: &str = "^#[0-9a-fA-F]{6}$";
const STEPS: [&str; 9] = ["canvas", "tour", "note", "diagram", "track", "features", "comment", "changes", "ask"];
const TIPS: [&str; 7] = ["canvas", "select", "diagram", "features", "changes", "comments", "agents"];
const ORIGIN_ME: &str = "lanka:me";

fn is_colour(s: &str) -> bool {
    s.len() == 7 && s.starts_with('#') && s[1..].bytes().all(|b| b.is_ascii_hexdigit())
}

const OPACITY_MIN: f64 = 30.0;
const OPACITY_MAX: f64 = 100.0;
const OPACITY_DEFAULT: f64 = 100.0;
const GRAIN_DEFAULT: i64 = 50;
const GAP_MIN: f64 = 8.0;
const GAP_MAX: f64 = 64.0;
const GAP_DEFAULT: i64 = 26;
const STRENGTH_DEFAULT: i64 = 50;
const GLOW_SIZE_MIN: f64 = 10.0;

fn clamp(v: Option<&Value>, min: f64, max: f64) -> Option<i64> {
    v.and_then(Value::as_f64).filter(|n| n.is_finite()).map(|n| n.clamp(min, max).round() as i64)
}

/// core `cleanGlow`: four corners, each a colour, size and strength, or none.
fn clean_glow(v: Option<&Value>) -> Option<Value> {
    let raw = v?.as_object()?;
    let corners = raw.get("corners")?.as_array().filter(|c| c.len() == 4)?;
    let mut out = Vec::new();
    for c in corners {
        let c = c.as_object()?;
        let colour = c.get("colour")?.as_str().filter(|s| is_colour(s))?.to_lowercase();
        let size = clamp(c.get("size"), GLOW_SIZE_MIN, 100.0)?;
        let strength = clamp(c.get("strength"), 0.0, 100.0)?;
        out.push(json!({ "colour": colour, "size": size, "strength": strength }));
    }
    let turn = raw
        .get("rotate")
        .and_then(Value::as_f64)
        .filter(|n| n.is_finite())
        .map_or(0, |n| n.round() as i64);
    Some(json!({ "corners": out, "rotate": turn.rem_euclid(360) }))
}

/// core `cleanLook`: only what's valid, lower case, with what is the default anyway left out.
pub fn clean_look(v: &Value) -> Value {
    let Some(raw) = v.as_object() else { return json!({}) };
    let text = |k: &str| raw.get(k).and_then(Value::as_str);
    let colour = |k: &str| text(k).filter(|s| is_colour(s)).map(str::to_lowercase);
    let pick = |k: &str, list: &[&str], default: &str| text(k).filter(|s| list.contains(s) && *s != default).map(str::to_string);
    let mut parts = Map::new();
    if let Some(given) = raw.get("parts").and_then(Value::as_object) {
        for part in PARTS {
            let Some(value) = given.get(part).and_then(Value::as_str) else { continue };
            if is_colour(value) {
                parts.insert(part.into(), json!(value.to_lowercase()));
            } else if SURFACES.contains(&value) {
                parts.insert(part.into(), json!(value));
            }
        }
    }
    let (tint, accent) = (colour("tint"), colour("accent"));
    let mut out = Map::new();
    if let Some(t) = pick("theme", &THEMES, "system") {
        out.insert("theme".into(), json!(if t == "black" { "dark" } else { &t }));
    }
    if let Some(a) = accent.filter(|a| a != LANKA_BLUE) {
        out.insert("accent".into(), json!(a));
    }
    if tint.is_none()
        && let Some(s) = pick("surfaces", &SURFACES, "cool")
    {
        out.insert("surfaces".into(), json!(s));
    }
    if let Some(t) = tint {
        out.insert("tint".into(), json!(t));
    }
    if let Some(p) = pick("pattern", &PATTERNS, "dots") {
        out.insert("pattern".into(), json!(p));
    }
    if !parts.is_empty() {
        out.insert("parts".into(), Value::Object(parts));
    }
    if let Some(g) = clean_glow(raw.get("glow")) {
        out.insert("glow".into(), g);
    }
    if let Some(o) = clamp(raw.get("opacity"), OPACITY_MIN, OPACITY_MAX).filter(|o| *o as f64 != OPACITY_DEFAULT) {
        out.insert("opacity".into(), json!(o));
    }
    if let Some(g) = clamp(raw.get("grain"), 0.0, 100.0).filter(|g| *g != GRAIN_DEFAULT) {
        out.insert("grain".into(), json!(g));
    }
    if let Some(g) = clamp(raw.get("patternGap"), GAP_MIN, GAP_MAX).filter(|g| *g != GAP_DEFAULT) {
        out.insert("patternGap".into(), json!(g));
    }
    if let Some(s) = clamp(raw.get("patternStrength"), 0.0, 100.0).filter(|s| *s != STRENGTH_DEFAULT) {
        out.insert("patternStrength".into(), json!(s));
    }
    if let Some(g) = clamp(raw.get("canvasGrain"), 0.0, 100.0).filter(|g| *g != 0) {
        out.insert("canvasGrain".into(), json!(g));
    }
    Value::Object(out)
}

// --- The checks ---

fn not_one_of(at: &str) -> String {
    format!("{at} must be equal to one of the allowed values")
}

/// ajv's coercion to a string: scalars, and a one-item array's item.
fn as_string(v: &Value) -> Option<String> {
    match v {
        Value::String(s) => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        Value::Bool(b) => Some(b.to_string()),
        Value::Null => Some(String::new()),
        Value::Array(a) if a.len() == 1 => as_string(&a[0]),
        _ => None,
    }
}

fn enum_field(v: &Value, at: &str, list: &[&str]) -> Result<Value, Fail> {
    let s = as_string(v).ok_or_else(|| Fail::invalid(format!("{at} must be string")))?;
    if list.contains(&s.as_str()) {
        Ok(json!(s))
    } else {
        Err(Fail::invalid(not_one_of(at)))
    }
}

fn colour_field(v: &Value, at: &str) -> Result<Value, Fail> {
    let s = as_string(v).ok_or_else(|| Fail::invalid(format!("{at} must be string")))?;
    if is_colour(&s) {
        Ok(json!(s))
    } else {
        Err(Fail::invalid(format!("{at} must match pattern \"{COLOUR}\"")))
    }
}

/// `{ anyOf: [COLOUR, SURFACE] }`: the first branch coerces what the second then reads.
fn colour_or_surface(v: &Value, at: &str) -> Result<Value, Fail> {
    let Some(s) = as_string(v) else {
        return Err(Fail::invalid(format!(
            "{at} must be string, {at} must be string, {at} must match a schema in anyOf"
        )));
    };
    if is_colour(&s) || SURFACES.contains(&s.as_str()) {
        return Ok(json!(s));
    }
    Err(Fail::invalid(format!(
        "{at} must match pattern \"{COLOUR}\", {at} must be equal to one of the allowed values, {at} must match a schema in anyOf"
    )))
}

fn object_of<'a>(v: &'a Value, at: &str) -> Result<&'a Map<String, Value>, Fail> {
    v.as_object().ok_or_else(|| Fail::invalid(format!("{at} must be object")))
}

fn number_field(v: &Value, at: &str) -> Result<Value, Fail> {
    match v.as_f64() {
        Some(n) if n.is_finite() => Ok(v.clone()),
        _ => Err(Fail::invalid(format!("{at} must be number"))),
    }
}

fn glow_field(v: &Value, at: &str) -> Result<Value, Fail> {
    let obj = object_of(v, at)?;
    if obj.keys().any(|k| k != "corners" && k != "rotate") {
        return Err(Fail::invalid(format!("{at} must NOT have additional properties")));
    }
    let corners = match obj.get("corners") {
        Some(Value::Array(c)) if c.len() == 4 => c,
        _ => return Err(Fail::invalid(format!("{at}/corners must be an array of 4 items"))),
    };
    for (i, c) in corners.iter().enumerate() {
        let at = format!("{at}/corners/{i}");
        let c = object_of(c, &at)?;
        colour_field(c.get("colour").unwrap_or(&Value::Null), &format!("{at}/colour"))?;
        number_field(c.get("size").unwrap_or(&Value::Null), &format!("{at}/size"))?;
        number_field(c.get("strength").unwrap_or(&Value::Null), &format!("{at}/strength"))?;
    }
    if let Some(r) = obj.get("rotate") {
        number_field(r, &format!("{at}/rotate"))?;
    }
    Ok(v.clone())
}

fn check_look(v: &Value) -> Result<Value, Fail> {
    let obj = object_of(v, "body")?;
    let known = [
        "theme",
        "accent",
        "surfaces",
        "tint",
        "pattern",
        "parts",
        "glow",
        "opacity",
        "grain",
        "patternGap",
        "patternStrength",
        "canvasGrain",
    ];
    if obj.keys().any(|k| !known.contains(&k.as_str())) {
        return Err(Fail::invalid("body must NOT have additional properties".into()));
    }
    let mut out = obj.clone();
    for (key, value) in obj {
        let at = format!("body/{key}");
        let checked = match key.as_str() {
            "theme" => enum_field(value, &at, &THEMES)?,
            "surfaces" => enum_field(value, &at, &SURFACES)?,
            "pattern" => enum_field(value, &at, &PATTERNS)?,
            "accent" | "tint" => colour_field(value, &at)?,
            "opacity" | "grain" | "patternGap" | "patternStrength" | "canvasGrain" => number_field(value, &at)?,
            "glow" => glow_field(value, &at)?,
            _ => {
                let parts = object_of(value, &at)?;
                if parts.keys().any(|k| !PARTS.contains(&k.as_str())) {
                    return Err(Fail::invalid(format!("{at} must NOT have additional properties")));
                }
                let mut checked = parts.clone();
                for (p, pv) in parts {
                    checked.insert(p.clone(), colour_or_surface(pv, &format!("{at}/{p}"))?);
                }
                Value::Object(checked)
            }
        };
        out.insert(key.clone(), checked);
    }
    Ok(Value::Object(out))
}

/// `{ type: 'array', maxItems: 20, items: { enum } }` with ajv's array coercion.
fn list_field(v: &Value, at: &str, list: &[&str]) -> Result<Vec<String>, Fail> {
    let items = match v {
        Value::Array(a) => a.clone(),
        Value::Object(_) => return Err(Fail::invalid(format!("{at} must be array"))),
        other => vec![other.clone()],
    };
    if items.len() > 20 {
        return Err(Fail::invalid(format!("{at} must NOT have more than 20 items")));
    }
    items
        .iter()
        .enumerate()
        .map(|(i, x)| match x.as_str().filter(|s| list.contains(s)) {
            Some(s) => Ok(s.to_string()),
            None => Err(Fail::invalid(not_one_of(&format!("{at}/{i}")))),
        })
        .collect()
}

#[derive(Default)]
struct Patch {
    done: Option<Vec<String>>,
    tips: Option<Vec<String>>,
    hidden: Option<bool>,
    tips_off: Option<bool>,
    reset_tips: bool,
    tour: Option<Value>,
}

fn check_onboarding(v: &Value) -> Result<Patch, Fail> {
    let obj = object_of(v, "body")?;
    let known = ["done", "tips", "hidden", "tipsOff", "resetTips", "tour"];
    if obj.keys().any(|k| !known.contains(&k.as_str())) {
        return Err(Fail::invalid("body must NOT have additional properties".into()));
    }
    let mut p = Patch::default();
    let boolean = |k: &str| -> Result<Option<bool>, Fail> {
        let Some(v) = obj.get(k) else { return Ok(None) };
        let b = body::check_field(v, &format!("body/{k}"), &Field::Bool)?;
        Ok(b.as_bool())
    };
    for key in known {
        let Some(value) = obj.get(key) else { continue };
        let at = format!("body/{key}");
        match key {
            "done" => p.done = Some(list_field(value, &at, &STEPS)?),
            "tips" => p.tips = Some(list_field(value, &at, &TIPS)?),
            "hidden" => p.hidden = boolean(key)?,
            "tipsOff" => p.tips_off = boolean(key)?,
            "resetTips" => p.reset_tips = boolean(key)?.unwrap_or(false),
            _ => p.tour = Some(check_tour(value, &at)?),
        }
    }
    Ok(p)
}

fn check_tour(v: &Value, at: &str) -> Result<Value, Fail> {
    if v.as_str().is_some_and(|s| ["done", "ended", "later"].contains(&s)) {
        return Ok(v.clone());
    }
    let first = not_one_of(at);
    let last = format!("{at} must match a schema in anyOf");
    let refuse = |middle: String| Fail::invalid(format!("{first}, {middle}, {last}"));
    let Some(obj) = v.as_object() else {
        return Err(refuse(format!("{at} must be object")));
    };
    let Some(n) = obj.get("at") else {
        return Err(refuse(format!("{at} must have required property 'at'")));
    };
    if obj.len() > 1 {
        return Err(refuse(format!("{at} must NOT have additional properties")));
    }
    let n = body::check_field(n, &format!("{at}/at"), &Field::Int { min: 0, max: 49 }).map_err(|f| refuse(f.message))?;
    Ok(json!({ "at": n }))
}

// --- The personal doc ---

fn prefs_map(doc: &yrs::Doc) -> MapRef {
    yrs::Doc::get_or_insert_map(doc, "prefs")
}

fn stored(doc: &yrs::Doc, key: &str) -> Option<Value> {
    let prefs = prefs_map(doc);
    let txn = doc.transact();
    match prefs.get(&txn, key)? {
        Out::Any(Any::Undefined) => None,
        Out::Any(a) => Some(value_of(&a)),
        _ => None,
    }
}

/// core `readOnboarding`, with `EMPTY_ONBOARDING` for what's missing or unusable.
pub fn read_onboarding(v: Option<Value>) -> Value {
    let Some(r) = v.as_ref().and_then(Value::as_object) else {
        return json!({ "done": [], "tips": [], "hidden": false, "tipsOff": false });
    };
    let strs = |k: &str, list: &[&str]| -> Vec<Value> {
        r.get(k)
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter(|s| s.as_str().is_some_and(|s| list.contains(&s)))
            .cloned()
            .collect()
    };
    let mut out = json!({ "done": strs("done", &STEPS), "tips": strs("tips", &TIPS), "hidden": r.get("hidden") == Some(&json!(true)), "tipsOff": r.get("tipsOff") == Some(&json!(true)) });
    if let Some(t) = r.get("tour").filter(|t| is_tour(t)) {
        out["tour"] = t.clone();
    }
    out
}

fn is_tour(v: &Value) -> bool {
    v.as_str().is_some_and(|s| ["done", "ended", "later"].contains(&s))
        || v.as_object()
            .and_then(|o| o.get("at"))
            .and_then(Value::as_f64)
            .is_some_and(|n| n.fract() == 0.0 && (0.0..50.0).contains(&n))
}

impl Engine {
    fn with_prefs<R>(&self, f: impl FnOnce(&yrs::Doc) -> R) -> R {
        let (shared, _) = self.docs.load(&format!("me:{}", self.person_id()));
        let mut live = shared.lock().expect("doc");
        let out = f(&live.doc);
        live.changed();
        out
    }

    /// `LookStore.get`.
    pub fn look_get(&self) -> Value {
        self.with_prefs(|doc| {
            let look = stored(doc, "look").filter(Value::is_object).map_or_else(|| json!({}), |v| clean_look(&v));
            let at = stored(doc, "lookAt")
                .and_then(|v| v.as_f64())
                .filter(|n| n.is_finite() && *n >= 0.0)
                .unwrap_or(0.0);
            json!({ "look": look, "at": crate::native::canvas::format::jnum(at) })
        })
    }

    /// `LookStore.set`: back to Lanka's own look is a change too, and the time only grows.
    pub fn look_set(&self, look: &Value, now_ms: i64) -> Value {
        let saved = clean_look(look);
        let was = self.look_get()["at"].as_f64().unwrap_or(0.0);
        let at = (now_ms as f64).max(was + 1.0);
        self.with_prefs(|doc| {
            let prefs = prefs_map(doc);
            let mut txn = doc.transact_mut_with(ORIGIN_ME);
            prefs.insert(&mut txn, "look", any_of(&saved));
            prefs.insert(&mut txn, "lookAt", any_of(&json!(at)));
        });
        json!({ "look": saved, "at": crate::native::canvas::format::jnum(at) })
    }

    pub fn onboarding_get(&self) -> Value {
        self.with_prefs(|doc| read_onboarding(stored(doc, "onboarding")))
    }

    /// `OnboardingStore.patch`: steps and tips only ever add up; `resetTips` starts the tips again.
    fn onboarding_patch(&self, p: &Patch) -> Value {
        let s = self.onboarding_get();
        let list = |k: &str| -> Vec<String> { s[k].as_array().into_iter().flatten().filter_map(|x| x.as_str().map(str::to_string)).collect() };
        let union = |mut base: Vec<String>, add: &[String]| {
            for a in add {
                if !base.contains(a) {
                    base.push(a.clone());
                }
            }
            base
        };
        let done = union(list("done"), p.done.as_deref().unwrap_or(&[]));
        let tips = if p.reset_tips {
            vec![]
        } else {
            union(list("tips"), p.tips.as_deref().unwrap_or(&[]))
        };
        let mut next = json!({ "done": done, "tips": tips, "hidden": s["hidden"], "tipsOff": s["tipsOff"] });
        if let Some(h) = p.hidden {
            next["hidden"] = json!(h);
        }
        if p.reset_tips {
            next["tipsOff"] = json!(false);
        } else if let Some(t) = p.tips_off {
            next["tipsOff"] = json!(t);
        }
        if let Some(t) = p.tour.as_ref().or(s.get("tour")) {
            next["tour"] = t.clone();
        }
        let clean = read_onboarding(Some(next));
        self.with_prefs(|doc| {
            let prefs = prefs_map(doc);
            let mut txn = doc.transact_mut_with(ORIGIN_ME);
            prefs.insert(&mut txn, "onboarding", any_of(&clean));
        });
        self.onboarding_get()
    }
}

// --- Routes ---

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as i64)
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> T {
    tokio::task::spawn_blocking(f).await.expect("a blocking task")
}

pub async fn look_read(State(e): Shared) -> Response<Body> {
    blocking(move || reply(200, &e.look_get())).await
}

pub async fn look_save(State(e): Shared, req: Request) -> Response<Body> {
    let (parts, b) = req.into_parts();
    let checked = match body::parse(&parts.headers, b).await.and_then(|v| check_look(&v)) {
        Ok(v) => v,
        Err(f) => return f.reply(),
    };
    blocking(move || {
        let saved = e.look_set(&checked, now_ms());
        e.to_me("look", &saved);
        reply(200, &saved)
    })
    .await
}

pub async fn onboarding_read(State(e): Shared) -> Response<Body> {
    blocking(move || reply(200, &e.onboarding_get())).await
}

pub async fn onboarding_save(State(e): Shared, req: Request) -> Response<Body> {
    let (parts, b) = req.into_parts();
    let patch = match body::parse(&parts.headers, b).await.and_then(|v| check_onboarding(&v)) {
        Ok(p) => p,
        Err(f) => return f.reply(),
    };
    blocking(move || reply(200, &e.onboarding_patch(&patch))).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_look_keeps_only_what_is_valid_and_not_the_default() {
        let look = json!({ "theme": "system", "accent": "#0D7A6E", "surfaces": "warm", "tint": "#AABBCC", "pattern": "dots", "parts": { "canvas": "ocean", "notes": "#336633", "frame": "nope" } });
        assert_eq!(
            clean_look(&look),
            json!({ "accent": "#0d7a6e", "tint": "#aabbcc", "parts": { "canvas": "ocean", "notes": "#336633" } })
        );
        assert_eq!(clean_look(&json!({ "accent": "#1F57E0", "surfaces": "cool" })), json!({}));
        assert_eq!(clean_look(&json!("x")), json!({}));
    }

    #[test]
    fn a_look_keeps_canvas_pattern_gap_strength_and_grain_in_range_and_drops_the_rest() {
        assert_eq!(
            clean_look(&json!({ "patternGap": 40, "patternStrength": 80, "canvasGrain": 30 })),
            json!({ "patternGap": 40, "patternStrength": 80, "canvasGrain": 30 })
        );
        assert_eq!(
            clean_look(&json!({ "patternGap": 2, "patternStrength": -5, "canvasGrain": 900 })),
            json!({ "patternGap": 8, "patternStrength": 0, "canvasGrain": 100 })
        );
        assert_eq!(clean_look(&json!({ "patternGap": 900.4 })), json!({ "patternGap": 64 }));
        assert_eq!(clean_look(&json!({ "patternGap": 26, "patternStrength": 50, "canvasGrain": 0 })), json!({}));
        assert_eq!(
            clean_look(&json!({ "patternGap": "x", "patternStrength": null, "canvasGrain": null })),
            json!({})
        );
        assert!(check_look(&json!({ "patternGap": "x" })).is_err());
        assert!(check_look(&json!({ "patternGap": 30, "patternStrength": 10, "canvasGrain": 5 })).is_ok());
    }

    #[test]
    fn a_look_keeps_glow_opacity_and_grain_in_range_and_drops_the_rest() {
        let c = |col: &str, size: f64, strength: f64| json!({ "colour": col, "size": size, "strength": strength });
        let whole = |col: &str, size: i64, strength: i64| json!({ "colour": col, "size": size, "strength": strength });
        let glow =
            json!({ "corners": [c("#FF0000", 500.0, -4.0), c("#00ff00", 1.0, 250.4), c("#0000ff", 60.0, 80.0), c("#ffff00", 60.0, 80.0)], "rotate": 725 });
        assert_eq!(
            clean_look(&json!({ "glow": glow, "opacity": 300, "grain": 900 })),
            json!({ "glow": { "corners": [whole("#ff0000", 100, 0), whole("#00ff00", 10, 100), whole("#0000ff", 60, 80), whole("#ffff00", 60, 80)], "rotate": 5 }, "grain": 100 })
        );
        let bad = json!({ "corners": [c("red", 60.0, 80.0), c("#00ff00", 60.0, 80.0), c("#0000ff", 60.0, 80.0), c("#ffff00", 60.0, 80.0)], "rotate": 0 });
        assert_eq!(clean_look(&json!({ "glow": bad, "opacity": "x", "grain": null })), json!({}));
        assert_eq!(clean_look(&json!({ "glow": { "corners": [c("#ff0000", 60.0, 80.0)] } })), json!({}));
        assert_eq!(clean_look(&json!({ "opacity": 100, "grain": 50 })), json!({}));
        assert_eq!(clean_look(&json!({ "opacity": 50, "grain": 30 })), json!({ "opacity": 50, "grain": 30 }));
        assert!(check_look(&json!({ "theme": "black" })).is_ok());
        assert_eq!(clean_look(&json!({ "theme": "black" })), json!({ "theme": "dark" }));
        assert_eq!(clean_look(&json!({ "opacity": 3 })), json!({ "opacity": 30 }));
        assert_eq!(clean_look(&json!({ "opacity": 30 })), json!({ "opacity": 30 }));
        assert_eq!(clean_look(&json!({ "opacity": 70, "grain": 0 })), json!({ "opacity": 70, "grain": 0 }));
        assert!(check_look(&json!({ "glow": bad })).is_err());
        assert!(check_look(&json!({ "opacity": "x" })).is_err());
        assert!(check_look(&json!({ "opacity": 60, "grain": 10 })).is_ok());
    }

    #[test]
    fn the_checks_say_what_ajv_says() {
        let msg = |v: Value| check_look(&v).unwrap_err().message;
        assert_eq!(msg(json!({ "accent": "red" })), "body/accent must match pattern \"^#[0-9a-fA-F]{6}$\"");
        assert_eq!(
            msg(json!({ "parts": { "canvas": "x" } })),
            "body/parts/canvas must match pattern \"^#[0-9a-fA-F]{6}$\", body/parts/canvas must be equal to one of the allowed values, body/parts/canvas must match a schema in anyOf"
        );
        assert_eq!(
            check_tour(&json!({ "at": 50 }), "body/tour").unwrap_err().message,
            "body/tour must be equal to one of the allowed values, body/tour/at must be <= 49, body/tour must match a schema in anyOf"
        );
        assert_eq!(
            check_onboarding(&json!({ "done": ["nope"] })).err().map(|f| f.message).as_deref(),
            Some("body/done/0 must be equal to one of the allowed values")
        );
    }
}
