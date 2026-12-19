//! Optional invitation delivery. The sender only receives the stored address and
//! the link. The operator shares the one-time code through a separate channel.
use crate::Host;
use crate::base::config::{Env, admin_origin, set};
use lettre::message::header::ContentType;
use lettre::transport::smtp::authentication::Credentials;
use lettre::{Address, AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor};
use std::io::Read;
use std::path::Path;
use std::time::Duration;

const TIMEOUT: Duration = Duration::from_secs(10);
const PASSWORD_FILE_LIMIT: u64 = 16 * 1024;

pub(crate) struct Mailer {
    from: Address,
    transport: Transport,
}

enum Transport {
    Smtp(AsyncSmtpTransport<Tokio1Executor>),
    #[cfg(test)]
    Stub(lettre::transport::stub::AsyncStubTransport),
}

impl Host {
    pub fn configure_mail(&self, env: &Env) -> Result<(), &'static str> {
        if let Some(mail) = Mailer::load(env, self.url.as_deref())? {
            self.mail.set(mail).map_err(|_| "SMTP is already configured")?;
        }
        Ok(())
    }
}

fn password_file(path: &str) -> Result<String, &'static str> {
    let path = Path::new(path);
    let error = "Use an absolute LANKA_HOST_SMTP_PASSWORD_FILE path to a readable, non-empty password file";
    if !path.is_absolute() || !path.is_file() {
        return Err(error);
    }
    let mut secret = String::new();
    std::fs::File::open(path)
        .and_then(|f| f.take(PASSWORD_FILE_LIMIT + 1).read_to_string(&mut secret))
        .map_err(|_| error)?;
    if secret.len() as u64 > PASSWORD_FILE_LIMIT || secret.trim().is_empty() {
        return Err(error);
    }
    secret.truncate(secret.trim_end_matches(['\r', '\n']).len());
    Ok(secret)
}

impl Mailer {
    fn load(env: &Env, url: Option<&str>) -> Result<Option<Self>, &'static str> {
        let host = set(env, "LANKA_HOST_SMTP_HOST");
        let from = set(env, "LANKA_HOST_SMTP_FROM");
        let user = set(env, "LANKA_HOST_SMTP_USER");
        if set(env, "LANKA_HOST_SMTP_PASSWORD").is_some() {
            return Err("Supply the SMTP password in a separate file using LANKA_HOST_SMTP_PASSWORD_FILE");
        }
        let file = set(env, "LANKA_HOST_SMTP_PASSWORD_FILE");
        if host.is_none() && from.is_none() && user.is_none() && file.is_none() {
            return Ok(None);
        }
        if !url.is_some_and(|url| url.starts_with("https://") && admin_origin(url)) {
            return Err("Set an HTTPS LANKA_HOST_URL to email invitation links");
        }
        let host = host
            .filter(|host| {
                host.len() <= 253
                    && host.split('.').all(|label| {
                        (1..=63).contains(&label.len())
                            && !label.starts_with('-')
                            && !label.ends_with('-')
                            && label.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
                    })
            })
            .ok_or("Set LANKA_HOST_SMTP_HOST to the SMTP hostname without scheme or port")?;
        let from = from
            .and_then(|s| s.parse::<Address>().ok())
            .ok_or("Set a single sender address in LANKA_HOST_SMTP_FROM")?;
        let port = set(env, "LANKA_HOST_SMTP_PORT")
            .unwrap_or("465")
            .parse::<u16>()
            .ok()
            .filter(|p| *p != 0)
            .ok_or("LANKA_HOST_SMTP_PORT must be between 1 and 65535")?;
        // relay() requires implicit TLS with certificate validation, even on a custom port.
        let mut builder = AsyncSmtpTransport::<Tokio1Executor>::relay(host)
            .map_err(|_| "Cannot configure TLS for LANKA_HOST_SMTP_HOST")?
            .port(port)
            .timeout(Some(TIMEOUT));
        let credentials = match (user, file) {
            (None, None) => None,
            (Some(user), Some(path)) => Some(Credentials::new(user.into(), password_file(path)?)),
            _ => return Err("Provide LANKA_HOST_SMTP_USER and LANKA_HOST_SMTP_PASSWORD_FILE together"),
        };
        if let Some(credentials) = credentials {
            builder = builder.credentials(credentials);
        }
        Ok(Some(Self {
            from,
            transport: Transport::Smtp(builder.build()),
        }))
    }

    #[cfg(test)]
    pub(crate) fn stub(transport: lettre::transport::stub::AsyncStubTransport) -> Self {
        Self {
            from: "sender@example.org".parse().unwrap(),
            transport: Transport::Stub(transport),
        }
    }

    async fn send(&self, recipient: &str, link: &str) -> bool {
        let Ok(to) = recipient.parse::<Address>() else { return false };
        let Ok(message) = Message::builder()
            .from(self.from.clone().into())
            .to(to.into())
            .subject("Your Lanka invitation")
            .header(ContentType::TEXT_PLAIN)
            .body(format!(
                "You have been invited to join a workspace in Lanka.\n\n{link}\n\n\
                 Your host will share the one-time code separately.\n\
                 If you did not expect this invitation, you can ignore this message.\n"
            ))
        else {
            return false;
        };
        match &self.transport {
            Transport::Smtp(smtp) => smtp.send(message).await.is_ok(),
            #[cfg(test)]
            Transport::Stub(stub) => stub.send(message).await.is_ok(),
        }
    }
}

/// Delivery happens after commit. A relay failure or timeout leaves the same link
/// available to copy. Never return relay errors or retry a possibly accepted email.
pub(crate) async fn deliver(mailer: Option<&Mailer>, requested: bool, recipient: &str, link: &str) -> &'static str {
    if !requested {
        return "manual";
    }
    if let Some(mailer) = mailer
        && tokio::time::timeout(TIMEOUT, mailer.send(recipient, link)).await.unwrap_or(false)
    {
        "sent"
    } else {
        "failed"
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn settings() -> Env {
        Env::from([
            ("LANKA_HOST_SMTP_HOST".into(), "smtp.example.org".into()),
            ("LANKA_HOST_SMTP_FROM".into(), "invites@example.org".into()),
        ])
    }

    #[test]
    fn disabled_by_default_and_partial_config_is_rejected() {
        let blank = Env::from([
            ("LANKA_HOST_SMTP_HOST".into(), String::new()),
            ("LANKA_HOST_SMTP_PORT".into(), "465".into()),
            ("LANKA_HOST_SMTP_PASSWORD_FILE".into(), " ".into()),
        ]);
        assert!(Mailer::load(&blank, None).unwrap().is_none());
        let url = Some("https://lanka.example.org");
        assert!(Mailer::load(&settings(), url).unwrap().is_some());
        assert!(Mailer::load(&settings(), Some("http://lanka.example.org")).is_err());
        for (k, v) in [
            ("HOST", "smtp://example.org"),
            ("HOST", "a..example.org"),
            ("PORT", "0"),
            ("FROM", "bad@example.org\r\nBcc: other@example.org"),
            ("USER", "user-secret"),
            ("PASSWORD", "password-secret"),
            ("PASSWORD_FILE", "/missing-secret"),
        ] {
            let mut env = settings();
            env.insert(format!("LANKA_HOST_SMTP_{k}"), v.into());
            let err = Mailer::load(&env, url).err().unwrap();
            assert!(!err.contains(v));
        }
    }

    #[test]
    fn authentication_requires_a_separate_password_file() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("smtp-password");
        let url = Some("https://lanka.example.org");
        let mut env = settings();
        env.insert("LANKA_HOST_SMTP_USER".into(), "test".into());
        env.insert("LANKA_HOST_SMTP_PASSWORD_FILE".into(), file.display().to_string());
        assert!(Mailer::load(&env, url).is_err());
        std::fs::write(&file, "dummy\n").unwrap();
        assert!(Mailer::load(&env, url).unwrap().is_some());
        env.insert("LANKA_HOST_SMTP_PASSWORD".into(), "test-secret".into());
        assert!(Mailer::load(&env, url).is_err());
        env.remove("LANKA_HOST_SMTP_PASSWORD_FILE");
        assert!(Mailer::load(&env, url).is_err());
    }
}
