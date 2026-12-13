//! Git hosts: one row per host anyone linked a repository on or added (every kind alike, github.com too). A host's token is sealed
//! (`Sealer`, the key's own HKDF branch, as `base/secrets.ts`) and never leaves the engine.

use super::gitcore::{self as core, kind_label};
use crate::native::Engine;
use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD as B64;
use rusqlite::{OptionalExtension, params};
use sha2::{Digest, Sha256};
use std::net::IpAddr;

#[derive(Debug)]
pub struct HostError(pub String, pub u16);

pub const REGISTERED_KINDS: [&str; 5] = ["github", "gitlab", "gitea", "forgejo", "git"];

#[derive(Debug, Clone)]
pub struct HostRow {
    pub id: String,
    pub kind: String,
    pub name: String,
    pub web_base: String,
    pub api_base: Option<String>,
    pub secret: Option<String>,
    pub added_by: String,
    pub added_at: String,
}

fn hmac(key: &[u8], data: &[u8]) -> [u8; 32] {
    let mut k = key.to_vec();
    if k.len() > 64 {
        k = Sha256::digest(&k).to_vec();
    }
    k.resize(64, 0);
    let ipad: Vec<u8> = k.iter().map(|b| b ^ 0x36).collect();
    let opad: Vec<u8> = k.iter().map(|b| b ^ 0x5c).collect();
    let inner = Sha256::digest([ipad.as_slice(), data].concat());
    Sha256::digest([opad.as_slice(), inner.as_slice()].concat()).into()
}

/// `new Sealer(root, purpose)`: AES-256-GCM under an HKDF-SHA256 key (salt `lanka`, info `purpose`).
pub struct Sealer(Aes256Gcm);

impl Sealer {
    pub fn new(root: &str, purpose: &str) -> Sealer {
        let prk = hmac(b"lanka", root.as_bytes());
        let okm = hmac(&prk, &[purpose.as_bytes(), &[1u8]].concat());
        Sealer(Aes256Gcm::new_from_slice(&okm).expect("32 bytes"))
    }

    pub fn seal(&self, plain: &str) -> String {
        let mut iv = [0u8; 12];
        getrandom::fill(&mut iv).expect("random bytes");
        let mut out = self.0.encrypt(Nonce::from_slice(&iv), plain.as_bytes()).expect("sealed");
        let tag = out.split_off(out.len() - 16);
        format!("v1.{}", B64.encode([iv.as_slice(), tag.as_slice(), out.as_slice()].concat()))
    }

    pub fn open(&self, sealed: &str) -> Option<String> {
        let raw = B64.decode(sealed.strip_prefix("v1.")?).ok()?;
        if raw.len() < 28 {
            return None;
        }
        let mut body = raw[28..].to_vec();
        body.extend_from_slice(&raw[12..28]);
        String::from_utf8(self.0.decrypt(Nonce::from_slice(&raw[..12]), body.as_slice()).ok()?).ok()
    }
}

/// `isOffLimitsAddress`: this machine, link-local, multicast and reserved addresses.
pub fn off_limits(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(a) => {
            let o = a.octets();
            o[0] == 0 || o[0] == 127 || (o[0] == 169 && o[1] == 254) || o[0] >= 224
        }
        IpAddr::V6(a) => {
            let s = a.segments();
            if s[..6] == [0, 0, 0, 0, 0, 0xffff] || s[..6] == [0x64, 0xff9b, 0, 0, 0, 0] {
                return off_limits(IpAddr::V4(std::net::Ipv4Addr::from(u128::from(a) as u32)));
            }
            s[..6] == [0, 0, 0, 0, 0, 0] || (s[0] & 0xffc0) == 0xfe80 || (s[0] & 0xff00) == 0xff00
        }
    }
}

fn host_of(r: &rusqlite::Row) -> rusqlite::Result<HostRow> {
    Ok(HostRow {
        id: r.get("id")?,
        kind: r.get("kind")?,
        name: r.get("name")?,
        web_base: r.get("web_base")?,
        api_base: r.get("api_base")?,
        secret: r.get("secret")?,
        added_by: r.get("added_by")?,
        added_at: r.get("added_at")?,
    })
}

fn name_of(input: &str) -> String {
    input.split_whitespace().collect::<Vec<_>>().join(" ")
}

impl Engine {
    pub fn git_sealer(&self) -> Sealer {
        Sealer::new(&self.key, "lanka/git-board-tokens")
    }

    pub fn git_hosts(&self) -> Vec<HostRow> {
        let db = self.db.lock().expect("db");
        let mut st = db.prepare("SELECT * FROM git_host ORDER BY name COLLATE NOCASE").expect("a query");
        st.query_map([], host_of).expect("rows").flatten().collect()
    }

    pub fn git_host(&self, id: Option<&str>) -> Option<HostRow> {
        let id = id?;
        self.db
            .lock()
            .expect("db")
            .query_row("SELECT * FROM git_host WHERE id = ?1", [id], host_of)
            .optional()
            .ok()
            .flatten()
    }

    pub fn git_host_token(&self, id: Option<&str>) -> Option<String> {
        let secret = self.git_host(id)?.secret?;
        self.git_sealer().open(&secret)
    }

    /// Projects linking a repo on it.
    pub fn git_host_links(&self, id: &str) -> i64 {
        let db = self.db.lock().expect("db");
        db.query_row(
            "SELECT COUNT(*) FROM project_repo WHERE host_id = ?1 AND project_id NOT LIKE 'probe:%'",
            [id],
            |r| r.get(0),
        )
        .unwrap_or(0)
    }

    fn git_address(&self, input: &str, what: &str) -> Result<String, HostError> {
        let base = core::normalise_web_base(input).ok_or_else(|| HostError(format!("Write the {what} as https://host or https://host/path."), 400))?;
        let u = url::Url::parse(&base).map_err(|_| HostError(format!("Write the {what} as https://host or https://host/path."), 400))?;
        let host = u.host_str().unwrap_or("").trim_start_matches('[').trim_end_matches(']').to_string();
        let local = host == "localhost" || host.ends_with(".localhost") || host.parse::<IpAddr>().is_ok_and(off_limits);
        if self.config.git_loopback && local {
            return Ok(base);
        }
        if u.scheme() != "https" {
            return Err(HostError("Lanka talks to Git hosts over HTTPS only.".into(), 400));
        }
        if local {
            return Err(HostError(
                format!("Lanka doesn't call {host}: this machine and link-local addresses are off limits."),
                400,
            ));
        }
        Ok(base)
    }

    fn git_api_address(&self, kind: &str, web_base: &str, input: Option<&str>) -> Result<Option<String>, HostError> {
        let Some(input) = input.map(crate::native::text::js_trim).filter(|i| !i.is_empty()) else {
            return Ok(None);
        };
        if kind == "git" {
            return Err(HostError(format!("{} hosts have no API address.", kind_label("git")), 400));
        }
        let api = self.git_address(input, "API address")?;
        let (a, w) = (crate::config::origin_of(&api), crate::config::origin_of(web_base));
        if a != w {
            return Err(HostError(format!("The API address must be on {w}."), 400));
        }
        Ok(Some(api))
    }

    fn git_host_name(&self, input: &str, own: Option<&str>) -> Result<String, HostError> {
        let name = name_of(input);
        if name.is_empty() || name.encode_utf16().count() > 60 {
            return Err(HostError("Give the host a name of up to 60 characters.".into(), 400));
        }
        let lower = name.to_lowercase();
        if self.git_hosts().iter().any(|h| Some(h.id.as_str()) != own && h.name.to_lowercase() == lower) {
            return Err(HostError(format!("Another host is called {name}."), 409));
        }
        Ok(name)
    }

    pub fn git_host_add(&self, kind: &str, name: &str, web_base: &str, api_base: Option<&str>, token: Option<&str>, by: &str) -> Result<HostRow, HostError> {
        if !REGISTERED_KINDS.contains(&kind) {
            return Err(HostError("Pick GitHub, GitLab, Gitea, Forgejo or plain Git.".into(), 400));
        }
        let web = self.git_address(web_base, "web address")?;
        if let Some(same) = self.git_hosts().into_iter().find(|h| h.web_base == web) {
            return Err(HostError(format!("Lanka already knows this host as {}.", same.name), 409));
        }
        let row = HostRow {
            id: uuid::Uuid::new_v4().to_string(),
            kind: kind.into(),
            name: if name_of(name).is_empty() {
                self.git_host_default_name(kind, &web)
            } else {
                self.git_host_name(name, None)?
            },
            web_base: web.clone(),
            api_base: self.git_api_address(kind, &web, api_base)?,
            secret: token
                .map(crate::native::text::js_trim)
                .filter(|t| !t.is_empty())
                .map(|t| self.git_sealer().seal(t)),
            added_by: by.into(),
            added_at: crate::native::db::iso_now(),
        };
        self.db
            .lock()
            .expect("db")
            .execute(
                "INSERT INTO git_host (id, kind, name, web_base, api_base, secret, added_by, added_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![row.id, row.kind, row.name, row.web_base, row.api_base, row.secret, row.added_by, row.added_at],
            )
            .map_err(|e| HostError(e.to_string(), 500))?;
        Ok(row)
    }

    /// A name for a host added without one: the kind's own at its home address, else the address; numbered when taken.
    fn git_host_default_name(&self, kind: &str, web: &str) -> String {
        let bare = web.trim_start_matches("https://").trim_start_matches("http://");
        let base = match (kind, bare) {
            ("github", "github.com") | ("gitlab", "gitlab.com") => kind_label(kind).to_string(),
            _ => bare.chars().take(56).collect(),
        };
        let taken: Vec<String> = self.git_hosts().into_iter().map(|h| h.name.to_lowercase()).collect();
        (1..)
            .map(|n| if n == 1 { base.clone() } else { format!("{base} {n}") })
            .find(|n| !taken.contains(&n.to_lowercase()))
            .expect("a free name")
    }

    /// The host at this address (any kind); added when nobody has used it yet. True when this call made it.
    pub fn git_host_ensure(&self, kind: &str, web_base: &str, by: &str) -> Result<(HostRow, bool), HostError> {
        let web = self.git_address(web_base, "web address")?;
        if let Some(same) = self.git_hosts().into_iter().find(|h| h.web_base == web) {
            return Ok((same, false));
        }
        Ok((self.git_host_add(kind, "", &web, None, None, by)?, true))
    }

    /// The row and what changed, in words for the audit log.
    pub fn git_host_update(&self, id: &str, name: Option<&str>, api_base: Option<&str>, token: Option<&str>) -> Result<(HostRow, Vec<String>), HostError> {
        let mut row = self.git_host(Some(id)).ok_or_else(|| HostError("No such Git host".into(), 404))?;
        let mut changed = vec![];
        if let Some(n) = name
            && crate::native::text::js_trim(n) != row.name
        {
            row.name = self.git_host_name(n, Some(id))?;
            changed.push("name".to_string());
        }
        if let Some(a) = api_base {
            let api = self.git_api_address(&row.kind, &row.web_base, Some(a))?;
            if api != row.api_base {
                changed.push("API address".into());
            }
            row.api_base = api;
        }
        if let Some(t) = token {
            let t = crate::native::text::js_trim(t);
            changed.push(
                if !t.is_empty() {
                    if row.secret.is_some() { "token replaced" } else { "token set" }
                } else {
                    "token removed"
                }
                .to_string(),
            );
            row.secret = (!t.is_empty()).then(|| self.git_sealer().seal(t));
        }
        self.db
            .lock()
            .expect("db")
            .execute(
                "UPDATE git_host SET name = ?1, api_base = ?2, secret = ?3 WHERE id = ?4",
                params![row.name, row.api_base, row.secret, id],
            )
            .map_err(|e| HostError(e.to_string(), 500))?;
        Ok((row, changed))
    }

    pub fn git_host_remove(&self, id: &str) -> Result<(), HostError> {
        let row = self.git_host(Some(id)).ok_or_else(|| HostError("No such Git host".into(), 404))?;
        let n = self.git_host_links(id);
        if n > 0 {
            return Err(HostError(
                format!(
                    "{} a repository on {}. Unlink {} first.",
                    if n == 1 {
                        "A project links".to_string()
                    } else {
                        format!("{n} projects link")
                    },
                    row.name,
                    if n == 1 { "it" } else { "them" }
                ),
                409,
            ));
        }
        self.db
            .lock()
            .expect("db")
            .execute("DELETE FROM git_host WHERE id = ?1", [id])
            .map_err(|e| HostError(e.to_string(), 500))?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_sealed_token_opens_only_under_its_own_key_and_purpose() {
        let s = Sealer::new("root", "lanka/git-board-tokens");
        let sealed = s.seal("github_pat_x");
        assert!(sealed.starts_with("v1."));
        assert_eq!(s.open(&sealed).as_deref(), Some("github_pat_x"));
        assert!(Sealer::new("root", "other").open(&sealed).is_none());
        assert!(Sealer::new("else", "lanka/git-board-tokens").open(&sealed).is_none());
        assert!(s.open("v1.AAAA").is_none());
    }

    #[test]
    fn this_machine_and_link_local_addresses_are_off_limits() {
        for a in ["127.0.0.1", "0.0.0.0", "169.254.1.1", "224.0.0.1", "::1", "::ffff:127.0.0.1", "fe80::1"] {
            assert!(off_limits(a.parse().unwrap()), "{a}");
        }
        assert!(!off_limits("10.0.0.5".parse().unwrap()));
        assert!(!off_limits("93.184.216.34".parse().unwrap()));
    }
}
