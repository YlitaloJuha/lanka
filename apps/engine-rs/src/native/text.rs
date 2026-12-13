//! JavaScript's ways with strings and ids, where the files and docs must match what the earlier engine writes.

/// `String.prototype.trim`: whitespace and line terminators, U+FEFF too, not U+0085.
pub fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}')
}

/// `s.slice(0, n)` in UTF-16 units.
pub fn slice16(s: &str, n: usize) -> String {
    let units: Vec<u16> = s.encode_utf16().take(n).collect();
    String::from_utf16_lossy(&units)
}

/// core `isSafeId`: `/^[A-Za-z0-9_-]{1,80}$/`.
pub fn is_safe_id(v: &str) -> bool {
    !v.is_empty() && v.len() <= 80 && v.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// core `newId`: an upper-case UUID.
pub fn new_id() -> String {
    uuid::Uuid::new_v4().to_string().to_uppercase()
}

/// core `isoNow`: `toISOString` without the milliseconds.
pub fn iso_now_s() -> String {
    let t = super::db::iso_now();
    format!("{}Z", &t[..19])
}

/// A number as JavaScript's `Number#toString` writes it.
pub fn js_number(f: f64) -> String {
    if f == 0.0 || !f.is_finite() {
        return if f.is_finite() { "0".into() } else { "null".into() };
    }
    let a = f.abs();
    if (1e-6..1e21).contains(&a) {
        return format!("{f}");
    }
    let e = format!("{f:e}");
    match e.split_once('e') {
        Some((m, x)) if !x.starts_with('-') => format!("{m}e+{x}"),
        _ => e,
    }
}

/// JavaScript's key order for an object: array-index keys first, ascending, then the rest as they come.
fn js_key_order(keys: &mut [&String], sort_rest: bool) {
    let index = |k: &str| {
        (k == "0" || (!k.starts_with('0') && !k.is_empty() && k.len() < 11 && k.bytes().all(|b| b.is_ascii_digit())))
            .then(|| k.parse::<u64>().ok())
            .flatten()
            .filter(|n| *n < u32::MAX as u64)
    };
    keys.sort_by(|a, b| match (index(a), index(b)) {
        (Some(x), Some(y)) => x.cmp(&y),
        (Some(_), None) => std::cmp::Ordering::Less,
        (None, Some(_)) => std::cmp::Ordering::Greater,
        (None, None) if sort_rest => a.encode_utf16().cmp(b.encode_utf16()),
        (None, None) => std::cmp::Ordering::Equal,
    });
}

fn write_json(v: &serde_json::Value, indent: Option<&str>, depth: usize, sort: bool, out: &mut String) {
    use serde_json::Value;
    let pad = |d: usize, out: &mut String| {
        if let Some(i) = indent {
            out.push('\n');
            for _ in 0..d {
                out.push_str(i);
            }
        }
    };
    match v {
        Value::Null => out.push_str("null"),
        Value::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        Value::Number(n) => match (n.as_i64(), n.as_f64()) {
            (Some(i), _) if i.unsigned_abs() < (1u64 << 53) => out.push_str(&i.to_string()),
            (_, Some(f)) => out.push_str(&js_number(f)),
            _ => out.push_str(&n.to_string()),
        },
        Value::String(s) => out.push_str(&serde_json::to_string(s).expect("a string")),
        Value::Array(a) => {
            if a.is_empty() {
                out.push_str("[]");
                return;
            }
            out.push('[');
            for (i, x) in a.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                pad(depth + 1, out);
                write_json(x, indent, depth + 1, sort, out);
            }
            pad(depth, out);
            out.push(']');
        }
        Value::Object(m) => {
            if m.is_empty() {
                out.push_str("{}");
                return;
            }
            let mut keys: Vec<&String> = m.keys().collect();
            js_key_order(&mut keys, sort);
            out.push('{');
            for (i, k) in keys.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                pad(depth + 1, out);
                out.push_str(&serde_json::to_string(k).expect("a key"));
                out.push_str(if indent.is_some() { ": " } else { ":" });
                write_json(&m[*k], indent, depth + 1, sort, out);
            }
            pad(depth, out);
            out.push('}');
        }
    }
}

/// core `stableStringify`: `JSON.stringify(v, sorted keys, 2)` and a trailing newline.
pub fn stable_stringify(v: &serde_json::Value) -> String {
    let mut out = String::new();
    write_json(v, Some("  "), 0, true, &mut out);
    out.push('\n');
    out
}

/// `JSON.stringify(v)` (keys as they come, numbers as JavaScript writes them).
pub fn js_stringify(v: &serde_json::Value) -> String {
    let mut out = String::new();
    write_json(v, None, 0, false, &mut out);
    out
}

/// `JSON.stringify(v, null, 2)`.
pub fn js_stringify_pretty(v: &serde_json::Value) -> String {
    let mut out = String::new();
    write_json(v, Some("  "), 0, false, &mut out);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn strings_as_javascript_has_them() {
        assert_eq!(js_trim("\u{feff} a b\u{3000}\n"), "a b");
        assert_eq!(js_trim("\u{85}a"), "\u{85}a");
        assert_eq!(slice16("a😀b", 2), "a\u{fffd}");
        assert!(is_safe_id("A-b_9") && !is_safe_id("a b") && !is_safe_id("") && !is_safe_id(&"x".repeat(81)));
        assert_eq!(new_id().len(), 36);
        let id = new_id();
        assert_eq!(id, id.to_uppercase());
        assert!(iso_now_s().ends_with('Z') && iso_now_s().len() == 20);
    }

    #[test]
    fn numbers_as_javascript_writes_them() {
        for (f, js) in [
            (280.0, "280"),
            (-0.0, "0"),
            (0.1, "0.1"),
            (1e21, "1e+21"),
            (1.5e-7, "1.5e-7"),
            (123456789012345680000.0, "123456789012345680000"),
            (2.5, "2.5"),
            (1e-6, "0.000001"),
        ] {
            assert_eq!(js_number(f), js, "{f}");
        }
        assert_eq!(
            js_stringify(&json!({ "w": 280.0, "b": [1, "x"], "a": null })),
            r#"{"w":280,"b":[1,"x"],"a":null}"#
        );
    }

    #[test]
    fn stable_stringify_sorts_keys_as_core_does() {
        let v = json!({ "name": "P", "id": "x", "host": { "url": "u", "role": "editor" }, "10": 1, "2": 2, "b": [ { "z": 1, "a": 2 } ] });
        assert_eq!(
            stable_stringify(&v),
            "{\n  \"2\": 2,\n  \"10\": 1,\n  \"b\": [\n    {\n      \"a\": 2,\n      \"z\": 1\n    }\n  ],\n  \"host\": {\n    \"role\": \"editor\",\n    \"url\": \"u\"\n  },\n  \"id\": \"x\",\n  \"name\": \"P\"\n}\n"
        );
    }
}
