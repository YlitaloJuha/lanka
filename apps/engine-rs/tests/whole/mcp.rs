//! `/mcp` end to end: the handshake, the tool lists by token kind, tool calls against what the API says, and the refusals.

use crate::harness::*;
use serde_json::{Value, json};

fn rpc(method: &str, params: Value) -> Value {
    json!({ "jsonrpc": "2.0", "id": 7, "method": method, "params": params })
}

fn tool_names(agent: &Agent) -> Vec<String> {
    let listed = agent.rpc(rpc("tools/list", json!({}))).ok(200);
    listed["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["name"].as_str().unwrap().to_string())
        .collect()
}

fn parsed(text: &str) -> Value {
    serde_json::from_str(text).unwrap_or_else(|_| panic!("not JSON: {text}"))
}

#[test]
fn codex_connect_serves_text_and_all_four_apps_over_stdio() {
    use std::io::{BufRead, BufReader, Write};
    use std::process::{Command, Stdio};

    let w = World::new();
    let e = w.engine("ann");
    e.start_as("Ann");
    let project = e.project("Flight");
    let canvas = e.canvas("Checks", Some(&project));
    let clis = e.get("/api/ai/clis").ok(200);
    let ids: Vec<_> = clis["clis"].as_array().unwrap().iter().map(|c| c["id"].as_str().unwrap()).collect();
    assert_eq!(ids, ["claude", "codex"]);
    e.post("/api/ai/clis/antigravity/connect", json!({})).ok(404);
    e.post("/api/ai/clis/antigravity/session", json!({})).ok(404);
    e.post("/api/ai/clis/codex/connect", json!({})).ok(200);
    let config = std::fs::read_to_string(w.path("codex-home/config.toml"))
        .unwrap()
        .parse::<toml_edit::DocumentMut>()
        .unwrap();
    let entry = &config["mcp_servers"]["lanka"];
    assert_eq!(entry["command"].as_str(), Some(env!("CARGO_BIN_EXE_lanka-engine")));
    let mut child = Command::new(entry["command"].as_str().unwrap())
        .args(entry["args"].as_array().unwrap().iter().map(|a| a.as_str().unwrap()))
        .env_clear()
        .env("LANKA_DESKTOP_DATA", entry["env"]["LANKA_DESKTOP_DATA"].as_str().unwrap())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut output = BufReader::new(child.stdout.take().unwrap());
    let mut ask = |method: &str, params: Value| {
        writeln!(child.stdin.as_mut().unwrap(), "{}", rpc(method, params)).unwrap();
        let mut line = String::new();
        output.read_line(&mut line).unwrap();
        let answer = parsed(&line);
        assert!(answer["error"].is_null() && answer["result"]["isError"] != true, "{answer}");
        answer["result"].clone()
    };
    ask(
        "initialize",
        json!({"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"codex","version":"1"}}),
    );
    let tokens = e.get("/api/tokens").ok(200);
    let agent = tokens["tokens"].as_array().unwrap().iter().find(|t| t["cli"] == "codex").unwrap();
    let chat = e.post("/api/agent-chats", json!({"tokenId": agent["id"]})).ok(201);
    let path = format!("/api/agent-chats/{}", chat["id"].as_str().unwrap());
    e.post(&format!("{path}/messages"), json!({"text":"Check the load test"})).ok(201);
    let waiting = ask("tools/call", json!({"name":"wait_for_requests","arguments":{"timeoutSeconds":1}}));
    let requests = parsed(waiting["content"][0]["text"].as_str().unwrap());
    assert_eq!(requests[0]["message"], "Check the load test");
    assert_eq!(requests[0]["editMode"], "suggest");
    let suggestion = ask("tools/call", json!({"name":"add_note","arguments":{"canvasId":canvas,"text":"Preview check"}}));
    assert_eq!(parsed(suggestion["content"][0]["text"].as_str().unwrap())["suggested"], true);
    ask(
        "tools/call",
        json!({"name":"reply_to_request","arguments":{
            "requestId":requests[0]["id"],"text":"Ready to test",
            "pictures":[{"name":"signal.svg","alt":"Test passed","svg":"<svg xmlns='http://www.w3.org/2000/svg' width='48' height='36'><circle cx='24' cy='18' r='12' fill='green'/></svg>"}]
        }}),
    );
    let answer = &e.get(&path).ok(200)["messages"][1];
    assert_eq!(answer["text"], "Ready to test");
    assert!(answer["canvas"].is_null());
    assert_eq!(answer["files"][0]["alt"], "Test passed");
    assert_eq!(answer["files"][0]["width"], 48);
    let pictures = ask("tools/call", json!({"name":"read_ask_pictures","arguments":{"requestId":requests[0]["id"]}}));
    assert!(
        pictures["content"]
            .as_array()
            .unwrap()
            .iter()
            .any(|p| p["type"] == "image" && p["mimeType"] == "image/webp")
    );

    let list = ask("tools/list", json!({}));
    let reply = list["tools"].as_array().unwrap().iter().find(|t| t["name"] == "reply_to_request").unwrap();
    assert_eq!(reply["inputSchema"]["properties"]["pictures"]["maxItems"], 4);
    e.post(&format!("{path}/messages"), json!({"text":"Add the check now","direct":true})).ok(201);
    let next = ask("tools/call", json!({"name":"list_requests","arguments":{}}));
    assert_eq!(parsed(next["content"][0]["text"].as_str().unwrap())[0]["editMode"], "direct");
    let added = ask("tools/call", json!({"name":"add_note","arguments":{"canvasId":canvas,"text":"First check"}}));
    let edit = &added["structuredContent"]["edits"][0];
    assert_eq!(edit["after"]["text"], "First check");
    assert!(edit["session"].is_string());
    for (name, view, args) in [
        ("list_changes", "changes", json!({"canvasId":canvas})),
        ("list_items", "items", json!({"canvasId":canvas})),
        ("list_milestones", "milestones", json!({"projectId":project})),
        ("read_canvas", "canvas", json!({"canvasId":canvas})),
    ] {
        let tool = list["tools"].as_array().unwrap().iter().find(|t| t["name"] == name).unwrap();
        let uri = format!("ui://lanka/{view}");
        assert_eq!(tool["_meta"]["ui"]["resourceUri"], uri);
        let resource = ask("resources/read", json!({"uri":uri}));
        assert_eq!(resource["contents"][0]["mimeType"], "text/html;profile=mcp-app");
        let result = ask("tools/call", json!({"name":name,"arguments":args}));
        let text = parsed(result["content"][0]["text"].as_str().unwrap());
        let data = &result["structuredContent"];
        if view == "items" {
            assert_eq!(data["actor"], "Codex CLI on this computer");
        }
        match view {
            "changes" => {
                assert_eq!(data["canvases"], text);
                assert_eq!(data["edits"][0]["id"], edit["id"]);
            }
            "canvas" => assert_eq!(data, &text),
            _ => assert_eq!(data[view], text),
        }
    }
    assert!(child.wait().unwrap().success());
    let state = w.path("ann/engine.json");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(std::fs::metadata(&state).unwrap().permissions().mode() & 0o777, 0o600);
    }
    e.delete("/api/ai/clis/codex/connect").ok(200);
    assert!(!state.exists());
}

#[test]
fn the_handshake_names_the_server_and_lists_its_tools() {
    let w = World::new();
    let e = w.engine("ann");
    e.start_as("Ann");
    let agent = e.token("agent", false);
    let init = agent
        .rpc(rpc(
            "initialize",
            json!({ "protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": { "name": "test", "version": "1" } }),
        ))
        .ok(200);
    assert_eq!(init["id"], 7);
    assert_eq!(init["result"]["protocolVersion"], "2025-06-18");
    assert!(init["result"]["capabilities"]["tools"].is_object(), "{init}");
    assert!(
        init["result"]["serverInfo"]["name"]
            .as_str()
            .is_some_and(|n| n.to_lowercase().contains("lanka")),
        "{init}"
    );
    let unknown = agent.rpc(rpc("initialize", json!({ "protocolVersion": "1999-01-01" }))).ok(200);
    assert_eq!(unknown["result"]["protocolVersion"], "2025-11-25");
    assert_eq!(agent.rpc(rpc("ping", json!({}))).ok(200)["result"], json!({}));
    assert_eq!(agent.rpc(rpc("no/such", json!({}))).ok(200)["error"]["code"], -32601);
    let notice = agent.rpc(json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }));
    assert_eq!(notice.status, 202);

    let tools = tool_names(&agent);
    for name in [
        "read_canvas",
        "add_note",
        "set_item",
        "list_items",
        "create_milestone",
        "add_comment",
        "trash_canvas",
    ] {
        assert!(tools.iter().any(|t| t == name), "{name} in {tools:?}");
    }
    let guide = agent.rpc(rpc("resources/read", json!({ "uri": "lanka://guide" }))).ok(200);
    assert!(guide["result"]["contents"][0]["text"].as_str().is_some_and(|t| !t.is_empty()));
}

#[test]
fn a_read_only_token_sees_no_tool_that_changes_a_canvas_and_cannot_call_one() {
    let w = World::new();
    let e = w.engine("ann");
    e.start_as("Ann");
    let writer = e.token("writer", false);
    let reader = e.token("reader", true);
    let canvas = e.canvas("Read me", None);
    let note = writer.note(&canvas, "hello");

    let (all, some) = (tool_names(&writer), tool_names(&reader));
    assert!(some.len() < all.len());
    for changing in [
        "add_note",
        "edit_note",
        "move_node",
        "delete_node",
        "set_item",
        "create_canvas",
        "trash_canvas",
        "create_milestone",
        "close_milestone",
        "set_code_folder",
    ] {
        assert!(all.iter().any(|t| t == changing) && !some.iter().any(|t| t == changing), "{changing}");
    }
    for reading in [
        "read_canvas",
        "list_canvases",
        "list_items",
        "list_comments",
        "add_comment",
        "list_notifications",
    ] {
        assert!(some.iter().any(|t| t == reading), "{reading}");
    }
    let (said, is_error) = reader.tool("add_note", json!({ "canvasId": canvas, "text": "nope" }));
    assert!(is_error && said.contains("not found"), "{said}");
    let (said, is_error) = reader.tool("set_item", json!({ "canvasId": canvas, "noteId": note, "state": "done" }));
    assert!(is_error, "{said}");
    assert_eq!(writer.get(&format!("/canvases/{canvas}")).ok(200)["notes"].as_array().unwrap().len(), 1);
    // Reading and commenting still work
    let (text, is_error) = reader.tool("read_canvas", json!({ "canvasId": canvas }));
    assert!(!is_error && parsed(&text)["notes"][0]["text"] == "hello", "{text}");
    let (_, is_error) = reader.tool("add_comment", json!({ "canvasId": canvas, "noteId": note, "text": "A thought" }));
    assert!(!is_error);
    // The REST door refuses a write the same way
    assert_eq!(reader.post("/canvases", json!({ "title": "Nope" })).status, 403);
}

#[test]
fn tool_calls_answer_what_the_api_says() {
    let w = World::new();
    let e = w.engine("ann");
    e.start_as("Ann");
    let agent = e.token("agent", false);

    let (text, is_error) = agent.tool("list_projects", json!({}));
    assert!(!is_error);
    assert_eq!(parsed(&text), agent.get("/projects").ok(200)["projects"]);
    let project = e.project("Via MCP");
    let (text, _) = agent.tool("create_canvas", json!({ "title": "Made by a tool", "projectId": project }));
    let canvas = parsed(&text)["id"].as_str().unwrap().to_string();
    assert_eq!(agent.get(&format!("/canvases/{canvas}")).ok(200)["title"], "Made by a tool");
    let (listed, _) = agent.tool("list_canvases", json!({}));
    assert!(parsed(&listed).as_array().unwrap().iter().any(|c| c["id"] == json!(canvas)));

    let (text, _) = agent.tool("add_note", json!({ "canvasId": canvas, "text": "Written by a tool" }));
    let note = parsed(&text)["id"].as_str().unwrap().to_string();
    let (text, _) = agent.tool(
        "set_item",
        json!({ "canvasId": canvas, "noteId": note, "state": "planned", "due": "2031-05-06" }),
    );
    assert_eq!(parsed(&text)["state"], "planned");
    let (read, _) = agent.tool("read_canvas", json!({ "canvasId": canvas }));
    assert_eq!(parsed(&read), agent.get(&format!("/canvases/{canvas}")).ok(200));
    let (items, _) = agent.tool("list_items", json!({ "canvasId": canvas }));
    assert_eq!(parsed(&items), agent.get(&format!("/items?canvas={canvas}")).ok(200)["items"]);
    assert_eq!(parsed(&items)[0]["due"], "2031-05-06");

    let (text, _) = agent.tool("create_milestone", json!({ "projectId": project, "name": "M1" }));
    assert_eq!(parsed(&text)["name"], "M1");
    let (text, _) = agent.tool("edit_note", json!({ "canvasId": canvas, "noteId": note, "append": "and edited" }));
    assert_eq!(parsed(&text)["text"], "Written by a tool\nand edited");
    let (history, _) = agent.tool("node_history", json!({ "canvasId": canvas, "noteId": note }));
    assert_eq!(parsed(&history)["versions"].as_array().unwrap().len(), 2);

    let (text, _) = agent.tool("add_comment", json!({ "canvasId": canvas, "noteId": note, "text": "Via MCP" }));
    assert_eq!(parsed(&text)["text"], "Via MCP");
    let (threads, _) = agent.tool("list_comments", json!({ "canvasId": canvas }));
    assert_eq!(parsed(&threads), agent.get(&format!("/canvases/{canvas}/comments")).ok(200)["threads"]);

    let (said, is_error) = agent.tool("read_canvas", json!({}));
    assert!(is_error && said.contains("canvasId"), "{said}");
    let (said, is_error) = agent.tool("read_canvas", json!({ "canvasId": "no-such-canvas" }));
    assert!(is_error, "{said}");
    let (said, is_error) = agent.tool("no_such_tool", json!({}));
    assert!(is_error && said.contains("not found"), "{said}");
    let (_, is_error) = agent.tool("trash_canvas", json!({ "canvasId": canvas }));
    assert!(!is_error);
    assert_eq!(e.get("/api/trash").ok(200)["canvases"][0]["id"], json!(canvas));
}

#[test]
fn mcp_refuses_a_call_without_the_key_or_with_a_bad_token() {
    let w = World::new();
    let e = w.engine("ann");
    e.start_as("Ann");
    let accept = ("Accept", "application/json, text/event-stream");
    let ping = rpc("ping", json!({}));
    // No engine key and no token: the engine answers only its own window
    assert_eq!(e.raw("POST", "/mcp", &[accept], Some(&ping)).status, 403);
    // A token that doesn't exist, or one with the wrong shape (an answer with no body to leave unread)
    for bad in ["Bearer not-a-real-token", "Bearer", "Basic abc"] {
        let said = e.raw("POST", "/mcp", &[accept, ("Authorization", bad)], None);
        assert!(matches!(said.status, 401 | 403), "{bad}: {} {}", said.status, said.body);
    }
    let said = e.raw("POST", "/mcp", &[accept, ("Authorization", "Bearer not-a-real-token")], None);
    assert_eq!(said.status, 401);
    assert!(said.json()["error"]["message"].as_str().unwrap_or_default().contains("Bearer"), "{}", said.body);
    // The app's own window without a connected CLI: told how to connect
    let cookie = format!("lanka-engine={KEY}");
    let unconnected = e.raw("POST", "/mcp", &[accept, ("Cookie", &cookie)], None);
    assert_eq!(unconnected.status, 401);
    assert!(
        unconnected.json()["error"]["message"].as_str().unwrap_or_default().contains("Connect AI"),
        "{}",
        unconnected.body
    );

    let agent = e.token("agent", false);
    assert_eq!(e.raw("GET", "/mcp", &[("Authorization", &format!("Bearer {}", agent.token))], None).status, 405);
    let no_accept = e.raw("POST", "/mcp", &[("Authorization", &format!("Bearer {}", agent.token))], Some(&ping));
    assert_eq!(no_accept.status, 406, "{}", no_accept.body);
    // A revoked token stops working at once
    assert_eq!(agent.rpc(ping.clone()).status, 200);
    e.delete(&format!("/api/tokens/{}", e.get("/api/tokens").ok(200)["tokens"][0]["id"].as_str().unwrap()))
        .ok(204);
    assert_eq!(mcp_post(e.port, Some(&agent.token), ping).status, 401);
}

#[test]
#[cfg(unix)]
fn cancelling_an_active_chat_stops_only_its_local_run() {
    for cli in ["codex", "claude"] {
        let w = World::new();
        let e = w.engine("ann");
        e.start_as("Ann");
        e.post(&format!("/api/ai/clis/{cli}/connect"), json!({})).ok(200);
        let agent = || {
            e.get("/api/tokens").ok(200)["tokens"]
                .as_array()
                .unwrap()
                .iter()
                .find(|t| t["cli"] == cli)
                .unwrap()
                .clone()
        };
        let open = || {
            let chat = e.post("/api/agent-chats", json!({"tokenId": agent()["id"], "fresh":true})).ok(201);
            format!("/api/agent-chats/{}", chat["id"].as_str().unwrap())
        };
        let started = w.path("running");
        std::fs::write(
            w.path(&format!("bin/{cli}")),
            format!("#!/bin/sh\ncat >/dev/null\necho started >> '{}'\nexec sleep 45\n", started.display()),
        )
        .unwrap();
        let first = open();
        let a = e.post(&format!("{first}/messages"), json!({"text":"First"})).ok(201);
        let second = open();
        let b = e.post(&format!("{second}/messages"), json!({"text":"Second"})).ok(201);
        let runs = || std::fs::read_to_string(&started).unwrap_or_default().lines().count();
        eventually("the first run", 10, || (runs() == 1).then_some(()));
        let cancel = |chat: &str, msg: &Value| e.post(&format!("{chat}/cancel"), json!({"messageId":msg["id"]}));
        cancel(&first, &b).ok(409);
        cancel(&first, &a).ok(204);
        eventually("the other run gets its turn", 10, || (runs() == 2).then_some(()));
        assert_eq!(e.get(&second).ok(200)["waiting"], true);
        assert_eq!(e.get(&first).ok(200)["messages"][0]["cancelled"], true);
        cancel(&second, &b).ok(204);
        eventually("the runner stopped", 10, || (agent()["running"] != true).then_some(()));
        assert!(agent()["trouble"].is_null());
        assert!(e.get(&second).ok(200)["waiting"].is_null());
        e.post(&format!("{first}/retry"), json!({})).ok(409);
    }
}

#[test]
#[cfg(unix)]
fn claude_separates_web_search_from_ordinary_chats() {
    let w = World::new();
    let e = w.engine("ann");
    e.start_as("Ann");
    e.post("/api/ai/clis/claude/connect", json!({})).ok(200);
    // The desktop app publishes the engine address for the plugin's stdio bridge.
    std::fs::write(w.path("ann/engine.json"), json!({"port":e.port,"key":super::harness::KEY}).to_string()).unwrap();
    let tokens = e.get("/api/tokens").ok(200);
    let token = tokens["tokens"].as_array().unwrap().iter().find(|t| t["local"] == true).unwrap();
    let open = || {
        e.post("/api/agent-chats", json!({"tokenId":token["id"],"fresh":true})).ok(201)["id"]
            .as_str()
            .unwrap()
            .to_string()
    };
    let web = open();
    e.post(&format!("/api/agent-chats/{web}/messages"), json!({"text":"Public timeline","webSearch":true}))
        .ok(201);
    let local = open();
    assert_ne!(web, local);
    let reply = |id: &str| rpc("tools/call", json!({"name":"reply_to_request","arguments":{"requestId":id,"text":"Done"}}));
    let stub = format!(
        r#"#!/bin/sh
set -eu
case "$*" in
    *'--allowedTools WebSearch'*) mode=web; reply='{}' ;;
    *) mode=local; reply='{}' ;;
esac
printf '%s\n' "$@" > "$CLAUDE_CONFIG_DIR/$mode.args"
cat > "$CLAUDE_CONFIG_DIR/$mode.prompt"
export LANKA_DESKTOP_DATA='{}'
pipe="$CLAUDE_CONFIG_DIR/requests-$$"
mkfifo "$pipe"
'{}' --mcp --as claude < "$pipe" | (
    exec 3>"$pipe"
    printf '%s\n' '{}' >&3
    IFS= read -r requests
    printf '%s\n' "$requests" > "$CLAUDE_CONFIG_DIR/$mode.batch"
    printf '%s\n' "$reply" >&3
    IFS= read -r answer
)
"#,
        reply(&web),
        reply(&local),
        w.path("ann").display(),
        env!("CARGO_BIN_EXE_lanka-engine"),
        rpc("tools/call", json!({"name":"wait_for_requests","arguments":{"timeoutSeconds":0}}))
    );
    std::fs::write(w.path("bin/claude"), stub).unwrap();
    e.post(&format!("/api/agent-chats/{local}/messages"), json!({"text":"Private budget"})).ok(201);
    for (mode, id) in [("web", &web), ("local", &local)] {
        eventually(&format!("a {mode} reply via the Claude bridge"), 12, || {
            (e.get(&format!("/api/agent-chats/{id}")).ok(200)["messages"][1]["text"] == "Done").then_some(())
        });
        let read = |suffix: &str| std::fs::read_to_string(w.path(&format!("claude-home/{mode}.{suffix}"))).unwrap();
        let batch = parsed(&read("batch"));
        let requests = parsed(batch["result"]["content"][0]["text"].as_str().unwrap());
        assert_eq!(requests.as_array().unwrap().len(), 1);
        assert_eq!(requests[0]["id"], id.as_str());
        assert_eq!(requests[0]["webSearch"] == true, mode == "web");
        assert_eq!(requests[0]["editMode"], "suggest");
        let args = read("args");
        let deny = args.split("--disallowedTools\n").nth(1).unwrap().lines().next().unwrap();
        assert!(deny.contains("WebFetch") && deny.contains("Bash"));
        assert_eq!(deny.contains("WebSearch"), mode == "local");
        assert_eq!(read("prompt").contains("Use web search"), mode == "web");
    }
}

#[test]
#[cfg(unix)]
fn codex_answers_without_a_terminal_and_retries_the_same_message() {
    let w = World::new();
    let e = w.engine("ann");
    e.start_as("Ann");
    std::fs::create_dir_all(w.path("codex-home")).unwrap();
    let config = w.path("codex-home/config.toml");
    std::fs::write(&config, "model = 'my-model'\n[mcp_servers.extra]\ncommand = 'other'\n").unwrap();
    e.post("/api/ai/clis/codex/connect", json!({})).ok(200);
    let agent = || {
        e.get("/api/tokens").ok(200)["tokens"]
            .as_array()
            .unwrap()
            .iter()
            .find(|t| t["cli"] == "codex")
            .unwrap()
            .clone()
    };
    assert_eq!(agent()["ready"], true);
    let chat = e.post("/api/agent-chats", json!({"tokenId": agent()["id"]})).ok(201);
    let path = format!("/api/agent-chats/{}", chat["id"].as_str().unwrap());
    e.post(&format!("{path}/retry"), json!({})).ok(409);
    let stub = w.path("bin/codex");
    std::fs::write(&stub, "#!/bin/sh\ncat >/dev/null\necho 'Not logged in' >&2\nexit 1\n").unwrap();
    e.post(&format!("{path}/messages"), json!({"text":"First private question"})).ok(201);
    eventually("a failed run with a sign-in hint", 8, || (agent()["trouble"] == "codex-login").then_some(()));
    let entry = std::fs::read_to_string(&config).unwrap().parse::<toml_edit::DocumentMut>().unwrap();
    let lanka = &entry["mcp_servers"]["lanka"];
    let script = format!(
        r#"#!/bin/sh
set -eu
printf '%s\n' "$@" > "$CODEX_HOME/args"
cat > "$CODEX_HOME/prompt"
export LANKA_DESKTOP_DATA='{}'
pipe="$CODEX_HOME/requests-$$"
mkfifo "$pipe"
'{}' --mcp --as codex < "$pipe" | (
    exec 3>"$pipe"
    printf '%s\n' '{}' >&3
    IFS= read -r requests
    case "$requests" in *'private question'*) ;; *) exit 1 ;; esac
    printf '%s\n' '{}' >&3
    IFS= read -r reply
)
"#,
        lanka["env"]["LANKA_DESKTOP_DATA"].as_str().unwrap(),
        lanka["command"].as_str().unwrap(),
        rpc("tools/call", json!({"name":"wait_for_requests","arguments":{"timeoutSeconds":0}})),
        rpc(
            "tools/call",
            json!({"name":"reply_to_request","arguments":{"requestId":chat["id"],"text":"Answer in Lanka"}})
        ),
    );
    std::fs::write(&stub, script).unwrap();
    e.post(&format!("{path}/retry"), json!({})).ok(204);
    for index in [1, 3, 5] {
        let search = index == 3;
        if index > 1 {
            e.post(&format!("{path}/messages"), json!({"text":"Another private question", "webSearch":search}))
                .ok(201);
        }
        eventually("a reply via the Codex bridge", 10, || {
            (e.get(&path).ok(200)["messages"][index]["text"] == "Answer in Lanka").then_some(())
        });
        let args = std::fs::read_to_string(w.path("codex-home/args")).unwrap();
        let mode = if search { "live" } else { "disabled" };
        assert!(args.contains(&format!("web_search=\"{mode}\"")), "{args}");
        assert_eq!(args.matches("web_search=").count(), 1);
        assert!(args.contains("--sandbox\nread-only") && args.contains("features.shell_tool=false"));
        let prompt = std::fs::read_to_string(w.path("codex-home/prompt")).unwrap();
        assert_eq!(prompt.contains("Use web search"), search);
        assert_eq!(e.get(&path).ok(200)["messages"][index - 1]["webSearch"] == true, search);
    }
    assert!(agent()["trouble"].is_null());
    assert!(!w.path("terminal.log").exists());
    let args = std::fs::read_to_string(w.path("codex-home/args")).unwrap();
    let prompt = std::fs::read_to_string(w.path("codex-home/prompt")).unwrap();
    assert!(
        args.starts_with("exec\n") && args.contains("--sandbox\nread-only") && args.contains("features.shell_tool=false"),
        "{args}"
    );
    assert!(args.contains("reply_to_request") && !args.contains("delete_node") && !args.contains("create_issue"));
    assert!(prompt.contains("wait_for_requests") && prompt.contains("reply_to_request"));
    assert!(!args.contains("private question") && !prompt.contains("private question"));
    e.post(&format!("{path}/retry"), json!({})).ok(409);
    let text = std::fs::read_to_string(&config).unwrap();
    std::fs::write(&config, text.replace("[mcp_servers.lanka]", "[mcp_servers.lanka]\nenabled = false")).unwrap();
    assert!(agent()["ready"].is_null());
}
