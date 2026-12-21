# Developing Lanka

This guide expands on the commands in [AGENTS.md](../AGENTS.md) and [CLAUDE.md](../CLAUDE.md). It covers the test harness, desktop builds, releases and the Rust engine. See [Contributing](CONTRIBUTING.md) for setup and testing conventions and [Architecture](ARCHITECTURE.md) for processes and ports.

## Pushing

The pre-push hook (`.githooks/pre-push`, set by `prepare`) runs `pnpm lint`, `pnpm typecheck` and `pnpm test`, and `cargo fmt --check`, `cargo clippy` and `cargo test` when the pushed commits touch `apps/*-rs/`, `crates/`, `Cargo.*` or `rust-toolchain.toml` (a cold Rust build takes about 7 minutes, the tests themselves seconds); never skip it. On a quiet machine, `LANKA_HOOK_WORKERS=10 git push` runs it on every core.

CI (`.github/workflows/ci.yml`) also runs build, `pnpm audit --prod`, the browser tests (their own `e2e` job in two shards side by side, 45-minute limit each; `check`, with the Rust tests, has 50; `release.yml` splits the same way). A push or pull request that changes only `docs/`, the root's `.md` files or `.github/ISSUE_TEMPLATE/` skips CI (`paths-ignore`). The pre-push hook still checks these changes locally, including paths in the documentation.

## Browser tests

`pnpm test:e2e` (`scripts/e2e.ts`) builds the web app and `cargo build -p lanka-engine -p lanka-host` once, then runs Playwright (`e2e/`, `playwright.config.ts`) in shards side by side, each on fresh temp servers (`e2e/server.ts`, ports in `e2e/ports.ts`). Shards: cores / 2.5 (1 to 6), or `E2E_SHARDS`; shard `i` takes `E2E_PORT_BASE` (default 3210) plus 10 per shard, `E2E_GITHUB_PORT` one below, its own `--output` and blob folder (`e2e/support/shard-reporter.ts` prints the progress lines). Extra args (spec files, `-g`) go to every shard; with spec files there are at most as many shards as files. It prints the merged list report and the 15 slowest tests, and exits non-zero if any shard fails; `E2E_SKIP_BUILD=1` skips the web build. A single server set, as one shard runs it:

- a host (`lanka-host`, cargo-built first; 3000 above `E2E_PORT`),
- an engine each, `lanka-engine` built the same way, for Ann (1000 above, `127.0.0.1`) and Bea (2000 above),
- a ready signal on `E2E_PORT` (default 3199).

`E2E_WEB_DIST` serves a web build of the run's own; `E2E_GITHUB_PORT`, default 3198, moves the fake GitHub (specs reach it as `FAKE_GITHUB` from `people.ts`). 

By hand, shards side by side: each `--shard=i/N` needs its own `E2E_PORT`, `E2E_GITHUB_PORT` and `--output` (a shared `test-results/` corrupts the traces); `E2E_PREBUILT=1` stops `e2e/server.ts` building cargo itself. Four shards run the suite in about 5 minutes (one worker took 38). The engines find a stand-in `claude` that does nothing (`stubClaude` in `e2e/server.ts`), so specs never depend on the machine's own Claude Code. `npx playwright test` reuses a stale web build; after a merge use `pnpm test:e2e`.

Every spec runs on the people's own engines (project `engines`; each engine is one person's); two people on one canvas go through the host (`sharedCanvas`, `hostedProject` in `people.ts`; Bea's engine reaches the host through a line a spec can cut: `line`).

`setup.ts` runs each engine's first start (a name and Trackpad), joins each engine to the host (two teams: Ann in Team A, Bea in both; `TEAMS` in `e2e/accounts.ts`) with a recovery link and password (`recoveryLink`, from `e2e/server.ts`'s line switch: accounts have no passwords, each computer signs in with its own key) and saves each person's browser state in `e2e/.auth/<E2E_PORT>/`, so runs on other ports go side by side, plus their host sessions (`hostAs`).

Specs import `test` and `expect` from `e2e/test.ts` (it gives every context the engines' key and closes the contexts a test opened: pages left open slowed CI's later tests into timeouts), use `pageAs`, `ownAgent` and `ownRepo` (`e2e/git-kit.ts`), and `rewriteNote` for an agent's whole text (it needs the note's `baseVersion`).

`pnpm test:webkit` runs a smoke set in WebKit (`E2E_WEBKIT`), for people on Safari.

### Offline provider setup

Run `pnpm test:providers` with Playwright Chromium installed. It builds the web app and Rust examples, then drives the browser against a real local engine. The tests cover first launch, setting up both providers, cancelling, retrying after failure, returning to sign-in after reload and receiving a first chat reply through each provider’s MCP bridge.

Each test gets a temporary home, provider configuration and engine data folder. `e2e/providers/fixture.ts` supplies shell or PowerShell scripts that install a stand-in CLI in each vendor’s usual location under that home. The test-only Cargo feature `setup-testing` reads installers from `LANKA_TEST_SETUP_DIR` and suppresses external browser launches. The stand-ins simulate Claude’s code prompt and the Codex browser callback. No provider downloads, accounts or credentials are needed.

### The monkey

`MONKEY_MS=150000 MONKEY_SEED=1,2,3 pnpm test:e2e e2e/monkey.spec.ts`: random clicks, keys, drags and typing on a seeded canvas; fails on an uncaught error, a crash screen or a 5xx (skipped unless `MONKEY_MS` is set). Seeds don't replay exactly: the app answers at its own pace. The `NaN` console lines it ignores come from camera moves while a filled window hides the page.

## Preview configs

`.claude/launch.json` is git-ignored: each machine keeps its own.

- `lanka-dev`: `pnpm dev` and `cargo run -p lanka-engine` (web 5173, engine 3000, the checkout's `data/`).
- `lanka-fresh`: the same on wiped temp data, to try the first start. Stop `lanka-dev` first: same ports.
- `lanka-side`: `pnpm dev` and the engine on wiped temp data at web 5175 / engine 3102, for when `lanka-dev` already runs.
- `lanka-prod`: builds the web app and serves it from the engine on 3100 with wiped temp data; use it to check the content policy, which Vite dev doesn't send. It serves the asset list it started with: after a web rebuild, restart it.

`pnpm dev` is only the web app: each config also starts `cargo run -p lanka-engine`, which refuses to start without `LANKA_ENGINE_KEY` (16 characters or more). The browser needs that key as its `lanka-engine` cookie: `document.cookie = 'lanka-engine=<key>; path=/; SameSite=Strict'`. The fresh ones are `sh -c` lines:

```bash
D="${TMPDIR:-/tmp}/lanka-side"; rm -rf "$D"; mkdir -p "$D"; LANKA_WEB_PORT=5175 LANKA_PORT=3102 LANKA_DATA_DIR="$D" LANKA_DB="$D/journal.sqlite" LANKA_LIBRARY="$D/library" LANKA_ENGINE_KEY=lanka-preview-engine-key; export LANKA_WEB_PORT LANKA_PORT LANKA_DATA_DIR LANKA_DB LANKA_LIBRARY LANKA_ENGINE_KEY; cargo run -q -p lanka-engine & exec pnpm dev
```

Two people on a hosted project: the e2e harness (`e2e/server.ts`).

## The desktop app (Tauri)

`apps/desktop-rs`, Tauri 2 ([ARCHITECTURE.md](ARCHITECTURE.md)). CI: `.github/workflows/desktop.yml` (macOS arm64, Windows x64 and Windows ARM64, unsigned artifacts), by hand only (`gh workflow run desktop.yml`): a Mac minute costs ten of the free plan's, a Windows one two.

- `node scripts/desktop-rs.ts build`: the web app and `lanka-engine` (`cargo build --release -p lanka-engine`; `--debug` for a debug build) staged in `apps/desktop-rs/binaries/` (the engine, Tauri's `externalBin`) and `apps/desktop-rs/resources/` (the web app, the icon packs), then `tauri build`; `node scripts/desktop-rs.ts stage` only stages. On macOS, install Python 3.11+ with pip. `scripts/mac-dmg.ts` uses hash-pinned tools from `scripts/dmg-requirements.txt` to build the same layout on a developer Mac and in CI. No Finder automation is required. `LANKA_DEV_BUILD=1` makes **Lanka Dev** (`target/release/bundle/macos/Lanka Dev.app`): build that one for the owner.
- `pnpm test:desktop-rs` (`e2e/desktop-rs/`): an `--features e2e` build driven through its control port, since no WebDriver reaches WKWebView. Run it as `node scripts/desktop-rs.ts test [--no-bundle]`. Two specs skip until a bundle is built (`node scripts/desktop-rs.ts build`, then `target/release/bundle/macos/Lanka.app`; `LANKA_DESKTOP_RS_APP` names another): the built app's `--hook`/`--ring` and its never-Foreground check. On a busy machine a cold debug binary can take seconds to start, so specs poll rather than wait a fixed time.
- `node scripts/desktop-rs-update-test.ts`.

Its engine is the bundled `lanka-engine` sidecar speaking `LANKA_ENGINE_REPORT=stdio` (`engine.rs`); `Lanka --mcp`, `--hook` and `--ring` exec it too (`apps/engine-rs/src/bridge.rs`). The e2e build finds `target/debug/lanka-engine` beside itself. Tests keep off the Keychain (`LANKA_DESKTOP_VAULT=off`, or an e2e build's `=test`).

## The Rust engine

`apps/engine-rs`, `cargo build -p lanka-engine`: the engine (see [ARCHITECTURE.md](ARCHITECTURE.md)). `cargo test` runs its tests and the host's. The schema files and the guides in `apps/engine-rs/assets` are its own; the ones `packages/core` defines are rewritten by `node scripts/engine-assets.ts`, which `scripts/engine-assets.test.ts` checks.

- Whole-engine tests (`apps/engine-rs/tests/whole/`): each test starts the built `lanka-engine` (and, for shared projects, `lanka-host`, built on first use) on a temp folder and free ports, with stub CLIs and a temp HOME, and drives it over its HTTP API and `/mcp`: seconds, no browser. `cargo test -p lanka-engine --test whole` (also part of `cargo test`). New cases go beside the flow they cover (`flows.rs`, `mcp.rs`, `shared.rs`); each makes its own `World`, so they run side by side.
- Before adding a helper to `impl Engine`, look for one (`person_id`, `me`): parallel branches duplicated them.
- Each worktree's `target/` grows to 5–20 GB: delete it once its PR is open.

## Releases and updates

Publishing the source leaves releases untagged. Run `node scripts/release.ts --check <version>` to check the root and workspace packages, Tauri configuration, every Rust workspace crate, their local `Cargo.lock` entries and the changelog heading. This uses the pinned Rust toolchain and reads Cargo metadata offline. Review the notes with `node scripts/release.ts --notes <version>`.

Before publishing, run `git remote -v` in a checkout of the [public repository](https://github.com/YlitaloJuha/lanka). Confirm that `origin` points there and that your branch descends from its `main`. Keep private development history separate. A tag pushed to a different repository runs that repository’s workflow.

With the owner’s approval, start from a clean, up-to-date public `main` with passing CI. Write a `## <version>` or `## <version> — not released yet` section in `docs/CHANGELOG.md` before preparing the release. Commit any changes through a pull request first.

1. Run `node scripts/release.ts <version>`. It updates all the versions above, dates the changelog section, commits locally and creates a local annotated tag.
2. Push only the release commit with `git push --no-follow-tags origin HEAD:refs/heads/codex/release-<version>`. Open a pull request into `main`. Once checks pass, use **Create a merge commit** so the tagged commit stays in the history.
3. Run `git fetch origin` and verify `git merge-base --is-ancestor v<version> origin/main` succeeds. Confirm the release is approved before running `git push origin refs/tags/v<version>`.

The tag starts `.github/workflows/release.yml`. It checks the source, builds the Mac and Windows installers and publishes a GitHub release. Tag releases require both updater keys, Developer ID and notarization credentials listed in the workflow. All three builds verify the updater payload signatures. Local builds still support ad hoc signing.

For a Developer ID kept in the local Keychain, set the repository variable `LANKA_LOCAL_MAC_TAG` to the exact approved tag before pushing it. For that tag only, Actions runs the checks and builds both Windows installers and their updater signatures. Automatic publication is disabled. Build from the same tag on the signing Mac using the same updater key. Notarize and staple the app before packaging, verify codesign, architecture and stapling, then sign, notarize and verify the DMG. Download the Windows artifacts from the successful tag run. Run the same `verify_update` checks for all three payloads and generate `latest.json` and SHA256SUMS as in the publish job. Only publish the complete verified set after all checks pass. Remove the variable when finished.

If packaging fails after a tag is public, leave the tag intact. Merge the packaging fix through a PR. Run `gh workflow run release.yml --ref main -f tag=v1.0.0` with the affected version. The retry checks ancestry and rejects application changes, repeats the release checks and produces artifacts for manual verification. It cannot publish automatically.

Windows builds use native Rust on each runner. ARM64 needs the ARM64 MSVC tools and Clang on PATH. The NSIS bootstrapper can be 32-bit. Check the installed `Lanka.exe` and `lanka-engine.exe` for the matching architecture. The ARM64 installer uses the `arm64` filename suffix and `windows-aarch64` updater key.

For each Windows installer, test an interactive fresh install and upgrade in a disposable profile. With Codex installed through its standard junctions, verify `codex --version`, then compare the path under Settings → Providers after **Run Lanka** and after **Quit Lanka** and reopening from Start. If they differ, record the app and engine redirection policies and any Windows error before attempting setup. Keep Windows protections enabled.

Installed apps with the updater enabled read the published release’s `latest.json` through Tauri’s updater (`apps/desktop-rs/src/updates.rs`). `node scripts/desktop-rs-update-test.ts` runs an update from a local feed.

## Claude Code

Connecting Claude Code in **Settings → Providers** writes the plugin folder with `.mcp.json` starting the app as `Lanka --mcp` (stdio), and its hooks and ring monitor as `Lanka --hook <kind>` and `Lanka --ring` (`apps/desktop-rs/src/cli.rs` execs the engine's `bridge.rs`; exec-form hooks, no `sh`, so Windows needs no Git for Windows for them). `claude plugin validate <folder>` checks it. [CLAUDE-CODE.md](CLAUDE-CODE.md) is the user's side.

## The host's admin page

`apps/host-admin` is built with `node apps/host-admin/build.ts`; commit the files it writes in `apps/host-rs/assets/admin/` (`pnpm test` fails when they are stale), then rebuild `lanka-host`, which embeds them. To try it: `LANKA_HOST_DATA=<a folder> cargo run -p lanka-host -- admin --no-open --port 3611` and open the link it prints (start `cargo run -p lanka-host` on the same folder to see it with the host running). `cargo test -p lanka-host admin::` covers its server; `e2e/host-admin.spec.ts` the page.

## Checking private edit suggestions

Run `pnpm test:e2e chat-list.spec.ts two-people.spec.ts tour.spec.ts` with the stub providers. Check all three canvas access modes, publishing a new canvas, a teammate’s view before and after applying a selection, and what happens if a selected note changes during review. The Rust MCP tests cover stale requests, cancellation, revoked access and conflicting updates. After changing library or plugin instructions, run `node scripts/engine-assets.ts` and check the generated Markdown alongside the [agent guide](CLAUDE-CODE.md#private-chat-edit-modes).

## MCP App views in real hosts

The views (`docs/CLAUDE-CODE.md`, MCP App views) are built with `node apps/mcp-views/build.ts`; commit the files it writes in `apps/engine-rs/assets/mcp-views/` (`pnpm test` fails when they are stale). The fake host in `e2e/mcp-app-host.ts` is the spec's protocol under its default content policy; real hosts are checked by hand on a Lanka Dev build, with a project that has a milestone, a canvas with a flowchart and a few items:

- [ ] **Claude Code** (2.1.335 or later, plugin connected through Connect AI): ask "list my milestones in Lanka", "show the items on <canvas>", "read the canvas <canvas>". Each answer draws its view; the text answer is the same as before.
- [ ] **Items board:** change a card's state with its State menu and by dragging; the host may ask first; the card stays moved, the note under it says it was changed by the agent, and Lanka's History shows the agent's change. A read-only token (Settings → Advanced, `claude mcp add` with it) shows the board without controls.
- [ ] **Canvas preview:** notes at their places, Fit, zoom, drag to pan, a note opens on click; a flowchart and a sequence diagram are drawn; tracked shapes show their state colour. A canvas with more than 100,000 characters of notes loads the rest on click.
- [ ] **Theme:** switch the host between light and dark; the view follows.
- [ ] **Links:** a link in a note opens through the host (it may ask); `javascript:` links do nothing.
- [ ] **Codex CLI** via Connect AI receives text for all four views. In an MCP Apps host using the same entry, check the board, timeline, canvas preview and an edit comparison. Refresh the canvas after an edit, test **Open in Lanka** and confirm that undo refuses a later edit. Quit Lanka and refresh the tool list. Lanka should stay closed until you open it yourself.
- [ ] **Other clients** without the UI extension get plain text. The Codex stdio test in `apps/engine-rs/tests/whole/mcp.rs` uses only a temporary home and a stub CLI.
- [ ] **Claude Desktop** (optional; no Connect AI row yet): a `claude_desktop_config.json` entry `{ "command": "<Lanka>", "args": ["--mcp", "--as", "claude"] }` draws the same views.

## The landing page

`site/` is Lanka's page on GitHub Pages, `https://ylitalojuha.github.io/lanka/`: one static page (`site/index.html`, `site/site.css`) with no framework and no scripts. Open `site/index.html` directly for a preview with system fonts and full-size pictures from `docs/images` and `docs/brand`. `node scripts/site.ts` builds it into `site/dist` (git-ignored): the page, Inter and JetBrains Mono (`site/fonts.css`) with their licences from the web app's fontsource packages, the brand files from `docs/brand` and the README's pictures from `docs/images`, each feature panel also 1120 px wide for phones. It loads nothing from anywhere else (its Content-Security-Policy allows only its own files); `scripts/site.test.ts` checks that, its links into the repository (files and their headings), alt text and headings. For the production fonts and responsive pictures, build it and serve the folder with `python3 -m http.server 5290 -d site/dist`. Its tokens and fonts copy the app's (`apps/web/src/styles.css`, `apps/web/src/fonts.css`): change them there first. Its words follow `docs/brand/README.md` and the README.

The [live site](https://ylitalojuha.github.io/lanka/) uses GitHub Pages with GitHub Actions as its source. The [Pages workflow](https://github.com/YlitaloJuha/lanka/actions/workflows/pages.yml) deploys pushes to public `main` that change `site/`, `docs/images/`, `scripts/site.ts` or the workflow itself. It skips private repositories.

To deploy manually, open **Actions → Pages → Run workflow** on `main`. Use this for changes that touch only `docs/brand/` or font dependencies. After deployment, check the page and its images in both light and dark mode.
