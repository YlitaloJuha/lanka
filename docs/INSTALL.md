# Install Lanka

**The app** is for each person, on a Mac or Windows: Lanka on your computer, yours alone ([The desktop app](#the-desktop-app)). **A team** shares projects through a **host**, a small sync server one person runs from source behind an HTTPS proxy ([A team host](#a-team-host)). **From source**, the Rust engine runs for development ([From source](#from-source)). The Windows app is new and not yet tried by hand.

## The desktop app

**Lanka 1.0.0 is available as source.** [Build the desktop app](#building-the-app) for your computer. When installers are published, they will appear on the [GitHub releases page](https://github.com/YlitaloJuha/lanka/releases). The Apple silicon build uses a disk image (`.dmg`) and the Windows x64 build uses an installer (`-setup.exe`). Check the notes for that build’s signing status.

**Install on a Mac.** Open the disk image, drag Lanka onto Applications, then launch it from Applications and eject the disk. When replacing an older copy, choose **Quit Lanka** in the menu bar first. A local build uses an ad hoc signature and has no Apple notarization.

**Upgrading an existing library?** Quit Lanka and copy the app’s data folder before starting 1.0.0. This version upgrades the journal to schema 55 on first open. Older builds cannot read the upgraded journal. To go back, quit the new app and restore the complete copy you saved. Keep the newer folder separately if it contains work you need.

On first launch, enter your name and choose Mouse or Trackpad. You can start working locally without creating a team account.

Lanka lives in the menu bar: **Open Lanka**, **Start at login** and **Quit Lanka**. Closing the window keeps it running. Its data stays in the app's own folder (`~/Library/Application Support/io.github.ylitalojuha.lanka`, `%LOCALAPPDATA%\io.github.ylitalojuha.lanka` on Windows), backed up every night. An older Lanka's data there is moved to the new layout at the first start, after a backup.

**Uninstall:** on a Mac, quit Lanka and drag it to the Bin; its data folder stays. On Windows, uninstall it from **Settings → Apps**: it asks whether to delete Lanka's data too (your canvases, their backups and the app's settings). **No** keeps it for a later install. Claude Code keeps the Lanka plugin and its settings until you remove the plugin there.

**Work with your team:** an invite link and its password from a project's owner bring you onto your team's host. The link opens the host's page: **Open in Lanka** brings up one card in the app, where you type the invite password and **Join as** your name. That makes your account there; your computer then signs in with a key of its own, with no password to remember (**Settings → Accounts**; **Add a device** there brings your other computers). To share a project of yours, open its settings and choose **Publish to <host>…**; then **Invite** (in the canvas header or the project's settings) makes an invite link and password to send. Hosted projects show beside your own and sync through the host, also after time offline; a Mac may ask once for Local Network access: allow it.

Choose **Connect AI** at the bottom of the sidebar, then **Set up** for Codex CLI or Claude Code. Lanka installs the CLI if needed and guides you through browser sign-in. Keep Lanka running while you use its tools. Open **AI chat** and send a message. Both providers can answer in the background. A terminal session is optional. Both start in **Suggest edits** so you can [review changes privately](MANUAL.md#review-suggestions-in-chat). See the [setup guide](GUIDE.md#connect-ai-claude-code-and-codex-cli).

**Updates.** A build with the updater configured checks for published updates at startup and once a day. When an update is ready, select your initials in the sidebar and choose **Restart to update**. If you see **Download Lanka …**, install the new build manually. For a build from source, pull the changes and rebuild.

### Building the app

Start from a checkout of the [source repository](https://github.com/YlitaloJuha/lanka). Install Node.js 26, pnpm 12, [Rust](https://rustup.rs) and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your platform. Run these commands from the repository root.

```bash
pnpm install --frozen-lockfile
node scripts/desktop-rs.ts build
```

On Mac, install Python 3.11 or later with pip for the DMG step. Set `PYTHON` to select its executable. The build downloads three pinned build tools into a temporary directory, verifies their hashes and writes the Finder layout without controlling Finder. It produces `target/release/bundle/macos/Lanka.app` and an image in `target/release/bundle/dmg`. Windows uses the NSIS installer. `Lanka --quit` quits a running Lanka. `LANKA_DESKTOP_DATA=<folder>` runs it on other data.

For development on a Mac, use `LANKA_DEV_BUILD=1 node scripts/desktop-rs.ts build`. **Lanka Dev** keeps a separate library in `~/Library/Application Support/io.github.ylitalojuha.lanka.dev`. Back it up separately from the standard app.

## A team host

The host keeps a team's shared projects: accounts (no passwords: each computer signs in with its own key), projects with their members and invite links, each doc's merged state and the files. It shows no canvases itself: everyone uses the desktop app. Run it on a machine everyone can reach, behind an HTTPS proxy.

Install [Rust](https://rustup.rs). The `rustup` tool uses the version pinned in `rust-toolchain.toml`. Clone the [public source](https://github.com/YlitaloJuha/lanka) and build the host. If you already have a checkout, run just the build command from its root.

```bash
git clone https://github.com/YlitaloJuha/lanka.git
cd lanka
cargo build --locked --release -p lanka-host
```

That leaves the program at `target/release/lanka-host`; copy it anywhere (`/usr/local/bin`, say). Start it:

```bash
LANKA_HOST_DATA=/srv/lanka-host LANKA_HOST_URL=https://lanka.example.com ./target/release/lanka-host
```

It listens on `127.0.0.1:3400`. A wrong setting stops the start and says which. Settings come from the environment only:

| Setting | What it does |
|---|---|
| `LANKA_HOST_DATA` | The data folder, an absolute path (default `data/host` in the checkout it was built in): `host.sqlite` and the files. |
| `LANKA_HOST_URL` | The address people reach it at, like `https://lanka.example.com`. Setup, reset and invite links start with it. |
| `LANKA_HOST_PORT`, `LANKA_HOST_BIND` | The port (3400) and the address to listen on (`127.0.0.1`). |
| `LANKA_HOST_BACKUPS` | Where backups go (default `backups/` in the data folder). |
| `LANKA_HOST_BACKUP_HOUR`, `LANKA_HOST_BACKUP_KEEP` | The nightly backup's hour (3, or `off`) and how many to keep (7). |
| `LANKA_HOST_MAX_FILE_MB` | A canvas or comment file's size cap (100). |

**The proxy:** put an HTTPS proxy on the same machine in front of it, with a certificate everyone's computers trust, and pass the `/sync` WebSocket through. With Caddy and a domain:

```
lanka.example.com {
	reverse_proxy 127.0.0.1:3400
}
```

**First admin:** run `lanka-host admin` on the host's machine, with the same `LANKA_HOST_*` settings, and open the link it prints: the admin page, on that machine only (on a server, tunnel its port over SSH: [ADMIN.md](ADMIN.md#the-hosts-admin)). On a new host it asks for your name first and gives a setup link with its password: open the link in Lanka on your computer and type the password. Then publish a project and invite people from the app. `lanka-host help` lists the admin's commands, for scripts. Looking after the host: [ADMIN.md](ADMIN.md).

**Update:** stop it (Ctrl-C, or its service), `git pull`, `cargo build --release -p lanka-host`, start it again. Moving from a host with email and password (before 0.4): sessions stay, and each app registers its key at its next start; old invite links stop.

## From source

For development. You need Node 26, pnpm and [Rust](https://rustup.rs). In the Lanka folder, after `pnpm install`:

```bash
pnpm dev
```

and, in another terminal, the engine with a key of your own (16 characters or more):

```bash
LANKA_ENGINE_KEY=<16+ characters> cargo run -p lanka-engine
```

The web app runs with live reload on 5173 and the engine on 3000 ([CONTRIBUTING.md](CONTRIBUTING.md)). The engine refuses to start without a key and answers only a browser that holds it: open the web app, then in its console run `document.cookie = 'lanka-engine=<key>; path=/; SameSite=Strict'` and reload. `pnpm build` then the engine alone serves the built web app at `http://localhost:3000` (the same cookie there). The first visit asks for your name and input device because the engine is one person's, like the desktop app.

The engine reads `LANKA_*` settings from its environment, and stops at start with a clear message when one is wrong. The backup ones and the upload limit are also set in **Settings**; one set in the environment shows there read-only.

| Setting | What it does |
|---|---|
| `LANKA_ENGINE_KEY` | Required: the key a browser or the app must hold (16 characters or more; the browser keeps it as its `lanka-engine` cookie). The desktop app makes one for its engine. |
| `LANKA_PORT` | The port (default 3000). |
| `LANKA_HOST_BIND` | The address to listen on (default `127.0.0.1`: this machine only). |
| `LANKA_DB`, `LANKA_LIBRARY`, `LANKA_DATA_DIR` | The journal (default `./data/journal.sqlite`; the index goes beside it), the canvases' folder and the data folder (default `./data`, with the library in `./data/library`). |
| `LANKA_BACKUP_COPY` | A folder mounted from another machine: each backup is copied there and checked ([ADMIN.md](ADMIN.md#a-copy-on-another-machine)). |
| `LANKA_WATCH_POLL` | `1` polls the library for outside edits, for a folder on a network share. |
| `LANKA_BACKUP_HOUR`, `LANKA_BACKUP_KEEP`, `LANKA_SNAPSHOT_HOURS`, `LANKA_MAX_UPLOAD_MB` | Fix a setting in Settings → Backups. |

**Recovery:** the key is `lanka.key` beside the database; a backup is put back by hand ([GUIDE.md](GUIDE.md#trash-and-backups)).
