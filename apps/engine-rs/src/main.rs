//! Starts Lanka's engine: settings from the environment (src/lib.rs).

fn main() {
    // Claude Code's commands (`--mcp`, `--hook`, `--ring`) run by the desktop app's executable: bridge.rs
    if let Some(code) = lanka_engine::bridge::run(&std::env::args().skip(1).collect::<Vec<_>>()) {
        std::process::exit(code);
    }
    let rt = tokio::runtime::Runtime::new().unwrap_or_else(|e| {
        eprintln!("Lanka's engine: {e}");
        std::process::exit(1);
    });
    rt.block_on(lanka_engine::run(lanka_engine::config::process_env()));
}
