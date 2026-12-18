//! Daily token totals and the latest reported allowances. No identifiers, prompts or CLI output.

use super::ai_clis::Cli;
use super::claude::{allowed, blocking, error, not_here};
use crate::native::Engine;
use crate::native::body::reply;
use crate::native::db;
use axum::body::Body;
use axum::extract::{ConnectInfo, Request, State};
use axum::http::Response;
use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::net::SocketAddr;
use std::sync::Arc;

const WINDOWS: [&str; 4] = ["session", "weekly", "monthly", "credit"];

#[derive(Clone, Serialize, Deserialize)]
struct Limit {
    recorded_at: i64,
    resets_at: Option<i64>,
    remaining_percent: f64,
}

#[derive(Clone, Default)]
pub(super) struct Usage {
    input: i64,
    cached: i64,
    output: i64,
    cost: Option<f64>,
    limits: BTreeMap<&'static str, Limit>,
}

impl Usage {
    fn limit(&mut self, window: &'static str, remaining: f64, reset: &Value) {
        if !(0.0..=100.0).contains(&remaining) {
            return;
        }
        let resets_at = reset
            .as_i64()
            .filter(|n| (1..=253_402_300_799_000).contains(n))
            .map(|n| if n < 1_000_000_000_000 { n * 1000 } else { n });
        self.limits.insert(
            window,
            Limit {
                recorded_at: super::now_ms(),
                resets_at,
                remaining_percent: remaining,
            },
        );
    }

    pub fn observe(&mut self, cli: Cli, line: &Value) {
        let tokens = |k: &str| line["usage"][k].as_u64().and_then(|n| u32::try_from(n).ok()).map(i64::from).unwrap_or_default();
        match (cli, line["type"].as_str()) {
            (Cli::Claude, Some("rate_limit_event")) => {
                let info = &line["rate_limit_info"];
                let window = match info["rateLimitType"].as_str() {
                    Some("five_hour") => "session",
                    Some("seven_day") => "weekly",
                    _ => return,
                };
                if let Some(used) = info["utilization"].as_f64() {
                    self.limit(window, 100.0 - 100.0 * used, &info["resetsAt"]);
                }
            }
            // Some streams only report turn.completed. Never infer allowances from its token totals.
            (Cli::Codex, _) if line["method"] == "account/rateLimits/updated" => {
                let info = &line["params"]["rateLimits"];
                if !info["limitId"].is_null() && info["limitId"] != "codex" {
                    return;
                }
                for value in [&info["primary"], &info["secondary"]] {
                    let window = match value["windowDurationMins"].as_i64() {
                        Some(300) => "session",
                        Some(10080) => "weekly",
                        Some(43200) => "monthly",
                        _ => continue,
                    };
                    if let Some(used) = value["usedPercent"].as_f64() {
                        self.limit(window, 100.0 - used, &value["resetsAt"]);
                    }
                }
                let credits = &info["individualLimit"];
                if let Some(left) = credits["remainingPercent"].as_f64() {
                    self.limit("credit", left, &credits["resetsAt"]);
                }
            }
            (Cli::Claude, Some("result")) => {
                self.cached = tokens("cache_read_input_tokens");
                self.input = tokens("input_tokens") + self.cached + tokens("cache_creation_input_tokens");
                self.output = tokens("output_tokens");
                self.cost = line["total_cost_usd"].as_f64().filter(|n| n.is_finite() && *n >= 0.0);
            }
            (Cli::Codex, Some("turn.completed")) => {
                // Codex includes cached input in input_tokens and reasoning in output_tokens.
                self.input += tokens("input_tokens");
                self.cached += tokens("cached_input_tokens").min(tokens("input_tokens"));
                self.output += tokens("output_tokens");
            }
            _ => {}
        }
    }

    pub fn annotate(&self, facts: &mut serde_json::Map<String, Value>) {
        if self.input + self.output > 0 {
            facts.insert("tokens".into(), json!(self.input + self.output));
        }
        if let Some(cost) = self.cost.filter(|n| *n > 0.0) {
            facts.insert("costUsd".into(), json!(cost));
        }
    }

    pub fn save(&self, db: &Connection, cli: Cli, token_id: &str) -> rusqlite::Result<()> {
        if self.input + self.output > 0 {
            db.execute(
                "INSERT INTO agent_usage (day, cli, runs, input, cached, output, cost_usd, priced)
                 VALUES (date('now','localtime'), ?1, 1, ?2, ?3, ?4, ?5, ?5 IS NOT NULL)
                 ON CONFLICT(day, cli) DO UPDATE SET runs = runs + 1, input = input + excluded.input,
                   cached = cached + excluded.cached, output = output + excluded.output,
                   cost_usd = CASE WHEN priced + excluded.priced > 0 THEN coalesce(cost_usd, 0) + coalesce(excluded.cost_usd, 0) END,
                   priced = priced + excluded.priced",
                params![cli.id(), self.input, self.cached, self.output, self.cost],
            )?;
        }
        // A disconnected run can finish after the next account has connected.
        if !self.limits.is_empty() && active_token(db, cli).is_some_and(|(id, _)| id == token_id) {
            for (window, limit) in &self.limits {
                db::set_setting(db, &format!("usage-limit/{}/{window}", cli.id()), &json!(limit).to_string())?;
            }
        }
        Ok(())
    }
}

pub(super) fn clear_limits(db: &Connection, cli: Cli) -> rusqlite::Result<()> {
    db.execute("DELETE FROM app_setting WHERE key GLOB ?1", [format!("usage-limit/{}/*", cli.id())])?;
    Ok(())
}

fn active_token(db: &Connection, cli: Cli) -> Option<(String, i64)> {
    let source = match cli {
        Cli::Codex => "local-codex",
        Cli::Claude => "local",
    };
    let (id, created): (String, String) = db
        .query_row(
            "SELECT id, created_at FROM api_token WHERE source = ?1
         AND (expires_at IS NULL OR julianday(expires_at) > julianday('now'))
         ORDER BY created_at DESC, rowid DESC LIMIT 1",
            [source],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .ok()?;
    Some((id, crate::native::canvas::format::js_date_ms(&created)?))
}

fn limits(db: &Connection, now: i64) -> Vec<Value> {
    let mut out = vec![];
    for provider in Cli::ALL {
        let Some((_, since)) = active_token(db, provider) else { continue };
        let cli = provider.id();
        for window in WINDOWS {
            let Some(data) = db::get_setting(db, &format!("usage-limit/{cli}/{window}")) else {
                continue;
            };
            let Ok(limit) = serde_json::from_str::<Limit>(&data) else { continue };
            if limit.recorded_at >= since && now < limit.resets_at.unwrap_or_else(|| limit.recorded_at.saturating_add(86_400_000)) {
                out.push(json!({
                    "cli":cli, "window":window, "recordedAt":limit.recorded_at,
                    "resetsAt":limit.resets_at, "remainingPercent":limit.remaining_percent,
                }));
            }
        }
    }
    out
}

fn days(db: &Connection) -> rusqlite::Result<Vec<Value>> {
    db.prepare("SELECT day, cli, runs, input, cached, output, cost_usd, priced FROM agent_usage ORDER BY day, cli")?
        .query_map([], |r| {
            Ok(json!({
                "day": r.get::<_, String>(0)?, "cli": r.get::<_, String>(1)?, "runs": r.get::<_, i64>(2)?,
                "input": r.get::<_, i64>(3)?, "cached": r.get::<_, i64>(4)?, "output": r.get::<_, i64>(5)?,
                "costUsd": r.get::<_, Option<f64>>(6)?, "priced": r.get::<_, i64>(7)?,
            }))
        })?
        .collect()
}

pub(super) async fn list(State(e): State<Arc<Engine>>, ConnectInfo(peer): ConnectInfo<SocketAddr>, req: Request) -> Response<Body> {
    if !allowed(peer, req.headers()) {
        return not_here();
    }
    blocking(move || {
        let db = e.db.lock().expect("db");
        match days(&db) {
            Ok(days) => reply(200, &json!({ "days": days, "limits": limits(&db, super::now_ms()) })),
            Err(_) => error(500, "Lanka couldn’t read usage on this computer."),
        }
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::native::tokens::{self, Source};

    fn token(db: &Connection, cli: Cli) -> String {
        let source = if cli == Cli::Claude { Source::Local } else { Source::LocalCli(cli.id()) };
        tokens::create(db, "person", cli.name(), None, false, source).1["id"]
            .as_str()
            .unwrap()
            .to_string()
    }

    #[test]
    fn disconnect_and_late_runs_never_restore_old_limits_or_drop_token_totals() {
        let db = Connection::open_in_memory().unwrap();
        crate::native::db::run_asset(&db, crate::native::db::JOURNAL_SQL).unwrap();
        let first = token(&db, Cli::Claude);
        let mut usage = Usage::default();
        usage.observe(
            Cli::Claude,
            &json!({"type":"rate_limit_event","rate_limit_info":{"rateLimitType":"seven_day","utilization":0.8}}),
        );
        usage.observe(Cli::Claude, &json!({"type":"result","usage":{"input_tokens":10}}));
        usage.save(&db, Cli::Claude, &first).unwrap();
        let now = super::super::now_ms();
        assert_eq!(limits(&db, now).len(), 1);
        assert!(tokens::revoke(&db, &first, "person"));
        assert!(limits(&db, now).is_empty());
        clear_limits(&db, Cli::Claude).unwrap();
        let next = token(&db, Cli::Claude);
        usage.save(&db, Cli::Claude, &first).unwrap();
        assert!(limits(&db, now).is_empty());
        assert_eq!(days(&db).unwrap()[0]["input"], 20);
        usage.observe(
            Cli::Claude,
            &json!({"type":"rate_limit_event","rate_limit_info":{"rateLimitType":"seven_day","utilization":0.1}}),
        );
        usage.save(&db, Cli::Claude, &next).unwrap();
        assert_eq!(limits(&db, now)[0]["remainingPercent"], 90.0);
    }

    #[test]
    fn limits_only_keep_valid_provider_percentages_and_expire_on_reset() {
        let db = Connection::open_in_memory().unwrap();
        crate::native::db::run_asset(&db, crate::native::db::JOURNAL_SQL).unwrap();
        let id = token(&db, Cli::Claude);
        let reset = super::super::now_ms() / 1000 + 1_000;
        let mut usage = Usage::default();
        let event = |kind, fraction| {
            json!({"type":"rate_limit_event","rate_limit_info":{
                "rateLimitType":kind,"utilization":fraction,"resetsAt":reset,"account":"secret"
            }})
        };
        for line in [
            event("seven_day", 0.1),
            event("seven_day", 0.85),
            event("five_hour", 63.0),
            event("secret", 0.1),
        ] {
            usage.observe(Cli::Claude, &line);
        }
        usage.save(&db, Cli::Claude, &id).unwrap();
        assert!(days(&db).unwrap().is_empty());
        let rows = limits(&db, reset * 1000 - 1);
        assert_eq!(rows.len(), 1);
        assert_eq!(
            rows[0],
            json!({
                "cli":"claude", "window":"weekly", "remainingPercent":15.0, "resetsAt":reset * 1000, "recordedAt":rows[0]["recordedAt"]
            })
        );
        assert!(limits(&db, reset * 1000).is_empty());
    }

    #[test]
    fn codex_quotas_use_reported_windows_without_estimating_from_tokens() {
        let db = Connection::open_in_memory().unwrap();
        crate::native::db::run_asset(&db, crate::native::db::JOURNAL_SQL).unwrap();
        let id = token(&db, Cli::Codex);
        let mut usage = Usage::default();
        usage.observe(Cli::Codex, &json!({"type":"turn.completed","usage":{"input_tokens":4}}));
        usage.save(&db, Cli::Codex, &id).unwrap();
        let now = super::super::now_ms();
        assert!(limits(&db, now).is_empty());
        let mut update = json!({"method":"account/rateLimits/updated","params":{"rateLimits":{
            "limitId":"other","primary":{"windowDurationMins":10080,"usedPercent":99},
            "individualLimit":{"remainingPercent":100}
        }}});
        let mut usage = Usage::default();
        usage.observe(Cli::Codex, &update);
        usage.save(&db, Cli::Codex, &id).unwrap();
        assert!(limits(&db, now).is_empty());
        update["params"]["rateLimits"]["limitId"] = json!("codex");
        usage.observe(Cli::Codex, &update);
        usage.save(&db, Cli::Codex, &id).unwrap();
        let rows = limits(&db, now);
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0]["window"], "weekly");
        assert_eq!(rows[0]["remainingPercent"], 1.0);
        assert_eq!(rows[1]["window"], "credit");
        assert_eq!(rows[1]["remainingPercent"], 100.0);
        assert!(limits(&db, now + 86_401_000).is_empty());
    }

    #[test]
    fn claude_run_facts_still_include_token_and_cost_totals() {
        let facts = super::super::runner::read_run_stream(
            r#"{"type":"result","total_cost_usd":0.5,"usage":{"input_tokens":8,"cache_read_input_tokens":20,"cache_creation_input_tokens":2,"output_tokens":5}}"#,
        );
        assert_eq!(facts.get("tokens"), Some(&json!(35)));
        assert_eq!(facts.get("costUsd"), Some(&json!(0.5)));
    }

    #[test]
    fn only_final_reports_count_and_a_cache_hit_is_input_once() {
        let db = Connection::open_in_memory().unwrap();
        crate::native::db::run_asset(&db, crate::native::db::JOURNAL_SQL).unwrap();
        let mut claude = Usage::default();
        claude.observe(Cli::Claude, &json!({"type":"assistant", "usage":{"input_tokens":999}}));
        claude.observe(Cli::Claude, &json!({"type":"result", "usage":{"input_tokens":-20,"output_tokens":"?"}}));
        claude.save(&db, Cli::Claude, "test").unwrap();
        assert!(days(&db).unwrap().is_empty());
        claude.observe(
            Cli::Claude,
            &json!({"type":"result", "total_cost_usd":0.125,
            "usage":{"input_tokens":12, "cache_read_input_tokens":20, "cache_creation_input_tokens":8, "output_tokens":5}}),
        );
        claude.save(&db, Cli::Claude, "test").unwrap();
        claude.save(&db, Cli::Claude, "test").unwrap();
        let mut codex = Usage::default();
        for _ in 0..2 {
            codex.observe(
                Cli::Codex,
                &json!({"type":"turn.completed", "usage":{"input_tokens":32, "cached_input_tokens":19, "output_tokens":7, "reasoning_output_tokens":3}}),
            );
        }
        codex.save(&db, Cli::Codex, "test").unwrap();
        let rows = days(&db).unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(
            rows[0],
            json!({"day":rows[0]["day"],"cli":"claude","runs":2,"input":80,"cached":40,"output":10,"costUsd":0.25,"priced":2})
        );
        assert_eq!(
            rows[1],
            json!({"day":rows[0]["day"],"cli":"codex","runs":1,"input":64,"cached":38,"output":14,"costUsd":null,"priced":0})
        );
    }
}
