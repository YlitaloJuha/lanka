//! Fastify's request bodies as the earlier engine reads them: its content-type parsers and limit, its error replies, and
//! its ajv check of a route's schema (`coerceTypes: 'array'`, `removeAdditional: false`): the first error only, in ajv's order.

use axum::body::Body;
use axum::http::{HeaderMap, HeaderValue, Response, header};
use serde_json::{Map, Value, json};

/// Fastify's `bodyLimit`.
pub const BODY_LIMIT: usize = 1_048_576;

/// A reply with Fastify's error shape: `{statusCode, code?, error, message}`.
#[derive(Debug, PartialEq)]
pub struct Fail {
    pub status: u16,
    pub code: Option<&'static str>,
    pub message: String,
}

impl Fail {
    pub fn new(status: u16, message: impl Into<String>) -> Fail {
        Fail {
            status,
            code: None,
            message: message.into(),
        }
    }
    fn coded(status: u16, code: &'static str, message: impl Into<String>) -> Fail {
        Fail {
            status,
            code: Some(code),
            message: message.into(),
        }
    }
    pub fn invalid(message: String) -> Fail {
        Fail::coded(400, "FST_ERR_VALIDATION", message)
    }
    pub fn reply(&self) -> Response<Body> {
        let status = axum::http::StatusCode::from_u16(self.status).unwrap_or(axum::http::StatusCode::INTERNAL_SERVER_ERROR);
        let mut v = Map::new();
        v.insert("statusCode".into(), json!(self.status));
        if let Some(c) = self.code {
            v.insert("code".into(), json!(c));
        }
        v.insert("error".into(), json!(status.canonical_reason().unwrap_or("Error")));
        v.insert("message".into(), json!(self.message));
        reply(self.status, &Value::Object(v))
    }
}

pub fn reply(status: u16, body: &Value) -> Response<Body> {
    let mut r = Response::new(Body::from(body.to_string()));
    *r.status_mut() = axum::http::StatusCode::from_u16(status).unwrap_or(axum::http::StatusCode::OK);
    r.headers_mut()
        .insert(header::CONTENT_TYPE, HeaderValue::from_static("application/json; charset=utf-8"));
    r
}

/// The body as Fastify parses it: JSON, text, or nothing.
pub async fn parse(headers: &HeaderMap, body: Body) -> Result<Value, Fail> {
    parse_limit(headers, body, BODY_LIMIT).await
}

/// `parse` for a route with its own `bodyLimit`.
pub async fn parse_limit(headers: &HeaderMap, body: Body, limit: usize) -> Result<Value, Fail> {
    let bytes = axum::body::to_bytes(body, limit)
        .await
        .map_err(|_| Fail::coded(413, "FST_ERR_CTP_BODY_TOO_LARGE", "Request body is too large"))?;
    let kind = headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(|v| v.split(';').next().unwrap_or("").trim().to_lowercase());
    match kind.as_deref() {
        None if bytes.is_empty() => Ok(Value::Null),
        Some("application/json") => {
            if bytes.is_empty() {
                return Err(Fail::coded(
                    400,
                    "FST_ERR_CTP_EMPTY_JSON_BODY",
                    "Body cannot be empty when content-type is set to 'application/json'",
                ));
            }
            serde_json::from_slice(&bytes).map_err(|_| {
                Fail::coded(
                    400,
                    "FST_ERR_CTP_INVALID_JSON_BODY",
                    "Body is not valid JSON but content-type is set to 'application/json'",
                )
            })
        }
        Some("text/plain") => Ok(Value::String(String::from_utf8_lossy(&bytes).into_owned())),
        _ => Err(Fail::coded(415, "FST_ERR_CTP_INVALID_MEDIA_TYPE", "Unsupported Media Type")),
    }
}

/// One property of a body schema.
pub enum Field {
    /// A string `min..=max` characters long; `nonblank`: `pattern: '\\S'`.
    Str {
        min: usize,
        max: usize,
        nonblank: bool,
    },
    Int {
        min: i64,
        max: i64,
    },
    Bool,
    /// An `enum` of numbers (no type: no coercion).
    NumEnum(&'static [u64]),
    /// A string from a list (`type: 'string', enum`).
    OneOf(&'static [&'static str]),
    /// A string `min..=max` characters long whose characters all pass `ok` (`pattern: '^[...]*$'`, `source` as ajv shows it).
    Pattern {
        min: usize,
        max: usize,
        ok: fn(char) -> bool,
        source: &'static str,
    },
}

fn single(v: &Value) -> &Value {
    match v {
        Value::Array(a) if a.len() == 1 => &a[0],
        _ => v,
    }
}

/// ajv's coercion to the field's type, or None when it can't.
fn coerce(v: &Value, field: &Field) -> Option<Value> {
    let v = single(v);
    match field {
        Field::Str { .. } | Field::OneOf(_) | Field::Pattern { .. } => match v {
            Value::String(_) => Some(v.clone()),
            Value::Number(n) => Some(json!(n.to_string())),
            Value::Bool(b) => Some(json!(b.to_string())),
            Value::Null => Some(json!("")),
            _ => None,
        },
        Field::Int { .. } => match v {
            Value::Number(n) => n
                .as_i64()
                .map(Value::from)
                .or_else(|| n.as_f64().filter(|f| f.fract() == 0.0).map(|f| json!(f as i64))),
            Value::String(s) if !s.trim().is_empty() => s.trim().parse::<f64>().ok().filter(|f| f.fract() == 0.0).map(|f| json!(f as i64)),
            Value::Bool(b) => Some(json!(i64::from(*b))),
            Value::Null => Some(json!(0)),
            _ => None,
        },
        Field::Bool => match v {
            Value::Bool(_) => Some(v.clone()),
            Value::String(s) if s == "true" || s == "false" => Some(json!(s == "true")),
            Value::Number(n) if n.as_f64() == Some(1.0) || n.as_f64() == Some(0.0) => Some(json!(n.as_f64() == Some(1.0))),
            Value::Null => Some(json!(false)),
            _ => None,
        },
        Field::NumEnum(_) => Some(v.clone()),
    }
}

pub fn check_field(v: &Value, at: &str, field: &Field) -> Result<Value, Fail> {
    let kind = match field {
        Field::Str { .. } | Field::OneOf(_) | Field::Pattern { .. } => "string",
        Field::Int { .. } => "integer",
        Field::Bool => "boolean",
        Field::NumEnum(_) => "",
    };
    let Some(v) = coerce(v, field) else {
        return Err(Fail::invalid(format!("{at} must be {kind}")));
    };
    match field {
        Field::Str { min, max, nonblank } => {
            let s = v.as_str().unwrap_or("");
            let n = s.encode_utf16().count();
            if n > *max {
                return Err(Fail::invalid(format!("{at} must NOT have more than {max} characters")));
            }
            if n < *min {
                return Err(Fail::invalid(format!("{at} must NOT have fewer than {min} characters")));
            }
            if *nonblank && s.chars().all(char::is_whitespace) {
                return Err(Fail::invalid(format!("{at} must match pattern \"\\S\"")));
            }
        }
        Field::Pattern { min, max, ok, source } => {
            let s = v.as_str().unwrap_or("");
            let n = s.encode_utf16().count();
            if n > *max {
                return Err(Fail::invalid(format!("{at} must NOT have more than {max} characters")));
            }
            if n < *min {
                return Err(Fail::invalid(format!("{at} must NOT have fewer than {min} characters")));
            }
            if !s.chars().all(ok) {
                return Err(Fail::invalid(format!("{at} must match pattern \"{source}\"")));
            }
        }
        Field::Int { min, max } => {
            let n = v.as_i64().unwrap_or(0);
            if n > *max {
                return Err(Fail::invalid(format!("{at} must be <= {max}")));
            }
            if n < *min {
                return Err(Fail::invalid(format!("{at} must be >= {min}")));
            }
        }
        Field::Bool => {}
        Field::OneOf(allowed) => {
            if !allowed.contains(&v.as_str().unwrap_or("")) {
                return Err(Fail::invalid(format!("{at} must be equal to one of the allowed values")));
            }
        }
        Field::NumEnum(allowed) => {
            if !v.as_u64().is_some_and(|n| allowed.contains(&n)) || !v.is_number() {
                return Err(Fail::invalid(format!("{at} must be equal to one of the allowed values")));
            }
        }
    }
    Ok(v)
}

/// An object body: required, then no extra properties, then each property in schema order; coerced values replace the sent ones.
pub fn check_object(value: &Value, fields: &[(&str, Field)], required: &[&str]) -> Result<Map<String, Value>, Fail> {
    check_object_min(value, fields, required, 0)
}

/// With `minProperties`.
pub fn check_object_min(value: &Value, fields: &[(&str, Field)], required: &[&str], min: usize) -> Result<Map<String, Value>, Fail> {
    let Some(obj) = value.as_object() else {
        return Err(Fail::invalid("body must be object".into()));
    };
    if obj.len() < min {
        return Err(Fail::invalid(format!("body must NOT have fewer than {min} properties")));
    }
    for r in required {
        if !obj.contains_key(*r) {
            return Err(Fail::invalid(format!("body must have required property '{r}'")));
        }
    }
    if obj.keys().any(|k| !fields.iter().any(|(name, _)| name == k)) {
        return Err(Fail::invalid("body must NOT have additional properties".into()));
    }
    let mut out = obj.clone();
    for (name, field) in fields {
        if let Some(v) = obj.get(*name) {
            out.insert((*name).into(), check_field(v, &format!("body/{name}"), field)?);
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ajv_messages_and_coercion_as_fastify_has_them() {
        let fields = [
            (
                "name",
                Field::Str {
                    min: 1,
                    max: 5,
                    nonblank: true,
                },
            ),
            ("hour", Field::Int { min: 0, max: 23 }),
            ("poll", Field::Bool),
            ("hours", Field::NumEnum(&[0, 4, 12])),
        ];
        let check = |v: Value| check_object(&v, &fields, &["name"]).map(Value::Object).map_err(|e| e.message);
        assert_eq!(
            check(json!({ "name": 123, "hour": "5", "poll": "true" })),
            Ok(json!({ "name": "123", "hour": 5, "poll": true }))
        );
        assert_eq!(
            check(json!({ "name": "a", "poll": 1, "hour": [7] })),
            Ok(json!({ "name": "a", "poll": true, "hour": 7 }))
        );
        assert_eq!(check(json!([])), Err("body must be object".into()));
        assert_eq!(check(Value::Null), Err("body must be object".into()));
        assert_eq!(check(json!({})), Err("body must have required property 'name'".into()));
        assert_eq!(check(json!({ "name": "a", "x": 1 })), Err("body must NOT have additional properties".into()));
        assert_eq!(check(json!({ "name": "abcdef" })), Err("body/name must NOT have more than 5 characters".into()));
        assert_eq!(check(json!({ "name": "  " })), Err("body/name must match pattern \"\\S\"".into()));
        assert_eq!(check(json!({ "name": {} })), Err("body/name must be string".into()));
        assert_eq!(check(json!({ "name": "a", "hour": 1.5 })), Err("body/hour must be integer".into()));
        assert_eq!(check(json!({ "name": "a", "hour": 24 })), Err("body/hour must be <= 23".into()));
        assert_eq!(check(json!({ "name": "a", "hour": -1 })), Err("body/hour must be >= 0".into()));
        assert_eq!(check(json!({ "name": "a", "poll": "yes" })), Err("body/poll must be boolean".into()));
        assert_eq!(
            check(json!({ "name": "a", "hours": 5 })),
            Err("body/hours must be equal to one of the allowed values".into())
        );
        assert_eq!(
            check(json!({ "name": "a", "hours": "4" })),
            Err("body/hours must be equal to one of the allowed values".into())
        );
        assert_eq!(check(json!({ "name": "a", "hours": 4 })), Ok(json!({ "name": "a", "hours": 4 })));
    }

    #[tokio::test]
    async fn bodies_parse_as_fastify_parses_them() {
        let h = |ct: Option<&str>| {
            let mut m = HeaderMap::new();
            if let Some(c) = ct {
                m.insert(header::CONTENT_TYPE, c.parse().unwrap());
            }
            m
        };
        assert_eq!(parse(&h(None), Body::empty()).await, Ok(Value::Null));
        assert_eq!(
            parse(&h(Some("application/json; charset=utf-8")), Body::from("{\"a\":1}")).await,
            Ok(json!({ "a": 1 }))
        );
        assert_eq!(parse(&h(Some("text/plain;charset=UTF-8")), Body::from("x")).await, Ok(json!("x")));
        assert_eq!(
            parse(&h(Some("application/json")), Body::from("{bad")).await.unwrap_err().code,
            Some("FST_ERR_CTP_INVALID_JSON_BODY")
        );
        assert_eq!(
            parse(&h(Some("application/json")), Body::empty()).await.unwrap_err().code,
            Some("FST_ERR_CTP_EMPTY_JSON_BODY")
        );
        assert_eq!(
            parse(&h(Some("image/png")), Body::from("x")).await.unwrap_err().message,
            "Unsupported Media Type"
        );
        assert_eq!(
            parse(&h(Some("application/json")), Body::from(vec![b' '; BODY_LIMIT + 1]))
                .await
                .unwrap_err()
                .status,
            413
        );
    }
}
