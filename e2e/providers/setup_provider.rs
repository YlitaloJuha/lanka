//! Offline executable installed by the shell/PowerShell fixtures. Exercises the real engine over stdio MCP.
use serde_json::{Value, json};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::Path;
use std::process::{Command, Stdio};
use std::{env, fs, io, thread, time::Duration};

fn main() {
    let dir = env::var_os("LANKA_TEST_SETUP_DIR").unwrap();
    let dir = Path::new(&dir);
    assert!(env::var_os("LANKA_ENGINE_KEY").is_none());
    let exe = env::current_exe().unwrap();
    let id = exe.file_stem().unwrap().to_str().unwrap();
    let signed = dir.join(format!("{id}.signed"));
    let args = env::args().skip(1).collect::<Vec<_>>();
    let command = args.join(" ");
    let mut log = fs::OpenOptions::new().append(true).create(true).open(dir.join(format!("{id}.calls"))).unwrap();
    writeln!(log, "{}", args.iter().take(2).cloned().collect::<Vec<_>>().join(" ")).unwrap();
    match (id, command.as_str()) {
        ("codex", "--version") => println!("codex-cli 0.125.0"),
        ("claude", "--version") => println!("2.1.345 (Claude Code)"),
        ("claude", "auth status --json") => println!("{}", json!({"loggedIn":signed.exists()})),
        ("codex", "login status") => {
            if !signed.exists() {
                eprintln!("Not logged in");
                std::process::exit(1);
            }
            eprintln!("Logged in using ChatGPT");
        }
        ("claude", "auth login --claudeai") => {
            println!("https://claude.ai/oauth/authorize?code=true&state=demo");
            let mut line = String::new();
            io::stdin().read_line(&mut line).unwrap();
            assert_eq!(line.trim(), "example#state");
            fs::write(signed, "").unwrap();
        }
        ("codex", "app-server") => {
            let recv = || {
                let mut s = String::new();
                io::stdin().read_line(&mut s).unwrap();
                serde_json::from_str::<Value>(&s).unwrap()
            };
            let init = recv();
            assert_eq!(init["method"], "initialize");
            println!("{}", json!({"id":init["id"],"result":{}}));
            assert_eq!(recv()["method"], "initialized");
            let login = recv();
            assert_eq!(login["method"], "account/login/start");
            assert_eq!(login["params"]["type"], "chatgpt");
            println!(
                "{}",
                json!({"id":login["id"],"result":{"type":"chatgpt","loginId":"demo","authUrl":"https://auth.openai.com/oauth/authorize?state=demo"}})
            );
            for _ in 0..600 {
                if dir.join("finish-codex").is_file() {
                    fs::write(signed, "").unwrap();
                    println!("{}", json!({"method":"account/login/completed","params":{"loginId":"demo","success":true}}));
                    return;
                }
                thread::sleep(Duration::from_millis(50));
            }
            panic!("No test callback");
        }
        ("claude", "plugin configure lanka@lanka --values-stdin") => {
            let values: Value = serde_json::from_reader(io::stdin()).unwrap();
            assert!(values["token"].as_str().is_some_and(|s| !s.is_empty()));
            fs::write(dir.join("configured-claude"), "").unwrap();
        }
        ("claude", arg) if arg.starts_with("plugin ") => {}
        _ if env::var_os("LANKA_UNATTENDED").is_some() && signed.is_file() => {
            let mut input = String::new();
            io::stdin().read_to_string(&mut input).unwrap();
            assert!(input.contains("wait_for_requests"));
            answer(id, dir);
        }
        _ => panic!("Unexpected provider command"),
    }
}

fn answer(id: &str, dir: &Path) {
    // Resolve the bridge through the configuration Lanka wrote, just as each CLI does.
    let server = if id == "codex" {
        let config = fs::read_to_string(dir.join("codex-config/config.toml"))
            .unwrap()
            .parse::<toml_edit::DocumentMut>()
            .unwrap();
        let entry = &config["mcp_servers"]["lanka"];
        json!({
            "command": entry["command"].as_str().unwrap(),
            "args": entry["args"].as_array().unwrap().iter().map(|a| a.as_str().unwrap()).collect::<Vec<_>>(),
            "env": { "LANKA_DESKTOP_DATA": entry["env"]["LANKA_DESKTOP_DATA"].as_str().unwrap() }
        })
    } else {
        let settings: Value = serde_json::from_slice(&fs::read(dir.join("claude-config/settings.json")).unwrap()).unwrap();
        assert_eq!(settings["enabledPlugins"]["lanka@lanka"], true);
        let source = settings["extraKnownMarketplaces"]["lanka"]["source"]["path"].as_str().unwrap();
        let plugin: Value = serde_json::from_slice(&fs::read(Path::new(source).join("lanka/.mcp.json")).unwrap()).unwrap();
        plugin["mcpServers"]["lanka"].clone()
    };
    let command = server["command"].as_str().unwrap();
    let data = server["env"]["LANKA_DESKTOP_DATA"].as_str().unwrap();
    assert_eq!(Path::new(command), Path::new(&env::var_os("SETUP_BRIDGE").unwrap()));
    assert_eq!(Path::new(data), dir.join("data"));
    assert_eq!(server["args"], json!(["--mcp", "--as", id]));
    let mut bridge = Command::new(command)
        .args(server["args"].as_array().unwrap().iter().map(|arg| arg.as_str().unwrap()))
        .env("LANKA_DESKTOP_DATA", data)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut out = BufReader::new(bridge.stdout.take().unwrap()).lines();
    let mut tool = |name: &str, args: Value| {
        let request = json!({"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":name,"arguments":args}});
        writeln!(bridge.stdin.as_mut().unwrap(), "{request}").unwrap();
        let reply = serde_json::from_str::<Value>(&out.next().unwrap().unwrap()).unwrap();
        assert!(reply.get("error").is_none() && reply["result"]["isError"] != true);
        reply["result"].clone()
    };
    let batch = tool("wait_for_requests", json!({"timeoutSeconds":0}));
    let requests: Value = serde_json::from_str(batch["content"][0]["text"].as_str().unwrap()).unwrap();
    assert!(requests[0].to_string().contains("First question"));
    tool("reply_to_request", json!({"requestId":requests[0]["id"],"text":format!("Reply from {id}")}));
    assert!(bridge.wait().unwrap().success());
}
