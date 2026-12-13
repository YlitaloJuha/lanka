//! A watching agent, for people (`agents/routes/watching.ts`; browser sessions): your watches, your reports (read, post),
//! the eye on a canvas. Agents ring through the token's ring (`rings.rs`).
#![allow(clippy::result_large_err)]

use super::watching::WatchError;
use crate::native::Engine;
use crate::native::body::{self, Fail, reply};
use crate::native::comments::routes::{S, check, id_schema};
use crate::native::comments::store::Add;
use axum::body::Body;
use axum::extract::{Path, Request, State};
use axum::http::{Response, StatusCode};
use serde_json::{Value, json};
use std::sync::Arc;

type Shared = State<Arc<Engine>>;

fn error(status: u16, m: impl Into<String>) -> Response<Body> {
    reply(status, &json!({ "error": m.into() }))
}

fn no_content() -> Response<Body> {
    let mut r = Response::new(Body::empty());
    *r.status_mut() = StatusCode::NO_CONTENT;
    r
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> T {
    tokio::task::spawn_blocking(f).await.expect("a blocking task")
}

fn failed(e: WatchError) -> Response<Body> {
    error(e.0, e.1)
}

async fn body_of(req: Request, schema: &S, null_ok: bool) -> Result<Value, Response<Body>> {
    let (parts, b) = req.into_parts();
    let v = body::parse(&parts.headers, b).await.map_err(|f| f.reply())?;
    if null_ok && v.is_null() {
        return Ok(Value::Null);
    }
    check(&v, schema, "body").map_err(|f| f.reply())
}

pub async fn list(State(e): Shared) -> Response<Body> {
    let subs = blocking(move || e.watch_subs_of(&e.person_id())).await;
    reply(200, &json!({ "subs": subs, "allowed": true }))
}

fn setup_schema() -> S {
    S::Obj(
        vec![
            ("tokenId", id_schema()),
            ("projects", S::Arr(50, Box::new(id_schema()))),
            ("canvases", S::Arr(200, Box::new(id_schema()))),
            ("kinds", S::Arr(4, Box::new(S::OneOf(&["flagged", "mine", "drift", "morning"])))),
            ("settleMin", S::Int(0, 240)),
            ("maxWakes", S::Int(1, 100)),
            ("quiet", S::NullStr(11)),
        ],
        &["tokenId", "projects", "kinds", "settleMin", "maxWakes"],
    )
}

pub async fn save(State(e): Shared, req: Request) -> Response<Body> {
    let b = match body_of(req, &setup_schema(), false).await {
        Ok(b) => b,
        Err(r) => return r,
    };
    blocking(move || match e.watch_save(&b) {
        Ok(v) => reply(200, &v),
        Err(err) => failed(err),
    })
    .await
}

pub async fn patch(State(e): Shared, Path(id): Path<String>, req: Request) -> Response<Body> {
    let schema = S::Obj(vec![("paused", S::Bool), ("mute", id_schema()), ("unmute", id_schema())], &[]);
    let b = match body_of(req, &schema, false).await {
        Ok(b) => b,
        Err(r) => return r,
    };
    if b.as_object().is_some_and(|o| o.is_empty()) {
        return Fail::invalid("body must NOT have fewer than 1 properties".into()).reply();
    }
    blocking(move || match e.watch_update(&id, &b) {
        Ok(sub) => reply(200, &json!({ "sub": sub })),
        Err(err) => failed(err),
    })
    .await
}

pub async fn remove(State(e): Shared, Path(id): Path<String>) -> Response<Body> {
    blocking(move || match e.watch_remove(&id) {
        Ok(()) => no_content(),
        Err(err) => failed(err),
    })
    .await
}

pub async fn reports(State(e): Shared) -> Response<Body> {
    reply(200, &blocking(move || e.watch_reports(200)).await)
}

pub async fn read(State(e): Shared, req: Request) -> Response<Body> {
    let schema = S::Obj(vec![("ids", S::Arr(200, Box::new(id_schema())))], &[]);
    let b = match body_of(req, &schema, true).await {
        Ok(b) => b,
        Err(r) => return r,
    };
    blocking(move || {
        let ids: Option<Vec<String>> = b
            .get("ids")
            .and_then(Value::as_array)
            .map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect());
        e.watch_mark_read(ids.as_deref());
        reply(200, &json!({ "ok": true }))
    })
    .await
}

/// core `plainFromMarkdown`: Markdown as plain text for places that show text as written (comments).
pub fn plain_from_markdown(md: &str) -> String {
    use fancy_regex::Regex;
    let rules: [(&str, &str); 5] = [
        (r"(?m)^#{1,6}\s+", ""),
        (r"\[([^\]\n]+)\]\((https?:[^)\s]+)\)", "$1 ($2)"),
        (r"(\*\*|__)(?=\S)(.+?)(?<=\S)\1", "$2"),
        (r"(?m)(^|[^\w*])([*_])(?=\S)([^*_\n]+?)(?<=\S)\2(?![\w*])", "${1}${3}"),
        (r"`([^`\n]+)`", "$1"),
    ];
    let mut s = md.to_string();
    for (re, with) in rules {
        s = Regex::new(re).expect("regex").replace_all(&s, with).into_owned();
    }
    crate::native::canvas::history::unmarked(&s)
}

pub async fn post(State(e): Shared, Path(id): Path<String>, req: Request) -> Response<Body> {
    let schema = S::Obj(vec![("to", S::OneOf(&["comment"]))], &["to"]);
    if let Err(r) = body_of(req, &schema, false).await {
        return r;
    }
    blocking(move || {
        let report = match e.watch_report_for(&id) {
            Ok(r) => r,
            Err(err) => return failed(err),
        };
        // Comments show text as written: no Markdown marks
        let plain = format!(
            "{}\n\n{}\n\nFrom my watching agent ({})",
            report["title"].as_str().unwrap_or(""),
            plain_from_markdown(report["body"].as_str().unwrap_or("")),
            report["agentName"].as_str().unwrap_or("")
        );
        let plain = crate::native::text::slice16(&plain, 8000);
        let me = e.me();
        let found = report["refs"].as_array().and_then(|refs| {
            let mut known = std::collections::HashMap::new();
            refs.iter()
                .find(|r| {
                    let canvas = r["canvasId"].as_str().unwrap_or("");
                    r["nodeId"].as_str().is_some_and(|n| !n.is_empty())
                        && *known
                            .entry(canvas.to_string())
                            .or_insert_with(|| e.folders.lock().expect("folders").folder_for(canvas).is_some())
                })
                .cloned()
        });
        let Some(r) = found else {
            return error(400, "The report names no note you can comment on");
        };
        let (canvas, node) = (r["canvasId"].as_str().unwrap_or("").to_string(), r["nodeId"].as_str().unwrap_or("").to_string());
        let added = e.comment_add(Add {
            canvas: canvas.clone(),
            node_id: Some(node.clone()),
            author_id: me.0,
            author_name: me.1,
            text: plain,
            ..Default::default()
        });
        let Some(c) = added else { return error(400, "That note is gone") };
        e.comment_changed(&canvas, &node);
        reply(201, &json!({ "canvasId": canvas, "nodeId": node, "commentId": c.view["id"] }))
    })
    .await
}

pub async fn watchers(State(e): Shared, Path(id): Path<String>) -> Response<Body> {
    reply(200, &json!({ "watchers": blocking(move || e.watchers(&id)).await }))
}

pub fn routes(router: axum::Router<Arc<Engine>>) -> axum::Router<Arc<Engine>> {
    use axum::routing::{get, patch as patch_route, post as post_route};
    router
        .route("/api/watch", get(list).put(save))
        .route("/api/watch/{id}", patch_route(patch).delete(remove))
        .route("/api/reports", get(reports))
        .route("/api/reports/read", post_route(read))
        .route("/api/reports/{id}/post", post_route(post))
        .route("/api/canvases/{id}/watchers", get(watchers))
        .route("/api/ring/{key}", get(super::rings::route))
}

#[cfg(test)]
mod tests {
    use super::plain_from_markdown;

    #[test]
    fn turns_a_reports_markdown_into_plain_comment_text() {
        assert_eq!(
            plain_from_markdown("## Feed\nBruno added **Run events feed**: _see_ `ws/runs` and [the PR](https://x.test/1).\nKeep snake_case and 2 * 3 * 4."),
            "Feed\nBruno added Run events feed: see ws/runs and the PR (https://x.test/1).\nKeep snake_case and 2 * 3 * 4."
        );
    }
}
