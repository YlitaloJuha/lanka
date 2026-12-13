# Contributing to Lanka

Lanka is an engineering planning tool with strong software development features: plans, specs and tasks on live canvases beside Git. Start with [docs/ARCHITECTURE.md](ARCHITECTURE.md) and the code map in [docs/CODE-MAP.md](CODE-MAP.md). Plans and decisions live in the team's own Lanka, not in this repo.

## Asking for features

- **A clear request:** open a [feature request](https://github.com/YlitaloJuha/lanka/issues/new?template=feature_request.yml). One per issue: the problem first, then your idea.
- **A loose idea:** post it in [Discussions → Ideas](https://github.com/YlitaloJuha/lanka/discussions/categories/ideas). Ideas that gather votes become feature requests. **A question:** [Discussions → Q&A](https://github.com/YlitaloJuha/lanka/discussions/categories/q-a).
- **Asked already?** Add 👍 to the issue's first post instead of a new issue or a "+1" comment. Requests are picked by their 👍 count (sort the issues by Most reactions).
- **Built it in a fork?** Link the fork in the request, or show it in Discussions → Show and tell. Lanka takes a feature in when many teams ask for it. Until then, a fork is the way: the licence allows it.
- **A bug:** open a [bug report](https://github.com/YlitaloJuha/lanka/issues/new?template=bug_report.yml). **A security problem:** never in an issue; see [SECURITY.md](SECURITY.md).

## Setup

Needs Node 26+ (`.nvmrc`) and pnpm 12 (`engine-strict` stops an install on an older Node), and [Rust](https://rustup.rs) (the toolchain is pinned in `rust-toolchain.toml`). `pnpm dev` runs the web app; the engine is `cargo run -p lanka-engine` with a key of your own, which it needs to start.

```bash
pnpm install
```

```bash
pnpm dev
```

```bash
LANKA_ENGINE_KEY=<16+ characters> cargo run -p lanka-engine
```

Then, in the browser console on `http://localhost:5173`, give the page the key as its cookie and reload: `document.cookie = 'lanka-engine=<key>; path=/; SameSite=Strict'`. [DEVELOPING.md](DEVELOPING.md) has the preview configs that do this for you.

Running `pnpm install` sets up the pre-push hook. Every push runs lint, type checks and unit tests. Changes to Rust code also run formatting checks, Clippy and Rust tests. Keep the hook enabled. The default is four test workers. Set `LANKA_HOOK_WORKERS` to change it, or run `pnpm test --maxWorkers=3` for a single local run.

## Checks

| Command | What it runs |
|---|---|
| `pnpm lint` | oxlint (`.oxlintrc.json`); hook-dependency warnings are shown but don't fail |
| `pnpm typecheck` | every package, plus `e2e/`, `scripts/` and the configs |
| `pnpm test` | Vitest: core, web and script units, plus the [section rule](#sections) |
| `pnpm coverage` | the unit tests with coverage: a summary, `coverage/index.html`, and a floor that fails the run if core drops (`vitest.config.ts`); CI runs this instead of `pnpm test` and keeps the report |
| `pnpm licence-check` | every dependency's licence against the open list (`scripts/licences.ts`); also in CI |
| `pnpm test:e2e` | builds the web app, then Playwright (`e2e/`) on fresh temp servers started by `e2e/server.ts`: a `lanka-host`, and a `lanka-engine` each for Ann and Bea (cargo builds them first) (ports in `e2e/ports.ts`); first time: `pnpm exec playwright install chromium` |
| `pnpm test:desktop-rs` | Playwright drives the real Tauri window (`e2e/desktop-rs/`) |
| `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test` | the Rust crates (`apps/engine-rs`, `apps/host-rs`, `apps/desktop-rs`, a Cargo workspace at the root; the toolchain is pinned in `rust-toolchain.toml`, installed with [rustup](https://rustup.rs)) |

`pnpm licence-check` and `node scripts/notices.ts` take in the Rust crates too (`apps/host-rs/`, `apps/engine-rs/` and `apps/desktop-rs/third-party-notices.txt`; [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)). CI runs the pnpm ones and `pnpm audit --prod`, except for a push or pull request that changes only `docs/`, the root's `.md` files or the issue templates. The web app is covered mostly by the browser tests. Tests must pass on Linux too (GNU tar, no zsh).

## Code rules

- `packages/core` runs as raw `.ts`: erasable TypeScript only, `.ts` in relative imports.
- Styling uses the tokens in `apps/web/src/styles.css`, never raw colours. Icons: lucide-react.
- Dialogs use `ui/Modal.tsx`; confirms use `askConfirm`, never `window.confirm` (lint enforces it).
- Hooks that own Yjs objects create them in effects, not `useMemo`.
- Effects never return a call's result; use a block body.
- Schema changes add a step to `apps/engine-rs/src/native/migrate.rs` `up` and bump the `-- user_version` line of `apps/engine-rs/assets/journal.sql`.
- Keep comments to short navigation hints.
- No formatter config: single quotes, lines up to about 200 columns. Don't run prettier with its defaults (it rewrites whole files).
- Dependencies, fonts and images need an open licence (MIT, Apache, BSD, ISC, OFL, MPL, EPL, LGPL and the like); nothing that needs a commercial licence. Check with `pnpm licence-check`, then run `node scripts/notices.ts`.
- Tests wait on the condition they assert, not on a fixed sleep. Note files are written before `canvas.json`.
- In core and the Rust crates, write the failing test first; a bug fix starts with a test that reproduces it. The web app gets the same from the browser tests where behaviour can be asserted.
- Prefer deep modules: a small interface with the real work behind it. Extend the module that owns the behaviour before adding a file of small helpers.

## Sections

`scripts/sections.test.ts` holds the rule: core and web are each cut into sections, and a section uses only the ones its table names. A file's section is its folder: `packages/core/src/<section>/` and `apps/web/src/<section>/`. `index.ts` and `api.ts` stay at core's top, and web keeps what everything stands on at its top with `App` and `main`, listed in `WEB_TOP`. It runs with `pnpm test`.

When it fails:

- **A wrong-way import.** Move the shared thing down. Core and web have no known exceptions left, so keep it that way. Add one only if it can't wait. The lists only shrink.
- **"Fixed", or "No longer shared".** Something on a list has gone. Take it off the list.
- **Outside the section folders.** In core a new file goes in its section's folder. On the web, a new file directly in `src/` fails too: it belongs in a folder, unless everything stands on it, and then it goes in `WEB_TOP`.

## Browser tests side by side

`pnpm test:e2e` (`scripts/e2e.ts`) splits the specs into shards that run side by side, each with its own host and engines, and CI splits them into two. Inside a shard one worker runs the specs one by one on the shared host and engines, and a failed test restarts the worker, so write specs that neither need to run first nor reset what others made.

- **One person, or two?** Every spec runs on the people's own engines (project `engines`); each engine is one person's. A spec where Ann and Bea see each other's work puts a project on the host for both (`sharedCanvas`, `hostedProject` in `e2e/people.ts`). `pageAs` opens a person's browser; `line` cuts Bea's engine off from the host.
- **Make your own, never reset someone else's.** An agent: `ownAgent(page, name)` (it is also the one Ask picks in that browser). A linked repo: `ownRepo(page, request, label)` in `e2e/git-kit.ts`, a project of its own and a copy of ann/demo on the fake GitHub; switch that copy with `own.fake(…)`, never `/__fake/reset`. Titles that a list or a locator looks for carry something unique when the same test may run again in a worker started after a failure.
- **Wait on a signal, not a time.** The thing on screen, a counted event (a view transition's `finished`, a lens painted again), the app's own rule (`justOpened` in `motion.ts`). `waitForTimeout` only for a person's own pause, such as a second click while a fade runs.
- **Scope to what is shown.** A diagram redrawn leaves a copy of the old one fading out (`svg.mermaid-leaving`): `.mermaid .lk-lens`, not `.lk-lens`.

## Licence

Lanka is under the [MIT License](../LICENSE). What you contribute is under the same licence. There's no contributor agreement to sign.

## Docs

When behaviour changes, update the README and the guides (`docs/GUIDE.md`, `docs/MANUAL.md`, `docs/INSTALL.md`, `docs/ADMIN.md`), `docs/CODE-MAP.md` (code map), AGENTS.md and CLAUDE.md (commands and rules for every session), `docs/DEVELOPING.md` (the working detail behind those commands) and `CHANGELOG.md` under the next version. A new or changed security measure also updates `docs/HARDENING.md` (and `SECURITY.md` for agents). A change to the library format also updates `packages/core/src/agents/readme.ts`.

`scripts/docs.test.ts` (in `pnpm test`) fails when a doc names a repo path that doesn't exist, in backticks or a relative link. Fix the doc; for a file that a build, a test or the running app makes, add it to the test's `MADE` list. An example path from someone else's repo goes without backticks.

## Dependencies and security

Dependabot opens grouped pull requests each Monday (npm, Cargo, Actions). After a dependency change, run `node scripts/notices.ts`. Report security problems as [SECURITY.md](SECURITY.md) says.

## Releases

See [Releasing a version](GUIDE.md#releasing-a-version) in the guide.
