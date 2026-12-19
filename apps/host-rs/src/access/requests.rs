//! Moderated workspace requests and person-specific invitations.
use super::auth::{GONE_LINK, HostAuth, IdName, RECOVERY_HOURS};
use super::codes::{hash_code, new_code, new_token, token_hash};
use super::http::{Answer, Shared, check_object, json_response, str_of, text};
use super::store::TeamRef;
use super::{AccessError, Result};
use crate::Host;
use crate::base::db::Db;
use crate::base::origin::caller_of;
use crate::base::{iso, js_len, js_trim, limits, new_id, now_iso, now_ms};
use axum::extract::{ConnectInfo, FromRequest, Request, State};
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Map, Value, json};
use std::net::{IpAddr, SocketAddr};

const NAME: usize = 100;
const MESSAGE: usize = 500;
const QUEUE_LIMIT: i64 = 500;

fn recipient(name: &str, email: &str) -> Result<(String, String)> {
    let name = js_trim(name);
    if name.is_empty() || js_len(name) > NAME || name.chars().any(char::is_control) {
        return Err(AccessError::new("Enter a name of up to 100 characters."));
    }
    let email = js_trim(email);
    let valid = email.len() <= limits::EMAIL
        && email.split_once('@').is_some_and(|(local, domain)| {
            (1..=64).contains(&local.len())
                && !local.starts_with('.')
                && !local.ends_with('.')
                && !local.contains("..")
                && local.bytes().all(|b| b.is_ascii_alphanumeric() || b".!#$%&'*+-/=?^_`{|}~".contains(&b))
                && domain.contains('.')
                && domain.split('.').all(|label| {
                    (1..=63).contains(&label.len())
                        && !label.starts_with('-')
                        && !label.ends_with('-')
                        && label.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
                })
        });
    if !valid {
        return Err(AccessError::new("Enter a valid email address."));
    }
    Ok((name.into(), email.into()))
}

fn queue(h: &Host, caller: &str, body: Value) -> Result<()> {
    check_object(
        &body,
        "body",
        &[("name", text(1, NAME)), ("email", text(1, limits::EMAIL)), ("message", text(0, MESSAGE))],
        &["name", "email"],
    )?;
    let (name, email) = recipient(body["name"].as_str().unwrap_or_default(), body["email"].as_str().unwrap_or_default())?;
    let message = js_trim(body["message"].as_str().unwrap_or_default());
    if js_len(message) > MESSAGE || message.chars().any(|c| c.is_control() && !matches!(c, '\t' | '\n' | '\r')) {
        return Err(AccessError::new("Use a short plain text message."));
    }
    let key = format!("request:{caller}");
    let busy = || AccessError::status("Too many access requests. Please try again later.", 429);
    {
        let mut guard = h.auth.guard.lock().unwrap_or_else(|e| e.into_inner());
        let now = now_ms();
        if guard.locked(&key, now) != 0 {
            return Err(busy());
        }
        guard.failed(&key, now);
    }
    let c = h.db.lock();
    if c.query_row("SELECT COUNT(*) FROM access_request", [], |r| r.get::<_, i64>(0))? >= QUEUE_LIMIT {
        return Err(busy());
    }
    // Existing contacts and pending requests get the same reply. A repeat cannot edit someone's request.
    c.execute(
        r#"INSERT INTO access_request (id, name, email, message, created_at)
                 SELECT ?1, ?2, ?3, ?4, ?5 WHERE NOT EXISTS (SELECT 1 FROM "user" WHERE contact_email=?3)
                 AND NOT EXISTS (SELECT 1 FROM personal_invite WHERE email=?3 AND expires_at>?5)
                 ON CONFLICT(email) DO NOTHING"#,
        params![new_id(), name, email, message, now_iso()],
    )?;
    Ok(())
}

pub async fn submit(State(h): State<Shared>, req: Request) -> Answer {
    let peer = req
        .extensions()
        .get::<ConnectInfo<SocketAddr>>()
        .map(|c| c.0.ip())
        .unwrap_or(IpAddr::from([127, 0, 0, 1]));
    let caller = caller_of(peer, req.headers()).parse::<IpAddr>().unwrap_or(peer);
    let axum::Json(body) = axum::Json::<Value>::from_request(req, &())
        .await
        .map_err(|e| AccessError::status("Send a valid access request.", e.status().as_u16()))?;
    queue(&h, &caller.to_string(), body)?;
    Ok(json_response(202, json!({"ok":true})))
}

fn list(db: &Db) -> Result<Value> {
    let c = db.lock();
    let mut q = c.prepare("SELECT id,name,email,message,created_at FROM access_request ORDER BY created_at,id")?;
    let requests = q
        .query_map([], |r| {
            Ok(json!({
                "id":r.get::<_,String>(0)?, "name":r.get::<_,String>(1)?, "email":r.get::<_,String>(2)?,
                "message":r.get::<_,String>(3)?, "createdAt":r.get::<_,String>(4)?
            }))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let mut q = c.prepare(
        "SELECT i.id,i.name,i.email,t.name,p.name,i.role,i.expires_at FROM personal_invite i
       JOIN team t ON t.id=i.team_id LEFT JOIN project p ON p.id=i.project_id
       WHERE i.expires_at>? ORDER BY i.expires_at,i.id",
    )?;
    let invitations = q
        .query_map([now_iso()], |r| {
            Ok(json!({
                "id":r.get::<_,String>(0)?, "name":r.get::<_,String>(1)?, "email":r.get::<_,String>(2)?,
                "team":r.get::<_,String>(3)?, "project":r.get::<_,Option<String>>(4)?, "role":r.get::<_,Option<String>>(5)?,
                "expiresAt":r.get::<_,String>(6)?
            }))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(json!({"requests":requests,"invitations":invitations}))
}

type Args = Map<String, Value>;

fn missing() -> AccessError {
    AccessError::status("That request or invitation is no longer pending.", 404)
}

struct Grant {
    name: String,
    email: String,
    team: String,
    project: Option<String>,
    role: Option<String>,
}

fn grant(c: &Connection, op: &str, args: &Args, id: &str) -> Result<Grant> {
    if op == "requests.resend" {
        return c
            .query_row(
                "DELETE FROM personal_invite WHERE id=? RETURNING name,email,team_id,project_id,role",
                [id],
                |r| {
                    Ok(Grant {
                        name: r.get(0)?,
                        email: r.get(1)?,
                        team: r.get(2)?,
                        project: r.get(3)?,
                        role: r.get(4)?,
                    })
                },
            )
            .optional()?
            .ok_or_else(missing);
    }
    let (name, email) = if op == "requests.approve" {
        c.query_row("DELETE FROM access_request WHERE id=? RETURNING name,email", [id], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .optional()?
        .ok_or_else(missing)?
    } else {
        recipient(str_of(args, "name").unwrap_or_default(), str_of(args, "email").unwrap_or_default())?
    };
    let team = str_of(args, "team").unwrap_or_default().into();
    let project = str_of(args, "project").filter(|p| !p.is_empty());
    let role = str_of(args, "role");
    if !matches!((project, role), (Some(_), Some("editor" | "viewer")) | (None, None)) {
        return Err(AccessError::new("Choose viewer or editor when inviting someone to a project."));
    }
    Ok(Grant {
        name,
        email,
        team,
        project: project.map(String::from),
        role: role.map(String::from),
    })
}

pub(crate) async fn admin(host: &Host, base: &str, op: &str, args: &Args) -> Result<Value> {
    let db = &host.db;
    let id = str_of(args, "id").unwrap_or_default();
    match op {
        "requests.list" => return list(db),
        "requests.revoke" | "requests.decline" => {
            let sql = if op == "requests.revoke" {
                "DELETE FROM personal_invite WHERE id=?"
            } else {
                "DELETE FROM access_request WHERE id=?"
            };
            if db.lock().execute(sql, [id])? == 0 {
                return Err(missing());
            }
            return Ok(json!({"ok":true}));
        }
        "requests.approve" | "requests.invite" | "requests.resend" => {}
        _ => return Err(AccessError::new("Unknown access request operation")),
    }
    let token = new_token();
    let password = new_code();
    let hash = hash_code(password.clone()).await;
    let (id, g, expires_at) = db.tx(|c| {
        let now = now_ms();
        c.execute("DELETE FROM personal_invite WHERE expires_at<=?", [iso(now)])?;
        let g = grant(c, op, args, id)?;
        if !c.query_row("SELECT EXISTS(SELECT 1 FROM team WHERE id=?)", [&g.team], |r| r.get::<_, bool>(0))? {
            return Err(AccessError::new("Choose a workspace."));
        }
        if let Some(p) = &g.project
            && !c.query_row(
                "SELECT EXISTS(SELECT 1 FROM project WHERE id=? AND team_id=? AND deleted_at IS NULL)",
                params![p, g.team],
                |r| r.get::<_, bool>(0),
            )?
        {
            return Err(AccessError::new("Choose a live project in this workspace."));
        }
        if c.query_row(r#"SELECT EXISTS(SELECT 1 FROM "user" WHERE contact_email=?)"#, [&g.email], |r| {
            r.get::<_, bool>(0)
        })? {
            return Err(AccessError::status(
                "This email belongs to an account. Add the existing person to the workspace instead.",
                409,
            ));
        }
        let id = new_id();
        let expires_at = iso(now + RECOVERY_HOURS * 3_600_000);
        if c.execute(
            "INSERT INTO personal_invite (id,name,email,team_id,project_id,role,token_hash,password_hash,expires_at)
              VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(email) DO NOTHING",
            params![id, g.name, g.email, g.team, g.project, g.role, token_hash(&token), hash, expires_at],
        )? == 0
        {
            return Err(AccessError::status("This person has a pending invitation. Resend it or revoke it first.", 409));
        }
        c.execute("DELETE FROM access_request WHERE email=?", [&g.email])?;
        Ok((id, g, expires_at))
    })?;
    let link = format!("{base}/join/{token}");
    let email_link = args.get("emailLink") == Some(&Value::Bool(true));
    let delivery = crate::mail::deliver(host.mail.get(), email_link, &g.email, &link).await;
    Ok(json!({"id":id,"name":g.name,"email":g.email,"link":link,"password":password,"expiresAt":expires_at,"delivery":delivery}))
}

pub(super) struct Personal {
    pub account: IdName,
    pub team: TeamRef,
    pub project: Option<TeamRef>,
    pub role: Option<String>,
    pub(super) hash: String,
}

impl Personal {
    pub fn preview(&self) -> Value {
        json!({"kind":"device","personal":true,"account":self.account,"team":self.team,"project":self.project,"role":self.role})
    }
}

pub(super) fn find(db: &Db, token: &str) -> Result<Option<Personal>> {
    Ok(db
        .lock()
        .query_row(
            "SELECT i.id,i.name,t.id,t.name,p.id,p.name,i.role,i.password_hash FROM personal_invite i
         JOIN team t ON t.id=i.team_id LEFT JOIN project p ON p.id=i.project_id
         WHERE i.token_hash=? AND i.expires_at>? AND (i.project_id IS NULL OR (p.deleted_at IS NULL AND p.team_id=t.id))",
            params![token_hash(token), now_iso()],
            |r| {
                let project = match r.get::<_, Option<String>>(4)? {
                    Some(id) => Some(TeamRef { id, name: r.get(5)? }),
                    None => None,
                };
                Ok(Personal {
                    account: IdName {
                        id: r.get(0)?,
                        name: r.get(1)?,
                    },
                    team: TeamRef {
                        id: r.get(2)?,
                        name: r.get(3)?,
                    },
                    project,
                    role: r.get(6)?,
                    hash: r.get(7)?,
                })
            },
        )
        .optional()?)
}

pub(super) async fn redeem(h: &Host, p: Personal, body: &Args, caller: &str) -> Result<Value> {
    h.auth
        .check_code(Some(p.hash), str_of(body, "password"), &format!("invite:{}", p.account.id), caller)
        .await?;
    let signed = h.db.tx(|c| -> Result<_> {
        // Recheck the grant after password verification. Expiry, deletion, resend, or a concurrent use wins.
        let now = now_iso();
        let email: String = c
            .query_row(
                "DELETE FROM personal_invite WHERE id=? AND token_hash=? AND expires_at>?
              AND (project_id IS NULL OR EXISTS (SELECT 1 FROM project p WHERE p.id=personal_invite.project_id
              AND p.team_id=personal_invite.team_id AND p.deleted_at IS NULL)) RETURNING email",
                params![p.account.id, token_hash(str_of(body, "token").unwrap_or_default()), now],
                |r| r.get(0),
            )
            .optional()?
            .ok_or_else(|| AccessError::status(GONE_LINK, 404))?;
        let signed = HostAuth::register_in(c, p.account, Some(&email), str_of(body, "publicKey"), str_of(body, "deviceName"))?;
        if h.auth.passwords.enabled() {
            super::password::store(c, &signed.user.id, body)?;
        }
        c.execute(
            "INSERT INTO team_member(team_id,user_id,role,added_at) VALUES (?,?,'member',?)",
            params![p.team.id, signed.user.id, now],
        )?;
        if let Some(project) = &p.project {
            c.execute(
                "INSERT INTO member(project_id,user_id,role,added_at) VALUES (?,?,?,?)",
                params![project.id, signed.user.id, p.role, now],
            )?;
        }
        Ok(signed)
    })?;
    if let Some(project) = &p.project {
        h.access.changed(&project.id, &signed.user.id, p.role.as_deref());
    }
    let mut out = json!(signed);
    out["team"] = json!(p.team);
    if p.project.is_some() {
        out["project"] = json!(p.project);
        out["role"] = json!(p.role);
    }
    out["joined"] = json!(true);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::{Args, Shared, admin, find, list, queue, redeem};
    use crate::base::b64url;
    use crate::{HostOptions, admin::AdminService, create_host};
    use ed25519_dalek::SigningKey;
    use serde_json::{Value, json};

    async fn setup() -> (tempfile::TempDir, Shared) {
        let dir = tempfile::tempdir().unwrap();
        let host = create_host(HostOptions {
            data: dir.path().to_path_buf(),
            url: Some("https://lanka.example".into()),
            debounce_ms: 20,
            max_file_mb: None,
            admin_socket: false,
            backups: None,
        })
        .await
        .unwrap();
        host.access.create_team("Team", Some("tea")).unwrap();
        (dir, host)
    }

    fn args(v: Value) -> Args {
        v.as_object().unwrap().clone()
    }

    fn token(issued: &Value) -> &str {
        issued["link"].as_str().unwrap().split_once("/join/").unwrap().1
    }

    fn credentials(issued: &Value) -> Args {
        let public = b64url(SigningKey::from_bytes(&[7; 32]).verifying_key().as_bytes());
        args(json!({"token":token(issued),"password":issued["password"],"publicKey":public,"name":"Imposter"}))
    }

    #[tokio::test]
    async fn personal_invitation_lifecycle() {
        let (_dir, host) = setup().await;
        let service = AdminService::new(host.clone(), true);
        assert_eq!(
            service.call("mail.status", Args::new()).await.unwrap(),
            json!({"configured":false,"passwords":false})
        );
        let direct = args(json!({"name":"Elli","email":"elli@example.org","team":"tea"}));
        let issued = service.call("requests.invite", direct.clone()).await.unwrap();
        assert_eq!(issued["delivery"], "manual");
        assert!(issued["link"].as_str().unwrap().starts_with("https://lanka.example/join/"));
        assert_eq!(service.call("requests.invite", direct).await.unwrap_err().status, 409);
        let list = service.call("requests.list", Default::default()).await.unwrap();
        assert_eq!(list["invitations"][0]["id"], issued["id"]);
        assert_eq!(list["invitations"][0]["team"], "Team");
        assert!(list["invitations"][0].get("password").is_none());
        let pending = find(&host.db, token(&issued)).unwrap().unwrap();
        let fresh = service
            .call("requests.resend", args(json!({"id":issued["id"], "emailLink":true})))
            .await
            .unwrap();
        assert_eq!(fresh["delivery"], "failed");
        assert_ne!(issued["link"], fresh["link"]);
        assert!(find(&host.db, token(&issued)).unwrap().is_none());
        assert_eq!(redeem(&host, pending, &credentials(&issued), "test").await.unwrap_err().status, 404);
        let replacement = find(&host.db, token(&fresh)).unwrap().unwrap();
        service.call("requests.revoke", args(json!({"id":fresh["id"]}))).await.unwrap();
        assert!(find(&host.db, token(&fresh)).unwrap().is_none());
        assert_eq!(redeem(&host, replacement, &credentials(&fresh), "test").await.unwrap_err().status, 404);
        assert!(host.auth.list_users().unwrap().is_empty());
        host.close().await;
    }

    #[tokio::test]
    async fn email_only_the_link_to_the_approved_recipient_when_requested() {
        let (_dir, host) = setup().await;
        let stub = lettre::transport::stub::AsyncStubTransport::new_ok();
        assert!(host.mail.set(crate::mail::Mailer::stub(stub.clone())).is_ok());
        let service = AdminService::new(host.clone(), true);
        assert_eq!(service.call("mail.status", Args::new()).await.unwrap()["configured"], true);
        queue(
            &host,
            "one",
            json!({"name":"Elli","email":"elli@example.org","message":"please grant me access"}),
        )
        .unwrap();
        let id = list(&host.db).unwrap()["requests"][0]["id"].clone();
        let approve = args(json!({"id":id,"team":"tea","email":"other@example.org","emailLink":true}));
        let issued = service.call("requests.approve", approve.clone()).await.unwrap();
        assert_eq!(service.call("requests.approve", approve).await.unwrap_err().status, 404);
        let resend = args(json!({"id":issued["id"],"email":"other@example.org","emailLink":true}));
        let fresh = service.call("requests.resend", resend).await.unwrap();
        assert_ne!(issued["link"], fresh["link"]);
        let manual = args(json!({"id":fresh["id"],"emailLink":"true"}));
        assert_eq!(service.call("requests.resend", manual).await.unwrap()["delivery"], "manual");
        let messages = stub.messages().await;
        assert_eq!(messages.len(), 2);
        for ((envelope, message), invite) in messages.iter().zip([issued, fresh]) {
            assert_eq!(invite["delivery"], "sent");
            assert_eq!(envelope.to().len(), 1);
            assert_eq!(envelope.to()[0].to_string(), "elli@example.org");
            assert!(message.contains(invite["link"].as_str().unwrap()));
            assert!(!message.contains(invite["password"].as_str().unwrap()));
            assert!(!message.contains("other@example.org"));
            assert!(!message.contains("please grant me access"));
        }
        host.close().await;
    }

    #[tokio::test]
    async fn mail_failure_keeps_the_same_invitation_available_for_manual_delivery() {
        let (_dir, host) = setup().await;
        let stub = lettre::transport::stub::AsyncStubTransport::new_error();
        assert!(host.mail.set(crate::mail::Mailer::stub(stub.clone())).is_ok());
        let service = AdminService::new(host.clone(), true);
        let direct = args(json!({"name":"Elli","email":"elli@example.org","team":"tea","emailLink":true}));
        let issued = service.call("requests.invite", direct).await.unwrap();
        assert_eq!(issued["delivery"], "failed");
        assert_eq!(stub.messages().await.len(), 1);
        assert!(issued["password"].is_string());
        assert!(find(&host.db, token(&issued)).unwrap().is_some());
        host.close().await;
    }

    #[tokio::test]
    async fn an_approved_request_only_grants_the_named_person_and_project_once() {
        let (_dir, h) = setup().await;
        h.auth.create_account("Ann", "admin", Some("ann")).unwrap();
        h.access.set_team_role("tea", "ann", "admin").unwrap();
        h.access.create_team("Other", Some("other")).unwrap();
        h.access.create_project(Some("p1"), "Wood", "ann", "tea").unwrap();
        let submit = json!({"name":"Elli","email":"elli@example.org","message":"Hello"});
        queue(&h, "one", submit.clone()).unwrap();
        queue(&h, "two", json!({"name":"Other","email":"ELLI@example.org"})).unwrap();
        let inbox = list(&h.db).unwrap();
        assert_eq!(inbox["requests"].as_array().unwrap().len(), 1);
        let mut grant = args(json!({"id":inbox["requests"][0]["id"],"team":"other","project":"p1","role":"viewer","email":"other@example.org"}));
        let host = &h;
        let approve = |g: Args| async move { admin(host, "https://host.example", "requests.approve", &g).await };
        assert_eq!(approve(grant.clone()).await.unwrap_err().status, 400);
        grant.insert("team".into(), json!("tea"));
        grant.insert("role".into(), json!("owner"));
        assert_eq!(approve(grant.clone()).await.unwrap_err().status, 400);
        grant.insert("role".into(), json!("viewer"));
        let issued = approve(grant.clone()).await.unwrap();
        assert_eq!(approve(grant).await.unwrap_err().status, 404);
        assert_eq!(issued["name"], "Elli");
        assert_eq!(issued["email"], "elli@example.org");
        let preview = || find(&h.db, token(&issued)).unwrap().unwrap();
        let info = preview().preview();
        assert_eq!(info["personal"], true);
        assert_eq!(info["project"]["id"], "p1");
        assert!(!info.to_string().contains("@"));
        let body = credentials(&issued);
        let mut bad = body.clone();
        bad.insert("password".into(), json!("bogus"));
        assert_eq!(redeem(&h, preview(), &bad, "one").await.unwrap_err().status, 422);
        bad = body.clone();
        bad.remove("publicKey");
        assert_eq!(redeem(&h, preview(), &bad, "one").await.unwrap_err().status, 400);
        assert_eq!(h.auth.list_users().unwrap().len(), 1);
        let stale = preview();
        h.access.delete_project("p1").unwrap();
        assert!(find(&h.db, token(&issued)).unwrap().is_none());
        assert_eq!(redeem(&h, stale, &body, "one").await.unwrap_err().status, 404);
        h.access.restore_project("p1").unwrap();
        let race = preview();
        let signed = redeem(&h, preview(), &body, "one").await.unwrap();
        assert_eq!(redeem(&h, race, &body, "two").await.unwrap_err().status, 404);
        assert_eq!(signed["user"]["name"], "Elli");
        assert_eq!(signed["role"], "viewer");
        assert_eq!(signed["project"]["name"], "Wood");
        assert_eq!(signed["team"]["id"], "tea");
        assert!(!signed.to_string().contains("@"));
        let user = h.auth.user_from_token(signed["token"].as_str().unwrap()).unwrap().unwrap();
        assert_eq!(user.role, "user");
        assert_eq!(h.access.team_role("tea", &user.id).unwrap().as_deref(), Some("member"));
        assert_eq!(h.access.role_of("p1", &user.id).unwrap().as_deref(), Some("viewer"));
        assert_eq!(h.auth.account(&user.id).unwrap().unwrap().contact_email.as_deref(), Some("elli@example.org"));
        let direct = args(json!({"name":"Someone","email":"ELLI@example.org","team":"other"}));
        assert_eq!(admin(&h, "", "requests.invite", &direct).await.unwrap_err().status, 409);
        queue(&h, "one", submit).unwrap();
        assert_eq!(list(&h.db).unwrap(), json!({"requests":[],"invitations":[]}));
        h.close().await;
    }

    #[tokio::test]
    async fn an_expired_invitation_releases_the_address_without_granting_a_project() {
        let (_dir, h) = setup().await;
        h.auth.create_account("Ann", "admin", Some("ann")).unwrap();
        h.access.set_team_role("tea", "ann", "admin").unwrap();
        h.access.create_project(Some("p1"), "Wood", "ann", "tea").unwrap();
        let direct = args(json!({"name":"Elli","email":"elli@example.org","team":"tea"}));
        let old = admin(&h, "", "requests.invite", &direct).await.unwrap();
        let stale = find(&h.db, token(&old)).unwrap().unwrap();
        h.db.lock()
            .execute("UPDATE personal_invite SET expires_at = '2000-01-01T00:00:00.000Z'", [])
            .unwrap();
        assert_eq!(list(&h.db).unwrap()["invitations"], json!([]));
        assert!(find(&h.db, token(&old)).unwrap().is_none());
        assert_eq!(redeem(&h, stale, &credentials(&old), "one").await.unwrap_err().status, 404);
        let fresh = admin(&h, "", "requests.invite", &direct).await.unwrap();
        let pending = find(&h.db, token(&fresh)).unwrap().unwrap();
        let joined = redeem(&h, pending, &credentials(&fresh), "one").await.unwrap();
        let id = joined["user"]["id"].as_str().unwrap();
        assert_eq!(joined["team"]["id"], "tea");
        assert!(joined.get("project").is_none());
        assert_eq!(h.access.team_role("tea", id).unwrap().as_deref(), Some("member"));
        assert!(h.access.projects_of(id).unwrap().is_empty());
        h.close().await;
    }

    #[tokio::test]
    async fn public_submissions_are_bounded_and_can_be_declined() {
        let (_dir, h) = setup().await;
        let body = json!({"name":"Bea","email":"bea+inbox@example.org"});
        for bad in [
            json!({"name":" ","email":"a@example.org"}),
            json!({"name":"Bea","email":"a@example.org","admin":true}),
            json!({"name":"Bea","email":"a@example.org","message":"x".repeat(501)}),
            json!({"name":"Bea","email":"a@b@c.org"}),
            json!({"name":"Bea","email":"a@example.org\nBcc:a@b.org"}),
        ] {
            assert_eq!(queue(&h, "a", bad).unwrap_err().status, 400);
        }
        for _ in 0..10 {
            queue(&h, "a", body.clone()).unwrap();
        }
        assert_eq!(queue(&h, "a", body.clone()).unwrap_err().status, 429);
        queue(&h, "b", body).unwrap();
        let id = list(&h.db).unwrap()["requests"][0]["id"].clone();
        admin(&h, "", "requests.decline", &args(json!({"id":id}))).await.unwrap();
        assert_eq!(list(&h.db).unwrap(), json!({"requests":[],"invitations":[]}));
        h.close().await;
    }
}
