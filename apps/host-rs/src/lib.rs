//! Lanka's team host in Rust: the HTTP API, `/sync` protocol, `host.sqlite` and blob layout. This file is the wiring.

pub mod access;
pub mod admin;
pub mod base;
pub mod blobs;
mod brand;
mod mail;
pub mod ops;
pub mod sync;

use access::auth::HostAuth;
use access::invites::InviteStore;
use access::routes as r;
use access::store::AccessStore;
use axum::Router;
use axum::http::{HeaderValue, header};
use axum::routing::{delete, get, patch, post};
use base::db::{Db, open_db};
use base::lock::FolderLock;
use blobs::BlobStore;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use sync::SyncService;

pub struct HostOptions {
    pub data: PathBuf,
    /// The public address (LANKA_HOST_URL), as an origin.
    pub url: Option<String>,
    /// Milliseconds after the last edit before a doc is stored.
    pub debounce_ms: u64,
    pub max_file_mb: Option<u64>,
    /// Serve the admin socket (the running host does).
    pub admin_socket: bool,
    /// Where backups go, how many stay, and the nightly hour (none: `<data>/backups`, 7, no schedule).
    pub backups: Option<BackupOptions>,
}

pub struct BackupOptions {
    pub dir: PathBuf,
    pub keep: usize,
    pub hour: Option<u32>,
}

pub struct Host {
    pub db: Db,
    pub auth: HostAuth,
    pub access: AccessStore,
    pub invites: InviteStore,
    pub blobs: BlobStore,
    pub sync: SyncService,
    pub backups: ops::backup::BackupService,
    pub url: Option<String>,
    pub data: PathBuf,
    pub started: Instant,
    pub(crate) web_admin: OnceLock<admin::web::WebAdmin>,
    mail: OnceLock<mail::Mailer>,
    download_url: OnceLock<String>,
    listened: OnceLock<String>,
    admin: Mutex<Option<admin::socket::AdminSocket>>,
    _lock: FolderLock,
}

impl Host {
    pub fn enable_web_admin(&self) -> Result<(), String> {
        let origin = self
            .url
            .as_deref()
            .filter(|url| base::config::admin_origin(url))
            .ok_or("Set an HTTPS LANKA_HOST_URL first")?;
        self.web_admin
            .set(admin::web::WebAdmin::new(origin))
            .map_err(|_| "Web admin already enabled".into())
    }

    pub fn set_download_url(&self, url: String) {
        let _ = self.download_url.set(url);
    }

    fn download_url(&self) -> &str {
        self.download_url.get().map_or(r::APP_DOWNLOAD, String::as_str)
    }

    /// The address it answers on, once listening.
    pub fn listened(&self) -> Option<String> {
        self.listened.get().cloned()
    }

    /// Closes every connection, stores every doc, then lets go of the folder (the database closes as the host drops).
    pub async fn close(&self) {
        let admin = self.admin.lock().unwrap_or_else(|e| e.into_inner()).take();
        if let Some(a) = admin {
            a.close().await;
        }
        self.backups.stop();
        self.backups.settled().await;
        self.sync.close().await;
    }
}

pub async fn create_host(opts: HostOptions) -> Result<Arc<Host>, String> {
    base::lock::make_private_dir(&opts.data).map_err(|e| e.to_string())?;
    let lock = FolderLock::hold(&opts.data)?;
    let db = open_db(&opts.data.join("host.sqlite"))?;
    let access = AccessStore::new(db.clone());
    let invites = InviteStore::new(db.clone(), access.clone());
    let max = opts.max_file_mb.map(|mb| mb * 1_000_000).unwrap_or(base::limits::FILE_BYTES);
    let blobs = BlobStore::new(db.clone(), opts.data.join("blobs"), max);
    blobs.clear_partial();
    // The sync reads access through its own store: sharing ours, whose events go to the sync, would keep both alive for good
    let sync = SyncService::new(db.clone(), AccessStore::new(db.clone()), Duration::from_millis(opts.debounce_ms));
    access.set_events(Arc::new(sync.clone()));
    let auth = HostAuth::new(db.clone());
    auth.set_events(Arc::new(sync.clone()));
    let (backup_dir, keep, hour) = match opts.backups {
        Some(b) => (b.dir, b.keep, b.hour),
        None => (opts.data.join("backups"), 7, None),
    };
    let host = Arc::new(Host {
        backups: ops::backup::BackupService::new(backup_dir, keep),
        db,
        auth,
        access,
        invites,
        blobs,
        sync,
        url: opts.url,
        data: opts.data.clone(),
        started: Instant::now(),
        web_admin: OnceLock::new(),
        mail: OnceLock::new(),
        download_url: OnceLock::new(),
        listened: OnceLock::new(),
        admin: Mutex::new(None),
        _lock: lock,
    });
    if let Some(hour) = hour {
        ops::backup::schedule(&host, hour);
    }
    if opts.admin_socket {
        let service = Arc::new(admin::AdminService::new(host.clone(), true));
        let handle: admin::socket::Handle = Arc::new(move |op, args| {
            let service = service.clone();
            Box::pin(async move { service.call(&op, args).await.map_err(|e| e.message) })
        });
        let socket = admin::socket::serve_admin(&opts.data, handle)
            .await
            .map_err(|e| format!("The admin socket couldn't start: {e}"))?;
        *host.admin.lock().unwrap_or_else(|e| e.into_inner()) = Some(socket);
    }
    Ok(host)
}

async fn security_headers(req: axum::extract::Request, next: axum::middleware::Next) -> axum::response::Response {
    let mut res = next.run(req).await;
    let h = res.headers_mut();
    h.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    h.insert(header::REFERRER_POLICY, HeaderValue::from_static("no-referrer"));
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    res
}

pub fn router(host: Arc<Host>) -> Router {
    let routes = if host.web_admin.get().is_some() {
        admin::web::routes(host.clone())
    } else {
        Router::new()
    };
    routes
        .route("/health", get(ops::health_route))
        .route("/sync", get(sync::socket::sync_route))
        .route("/join/{token}", get(r::join_page_route))
        .route("/api/auth/challenge", post(r::challenge))
        .route("/api/auth/sign-in", post(r::sign_in))
        .route("/api/auth/session", get(r::session))
        .route("/api/auth/sign-out", post(r::sign_out))
        .route("/api/devices", get(r::devices).post(r::add_device))
        .route("/api/devices/invite", post(r::device_invite))
        .route("/api/devices/{id}", delete(r::revoke_device))
        .route("/api/password/register", post(access::password::register))
        .route("/api/password/start", post(access::password::start))
        .route("/api/password/finish", post(access::password::finish))
        .route("/api/join/check", post(r::join_check))
        .route("/api/join", post(r::join))
        .route("/api/projects", get(r::my_projects).post(r::create_project))
        .route("/api/projects/{id}", patch(r::rename_project).delete(r::delete_project))
        .route("/api/teams", get(r::my_teams))
        .route("/api/teams/{id}/members", get(r::team_members))
        .route("/api/teams/{id}/projects", get(r::team_projects))
        .route("/api/teams/{id}/members/{user_id}", patch(r::set_team_role).delete(r::remove_from_team))
        .route("/api/teams/{id}/invites", get(r::team_invites).post(r::create_team_invite))
        .route("/api/teams/{id}/invites/{invite_id}", delete(r::revoke_team_invite))
        .route("/api/projects/{id}/members", get(r::members))
        .route("/api/projects/{id}/members/{user_id}", patch(r::set_member_role).delete(r::remove_member))
        .route("/api/projects/{id}/invites", get(r::invites).post(r::create_invite))
        .route("/api/projects/{id}/invites/{invite_id}", delete(r::revoke_invite))
        .route("/api/projects/{id}/blobs", get(blobs::list_route))
        .route("/api/projects/{id}/blobs/{hash}", get(blobs::get_route).put(blobs::put_route))
        .fallback(r::not_found)
        .layer(axum::extract::DefaultBodyLimit::disable())
        .layer(axum::middleware::from_fn(security_headers))
        .with_state(host)
}

/// Listens until `stop` resolves, then closes the host. Returns the address it answered on once listening.
pub async fn serve(
    host: Arc<Host>,
    port: u16,
    bind: &str,
    ready: impl FnOnce(String),
    stop: impl std::future::Future<Output = ()> + Send + 'static,
) -> Result<(), String> {
    let listener = tokio::net::TcpListener::bind((bind, port))
        .await
        .map_err(|e| format!("couldn't listen on {bind}:{port}: {e}"))?;
    let at = listener.local_addr().map_err(|e| e.to_string())?;
    let address = match at {
        SocketAddr::V4(a) => format!("http://{}:{}", a.ip(), a.port()),
        SocketAddr::V6(a) => format!("http://[{}]:{}", a.ip(), a.port()),
    };
    let _ = host.listened.set(address.clone());
    ready(address);
    let app = router(host.clone()).into_make_service_with_connect_info::<SocketAddr>();
    let closing = host.clone();
    axum::serve(listener, app)
        .with_graceful_shutdown(async move {
            stop.await;
            // Sockets close first, so the server's own wait ends
            closing.sync.close().await;
        })
        .await
        .map_err(|e| e.to_string())?;
    host.close().await;
    Ok(())
}

/// SIGINT or SIGTERM (Ctrl+C on Windows): the host and the admin page stop on either.
pub async fn stopped() {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{SignalKind, signal};
        let mut term = signal(SignalKind::terminate()).expect("a SIGTERM handler");
        tokio::select! {
            _ = tokio::signal::ctrl_c() => {}
            _ = term.recv() => {}
        }
    }
    #[cfg(not(unix))]
    {
        let _ = tokio::signal::ctrl_c().await;
    }
}
