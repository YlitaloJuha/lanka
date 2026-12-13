//! Whole-engine tests: a real `lanka-engine` process (and, for shared projects, a `lanka-host`) on temp folders and free ports, driven over its HTTP API and `/mcp`.
//! `cargo test -p lanka-engine --test whole`; the harness is in `harness.rs`.

mod flows;
mod harness;
mod mcp;
#[cfg(unix)]
mod shared;
mod start;
