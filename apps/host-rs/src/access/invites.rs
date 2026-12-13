//! Invite links to a team, or to one of its projects with a role: a random token
//! and a short password said aloud (only a SHA-256 of the token and a slow hash of the password are stored), with an expiry and uses.

use super::codes::{hash_code, new_code, new_token, token_hash};
use super::store::{AccessStore, TeamRef};
use super::{AccessError, Result};
use crate::base::db::Db;
use crate::base::{iso, js_len, new_id, now_iso, now_ms};
use rusqlite::{OptionalExtension, Row, params};
use serde::Serialize;

pub const INVITE_ROLES: [&str; 2] = ["editor", "viewer"];
pub const INVITE_DAYS_DEFAULT: i64 = 7;
pub const INVITE_DAYS_MAX: i64 = 30;
pub const INVITE_USES_DEFAULT: i64 = 1;
pub const INVITE_USES_MAX: i64 = 100;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Invite {
    pub id: String,
    pub team_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub role: Option<String>,
    pub uses_left: i64,
    pub created_at: String,
    pub expires_at: String,
}

pub struct Found {
    pub invite: Invite,
    pub team: TeamRef,
    pub project: Option<TeamRef>,
    pub password_hash: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Joined {
    pub team: TeamRef,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub project: Option<TeamRef>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub role: Option<String>,
    pub joined: bool,
}

/// Live: not revoked, not expired, uses left, its team there and its project (if any) not deleted.
const LIVE: &str = "i.revoked_at IS NULL AND i.expires_at > ? AND i.uses_left > 0 AND (i.project_id IS NULL OR p.deleted_at IS NULL)";
const FROM: &str = "invite i JOIN team t ON t.id = i.team_id LEFT JOIN project p ON p.id = i.project_id";
const COLUMNS: &str = "i.id, i.team_id, i.project_id, i.role, i.uses_left, i.created_at, i.expires_at";

fn from_row(r: &Row) -> rusqlite::Result<Invite> {
    Ok(Invite {
        id: r.get(0)?,
        team_id: r.get(1)?,
        project_id: r.get(2)?,
        role: r.get(3)?,
        uses_left: r.get(4)?,
        created_at: r.get(5)?,
        expires_at: r.get(6)?,
    })
}

const GONE: &str = "This invite link has expired, was used up or was revoked";

#[derive(Clone)]
pub struct InviteStore {
    db: Db,
    access: AccessStore,
}

pub struct NewInvite<'a> {
    pub project_id: Option<&'a str>,
    pub team_id: Option<&'a str>,
    pub role: Option<&'a str>,
    pub by: Option<&'a str>,
    pub days: Option<i64>,
    pub uses: Option<i64>,
}

impl InviteStore {
    pub fn new(db: Db, access: AccessStore) -> Self {
        Self { db, access }
    }

    /// A project invite (`project_id`, `role`: its team comes along) or a team invite (`team_id`, no project).
    /// The token and password are shown once, to its maker; `by` is None for the host's admin.
    pub async fn create(&self, n: NewInvite<'_>) -> Result<(Invite, String, String)> {
        let team_id = match n.project_id {
            Some(p) => {
                if self.access.project(p, false)?.is_none() {
                    return Err(AccessError::status("No such project", 404));
                }
                if !n.role.is_some_and(|r| INVITE_ROLES.contains(&r)) {
                    return Err(AccessError::new(format!("The role is one of {}", INVITE_ROLES.join(", "))));
                }
                self.access.team_of(p)?.map(|t| t.id).unwrap_or_default()
            }
            None => match n.team_id {
                Some(t) if self.access.team(t)?.is_some() => t.to_string(),
                _ => return Err(AccessError::status("No such team", 404)),
            },
        };
        let days = n.days.unwrap_or(INVITE_DAYS_DEFAULT);
        let uses = n.uses.unwrap_or(INVITE_USES_DEFAULT);
        if !(1..=INVITE_DAYS_MAX).contains(&days) {
            return Err(AccessError::new(format!("An invite lasts 1 to {INVITE_DAYS_MAX} days")));
        }
        if !(1..=INVITE_USES_MAX).contains(&uses) {
            return Err(AccessError::new(format!("An invite has 1 to {INVITE_USES_MAX} uses")));
        }
        let token = new_token();
        let password = new_code();
        let hash = hash_code(password.clone()).await;
        let now = now_ms();
        let invite = Invite {
            id: new_id(),
            team_id,
            project_id: n.project_id.map(String::from),
            role: n.project_id.and(n.role.map(String::from)),
            uses_left: uses,
            created_at: iso(now),
            expires_at: iso(now + days * 86_400_000),
        };
        self.db.lock().execute(
            "INSERT INTO invite (id, team_id, project_id, token_hash, password_hash, role, uses_left, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            params![invite.id, invite.team_id, invite.project_id, token_hash(&token), hash, invite.role, invite.uses_left, n.by, invite.created_at, invite.expires_at],
        )?;
        Ok((invite, token, password))
    }

    fn list_where(&self, column: &str, id: &str) -> Result<Vec<Invite>> {
        let c = self.db.lock();
        let mut q = c.prepare(&format!(
            "SELECT {COLUMNS} FROM {FROM} WHERE i.{column} = ? AND {LIVE} ORDER BY i.created_at DESC, i.id"
        ))?;
        let rows = q.query_map(params![id, now_iso()], from_row)?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    /// A project's live invites, newest first.
    pub fn list(&self, project_id: &str) -> Result<Vec<Invite>> {
        self.list_where("project_id", project_id)
    }

    /// A team's live invites (its projects' too), newest first.
    pub fn list_team(&self, team_id: &str) -> Result<Vec<Invite>> {
        self.list_where("team_id", team_id)
    }

    /// False when there was no live invite by that id in the project.
    pub fn revoke(&self, project_id: &str, id: &str) -> Result<bool> {
        Ok(self.db.lock().execute(
            "UPDATE invite SET revoked_at = ? WHERE id = ? AND project_id = ? AND revoked_at IS NULL",
            params![now_iso(), id, project_id],
        )? > 0)
    }

    /// False when there was no live invite by that id in the team.
    pub fn revoke_team(&self, team_id: &str, id: &str) -> Result<bool> {
        Ok(self.db.lock().execute(
            "UPDATE invite SET revoked_at = ? WHERE id = ? AND team_id = ? AND revoked_at IS NULL",
            params![now_iso(), id, team_id],
        )? > 0)
    }

    /// A live invite by its token, with its team and project; None for a bad, used up, revoked or expired one.
    pub fn find(&self, token: &str) -> Result<Option<Found>> {
        if token.is_empty() || js_len(token) > 200 {
            return Ok(None);
        }
        Ok(self
            .db
            .lock()
            .query_row(
                &format!("SELECT {COLUMNS}, t.name, p.name, i.password_hash FROM {FROM} WHERE i.token_hash = ? AND {LIVE}"),
                params![token_hash(token), now_iso()],
                |r| {
                    let invite = from_row(r)?;
                    let project_name: Option<String> = r.get(8)?;
                    Ok(Found {
                        team: TeamRef {
                            id: invite.team_id.clone(),
                            name: r.get(7)?,
                        },
                        project: invite.project_id.clone().map(|id| TeamRef {
                            id,
                            name: project_name.unwrap_or_default(),
                        }),
                        password_hash: r.get(9)?,
                        invite,
                    })
                },
            )
            .optional()?)
    }

    /// Joins with an invite whose password was checked: the team (as a member, unless they have a role there), and the project with
    /// the invite's role. Someone in already keeps their roles and uses nothing.
    pub fn use_invite(&self, token: &str, user_id: &str) -> Result<Joined> {
        let found = self.find(token)?.ok_or_else(|| AccessError::status(GONE, 404))?;
        let Found { invite, team, project, .. } = found;
        let in_team = self.access.team_role(&team.id, user_id)?.is_some();
        let had = match &project {
            Some(p) => self.access.role_of(&p.id, user_id)?,
            None => None,
        };
        if if project.is_some() { had.is_some() } else { in_team } {
            let role = project.as_ref().and(had);
            return Ok(Joined {
                team,
                project,
                role,
                joined: false,
            });
        }
        let taken = self.db.lock().execute(
            "UPDATE invite SET uses_left = uses_left - 1 WHERE id = ? AND uses_left > 0 AND revoked_at IS NULL",
            [&invite.id],
        )?;
        if taken == 0 {
            return Err(AccessError::status(GONE, 404));
        }
        let joined = (|| -> Result<()> {
            self.access.join_team(&team.id, user_id)?;
            if let Some(p) = &project {
                self.access.set_role(&p.id, user_id, invite.role.as_deref().unwrap_or("editor"))?;
            }
            Ok(())
        })();
        if let Err(e) = joined {
            self.db
                .lock()
                .execute("UPDATE invite SET uses_left = uses_left + 1 WHERE id = ?", [&invite.id])?;
            return Err(e);
        }
        let role = project.as_ref().and(invite.role);
        Ok(Joined {
            team,
            project,
            role,
            joined: true,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setup() -> (AccessStore, InviteStore, Db) {
        let db = crate::base::db::memory();
        for (id, name) in [("ann", "Ann"), ("bea", "Bea")] {
            db.lock()
                .execute(
                    r#"INSERT INTO "user" (id, name, role, suspended, created_at) VALUES (?, ?, 'user', 0, 'x')"#,
                    params![id, name],
                )
                .unwrap();
        }
        let access = AccessStore::new(db.clone());
        access.create_team("Team", Some("team")).unwrap();
        access.set_team_role("team", "ann", "admin").unwrap();
        access.create_project(Some("p1"), "Rocket", "ann", "team").unwrap();
        (access.clone(), InviteStore::new(db.clone(), access), db)
    }

    #[tokio::test]
    async fn a_project_invite_joins_its_team_and_project_once() {
        let (access, invites, _) = setup();
        let (invite, token, password) = invites
            .create(NewInvite {
                project_id: Some("p1"),
                team_id: None,
                role: Some("viewer"),
                by: Some("ann"),
                days: None,
                uses: None,
            })
            .await
            .unwrap();
        assert_eq!(invite.team_id, "team");
        assert_eq!(password.len(), 9);
        assert_eq!(invites.list("p1").unwrap().len(), 1);
        let found = invites.find(&token).unwrap().unwrap();
        assert_eq!(found.project.unwrap().name, "Rocket");
        let joined = invites.use_invite(&token, "bea").unwrap();
        assert_eq!((joined.role.as_deref(), joined.joined), (Some("viewer"), true));
        assert_eq!(access.role_of("p1", "bea").unwrap().as_deref(), Some("viewer"));
        assert_eq!(access.team_role("team", "bea").unwrap().as_deref(), Some("member"));
        assert!(invites.find(&token).unwrap().is_none(), "used up");
        assert_eq!(invites.use_invite(&token, "bea").unwrap_err().status, 404);
    }

    #[tokio::test]
    async fn team_invites_limits_and_revoking() {
        let (_, invites, _) = setup();
        assert_eq!(
            invites
                .create(NewInvite {
                    project_id: None,
                    team_id: Some("nope"),
                    role: None,
                    by: None,
                    days: None,
                    uses: None
                })
                .await
                .unwrap_err()
                .status,
            404
        );
        assert!(
            invites
                .create(NewInvite {
                    project_id: None,
                    team_id: Some("team"),
                    role: None,
                    by: None,
                    days: Some(31),
                    uses: None
                })
                .await
                .is_err()
        );
        let (invite, token, _) = invites
            .create(NewInvite {
                project_id: None,
                team_id: Some("team"),
                role: None,
                by: None,
                days: None,
                uses: Some(2),
            })
            .await
            .unwrap();
        assert_eq!(invite.role, None);
        let joined = invites.use_invite(&token, "ann").unwrap();
        assert!(!joined.joined, "already in: nothing used");
        assert!(invites.revoke_team("team", &invite.id).unwrap());
        assert!(invites.find(&token).unwrap().is_none());
    }
}
