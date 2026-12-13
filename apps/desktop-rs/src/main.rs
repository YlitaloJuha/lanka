// Lanka's desktop app (Tauri): `Lanka --mcp`, `--hook` and `--ring` are Claude Code's and run before anything of the
// window's (cli.rs); every other start is the app (app.rs).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod app;
mod cli;
#[cfg(feature = "e2e")]
mod e2e;
mod engine;
mod frost;
mod instance;
mod links;
mod paths;
mod updates;
mod vault;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if let Some(code) = cli::run(&args) {
        std::process::exit(code);
    }
    app::run(args);
}
