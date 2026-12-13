//! What every API route takes: a write comes from the host's own address
//! (or carries no Origin, as engines send), the bearer session is live, the JSON body passes its schema (Fastify's ajv messages), and
//! refusals answer `{ error }` with their status.

use super::auth::HostUser;
use super::{AccessError, role_rank};
use crate::Host;
use crate::base::js_len;
use crate::base::origin::{caller_of, from_own_origin};
use axum::body::Body;
use axum::extract::{ConnectInfo, FromRequest, Request};
use axum::http::{HeaderMap, Method, StatusCode, header};
use axum::response::{IntoResponse, Response};
use serde_json::{Map, Value, json};
use std::net::SocketAddr;
use std::sync::Arc;

/// Fastify's body limit for JSON.
pub const BODY_LIMIT: usize = 1_048_576;

pub fn json_response(status: u16, body: Value) -> Response {
    let mut res = (StatusCode::from_u16(status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR), body.to_string()).into_response();
    res.headers_mut()
        .insert(header::CONTENT_TYPE, "application/json; charset=utf-8".parse().expect("header"));
    res
}

pub fn ok(body: Value) -> Answer {
    Ok(json_response(200, body))
}

pub fn created(body: Value) -> Answer {
    Ok(json_response(201, body))
}

impl IntoResponse for AccessError {
    fn into_response(self) -> Response {
        json_response(self.status, json!({ "error": self.message }))
    }
}

pub type Answer = Result<Response, AccessError>;

/// A request to an API route: its headers and caller, with the body read only when the route asks (after its checks, as Fastify's hooks run first).
pub struct Call {
    pub method: Method,
    pub headers: HeaderMap,
    pub caller: String,
    body: Option<Body>,
    /// The signed-in account, when there is a live session.
    pub user: Option<HostUser>,
}

impl<S: Send + Sync> FromRequest<S> for Call {
    type Rejection = Response;

    async fn from_request(req: Request, _state: &S) -> Result<Self, Self::Rejection> {
        let peer = req
            .extensions()
            .get::<ConnectInfo<SocketAddr>>()
            .map(|c| c.0.ip())
            .unwrap_or(std::net::IpAddr::from([127, 0, 0, 1]));
        let (parts, body) = req.into_parts();
        Ok(Call {
            caller: caller_of(peer, &parts.headers),
            method: parts.method,
            headers: parts.headers,
            body: Some(body),
            user: None,
        })
    }
}

/// One property of a body schema.
pub enum Field {
    /// A string `min..=max` characters long; `id`: letters, digits, - and _; `one_of`: an enum.
    Str {
        min: usize,
        max: usize,
        id: bool,
        one_of: Option<&'static [&'static str]>,
    },
    /// An integer `min..=max`.
    Int { min: i64, max: i64 },
}

pub const fn text(min: usize, max: usize) -> Field {
    Field::Str {
        min,
        max,
        id: false,
        one_of: None,
    }
}

pub const fn id_field() -> Field {
    Field::Str {
        min: 1,
        max: crate::base::limits::ID,
        id: true,
        one_of: None,
    }
}

pub const fn one_of(values: &'static [&'static str]) -> Field {
    Field::Str {
        min: 0,
        max: usize::MAX,
        id: false,
        one_of: Some(values),
    }
}

const ID_PATTERN: &str = "^[A-Za-z0-9_-]+$";

fn invalid(message: String) -> AccessError {
    AccessError::status(message, 400)
}

/// Fastify's ajv check of an object: required first, then no extra properties, then each property in schema order.
pub fn check_object(value: &Value, at: &str, fields: &[(&str, Field)], required: &[&str]) -> Result<(), AccessError> {
    let Some(obj) = value.as_object() else {
        return Err(invalid(format!("{at} must be object")));
    };
    for r in required {
        if !obj.contains_key(*r) {
            return Err(invalid(format!("{at} must have required property '{r}'")));
        }
    }
    if obj.keys().any(|k| !fields.iter().any(|(name, _)| name == k)) {
        return Err(invalid(format!("{at} must NOT have additional properties")));
    }
    for (name, field) in fields {
        let Some(v) = obj.get(*name) else { continue };
        check_field(v, &format!("{at}/{name}"), field)?;
    }
    Ok(())
}

fn check_field(v: &Value, at: &str, field: &Field) -> Result<(), AccessError> {
    match field {
        Field::Str { min, max, id, one_of } => {
            let Some(s) = v.as_str() else {
                return Err(invalid(format!("{at} must be string")));
            };
            let n = s.chars().count();
            if n > *max {
                return Err(invalid(format!("{at} must NOT have more than {max} characters")));
            }
            if n < *min {
                return Err(invalid(format!("{at} must NOT have fewer than {min} characters")));
            }
            if *id && !s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') {
                return Err(invalid(format!("{at} must match pattern \"{ID_PATTERN}\"")));
            }
            if one_of.is_some_and(|o| !o.contains(&s)) {
                return Err(invalid(format!("{at} must be equal to one of the allowed values")));
            }
        }
        Field::Int { min, max } => {
            let n = v
                .as_i64()
                .or_else(|| v.as_f64().filter(|f| f.fract() == 0.0 && f.abs() < 9.0e15).map(|f| f as i64));
            let Some(n) = n else { return Err(invalid(format!("{at} must be integer"))) };
            if n > *max {
                return Err(invalid(format!("{at} must be <= {max}")));
            }
            if n < *min {
                return Err(invalid(format!("{at} must be >= {min}")));
            }
        }
    }
    Ok(())
}

/// Path parameters with Fastify's `params` schema (ids).
pub fn check_ids(params: &[(&str, &str)]) -> Result<(), AccessError> {
    for (name, value) in params {
        check_field(&Value::String(value.to_string()), &format!("params/{name}"), &id_field())?;
    }
    Ok(())
}

impl Call {
    /// A write must come from the host's own address (Fastify's `guardScope`).
    pub fn same_origin(&self, public: Option<&str>) -> Result<(), AccessError> {
        let safe = matches!(self.method, Method::GET | Method::HEAD | Method::OPTIONS);
        if !safe && !from_own_origin(&self.headers, public) {
            return Err(AccessError::status("Cross-site request refused", 403));
        }
        Ok(())
    }

    /// Reads the session, if any (joining works signed in or not).
    pub fn maybe_signed_in(&mut self, host: &Host) -> Result<(), AccessError> {
        let raw = self.headers.get(header::AUTHORIZATION).and_then(|v| v.to_str().ok());
        self.user = host.auth.user_from_bearer(raw)?;
        Ok(())
    }

    /// 401 without a live session.
    pub fn signed_in(&mut self, host: &Host) -> Result<HostUser, AccessError> {
        if self.user.is_none() {
            self.maybe_signed_in(host)?;
        }
        self.user.clone().ok_or_else(|| AccessError::status("Sign in again", 401))
    }

    pub fn user(&self) -> Result<&HostUser, AccessError> {
        self.user.as_ref().ok_or_else(|| AccessError::status("Sign in again", 401))
    }

    /// The JSON body (Fastify's parser and limit), checked against the route's schema.
    pub async fn json(&mut self, fields: &[(&str, Field)], required: &[&str]) -> Result<Map<String, Value>, AccessError> {
        let value = self.raw_json().await?;
        check_object(&value, "body", fields, required)?;
        Ok(value.as_object().cloned().unwrap_or_default())
    }

    /// The body as Fastify would parse it, without a schema: JSON, text, or nothing.
    pub async fn raw_json(&mut self) -> Result<Value, AccessError> {
        let body = self.body.take().unwrap_or_default();
        let bytes = axum::body::to_bytes(body, BODY_LIMIT)
            .await
            .map_err(|_| AccessError::status("Request body is too large", 413))?;
        let kind = self
            .headers
            .get(header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .map(|v| v.split(';').next().unwrap_or("").trim().to_lowercase());
        match kind.as_deref() {
            None if bytes.is_empty() => Ok(Value::Null),
            Some("application/json") => {
                if bytes.is_empty() {
                    return Err(AccessError::status("Body cannot be empty when content-type is set to 'application/json'", 400));
                }
                serde_json::from_slice(&bytes).map_err(|_| AccessError::status("Body is not valid JSON but content-type is set to 'application/json'", 400))
            }
            Some("text/plain") => Ok(Value::String(String::from_utf8_lossy(&bytes).into_owned())),
            None => Err(AccessError::status("Unsupported Media Type", 415)),
            Some(other) => Err(AccessError::status(format!("Unsupported Media Type: {other}"), 415)),
        }
    }

    /// The raw body, for blob uploads.
    pub fn take_body(&mut self) -> Body {
        self.body.take().unwrap_or_default()
    }
}

/// The caller's role in a live project (a team admin counts as an owner): 404 for a stranger, someone outside its team included
/// (a project's existence stays private), 403 below `least`.
pub fn role_in(host: &Host, user: &HostUser, project_id: &str, least: &str) -> Result<String, AccessError> {
    if host.access.team_admin_of(project_id, &user.id)? {
        return Ok("owner".into());
    }
    let role = host
        .access
        .role_of(project_id, &user.id)?
        .ok_or_else(|| AccessError::status("No such project", 404))?;
    if role_rank(&role) < role_rank(least) {
        return Err(AccessError::status(
            if least == "owner" {
                "Only owners can do that"
            } else {
                "Viewers can only read"
            },
            403,
        ));
    }
    Ok(role)
}

pub fn str_of<'a>(body: &'a Map<String, Value>, name: &str) -> Option<&'a str> {
    body.get(name).and_then(|v| v.as_str())
}

pub fn int_of(body: &Map<String, Value>, name: &str) -> Option<i64> {
    body.get(name).and_then(|v| v.as_i64().or_else(|| v.as_f64().map(|f| f as i64)))
}

/// The address links start with: the public address, else the one the caller used.
pub fn base_of(host: &Host, headers: &HeaderMap) -> String {
    host.url.clone().or_else(|| crate::base::origin::lanka_origin(headers)).unwrap_or_default()
}

pub type Shared = Arc<Host>;

/// JavaScript's `length` check for names given outside a schema.
pub fn too_long(s: &str, max: usize) -> bool {
    js_len(s) > max
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ajv_messages() {
        let fields = [
            ("token", text(1, 5)),
            ("role", one_of(&["editor", "viewer"])),
            ("days", Field::Int { min: 1, max: 30 }),
            ("id", id_field()),
        ];
        let msg = |v: Value| check_object(&v, "body", &fields, &["token"]).err().map(|e| e.message);
        assert_eq!(msg(json!({ "token": "a" })), None);
        assert_eq!(msg(json!([])), Some("body must be object".into()));
        assert_eq!(msg(json!({})), Some("body must have required property 'token'".into()));
        assert_eq!(msg(json!({ "token": "a", "x": 1 })), Some("body must NOT have additional properties".into()));
        assert_eq!(
            msg(json!({ "token": "abcdef" })),
            Some("body/token must NOT have more than 5 characters".into())
        );
        assert_eq!(msg(json!({ "token": "" })), Some("body/token must NOT have fewer than 1 characters".into()));
        assert_eq!(msg(json!({ "token": 1 })), Some("body/token must be string".into()));
        assert_eq!(
            msg(json!({ "token": "a", "role": "owner" })),
            Some("body/role must be equal to one of the allowed values".into())
        );
        assert_eq!(msg(json!({ "token": "a", "days": 1.5 })), Some("body/days must be integer".into()));
        assert_eq!(msg(json!({ "token": "a", "days": 31 })), Some("body/days must be <= 30".into()));
        assert_eq!(
            msg(json!({ "token": "a", "id": "a b" })),
            Some("body/id must match pattern \"^[A-Za-z0-9_-]+$\"".into())
        );
    }
}
