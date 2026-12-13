//! What every request meets first, as the earlier engine's hooks do it: an address with hidden escapes is refused
//! (`access/guards.ts` `secureReplies`), then a request without the app's key (`host/engine-key.ts` `guardEngine`); every
//! reply the front makes itself carries the security headers (core `lankaOrigin`).

use axum::http::{HeaderMap, HeaderValue, header};
use std::net::{IpAddr, SocketAddr};
use subtle::ConstantTimeEq;

pub const ENGINE_KEY_COOKIE: &str = "lanka-engine";

/// Letters, digits and `-_~` written as percent escapes: no client needs them, and a router reads them decoded.
pub fn hidden_plain(path: &str) -> bool {
    let b = path.as_bytes();
    (0..b.len().saturating_sub(2)).any(|i| {
        if b[i] != b'%' {
            return false;
        }
        let (h, l) = (b[i + 1].to_ascii_lowercase(), b[i + 2].to_ascii_lowercase());
        match h {
            b'4' | b'6' => matches!(l, b'1'..=b'9' | b'a'..=b'f'),
            b'5' | b'7' => l.is_ascii_digit() || l == b'a' || (h == b'5' && l == b'f') || (h == b'7' && l == b'e'),
            b'3' => l.is_ascii_digit(),
            b'2' => l == b'd',
            _ => false,
        }
    })
}

/// Whether the cookies hold the key (every Cookie header, as Node joins them).
pub fn holds_engine_key(headers: &HeaderMap, key: &str) -> bool {
    let prefix = format!("{ENGINE_KEY_COOKIE}=");
    let sent = headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .map(str::trim)
        .find_map(|c| c.strip_prefix(prefix.as_str()));
    match sent {
        Some(s) if !s.is_empty() && !key.is_empty() => s.len() == key.len() && bool::from(s.as_bytes().ct_eq(key.as_bytes())),
        _ => false,
    }
}

fn bearer(headers: &HeaderMap) -> bool {
    let Some(v) = headers.get(header::AUTHORIZATION).and_then(|v| v.to_str().ok()) else {
        return false;
    };
    let Some((scheme, rest)) = v.split_at_checked(6) else { return false };
    scheme.eq_ignore_ascii_case("bearer")
        && rest.starts_with(|c: char| c.is_whitespace())
        && !rest.trim_start().is_empty()
        && !rest.trim_start().contains(char::is_whitespace)
}

/// Claude Code's ways in, each checked by its own route: MCP and the agent API with a token, the ring with its key.
pub fn agents_door(url: &str, headers: &HeaderMap) -> bool {
    url.starts_with("/api/ring/") || (bearer(headers) && (url == "/mcp" || url.starts_with("/mcp?") || url.starts_with("/api/v1/")))
}

fn loopback(addr: &str) -> bool {
    addr.starts_with("127.") || addr == "::1" || addr.starts_with("::ffff:127.")
}

/// Node's way of writing an address: IPv4-mapped IPv6 stays `::ffff:a.b.c.d`.
pub fn node_ip(ip: IpAddr) -> String {
    ip.to_string()
}

/// A request made on this machine itself, by its socket; through a proxy here (Vite) by the client the proxy saw (one hop).
pub fn from_this_machine(peer: SocketAddr, headers: &HeaderMap) -> bool {
    if !loopback(&node_ip(peer.ip())) {
        return false;
    }
    match headers.get("x-forwarded-for").and_then(|v| v.to_str().ok()) {
        None => true,
        Some(xff) => loopback(xff.rsplit(',').next().unwrap_or("").trim()),
    }
}

/// This computer's own names only: a page that points another name here (DNS rebinding) gets nothing.
pub fn local_host(host: Option<&str>) -> bool {
    let Some(host) = host else { return false };
    let host = host.to_ascii_lowercase();
    let name = match host.rsplit_once(':') {
        Some((n, port)) if !port.is_empty() && port.bytes().all(|b| b.is_ascii_digit()) && !n.is_empty() => n,
        _ if host.ends_with(']') || !host.contains(':') => host.as_str(),
        _ => return false,
    };
    name == "127.0.0.1"
        || name == "localhost"
        || name == "[::1]"
        || name
            .strip_suffix(".localhost")
            .is_some_and(|l| !l.is_empty() && l.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-'))
}

/// `guardEngine`: with a key, the cookie or an agents' door; with none (development, tests), only this machine by its own names.
pub fn engine_allows(key: Option<&str>, url: &str, headers: &HeaderMap, peer: SocketAddr) -> bool {
    match key {
        Some(key) => holds_engine_key(headers, key) || agents_door(url, headers),
        None => from_this_machine(peer, headers) && local_host(headers.get(header::HOST).and_then(|v| v.to_str().ok())),
    }
}

fn first(h: &HeaderMap, name: &str) -> Option<String> {
    let v = h.get(name)?.to_str().ok()?;
    Some(v.split(',').next()?.trim().to_string())
}

/// core `lankaOrigin`: the origin the browser used, honouring a proxy's X-Forwarded-* headers.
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

/// The headers `secureReplies` puts on every reply. HSTS only for real hostnames over HTTPS.
pub fn secure(request: &HeaderMap, reply: &mut HeaderMap) {
    let origin = lanka_origin(request).unwrap_or_default();
    reply.insert("x-content-type-options", HeaderValue::from_static("nosniff"));
    reply.insert("referrer-policy", HeaderValue::from_static("same-origin"));
    reply.insert("x-frame-options", HeaderValue::from_static("DENY"));
    if !reply.contains_key("content-security-policy") {
        let ws = if origin.is_empty() {
            String::new()
        } else {
            format!(" {}", origin.replacen("http", "ws", 1))
        };
        let csp = [
            "default-src 'self'".to_string(),
            "script-src 'self'".into(),
            "style-src 'self' 'unsafe-inline'".into(),
            "img-src 'self' data: blob:".into(),
            "font-src 'self' data:".into(),
            format!("connect-src 'self'{ws}"),
            "media-src 'self' blob:".into(),
            "worker-src 'self' blob:".into(),
            "object-src 'none'".into(),
            "base-uri 'self'".into(),
            "form-action 'self'".into(),
            "frame-ancestors 'none'".into(),
        ]
        .join("; ");
        if let Ok(v) = HeaderValue::from_str(&csp) {
            reply.insert("content-security-policy", v);
        }
    }
    let host = origin.trim_start_matches("https://").trim_start_matches("http://");
    let host = match host.rsplit_once(':') {
        Some((h, p)) if p.bytes().all(|b| b.is_ascii_digit()) => h,
        _ => host,
    };
    let host = host.trim_start_matches('[').trim_end_matches(']');
    if origin.starts_with("https:") && host != "localhost" && !host.ends_with(".localhost") && host.parse::<IpAddr>().is_err() {
        reply.insert("strict-transport-security", HeaderValue::from_static("max-age=15552000"));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn headers(pairs: &[(&str, &str)]) -> HeaderMap {
        let mut h = HeaderMap::new();
        for (k, v) in pairs {
            h.append(axum::http::HeaderName::from_bytes(k.as_bytes()).unwrap(), HeaderValue::from_str(v).unwrap());
        }
        h
    }
    const LOCAL: &str = "127.0.0.1:5000";

    #[test]
    fn hidden_escapes_are_letters_digits_and_dash_underscore_tilde() {
        for bad in ["/%61pi/", "/%41", "/x%2Dy", "/%5f", "/%7E", "/%30", "/%5A", "/%7a"] {
            assert!(hidden_plain(bad), "{bad}");
        }
        for fine in ["/api/x", "/a%20b", "/%2F", "/%40", "/%60", "/%5B", "/%7B", "/%", "/%6"] {
            assert!(!hidden_plain(fine), "{fine}");
        }
    }

    #[test]
    fn the_key_is_a_cookie_among_others() {
        let key = "0123456789abcdef";
        assert!(holds_engine_key(&headers(&[("cookie", "a=1; lanka-engine=0123456789abcdef; b=2")]), key));
        assert!(holds_engine_key(
            &headers(&[("cookie", "a=1"), ("cookie", "lanka-engine=0123456789abcdef")]),
            key
        ));
        assert!(!holds_engine_key(&headers(&[("cookie", "lanka-engine=0123456789abcdeX")]), key));
        assert!(!holds_engine_key(&headers(&[("cookie", "lanka-engine=")]), key));
        assert!(!holds_engine_key(&headers(&[]), key));
        assert!(!holds_engine_key(&headers(&[("cookie", "lanka-engine=x")]), ""));
    }

    #[test]
    fn agents_come_in_with_a_token_on_their_own_doors_or_by_the_ring() {
        let token = headers(&[("authorization", "Bearer abc")]);
        assert!(agents_door("/mcp", &token));
        assert!(agents_door("/mcp?x=1", &token));
        assert!(agents_door("/api/v1/canvases", &token));
        assert!(!agents_door("/mcpx", &token));
        assert!(!agents_door("/api/canvases", &token));
        assert!(!agents_door("/mcp", &headers(&[("authorization", "Bearer ")])));
        assert!(!agents_door("/mcp", &headers(&[("authorization", "Bearer a b")])));
        assert!(agents_door("/mcp", &headers(&[("authorization", "bearer  abc")])));
        assert!(agents_door("/api/ring/x", &headers(&[])));
        assert!(!agents_door("/api/v1/x", &headers(&[])));
    }

    #[test]
    fn without_a_key_only_this_machine_by_its_own_names() {
        let local: SocketAddr = LOCAL.parse().unwrap();
        let other: SocketAddr = "192.168.1.5:5000".parse().unwrap();
        assert!(engine_allows(None, "/", &headers(&[("host", "127.0.0.1:3000")]), local));
        assert!(engine_allows(None, "/", &headers(&[("host", "app.localhost:3000")]), local));
        assert!(engine_allows(None, "/", &headers(&[("host", "[::1]:3000")]), local));
        assert!(!engine_allows(None, "/", &headers(&[("host", "evil.example:3000")]), local));
        assert!(!engine_allows(None, "/", &headers(&[("host", "127.0.0.1:3000")]), other));
        assert!(!engine_allows(
            None,
            "/",
            &headers(&[("host", "127.0.0.1"), ("x-forwarded-for", "127.0.0.1, 10.0.0.2")]),
            local
        ));
        assert!(engine_allows(
            None,
            "/",
            &headers(&[("host", "localhost"), ("x-forwarded-for", "10.0.0.2, 127.0.0.1")]),
            local
        ));
        let v6: SocketAddr = "[::ffff:127.0.0.1]:1".parse().unwrap();
        assert!(engine_allows(None, "/", &headers(&[("host", "localhost")]), v6));
    }

    #[test]
    fn with_a_key_the_cookie_or_an_agents_door() {
        let local: SocketAddr = LOCAL.parse().unwrap();
        let key = Some("0123456789abcdef");
        assert!(!engine_allows(key, "/", &headers(&[("host", "127.0.0.1")]), local));
        assert!(engine_allows(key, "/", &headers(&[("cookie", "lanka-engine=0123456789abcdef")]), local));
        assert!(engine_allows(key, "/api/ring/abc", &headers(&[]), local));
    }

    #[test]
    fn replies_carry_the_content_policy_with_the_pages_own_socket_origin() {
        let mut reply = HeaderMap::new();
        secure(&headers(&[("host", "127.0.0.1:3000")]), &mut reply);
        let csp = reply["content-security-policy"].to_str().unwrap();
        assert!(csp.contains("connect-src 'self' ws://127.0.0.1:3000;"), "{csp}");
        assert_eq!(reply["x-frame-options"], "DENY");
        assert!(!reply.contains_key("strict-transport-security"));

        let mut reply = HeaderMap::new();
        secure(&headers(&[("host", "lanka.example.com"), ("x-forwarded-proto", "https")]), &mut reply);
        assert!(reply["content-security-policy"].to_str().unwrap().contains("wss://lanka.example.com"));
        assert_eq!(reply["strict-transport-security"], "max-age=15552000");

        let mut reply = HeaderMap::new();
        secure(&headers(&[("host", "10.0.0.1"), ("x-forwarded-proto", "https")]), &mut reply);
        assert!(!reply.contains_key("strict-transport-security"));

        let mut reply = HeaderMap::new();
        reply.insert("content-security-policy", HeaderValue::from_static("sandbox"));
        secure(&headers(&[]), &mut reply);
        assert_eq!(reply["content-security-policy"], "sandbox");
    }
}
