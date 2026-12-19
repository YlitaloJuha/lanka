//! The agent API: what agents read and write, over HTTP
//! with a bearer token (`/api/v1`) and as MCP tools (`/mcp`). `read` builds a canvas as agents see it, `write` changes
//! canvases as one person's agent, `routes` answers `/api/v1`, `mcp` the tools.
//!
//! What 10b needs from here: `Caller` (who a request speaks for, from `tokens::Agent`), `ApiErr`, `Engine::agent_who`
//! (the writer's names), `Engine::agent_role` (a canvas you can open), and `routes::base_of` (the public base); for the
//! Agents panel and its notices: `asks::listening`, `Engine::ask_pending`, `attention::attention_of`, `is_compacting`.

pub mod ai_clis;
pub mod around;
pub mod asks;
pub mod attention;
pub mod chat_routes;
pub mod chats;
pub mod claude;
mod cli_install;
mod cli_login;
mod cli_setup;
pub mod code_folders;
pub mod comments;
pub mod diagrams;
pub mod extra;
pub mod files;
pub mod import;
pub mod layout;
pub mod mcp;
pub mod mcp_views;
pub mod plugin;
mod progress;
pub mod read;
pub mod repo;
pub mod review;
pub mod rings;
pub mod routes;
pub mod runner;
pub mod schema;
mod suggestions;
mod usage;
pub mod watch_routes;
pub mod watching;
pub mod write;

use super::tokens::Agent;
use std::collections::HashMap;
use std::sync::Mutex;
use tokio::sync::broadcast;

/// An error reply: a status and the message `{error}` carries.
#[derive(Debug)]
pub struct ApiErr(pub u16, pub String);

impl ApiErr {
    pub fn new(status: u16, message: impl Into<String>) -> ApiErr {
        ApiErr(status, message.into())
    }
    pub fn not_found(message: impl Into<String>) -> ApiErr {
        ApiErr(404, message.into())
    }
    pub fn bad(message: impl Into<String>) -> ApiErr {
        ApiErr(400, message.into())
    }
    pub fn forbidden(message: impl Into<String>) -> ApiErr {
        ApiErr(403, message.into())
    }
}

pub type R<T> = Result<T, ApiErr>;

/// Who a call speaks for: the engine's person, as an agent when it came with a token.
#[derive(Clone, Default)]
pub struct Caller {
    pub agent: Option<Agent>,
    pub edit_id: Option<String>,
    pub session: Option<String>,
}

impl Caller {
    /// `mayChange`: read-and-comment tokens can't change canvases.
    pub fn may_change(&self) -> R<()> {
        if self.agent.as_ref().is_some_and(|a| a.read_only) {
            return Err(ApiErr::forbidden("This token can read and comment, not change canvases"));
        }
        Ok(())
    }
}

pub(crate) const ORIGIN_ME: &str = "lanka:me";

/// What the stores tell each other (`agentChats.events`): `Pending` (token id): something waits for that agent;
/// `Approval` (approval id): a step was answered.
#[derive(Clone, Debug)]
pub enum Event {
    Pending(String),
    Approval(String),
    /// Something a wait should look again for: a caller left, a token went, a watch changed.
    Wake,
}

/// A token's open waits and the last one, in ms (`WatchService.waiting`, `RingService.seen`).
#[derive(Default, Clone, Copy)]
pub struct Wait {
    pub open: usize,
    pub last: i64,
    /// When the engine made the token's current ring key.
    pub minted: i64,
}

/// What the agents' stores keep in memory.
pub struct Around {
    events: broadcast::Sender<Event>,
    /// Bridge sessions that read this engine's guide or received a refresh cue after a restart.
    guided: Mutex<std::collections::HashSet<(String, String)>>,
    /// Watch waits per token.
    pub watch_waits: Mutex<HashMap<String, Wait>>,
    /// Ring polls per token.
    pub ring_seen: Mutex<HashMap<String, Wait>>,
    pub runner: runner::Runner,
    pub(crate) setups: cli_setup::Setups,
    suggestions: Mutex<()>,
    /// Calls per token in the current minute (`AgentApi.spent`).
    spent: Mutex<HashMap<String, (i64, u32)>>,
}

/// Calls one token may make a minute, v1 and MCP tool calls together (`TOKEN_BUDGET`).
pub const TOKEN_BUDGET: u32 = 300;
pub const OVER_BUDGET: &str = "Too many calls: a token makes at most 300 a minute. Wait a minute, then go on.";

impl Default for Around {
    fn default() -> Around {
        Around {
            events: broadcast::channel(256).0,
            guided: Mutex::default(),
            watch_waits: Mutex::default(),
            ring_seen: Mutex::default(),
            runner: Default::default(),
            setups: Default::default(),
            suggestions: Default::default(),
            spent: Mutex::default(),
        }
    }
}

impl Around {
    pub fn emit(&self, e: Event) {
        let _ = self.events.send(e);
    }

    /// Counts one call for a token: false once its minute's budget is used up (`AgentApi.spend`).
    pub fn spend(&self, token: &str) -> bool {
        self.spend_at(token, now_ms())
    }

    fn spend_at(&self, token: &str, now: i64) -> bool {
        let mut all = self.spent.lock().expect("spent");
        if let Some(s) = all.get_mut(token).filter(|s| now - s.0 < 60_000) {
            s.1 += 1;
            return s.1 <= TOKEN_BUDGET;
        }
        if all.len() > 1000 {
            all.retain(|_, s| now - s.0 < 60_000);
        }
        all.insert(token.to_string(), (now, 1));
        true
    }

    /// Blocks a blocking-pool thread up to `max`, or until an event `wake` picks (or a `Wake`, or a lagged channel).
    /// `rx` comes from `subscribe`, taken before the state it guards was read, so no event is missed.
    pub fn nap(rx: &mut broadcast::Receiver<Event>, max: std::time::Duration, wake: impl Fn(&Event) -> bool) {
        let Ok(rt) = tokio::runtime::Handle::try_current() else {
            std::thread::sleep(max.min(std::time::Duration::from_millis(250)));
            return;
        };
        rt.block_on(async {
            let _ = tokio::time::timeout(max, async {
                loop {
                    match rx.recv().await {
                        Ok(Event::Wake) | Err(broadcast::error::RecvError::Lagged(_)) => return,
                        Ok(e) if wake(&e) => return,
                        Ok(_) => {}
                        Err(broadcast::error::RecvError::Closed) => std::future::pending::<()>().await,
                    }
                }
            })
            .await;
        });
    }

    pub fn subscribe(&self) -> broadcast::Receiver<Event> {
        self.events.subscribe()
    }
}

pub fn now_ms() -> i64 {
    crate::native::git::now_ms()
}

/// The native routes of this step, added to the router.
pub fn routes(router: axum::Router<std::sync::Arc<crate::native::Engine>>) -> axum::Router<std::sync::Arc<crate::native::Engine>> {
    let router = router.route("/api/ai/usage", axum::routing::get(usage::list));
    ai_clis::routes(claude::routes(watch_routes::routes(chat_routes::routes(router))))
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_token_has_a_budget_a_minute() {
        let a = super::Around::default();
        assert!((0..300).all(|_| a.spend_at("t", 1000)));
        assert!(!a.spend_at("t", 2000));
        assert!(a.spend_at("u", 2000));
        assert!(a.spend_at("t", 61_000));
    }

    use crate::native::git::implement::WHOSE_WORDS;

    #[test]
    fn the_guides_and_the_session_brief_share_the_whose_words_text() {
        assert!(super::mcp::mcp_guide().contains(WHOSE_WORDS));
        assert!(super::routes::guide("http://x").contains(WHOSE_WORDS));
    }

    #[test]
    fn startup_and_both_guides_explain_chat_modes_and_request_ids() {
        let startup = super::mcp::spec()["initialize"]["instructions"].as_str().expect("instructions");
        let api = super::routes::guide("http://x");
        for (name, text) in [("startup", startup), ("MCP", super::mcp::mcp_guide()), ("API", api.as_str())] {
            for field in ["editMode", "read-only", "suggest", "direct", "messageId"] {
                assert!(text.contains(field), "{name} is missing {field}");
            }
        }
    }

    #[test]
    fn the_guides_tell_agents_not_to_guess_who_owns_a_task() {
        for g in [super::mcp::mcp_guide().to_string(), super::routes::guide("http://x")] {
            assert!(g.contains("give them to your person"));
            assert!(g.contains("Never guess other people as owners."));
        }
    }

    /// `[[Title]]` links went in the pivot: nothing Lanka hands agents may teach them again (a Mermaid `A[[Queue]]` shape in code is a diagram's).
    #[test]
    fn no_guide_teaches_note_links() {
        let fenced = regex::Regex::new(r"(?s)```.*?```").unwrap();
        let ticks = regex::Regex::new(r"`[^`\n]*`").unwrap();
        let links = regex::Regex::new(r"\[\[[^\]\n]+\]\]").unwrap();
        let instructions = super::mcp::spec()["initialize"]["instructions"].as_str().expect("instructions").to_string();
        for (name, text) in [
            ("mcp guide", super::mcp::mcp_guide().to_string()),
            ("api guide", super::routes::guide("http://x")),
            ("instructions", instructions),
        ] {
            let plain = ticks.replace_all(&fenced.replace_all(&text, ""), "").to_string();
            assert!(!links.is_match(&plain), "{name}");
        }
        assert!(
            !regex::Regex::new(r"(?i)wiki.?link|link (?:to )?another note")
                .unwrap()
                .is_match(super::mcp::mcp_guide())
        );
    }
}
