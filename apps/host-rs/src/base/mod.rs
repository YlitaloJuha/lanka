//! What every section uses: settings, the database, the folder lock, times, ids, limits and request checks.

pub mod config;
pub mod db;
pub mod guard;
pub mod lock;
pub mod origin;

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use sha2::{Digest, Sha256};

/// Input limits shared with core's `LIMITS` (packages/core/src/base/limits.ts).
pub mod limits {
    pub const TITLE: usize = 200;
    pub const ID: usize = 80;
    pub const EMAIL: usize = 254;
    pub const FILE_BYTES: u64 = 100_000_000;
}

/// Now as JavaScript's `toISOString()` writes it: `2026-12-01T10:20:30.123Z`.
pub fn now_iso() -> String {
    iso(now_ms())
}

pub fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

pub fn iso(ms: i64) -> String {
    chrono::DateTime::from_timestamp_millis(ms)
        .unwrap_or_default()
        .format("%Y-%m-%dT%H:%M:%S%.3fZ")
        .to_string()
}

/// `Date.parse` for the ISO times the host writes (and RFC 3339 generally); None when it isn't one.
pub fn parse_ms(s: &str) -> Option<i64> {
    chrono::DateTime::parse_from_rfc3339(s).ok().map(|d| d.timestamp_millis())
}

/// core `newId`: an upper-case random UUID.
pub fn new_id() -> String {
    uuid::Uuid::new_v4().to_string().to_uppercase()
}

/// core `isSafeId`: letters, digits, - and _, 1 to 80.
pub fn is_safe_id(v: &str) -> bool {
    !v.is_empty() && v.len() <= limits::ID && v.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

pub fn random_bytes<const N: usize>() -> [u8; N] {
    let mut buf = [0u8; N];
    getrandom::fill(&mut buf).expect("the system's random source");
    buf
}

pub fn b64url(bytes: &[u8]) -> String {
    URL_SAFE_NO_PAD.encode(bytes)
}

pub fn from_b64url(text: &str) -> Option<Vec<u8>> {
    URL_SAFE_NO_PAD.decode(text.trim_end_matches('=')).ok()
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

/// JavaScript's `String.length`: UTF-16 code units.
pub fn js_len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// `s.trim()` as JavaScript trims (whitespace and line terminators).
pub fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}
