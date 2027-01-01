//! MCP Apps (`io.modelcontextprotocol/ui`): the `ui://lanka/*` views a host draws beside a tool's result. Codex stdio
//! and clients advertising the extension get the views alongside text. The HTML is built from
//! `apps/mcp-views` (`node apps/mcp-views/build.ts`) into `assets/mcp-views/`.

use axum::http::HeaderMap;
use serde_json::{Map, Value, json};

pub const UI_EXT: &str = "io.modelcontextprotocol/ui";
pub const UI_MIME: &str = "text/html;profile=mcp-app";
pub const UI_HEADER: &str = "x-lanka-ui";
const CLIENT_CAPS: &str = "io.modelcontextprotocol/clientCapabilities";
/// Note text a canvas view gets in one result; Claude keeps results above ~150,000 characters from views.
pub const CANVAS_TEXT_BUDGET: usize = 100_000;
/// How many notes a view may ask read_canvas for at once (`noteIds`).
pub const NOTE_IDS_MAX: usize = 50;

pub struct View {
    pub uri: &'static str,
    pub name: &'static str,
    pub title: &'static str,
    pub description: &'static str,
    pub tool: &'static str,
    pub html: &'static str,
}

pub const VIEWS: [View; 4] = [
    View {
        uri: "ui://lanka/changes",
        name: "changes",
        title: "Review changes",
        description: "Compare note edits, diagrams and task changes. Open in Lanka or undo a change.",
        tool: "list_changes",
        html: include_str!("../../../assets/mcp-views/changes.html"),
    },
    View {
        uri: "ui://lanka/milestones",
        name: "milestones",
        title: "Milestone timeline",
        description: "A project's milestones on a timeline with progress (the view of list_milestones)",
        tool: "list_milestones",
        html: include_str!("../../../assets/mcp-views/milestones.html"),
    },
    View {
        uri: "ui://lanka/items",
        name: "items",
        title: "Items board",
        description: "Tracked items in columns by state; a state can be changed from the board (the view of list_items)",
        tool: "list_items",
        html: include_str!("../../../assets/mcp-views/items.html"),
    },
    View {
        uri: "ui://lanka/canvas",
        name: "canvas",
        title: "Canvas preview",
        description: "A canvas's notes at their places, with Markdown, diagrams and item states (the view of read_canvas)",
        tool: "read_canvas",
        html: include_str!("../../../assets/mcp-views/canvas.html"),
    },
];

fn view_of_tool(tool: &str) -> Option<&'static View> {
    let key = if is_edit(tool) { "list_changes" } else { tool };
    VIEWS.iter().find(|v| v.tool == key)
}

pub fn is_edit(tool: &str) -> bool {
    matches!(tool, "add_note" | "edit_note" | "delete_node" | "move_node" | "set_item")
}

/// Whether the client takes MCP App views: `initialize`'s capabilities, the bridge's header, or this request's `_meta`.
pub fn asks_for_ui(headers: &HeaderMap, params: &Value) -> bool {
    let takes = |ext: &Value| ext.is_object() && ext["mimeTypes"].as_array().is_none_or(|l| l.iter().any(|m| m == UI_MIME));
    headers.get(UI_HEADER).is_some_and(|v| v.as_bytes() == b"1")
        || takes(&params["capabilities"]["extensions"][UI_EXT])
        || takes(&params["_meta"][CLIENT_CAPS]["extensions"][UI_EXT])
}

/// `initialize`'s capabilities with the extension answered.
pub fn answer_extension(init: &mut Value) {
    init["capabilities"]["extensions"] = json!({ UI_EXT: {} });
}

/// `resources/list` with the views added.
pub fn with_views(mut list: Value) -> Value {
    if let Some(l) = list["resources"].as_array_mut() {
        l.extend(VIEWS.iter().map(|v| {
            json!({ "uri": v.uri, "name": v.name, "title": v.title, "description": v.description, "mimeType": UI_MIME, "_meta": { "ui": { "prefersBorder": true } } })
        }));
    }
    list
}

/// `resources/read` of a view; None for any other address.
pub fn read(uri: &str) -> Option<Value> {
    let v = VIEWS.iter().find(|v| v.uri == uri)?;
    Some(json!({ "contents": [{ "uri": v.uri, "mimeType": UI_MIME, "text": v.html, "_meta": { "ui": { "prefersBorder": true } } }] }))
}

/// A tool as listed: one with a view names it in `_meta.ui.resourceUri`.
pub fn tag(tool: &Value) -> Value {
    let mut t = tool.clone();
    if let Some(v) = t["name"].as_str().and_then(view_of_tool) {
        t["_meta"] = json!({ "ui": { "resourceUri": v.uri } });
    }
    t
}

/// What a view of the agent may do and says about itself.
pub struct ViewerOf<'a> {
    pub actor: &'a str,
    pub can_change: bool,
}

/// The view's data for a tool's answer (`structuredContent`), or None when the tool has no view.
pub fn structured(tool: &str, answer: &Value, who: &ViewerOf) -> Option<Value> {
    view_of_tool(tool)?;
    Some(match tool {
        "list_changes" => json!({"canvases":answer}),
        "list_milestones" => json!({ "milestones": answer }),
        "list_items" => json!({ "items": answer, "canChange": who.can_change, "actor": who.actor }),
        "read_canvas" => {
            let mut c = answer.clone();
            cap_text(&mut c, CANVAS_TEXT_BUDGET);
            c
        }
        _ => return None,
    })
}

/// Keeps note text up to `budget` characters in canvas order; the rest lose `text` and say `textLeft`.
fn cap_text(canvas: &mut Value, budget: usize) {
    let mut left = budget;
    let mut cut = 0;
    for n in canvas["notes"].as_array_mut().into_iter().flatten() {
        let Some(len) = n["text"].as_str().map(|t| t.chars().count()) else { continue };
        if len <= left {
            left -= len;
            continue;
        }
        if let Some(o) = n.as_object_mut() {
            o.remove("text");
            o.insert("textLeft".into(), json!(true));
            cut += 1;
        }
        left = 0;
    }
    if cut > 0 {
        canvas["textLeft"] = json!(cut);
    }
}

/// read_canvas with `noteIds`: only those notes.
pub fn only_notes(canvas: &mut Value, args: &Map<String, Value>) {
    let Some(ids) = args.get("noteIds").and_then(Value::as_array) else { return };
    let ids: Vec<&str> = ids.iter().filter_map(Value::as_str).take(NOTE_IDS_MAX).collect();
    if let Some(l) = canvas["notes"].as_array_mut() {
        l.retain(|n| n["id"].as_str().is_some_and(|i| ids.contains(&i)));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn h(pairs: &[(&'static str, &'static str)]) -> HeaderMap {
        let mut m = HeaderMap::new();
        for (k, v) in pairs {
            m.insert(*k, v.parse().unwrap());
        }
        m
    }

    #[test]
    fn ui_is_asked_three_ways_and_not_otherwise() {
        let ext = json!({ "mimeTypes": [UI_MIME] });
        assert!(asks_for_ui(&h(&[(UI_HEADER, "1")]), &Value::Null));
        assert!(asks_for_ui(&HeaderMap::new(), &json!({ "capabilities": { "extensions": { UI_EXT: ext } } })));
        assert!(asks_for_ui(
            &HeaderMap::new(),
            &json!({ "_meta": { CLIENT_CAPS: { "extensions": { UI_EXT: {} } } } })
        ));
        assert!(!asks_for_ui(&HeaderMap::new(), &json!({ "capabilities": {} })));
        assert!(!asks_for_ui(&h(&[(UI_HEADER, "0")]), &Value::Null));
        assert!(!asks_for_ui(
            &HeaderMap::new(),
            &json!({ "capabilities": { "extensions": { UI_EXT: { "mimeTypes": ["text/plain"] } } } })
        ));
    }

    #[test]
    fn every_view_is_whole_html_with_nothing_from_the_network() {
        let net = regex::Regex::new(r#"(?i)(src|href|action)\s*=\s*["']?\s*(https?:)?//|@import|\burl\(\s*["']?(https?:)?//|new\s+WebSocket|XMLHttpRequest|EventSource|sendBeacon|importScripts"#).unwrap();
        let token = regex::Regex::new(r"lk_[A-Za-z0-9_-]{24,}").unwrap();
        for v in &VIEWS {
            assert!(v.html.starts_with("<!doctype html>"), "{}", v.uri);
            assert!(!net.is_match(v.html), "{}: {:?}", v.uri, net.find(v.html));
            assert!(!v.html.contains("fetch("), "{}", v.uri);
            for secret in ["lanka-engine", "Bearer", "x-lanka-as", "authorization"] {
                assert!(
                    !v.html.to_ascii_lowercase().contains(&secret.to_ascii_lowercase()),
                    "{} contains a disallowed credential marker",
                    v.uri
                );
            }
            assert!(!token.is_match(v.html), "{} holds a token", v.uri);
        }
    }

    #[test]
    fn views_are_listed_read_and_named_by_their_tools() {
        let l = with_views(json!({ "resources": [{ "uri": "lanka://guide" }] }));
        let all = l["resources"].as_array().unwrap();
        assert_eq!(all.len(), 1 + VIEWS.len());
        for v in &VIEWS {
            let r = all.iter().find(|r| r["uri"] == v.uri).unwrap();
            assert_eq!(r["mimeType"], UI_MIME);
            let got = read(v.uri).unwrap();
            assert_eq!(got["contents"][0]["text"], v.html);
            assert!(got["contents"][0]["_meta"]["ui"].get("csp").is_none() && got["contents"][0]["_meta"]["ui"].get("domain").is_none());
            assert_eq!(tag(&json!({ "name": v.tool }))["_meta"]["ui"]["resourceUri"], v.uri);
        }
        assert!(read("ui://lanka/nope").is_none());
        assert_eq!(tag(&json!({ "name": "set_item" }))["_meta"]["ui"]["resourceUri"], "ui://lanka/changes");
    }

    #[test]
    fn canvas_text_is_kept_to_its_budget_in_order() {
        let mut c =
            json!({ "notes": [{ "id": "a", "text": "12345" }, { "id": "f", "kind": "file" }, { "id": "b", "text": "123456" }, { "id": "c", "text": "1" }] });
        cap_text(&mut c, 10);
        assert_eq!(c["notes"][0]["text"], "12345");
        assert!(c["notes"][2].get("text").is_none() && c["notes"][2]["textLeft"] == true);
        assert!(c["notes"][3].get("text").is_none(), "after a cut, later notes wait too");
        assert_eq!(c["textLeft"], 2);
        let mut small = json!({ "notes": [{ "id": "a", "text": "x" }] });
        cap_text(&mut small, 10);
        assert!(small.get("textLeft").is_none());
    }

    #[test]
    fn structured_content_per_view() {
        let who = ViewerOf {
            actor: "Claude Code",
            can_change: false,
        };
        assert_eq!(
            structured("list_milestones", &json!([{ "name": "v1" }]), &who).unwrap()["milestones"][0]["name"],
            "v1"
        );
        let items = structured("list_items", &json!([]), &who).unwrap();
        assert_eq!(items, json!({ "items": [], "canChange": false, "actor": "Claude Code" }));
        assert!(structured("set_item", &json!({}), &who).is_none());
    }

    #[test]
    fn note_ids_keep_only_those_notes() {
        let mut c = json!({ "notes": [{ "id": "a" }, { "id": "b" }], "groups": [] });
        let args: Map<String, Value> = serde_json::from_value(json!({ "noteIds": ["b"] })).unwrap();
        only_notes(&mut c, &args);
        assert_eq!(c, json!({ "notes": [{ "id": "b" }], "groups": [] }));
    }
}
