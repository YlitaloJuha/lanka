//! The app updates as a whole through Tauri's updater: a look soon after start and once a day, a download in the
//! background, then a calm Restart to update. A build that can't replace itself (a development build, Linux packages)
//! only points at the release. Nothing found, or no way to look (a private repository, no release yet, no network, no
//! signing key built in), says nothing.

use serde::Serialize;

/// As the web app knows it (`apps/web/src/desktop.ts` `AppUpdate`).
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "phase", rename_all = "lowercase")]
pub enum UpdateState {
    None,
    Available { version: String, url: String },
    Downloading { version: String },
    Ready { version: String },
}

pub fn release_page(version: &str) -> String {
    format!("https://github.com/YlitaloJuha/lanka/releases/tag/v{version}")
}

/// Where a release's `latest.json` is: `LANKA_UPDATE_FEED` (a folder served over HTTP, scripts/desktop-update-test.ts) or
/// GitHub's latest release.
pub fn endpoint(feed: Option<&str>) -> String {
    match feed {
        Some(f) => format!("{}/latest.json", f.trim_end_matches('/')),
        None => "https://github.com/YlitaloJuha/lanka/releases/latest/download/latest.json".into(),
    }
}

fn version_ok(v: &str) -> bool {
    (1..=40).contains(&v.len()) && v.bytes().all(|b| b.is_ascii_alphanumeric() || b"+.-".contains(&b))
}

/// The state's moves, apart from the updater itself.
#[derive(Debug)]
pub struct Machine {
    pub state: UpdateState,
    self_update: bool,
}

impl Machine {
    pub fn new(self_update: bool) -> Machine {
        Machine {
            state: UpdateState::None,
            self_update,
        }
    }

    /// A newer release: true when it's to be downloaded now.
    pub fn found(&mut self, version: &str) -> bool {
        if !version_ok(version) || matches!(self.state, UpdateState::Ready { .. }) {
            return false;
        }
        self.state = if self.self_update {
            UpdateState::Downloading { version: version.into() }
        } else {
            UpdateState::Available {
                version: version.into(),
                url: release_page(version),
            }
        };
        self.self_update
    }

    pub fn downloaded(&mut self, version: &str) {
        if self.self_update && version_ok(version) {
            self.state = UpdateState::Ready { version: version.into() };
        }
    }

    pub fn failed(&mut self) {
        if matches!(self.state, UpdateState::Downloading { .. }) {
            self.state = UpdateState::None;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn downloads_then_ready_where_it_can_replace_itself() {
        let mut m = Machine::new(true);
        assert!(m.found("1.2.3"));
        assert_eq!(m.state, UpdateState::Downloading { version: "1.2.3".into() });
        m.downloaded("1.2.3");
        assert_eq!(m.state, UpdateState::Ready { version: "1.2.3".into() });
        // Ready stays ready
        assert!(!m.found("1.2.4"));
        m.failed();
        assert_eq!(m.state, UpdateState::Ready { version: "1.2.3".into() });
    }

    #[test]
    fn only_points_at_the_release_elsewhere() {
        let mut m = Machine::new(false);
        assert!(!m.found("99.0.0"));
        assert_eq!(
            m.state,
            UpdateState::Available {
                version: "99.0.0".into(),
                url: "https://github.com/YlitaloJuha/lanka/releases/tag/v99.0.0".into()
            }
        );
        assert_eq!(
            serde_json::to_value(&m.state).unwrap(),
            serde_json::json!({ "phase": "available", "version": "99.0.0", "url": "https://github.com/YlitaloJuha/lanka/releases/tag/v99.0.0" })
        );
    }

    #[test]
    fn a_failed_download_says_nothing_and_odd_versions_are_ignored() {
        let mut m = Machine::new(true);
        m.found("2.0.0");
        m.failed();
        assert_eq!(m.state, UpdateState::None);
        assert!(!m.found("<script>"));
        assert_eq!(serde_json::to_value(&m.state).unwrap(), serde_json::json!({ "phase": "none" }));
    }

    #[test]
    fn the_feed() {
        assert_eq!(endpoint(Some("http://127.0.0.1:9/")), "http://127.0.0.1:9/latest.json");
        assert!(endpoint(None).ends_with("/releases/latest/download/latest.json"));
    }
}
