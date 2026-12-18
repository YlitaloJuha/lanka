//! Lanka's Claude Code plugin and Connect (`agents/claude-plugin.ts`, `claude-local.ts`'s `connectHere`, `refreshLocalPlugin`,
//! `routes/claude-plugin.ts`' `POST /api/claude/local/connect`): the plugin built per address (manifest, MCP connection,
//! skills, and for the desktop app the ring monitor and hooks as the app's own commands), written into a local folder,
//! installed with `claude plugin …`, given a token and allowed in Claude Code's settings. The skills' texts come from the TS
//! engine's own (`assets/claude-plugin/`, written by `scripts/engine-assets.ts`).

use super::claude::{PLUGIN_NAME, claude_elsewhere, claude_path};
use crate::native::Engine;
use crate::native::tokens::{self, Source};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

const SPEC: &str = include_str!("../../../assets/claude-plugin/spec.md");
const BRING: &str = include_str!("../../../assets/claude-plugin/bring.md");
const LISTEN: &str = include_str!("../../../assets/claude-plugin/listen.md");
const KEYWORD_CONTEXT: &str = include_str!("../../../assets/claude-plugin/keyword-context.txt");
const KEYWORD_LISTEN: &str = include_str!("../../../assets/claude-plugin/keyword-listen.txt");

const RING_MONITOR: &str = "Lanka: asks and watched changes waiting for you";
const LISTEN_WORDS: &str = "lanka listen";
/// Claude Code's permission rule for every tool of Lanka's plugin (Connect allows it).
const LANKA_TOOLS_RULE: &str = "mcp__plugin_lanka_lanka";
/// Tools Claude Code still asks about after Connect.
const ASK_FIRST_TOOLS: [&str; 11] = [
    "undo_agent_edit",
    "delete_node",
    "trash_canvas",
    "create_canvas",
    "duplicate_canvas",
    "set_template",
    "import_markdown",
    "import_tracker",
    "create_issue",
    "start_branch",
    "set_code_folder",
];
/// core `ATTENTION_KINDS` but `usage_limit`.
const ATTENTION_MATCHER: &str =
    "permission_prompt|idle_prompt|elicitation_dialog|elicitation_url_dialog|agent_needs_input|quota_auto_resume_stale|quota_auto_resume_disabled";
const UPDATED: &str = "Updated Lanka’s plugin";

fn tool(t: &str) -> String {
    format!("mcp__plugin_{PLUGIN_NAME}_lanka__{t}")
}

/// The desktop app's executable: Claude Code's stdio MCP server (`Lanka --mcp`), hooks (`--hook`) and ring (`--ring`).
#[derive(Clone, Debug, Default)]
pub struct AppExe {
    pub command: String,
    pub args: Vec<String>,
    pub data: Option<String>,
}

fn pretty(v: &Value) -> String {
    format!("{}\n", serde_json::to_string_pretty(v).unwrap_or_default())
}

/// One shell word in single quotes.
fn shell_word(s: &str) -> String {
    format!("'{}'", s.replace('\'', "'\\''"))
}

fn frontmatter(fields: &[String]) -> String {
    format!("---\n{}\n---\n\n", fields.join("\n"))
}

/// `new URL(origin).host`.
fn host_of(origin: &str) -> String {
    url::Url::parse(origin)
        .ok()
        .and_then(|u| u.host_str().map(|h| (h.to_string(), u.port())))
        .map(|(h, p)| p.map_or(h.clone(), |p| format!("{h}:{p}")))
        .unwrap_or_default()
}

/// The plugin's files for one address; with `app`, MCP goes through the app, and the ring, the listen skill and the hooks come with it.
pub fn plugin_files(origin: &str, app: Option<&AppExe>) -> BTreeMap<String, String> {
    let host = host_of(origin);
    let mut files = BTreeMap::new();
    files.insert(
        ".claude-plugin/plugin.json".to_string(),
        pretty(&json!({
            "name": PLUGIN_NAME,
            "displayName": "Lanka",
            "description": format!("Plan, spec and track engineering projects with Lanka at {host}: canvases, asks and agents."),
            "author": { "name": "Lanka" },
            "homepage": origin,
            "userConfig": { "token": {
                "type": "string",
                "title": "Lanka token",
                "description": format!("An API token from Lanka at {host} (Settings → Advanced → API tokens). Claude Code keeps it in your system keychain."),
                "required": true,
                "sensitive": true,
            } },
        })),
    );
    let server = match app {
        Some(a) => {
            let args = super::ai_clis::mcp_args(a.args.clone(), super::ai_clis::Cli::Claude);
            let mut o = json!({ "type": "stdio", "command": a.command, "args": args });
            if let Some(d) = &a.data {
                o["env"] = json!({ "LANKA_DESKTOP_DATA": d });
            }
            o
        }
        None => json!({ "type": "http", "url": format!("{origin}/mcp"), "headers": { "Authorization": "Bearer ${user_config.token}" } }),
    };
    files.insert(".mcp.json".into(), pretty(&json!({ "mcpServers": { "lanka": server } })));
    files.insert(
        "skills/spec/SKILL.md".into(),
        frontmatter(&[
            format!("description: Keep the task's spec in Lanka ({host}) current while coding in a Git repo whose specs live in a Lanka project: find its item, set it in progress, put the note's link in the pull or merge request, update the diagram when the design changes, and mark it done. Use when starting, reshaping or finishing coding work in such a repo."),
            "argument-hint: \"[Lanka note link or words]\"".into(),
            "allowed-tools:".into(),
            "  - Bash(git remote get-url origin)".into(),
            "  - Bash(git branch --show-current)".into(),
            format!("  - {}", tool("repo_projects")),
        ]) + SPEC,
    );
    files.insert(
        "skills/bring/SKILL.md".into(),
        frontmatter(&[
            format!("description: Bring this repo's docs, designs and plans into Lanka ({host}) as canvases the team edits live: find the project, agree the canvases, import the Markdown, draw the diagrams, add the open work. Use when your person asks to bring, import or move a repo's specs into Lanka."),
            "argument-hint: \"[what to bring, or a folder]\"".into(),
            "allowed-tools:".into(),
            "  - Bash(git remote get-url origin)".into(),
            format!("  - {}", tool("repo_projects")),
            format!("  - {}", tool("list_projects")),
            format!("  - {}", tool("list_canvases")),
            format!("  - {}", tool("search")),
        ]) + BRING,
    );
    files.insert(
        "skills/canvases/SKILL.md".into(),
        frontmatter(&[format!("description: How Lanka canvases ({host}) work: notes, Lanka syntax (variables, math, Mermaid flowcharts and sequence diagrams), spec tracking, and Lanka's MCP tools. Read before reading or changing a Lanka canvas.")])
            + super::mcp::mcp_guide(),
    );
    if let Some(a) = app {
        files.extend(app_files(&host, a));
    }
    files
}

fn app_files(host: &str, app: &AppExe) -> BTreeMap<String, String> {
    let mut cli = app.args.clone();
    if let Some(d) = &app.data {
        cli.push(format!("--lanka-data={d}"));
    }
    let line = std::iter::once(&app.command)
        .chain(cli.iter())
        .map(|s| shell_word(s))
        .collect::<Vec<_>>()
        .join(" ");
    let ring = format!("{line} --ring \"${{CLAUDE_PLUGIN_DATA}}\"");
    let save_ring = format!("{line} --ring save \"${{CLAUDE_PLUGIN_DATA}}\"");
    let hook = |kind: &str, extra: (&str, Value)| {
        let mut args = cli.clone();
        args.extend(["--hook", kind, "${CLAUDE_PLUGIN_ROOT}", "${CLAUDE_PLUGIN_DATA}"].map(String::from));
        let mut h = json!({ "type": "command", "command": app.command, "args": args });
        h[extra.0] = extra.1;
        h
    };
    let mut files = BTreeMap::new();
    files.insert(
        "monitors/monitors.json".into(),
        pretty(&json!([{ "name": "ring", "command": ring, "description": RING_MONITOR, "when": format!("on-skill-invoke:{PLUGIN_NAME}:listen") }])),
    );
    files.insert(
        "hooks/hooks.json".into(),
        pretty(&json!({
            "description": format!("Lanka: tell Lanka when Claude Code waits for you (a permission prompt, a question, your input) in a session that uses Lanka; send questions and approvals to Lanka while it answers Lanka; bring Lanka in when a prompt says \"lanka\", and listen on \"{LISTEN_WORDS}\""),
            "hooks": {
                "UserPromptSubmit": [{ "hooks": [hook("keyword", ("timeout", json!(5)))] }],
                "PostToolUse": [{ "hooks": [hook("after", ("async", json!(true)))] }],
                "PreToolUse": [{ "matcher": "AskUserQuestion", "hooks": [hook("question", ("timeout", json!(5)))] }],
                "PermissionRequest": [{ "hooks": [hook("approve", ("timeout", json!(300)))] }],
                "Notification": [
                    { "matcher": ATTENTION_MATCHER, "hooks": [hook("notify", ("timeout", json!(10)))] },
                    { "matcher": "quota_auto_resume_fired", "hooks": [hook("stop", ("timeout", json!(10)))] },
                ],
                "Stop": [{ "hooks": [hook("stop", ("async", json!(true)))] }],
                "StopFailure": [{ "matcher": "rate_limit|billing_error", "hooks": [hook("limit", ("async", json!(true)))] }],
                "PreCompact": [{ "hooks": [hook("compact", ("async", json!(true)))] }],
                "PostCompact": [{ "hooks": [hook("compacted", ("async", json!(true)))] }],
            },
        })),
    );
    files.insert("hooks/keyword-context.txt".into(), format!("{}\n", KEYWORD_CONTEXT.replace("@@HOST@@", host)));
    files.insert("hooks/keyword-listen.txt".into(), format!("{KEYWORD_LISTEN}\n"));
    files.insert(
        "skills/listen/SKILL.md".into(),
        frontmatter(&[
            format!("description: Answer asks from Lanka canvases ({host}) in this session as they arrive, and report the changes your person lets you watch. Starts Lanka's ring monitor. Use only when your person asks to listen for Lanka, for example by writing \"{LISTEN_WORDS}\" or /lanka:listen, in a Claude Code session they keep open."),
            "allowed-tools:".into(),
            format!("  - {}", tool("ring_key")),
            format!("  - Bash({save_ring} *)"),
            format!("  - Bash({ring} saved)"),
        ]) + &LISTEN.replace("@@SAVE_RING@@", &format!("{save_ring} <key>")).replace("@@RING@@", &format!("{ring} saved")),
    );
    files
}

pub struct Built {
    pub version: String,
    pub files: BTreeMap<String, String>,
    pub marketplace: Value,
}

/// The files, the version (Lanka's plus a content hash) and the marketplace for the local folder.
pub fn build_plugin(origin: &str, app: Option<&AppExe>) -> Built {
    let files = plugin_files(origin, app);
    let mut sha = Sha256::new();
    for (n, t) in &files {
        sha.update(format!("{n}\0{t}\0").as_bytes());
    }
    let digest: String = sha.finalize().iter().map(|b| format!("{b:02x}")).collect();
    let version = format!("{}-{}", env!("CARGO_PKG_VERSION"), &digest[..8]);
    let host = host_of(origin);
    let marketplace = json!({
        "name": PLUGIN_NAME,
        "owner": { "name": format!("Lanka at {host}") },
        "description": "Plan, spec and track engineering projects on one live canvas",
        "plugins": [{ "name": PLUGIN_NAME, "description": format!("Canvases, asks and agents from Lanka at {host}"), "version": version, "source": format!("./{PLUGIN_NAME}") }],
    });
    Built { version, files, marketplace }
}

fn plugin_matches(built: &Built, folder: &Path) -> bool {
    std::fs::read_to_string(folder.join(".claude-plugin/marketplace.json")).is_ok_and(|s| s == pretty(&built.marketplace))
        && built
            .files
            .iter()
            .all(|(name, body)| std::fs::read_to_string(folder.join(PLUGIN_NAME).join(name)).is_ok_and(|s| &s == body))
}

/// The plugin folder and its marketplace file; `source` is relative, so the folder can move.
fn write_built(built: &Built, folder: &Path) -> std::io::Result<()> {
    let root = folder.join(PLUGIN_NAME);
    let _ = std::fs::remove_dir_all(&root);
    for (name, text) in &built.files {
        let file = root.join(name);
        if let Some(d) = file.parent() {
            std::fs::create_dir_all(d)?;
        }
        std::fs::write(file, text)?;
    }
    std::fs::create_dir_all(folder.join(".claude-plugin"))?;
    std::fs::write(folder.join(".claude-plugin/marketplace.json"), pretty(&built.marketplace))
}

/// Validate the settings touched by Connect before invoking the CLI or changing the file.
fn read_settings(config_dir: &Path) -> Result<Option<Value>, String> {
    let path = config_dir.join("settings.json");
    let bytes = match std::fs::read(&path) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(format!("Couldn’t read {}. {e}", path.display())),
    };
    let invalid = || format!("Check the JSON and plugin permissions in {}. Lanka left the file unchanged.", path.display());
    let settings: Value = serde_json::from_slice(&bytes).map_err(|_| invalid())?;
    if !settings.is_object()
        || ["extraKnownMarketplaces", "enabledPlugins", "permissions"]
            .iter()
            .any(|key| settings.get(key).is_some_and(|v| !v.is_object()))
        || settings["extraKnownMarketplaces"]
            .get(PLUGIN_NAME)
            .is_some_and(|entry| !entry["source"].is_object())
        || settings["enabledPlugins"]
            .get(format!("{PLUGIN_NAME}@{PLUGIN_NAME}"))
            .is_some_and(|v| !v.is_boolean())
        || ["allow", "ask"].iter().any(|key| {
            settings["permissions"]
                .get(key)
                .is_some_and(|v| !v.as_array().is_some_and(|a| a.iter().all(Value::is_string)))
        })
    {
        return Err(invalid());
    }
    Ok(Some(settings))
}

/// Merge the local marketplace and permission rules into validated Claude Code settings.
fn merge_claude_settings(s: &Value, folder: &str) -> Value {
    let mut next = s.clone();
    next["extraKnownMarketplaces"][PLUGIN_NAME] = json!({ "source": { "source": "directory", "path": folder }, "autoUpdate": true });
    next["enabledPlugins"][format!("{PLUGIN_NAME}@{PLUGIN_NAME}")] = json!(true);
    let mut add = |key: &str, rule: Value| {
        let list = &mut next["permissions"][key];
        if list.is_null() {
            *list = json!([]);
        }
        if let Some(items) = list.as_array_mut()
            && !items.contains(&rule)
        {
            items.push(rule);
        }
    };
    add("allow", json!(LANKA_TOOLS_RULE));
    for tool in ASK_FIRST_TOOLS {
        add("ask", json!(format!("{LANKA_TOOLS_RULE}__{tool}")));
    }
    next
}

/// A saved Lanka token can outlive a removed or disabled Claude Code plugin.
pub(super) fn registered(config_dir: &Path, folder: &Path) -> bool {
    let Ok(Some(settings)) = read_settings(config_dir) else { return false };
    let source = &settings["extraKnownMarketplaces"][PLUGIN_NAME]["source"];
    settings["enabledPlugins"][format!("{PLUGIN_NAME}@{PLUGIN_NAME}")] == true
        && source["source"] == "directory"
        && source["path"].as_str() == Some(folder.to_string_lossy().as_ref())
        && folder.join(".claude-plugin/marketplace.json").is_file()
        && folder.join(PLUGIN_NAME).join(".claude-plugin/plugin.json").is_file()
        && folder.join(PLUGIN_NAME).join(".mcp.json").is_file()
}

fn write_settings(config_dir: &Path, folder: &str) -> Result<String, String> {
    // The CLI can update settings during installation. Merge its latest changes.
    let old = read_settings(config_dir)?;
    let file = config_dir.join("settings.json");
    let merged = merge_claude_settings(old.as_ref().unwrap_or(&Value::Null), folder);
    let fail = |e: std::io::Error| format!("Couldn’t save {}. {e}", file.display());
    std::fs::create_dir_all(config_dir).map_err(fail)?;
    let backup = config_dir.join("settings.json.before-lanka");
    if old.is_some() && !backup.try_exists().map_err(fail)? {
        std::fs::copy(&file, backup).map_err(fail)?;
    }
    let tmp = config_dir.join("settings.json.lanka.tmp");
    let mut options = std::fs::OpenOptions::new();
    options.create_new(true).write(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut out = options.open(&tmp).map_err(fail)?;
    let written = out.write_all(pretty(&merged).as_bytes());
    drop(out);
    if let Err(e) = written.and_then(|_| std::fs::rename(&tmp, &file)) {
        let _ = std::fs::remove_file(tmp);
        return Err(fail(e));
    }
    Ok("Allowed Lanka’s tools, asking before the ones that delete, share or make canvases".into())
}

pub struct Ran {
    pub code: i32,
    pub stdout: String,
}

/// What `cmd /d /s /c` runs for an npm-installed `claude` (a `.cmd` or `.bat` shim): the file and each argument quoted.
pub fn shim_line(file: &Path, args: &[&str]) -> String {
    std::iter::once(file.display().to_string())
        .chain(args.iter().map(|a| a.to_string()))
        .map(|a| format!("\"{a}\""))
        .collect::<Vec<_>>()
        .join(" ")
}

fn is_shim(file: &Path) -> bool {
    file.extension().is_some_and(|e| e.eq_ignore_ascii_case("cmd") || e.eq_ignore_ascii_case("bat"))
}

/// Windows runs a shim only through its shell, as Node's `shell: true` does.
fn shim_command(file: &Path, args: &[&str]) -> Command {
    if cfg!(windows) && is_shim(file) {
        let mut c = Command::new("cmd.exe");
        c.args(["/d", "/s", "/c"]);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            c.raw_arg(format!("\"{}\"", shim_line(file, args)));
        }
        return c;
    }
    let mut c = Command::new(file);
    c.args(args);
    c
}

/// Runs Claude Code with Node on the PATH (`claude_path`), 2 minutes at most.
pub fn run_claude(file: &Path, args: &[&str], input: Option<&str>) -> Ran {
    let path = claude_path(file, std::env::var("PATH").ok().as_deref());
    let mut c = shim_command(file, args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000);
    }
    super::claude::hide_secrets(&mut c);
    c.env("PATH", path).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
    let Ok(mut child) = c.spawn() else {
        return Ran {
            code: 1,
            stdout: String::new(),
        };
    };
    if let Some(mut stdin) = child.stdin.take() {
        let input = input.map(str::to_string);
        std::thread::spawn(move || {
            if let Some(i) = input {
                let _ = stdin.write_all(i.as_bytes());
            }
        });
    }
    let mut out = child.stdout.take();
    let reader = std::thread::spawn(move || {
        let mut b = vec![];
        if let Some(o) = out.as_mut() {
            let _ = o.read_to_end(&mut b);
        }
        String::from_utf8_lossy(&b).into_owned()
    });
    let end = Instant::now() + Duration::from_secs(120);
    let code = loop {
        match child.try_wait() {
            Ok(Some(s)) => break s.code().unwrap_or(1),
            Ok(None) if Instant::now() < end => std::thread::sleep(Duration::from_millis(20)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                break 1;
            }
        }
    };
    Ran {
        code,
        stdout: reader.join().unwrap_or_default(),
    }
}

fn update_installed(claude: &Path, plugin: &str) -> bool {
    run_claude(claude, &["plugin", "marketplace", "update", PLUGIN_NAME], None).code == 0 && run_claude(claude, &["plugin", "update", plugin], None).code == 0
}

const INSTALLED: &str = ".lanka-installed-version";

/// The plugin in place: moved from another Lanka (one at a time), updated, or new.
fn put_plugin(claude: &Path, config_dir: &Path, here: &Path, add: &dyn Fn() -> i32) -> Result<String, String> {
    let plugin = format!("{PLUGIN_NAME}@{PLUGIN_NAME}");
    let there = run_claude(claude, &["plugin", "list"], None).stdout.contains(&plugin);
    let other = there.then(|| claude_elsewhere(config_dir, here)).flatten();
    let failed = || "Claude Code couldn’t install Lanka’s plugin".to_string();
    if let Some(other) = other {
        run_claude(claude, &["plugin", "uninstall", &plugin], None);
        run_claude(claude, &["plugin", "marketplace", "remove", PLUGIN_NAME], None);
        if add() != 0 {
            return Err(failed());
        }
        let from = if other.starts_with("http:") || other.starts_with("https:") {
            other
        } else {
            "your own Lanka".into()
        };
        return Ok(format!("Moved Lanka’s plugin here from {from}"));
    }
    if there {
        return if update_installed(claude, &plugin) {
            Ok(UPDATED.into())
        } else {
            Err("Claude Code couldn’t update Lanka’s plugin. Try again.".into())
        };
    }
    if add() != 0 {
        return Err(failed());
    }
    Ok("Installed Lanka’s plugin".into())
}

impl Engine {
    /// Lanka's address for Claude Code (its public one, else the engine's own), and the desktop app that serves its MCP,
    /// hooks and ring.
    fn claude_origin(&self) -> String {
        self.config
            .public_url
            .clone()
            .unwrap_or_else(|| format!("http://127.0.0.1:{}", self.config.port))
    }

    pub(super) fn claude_app(&self) -> Option<AppExe> {
        self.config.app_exe.as_ref().map(|c| AppExe {
            command: c.clone(),
            args: self.config.app_args.clone().unwrap_or_default(),
            data: self.config.app_data.clone(),
        })
    }

    /// Connects Claude Code here to Lanka: the plugin, a token for the person (older ones from here go), Claude Code's settings.
    pub fn claude_connect(&self) -> Result<Vec<String>, (u16, String)> {
        let Some(claude) = self.claude_find() else {
            return Err((409, super::claude::NO_CLAUDE.into()));
        };
        let person = self.person_id();
        let before: Vec<String> = tokens::list(&self.db.lock().expect("db"), &person)
            .iter()
            .filter(|t| t["local"] == json!(true))
            .filter_map(|t| t["id"].as_str().map(str::to_string))
            .collect();
        let in_use = before.iter().any(|id| self.agent_listening(id));
        let (folder, config_dir) = (self.claude_folder(), self.claude_config_dir());
        read_settings(&config_dir).map_err(|msg| (409, msg))?;
        let built = build_plugin(&self.claude_origin(), self.claude_app().as_ref());
        let fail = |m: String| (502, m);
        write_built(&built, &folder).map_err(|e| fail(e.to_string()))?;
        let folder_s = folder.to_string_lossy().into_owned();
        let plugin = format!("{PLUGIN_NAME}@{PLUGIN_NAME}");
        let mut done = vec![
            put_plugin(&claude, &config_dir, &folder, &|| {
                run_claude(&claude, &["plugin", "marketplace", "add", &folder_s], None);
                run_claude(&claude, &["plugin", "install", &plugin], None).code
            })
            .map_err(fail)?,
        ];
        let saved = write_settings(&config_dir, &folder_s).map_err(fail)?;
        if !registered(&config_dir, &folder) {
            return Err(fail("Couldn’t verify Lanka’s plugin in Claude Code.".into()));
        }
        let _ = std::fs::write(folder.join(INSTALLED), &built.version);
        let mut made = false;
        if in_use && done[0] == UPDATED {
            done.push("Kept its token: a Claude Code session is using it".into());
        } else {
            let (token, info) = tokens::create(
                &self.db.lock().expect("db"),
                &person,
                "Claude Code on this computer",
                None,
                false,
                Source::Local,
            );
            let given = run_claude(
                &claude,
                &["plugin", "configure", &plugin, "--values-stdin"],
                Some(&json!({ "token": token }).to_string()),
            )
            .code
                == 0;
            if !given {
                if let Some(id) = info["id"].as_str() {
                    tokens::revoke(&self.db.lock().expect("db"), id, &person);
                    self.tokens_revoked(&[id.to_string()]);
                }
                return Err(fail("Claude Code didn’t take the token, so Lanka took it back. Try again.".into()));
            }
            made = true;
            done.push(format!("Gave it the token “{}”", info["name"].as_str().unwrap_or("")));
        }
        done.push(saved);
        // A new one replaces them all; a kept one stays alone
        let gone: Vec<String> = before.into_iter().filter(|id| made || !self.agent_listening(id)).collect();
        for id in &gone {
            tokens::revoke(&self.db.lock().expect("db"), id, &person);
        }
        self.tokens_revoked(&gone);
        Ok(done)
    }

    /// After Lanka updates: the plugin folder Connect wrote, rewritten when Lanka's plugin changed, and Claude Code's copy updated when it comes from here.
    pub fn refresh_local_plugin(&self) -> &'static str {
        let folder = self.claude_folder();
        if !folder.is_dir() {
            return "none";
        }
        let built = build_plugin(&self.claude_origin(), self.claude_app().as_ref());
        refresh_plugin(&folder, &built, &self.claude_config_dir(), || self.claude_find())
    }
}

fn refresh_plugin(folder: &Path, built: &Built, config_dir: &Path, find: impl FnOnce() -> Option<PathBuf>) -> &'static str {
    let installed = folder.join(INSTALLED);
    if !plugin_matches(built, folder) {
        // The folder and the CLI's installed copy are separate. A failed update must retry on the next launch.
        if std::fs::write(&installed, "").is_err() || write_built(built, folder).is_err() {
            return "pending";
        }
    } else if std::fs::read_to_string(&installed).is_ok_and(|v| v == built.version) {
        return "current";
    }
    let plugin = format!("{PLUGIN_NAME}@{PLUGIN_NAME}");
    let Some(settings) = std::fs::read_to_string(config_dir.join("settings.json"))
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
    else {
        return "pending";
    };
    if settings["enabledPlugins"][&plugin] == false || claude_elsewhere(config_dir, folder).is_some() {
        return "written";
    }
    let Some(claude) = find() else {
        return "pending";
    };
    let list = run_claude(&claude, &["plugin", "list"], None);
    if list.code != 0 || !list.stdout.contains(&plugin) || !update_installed(&claude, &plugin) {
        return "pending";
    }
    if std::fs::write(installed, &built.version).is_err() {
        return "pending";
    }
    "updated"
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test(flavor = "multi_thread")]
    async fn an_engine_without_a_public_address_points_claude_code_at_itself() {
        let dir = tempfile::tempdir().unwrap();
        let at = |n: &str| dir.path().join(n).display().to_string();
        let env: crate::config::Env = [
            ("LANKA_DB", at("journal.sqlite")),
            ("LANKA_LIBRARY", at("library")),
            ("LANKA_DATA_DIR", at("data")),
            ("LANKA_ENGINE_KEY", "0123456789abcdef".into()),
            ("LANKA_PORT", "3456".into()),
        ]
        .into_iter()
        .map(|(k, v)| (k.to_string(), v))
        .collect();
        let e = Engine::open(&crate::config::engine_config(&env), &env).expect("engine");
        assert_eq!(e.claude_origin(), "http://127.0.0.1:3456");
    }

    #[cfg(unix)]
    #[test]
    fn upgrade_retries_failed_installs_and_respects_disabled_plugins() {
        use std::os::unix::fs::PermissionsExt;
        let d = tempfile::tempdir().unwrap();
        let folder = d.path().join("marketplace");
        let settings = d.path().join("settings.json");
        let bin = d.path().join("fake-cli");
        let built = build_plugin("https://lanka.lan", None);
        write_built(&built, &folder).unwrap();
        std::fs::write(&settings, r#"{"enabledPlugins":{"lanka@lanka":false}}"#).unwrap();
        let no_cli = || panic!("must not run the CLI");
        assert_eq!(refresh_plugin(&folder, &built, d.path(), no_cli), "written");
        std::fs::write(&settings, r#"{"enabledPlugins":{"lanka@lanka":true}}"#).unwrap();
        let fake = |exit| {
            std::fs::write(&bin, format!("#!/bin/sh\ncase \"$*\" in\n'plugin list') echo lanka@lanka;;\n'plugin marketplace update lanka') exit 0;;\n'plugin update lanka@lanka') exit {exit};;\n*) exit 7;;\nesac\n")).unwrap();
            std::fs::set_permissions(&bin, std::fs::Permissions::from_mode(0o700)).unwrap();
            refresh_plugin(&folder, &built, d.path(), || Some(bin.clone()))
        };
        assert_eq!(fake(1), "pending");
        assert!(!folder.join(INSTALLED).exists());
        assert_eq!(fake(0), "updated");
        assert_eq!(refresh_plugin(&folder, &built, d.path(), no_cli), "current");
        std::fs::write(folder.join(PLUGIN_NAME).join("skills/canvases/SKILL.md"), "stale").unwrap();
        assert_eq!(fake(1), "pending");
        assert!(plugin_matches(&built, &folder));
        assert_eq!(fake(0), "updated");
    }

    #[test]
    fn upgrade_repairs_old_instructions_even_with_a_current_marketplace() {
        let d = tempfile::tempdir().unwrap();
        let built = build_plugin("https://lanka.lan", None);
        write_built(&built, d.path()).unwrap();
        let path = d.path().join(PLUGIN_NAME).join("skills/canvases/SKILL.md");
        assert!(plugin_matches(&built, d.path()));
        std::fs::write(&path, "obsolete instructions").unwrap();
        assert!(!plugin_matches(&built, d.path()));
        write_built(&built, d.path()).unwrap();
        assert!(plugin_matches(&built, d.path()));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), built.files["skills/canvases/SKILL.md"]);
    }

    #[test]
    fn the_plugin_version_follows_its_files() {
        let a = build_plugin("http://127.0.0.1:3000", None);
        let b = build_plugin("https://lanka.lan", None);
        assert_ne!(a.version, b.version);
        assert!(a.files.contains_key("skills/canvases/SKILL.md") && !a.files.contains_key("hooks/hooks.json"));
        let app = AppExe {
            command: "/Applications/Lanka.app/Contents/MacOS/Lanka".into(),
            args: vec![],
            data: Some("/d".into()),
        };
        let c = build_plugin("http://127.0.0.1:3000", Some(&app));
        assert!(c.files["monitors/monitors.json"].contains("--lanka-data=/d"));
        assert!(!c.files.keys().any(|n| n.ends_with(".crt")));
    }

    #[test]
    fn a_shim_runs_through_the_shell_with_everything_quoted() {
        assert_eq!(
            shim_line(Path::new("C:\\Users\\a b\\npm\\claude.cmd"), &["plugin", "list"]),
            "\"C:\\Users\\a b\\npm\\claude.cmd\" \"plugin\" \"list\""
        );
        assert!(is_shim(Path::new("x/CLAUDE.CMD")) && is_shim(Path::new("c.bat")) && !is_shim(Path::new("claude.exe")) && !is_shim(Path::new("claude")));
    }

    #[test]
    fn registration_requires_our_enabled_marketplace_and_plugin_files() {
        let d = tempfile::tempdir().unwrap();
        let folder = d.path().join("marketplace");
        let here = folder.to_str().unwrap();
        let settings = d.path().join("settings.json");
        let registered_here = || registered(d.path(), &folder);
        let built = build_plugin("https://lanka.lan", None);
        write_built(&built, &folder).unwrap();
        assert!(!registered_here());
        write_settings(d.path(), here).unwrap();
        assert!(registered_here());
        let mut disabled = merge_claude_settings(&json!({}), here);
        disabled["enabledPlugins"]["lanka@lanka"] = json!(false);
        for changes in [
            disabled,
            json!({}),
            json!({"enabledPlugins":{"lanka@lanka":true}}),
            merge_claude_settings(&json!({}), "/other"),
        ] {
            std::fs::write(&settings, changes.to_string()).unwrap();
            assert!(!registered_here());
            write_settings(d.path(), here).unwrap();
            assert!(registered_here());
        }
        std::fs::remove_file(folder.join(PLUGIN_NAME).join(".mcp.json")).unwrap();
        assert!(!registered_here());
        write_built(&built, &folder).unwrap();
        assert!(registered_here());
    }

    #[test]
    fn malformed_settings_are_not_replaced() {
        let d = tempfile::tempdir().unwrap();
        let file = d.path().join("settings.json");
        for raw in [
            "",
            "{",
            "[]",
            "null",
            r#"{"enabledPlugins":[]}"#,
            r#"{"extraKnownMarketplaces":[]}"#,
            r#"{"permissions":{"allow":"Bash(ls)"}}"#,
            r#"{"permissions":{"ask":{}}}"#,
        ] {
            std::fs::write(&file, raw).unwrap();
            assert!(write_settings(d.path(), "/f").is_err());
            assert_eq!(std::fs::read_to_string(&file).unwrap(), raw);
            assert!(!registered(d.path(), Path::new("/f")));
        }
    }

    #[test]
    fn registration_errors_leave_the_original_settings_in_place() {
        let d = tempfile::tempdir().unwrap();
        let file = d.path().join("settings.json");
        let text = r#"{"env":{"KEEP":"yes"}}"#;
        std::fs::write(&file, text).unwrap();
        let temp = d.path().join("settings.json.lanka.tmp");
        std::fs::create_dir(&temp).unwrap();
        assert!(write_settings(d.path(), "/f").is_err());
        assert_eq!(std::fs::read_to_string(&file).unwrap(), text);
        std::fs::remove_dir(temp).unwrap();
        write_settings(d.path(), "/f").unwrap();
        assert_eq!(std::fs::read_to_string(d.path().join("settings.json.before-lanka")).unwrap(), text);
        assert_eq!(read_settings(d.path()).unwrap().unwrap()["env"]["KEEP"], "yes");
    }

    #[test]
    fn settings_keep_what_is_there_and_allow_lanka() {
        let s = json!({ "permissions": { "allow": ["Bash(ls)"] }, "env": { "NODE_EXTRA_CA_CERTS": "/mine.pem" } });
        let m = merge_claude_settings(&s, "/f");
        assert_eq!(m["permissions"]["allow"], json!(["Bash(ls)", LANKA_TOOLS_RULE]));
        let ask = m["permissions"]["ask"].as_array().unwrap();
        for t in ["undo_agent_edit", "delete_node", "start_branch", "set_code_folder"] {
            assert!(ask.contains(&json!(format!("{LANKA_TOOLS_RULE}__{t}"))), "{t}");
        }
        assert_eq!(m["env"], json!({ "NODE_EXTRA_CA_CERTS": "/mine.pem" }));
        assert_eq!(m["enabledPlugins"]["lanka@lanka"], true);
    }
}
