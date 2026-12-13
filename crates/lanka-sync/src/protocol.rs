//! lib0's encoding and Hocuspocus's message types: every frame on `/sync` starts with its doc's address (a var string: the doc name,
//! or `name\0session` from session-aware providers), then a var uint type.

/// Hocuspocus's `MessageType` (@hocuspocus/server 4.x).
pub mod kind {
    pub const SYNC: u64 = 0;
    pub const AWARENESS: u64 = 1;
    pub const AUTH: u64 = 2;
    pub const QUERY_AWARENESS: u64 = 3;
    pub const SYNC_REPLY: u64 = 4;
    pub const STATELESS: u64 = 5;
    pub const BROADCAST_STATELESS: u64 = 6;
    pub const CLOSE: u64 = 7;
    pub const SYNC_STATUS: u64 = 8;
}

/// y-protocols' sync steps.
pub mod step {
    pub const ONE: u64 = 0;
    pub const TWO: u64 = 1;
    pub const UPDATE: u64 = 2;
}

/// @hocuspocus/common's `AuthMessageType`.
pub mod auth {
    pub const TOKEN: u64 = 0;
    pub const PERMISSION_DENIED: u64 = 1;
    pub const AUTHENTICATED: u64 = 2;
}

#[derive(Debug, Clone, PartialEq)]
pub struct DecodeError;

impl std::fmt::Display for DecodeError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("a frame that isn't lib0")
    }
}

pub struct Decoder<'a> {
    buf: &'a [u8],
    pub pos: usize,
}

impl<'a> Decoder<'a> {
    pub fn new(buf: &'a [u8]) -> Self {
        Self { buf, pos: 0 }
    }

    pub fn has_content(&self) -> bool {
        self.pos < self.buf.len()
    }

    pub fn var_uint(&mut self) -> Result<u64, DecodeError> {
        let mut num: u64 = 0;
        let mut mult: u64 = 1;
        loop {
            let b = *self.buf.get(self.pos).ok_or(DecodeError)? as u64;
            self.pos += 1;
            num = (b & 0x7f).checked_mul(mult).and_then(|n| num.checked_add(n)).ok_or(DecodeError)?;
            mult = mult.checked_mul(128).ok_or(DecodeError)?;
            if b < 0x80 {
                return Ok(num);
            }
            if num > (1u64 << 53) {
                return Err(DecodeError);
            }
        }
    }

    pub fn var_bytes(&mut self) -> Result<&'a [u8], DecodeError> {
        let len = self.var_uint()? as usize;
        let end = self.pos.checked_add(len).filter(|e| *e <= self.buf.len()).ok_or(DecodeError)?;
        let out = &self.buf[self.pos..end];
        self.pos = end;
        Ok(out)
    }

    pub fn var_string(&mut self) -> Result<String, DecodeError> {
        Ok(String::from_utf8_lossy(self.var_bytes()?).into_owned())
    }

    pub fn rest(&self) -> &'a [u8] {
        &self.buf[self.pos..]
    }
}

#[derive(Default)]
pub struct Encoder {
    pub buf: Vec<u8>,
}

impl Encoder {
    pub fn new() -> Self {
        Self::default()
    }

    /// A frame for this address.
    pub fn to(address: &str) -> Self {
        let mut e = Self::new();
        e.var_string(address);
        e
    }

    pub fn var_uint(&mut self, mut n: u64) -> &mut Self {
        while n > 0x7f {
            self.buf.push(0x80 | (n & 0x7f) as u8);
            n >>= 7;
        }
        self.buf.push(n as u8);
        self
    }

    pub fn var_bytes(&mut self, b: &[u8]) -> &mut Self {
        self.var_uint(b.len() as u64);
        self.buf.extend_from_slice(b);
        self
    }

    pub fn var_string(&mut self, s: &str) -> &mut Self {
        self.var_bytes(s.as_bytes())
    }

    pub fn done(&mut self) -> Vec<u8> {
        std::mem::take(&mut self.buf)
    }
}

// --- Frames the host sends ---

pub fn authenticated(address: &str, read_only: bool) -> Vec<u8> {
    Encoder::to(address)
        .var_uint(kind::AUTH)
        .var_uint(auth::AUTHENTICATED)
        .var_string(if read_only { "readonly" } else { "read-write" })
        .done()
}

pub fn permission_denied(address: &str, reason: &str) -> Vec<u8> {
    Encoder::to(address)
        .var_uint(kind::AUTH)
        .var_uint(auth::PERMISSION_DENIED)
        .var_string(reason)
        .done()
}

pub fn sync_step1(address: &str, state_vector: &[u8]) -> Vec<u8> {
    Encoder::to(address).var_uint(kind::SYNC).var_uint(step::ONE).var_bytes(state_vector).done()
}

pub fn sync_step2(address: &str, update: &[u8]) -> Vec<u8> {
    Encoder::to(address).var_uint(kind::SYNC).var_uint(step::TWO).var_bytes(update).done()
}

pub fn sync_update(address: &str, update: &[u8]) -> Vec<u8> {
    Encoder::to(address).var_uint(kind::SYNC).var_uint(step::UPDATE).var_bytes(update).done()
}

pub fn sync_status(address: &str, saved: bool) -> Vec<u8> {
    Encoder::to(address).var_uint(kind::SYNC_STATUS).var_uint(saved as u64).done()
}

pub fn awareness(address: &str, update: &[u8]) -> Vec<u8> {
    Encoder::to(address).var_uint(kind::AWARENESS).var_bytes(update).done()
}

pub fn close(address: &str, reason: &str) -> Vec<u8> {
    Encoder::to(address).var_uint(kind::CLOSE).var_string(reason).done()
}

/// The doc name in an address (`name\0session` → `name`).
pub fn doc_name_of(address: &str) -> &str {
    address.split('\0').next().unwrap_or(address)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn var_uints_round_trip_as_lib0_writes_them() {
        for n in [0u64, 1, 127, 128, 300, 1 << 32, (1 << 53) - 1] {
            let mut e = Encoder::new();
            e.var_uint(n);
            assert_eq!(Decoder::new(&e.buf).var_uint().unwrap(), n);
        }
        let mut e = Encoder::new();
        e.var_uint(300);
        assert_eq!(e.buf, [0xac, 0x02]);
        assert!(Decoder::new(&[0x80]).var_uint().is_err());
    }

    #[test]
    fn a_var_uint_past_64_bits_is_an_error_not_a_panic() {
        let mut b = vec![0x80u8; 9];
        b.push(0x02);
        assert!(Decoder::new(&b).var_uint().is_err());
    }

    #[test]
    fn frames() {
        let f = close("canvas:p:c\0s1", "Signed out");
        let mut d = Decoder::new(&f);
        assert_eq!(d.var_string().unwrap(), "canvas:p:c\0s1");
        assert_eq!(d.var_uint().unwrap(), kind::CLOSE);
        assert_eq!(d.var_string().unwrap(), "Signed out");
        assert!(!d.has_content());
        assert_eq!(doc_name_of("a\0b"), "a");
    }
}
