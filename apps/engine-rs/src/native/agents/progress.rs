//! Ephemeral activity for one private run. Tool IDs stay in memory solely to match completions.

use super::ai_clis::Cli;
use super::chats::LANKA_TOOLS_RULE;
use serde_json::{Value, json};

struct Step {
    id: String,
    tool: &'static str,
    activity: Option<&'static str>,
    failed: bool,
}

pub(super) struct Progress {
    started_at: String,
    steps: Vec<Step>,
}

fn labels(name: &str) -> Option<(&'static str, &'static str)> {
    Some(match name {
        "wait_for_requests" | "list_requests" | "reply_to_request" | "permission_prompt" | "ring_key" | "ack_events" | "ToolSearch" => return None,
        "read_canvas" => ("Read canvas", "Reading canvas"),
        "read_note" => ("Read note", "Reading a note"),
        "list_canvases" => ("List canvases", "Listing canvases"),
        "list_items" => ("List items", "Checking items"),
        "list_changes" => ("List changes", "Checking changes"),
        "read_guide" => ("Read guide", "Reading the Lanka guide"),
        "read_ask_pictures" | "read_comment_files" => ("Read attachments", "Reading attachments"),
        "search" => ("Search Lanka", "Searching Lanka"),
        "add_note" | "edit_note" => ("Draft note", "Working on a note"),
        "create_canvas" => ("Prepare canvas", "Preparing a canvas"),
        "set_item" => ("Update item", "Working on an item"),
        "WebSearch" | "web_search" => ("Search web", "Searching the web"),
        "WebFetch" | "web_fetch" => ("Read web page", "Reading a web page"),
        "Read" => ("Read file", "Reading a file"),
        "Grep" | "Glob" => ("Search files", "Searching files"),
        "Write" | "Edit" | "MultiEdit" | "NotebookEdit" | "file_change" => ("Edit files", "Editing files"),
        "Bash" | "command_execution" => ("Run command", "Running a command"),
        _ => ("Tool call", "Using a tool"),
    })
}

impl Progress {
    pub fn new(started_at: String) -> Self {
        Self { started_at, steps: vec![] }
    }

    fn start(&mut self, id: &str, name: &str) -> bool {
        let Some((tool, activity)) = labels(name) else { return false };
        if id.is_empty() || id.len() > 256 || self.steps.len() >= super::runner::STEPS_MAX || self.steps.iter().any(|s| s.id == id) {
            return false;
        }
        self.steps.push(Step {
            id: id.into(),
            tool,
            activity: Some(activity),
            failed: false,
        });
        true
    }

    fn finish(&mut self, id: &str, failed: bool) -> bool {
        let Some(step) = self.steps.iter_mut().find(|s| s.id == id && s.activity.is_some()) else {
            return false;
        };
        step.activity = None;
        step.failed = failed;
        true
    }

    pub fn observe(&mut self, cli: Cli, line: &Value) -> bool {
        let mut changed = false;
        match (cli, line["type"].as_str()) {
            (Cli::Claude, Some("assistant" | "user")) => {
                for part in line["message"]["content"].as_array().into_iter().flatten() {
                    match part["type"].as_str() {
                        Some("tool_use" | "server_tool_use") => {
                            let (Some(id), Some(name)) = (part["id"].as_str(), part["name"].as_str()) else {
                                continue;
                            };
                            let tool = name.strip_prefix(LANKA_TOOLS_RULE).and_then(|s| s.strip_prefix("__")).unwrap_or(name);
                            changed |= self.start(id, tool);
                        }
                        Some("tool_result" | "web_search_tool_result" | "web_fetch_tool_result") => {
                            if let Some(id) = part["tool_use_id"].as_str() {
                                changed |= self.finish(id, part["is_error"] == true);
                            }
                        }
                        _ => {}
                    }
                }
            }
            (Cli::Codex, Some("item.started" | "item.completed")) => {
                let item = &line["item"];
                let Some(id) = item["id"].as_str() else { return false };
                let tool = match item["type"].as_str() {
                    Some("mcp_tool_call") if item["server"] == "lanka" => item["tool"].as_str(),
                    Some("mcp_tool_call") => Some("external"),
                    Some(t @ ("web_search" | "command_execution" | "file_change")) => Some(t),
                    _ => return false,
                };
                // Codex can send just the completion for short tools.
                if let Some(tool) = tool {
                    changed |= self.start(id, tool);
                }
                if line["type"] == "item.completed" {
                    changed |= self.finish(
                        id,
                        item["status"] == "failed" || !item["error"].is_null() || item["exit_code"].as_i64().is_some_and(|n| n != 0),
                    );
                }
            }
            _ => {}
        }
        changed
    }

    pub fn steps(&self) -> Vec<Value> {
        self.steps
            .iter()
            .map(|s| {
                if s.failed {
                    json!({"tool":s.tool,"failed":true})
                } else {
                    json!({"tool":s.tool})
                }
            })
            .collect()
    }

    pub fn view(&self, message: &str) -> Value {
        let mut progress = self.summary();
        progress["messageId"] = json!(message);
        progress["steps"] = Value::Array(self.steps());
        progress
    }

    pub fn summary(&self) -> Value {
        let mut progress = json!({"startedAt":self.started_at});
        if let Some(activity) = self.steps.iter().rev().find_map(|s| s.activity) {
            progress["activity"] = json!(activity);
        }
        progress
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn claude_parallel_calls_never_include_untrusted_names_text_or_inputs() {
        let mut p = Progress::new("start".into());
        p.observe(
            Cli::Claude,
            &json!({"type":"assistant","message":{"content":[
                {"type":"thinking","thinking":"secret"},
                {"type":"tool_use","id":"a","name":"mcp__plugin_lanka_lanka__wait_for_requests"},
                {"type":"tool_use","id":"b","name":"secret-tool","input":{"text":"secret"}},
                {"type":"tool_use","id":"c","name":"WebSearch","input":{"query":"secret"}}
            ]}}),
        );
        assert_eq!(p.view("m")["activity"], "Searching the web");
        p.observe(
            Cli::Claude,
            &json!({"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"c","content":"secret","is_error":true}]}}),
        );
        assert_eq!(p.view("m")["activity"], "Using a tool");
        assert_eq!(p.summary(), json!({"startedAt":"start","activity":"Using a tool"}));
        p.observe(
            Cli::Claude,
            &json!({"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"b"}]}}),
        );
        assert_eq!(
            p.view("m"),
            json!({"startedAt":"start","messageId":"m","steps":[{"tool":"Tool call"},{"tool":"Search web","failed":true}]})
        );
    }

    #[test]
    fn codex_ignores_reasoning_and_only_records_each_call_once() {
        let mut p = Progress::new("start".into());
        for kind in ["item.started", "item.completed"] {
            for item in [
                json!({"id":"a","type":"reasoning","text":"secret"}),
                json!({"id":"b","type":"mcp_tool_call","server":"lanka","tool":"reply_to_request","arguments":{"text":"secret"}}),
                json!({"id":"c","type":"web_search","query":"secret"}),
            ] {
                p.observe(Cli::Codex, &json!({"type":kind,"item":item}));
            }
        }
        assert_eq!(p.summary(), json!({"startedAt":"start"}));
        assert_eq!(p.view("m"), json!({"startedAt":"start","messageId":"m","steps":[{"tool":"Search web"}]}));
    }
}
