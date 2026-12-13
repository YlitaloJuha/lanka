fn main() {
    // paths.rs: a development build's engine is binaries/lanka-engine-<triple>, as Tauri's externalBin names it
    println!("cargo:rustc-env=LANKA_TARGET_TRIPLE={}", std::env::var("TARGET").unwrap_or_default());
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&[
        "show_me",
        "update_state",
        "update_restart",
        "retry",
        "notify",
        "drag",
    ])))
    .expect("tauri-build");
}
