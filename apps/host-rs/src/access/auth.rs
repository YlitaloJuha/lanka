//! Accounts, their devices and sessions. Nobody has a password: an account is made by
//! joining with an invite link and its password, and each computer signs in with its own Ed25519 key, answering a nonce for a
//! bearer session. A signed-in computer adds another with a short-lived link and password; the admin issues recovery links.

use super::codes::{code_matches, hash_code, new_code, new_token, public_key_of, signature_valid, token_hash};
use super::{AccessError, Result};
use crate::base::db::Db;
use crate::base::guard::SignInGuard;
use crate::base::{iso, js_len, js_trim, limits, new_id, now_iso, now_ms, parse_ms};
use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};

/// A signed-in account, from its session.
#[derive(Debug, Clone, PartialEq)]
pub struct HostUser {
    pub id: String,
    pub name: String,
    pub role: String,
    /// The session (its token's hash).
    pub session: String,
    /// The device the session came from (none: a session from before device keys).
    pub device: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostAccount {
    pub id: String,
    pub name: String,
    pub role: String,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub suspended: bool,
    pub created_at: String,
    pub devices: i64,
    /// Unverified delivery address from an operator invitation. Never an authentication factor.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub contact_email: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostDevice {
    pub id: String,
    pub name: String,
    pub created_at: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub used_at: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceInviteMade {
    pub id: String,
    pub token: String,
    pub password: String,
    pub expires_at: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct IdName {
    pub id: String,
    pub name: String,
}

/// A session handed out: what sign-in and joining answer.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Signed {
    pub token: String,
    pub user: IdName,
    pub device_id: String,
}

#[derive(Debug, Clone)]
pub struct DeviceInvite {
    pub id: String,
    pub kind: String,
    pub user: IdName,
}

/// Where the sync side hears that sessions ended.
pub trait AuthEvents: Send + Sync {
    /// An account's sessions ended (suspended, removed, a device revoked): close its live connections.
    fn sessions_ended(&self, user_id: &str);
    /// One session signed out.
    fn signed_out(&self, user_id: &str, session: &str);
}

/// Engines may stay offline for a while: a session lasts 30 days from its last use.
const SESSION_MS: i64 = 30 * 86_400_000;
/// A nonce answers within a minute, once.
const NONCE_MS: i64 = 60_000;
const NONCES_MAX: usize = 10_000;
pub const DEVICE_MINUTES: i64 = 15;
pub const RECOVERY_HOURS: i64 = 72;
pub const MAX_HOURS: i64 = 168;

pub const WRONG_CODE: &str = "That invite password isn’t right.";
pub const GONE_LINK: &str = "This link has expired, was used up or was revoked. Ask for a new one.";
const SUSPENDED: &str = "This account is suspended. Ask the host's admin.";

fn account_name(name: Option<&str>) -> Result<String> {
    let clean = name.map(js_trim).unwrap_or("");
    if clean.is_empty() || js_len(clean) > limits::TITLE {
        return Err(AccessError::new(format!("The name is 1 to {} characters.", limits::TITLE)));
    }
    Ok(clean.to_string())
}

fn device_name(name: Option<&str>) -> String {
    match name.map(js_trim).filter(|n| !n.is_empty()) {
        Some(n) => String::from_utf16_lossy(&n.encode_utf16().take(limits::TITLE).collect::<Vec<u16>>()),
        None => "A computer".to_string(),
    }
}

/// A session with its account: user, device, used, expires, name, role, suspended.
type SessionRow = (String, Option<String>, String, String, String, String, i64);

#[derive(Clone)]
pub struct HostAuth {
    db: Db,
    pub passwords: Arc<super::password::Passwords>,
    pub guard: Arc<Mutex<SignInGuard>>,
    nonces: Arc<Mutex<HashMap<String, i64>>>,
    events: Arc<OnceLock<Arc<dyn AuthEvents>>>,
}

impl HostAuth {
    pub fn new(db: Db) -> Self {
        Self {
            db,
            passwords: Default::default(),
            guard: Default::default(),
            nonces: Default::default(),
            events: Arc::new(OnceLock::new()),
        }
    }

    pub fn set_events(&self, events: Arc<dyn AuthEvents>) {
        let _ = self.events.set(events);
    }

    // --- Accounts ---

    /// Makes an account with no devices yet (a join, or the admin before a setup link).
    pub fn create_account(&self, name: &str, role: &str, id: Option<&str>) -> Result<IdName> {
        let name = account_name(Some(name))?;
        let id = id.map(String::from).unwrap_or_else(new_id);
        self.db.lock().execute(
            r#"INSERT INTO "user" (id, name, role, suspended, created_at) VALUES (?, ?, ?, 0, ?)"#,
            params![id, name, role, now_iso()],
        )?;
        Ok(IdName { id, name })
    }
    pub fn has_account(&self, id: &str) -> Result<bool> {
        Ok(self
            .db
            .lock()
            .query_row(r#"SELECT 1 FROM "user" WHERE id = ?"#, [id], |_| Ok(()))
            .optional()?
            .is_some())
    }

    pub fn list_users(&self) -> Result<Vec<HostAccount>> {
        let c = self.db.lock();
        let mut q = c.prepare(
            r#"SELECT u.id, u.name, u.role, u.suspended, u.created_at, (SELECT COUNT(*) FROM device d WHERE d.user_id = u.id), u.contact_email
               FROM "user" u ORDER BY u.name COLLATE NOCASE, u.id"#,
        )?;
        let rows = q.query_map([], |r| {
            Ok(HostAccount {
                id: r.get(0)?,
                name: r.get(1)?,
                role: r.get(2)?,
                suspended: r.get::<_, i64>(3)? != 0,
                created_at: r.get(4)?,
                devices: r.get(5)?,
                contact_email: r.get(6)?,
            })
        })?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    pub fn account(&self, id: &str) -> Result<Option<HostAccount>> {
        Ok(self.list_users()?.into_iter().find(|u| u.id == id))
    }

    pub fn suspend(&self, user_id: &str) -> Result<()> {
        self.db.lock().execute(r#"UPDATE "user" SET suspended = 1 WHERE id = ?"#, [user_id])?;
        self.end_sessions(user_id)
    }

    pub fn unsuspend(&self, user_id: &str) -> Result<()> {
        self.db.lock().execute(r#"UPDATE "user" SET suspended = 0 WHERE id = ?"#, [user_id])?;
        Ok(())
    }

    pub fn set_role(&self, user_id: &str, role: &str) -> Result<()> {
        self.db.lock().execute(r#"UPDATE "user" SET role = ? WHERE id = ?"#, params![role, user_id])?;
        Ok(())
    }

    /// Deletes an account: its devices and sessions go and its connections close. Memberships go first (`AccessStore::forget_account`).
    pub fn remove_user(&self, user_id: &str) -> Result<()> {
        self.end_sessions(user_id)?;
        self.db.lock().execute(r#"DELETE FROM "user" WHERE id = ?"#, [user_id])?;
        Ok(())
    }

    // --- Sessions ---

    /// The account behind a bearer token; None when signed out, expired or suspended.
    pub fn user_from_token(&self, token: &str) -> Result<Option<HostUser>> {
        if token.is_empty() || js_len(token) > 400 {
            return Ok(None);
        }
        // A session from before device keys came as Better Auth's `token.signature`; it was kept by the token's hash
        let mut hashes = vec![token_hash(token)];
        if let Some(dot) = token.find('.') {
            hashes.push(token_hash(&token[..dot]));
        }
        let c = self.db.lock();
        for hash in hashes {
            let row: Option<SessionRow> = c
                .query_row(
                    r#"SELECT s.user_id, s.device_id, s.used_at, s.expires_at, u.name, u.role, u.suspended FROM session s JOIN "user" u ON u.id = s.user_id WHERE s.token_hash = ?"#,
                    [&hash],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?)),
                )
                .optional()?;
            let Some((user_id, device_id, used_at, expires_at, name, role, suspended)) = row else {
                continue;
            };
            let now = now_ms();
            if parse_ms(&expires_at).is_none_or(|e| e <= now) {
                c.execute("DELETE FROM session WHERE token_hash = ?", [&hash])?;
                return Ok(None);
            }
            if suspended != 0 {
                return Ok(None);
            }
            if parse_ms(&used_at).is_none_or(|u| now - u > 86_400_000) {
                c.execute(
                    "UPDATE session SET used_at = ?, expires_at = ? WHERE token_hash = ?",
                    params![iso(now), iso(now + SESSION_MS), hash],
                )?;
            }
            return Ok(Some(HostUser {
                id: user_id,
                name,
                role,
                session: hash,
                device: device_id,
            }));
        }
        Ok(None)
    }

    /// `Authorization: Bearer <token>`.
    pub fn user_from_bearer(&self, header: Option<&str>) -> Result<Option<HostUser>> {
        let Some(raw) = header else { return Ok(None) };
        let mut parts = raw.splitn(2, |c: char| c.is_whitespace());
        let (Some(scheme), Some(rest)) = (parts.next(), parts.next()) else {
            return Ok(None);
        };
        let token = rest.trim_start();
        if !scheme.eq_ignore_ascii_case("bearer") || token.is_empty() || token.contains(char::is_whitespace) {
            return Ok(None);
        }
        self.user_from_token(token)
    }

    pub(super) fn start_session(c: &Connection, user_id: &str, device_id: &str) -> Result<String> {
        let token = new_token();
        let now = now_ms();
        c.execute(
            "INSERT INTO session (token_hash, user_id, device_id, created_at, used_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)",
            params![token_hash(&token), user_id, device_id, iso(now), iso(now), iso(now + SESSION_MS)],
        )?;
        c.execute("UPDATE device SET used_at = ? WHERE id = ?", params![iso(now), device_id])?;
        Ok(token)
    }

    pub fn sign_out(&self, user: &HostUser) -> Result<()> {
        self.db.lock().execute("DELETE FROM session WHERE token_hash = ?", [&user.session])?;
        if let Some(e) = self.events.get() {
            e.signed_out(&user.id, &user.session);
        }
        Ok(())
    }

    fn end_sessions(&self, user_id: &str) -> Result<()> {
        self.db.lock().execute("DELETE FROM session WHERE user_id = ?", [user_id])?;
        self.notify_ended(user_id);
        Ok(())
    }

    pub(super) fn notify_ended(&self, user_id: &str) {
        if let Some(e) = self.events.get() {
            e.sessions_ended(user_id);
        }
    }

    fn require_session(c: &Connection, user: &HostUser) -> Result<()> {
        if c.query_row(
            "SELECT 1 FROM session WHERE user_id=? AND token_hash=? AND expires_at>?",
            params![user.id, user.session, now_iso()],
            |_| Ok(()),
        )
        .optional()?
        .is_none()
        {
            return Err(AccessError::status("This session has ended.", 401));
        }
        Ok(())
    }

    /// Check the session again under the write lock in case of a concurrent password reset.
    pub fn register_device(&self, user: &HostUser, public_key: Option<&str>, name: Option<&str>) -> Result<String> {
        self.db.tx(|c| {
            Self::require_session(c, user)?;
            let id = Self::add_device_in(c, &user.id, public_key, name)?;
            c.execute(
                "UPDATE session SET device_id = ? WHERE token_hash = ? AND device_id IS NULL",
                params![id, user.session],
            )?;
            Ok(id)
        })
    }

    // --- Devices ---

    pub(super) fn add_device_in(c: &Connection, user_id: &str, public_key: Option<&str>, name: Option<&str>) -> Result<String> {
        let key = public_key_of(public_key).ok_or_else(|| AccessError::new("That isn’t a device key"))?;
        if c.query_row("SELECT 1 FROM device WHERE public_key = ?", [&key], |_| Ok(()))
            .optional()?
            .is_some()
        {
            return Err(AccessError::status("This computer is already registered here", 409));
        }
        let id = new_id();
        c.execute(
            "INSERT INTO device (id, user_id, name, public_key, created_at) VALUES (?, ?, ?, ?, ?)",
            params![id, user_id, device_name(name), key, now_iso()],
        )?;
        Ok(id)
    }

    /// Registers a computer's public key on an account; refuses a key another device has.
    pub fn add_device(&self, user_id: &str, public_key: Option<&str>, name: Option<&str>) -> Result<String> {
        Self::add_device_in(&self.db.lock(), user_id, public_key, name)
    }

    pub fn devices(&self, user_id: &str) -> Result<Vec<HostDevice>> {
        let c = self.db.lock();
        let mut q = c.prepare("SELECT id, name, created_at, used_at FROM device WHERE user_id = ? ORDER BY created_at, id")?;
        let rows = q.query_map([user_id], |r| {
            Ok(HostDevice {
                id: r.get(0)?,
                name: r.get(1)?,
                created_at: r.get(2)?,
                used_at: r.get(3)?,
            })
        })?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    /// Takes a device off an account: its key stops working and its sessions end now.
    pub fn revoke_device(&self, user_id: &str, device_id: &str) -> Result<bool> {
        let gone = self
            .db
            .lock()
            .execute("DELETE FROM device WHERE id = ? AND user_id = ?", params![device_id, user_id])?
            > 0;
        if gone && let Some(e) = self.events.get() {
            e.sessions_ended(user_id);
        }
        Ok(gone)
    }

    // --- Challenge and sign-in ---

    pub fn challenge(&self) -> (String, String) {
        let now = now_ms();
        let mut nonces = self.nonces.lock().unwrap_or_else(|e| e.into_inner());
        if nonces.len() >= NONCES_MAX {
            nonces.retain(|_, until| *until > now);
            while nonces.len() >= NONCES_MAX {
                let Some(k) = nonces.keys().next().cloned() else { break };
                nonces.remove(&k);
            }
        }
        let nonce = new_token();
        nonces.insert(nonce.clone(), now + NONCE_MS);
        (nonce, iso(now + NONCE_MS))
    }

    /// A device's answer to a nonce: each nonce works once, within its minute.
    pub fn sign_in(&self, public_key: Option<&str>, nonce: Option<&str>, signature: Option<&str>, caller: &str) -> Result<Signed> {
        self.unlocked(&[&format!("ip:{caller}")])?;
        let until = nonce.and_then(|n| self.nonces.lock().unwrap_or_else(|e| e.into_inner()).remove(n));
        let key = public_key_of(public_key);
        let c = self.db.lock();
        let device: Option<(String, String, String, i64)> = match &key {
            Some(k) => c
                .query_row(
                    r#"SELECT d.id, d.user_id, u.name, u.suspended FROM device d JOIN "user" u ON u.id = d.user_id WHERE d.public_key = ?"#,
                    [k],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
                )
                .optional()?,
            None => None,
        };
        let fresh = until.is_some_and(|u| u >= now_ms());
        let Some((device_id, user_id, name, suspended)) = device
            .clone()
            .filter(|_| fresh && key.as_deref().zip(nonce).is_some_and(|(k, n)| signature_valid(k, n, signature)))
        else {
            self.guard().failed(&format!("ip:{caller}"), now_ms());
            return Err(AccessError::status(
                if device.is_some() {
                    "Sign-in refused: ask for a new challenge"
                } else {
                    "This computer isn’t registered on this host"
                },
                401,
            ));
        };
        if suspended != 0 {
            return Err(AccessError::status(SUSPENDED, 403));
        }
        let token = Self::start_session(&c, &user_id, &device_id)?;
        Ok(Signed {
            token,
            user: IdName { id: user_id, name },
            device_id,
        })
    }

    // --- Add a device, recovery ---

    /// A link plus password that adds a computer to the account: `device` from a signed-in one (15 minutes), `recovery` from the admin.
    pub async fn device_invite(&self, user_id: &str, kind: &str, hours: Option<i64>) -> Result<DeviceInviteMade> {
        self.make_device_link(user_id, kind, hours, None).await
    }

    pub async fn invite_from_session(&self, user: &HostUser) -> Result<DeviceInviteMade> {
        self.make_device_link(&user.id, "device", None, Some(user)).await
    }

    async fn make_device_link(&self, user_id: &str, kind: &str, hours: Option<i64>, session: Option<&HostUser>) -> Result<DeviceInviteMade> {
        if !self.has_account(user_id)? {
            return Err(AccessError::status("No such account", 404));
        }
        let ms = if kind == "device" {
            DEVICE_MINUTES * 60_000
        } else {
            hours.unwrap_or(RECOVERY_HOURS) * 3_600_000
        };
        let token = new_token();
        let password = new_code();
        let hash = hash_code(password.clone()).await;
        let now = now_ms();
        let id = new_id();
        let expires_at = iso(now + ms);
        let c = self.db.lock();
        if let Some(user) = session {
            Self::require_session(&c, user)?;
        }
        c.execute(
            "INSERT INTO device_invite (id, user_id, kind, token_hash, password_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
            params![id, user_id, kind, token_hash(&token), hash, iso(now), expires_at],
        )?;
        Ok(DeviceInviteMade {
            id,
            token,
            password,
            expires_at,
        })
    }

    /// A live device link by its token, with its account's name.
    pub fn find_device_invite(&self, token: &str) -> Result<Option<DeviceInvite>> {
        if token.is_empty() || js_len(token) > 200 {
            return Ok(None);
        }
        Ok(self
            .db
            .lock()
            .query_row(
                r#"SELECT i.id, i.kind, i.user_id, u.name FROM device_invite i JOIN "user" u ON u.id = i.user_id
                   WHERE i.token_hash = ? AND i.used_at IS NULL AND i.expires_at > ? AND u.suspended = 0"#,
                params![token_hash(token), now_iso()],
                |r| {
                    Ok(DeviceInvite {
                        id: r.get(0)?,
                        kind: r.get(1)?,
                        user: IdName {
                            id: r.get(2)?,
                            name: r.get(3)?,
                        },
                    })
                },
            )
            .optional()?)
    }

    /// Adds this computer's key to the link's account, once; the session comes back.
    pub async fn use_device_invite(&self, token: &str, password: Option<&str>, public_key: Option<&str>, device: Option<&str>, caller: &str) -> Result<Signed> {
        let found = self.find_device_invite(token)?.ok_or_else(|| AccessError::status(GONE_LINK, 404))?;
        let hash: String = self
            .db
            .lock()
            .query_row("SELECT password_hash FROM device_invite WHERE id = ?", [&found.id], |r| r.get(0))?;
        self.check_code(Some(hash), password, &format!("invite:{}", found.id), caller).await?;
        if public_key_of(public_key).is_none() {
            return Err(AccessError::new("That isn’t a device key"));
        }
        let c = self.db.lock();
        let taken = c.execute(
            "UPDATE device_invite SET used_at = ? WHERE id = ? AND used_at IS NULL",
            params![now_iso(), found.id],
        )?;
        if taken == 0 {
            return Err(AccessError::status(GONE_LINK, 404));
        }
        let device_id = Self::add_device_in(&c, &found.user.id, public_key, device)?;
        let token = Self::start_session(&c, &found.user.id, &device_id)?;
        Ok(Signed {
            token,
            user: found.user,
            device_id,
        })
    }

    /// A new account from a project invite: its first device and session.
    pub fn create_with_device(&self, name: Option<&str>, public_key: Option<&str>, device: Option<&str>) -> Result<Signed> {
        let name = account_name(name)?;
        let key = public_key_of(public_key).ok_or_else(|| AccessError::new("That isn’t a device key"))?;
        if self
            .db
            .lock()
            .query_row("SELECT 1 FROM device WHERE public_key = ?", [&key], |_| Ok(()))
            .optional()?
            .is_some()
        {
            return Err(AccessError::status("This computer is already registered here: sign in instead", 409));
        }
        self.db.tx(|c| Self::register_in(c, IdName { id: new_id(), name }, None, Some(&key), device))
    }

    /// Issue the first session within the same transaction that takes a personal invitation.
    pub(super) fn register_in(c: &Connection, user: IdName, contact_email: Option<&str>, public_key: Option<&str>, device: Option<&str>) -> Result<Signed> {
        c.execute(
            r#"INSERT INTO "user" (id, name, role, suspended, created_at, contact_email) VALUES (?, ?, 'user', 0, ?, ?)"#,
            params![user.id, user.name, now_iso(), contact_email],
        )?;
        let device_id = Self::add_device_in(c, &user.id, public_key, device)?;
        let token = Self::start_session(c, &user.id, &device_id)?;
        Ok(Signed { token, user, device_id })
    }

    // --- Invite passwords: the lockout per link and per address ---

    pub(super) fn guard(&self) -> std::sync::MutexGuard<'_, SignInGuard> {
        self.guard.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// 429 while any of these keys is locked.
    pub fn unlocked(&self, keys: &[&str]) -> Result<()> {
        Self::free(&self.guard(), keys)
    }

    pub(super) fn free(g: &SignInGuard, keys: &[&str]) -> Result<()> {
        for k in keys {
            let wait = g.locked(k, now_ms());
            if wait > 0 {
                let minutes = (wait + 59_999) / 60_000;
                return Err(AccessError::status(
                    format!("Too many wrong tries. Try again in {minutes} minute{}.", if minutes == 1 { "" } else { "s" }),
                    429,
                ));
            }
        }
        Ok(())
    }

    /// Checks an invite password against its hash; a wrong one counts against the link and the caller's address.
    /// The try counts before the hash, so tries sent at once meet the lock, not scrypt; a right one is taken back.
    pub async fn check_code(&self, hash: Option<String>, typed: Option<&str>, link_key: &str, caller: &str) -> Result<()> {
        let ip = format!("ip:{caller}");
        {
            let mut g = self.guard();
            Self::free(&g, &[link_key, &ip])?;
            g.failed(link_key, now_ms());
            g.failed(&ip, now_ms());
        }
        let ok = match (hash, typed) {
            (Some(hash), Some(typed)) => code_matches(hash, typed.to_string()).await,
            _ => false,
        };
        if !ok {
            return Err(AccessError::status(WRONG_CODE, 422));
        }
        let mut g = self.guard();
        g.clear(link_key);
        g.forgive(&ip, now_ms());
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::base::b64url;
    use ed25519_dalek::{Signer, SigningKey};

    fn key(seed: u8) -> (SigningKey, String) {
        let k = SigningKey::from_bytes(&[seed; 32]);
        let public = b64url(k.verifying_key().as_bytes());
        (k, public)
    }

    fn sign(k: &SigningKey, nonce: &str) -> String {
        b64url(&k.sign(&super::super::codes::sign_in_message(nonce)).to_bytes())
    }

    #[test]
    fn a_device_signs_in_with_a_nonce_once() {
        let auth = HostAuth::new(crate::base::db::memory());
        let ann = auth.create_account(" Ann ", "user", None).unwrap();
        assert_eq!(ann.name, "Ann");
        let (k, public) = key(1);
        auth.add_device(&ann.id, Some(&public), Some("Ann's laptop")).unwrap();
        let (nonce, _) = auth.challenge();
        assert_eq!(auth.sign_in(Some(&public), None, Some(&sign(&k, &nonce)), "1.2.3.4").unwrap_err().status, 401);
        let signed = auth.sign_in(Some(&public), Some(&nonce), Some(&sign(&k, &nonce)), "1.2.3.4").unwrap();
        let user = auth.user_from_token(&signed.token).unwrap().unwrap();
        assert_eq!((user.id.as_str(), user.device.as_deref()), (ann.id.as_str(), Some(signed.device_id.as_str())));
        assert_eq!(
            auth.sign_in(Some(&public), Some(&nonce), Some(&sign(&k, &nonce)), "1.2.3.4")
                .unwrap_err()
                .status,
            401,
            "a nonce works once"
        );
        let (other, _) = key(2);
        let (n2, _) = auth.challenge();
        assert_eq!(
            auth.sign_in(Some(&public), Some(&n2), Some(&sign(&other, &n2)), "x").unwrap_err().message,
            "Sign-in refused: ask for a new challenge"
        );
        auth.sign_out(&user).unwrap();
        assert_eq!(auth.user_from_token(&signed.token).unwrap(), None);
        assert_eq!(auth.add_device(&ann.id, Some(&public), None).unwrap_err().status, 409);
    }

    #[test]
    fn suspended_accounts_and_lockout() {
        let auth = HostAuth::new(crate::base::db::memory());
        let ann = auth.create_account("Ann", "user", None).unwrap();
        let (k, public) = key(3);
        auth.add_device(&ann.id, Some(&public), None).unwrap();
        auth.suspend(&ann.id).unwrap();
        let (n, _) = auth.challenge();
        assert_eq!(auth.sign_in(Some(&public), Some(&n), Some(&sign(&k, &n)), "x").unwrap_err().status, 403);
        for _ in 0..10 {
            let _ = auth.sign_in(Some(&public), Some("nope"), Some("x"), "9.9.9.9");
        }
        assert_eq!(auth.sign_in(Some(&public), Some("nope"), Some("x"), "9.9.9.9").unwrap_err().status, 429);
    }

    #[tokio::test]
    async fn a_removed_session_cannot_finish_registering_devices() {
        let auth = HostAuth::new(crate::base::db::memory());
        let (_, public) = key(1);
        let signed = auth.create_with_device(Some("Ann"), Some(&public), None).unwrap();
        let user = auth.user_from_token(&signed.token).unwrap().unwrap();
        auth.end_sessions(&user.id).unwrap();
        let (_, next) = key(2);
        assert!(auth.register_device(&user, Some(&next), None).is_err());
        assert!(auth.invite_from_session(&user).await.is_err());
        assert_eq!(auth.devices(&user.id).unwrap().len(), 1);
    }

    #[tokio::test]
    async fn device_links_and_joining() {
        let auth = HostAuth::new(crate::base::db::memory());
        let ann = auth.create_account("Ann", "user", None).unwrap();
        let made = auth.device_invite(&ann.id, "recovery", None).await.unwrap();
        assert_eq!(auth.find_device_invite(&made.token).unwrap().unwrap().user.name, "Ann");
        let (_, public) = key(4);
        assert_eq!(
            auth.use_device_invite(&made.token, Some("wrong-pass"), Some(&public), None, "x")
                .await
                .unwrap_err()
                .status,
            422
        );
        let signed = auth
            .use_device_invite(&made.token, Some(&made.password.to_uppercase()), Some(&public), Some("Desk"), "x")
            .await
            .unwrap();
        assert_eq!(signed.user.id, ann.id);
        assert_eq!(auth.devices(&ann.id).unwrap()[0].name, "Desk");
        assert_eq!(
            auth.use_device_invite(&made.token, Some(&made.password), Some(&public), None, "x")
                .await
                .unwrap_err()
                .status,
            404,
            "used once"
        );
        let (_, p2) = key(5);
        let bea = auth.create_with_device(Some("Bea"), Some(&p2), None).unwrap();
        assert_eq!(auth.devices(&bea.user.id).unwrap()[0].name, "A computer");
        assert_eq!(auth.create_with_device(Some("Bea"), Some(&p2), None).unwrap_err().status, 409);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn wrong_passwords_sent_at_once_meet_the_lock_not_the_hasher() {
        let auth = HostAuth::new(crate::base::db::memory());
        let hash = hash_code("abcd-efgh".into()).await;
        let mut tries = tokio::task::JoinSet::new();
        for _ in 0..30 {
            let (auth, hash) = (auth.clone(), hash.clone());
            tries.spawn(async move { auth.check_code(Some(hash), Some("zzzz-zzzz"), "invite:i1", "1.2.3.4").await.unwrap_err().status });
        }
        let mut got = tries.join_all().await;
        got.sort();
        assert_eq!(got, [vec![422; 10], vec![429; 20]].concat());
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_right_password_does_not_count_against_the_address() {
        let auth = HostAuth::new(crate::base::db::memory());
        let hash = hash_code("abcd-efgh".into()).await;
        for _ in 0..9 {
            let wrong = auth.check_code(Some(hash.clone()), Some("zzzz-zzzz"), "invite:i1", "1.2.3.4").await;
            assert_eq!(wrong.unwrap_err().status, 422);
        }
        auth.check_code(Some(hash.clone()), Some("ABCD EFGH"), "invite:i2", "1.2.3.4").await.unwrap();
        let wrong = auth.check_code(Some(hash.clone()), Some("zzzz-zzzz"), "invite:i3", "1.2.3.4").await;
        assert_eq!(wrong.unwrap_err().status, 422);
        let locked = auth.check_code(Some(hash), Some("abcd-efgh"), "invite:i4", "1.2.3.4").await;
        assert_eq!(locked.unwrap_err().status, 429);
    }
}
