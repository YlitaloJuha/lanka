//! Only built for the provider tests. The setup-testing feature disables live downloads and browser launches.
fn main() {
    assert!(std::env::var_os("LANKA_TEST_SETUP_DIR").is_some());
    if let Some(code) = lanka_engine::bridge::run(&std::env::args().skip(1).collect::<Vec<_>>()) {
        std::process::exit(code);
    }
    tokio::runtime::Runtime::new()
        .unwrap()
        .block_on(lanka_engine::run(lanka_engine::config::process_env()));
}
