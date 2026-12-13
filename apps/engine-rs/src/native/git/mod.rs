//! Git: the board of a project's linked repo (polled, cached, paced), the registered hosts, chips and
//! "Mentioned in", issues and branches for items, git files, and what code an item has. GitHub (also an
//! Enterprise Server, `github.rs`), GitLab (`gitlab.rs`), Gitea and Forgejo (`gitea.rs`) are read and written; plain Git
//! hosts are kept and shown, with no provider behind them.

pub mod board;
pub mod code;
pub mod gitcore;
pub mod gitea;
pub mod github;
pub mod gitlab;
pub mod hostcheck;
pub mod hosts;
pub mod implement;
pub mod item;
pub mod reading;
pub mod routes;
#[cfg(test)]
mod tests_fake;
#[cfg(test)]
mod tests_gitea;
#[cfg(test)]
mod tests_gitlab;
pub mod write;

use std::time::{Duration, UNIX_EPOCH};

pub fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as i64
}

/// `new Date(ms).toISOString()`.
pub fn iso_ms(ms: i64) -> String {
    crate::native::db::iso(UNIX_EPOCH + Duration::from_millis(ms.max(0) as u64))
}

/// `Date.parse(s)`, the forms the hosts send.
pub fn parse_ms(s: &str) -> Option<i64> {
    crate::native::canvas::format::js_date_ms(s)
}

pub fn core_trim(s: &str) -> &str {
    crate::native::text::js_trim(s)
}

/// core `cleanSourcePath`: `spaces` lets a name hold them (an item's files), else never.
pub fn clean_source_path(p: &str, spaces: bool) -> Option<String> {
    let clean = crate::native::canvas::format::clean_source_path(p)?;
    (spaces || !clean.contains(' ')).then_some(clean)
}
