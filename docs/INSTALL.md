# Install Lanka

**The app** is for each person, on a Mac or Windows: Lanka on your computer, yours alone ([The desktop app](#the-desktop-app)). **A team** shares projects through a **host**, a small sync server you can run with Docker Compose or build from source behind an HTTPS proxy ([A team host](#a-team-host)). **From source**, the Rust engine runs for development ([From source](#from-source)). The Windows app is new and not yet tried by hand.

## The desktop app

**Lanka 1.0.0 is available as source.** [Build the desktop app](#building-the-app) for your computer. When installers are published, they will appear on the [GitHub releases page](https://github.com/YlitaloJuha/lanka/releases). The Apple silicon build uses a disk image (`.dmg`) and the Windows x64 build uses an installer (`-setup.exe`). Check the notes for that build’s signing status.

**Install on a Mac.** Open the disk image, drag Lanka onto Applications, then launch it from Applications and eject the disk. When replacing an older copy, choose **Quit Lanka** in the menu bar first. A local build uses an ad hoc signature and has no Apple notarization.

**Upgrading an existing library?** Quit Lanka and copy the app’s data folder before starting 1.0.0. This version upgrades the journal to schema 55 on first open. Older builds cannot read the upgraded journal. To go back, quit the new app and restore the complete copy you saved. Keep the newer folder separately if it contains work you need.

On first launch, enter your name and choose Mouse or Trackpad. You can start working locally without creating a team account.

Lanka lives in the menu bar: **Open Lanka**, **Start at login** and **Quit Lanka**. Closing the window keeps it running. Its data stays in the app's own folder (`~/Library/Application Support/io.github.ylitalojuha.lanka`, `%LOCALAPPDATA%\io.github.ylitalojuha.lanka` on Windows), backed up every night. An older Lanka's data there is moved to the new layout at the first start, after a backup.

**Uninstall:** on a Mac, quit Lanka and drag it to the Bin; its data folder stays. On Windows, uninstall it from **Settings → Apps**: it asks whether to delete Lanka's data too (your canvases, their backups and the app's settings). **No** keeps it for a later install. Claude Code keeps the Lanka plugin and its settings until you remove the plugin there.

**Work with your team:** an invite link and its password from a project's owner bring you onto your team's host. The link opens the host's page: **Open in Lanka** brings up one card in the app, where you type the invite password and **Join as** your name. That makes your account there; your computer then signs in with a key of its own, with no password to remember (**Settings → Accounts**; **Add a device** there brings your other computers). To share a project of yours, open its settings and choose **Publish to <host>…**; then **Invite** (in the canvas header or the project's settings) makes an invite link and password to send. Hosted projects appear in their team workspace and sync through the host, also after time offline; a Mac may ask once for Local Network access: allow it.

Choose **Connect AI** at the bottom of the sidebar, then **Set up** for Codex CLI or Claude Code. Lanka installs the CLI if needed and guides you through browser sign-in. Keep Lanka running while you use its tools. Open **AI chat** and send a message. Both providers can answer in the background. A terminal session is optional. Both start in **Suggest edits** so you can [review changes privately](MANUAL.md#review-suggestions-in-chat). See the [setup guide](GUIDE.md#connect-ai-claude-code-and-codex-cli).

**Updates.** Use **Profile → Check for updates** in the desktop app to compare your version with the latest public GitHub release. This check only reads release information. A build with the updater configured checks for published updates at startup and once a day. When an update is ready, select your initials in the sidebar and choose **Restart to update**. If you see **Download Lanka …**, install the new build manually. For a build from source, pull the changes and rebuild.

### Building the app

Start from a checkout of the [source repository](https://github.com/YlitaloJuha/lanka). Install Node.js 26, pnpm 12, [Rust](https://rustup.rs) and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your platform. Run these commands from the repository root.

```bash
pnpm install --frozen-lockfile
node scripts/desktop-rs.ts build
```

On Mac, install Python 3.11 or later with pip for the DMG step. Set `PYTHON` to select its executable. The build downloads three pinned build tools into a temporary directory, verifies their hashes and writes the Finder layout without controlling Finder. It produces `target/release/bundle/macos/Lanka.app` and an image in `target/release/bundle/dmg`. Windows uses the NSIS installer. `Lanka --quit` quits a running Lanka. `LANKA_DESKTOP_DATA=<folder>` runs it on other data.

For development on a Mac, use `LANKA_DEV_BUILD=1 node scripts/desktop-rs.ts build`. **Lanka Dev** keeps a separate library in `~/Library/Application Support/io.github.ylitalojuha.lanka.dev`. Back it up separately from the standard app.

## A team host

The host keeps a team's shared projects: accounts (each computer signs in with its own key), projects with their members and invite links, each doc's merged state and the files. It shows no canvases itself: everyone uses the desktop app. Run it on a machine everyone can reach, behind an HTTPS proxy.

### Docker Compose on Linux

You need Docker with the Compose plugin, a hostname your team can reach, and an HTTPS proxy. The [Compose file](../compose.yaml) builds one image with the host and dashboard. The first build downloads the compiler and dependencies inside Docker. You do not need a Rust installation, a separate database or a mail server.

1. Get the [Lanka sources](https://github.com/YlitaloJuha/lanka) and open the folder containing `compose.yaml`. Copy [host.env.example](../host.env.example) to `.env`. Set `LANKA_HOST_URL` to your full HTTPS address, for example `https://lanka.example.com`. Give Lanka its own hostname without a path. Set `LANKA_HOST_DOWNLOAD_URL` if you distribute desktop installers internally.
2. Start the host and check its status.

   ```sh
   docker compose up -d --build --wait
   docker compose ps
   ```

3. Point the HTTPS proxy at `127.0.0.1:3400` on this machine. Preserve the original Host header and allow WebSocket upgrades on `/sync`. The [Caddy example](#https-proxy) does both. Check that `https://lanka.example.com/health` on your own domain returns `{"ok":true}`.
4. Run this command on the server to sign in to the dashboard.

   ```sh
   docker compose exec lanka lanka-host admin-link
   ```

   Open the printed HTTPS link in your browser within ten minutes. It signs you in once. Keep it private. On a new host, create the first administrator and team. Use the resulting **setup** link and code in the desktop app. These are separate from the dashboard sign-in. Publish a project, then invite a colleague as a viewer or editor. [Running Lanka for a team](ADMIN.md) covers people, roles and invitations.

**One-file deployment.** For a published revision containing these files, you can download just its `compose.yaml`. In the same directory create a `.env` with `LANKA_HOST_URL` and `LANKA_BUILD_CONTEXT=https://github.com/YlitaloJuha/lanka.git#<commit>`, replacing `<commit>` with the full Git commit ID of that revision. Docker fetches that exact source for the build. Continue at step 2.

**Storage and access.** The host runs as user 10001. The project’s named volume `lanka` mounts at `/var/lib/lanka` with `data/` for the database and attachments and `backups/` for checked snapshots. Keep a second copy of backups on another machine. Keep the Compose project name and directory stable so upgrades use the same volume. Running `docker compose down --volumes` deletes the data and backups.

Only the loopback port is published. Change `LANKA_HOST_HTTP_PORT` and the proxy target together if port 3400 is taken. For a containerized proxy, join the proxy and Lanka to a private Docker network, remove the Compose `ports` section and proxy to `lanka:3400`. Keep port 3401 private. Exclude invite URLs from proxy access logs. The host trusts forwarded client addresses only from loopback. When Docker presents the bridge gateway as the client, visitors share the access request limit and failed invite passwords can temporarily lock out others using that gateway. To disable web administration, set `LANKA_HOST_WEB_ADMIN=0` and run `docker compose up -d --wait`. The CLI still works.

**Before upgrading an existing host**, save a checked backup off the server. First startup upgrades the database to schema 7 for workspace branding, personal invitations and optional password enrollment. An older host needs the pre-upgrade backup to roll back. The new host works without a mail server. Manual invitation delivery works by default.

**Updates.** Run `docker compose exec lanka lanka-host backup run` before updating. Check out the new version or update the Compose file and its pinned build context together. Run `docker compose up -d --build --wait`. Use `docker compose logs --tail=50 lanka` if startup fails. For a restore, stop the service with `docker compose stop lanka`, run `docker compose run --rm lanka backup restore <backup-name>`, then `docker compose up -d --wait`.

**Test on a Docker machine.** Run `sh scripts/compose-smoke.sh` from the checkout. It creates a separate project on an ephemeral loopback port, checks an administrator link, creates a team and invite, makes a backup, recreates the container and checks the volume contents. It removes its own test volume on exit.

### Optional invitation email

The default configuration needs no mail service. For authenticated SMTP, use the [SMTP overlay](../compose.smtp.yaml) with the main Compose file. Store the relay password in a protected file outside the checkout. The container runs as UID and GID 10001, which must be able to read the mounted file. Put only its absolute path in `LANKA_SMTP_SECRET_PATH`. Set `LANKA_HOST_SMTP_HOST`, `LANKA_HOST_SMTP_FROM` and `LANKA_HOST_SMTP_USER` in the operator's private environment. Use a valid HTTPS server address and an implicit TLS relay. The port defaults to 465. STARTTLS is unsupported.

```sh
docker compose -f compose.yaml -f compose.smtp.yaml config --quiet
docker compose -f compose.yaml -f compose.smtp.yaml up -d --build --wait
```

Include the same two files on subsequent Compose commands. With a native host, set `LANKA_HOST_SMTP_PASSWORD_FILE` to the absolute password file path instead. Omit both the user and password file for a trusted relay with no authentication. Keep the password out of the app, the image, command arguments, configuration files and version control. The dashboard can send a personal invitation link on request. The operator provides the code through a separate channel.

### Experimental password sign-in

`LANKA_HOST_PASSWORDS=1` enables password creation for new personal invitations and lets operators issue reset links to active accounts with a contact address. Use current clients for enrollment. Use this only in a test deployment pending review of the pinned prerelease OPAQUE library. Protect the host database and backups. They contain private server setup material. Existing device keys and shared invitations still work. Turning the option off disables password enrollment, login and reset. It preserves saved registration records.

### Build the host from source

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
| `LANKA_HOST_WEB_ADMIN` | Set to `1` to serve the dashboard at `/admin/` with an explicit HTTPS host URL. Off by default for a source build, on in Compose. |
| `LANKA_HOST_DOWNLOAD_URL` | Optional HTTPS address for the desktop installer page. The default opens the desktop installation instructions. |
| `LANKA_HOST_PORT`, `LANKA_HOST_BIND` | The port (3400) and the address to listen on (`127.0.0.1`). |
| `LANKA_HOST_BACKUPS` | Where backups go (default `backups/` in the data folder). |
| `LANKA_HOST_BACKUP_HOUR`, `LANKA_HOST_BACKUP_KEEP` | The nightly backup's hour (3, or `off`) and how many to keep (7). |
| `LANKA_HOST_MAX_FILE_MB` | A canvas or comment file's size cap (100). |

### HTTPS proxy

Put an HTTPS proxy on the same machine in front of it, with a certificate everyone's computers trust, and pass the `/sync` WebSocket through. With Caddy and a domain:

```
lanka.example.com {
	reverse_proxy 127.0.0.1:3400
}
```

### Local administration for a source build

Run `lanka-host admin` on the host's machine, with the same `LANKA_HOST_*` settings, and open the link it prints: the admin page, on that machine only (on a server, tunnel its port over SSH: [ADMIN.md](ADMIN.md#the-hosts-admin)). On a new host it asks for your name first and gives a setup link with its password: open the link in Lanka on your computer and type the password. Then publish a project and invite people from the app. `lanka-host help` lists the admin's commands, for scripts. Looking after the host: [ADMIN.md](ADMIN.md).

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
