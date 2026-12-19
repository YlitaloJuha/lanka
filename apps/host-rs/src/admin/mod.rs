//! What the host's admin can do, by name: the first
//! admin, teams (their people, admins, projects and invites), people, projects and members, invite links and health. The admin page
//! (`page.rs`) and the subcommands (`cli.rs`) call these over the admin socket, with backups (`crate::ops::backup`).

pub mod cli;
pub mod command;
pub mod format;
pub mod page;
pub mod session;
pub mod socket;
pub mod web;

#[cfg(test)]
mod tests;

use crate::Host;
use crate::access::auth::{MAX_HOURS, RECOVERY_HOURS};
use crate::access::invites::{INVITE_ROLES, NewInvite};
use crate::access::{AccessError, MEMBER_ROLES, Result};
use crate::base::js_trim;
use serde_json::{Map, Value, json};
use std::sync::Arc;

type Args = Map<String, Value>;

fn str_arg(a: &Args, name: &str) -> Result<String> {
    match a.get(name) {
        Some(Value::String(s)) if !js_trim(s).is_empty() => Ok(js_trim(s).to_string()),
        _ => Err(AccessError::new(format!("Give {name}"))),
    }
}

fn opt_str<'a>(a: &'a Args, name: &str) -> Option<&'a str> {
    a.get(name).and_then(|v| v.as_str()).filter(|s| !s.is_empty())
}

fn is_true(a: &Args, name: &str) -> bool {
    a.get(name) == Some(&Value::Bool(true))
}

fn whole(a: &Args, name: &str, min: i64, max: i64, what: &str, unit: &str) -> Result<Option<i64>> {
    let n = match a.get(name) {
        None | Some(Value::Null) => return Ok(None),
        Some(Value::String(s)) if !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()) => s.parse::<i64>().ok(),
        Some(Value::Number(n)) => n.as_i64().or_else(|| n.as_f64().filter(|f| f.fract() == 0.0).map(|f| f as i64)),
        _ => None,
    };
    match n {
        Some(n) if (min..=max).contains(&n) => Ok(Some(n)),
        _ => Err(AccessError::new(format!("{what} {min} to {max} {unit}"))),
    }
}

fn to_json<T: serde::Serialize>(v: T) -> Value {
    serde_json::to_value(v).expect("serializable")
}

pub struct AdminService {
    host: Arc<Host>,
    running: bool,
}

impl AdminService {
    pub fn new(host: Arc<Host>, running: bool) -> Self {
        Self { host, running }
    }

    /// The address links start with; `set`: LANKA_HOST_URL is set, so links work beyond this machine.
    fn base(&self) -> (String, bool) {
        match &self.host.url {
            Some(u) => (u.clone(), true),
            None => (
                self.host
                    .listened()
                    .unwrap_or_else(|| format!("http://127.0.0.1:{}", crate::base::config::DEFAULT_PORT)),
                false,
            ),
        }
    }

    /// `person`: an account's id, or its name when only one has it (case aside).
    fn account(&self, a: &Args) -> Result<String> {
        let who = str_arg(a, "person")?;
        let all = self.host.auth.list_users()?;
        if all.iter().any(|u| u.id == who) {
            return Ok(who);
        }
        let named: Vec<_> = all.iter().filter(|u| u.name.to_lowercase() == who.to_lowercase()).collect();
        match named.len() {
            1 => Ok(named[0].id.clone()),
            0 => Err(AccessError::status(format!("No one here is called {who}"), 404)),
            _ => Err(AccessError::status(
                format!(
                    "More than one person is called {who}: use their id ({})",
                    named.iter().map(|u| u.id.as_str()).collect::<Vec<_>>().join(", ")
                ),
                409,
            )),
        }
    }

    /// `team`: a team's id or name.
    fn team(&self, a: &Args) -> Result<(String, String)> {
        let which = str_arg(a, "team")?;
        let t = self
            .host
            .access
            .find_team(&which)?
            .ok_or_else(|| AccessError::status(format!("No such team: {which}"), 404))?;
        Ok((t.id, t.name))
    }

    /// `team` with its creation time.
    fn full_team(&self, a: &Args) -> Result<crate::access::store::HostTeam> {
        let (id, _) = self.team(a)?;
        self.host.access.team(&id)?.ok_or_else(|| AccessError::status("No such team", 404))
    }

    fn project(&self, a: &Args) -> Result<(String, String)> {
        let id = str_arg(a, "project")?;
        let p = self
            .host
            .access
            .project(&id, false)?
            .ok_or_else(|| AccessError::status(format!("No such project: {id}"), 404))?;
        Ok((p.id, p.name))
    }

    fn keep_an_admin(&self, user_id: &str, what: &str) -> Result<()> {
        let admins: Vec<_> = self.host.auth.list_users()?.into_iter().filter(|u| u.role == "admin" && !u.suspended).collect();
        if admins.len() == 1 && admins[0].id == user_id {
            return Err(AccessError::status(
                format!("They are the last admin. Make someone else admin before you {what}."),
                409,
            ));
        }
        Ok(())
    }

    /// A setup or recovery link: it adds a computer to the account, with a password to pass on beside it.
    async fn link(&self, user_id: &str, hours: i64) -> Result<Value> {
        let made = self.host.auth.device_invite(user_id, "recovery", Some(hours)).await?;
        Ok(json!({ "link": format!("{}/join/{}", self.base().0, made.token), "password": made.password, "expiresAt": made.expires_at }))
    }

    fn hours(a: &Args) -> Result<i64> {
        Ok(whole(a, "hours", 1, MAX_HOURS, "A link lasts", "hours")?.unwrap_or(RECOVERY_HOURS))
    }

    async fn purge(&self, project: &str) -> Result<usize> {
        let h = &self.host;
        let hashes: Vec<String> = h.blobs.list(project)?.into_iter().map(|b| b.hash).collect();
        h.access.purge_project(project)?;
        h.sync.drop_project(project).await;
        h.blobs.remove_unused(&hashes)
    }

    fn invite_answer(&self, invite: crate::access::invites::Invite, token: String, password: String) -> Value {
        json!({ "invite": invite, "link": format!("{}/join/{token}", self.base().0), "password": password })
    }

    /// Runs an admin request by name.
    pub async fn call(&self, op: &str, a: Args) -> Result<Value> {
        let h = &self.host;
        let ok = json!({ "ok": true });
        Ok(match op {
            "host.checkUpdate" => lanka_releases::check(env!("CARGO_PKG_VERSION"))
                .await
                .map_err(|e| AccessError::status(e, 502))?,
            "mail.status" => json!({"configured": h.mail.get().is_some(), "passwords": h.auth.passwords.enabled()}),
            "requests.list" | "requests.decline" | "requests.approve" | "requests.invite" | "requests.resend" | "requests.revoke" => {
                crate::access::requests::admin(h, &self.base().0, op, &a).await?
            }
            "host.profile" | "host.setProfile" | "teams.brand" | "teams.setBrand" => crate::brand::admin(h, op, &a)?,
            "adminLink" => {
                let web = h
                    .web_admin
                    .get()
                    .ok_or_else(|| AccessError::new("Start the host with LANKA_HOST_WEB_ADMIN=1 and LANKA_HOST_URL set."))?;
                json!({"link":web.issue_link()})
            }
            "status" => {
                let accounts = h.auth.list_users()?.len();
                let (url, set) = self.base();
                json!({ "running": self.running, "accounts": accounts, "teams": h.access.teams()?.len(), "needsFirstAdmin": accounts == 0, "url": url, "urlSet": set })
            }
            // The host's admin, and its first team (`team`, else "Team") with them as the team's admin
            "firstAdmin" => {
                if !h.auth.list_users()?.is_empty() {
                    return Err(AccessError::status("This host already has accounts. Add people under People.", 409));
                }
                let hours = Self::hours(&a)?;
                let made = h.auth.create_account(&str_arg(&a, "name")?, "admin", None)?;
                let team = match h.access.teams()?.into_iter().next() {
                    Some(t) => (t.id, t.name),
                    None => {
                        let t = h
                            .access
                            .create_team(opt_str(&a, "team").filter(|t| !js_trim(t).is_empty()).unwrap_or("Team"), None)?;
                        (t.id, t.name)
                    }
                };
                h.access.set_team_role(&team.0, &made.id, "admin")?;
                let mut out = json!({ "id": made.id, "team": { "id": team.0, "name": team.1 } });
                merge(&mut out, self.link(&made.id, hours).await?);
                out
            }

            // --- Teams ---
            "teams.list" => json!({ "teams": h.access.teams()? }),
            "teams.create" => json!({ "team": h.access.create_team(&str_arg(&a, "name")?, opt_str(&a, "id"))? }),
            "teams.rename" => json!({ "team": h.access.rename_team(&self.team(&a)?.0, &str_arg(&a, "name")?)? }),
            // Removes the team with its projects (docs and files), invites and memberships; `confirm` is its name, typed
            "teams.remove" => {
                let (id, name) = self.team(&a)?;
                if !opt_str(&a, "confirm").is_some_and(|c| js_trim(c).to_lowercase() == name.to_lowercase()) {
                    return Err(AccessError::new(format!("Type the team's name, {name}, to remove it")));
                }
                let mut files = 0;
                for p in h.access.team_projects(&id, true)? {
                    if h.access.project(&p.id, false)?.is_some() {
                        h.access.delete_project(&p.id)?;
                    }
                    files += self.purge(&p.id).await?;
                }
                h.access.remove_team(&id)?;
                json!({ "ok": true, "files": files })
            }
            "teams.members" => {
                let team = self.full_team(&a)?;
                json!({ "members": h.access.team_members(&team.id)?, "team": team })
            }
            "teams.projects" => {
                let team = self.full_team(&a)?;
                json!({ "projects": h.access.projects(false, Some(&team.id))?, "team": team })
            }
            "teams.add" => {
                let (team, _) = self.team(&a)?;
                h.access
                    .set_team_role(&team, &self.account(&a)?, if is_true(&a, "admin") { "admin" } else { "member" })?;
                ok
            }
            "teams.setAdmin" => {
                let (team, _) = self.team(&a)?;
                let who = self.account(&a)?;
                if h.access.team_role(&team, &who)?.is_none() {
                    return Err(AccessError::status("Not in this team", 404));
                }
                h.access.set_team_role(&team, &who, if is_true(&a, "admin") { "admin" } else { "member" })?;
                ok
            }
            "teams.removePerson" => {
                if !h.access.remove_from_team(&self.team(&a)?.0, &self.account(&a)?)? {
                    return Err(AccessError::status("Not in this team", 404));
                }
                ok
            }
            "teams.invites" => json!({ "invites": h.invites.list_team(&self.team(&a)?.0)? }),
            // A team invite, or with `project` one to a project of the team with `role`
            "teams.invite" => {
                let (team, team_name) = self.team(&a)?;
                let project = if opt_str(&a, "project").is_some() { Some(self.project(&a)?) } else { None };
                if let Some((p, pname)) = &project
                    && h.access.team_of(p)?.map(|t| t.id).as_deref() != Some(team.as_str())
                {
                    return Err(AccessError::status(format!("{pname} isn't in {team_name}"), 404));
                }
                let role = role_arg(&a)?;
                if project.is_some() && !INVITE_ROLES.contains(&role.as_str()) {
                    return Err(AccessError::new(format!("The role is one of {}", INVITE_ROLES.join(", "))));
                }
                let (invite, token, password) = h
                    .invites
                    .create(NewInvite {
                        project_id: project.as_ref().map(|p| p.0.as_str()),
                        team_id: Some(&team),
                        role: project.as_ref().map(|_| role.as_str()),
                        by: None,
                        days: whole(&a, "days", 1, 30, "An invite lasts", "days")?,
                        uses: whole(&a, "uses", 1, 100, "An invite has", "uses")?,
                    })
                    .await?;
                self.invite_answer(invite, token, password)
            }
            "teams.revokeInvite" => {
                if !h.invites.revoke_team(&self.team(&a)?.0, &str_arg(&a, "id")?)? {
                    return Err(AccessError::status("No such invite", 404));
                }
                ok
            }

            // --- People ---
            "people.list" => {
                let mut people = Vec::new();
                for u in h.auth.list_users()? {
                    let teams: Vec<String> = h.access.teams_of(&u.id)?.into_iter().map(|t| t.name).collect();
                    let projects = h.access.projects_of(&u.id)?.len();
                    let mut v = to_json(&u);
                    v["teams"] = json!(teams);
                    v["projects"] = json!(projects);
                    people.push(v);
                }
                json!({ "people": people })
            }
            "people.add" => {
                let hours = Self::hours(&a)?;
                let team = if opt_str(&a, "team").is_some() { Some(self.team(&a)?) } else { None };
                let made = h
                    .auth
                    .create_account(&str_arg(&a, "name")?, if is_true(&a, "admin") { "admin" } else { "user" }, None)?;
                if let Some((t, _)) = team {
                    h.access
                        .set_team_role(&t, &made.id, if is_true(&a, "teamAdmin") { "admin" } else { "member" })?;
                }
                let mut out = json!({ "id": made.id });
                merge(&mut out, self.link(&made.id, hours).await?);
                out
            }
            "people.resetPassword" => crate::access::password::issue(h, &str_arg(&a, "user")?, &self.base().0).await?,
            "people.recover" => {
                let who = self.account(&a)?;
                self.link(&who, Self::hours(&a)?).await?
            }
            "people.devices" => {
                let id = self.account(&a)?;
                json!({ "person": h.auth.account(&id)?, "devices": h.auth.devices(&id)? })
            }
            "people.revokeDevice" => {
                if !h.auth.revoke_device(&self.account(&a)?, &str_arg(&a, "device")?)? {
                    return Err(AccessError::status("No such device", 404));
                }
                ok
            }
            "people.setAdmin" => {
                let id = self.account(&a)?;
                if !is_true(&a, "admin") {
                    self.keep_an_admin(&id, "make them a user")?;
                }
                h.auth.set_role(&id, if is_true(&a, "admin") { "admin" } else { "user" })?;
                ok
            }
            "people.suspend" => {
                let id = self.account(&a)?;
                self.keep_an_admin(&id, "suspend them")?;
                h.auth.suspend(&id)?;
                ok
            }
            "people.unsuspend" => {
                h.auth.unsuspend(&self.account(&a)?)?;
                ok
            }
            "people.remove" => {
                let id = self.account(&a)?;
                self.keep_an_admin(&id, "remove them")?;
                h.access.forget_account(&id)?;
                h.auth.remove_user(&id)?;
                ok
            }

            // --- Projects and members ---
            "projects.list" => {
                let team = if opt_str(&a, "team").is_some() { Some(self.team(&a)?.0) } else { None };
                json!({ "projects": h.access.projects(is_true(&a, "deleted"), team.as_deref())? })
            }
            "projects.members" => {
                let (id, name) = self.project(&a)?;
                let full = h.access.project(&id, false)?;
                json!({ "project": full.map(to_json).unwrap_or_else(|| json!({ "id": id, "name": name })), "members": h.access.members(&id)? })
            }
            "projects.setRole" => {
                let role = str_arg(&a, "role")?;
                if !MEMBER_ROLES.contains(&role.as_str()) {
                    return Err(AccessError::new(format!("The role is one of {}", MEMBER_ROLES.join(", "))));
                }
                let (project, _) = self.project(&a)?;
                let who = self.account(&a)?;
                // The admin adds someone to the project's team as they go
                let team = h.access.team_of(&project)?.map(|t| t.id).unwrap_or_default();
                h.access.join_team(&team, &who)?;
                h.access.set_role(&project, &who, &role)?;
                ok
            }
            "projects.removeMember" => {
                if !h.access.remove_member(&self.project(&a)?.0, &self.account(&a)?)? {
                    return Err(AccessError::status("Not a member of this project", 404));
                }
                ok
            }
            "projects.delete" => {
                h.access.delete_project(&self.project(&a)?.0)?;
                ok
            }
            "projects.restore" => {
                h.access.restore_project(&str_arg(&a, "project")?)?;
                ok
            }
            "projects.purge" => json!({ "files": self.purge(&str_arg(&a, "project")?).await? }),

            // --- Invite links ---
            "invites.list" => json!({ "invites": h.invites.list(&self.project(&a)?.0)? }),
            "invites.create" => {
                let role = role_arg(&a)?;
                if !INVITE_ROLES.contains(&role.as_str()) {
                    return Err(AccessError::new(format!("The role is one of {}", INVITE_ROLES.join(", "))));
                }
                let (project, _) = self.project(&a)?;
                let (invite, token, password) = h
                    .invites
                    .create(NewInvite {
                        project_id: Some(&project),
                        team_id: None,
                        role: Some(&role),
                        by: None,
                        days: whole(&a, "days", 1, 30, "An invite lasts", "days")?,
                        uses: whole(&a, "uses", 1, 100, "An invite has", "uses")?,
                    })
                    .await?;
                self.invite_answer(invite, token, password)
            }
            "invites.revoke" => {
                if !h.invites.revoke(&self.project(&a)?.0, &str_arg(&a, "id")?)? {
                    return Err(AccessError::status("No such invite", 404));
                }
                ok
            }

            // --- Backups and health ---
            "backups.list" => {
                let snapshots = h.backups.list();
                json!({ "backups": snapshots, "last": h.backups.last(), "backup": crate::ops::backup_report(h, &snapshots) })
            }
            "backups.run" => to_json(crate::ops::backup::make(h).await.map_err(AccessError::new)?),
            "health" => {
                let mut out = crate::ops::health_report(h)?;
                out["running"] = json!(self.running);
                out
            }
            other => return Err(AccessError::new(format!("Unknown admin request: {other}"))),
        })
    }
}

fn role_arg(a: &Args) -> Result<String> {
    Ok(match a.get("role") {
        None | Some(Value::Null) => "editor".into(),
        Some(Value::String(s)) => s.clone(),
        Some(other) => other.to_string(),
    })
}

fn merge(into: &mut Value, from: Value) {
    if let (Some(into), Value::Object(from)) = (into.as_object_mut(), from) {
        into.extend(from);
    }
}
