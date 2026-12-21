# Install Lanka

**The app** is for each person, on a Mac or Windows: Lanka on your computer, yours alone ([The desktop app](#the-desktop-app)). **A team** shares projects through a **host**, a small sync server you can run over HTTPS or a private SSH tunnel ([A team host](#a-team-host)). **From source**, the Rust engine runs for development ([From source](#from-source)).

## The desktop app

Choose the [Lanka 1.0.1 release](https://github.com/YlitaloJuha/lanka/releases/tag/v1.0.1) for installers or [build the desktop app](#building-the-app) from source. Check the download against the [release checksums](https://github.com/YlitaloJuha/lanka/releases/download/v1.0.1/SHA256SUMS) before running it.

**Install on Windows.** Choose [Windows x64](https://github.com/YlitaloJuha/lanka/releases/download/v1.0.1/Lanka_1.0.1_x64-setup.exe) for Intel or AMD PCs, or [Windows ARM64](https://github.com/YlitaloJuha/lanka/releases/download/v1.0.1/Lanka_1.0.1_arm64-setup.exe) for Windows on Arm. Check **Settings → System → About → System type** if you are unsure. Neither installer has a publisher signature, so Windows may show a SmartScreen warning.

**Install on a Mac.** Open the [Apple silicon disk image](https://github.com/YlitaloJuha/lanka/releases/download/v1.0.1/Lanka_1.0.1_aarch64.dmg), drag Lanka onto Applications, then launch it from Applications and eject the disk. When replacing an older copy, choose **Quit Lanka** in the menu bar first. A local build uses an ad hoc signature and has no Apple notarization.

**Upgrading an existing library?** Quit Lanka and copy the app’s data folder before starting 1.0.1. If you are upgrading from a pre-1.0 release, Lanka upgrades the journal to schema 56 on first open. Older builds cannot read the upgraded journal. To go back, quit the new app and restore the complete copy you saved. Keep the newer folder separately if it contains work you need.

On first launch, enter your name and choose Mouse or Trackpad. You can start working locally without creating a team account.

Lanka lives in the menu bar: **Open Lanka**, **Start at login** and **Quit Lanka**. Closing the window keeps it running. Its data stays in the app's own folder (`~/Library/Application Support/io.github.ylitalojuha.lanka`, `%LOCALAPPDATA%\io.github.ylitalojuha.lanka` on Windows), backed up every night. An older Lanka's data there is moved to the new layout at the first start, after a backup.

**Uninstall:** on a Mac, quit Lanka and drag it to the Bin; its data folder stays. On Windows, uninstall it from **Settings → Apps**: it asks whether to delete Lanka's data too (your canvases, their backups and the app's settings). **No** keeps it for a later install. Claude Code keeps the Lanka plugin and its settings until you remove the plugin there.

**Work with your team:** an invite link and its password from a project's owner bring you onto your team's host. The link opens the host's page: **Open in Lanka** brings up one card in the app, where you type the invite password and **Join as** your name. That makes your account there; your computer then signs in with a key of its own, with no password to remember (**Settings → Accounts**; **Add a device** there brings your other computers). To share a project of yours, open its settings and choose **Publish to <host>…**; then **Invite** (in the canvas header or the project's settings) makes an invite link and password to send. Hosted projects appear in their team workspace and sync through the host, also after time offline; a Mac may ask once for Local Network access: allow it.

Choose **Connect AI** at the bottom of the sidebar, then **Set up** for Codex CLI or Claude Code. Lanka installs the CLI if needed and guides you through browser sign-in. Keep Lanka running while you use its tools. Open **AI chat** and send a message. Both providers can answer in the background. A terminal session is optional. Both start in **Propose** so you can [review changes privately](MANUAL.md#review-suggestions-in-chat). See the [setup guide](GUIDE.md#connect-ai-claude-code-and-codex-cli).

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

A Lanka host stores shared projects, attachments, accounts and access rights. People edit canvases in the desktop app. The server offers a welcome page and a separate operator dashboard. Choose HTTPS for a team that can reach a common hostname, or [SSH only](#ssh-only-access) for a private server.

### Docker Compose on Linux

Use [Docker Engine 28 or newer](https://docs.docker.com/engine/network/port-publishing/) and the Compose plugin 2.24.4 or newer. Earlier Docker versions can expose loopback ports to other machines on the same network. The host includes the dashboard and database. Mail is optional.

**Choose one deployment file.** Keep it in a dedicated directory and use that directory for every command below.

- **Source build, available now.** Get the [source](https://github.com/YlitaloJuha/lanka) and use its [compose.yaml](../compose.yaml). Docker builds the host inside the image. Alternatively download only that file and set `LANKA_BUILD_CONTEXT=https://github.com/YlitaloJuha/lanka.git#<commit>` in the same directory's `.env`. Use the full commit ID of the matching published source revision.
- **Prebuilt Linux x86-64 image, after publication.** Check that the release's container is available to you in [GitHub Packages](https://github.com/YlitaloJuha?tab=packages). Save that release's [compose.image.yaml](../compose.image.yaml) as `compose.yaml`. It pins a version and requires no checkout or compiler. Set `LANKA_HOST_IMAGE=ghcr.io/ylitalojuha/lanka-host@sha256:<digest>` to pin the exact published image. Until a package is published and accessible, use the source build.

**Choose the address.** Create `.env` from [host.env.example](../host.env.example) or write just one line with `LANKA_HOST_URL=https://lanka.example.com`, replacing the hostname. Use a dedicated hostname without a path. Set `LANKA_HOST_DOWNLOAD_URL` if you distribute desktop installers internally. For SSH only, use `LANKA_HOST_URL=http://127.0.0.1:3400` and follow the SSH instructions below.

**Choose the proxy for HTTPS.** Use either of these configurations.

- With an existing proxy on the same machine, forward to `127.0.0.1:3400`. Preserve the Host header, allow WebSocket upgrades on `/sync` and exclude invitation URLs from logs. See the [Caddy example](#https-proxy).
- For automatic HTTPS, save [compose.caddy.yaml](../compose.caddy.yaml) beside the base file and add `COMPOSE_FILE=compose.yaml:compose.caddy.yaml` to `.env`. Point the hostname's DNS records at this machine and allow inbound TCP ports 80 and 443. [Caddy](https://caddyserver.com/docs/automatic-https) handles certificates and proxies requests to `lanka:3400` on the Compose network. Only Caddy publishes ports. Its certificate data stays in a separate volume.

**Start and check the host.** Run the first command for an image deployment. Skip it for source builds. Compose builds missing images automatically. For SSH, set up the operator’s tunnel after startup and before requesting the administrator link.

```sh
docker compose pull lanka
docker compose up -d --wait
docker compose ps
docker compose exec lanka lanka-host admin-link
```

Check `/health` on the chosen address for `{"ok":true}`. Open the printed dashboard link within ten minutes over the same connection. It signs you in once. Keep it private. Create the first administrator and workspace. Open the separate **setup** link and enter its code in the desktop app. Publish a project, then invite a colleague as a viewer or editor. [Running Lanka for a team](ADMIN.md) covers people, roles and invitations.

### SSH-only access

Use the base deployment with `LANKA_HOST_URL=http://127.0.0.1:3400`, the default port and no proxy, Caddy or SMTP overlay. The server's port 3400 stays on loopback. Permit inbound SSH only. Each desktop reaches this same loopback URL over its own verified SSH tunnel. Use one server at this address per computer. Keep port 3400 free on each desktop.

1. Create a dedicated, unprivileged Linux account such as `lanka-tunnel`. Keep it out of sudo and Docker groups. Leave the administrator's existing login separate. At the end of `/etc/ssh/sshd_config` restrict the tunnel account with this [OpenSSH configuration](https://man.openbsd.org/sshd_config).

   ```text
   Match User lanka-tunnel
       AuthenticationMethods publickey
       AllowTcpForwarding local
       PermitOpen 127.0.0.1:3400
       AllowStreamLocalForwarding no
       AllowAgentForwarding no
       PermitTunnel no
       X11Forwarding no
       PermitTTY no
       MaxSessions 0
   ```

   Keep an administrator session open. Validate with `sudo sshd -t`, check the effective settings with `sudo sshd -T -C user=lanka-tunnel,host=localhost,addr=127.0.0.1`, then reload the SSH service and verify administrator access in a second session. Zero sessions blocks shells, commands and SFTP while allowing the limited forward.

2. Get the server's full Ed25519 **public** host key with `cat /etc/ssh/ssh_host_ed25519_key.pub` on the server console or an already verified administrator connection. Give each person the SSH hostname, port, account name and full `ssh-ed25519` public key through a trusted channel. A fingerprint alone cannot fill the host key field. If the key changes, stop and verify the replacement independently.
3. In Lanka, each person opens **Settings → Accounts** or **Join workspace**, selects **SSH tunnel → Create SSH key** and generates a dedicated key. They give you only the public key. Verify the person's identity and add their key as one line to the tunnel account's [authorized_keys](https://man.openbsd.org/sshd.8) file. Replace the placeholder with the complete public key copied from Lanka.

   ```text
   restrict,port-forwarding,permitopen="127.0.0.1:3400" <full ssh-ed25519 public key from Lanka>
   ```

   Keep `~/.ssh` and `~/.ssh/authorized_keys` owned by the account with modes 700 and 600 respectively. Record who owns each key. Never exchange private keys.
4. The person enters the verified server details in Lanka and waits for **Connected**. Check `http://127.0.0.1:3400/health` through the active tunnel before opening any link. The operator also needs a verified tunnel for the dashboard. Issue a personal invitation there and share its code separately. The person can use **Paste an invitation** or **Request access** in the tunnel panel. The SSH key permits reaching the host. Workspace and project permissions come from Lanka.
5. To remove access, delete that device's key line, close its existing SSH connection and revoke its Lanka device or suspend the account. Removing a key prevents future SSH logins without disconnecting an existing tunnel.

### Storage, updates and release checks

The host runs as user 10001. The project's named volume `lanka` mounts at `/var/lib/lanka` with `data/` for the database and attachments and `backups/` for checked snapshots. Keep a second copy of backups on another machine. Keep the Compose project name and directory stable so upgrades use the same volume. Running `docker compose down --volumes` deletes the data and backups.

For an existing HTTPS proxy, change `LANKA_HOST_HTTP_PORT` and the proxy target together if port 3400 is taken. Keep port 3401 private. The host trusts forwarded client addresses only from loopback. When Docker presents the bridge gateway as the client, visitors share the access request limit and failed invite passwords can temporarily lock out others using that gateway. To disable web administration, set `LANKA_HOST_WEB_ADMIN=0` and run `docker compose up -d --wait`. The CLI still works.

**Before upgrading**, run `docker compose exec lanka lanka-host backup run` and save a checked backup off the server. First startup upgrades the database to schema 7 for workspace branding, personal invitations and optional password enrollment. An older host needs the pre-upgrade backup to roll back.

**Update the host.** For image deployments, update the version or digest, run `docker compose pull lanka`, then `docker compose up -d --wait`. For source deployments, check out the new version or update the Compose file and its pinned build context together. Run `docker compose up -d --build --wait`. Use `docker compose logs --tail=50 lanka` if startup fails. For a restore, stop the service with `docker compose stop lanka`, run `docker compose run --rm lanka backup restore <backup-name>`, then `docker compose up -d --wait`.

**Test a deployment.** From a checkout, run `python3 scripts/compose-check.py` to validate the combinations without starting containers. Run `sh scripts/compose-smoke.sh` with Docker to test a source build or set `LANKA_HOST_IMAGE` to test an image already present locally. Add `ssh` as the script argument to test the loopback origin. The test creates a separate project on an ephemeral loopback port, checks the dashboard, creates a team and invite, makes a backup, recreates the container and checks the volume contents. It removes its own test volume on exit.

**Test the desktop tunnel locally.** On macOS or Linux with OpenSSH, leave loopback port 3400 free. Build the web app with `pnpm build` and both binaries with `cargo build --locked -p lanka-engine -p lanka-host`. In a disposable Python 3.11+ virtual environment, install `asyncssh` (tested with 2.25.0) and run `python scripts/ssh-smoke.py`. The test uses an ephemeral SSH server and fresh data directories. It checks server identity, authorization, a WebSocket upgrade, reconnection, setup and publication of a canvas. It never uses an operator's SSH account.

**For release maintainers.** Protect the `host-image` GitHub environment with required reviewers and restrict deployment to release tags. The [image workflow](../.github/workflows/host-image.yml) tests the exact image before publishing. A matching stable version tag such as `v1.0.1` can publish when the repository variable `LANKA_PUBLISH_HOST` equals `1` or when an operator runs the workflow on that tag with **publish** selected. Check package visibility and share the resulting digest with operators.

### Optional invitation email

The default configuration needs no mail service. For authenticated SMTP, use the [SMTP overlay](../compose.smtp.yaml) with the main Compose file. Store the relay password in a protected file outside the checkout. The container runs as UID and GID 10001, which must be able to read the mounted file. Put only its absolute path in `LANKA_SMTP_SECRET_PATH`. Set `LANKA_HOST_SMTP_HOST`, `LANKA_HOST_SMTP_FROM` and `LANKA_HOST_SMTP_USER` in the operator's private environment. Use a valid HTTPS server address and an implicit TLS relay. The port defaults to 465. STARTTLS is unsupported.

Set `COMPOSE_FILE=compose.yaml:compose.smtp.yaml` in `.env`. With Caddy, set `COMPOSE_FILE=compose.yaml:compose.caddy.yaml:compose.smtp.yaml` so the proxy stays enabled.

```sh
docker compose config --quiet
docker compose up -d --wait
```

With a native host, set `LANKA_HOST_SMTP_PASSWORD_FILE` to the absolute password file path instead. Omit both the user and password file for a trusted relay with no authentication. Keep the password out of the app, the image, command arguments, configuration files and version control. The dashboard can send a personal invitation link on request. The operator provides the code through a separate channel.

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
| `LANKA_HOST_WEB_ADMIN` | Set to `1` to serve the dashboard at `/admin/` with an explicit HTTPS or SSH loopback URL. Off by default for a source build, on in Compose. |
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
