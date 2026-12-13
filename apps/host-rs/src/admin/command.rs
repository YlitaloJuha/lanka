//! The host's admin from the command line: `lanka-host admin` serves the admin page on this machine (`page.rs`),
//! `lanka-host <command>` runs one action, `help` lists them. Both reach a running host on its admin socket, else open the stopped host's data folder.

use super::cli::{Context, StdIo};
use super::page::{self, PageOptions};
use super::session::LocalOptions;
use crate::base::config::HostConfig;

pub fn context(config: &HostConfig) -> Context {
    Context {
        data: config.data.clone(),
        backups: config.backups.clone(),
        local: LocalOptions {
            url: config.url.clone(),
            max_file_mb: Some(config.max_file_mb),
            backups: config.backups.clone(),
            keep: config.backup_keep as usize,
        },
    }
}

/// `argv` after the binary's name. Returns the exit code.
pub fn main(argv: &[String], config: &HostConfig) -> i32 {
    let ctx = context(config);
    let rt = match tokio::runtime::Runtime::new() {
        Ok(rt) => rt,
        Err(e) => {
            eprintln!("Lanka host: {e}");
            return 1;
        }
    };
    match argv.first().map(String::as_str) {
        Some("admin") => match page::parse_args(&argv[1..], config.admin_port) {
            Ok(opts) => rt.block_on(page::run(ctx, opts)),
            Err(e) => {
                eprintln!("{e}\nUsage: lanka-host admin [--port {}] [--no-open]", PageOptions::default().port);
                2
            }
        },
        Some("tui") => {
            eprintln!("The TUI is gone: `lanka-host admin` opens the admin page in your browser, and `lanka-host help` lists the commands.");
            2
        }
        _ => rt.block_on(super::cli::run_cli(argv, &ctx, &mut StdIo)),
    }
}
