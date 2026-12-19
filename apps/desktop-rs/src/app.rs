//! Lanka's desktop app: a window holding your Lanka, a tray icon, start at login, one running copy per data folder, and
//! invite links (`lanka://join`, links.rs) opened on the engine's Join page. Your own Lanka is the engine (engine.rs), a
//! sidecar the window reaches over loopback with this start's key. `--background` starts without showing the window.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::Duration;

use tauri::image::Image;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use tauri::webview::cookie::{Cookie, SameSite};
use tauri::webview::{DownloadEvent, NewWindowResponse};
use tauri::{AppHandle, Manager, RunEvent, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent, Wry};
use tauri_plugin_autostart::ManagerExt as _;
use tauri_plugin_notification::NotificationExt as _;
use tauri_plugin_updater::UpdaterExt as _;
use url::Url;

use crate::engine::{ENGINE_KEY_COOKIE, Engine, Listener, Sidecar};
use crate::frost::{self, Frost};
use crate::links::{self, DesktopLink};
use crate::updates::{self, Machine, UpdateState};
use crate::{instance, paths, vault};

const MAIN: &str = "main";
const UPDATE_FIRST: Duration = Duration::from_secs(10);
const UPDATE_EVERY: Duration = Duration::from_secs(24 * 3600);
/// The view's zoom steps, as a browser's.
const ZOOMS: [f64; 11] = [0.5, 0.67, 0.75, 0.8, 0.9, 1.0, 1.1, 1.25, 1.5, 1.75, 2.0];
/// The updater's signing key, built in by release.yml (the owner's secret); none: no updates.
const BUILT_PUBKEY: Option<&str> = option_env!("LANKA_UPDATER_PUBKEY");

pub struct Shell {
    app: AppHandle,
    #[cfg_attr(not(any(target_os = "macos", windows)), allow(dead_code))]
    data: PathBuf,
    frost: Option<Frost>,
    hidden: AtomicBool,
    quitting: AtomicBool,
    engine_stopped: AtomicBool,
    engine: OnceLock<Arc<Engine>>,
    origin: Mutex<Option<String>>,
    waiting_link: Mutex<Option<DesktopLink>>,
    start_url: OnceLock<Url>,
    zoom: Mutex<usize>,
    updates: Mutex<Machine>,
    update_on: AtomicBool,
    pending: Mutex<Option<(tauri_plugin_updater::Update, Vec<u8>)>>,
    tray: OnceLock<TrayIcon>,
    #[cfg(feature = "e2e")]
    pub record: crate::e2e::Record,
}

impl Shell {
    pub fn window(&self) -> Option<WebviewWindow> {
        self.app.get_webview_window(MAIN)
    }

    pub fn show(&self) {
        self.hidden.store(false, Ordering::SeqCst);
        if let Some(w) = self.window() {
            let _ = w.show();
            let _ = w.unminimize();
            let _ = w.set_focus();
        }
    }

    #[cfg_attr(not(feature = "e2e"), allow(dead_code))]
    pub fn engine(&self) -> Option<&Arc<Engine>> {
        self.engine.get()
    }

    pub fn update_state(&self) -> UpdateState {
        self.updates.lock().unwrap().state.clone()
    }

    fn back_to_start(&self, error: Option<&str>) {
        let (Some(w), Some(start)) = (self.window(), self.start_url.get()) else {
            return;
        };
        let mut url = start.clone();
        if let Some(e) = error {
            url.query_pairs_mut().clear().append_pair("error", e);
            self.hidden.store(false, Ordering::SeqCst);
        }
        let _ = w.navigate(url);
        if !self.hidden.load(Ordering::SeqCst) {
            self.show();
        }
    }

    fn start_engine(self: &Arc<Self>) {
        self.back_to_start(None);
        let Some(engine) = self.engine.get().cloned() else { return };
        let me = self.clone();
        thread::spawn(move || {
            if let Err(e) = engine.start() {
                me.back_to_start(Some(&format!("Lanka didn't start: {e}")));
            }
        });
    }

    /// The engine's page or the app's own: anything else opens in the system's browser.
    fn allowed(&self, url: &Url) -> bool {
        if matches!(url.scheme(), "tauri" | "about") || url.host_str() == Some("tauri.localhost") {
            return true;
        }
        let origin = self.origin.lock().unwrap().clone();
        if origin.is_some_and(|o| url.origin().ascii_serialization() == o) {
            return true;
        }
        self.open_outside(url.as_str());
        false
    }

    pub fn open_outside(&self, url: &str) {
        if !(url.starts_with("https:") || url.starts_with("http:")) {
            return;
        }
        #[cfg(feature = "e2e")]
        {
            let _ = tauri_plugin_opener::open_url::<&str, &str>;
            self.record.opened.lock().unwrap().push(url.to_string());
        }
        #[cfg(not(feature = "e2e"))]
        let _ = tauri_plugin_opener::open_url(url, None::<&str>);
    }

    pub fn open_link(&self, link: Option<DesktopLink>) {
        let Some(link) = link else { return };
        let origin = self.origin.lock().unwrap().clone();
        match (origin, self.window()) {
            (Some(o), Some(w)) => {
                if let Ok(u) = links::link_page(&o, &link).parse() {
                    let _ = w.navigate(u);
                }
            }
            _ => *self.waiting_link.lock().unwrap() = Some(link),
        }
        self.show();
    }

    /// A later start's arguments: `--quit`, an invite link, or the window.
    fn second_start(self: &Arc<Self>, args: Vec<String>) {
        if args.iter().any(|a| a == "--quit") {
            return self.quit();
        }
        match links::desktop_link_in(&args) {
            Some(link) => self.open_link(Some(link)),
            None if !args.iter().any(|a| a == "--background") => self.show(),
            None => {}
        }
    }

    // --- The view menu's moves

    pub fn go(&self, js: &str) {
        if let Some(w) = self.window() {
            let _ = w.eval(js);
        }
    }

    fn zoom_by(&self, step: i32) {
        let mut at = self.zoom.lock().unwrap();
        *at = if step == 0 {
            5
        } else {
            (*at as i32 + step).clamp(0, ZOOMS.len() as i32 - 1) as usize
        };
        if let Some(w) = self.window() {
            let _ = w.set_zoom(ZOOMS[*at]);
        }
    }

    // --- Quitting: the engine stops first

    pub fn quit(self: &Arc<Self>) {
        if self.quitting.swap(true, Ordering::SeqCst) {
            return;
        }
        let me = self.clone();
        thread::spawn(move || {
            if let Some(e) = me.engine.get() {
                e.stop();
            }
            me.engine_stopped.store(true, Ordering::SeqCst);
            // A downloaded update goes in on the way out, as Restart to update would put it
            let pending = me.pending.lock().unwrap().take();
            if let Some((update, bytes)) = pending {
                match update.install(bytes) {
                    Ok(()) => eprintln!("update: installed {}", update.version),
                    Err(e) => eprintln!("update: {e}"),
                }
            }
            me.app.exit(0);
        });
    }

    // --- Updates (updates.rs)

    fn changed(&self) {
        match self.update_state() {
            UpdateState::None => eprintln!("update: none"),
            UpdateState::Available { version, .. } => eprintln!("update: available {version}"),
            UpdateState::Downloading { version } => eprintln!("update: downloading {version}"),
            UpdateState::Ready { version } => eprintln!("update: ready {version}"),
        }
        self.refresh_menus();
        let state = serde_json::to_string(&self.update_state()).unwrap_or_default();
        self.go(&format!("window.__lankaUpdate && window.__lankaUpdate({state})"));
    }

    fn refresh_menus(&self) {
        if let Ok(menu) = app_menu(&self.app, &self.update_state()) {
            let _ = self.app.set_menu(menu);
        }
        if let (Some(tray), Ok(menu)) = (self.tray.get(), tray_menu(&self.app, &self.update_state())) {
            let _ = tray.set_menu(Some(menu));
        }
    }

    async fn check(self: Arc<Self>) {
        if matches!(self.update_state(), UpdateState::Ready { .. }) {
            return;
        }
        let updater = match self.app.updater_builder().build() {
            Ok(u) => u,
            Err(e) => return eprintln!("update: {e}"),
        };
        let update = match updater.check().await {
            Ok(Some(u)) => u,
            Ok(None) => return,
            Err(e) => return eprintln!("update: {e}"),
        };
        let version = update.version.clone();
        let download = self.updates.lock().unwrap().found(&version);
        self.changed();
        if !download {
            return;
        }
        match update.download(|_, _| {}, || {}).await {
            Ok(bytes) => {
                *self.pending.lock().unwrap() = Some((update, bytes));
                self.updates.lock().unwrap().downloaded(&version);
            }
            Err(e) => {
                eprintln!("update: {e}");
                self.updates.lock().unwrap().failed();
            }
        }
        self.changed();
    }

    /// Restart to update: the engine stops, the update goes in, the app starts again.
    fn restart_to_update(self: &Arc<Self>) {
        let Some((update, bytes)) = self.pending.lock().unwrap().take() else { return };
        let me = self.clone();
        thread::spawn(move || {
            me.quitting.store(true, Ordering::SeqCst);
            if let Some(e) = me.engine.get() {
                e.stop();
            }
            me.engine_stopped.store(true, Ordering::SeqCst);
            if let Err(e) = update.install(bytes) {
                eprintln!("update: {e}");
                me.app.exit(0);
                return;
            }
            me.app.restart();
        });
    }
}

struct EngineHears(Arc<Shell>);

impl Listener for EngineHears {
    fn save_blocked(&self) {
        self.0.show();
        notify(
            self.0.app.clone(),
            "Lanka is waiting to save before quitting".into(),
            "Free disk space or restore write access. Lanka will retry automatically.".into(),
        );
    }

    // A restart on the same address needs nothing: the page reconnects, and its cookie still holds this start's key
    fn ready(&self, url: &str, key: &str) {
        let shell = &self.0;
        let (Ok(parsed), Some(w)) = (Url::parse(url), shell.window()) else { return };
        let origin = parsed.origin().ascii_serialization();
        let here = w.url().map(|u| u.to_string()).unwrap_or_default();
        if shell.origin.lock().unwrap().as_deref() == Some(origin.as_str()) && here.starts_with(&format!("{origin}/")) {
            return;
        }
        *shell.origin.lock().unwrap() = Some(origin.clone());
        let first = shell
            .waiting_link
            .lock()
            .unwrap()
            .take()
            .map(|l| links::link_page(&origin, &l))
            .unwrap_or_else(|| url.to_string());
        // Lax, not Strict: WebKit holds a Strict cookie back from the first load, a move from the starting page's origin
        let cookie = Cookie::build((ENGINE_KEY_COOKIE, key.to_string()))
            .domain("127.0.0.1")
            .path("/")
            .http_only(true)
            .same_site(SameSite::Lax)
            .build();
        if let Err(e) = w.set_cookie(cookie) {
            eprintln!("cookie: {e}");
        }
        if let Ok(u) = first.parse() {
            let _ = w.navigate(u);
        }
    }

    fn failed(&self, text: &str) {
        self.0.back_to_start(Some(text));
    }
}

// --- What pages may ask (bridge.js; capabilities/default.json lets these through, and nothing else)

fn own_page(webview: &tauri::Webview) -> bool {
    webview.url().is_ok_and(|u| u.scheme() == "tauri" || u.host_str() == Some("tauri.localhost"))
}

#[tauri::command]
fn show_me(shell: State<'_, Arc<Shell>>) {
    shell.show();
}

#[tauri::command]
fn update_state(shell: State<'_, Arc<Shell>>) -> UpdateState {
    shell.update_state()
}

#[tauri::command]
fn update_restart(shell: State<'_, Arc<Shell>>) {
    shell.restart_to_update();
}

#[tauri::command]
fn retry(webview: tauri::Webview, shell: State<'_, Arc<Shell>>) {
    if own_page(&webview) {
        shell.start_engine();
    }
}

#[tauri::command]
fn notify(app: AppHandle, title: String, body: String) {
    let cut = |s: String, n: usize| s.chars().take(n).collect::<String>();
    let _ = app.notification().builder().title(cut(title, 200)).body(cut(body, 1000)).show();
}

#[tauri::command]
fn drag(window: tauri::Window, double: bool) {
    if double {
        let _ = if window.is_maximized().unwrap_or(false) {
            window.unmaximize()
        } else {
            window.maximize()
        };
    } else {
        let _ = window.start_dragging();
    }
}

// --- The menus

fn update_items(app: &AppHandle, state: &UpdateState) -> tauri::Result<Vec<MenuItem<Wry>>> {
    Ok(match state {
        UpdateState::Ready { version } => vec![MenuItem::with_id(
            app,
            "update-restart",
            format!("Restart to update to Lanka {version}"),
            true,
            None::<&str>,
        )?],
        UpdateState::Available { version, .. } => vec![MenuItem::with_id(
            app,
            "update-download",
            format!("Download Lanka {version}"),
            true,
            None::<&str>,
        )?],
        _ => vec![],
    })
}

fn app_menu(app: &AppHandle, state: &UpdateState) -> tauri::Result<Menu<Wry>> {
    let menu = Menu::new(app)?;
    #[cfg(target_os = "macos")]
    menu.append(&Submenu::with_items(
        app,
        "Lanka",
        true,
        &[
            &MenuItem::with_id(app, "about-lanka", "About Lanka…", true, None::<&str>)?,
            &MenuItem::with_id(app, "update-check", "Check for Updates…", true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::services(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::show_all(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "quit", "Quit Lanka", true, Some("CmdOrCtrl+Q"))?,
        ],
    )?)?;
    menu.append(&Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::undo(app, None)?,
            &PredefinedMenuItem::redo(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
        ],
    )?)?;
    let view = Submenu::with_items(
        app,
        "View",
        true,
        &[
            &MenuItem::with_id(app, "back", "Back", true, None::<&str>)?,
            &MenuItem::with_id(app, "forward", "Forward", true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "reload", "Reload", true, Some("CmdOrCtrl+R"))?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "zoom-reset", "Actual Size", true, Some("CmdOrCtrl+0"))?,
            &MenuItem::with_id(app, "zoom-in", "Zoom In", true, Some("CmdOrCtrl+="))?,
            &MenuItem::with_id(app, "zoom-out", "Zoom Out", true, Some("CmdOrCtrl+-"))?,
            &PredefinedMenuItem::separator(app)?,
        ],
    )?;
    #[cfg(target_os = "macos")]
    view.append(&PredefinedMenuItem::fullscreen(app, None)?)?;
    #[cfg(not(target_os = "macos"))]
    view.append(&MenuItem::with_id(app, "fullscreen", "Toggle Full Screen", true, Some("F11"))?)?;
    menu.append(&view)?;
    let window = Submenu::with_items(
        app,
        "Window",
        true,
        &[
            &PredefinedMenuItem::minimize(app, None)?,
            &PredefinedMenuItem::maximize(app, None)?,
            &PredefinedMenuItem::close_window(app, None)?,
        ],
    )?;
    #[cfg(not(target_os = "macos"))]
    window.append_items(&[
        &PredefinedMenuItem::separator(app)?,
        &MenuItem::with_id(app, "quit", "Quit Lanka", true, Some("Ctrl+Q"))?,
    ])?;
    menu.append(&window)?;
    let updates = update_items(app, state)?;
    if !updates.is_empty() || !cfg!(target_os = "macos") {
        let help = Submenu::new(app, "Help", true)?;
        #[cfg(not(target_os = "macos"))]
        help.append_items(&[
            &MenuItem::with_id(app, "about-lanka", "About Lanka…", true, None::<&str>)?,
            &MenuItem::with_id(app, "update-check", "Check for Updates…", true, None::<&str>)?,
        ])?;
        for item in &updates {
            help.append(item)?;
        }
        menu.append(&help)?;
    }
    Ok(menu)
}

fn tray_menu(app: &AppHandle, state: &UpdateState) -> tauri::Result<Menu<Wry>> {
    let menu = Menu::new(app)?;
    menu.append(&MenuItem::with_id(app, "open", "Open Lanka", true, None::<&str>)?)?;
    for item in update_items(app, state)? {
        menu.append(&item)?;
    }
    let login = app.autolaunch().is_enabled().unwrap_or(false);
    menu.append_items(&[
        &PredefinedMenuItem::separator(app)?,
        &CheckMenuItem::with_id(app, "login", "Start at login", true, login, None::<&str>)?,
        &PredefinedMenuItem::separator(app)?,
        &MenuItem::with_id(app, "quit", "Quit Lanka", true, None::<&str>)?,
    ])?;
    Ok(menu)
}

/// A menu's item, by id: the app's menu and the tray's share them.
pub fn menu_action(shell: &Arc<Shell>, id: &str) {
    match id {
        "open" => shell.show(),
        "quit" => shell.quit(),
        "back" => shell.go("history.back()"),
        "forward" => shell.go("history.forward()"),
        "reload" => shell.go("location.reload()"),
        "zoom-reset" => shell.zoom_by(0),
        "zoom-in" => shell.zoom_by(1),
        "zoom-out" => shell.zoom_by(-1),
        "fullscreen" => {
            if let Some(w) = shell.window() {
                let _ = w.set_fullscreen(!w.is_fullscreen().unwrap_or(false));
            }
        }
        "login" => {
            let auto = shell.app.autolaunch();
            let _ = if auto.is_enabled().unwrap_or(false) { auto.disable() } else { auto.enable() };
            shell.refresh_menus();
        }
        "about-lanka" | "update-check" => {
            shell.show();
            let check = id == "update-check";
            let page = if check { "releases/latest" } else { "" };
            shell.go(&format!("if(window.dispatchEvent(new CustomEvent('lanka-about',{{detail:{check},cancelable:true}}))) window.open('https://github.com/YlitaloJuha/lanka/{page}','_blank','noreferrer')"));
        }
        "update-restart" => shell.restart_to_update(),
        "update-download" => {
            if let UpdateState::Available { url, .. } = shell.update_state() {
                shell.open_outside(&url);
            }
        }
        _ => {}
    }
}

// --- The window

/// A data folder's own web storage (WebKit's per-identifier data stores): tests on temp folders keep apart.
#[cfg(target_os = "macos")]
fn store_id(data: &std::path::Path) -> [u8; 16] {
    use sha1::Digest;
    let digest = sha1::Sha1::digest(data.to_string_lossy().as_bytes());
    let mut id = [0u8; 16];
    id.copy_from_slice(&digest[..16]);
    id[6] = (id[6] & 0x0f) | 0x50;
    id[8] = (id[8] & 0x3f) | 0x80;
    id
}

fn create_window(app: &AppHandle, shell: &Arc<Shell>, visible: bool) -> tauri::Result<WebviewWindow> {
    let bridge = include_str!("bridge.js").replace("__FROST__", shell.frost.map_or("", Frost::name));
    let (nav, new_window, title, download) = (shell.clone(), shell.clone(), shell.clone(), shell.clone());
    let mut b = WebviewWindowBuilder::new(app, MAIN, WebviewUrl::App("index.html".into()))
        .title("Lanka")
        .inner_size(1280.0, 820.0)
        .min_inner_size(800.0, 560.0)
        .visible(visible)
        .initialization_script(bridge)
        // A hidden window's page keeps running, slowed: it raises the notifications while Lanka sits in the tray
        .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Throttle)
        .on_navigation(move |url| nav.allowed(url))
        .on_new_window(move |url, _| {
            let same = new_window
                .origin
                .lock()
                .unwrap()
                .clone()
                .is_some_and(|o| url.origin().ascii_serialization() == o);
            if same {
                if let Some(w) = new_window.window() {
                    let _ = w.navigate(url);
                }
            } else {
                new_window.open_outside(url.as_str());
            }
            NewWindowResponse::Deny
        })
        .on_document_title_changed(move |_, t| {
            if let Some(w) = title.window() {
                let _ = w.set_title(&t);
            }
        })
        .on_download(move |_, event| {
            match event {
                DownloadEvent::Requested { url, destination } => {
                    // Saved in Downloads, under a name of its own; the desktop e2e names another folder
                    if let Some(dir) = std::env::var_os("LANKA_DESKTOP_DOWNLOADS") {
                        let name = destination.file_name().map(|n| n.to_owned()).unwrap_or_else(|| "download".into());
                        *destination = PathBuf::from(dir).join(name);
                    }
                    #[cfg(feature = "e2e")]
                    download.record.download_started(url.as_str(), destination);
                    #[cfg(not(feature = "e2e"))]
                    let _ = (&download, url);
                }
                DownloadEvent::Finished { url, success, .. } => {
                    #[cfg(feature = "e2e")]
                    download.record.download_finished(url.as_str(), success);
                    #[cfg(not(feature = "e2e"))]
                    let _ = (url, success);
                }
                _ => {}
            }
            true
        });
    #[cfg(target_os = "macos")]
    {
        b = b.profile_identifier(store_id(&shell.data));
    }
    #[cfg(windows)]
    {
        b = b.data_directory(shell.data.join("window").join("webview2"));
    }
    b = match shell.frost {
        Some(Frost::Mac) => {
            #[cfg(target_os = "macos")]
            {
                use tauri::utils::config::WindowEffectsConfig;
                use tauri::window::{Effect, EffectState};
                b.transparent(true)
                    .effects(WindowEffectsConfig {
                        effects: vec![Effect::Sidebar],
                        state: Some(EffectState::FollowsWindowActiveState),
                        radius: None,
                        color: None,
                        interactive: false,
                    })
                    .title_bar_style(tauri::TitleBarStyle::Overlay)
                    .hidden_title(true)
                    .traffic_light_position(tauri::LogicalPosition::new(14.0, 22.0))
            }
            #[cfg(not(target_os = "macos"))]
            b
        }
        Some(Frost::Win) => {
            use tauri::utils::config::WindowEffectsConfig;
            use tauri::window::Effect;
            b.transparent(true).effects(WindowEffectsConfig {
                effects: vec![Effect::Mica],
                state: None,
                radius: None,
                color: None,
                interactive: false,
            })
        }
        None => b.background_color(tauri::window::Color(0xf4, 0xf5, 0xf7, 0xff)),
    };
    let w = b.build()?;
    if shell.frost.is_none() && w.theme().is_ok_and(|t| t == tauri::Theme::Dark) {
        let _ = w.set_background_color(Some(tauri::window::Color(0x16, 0x18, 0x1d, 0xff)));
    }
    Ok(w)
}

// --- Starting and quitting

pub fn run(args: Vec<String>) {
    let background = args.iter().any(|a| a == "--background");
    // An older MCP bridge may still be running after the app is updated.
    if background && std::env::var_os("LANKA_APP_EXE").is_some() {
        return;
    }
    let data = paths::data_dir(&args);
    let (held, listener, token) = match instance::claim(&data.join("window"), &args) {
        // `Lanka --quit` with none running: nothing to do
        Ok(instance::Start::First(..)) if args.iter().any(|a| a == "--quit") => return,
        Ok(instance::Start::First(held, listener, token)) => (held, listener, token),
        Ok(instance::Start::Handed) => return,
        Err(e) => {
            eprintln!("Lanka: {e}");
            std::process::exit(1);
        }
    };
    let mut context = tauri::generate_context!();
    // Updates: a signing key built in, or a test feed with its own (scripts/desktop-update-test.ts); http only on loopback
    let feed = std::env::var("LANKA_UPDATE_FEED").ok().filter(|f| !f.is_empty());
    let pubkey = match &feed {
        Some(_) => std::env::var("LANKA_UPDATER_PUBKEY").ok().or(BUILT_PUBKEY.map(String::from)),
        None => BUILT_PUBKEY.map(String::from),
    }
    .filter(|k| !k.is_empty());
    let update_on = pubkey.is_some() && (feed.is_some() || paths::installed()) && !paths::DEV_BUILD;
    let loopback_feed = feed
        .as_deref()
        .is_some_and(|f| f.starts_with("http://127.0.0.1:") || f.starts_with("http://localhost:"));
    context.config_mut().plugins.0.insert(
        "updater".into(),
        serde_json::json!({ "pubkey": pubkey.unwrap_or_default(), "endpoints": [updates::endpoint(feed.as_deref())], "dangerousInsecureTransportProtocol": loopback_feed }),
    );

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, None))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![show_me, update_state, update_restart, retry, notify, drag])
        .setup(move |app| {
            let handle = app.handle().clone();
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Regular);
            let shell = Arc::new(Shell {
                app: handle.clone(),
                data: data.clone(),
                frost: frost::frost(),
                hidden: AtomicBool::new(background),
                quitting: AtomicBool::new(false),
                engine_stopped: AtomicBool::new(false),
                engine: OnceLock::new(),
                origin: Mutex::new(None),
                waiting_link: Mutex::new(links::desktop_link_in(&args)),
                start_url: OnceLock::new(),
                zoom: Mutex::new(5),
                updates: Mutex::new(Machine::new(paths::installed() && !cfg!(target_os = "linux"))),
                update_on: AtomicBool::new(update_on),
                pending: Mutex::new(None),
                tray: OnceLock::new(),
                #[cfg(feature = "e2e")]
                record: Default::default(),
            });
            app.manage(shell.clone());
            let exe = std::env::current_exe().unwrap_or_default();
            let vault_data = data.clone();
            let engine = Engine::new(
                data.clone(),
                Sidecar::from_env().unwrap_or_else(|| Sidecar::bundled(&paths::engine_path())),
                // Claude Code's plugin starts this app as its MCP server (`Lanka --mcp`); the web app and icon packs are resources
                {
                    let mut env = vec![
                        ("LANKA_APP_EXE".into(), exe.to_string_lossy().into_owned()),
                        ("LANKA_APP_DATA".into(), data.to_string_lossy().into_owned()),
                    ];
                    for (key, found) in [("LANKA_WEB_DIST", paths::web_dist()), ("LANKA_ICON_PACKS", paths::icon_packs())] {
                        if let Some(p) = found {
                            env.push((key.into(), p.to_string_lossy().into_owned()));
                        }
                    }
                    env
                },
                Box::new(move || vault::vault_key(&vault_data)),
                Box::new(EngineHears(shell.clone())),
            );
            let _ = shell.engine.set(engine);

            let w = create_window(&handle, &shell, !background)?;
            let _ = shell.start_url.set(w.url()?);
            let me = shell.clone();
            w.on_window_event(move |e| {
                if let WindowEvent::CloseRequested { api, .. } = e
                    && !me.quitting.load(Ordering::SeqCst)
                {
                    // Closing the window keeps Lanka running in the tray: Quit stops it
                    api.prevent_close();
                    if let Some(w) = me.window() {
                        let _ = w.hide();
                    }
                }
            });
            handle.set_menu(app_menu(&handle, &UpdateState::None)?)?;
            let me = shell.clone();
            handle.on_menu_event(move |_, e| menu_action(&me, e.id().as_ref()));
            let me = shell.clone();
            let tray = TrayIconBuilder::with_id("lanka")
                .icon(Image::from_bytes(include_bytes!("../icons/32x32.png"))?)
                .tooltip("Lanka")
                .menu(&tray_menu(&handle, &UpdateState::None)?)
                .show_menu_on_left_click(!cfg!(windows))
                .on_tray_icon_event(move |_, e| {
                    // Windows: a click on the icon brings the window back, as people expect there
                    if cfg!(windows)
                        && let TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        }
                        | TrayIconEvent::DoubleClick { button: MouseButton::Left, .. } = e
                    {
                        me.show();
                    }
                })
                .build(&handle)?;
            let _ = shell.tray.set(tray);

            let me = shell.clone();
            instance::listen(listener.try_clone()?, token.clone(), move |args| me.second_start(args));
            // Installed builds only: a development run must not take the links over
            #[cfg(any(windows, target_os = "linux"))]
            if paths::installed() && !paths::DEV_BUILD {
                use tauri_plugin_deep_link::DeepLinkExt;
                let _ = handle.deep_link().register_all();
            }
            #[cfg(feature = "e2e")]
            crate::e2e::serve(shell.clone())?;
            shell.start_engine();
            if shell.update_on.load(Ordering::SeqCst) {
                let me = shell.clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(UPDATE_FIRST).await;
                    loop {
                        me.clone().check().await;
                        tokio::time::sleep(UPDATE_EVERY).await;
                    }
                });
            }
            Ok(())
        })
        .build(context)
        .expect("Lanka's window");
    let _held = held;
    app.run(|app, event| {
        let Some(shell) = app.try_state::<Arc<Shell>>().map(|s| s.inner().clone()) else {
            return;
        };
        match event {
            RunEvent::ExitRequested { api, .. } if !shell.engine_stopped.load(Ordering::SeqCst) => {
                api.prevent_exit();
                shell.quit();
            }
            #[cfg(target_os = "macos")]
            RunEvent::Reopen { .. } => shell.show(),
            #[cfg(target_os = "macos")]
            RunEvent::Opened { urls } => {
                let urls: Vec<String> = urls.iter().map(|u| u.to_string()).collect();
                shell.open_link(links::desktop_link_in(&urls));
            }
            _ => {}
        }
    });
}
