//! The agent routes' body schemas, checked as Fastify's ajv does (`coerceTypes: 'array'`, `additionalProperties: false`
//! where the routes say so): the first error only, in ajv's order. A failure is `{error}` with a 400, as the v1 error
//! handler sends it.

use crate::native::canvas::format::jnum;
use serde_json::{Map, Value, json};

pub enum S {
    Str(usize, usize),
    /// A string from a list.
    Enum(&'static [&'static str]),
    /// A string that matches `^[A-Za-z0-9_-]{1,80}$`.
    Ref,
    Num(Option<f64>, Option<f64>),
    Bool,
    Arr(usize, usize, Box<S>),
    /// Fields, required ones, `minProperties`.
    Obj(Vec<(&'static str, S)>, &'static [&'static str], usize),
    /// `type: [T, 'null']`.
    Or(Box<S>),
    /// Anything.
    Any,
}

pub fn obj(fields: Vec<(&'static str, S)>, required: &'static [&'static str]) -> S {
    S::Obj(fields, required, 0)
}

fn single(v: &Value) -> &Value {
    match v {
        Value::Array(a) if a.len() == 1 => &a[0],
        _ => v,
    }
}

pub type Failed = String;

/// The body, coerced as the schema wants it; the first error's message.
pub fn check(v: &Value, s: &S, at: &str) -> Result<Value, Failed> {
    match s {
        S::Any => Ok(v.clone()),
        S::Or(inner) => {
            if v.is_null() {
                Ok(Value::Null)
            } else {
                check(v, inner, at)
            }
        }
        S::Str(min, max) => {
            let t = text_of(v, at)?;
            let n = t.encode_utf16().count();
            if n > *max {
                return Err(format!("{at} must NOT have more than {max} characters"));
            }
            if n < *min {
                return Err(format!("{at} must NOT have fewer than {min} characters"));
            }
            Ok(json!(t))
        }
        S::Enum(list) => {
            let t = text_of(v, at)?;
            if !list.contains(&t.as_str()) {
                return Err(format!("{at} must be equal to one of the allowed values"));
            }
            Ok(json!(t))
        }
        S::Ref => {
            let t = text_of(v, at)?;
            let n = t.encode_utf16().count();
            if !(1..=80).contains(&n) || !t.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') {
                return Err(format!("{at} must match pattern \"^[A-Za-z0-9_-]{{1,80}}$\""));
            }
            Ok(json!(t))
        }
        S::Num(min, max) => {
            let n = match single(v) {
                Value::Number(n) => n.as_f64(),
                Value::String(t) if !t.is_empty() => t.parse::<f64>().ok(),
                Value::Bool(b) => Some(f64::from(u8::from(*b))),
                Value::Null => Some(0.0),
                _ => None,
            };
            let Some(n) = n.filter(|n| n.is_finite()) else {
                return Err(format!("{at} must be number"));
            };
            if let Some(m) = min
                && n < *m
            {
                return Err(format!("{at} must be >= {}", jnum(*m)));
            }
            if let Some(m) = max
                && n > *m
            {
                return Err(format!("{at} must be <= {}", jnum(*m)));
            }
            Ok(jnum(n))
        }
        S::Bool => match single(v) {
            Value::Bool(b) => Ok(json!(b)),
            Value::String(t) if t == "true" => Ok(json!(true)),
            Value::String(t) if t == "false" => Ok(json!(false)),
            Value::Number(n) if n.as_f64() == Some(1.0) => Ok(json!(true)),
            Value::Number(n) if n.as_f64() == Some(0.0) => Ok(json!(false)),
            Value::Null => Ok(json!(false)),
            _ => Err(format!("{at} must be boolean")),
        },
        S::Arr(min, max, item) => {
            let list = match v {
                Value::Array(a) => a.clone(),
                Value::Null => return Err(format!("{at} must be array")),
                other => vec![other.clone()],
            };
            if list.len() > *max {
                return Err(format!("{at} must NOT have more than {max} items"));
            }
            if list.len() < *min {
                return Err(format!("{at} must NOT have fewer than {min} items"));
            }
            let mut out = vec![];
            for (i, x) in list.iter().enumerate() {
                out.push(check(x, item, &format!("{at}/{i}"))?);
            }
            Ok(Value::Array(out))
        }
        S::Obj(fields, required, min_props) => {
            let Some(o) = v.as_object() else {
                return Err(format!("{at} must be object"));
            };
            if o.len() < *min_props {
                return Err(format!("{at} must NOT have fewer than {min_props} properties"));
            }
            for r in *required {
                if !o.contains_key(*r) {
                    return Err(format!("{at} must have required property '{r}'"));
                }
            }
            if o.keys().any(|k| !fields.iter().any(|(n, _)| n == k)) {
                return Err(format!("{at} must NOT have additional properties"));
            }
            let mut out: Map<String, Value> = o.clone();
            for (name, schema) in fields {
                if let Some(x) = o.get(*name) {
                    out.insert((*name).into(), check(x, schema, &format!("{at}/{name}"))?);
                }
            }
            Ok(Value::Object(out))
        }
    }
}

fn text_of(v: &Value, at: &str) -> Result<String, Failed> {
    match single(v) {
        Value::String(t) => Ok(t.clone()),
        Value::Number(n) => Ok(n.to_string()),
        Value::Bool(b) => Ok(b.to_string()),
        Value::Null => Ok(String::new()),
        _ => Err(format!("{at} must be string")),
    }
}
