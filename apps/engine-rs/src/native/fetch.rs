//! Fetches by the engine (`base/preview.ts`'s `safeFetch`): public addresses only. Every name is resolved and checked when
//! connecting (so DNS rebinding can't slip through), an address in the link before it, and again on each redirect; a size
//! cap, an idle timeout and a whole-request one.

use reqwest::Url;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::sync::{Arc, OnceLock};
use std::time::Duration;

const BLOCKED_V4: [(Ipv4Addr, u8); 15] = [
    (Ipv4Addr::new(0, 0, 0, 0), 8),
    (Ipv4Addr::new(10, 0, 0, 0), 8),
    (Ipv4Addr::new(100, 64, 0, 0), 10),
    (Ipv4Addr::new(127, 0, 0, 0), 8),
    (Ipv4Addr::new(169, 254, 0, 0), 16),
    (Ipv4Addr::new(172, 16, 0, 0), 12),
    (Ipv4Addr::new(192, 0, 0, 0), 24),
    (Ipv4Addr::new(192, 0, 2, 0), 24),
    (Ipv4Addr::new(192, 88, 99, 0), 24),
    (Ipv4Addr::new(192, 168, 0, 0), 16),
    (Ipv4Addr::new(198, 18, 0, 0), 15),
    (Ipv4Addr::new(198, 51, 100, 0), 24),
    (Ipv4Addr::new(203, 0, 113, 0), 24),
    (Ipv4Addr::new(224, 0, 0, 0), 4),
    (Ipv4Addr::new(240, 0, 0, 0), 4),
];
const BLOCKED_V6: [(Ipv6Addr, u8); 9] = [
    (Ipv6Addr::new(0, 0, 0, 0, 0, 0, 0, 0), 96),
    (Ipv6Addr::new(0x64, 0xff9b, 1, 0, 0, 0, 0, 0), 48),
    (Ipv6Addr::new(0x100, 0, 0, 0, 0, 0, 0, 0), 64),
    (Ipv6Addr::new(0x2001, 0, 0, 0, 0, 0, 0, 0), 32),
    (Ipv6Addr::new(0x2001, 0xdb8, 0, 0, 0, 0, 0, 0), 32),
    (Ipv6Addr::new(0x2002, 0, 0, 0, 0, 0, 0, 0), 16),
    (Ipv6Addr::new(0xfc00, 0, 0, 0, 0, 0, 0, 0), 7),
    (Ipv6Addr::new(0xfe80, 0, 0, 0, 0, 0, 0, 0), 10),
    (Ipv6Addr::new(0xff00, 0, 0, 0, 0, 0, 0, 0), 8),
];

fn in_v4(a: Ipv4Addr, net: Ipv4Addr, bits: u8) -> bool {
    let mask = if bits == 0 { 0 } else { u32::MAX << (32 - bits) };
    u32::from(a) & mask == u32::from(net) & mask
}

fn in_v6(a: Ipv6Addr, net: Ipv6Addr, bits: u8) -> bool {
    let mask = if bits == 0 { 0 } else { u128::MAX << (128 - bits) };
    u128::from(a) & mask == u128::from(net) & mask
}

/// True for loopback, private, link-local, CGNAT, documentation, multicast and other non-public addresses (`isBlockedAddress`).
pub fn is_blocked(a: IpAddr) -> bool {
    match a {
        IpAddr::V4(v4) => BLOCKED_V4.iter().any(|(n, b)| in_v4(v4, *n, *b)),
        IpAddr::V6(v6) => {
            // IPv4-mapped (::ffff:a.b.c.d) and NAT64 (64:ff9b::a.b.c.d) carry an IPv4 address
            let s = v6.segments();
            if s[..6] == [0, 0, 0, 0, 0, 0xffff] || s[..6] == [0x64, 0xff9b, 0, 0, 0, 0] {
                return is_blocked(IpAddr::V4(Ipv4Addr::from(u128::from(v6) as u32)));
            }
            BLOCKED_V6.iter().any(|(n, b)| in_v6(v6, *n, *b))
        }
    }
}

#[derive(Debug, Clone)]
pub enum FetchError {
    /// A private address, credentials or another scheme (`BlockedError`).
    Blocked(String),
    Failed(String),
}

impl std::fmt::Display for FetchError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            FetchError::Blocked(m) | FetchError::Failed(m) => f.write_str(m),
        }
    }
}

impl std::error::Error for FetchError {}

pub struct Fetched {
    pub url: String,
    pub status: u16,
    pub content_type: String,
    pub body: Vec<u8>,
}

pub struct FetchOptions {
    pub max_bytes: usize,
    pub timeout: Duration,
    pub max_redirects: usize,
    /// Tests only: private addresses too (a local fixture server).
    pub allow_private: bool,
}

/// Resolves a name and refuses it when any address it gives is blocked (`guardedLookup`).
struct Guarded;

impl reqwest::dns::Resolve for Guarded {
    fn resolve(&self, name: reqwest::dns::Name) -> reqwest::dns::Resolving {
        let host = name.as_str().to_string();
        Box::pin(async move {
            let list: Vec<SocketAddr> = tokio::net::lookup_host((host.as_str(), 0)).await?.collect();
            if list.is_empty() || list.iter().any(|a| is_blocked(a.ip())) {
                return Err(Box::new(FetchError::Blocked(format!("{host} resolves to a private address"))) as Box<dyn std::error::Error + Send + Sync>);
            }
            Ok(Box::new(list.into_iter()) as reqwest::dns::Addrs)
        })
    }
}

/// Lanka's TLS: rustls on ring, which rustls 0.23.48 deprecates for lacking post-quantum key exchange.
#[allow(deprecated)]
pub fn ring_provider() -> rustls::crypto::CryptoProvider {
    rustls::crypto::ring::default_provider()
}

fn client(allow_private: bool, timeout: Duration) -> Result<reqwest::Client, FetchError> {
    static PROVIDER: OnceLock<()> = OnceLock::new();
    PROVIDER.get_or_init(|| {
        let _ = ring_provider().install_default();
    });
    let mut b = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .no_proxy()
        .connect_timeout(timeout)
        .read_timeout(timeout)
        .timeout(timeout * 3)
        .user_agent("Mozilla/5.0 (compatible; Lanka)");
    if !allow_private {
        b = b.dns_resolver(Arc::new(Guarded));
    }
    b.build().map_err(|e| FetchError::Failed(e.to_string()))
}

/// The error behind reqwest's, when it is the guard's.
fn blocked_in(e: &reqwest::Error) -> Option<FetchError> {
    let mut source: Option<&(dyn std::error::Error + 'static)> = Some(e);
    while let Some(s) = source {
        if let Some(f) = s.downcast_ref::<FetchError>() {
            return Some(f.clone());
        }
        source = s.source();
    }
    None
}

/// GET with the guard, a size cap and timeouts, following a few redirects and checking each hop. Past the cap, what fits.
pub async fn safe_fetch(raw: &str, opts: &FetchOptions) -> Result<Fetched, FetchError> {
    let mut url = Url::parse(raw).map_err(|_| FetchError::Failed("Invalid URL".into()))?;
    let client = client(opts.allow_private, opts.timeout)?;
    for _ in 0..=opts.max_redirects {
        if url.scheme() != "http" && url.scheme() != "https" {
            return Err(FetchError::Blocked("Only http and https links".into()));
        }
        if !url.username().is_empty() || url.password().is_some() {
            return Err(FetchError::Blocked("Links with credentials are not fetched".into()));
        }
        let ip = match url.host() {
            Some(url::Host::Ipv4(a)) => Some(IpAddr::V4(a)),
            Some(url::Host::Ipv6(a)) => Some(IpAddr::V6(a)),
            _ => None,
        };
        if let Some(ip) = ip
            && !opts.allow_private
            && is_blocked(ip)
        {
            return Err(FetchError::Blocked(format!("{ip} is a private address")));
        }
        let fail = |e: reqwest::Error| blocked_in(&e).unwrap_or_else(|| FetchError::Failed(e.to_string()));
        let mut res = client
            .get(url.clone())
            .header("accept", "text/html,application/xhtml+xml,image/*;q=0.9,*/*;q=0.5")
            .header("accept-language", "en")
            .send()
            .await
            .map_err(fail)?;
        let status = res.status().as_u16();
        if (300..400).contains(&status)
            && let Some(location) = res.headers().get("location").and_then(|l| l.to_str().ok())
        {
            url = url.join(location).map_err(|_| FetchError::Failed("Invalid URL".into()))?;
            continue;
        }
        let content_type = res.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
        let mut body = Vec::new();
        while let Some(chunk) = res.chunk().await.map_err(fail)? {
            if body.len() + chunk.len() > opts.max_bytes {
                body.extend_from_slice(&chunk[..opts.max_bytes - body.len()]);
                break;
            }
            body.extend_from_slice(&chunk);
        }
        return Ok(Fetched {
            url: url.to_string(),
            status,
            content_type,
            body,
        });
    }
    Err(FetchError::Failed("Too many redirects".into()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn private_addresses_are_blocked_as_preview_ts_has_them() {
        for a in [
            "127.0.0.1",
            "10.2.3.4",
            "100.64.0.1",
            "169.254.169.254",
            "172.31.255.255",
            "192.168.1.1",
            "224.0.0.1",
            "255.255.255.255",
            "0.0.0.0",
        ] {
            assert!(is_blocked(a.parse().unwrap()), "{a}");
        }
        for a in [
            "::1",
            "::",
            "fe80::1",
            "fd00::1",
            "ff02::1",
            "::ffff:127.0.0.1",
            "::ffff:7f00:1",
            "64:ff9b::a00:1",
            "2001:db8::1",
            "::127.0.0.1",
        ] {
            assert!(is_blocked(a.parse().unwrap()), "{a}");
        }
        for a in [
            "93.184.216.34",
            "8.8.8.8",
            "172.32.0.1",
            "2606:4700::1111",
            "::ffff:8.8.8.8",
            "64:ff9b::808:808",
        ] {
            assert!(!is_blocked(a.parse().unwrap()), "{a}");
        }
    }

    #[tokio::test]
    async fn refuses_before_connecting_and_by_name() {
        let opts = FetchOptions {
            max_bytes: 100,
            timeout: Duration::from_secs(2),
            max_redirects: 4,
            allow_private: false,
        };
        for (u, m) in [
            ("http://127.0.0.1:9/a", "127.0.0.1 is a private address"),
            ("http://[::1]:9/a", "::1 is a private address"),
            ("https://a:b@example.com/", "Links with credentials are not fetched"),
            ("ftp://example.com/", "Only http and https links"),
            ("http://localhost:9/a", "localhost resolves to a private address"),
        ] {
            match safe_fetch(u, &opts).await {
                Err(FetchError::Blocked(got)) => assert_eq!(got, m, "{u}"),
                other => panic!("{u}: {:?}", other.err()),
            }
        }
    }
}
