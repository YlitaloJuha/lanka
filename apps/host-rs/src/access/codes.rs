//! Secrets the host checks: invite passwords (short, said aloud; only an scrypt hash
//! kept, `s1.<salt>.<key>`), random tokens (only a SHA-256 kept), Ed25519 device keys and their sign-in signatures.

use crate::base::{b64url, from_b64url, random_bytes, sha256_hex};
use ed25519_dalek::{Signature, Verifier, VerifyingKey};
use subtle::ConstantTimeEq;
use tokio::sync::Semaphore;

/// Lower-case letters and digits that can't be mistaken for each other aloud or on screen (no 0 o 1 l i).
pub const CODE_ALPHABET: &[u8] = b"abcdefghjkmnpqrstuvwxyz23456789";
pub const CODE_LENGTH: usize = 8;

/// A new invite password: `abcd-efgh`.
pub fn new_code() -> String {
    let mut s = String::new();
    while s.len() < CODE_LENGTH {
        // Rejection sampling: no bias towards the first letters
        let [b] = random_bytes::<1>();
        let limit = 256 - 256 % CODE_ALPHABET.len();
        if (b as usize) < limit {
            s.push(CODE_ALPHABET[b as usize % CODE_ALPHABET.len()] as char);
        }
    }
    format!("{}-{}", &s[..4], &s[4..])
}

/// What a person typed, as the code it means: case, spaces and dashes aside.
pub fn normal_code(typed: &str) -> String {
    typed.to_lowercase().chars().filter(|c| !c.is_whitespace() && *c != '-').collect()
}

fn derive(code: &str, salt: &[u8]) -> Vec<u8> {
    // Node's scrypt with N = 2^15, r = 8, p = 1, 32 bytes
    let params = scrypt::Params::new(15, 8, 1, 32).expect("scrypt params");
    let mut out = vec![0u8; 32];
    scrypt::scrypt(normal_code(code).as_bytes(), salt, &params, &mut out).expect("scrypt");
    out
}

/// scrypt takes 32 MiB and tens of milliseconds a time: at most this many run at once, so a burst of tries waits instead.
static HASHING: Semaphore = Semaphore::const_new(2);

/// Runs one scrypt off the async threads, in turn.
async fn in_turn<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> T {
    let _turn = HASHING.acquire().await.expect("the hashing semaphore stays open");
    tokio::task::spawn_blocking(f).await.expect("hashing")
}

/// `s1.<salt>.<key>`, scrypt.
pub async fn hash_code(code: String) -> String {
    in_turn(move || hash_now(&code)).await
}

pub async fn code_matches(stored: String, typed: String) -> bool {
    in_turn(move || matches_now(&stored, &typed)).await
}

fn hash_now(code: &str) -> String {
    let salt = random_bytes::<16>();
    format!("s1.{}.{}", b64url(&salt), b64url(&derive(code, &salt)))
}

fn matches_now(stored: &str, typed: &str) -> bool {
    let mut parts = stored.split('.');
    let (Some("s1"), Some(salt), Some(key)) = (parts.next(), parts.next(), parts.next()) else {
        return false;
    };
    if salt.is_empty() || key.is_empty() || crate::base::js_len(typed) > 64 {
        return false;
    }
    let (Some(salt), Some(want)) = (from_b64url(salt), from_b64url(key)) else {
        return false;
    };
    let got = derive(typed, &salt);
    got.len() == want.len() && bool::from(got.ct_eq(&want))
}

// --- Tokens ---

pub fn new_token() -> String {
    b64url(&random_bytes::<32>())
}

pub fn token_hash(token: &str) -> String {
    sha256_hex(token.as_bytes())
}

// --- Device keys ---

/// What a device signs to sign in: the host's nonce, in a frame of Lanka's own.
pub fn sign_in_message(nonce: &str) -> Vec<u8> {
    format!("lanka-sign-in.{nonce}").into_bytes()
}

fn b64url_chars(s: &str, len: usize) -> bool {
    s.len() == len && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn key_of(text: &str) -> Option<VerifyingKey> {
    if !b64url_chars(text, 43) {
        return None;
    }
    let raw: [u8; 32] = from_b64url(text)?.try_into().ok()?;
    VerifyingKey::from_bytes(&raw).ok()
}

/// A raw Ed25519 public key, base64url; None when it isn't one.
pub fn public_key_of(text: Option<&str>) -> Option<String> {
    let text = text?;
    key_of(text).map(|_| text.to_string())
}

pub fn signature_valid(public_key: &str, nonce: &str, signature: Option<&str>) -> bool {
    let Some(sig) = signature.filter(|s| b64url_chars(s, 86)) else { return false };
    let (Some(key), Some(sig)) = (key_of(public_key), from_b64url(sig)) else {
        return false;
    };
    let Ok(sig) = Signature::from_slice(&sig) else { return false };
    key.verify(&sign_in_message(nonce), &sig).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};

    #[test]
    fn invite_passwords() {
        let code = new_code();
        assert_eq!(code.len(), 9);
        assert!(code.chars().all(|c| c == '-' || CODE_ALPHABET.contains(&(c as u8))));
        let hash = hash_now(&code);
        assert!(hash.starts_with("s1."));
        assert!(matches_now(&hash, &code.to_uppercase().replace('-', " ")));
        assert!(!matches_now(&hash, "abcd-efgh"));
        assert!(!matches_now("s2.x.y", &code));
    }

    #[test]
    fn a_node_made_invite_hash_matches() {
        // node -e "const c=require('crypto');const s=Buffer.from('0123456789abcdef');console.log('s1.'+s.toString('base64url')+'.'+c.scryptSync('abcdefgh',s,32,{N:32768,r:8,p:1,maxmem:64*1024*1024}).toString('base64url'))"
        let node = "s1.MDEyMzQ1Njc4OWFiY2RlZg.eNlEZmAlkcAbNEysHvHihwLkP6piyF7sGome8ux2bwQ";
        assert_eq!(hash_with_salt("abcd-efgh", b"0123456789abcdef"), node);
        assert!(matches_now(node, "ABCD-EFGH"));
    }

    fn hash_with_salt(code: &str, salt: &[u8]) -> String {
        format!("s1.{}.{}", b64url(salt), b64url(&derive(code, salt)))
    }

    #[test]
    fn device_keys_and_signatures() {
        let key = SigningKey::from_bytes(&[7u8; 32]);
        let public = b64url(key.verifying_key().as_bytes());
        assert_eq!(public_key_of(Some(&public)), Some(public.clone()));
        assert_eq!(public_key_of(Some("short")), None);
        let sig = b64url(&key.sign(&sign_in_message("n1")).to_bytes());
        assert!(signature_valid(&public, "n1", Some(&sig)));
        assert!(!signature_valid(&public, "n2", Some(&sig)));
        assert!(!signature_valid(&public, "n1", None));
    }
}
