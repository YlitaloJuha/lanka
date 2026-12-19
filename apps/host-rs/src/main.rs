//! Starts a Lanka host: `lanka-host` (or `lanka-host serve`), settings from LANKA_HOST_*.
//! TLS is the team's proxy's. `lanka-host admin` serves its admin page on this machine, `lanka-host <command>` runs one admin action (`lanka-host help`).

use lanka_host::base::config::{Env, HostConfig, env_problems, host_config, process_env};
use lanka_host::{BackupOptions, HostOptions, create_host, serve, stopped};

fn main() {
    let env = process_env();
    let problems = env_problems(&env);
    if !problems.is_empty() {
        eprintln!(
            "Lanka host: fix these settings first:\n{}",
            problems.iter().map(|p| format!("  {p}")).collect::<Vec<_>>().join("\n")
        );
        std::process::exit(1);
    }
    let config = host_config(&env);
    let argv: Vec<String> = std::env::args().skip(1).collect();
    match argv.first().map(String::as_str) {
        None => {}
        Some("serve") if argv.len() == 1 => {}
        Some(_) => std::process::exit(lanka_host::admin::command::main(&argv, &config)),
    }
    let rt = tokio::runtime::Runtime::new().unwrap_or_else(|e| {
        eprintln!("Lanka host: {e}");
        std::process::exit(1);
    });
    rt.block_on(run(config, env));
}

async fn run(config: HostConfig, env: Env) {
    let host = match create_host(HostOptions {
        data: config.data.clone(),
        url: config.url.clone(),
        debounce_ms: config.debounce_ms,
        max_file_mb: Some(config.max_file_mb),
        admin_socket: true,
        backups: Some(BackupOptions {
            dir: config.backups.clone(),
            keep: config.backup_keep as usize,
            hour: config.backup_hour,
        }),
    })
    .await
    {
        Ok(h) => h,
        Err(e) => {
            eprintln!("Lanka host: couldn't start: {e}");
            std::process::exit(1);
        }
    };
    if let Err(problem) = host.configure_mail(&env) {
        eprintln!("Lanka host: {problem}");
        std::process::exit(1);
    }
    let passwords = env.get("LANKA_HOST_PASSWORDS").is_some_and(|s| s.trim() == "1");
    drop(env);
    if passwords && let Err(e) = host.auth.passwords.enable(&host.db) {
        eprintln!("Lanka host: could not enable password sign-in: {e}");
        std::process::exit(1);
    }
    if let Some(url) = config.download_url {
        host.set_download_url(url);
    }
    if config.web_admin {
        host.enable_web_admin().expect("validated web admin origin");
        println!("Web dashboard enabled. Run lanka-host admin-link on this server to sign in.");
    }
    let accounts = host.auth.list_users().map(|u| u.len()).unwrap_or(0);
    let data = config.data.display().to_string();
    let url = config.url.clone();
    let ready = move |address: String| {
        println!(
            "Lanka host listening on {address}{}, data in {data}",
            url.map(|u| format!(" (people's apps use {u})")).unwrap_or_default()
        );
        if accounts == 0 && !config.web_admin {
            println!("No accounts yet: make the first admin on the admin page, `lanka-host admin` on this machine.");
        }
    };
    if let Err(e) = serve(host, config.port, &config.bind, ready, stopped()).await {
        eprintln!("Lanka host: {e}");
        std::process::exit(1);
    }
}
