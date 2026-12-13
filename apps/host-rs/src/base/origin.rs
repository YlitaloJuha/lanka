//! core `lankaOrigin` and `fromOwnOrigin`: a browser's write or socket must come from the host's own address; engines send no Origin.
//! And the caller's address for the lockout: the team's proxy on this machine passes it in X-Forwarded-For.

use axum::http::HeaderMap;
use std::net::IpAddr;

fn first(h: &HeaderMap, name: &str) -> Option<String> {
    let v = h.get(name)?.to_str().ok()?;
    let f = v.split(',').next()?.trim();
    Some(f.to_string())
}

/// The origin the browser used, honouring a proxy's X-Forwarded-* headers.
pub fn lanka_origin(h: &HeaderMap) -> Option<String> {
    let host = first(h, "x-forwarded-host").or_else(|| first(h, "host"))?;
    let proto = first(h, "x-forwarded-proto").unwrap_or_else(|| "http".into());
    let proto = match proto.as_str() {
        "ws" => "http".to_string(),
        "wss" => "https".to_string(),
        _ => proto,
    };
    Some(format!("{proto}://{host}"))
}

/// No Origin (not a browser) or Lanka's own; `public` adds the configured public address (already an origin).
pub fn from_own_origin(h: &HeaderMap, public: Option<&str>) -> bool {
    let Some(origin) = first(h, "origin") else { return true };
    if origin.is_empty() {
        return true;
    }
    if origin == "null" {
        return false;
    }
    Some(&origin) == lanka_origin(h).as_ref() || public.is_some_and(|p| p == origin)
}

fn trusted(ip: &IpAddr) -> bool {
    ip.is_loopback()
}

/// Fastify's `req.ip` with `trustProxy: ['127.0.0.1', '::1']`: from a proxy on this machine, the nearest untrusted X-Forwarded-For hop.
pub fn caller_of(peer: IpAddr, h: &HeaderMap) -> String {
    let peer = match peer {
        IpAddr::V6(v6) => v6.to_ipv4_mapped().map(IpAddr::V4).unwrap_or(IpAddr::V6(v6)),
        v4 => v4,
    };
    if !trusted(&peer) {
        return peer.to_string();
    }
    let hops: Vec<String> = h
        .get_all("x-forwarded-for")
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(',').map(|s| s.trim().to_string()).collect::<Vec<_>>())
        .filter(|s| !s.is_empty())
        .collect();
    let mut last = peer.to_string();
    for hop in hops.iter().rev() {
        last = hop.clone();
        match hop.parse::<IpAddr>() {
            Ok(ip) if trusted(&ip) => continue,
            _ => return hop.clone(),
        }
    }
    last
}

#[cfg(test)]
mod tests {
    use super::*;

    fn headers(pairs: &[(&'static str, &str)]) -> HeaderMap {
        let mut h = HeaderMap::new();
        for (k, v) in pairs {
            h.append(*k, v.parse().unwrap());
        }
        h
    }

    #[test]
    fn origins() {
        assert!(from_own_origin(&headers(&[("host", "a:1")]), None));
        assert!(from_own_origin(&headers(&[("host", "a:1"), ("origin", "http://a:1")]), None));
        assert!(!from_own_origin(&headers(&[("host", "a:1"), ("origin", "http://b:1")]), None));
        assert!(!from_own_origin(&headers(&[("host", "a:1"), ("origin", "null")]), None));
        assert!(from_own_origin(
            &headers(&[("host", "a:1"), ("origin", "https://l.example")]),
            Some("https://l.example")
        ));
        assert!(from_own_origin(
            &headers(&[
                ("host", "127.0.0.1:1"),
                ("x-forwarded-host", "l.example"),
                ("x-forwarded-proto", "wss"),
                ("origin", "https://l.example")
            ]),
            None
        ));
    }

    #[test]
    fn callers() {
        let local: IpAddr = "127.0.0.1".parse().unwrap();
        assert_eq!(caller_of(local, &headers(&[])), "127.0.0.1");
        assert_eq!(caller_of(local, &headers(&[("x-forwarded-for", "9.9.9.9, 8.8.8.8")])), "8.8.8.8");
        assert_eq!(caller_of("10.0.0.2".parse().unwrap(), &headers(&[("x-forwarded-for", "8.8.8.8")])), "10.0.0.2");
    }
}
