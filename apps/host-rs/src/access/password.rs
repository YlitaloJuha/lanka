//! Optional OPAQUE enrollment and new-computer sign-in. Existing devices keep signing challenges.
use super::auth::{GONE_LINK, HostAuth, IdName, Signed};
use super::codes::{hash_code, new_code, new_token, public_key_of, token_hash};
use super::http::{Answer, Call, Shared, ok, str_of, text};
use super::{AccessError, Result};
use crate::Host;
use crate::base::{db::Db, iso, new_id, now_iso, now_ms};
use axum::extract::State;
use lanka_password as opaque;
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Map, Value, json};
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

type Args = Map<String, Value>;
struct Attempt {
    expires: i64,
    challenge: opaque::Challenge,
    user: String,
    revision: String,
    key: String,
    guard: [String; 2],
}

#[derive(Default)]
pub struct Passwords {
    setup: OnceLock<opaque::Setup>,
    attempts: Mutex<HashMap<String, Attempt>>,
}

impl Passwords {
    pub fn enabled(&self) -> bool {
        self.setup.get().is_some()
    }
    pub fn enable(&self, db: &Db) -> Result<()> {
        let c = db.lock();
        let data: Option<Vec<u8>> = c.query_row("SELECT setup FROM password_setup WHERE id=1", [], |row| row.get(0)).optional()?;
        let setup = if let Some(bytes) = data {
            opaque::Setup::deserialize(&bytes).map_err(|_| AccessError::new("Invalid saved password setup"))?
        } else {
            if c.query_row("SELECT EXISTS(SELECT 1 FROM password_record)", [], |r| r.get::<_, bool>(0))? {
                return Err(AccessError::new("Password setup missing"));
            }
            let setup = opaque::setup();
            c.execute("INSERT INTO password_setup VALUES (1,?)", [setup.serialize().as_slice()])?;
            setup
        };
        let _ = self.setup.set(setup);
        Ok(())
    }
    fn setup(&self) -> Result<&opaque::Setup> {
        self.setup
            .get()
            .ok_or_else(|| AccessError::status("Password sign-in is disabled on this server.", 403))
    }
}
fn invalid() -> AccessError {
    AccessError::status("Check the email and password or ask your administrator for a reset link.", 422)
}
fn gone() -> AccessError {
    AccessError::status(GONE_LINK, 404)
}
fn value<'a>(b: &'a Args, k: &str) -> &'a str {
    str_of(b, k).unwrap_or_default()
}

pub(super) fn store(c: &Connection, user: &str, b: &Args) -> Result<()> {
    let record = opaque::record(value(b, "registration")).ok_or_else(|| AccessError::new("Use an updated Lanka app to create your password."))?;
    c.execute(
        "INSERT OR REPLACE INTO password_record(user_id,record,revision) VALUES(?,?,?)",
        params![user, record, new_id()],
    )?;
    Ok(())
}

pub(crate) async fn issue(h: &Host, user: &str, base: &str) -> Result<Value> {
    h.auth.passwords.setup()?;
    let token = new_token();
    let code = new_code();
    let hash = hash_code(code.clone()).await;
    let expires = iso(now_ms() + 15 * 60_000);
    let changes = h.db.lock().execute(
        r#"INSERT OR REPLACE INTO password_reset(user_id,id,token_hash,password_hash,expires_at)
        SELECT id,?2,?3,?4,?5 FROM "user" WHERE id=?1 AND contact_email IS NOT NULL AND suspended=0"#,
        params![user, new_id(), token_hash(&token), hash, expires],
    )?;
    if changes == 0 {
        return Err(AccessError::new("Choose an active account with a contact email."));
    }
    Ok(json!({"link":format!("{base}/join/{token}"),"password":code,"expiresAt":expires}))
}

pub(super) struct Reset {
    pub user: IdName,
    id: String,
    hash: String,
}
pub(super) fn reset(h: &Host, token: &str) -> Result<Option<Reset>> {
    if !h.auth.passwords.enabled() {
        return Ok(None);
    }
    Ok(h.db
        .lock()
        .query_row(
            r#"SELECT u.id,u.name,r.id,r.password_hash FROM password_reset r JOIN "user" u ON u.id=r.user_id
        WHERE r.token_hash=? AND r.expires_at>? AND u.suspended=0"#,
            params![token_hash(token), now_iso()],
            |row| {
                Ok(Reset {
                    user: IdName {
                        id: row.get(0)?,
                        name: row.get(1)?,
                    },
                    id: row.get(2)?,
                    hash: row.get(3)?,
                })
            },
        )
        .optional()?)
}

pub async fn register(State(h): State<Shared>, mut call: Call) -> Answer {
    call.same_origin(h.url.as_deref())?;
    let setup = h.auth.passwords.setup()?;
    let b = call
        .json(
            &[("token", text(1, 200)), ("password", text(1, 64)), ("request", text(1, 1024))],
            &["token", "password", "request"],
        )
        .await?;
    let token = value(&b, "token");
    let (user, id, hash) = if let Some(p) = super::requests::find(&h.db, token)? {
        (p.account.id.clone(), p.account.id, p.hash)
    } else {
        let r = reset(&h, token)?.ok_or_else(gone)?;
        (r.user.id, r.id, r.hash)
    };
    h.auth
        .check_code(Some(hash), str_of(&b, "password"), &format!("invite:{id}"), &call.caller)
        .await?;
    let response = opaque::registration_reply(setup, value(&b, "request"), &user).ok_or_else(invalid)?;
    ok(json!({"response":response}))
}

fn attach(c: &Connection, user: IdName, key: &str, name: Option<&str>) -> Result<Signed> {
    let device_id = HostAuth::add_device_in(c, &user.id, Some(key), name)?;
    let token = HostAuth::start_session(c, &user.id, &device_id)?;
    Ok(Signed { user, device_id, token })
}

pub(super) async fn redeem(h: &Host, r: Reset, b: &Args, caller: &str) -> Result<Signed> {
    h.auth
        .check_code(Some(r.hash), str_of(b, "password"), &format!("invite:{}", r.id), caller)
        .await?;
    let signed = h.db.tx(|c| -> Result<_> {
        let id = &r.user.id;
        let taken = c.execute(
            r#"DELETE FROM password_reset WHERE id=? AND token_hash=? AND expires_at>?
            AND user_id IN (SELECT id FROM "user" WHERE suspended=0)"#,
            params![r.id, token_hash(value(b, "token")), now_iso()],
        )?;
        if taken != 1 {
            return Err(gone());
        }
        store(c, id, b)?;
        c.execute("DELETE FROM session WHERE user_id=?", [id])?;
        c.execute("DELETE FROM device_invite WHERE user_id=?", [id])?;
        c.execute("DELETE FROM device WHERE user_id=?", [id])?;
        attach(c, r.user, value(b, "publicKey"), str_of(b, "deviceName"))
    })?;
    h.auth.notify_ended(&signed.user.id);
    Ok(signed)
}

fn begin(h: &Host, b: &Args, caller: &str) -> Result<Value> {
    let setup = h.auth.passwords.setup()?;
    let email = value(b, "email").trim().to_ascii_lowercase();
    let key = public_key_of(str_of(b, "publicKey")).ok_or_else(invalid)?;
    let guard = [format!("password:{}", token_hash(&email)), format!("password-ip:{caller}")];
    {
        let mut g = h.auth.guard();
        HostAuth::free(&g, &[&guard[0], &guard[1]])?;
        for entry in &guard {
            g.failed(entry, now_ms());
        }
    }
    let found =
        h.db.lock()
            .query_row(
                r#"SELECT u.id,p.record,p.revision FROM "user" u JOIN password_record p ON p.user_id=u.id
        WHERE u.contact_email=? AND u.suspended=0"#,
                [email],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, Vec<u8>>(1)?, row.get::<_, String>(2)?)),
            )
            .optional()?;
    let (user, file, revision) = found
        .map(|(id, file, v)| (id, Some(file), v))
        .unwrap_or_else(|| (new_id(), None, String::new()));
    let (challenge, response) = opaque::challenge(setup, file.as_deref(), &user, &key, value(b, "request")).ok_or_else(invalid)?;
    let now = now_ms();
    let ticket = new_token();
    let mut pending = h.auth.passwords.attempts.lock().unwrap_or_else(|e| e.into_inner());
    pending.retain(|_, a| a.expires > now);
    if pending.len() >= 1024 {
        return Err(AccessError::status("Try signing in again later.", 429));
    }
    pending.insert(
        ticket.clone(),
        Attempt {
            expires: now + 60_000,
            challenge,
            user,
            revision,
            key,
            guard,
        },
    );
    Ok(json!({"ticket":ticket,"response":response}))
}

fn complete(h: &Host, b: &Args) -> Result<Signed> {
    let a = h
        .auth
        .passwords
        .attempts
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(value(b, "ticket"))
        .ok_or_else(invalid)?;
    if str_of(b, "expected").is_some_and(|id| id != a.user) || a.expires <= now_ms() || !opaque::verify(a.challenge, value(b, "proof")) {
        return Err(invalid());
    }
    let signed = h.db.tx(|c| -> Result<_> {
        let name = c
            .query_row(
                r#"SELECT u.name FROM "user" u JOIN password_record p ON p.user_id=u.id
            WHERE u.id=? AND p.revision=? AND u.suspended=0"#,
                params![a.user, a.revision],
                |row| row.get(0),
            )
            .optional()?
            .ok_or_else(invalid)?;
        attach(c, IdName { id: a.user, name }, &a.key, str_of(b, "deviceName"))
    })?;
    let mut g = h.auth.guard();
    g.clear(&a.guard[0]);
    g.forgive(&a.guard[1], now_ms());
    Ok(signed)
}

pub async fn start(State(h): State<Shared>, mut call: Call) -> Answer {
    call.same_origin(h.url.as_deref())?;
    let b = call
        .json(
            &[("email", text(1, 254)), ("publicKey", text(1, 64)), ("request", text(1, 1024))],
            &["email", "publicKey", "request"],
        )
        .await?;
    ok(begin(&h, &b, &call.caller)?)
}

pub async fn finish(State(h): State<Shared>, mut call: Call) -> Answer {
    call.same_origin(h.url.as_deref())?;
    let b = call
        .json(
            &[
                ("ticket", text(1, 128)),
                ("proof", text(1, 1024)),
                ("deviceName", text(0, 200)),
                ("expected", text(1, 80)),
            ],
            &["ticket", "proof"],
        )
        .await?;
    ok(json!(complete(&h, &b)?))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::access::requests;
    use crate::{HostOptions, base::b64url, create_host};
    use ed25519_dalek::SigningKey;

    fn key(n: u8) -> String {
        b64url(SigningKey::from_bytes(&[n; 32]).verifying_key().as_bytes())
    }
    fn args(v: Value) -> Args {
        v.as_object().unwrap().clone()
    }
    fn token(v: &Value) -> &str {
        v["link"].as_str().unwrap().split_once("/join/").unwrap().1
    }
    const PW: &[u8] = b"local test passphrase";
    fn registration(h: &Host, user: &str) -> String {
        let (client, request) = opaque::register(PW).unwrap();
        let reply = opaque::registration_reply(h.auth.passwords.setup().unwrap(), &request, user).unwrap();
        opaque::upload(client, PW, &reply).unwrap()
    }
    fn attempt(h: &Host, n: u8) -> Args {
        let (client, request) = opaque::login(PW).unwrap();
        let reply = begin(h, &args(json!({"email":"BEA@example.org","publicKey":key(n),"request":request})), "test").unwrap();
        let proof = opaque::prove(client, PW, &key(n), reply["response"].as_str().unwrap()).unwrap();
        args(json!({"ticket":reply["ticket"],"proof":proof}))
    }

    #[tokio::test]
    async fn enrollment_and_password_reset_are_atomic() {
        let dir = tempfile::tempdir().unwrap();
        let base = "https://host.example";
        let options = || HostOptions {
            data: dir.path().to_path_buf(),
            url: Some(base.into()),
            debounce_ms: 20,
            max_file_mb: None,
            admin_socket: false,
            backups: None,
        };
        let h = create_host(options()).await.unwrap();
        assert_eq!(begin(&h, &Args::new(), "x").unwrap_err().status, 403);
        h.auth.passwords.enable(&h.db).unwrap();
        h.access.create_team("Team", Some("team")).unwrap();
        let invite = requests::admin(
            &h,
            base,
            "requests.invite",
            &args(json!({"email":"bea@example.org","name":"Bea","team":"team"})),
        )
        .await
        .unwrap();
        let lookup = || requests::find(&h.db, token(&invite)).unwrap().unwrap();
        let id = lookup().account.id;
        let mut b = args(json!({"publicKey":key(1),"token":token(&invite),"password":invite["password"]}));
        assert!(requests::redeem(&h, lookup(), &b, "a").await.is_err());
        assert!(!h.auth.has_account(&id).unwrap());
        b.insert("registration".into(), json!(registration(&h, &id)));
        requests::redeem(&h, lookup(), &b, "a").await.unwrap();
        h.close().await;
        drop(h);
        let h = create_host(options()).await.unwrap();
        h.auth.passwords.enable(&h.db).unwrap();
        let login = attempt(&h, 2);
        let session = complete(&h, &login).unwrap();
        assert!(complete(&h, &login).is_err());
        let stale = attempt(&h, 3);
        let old = h.auth.device_invite(&id, "recovery", None).await.unwrap();
        let first = issue(&h, &id, base).await.unwrap();
        let last = issue(&h, &id, base).await.unwrap();
        assert!(reset(&h, token(&first)).unwrap().is_none());
        let load = || reset(&h, token(&last)).unwrap().unwrap();
        let mut b = args(json!({"token":token(&last),"password":last["password"],"publicKey":key(4),"registration":"invalid"}));
        assert!(redeem(&h, load(), &b, "b").await.is_err());
        assert!(h.auth.user_from_token(&session.token).unwrap().is_some());
        b.insert("registration".into(), json!(registration(&h, &id)));
        let duplicate = load();
        redeem(&h, load(), &b, "b").await.unwrap();
        assert!(redeem(&h, duplicate, &b, "b").await.is_err());
        assert!(h.auth.user_from_token(&session.token).unwrap().is_none());
        assert!(h.auth.find_device_invite(&old.token).unwrap().is_none());
        assert!(complete(&h, &stale).is_err());
        assert_eq!(h.auth.devices(&id).unwrap().len(), 1);
        let (_, request) = opaque::login(PW).unwrap();
        let b = args(json!({"email":"unknown@example.org","publicKey":key(5),"request":request}));
        for _ in 0..10 {
            assert!(begin(&h, &b, "another").unwrap()["response"].is_string());
        }
        assert_eq!(begin(&h, &b, "another").unwrap_err().status, 429);
        h.close().await;
    }
}
