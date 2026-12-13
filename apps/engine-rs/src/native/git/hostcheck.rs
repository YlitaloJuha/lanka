//! "Check the certificate" on Settings → Git: one HTTPS request to a host's web address, behind the address guard,
//! reporting its certificate. No secret goes out, so an untrusted certificate is looked at instead of refused; trust is the
//! platform's (private CAs go in the system store).

use super::hosts::off_limits;
use crate::native::Engine;
use rustls::client::danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier};
use rustls::pki_types::{CertificateDer, ServerName, UnixTime};
use rustls::{CertificateError, DigitallySignedStruct, Error as TlsError, SignatureScheme};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::net::{IpAddr, SocketAddr};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use url::Url;

const CA_HELP: &str = "Add your certificate authority to this computer's trust store (Keychain Access on a Mac, the certificate store on Windows), restart Lanka and check again.";
const TIMEOUT: Duration = Duration::from_secs(8);

fn unknown_ca() -> String {
    format!("The certificate comes from an authority Lanka doesn't know. {CA_HELP}")
}

fn off_limits_text(host: &str) -> String {
    format!("Lanka doesn't call {host}: this machine and link-local addresses are off limits.")
}

fn fail(message: String) -> Value {
    json!({ "ok": false, "message": message })
}

// --- The certificate's facts, read from its DER ---

/// One TLV: (tag, content, rest).
fn tlv(b: &[u8]) -> Option<(u8, &[u8], &[u8])> {
    let tag = *b.first()?;
    let first = *b.get(1)?;
    let (len, at) = if first < 0x80 {
        (first as usize, 2)
    } else {
        let n = (first & 0x7f) as usize;
        if n == 0 || n > 4 {
            return None;
        }
        let mut len = 0usize;
        for k in 0..n {
            len = (len << 8) | *b.get(2 + k)? as usize;
        }
        (len, 2 + n)
    };
    let end = at.checked_add(len)?;
    Some((tag, b.get(at..end)?, b.get(end..)?))
}

pub struct Facts {
    pub issuer: Option<String>,
    pub valid_to: Option<String>,
    pub fingerprint: String,
    pub self_signed: bool,
}

fn time_iso(tag: u8, v: &[u8]) -> Option<String> {
    let s = std::str::from_utf8(v).ok()?.strip_suffix('Z')?;
    let (year, rest) = match tag {
        0x17 if s.len() >= 10 => {
            let yy: u32 = s.get(..2)?.parse().ok()?;
            (if yy < 50 { 2000 + yy } else { 1900 + yy }, s.get(2..)?)
        }
        0x18 if s.len() >= 12 => (s.get(..4)?.parse().ok()?, s.get(4..)?),
        _ => return None,
    };
    let part = |k: usize| rest.get(k..k + 2);
    Some(format!(
        "{year:04}-{}-{}T{}:{}:{}.000Z",
        part(0)?,
        part(2)?,
        part(4)?,
        part(6)?,
        part(8).unwrap_or("00")
    ))
}

/// A name's organisation, else its common name.
fn name_of(name: &[u8]) -> Option<String> {
    let (mut org, mut cn) = (None, None);
    let mut sets = name;
    while let Some((_, set, rest)) = tlv(sets) {
        sets = rest;
        let mut seqs = set;
        while let Some((_, seq, more)) = tlv(seqs) {
            seqs = more;
            let (_, oid, value) = tlv(seq)?;
            let (_, text, _) = tlv(value)?;
            let text = String::from_utf8_lossy(text).to_string();
            match oid {
                [0x55, 0x04, 0x0a] if org.is_none() => org = Some(text),
                [0x55, 0x04, 0x03] if cn.is_none() => cn = Some(text),
                _ => {}
            }
        }
    }
    org.or(cn).filter(|n| !n.is_empty())
}

pub fn facts_of(der: &[u8]) -> Facts {
    let fingerprint = Sha256::digest(der).iter().map(|b| format!("{b:02X}")).collect::<Vec<_>>().join(":");
    let mut facts = Facts {
        issuer: None,
        valid_to: None,
        fingerprint,
        self_signed: false,
    };
    let parsed = (|| {
        let (_, cert, _) = tlv(der)?;
        let (_, tbs, _) = tlv(cert)?;
        let mut rest = tbs;
        let (tag, _, after) = tlv(rest)?;
        if tag == 0xa0 {
            rest = after;
        }
        let (_, _, rest) = tlv(rest)?; // serial
        let (_, _, rest) = tlv(rest)?; // signature algorithm
        let (_, issuer, rest) = tlv(rest)?;
        let (_, validity, rest) = tlv(rest)?;
        let (_, subject, _) = tlv(rest)?;
        let (_, _, after_from) = tlv(validity)?;
        let (to_tag, to, _) = tlv(after_from)?;
        Some((issuer.to_vec(), subject.to_vec(), to_tag, to.to_vec()))
    })();
    if let Some((issuer, subject, to_tag, to)) = parsed {
        facts.issuer = name_of(&issuer);
        facts.valid_to = time_iso(to_tag, &to);
        facts.self_signed = issuer == subject;
    }
    facts
}

// --- The handshake: look at the certificate, whatever the platform says of it ---

#[derive(Debug)]
struct Look {
    platform: Arc<rustls_platform_verifier::Verifier>,
    provider: Arc<rustls::crypto::CryptoProvider>,
    seen: Mutex<Option<(Vec<u8>, Option<TlsError>)>>,
}

impl ServerCertVerifier for Look {
    fn verify_server_cert(
        &self,
        end_entity: &CertificateDer<'_>,
        intermediates: &[CertificateDer<'_>],
        server_name: &ServerName<'_>,
        ocsp: &[u8],
        now: UnixTime,
    ) -> Result<ServerCertVerified, TlsError> {
        let verdict = self.platform.verify_server_cert(end_entity, intermediates, server_name, ocsp, now).err();
        *self.seen.lock().expect("seen") = Some((end_entity.to_vec(), verdict));
        Ok(ServerCertVerified::assertion())
    }

    fn verify_tls12_signature(&self, message: &[u8], cert: &CertificateDer<'_>, dss: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, TlsError> {
        rustls::crypto::verify_tls12_signature(message, cert, dss, &self.provider.signature_verification_algorithms)
    }

    fn verify_tls13_signature(&self, message: &[u8], cert: &CertificateDer<'_>, dss: &DigitallySignedStruct) -> Result<HandshakeSignatureValid, TlsError> {
        rustls::crypto::verify_tls13_signature(message, cert, dss, &self.provider.signature_verification_algorithms)
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        self.provider.signature_verification_algorithms.supported_schemes()
    }
}

/// Node's reason for a refused certificate, as `WHY` words it.
fn why_not(e: &TlsError, self_signed: bool) -> String {
    match e {
        TlsError::InvalidCertificate(CertificateError::Expired | CertificateError::ExpiredContext { .. }) => "The certificate has expired.".into(),
        TlsError::InvalidCertificate(CertificateError::NotValidYet | CertificateError::NotValidYetContext { .. }) => {
            "The certificate is not valid yet. Check the clocks.".into()
        }
        TlsError::InvalidCertificate(CertificateError::NotValidForName | CertificateError::NotValidForNameContext { .. }) => {
            "The certificate is for another name. Use the name it was made for.".into()
        }
        TlsError::InvalidCertificate(CertificateError::UnknownIssuer) if self_signed => format!("The certificate signs itself. {CA_HELP}"),
        TlsError::InvalidCertificate(CertificateError::UnknownIssuer) => unknown_ca(),
        other => format!("The certificate isn't trusted ({other}). {CA_HELP}"),
    }
}

fn ring() -> Arc<rustls::crypto::CryptoProvider> {
    Arc::new(crate::native::fetch::ring_provider())
}

async fn address_of(host: &str, port: u16) -> Result<SocketAddr, String> {
    let found: Vec<SocketAddr> = match tokio::net::lookup_host((host, port)).await {
        Ok(a) => a.collect(),
        Err(_) => {
            return Err(format!(
                "Lanka can't find {host}. Check the address, and that this server's DNS knows the name."
            ));
        }
    };
    if found.iter().any(|a| off_limits(a.ip())) {
        return Err(off_limits_text(host));
    }
    found
        .into_iter()
        .next()
        .ok_or_else(|| format!("Lanka can't find {host}. Check the address, and that this server's DNS knows the name."))
}

async fn probe(url: &Url, host: &str) -> Value {
    let port = url.port_or_known_default().unwrap_or(443);
    let addr = match address_of(host, port).await {
        Ok(a) => a,
        Err(m) => return fail(m),
    };
    let provider = ring();
    let Ok(platform) = rustls_platform_verifier::Verifier::new(provider.clone()) else {
        return fail(format!("Lanka can't reach {host}: no certificate store"));
    };
    let look = Arc::new(Look {
        platform: Arc::new(platform),
        provider: provider.clone(),
        seen: Mutex::new(None),
    });
    let Ok(config) = rustls::ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map(|b| b.dangerous().with_custom_certificate_verifier(look.clone()).with_no_client_auth())
    else {
        return fail(format!("Lanka can't reach {host}: no TLS"));
    };
    let Ok(name) = ServerName::try_from(host.to_string()) else {
        return fail(format!("Lanka can't reach {host}: not a host name"));
    };
    let timed_out = || fail(format!("{host} didn't answer in time."));
    let tcp = match tokio::time::timeout(TIMEOUT, tokio::net::TcpStream::connect(addr)).await {
        Err(_) => return timed_out(),
        Ok(Err(e)) if e.kind() == std::io::ErrorKind::ConnectionRefused => return fail(format!("{host} refused the connection. Check the port.")),
        Ok(Err(e)) => return fail(format!("Lanka can't reach {host}: {e}")),
        Ok(Ok(s)) => s,
    };
    let mut tls = match tokio::time::timeout(TIMEOUT, tokio_rustls::TlsConnector::from(Arc::new(config)).connect(name, tcp)).await {
        Err(_) => return timed_out(),
        Ok(Err(_)) => return fail(format!("{host} doesn't answer HTTPS on this port.")),
        Ok(Ok(s)) => s,
    };
    let ask = format!(
        "GET / HTTP/1.1\r\nHost: {}\r\nUser-Agent: Lanka\r\nAccept: text/html\r\nConnection: close\r\n\r\n",
        url.host_str().unwrap_or(host)
    );
    let mut head = vec![0u8; 64];
    let status = tokio::time::timeout(TIMEOUT, async {
        tls.write_all(ask.as_bytes()).await.ok()?;
        let n = tls.read(&mut head).await.ok()?;
        let line = String::from_utf8_lossy(&head[..n]).to_string();
        line.split_whitespace().nth(1)?.parse::<u16>().ok()
    })
    .await;
    let Ok(status) = status else { return timed_out() };
    let Some((der, verdict)) = look.seen.lock().expect("seen").take() else {
        return fail(format!("{host} doesn't answer HTTPS on this port."));
    };
    let facts = facts_of(&der);
    let status = status.unwrap_or(0);
    let mut out = json!({ "trusted": verdict.is_none(), "fingerprint": facts.fingerprint, "status": status });
    if let Some(i) = &facts.issuer {
        out["issuer"] = json!(i);
    }
    if let Some(v) = &facts.valid_to {
        out["validTo"] = json!(v);
    }
    let (ok, message) = match &verdict {
        Some(e) => (false, why_not(e, facts.self_signed)),
        None if status < 500 => (true, format!("Trusted certificate. The host answered ({status}).")),
        None => (false, format!("Trusted certificate, but the host answered {status}.")),
    };
    out["ok"] = json!(ok);
    out["message"] = json!(message);
    out
}

/// `checkHost`: the certificate and whether the host answers.
pub async fn check_host(web_base: &str) -> Value {
    let Ok(url) = Url::parse(&format!("{}/", web_base.trim_end_matches('/'))) else {
        return fail("Lanka talks to Git hosts over HTTPS only.".into());
    };
    let host = url.host_str().unwrap_or("").trim_start_matches('[').trim_end_matches(']').to_string();
    if url.scheme() != "https" {
        return fail("Lanka talks to Git hosts over HTTPS only.".into());
    }
    if host.parse::<IpAddr>().is_ok_and(off_limits) {
        return fail(off_limits_text(&host));
    }
    probe(&url, &host).await
}

impl Engine {
    pub async fn git_host_check(&self, id: &str) -> Option<Value> {
        let row = self.git_host(Some(id))?;
        Some(check_host(&row.web_base).await)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::Engine as _;

    const CERT: &str = "MIICZjCCAgygAwIBAgIJAIO2EXBsmXWJMAoGCCqGSM49BAMCMC4xETAPBgNVBAoMCEFjbWUgT3JnMRkwFwYDVQQDDBBnaXQuZXhhbXBsZS50ZXN0MB4XDTI2MTIwNTExNDAzN1oXDTM2MTIwMjExNDAzN1owLjERMA8GA1UECgwIQWNtZSBPcmcxGTAXBgNVBAMMEGdpdC5leGFtcGxlLnRlc3QwggFLMIIBAwYHKoZIzj0CATCB9wIBATAsBgcqhkjOPQEBAiEA/////wAAAAEAAAAAAAAAAAAAAAD///////////////8wWwQg/////wAAAAEAAAAAAAAAAAAAAAD///////////////wEIFrGNdiqOpPns+u9VXaYhrxlHQawzFOw9jvOPD4n0mBLAxUAxJ02CIbnBJNqZnjhE50mt4GffpAEQQRrF9Hy4SxCR/i85uVjpEDydwN9gS3rM6D0oTlF2JjClk/jQuL+Gn+bjufrSnwPnhYrzjNXazFezsu2QGg3v1H1AiEA/////wAAAAD//////////7zm+q2nF56E87nKwvxjJVECAQEDQgAEIPIFdLqcU4NeV+ZZIB/KhZCv+pNGmT+ZtEw0tNqWM/F3T5SFxqvKfxVO/O+w40SiWyRFd+fdTB7HrkxBZgG9dKMfMB0wGwYDVR0RBBQwEoIQZ2l0LmV4YW1wbGUudGVzdDAKBggqhkjOPQQDAgNIADBFAiBc3m0YYVHpKJJVclyd2KKyy677MbOWPrf5sLaVBLQ1YgIhAIVXab0lnXn7fq3u5xiOLNQoxh1q13UrcEtPW37yPFsj";

    #[test]
    fn a_certificates_facts() {
        let der = base64::engine::general_purpose::STANDARD.decode(CERT).expect("base64");
        let f = facts_of(&der);
        assert_eq!(f.issuer.as_deref(), Some("Acme Org"));
        assert_eq!(f.valid_to.as_deref(), Some("2036-12-02T11:40:37.000Z"));
        assert_eq!(
            f.fingerprint,
            "D5:44:22:DB:7E:A6:7C:CB:B7:36:D4:34:32:1D:24:C9:CE:D0:7B:FB:A8:52:F7:1A:B8:F0:D9:51:BD:DF:DF:23"
        );
        assert!(f.self_signed);
    }

    #[tokio::test]
    async fn the_guard_and_the_scheme() {
        assert_eq!(
            check_host("http://git.example.test").await["message"],
            "Lanka talks to Git hosts over HTTPS only."
        );
        assert!(check_host("https://127.0.0.1:1").await["message"].as_str().unwrap_or("").contains("off limits"));
    }
}
