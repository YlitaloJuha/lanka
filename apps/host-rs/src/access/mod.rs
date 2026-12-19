//! Who may do what: teams, projects and members (`store`), accounts, devices and sign-in (`auth`), invite links (`invites`),
//! the secrets behind them (`codes`) and their HTTP routes (`routes`, `http`).

pub mod auth;
pub mod codes;
pub mod http;
pub mod invites;
pub mod password;
pub mod requests;
pub mod routes;
pub mod store;

use std::fmt;

/// A refused change, with the HTTP status the routes answer.
#[derive(Debug, Clone, PartialEq)]
pub struct AccessError {
    pub status: u16,
    pub message: String,
}

impl AccessError {
    pub fn new(message: impl Into<String>) -> Self {
        Self {
            status: 400,
            message: message.into(),
        }
    }

    pub fn status(message: impl Into<String>, status: u16) -> Self {
        Self {
            status,
            message: message.into(),
        }
    }
}

impl fmt::Display for AccessError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for AccessError {}

impl From<rusqlite::Error> for AccessError {
    fn from(e: rusqlite::Error) -> Self {
        eprintln!("Lanka host: database error: {e}");
        Self::status("Something went wrong on the host", 500)
    }
}

pub type Result<T> = std::result::Result<T, AccessError>;

pub const MEMBER_ROLES: [&str; 3] = ["owner", "editor", "viewer"];
pub const TEAM_ROLES: [&str; 2] = ["admin", "member"];

pub fn role_rank(role: &str) -> u8 {
    match role {
        "owner" => 2,
        "editor" => 1,
        _ => 0,
    }
}
