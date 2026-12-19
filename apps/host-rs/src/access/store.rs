//! Teams, their hosted projects and members. A project is in one team; only that
//! team's members can be in it. `can_open` is the one check for a doc: name → project → team → role.

use super::{AccessError, MEMBER_ROLES, Result, TEAM_ROLES};
use crate::base::db::Db;
use crate::base::{is_safe_id, js_len, js_trim, limits, new_id, now_iso};
use crate::sync::names::{DocKind, parse_doc_name};
use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;
use std::sync::{Arc, OnceLock};

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct TeamRef {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostProject {
    pub id: String,
    pub name: String,
    pub created_at: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub team: Option<TeamRef>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deleted_at: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostTeam {
    pub id: String,
    pub name: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TeamSummary {
    pub id: String,
    pub name: String,
    pub created_at: String,
    pub members: i64,
    pub admins: Vec<String>,
    pub projects: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TeamOf {
    pub id: String,
    pub name: String,
    pub created_at: String,
    pub role: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Person {
    pub id: String,
    pub name: String,
    pub role: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSummary {
    pub id: String,
    pub name: String,
    pub created_at: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub team: Option<TeamRef>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deleted_at: Option<String>,
    pub members: i64,
    pub owners: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct MyProject {
    pub id: String,
    pub name: String,
    pub role: String,
    pub team: TeamRef,
}

#[derive(Debug, Clone, Serialize)]
pub struct IdName {
    pub id: String,
    pub name: String,
}

/// A membership changed; `role` None: removed.
#[derive(Debug, Clone, PartialEq)]
pub struct AccessChange {
    pub project_id: String,
    pub user_id: String,
    pub role: Option<String>,
}

/// Where the sync side hears of access changes (it rewrites access docs and closes connections that lost access).
pub trait AccessEvents: Send + Sync {
    fn changed(&self, change: AccessChange);
    /// A project was renamed, deleted or restored.
    fn project(&self, project_id: &str);
}

#[derive(Clone)]
pub struct AccessStore {
    db: Db,
    events: Arc<OnceLock<Arc<dyn AccessEvents>>>,
}

fn sorted_lines(s: Option<String>) -> Vec<String> {
    let mut v: Vec<String> = s.map(|s| s.split('\n').map(String::from).collect()).unwrap_or_default();
    v.sort();
    v
}

impl AccessStore {
    pub fn new(db: Db) -> Self {
        Self {
            db,
            events: Arc::new(OnceLock::new()),
        }
    }

    pub fn set_events(&self, events: Arc<dyn AccessEvents>) {
        let _ = self.events.set(events);
    }

    pub(super) fn changed(&self, project_id: &str, user_id: &str, role: Option<&str>) {
        if let Some(e) = self.events.get() {
            e.changed(AccessChange {
                project_id: project_id.into(),
                user_id: user_id.into(),
                role: role.map(String::from),
            });
        }
    }

    fn project_event(&self, project_id: &str) {
        if let Some(e) = self.events.get() {
            e.project(project_id);
        }
    }

    // --- Teams ---

    fn team_name(name: &str) -> Result<String> {
        let clean = js_trim(name);
        if clean.is_empty() || js_len(clean) > limits::TITLE {
            return Err(AccessError::new(format!("The team name is 1 to {} characters", limits::TITLE)));
        }
        Ok(clean.to_string())
    }

    pub fn create_team(&self, name: &str, id: Option<&str>) -> Result<HostTeam> {
        let name = Self::team_name(name)?;
        let id = id.map(String::from).unwrap_or_else(new_id);
        if !is_safe_id(&id) {
            return Err(AccessError::new("The team id is letters, digits, - and _"));
        }
        let c = self.db.lock();
        if c.query_row("SELECT 1 FROM team WHERE name = ? OR id = ?", params![name, id], |_| Ok(()))
            .optional()?
            .is_some()
        {
            return Err(AccessError::status(format!("There is a team called {name} already"), 409));
        }
        let created_at = now_iso();
        c.execute("INSERT INTO team (id, name, created_at) VALUES (?, ?, ?)", params![id, name, created_at])?;
        Ok(HostTeam { id, name, created_at })
    }

    pub fn rename_team(&self, id: &str, name: &str) -> Result<HostTeam> {
        let team = self.team(id)?.ok_or_else(|| AccessError::status("No such team", 404))?;
        let clean = Self::team_name(name)?;
        {
            let c = self.db.lock();
            if c.query_row("SELECT 1 FROM team WHERE name = ? AND id <> ?", params![clean, id], |_| Ok(()))
                .optional()?
                .is_some()
            {
                return Err(AccessError::status(format!("There is a team called {clean} already"), 409));
            }
            c.execute("UPDATE team SET name = ? WHERE id = ?", params![clean, id])?;
        }
        for p in self.team_projects(id, true)? {
            self.project_event(&p.id);
        }
        Ok(HostTeam { name: clean, ..team })
    }

    /// Removes a team whose projects are gone (the admin purges them first): its members and invites go with it.
    pub fn remove_team(&self, id: &str) -> Result<()> {
        if self.team(id)?.is_none() {
            return Err(AccessError::status("No such team", 404));
        }
        if !self.team_projects(id, true)?.is_empty() {
            return Err(AccessError::status("The team still has projects", 409));
        }
        self.db.lock().execute("DELETE FROM team WHERE id = ?", [id])?;
        Ok(())
    }

    pub fn team(&self, id: &str) -> Result<Option<HostTeam>> {
        Ok(self
            .db
            .lock()
            .query_row("SELECT id, name, created_at FROM team WHERE id = ?", [id], |r| {
                Ok(HostTeam {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    created_at: r.get(2)?,
                })
            })
            .optional()?)
    }

    /// A team by its id, or its name (case aside).
    pub fn find_team(&self, id_or_name: &str) -> Result<Option<HostTeam>> {
        let id: Option<String> = self
            .db
            .lock()
            .query_row("SELECT id FROM team WHERE id = ? OR name = ?", params![id_or_name, js_trim(id_or_name)], |r| {
                r.get(0)
            })
            .optional()?;
        match id {
            Some(id) => self.team(&id),
            None => Ok(None),
        }
    }

    /// Every team with its people and projects counted, by name.
    pub fn teams(&self) -> Result<Vec<TeamSummary>> {
        let c = self.db.lock();
        let mut q = c.prepare(
            r#"SELECT t.id, t.name, t.created_at,
                 (SELECT COUNT(*) FROM team_member m WHERE m.team_id = t.id) AS members,
                 (SELECT group_concat(u.name, char(10)) FROM team_member m JOIN "user" u ON u.id = m.user_id WHERE m.team_id = t.id AND m.role = 'admin') AS admins,
                 (SELECT COUNT(*) FROM project p WHERE p.team_id = t.id AND p.deleted_at IS NULL) AS projects
               FROM team t ORDER BY t.name COLLATE NOCASE, t.id"#,
        )?;
        let rows = q.query_map([], |r| {
            Ok(TeamSummary {
                id: r.get(0)?,
                name: r.get(1)?,
                created_at: r.get(2)?,
                members: r.get(3)?,
                admins: sorted_lines(r.get(4)?),
                projects: r.get(5)?,
            })
        })?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    /// The teams an account is in, with its role in each.
    pub fn teams_of(&self, user_id: &str) -> Result<Vec<TeamOf>> {
        let c = self.db.lock();
        let mut q = c.prepare("SELECT t.id, t.name, t.created_at, m.role FROM team_member m JOIN team t ON t.id = m.team_id WHERE m.user_id = ? ORDER BY t.name COLLATE NOCASE, t.id")?;
        let rows = q.query_map([user_id], |r| {
            Ok(TeamOf {
                id: r.get(0)?,
                name: r.get(1)?,
                created_at: r.get(2)?,
                role: r.get(3)?,
            })
        })?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    pub fn team_role(&self, team_id: &str, user_id: &str) -> Result<Option<String>> {
        Ok(self
            .db
            .lock()
            .query_row(
                "SELECT role FROM team_member WHERE team_id = ? AND user_id = ?",
                params![team_id, user_id],
                |r| r.get(0),
            )
            .optional()?)
    }

    /// Adds someone to a team (a member unless said), or changes their team role.
    pub fn set_team_role(&self, team_id: &str, user_id: &str, role: &str) -> Result<()> {
        if !TEAM_ROLES.contains(&role) {
            return Err(AccessError::new(format!("The team role is one of {}", TEAM_ROLES.join(", "))));
        }
        if self.team(team_id)?.is_none() {
            return Err(AccessError::status("No such team", 404));
        }
        if !self.account_exists(user_id)? {
            return Err(AccessError::status("No such account", 404));
        }
        self.db.lock().execute(
            "INSERT INTO team_member (team_id, user_id, role, added_at) VALUES (?, ?, ?, ?) ON CONFLICT (team_id, user_id) DO UPDATE SET role = excluded.role",
            params![team_id, user_id, role, now_iso()],
        )?;
        Ok(())
    }

    /// Joins a team as a member, keeping a role they have there.
    pub fn join_team(&self, team_id: &str, user_id: &str) -> Result<()> {
        if self.team_role(team_id, user_id)?.is_none() {
            self.set_team_role(team_id, user_id, "member")?;
        }
        Ok(())
    }

    /// Takes someone out of a team and its projects (refused while they are a project's only owner there). False when they weren't in it.
    pub fn remove_from_team(&self, team_id: &str, user_id: &str) -> Result<bool> {
        if self.team_role(team_id, user_id)?.is_none() {
            return Ok(false);
        }
        let projects: Vec<String> = self.team_projects(team_id, true)?.into_iter().map(|p| p.id).collect();
        let mut only = Vec::new();
        for p in &projects {
            if self.member_role(p, user_id)?.as_deref() == Some("owner") && self.owners(p)? == 1 {
                only.push(self.project(p, true)?.map(|p| p.name).unwrap_or_default());
            }
        }
        if !only.is_empty() {
            return Err(AccessError::status(
                format!("They are the only owner of {}. Make someone else owner first.", only.join(", ")),
                409,
            ));
        }
        let mut had = Vec::new();
        for p in &projects {
            if self.member_role(p, user_id)?.is_some() {
                had.push(p.clone());
            }
        }
        self.db.tx(|c: &Connection| -> Result<()> {
            for p in &had {
                c.execute("DELETE FROM member WHERE project_id = ? AND user_id = ?", params![p, user_id])?;
            }
            c.execute("DELETE FROM team_member WHERE team_id = ? AND user_id = ?", params![team_id, user_id])?;
            Ok(())
        })?;
        for p in &had {
            self.changed(p, user_id, None);
        }
        Ok(true)
    }

    /// A team's people with their team role, by name.
    pub fn team_members(&self, team_id: &str) -> Result<Vec<Person>> {
        let c = self.db.lock();
        let mut q = c.prepare(
            r#"SELECT u.id, u.name, m.role FROM team_member m JOIN "user" u ON u.id = m.user_id WHERE m.team_id = ? ORDER BY u.name COLLATE NOCASE, u.id"#,
        )?;
        let rows = q.query_map([team_id], |r| {
            Ok(Person {
                id: r.get(0)?,
                name: r.get(1)?,
                role: r.get(2)?,
            })
        })?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    /// A team's projects; `deleted` counts deleted ones too.
    pub fn team_projects(&self, team_id: &str, deleted: bool) -> Result<Vec<IdName>> {
        let c = self.db.lock();
        let sql = format!(
            "SELECT id, name FROM project WHERE team_id = ?{} ORDER BY name COLLATE NOCASE, id",
            if deleted { "" } else { " AND deleted_at IS NULL" }
        );
        let mut q = c.prepare(&sql)?;
        let rows = q.query_map([team_id], |r| {
            Ok(IdName {
                id: r.get(0)?,
                name: r.get(1)?,
            })
        })?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    /// The team a project (live or deleted) is in.
    pub fn team_of(&self, project_id: &str) -> Result<Option<TeamRef>> {
        Ok(self
            .db
            .lock()
            .query_row(
                "SELECT t.id, t.name FROM project p JOIN team t ON t.id = p.team_id WHERE p.id = ?",
                [project_id],
                |r| {
                    Ok(TeamRef {
                        id: r.get(0)?,
                        name: r.get(1)?,
                    })
                },
            )
            .optional()?)
    }

    /// May this account manage the project as its team's admin?
    pub fn team_admin_of(&self, project_id: &str, user_id: &str) -> Result<bool> {
        let Some(team) = self.team_of(project_id)? else { return Ok(false) };
        Ok(self.team_role(&team.id, user_id)?.as_deref() == Some("admin") && self.project(project_id, false)?.is_some())
    }

    fn member_role(&self, project_id: &str, user_id: &str) -> Result<Option<String>> {
        Ok(self
            .db
            .lock()
            .query_row(
                "SELECT role FROM member WHERE project_id = ? AND user_id = ?",
                params![project_id, user_id],
                |r| r.get(0),
            )
            .optional()?)
    }

    fn owners(&self, project_id: &str) -> Result<i64> {
        Ok(self
            .db
            .lock()
            .query_row("SELECT COUNT(*) FROM member WHERE project_id = ? AND role = 'owner'", [project_id], |r| {
                r.get(0)
            })?)
    }

    // --- Projects ---

    fn project_name(name: &str) -> Result<String> {
        let clean = js_trim(name);
        if clean.is_empty() || js_len(clean) > limits::TITLE {
            return Err(AccessError::new(format!("The project name is 1 to {} characters", limits::TITLE)));
        }
        Ok(clean.to_string())
    }

    /// A new hosted project in a team with its maker as owner (they must be in the team). `id`: the publisher's project id.
    pub fn create_project(&self, id: Option<&str>, name: &str, owner: &str, team: &str) -> Result<HostProject> {
        let id = id.map(String::from).unwrap_or_else(new_id);
        if !is_safe_id(&id) {
            return Err(AccessError::new("The project id is letters, digits, - and _"));
        }
        let name = Self::project_name(name)?;
        if self.project(&id, true)?.is_some() {
            return Err(AccessError::status("A project with this id is already here", 409));
        }
        if !self.account_exists(owner)? {
            return Err(AccessError::status("No such account", 404));
        }
        let team = self.team(team)?.ok_or_else(|| AccessError::status("No such team", 404))?;
        if self.team_role(&team.id, owner)?.is_none() {
            return Err(AccessError::status(format!("They are not in {}", team.name), 403));
        }
        let created_at = now_iso();
        self.db.tx(|c: &Connection| -> Result<()> {
            c.execute(
                "INSERT INTO project (id, name, created_at, team_id) VALUES (?, ?, ?, ?)",
                params![id, name, created_at, team.id],
            )?;
            c.execute(
                "INSERT INTO member (project_id, user_id, role, added_at) VALUES (?, ?, 'owner', ?)",
                params![id, owner, created_at],
            )?;
            Ok(())
        })?;
        self.changed(&id, owner, Some("owner"));
        Ok(HostProject {
            id,
            name,
            created_at,
            team: Some(TeamRef { id: team.id, name: team.name }),
            deleted_at: None,
        })
    }

    /// A live project; `deleted` finds a deleted one too.
    pub fn project(&self, id: &str, deleted: bool) -> Result<Option<HostProject>> {
        let row = self
            .db
            .lock()
            .query_row(
                "SELECT p.id, p.name, p.created_at, p.deleted_at, t.id, t.name FROM project p LEFT JOIN team t ON t.id = p.team_id WHERE p.id = ?",
                [id],
                |r| {
                    let team_id: Option<String> = r.get(4)?;
                    let team_name: Option<String> = r.get(5)?;
                    Ok(HostProject {
                        id: r.get(0)?,
                        name: r.get(1)?,
                        created_at: r.get(2)?,
                        deleted_at: r.get(3)?,
                        team: team_id.map(|id| TeamRef {
                            id,
                            name: team_name.unwrap_or_default(),
                        }),
                    })
                },
            )
            .optional()?;
        Ok(row.filter(|p| deleted || p.deleted_at.is_none()))
    }

    pub fn rename(&self, id: &str, name: &str) -> Result<HostProject> {
        let project = self.project(id, false)?.ok_or_else(|| AccessError::status("No such project", 404))?;
        let clean = Self::project_name(name)?;
        self.db.lock().execute("UPDATE project SET name = ? WHERE id = ?", params![clean, id])?;
        self.project_event(id);
        Ok(HostProject { name: clean, ..project })
    }

    /// Hides a project from everyone and cuts its members off; its docs, blobs, members and id stay for a restore.
    pub fn delete_project(&self, id: &str) -> Result<()> {
        if self.project(id, false)?.is_none() {
            return Err(AccessError::status("No such project", 404));
        }
        self.db
            .lock()
            .execute("UPDATE project SET deleted_at = ? WHERE id = ?", params![now_iso(), id])?;
        self.project_event(id);
        Ok(())
    }

    pub fn restore_project(&self, id: &str) -> Result<()> {
        if self.project(id, true)?.and_then(|p| p.deleted_at).is_none() {
            return Err(AccessError::status("No such deleted project", 404));
        }
        self.db.lock().execute("UPDATE project SET deleted_at = NULL WHERE id = ?", [id])?;
        self.project_event(id);
        Ok(())
    }

    /// Every project with its member count and owners' names, by name; deleted ones only with `deleted` (then only those).
    pub fn projects(&self, deleted: bool, team: Option<&str>) -> Result<Vec<ProjectSummary>> {
        let c = self.db.lock();
        let sql = format!(
            r#"SELECT p.id, p.name, p.created_at, p.deleted_at, t.id, t.name, COUNT(m.user_id),
                 group_concat(CASE WHEN m.role = 'owner' THEN u.name END, char(10))
               FROM project p LEFT JOIN team t ON t.id = p.team_id LEFT JOIN member m ON m.project_id = p.id LEFT JOIN "user" u ON u.id = m.user_id
               WHERE p.deleted_at IS {}NULL{} GROUP BY p.id ORDER BY p.name COLLATE NOCASE, p.id"#,
            if deleted { "NOT " } else { "" },
            if team.is_some() { " AND p.team_id = ?" } else { "" }
        );
        let mut q = c.prepare(&sql)?;
        let map = |r: &rusqlite::Row| {
            let team_id: Option<String> = r.get(4)?;
            let team_name: Option<String> = r.get(5)?;
            Ok(ProjectSummary {
                id: r.get(0)?,
                name: r.get(1)?,
                created_at: r.get(2)?,
                deleted_at: r.get(3)?,
                team: team_id.map(|id| TeamRef {
                    id,
                    name: team_name.unwrap_or_default(),
                }),
                members: r.get(6)?,
                owners: sorted_lines(r.get(7)?),
            })
        };
        let rows: Vec<ProjectSummary> = match team {
            Some(t) => q.query_map([t], map)?.collect::<std::result::Result<_, _>>()?,
            None => q.query_map([], map)?.collect::<std::result::Result<_, _>>()?,
        };
        Ok(rows)
    }

    /// Removes a deleted project for good: its members and invites go with it (and the blob index, by the schema).
    pub fn purge_project(&self, id: &str) -> Result<()> {
        let project = self.project(id, true)?.ok_or_else(|| AccessError::status("No such project", 404))?;
        if project.deleted_at.is_none() {
            return Err(AccessError::status("This project is live. Delete it first.", 409));
        }
        self.db.lock().execute("DELETE FROM project WHERE id = ?", [id])?;
        Ok(())
    }

    /// Before an account goes: refuses while it is a project's only owner, then leaves every project.
    pub fn forget_account(&self, user_id: &str) -> Result<()> {
        let mut only = Vec::new();
        for p in self.projects_of(user_id)? {
            if p.role == "owner" && self.members(&p.id)?.iter().filter(|m| m.role == "owner").count() == 1 {
                only.push(p.name);
            }
        }
        if !only.is_empty() {
            return Err(AccessError::status(
                format!("They are the only owner of {}. Make someone else owner first.", only.join(", ")),
                409,
            ));
        }
        let all: Vec<String> = {
            let c = self.db.lock();
            let mut q = c.prepare("SELECT project_id FROM member WHERE user_id = ?")?;
            q.query_map([user_id], |r| r.get(0))?.collect::<std::result::Result<_, _>>()?
        };
        for p in all {
            self.db
                .lock()
                .execute("DELETE FROM member WHERE project_id = ? AND user_id = ?", params![p, user_id])?;
            self.changed(&p, user_id, None);
        }
        Ok(())
    }

    /// Live projects.
    pub fn project_count(&self) -> Result<i64> {
        Ok(self
            .db
            .lock()
            .query_row("SELECT COUNT(*) FROM project WHERE deleted_at IS NULL", [], |r| r.get(0))?)
    }

    /// A role in a live project, for someone in its team: the one access check (routes, files and sync).
    pub fn role_of(&self, project_id: &str, user_id: &str) -> Result<Option<String>> {
        Ok(self
            .db
            .lock()
            .query_row(
                "SELECT m.role FROM member m JOIN project p ON p.id = m.project_id JOIN team_member t ON t.team_id = p.team_id AND t.user_id = m.user_id \
                 WHERE m.project_id = ? AND m.user_id = ? AND p.deleted_at IS NULL",
                params![project_id, user_id],
                |r| r.get(0),
            )
            .optional()?)
    }

    /// Adds a member or changes their role.
    pub fn set_role(&self, project_id: &str, user_id: &str, role: &str) -> Result<()> {
        if !MEMBER_ROLES.contains(&role) {
            return Err(AccessError::new(format!("The role is one of {}", MEMBER_ROLES.join(", "))));
        }
        if self.project(project_id, false)?.is_none() {
            return Err(AccessError::status("No such project", 404));
        }
        if !self.account_exists(user_id)? {
            return Err(AccessError::status("No such account", 404));
        }
        let team = self.team_of(project_id)?;
        let in_team = match &team {
            Some(t) => self.team_role(&t.id, user_id)?.is_some(),
            None => false,
        };
        if !in_team {
            return Err(AccessError::status(
                format!("They are not in {}", team.map(|t| t.name).unwrap_or_else(|| "this project’s team".into())),
                409,
            ));
        }
        let had = self.role_of(project_id, user_id)?;
        if had.as_deref() == Some(role) {
            return Ok(());
        }
        if had.as_deref() == Some("owner") {
            self.keep_an_owner(project_id)?;
        }
        self.db.lock().execute(
            "INSERT INTO member (project_id, user_id, role, added_at) VALUES (?, ?, ?, ?) ON CONFLICT (project_id, user_id) DO UPDATE SET role = excluded.role",
            params![project_id, user_id, role, now_iso()],
        )?;
        self.changed(project_id, user_id, Some(role));
        Ok(())
    }

    /// False when they weren't a member.
    pub fn remove_member(&self, project_id: &str, user_id: &str) -> Result<bool> {
        let Some(had) = self.role_of(project_id, user_id)? else { return Ok(false) };
        if had == "owner" {
            self.keep_an_owner(project_id)?;
        }
        self.db
            .lock()
            .execute("DELETE FROM member WHERE project_id = ? AND user_id = ?", params![project_id, user_id])?;
        self.changed(project_id, user_id, None);
        Ok(true)
    }

    /// Members with their account's name, by name.
    pub fn members(&self, project_id: &str) -> Result<Vec<Person>> {
        let c = self.db.lock();
        let mut q = c.prepare(
            r#"SELECT u.id, u.name, m.role FROM member m JOIN "user" u ON u.id = m.user_id WHERE m.project_id = ? ORDER BY u.name COLLATE NOCASE, u.id"#,
        )?;
        let rows = q.query_map([project_id], |r| {
            Ok(Person {
                id: r.get(0)?,
                name: r.get(1)?,
                role: r.get(2)?,
            })
        })?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    /// The live projects an account is in, in teams it is in, with their team.
    pub fn projects_of(&self, user_id: &str) -> Result<Vec<MyProject>> {
        let c = self.db.lock();
        let mut q = c.prepare(
            "SELECT p.id, p.name, m.role, t.id, t.name FROM member m JOIN project p ON p.id = m.project_id JOIN team t ON t.id = p.team_id \
             JOIN team_member tm ON tm.team_id = t.id AND tm.user_id = m.user_id WHERE m.user_id = ? AND p.deleted_at IS NULL ORDER BY p.name COLLATE NOCASE, p.id",
        )?;
        let rows = q.query_map([user_id], |r| {
            Ok(MyProject {
                id: r.get(0)?,
                name: r.get(1)?,
                role: r.get(2)?,
                team: TeamRef {
                    id: r.get(3)?,
                    name: r.get(4)?,
                },
            })
        })?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    /// May this account open the doc, and only to read? `me` never leaves an engine; `access:` is the host's to write.
    pub fn can_open(&self, user_id: &str, doc_name: &str) -> Result<Option<(String, bool)>> {
        let Some(doc) = parse_doc_name(doc_name) else { return Ok(None) };
        if doc.kind == DocKind::Me {
            return Ok(None);
        }
        let Some(role) = self.role_of(&doc.project_id, user_id)? else {
            return Ok(None);
        };
        Ok(Some((doc.project_id, role == "viewer" || doc.kind == DocKind::Access)))
    }

    fn account_exists(&self, user_id: &str) -> Result<bool> {
        Ok(self
            .db
            .lock()
            .query_row(r#"SELECT 1 FROM "user" WHERE id = ?"#, [user_id], |_| Ok(()))
            .optional()?
            .is_some())
    }

    fn keep_an_owner(&self, project_id: &str) -> Result<()> {
        if self.owners(project_id)? <= 1 {
            return Err(AccessError::status("A project needs an owner. Make someone else owner first.", 409));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    #[derive(Default)]
    struct Heard(Mutex<Vec<String>>);
    impl AccessEvents for Heard {
        fn changed(&self, c: AccessChange) {
            self.0
                .lock()
                .unwrap()
                .push(format!("{}:{}:{}", c.project_id, c.user_id, c.role.unwrap_or_else(|| "-".into())));
        }
        fn project(&self, p: &str) {
            self.0.lock().unwrap().push(format!("project:{p}"));
        }
    }

    fn account(db: &Db, id: &str, name: &str) {
        db.lock()
            .execute(
                r#"INSERT INTO "user" (id, name, role, suspended, created_at) VALUES (?, ?, 'user', 0, 'x')"#,
                params![id, name],
            )
            .unwrap();
    }

    fn setup() -> (AccessStore, Arc<Heard>) {
        let db = crate::base::db::memory();
        for (id, name) in [("ann", "Ann"), ("bea", "Bea"), ("cal", "Cal"), ("out", "Out")] {
            account(&db, id, name);
        }
        let access = AccessStore::new(db);
        let heard = Arc::new(Heard::default());
        access.set_events(heard.clone());
        access.create_team("Team", Some("team")).unwrap();
        for u in ["ann", "bea", "cal"] {
            access.set_team_role("team", u, "member").unwrap();
        }
        (access, heard)
    }

    #[test]
    fn projects_members_and_the_one_check() {
        let (a, heard) = setup();
        a.create_project(Some("p1"), " Rocket ", "ann", "team").unwrap();
        a.set_role("p1", "bea", "editor").unwrap();
        a.set_role("p1", "cal", "viewer").unwrap();
        assert_eq!(a.can_open("bea", "canvas:p1:c1").unwrap(), Some(("p1".into(), false)));
        assert_eq!(a.can_open("cal", "canvas:p1:c1").unwrap(), Some(("p1".into(), true)));
        assert_eq!(a.can_open("bea", "access:p1").unwrap(), Some(("p1".into(), true)));
        assert_eq!(a.can_open("bea", "me").unwrap(), None);
        assert_eq!(a.can_open("out", "project:p1").unwrap(), None);
        assert_eq!(a.set_role("p1", "out", "editor").unwrap_err().status, 409);
        assert_eq!(a.remove_member("p1", "ann").unwrap_err().status, 409, "a project keeps an owner");
        assert!(a.remove_member("p1", "bea").unwrap());
        assert_eq!(a.members("p1").unwrap().iter().map(|m| m.name.as_str()).collect::<Vec<_>>(), ["Ann", "Cal"]);
        assert_eq!(heard.0.lock().unwrap().clone(), ["p1:ann:owner", "p1:bea:editor", "p1:cal:viewer", "p1:bea:-"]);
        a.delete_project("p1").unwrap();
        assert_eq!(a.role_of("p1", "ann").unwrap(), None);
        assert_eq!(a.projects(true, None).unwrap()[0].owners, ["Ann"]);
        a.restore_project("p1").unwrap();
        assert_eq!(a.projects_of("cal").unwrap()[0].team.name, "Team");
    }

    #[test]
    fn teams() {
        let (a, _) = setup();
        assert_eq!(a.create_team("team", None).unwrap_err().status, 409, "names are unique, case aside");
        a.create_team("Other", Some("other")).unwrap();
        a.set_team_role("team", "ann", "admin").unwrap();
        a.create_project(Some("p1"), "Rocket", "ann", "team").unwrap();
        assert!(a.team_admin_of("p1", "ann").unwrap());
        assert_eq!(a.remove_from_team("team", "ann").unwrap_err().status, 409);
        a.set_role("p1", "bea", "owner").unwrap();
        assert!(a.remove_from_team("team", "ann").unwrap());
        assert_eq!(a.role_of("p1", "ann").unwrap(), None);
        assert_eq!(
            a.teams().unwrap().iter().map(|t| (t.name.clone(), t.members, t.projects)).collect::<Vec<_>>(),
            [("Other".into(), 0, 0), ("Team".into(), 2, 1)]
        );
        assert_eq!(a.find_team("TEAM").unwrap().unwrap().id, "team");
        assert_eq!(a.remove_team("team").unwrap_err().status, 409);
        assert_eq!(a.create_project(Some("p2"), "X", "out", "team").unwrap_err().status, 403);
    }
}
