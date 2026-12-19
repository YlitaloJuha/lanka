//! The hosts this engine has an account on (`host/accounts.ts`): one account per host, signed in by this computer's
//! Ed25519 key answering the host's nonce. The key and the session are sealed with the vault's key (AES-256-GCM, the
//! same `v1.iv.tag.body` texts), so `accounts.json` reads alike in either engine; without a vault they last until the stop.

mod password;

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD as B64;
use ed25519_dalek::{Signer, SigningKey};
use serde_json::{Map, Value, json};
use std::collections::{HashMap, HashSet};
use std::future::Future;
use std::path::PathBuf;
use std::pin::Pin;
use std::sync::Mutex;
use std::time::Duration;

use crate::native::{db, text};

#[derive(Debug, Clone, PartialEq)]
pub struct AccountError {
    pub status: u16,
    pub code: &'static str,
    pub message: String,
}

impl AccountError {
    pub fn new(status: u16, code: &'static str, message: impl Into<String>) -> AccountError {
        AccountError {
            status,
            code,
            message: message.into(),
        }
    }
}

type Result<T> = std::result::Result<T, AccountError>;

// --- The vault ---

pub struct Sealer(Aes256Gcm);

impl Sealer {
    pub fn new(key: &[u8]) -> Option<Sealer> {
        (key.len() == 32).then(|| Sealer(Aes256Gcm::new_from_slice(key).expect("32 bytes")))
    }

    pub fn seal(&self, text: &str) -> String {
        let mut iv = [0u8; 12];
        getrandom::fill(&mut iv).expect("random bytes");
        let mut out = self.0.encrypt(Nonce::from_slice(&iv), text.as_bytes()).expect("sealed");
        let tag = out.split_off(out.len() - 16);
        format!("v1.{}.{}.{}", B64.encode(iv), B64.encode(tag), B64.encode(out))
    }

    /// None when it was sealed with another key, or isn't a sealed text.
    pub fn open(&self, sealed: &str) -> Option<String> {
        let mut parts = sealed.split('.');
        let (Some("v1"), Some(iv), Some(tag), Some(body)) = (parts.next(), parts.next(), parts.next(), parts.next()) else {
            return None;
        };
        let (iv, tag, mut body) = (b64(iv)?, b64(tag)?, b64(body)?);
        if iv.len() != 12 || tag.len() != 16 {
            return None;
        }
        body.extend_from_slice(&tag);
        String::from_utf8(self.0.decrypt(Nonce::from_slice(&iv), body.as_slice()).ok()?).ok()
    }
}

/// Node's base64url reading: padding and the standard alphabet allowed.
fn b64(s: &str) -> Option<Vec<u8>> {
    let s: String = s
        .trim_end_matches('=')
        .chars()
        .map(|c| match c {
            '+' => '-',
            '/' => '_',
            c => c,
        })
        .collect();
    B64.decode(s).ok()
}

// --- Addresses ---

fn loopback(host: &str) -> bool {
    matches!(host, "localhost" | "127.0.0.1" | "[::1]") || host.strip_suffix(".localhost").is_some_and(|s| !s.is_empty())
}

/// A host's origin from what a person typed: a bare name is HTTPS; plain HTTP only on this computer.
pub fn host_address(typed: &str) -> Result<String> {
    let text = text::js_trim(typed);
    if text.is_empty() {
        return Err(AccountError::new(400, "ADDRESS", "Type the host's address"));
    }
    let schemed = text.split_once("://").is_some_and(|(s, _)| {
        let mut c = s.chars();
        c.next().is_some_and(|f| f.is_ascii_alphabetic()) && c.all(|x| x.is_ascii_alphanumeric() || "+.-".contains(x))
    });
    let typed = if schemed { text.to_string() } else { format!("https://{text}") };
    let url = url::Url::parse(&typed)
        .ok()
        .filter(|u| u.host_str().is_some_and(|h| !h.is_empty()) && matches!(u.scheme(), "http" | "https"));
    let Some(url) = url else {
        return Err(AccountError::new(400, "ADDRESS", "That isn't a host's address"));
    };
    if url.scheme() == "http" && !loopback(url.host_str().unwrap_or("")) {
        return Err(AccountError::new(400, "ADDRESS", "A host needs HTTPS: use its https:// address"));
    }
    Ok(url.origin().ascii_serialization())
}

/// `new URL(origin).host`.
pub fn host_name(origin: &str) -> &str {
    origin.split_once("://").map_or(origin, |(_, h)| h)
}

// --- Device keys ---

/// PKCS#8 v1 for an Ed25519 seed, as Node exports it.
const PKCS8_PREFIX: [u8; 16] = [0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20];

fn new_key() -> SigningKey {
    let mut seed = [0u8; 32];
    getrandom::fill(&mut seed).expect("random bytes");
    SigningKey::from_bytes(&seed)
}

fn public_of(key: &SigningKey) -> String {
    B64.encode(key.verifying_key().as_bytes())
}

fn key_text(key: &SigningKey) -> String {
    let mut der = PKCS8_PREFIX.to_vec();
    der.extend_from_slice(key.as_bytes());
    B64.encode(der)
}

fn key_from(text: &str) -> Option<SigningKey> {
    let der = b64(text)?;
    let seed: [u8; 32] = der.strip_prefix(&PKCS8_PREFIX[..])?.try_into().ok()?;
    Some(SigningKey::from_bytes(&seed))
}

#[cfg(unix)]
fn computer_name() -> String {
    let mut buf = [0u8; 256];
    // SAFETY: the buffer is ours and its length is passed
    let ok = unsafe { libc::gethostname(buf.as_mut_ptr().cast(), buf.len()) } == 0;
    if !ok {
        return String::new();
    }
    String::from_utf8_lossy(&buf[..buf.iter().position(|b| *b == 0).unwrap_or(0)]).into_owned()
}

#[cfg(windows)]
fn computer_name() -> String {
    std::env::var("COMPUTERNAME").unwrap_or_default()
}

/// This computer's name as the host lists it among an account's devices.
fn device_name() -> String {
    let name = computer_name();
    let name = name.strip_suffix(".local").unwrap_or(&name).to_string();
    let name = if name.is_empty() { "A computer".to_string() } else { name };
    text::slice16(&name, 80)
}

// --- The store ---

const TIMEOUT: Duration = Duration::from_millis(8_000);
const CHECK: Duration = Duration::from_millis(5_000);

#[derive(Default)]
struct Inner {
    /// The saved accounts, as `accounts.json` has them (key order kept).
    saved: Vec<Map<String, Value>>,
    tokens: HashMap<String, String>,
    keys: HashMap<String, SigningKey>,
    offline: HashSet<String>,
}

/// What a host answers when it signs a computer in.
struct Signed {
    token: String,
    user_id: String,
    user_name: String,
    device_id: Option<String>,
}

impl Signed {
    fn from(v: &Value) -> Option<Signed> {
        Some(Signed {
            token: v["token"].as_str().filter(|t| !t.is_empty())?.to_string(),
            user_id: v["user"]["id"].as_str().filter(|t| !t.is_empty())?.to_string(),
            user_name: v["user"]["name"].as_str().unwrap_or("").to_string(),
            device_id: v["deviceId"].as_str().filter(|t| !t.is_empty()).map(str::to_string),
        })
    }
}

pub struct Joined {
    pub account: Value,
    pub team: Option<Value>,
    pub project: Option<Value>,
    pub role: Option<Value>,
}

fn s<'a>(a: &'a Map<String, Value>, k: &str) -> &'a str {
    a.get(k).and_then(Value::as_str).unwrap_or("")
}

/// JS `delete o[k]`, keeping the others' order.
fn drop_key(a: &mut Map<String, Value>, k: &str) {
    a.shift_remove(k);
}

pub struct AccountStore {
    pub(crate) tunnel: super::ssh::Tunnel,
    file: PathBuf,
    vault: Option<Sealer>,
    inner: Mutex<Inner>,
    client: reqwest::Client,
    device: String,
}

impl AccountStore {
    pub fn new(file: PathBuf, vault: Option<Sealer>) -> AccountStore {
        let _ = crate::native::fetch::ring_provider().install_default();
        let client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .expect("an HTTP client");
        let mut inner = Inner {
            saved: read(&file),
            ..Inner::default()
        };
        for a in &mut inner.saved {
            let id = s(a, "id").to_string();
            if let Some(k) = vault.as_ref().and_then(|v| v.open(s(a, "key"))).and_then(|t| key_from(&t)) {
                inner.keys.insert(id.clone(), k);
            }
            match vault.as_ref().and_then(|v| v.open(s(a, "session"))).filter(|t| !t.is_empty()) {
                Some(t) => {
                    inner.tokens.insert(id, t);
                }
                None if !a.get("reason").is_some_and(truthy) => {
                    let reason = if a.get("session").is_some_and(truthy) && vault.is_some() {
                        "ended"
                    } else {
                        "restart"
                    };
                    a.insert("reason".into(), json!(reason));
                }
                None => {}
            }
        }
        AccountStore {
            tunnel: super::ssh::Tunnel::new(file.parent().unwrap_or_else(|| std::path::Path::new("."))),
            file,
            vault,
            inner: Mutex::new(inner),
            client,
            device: device_name(),
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner.lock().expect("accounts")
    }

    /// Keys and sessions outlast a restart.
    pub fn keeps(&self) -> bool {
        self.vault.is_some()
    }

    pub fn token_of(&self, id: &str) -> Option<String> {
        self.lock().tokens.get(id).cloned()
    }

    pub fn host_user_of(&self, id: &str) -> Option<String> {
        self.lock().saved.iter().find(|a| s(a, "id") == id).map(|a| s(a, "userId").to_string())
    }

    /// Who this engine is on a host: the signed-in account, else the last one kept for it.
    pub fn person_at(&self, host: &str) -> Option<(String, String)> {
        let i = self.lock();
        let signed = for_host(&i, host);
        let a = signed
            .and_then(|id| i.saved.iter().find(|x| s(x, "id") == id))
            .or_else(|| i.saved.iter().rev().find(|x| s(x, "host") == host))?;
        Some((s(a, "userId").to_string(), s(a, "name").to_string()))
    }

    /// The signed-in account for a host's origin, if any.
    pub fn for_host(&self, host: &str) -> Option<String> {
        for_host(&self.lock(), host)
    }

    /// Whether an account's session still holds (an ended one signs in again with the key, else out).
    pub async fn holds(&self, id: &str) -> bool {
        self.check(id).await;
        self.lock().tokens.contains_key(id)
    }

    /// The host said the session is over: signs in again with this computer's key, else signed out.
    pub fn ended<'a>(&'a self, id: &'a str) -> Pin<Box<dyn Future<Output = ()> + Send + 'a>> {
        Box::pin(async move {
            let has_key = {
                let mut i = self.lock();
                let Some(at) = i.saved.iter().position(|x| s(x, "id") == id) else { return };
                if i.tokens.remove(id).is_none() {
                    return;
                }
                let a = &mut i.saved[at];
                drop_key(a, "session");
                a.insert("reason".into(), json!("ended"));
                self.save(&i);
                i.keys.contains_key(id)
            };
            if has_key {
                let _ = self.sign_in(id).await;
            }
        })
    }

    /// `check`: asks each host whether its session still holds.
    pub async fn list(&self, check: bool) -> Vec<Value> {
        if check {
            let ids: Vec<String> = {
                let i = self.lock();
                i.saved.iter().map(|a| s(a, "id").to_string()).filter(|id| i.tokens.contains_key(id)).collect()
            };
            futures_util::future::join_all(ids.iter().map(|id| self.check(id))).await;
        }
        let i = self.lock();
        i.saved.iter().map(|a| view(&i, a)).collect()
    }

    /// The account this engine has on a host, signed in or not.
    fn on_host(&self, host: &str) -> Option<String> {
        let i = self.lock();
        i.saved
            .iter()
            .find(|a| s(a, "host") == host && i.tokens.contains_key(s(a, "id")))
            .or_else(|| i.saved.iter().find(|a| s(a, "host") == host && i.keys.contains_key(s(a, "id"))))
            .map(|a| s(a, "id").to_string())
    }

    /// Uses a link and its password: a project or team invite joins the account this computer has on the host (signing in
    /// with its key first), else makes one named `name` with a new key.
    pub async fn join(&self, host: &str, token: &str, password: &str, name: Option<&str>) -> Result<Joined> {
        if let Some(mine) = self.on_host(host)
            && !self.lock().tokens.contains_key(&mine)
            && let Err(e) = self.sign_in(&mine).await
            && e.code != "REVOKED"
        {
            return Err(e);
        }
        let mine = for_host(&self.lock(), host);
        let picked = |got: &Value, account: Value| Joined {
            account,
            team: got.get("team").filter(|t| truthy(t)).cloned(),
            project: got.get("project").filter(|t| truthy(t)).cloned(),
            role: got.get("role").filter(|t| truthy(t)).cloned(),
        };
        if let Some(mine) = mine {
            let check = self.request(host, "/api/join/check", "POST", Some(json!({ "token": token })), false).await?;
            if check["kind"] == "device" {
                return Err(AccountError::new(
                    409,
                    "HAS_ACCOUNT",
                    format!("This computer has an account on {} already: it can’t join another one there", host_name(host)),
                ));
            }
            let got = self
                .request(host, "/api/join", "POST", Some(json!({ "token": token, "password": password })), true)
                .await?;
            let session = self.lock().tokens.get(&mine).cloned().unwrap_or_default();
            let teams = self.teams_from(host, &session).await;
            let mut i = self.lock();
            let account = match i.saved.iter_mut().find(|a| s(a, "id") == mine) {
                Some(a) => {
                    if let Some(t) = teams {
                        a.insert("teams".into(), t);
                    }
                    let a = a.clone();
                    view(&i, &a)
                }
                None => Value::Null,
            };
            self.save(&i);
            return Ok(picked(&got, account));
        }
        let key = new_key();
        let mut body = json!({ "token": token, "password": password, "publicKey": public_of(&key), "deviceName": self.device });
        if let Some(n) = name.map(text::js_trim).filter(|n| !n.is_empty()) {
            body["name"] = json!(n);
        }
        let got = self.request(host, "/api/join", "POST", Some(body), false).await?;
        let Some(signed) = Signed::from(&got) else {
            return Err(AccountError::new(502, "NOT_HOST", format!("{} didn't sign you in", host_name(host))));
        };
        let account = self.keep(host, key, signed).await;
        Ok(picked(&got, account))
    }

    /// Signs an account in again with this computer's key: the host's nonce, signed.
    pub async fn sign_in(&self, id: &str) -> Result<Value> {
        let (host, key) = {
            let i = self.lock();
            let a = find(&i, id)?;
            (s(a, "host").to_string(), i.keys.get(id).cloned())
        };
        let Some(key) = key else {
            return Err(AccountError::new(
                409,
                "NO_KEY",
                format!(
                    "This computer has lost its key for {}: add it again with an Add a device link from another computer, or ask the host's admin for a recovery link",
                    host_name(&host)
                ),
            ));
        };
        let challenge = self.request(&host, "/api/auth/challenge", "POST", Some(json!({})), false).await?;
        let nonce = challenge["nonce"].as_str().unwrap_or("").to_string();
        let signature = B64.encode(key.sign(format!("lanka-sign-in.{nonce}").as_bytes()).to_bytes());
        let got = match self
            .request(
                &host,
                "/api/auth/sign-in",
                "POST",
                Some(json!({ "publicKey": public_of(&key), "nonce": nonce, "signature": signature })),
                false,
            )
            .await
        {
            Ok(g) => g,
            Err(e) if e.status == 401 => {
                return Err(AccountError::new(
                    409,
                    "REVOKED",
                    format!(
                        "{} no longer knows this computer: add it again with an Add a device link, or ask the host's admin for a recovery link",
                        host_name(&host)
                    ),
                ));
            }
            Err(e) => return Err(e),
        };
        // The earlier engine reads the answer as it comes: missing fields read as empty
        let signed = Signed::from(&got).unwrap_or(Signed {
            token: got["token"].as_str().unwrap_or("").into(),
            user_id: got["user"]["id"].as_str().unwrap_or("").into(),
            user_name: got["user"]["name"].as_str().unwrap_or("").into(),
            device_id: None,
        });
        Ok(self.signed_in(id, signed).await)
    }

    /// Ends the session on the host (when it answers) and here; the account and its key stay.
    pub async fn sign_out(&self, id: &str) -> Result<Value> {
        let (host, token) = {
            let i = self.lock();
            let a = find(&i, id)?;
            (s(a, "host").to_string(), i.tokens.get(id).cloned())
        };
        if let Some(t) = token {
            self.end_at(&host, &t).await;
        }
        let mut i = self.lock();
        i.tokens.remove(id);
        i.offline.remove(id);
        let Some(at) = i.saved.iter().position(|a| s(a, "id") == id) else {
            return Err(AccountError::new(404, "NOT_FOUND", "No such account"));
        };
        let a = &mut i.saved[at];
        drop_key(a, "session");
        a.insert("reason".into(), json!("signed-out"));
        let a = a.clone();
        self.save(&i);
        Ok(view(&i, &a))
    }

    /// Forgets the account here; signed in, this computer is taken off it on the host first.
    pub async fn remove(&self, id: &str) -> Result<()> {
        let (host, signed, device) = {
            let i = self.lock();
            let a = find(&i, id)?;
            (
                s(a, "host").to_string(),
                i.tokens.contains_key(id),
                a.get("deviceId").and_then(Value::as_str).map(str::to_string),
            )
        };
        if signed && let Some(d) = device {
            let _ = self.request(&host, &format!("/api/devices/{}", encode(&d)), "DELETE", None, true).await;
        }
        if self.lock().tokens.contains_key(id) {
            self.sign_out(id).await?;
        }
        let mut i = self.lock();
        i.keys.remove(id);
        i.saved.retain(|a| s(a, "id") != id);
        self.save(&i);
        Ok(())
    }

    /// A live directory, using the saved account's origin. The host checks membership for every read.
    pub async fn team_members(&self, id: &str, team: &str) -> Result<Value> {
        let host = self.host_of(id)?;
        let got = self.request(&host, &format!("/api/teams/{}/members", encode(team)), "GET", None, true).await?;
        Ok(got["members"].clone())
    }

    // --- Devices ---

    /// Add a device: a link and password, 15 minutes, that add another computer to this account.
    pub async fn device_link(&self, id: &str) -> Result<Value> {
        let host = self.host_of(id)?;
        let made = self.request(&host, "/api/devices/invite", "POST", Some(json!({})), true).await?;
        Ok(json!({
            "url": format!("{host}/join/{}", made["token"].as_str().unwrap_or("")),
            "password": made["password"],
            "expiresAt": made["expiresAt"],
        }))
    }

    pub async fn devices(&self, id: &str) -> Result<Value> {
        let host = self.host_of(id)?;
        let here = self.lock().saved.iter().find(|a| s(a, "id") == id).and_then(|a| a.get("deviceId").cloned());
        let got = self.request(&host, "/api/devices", "GET", None, true).await?;
        let list = got["devices"].as_array().cloned().unwrap_or_default();
        Ok(Value::Array(
            list.into_iter()
                .map(|mut d| {
                    if here.is_some() && d.get("id") == here.as_ref() {
                        d["here"] = json!(true);
                    }
                    d
                })
                .collect(),
        ))
    }

    pub async fn revoke_device(&self, id: &str, device: &str) -> Result<()> {
        let (host, mine) = {
            let i = self.lock();
            let a = find(&i, id)?;
            (s(a, "host").to_string(), a.get("deviceId").and_then(Value::as_str).map(str::to_string))
        };
        if mine.as_deref() == Some(device) {
            return Err(AccountError::new(409, "HERE", "That is this computer: remove the account here instead"));
        }
        self.request(&host, &format!("/api/devices/{}", encode(device)), "DELETE", None, true).await?;
        Ok(())
    }

    /// At start: an ended session signs in again with its key (not one the person signed out of); one from before keys registers its key.
    pub async fn resume(&self) {
        self.resume_for(false).await;
    }
    pub(super) async fn resume_tunnel(&self) {
        self.resume_for(true).await;
    }
    async fn resume_for(&self, only_tunnel: bool) {
        let ids: Vec<String> = {
            let i = self.lock();
            i.saved
                .iter()
                .filter(|a| {
                    let id = s(a, "id");
                    (!only_tunnel || s(a, "host") == super::ssh::ORIGIN)
                        && !i.tokens.contains_key(id)
                        && i.keys.contains_key(id)
                        && s(a, "reason") != "signed-out"
                })
                .map(|a| s(a, "id").to_string())
                .collect()
        };
        futures_util::future::join_all(ids.iter().map(|id| self.sign_in(id))).await;
        self.register_keys().await;
    }

    /// A session from before device keys: this computer's key goes to the host now.
    async fn register_keys(&self) {
        let todo: Vec<(String, String)> = {
            let i = self.lock();
            i.saved
                .iter()
                .filter(|a| i.tokens.contains_key(s(a, "id")) && !i.keys.contains_key(s(a, "id")))
                .map(|a| (s(a, "id").to_string(), s(a, "host").to_string()))
                .collect()
        };
        for (id, host) in todo {
            let key = new_key();
            let body = json!({ "publicKey": public_of(&key), "deviceName": self.device });
            // Offline, or the host is older: tried again at the next start
            let Ok(got) = self.request(&host, "/api/devices", "POST", Some(body), true).await else {
                continue;
            };
            let mut i = self.lock();
            if let Some(a) = i.saved.iter_mut().find(|a| s(a, "id") == id) {
                a.insert("deviceId".into(), got["deviceId"].clone());
                if let Some(v) = &self.vault {
                    a.insert("key".into(), json!(v.seal(&key_text(&key))));
                }
            }
            i.keys.insert(id, key);
            self.save(&i);
        }
    }

    fn host_of(&self, id: &str) -> Result<String> {
        let i = self.lock();
        Ok(s(find(&i, id)?, "host").to_string())
    }

    /// A new account (or this host's again) with its key and first session.
    async fn keep(&self, host: &str, key: SigningKey, signed: Signed) -> Value {
        let id = {
            let mut i = self.lock();
            let at = match i.saved.iter().position(|a| s(a, "host") == host && s(a, "userId") == signed.user_id) {
                Some(at) => at,
                None => {
                    let mut a = Map::new();
                    a.insert("id".into(), json!(uuid::Uuid::new_v4().to_string()));
                    a.insert("host".into(), json!(host));
                    a.insert("name".into(), json!(signed.user_name));
                    a.insert("userId".into(), json!(signed.user_id));
                    a.insert("addedAt".into(), json!(db::iso_now()));
                    i.saved.push(a);
                    i.saved.len() - 1
                }
            };
            let sealed = self.vault.as_ref().map(|v| v.seal(&key_text(&key)));
            let a = &mut i.saved[at];
            match sealed {
                Some(k) => {
                    a.insert("key".into(), json!(k));
                }
                None => drop_key(a, "key"),
            }
            let id = s(a, "id").to_string();
            i.keys.insert(id.clone(), key);
            id
        };
        self.signed_in(&id, signed).await
    }

    async fn signed_in(&self, id: &str, signed: Signed) -> Value {
        let (host, old) = {
            let i = self.lock();
            let host = i.saved.iter().find(|a| s(a, "id") == id).map(|a| s(a, "host").to_string()).unwrap_or_default();
            (host, i.tokens.get(id).cloned())
        };
        if let Some(old) = old.filter(|o| *o != signed.token) {
            self.end_at(&host, &old).await;
        }
        {
            let mut i = self.lock();
            i.tokens.insert(id.to_string(), signed.token.clone());
            i.offline.remove(id);
            let sealed = self.vault.as_ref().map(|v| v.seal(&signed.token));
            if let Some(a) = i.saved.iter_mut().find(|a| s(a, "id") == id) {
                a.insert("name".into(), json!(signed.user_name));
                a.insert("userId".into(), json!(signed.user_id));
                a.insert("checkedAt".into(), json!(db::iso_now()));
                if let Some(d) = &signed.device_id {
                    a.insert("deviceId".into(), json!(d));
                }
                drop_key(a, "reason");
                match sealed {
                    Some(t) => {
                        a.insert("session".into(), json!(t));
                    }
                    None => drop_key(a, "session"),
                }
            }
        }
        let teams = self.teams_from(&host, &signed.token).await;
        let mut i = self.lock();
        let Some(a) = i.saved.iter_mut().find(|a| s(a, "id") == id) else {
            return Value::Null;
        };
        if let Some(t) = teams {
            a.insert("teams".into(), t);
        }
        let a = a.clone();
        self.save(&i);
        view(&i, &a)
    }

    /// The account's teams, from the host; None when it can't say (the last list stays).
    async fn teams_from(&self, host: &str, token: &str) -> Option<Value> {
        if !self.tunnel.available(host) {
            return None;
        }
        let res = self
            .client
            .get(format!("{host}/api/teams"))
            .bearer_auth(token)
            .timeout(CHECK)
            .send()
            .await
            .ok()?;
        if !res.status().is_success() {
            return None;
        }
        let v: Value = serde_json::from_slice(&res.bytes().await.ok()?).ok()?;
        v.get("teams").cloned()
    }

    // --- Talking to hosts ---

    /// Whether the session still holds: an ended one signs in again with the key, else out; no answer marks it offline.
    async fn check(&self, id: &str) {
        let (host, token) = {
            let i = self.lock();
            let Some(a) = i.saved.iter().find(|a| s(a, "id") == id) else { return };
            let Some(t) = i.tokens.get(id) else { return };
            (s(a, "host").to_string(), t.clone())
        };
        let asked = async {
            if !self.tunnel.available(&host) {
                return None;
            }
            let res = self
                .client
                .get(format!("{host}/api/auth/session"))
                .bearer_auth(&token)
                .timeout(CHECK)
                .send()
                .await
                .ok()?;
            let status = res.status().as_u16();
            if status >= 500 {
                return None;
            }
            let body: Value = res.bytes().await.ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(Value::Null);
            Some(status == 401 || !body.get("user").is_some_and(truthy))
        };
        let Some(ended) = asked.await else {
            self.lock().offline.insert(id.to_string());
            return;
        };
        {
            let mut i = self.lock();
            i.offline.remove(id);
            if let Some(a) = i.saved.iter_mut().find(|a| s(a, "id") == id) {
                a.insert("checkedAt".into(), json!(db::iso_now()));
            }
            if i.tokens.get(id) != Some(&token) {
                return;
            }
        }
        if ended {
            self.ended(id).await;
            return;
        }
        let teams = self.teams_from(&host, &token).await;
        let mut i = self.lock();
        if let (Some(t), Some(a)) = (teams, i.saved.iter_mut().find(|a| s(a, "id") == id)) {
            a.insert("teams".into(), t);
        }
        self.save(&i);
    }

    async fn end_at(&self, host: &str, token: &str) {
        if !self.tunnel.available(host) {
            return;
        }
        // Offline: the host ends it when it expires
        let _ = self
            .client
            .post(format!("{host}/api/auth/sign-out"))
            .bearer_auth(token)
            .header("content-type", "application/json")
            .header("origin", host)
            .body("{}")
            .timeout(CHECK)
            .send()
            .await;
    }

    /// A call to a host's HTTP API, as the account signed in there (`signed_in: false`: none). Host errors come back as
    /// AccountErrors with the host's words; an ended session signs the account out.
    pub async fn request(&self, host: &str, route: &str, method: &str, body: Option<Value>, signed_in: bool) -> Result<Value> {
        if !self.tunnel.available(host) {
            return Err(AccountError::new(502, "UNREACHABLE", "Reconnect the SSH tunnel in Settings → Accounts."));
        }
        let method = reqwest::Method::from_bytes(method.as_bytes()).unwrap_or(reqwest::Method::GET);
        let mut req = self.client.request(method, format!("{host}{route}")).header("origin", host).timeout(TIMEOUT);
        let mut account = None;
        if signed_in {
            let i = self.lock();
            let id = for_host(&i, host);
            let token = id.as_ref().and_then(|id| i.tokens.get(id)).cloned();
            let (Some(id), Some(token)) = (id, token) else {
                return Err(AccountError::new(409, "SIGN_IN", format!("Sign in to {} first", host_name(host))));
            };
            req = req.bearer_auth(token);
            account = Some(id);
        }
        if let Some(b) = body {
            req = req.header("content-type", "application/json").body(b.to_string());
        }
        let (status, got) = self.reach(host, req).await?;
        if status == 401
            && let Some(id) = account
        {
            self.ended(&id).await;
            return Err(AccountError::new(
                409,
                "SIGN_IN",
                format!("Your session on {} ended: sign in again", host_name(host)),
            ));
        }
        if !(200..300).contains(&status) {
            let code = match status {
                409 => "TAKEN",
                422 => "PASSWORD",
                429 => "LOCKED",
                _ => "HOST",
            };
            let message = got["error"]
                .as_str()
                .map_or_else(|| format!("{} answered {status}", host_name(host)), str::to_string);
            return Err(AccountError::new(if status >= 500 { 502 } else { status }, code, message));
        }
        Ok(got)
    }

    /// The signed-in account for a host, as the person sees it.
    pub fn account_at(&self, host: &str) -> Option<Value> {
        let i = self.lock();
        let id = for_host(&i, host)?;
        i.saved.iter().find(|a| s(a, "id") == id).map(|a| view(&i, a))
    }

    /// The status and JSON body (`{}` when it isn't JSON); a redirect or no answer can't reach the host.
    async fn reach(&self, host: &str, req: reqwest::RequestBuilder) -> Result<(u16, Value)> {
        let unreachable = |why: &str| AccountError::new(502, "UNREACHABLE", format!("Can't reach {}{why}", host_name(host)));
        let res = match req.send().await {
            Ok(r) if r.status().is_redirection() => return Err(unreachable("")),
            Ok(r) => r,
            Err(e) => {
                let mut chain = format!("{e:?}");
                let mut source = std::error::Error::source(&e);
                while let Some(s) = source {
                    chain.push_str(&s.to_string());
                    source = s.source();
                }
                let cert = chain.to_lowercase().contains("certificate");
                return Err(unreachable(if cert { ": its certificate isn't one this computer trusts" } else { "" }));
            }
        };
        let status = res.status().as_u16();
        let body = res
            .bytes()
            .await
            .ok()
            .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
            .filter(|v| !v.is_null())
            .unwrap_or_else(|| json!({}));
        Ok((status, body))
    }

    // --- The file ---

    fn save(&self, i: &Inner) {
        let v = json!({ "accounts": i.saved });
        let text = format!("{}\n", text::js_stringify_pretty(&v));
        let temp = self.file.with_extension("json.tmp");
        let wrote = (|| {
            use std::io::Write;
            let mut o = std::fs::OpenOptions::new();
            o.write(true).create(true).truncate(true);
            #[cfg(unix)]
            std::os::unix::fs::OpenOptionsExt::mode(&mut o, 0o600);
            o.open(&temp)?.write_all(text.as_bytes())?;
            #[cfg(unix)]
            std::fs::set_permissions(&temp, std::os::unix::fs::PermissionsExt::from_mode(0o600))?;
            std::fs::rename(&temp, &self.file)
        })();
        if let Err(e) = wrote {
            eprintln!("Saving the accounts failed: {e}");
        }
    }
}

fn truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::String(s) => !s.is_empty(),
        Value::Number(n) => n.as_f64().is_some_and(|f| f != 0.0),
        _ => true,
    }
}

fn encode(s: &str) -> String {
    s.bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
                (b as char).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect()
}

fn for_host(i: &Inner, host: &str) -> Option<String> {
    i.saved
        .iter()
        .find(|a| s(a, "host") == host && i.tokens.contains_key(s(a, "id")))
        .map(|a| s(a, "id").to_string())
}

fn find<'a>(i: &'a Inner, id: &str) -> Result<&'a Map<String, Value>> {
    i.saved
        .iter()
        .find(|a| s(a, "id") == id)
        .ok_or_else(|| AccountError::new(404, "NOT_FOUND", "No such account"))
}

fn view(i: &Inner, a: &Map<String, Value>) -> Value {
    let id = s(a, "id");
    let on = i.tokens.contains_key(id);
    let mut v = Map::new();
    for k in ["id", "host", "name", "userId"] {
        v.insert(k.into(), a.get(k).cloned().unwrap_or(Value::Null));
    }
    v.insert("key".into(), json!(i.keys.contains_key(id)));
    if let Some(t) = a.get("teams").filter(|t| truthy(t)) {
        v.insert("teams".into(), t.clone());
    }
    v.insert("state".into(), json!(if on { "signed-in" } else { "signed-out" }));
    if !on && let Some(r) = a.get("reason").filter(|r| truthy(r)) {
        v.insert("reason".into(), r.clone());
    }
    if on && i.offline.contains(id) {
        v.insert("offline".into(), json!(true));
    }
    v.insert("addedAt".into(), a.get("addedAt").cloned().unwrap_or(Value::Null));
    if let Some(c) = a.get("checkedAt").filter(|c| truthy(c)) {
        v.insert("checkedAt".into(), c.clone());
    }
    Value::Object(v)
}

fn read(file: &PathBuf) -> Vec<Map<String, Value>> {
    let Ok(t) = std::fs::read_to_string(file) else { return Vec::new() };
    let Ok(v) = serde_json::from_str::<Value>(&t) else { return Vec::new() };
    v.get("accounts")
        .and_then(Value::as_array)
        .map(|l| {
            l.iter()
                .filter_map(Value::as_object)
                .filter(|a| a.get("id").is_some_and(Value::is_string) && a.get("host").is_some_and(Value::is_string))
                .cloned()
                .collect()
        })
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seals_and_opens_as_node_does() {
        let v = Sealer::new(&[7u8; 32]).unwrap();
        let sealed = v.seal("a token");
        assert!(sealed.starts_with("v1.") && sealed.split('.').count() == 4);
        assert_eq!(v.open(&sealed).as_deref(), Some("a token"));
        assert_eq!(Sealer::new(&[8u8; 32]).unwrap().open(&sealed), None);
        assert_eq!(v.open("v2.a.b.c"), None);
        assert_eq!(v.open("nonsense"), None);
        assert!(Sealer::new(&[0u8; 31]).is_none());
        // Sealed by Node's createCipheriv('aes-256-gcm') with the key [7; 32]
        assert_eq!(v.open("v1.AAECAwQFBgcICQoL.TLhAyd-cQOMxZb9ir4jcjA.eaGdH3Zstw").as_deref(), Some("a token"));
    }

    #[test]
    fn keys_go_out_as_node_exports_them() {
        let k = new_key();
        let text = key_text(&k);
        assert_eq!(B64.decode(&text).unwrap().len(), 48);
        assert_eq!(key_from(&text).unwrap().as_bytes(), k.as_bytes());
        assert!(key_from("AAAA").is_none());
        assert_eq!(B64.decode(public_of(&k)).unwrap().len(), 32);
        // Node's export of the seed [9; 32] and its JWK `x`
        let node = SigningKey::from_bytes(&[9u8; 32]);
        assert_eq!(key_text(&node), "MC4CAQAwBQYDK2VwBCIEIAkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJ");
        assert_eq!(public_of(&node), "_RckOFqgx1tk-3jNYC-h2ZH96_drE8WO1wLqyDXp9hg");
    }

    #[test]
    fn addresses_as_people_type_them() {
        assert_eq!(host_address(" team.example.com ").unwrap(), "https://team.example.com");
        assert_eq!(host_address("https://Team.Example.com:443/x?y").unwrap(), "https://team.example.com");
        assert_eq!(host_address("http://127.0.0.1:3400").unwrap(), "http://127.0.0.1:3400");
        assert_eq!(host_address("http://a.localhost").unwrap(), "http://a.localhost");
        assert_eq!(host_address("http://[::1]:5").unwrap(), "http://[::1]:5");
        assert_eq!(
            host_address("http://team.example.com").unwrap_err().message,
            "A host needs HTTPS: use its https:// address"
        );
        assert_eq!(host_address("ftp://x").unwrap_err().message, "That isn't a host's address");
        assert_eq!(host_address("  ").unwrap_err().message, "Type the host's address");
        assert_eq!(host_name("https://a.b:8"), "a.b:8");
    }
}
