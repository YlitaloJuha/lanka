//! Passwords are processed in the local engine. The host sees OPAQUE messages and the new device's public key.
use super::{AccountError, AccountStore, Joined, Result, Signed, new_key, public_of, s};
use lanka_password as opaque;
use serde_json::{Value, json};
use tokio::sync::Semaphore;

static WORK: Semaphore = Semaphore::const_new(2);

fn invalid() -> AccountError {
    AccountError::new(422, "PASSWORD", "Check the email and password or ask your administrator for a reset link.")
}
fn existing() -> AccountError {
    AccountError::new(
        409,
        "HAS_ACCOUNT",
        "This computer already has an account on this server. Check Settings → Accounts.",
    )
}

impl AccountStore {
    fn known_user(&self, host: &str) -> Option<String> {
        self.lock().saved.iter().find(|a| s(a, "host") == host).map(|a| s(a, "userId").to_string())
    }

    pub async fn enroll(&self, host: &str, token: &str, code: &str, password: &str) -> Result<Joined> {
        if password.chars().count() < 15 {
            return Err(AccountError::new(400, "PASSWORD", "Use a password of at least 15 characters."));
        }
        let preview = self.request(host, "/api/join/check", "POST", Some(json!({"token":token})), false).await?;
        if preview["enroll"] != true {
            return Err(AccountError::new(409, "PASSWORD", "Preview the invitation again."));
        }
        let user = preview["account"]["id"].as_str().ok_or_else(invalid)?;
        if let Some(id) = self.known_user(host)
            && (preview["reset"] != true || id != user)
        {
            return Err(existing());
        }
        let (state, request) = opaque::register(password.as_bytes()).ok_or_else(invalid)?;
        let reply = self
            .request(
                host,
                "/api/password/register",
                "POST",
                Some(json!({"token":token,"password":code,"request":request})),
                false,
            )
            .await?;
        let response = reply["response"].as_str().ok_or_else(invalid)?.to_string();
        let password = password.to_owned();
        let permit = WORK.acquire().await.map_err(|_| invalid())?;
        let registration = tokio::task::spawn_blocking(move || {
            let _permit = permit;
            opaque::upload(state, password.as_bytes(), &response)
        })
        .await
        .ok()
        .flatten()
        .ok_or_else(invalid)?;
        let key = new_key();
        let body = json!({"token":token,"password":code,"registration":registration,"publicKey":public_of(&key),"deviceName":self.device});
        let got = self.request(host, "/api/join", "POST", Some(body), false).await?;
        let signed = Signed::from(&got).filter(|s| s.user_id == user).ok_or_else(invalid)?;
        let account = self.keep(host, key, signed).await;
        let field = |k: &str| got.get(k).filter(|v| !v.is_null()).cloned();
        Ok(Joined {
            account,
            team: field("team"),
            project: field("project"),
            role: field("role"),
        })
    }

    pub async fn password_login(&self, host: &str, email: &str, password: &str) -> Result<Value> {
        if let Some(id) = self.for_host(host)
            && self.holds(&id).await
        {
            return Err(existing());
        }
        let expected = self.known_user(host);
        let key = new_key();
        let public = public_of(&key);
        let (state, request) = opaque::login(password.as_bytes()).ok_or_else(invalid)?;
        let body = json!({"email":email,"publicKey":public,"request":request});
        let reply = self.request(host, "/api/password/start", "POST", Some(body), false).await?;
        let response = reply["response"].as_str().ok_or_else(invalid)?.to_string();
        let password = password.to_owned();
        let permit = WORK.acquire().await.map_err(|_| invalid())?;
        let proof = tokio::task::spawn_blocking(move || {
            let _permit = permit;
            opaque::prove(state, password.as_bytes(), &public, &response)
        })
        .await
        .ok()
        .flatten()
        .ok_or_else(invalid)?;
        let mut finish = json!({"proof":proof,"ticket":reply["ticket"],"deviceName":self.device});
        if let Some(id) = &expected {
            finish["expected"] = json!(id);
        }
        let got = self.request(host, "/api/password/finish", "POST", Some(finish), false).await?;
        let signed = Signed::from(&got).filter(|s| expected.is_none_or(|id| id == s.user_id)).ok_or_else(invalid)?;
        Ok(self.keep(host, key, signed).await)
    }
}
