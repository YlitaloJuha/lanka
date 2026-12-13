//! The engine's own loopback client (the readiness check) and the refusals the edge answers itself.

use axum::body::Body;
use axum::http::{HeaderValue, Response, StatusCode, header};
use hyper_util::client::legacy::Client;
use hyper_util::client::legacy::connect::HttpConnector;
use hyper_util::rt::TokioExecutor;

pub type Upstream = Client<HttpConnector, Body>;

pub fn upstream() -> Upstream {
    Client::builder(TokioExecutor::new()).build_http()
}

pub fn refused(status: StatusCode, error: &str) -> Response<Body> {
    let mut r = Response::new(Body::from(serde_json::json!({ "error": error }).to_string()));
    *r.status_mut() = status;
    r.headers_mut()
        .insert(header::CONTENT_TYPE, HeaderValue::from_static("application/json; charset=utf-8"));
    r
}
