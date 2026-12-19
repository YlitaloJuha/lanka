//! The admin's subcommands (`lanka-host people add …`): each TUI screen's actions, for
//! scripts. Exit 0 done, 1 refused or failed, 2 bad usage. `--json` prints the host's answer as it is.

use super::format as show;
use super::session::{Args, CallError, LocalOptions, Session};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::path::{Path, PathBuf};

pub const SETUP_HOURS: u32 = 72;

/// Where the subcommands write: the answer, and what goes to stderr (refusals, progress).
pub trait Io {
    fn out(&mut self, text: &str);
    fn err(&mut self, text: &str);
}

pub struct StdIo;

impl Io for StdIo {
    fn out(&mut self, text: &str) {
        println!("{text}");
    }
    fn err(&mut self, text: &str) {
        eprintln!("{text}");
    }
}

/// The host's settings the admin needs.
#[derive(Clone)]
pub struct Context {
    pub data: PathBuf,
    /// The backups folder (LANKA_HOST_BACKUPS).
    pub backups: PathBuf,
    pub local: LocalOptions,
}

pub struct Command {
    pub key: &'static str,
    pub usage: &'static str,
    pub help: &'static str,
    /// Positional names after the command words.
    pub args: &'static [&'static str],
}

const fn c(key: &'static str, usage: &'static str, help: &'static str, args: &'static [&'static str]) -> Command {
    Command { key, usage, help, args }
}

pub const COMMANDS: &[Command] = &[
    c("admin-link", "admin-link", "One-time sign-in link for the running web dashboard", &[]),
    c(
        "first-admin",
        "first-admin <name> [--team Team] [--hours 72]",
        "Make the host's first admin and its first team; prints a setup link and its password to pass on",
        &["name"],
    ),
    c("status", "status", "Is the host running, and has it accounts?", &[]),
    c("people list", "people list", "Everyone with an account", &[]),
    c(
        "people add",
        "people add <name> [--team <team>] [--admin] [--hours 72]",
        "Make an account (in a team, if given); prints a setup link and its password to pass on",
        &["name"],
    ),
    c(
        "people recover",
        "people recover <person> [--hours 72]",
        "A link and password that add a new computer to their account (a lost or new one)",
        &["person"],
    ),
    c(
        "people devices",
        "people devices <person>",
        "The computers that sign in to their account",
        &["person"],
    ),
    c(
        "people revoke-device",
        "people revoke-device <person> <device-id>",
        "Stop a computer signing in to their account; its sessions end now",
        &["person", "device"],
    ),
    c("people make-admin", "people make-admin <person>", "Make them the host's admin", &["person"]),
    c("people make-user", "people make-user <person>", "Take admin away", &["person"]),
    c("people suspend", "people suspend <person>", "No sign-in; their sessions end now", &["person"]),
    c("people unsuspend", "people unsuspend <person>", "Let them sign in again", &["person"]),
    c(
        "people remove",
        "people remove <person>",
        "Delete the account, its devices and memberships",
        &["person"],
    ),
    c(
        "teams list",
        "teams list",
        "The teams on this host, with their people, projects and admins",
        &[],
    ),
    c("teams create", "teams create <name>", "A new team", &["name"]),
    c("teams rename", "teams rename <team> <name>", "Rename a team", &["team", "name"]),
    c(
        "teams remove",
        "teams remove <team> --confirm <its name>",
        "Remove a team with its projects (docs, files), invites and memberships, for good (backups keep them)",
        &["team"],
    ),
    c("teams members", "teams members <team>", "A team's people and their team roles", &["team"]),
    c("teams projects", "teams projects <team>", "A team's projects", &["team"]),
    c(
        "teams add",
        "teams add <team> <person> [--admin]",
        "Put someone with an account in a team (as its admin with --admin)",
        &["team", "person"],
    ),
    c(
        "teams make-admin",
        "teams make-admin <team> <person>",
        "Make them the team's admin",
        &["team", "person"],
    ),
    c(
        "teams make-member",
        "teams make-member <team> <person>",
        "Take team admin away",
        &["team", "person"],
    ),
    c(
        "teams remove-person",
        "teams remove-person <team> <person>",
        "Take someone out of a team and its projects",
        &["team", "person"],
    ),
    c(
        "teams invite",
        "teams invite <team> [--project <project> --role editor|viewer] [--days 7] [--uses 1]",
        "A link and its password: whoever has both joins the team (and the project, if given)",
        &["team"],
    ),
    c("teams invites", "teams invites <team>", "A team's live invite links", &["team"]),
    c(
        "teams revoke-invite",
        "teams revoke-invite <team> <invite-id>",
        "Stop a link working",
        &["team", "id"],
    ),
    c(
        "projects list",
        "projects list [--team <team>] [--deleted]",
        "Hosted projects (or the deleted ones), with their teams",
        &[],
    ),
    c("projects members", "projects members <project>", "A project's members and roles", &["project"]),
    c(
        "projects set-role",
        "projects set-role <project> <person> <owner|editor|viewer>",
        "Add a member or change their role",
        &["project", "person", "role"],
    ),
    c(
        "projects remove-member",
        "projects remove-member <project> <person>",
        "Take someone off a project",
        &["project", "person"],
    ),
    c(
        "projects delete",
        "projects delete <project>",
        "Hide it from everyone (restore brings it back)",
        &["project"],
    ),
    c("projects restore", "projects restore <project>", "Bring a deleted project back", &["project"]),
    c(
        "projects purge",
        "projects purge <project>",
        "Remove a deleted project for good: docs, files, members, invites",
        &["project"],
    ),
    c("invites list", "invites list <project>", "A project's live invite links", &["project"]),
    c(
        "invites create",
        "invites create <project> [--role editor|viewer] [--days 7] [--uses 1]",
        "A link and its password: whoever has both joins",
        &["project"],
    ),
    c(
        "invites revoke",
        "invites revoke <project> <invite-id>",
        "Stop a link working",
        &["project", "id"],
    ),
    c("backup list", "backup list", "Finished backups, newest first", &[]),
    c("backup run", "backup run", "Back up now, and check it", &[]),
    c("health", "health", "Uptime, connections, docs, files, disk, last backup", &[]),
];

/// Restore runs here, never through the host: the host must be stopped.
const RESTORE: (&str, &str) = (
    "backup restore <name or folder>",
    "Put a backup back (stop the host first; the current data is set aside)",
);

const BOOL_FLAGS: &[&str] = &["json", "help", "admin", "deleted"];
const STRING_FLAGS: &[&str] = &["team", "confirm", "project", "hours", "role", "days", "uses", "library"];

#[derive(Debug, Default, PartialEq)]
pub struct Parsed {
    pub words: Vec<String>,
    pub flags: HashMap<String, String>,
    pub on: Vec<String>,
}

impl Parsed {
    fn flag(&self, k: &str) -> Option<&str> {
        self.flags.get(k).map(|s| s.as_str())
    }
    fn is(&self, k: &str) -> bool {
        self.on.iter().any(|x| x == k)
    }
}

/// Words and `--flags`, strictly (as Node's `parseArgs` with `strict`): an unknown flag or a missing value is a usage error.
pub fn parse(argv: &[String]) -> Result<Parsed, String> {
    let mut p = Parsed::default();
    let mut it = argv.iter();
    let mut words_only = false;
    while let Some(a) = it.next() {
        if words_only || !a.starts_with('-') || a == "-" {
            p.words.push(a.clone());
            continue;
        }
        if a == "--" {
            words_only = true;
            continue;
        }
        if a == "-h" {
            p.on.push("help".into());
            continue;
        }
        let Some(body) = a.strip_prefix("--") else {
            return Err(format!("Unknown option '{a}'"));
        };
        let (name, inline) = match body.split_once('=') {
            Some((n, v)) => (n, Some(v.to_string())),
            None => (body, None),
        };
        if BOOL_FLAGS.contains(&name) {
            if inline.is_some() {
                return Err(format!("Option '--{name}' does not take an argument"));
            }
            p.on.push(name.into());
        } else if STRING_FLAGS.contains(&name) {
            let v = match inline {
                Some(v) => v,
                None => it
                    .next()
                    .filter(|v| !v.starts_with("--"))
                    .cloned()
                    .ok_or_else(|| format!("Option '--{name} <value>' argument missing"))?,
            };
            p.flags.insert(name.into(), v);
        } else {
            return Err(format!("Unknown option '--{name}'"));
        }
    }
    Ok(p)
}

pub fn help_text() -> String {
    let mut rows: Vec<Vec<String>> = COMMANDS.iter().map(|c| vec![format!("  {}", c.usage), c.help.to_string()]).collect();
    rows.push(vec![format!("  {}", RESTORE.0), RESTORE.1.to_string()]);
    format!(
        "Lanka host admin. `lanka-host admin` opens the admin page in your browser; with no command, `lanka-host` runs the host.\n\nlanka-host <command> [--json]\n\n{}",
        show::table(&rows)
    )
}

/// Puts a backup back into the stopped host's data folder (`ops::backup::restore`): `{ name, docs, blobs, aside, … }`.
pub fn restore_backup(backup: &Path, data: &Path) -> Result<Value, String> {
    crate::ops::backup::restore(backup, data).map(|r| serde_json::to_value(r).unwrap_or(Value::Null))
}

/// A setup or recovery link with its password: send them by different ways (a chat and a call) if you can.
pub fn link_text(r: &Value) -> String {
    format!(
        "Pass on this link and its password, until {}:\n{}\nPassword: {}",
        show::when(show::s(r, "expiresAt")),
        show::s(r, "link"),
        show::s(r, "password")
    )
}

pub async fn url_note(s: &Session) -> String {
    match s.call("status", Args::new()).await {
        Ok(st) if st.get("urlSet") != Some(&Value::Bool(true)) => format!(
            "\nLANKA_HOST_URL isn't set: this link starts with {}. Set it to the address people reach the host at.",
            show::s(&st, "url")
        ),
        _ => String::new(),
    }
}

enum Fail {
    Usage(String),
    Call(CallError),
}

impl From<CallError> for Fail {
    fn from(e: CallError) -> Self {
        Fail::Call(e)
    }
}

fn args(pairs: &[(&str, Value)]) -> Args {
    pairs.iter().filter(|(_, v)| !v.is_null()).map(|(k, v)| (k.to_string(), v.clone())).collect()
}

fn opt(v: Option<&str>) -> Value {
    v.map(|x| json!(x)).unwrap_or(Value::Null)
}

fn plural(n: u64, what: &str) -> String {
    format!("{n} {what}{}", if n == 1 { "" } else { "s" })
}

/// One command's request and its text.
async fn run_one(s: &Session, key: &str, a: &HashMap<&str, String>, f: &Parsed) -> Result<(Value, String), Fail> {
    let ok = || json!({ "ok": true });
    let arg = |k: &str| json!(a.get(k).cloned().unwrap_or_default());
    let pass = |keys: &[&str]| args(&keys.iter().map(|k| (*k, arg(k))).collect::<Vec<_>>());
    let simple = |op: &'static str, keys: &'static [&'static str], text: String| async move {
        s.call(
            op,
            args(&keys.iter().map(|k| (*k, json!(a.get(k).cloned().unwrap_or_default()))).collect::<Vec<_>>()),
        )
        .await?;
        Ok::<_, Fail>((json!({ "ok": true }), text))
    };
    let p = a.get("person").cloned().unwrap_or_default();
    let t = a.get("team").cloned().unwrap_or_default();
    let pr = a.get("project").cloned().unwrap_or_default();
    Ok(match key {
        "admin-link" => {
            let r = s.call("adminLink", Args::new()).await?;
            let text = format!(
                "Private operator link (one use, expires in 10 minutes). Previous dashboard sessions are signed out.\n{}",
                show::s(&r, "link")
            );
            (r, text)
        }
        "first-admin" => {
            if s.call("status", Args::new()).await?.get("needsFirstAdmin") != Some(&Value::Bool(true)) {
                return Err(CallError::Refused("This host already has accounts. Add people with `people add`.".into()).into());
            }
            let r = s
                .call(
                    "firstAdmin",
                    args(&[("name", arg("name")), ("team", opt(f.flag("team"))), ("hours", opt(f.flag("hours")))]),
                )
                .await?;
            let team = r.get("team").map(|t| show::s(t, "name").to_string()).unwrap_or_default();
            let text = format!("{} is the host's admin and {team}'s.\n{}{}", a["name"], link_text(&r), url_note(s).await);
            (r, text)
        }
        "status" => {
            let r = s.call("status", Args::new()).await?;
            let accounts = show::n(&r, "accounts");
            let text = format!(
                "{}; {}{}",
                if r.get("running") == Some(&Value::Bool(true)) { "Running" } else { "Stopped" },
                plural(accounts, "account"),
                if r.get("needsFirstAdmin") == Some(&Value::Bool(true)) {
                    " (make the first admin)"
                } else {
                    ""
                }
            );
            (r, text)
        }
        "people list" => {
            let r = s.call("people.list", Args::new()).await?;
            let text = show::people(show::list(&r, "people")).join("\n");
            (r, text)
        }
        "people add" => {
            let r = s
                .call(
                    "people.add",
                    args(&[
                        ("name", arg("name")),
                        ("team", opt(f.flag("team"))),
                        ("admin", json!(f.is("admin"))),
                        ("hours", opt(f.flag("hours"))),
                    ]),
                )
                .await?;
            let text = format!("Added {}.\n{}{}", a["name"], link_text(&r), url_note(s).await);
            (r, text)
        }
        "people recover" => {
            let r = s
                .call("people.recover", args(&[("person", arg("person")), ("hours", opt(f.flag("hours")))]))
                .await?;
            let text = format!("Recovery for {p}.\n{}{}", link_text(&r), url_note(s).await);
            (r, text)
        }
        "people devices" => {
            let r = s.call("people.devices", pass(&["person"])).await?;
            let text = show::devices(show::list(&r, "devices")).join("\n");
            (r, text)
        }
        "people revoke-device" => {
            simple(
                "people.revokeDevice",
                &["person", "device"],
                format!("That computer can't sign in to {p}'s account any more."),
            )
            .await?
        }
        "people make-admin" | "people make-user" => {
            let admin = key == "people make-admin";
            s.call("people.setAdmin", args(&[("person", arg("person")), ("admin", json!(admin))])).await?;
            (ok(), format!("{p} is {}.", if admin { "an admin" } else { "a user" }))
        }
        "people suspend" => simple("people.suspend", &["person"], format!("{p} is suspended.")).await?,
        "people unsuspend" => simple("people.unsuspend", &["person"], format!("{p} can sign in again.")).await?,
        "people remove" => simple("people.remove", &["person"], format!("{p} is removed.")).await?,

        "teams list" => {
            let r = s.call("teams.list", Args::new()).await?;
            let text = show::teams(show::list(&r, "teams")).join("\n");
            (r, text)
        }
        "teams create" => (s.call("teams.create", pass(&["name"])).await?, format!("{} is a team.", a["name"])),
        "teams rename" => simple("teams.rename", &["team", "name"], format!("{t} is {} now.", a["name"])).await?,
        "teams remove" => {
            let Some(confirm) = f.flag("confirm") else {
                return Err(Fail::Usage("Give --confirm with the team’s name".into()));
            };
            let r = s.call("teams.remove", args(&[("team", arg("team")), ("confirm", json!(confirm))])).await?;
            let text = format!("{t} is gone ({} removed). Backups still hold it.", plural(show::n(&r, "files"), "file"));
            (r, text)
        }
        "teams members" => {
            let r = s.call("teams.members", pass(&["team"])).await?;
            let text = show::members(show::list(&r, "members")).join("\n");
            (r, text)
        }
        "teams projects" => {
            let r = s.call("teams.projects", pass(&["team"])).await?;
            let text = show::projects(show::list(&r, "projects")).join("\n");
            (r, text)
        }
        "teams add" => {
            s.call(
                "teams.add",
                args(&[("team", arg("team")), ("person", arg("person")), ("admin", json!(f.is("admin")))]),
            )
            .await?;
            (ok(), format!("{p} is in {t}."))
        }
        "teams make-admin" | "teams make-member" => {
            let admin = key == "teams make-admin";
            s.call(
                "teams.setAdmin",
                args(&[("team", arg("team")), ("person", arg("person")), ("admin", json!(admin))]),
            )
            .await?;
            (ok(), format!("{p} is {} of {t}.", if admin { "an admin" } else { "a member" }))
        }
        "teams remove-person" => simple("teams.removePerson", &["team", "person"], format!("{p} is out of {t}.")).await?,
        "teams invite" => {
            let r = s
                .call(
                    "teams.invite",
                    args(&[
                        ("team", arg("team")),
                        ("project", opt(f.flag("project"))),
                        ("role", opt(f.flag("role"))),
                        ("days", opt(f.flag("days"))),
                        ("uses", opt(f.flag("uses"))),
                    ]),
                )
                .await?;
            let i = r.get("invite").cloned().unwrap_or(Value::Null);
            let to = f.flag("project").map(|p| format!(" ({} of {p})", show::s(&i, "role"))).unwrap_or_default();
            let text = format!(
                "Invite link to {t}{to}, {}, until {}:\n{}\nInvite password: {}{}",
                plural(show::n(&i, "usesLeft"), "use"),
                show::when(show::s(&i, "expiresAt")),
                show::s(&r, "link"),
                show::s(&r, "password"),
                url_note(s).await
            );
            (r, text)
        }
        "teams invites" => {
            let r = s.call("teams.invites", pass(&["team"])).await?;
            let text = show::invites(show::list(&r, "invites")).join("\n");
            (r, text)
        }
        "teams revoke-invite" => simple("teams.revokeInvite", &["team", "id"], "Revoked.".into()).await?,

        "projects list" => {
            let r = s
                .call("projects.list", args(&[("deleted", json!(f.is("deleted"))), ("team", opt(f.flag("team")))]))
                .await?;
            let text = show::projects(show::list(&r, "projects")).join("\n");
            (r, text)
        }
        "projects members" => {
            let r = s.call("projects.members", pass(&["project"])).await?;
            let text = show::members(show::list(&r, "members")).join("\n");
            (r, text)
        }
        "projects set-role" => simple("projects.setRole", &["project", "person", "role"], format!("{p} is {} of {pr}.", a["role"])).await?,
        "projects remove-member" => simple("projects.removeMember", &["project", "person"], format!("{p} is off {pr}.")).await?,
        "projects delete" => {
            simple(
                "projects.delete",
                &["project"],
                format!("{pr} is deleted. `projects restore {pr}` brings it back."),
            )
            .await?
        }
        "projects restore" => simple("projects.restore", &["project"], format!("{pr} is back.")).await?,
        "projects purge" => {
            let r = s.call("projects.purge", pass(&["project"])).await?;
            let text = format!(
                "{pr} is gone for good ({} removed). Backups still hold it.",
                plural(show::n(&r, "files"), "file")
            );
            (r, text)
        }

        "invites list" => {
            let r = s.call("invites.list", pass(&["project"])).await?;
            let text = show::invites(show::list(&r, "invites")).join("\n");
            (r, text)
        }
        "invites create" => {
            let r = s
                .call(
                    "invites.create",
                    args(&[
                        ("project", arg("project")),
                        ("role", opt(f.flag("role"))),
                        ("days", opt(f.flag("days"))),
                        ("uses", opt(f.flag("uses"))),
                    ]),
                )
                .await?;
            let i = r.get("invite").cloned().unwrap_or(Value::Null);
            let text = format!(
                "Invite link ({}, {}, until {}):\n{}\nInvite password: {}{}",
                show::s(&i, "role"),
                plural(show::n(&i, "usesLeft"), "use"),
                show::when(show::s(&i, "expiresAt")),
                show::s(&r, "link"),
                show::s(&r, "password"),
                url_note(s).await
            );
            (r, text)
        }
        "invites revoke" => simple("invites.revoke", &["project", "id"], "Revoked.".into()).await?,

        "backup list" => {
            let r = s.call("backups.list", Args::new()).await?;
            let text = show::backups(show::list(&r, "backups")).join("\n");
            (r, text)
        }
        "backup run" => {
            let r = s.call("backups.run", Args::new()).await?;
            let text = format!(
                "Backed up to {} ({} docs, {} files, {}).",
                show::s(&r, "name"),
                show::n(&r, "docs"),
                show::n(&r, "blobs"),
                show::bytes(show::n(&r, "bytes"))
            );
            (r, text)
        }
        "health" => {
            let r = s.call("health", Args::new()).await?;
            let text = show::health(&r);
            (r, text)
        }
        other => return Err(Fail::Usage(format!("Unknown command: {other}"))),
    })
}

pub async fn run_cli(argv: &[String], ctx: &Context, io: &mut dyn Io) -> i32 {
    let parsed = match parse(argv) {
        Ok(p) => p,
        Err(e) => {
            io.err(&format!("{e}\n\n{}", help_text()));
            return 2;
        }
    };
    let words = &parsed.words;
    if words.is_empty() || words[0] == "help" || parsed.is("help") {
        io.out(&help_text());
        return 0;
    }
    let area = if words[0] == "backups" { "backup" } else { words[0].as_str() };
    let second = words.get(1).map(|s| s.as_str()).unwrap_or("");
    if area == "backup" && second == "restore" {
        let Some(which) = words.get(2) else {
            return usage(io, &format!("Usage: {}", RESTORE.0));
        };
        return match restore_backup(&crate::ops::backup::backup_path(&ctx.backups, which), &ctx.data) {
            Ok(info) => {
                io.out(&if parsed.is("json") {
                    serde_json::to_string_pretty(&info).unwrap_or_default()
                } else {
                    format!(
                        "Restored {} ({} docs, {} files). The data it replaced is in {}. Start the host again.",
                        show::s(&info, "name"),
                        show::n(&info, "docs"),
                        show::n(&info, "blobs"),
                        show::s(&info, "aside")
                    )
                });
                0
            }
            Err(e) => {
                io.err(&e);
                1
            }
        };
    }
    let two = format!("{area} {second}");
    let Some(cmd) = COMMANDS.iter().find(|c| c.key == two).or_else(|| COMMANDS.iter().find(|c| c.key == area)) else {
        return usage(io, &format!("Unknown command: {}", words.join(" ")));
    };
    let rest = &words[cmd.key.split(' ').count()..];
    if rest.len() != cmd.args.len() {
        return usage(io, &format!("Usage: {}", cmd.usage));
    }
    let a: HashMap<&str, String> = cmd.args.iter().copied().zip(rest.iter().cloned()).collect();

    let session = match Session::open(&ctx.data, &ctx.local).await {
        Ok(s) => s,
        Err(e) => {
            io.err(&e);
            return 1;
        }
    };
    let done = run_one(&session, cmd.key, &a, &parsed).await;
    session.close().await;
    match done {
        Ok((result, text)) => {
            io.out(&if parsed.is("json") {
                serde_json::to_string_pretty(&result).unwrap_or_default()
            } else {
                text
            });
            0
        }
        Err(Fail::Usage(m)) => usage(io, &format!("{m}. Usage: {}", cmd.usage)),
        Err(Fail::Call(e)) => {
            io.err(&e.message());
            1
        }
    }
}

fn usage(io: &mut dyn Io, message: &str) -> i32 {
    io.err(message);
    2
}

#[cfg(test)]
mod tests {
    use super::*;

    fn v(s: &[&str]) -> Vec<String> {
        s.iter().map(|x| x.to_string()).collect()
    }

    #[test]
    fn flags_are_strict_as_node_parse_args() {
        let p = parse(&v(&["people", "add", "Bea", "--team", "Bravo", "--admin", "--hours=24"])).unwrap();
        assert_eq!(p.words, v(&["people", "add", "Bea"]));
        assert_eq!(p.flag("team"), Some("Bravo"));
        assert_eq!(p.flag("hours"), Some("24"));
        assert!(p.is("admin"));
        assert!(parse(&v(&["status", "--nope"])).unwrap_err().contains("--nope"));
        assert!(parse(&v(&["teams", "remove", "X", "--confirm"])).is_err());
        assert!(parse(&v(&["status", "--json=1"])).is_err());
    }

    #[test]
    fn every_command_is_in_the_help() {
        let h = help_text();
        for c in COMMANDS {
            assert!(h.contains(c.usage), "{}", c.usage);
        }
        assert!(h.contains("backup restore <name or folder>"));
    }
}
