//! Teams, projects, members and invites over HTTP, sign-in and joining. `/join/<token>` is the page an invite link opens (Open in Lanka → `lanka://join`).

use super::auth::GONE_LINK;
use super::http::{Answer, Call, Field, Shared, base_of, check_ids, created, id_field, int_of, json_response, ok, one_of, role_in, str_of, text};
use super::invites::{INVITE_DAYS_MAX, INVITE_ROLES, INVITE_USES_MAX, NewInvite};
use super::{AccessError, MEMBER_ROLES, TEAM_ROLES};
use crate::base::limits;
use axum::extract::{Path, State};
use axum::http::header;
use axum::response::{IntoResponse, Response};
use serde_json::{Value, json};

pub const APP_DOWNLOAD: &str = "https://github.com/YlitaloJuha/lanka/blob/main/docs/INSTALL.md#the-desktop-app";

const TOKEN: Field = text(1, 200);
const CODE: Field = text(1, 64);
const KEY: Field = text(1, 64);
const NAME: Field = text(1, limits::TITLE);
const DEVICE_NAME: Field = text(0, limits::TITLE);
const DAYS: Field = Field::Int { min: 1, max: INVITE_DAYS_MAX };
const USES: Field = Field::Int { min: 1, max: INVITE_USES_MAX };

fn to_json<T: serde::Serialize>(v: T) -> Value {
    serde_json::to_value(v).expect("serializable")
}

/// The API scope's start: same-origin writes, then the session when there is one.
fn open(host: &Shared, call: &mut Call) -> Result<(), AccessError> {
    call.same_origin(host.url.as_deref())?;
    call.maybe_signed_in(host)
}

/// The signed-in scope's start: as `open`, then 401 without a session.
fn signed(host: &Shared, call: &mut Call) -> Result<super::auth::HostUser, AccessError> {
    open(host, call)?;
    call.user().cloned()
}

// --- The invite link's page: no sign-in, no script ---

pub(crate) fn escape(s: &str) -> String {
    s.chars()
        .map(|c| match c {
            '&' => "&amp;".to_string(),
            '<' => "&lt;".to_string(),
            '>' => "&gt;".to_string(),
            '"' => "&quot;".to_string(),
            '\'' => "&#39;".to_string(),
            c => c.to_string(),
        })
        .collect()
}

fn join_page(title: &str, text: &str, link: Option<&str>, download: &str) -> String {
    let download = escape(download);
    format!(
        r#"<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>{} · Lanka</title>
<style>body{{font:15px/1.5 system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1.5rem;color:#1d2433}}h1{{font-size:1.3rem}}a.open{{display:inline-block;background:#2f5fd0;color:#fff;padding:.5rem 1rem;border-radius:6px;text-decoration:none}}@media(prefers-color-scheme:dark){{body{{background:#161a22;color:#e6e9ef}}}}</style>
</head><body><h1>{}</h1><p>{}</p>
{}
<p>No Lanka yet? <a href="{download}">Get Lanka</a>, then open this link again.</p></body></html>"#,
        escape(title),
        escape(title),
        escape(text),
        link.map(|l| format!(r#"<p><a class="open" href="{}">Open in Lanka</a></p><p>Or copy the address of this page and paste it in Settings → Accounts → Join workspace.</p>"#, escape(l)))
            .unwrap_or_default()
    )
}

/// JavaScript's `encodeURIComponent`.
pub fn encode_uri_component(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

pub async fn join_page_route(State(host): State<Shared>, Path(token): Path<String>, call: Call) -> Response {
    let html = |status: u16, body: String| {
        let mut res = (axum::http::StatusCode::from_u16(status).expect("status"), body).into_response();
        let h = res.headers_mut();
        h.insert(
            header::CONTENT_SECURITY_POLICY,
            "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
                .parse()
                .expect("header"),
        );
        h.insert(header::CONTENT_TYPE, "text/html; charset=utf-8".parse().expect("header"));
        res
    };
    let join_page = |title: &str, text: &str, link: Option<&str>| join_page(title, text, link, host.download_url());
    let link = format!(
        "lanka://join?host={}&token={}",
        encode_uri_component(&base_of(&host, &call.headers)),
        encode_uri_component(&token)
    );
    let found = match host.invites.find(&token) {
        Ok(f) => f,
        Err(e) => return e.into_response(),
    };
    if let Some(found) = found {
        return match &found.project {
            Some(project) => html(
                200,
                join_page(
                    &format!("Join {}", project.name),
                    &format!(
                        "You’re invited to the Lanka project “{}” in {} as {}. Lanka asks for the invite password you were given.",
                        project.name,
                        found.team.name,
                        if found.invite.role.as_deref() == Some("editor") {
                            "an editor"
                        } else {
                            "a viewer"
                        }
                    ),
                    Some(&link),
                ),
            ),
            None => html(
                200,
                join_page(
                    &format!("Join {}", found.team.name),
                    &format!(
                        "You’re invited to the team “{}” on this Lanka host. Lanka asks for the invite password you were given.",
                        found.team.name
                    ),
                    Some(&link),
                ),
            ),
        };
    }
    if let Ok(Some(r)) = super::password::reset(&host, &token) {
        return html(
            200,
            join_page(
                "Reset password",
                &format!("Open Lanka to reset the password for {}. This signs out all computers.", r.user.name),
                Some(&link),
            ),
        );
    }
    if let Ok(Some(personal)) = super::requests::find(&host.db, &token) {
        let target = personal
            .project
            .as_ref()
            .map(|p| format!("{} in {}", p.name, personal.team.name))
            .unwrap_or(personal.team.name);
        return html(
            200,
            join_page(
                &format!("Join {target}"),
                &format!(
                    "This invitation is for {}. Open Lanka and enter the one-time password from your administrator.",
                    personal.account.name
                ),
                Some(&link),
            ),
        );
    }
    if let Ok(Some(device)) = host.auth.find_device_invite(&token) {
        let name = &device.user.name;
        return html(
            200,
            join_page(
                &format!("Add a computer for {name}"),
                &format!("This link adds a computer to {name}’s account on this Lanka host. Lanka asks for the password that came with it."),
                Some(&link),
            ),
        );
    }
    html(
        404,
        join_page(
            "This invite link no longer works",
            "It has expired, was used up or was revoked. Ask the project’s owner for a new one.",
            None,
        ),
    )
}

// --- Sign-in, devices ---

pub async fn challenge(State(host): State<Shared>, mut call: Call) -> Answer {
    open(&host, &mut call)?;
    let (nonce, expires_at) = host.auth.challenge();
    ok(json!({ "nonce": nonce, "expiresAt": expires_at }))
}

pub async fn sign_in(State(host): State<Shared>, mut call: Call) -> Answer {
    open(&host, &mut call)?;
    let b = call
        .json(
            &[("publicKey", KEY), ("nonce", KEY), ("signature", text(1, 128))],
            &["publicKey", "nonce", "signature"],
        )
        .await?;
    let signed = host
        .auth
        .sign_in(str_of(&b, "publicKey"), str_of(&b, "nonce"), str_of(&b, "signature"), &call.caller)?;
    ok(to_json(signed))
}

pub async fn session(State(host): State<Shared>, mut call: Call) -> Answer {
    open(&host, &mut call)?;
    let u = call.user()?;
    let mut out = json!({ "user": { "id": u.id, "name": u.name } });
    if let Some(d) = &u.device {
        out["deviceId"] = json!(d);
    }
    ok(out)
}

pub async fn sign_out(State(host): State<Shared>, mut call: Call) -> Answer {
    open(&host, &mut call)?;
    let u = call.user()?.clone();
    host.auth.sign_out(&u)?;
    ok(json!({ "ok": true }))
}

pub async fn devices(State(host): State<Shared>, mut call: Call) -> Answer {
    open(&host, &mut call)?;
    let u = call.user()?.clone();
    ok(json!({ "devices": host.auth.devices(&u.id)? }))
}

/// A session from before device keys registers its computer's key here.
pub async fn add_device(State(host): State<Shared>, mut call: Call) -> Answer {
    open(&host, &mut call)?;
    let u = call.user()?.clone();
    let b = call.json(&[("publicKey", KEY), ("deviceName", DEVICE_NAME)], &["publicKey"]).await?;
    let device_id = host.auth.register_device(&u, str_of(&b, "publicKey"), str_of(&b, "deviceName"))?;
    created(json!({ "deviceId": device_id }))
}

pub async fn device_invite(State(host): State<Shared>, mut call: Call) -> Answer {
    open(&host, &mut call)?;
    let u = call.user()?.clone();
    created(to_json(host.auth.invite_from_session(&u).await?))
}

pub async fn revoke_device(State(host): State<Shared>, Path(id): Path<String>, mut call: Call) -> Answer {
    open(&host, &mut call)?;
    let u = call.user()?.clone();
    if !host.auth.revoke_device(&u.id, &id)? {
        return Err(AccessError::status("No such device", 404));
    }
    ok(json!({ "ok": true }))
}

// --- Joining ---

/// What a link would join, before anything happens: uses nothing.
pub async fn join_check(State(host): State<Shared>, mut call: Call) -> Answer {
    open(&host, &mut call)?;
    let b = call.json(&[("token", TOKEN)], &["token"]).await?;
    let token = str_of(&b, "token").unwrap_or("");
    if let Some(found) = host.invites.find(token)? {
        return ok(match found.project {
            Some(project) => json!({ "kind": "project", "team": found.team, "project": project, "role": found.invite.role }),
            None => json!({ "kind": "team", "team": found.team }),
        });
    }
    if let Some(personal) = super::requests::find(&host.db, token)? {
        let mut preview = personal.preview();
        preview["enroll"] = json!(host.auth.passwords.enabled());
        return ok(preview);
    }
    if let Some(r) = super::password::reset(&host, token)? {
        return ok(json!({"kind":"device","account":r.user,"enroll":true,"reset":true}));
    }
    if let Some(device) = host.auth.find_device_invite(token)? {
        return ok(json!({ "kind": "device", "account": device.user }));
    }
    Err(AccessError::status(GONE_LINK, 404))
}

/// Joins with a link and its password. A project or team invite: signed in, it joins this account; else a new account named `name`
/// with this computer's key. A device link: this computer's key joins the link's account.
pub async fn join(State(host): State<Shared>, mut call: Call) -> Answer {
    open(&host, &mut call)?;
    let b = call
        .json(
            &[
                ("token", TOKEN),
                ("password", CODE),
                ("registration", text(1, 1024)),
                ("name", NAME),
                ("publicKey", KEY),
                ("deviceName", DEVICE_NAME),
            ],
            &["token", "password"],
        )
        .await?;
    let token = str_of(&b, "token").unwrap_or("");
    let Some(found) = host.invites.find(token)? else {
        if let Some(personal) = super::requests::find(&host.db, token)? {
            if call.user.is_some() {
                return Err(AccessError::status("This invitation is for a new computer without an account here.", 409));
            }
            return ok(super::requests::redeem(&host, personal, &b, &call.caller).await?);
        }
        if let Some(r) = super::password::reset(&host, token)? {
            return ok(to_json(super::password::redeem(&host, r, &b, &call.caller).await?));
        }
        if host.auth.find_device_invite(token)?.is_none() {
            return Err(AccessError::status(GONE_LINK, 404));
        }
        let signed = host
            .auth
            .use_device_invite(token, str_of(&b, "password"), str_of(&b, "publicKey"), str_of(&b, "deviceName"), &call.caller)
            .await?;
        return ok(to_json(signed));
    };
    host.auth
        .check_code(
            found.password_hash.clone(),
            str_of(&b, "password"),
            &format!("invite:{}", found.invite.id),
            &call.caller,
        )
        .await?;
    if let Some(me) = call.user.clone() {
        let mut out = to_json(host.invites.use_invite(token, &me.id)?);
        out["user"] = json!({ "id": me.id, "name": me.name });
        return ok(out);
    }
    if str_of(&b, "name").is_none() || str_of(&b, "publicKey").is_none() {
        return Err(AccessError::new("Give your name and this computer’s key"));
    }
    let made = host
        .auth
        .create_with_device(str_of(&b, "name"), str_of(&b, "publicKey"), str_of(&b, "deviceName"))?;
    match host.invites.use_invite(token, &made.user.id) {
        Ok(joined) => {
            let mut out = to_json(joined);
            let made = to_json(made);
            for (k, v) in made.as_object().expect("object") {
                out[k] = v.clone();
            }
            ok(out)
        }
        Err(e) => {
            host.auth.remove_user(&made.user.id)?;
            Err(e)
        }
    }
}

// --- Projects ---

pub async fn my_projects(State(host): State<Shared>, mut call: Call) -> Answer {
    let me = signed(&host, &mut call)?;
    ok(json!({ "projects": host.access.projects_of(&me.id)? }))
}

/// In the team named, or the caller's only team.
pub async fn create_project(State(host): State<Shared>, mut call: Call) -> Answer {
    let me = signed(&host, &mut call)?;
    let b = call.json(&[("id", id_field()), ("name", NAME), ("team", id_field())], &["name"]).await?;
    let mine = host.access.teams_of(&me.id)?;
    let named = str_of(&b, "team");
    let team = match named {
        Some(t) => mine.iter().find(|m| m.id == t),
        None if mine.len() == 1 => mine.first(),
        None => None,
    };
    if named.is_some() && team.is_none() {
        return Err(AccessError::status("No such team", 404));
    }
    let Some(team) = team else {
        return Err(if mine.is_empty() {
            AccessError::status("You are in no team on this host yet", 403)
        } else {
            AccessError::new("Choose the team the project goes in")
        });
    };
    let project = host
        .access
        .create_project(str_of(&b, "id"), str_of(&b, "name").unwrap_or(""), &me.id, &team.id)?;
    created(json!({ "project": { "id": project.id, "name": project.name, "team": project.team }, "role": "owner" }))
}

pub async fn rename_project(State(host): State<Shared>, Path(id): Path<String>, mut call: Call) -> Answer {
    let me = signed(&host, &mut call)?;
    check_ids(&[("id", &id)])?;
    let b = call.json(&[("name", NAME)], &["name"]).await?;
    role_in(&host, &me, &id, "owner")?;
    let project = host.access.rename(&id, str_of(&b, "name").unwrap_or(""))?;
    ok(json!({ "project": { "id": project.id, "name": project.name } }))
}

pub async fn delete_project(State(host): State<Shared>, Path(id): Path<String>, mut call: Call) -> Answer {
    let me = signed(&host, &mut call)?;
    check_ids(&[("id", &id)])?;
    role_in(&host, &me, &id, "owner")?;
    host.access.delete_project(&id)?;
    ok(json!({ "ok": true }))
}

// --- Teams: members see their team; its admins manage its people and invites ---

fn team_in(host: &Shared, user: &str, team_id: &str, admin: bool) -> Result<(), AccessError> {
    let role = host.access.team_role(team_id, user)?.ok_or_else(|| AccessError::status("No such team", 404))?;
    if admin && role != "admin" {
        return Err(AccessError::status("Only the team’s admins can do that", 403));
    }
    Ok(())
}

pub async fn my_teams(State(host): State<Shared>, mut call: Call) -> Answer {
    let me = signed(&host, &mut call)?;
    let teams: Vec<Value> = host
        .access
        .teams_of(&me.id)?
        .into_iter()
        .map(|t| json!({ "id": t.id, "name": t.name, "role": t.role }))
        .collect();
    ok(crate::brand::with_logos(&host, json!({ "teams": teams }))?)
}

pub async fn team_members(State(host): State<Shared>, Path(id): Path<String>, mut call: Call) -> Answer {
    let me = signed(&host, &mut call)?;
    check_ids(&[("id", &id)])?;
    team_in(&host, &me.id, &id, false)?;
    ok(json!({ "members": host.access.team_members(&id)? }))
}

pub async fn team_projects(State(host): State<Shared>, Path(id): Path<String>, mut call: Call) -> Answer {
    let me = signed(&host, &mut call)?;
    check_ids(&[("id", &id)])?;
    team_in(&host, &me.id, &id, true)?;
    ok(json!({ "projects": host.access.team_projects(&id, false)? }))
}

pub async fn set_team_role(State(host): State<Shared>, Path((id, user_id)): Path<(String, String)>, mut call: Call) -> Answer {
    let me = signed(&host, &mut call)?;
    check_ids(&[("id", &id), ("userId", &user_id)])?;
    let b = call.json(&[("role", one_of(&TEAM_ROLES))], &["role"]).await?;
    team_in(&host, &me.id, &id, true)?;
    if host.access.team_role(&id, &user_id)?.is_none() {
        return Err(AccessError::status("Not in this team", 404));
    }
    host.access.set_team_role(&id, &user_id, str_of(&b, "role").unwrap_or(""))?;
    ok(json!({ "ok": true }))
}

/// A team admin removes anyone; a member may leave.
pub async fn remove_from_team(State(host): State<Shared>, Path((id, user_id)): Path<(String, String)>, mut call: Call) -> Answer {
    let me = signed(&host, &mut call)?;
    check_ids(&[("id", &id), ("userId", &user_id)])?;
    team_in(&host, &me.id, &id, user_id != me.id)?;
    if !host.access.remove_from_team(&id, &user_id)? {
        return Err(AccessError::status("Not in this team", 404));
    }
    ok(json!({ "ok": true }))
}

pub async fn team_invites(State(host): State<Shared>, Path(id): Path<String>, mut call: Call) -> Answer {
    let me = signed(&host, &mut call)?;
    check_ids(&[("id", &id)])?;
    team_in(&host, &me.id, &id, true)?;
    ok(json!({ "invites": host.invites.list_team(&id)? }))
}

pub async fn create_team_invite(State(host): State<Shared>, Path(id): Path<String>, mut call: Call) -> Answer {
    let me = signed(&host, &mut call)?;
    check_ids(&[("id", &id)])?;
    let b = call
        .json(&[("project", id_field()), ("role", one_of(&INVITE_ROLES)), ("days", DAYS), ("uses", USES)], &[])
        .await?;
    team_in(&host, &me.id, &id, true)?;
    let project = str_of(&b, "project");
    if let Some(p) = project
        && host.access.team_of(p)?.map(|t| t.id).as_deref() != Some(id.as_str())
    {
        return Err(AccessError::status("No such project in this team", 404));
    }
    let (invite, token, password) = host
        .invites
        .create(NewInvite {
            project_id: project,
            team_id: Some(&id),
            role: project.map(|_| str_of(&b, "role").unwrap_or("editor")),
            by: Some(&me.id),
            days: int_of(&b, "days"),
            uses: int_of(&b, "uses"),
        })
        .await?;
    created(json!({ "invite": invite, "token": token, "password": password, "url": format!("{}/join/{token}", base_of(&host, &call.headers)) }))
}

pub async fn revoke_team_invite(State(host): State<Shared>, Path((id, invite_id)): Path<(String, String)>, mut call: Call) -> Answer {
    let me = signed(&host, &mut call)?;
    check_ids(&[("id", &id), ("inviteId", &invite_id)])?;
    team_in(&host, &me.id, &id, true)?;
    if !host.invites.revoke_team(&id, &invite_id)? {
        return Err(AccessError::status("No such invite", 404));
    }
    ok(json!({ "ok": true }))
}

// --- Members ---

pub async fn members(State(host): State<Shared>, Path(id): Path<String>, mut call: Call) -> Answer {
    let me = signed(&host, &mut call)?;
    check_ids(&[("id", &id)])?;
    role_in(&host, &me, &id, "viewer")?;
    ok(json!({ "members": host.access.members(&id)? }))
}

pub async fn set_member_role(State(host): State<Shared>, Path((id, user_id)): Path<(String, String)>, mut call: Call) -> Answer {
    let me = signed(&host, &mut call)?;
    check_ids(&[("id", &id), ("userId", &user_id)])?;
    let b = call.json(&[("role", one_of(&MEMBER_ROLES))], &["role"]).await?;
    role_in(&host, &me, &id, "owner")?;
    if host.access.role_of(&id, &user_id)?.is_none() {
        return Err(AccessError::status("Not a member of this project", 404));
    }
    host.access.set_role(&id, &user_id, str_of(&b, "role").unwrap_or(""))?;
    let member = host.access.members(&id)?.into_iter().find(|m| m.id == user_id);
    ok(json!({ "member": member }))
}

/// An owner removes anyone; a member may leave.
pub async fn remove_member(State(host): State<Shared>, Path((id, user_id)): Path<(String, String)>, mut call: Call) -> Answer {
    let me = signed(&host, &mut call)?;
    check_ids(&[("id", &id), ("userId", &user_id)])?;
    role_in(&host, &me, &id, if user_id == me.id { "viewer" } else { "owner" })?;
    if !host.access.remove_member(&id, &user_id)? {
        return Err(AccessError::status("Not a member of this project", 404));
    }
    ok(json!({ "ok": true }))
}

// --- Invites ---

pub async fn invites(State(host): State<Shared>, Path(id): Path<String>, mut call: Call) -> Answer {
    let me = signed(&host, &mut call)?;
    check_ids(&[("id", &id)])?;
    role_in(&host, &me, &id, "owner")?;
    ok(json!({ "invites": host.invites.list(&id)? }))
}

pub async fn create_invite(State(host): State<Shared>, Path(id): Path<String>, mut call: Call) -> Answer {
    let me = signed(&host, &mut call)?;
    check_ids(&[("id", &id)])?;
    let b = call.json(&[("role", one_of(&INVITE_ROLES)), ("days", DAYS), ("uses", USES)], &["role"]).await?;
    role_in(&host, &me, &id, "owner")?;
    let (invite, token, password) = host
        .invites
        .create(NewInvite {
            project_id: Some(&id),
            team_id: None,
            role: str_of(&b, "role"),
            by: Some(&me.id),
            days: int_of(&b, "days"),
            uses: int_of(&b, "uses"),
        })
        .await?;
    created(json!({ "invite": invite, "token": token, "password": password, "url": format!("{}/join/{token}", base_of(&host, &call.headers)) }))
}

pub async fn revoke_invite(State(host): State<Shared>, Path((id, invite_id)): Path<(String, String)>, mut call: Call) -> Answer {
    let me = signed(&host, &mut call)?;
    check_ids(&[("id", &id), ("inviteId", &invite_id)])?;
    role_in(&host, &me, &id, "owner")?;
    if !host.invites.revoke(&id, &invite_id)? {
        return Err(AccessError::status("No such invite", 404));
    }
    ok(json!({ "ok": true }))
}

/// Fastify's answer for a route it doesn't have.
pub async fn not_found(method: axum::http::Method, uri: axum::http::Uri) -> Response {
    json_response(
        404,
        json!({ "message": format!("Route {method}:{} not found", uri.path_and_query().map(|p| p.as_str()).unwrap_or("/")), "error": "Not Found", "statusCode": 404 }),
    )
}
