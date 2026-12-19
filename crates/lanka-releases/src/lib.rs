//! Operator-initiated checks against Lanka's public GitHub Releases feed.

use reqwest::{Client, Response, StatusCode};
use semver::Version;
use serde::Deserialize;
use serde_json::{Value, json};
use std::time::Duration;

const LATEST: &str = "https://api.github.com/repos/YlitaloJuha/lanka/releases/latest";
const MAX_BYTES: usize = 512 * 1024;
const INVALID: &str = "GitHub did not return a valid Lanka release.";
const UNREACHABLE: &str = "Could not reach GitHub. Check your connection and try again.";

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
}

pub async fn check(current: &str) -> Result<Value, String> {
    // reqwest's rustls-no-provider needs a process default. Leave any existing provider in place.
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        #[allow(deprecated)] // Same ring provider as the desktop engine.
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    let client = Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .no_proxy()
        .timeout(Duration::from_secs(8))
        .user_agent("Lanka-Release-Check")
        .build()
        .map_err(|_| UNREACHABLE)?;
    let response = client
        .get(LATEST)
        .header(reqwest::header::ACCEPT, "application/vnd.github+json")
        .send()
        .await
        .map_err(|_| UNREACHABLE)?;
    report(current, response).await
}

async fn report(current: &str, mut response: Response) -> Result<Value, String> {
    match response.status() {
        StatusCode::NOT_FOUND => return Ok(json!({"status":"empty","current":current})),
        StatusCode::OK => {}
        status => return Err(format!("GitHub returned HTTP {}. Try again later.", status.as_u16())),
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| UNREACHABLE)? {
        if chunk.len() > MAX_BYTES - body.len() {
            return Err(INVALID.into());
        }
        body.extend_from_slice(&chunk);
    }
    let release: Release = serde_json::from_slice(&body).map_err(|_| INVALID)?;
    let tag = release.tag_name;
    if release.draft || release.prerelease || tag.len() > 128 {
        return Err(INVALID.into());
    }
    let latest = Version::parse(tag.strip_prefix('v').unwrap_or(&tag)).map_err(|_| INVALID)?;
    if !latest.pre.is_empty() {
        return Err(INVALID.into());
    }
    let installed = Version::parse(current).map_err(|_| "Could not identify the installed Lanka version.")?;
    let status = if latest.cmp_precedence(&installed).is_gt() { "available" } else { "current" };
    Ok(json!({"status":status,"current":current,"latest":latest.to_string()}))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn reply(status: u16, body: impl Into<Vec<u8>>) -> reqwest::Response {
        http::Response::builder().status(status).body(body.into()).unwrap().into()
    }

    #[tokio::test]
    async fn compares_semver_without_build_metadata_or_release_urls() {
        let response = reply(200, r#"{"tag_name":"v1.10.0","html_url":"https://example.test/other"}"#);
        assert_eq!(
            report("1.9.0", response).await.unwrap(),
            json!({"status":"available","current":"1.9.0","latest":"1.10.0"})
        );
        for (installed, latest) in [("1.10.0", "1.10.0"), ("1.10.0", "1.9.0"), ("1.10.0+build1", "1.10.0+build2")] {
            let response = reply(200, json!({"tag_name":latest}).to_string());
            assert_eq!(report(installed, response).await.unwrap()["status"], "current");
        }
    }

    #[tokio::test]
    async fn distinguishes_no_release_from_redirects_and_failures() {
        assert_eq!(report("1.0.0", reply(404, "")).await.unwrap(), json!({"status":"empty","current":"1.0.0"}));
        for status in [302, 401, 403, 429, 500] {
            assert!(report("1.0.0", reply(status, "")).await.is_err());
        }
    }

    #[tokio::test]
    async fn rejects_invalid_and_oversized_releases() {
        let large = format!(r#"{{"tag_name":"v2.0.0","body":"{}"}}"#, "x".repeat(MAX_BYTES));
        for body in [
            "",
            "{}",
            r#"{"tag_name":"not-a-version"}"#,
            r#"{"tag_name":"v2.0.0-rc.1"}"#,
            r#"{"tag_name":"v2.0.0","draft":true}"#,
            &large,
        ] {
            assert!(report("1.0.0", reply(200, body.to_owned())).await.is_err());
        }
    }
}
