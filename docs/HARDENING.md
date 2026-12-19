# Hardening

What Lanka does to keep your data safe, in the desktop app's engine and on a team's host, by area. To report a problem, see [SECURITY.md](SECURITY.md). What agents can do, and whom you trust when you connect one, is in [SECURITY.md](SECURITY.md#agents-and-connected-computers).

## Who's calling

- **The engine is one person's.** The desktop app's engine (`apps/engine-rs`) has no accounts, passwords, sessions or sign-in. It listens on `127.0.0.1` and answers only requests holding the key the app sets per start, as the `lanka-engine` cookie on the window's session, on every request and the socket (`apps/engine-rs/src/edge.rs`): any local account can reach `127.0.0.1`. It refuses to start without a key, in development and tests too. The port and key sit in `engine.json`, readable by the computer's owner only.
- **Agents' doors** keep their own checks: an API token on `/api/v1` and `/mcp`, a ring key on `/api/ring/`. `Lanka --mcp` and the plugin's hooks hold the engine's key and act as the local agent.
- **Chat edits default to private review.** The engine checks the request’s edit mode before routing tool writes. The association between a listener and its message survives a restart. Another terminal using the same token does not inherit that association. Agent tokens cannot authorize a direct turn or publish staged suggestions. Publication checks the draft revision, connection, project access and selected notes against their original versions and positions. If any selected note changed or is locked, the selection stays private. Independent calls outside a chat still follow the token’s permissions.
- **Asks are the person's only where this engine made them.** A hosted project's doc takes any editor's writes, so the engine keeps its own record of the asks and replies its person writes (`ask_own` in the journal: comment, agent, a fingerprint of the words) and hands agents only those as requests; anything else in an ask thread reaches the agent as other people's words. The record is made when the person writes through the engine's API or in their own window (`/collab`, `ask_seal_window`), never from an update synced from the host.
- **The Mac app** runs with the hardened runtime and no entitlements: library validation on, no JIT (WKWebView compiles in WebKit's own process).
- **Accounts are the host's** (`apps/host-rs`, [ADMIN.md](ADMIN.md)): sign-in, suspension and invites live there, not in the engine.

## The host

- **Accounts:** Device keys are the default. Keep experimental password enrollment off in production (see [INSTALL](INSTALL.md)). Enabling it allows personal invitations, password sign-in on another device and operator-issued resets. Disabling it retains registration records in the database and backups. An invite link plus its password makes an account (or adds a project to the caller's), and each computer signs in with its own Ed25519 key: `POST /api/auth/challenge` gives a random nonce good once for a minute, `POST /api/auth/sign-in` checks its signature against a registered public key (`apps/host-rs/src/access/auth.rs`, `codes.rs`). Add a device and the admin's recovery and setup links (`device_invite`) add keys; revoking one deletes its sessions.
- **Invite passwords:** 8 characters from an alphabet without look-alikes, scrypt-hashed (N 2^15); tokens SHA-256. Ten wrong passwords within 15 minutes lock the link and the caller's address (behind a proxy on the same machine, its `X-Forwarded-For`) for 15 minutes; failed key sign-ins and v1 passwords count against the address too. A try counts before its hash (a right one is taken back), so a burst meets the lock, and at most two scrypt hashes (32 MiB each) run at once (`codes.rs`).
- **Sessions** are bearer tokens, never cookies, and last 30 days from their last use. The host keeps only their SHA-256, so neither the database nor a backup can sign anyone in. Suspending an account or revoking a device ends its sessions and closes its live connections.
- **Roles:** every API call and sync document is checked against the project's members (owner, editor, viewer). A viewer's sync connection is read-only, and a changed role closes the connections that no longer fit it.
- **Invites:** a random token and a password, with a role, an expiry (7 days by default, at most 30) and a number of uses (1 by default); the host keeps only their hashes.
- **Files:** stored once by SHA-256, the hash checked as the upload streams to disk, with a size cap (`LANKA_HOST_MAX_FILE_MB`). A project reaches only its own files.
- **Hosted dashboard:** Compose enables the welcome page and `/admin/` by default. Set `LANKA_HOST_WEB_ADMIN=0` and recreate the service to disable them. Native deployments opt in with `LANKA_HOST_WEB_ADMIN=1` and `LANKA_HOST_URL`. Protect the HTTPS origin. Treat the ten-minute, single-use admin link as a server-wide credential. Generate another to end the previous session. See [ADMIN](ADMIN.md) for timeouts and operator access.
- **Local administration:** the CLI uses a local socket (a Unix socket, 0600, or a named pipe on Windows) with a key per start in `admin.key` (0600). `/join/<token>` is a page with no script and a strict content policy that opens the app. The separate local admin page runs in its own process, `lanka-host admin`, bound to 127.0.0.1 only: a one-time link (32 random bytes, in the fragment) trades for a session kept in the tab and sent as `x-lanka-admin`; a new link ends every session (a custom header, so a cross-site request needs a preflight it never gets); every request must name `127.0.0.1` or `localhost` at its port as Host (DNS rebinding), every write must come from that Origin; `default-src 'none'` with its own script and style only, `frame-ancestors 'none'`, `no-referrer`, `no-store`.
- **Network:** the host listens on `127.0.0.1` unless `LANKA_HOST_BIND` says otherwise; HTTPS is the team's proxy's. Writes need the host's own origin, or none (as engines send).
- **In the app:** a host's session and this computer's private key are sealed (AES-256-GCM) in `accounts.json` with the vault key (`apps/desktop-rs/src/vault.rs`, `apps/engine-rs/src/native/host/accounts.rs`), which the system's safe storage holds (the Keychain on a Mac, DPAPI on Windows) and the engine gets only over its parent port. No passwords are kept. Without safe storage, keys and sessions last until Lanka stops. The app accepts a host only at an `https://` address, or `http://` on this computer.

## Access

- One access check decides every canvas route. Search filters by access before it limits results.
- **Read-only hosted projects:** where the host lets you only read, your live socket is read-only and HTTP writes to its canvases are refused, so nothing you send reaches a canvas.
- **Presence** comes from the engine: a name can't be faked, and a socket speaks only for its own clients. The server strips any presence state over 16 KB.
- A deleted project waits in the trash for 30 days; trashed files can be restored.
- **API tokens** expire (90 days by default, unless their person picks Never; Connect tokens a year after their last use), can be "read and comment" only, show their last use, and are stored hashed.
- **Git write-back:** opening an issue or starting a branch needs a separate write token and is only for canvases you can edit, and your agents with a full token: never read-only tokens. At most 20 per project in 10 minutes, checked for a note being edited before the Git host is called. Agent tools for it are on Claude Code's ask-first list.

## Browser and network

- **Headers:** a content policy (scripts from Lanka only, no pictures from other sites), HSTS, `frame-ancestors 'none'`, Referrer-Policy and nosniff.
- **Same origin:** writes and the live socket need Lanka's own origin.
- **Untrusted content:** diagrams are drawn by Lanka itself, with their words escaped, styles kept to plain colours and sizes (no `url()`), pictures only from the canvas's own files and `click` links only to web and mail addresses; Markdown has no raw HTML, comment attachments can't run script, and SVG pictures from other sites that script or link out are refused (the rest become PNG).
- **Picture loads:** a picture in a note or diagram can load only Lanka's file addresses, so it can't make its readers' browsers call the rest of Lanka (an export, say).
- **Outgoing requests:** pictures from other sites go through the engine, to public addresses only, with size caps and a deadline (`apps/engine-rs/src/native/media/`); links are http and https only. Git hosts may be on the LAN, but not this machine, link-local or multicast addresses, and their certificates are checked. Git writes (issues, branches) go only to the linked host's API, like its reads: redirects only within that address, and a write follows only those that keep it a write (307, 308). Lanka sends no email.
- **Logs** leave out query strings and ring keys. The server hides internal error details.

## Data

- **Private files:** the database (0600), backups (0700) and the app's own folders are readable by the app only; the library stays editable. Git tokens (read and write) are stored encrypted.
- **The key** encrypts those secrets. It lives in `lanka.key` beside the database (0600), or in `LANKA_AUTH_SECRET`; never in the database or a backup. A backup only names its key (`keyId`), so you can tell which one it needs. Keep a copy apart from the backups.
- **Saving:** a missing note file keeps the note's text, and an outside wipe is versioned first. Failed saves retry, show "Not saved yet" and reach the bell. Writes are synced to disk; a damaged saved state is rebuilt from the files.
- **Disk and memory:** free space is watched, and backups refuse to start when it's short. WebSocket messages, imports and uploads have size caps, exports stream, and unsent uploads are swept.
- **Database:** checked at start. Migrations run in transactions; Lanka refuses a newer database.
- **Backups:** nightly and checked, with optional snapshots and a copy on another machine; failures reach the bell. Backups call no system tools: the engine packs the archive and reads it through to check it (`apps/engine-rs/src/native/host/tar.rs`). The engine has no restore: a backup is put back by hand with Lanka stopped, and its archive keeps the library's symbolic links, so unpack only your own backups. The host's backups are checked as they're made, and a restore checks every file's hash first.
- **Imports:** a zip can't take over a trashed canvas's id.

## Updates and builds

- **Updates** come from the GitHub release through Tauri's updater (`apps/desktop-rs/src/updates.rs`), which checks each download against the owner's minisign key built into the app; without that key the app only points at the release.
- **Builds:** the desktop app is Tauri 2 and its engine Rust, built from `Cargo.lock` with the toolchain `rust-toolchain.toml` pins.
- **Checks:** CI runs lint, types, unit tests with coverage, a licence check, `pnpm audit --prod` and the browser tests. Dependabot proposes grouped updates each Monday for npm, the Rust crates (`Cargo.lock`) and Actions, and its alerts cover both lock files; every change asks the owner for review.

## Not built

- Storage quotas: storage is shown (Settings → Backups); limits wait for the owner's decision.

## Reviews

Earlier reviews covered the team server Lanka had then. Its sign-in, audit log, webhook and Docker image have gone since; the lines below are history.

- **2026-10-17:** five read-only reviews (security, data and operations, team admin, engineering, UX and accessibility). Many of the measures above began with them.
- **2026-10-20:** after email. Fixed: Forgot password lifted the sign-in lock; older database copies in the volume were readable by all. Also: pictures from other sites now come through Lanka, so a note's author can't see who opened it.
- **2026-10-24:** agents, MCP, `/api/v1` and tokens. Summed up in [SECURITY.md](SECURITY.md#agents-and-connected-computers).
- **2026-10-26:** the whole codebase. Fixed: a sign-in address with dot segments (`/x/%2e%2e/`) got past Lanka's own checks (self-rename, admin impersonation without an audit line, the sign-in lock, company sign-in only); chunked bodies up to 40 MB were read before the token check; a picture in a note could call other Lanka addresses as its reader; the webhook could reach link-local addresses; two rare IPv6 forms got past the address guard; `fast-uri` advisories. Also: [ADMIN.md](ADMIN.md#your-own-git-host) on who can use a host-wide Git token, and the former guide section on choosing the company sign-in issuer.
- **2026-10-26 (second pass):** the whole codebase again. Fixed: a deleted project's trashed canvases opened to everyone in the default project (comments, changes, restore); whoever reached a fresh install first could make the admin (now a setup code); the public deep health check showed its details and wrote to the library on every call.
- **2026-11-03:** two rounds aimed at the flaws AI-written code tends to have. Fixed: percent-escaped addresses (`/%61pi/`) got past the sign-in and canvas checks; a form-encoded sign-in skipped the lock, company sign-in only and the audit line; bodies were read before sign-in; a demoted admin's live connections kept the old role; unclosed text made tracker imports, spec imports and link previews take seconds; a proxy on the same machine made every client look local; restore could put a canvas in someone else's same-named project; a project owner invited as a viewer could make themselves an editor; smaller ones in the company sign-in check, the audit export and `.env`'s mode. Left for the owner: the auth secret inside backups, a size cap on live canvases, which agent tools ask first, release and desktop hardening.
- **2026-11-03 (third round):** wider research on AI-written code. Fixed: unattended agent runs could use the person's whole allow list (now no `Bash`, edits or `WebFetch`); sign-out left live connections open; a member's restore brought back a deleted project; imports had no limit on running at once; guests heard all presence events; a broken escape crashed chat; plugin commands double-quoted the address; a negative search limit; read-only CI tokens; `.dockerignore` gaps. Left: session expiry doesn't close open sockets; unattended runs can still post through Lanka's own tools; the remaining lows in the round's report.
- **2026-11-04:** the sign-in key, left from 2026-11-03, moved from the database to `lanka.key`, so a stolen backup can't sign anyone in or open the secrets it holds.
- **2026-12-11:** the Rust-only codebase. Fixed: an editor of a shared project could write an ask in a teammate's name that their agent took as theirs; `set_code_folder` was open to read-only tokens and ran unasked in unattended runs, widening what later runs read; invite-password tries sent at once all ran scrypt before the lock counted them; the Mac app still turned off library validation and allowed JIT for the Node it no longer ships; Dependabot left out the Rust crates, and the pre-push hook skipped the Rust checks for `crates/` and `rust-toolchain.toml`.
