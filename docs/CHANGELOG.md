# Changelog

What changed in each version of Lanka. Versions follow [semantic versioning](https://semver.org): before 1.0, a minor version (0.x) may change the data format or settings, and its notes say so. A release is a `v<version>` tag; pushing one publishes it on GitHub, where installed apps find it.

## 1.0.1 — not released yet

### Lanka 1.0.1

- Panning and zooming are smoother on large Windows canvases. The moving grid now renders on a separate layer.
- Choose Codex or Claude Code permissions from the shield in chat. Canvas access is separate. **Propose** keeps changes private until you apply them. **Direct write** allows live changes for one message. **Read only** keeps the canvas unchanged.
- Review formatted notes and compare the original with the proposed text. Expand **Compare Markdown** to inspect the source.
- Find assistant activity, costs and limits in **Settings → Usage**. The Settings navigation stays visible while you review them.
- Incremental backups now check file contents before reusing a previous copy. The onboarding example follows a city bike share pilot.

Download the signed and notarized Mac disk image for Apple silicon or the Windows installer for x64 or ARM64. The Windows installers have no publisher signature and may trigger a SmartScreen warning. All three builds verify signed app updates.

Before upgrading, quit Lanka and back up your data folder. See the [installation guide](https://github.com/YlitaloJuha/lanka/blob/main/docs/INSTALL.md) and [full changelog](https://github.com/YlitaloJuha/lanka/blob/main/docs/CHANGELOG.md).

## 1.0.0 — 2026-12-19

### Lanka 1.0
- Choose the Apple silicon disk image or a Windows installer for x64 or ARM64. The Mac app is signed and notarized. Neither Windows installer has a publisher signature, so Windows may show a SmartScreen warning. Both platforms verify signed app updates.
- If a note cannot be saved on quit, Lanka keeps pending changes in the journal and retries on startup. A backup now reports a failed save, and an interrupted upgrade keeps the original canvas data for retry.
- Large canvases show note text while the editors load. Selecting a note gives its editor priority.

- Work on notes together, review offline changes before sharing them, and connect Claude Code or Codex from Settings.

Before upgrading, quit Lanka and back up your data folder. See the [installation guide](https://github.com/YlitaloJuha/lanka/blob/v1.0.0/docs/INSTALL.md) and [full changelog](https://github.com/YlitaloJuha/lanka/blob/v1.0.0/docs/CHANGELOG.md).

<!-- end release notes -->

### Providers, usage and chat controls
- The desktop startup screen uses the same KA tile and lowercase wordmark as the Mac title bar. The loading indicator follows your reduced motion setting. If Lanka can't open, long errors wrap above **Try again**.
- Fixed a freeze when a canvas was moved to the trash while Lanka checked project folders for changes.
- Replacing the desktop app while it is running keeps Settings and other pages available until you restart to use the new build.
- The sidebar keeps **Settings**, **Usage**, **Connect AI**, **Help** and **Profile** visible at the bottom. Select your initials for Accounts, Personalize, Theme and About Lanka.
- **Settings** and **Usage** open over your workspace. **General** brings together notifications, sidebar choices and the scroll wheel. **Appearance** shows a live preview.
- Set up Claude Code, Codex CLI or both on first launch or in **Settings → Providers**. Lanka installs missing CLIs, guides you through browser sign-in and connects your tools. You can leave Settings and return to check progress, cancel or retry.
- **Usage** charts background runs on this computer by day and provider. Alongside tokens and reported costs, **Limits** shows remaining allowances and reset times when the CLI reports them.
- Collapse the sessions list to give your chat more room. Hover over the sessions button or focus it with Tab to see other chats working, waiting for approval or ready to read. Lanka remembers your choice on this device.
- Click a picture in the composer to draw, highlight or add labels before sending it. You can reopen the preview to change the marks.
- Hover over a mark in the left margin of chat to preview a question and reply. Click to jump there without losing your place when a new answer arrives.
- See elapsed time and live tool activity from local CLI runs. Expand **Worked for…** to review the steps.
- Tool requests stay above your draft with **Approve once** and **Decline**. Choose **Changes** to compare proposed edits line by line before applying selected notes.
- Search models, save favorites and pick a reasoning effort for each provider in chat. **Read only** lets you ask about the canvas without drafting or publishing edits.

### Project access and settings
- Comments keep syncing when a teammate becomes a viewer or regains edit access. An unfinished comment stays in the open panel until editing is available again.
- Saving a project name preserves changes to agent watching, estimate units and automatic completion made in another window. If two people rename the project at once, the dialog lets you choose which name to keep.

### Visual notes and the floating Assistant
- Choose **Cancel reply** to stop a pending or running answer. Your conversation and any draft stay in place.
- Use **Web search** in AI chat to ask Claude Code or Codex CLI to look up public information and link sources. It applies to one message and works with all three access modes.
- Codex and Claude now **Suggest edits** in private chat by default. Review note changes and new canvases privately. Choose **Direct edit** with Shift+Tab for a single message. This replaces Plan first.
- **AI chat** shows attached and embedded images as clickable thumbnails. Open one to see it at full size or download an attachment from the viewer. Thinking shows a single spinner in the chat list.
- **New project** opens with the cursor in the name field. Press Enter to create the project or use **Import ZIP…** to bring one back.
- **AI chat** keeps approvals and failures visible. Codex CLI now answers in the background. Choose **Retry** to pick up a saved message without posting it twice.
- Open **AI chat** from the canvas toolbar. Collapse the conversation to keep your draft, watch for answers and restore the same session.
- **Dark** now uses the black palette. The frame defaults to 100% opacity. The frame and canvas no longer have grain, even with an older saved appearance. Personalize previews connector styles, icon tiles and the selected background.
- Markdown notes show checklist progress, copyable colour swatches and an optional cover. Try the **Welcome to Lanka** template or the updated tour.
- Move and resize chat over the canvas. Switch sessions on the left, check the provider logo by the model and ask for an inline diagram.
- **Personalize** has a **Background texture** dropdown and **Revert to defaults**.
- Mac disk images include a drag-to-Applications layout. Upgrades refresh Claude plugin files and repair older Codex connections.

### Reviewing agent edits
- **Review changes** groups local agent edits by session and compares note text, diagrams and task details. MCP Apps can show the same comparison and refresh a canvas preview. Undo stops if the note has changed again.
- Shared canvases credit an agent edit to the agent and the teammate it worked for.
- The journal upgrades to schema 56 on first launch. Back up your data before upgrading if you need to return to a previous build.

### Reading and navigating a canvas
- Flowchart arrows meet the icon tile even when its caption is wider than the icon.
- **Exit reading** and Esc return to the same position and zoom. Change labels leave space for blockers and nearby notes. Open **Changes** for the full details.
- Lanka uses one interface size and spacing. Canvas zoom and trackpad or mouse preferences are still available.
- The guided tour and example project cover reading, engineering status, project reviews and connecting an assistant.

### Codex and MCP Apps
- **Lanka stays closed after Quit.** A plugin can list the tools without launching the desktop app. Open Lanka when you want to use a tool and retry the request in the same session.
- **Connect AI** finds Codex CLI inside ChatGPT and Codex app bundles on macOS and checks that Codex points to this installation. The same setup now works with a source engine. If only Codex is connected, **Start a session in a terminal** opens Codex even when Claude Code is installed.
- Codex receives text in the terminal and view data for clients that render MCP Apps. Explore a canvas, update a task on the items board or check the milestone timeline.

### Engineering review
- Canvas previews on **Overview** show dependencies between notes, blocked work and completed notes. Project and canvas reviews use the same labels and highlights to compare results.
- **Trace impact** follows a changed requirement through linked notes and diagram shapes. The canvas highlights direct and indirect dependencies, including completed tasks, and keeps the original source when you switch canvases.
- **Overview → Reviews** gathers changed requirements, unfinished checks and unreviewed notes across a project. Go straight to a review or trace a downstream task to its canvas.
- **Status → Checks → Reviews** saves shared results by note. A changed requirement, checkbox or evidence link flags the note for review and highlights the differences beside the last result.
- Start a mechanical and electrical design review from **New canvas → Engineering review**. The example links enclosure dimensions, PCB layout and a fit check. No Git repository is required.
- **Status** shows progress, blockers and Markdown acceptance checks on the canvas. Evidence links and checkbox counts stay separate from task completion.
- **Trace task** follows a task across canvases and back to the original diagram shape. **Indirect impact** shows downstream tasks and how they depend on the selected item.

### Dependencies
- **Updated:** ed25519-dalek 3, base64 0.23, getrandom 0.4, windows-sys 0.101, notify 9 and cbc 0.2 (with aes 0.9), with serde, serde_json, rustls, Vite, oxlint, lucide-react, Hocuspocus and the Inter and JetBrains Mono fonts on their latest minor versions. rustls 0.23.48 marks its ring backend deprecated (no post-quantum key exchange): Lanka stays on ring for now, named in one place.

### Asks
- **Replies to an ask reach the agent again:** a reply you write in the Assistant or in a canvas's Comments to an ask of yours counts as yours, so the agent gets it as a request. Since the audit's fix that keeps teammates' words out of your asks, only replies sent through the engine's API counted, so replies from the app never reached the agent.

### Tests on CI
- **CI runs the browser tests again:** the engine and host are built before the tests start (their cold build outran the test server's minute), the Rust checks get time for a cold build, the Rust cache is kept after a failure, and a browser test gets a minute on CI's slower runners.

### Personalize
- **Window opacity goes down to 30 %** (was 50 %), for a clearer frosted window in the desktop app. Lanka blue’s accent text is a touch darker in light mode and lighter in dark mode, so it stays readable on the frame at 30 %.
- **Lanka's own look:** a new profile starts on Sync with OS, one colour in Lanka blue, window opacity 50 % (was 70 %) and grain 30 % (was none). Looks people chose stay as they are, and no grain is now a choice that is kept.
- **Black is black throughout:** the frame, dialogs, menus and floating bars are black or nearly, and a line draws the page and the panel.
- **Nothing in Personalize overlaps:** the canvas's sliders sit under its preview instead of running behind it, a slider's thumb stays inside its track's box clear of the label, the dialog turns to one column in a narrow window, and at Large scale dialogs fit the window.

### Implement… and Needs you work again
- **Implement… starts Claude Code again:** **Start Claude Code** in the Implement dialog opens a session in a terminal on your computer, in the agent's folder, with the item's whole prompt in a private file beside it (week-old ones are cleared). It answered "Not in the Rust engine yet" since the move to Rust.
- **Needs you is back at the top of My tasks:** unread mentions, replies and items given to you, newest first, with the sidebar counting them beside what's late. Since the move to Rust the engine didn't answer it, so the list stayed empty.

### What the move to Rust left behind
- **Trusting your own certificate authority:** Settings → Git, the admin guide and the guide now say to add the authority's certificate to the computer's trust store (Keychain Access on a Mac, the Windows certificate store) and restart Lanka. The engine never read `NODE_EXTRA_CA_CERTS`.
- **Note locks are gone for good:** an old `"style": { "isLocked": true }` in a canvas.json no longer pins its note (nothing could clear it). It still loads, and the library guides no longer mention it.
- **From source:** the engine needs `LANKA_ENGINE_KEY` (16 characters or more) and the browser the same key as its `lanka-engine` cookie; INSTALL, CONTRIBUTING and the settings table say so. Claude Code's plugin from an engine without a public address points at `http://127.0.0.1:<port>`, not `https://localhost`.
- **Docs match the code:** ARCHITECTURE and the code map name the Rust files instead of the TypeScript server's classes; Settings includes Accounts, Git, Providers, Usage, Backups and Advanced; deleted canvases are under **Deleted** in the sidebar and deleted notes under **Changes** → ⋯ → **Recently deleted**; headless runs ask in the chat before an ask-first step; no Flow motion on arrows; HARDENING drops pdf.js, team icon packs and an in-app restore the engine doesn't have. The issue forms no longer name Hosting → Updates, Download diagnostics or interface contracts.
- **Dead code out:** the Caddy root certificate (`LANKA_CADDY_ROOT_FILE`, `lanka-root.crt` in the plugin, `NODE_EXTRA_CA_CERTS` in Claude Code's settings and headless runs); the routes nothing called (`/api/claude/local/session`, `/api/icons/packs`, `/api/milestones/current`, `/api/canvases/:id/stats`) and eight unused web API methods; a fresh journal no longer makes the tables only the one-time moves or the cut team icon packs read (older journals keep them); config entries for files and paths that are gone (the WebKit smoke list, a lint override, the Vite `/claude` proxy, the docs test's Electron and Caddy leftovers).

### Saves, backups and sync hold up (audit fixes)
- **A canvas save that fails is tried again:** when the folder or the saved state can't be written, the canvas stays unsaved, so the retry (2 s, doubling to a minute) runs and quitting Lanka still saves it. Before, the edits waited for the next change and were lost on quit.
- **Project and personal docs too:** a failed save of a project's comments, votes and milestones, or of your chats, notifications and preferences, is tried again 2 s later and on quit, instead of being dropped until the next change.
- **Backups keep every canvas:** a canvas called "files", or one whose title ends in ".tmp" or ".upload", was left out of `library.tar.gz` (only its uploads were kept). Only a canvas's own uploads folder and half-written files are left out now.
- **A backup with a file it couldn't copy fails:** an upload, comment file or saved state that can't be copied (other than one deleted meanwhile) fails the backup and is reported, instead of a backup that counted as good without it.
- **Backups, exports and quitting wait for a canvas's save in progress:** they no longer write a canvas at the same moment as the background save, which could log its changes twice.
- **A doc closed in a window opens again on the same connection:** reopening a project (or any doc) the window had closed on its shared connection was never answered.
- **A bad frame can't crash a connection:** a malformed message for a doc joined under a session address, or a number too long for 64 bits, closes that doc (or is refused) instead of ending the connection's task.
- **Esc in a colour picker closes only the picker:** in Personalize it closed the whole dialog; focus goes back to the colour's button.

### Security fixes (review of 2026-12-11)
- **Only your own asks reach your agents as yours:** an editor of a shared project could write an ask in your name to your agent, or change your words in one, and your agent took it as your request. Lanka now keeps its own record of each ask and reply you write and hands your agents only those; anything else in an ask thread reaches them as other people's words. Asks still open from before this version aren't in that record: ask again.
- **Saving a code folder asks first:** `set_code_folder` decides what later unattended runs may read, so Claude Code (Connect's ask rules) and Lanka's own runs now ask you in the chat before an agent saves one, and "read and comment" tokens can't.
- **A burst of invite-password tries can't exhaust a host's memory:** each try counts against the link and the address before its password is checked, so tries sent at once meet the lock, and at most two scrypt checks (32 MiB each) run at a time.
- **The Mac app no longer turns off library validation or allows JIT:** those entitlements were for the Node and sharp the app no longer ships.
- **For developers:** Dependabot now proposes weekly, grouped Rust crate updates, and the pre-push hook runs the Rust checks for changes in `crates/` and `rust-toolchain.toml` too.

### The host's admin page replaces the TUI
- **`lanka-host admin` opens the admin page:** a page in your browser instead of the terminal menus, on the host's machine only (`http://127.0.0.1:3401`; `--port` or `LANKA_HOST_ADMIN_PORT` for another). It prints a link that signs your browser in once (Enter prints a new one, Ctrl-C stops the page) and opens it when the machine has a browser. On a server, tunnel the port over SSH; it prints how.
- **Everything the TUI did:** the first admin and first team, teams (rename, remove, their people, team admins, projects and invite links), people (add with a setup link, recovery links, computers, host admin, suspend, remove), projects (members and roles, invite links, delete, restore, remove for good), backups (back up now, restore with the host stopped) and health, in Lanka's look. Links and passwords come with Copy buttons.
- **The host can start while the page is open:** with the host stopped, the page opens its data folder for each change and lets go at once.
- **`lanka-host tui` is gone,** and with it the ratatui and crossterm crates; it now says to use `lanka-host admin`. The commands for scripts (`lanka-host help`) stay as they were.
- **A new link signs every tab out,** so a link someone else got to first stops working for them too. A refused change shows in its dialog.
- **Developers:** the page is `apps/host-admin` (React, the web app's styles and dialogs), built by `node apps/host-admin/build.ts` into `apps/host-rs/assets/admin/`; the server is `apps/host-rs/src/admin/page.rs`, and the admin's code moved from `src/tui/` to `src/admin/`. The host's third-party notices list the npm packages the page bundles.

### Licence notices after the pivot
- **`docs/THIRD_PARTY_NOTICES.md`** lists all four notices (the web app's, the desktop app's with its engine, the engine's and the host's) and the licences worth a closer look in what Lanka ships now; DOMPurify and sharp's libvips, no longer shipped, are gone from it. The web app's notices say where the desktop app's Rust crates are listed. The README, CONTRIBUTING and CLAUDE.md point at all four.
- **`yaml`,** which nothing used any more, is gone from core and from the notices; the engine's unused direct `hyper` line and two dead core exports too.

### MCP App views
- **Lanka's tools draw pictures in hosts that show MCP Apps:** in Claude Code 2.1.335 and later (and other hosts with the `io.modelcontextprotocol/ui` extension), `list_milestones` shows a milestone timeline, `list_items` a board with a column per state where a card's state can be changed (by the AI's agent, on your behalf; not with a read-only token), and `read_canvas` a preview of the canvas with its notes at their places, Markdown, Lanka's own diagrams and item states. Each view is one self-contained page: no network, no keys, note text shown as text.
- **Text answers** stay available in every client. `read_canvas` takes `noteIds` to read only some notes.

### Owner's pointers, round 2
- **Quitting Lanka ends its headless Claude Code runs:** a run Lanka started to answer a chat or an ask is stopped with everything it started (its MCP servers, `Lanka --mcp`) when Lanka quits, and what it picked up waits for the next start. A `Lanka --mcp` inside such a run never starts Lanka again.
- **Choose a provider in the Assistant.** Claude Code and Codex CLI have separate agents. Switch providers in a conversation to start a fresh chat and keep the original in your chat list. The menu shows which sessions are listening and lets you start one in a terminal.
- **Choose a Codex model** in Connect AI or Start a session in a terminal. The next session uses that model. Lanka remembers the active chat per browser.
- **The Assistant is sleeker, like Claude's own app:** no header bar, no tab strip and no "Claude Code on this computer · Ready" bar. The narrow chat list is the only switcher, with **Filter**, **New chat** and **Close** in one row at its top (↑ ↓ move between the filter and the chats, Enter opens; a chat's Archive button shows on its row). The conversation is a centred column: your words in a soft bubble, the agent's plain on the page, a soft rounded composer. The panel is still the region "Assistant", and ⌘J and Shift+Esc still work.
- **The connection state moved into the composer:** a dot and the CLI's name ("Claude Code") by the model picker, with the full state ("Listening in Claude Code", "Ready", "Not running", usage limit…) in its tooltip and for screen readers.
- **The provider's logo instead of a mascot:** the Assistant shows the AI's own logo, still and unchanged: Claude for Claude Code and OpenAI for Codex (from the bundled CC0 logos pack). It greets you in an empty chat and sits by the CLI's name in the composer; with nothing connected both show side by side. The chat's state is still announced for screen readers.
- **Connect updates the panel at once:** after Connect AI (or Disconnect, or Start a session in a terminal) the Assistant looks again straight away instead of on its 20 s poll, a not-connected notice gives way to the chat, and the engine tells the panel when a session starts listening.
- **No restrictions on models:** the model picker starts at the CLI's own **Default** (shown as "Default (name)" when its settings say which) and lists the models each offers, with **Other model…** for any id. Default passes no model flag. The effort picker is Claude Code's only and has a Default too. Lanka passes the selected Codex model with `--model` when starting its terminal session.
- **Canvas settings in Personalize:** a Canvas section with a live preview tile: the canvas colour (Default, a few calm colours or your own; the same setting as the canvas part colour), the pattern with Spacing (8 to 64 px) and Contrast (0 to 100, 50 as before), and Canvas grain (off when the system asks for less transparency). They follow the account; notes stay solid and readable. Defaults look as before.
- **The four-corner glow shows:** each corner glows up to 60% (light) or 70% (dark) at full strength, wide and soft, its colour lightened or darkened only as far as the frame's text needs. The corner editor is a small window with a dot in each corner, and the colour picker is a wide square, a hue strip, the hex and quick swatches.
- **The project lead is gone:** a project no longer has a lead (it was set only from the removed update popover); an old lead in a project doc is ignored.
- **No default Git host, all equal:** GitHub is no longer "built in". GitHub, GitLab, Gitea and Forgejo sit side by side (github.com and gitlab.com prefilled, Gitea and Forgejo ask for their address), and a host exists once someone links a repository on it or adds it. **Link a repository** on a project's Git page now picks the host (one used before, or a kind and address), takes a token and the repository in one dialog, with no detour to Settings; Settings → Git stays the overview (change a host's token, remove a host) and its Add host uses the same form. A migration gives repositories linked on the old github.com a real host row.
- **Growing a note in a frame pushes its neighbours:** a note that grows while you type inside a frame now pushes the notes below it in the same frame down (a gap apart) instead of covering them; the frame grows to hold them, and what is under the frame moves as before. Notes in other columns stay put.

### The old app's folder is tidied again
- **Leftovers go, again:** moving an old (v1) data folder to this version removes the old desktop app's `releases/`, `caddy/`, `desktop.json` and `logs/caddy.log` beside `data/` once more (the Rust engine had dropped that step); `desktop-solo.json` kept going.

### Owner's first pointers, wave 2
- **Density:** Personalize's Interface size is now **Density** (Compact, Default, Comfort), a choice of how much padding, spacing and size the interface gets: control and row heights, the header, the gap between the frame's islands, menu and sidebar rows, cards and board columns, note padding, dialogs, tables and text a step smaller or larger. Default is as before. The old zoom stays as **Scale**. Both are kept on this computer.
- **Connect AI…** in the Lanka menu now offers just Claude Code and Codex CLI. Each row shows whether Lanka found the program and lets you connect or disconnect it.
- **Codex CLI** gets Lanka’s tools through `[mcp_servers.lanka]` in `~/.codex/config.toml` (`CODEX_HOME` respected), running `Lanka --mcp --as codex`. Other entries and formatting stay, the old file is copied to `.bak` first, a file Lanka can't parse is left alone, and Disconnect removes only Lanka's entry. Hooks, the ring and `/lanka:listen` stay Claude Code's; the dialog says so.
- **Start a session in a terminal** uses the connected provider. If you connect both, you can choose which one to start.
- **API tokens moved to Settings → Advanced:** the Lanka menu no longer lists them (the command palette still finds them). Settings → Claude Code is now **AI**.
- **Agents is now the Assistant,** everywhere you see it: the sidebar row, the panel, Help (?), the command palette, tooltips, empty states, the tour and the docs. The selection bar says **Ask the assistant**.
- **The chat left the right panel:** the panel keeps Tasks, Comments, Changes, Details and History. The Assistant is a panel of its own under the page, as wide as the page, with a tab per chat, a **+ New chat** button, the chat list, **Start a session in a terminal**, messages and approvals as before. Drag its top edge to resize it; the sidebar row or **⌘J** (Ctrl+J) opens and closes it, and the browser remembers whether it is open and how tall (`lanka.frame`).
- **A mascot that reacts:** a small yarn ball with a loose thread (lanka is Finnish for thread) in the Assistant's header: idle (slow blink), working (the thread wiggles), waiting for you (looks up and bounces when an approval or a choice is pending), done (happy), error (droopy). It holds still under reduced motion, is hidden from screen readers, and the state is announced in words instead. It appears nowhere else.

### Owner's first pointers
- **Canvas templates are worked examples:** each built-in template (feature spec, design doc, decision record, release plan, incident review) is now filled in as a realistic case from one fictional team, a maker of solar weather stations, software and hardware both (frost alerts, a reading queue, which database, a firmware release, a leaking enclosure batch), so a person sees how a good one reads and overwrites it.
- **Overview, with milestones up front:** a project's **Status** page is now **Overview**, its tabs (Overview, Git) are centred and larger, and a milestone strip tops the page: the open milestones with progress and days left, or an invitation with a **Create a milestone** button. **Post an update** (the health chip and its dialog, and picking a lead there) is gone.
- **Kanban:** the project page's Board view is now called Kanban, and its cards show more, like Jira's: priority, assignee, estimate, due date, labels, milestone, votes and the pull request. **Compact** brings back the small cards; the browser remembers the choice.
- **The `/` menu** shows six rows and half of the seventh, so a longer list visibly goes on, and the mouse wheel over it scrolls the list, not the canvas.
- **Table cells with only spaces** (an empty cell between pipes) take a click: the caret stayed beside the hidden pipe and the browser drew it in the next cell. It now keeps to the cell (`cellCaret`, `editor/tables.ts`).
- **Frames hold their notes:** a note leaves its frame only when most of it is outside (its centre a fifth of its size past the frame's edge); a smaller pull keeps it and the frame grows round it.
- **A note that grows pushes what is below:** a frame below a growing note (or a note in a frame) moves down whole, with the notes under it, so nothing overlaps.
- **GitLab, Gitea and Forgejo:** a project can link a repository on GitHub, GitLab (gitlab.com, or a self-hosted Community or Enterprise Edition), Gitea or Forgejo. Hosts and their personal access tokens are added on Settings → Git (kind, web address, GitLab starts with gitlab.com), and each project picks its host and repository on its Git page. The board, chips, tracker import and write-back (issues, branches) work on all of them, in the host's own words (merge requests and `!12` on GitLab). GitHub is unchanged; a GitHub Enterprise Server can be added by its address; plain Git hosts still only keep a link. Migration 52 lets the host table hold `gitea`; hosts must be HTTPS and not on this machine (`LANKA_GIT_LOOPBACK=1` is for the test servers).
- **Accent as a colour map:** Personalize → Accent colour offers **Four corners** besides one colour: a colour, size and strength for each corner of the frame's glow, a rotation, and a live preview of the frame (pick a corner, or drag its dot round to turn the gradient). Only the frame glows; islands, menus and dialogs stay solid, and text stays readable on every corner.
- **Window opacity and grain:** two sliders for the frame: how much the frosted window shows through (50 to 100 %, in the desktop app on a Mac or Windows 11) and a fine grain over the frame (off when the system asks for less transparency).
- **Our own colour picker and slider** replace the system's colour and range controls in Personalize: a saturation and brightness square, a hue slider and a hex field, all reachable with the arrow keys. The look is saved with the account (`glow`, `opacity`, `grain`; older looks read as before).
- **History, not blame:** a note's menu says **History**, and the history panel is the versions list alone; the Blame tab and the engine's `/blame` route are gone.
- **The panel's tabs fill its width:** drag the right panel wider and its tabs share the row evenly.
- **Tooltips give live numbers:** a panel tab says "4 changes since you looked", "2 open threads, 1 for you" or "9 items: 3 done, 1 late"; the page header's panel button lists them; the sidebar's Search, My tasks, Agents and the bell say what is inside. An icon-only tab keeps its name before the numbers.
- **Settings opens and closes at once,** with no fade.
- **Assignees only in shared projects:** the Assignee field, its Me button, the Mine and Unassigned filters, the assignee column and the avatars show only in a project shared with a team; a personal project has none.

### The desktop app runs the Rust engine (2026-12-05)
- **The desktop app runs the Rust engine:** the Tauri app bundles `lanka-engine` as its engine; Node is no longer shipped. The engine is native only (the `LANKA_ENGINE_NATIVE` switch and the front over a TypeScript engine are gone), and `Lanka --mcp`, `--hook` and `--ring` run in it too (`apps/engine-rs/src/bridge.rs`). The web app and the diagram icon packs ship as resources (`LANKA_WEB_DIST`, `LANKA_ICON_PACKS`).
- **Developers:** `node scripts/desktop-rs.ts build` stages the engine and resources (`stage` alone does only that); `scripts/node-runtime.ts` and `scripts/desktop-bundle.ts` are gone; the desktop notices list the engine's crates. `LANKA_NO_CLAUDE` is gone from the engine: tests put a stub `claude` on PATH.

### Lanka is Rust only (2026-12-05)
- **Lanka is Rust only:** the TypeScript engine, the TypeScript host and the Electron app are gone. The engine is `lanka-engine`, the host `lanka-host`, the desktop app the Tauri one; the web app and `packages/core` stay TypeScript. Releases build the Tauri app (the `LANKA_DESKTOP` switch is gone).
- **Dropped, not ported:** the command-line recovery (`admin-cli`: key and restore; a backup is put back by hand), the Claude Code channel bridge, and the v1 team import (`lanka-host import`, the TUI's import and the one-time v1 password sign-in with its `/api/accounts/v1` route, and the host's unused `v1_login` table, dropped by schema step 5) went with the TypeScript engine and will not come back.
- **Developers:** the TypeScript tests, the parity tests and the Electron e2e are deleted, to be rewritten as Rust tests. `pnpm dev` runs the web app only; start the engine with `cargo run -p lanka-engine`. The browser tests start `lanka-engine` and `lanka-host` (cargo builds them first). `scripts/engine-assets.ts` writes only what `packages/core` defines.

### PDFs show as file cards (2026-12-05)
- PDFs on the canvas and on comments show as file cards; the built-in PDF reader is gone.

### The Rust engine fills its gaps (native mode)
- **The Rust engine on its own** tells its person when Claude Code waits for them (a toast, a bell notice, a system notice in the background, the Agents panel at once), answers `POST /api/v1/approvals` and `GET /approvals/{id}` for the plugin's permission prompts, and follows a window's writes to a project doc: a milestone made, renamed or deleted gets its history and its items' names, and a canvas renamed, trashed, restored or deleted for good in the list moves the folder, unless the project is read-only for the person (a viewer or a detached copy), as for the REST routes; a comment a window writes straight into a project doc sends the same mention and reply notices as one made through the API.
- **A milestone shipped by a Git tag** closes as shipped on the Rust engine alone: when the linked repository has published the milestone's tag (checked when the milestone is made or its tag changes, whether by the API or a window, and whenever the Git board changes), it closes by Git with the release, its history says shipped and the owners of its items are told.
- **The Rust engine on its own** lists each project with its linked repository (`repo`, the Git summary) in `GET /api/canvases` and `GET /api/projects`, so the Git page in the sidebar and breadcrumbs, repo chips, code badges, the file filters, the Implement dialog and the GitHub issue import work again.
- **Hosted projects and two people** work on the Rust engine alone: the sync's state reaches the windows (a published project's Host section, members, read-only and offline chips update at once), the host's people's presence shows on a canvas that opens later, a hosted project's members appear in the pickers (assignee, mentions), a comment from the host notifies as a reply or mention, and My tasks count tasks given to the person's account on a host.

### The engine in Rust, step 11c: token budgets, Connect, event-driven waits (native mode) (2026-12-05)
- **The Rust engine on its own** now answers 429 with `retry-after: 60` when an agent token makes more than 300 calls a minute (v1 requests and MCP `tools/call`s together, per token, as the TypeScript engine counts), and a v1 call clears what the token's Claude Code waited for. Connect (**Lanka menu → Connect Claude Code…**) works: it writes the plugin folder (manifest, MCP through `Lanka --mcp`, the spec, bring, canvases and listen skills, the ring monitor and hooks, the root certificate), installs or updates it through `claude plugin …`, gives it a token (the old ones from here go, unless a session listens on one), and merges Claude Code's settings (the marketplace, the plugin on, Lanka's tools allowed except the ask-first ones, a copy kept as `settings.json.before-lanka`); at start the plugin folder follows an update of Lanka's own. Watch waits, request waits and permission prompts wake on events (a reply, an approval answered, a token revoked, a caller gone) instead of polling every 100–250 ms.
- **The Rust engine on its own** also fills `listening`, `via`, `ready`, `attention`, `compacting` and `trouble` in `GET /api/tokens` (the Agents panel) as the TypeScript engine does (`asks.rs` `listen_state`), and runs a `.cmd`/`.bat` `claude` shim through `cmd.exe /d /s /c` with everything quoted. Parity: `agents-state.test.ts`, `tracking-notices.test.ts` (the morning check, digest and milestone notices with an agent token as someone else; no differences found).
- **Developers:** `native/agents/plugin.rs` (`plugin_files`, `build_plugin`, `merge_claude_settings`, `run_claude`, `Engine::claude_connect`, `refresh_local_plugin`; the skills' texts are `assets/claude-plugin/`, written by `scripts/engine-assets.ts`), `Around::spend`/`nap` and `Event::Wake` (`agents/mod.rs`), `tokens::guard_agent` spends, `mcp.rs` counts tool calls. The `LANKA_APP_ARGS` check was already in `config.rs` `env_problems`. Parity: `agents-budget.test.ts`, `agents-connect.test.ts` (a stub `claude` and a temp `CLAUDE_CONFIG_DIR`, never the real ones).

### Contracts are gone (2026-12-05)
- **Interface contracts are removed from Lanka.** Contract cards, a shape's **Add a contract** and **Import…**, agreements (**Agree**, **Ask to agree**, **Changed since agreed**), proposed changes and **Apply**, the Contracts tab and table, the Contract and Breaking flags in What changed and History, and spec-file imports are gone, in the app, the API and the agents' tools. An old note's ```` ```contract ```` block now shows as a plain code block with its text intact, and agreements already made are dropped. A shape's `contract` part stays in the diagram's text and is ignored. Shapes still carry states, owners and dates, and a whole canvas can sit inside a shape.
- **Developers:** web `markdown/{ContractCard,ContractPopover,AgreeMenu,contract-links,contract-source,contract-context,useAgreements}`, `contract.css` and the contract parts of `useChanges.ts`, `TextNode.tsx`, `FeaturesWindow.tsx`, `ProjectFeatures.tsx`, `HistoryPanel.tsx`, `CommentsPanel.tsx` and the diagram popover; six contract specs in `e2e/`; the contract demo GIFs.
- **Developers:** interface contracts are removed from the engine (`apps/server`): the `contracts/` section (`ContractService`, agreements, proposals and Apply, notices, routes), the Git contract sources (`ContractSourceWatch`, `fileText`, `/api/canvases/:id/contracts/source*`), the drift rules `contract-moved`, `unagreed` and `source-moved`, a note change's `contract` part and agreement log kinds, MCP `read_contract`, `list_contracts`, `propose_contract_change`, `import_contract` and the v1 `/contracts` routes, `read_canvas` notes' and shapes' `contracts`, the "Interface contracts" guide section, and the Feature spec template's contract. Journal migration 51 drops `contract_agreement`, `contract_index`, `contract_canvas` and `contract_shape` and the `contract` rows of `index_stamp`; `INDEX_VERSION` is 2 (the index's contract tables are gone, so it is rebuilt once). Old ```` ```contract ```` blocks stay in notes as plain code, old comment proposals read as plain comments, and shapes' stored `contract` parts are ignored.
- **Developers:** the Rust engine (`apps/engine-rs`) drops `native/contracts/`, the `/contracts` routes (agree, ask, source, source text), the `contract` flag and lines of note changes, agreement and proposal change kinds, the contract part of the digest, the `contract` track-line part, and comments' apply helpers; its schema assets follow the TypeScript engine's migration 51 (`contract_agreement` dropped, `journal.sql` at `user_version 51`) and index version 2 (`contract_index`, `contract_canvas`, `contract_shape` dropped); `parity/contracts.test.ts` and the contract steps of `git.test.ts` and `templates.test.ts` are gone.
- **Developers:** the leftovers are gone: core `contracts/` (parser, edit, language, code, import; the `./contract-import` export), `tracking/shape-contract.ts`, `shapeContracts`, `noteContractDiff`, the `contract` change flag, the agreement and proposal change kinds, the `contract` track-line part (an old one is kept as text and ignored), `ContractListing`, `ContractAgreements`, `ContractProposal`, `OpenProposal`, `ContractSourceInfo` (the file-commit lookup keeps a local `SourceInfo`), the drift rules `contract-moved`, `unagreed` and `source-moved`, the `agree` notice (old stored ones still read; the Bell shows a generic line) and the `apply` and `agree` Needs you kinds, the project doc's agreement and proposal writers (`agree`, `withdrawAgreement`, `markProposal`, `openProposals`, `canvasAgreements`; the `agreements` map stays so old entries move and go with their canvas), and the Rust comments' `proposal` field and `mark_proposal` (old proposals read as plain comments). `hashText` moved to core `base/hash.ts`. Stored `contract` flags in old change events are ignored.

### Tests never find Claude Code (2026-12-05)
- **Developers:** `LANKA_NO_CLAUDE=1` (`base/config.ts`, `localClaude.find` in `app.ts`) stops an engine looking for Claude Code; the parity tests' engines set it, and the browser tests' engines find a stand-in `claude` that does nothing (`stubClaude` in `e2e/server.ts`), so a computer with `claude` installed neither changes their answers nor runs it. The parity test of a big body retries the Rust front's 502.

### The engine in Rust, step 11d: older databases (native mode) (2026-12-05)
- **The Rust engine on its own** opens a journal from an older Lanka and brings it up to date as the TypeScript engine does: a backup first, `lanka.sqlite` taken as the journal, saved canvas states moved into `ydocs/`, every schema step from version 2 to 51 (the index leaving for `index.sqlite`, the access tables and contracts dropped), and the tables and columns a fresh journal has that the old one lacks. Schema and rows match the TypeScript engine's. Rows older Lanka kept (comments and votes, project settings, milestones and the canvas trash, notifications and their levels, agent chats, preferences, seen marks) move into the project and personal docs once, after a backup, as the TypeScript engine moves them; the v1 desktop folder opens. The start prunes the change log and agents' reports as the TypeScript start does.
- **Developers:** `apps/engine-rs/src/native/migrate.rs` (new), `native/moves.rs` (new), `native/db.rs` (`open_db_raw`, `upgrade`, `rows_waiting`), `projectdoc.rs` `trash_row`, `tracking/docs.rs` `import_milestone`, `ydocs.rs` `put_aside`, `server/src/test-support/ydoc-dump.ts`; `apps/engine-rs/parity/migrate.test.ts` builds journals at twelve versions with the TypeScript engine's own steps, upgrades one copy with each engine and compares schema, rows and the resulting docs; a second case opens `test-support/v1-desktop`.

### The engine in Rust, step 11b: file uploads, PDF text and picture tools (native mode) (2026-12-05)
- **The Rust engine on its own** now takes a file from an agent (`POST /api/v1/canvases/{id}/files`, MCP `add_file`: base64 as Node reads it, at most 25 MB, a file node at a free spot beside `near`), serves a comment PDF's text (`GET /api/v1/canvases/{id}/comment-files/{fileId}/text`) and answers the MCP tools `read_comment_files` (pictures as images, PDFs as text, 60,000 characters a call) and `read_ask_pictures` (an ask's or a chat's pictures), as the TypeScript engine does. A PDF's text is read by `lopdf`, not PDF.js: pages, cuts and whitespace match, but words are joined as the content stream shows them (no spaces inferred between positioned fragments), a font without a usable encoding gives no text, and there is no worker or time limit (a page's decompressed content is capped at 64 MB). A note holding a file and a comment moves to another canvas over v1 with both (parity).
- **Developers:** `agents/files.rs` (`agent_add_file`, `agent_thread_files`, `agent_ask_pictures`, `decode_base64`), `comments/pdf.rs` (`read_pdf_text`), `agents/mcp.rs` (`comment_files_tool`, `ask_pictures_tool`); `apps/engine-rs/parity/agents-files.test.ts`.

### The engine in Rust, step 11a: diagram edits over the agent API (native mode) (2026-12-05)
- **The Rust engine on its own** edits diagrams for agents as the TypeScript engine does: `PATCH /api/v1/canvases/:id/notes/:note/shapes/:shape` (and the `set_item` tool with a `shape`) writes a shape's `%% lanka` line (state, dates, owner, priority, estimate, labels, milestones, parent, blockers, files, `mark`, `canvas`), `PATCH .../arrows` (and `set_item` with an `arrow`) sets an arrow's type and highlighter, found by its ends, label and twin number, in a flowchart or a shorthand diagram (which becomes the flowchart it renders as). A canvas read lists a note's `arrowMarks` and `arrowTypes` and warns of an arrow line that finds no arrow.
- **Developers:** `native/canvas/diagram_edit.rs` (`track_edit`, `arrow_edit`, `find_arrow`, `parse_arrow_ref`, `match_arrow_lines`, `apply`, `arrow_marks`, `arrow_types`, `lost_arrow_lines`), `diagram.rs` `edges` (links keep their labels), `native/agents/diagrams.rs` (`agent_set_arrow`, `agent_shape_in`, `agent_track_shape`), `agent_set_item_in` in `write.rs`; `parity/agents-diagrams.test.ts` compares both engines. A single-line shorthand diagram no longer panics the index of a note's diagrams (`track.rs`, `changes.rs`, `items.rs`, `git/write.rs`).

### The engine in Rust, step 10a: the agent API (native mode) (2026-12-05)
- **The Rust engine on its own** now answers most of `/api/v1` and `/mcp` as the TypeScript engine does, with a token: the index and guide, projects (with their code folders), canvases (create, from a template, copy, offer as a template, trash), a canvas as agents read it, notes (add, edit with a base version, replace, append, move, tracking facts, delete, move to another canvas), groups and canvas notes, items, search, comments and read-and-comment tokens, milestones, what changed, the inbox, asks (list, wait, reply), the plugin's attention and compacting hooks, a token revoking itself, icons, and note history with its change log; a Markdown folder import, a note moved with its files, comments and rows, comments on quoted words, a picture or PDF on a comment (its bytes), the project's Git board, issues and branches for items (the text to use without a write token), `repo-projects`, the tracker import (preview, then run), the ring key, watched events (waiting, acking) and reports, chats as requests (answered with choices) and approvals asked in the person's chat. `/mcp` serves the same tools, whose list comes from the TypeScript server. Still 501 there: shape and arrow edits, uploading a file to a canvas, a PDF's text and the picture tools of MCP (`read_comment_files`, `read_ask_pictures`), and the token's spend limit.
- **Developers:** `apps/engine-rs/src/native/agents/` (`schema.rs`, `read.rs`, `write.rs`, `layout.rs`, `comments.rs`, `extra.rs`, `asks.rs`, `attention.rs`, `import.rs`, `repo.rs`, `around.rs`, `routes.rs`, `mcp.rs`, `guide.md`, `mcp-guide.md`, `mcp-tools.json`); `git/item.rs` takes an agent's write-back (`ByAgent`), `tracking/import/service.rs` `agent_import_tracker`, `comments/quote.rs` `quote_words`/`quote_now`; 10b's seam is gone: its stubs are `asks.rs` (`new_asks`, `agent_listening`, `comments_unpick`) and `attention.rs` (`set_compacting_token`, `raise_limit`), and a comment ask that wakes its agent emits `Event::Pending`; code folders are 10b's. `apps/engine-rs/parity/agents.test.ts`, `agents-mcp.test.ts`, `agents-git.test.ts`, `agents-around.test.ts`.
### The engine in Rust, step 8b: GitHub import, auto-done, Implement… (native mode) (2026-12-05)
- **The Rust engine on its own** now imports a project's GitHub issues as tracked notes (label, milestone and open or all issues, as the TypeScript engine reads them), marks items done when their linked pull request merges (the project's auto-done setting, as an edit by "Git" that the change log and History show; a note someone is editing waits, and setting it back by hand sticks), shows each item's pull requests, issues and drift in the item lists, and answers **Implement…** (the brief and prompt a Claude Code session starts from) and the Git host **Check** (certificate and answer, behind the address guard). Not yet: Forgejo, GitLab and plain Git hosts have no provider behind them, as before.
- **Developers:** `apps/engine-rs/src/native/git/` (`implement.rs`, `hostcheck.rs`, `code.rs` `git_auto_done`/`git_auto_pass`, `board.rs` `auto_wanted` and its 300 ms loop), `tracking/import/` (`Source`, `import_fetch`, `reader::host_issue_of`), `tracking/service.rs` `add_code`, `tracking/api_track.rs` `Patch.state`; crate `tokio-rustls`; `auto_done_mark` was already in the journal (no migration); `parity/tracker-import.test.ts` and `git.test.ts` extended. `implement.rs` holds `specRules` and `WHOSE_WORDS`; a test checks the agents' guides carry the same words.

### The engine in Rust, step 9c: quoted comments, comment files on hosted projects, pre-upgrade backup (native mode) (2026-12-05)
- **The Rust engine on its own** now starts comments on quoted words as the TypeScript engine does (the words are found again after edits, through marks, links, code, lists and tables; refused on a reply, an ask, nowhere, a note that is gone or words that aren't there), and git's write-back of an item reads a note's words the same way. Comment files of hosted projects travel as blobs through the host: sent with a comment, they come to the other people's engines (kept private to each person), a file missing here is fetched from the host when it is opened (with a `503` while it is on its way, for comment files and canvas files alike), and files a deleted comment left go. A note moved to another canvas takes its comments, votes, agreements, files and rows along, and a comment tells the person's windows to count their badges again. A v1 library is backed up first (an update backup, Settings → Backups lists it) and then moved into project folders, instead of being refused; a move that stopped goes on with the backup it took.
- **Developers:** `apps/engine-rs/src/native/comments/quote.rs` (core `quote.ts`: `quotable_text`, `locate_quote`), `doc.rs` `move_canvas_data`, `store.rs` `note_moved`, `comment_forget_user`, `badges_changed`, `files.rs` `move_bytes`, `forget_user`; `native/host/blobs.rs` (comment files, `fetch_missing_*`), `native/host/upgrade.rs`; `apps/engine-rs/parity/comment-quotes.test.ts`, `host-comment-files.test.ts`, extended `upgrade.test.ts`. The agents' move-note calls `Engine::note_moved`.

### The engine in Rust, step 6e: tracker import, tracking and agreement notices (native mode) (2026-12-05)
- **The Rust engine on its own** now imports a backlog from a CSV export (Jira, Linear or any CSV with its columns picked) as the TypeScript engine does: a preview, then the notes on a new canvas or an existing one with their states, owners, estimates, dates, milestones, parents and blockers, laid out with epics framed together; importing again updates what it made field by field and leaves what you changed here. It also tells you what the TypeScript engine does: items assigned to you, changed items and milestones, the morning check and the digest, and when a contract you agreed to (or one you use) changes. A note's change lines now say which contract lines changed and whether they break callers. Importing GitHub issues came with step 8b.
- **Developers:** `apps/engine-rs/src/native/tracking/` (`notices.rs`, `import/`), `native/contracts/` (`diff.rs`, `notices.rs`); `apps/engine-rs/parity/tracker-import.test.ts`, extended `tracking.test.ts` and `contracts.test.ts`; crate `fancy-regex`.

### Freeflow: new shapes land where you put them (2026-12-02)
- **Freeflow** puts a new shape where you clicked the empty space (**+ New shape**), or where you dropped an arrow dragged from a shape, instead of beside the others. A shape with no arrows no longer has to be dragged into place after it's made.
- **Developers:** web `markdown/Mermaid.tsx` (`spotAt`, `pendingNew.spot`); `e2e/flow-layout.spec.ts`.

### The engine in Rust, step 8: git (native mode) (2026-12-05)
- **The Rust engine on its own** now keeps the Git board as the TypeScript engine does: linking a project's repository (public, or with a read token, or a registered host's token), polling it with conditional requests and the host's own pacing, the board (commits, pull requests, CI, releases, branches), alerts, the hosts admins register on Hosting → Git, chips and "Mentioned in", the write token and the issues and branches an item opens (the issue's address goes into the note or the shape's `%% lanka` line), contract sources and the files an item links, and the code each item has (its pull requests and issues, and the drift signals logged once each). Only GitHub is read and written, as before; Forgejo, GitLab and plain Git hosts are kept and shown. Not yet (done in step 8b): **Implement…**, the host check, the auto-done rule, items' `code` inside the item lists, tracker import from GitHub issues.
- **Developers:** `apps/engine-rs/src/native/git/` (`gitcore.rs`, `github.rs`, `hosts.rs`, `board.rs`, `reading.rs`, `write.rs`, `item.rs`, `code.rs`, `routes.rs`); `body.rs` `Field::Pattern`; `tracking` `Patch.links`; `apps/engine-rs/parity/git.test.ts` (both engines against the fake GitHub).

### The engine in Rust, step 10b: agent chats, watching and Claude Code (native mode) (2026-12-05)
- **The Rust engine on its own** now keeps chats with your agents (opening, messages with a canvas and its focus, plans, Allow and Deny, archiving), a watching agent's watches and reports, the plugin's ring, code folders, and Claude Code on this computer (finding it, the model and effort, a listening session in a terminal, Claude Desktop), and runs your own Claude Code headless when something waits and no session listens. Connect (writing the plugin) and Implement… still answer 501.
- **Developers:** `apps/engine-rs/src/native/agents/` (`chats.rs`, `chat_routes.rs`, `watching.rs`, `watch_routes.rs`, `rings.rs`, `code_folders.rs`, `claude.rs`, `runner.rs`); `apps/engine-rs/parity/agent-chats.test.ts`, `agent-runner.test.ts` (a stub `claude` on the PATH).

### The engine in Rust, step 9a: comments (native mode) (2026-12-05)
- **The Rust engine on its own** now keeps comments as the TypeScript engine does: threads on notes and the canvas, replies, edits, deletes, resolving, asks to your agents, the people you can mention, and the pictures and PDFs on comments (pictures turned upright, stripped of location and camera, saved as WebP at most 2576 px; PDFs read for their pages). Not yet: comments on quoted words, agents picking asks up, comment files on hosted projects.
- **Developers:** `apps/engine-rs/src/native/comments/`; `apps/engine-rs/parity/comments.test.ts`; crate `lopdf`.

### The engine in Rust, step 9b: team (native mode) (2026-12-05)
- **The Rust engine on its own** now keeps the team area as the TypeScript engine does: your look (Personalize) and getting started in your own doc, with the same checks on every request, a project's Stats, importing a Markdown folder, a canvas zip or a whole project's zip (new ids, links between a project's canvases kept, canvases a zip didn't bring left as plain notes, milestones and their closed state), and exporting a canvas as a zip or one Markdown file and a project as a zip with its Markdown, comments and milestones. Not yet: the quoted words in a comment's export (quotes answer 501 there), and a thumbnail for an imported SVG. `team-export.ts`, the v1 team server's migration command, stays TypeScript.
- **Developers:** `apps/engine-rs/src/native/team/` (`prefs.rs`, `stats.rs`, `transfer.rs`, `project.rs`, `zip.rs`); `track_lines.rs` `without_canvases`; `body.rs` `check_field` is public; crate `zip`; `apps/engine-rs/parity/team.test.ts`.

### The engine in Rust, step 7f: backups (2026-12-02)
- **The Rust engine on its own** now makes backups as the TypeScript engine does: nightly at the set hour, snapshots between, and by hand from Settings → Backups, each with the database, the notes and the files (unchanged files shared with the last backup), copied to a second folder when one is set, and downloadable as .tar.gz. Either engine restores the other's backups.
- **Developers:** `apps/engine-rs/src/native/host/` (`backups.rs`, `tar.rs`); `apps/engine-rs/parity/host-backups.test.ts`; crates `flate2`, `iana-time-zone`.

### The engine in Rust, step 7e: files on hosted projects (2026-12-02)
- **The Rust engine on its own** now syncs a hosted canvas's files (pictures, PDFs and other files its notes show) through the host as the TypeScript engine does: yours go up, others' come down and are checked against their hash, and Settings shows while any are still on their way up. Comment files follow with comments.
- **Developers:** `apps/engine-rs/src/native/host/blobs.rs`; `apps/engine-rs/parity/host-blobs.test.ts`.

### The engine in Rust, step 7d: presence and lost states on hosted projects (2026-12-02)
- **The Rust engine on its own** now shows who else is on a hosted canvas and shows you to them, opens a hosted canvas whose saved state is missing from the host's, and sets aside a saved state that has nothing in common with the host's so the host's wins, as the TypeScript engine does.
- **Developers:** `apps/engine-rs/src/native/host/sync.rs`, `docs.rs` (`relay_awareness`), `canvas/service.rs` (`open_canvas` from the host's state); `apps/engine-rs/parity/host-presence.test.ts`.

### The engine in Rust, step 7c: roles on hosted projects (2026-12-02)
- **The Rust engine on its own** now keeps a viewer's hosted project read-only (edits refused, windows opened read-only, reopened when the role changes), keeps a read-only copy when the host removes you or deletes the project, moves a canvas deleted by someone else to the trash here, and names you to the other members' engines for what you write in a hosted canvas, as the TypeScript engine does.
- **Developers:** `apps/engine-rs/src/native/host/read_only.rs`, `sync.rs` (`stamp_writer`, detach); `apps/engine-rs/parity/host-roles.test.ts`.

### The engine in Rust, step 7b: hosted projects (2026-12-02)
- **The Rust engine on its own** now keeps hosted projects in step through their host as the TypeScript engine does: publishing a project to a host, its invites and members, joining a project with an invite link, and the project's docs and canvases going both ways (canvases made by others arrive in your library, edits arrive in open canvases and their files, named after whoever made them). Settings shows the sync's state.
- **Developers:** `apps/engine-rs/src/native/host/` (`sync.rs`, `hosting.rs`, `people.rs`); `apps/engine-rs/parity/host-sync.test.ts`; `tokio-tungstenite` with rustls and `rustls-platform-verifier` in the engine.

### The engine in Rust, step 7a: host accounts (2026-12-02)
- **The Rust engine on its own** now keeps your accounts on team hosts (Settings → Accounts): joining a host with a recovery, device or team link, signing in again with this computer's key, signing out, Add a device, the computers on an account, the v1 sign-in, and removing an account. Keys and sessions are sealed with the app's vault key in the same `accounts.json` the TypeScript engine keeps, so either engine opens the other's.
- **Developers:** `apps/engine-rs/src/native/host/` (`accounts.rs`, `routes.rs`); `apps/engine-rs/parity/host-accounts.test.ts`, `host-kit.ts` (a real `lanka-host`); crates `aes-gcm`, `ed25519-dalek`, `reqwest` with `rustls` (ring), `url`.

### The engine in Rust, step 6a: tracking (2026-12-02)
- **The Rust engine on its own** now keeps spec tracking as the TypeScript engine does: the index of tracked notes and shapes and what is highlighted, the item lists of a canvas, a project and every canvas with their filters and orders, parents, blockers, children and milestones, items elsewhere a canvas links to, votes on proposals, milestones with their progress and history (a rename or a delete rewrites the items' names; closing one can move its open items), the change log from saves and outside edits, a canvas's changes since you last looked and the badges. Tracker imports, the notices tracking sends and the morning check come later.
- **Developers:** `apps/engine-rs/src/native/tracking/`; `apps/engine-rs/parity/tracking.test.ts`.

### The engine in Rust, step 6c: access tokens and notifications (2026-12-02)
- **The Rust engine on its own** now keeps agents' API tokens as the TypeScript engine does: Settings lists, makes, renames and revokes them, and a token (or the app's own Claude Code) gets past the door to the agent API, with its last use noted and a Connect token's year started again. The agent API itself comes with the agents.
- **The Rust engine on its own** reads your notifications from your own doc, drops those older than 90 days, forgets a revoked token's read marks and a purged project's notify level, and is ready to tell you (your choices per project, thread and digest applied; a canvas's changes folded into one line) as the sections that notify move over.
- **Developers:** `apps/engine-rs/src/native/tokens.rs`, `notifications.rs` (`Engine::notify`, `notify_send`, `notify_wanting`, `bell_changed`); `apps/engine-rs/parity/access.test.ts`, `notifications.test.ts`.

### The engine in Rust, step 6d: media (2026-12-02)
- **The Rust engine on its own** now offers the icon packs for diagrams (the bundled ones, and team packs an older Lanka made), finds icons by plain words exactly as the TypeScript engine does, sends just the icons a diagram uses, and shows pictures from other sites through itself, with the same guard against private addresses: PNG, JPEG, GIF and WebP as they are, SVG, TIFF and AVIF turned into PNG.
- **The Rust engine on its own** makes thumbnails of AVIF pictures on canvases too.
- **Developers:** `apps/engine-rs/src/native/media/` (`icons.rs`, `icon_search.rs`, `images.rs`, `avif.rs`), `native/fetch.rs`; `apps/engine-rs/parity/media.test.ts`; crates `reqwest`, `rustls`, `resvg`, `rav1d`, `avif-parse`, `regex`, `url`.

### The engine in Rust, step 6b: contracts (2026-12-02)
- **The Rust engine on its own** now reads interface contracts as the TypeScript engine does, in Lanka's own form and in C, C++, Rust, Go and Python, keeps their index, lists a project's contracts with where agreement stands, and lets you agree, take an agreement back and ask the parties, a renamed contract keeping its agreements. Applying a proposed change still needs the TypeScript engine.
- **Developers:** `apps/engine-rs/src/native/contracts/`; `apps/engine-rs/parity/contracts.test.ts`; crate `regex`.

### The engine in Rust, step 5b: lenses (2026-12-01)
- **The Rust engine on its own** now reads flowcharts as Lanka draws them, so shapes that hold a canvas count as its holders: the breadcrumb of canvases around one, and what a lens shows of the canvas inside (its picture and how much of its tracked work is done), as the TypeScript engine does.
- **The Rust engine on its own** moves canvas folders found at the library's top into their project's folder at start, as the TypeScript engine does, so a library opens the same with either; it refuses a library from before project folders, which the TypeScript engine backs up and moves first.
- **Developers:** `apps/engine-rs/src/native/canvas/` (`diagram.rs`, `items.rs`), `projects.rs` `upgrade_library`; `apps/engine-rs/parity/lenses.test.ts`, `upgrade.test.ts`.

### The engine in Rust, step 5a: search (2026-12-01)
- **The Rust engine on its own** now keeps the search index as the TypeScript engine does (a canvas when it opens, is saved, is edited outside Lanka, comes from a template or back from the trash, and every canvas at start), answers search, rebuilds the indexes from Settings, and shows which canvas holds a canvas in the list.
- **Developers:** `apps/engine-rs/src/native/indexes.rs`; `apps/engine-rs/parity/search.test.ts`; crates `sha1`, `unicode-normalization`.

### The engine in Rust, step 4e: templates and copies (2026-12-01)
- **The Rust engine on its own** now offers the built-in templates and the team's own, makes a canvas from either, marks and unmarks a canvas as a template, and duplicates a canvas: new ids, owners and dates cleared and work back to planned on notes and on diagram shapes' `%% lanka` lines, its files copied, exactly as the TypeScript engine does.
- **Developers:** `apps/engine-rs/src/native/canvas/` (`templates.rs`, `track_lines.rs`); `apps/engine-rs/assets/templates.json`; `apps/engine-rs/parity/templates.test.ts`.

### The engine in Rust, step 4d: the layout rules, restores and loose files (2026-12-01)
- **The Rust engine on its own** now restores a deleted note at its place and a deleted file in a free spot, both settled by Lanka's layout rules exactly as the TypeScript engine settles them (joining the frame they land in, moving off what they cover), and places an older library's loose files in a "Files" frame when a canvas first opens.
- **Developers:** `apps/engine-rs/src/native/canvas/` (`layout.rs`, `restore.rs`); `apps/engine-rs/parity/restore.test.ts`.

### The engine in Rust, step 4c: files, heights, stats, broken canvases (2026-12-01)
- **The Rust engine on its own** now serves and stores a canvas's files (pictures get their thumbnail without sharp), sweeps files nothing refers to into the trash, keeps notes' measured heights and editing minutes for a canvas's stats, lets you read and fix a canvas whose `canvas.json` doesn't load, and keeps one assignee per task when a canvas opens.
- **Developers:** `apps/engine-rs/src/native/canvas/` (`files.rs`, `issues.rs`); `apps/engine-rs/parity/files.test.ts`; the native parity tests compare the security headers too.

### The engine in Rust, step 4b: outside edits, history and the trash (2026-12-01)
- **The Rust engine on its own** now merges edits made to an open canvas's files outside Lanka, keeps each note's history (who changed what, the history panel, blame, restoring a version, "last edit" in the list), keeps deleted notes for 30 days, and has the trash: restoring and purging deleted canvases and projects, and purging them after 30 days.
- **Developers:** `apps/engine-rs/src/native/canvas/` (`history.rs`, `history_routes.rs`, `trash.rs`, `watcher.rs`); `apps/engine-rs/parity/history.test.ts`; the engine's parity tests are robust under a full parallel `pnpm test`.

### The engine in Rust, step 4a: canvases (2026-12-01)
- **Canvases in the Rust engine on its own:** with `LANKA_ENGINE_NATIVE=1` it makes, lists, renames, moves and deletes canvases, opens them live for the window, saves edits to the canvas folder exactly as the TypeScript engine writes them (canvas.json and the notes' Markdown), keeps one editor per note, and keeps each project's list of canvases. Either engine opens the other's canvases.
- **Developers:** `apps/engine-rs/src/native/canvas/`; the presence guard moved into `crates/lanka-sync`; `apps/engine-rs/parity/canvases.test.ts`.

### The engine in Rust, step 3: projects and their docs (2026-12-01)
- **Projects in the Rust engine on its own:** with `LANKA_ENGINE_NATIVE=1` it lists, makes, renames, sets up and deletes projects, keeps their folders and `project.json` as the TypeScript engine does (the first start's Personal too), and serves each project's doc and your own doc live to the window, following a rename made there. Either engine opens the other's projects.
- **Developers:** `apps/engine-rs/src/native/` (`projects.rs`, `folders.rs`, `docs.rs`, `projectdoc.rs`, `ydocs.rs`, `collab.rs`); Hocuspocus's framing and awareness moved from the Rust host into `crates/lanka-sync`, which both use; `apps/engine-rs/parity/projects.test.ts`.

### The engine in Rust, step 2: on its own, base first (2026-12-01)
- **The Rust engine starts without Node:** `LANKA_ENGINE_NATIVE=1 lanka-engine` opens the data folder itself (the journal and index, the running marker, the library's guides, your name and the key) and answers health, About, the first start's name and Settings → Backups' values as the TypeScript engine does; everything else answers "not in the Rust engine yet" until its area moves over. A data folder works with either engine, back and forth, and only one engine opens it at a time.
- **About** names the engine: "Rust" when the Rust engine runs alone.
- **Developers:** `apps/engine-rs/src/native/`; `scripts/engine-assets.ts` copies the journal's schema and the library's guides into `apps/engine-rs/assets/` (its test fails when they drift); `apps/engine-rs/parity/native.test.ts`.

### Fit, every time (2026-12-01)
- **Zoom to fit:** clicking the zoom percentage fits the canvas at once, in Safari too; before, it could wait until a note next changed.

### Tables edit as tables (2026-12-01)
- **Edit a table in place:** a table in a note stays a table while you write: click into a cell and type, with bold, highlights, math and links working in it. **Tab**/**⇧Tab** go cell to cell (Tab in the last cell adds a row), **Enter** goes down, **←**/**→** at a row's ends go on to the next row and out of the table at its edges, **Alt+↑**/**↓** move a row. The pipes can't be typed or deleted away: a `|` is a word, a deletion across cells clears their words.
- **Row and column controls:** grips beside the row and above the column under the pointer, a right-click on a cell or **⇧F10**: insert a row above or below, insert a column left or right, move or delete a row or column, and align a column left, centre or right. A **+** along the right and bottom edges adds a column or a row. Every change is the table's Markdown: a table whose pipes lined up stays lined up, any other changes only where it must; each is one step of undo, and someone writing in the note with you keeps their caret.
- **Developers:** core `syntax/tables.ts` (`tableLines`, `editTable`, `formatTable`, `isAlignedTable`, `cellEdit`, `tableChanges`); web `editor/tables.ts` (tables drawn over their own lines, keys, the edit guard), `editor/TableMenu.tsx`; `e2e/table-editing.spec.ts`. `TableWidget` is gone.

### The desktop app in Rust: Tauri (2026-12-01)
- **A smaller desktop app, to try:** `apps/desktop-rs` is Lanka's desktop app built with Tauri 2: today's web UI in the system's web view (Safari's on a Mac, Edge's on Windows) instead of a Chromium of its own. The same window, frosted frame, menus, tray, start at login, invite links, Connect Claude Code (`Lanka --mcp`, `--hook`, `--ring`), updates and data folder: it opens the Electron app's data and host sign-ins as they are. On a Mac the app is 216 MB (the Electron one 322 MB) and its DMG 68 MB (135 MB). Releases keep the Electron app until the owner switches them over (`LANKA_DESKTOP=tauri`).
- **Its engine is a sidecar:** the same TypeScript engine on a Node the app bundles (a pinned nodejs.org build, checksum-checked), speaking the stdin/stdout contract the Rust engine speaks too (`LANKA_ENGINE_REPORT=stdio`), so `lanka-engine` can take its place (`LANKA_DESKTOP_SIDECAR`).
- **Claude Code's commands start nothing:** `Lanka --mcp`, `--hook` and `--ring` become the bundled Node at once: no window, web view or Dock icon. A hook answers in about 90 ms.
- **`Lanka --quit`** quits a running Lanka (the Tauri app); a downloaded update goes in on the way out.
- **Lanka Dev in Tauri too:** `LANKA_DEV_BUILD=1 node scripts/desktop-rs.ts build` makes Lanka Dev, with its own id and data folder, no keychain, no `lanka:` links and no updates, as the Electron dev build does.
- **One app at a time on your data:** opening the Electron app and the Tauri app together would run two engines on one data folder; the second engine now refuses (`Lanka is already open on this data folder…`), whichever app starts it.
- **Developers:** `node scripts/desktop-rs.ts build` (or `pnpm desktop-rs:build`), `pnpm test:desktop-rs` (the real Tauri window, through its e2e build's control port), `node scripts/desktop-rs-update-test.ts` (0.0.1 updates itself to 0.0.2 from a local feed). The engine bundle's `import.meta.main` now holds only for its own entry, so `claude-cli.mjs` run as a program no longer starts `mcp-stdio.ts`'s main too.

### The engine in Rust, step 1: the front (2026-12-01)
- **A Rust engine to try:** `lanka-engine` (`apps/engine-rs`, `cargo build -p lanka-engine`) starts as the desktop app's engine does, with the same settings and messages, and answers the edge itself: the app's key, the security headers and the web app. Everything else it hands to the TypeScript engine, which it starts behind it, so nothing changes for people yet. The engine's other areas follow it one by one.
- **For a Rust shell:** both engines report on stdio when started with `LANKA_ENGINE_REPORT=stdio` (`lanka:` lines on stdout, messages on stdin; stdin closing stops them).
- **Developers:** `E2E_ENGINE=rust` runs the browser tests on it; `apps/engine-rs/parity/parity.test.ts` checks both engines answer alike.

### Lanka lays out flowcharts itself (2026-12-01)
- **Ordered flowcharts by Lanka's own layout:** shapes still go in layers along the arrows, in the flowchart's direction (`TB`, `BT`, `LR`, `RL`), with subgraphs, arrows to subgraphs, labels on the arrows and parallel arrows, Lines or Curves. A subgraph's title moves aside for the arrows coming in, and curves bend only between layers, never through a shape. Freeflow and the switch between the two work as before. Pictures can look a little different from before.
- **One library less:** ELK (`elkjs`, EPL-2.0) is gone; the app is smaller and loads nothing extra the first time it draws a flowchart.
- **Developers:** core `diagrams/flow-layered.ts` (`layered`: cycle breaking, layers, crossing reduction, places, routing; subgraphs as blocks with ports); `orderedLayout(model, measure, opts)` is synchronous and takes no ELK; `FlowOptions.keepOrder` keeps the text's order (to compare crossings).

### Groups form where the notes are (2026-12-01)
- **Grouping never shuffles notes:** a group (from a selection, the menu or an agent's `group_notes`) draws its frame round the notes exactly where they lie; no note moves, not even one the new frame reaches over. Changing a group's notes (`edit_group`) moves none either.
- **Dropping into and out of a frame:** a note dragged into a frame joins it where you drop it and the frame grows round it; dragged out, the frame shrinks to the notes left. The frame's other notes never move, and a frame's notes are never re-packed among themselves.
- **Overlaps:** a note (or a frame moved whole) dropped on something takes the least nudge off it, and nothing else moves. A note that grows as someone types still pushes the loose notes below it down. Existing canvases keep their notes where they are; nothing in the saved data changes.

### The panel's tabs and the chat, tidied (2026-12-01)
- **Tabs with icons:** the right panel's tabs (Tasks, Comments, Changes, Agents …) carry icons beside their names, and turn to icons alone when the panel is too narrow for the names. Each keeps its name for screen readers and as a tooltip, and the Agents count stays on its icon.
- **One look for both tab rows:** the panel's tabs and the chat tabs share the same type, weight, height and accent underline; a picked tab no longer turns bold and shifts the others.
- **No plug in Agents:** Connect Claude Code… is in the Lanka menu, as before. When a message you send waits and no Claude Code picks it up within 20 seconds, the chat offers **Connect Claude Code…** right there (and a session in a terminal); if Claude answers, nothing is offered.

### Lanka Dev builds (2026-12-01)
- **A dev build of its own:** `LANKA_DEV_BUILD=1 pnpm --filter @lanka/desktop build` makes Lanka Dev in `apps/desktop/dist-dev/`: its own app id and data folder, no keychain and no `lanka:` links, so trying a fresh build never asks for the login keychain password or touches the data of the Lanka you use.

### The host is Rust now (2026-12-01)
- **`lanka-host` is the host:** a team's host is now the Rust program (`apps/host-rs`), built with `cargo build --release -p lanka-host`; its admin is `lanka-host tui` and `lanka-host <command>`. It answers the apps exactly as before and opens an existing host's data folder as it is: stop the old host, start `lanka-host` with the same settings (docs/INSTALL.md, Moving from the TypeScript host). Backups from either restore on the other.
- **The TypeScript host is deprecated:** `node apps/host/src/index.ts` still runs, says it's deprecated as it starts, and goes after the next release. Importing a v1 team server still needs Node 26 (the engine reads the old folder).
- **Developers:** the browser tests run on the Rust host (`E2E_HOST=ts` for the TypeScript one); CI installs the pinned Rust toolchain and runs `cargo fmt --check`, `clippy` and `cargo test`.

### The Rust host backs up (2026-12-01)
- **Backups in the Rust host:** the Rust host (`apps/host-rs`) makes the nightly backup, backs up from the admin (`backup run`, the TUI's Backups), lists them, and reports the last one in Health, as the TypeScript host does. A backup from either host restores on the other; with the host stopped, `lanka-host backup restore <name or folder>` puts one back. Only the v1 import still needs the TypeScript host.

### The host in Rust: the v1 import (2026-12-01)
- **The Rust host imports a v1 team server** as the TypeScript host does, backing itself up first: accounts with their v1 passwords for the one sign-in, projects, canvases, files, comments and private canvases, what stayed behind listed, and nothing written when a project id is here already. The same admin-socket `import` (the TUI's bundle), or the old folder itself (`folder`, `library`), which backs up, exports and imports in one. With it, the Rust host does everything the TypeScript host does.
- **Developers:** `apps/host-rs/src/import/`; `parity/import.test.ts` imports the same export with both hosts and compares their data.

### The host in Rust, stage 1 (2026-12-01)
- **A Rust host to try:** `apps/host-rs` is the team host rewritten in Rust, the first step of moving Lanka's backend to Rust. It speaks to the apps exactly as the TypeScript host does (the same routes, answers and live sync) and opens the same data folder in place, so a host can switch to it and back with nothing to migrate. Not yet in it: backups and the v1 import; the TypeScript host stays the default. How to run it: INSTALL.md, A team host.
- **The Rust host's admin:** `lanka-host tui` is the host's admin TUI in Rust (teams, people, recovery links, devices, projects, invite links, backups, health, the v1 import), and `lanka-host <command>` runs the same subcommands as `node apps/host/src/tui.ts`. It works either host, running or stopped; what the Rust host can't do yet says so.
- **For the host's admin:** `teams create` takes an id too (`id`), for scripts.

### Mermaid is gone: Lanka draws flowcharts and sequence diagrams itself (2026-12-01)
- **Every flowchart in Lanka's look:** all of Mermaid's flowchart text now draws without Mermaid: each direction, every shape (the bracket ones and all of `@{ shape: … }`'s names), every arrow (circle and cross ends, longer, invisible, with ids and `animate`), nested subgraphs with their own direction, statements joined by `;`, `@{ }` over several lines, and Mermaid's styling (`classDef`, `class`, `:::`, `style`, `linkStyle`); `click` gives a tooltip and a link, front matter a title. Popovers, drag-to-connect, Freeflow, states, owners, contracts and canvases inside shapes work on all of them.
- **Sequence diagrams:** `sequenceDiagram` fences draw in the same look, light and dark: participants and actors (and the database, queue and other kinds), every arrow kind, activations, notes, `loop`/`alt`/`opt`/`par`/`critical`/`break`/`rect` blocks, boxes, `create`/`destroy`, `autonumber` and a title.
- **Other Mermaid types** (class, state, ER, Gantt, pie, mindmap …) show as their text with a line saying what Lanka draws; the text stays editable. The fence is still ` ```mermaid `, so every note keeps working.
- **Smaller app:** the `mermaid` library is gone; the web app's scripts shrank from 8.7 MB to 5.2 MB (2.7 MB to 1.7 MB compressed).
- **Developers:** core `diagrams/flow-forms.ts` (every form, its size and outline), `diagrams/sequence.ts` (`parseSequence`, `layoutSequence`), `flowchartProblem`, `drawnDiagram`; web `markdown/sequenceSvg.ts`; `shell/mermaidPictures.ts` is `shell/diagramPictures.ts`.

### Nothing hidden (2026-12-01)
- **Files live on canvases:** a project's **Files** view is gone; drop a file on a canvas to add it, where everyone sees it. On the upgrade, files an older Lanka kept on no node go on their own canvas once, in a group named **Files** at a free spot (not files of notes you deleted: those stay in Recently deleted; hosted projects are left alone). An old `/p/<id>/files` address opens Tasks. The engine's project and canvas file lists (`GET /api/projects/:id/files`, `…/files/place`, `GET /api/canvases/:id/files`, `…/files/trash`) are gone; agents' `add_file` still puts the file on a canvas.
- **Deleted is in Changes:** the panel has no **Deleted** tab. The **Changes** tab's **⋯** menu → **Recently deleted** shows the canvas's deleted notes and files, with **Restore**, in place of the list; **← Changes** goes back.
- **The pencil starts a new chat:** the Agents panel's pencil (**New chat with your agent**) opens a new, empty chat tab, as the **+** beside the tabs does, instead of the chat you had open.
- **No note links left over:** the **Feature spec** template no longer writes `[[Open questions]] · [[Plan]]`, the agent guide no longer suggests "linked notes", and a bare `[words]` in a note keeps its brackets at full strength while you edit, as it shows. Welcome canvases made by older versions still hold a "Link to another note" section; delete it or the canvas.

### The Dock stays still (2026-11-30)
- **No Dock flicker while chatting with Claude:** every tool call still flashed Lanka's Dock icon for a moment, since each start of the app's executable was a regular app until it turned itself into a background helper. The Mac app is now a background helper from its first moment, and only the window's app becomes a regular one with its Dock icon.

### Teams on one host (2026-11-30)
- **One host, several teams:** a host keeps teams, and each hosted project is in one. You have one account per host and can be in several teams, each joined through its own invite. Nobody sees another team's people, projects, invites or files.
- **In the app:** the Join card says **Join <project> in <team> on <host>**; a project's settings and its health popover name its team; Settings → Accounts lists your teams on each host; publishing on a host where you're in several asks which team.
- **For the host's admin:** a **Teams** screen in the TUI (and `teams …` commands) creates, renames, lists and removes teams (removal needs the name typed) and manages each team's people, team admins, projects and invites. Team admins manage their team from the app. The v1 import goes into a team you name. Upgrading puts everything already on the host in one team, "Team", with the host's admins as its admins.

### Join with a link and a password (2026-11-30)
- **Joining a team is one card:** a project's owner makes an invite link with an **invite password**, eight letters and digits that are easy to say aloud. The link opens one card in Lanka: **Join <project> on <host>**, the password and **Join as** with your name. That's your account on the host; a later invite to the same host adds the project to it.
- **No passwords on hosts:** each computer signs in with a key of its own, kept in your system's safe storage, so there is nothing to type or forget. **Settings → Accounts → Add a device…** gives a link and password (15 minutes, once) that bring your other computer onto the same account; **Devices…** lists and revokes them.
- **For the host's admin:** people are named by name; adding someone or the first admin prints a setup link and password, a **recovery link** adds a new computer to an existing account, and the TUI lists and revokes a person's devices. Invite passwords are kept only as slow hashes; ten wrong ones lock a link, and the address they came from, for 15 minutes.
- **Upgrading a host:** accounts, projects and live sessions stay, and each app registers its key at its next start. Invite links made before stop working. Accounts with a password (made before, or imported from a v1 team server) sign in once with **Sign in with a v1 password…**, which gives the computer its key and forgets the password. Reset and setup forms, emails and passwords are gone from the host.

### A quiet Dock, a clearer frame (2026-11-30)
- **No more Dock flicker while Claude Code works:** Claude Code's Lanka connection, its hooks on every tool call and the ring monitor start the app's executable; each one used to start a full app with a graphics process, so the Dock icon grew and shrank. They now start as a background helper with no Dock icon and no graphics process. Nothing to reconnect: the fix is in the app, so existing setups get it with the update.
- **A little more frost:** the frosted frame lets a bit more of the blurred desktop through. Text on it stays readable in light and dark; Windows 10, a browser and **Reduce transparency** keep the solid frame.

### Hover anything to see who changed it (2026-11-30)
- **Canvases say who changed them last:** hover a canvas in the sidebar or in ⌘K search (its line there says it too) for its last change: who, when in full, what (an edited note, or an item's move such as Planned → In progress), how many notes, items done and changes since you looked. The canvas header shows the same as a quiet chip.
- **Notes and groups:** hover a note's title for its last edit and who made it; a group's label for the newest edit among its notes and who edited them.
- **Tasks explain themselves:** hover a task in My tasks, the project's Status table, its board or timeline, or the Tasks panel for its deadline in full, owner, state, priority, estimate, milestones, labels, where it lives and its latest changes. Due and start dates, parents and the Changed time in Status do too.
- **And more:** contracts (agreement, parties, who it waits for, what it holds), Git (a pull request's state and CI, branches, runs, protected branches; the Git row in the sidebar says which repository and whether its link and CI are fine), a project update's health against the one before, members' roles and invite links, the template and View only marks.

### Agent chats in tabs, turns as initd shows them (2026-11-30)
- **Chats are tabs:** **New chat** opens a new, empty chat in a tab of its own and leaves the old one open in its tab; before, the old chat ended. Switch with ← → or ⌘1–9 (Ctrl on Windows); closing a tab archives its chat, so nothing is lost. Your open tabs are remembered.
- **A turn at a glance:** an answer's steps fold into one line ("3 steps · 1 note · 2 min 45 s ›") that opens to each tool and what it worked on; an answered approval is one line (Allowed, Denied, Not answered) with its tool and target; a footer gives the time, duration and cost or tokens; and a card lists the notes and files the answer changed, with lines added and removed.
- **Model, effort and Plan first under the composer:** pick Opus 5.5 or Sonnet 5.5 and an effort from Low to Max for Lanka's runs (Normal and Demanding become Opus 5.5 at medium and at extra high effort). The original Plan first control was later replaced by **Suggest edits** and **Direct edit**.

### Lanka draws its own flowcharts: Ordered or Freeflow (2026-11-30)
- **Lanka's own flowcharts:** flowcharts are drawn by Lanka in its own look (its colours, fonts and shapes, light and dark), not by Mermaid. The text stays plain Mermaid, so agents, imports and old notes work as before; popovers, states, owners, votes, contracts, marks, arrow types and canvases inside shapes all work on the new picture. A flowchart with Mermaid's own styling (`classDef`, `class`, `:::`, `linkStyle`, `click`, own `style` colours, `%%{init}%%`, front matter) or a picture shape is still drawn by Mermaid.
- **Ordered** (the default) lays a flowchart out in layers along its arrows, in its direction (`LR` or `TD`). Every change lays it out again, and the shapes glide to their new places (they jump under reduced motion).
- **Freeflow:** click empty space in a flowchart, pick it under **Layout**, and drag shapes where you want them (drag from a shape's nudging arrows to connect). The places are kept with the note for everyone on the canvas, hosted projects too, and never in the diagram's text. A new shape lands near the shape it connects to. Back to **Ordered** asks first; **Undo** brings the places back.
- **Personalize → Diagram layout** now chooses the lines of Ordered flowcharts: Lines (right angles) or Curves.
- **Developers:** core `diagrams/flow-layout.ts` (`orderedLayout`, `freeLayout`, `cleanFlows`; ELK at first, Lanka's own layout since 2026-12-01); web `markdown/flowSvg.ts`, `markdown/flowPlaces.ts`. A note's Freeflow places are its `flows` field (diagram number → shape id → centre). `DiagramEdge.line` says dotted or thick.

### Two people on a hosted project (2026-11-30)
- **Everyone in the project:** the assignee, lead and owner pickers, mentions and contract parties on a hosted project list all its members (from the host), not only you. Pick Bea, and the task is in Bea's My tasks on her own computer.
- **Others' edits in What changed:** an edit someone makes on their own computer shows in your What changed, badges and History under their name, and reaches the watching agent, as an edit made on yours does. Before, it could show as yours, or not at all.
- **Agreements and asks from others:** when someone agrees to a contract on their computer, your What changed logs it and you hear once everyone has agreed. **Ask to agree** reaches the other parties' bells on their own computers.
- **Gone: pairing Claude Code from another computer.** Lanka's engine is yours alone and answers only this computer, so the pairing codes, the connect script and the plugin served from an address go. Connect Claude Code (Lanka menu) sets it up on this computer; the steps by hand now add Lanka's MCP server with a token you make.
### A frosted frame, and buttons that answer (2026-11-30)
- **Frosted frame:** the frame around the page (the sidebar, the gaps, on a Mac the title bar) is frosted glass with a soft glow of your accent, like the islands look of the JetBrains IDEs. The app's window lets the desktop show through, blurred: vibrancy on a Mac, Mica on Windows 11. Windows 10, a browser and **Reduce transparency** get the same gradient, solid. The page, the right panel, menus and dialogs stay solid. On a Mac the window buttons now sit in the frame's top strip, which moves the window.
- **Buttons that answer:** buttons that do something (create a canvas, note, project or milestone; check off or resolve; send, comment or publish; invite or join; delete; agree) give a short bubble and their icon moves with the meaning. Opening menus, dropdowns, panels, tabs and files stays instant, and **Reduce motion** turns it off.
- **Your projects' health explains itself too:** hover the health beside a project or its chip on the project page for the latest update, who wrote it and when, and the lead. Posting an update, picking a health, deleting an update and creating a label answer like the other buttons.

### Everything explains itself (2026-11-30)
- **Detail popovers:** hover a state chip, a due date, a person, a count, a badge, a milestone, a sync chip or a time ("3 hours ago") and, after a moment, a small card gives the full detail: the state with priority, dates in full with how far off, owner, blockers and children; a person's name, role and whether they're online; a milestone's dates, progress and what's late or blocked; what a sync state means for your edits. Tab to it and it shows at once; Esc or moving away closes it.
- **Quick neighbours:** once one detail shows, the ones next to it show at once as you move across, until the pointer rests elsewhere for a moment.
- **Theme in the Lanka menu:** a Theme submenu (Sync with OS, Light, Dark, Black). Moving the pointer diagonally toward a submenu over other rows keeps it open; → opens it from the keyboard, ← closes it.
- **Menus grow from your click:** menus and popovers open with a short scale and fade from where you clicked (or from their button when opened by keyboard); a fade alone under reduced motion.

### Labels, one assignee, quieter dates and project updates (2026-11-30)
- **A label picker:** **Add labels** in an item's state menu opens a picker focused on its search: every label by name, ticked when the item has it. Typing filters, **Enter** ticks or unticks, and a pick never moves a row. A search no label matches offers **Create label …**.
- **One assignee per task:** the state menu says **Assignee** and holds one person; choosing someone else replaces them. A note from before naming several people keeps the first when its canvas opens; a line at the end of the note lists the rest, and History shows the change by Lanka.
- **Due dates tucked away:** note headers, board cards and the Status, Tasks and My tasks rows show a due date only when it is three days off or less, or past, on an item that isn't done. The state menu and the task's dialog always show it.
- **Project updates with health:** a chip on each project's page posts a short update with **On track**, **At risk** or **Off track** (⌘↵ posts). The latest health shows beside the project in the sidebar and on its page, with the project's one **lead**. Both live in the project's doc, so hosted projects sync them.

### The old accounts' leftovers go (2026-11-30)
- **Cleanup:** the first start of this version drops what the app's old accounts and team roles left in its database: accounts, sessions, guests, per-canvas roles, project members, the audit log, canvases' visibility and the setup code (database version 50). Your name and id stay, so your comments, agents and notifications stay yours.
- Settings → Git now talks to `/api/git` and `/api/git/hosts…` (was `/api/admin/git…`); nothing on your computer needs an admin any more.
- **Replies and mentions from others on hosted projects** reach you: when someone answers your thread or mentions you on another computer, your Lanka tells you once it syncs.
- **Gone:** the desktop app's leftover bridge for connecting Claude Code to a team (`claude-team.mjs`); Connect Claude Code works on your own Lanka, and a token made by hand shows its steps.

### Start blank or from a template, no welcome canvas (2026-11-30)
- **No welcome canvas:** a first start no longer makes a **Welcome to Lanka** canvas with first tasks in My tasks. After your name, Lanka opens **New canvas**: start blank or from a template. It opens by itself whenever you have no canvases, and the empty page has a **New canvas** button. Welcome canvases made before stay as ordinary canvases; delete them when you like.
- **A smaller New canvas:** one short list (Blank and the built-in and team templates, each with an icon and a line on what it's for) instead of picture cards. Blank is focused: ↑ ↓ move, Enter starts, Tab goes on to an optional title, Esc closes. **Import…** sits at its foot.
- `POST /api/me/welcome` is gone, and an agent's `mine` filter no longer leaves anything out.
- **Simpler launch screens:** the first start and **Join a project** are one small card in the middle of the window: the Lanka mark, a heading, one line and only the fields needed, in light and dark. Joining from an invite link with no account on its host asks for your email and password in the same card; **Join** signs in and joins in one step. The faint notes behind the first start are gone.
### The docs match the rebuilt Lanka (2026-11-30)
- **Install, admin, architecture:** INSTALL covers the desktop app, a team host from source and development; ADMIN covers the host's TUI and subcommands, the v1 import and each computer's backups. The guide, manual, code map, README and the Claude Code, security and hardening notes drop what Lanka no longer has.
- **A check for the docs:** `scripts/docs.test.ts`, in `pnpm test`, fails when a doc names a repo path that doesn't exist.
- `scripts/screenshots.ts` is gone: it built its made-up team through routes the engine no longer has.

### Your data from before comes along (2026-11-30)
- **One backup, then the move:** the first start of this version on an older Lanka's data folder backs everything up once (Settings → Backups lists it as an update backup), then moves your projects, canvases, notes, comments and their pictures, milestones, votes, agreements, the trash, agent chats, notifications and your settings into the new layout. Before, each step took a backup of its own.
- **A stopped move goes on:** if Lanka stops partway (a crash, a full disk), the next start goes on from where it stopped, with the same backup.
- **Leftovers go:** once the move is done, what only the old app used is removed: its update releases, Caddy's folder and log, `desktop.json` and `desktop-solo.json` (which held the old app's sign-in password). Your old database is in the backup.

### Move a team server to a host (2026-11-30)
- **Import a v1 team server:** the host's admin runs `node apps/host/src/tui.ts import <old data folder>` (or **Import a team server** in the host's TUI). The host backs up first, then brings over accounts with their passwords, projects with their members (owners stay owners, members edit, guests view), canvases with notes and files, comments with their pictures, milestones, votes and agreements. The old folder isn't changed. Private canvases go to a project of their creator and the people invited to them, so nobody sees more than before; what didn't move (an invite to one canvas of a project, canvases in the trash) is listed. docs/ADMIN.md has the steps.
- **Signing in brings your projects:** when you sign in to a host in Settings → Accounts, every project you're a member of there comes to your computer.
### Lanka is yours alone on your computer (2026-11-30)
- **No sign-in in the app:** the desktop app is one person's Lanka. The first start asks your name; there are no accounts, passwords, sessions, setup code or setup wizard on your computer. Teams work together on hosted projects, where the host decides who's in (Settings → Accounts, issue #25).
- **Gone with it:** sharing single canvases and private canvases (everything in your library is yours; a hosted project is shared as a whole), project members and "only admins make projects", People, break-glass access, the audit log, admin alerts and the webhook, and the Hosting pages for sign-in, site, privacy and retention, storage, stats, health and diagnostics. **Settings** keeps Accounts, Backups (with Rebuild indexes and the backup hours), Claude Code and Git.
- **Your data stays:** the first start takes the name and id of the account the app already had, so your comments, agents and notifications stay yours. Older databases open as before; the tables of the old accounts stay unused until a later cleanup.
- `admin-cli.ts` keeps `key` and `restore`; `list`, `make-admin`, `reset-link` and `setup-code` are gone. `LANKA_DESKTOP`, `LANKA_SITE_NAME`, `LANKA_ALLOW_NEW_DB` and `LANKA_TLS` are no longer read.
### Publish a project, invite people, join by a link (2026-11-30)
- **Publish to a host:** a project's settings in the desktop app offer **Publish to <host>…** for a project on this computer only. Its canvases, comments and files go to the team host you're signed in to, and you become its owner there; what you wrote, voted and agreed stays yours under your host account.
- **Invite** is now only on hosted projects: the canvas header's **Invite** and the project's settings show its members on the host and make invite links (can edit or can view, revocable). Projects on your computer alone have no Invite.
- **Join by a link:** an invite link opens the host's page, whose **Open in Lanka** opens the app on **Join a project**: sign in to the host there if you haven't yet, then **Join**, and the project comes to your computer.
- **Gone:** the app's workspaces (a window per team, the rail on the left), **Connect to a team…** and its window, pinned team certificates and `connections.json`. Hosted projects show in your own window.
### You are your host account in hosted projects (2026-11-30)
- What you write in a hosted project after publishing or joining (notes' presence, comments, resolves, votes, agreements, milestones, assignments, the trash) now carries your account on its host, as publishing already did for what came before. Others see your name on it, and their apps know it's you. One app signed in to several hosts is a different account on each; projects on your computer alone keep your own id.
- Duplicating a canvas of a joined project works (and is now tested).
### Roles and leaving on hosted projects (2026-11-30)
- **Viewers read, never edit:** when an owner makes you a viewer of a hosted project, your app follows at once: you see every change, the canvas header says "View only", and edits are refused, offline too. Made an editor again, you can edit again.
- **Removed, you keep a read-only copy:** when you're removed from a hosted project, or it's deleted on the host, your app stops syncing it and keeps what you had as a local, read-only copy ("Read-only copy · removed from <host>"). Delete it (its canvases, then the project) when you no longer need it.

### Notifications and your settings live in your own doc (2026-11-30)
- The bell, marking notifications read, what you want to hear about per project and thread, the daily digest switch, "last looked" marks and your look are read and written in your own doc on your computer: no waiting, and every open window follows at once. Lanka's live updates now ride on the same connection as your canvases; the separate event stream and the online list behind it are gone.

### Comments, votes, agreements and milestones never wait (2026-11-30)
- Commenting, replying, resolving, voting, agreeing to a contract and making, renaming, reordering or deleting a milestone now happen at once: they're written into the project's doc on your computer. Others still get their notifications, and agents still hear your asks.

### Renames, the trash and project settings never wait (2026-11-30)
- Renaming a canvas, moving it to the trash, restoring it, deleting it for good, and renaming a project or changing its settings now happen at once in the app: they're written into the project's doc on your computer and Lanka's files follow. Nothing to do; nothing changes in how they look.

### Indexes in their own file (2026-11-30)
- Search, Tasks, contracts and lenses now read from `index.sqlite`, which Lanka builds from your canvases; history, the change log, deleted notes and the rest stay in `journal.sqlite` (the database, renamed from `lanka.sqlite` at the first start, after a backup). **Settings → Health → Rebuild indexes** builds the index again, as does deleting `index.sqlite` and restarting; nothing people see changes, the times items changed included. Backups hold the journal only. `LANKA_DB` now names the journal (default `data/journal.sqlite`).

### Projects on a team host sync (2026-11-30)
- **Hosted projects sync** between everyone's desktop apps through the team host they're signed in to: canvases, notes, the canvas list and the trash, milestones, comments, votes and agreements, with each other's cursors. Local projects never leave your computer. Publishing and joining from the app come next.
- **Pictures and files sync too:** files on shared canvases and pictures and PDFs on comments reach everyone's app through the host, also when added offline (they go up once you're back). A file still on its way shows "Fetching from the host…" until it arrives; deleting a file's note or comment removes it elsewhere too, and restoring brings it back.
- **Offline:** keep working when the host can't be reached; the canvas's header says "<host> offline · changes sync later", and everything merges both ways when it's back. A session the host ended shows as signed out until you sign in again.
- **Safe merging:** a shared canvas is never rebuilt from files alone; a copy that doesn't share history with the host's is kept aside and the host's wins.

### Your own doc (2026-11-30)
- Agent chats with their messages and approvals, notifications and their read marks, notify levels, followed threads, "last looked" marks, the look, getting started and other per-person choices now live in each person's own doc on their machine, not in the database. Notifications are worked out by Lanka as changes happen and written there. Existing ones move over once, after a backup, at the first start; nothing changes in the app.

### Sign in to a team host from the app (2026-11-29)
- **Settings → Accounts** in the desktop app (the Lanka menu's **Hosting…** is now **Settings…** there): add a team host with its address, your email and password; sign out and in again. The app checks the host first and says when the password is wrong or the host can't be reached. You stay signed in across restarts, with the session sealed by a key in your system's safe storage; an ended session shows as signed out with a way back in. Nothing syncs yet.

### The app updates itself (2026-11-29)
- **Restart to update:** the desktop app looks for a newer release soon after it starts and once a day, downloads it in the background, and offers **Restart to update** in the Lanka menu, About, the Help menu and the tray. Nothing nags; nothing is found while Lanka's repository is private, and About points at the download page.
- **Mac:** the release workflow signs and notarizes the app with the owner's Developer ID once its secrets are set; only a signed app can install updates, and an unsigned one offers the download. **Windows:** unsigned for now; downloads are checked by their sha512.
- **Gone:** the engine's own updates (Hosting → Updates, the GitHub token setting, release signing keys and `release.ts --keygen`, `--manifest`, `--sign-desktop`).

### The host's admin (2026-11-29)
- **For the coming team host** (`apps/host`): `node apps/host/src/tui.ts` opens an admin TUI on the host's machine: the first admin on a new host, people (add with a setup link, reset link, make admin, suspend, remove), projects and members (roles, owner, delete, restore, purge), invite links, backups (back up now, restore with the host stopped) and health. Every action is also a subcommand for scripts (`node apps/host/src/tui.ts help`). It reaches the running host through an admin socket only this machine's user can open, or works on the data folder while the host is stopped. Setup and reset links open a small password page on the host.

### Claude Code's hooks and ring are the app's own commands (2026-11-29)
- **`Lanka --hook` and `Lanka --ring`:** the plugin's hooks (Needs you, approvals in your chat, terminal questions sent back to Lanka, the "lanka" keyword) and the ring that wakes a listening session now run as the desktop app itself instead of shell scripts with `curl`. A hook starts in about a fifth of a second. Each start of the app rewrites an installed plugin, so nothing needs connecting again.
- **Windows no longer needs Git for Windows to connect Claude Code.** A session that listens still does, for Claude Code's own Monitor tool; the background runs don't.

### Milestones, project settings and the trash live in the project doc (2026-11-29)
- **Milestones**, a project's **name and settings** (estimate unit, items done on merge, agents' watching) and **who put a canvas in the trash, and when** move from the database into each project's doc, so they can sync with the project later. Nothing changes in how they look or work, for people or agents; milestone history and daily progress stay on this machine.
- **Your data moves at the first start:** Lanka backs up first, then moves them once; a stopped move goes on at the next start without doubling or overwriting anything. Old sprints come over as milestones. The old table and columns stay, unused, for a later cleanup.
- Exports list the milestones a person made or closed and the canvases they trashed; "Former member" replaces their name there too, and in milestone history. A project deleted for good from the trash now takes its milestones' history along.

### Comments, votes and agreements live in the project doc (2026-11-29)
- **Comments** (with their pictures and PDFs, asks, quotes and proposals), **votes** and **contract agreements** move from the database into each project's doc, so they can sync with the project later. Nothing changes in how they look or work, for people or agents.
- **Your data moves at the first start:** Lanka backs up first (`backups/update-…`), then moves every comment, vote and agreement into its project's doc, once; a stopped move goes on at the next start without doubling anything. The old tables stay, unused, for a later cleanup.
- Exports, "Former member" and purging a canvas cover what is in the docs.

### Browser tests on engines and a host (2026-11-29)
- **For developers:** the browser tests start a host and an engine each for Ann and Bea; single-person specs run on the person's own engine, two-person specs on a shared server until engines sync. Specs make their own agents, projects and fake GitHub repositories and wait on signals instead of times, so `--workers=3` runs clean. A test of the agent runner waits for the run to wrap up (`AgentRunner.settled`) instead of 300 ms.

### Live docs are kept in files (2026-11-27)
- **Saved Yjs states** move from the database to a `ydocs/` folder in the data folder, one file per doc; existing ones move over at the first start (migration 48 drops `canvas_state`). Backups with files include it.
- **The engine serves project docs and the personal doc** besides canvases: `project:<id>` follows the project's folder (its name and canvases), and `me` lives only on the desktop app's own engine. Edits to both survive a restart.

### Claude Code starts Lanka itself (2026-11-27)
- **`Lanka --mcp`:** in the desktop app, Claude Code reaches Lanka through the app itself, as a local MCP server, instead of an address and a token. If Lanka is closed, open it and retry the tool call. Connect Claude Code again once to switch; each start of the app keeps the plugin pointing at wherever the app now is.

### The host's API and backups (2026-11-27)
- **For the coming team host** (`apps/host`, not yet used by the app): an HTTP API to create, rename and delete hosted projects, add members by email, change roles and remove people (or leave), make and revoke invite links with a role, an expiry and a number of uses, and join through them (`/join/<token>` opens Lanka). Canvas and comment files are stored once by their SHA-256 and reachable only from their own project. `GET /health` answers monitors.
- **Backups:** the host backs up its database and files each night at 3 (`LANKA_HOST_BACKUP_HOUR`, `LANKA_HOST_BACKUP_KEEP`, `LANKA_HOST_BACKUPS`), checks each one, and a restore checks the backup before touching anything. Two hosts can no longer start on the same data folder.

### Projects are folders in the library (2026-11-27)
- **On disk:** the library holds a folder per project, with a `project.json` (its id and name) and its canvas folders inside. Which project a canvas is in is where its folder sits: moving a canvas to another project in Lanka moves its folder, and moving a canvas folder into another project's folder by hand moves the canvas (open pages reconnect under that project's access). Renaming a project renames its folder.
- **Your library moves at the first start:** Lanka backs up first (`backups/update-…`), then puts each canvas folder into its project's folder. A canvas in a deleted project keeps it, so nobody new can open it. A stopped move goes on at the next start.
- **Outside edits** inside project folders merge as before. A project folder copied in from another library becomes a project of its own, with nobody in it until an admin adds people.
- **Import a project** also takes a project folder zipped from a library. The example canvases (`scripts/example-project.ts`) go into a project folder "Lanka". Backups cover canvas files inside project folders.
- The library's `README.md` and `AGENTS.md` describe the new layout.

### The desktop app runs Lanka in its own process (2026-11-27)
- **No more bundled Node or Caddy:** the app runs Lanka's engine in an Electron utility process, on Electron's own Node, bundled into one file. Fewer files to install and scan, one runtime, and Lanka ends with the app; a crash starts it again.
- **Only the window gets in:** the engine listens on `127.0.0.1` and answers only requests that hold the key the app makes at each start, the live socket too. Claude Code keeps its own token.
- **Claude Code on this computer** now reaches Lanka at the engine's own `http://127.0.0.1` address (Connect again if it stops answering); the app's HTTPS address and its certificate are gone.
- **Updates come as a download** for now: the Help menu and the tray offer a newer app; install it over the old one, and your data stays. Hosting → Updates says what's new.

### Leftovers cleared from the database (2026-11-27)
- **Data:** migration 47 drops what the cuts above left unused: Favorites, links between notes, the team and personal chats (their tables, old notices and the `chat-files/` and `project-files/` folders, which the first start after it deletes), two-step codes (`twoFactor`, `user.twoFactorEnabled`), company sign-in's account rows, email (`notification.emailed_at`, the email choices) and an old runtime row. Former guests keep their mark. Backups no longer copy the chats' folders, and Download my data no longer has project chat, encrypted messages or email sections.

### A note is written as it is shown (2026-11-27)
- **One view for reading and writing:** click into a note's words and write right there; there's no raw view any more. Headings, bold, italic, code, links, lists, task boxes, quotes, callouts, tables, pictures, highlights, computed values and `@` rows, flowcharts and contract cards stay formatted while you write, and the Markdown's marks show only on the words or line under the caret. The note's text is still the same Markdown, and copying copies it.
- **Tables, flowcharts and contract cards:** click a table's cell, or a flowchart's or card's corner button, to change its Markdown there; it draws again once the caret leaves.
- **Clicks:** a click edits where it lands and a drag moves the note; a task box ticks with a click; a link opens with a click on a note you aren't editing, with ⌘-click while you are. **Enter** on a selected note still edits it, and **Esc** or **Done** stops.
- **Comments:** words comments quote stay marked while you write, and **Comment** is on the right-click menu while you write too.
- Viewers, and everyone while someone else edits a note, see it exactly as it is written, without a caret.

### A calmer frame, like Linear (2026-11-27)
- **The sidebar** replaces the header, the icon stripes and the Projects window: the Lanka menu at the top holds your account too (Personalize, Help, About, Connect Claude Code, API tokens, Hosting and People for admins, password, sign-out), the bell opens your notifications in a popover, then **Search** (⌘K), **My tasks**, **Agents**, your projects with their Status, Files and Git pages and canvases, and **Deleted** at the very bottom for deleted projects and canvases (the old Trash).
- **⌘K** goes anywhere and does anything: a canvas, a project's page, a note by its words, or an action (new canvas, Personalize, Help, Deleted…).
- **One panel on the right** for the selected note, or for the canvas when nothing is selected: the canvas's **Tasks**, **Changes**, **Comments** and **Deleted** notes; a note's **Details** (state, owner, dates, labels, milestone, edited in place), **Comments** and **History**; and **Agents** on every page. Click a task and the panel shows its details; ← (or Esc on the canvas) goes back. **⌘.** opens and closes it, and it keeps its width.
- **My tasks** is a page of its own (`/tasks`).
- **The page's header** holds where you are (the project, the canvas and the canvases around it), the canvas's chips (Offline, View only, "5 changes since…"), the people on it, Export and Invite. The zoom, Grid and the angle unit are a slim column at the canvas's bottom left; Tidy shows at its top right.
- **Gone:** the status bar, the four window slots, moving and dragging windows, the ⌥ digit keys (⌥ types characters on Finnish keyboards), the bottom area, Personalize's **Reset window layout**, and the Git window and its status-bar item (the Git page stays; the project's Git row turns red when CI fails). A browser's old window layout keeps its widths and its open canvas window as the panel's tab.
- The tour follows the new frame: 9 stops (10 for admins).

### The canvas keeps itself tidy (2026-11-27)
- **No overlaps, ever:** a note you drag, nudge with the arrow keys, widen, add, paste, drop or import keeps its place, and the notes in its way move down their column, live while you drag (they glide, except with reduced motion), landing as one undo step. Frames move as a whole; locked notes stay and the mover goes below them. A note that grows as someone types, a picture that loads, someone else's edit or an undo makes room the same way. A canvas that opens with overlaps sets them apart once, with a notice, as one undo step. **Tidy** (the status bar's "notes overlap" and the selection bar's button) is gone, and so are the agents' `tidy_layout` and `POST /canvases/{id}/tidy`: there is nothing left to tidy.
- **No stray notes:** a moved or new note lands at most 560 px (core `MAX_GAP`, about two note widths) from its nearest note or frame; a drag stops there with a dashed edge. Agents' placements (`freeSpot`) keep to it too. A canvas's first note is free, and notes already far off stay until they're moved.
- **Frames latch:** a note dragged into a frame lights it up and joins it, the frame growing to fit; dragged out, it leaves and the frame shrinks; a frame left empty goes. Selections join and leave together. Agents' `move_node` and `add_note` latch the same way.

### Sign-in is email and password (2026-11-27)
- **Two-step codes are gone:** no authenticator codes or backup codes, no **Two-step sign-in…** in the account menu, no **Turn two-step off** on People, no `admin-cli.ts two-step-off`. An account that had them signs in with its password.
- **Company sign-in is gone:** no OpenID Connect button, Hosting → Sign-in page, company groups or "company sign-in only". Accounts it made stay; People shows them as **No password yet** until an admin gives them a reset link. `LANKA_OIDC_*` no longer does anything.
- **Guests are gone.** An account still marked as a guest isn't turned into a member by itself: its sign-in is refused with "Ask an admin to make you a member", and its sessions and API tokens stop. People lists it as **Former guest**, with **Make a member** and **Remove…** (`admin-cli.ts list` marks it; `make-admin` clears it). The CSV import and Add person take `user` or `admin`.
- **Lanka sends no email:** the mail relay (Hosting → Email, `LANKA_SMTP_*`), Forgot password by email, emailed setup and reset links, the digest and away emails, **Email me**, alerts by email and unsubscribe links are gone. Admins pass setup and reset links on themselves (Hosting → People, or `admin-cli.ts reset-link`); **Forgot password?** says to ask one. Nobody can ask Better Auth for their own reset link any more.
- **Data:** nothing is migrated. The `twoFactor` table, `user.twoFactorEnabled`, company sign-in's account rows, `notification.emailed_at` and the email choices in `user_pref` stay unused until a later cleanup; the company sign-in and mail relay settings drop out the next time an admin saves Hosting settings. Old `/hosting/signin` and `/hosting/email` addresses open People.

### Groundwork for local-first projects (2026-11-27)
- **Developers:** core has the layout of the Yjs docs the rebuild moves to (`packages/core/src/data/`): a project doc per project (canvas list and trash, milestones, comments, votes, contract agreements, project updates, notices) and a personal `me` doc that never leaves the machine (agent chats and approvals, notifications and read marks, notify levels, seen marks, preferences, watches and reports), with typed readers and writers. Nothing uses them yet; nothing changes for people using Lanka. The root `.gitignore` now ignores only the top-level `data/` folder.
- **Developers:** `apps/host`, the sync server for hosted projects, has its first step (issue #25, H1): its own database, email-and-password sign-in with bearer sessions, and Hocuspocus at `/sync` for `project:`, `canvas:` and `access:` docs, checked per doc against the project's members (viewers read only; removing someone or changing their role closes their connections at once), stored in the host's SQLite. Start it with `node apps/host/src/index.ts` (`LANKA_HOST_*` settings; 127.0.0.1 by default). It has no HTTP API, admin tools or backups yet, and nothing connects to it yet. The wrong-password lockout and same-origin checks moved to core, shared by both.

### The pen and trackpad taps are gone (2026-11-26)
- **The pen** is gone: freehand ink, its highlighter stroke, eraser, widths, pressure and smoothing, live strokes and viewers' marks. Lanka is being cut down to what's used. Old `canvas.json` files with ink still open; the ink is dropped the next time the canvas is saved. Highlighted words (`==words==`) and highlighted shapes and arrows (`mark <colour>`) stay.
- **Trackpad taps** in the Mac app are gone, and with them Personalize's choice. Building the desktop app no longer needs Xcode Command Line Tools.

### Desktop windows only (2026-11-26)
- **No more phone and tablet layouts:** Lanka is laid out for a desktop window with a mouse or trackpad. The phone's tab bar, full-screen windows and shorter tour, the tablet's windows over the page, the bigger touch targets and the Comment and Highlight buttons beside a selection on touch screens are gone, with Personalize's two **Canvases open as Compact on phones/tablets** choices. A canvas opens as the board unless you chose Compact for it; a narrow window keeps the same frame, and the canvas's bars still fold into ⋯.

### Canvas cuts (2026-11-26)
- **Compact view is gone:** canvases open as the board everywhere, and Personalize no longer has the Compact defaults for phones and tablets.
- **Favorites are gone:** no ☆ beside the canvas title or on Projects rows, and no Pinned section at the top of Projects.
- **Links live in notes:** the toolbar's **Link** button and link cards are gone. A web address dropped or pasted on the canvas becomes a note holding that link, and link cards already on a canvas open as such notes (their files are rewritten once). Agents' `add_link` and `POST /canvases/{id}/links` are gone too, and so are the Links filter on a project's Files page and the link counts in Stats.
- **Files come in by dragging or pasting:** the toolbar's **File** button is gone; uploads and file cards stay.
- **Flowchart arrows stand still:** the animated flow lines and the status bar's **Flow** switch are gone, and so is **States**: tracked notes and shapes always show their state's tint. The tour has one stop fewer.

### Variables stay in their note; links between notes removed (2026-11-26)
- **Variables belong to their note:** `@name = …` rows and `!( )` math work inside one note and its pages, as before, but no longer pass to notes below or to the right. The **Variables** tool window is gone, and agents' `read_canvas` no longer lists `variables`.
- **Links between notes are gone:** `[[Title]]` links, their suggestions and the `/` menu's **Link to a note**, **Linked from**, broken-link counts, renames rewriting links (and their `relink` versions), note addresses shown by their title, and **Copy link to this note**. Existing `[[Title]]` text shows as written; agents' notes no longer carry `links` or `linkedFrom`. Importing a Markdown folder keeps links between its files as written.

### Team and personal chats removed (2026-11-26)
- **Messages** (direct messages and groups, end-to-end encrypted) and each project's **Chat** page are gone, with reactions, typing indicators, channel attachments and their notifications. Talk about the work on its note: comments keep threads, mentions, pictures and PDFs. Chats with your agent stay in the Agents window.
- A project's page opens on **Status**; an old `/p/<id>/chat` address leads there. Files lists canvas files only. A watching agent's report posts as a comment on its note.
- Agents lose `read_project_chat`, `read_chat_thread`, `post_project_chat`, `edit_chat_message` and `resolve_chat_thread`, and the `/api/v1/projects/{id}/chat` routes. Old notices about messages and chat mentions no longer show.
- **Data:** the chats' tables and the `chat-files/` and `project-files/` folders stay on an older install, unused, until a later cleanup; backups still copy them and a person's data export still lists what they wrote there. Project exports no longer hold a `chat/` folder. A browser with Messages open finds that window closed.

### No more Docker (2026-11-26)
- **Lanka runs as the desktop app, or from source with Node.** The Docker install is gone: `compose.yaml`, `deploy/` (Dockerfile, Caddyfile, Start and Stop Lanka), `install.sh`, the `docker:*` scripts, `scripts/restore-drill.ts` and `scripts/caddy-ca.sh`, and the image on `ghcr.io`. A team's server runs with `pnpm start` behind its own HTTPS proxy; [INSTALL.md](INSTALL.md#run-from-source) has a Caddyfile.
- **Hosting → Docker** and the **Docker** tool window (This machine in the app) are gone, with their memory, CPU, start and Caddy checks; Health no longer reports memory nearly full or unclean stops.
- **Updates come from releases only:** the app installs a release's Lanka for its computer. Server installs no longer build a version from source in the app, and the **Update from** choice (latest commit on main) is gone; a saved choice is ignored. Running from source, Hosting → Updates says what's new: update with `git pull`.
- The server no longer moves a `data/lanka.sqlite` into a Docker volume, and the Docker-host paths (`LANKA_DATA_HOST`, `LANKA_BACKUPS_HOST`, `LANKA_BACKUP_COPY_HOST`, `LANKA_IN_DOCKER`) and `LANKA_UPDATE_CHANNEL` are no longer read. Set `LANKA_BACKUP_COPY` to the mounted folder itself.

### MIT licence (2026-11-26)
- Lanka moves from Apache-2.0 to the MIT licence: `LICENSE` is the MIT text, About Lanka, the README, the installer's terms and every `package.json` say so, and the `NOTICE` file is gone (MIT needs none; the README's Licence section points to the third-party notices). Dependencies under Apache-2.0 stay allowed. Versions already released stay under the licence they shipped with.

### Import a whole project (2026-11-23)
- **New project → Import a project…** brings back a zip made by **Export → Whole project as zip**, from this Lanka or another, as a new project you own: its canvases (open to the project, links between them kept) and its milestones. The chat, comments and history stay in the zip.
- A project's zip given to the canvas import now says to use **Import a project** instead of making one canvas of its Markdown.

### Typing as a window opens (2026-11-23)
- Words typed the moment a side window opens, as in a comment straight after **Comment**, now go in in order: the caret no longer stays at the start while the window slides in, and `@` names its list of people again.

### Wider new notes (2026-11-22)
- A new note starts twice as wide as before, with room to write. Notes already on a canvas keep their width; one added in Compact still matches the notes around it.

### Pen width and pressure (2026-11-22)
- **Pen width:** **Thin**, **Medium** or **Thick** on the pen's bar; each browser remembers, and a line keeps the width it was drawn with.
- **Pressure:** with a stylus, or a Force Touch trackpad in Safari or the Mac app, a line draws wider where you press harder. In the Mac app the trackpad taps back as a press steps firmer or lighter (with **Trackpad taps** on in Personalize).

### Compact says where pen marks are (2026-11-22)
- **Pen marks** show on the canvas only: Compact now says at the top how many a canvas has, with **See them on the canvas**, and counts them on each note's line.

### Writing Markdown without knowing it (2026-11-22)
- **A `/` menu in the editor:** type `/` at the start of a line or after a space for headings, lists, tasks, a quote, a callout, code, a table, a flowchart, math, a variable, a divider, links or a picture. Type to filter, Enter to pick; each row shows the Markdown it writes.
- **Writing keys:** ⌘B, ⌘I, ⌘E and ⌘⇧X for bold, italic, code and strikethrough; ⌘K links the selected words; ⌘⌥1–3 for headings; ⌘⇧8, ⌘⇧7 and ⌘⇧9 for bulleted, numbered and task lists. Each toggles, and the selection stays on the words.
- **Lists:** Enter on an empty item ends the list; Tab and ⇧Tab nest and un-nest items, and the numbers follow; ⌘Enter or a click on `[ ]` ticks a task.
- **Around a selection:** typing `*`, `` ` ``, `~`, `[` and the like wraps the selected words, and a web address pasted over them links them, even across bold or italic.
- **A quiet format bar** over words selected with the mouse, with its keys in each tooltip; ⌥F10 reaches it from the keyboard. Help lists it all under **Writing in a note**, and the right-click menu's **Turn into** has **Task list**.
- **Where to find it:** while you edit, a faint hint at the right of your line says **Use / for blocks and right-click selected text** with a right-click symbol, where it fits, and steps aside when your words reach it. Touch screens, with no right-click, get the first half. Help's **Writing in a note** lists **Right-click**.
- The suggestion lists in the editor use the interface font, as meant.

### Smoother pen lines (2026-11-22)
- **Lines settle smooth:** with **Smooth** on the pen's bar (on by default; each browser remembers), a line loses the hand's wobble when you lift the pen; its ends stay where you drew them, and a circle or box drawn back to its start closes into one smooth loop. The same at any zoom, for the highlighter too. Turn it off to keep lines as drawn.

### Less hides (2026-11-22)
From a review of where Lanka hides information:
- **Contract cards show every row:** inputs, types, returns and errors, without "Show all". A long card can still fold to names.
- **Blocked by what:** the chip reads **Blocked by Login API (+1)**; every name is in its tooltip.
- **Code drift in words:** a note's header says **Merged, not done** or **Code may differ** beside its pull request, not only in a tooltip.
- **Compact lines carry the board's warnings:** code drift, a contract waiting for your agreement, a repo file changed after done, who is editing, and **N late inside** for late flowchart shapes. Section headings count shapes too.
- **Phones:** the status bar shows what changed, what's late, "Showing: …" and a CI or link problem. **More** shows its windows' counts added up instead of a dot.
- **Tasks window:** a filter this canvas can't use (no contracts, nothing marked, another project's milestone) falls back to All, and filters that leave nothing say which, with **Show all**.
- **Names:** avatars carry the person's name as their tooltip and label; a note's title, sidebar rows, breadcrumbs and labels show their full text when cut short.
- **Status:** the phone table keeps the Plan and Code columns; the board's Done column has **Show N more done earlier**.
- **Comments** shows how many threads are open and resolved. **Project chat** shows a message's actions and time on keyboard focus.

### Pages show stacked, Status, Invite (2026-11-22)
- **Nothing hides behind a pager:** a note's pages all show, one under the other, with a thin **Page 2** line where each starts. Double-click a page to edit it. The pager, **Add a page**, **Delete this page** and ← → for pages in Focus are gone. The `<!-- page -->` lines stay in the files, so nothing changes on disk.
- **Pen marks** drawn on a later page before move down to where that page now starts; new marks belong to the whole note. Quoted words are highlighted on every page.
- **Imports keep long files whole**, with their `##` sections, instead of cutting them into pages.
- **Compact** reads the whole note for its excerpts and thumbnails.
- **The project page is Status:** progress, milestones, the board and the timeline. The canvas's window (⌥0) stays **Tasks**, and says it lists this canvas, with a link to the project's Status.
- **A task's dialog on Status:** a click on an item (table, board or timeline) opens it in a dialog over the page, like an issue in a tracker: its state to change, every fact, the whole note and its comment threads, with **Open on the canvas** a button away.
- **Invite** replaces Share, and the header's buttons (Export, Invite, Import issues, Export project) are plain buttons like the windows' own.

### Tasks, proposals and calmer editing (2026-11-22)
- **Features is now Tasks:** the window (⌥0) and everything that names it (the project page became **Status** the same day). Addresses stay the same.
- **Not planned is now Proposal:** the state's name in its menu, chips, groups and What changed. The stored value is unchanged, so canvases and agents keep working.
- **Done:** a note being edited has a **Done** button in its header that goes back to the formatted note, as Esc does.
- **Smoother switch:** going from the formatted note to its Markdown and back eases the note's height and fades the page in, instead of jumping (a fade alone with reduced motion).
- **Compact:** an open note is a bare entry: its header (title, tools, facts) stays in the line, and the note sits under it without a card of its own.

### Canvas notes (2026-11-22)
- **A canvas as a note:** **Canvas note** in the toolbar makes a new canvas inside this one and shows it as a note in the frosted glass, with its progress ring. A click goes in. Editors rename it, point it at another canvas of the project, or take it out (a plain note naming the canvas stays).
- **Same rules as a shape's canvas:** it nests in Projects, gives the way back, and shows a lock to someone who can't open it. Copies and zip imports leave the canvas behind as a plain note.
- **Compact** lists it as a canvas line, and **+** offers **Canvas note**.
- **For agents:** `read_canvas` lists canvas notes under `items` (`kind: "canvas"`, `canvasId`); `add_canvas_note` (v1 `POST /canvases/{id}/canvas-notes`) adds one, for a canvas the person can open and never the canvas itself.

### Compact view (2026-11-21)
- **A canvas as a list:** **Canvas | Compact** in the toolbar. Frames are sections with their notes, in reading order (down each column, columns left to right), then the notes outside frames. A line shows the note's kind, title, first line and facts, and a section's heading counts what's in progress, late and proposed.
- **Open and edit in place:** a line opens into the note as it looks on the board, flowcharts and contracts included. **Edit** or **Enter** edits it there, with the board's lock, undo and saving.
- **+ puts notes where they belong:** **+** on a section adds a note, a flowchart or files to that frame on the board, below its last note at its usual width, without overlaps. The frame grows without reaching another frame. Files, links and Markdown files dropped or pasted on a section go there too.
- **The map button:** pointing at it shows the whole canvas with the note marked. A click goes to the note on the board, spotlit, and **Back** returns to its line.
- **Thumbnails:** each line shows a picture's thumbnail, a PDF's first page, a flowchart as drawn or the note drawn small, made as lines come into view. Point at one for a larger view.
- **Canvases inside shapes:** a note's line lists the canvases its shapes hold, in the board's frosted glass with their progress. One opens in place to show its frames and notes, and a click on a note goes in, to that note. Ones you can't open stay locked, as on the board.
- **Phones open Compact:** each browser remembers the choice per canvas. Without one, phones open Compact and tablets and computers the board. **Personalize** changes both defaults.

### Desktop app (2026-11-05)
- **Agents ask where your code is instead of searching your computer:** a project's **Git** page has **Code on this computer**, the folder where you keep its code. Claude Code works there when it answers you in Lanka and for **Implement…**. Without one it asks you in the chat and saves your answer, instead of looking through your home folder, which made a Mac ask for Documents, Desktop, Downloads, iCloud Drive, other disks and other apps' data under Lanka's name.
- **Lanka's own tools no longer ask in the chat each time:** a background run brings Lanka's permission rules with it, so it works even where Claude Code's settings lack the ones **Connect Claude Code** writes. Only the ask-first tools (deleting, trashing, sharing, creating canvases and the like) still come to you with **Allow** and **Deny**.
- **Background runs no longer use your own Claude Code permission mode:** they start in its default mode, so with auto mode on they still can't read outside the project's folder unasked. A read elsewhere comes to your chat as **Allow** and **Deny**.
- **For agents:** \`list_projects\` gives \`codeFolder\`, and \`set_code_folder\` saves one, only from your own words. Not a team setting: each computer keeps its own.
- **The Claude Code plugin follows updates:** after the app updates Lanka, its next start writes the new plugin (skills, hooks, scripts) into the folder Claude Code installs it from and has Claude Code update it. Before, the plugin stayed at the version from the last **Connect Claude Code** until you pressed it again.
- **Back in the app:** a link that opens a page of Lanka's API in the window, like the guide under API tokens, no longer strands you. **Alt+←** (⌘[ on a Mac) or Backspace leads back from it. **Back** is also in the View menu and the right-click menu, and the mouse's back button works on Windows.
- **Hosting fits the app:** the app leaves out the pages only a server people sign in to needs (People, Sign-in, Site, Alerts, Email, Certificate) and **People…** in the menu. Docker is **This machine**, says **Desktop app**, and lists the server's packages, which it showed as none. Setup steps, backups, AI access and storage speak to you alone, without Docker commands, and the groups are Access and Diagrams. **Claude Code on your computer** ticks as soon as you connect it. A new app's first project is **Personal**, not **Team** (rename an existing one from its menu).
- **Smoother on Windows:** the app uses the graphics card even when Chromium doesn't trust its driver. Before, such a PC drew Lanka on the processor and lagged, while games ran smoothly.
- **Uninstalling on Windows asks about your data:** it offers to delete Lanka's data folder too (No by default, and never during an update), and removes **Start at login**.
- **The Windows installer asks first:** it shows Lanka's terms to accept (as is, at your own risk), lets you install for yourself or for everyone, and lets you pick the folder. Before, it installed at once without asking.
- **Faster install and first start:** the app carries about 5,600 fewer files (half of them), since its packages leave out what only programmers read: type definitions, TypeScript sources, source maps, documentation and their own tests. Licences stay. Windows' virus scan and the Mac's check of a new app look at every file, so fewer files install sooner.

### Arrow types (2026-11-04)
- **An arrow says what it means:** pick Flow, Call, Event, Data, Depends on, Error, Blocks, Handoff, Trigger or Physical at the top of its popover. Each type has its own line and a Lucide symbol before its label (or at its middle); a click on the symbol opens the arrow. The label's hint follows the type. It's context, not logic.
- **Each type moves its own way:** a call pulses there and back, an event and a trigger send one pulse, data streams dots, physical arrows run long dashes, an error runs red, and Depends on and Blocks stand still.
- **Flow is one switch:** the status bar's Flow turns the animation off or on. Its styles and speeds are gone.
- **No more line styles:** the popover's Solid, Dotted and Thick and its circle and cross ends are gone. An arrow has one arrowhead, two or none.
- **Labels with brackets work:** a label such as `charge(amount)` is quoted, so Mermaid no longer fails on it.
- **For agents:** `type <type>` on an arrow's `%% lanka arrow` line, beside `mark`. `set_item` with `arrow` takes `type` (`null`: a plain flow line), `PATCH …/arrows` takes `type` and `mark`, and a note lists `arrowTypes`. A type is content: What changed counts it and copies keep it.

### Agents ask in Lanka (2026-11-04)
- **Questions come to the chat:** nobody sees the Claude Code session that answers you, so your agent asks in Lanka instead of its terminal. When it offers choices, they show as buttons under its question: press one, or write your own answer.
- **Background runs** can't ask in the terminal or wait for a plan approval (`AskUserQuestion`, `EnterPlanMode`). A listening session's terminal question, while it answers Lanka, is sent back to be asked in Lanka; your own turns at the desk keep it.
- **For agents:** `reply_to_request` (and `POST /requests/{id}/reply`) takes `options`, up to 6 short answers. An ask gets them as a list under the question. Schema 46.
- **Nothing pops up over an answer:** Add as comment and the tooltips on chat messages are gone.
- **Steps that need your OK** come to the chat as a card with **Allow** and **Deny**, and a notification. Background runs ask through Claude Code's `--permission-prompt-tool`; a session in a terminal asks this way while it answers you in Lanka. No answer in 4 minutes is a no.
- **A run that ends without answering** gives your message back and says something went wrong, instead of showing **Working** forever.
- **Your agent is told** that its own text outside its answer reaches nobody, that a background run stops after 10 minutes (bigger work: it says its plan and asks), and never to run commands that wait for typing (an editor, `sudo`, a password).

### Security (2026-11-04)
- **The sign-in key leaves the database:** it lives in `lanka.key` beside the database now, so backups and their copies no longer hold it. A stolen backup can't sign anyone in or open the Git tokens, mail password, two-step secrets and company sign-in tokens inside it. The first start moves the key out (schema 45). `LANKA_AUTH_SECRET` still wins when it's set.
- **Restoring on another server** needs that key: `admin-cli.ts key` prints it and `key --set` takes it. A restore stops when the key there isn't the backup's. `--new-key` restores without it: everyone signs in again, two-step sign-in turns off, and Git tokens and the mail relay's password must be entered again. The restore drill hands the running Lanka's key over. Backups from before hold their own key and restore as they are. A `lanka.key` saved in the Lanka folder stays out of git and the Docker image.

### Security (2026-11-03 review)
From two review rounds aimed at the flaws AI-written code tends to have ([HARDENING.md](HARDENING.md#reviews)).
- **Percent-escaped addresses:** an address like `/%61pi/…` routed to the API past the sign-in and canvas checks. Letters, digits and `-_~` written as escapes now get 400.
- **Sign-in as a form:** a form-encoded sign-in skipped the sign-in lock, company sign-in only and the audit line. Auth writes now take JSON only (415 otherwise); a provider's callback still may post a form.
- **Sign-in before the body:** who's calling is checked before a body is read, so a stranger can't make Lanka parse a 20 MB tracker import.
- **A role change closes live connections:** a demoted admin's open canvases come back with the new role, from an admin's change or company groups.
- **Slow text:** unclosed comments, strings and tags in tracker imports, `.proto` and GraphQL files and link previews no longer take seconds. Very deep lists and quotes print at depth 8.
- **Proxy on the same machine:** a request a local proxy forwards counts by the client the proxy saw, so the setup code and the health details aren't skipped for everyone.
- **Restore:** a canvas from a deleted project joins a project of the same name only if you're in it; otherwise its project comes back.
- **Invited to view stays view:** a project owner invited to a canvas as a viewer can't share it or make themselves an editor.
- **Smaller ones:** the company sign-in check refuses link-local addresses and redirects; the audit export neutralises cells that start with a tab or a return; `install.sh` keeps `.env` readable by its owner only.
- **Third round, wider research:**
  - **Background agent runs:** an unattended `claude -p` run can no longer use `Bash`, `Edit`, `Write`, `NotebookEdit` or `WebFetch`, even where the person allows them at their desk.
  - **Sign-out:** signing out closes that person's live canvas and event connections.
  - **Restore:** a member restoring a canvas from a deleted project gets it back as their own private canvas. Only the project's owner or an admin brings the project back.
  - **Imports:** one runs per person at a time, and three in all.
  - **Presence:** guests hear who comes online only for people they share with, as `/api/presence` already did.
  - **Broken escapes:** a note link or address with a broken escape (`%E0`) no longer crashes chat, comments or the page.
  - **Plugin commands:** the plugin's hook and monitor commands put the server address in single quotes.
  - **Search:** a negative `limit` is no longer unbounded.
  - **Trust rule:** agents are told that names and titles in notifications, and item and issue titles, are data.
  - **One line per notification:** an agent's inbox flattens line breaks in names and titles, so a canvas title can't start a line of its own.
  - **CI and Docker:** CI and the desktop workflow get a read-only token; `.dockerignore` leaves out `.env.*`, `*.jwk`, `.claude` and `.promo`.

### Features by repo file
- **Filter by a file or a folder:** the Features window and the project's Features page now do what agents could already do. Pick a path from the linked repository's suggestions or type one. A folder covers the files inside it. The page keeps the filter in its address (`?file=`), so you can share the link, and an empty list says why it's empty. Guests never see it.
### Drawing together
- **Ink shows as it's drawn:** everyone on the canvas sees a stroke grow, with the drawer's name beside the pen's tip. It shows on the shape or note it's drawn over, even where a browser lays a flowchart out differently. The finished stroke takes over with no gap or double line. A stroke in progress is never saved, and goes if the drawer cancels or leaves.
- **Viewers can draw:** someone who can only view gets the Pen and nothing else. They can't change notes, shapes or anyone else's ink. The server checks every stroke, and the socket stays read-only. A viewer's Eraser, Undo and **Clear mine** reach their own marks; editors can take any stroke off. Guests invited to view draw too; agents don't.
- **A mark isn't an edit:** ink no longer changes a note's or a canvas's last-edited time.
- **Presence has limits:** the server strips any presence state over 16 KB.
### Your look, everywhere and part by part
- **Your look follows your account:** the theme, accent, surfaces, part colours and canvas pattern reach your other computers, and a page open there follows within moments, with one fade. Interface size, the scroll wheel and other choices tied to a computer stay in each browser. It's in your data export, and goes when you're removed or anonymised.
- **A browser with its own look is asked first:** when it meets an account with a different look, Lanka asks which to keep and changes nothing until you answer. After that, the last change wins.
- **A colour per part:** **Colour each part** in Personalize colours the canvas, the notes, the windows and the frame each on their own, with one of eight colours or your own. Text stays readable on any of them, in light and dark. A surface colour is still the quick way to colour them all.

### Implement with Claude Code
- **Implement…:** right-click a note or selected words, or use an item's Issue or branch dialog, and a real Claude Code session works on it, in a project with a linked repo. It needs the repository on your computer or git access to clone it: it works out which, and with neither it stops, changes nothing and says what's missing. It works on a new branch, links the note in the pull or merge request, asks before pushing and never merges. A browser gives you the prompt to copy.

### Going into a canvas, and knowing where you are
- **A cross-fade instead of a zoom:** going into a shape's canvas, and back out, now fades from one page to the other.
- **The path in both bars:** inside a shape's canvas, the header and the status bar show every canvas around it. Click one to go there.
- **A safer way out:** a canvas that left its shape loses the way back, another holder takes over when one is trashed, and a lens or the way out follows sharing changes without a reload.

### Writing and themes
- **A right-click menu on notes:** select words and right-click for bold, italic, strikethrough, code, highlight, a link, clear formatting and Turn into (headings, lists, a quote), in a note or its editor. It also holds Comment, Copy and Copy link to this note. Hold Shift for the browser's own menu.
- **No more buttons popping up on every selection:** Comment and Highlight moved into the right-click menu. Touch screens, which have no right-click, keep them beside the words.
- **Claude from the same menu:** Explain this, Challenge this, Make a spike, Make it shorter, Turn into a flowchart and Turn into tasks go straight to your chat with the words and their note as focus; Ask… leaves them in the composer. Those who can only view a canvas get the ones that don't change it.
- **A Black theme:** pure black pages in Personalize, beside Light and Dark.
- **A Marked tab in Features:** one click lists what someone highlighted, in the Features window and on the project's page: shapes, and notes with highlighted words, tracked or not. Each row names the colour beside a swatch. A highlight still tracks nothing and tells nobody. Agents get `filter=marked` and each item's `marks`.
- **Colours on highlighted words:** the right-click menu gives words the same yellow, green, pink and blue as shapes. Pick another colour to change it, and the same colour or **×** to take it off; right-clicking highlighted words needs no selection. In the text it's `==pink:words==`, and plain `==words==` stays yellow, so existing notes don't change.
- **Highlights across formatting:** `==the **hard** limit==` now highlights all three words, with the bold still bold, and so with italic, strikethrough, links and code. The menu works on such words too and never drops their formatting. Comment quotes stay on the same words.

### Motion
- **Notes drag smoothly:** a note you drag eases along with the pointer and settles in about a tenth of a second when you stop or let go. A selection, or a frame with its notes, moves as one. Notes land exactly where you let go, and others still see one move at the drop. With reduced motion on, a note follows the pointer exactly.
- **Side windows slide:** a tool window opening or closing moves the page over smoothly, and changing your mind halfway turns it around.
- **Notifications pop in like a bubble:** a notification swells past its size at the page's corner, then settles with a small wobble. Reduced motion keeps a plain fade.
- **Small things pop:** a state badge or a task's tick going Done, a chat reaction, a new badge or unread dot, someone joining a canvas and a contract reaching Agreed. Menus and popovers spring open. Nothing pops just because a page opened, and reduced motion keeps a plain fade.
- **New notes settle in:** a note appearing while a canvas is open arrives with a small rise and fade, whoever made it. Nothing animates as a canvas opens, and a big import just appears.

### Agents and tables
- **Tables keep their words whole:** a narrow column no longer breaks a word letter by letter, and a computed value wraps inside its cell.
- **Agents don't guess owners:** Lanka's guide tells them that tasks they make or set up go to the person asking, unless that person names someone else or the repo or tracker says who.
- **Agents line notes up:** Lanka's guide asks them to set several notes out in straight columns, not staggered.
- **An agent's tidy gets it right:** a tidy done on guessed note heights runs again as soon as an open browser has drawn those notes, so an agent's new notes don't end up overlapping while you watch.

### Knowing what Claude is up to
- **Compacting:** while Claude Code compacts its conversation, the chat says so instead of "working on it".
- **Usage limit:** when Claude Code hits its usage limit, the chat says so plainly, you get a notification, and your message stays. On your own Lanka it tries again when the limit lifts, and shows that time when Claude Code gives it.
- **Bubbly loading:** three dots that bubble up wherever something loads or Claude is working, and a springy bar for uploads. Reduced motion keeps a gentle fade.

### Pen and popovers
- **Highlight an arrow:** an arrow's popover has **Highlight**, in the same four colours as a shape's: a band along the arrow's own path, under its line, in both diagram layouts and with moving arrows on. It's kept in the diagram's text as `%% lanka arrow A -> B: mark pink`, stays on its arrow when other arrows come and go, and goes with it. Agents can set and read it too.
- **Arrows between the same two shapes:** a click on the second or third now opens its own popover, and moving arrows hold still on the right one.
- **Marks aren't changes:** highlighting a shape or arrow no longer shows up in What changed or raises **Code may differ**.
- **A real highlighter:** broad, flat and bright, yellow by default, with the words crisp under it. A stroke along a line of words comes out straight, on that line, and the pointer becomes a marker pen.
- **Git files:** the whole popover's width for a file's path, and a dot for a file changed in the last day instead of its age. Folder and file names may now hold brackets, parentheses, `&` and letters of any language, as framework routes do.
- **Names kept:** a name typed in a shape's popover is saved when you click elsewhere or choose its state. Names starting or ending in `/` or `\\` no longer break the diagram.
- **No crash when a shape goes:** a shape or arrow removed by someone else closes its popover. Marks now sit right on diamonds, hexagons and other shapes.
- **Owner picker:** Esc closes only the list, it follows its field, arrow keys keep the choice in view, and someone just shared with can be picked at once.

### Projects and chat
- **The tree holds still:** pinning or renaming keeps a nested canvas in place, a row's buttons no longer push its caret away, the caret folds around the canvas you're on and is a real control for screen readers, and Trash's buttons work from the keyboard.
- **Add as comment:** Post to canvas has a name that says what it does, and shows only when you point at an answer, since an agent may already have written on the canvas.
- **No alert for what you're reading:** an answer in the agent chat you have open no longer pops up a notification.
- **A wider left side:** a window on the left can be dragged as wide as one on the right, so a long answer in the chat fits.
- **Chat with an agent, in motion:** the send button floats up and pops into your message, and an answer comes in line by line.
- **Chat:** words typed or pictures added during a send stay for the next message, New chat keeps your draft, a picture waits on the canvas it was added to, and the cursor returns to the box.
- **Looks:** a new theme fades as one picture, the Personalize dialog included, and follows other tabs. Diagram layouts are called Lines and Curves.

### Server
- **A leaner desktop app:** its copy of Lanka leaves out the server's test harness (`test-support/`), as the Docker image does.
- **One index failing stops nothing else:** when search, items, contracts, links or lenses fail on a canvas, the server logs it and the rest still update. A save or a deletion no longer reports an error for it, and a folder removed outside Lanka can't take the server down.
- **Backups without the system's tar:** Lanka now packs, checks, downloads and restores backups itself on every system, instead of calling a `tar` that has crashed on Windows. Backups made by older versions still restore. A restore reads the archive through before it changes anything, and names any link in the library instead of making it again.
- **A restore lands in your library, whatever its folder is called:** a backup from a differently named library folder (`LANKA_LIBRARY`) used to land beside the library, leaving no canvases. An archive with anything outside its one folder is refused.
- **Two stalls fixed:** one note with many tracked shapes, or thousands of blank lines or open picture links, could freeze the server for seconds. They no longer do.
- **Holders you can trust:** a shape can name any canvas, but it only counts as holding it, in the crumbs and the Projects tree, if whoever made its canvas can open what it holds.

### A canvas inside a shape
- **A shape can hold a canvas:** a flowchart shape's or subgraph's popover has **Add a canvas inside** and **Use a canvas…**. The new canvas takes the shape's name and the project, visibility and people around it.
- **The glass:** the shape turns into a pane of frosted glass with the notes and frames inside fuzzy behind it, live, and a bar for how much is done. Its **⋯** opens the shape's popover.
- **In and out:** a click zooms into the glass and fades over to the inner canvas. The toolbar's first button, the breadcrumbs, Back and Forward zoom out to the same view. With reduced motion it only fades.
- **In Projects:** inner canvases nest under the canvas that holds them, with a guide line, a caret and a rim that fills as the work inside gets done.
- **Framed in glass:** while you are inside one, the page itself is framed in the same glass with the same round corners, and the block's frame grows into it as you zoom. The camera waits for the inner canvas to be ready, so nothing stutters.
- **Own sharing:** an inner canvas is an ordinary canvas. Without access you see a lock on the glass, and the server answers the same whether it exists or not. A canvas in the trash shows a bin.
- **Agents:** `set_item` `canvas` and `PATCH …/shapes/:shape` put a canvas their person can open in a shape; notes list `canvases`. In the files: a `canvas <id>` part on the `%% lanka` line. The database gets a table (schema 42).

### Fixes
- **An ask being worked on:** its row in Comments shows the same bubbling dots as the chats, not the old spinner.
- **Task effort that can't be saved:** the chat no longer tells you to type `/effort` in an open session for a choice that didn't save.
- **Notes an agent adds to an empty canvas are in view:** an empty canvas no longer remembers where you left its camera, so the canvas fits what's on it when it reopens.
- **Dragged file cards stay put:** a file or link card moved by hand, alone or with a frame, now keeps its new place. It used to jump back after a reload.
- **Your own Claude Code, renamed:** the desktop app's Claude Code token keeps working after a new name: headless answers go on, and the app still shows it connected. **Connect again** now leaves one token from this computer, even after a rename.
- **A canvas deleted for good:** a saved state set aside because it wouldn't load now goes too. It held the canvas's content, and it stayed in the database.
- **Shift-click as the canvas redraws:** it now adds the note to the selection. A Shift pressed just as the canvas redrew used to be lost, so the click replaced the selection.
- **A purged canvas leaves no note heights behind:** their rows used to stay in the database.
- **Add a canvas inside:** an editor invited from outside the project can use it too; the new canvas lands in the project of the canvas around it. Guests who aren't members still can't.
- **Importing a canvas from its zip:** the copy lets go of the canvases its shapes held, as Duplicate and templates do.
- **Claude Code plugin permissions:** its skills pre-approve exact shell commands, not whole families. Only the ring key is left open, and the script checks it. Bringing a repo in now asks before `git log`.
- **Owner list:** a list of people that's already open takes in someone just shared with, instead of missing them until it's closed and opened again.
- **Agent chat:** just the chat: no words about the chat, a line to write on, and focus and pictures behind a **+**.
- **Files on shapes:** a shape linked to repo files shows it on the diagram, with how many.
- **New shapes:** a shape's popover stays open after you name a new one, so its owner and dates follow in one go.
- **Themes:** changing the theme, accent or surfaces happens in one fade; nothing eases in late, and diagrams are already in the new colours.
- **Owner:** the owner is one row, and the search for a name floats over what's below it, so nothing moves while you type.
- **Badges:** a badge on a shape at a diagram's edge is no longer cut off.
- **Projects:** rows are roomier with stronger icons, the selected row is a see-through tint, project names are plain words with the caret after them, and a long title fades out instead of ending in dots.
- **Page fades:** a click during a fade that lands on a diagram shape no longer throws an error, and neither does a fade cut short by the next page change.
- **Fit:** the status bar's zoom button no longer zooms past 100 %, as a first opening doesn't.

### Files on items
- **Link repo files to an item:** with a linked repository, a note's or shape's **Files** (under **Priority, estimate and more**) names the code it is about. Lanka suggests the repository's paths as you type; a folder ends in `/`. Each file shows how long ago it last changed and opens on GitHub, and a note's header counts them. Guests never see it.
- **From a file to its spec:** agents find the items about a file, or a folder holding it, with `list_items` `file` (v1 `GET /items?file=`), and link files with `set_item` `files`. The rules for coding agents say to look up a file's spec before changing it.
- **File changed after done:** when a done item's file gets a newer commit on the default branch, Lanka flags it in the header, Features and Changes, once per commit. Lookups use the chip budget and are kept until the branch moves.
- **In the files:** `files` on a note in `canvas.json`, and `file <path>` parts on a shape's `%% lanka` line. Copies keep them. The database gets a new column (schema 41), and every canvas is indexed again on the first start.

### Your own look, and a highlighter
- **Personalize** (Lanka menu), now also where interface size, diagram layout, icon tiles, the scroll wheel, sounds and resetting windows live, so the menu stays short: choose an accent colour, one of eight or your own; surfaces, one of eight tones or your own colour; and the canvas's pattern: dots, lines, graph paper, crosses or plain. It shows at once, stays in this browser, and **Back to Lanka's look** undoes it. Any colour stays readable: Lanka adjusts its lightness when it has to. In the desktop app each workspace keeps its own look, so your team and your own Lanka can look different.
- **A highlighter on flowcharts:** a shape's or subgraph's popover has **Highlight**, in yellow, green, pink or blue, to draw the eye while you review. It's kept in the diagram's text as `mark <colour>`, so it stays with the shape and everyone sees it, and agents can set it too.
- **A pen:** the canvas toolbar's **Pen** (**P**) marks up anything in four colours, as a thin line or a wide, see-through highlighter (**H**), with an eraser and undo. Each stroke attaches to what it was drawn on: on a flowchart shape it moves and scales with that shape through any new layout, on a note it moves with the note and stays on its own page, and on empty canvas it stays put. Everyone on the canvas sees it. Ink never changes a note's text, and a copy of a canvas leaves it behind.
- **A highlighter on words:** select words in a note, then **Highlight** beside **Comment**. In the text it's `==words==`, and it renders the same if you type it.
- **Easier to read and to reach:** white initials are readable on every person's colour, pressed status-bar and toolbar buttons are readable in every look, and the Lanka, project and account menus work with arrow keys.
- **Agents window:** chats are listed by what they're about, the first line you wrote, without icons. With no session open, it offers to start one in a terminal. **Watch with an agent** moved to a canvas's menu (▾ beside its title), and **Privacy and your data** to About Lanka.
- **System notifications are easy to find:** the switch moved to the top of the Notifications window, with **Send a test**.
- **Pages fade:** moving to another page fades the old one out and the new one in.
- **Plainer project names:** a project is its name now, in the header, the Projects window and its chat, without a coloured letter tile.
- **Estimates in hours or days:** type `4h` or `2d` in any project. A number alone counts the project's unit, a day is 8 hours, and part of a day reads in hours.
- **The contract editor opens beside the contract,** when there's room, so it no longer covers what you're editing.
- **Shorter tracking fields:** the state menu and a shape's popover keep each label beside its control, so they take about half the height.
- **Just me has no Add your team task,** since nobody else can reach your own Lanka.
- **Fixed: another account on the computer could sign in to your own Lanka.** The app's window now holds a key made at each start, and only it signs in without a password. First-run setup in the app goes the same way.
- **Fixed: a forged desktop update could pass under a signed tag.** With release signing on, an app also needs the key's signature on the list of desktop files. Releases gain one step: `node scripts/release.ts --sign-desktop <version>`.
- **The app no longer lets pages read your clipboard.** Nothing in Lanka used it, and a team's page could have read it unasked. Paste works as before.
- **The pasted Connect command keeps its one-time code out of the process list.**
- **Each answer says what it took:** when your own Lanka runs Claude Code, a chat shows the time, tokens and how full the context got under the answer; hold the pointer on it for the model and Claude Code's cost estimate.
- **Fixed: a follow-up could go unanswered.** After each headless run Lanka thought a session was listening for over a minute, and a message written while the agent was working could be marked answered when it wasn't. Both now reach the agent, with a session of your own too.
- **Fixed: a run that failed left the chat on Working.** The message waits again, and Lanka says something went wrong.
- **Fixed: a chat vanished when its agent's token went.** It now ends, and stays under Earlier chats.
- **Fixed: Watch with an agent opened nothing while the Agents window was closed,** could widen a watch to the canvas's project, and couldn't save from a project with watching off.
- **Chat titles** skip code fences and Markdown marks, don't cut an emoji in half, and come from the first words written even after a picture.
- **For Windows, from a review without one:** line ends stay LF, **Start a session in a terminal** quotes its line properly, stopping closes the server instead of killing it, a click on the tray icon opens the window, data stays out of a roaming profile, Claude Desktop's button shows only when it's there, restoring uploads needs no `cp`, and `Con` or `NUL` no longer make a folder Explorer can't open.
- **Clearer accents:** coloured text on its own tint, such as variable chips and comment counts, reads at 4.5:1 or better in every look.
- **Fixed from an independent test round:** a click during a page fade reaches the page, Back and Forward fade too, refusing the browser's notification prompt is said at once, a highlighter on a small flowchart keeps its width, and an outside edit of a stroke shows on an open canvas.
- **Fixed: an error box could appear as the app closed.** A page's title arrived after its window had gone.
- **Fixed: a note's header could jump when you pointed at it.** At some widths the tools pushed the state, owner and comment count onto a second line, so a click meant for them landed elsewhere. Now the facts stay put at any width they fit in.
- **Fixed: Connect again stopped a listening Claude Code.** It replaced the token that session was using, so the session stopped listening without a word. Now a session's token stays while it's listening.
- **Fixed: edits were held back after sharing an open canvas.** For about 30 seconds after someone's access changed, an open page said Synced while its typing, strokes and moves stayed in that browser, and could be lost if it closed. Open pages now start again at once, a new role shows straight away, and a note you're editing stays yours.
- **Fixed: Dark and Light didn't take effect when they differed from your system.** Panels kept the system's theme while diagrams followed your choice. This came with the move to Vite 8 and only showed in built versions, so every install had it.

### The desktop app (preview)
- **Lanka as an app for Mac and Windows,** no Docker and no terminal: Electron, with Lanka's own Node and Caddy inside. It opens straight into your own Lanka; the menu bar has Open Lanka, Start at login and Quit. Unsigned for now; each release carries the `.dmg` and the `.exe`. Windows is built by CI, not yet tried by hand.
- **No sign-in on your own computer:** your name makes the account, and the app opens signed in. Sign out and passwords don't show.
- **Claude Code without the terminal:** Connect Claude Code on this computer installs the plugin from a local folder, gives it a token and sets its permissions; On your own Lanka it then answers your chats by itself, one background run per message (`claude -p`), with the task's effort in the chat's top bar: **Normal** (Opus 5.5 at medium effort) or **Demanding** (extra high). **Start a session in a terminal** and **Open in Claude Desktop (requires first prompt)** are there to watch it work. The Agents window shows **Connecting to Claude…** while a connected Claude Code starts.
- **Trackpad taps, in the Mac app:** on a Force Touch trackpad you feel a note start to move and land, the steps of a slow drag while Grid is on, and zoom passing 100% or reaching its limit. A fast drag stays quiet, and a move Lanka makes for you never taps. On by default; **Personalize → Trackpad taps** turns it off. Browsers and Windows have no taps and no switch. Building the Mac app now needs Xcode Command Line Tools.
- **The app updates Lanka itself:** Hosting → Updates installs a new release's Lanka, built for your platform (no building on your computer), backs up first and goes back by itself if it doesn't start. A release that changes the app itself (Node, Caddy or the window) offers the new app's download instead. The daily check runs in the app without a GitHub token; the app takes releases only.
- **Releases carry the app:** the release workflow builds the Mac and Windows apps and Lanka for each platform, with a manifest of their checksums, and publishes them with the Docker image.
- **Connect to your team's Lanka from the same app:** **Connect to a team…** in the Lanka menu, the app's Workspace menu and the menu bar takes an address, an IP or a pasted invite, then you sign in there as usual. A thin rail switches between your own Lanka and each team, with a red dot for what's unread elsewhere; each keeps its own sign-in and data. **Leave…** forgets the connection, and its canvases stay on the server.
- **Claude Code on a team, with one button:** **Connect Claude Code on this computer** on a team asks you, then installs the team's plugin, gives it a token and trusts the team's certificate. Claude Code works with one Lanka at a time: connecting moves it there, from your own Lanka too, and Connect on your own Lanka moves it back. The pasted terminal command moves it the same way. The app is now the way to connect: the command is folded under **Claude Code on another computer?**, for Linux and remote machines, and a browser on Windows offers the app. On Windows, Claude Code needs Git for Windows to listen, and Connect says so.
- **A notice for a newer app:** the app looks at GitHub's latest release once a day, and offers **Download Lanka x.y** in its menu bar icon and Help menu. That's how new Chromium fixes reach you until the app can replace itself.
- **Invite links:** **Hosting → People** and **Overview** have a link to copy, and setup links work the same way: it carries the server's root fingerprint, so the app trusts the server with nothing to install. In a browser the same link opens Lanka as usual.
- **No certificate screens for a team on your network:** the app pins the team's own root certificate, and checks every certificate's signature up to it. A bare address shows the fingerprint to compare with your admin; a changed certificate is refused until you connect again, which needs a new sign-in.
- **Links that open a new window** go to your browser if they're for other sites, and stay in the app if they point at your Lanka or a team you've connected, so downloads keep your sign-in. Company sign-in stays in the window.
- **Notifications from the system, on by default in the app:** from a team you aren't looking at, or with the window closed. A click brings that workspace to the front. Downloads ask where to save, starting in Downloads.
- **Tests:** `pnpm test:desktop` drives the real window, also against a throwaway team behind real Caddy. A smoke set of the browser tests runs in WebKit too (`pnpm test:webkit`), for people on Safari.

### A narrower Lanka
Lanka had grown more diagram types, reports and windows than one team can try out and explain. This release keeps what engineering planning needs, and makes it easier to use.
- **Flowcharts only.** Lanka draws flowcharts and the `{ A -> B }` shorthand. Any other Mermaid type (sequence, state, class, Gantt, Kanban, timeline, mindmap, pie, requirement …) now shows as its text, with a line saying why. Nothing in a note is lost: the text stays as written.
- **Plans live on notes and flowchart shapes.** Gantt bars, Kanban cards, timeline events and requirements are no longer tracked items: give that work a note, or a flowchart shape, with a state, dates and an owner. Their `%% lanka` lines stay in the text and do nothing. Requirement risk, checks and Verified are gone.
- **A contract inside a shape.** Click a flowchart shape, then **Add a contract**. The contract belongs to the shape: its card opens in the shape's popover, where you edit its members and types and see who agreed, and the note doesn't show it separately. Underneath it is a normal ```contract block in the same note, named on the shape's `%% lanka` line, so agreements, proposals, What changed and agents work as before. Deleting the shape leaves the contract as a card of its own.
- **No Diagrams gallery.** A note's tools insert a flowchart. Contracts start on a shape: its popover's **Add a contract**, or **Import…**, which reads an OpenAPI, GraphQL or protobuf file, or a C, C++, Rust, Go or Python source file, into the shape's contract. A typed ```contract block still works in any note.
- **No Reports page, no sprints, no story points.** A milestone is one kind: a target date, maybe a start, and maybe a Git tag that ships it. Estimates count days, or hours (a project setting). Sprints you had became milestones; projects counting points now count days. My tasks has no sprint strip, and the tracker import reads fix versions as milestones and leaves sprints and story points out.
- **Agents:** the guides describe flowcharts and a shape's own contract; `create_milestone` and `update_milestone` take no `kind`; `milestone_report` and `project_report` are gone.
- **Data:** a database migration drops what requirements and reports kept, turns sprints into milestones and points into days, and indexes every canvas again.

### Easier to find your way
- **Every window shows on the stripes:** Trash, Changes and Deleted have icons of their own, with no ⋯ menu. Phones keep the tab bar's More.
- **What changed lives on the canvas:** the project's Changes page is gone. Each canvas outlines and tags what changed and lists it in its Changes window; the Projects window counts each canvas's changes, and the daily digest opens the canvas with the most. An old Changes address opens Features.
- **One place for project chat:** the Project chat side window is gone. Chat is the project's Chat page; its row in Projects and its tab count new messages.
- **Hidden pages stay hidden:** a page hidden for a project (or for all) leaves the page tabs and the project menu too. The project menu lists the same pages as the tabs.
- **Git once linked, Stats in the settings:** the Git page shows once an owner links a repository (the project's settings → **Link a repository…**). Stats opens from the project's settings.
- **Project settings in sections:** Project, Members, Stats and Git, and Just for you, with the labels in one column and Save beside what it saves.
- **A red dot on new counts:** a count that grew since you last opened its page gets a red dot: Features, a canvas in the Projects window, and the Changes icon on the canvas's right stripe, which now counts the changes since you last looked and updates as they come.
- **Files:** an empty project's Files page asks for the first upload; the kinds are a filter beside the canvas filter; what the page holds sits behind its (?).
- **Frame labels** keep their size on screen when you zoom out, as the change tags do.
- **Take the tour** is in Help only.
- **Flow on by default:** diagram arrows move from shape to shape, and an arrow stands still while the shape it leaves has unfinished work (a state other than done). **Flow** in the status bar still changes the look or turns it off.
- **Features:** the canvas filter sits first, beside the tabs: the summary, the counts and the list all follow it.
- **Files:** **Upload** (and dropping on the page) asks which canvas the file goes to.
- **Link** on the canvas toolbar opens its box under the button; a click elsewhere or Esc closes it.
- **A quieter Features page:** the summary is the big number and the bar. Point at a part of the bar for its count, or open **Details** for the counts by state, late, blocked, done this week and contracts changed since agreed. What the page holds sits behind its (?).
- **Note links read as notes:** **Copy link to this note** pastes as the note's name and canvas (a link with those words in chat, email and documents, a Markdown link elsewhere). In Lanka, a bare note address shows the note's title and opens the note in the app.

### Fixes
- A card dropped on the Features board stayed faded until the next drag.
- On a tablet, the Lanka menu opened under a side window lying over the page.
- A contract card in a narrow note lost its name to the buttons beside it.
- Undo skipped what you typed in a note: after the editor closed, ⌘Z undid the change before it. A note editing session is now one undo step.
- A note's title took the whole header, so only its edges grabbed the note: the title is now as wide as its words (a few at least), the rest of the header grabs, and the rename box grows as you type.
- A contract card inside a shape's popover showed bullets and wide gaps, and the popover squeezed the shape's name field.

### A wider pitch, again
- **New tagline: "Plan, spec and track engineering projects on one live canvas."** Lanka plans more than code, so the tagline says engineering projects. In the README, About Lanka, the empty page, the page description, the welcome canvas, the manifest, the Docker image, the Claude Code plugin and the brand banners.

### Plans
- **Richer work items:** any tracked note or shape can have a **priority** (Very high to Very low), an **estimate** (days or hours: a project setting), **labels**, a **parent** (an epic shows "3 of 5" children done) and **blockers** (it is **Blocked** while one isn't done). Set them in the state menu, a shape's popover or on many notes at once.
- **Seen everywhere:** note headers and shape badges show priority and Blocked; Features (window and project page) adds a Blocked tab, a label filter and Priority, Plan and Estimate columns; the board puts blocked cards last; My tasks puts what you can start first.
- **Links that last:** parents and blockers name items by note id (and shape id), so they follow a note to another canvas; renaming a shape rewrites the links to it.
- **What changed** and History name priority, estimate, label, parent and blocker changes. The owner hears about a new priority or blocker.
- **Agents:** `set_item` and `PATCH` take the new fields; `list_items` and `GET /items` filter by blocked, priority, label and parent, and sort by priority, due date or last change. Markdown export writes them in each item's line.
- **Data:** the item index gains columns (a database migration). Notes keep the fields in `canvas.json`; shapes in their `%% lanka` line (`priority high`, `estimate 3`, `label api`, `parent <ref>`, `blocked by <ref>`).
- **Milestones:** a project's dated goals (a target date, maybe a start, optionally a Git tag), made on its Features page under **Milestones…**. Put an item in one from its plan fields; children without one take their parent's. Each shows its progress: items and estimate done, late, blocked, days left.
- **Seen where you plan:** the Features page shows open milestones as cards, filters by one (the link keeps it) with its progress in place of the summary, and adds a Milestone column; the Timeline draws their spans and target dates; the board and the Features window follow.
- **Closing a milestone** moves its unfinished items to the next one, if you want; their owners are told. A milestone with a tag closes as shipped when the linked repository publishes that release. Renaming one rewrites the items that use it.
- **Agents:** `list_milestones`, `create_milestone`, `update_milestone`, `close_milestone` (and `/api/v1/projects/{id}/milestones`); `set_item` takes `milestones`, `list_items` and `GET /items` filter by `milestone`. The project export adds `milestones.md` and `milestones.json`.
- **Data:** a database migration adds the milestone tables, with each milestone's history and daily progress. Notes keep `milestones` in `canvas.json`; shapes `milestone <name>` parts in their `%% lanka` line.
- **Import from other trackers:** **Import issues** on a project's Features page (also a canvas's menu and New canvas → Import) brings in a Jira or Linear CSV export, any other CSV with its columns picked, or the linked repository's GitHub issues (open or all, by label or milestone). Each issue becomes a tracked note: state, owner, priority, estimate, labels, dates, milestones, its epic as **Part of** and its blockers, the description as Markdown (Jira markup and HTML converted) and a link back to the issue. Epics are frames holding their items.
- **A preview first:** statuses, priorities and assignees map with sensible defaults you can change; owners only among people who can open the canvas, the rest listed and left without; milestones the project lacks made only when you tick them. Every item says New, Update, Same, Deleted here or Left out.
- **Again later:** importing the same tracker again updates the notes it made, field by field: what changed in the tracker comes in, what was changed in Lanka too stays. No duplicates; notes deleted here stay deleted; a note someone is editing waits for the next import. Owners hear once per import. Each import is audited; History says "Imported from a tracker".
- **Agents:** `preview_tracker_import` and `import_tracker` (v1 `POST /projects/{id}/tracker-import`, a preview unless `dryRun` is false); Claude Code asks before it imports. A CSV is at most 10 MB and 2000 items. A database migration adds the import index.

### Templates and copies
- **Start from a template:** New canvas offers Blank and five built-in templates, each with a small picture of its layout: **Feature spec** (the problem, a flow whose API shape offers a contract named after the canvas, a requirement diagram, a plan), **Design doc**, **Decision record** (options as proposals to vote on), **Release plan** (a Gantt chart from today and a Kanban board) and **Incident review**. Arrow keys move between them; it works on a phone.
- **Duplicate:** the canvas menu (▾ beside the title) → **Duplicate…** makes "Copy of …" in a project you pick. Notes, frames, diagrams, contracts and files come along; owners and dates are cleared and work goes back to Planned; comments, history, votes and agreements stay with the original.
- **Team templates:** **Offer as a template…** in the same menu puts a canvas in New canvas for its project (the creator, a project owner or an admin; a private canvas can open to the project in the same step), or for everyone but guests (admins). A canvas made from one starts clean, like a copy. The Projects window marks templates; one in the trash isn't offered. The audit log records copies and templates. Database migration 33.
- **Agents:** `create_canvas` takes a `template`; `list_templates`, `duplicate_canvas` and `set_template` are new (v1 `GET /templates`, `POST /canvases/{id}/duplicate`, `PUT|DELETE /canvases/{id}/template`). Claude Code asks before it duplicates a canvas or offers one as a template.

### Links between notes
- **Linked from:** every note counts the notes that link to it, by `[[Title]]` on its canvas or by its address from any canvas, and lists them with the line each link sits in; a row goes there. Only canvases you can open yourself count.
- **Broken links:** a `[[Title]]` that matches no note is underlined, and the status bar counts and lists the canvas's broken links.
- **Renames keep links:** renaming a note rewrites the `[[Old]]` links on its canvas, now also when the title is the note's first line (when the editing session ends) and when an agent renames it. Links in code are left alone, and so are links when another note still has the old title. Each linking note gets a "relink" version in History.
- **Same title, same note:** where two notes share a title, `[[Title]]` opens the same one for everyone (the lower id).
- **Agents:** `read_canvas` and `GET /api/v1/canvases/{id}` give each note its `links` (with `broken` ones) and `linkedFrom`.
- The server keeps an index of the links, built from the files on the first start.

### Git: issues and branches from items
- **Issue or branch…** on a tracked note or diagram shape (the note's tools, the state menu, the shape popover, the Features window and page) opens an issue on the project's linked repository: the item's name, a short excerpt and a link back to the note. Its link is then written into the item (`Issue: <link>` in the note, or on the shape's `%% lanka` line), so the chip and badges show it.
- **Start a branch** named for the item, ending in its note's mark (`login-with-sso-lk-1a2b3c4d`), made on the host at the default branch, with the `git` line to copy. Pull requests from such a branch tie back to the item.
- **A write token of its own:** project owners add it on the Git page (**Allow issues and branches…**): Issues: write, and Contents: write for branches. Sealed on the server, never sent out. Without it, Lanka offers the title, body, GitHub's filled-in form and `git switch -c` to copy.
- **Who may:** project members who edit the canvas, and their agents; never guests or read-only tokens. Each issue and branch is in the audit log.
- **Issues on items:** the board now reads issues (Issues: read joins the pre-filled read token), so items show their issues beside their pull requests, and a new drift rule says **Issue closed, not done**.
- **Agents:** `create_issue` and `start_branch` (MCP), `POST /api/v1/canvases/{id}/notes/{noteId}/issue|branch`. Claude Code asks before each (Connect Claude Code adds both to the ask rules).

### Claude Code
- **Say "lanka":** a prompt that mentions Lanka brings Lanka's tools and skills in by itself (the plugin's new keyword hook, once a session). **lanka listen** starts listening, like `/lanka:listen`, which Claude may now start when you ask. The hook matches the whole word in any case, reads only the prompt and sends nothing anywhere.
- **A chat says how to start its agent:** while the agent isn't listening, its chat in the Agents window says "Not listening. In Claude Code, say lanka listen", with a copy button.

### Security
From a review of the whole codebase ([HARDENING.md](HARDENING.md#reviews)).
- **Sign-in addresses with dot segments:** an address like `/api/auth/x/%2e%2e/update-user` got past Lanka's own checks (no self-rename, no admin impersonation, the sign-in lock, company sign-in only). Such addresses now get 404.
- **Big bodies need a token, chunked ones too:** a chunked upload to `/api/v1` or `/mcp` was read before the token check. Now it waits for a working token, like a body over 1 MB.
- **Pictures load only files:** a picture, video or sound in a note or diagram can load only Lanka's file addresses, so it can't call the rest of Lanka as its reader. Relative picture paths drop `..` parts.
- **Webhook:** never to link-local, multicast or unspecified addresses, and no redirects. The address guard also refuses two rare IPv6 forms.
- **Setup code on first run:** until the first admin exists, setup from another computer asks for a one-time code, so nobody else on the network can make the admin first. `install.sh` and the server log show it; `admin-cli.ts setup-code` prints it again.
- **Trashed canvases of a deleted project** stay with that project: only their creator, invited people and admins see or restore them. Before, everyone in the default project could read their comments and changes and restore them.
- **Deep health check:** other computers get only ok or not, from one check every 10 seconds. The details stay with the server itself.
- **Docs:** who can use a host-wide Git token ([ADMIN.md](ADMIN.md#your-own-git-host)), and which issuer to use for company sign-in ([GUIDE](GUIDE.md#company-sign-in-optional)).

### Dependencies
- `fast-uri` past two advisories.

## 0.3.0 — 2026-10-25

### A wider pitch
- **New tagline: "Plan, spec and track software on one live canvas."** Lanka is pitched as engineering planning with strong software development features; live, visual specs stay the hook. In the README (a new opening and "Plans you can see"), About, the empty page, the setup wizard, the welcome canvas, the app manifest, the Docker label, the Claude Code plugin and the brand banners and social preview.

### Plans
- **Start dates:** notes and diagram shapes take a start date beside the due date (the state menu's **Dates**, the shape popover, agents' `set_item` and v1 `PATCH`). Moving an item to In progress without one sets it to today. Gantt tasks use their own first day. Kept in the files: a `start` key on a note in `canvas.json`, a `start <date>` part on a shape's `%% lanka` line.
- **Kanban boards and timelines are plans:** click a card, column, event, period or section to edit it, as with the other click-to-edit types. A Kanban card's column is its state (by the column's name, or one chosen in its popover); drag a card to another column to change it, or set its state and it moves. Its owner's name shows on the card. Cards in a Not planned column take votes. With the project linked to Git, a card's ticket links to the issue. A timeline event under a dated period (`Q4 2026`, `Nov 2026`, `2027`) takes that period's start and due dates. Both count in Features, My tasks and the project timeline, and turn late. Agents set them with `set_item`.
- **Timeline bars:** the project timeline draws a bar from start to due, a bar that fades out for an item started with no due date, and a diamond for a due date alone, with a key below. The Features table gains a **Start** column.

### Contracts and requirements
- **Shared types:** `uses Common` lets a contract use another contract's types. Lanka finds it by name in the note, then on the canvas, then in the project; `Common.Money` picks one when two define it. The card lists **Uses** and, on the shared one, **Used by**. **Not defined** quietly names types found nowhere. Each contract is agreed on its own: when a used contract changes, the card says **changed since you agreed** and the parties of each contract that uses it hear of it once. Dropping a `uses` breaks callers.
- **Statuses and headers:** an endpoint's success status goes before its output (`-> 201 Order`, `-> 204`) when it isn't the usual one. `header Name: Type` and `response header Name: Type` lines under an endpoint list its headers (`Name?:` optional). The card shows them, the popover edits them, TypeScript and OpenAPI copy them, and the breaking rules cover them.
- **Shapes offer several contracts, from anywhere in the project:** one `contract <Name>` part per contract on a shape's line, found like `uses`. The card lists them under **Offered by**, with the canvas's name for others.
- **Requirement diagrams are plans:** click a requirement, element or relation to edit it (kind, ID, text, risk, how it's verified, type, doc reference), drag between boxes to relate them, and add a linked element, test or part from a requirement. Every requirement is a tracked item whose Done reads **Verified**; elements track once given a state and can offer contracts. Lanka warns when a Verified requirement's test isn't done, and quietly notes one that nothing satisfies. Features sorts by risk and shows it. A `[[Note]]` doc reference opens its note. Agents read `requirement`, `risk` and `checks` on shapes and items.
- **Contracts in a language:** `lang c` (or `c++`, `rust`, `go`, `python`) under a contract's name makes it read that language's types. Its own names count as defined, `*`, `&` and `const` are part of a type, `std::string` and `context.Context` are library types (never **Not defined**; agents get `libraryTypes`), and a stray `string` in a C contract is caught. Members and structs read and write the language's own way (C prototypes, `pub fn`, `func` with receivers, `def`, `struct` and `class` blocks); `out` and `inout` mark inputs the call writes; Python's `raises` works like `error`. The breaking rules follow the language (an input gaining `const` widens; a call turned `async` breaks). The card shows the language, the popover suggests its types and sets it, and **Copy** gives a C or C++ header, a Rust trait, a Go interface or a Python Protocol stub. Drop or import a `.h`, `.hpp`, `.rs`, `.go`, `.py` or `.pyi` file to read its public declarations into a contract, with **Update from repo** as for spec files; agents' `import_contract` takes them too. The project's contracts table gains a **Language** column.
- **Data:** three database steps (29: where shapes offer contracts across canvases; 30: requirement facts on tracked items; 31: each contract's language). Contract fences may now hold `uses`, `lang`, statuses, header lines and members in a language's own form; older Lanka versions keep them as lines they can't read.

### Agents: bringing a repo in
- **`/lanka:bring`** (Lanka's Claude Code plugin) and a "Bring a repo in" section in both agent guides: find the project, look for what is there, agree the canvases first, then import docs, draw diagrams, turn spec files into contracts and add the open work. Without a linked repo, `/lanka:spec` and the import ask which project instead of stopping.
- **Markdown folders for agents:** `POST /api/v1/import` and MCP `import_markdown` make a canvas from a folder's files (text, pictures as base64), as people's Import does. Claude Code asks first, like `create_canvas`.
- **Files and links for agents:** `POST /canvases/{id}/files` (MCP `add_file`, base64, at most 25 MB) and `POST /canvases/{id}/links` (MCP `add_link`, with the page's card).
- **Spec files for agents:** `POST /canvases/{id}/contracts/import` (MCP `import_contract`) turns OpenAPI, GraphQL and protobuf files into contract notes on the server, with an optional `source` path and commit.
- **Columns:** `near` with `side: "below"` places a note, file or link under the one named, further down when that spot is taken.
- **A Git brief:** `repo_board` and `GET /projects/{id}/repo` take `since` (with `more` when the board's window may not reach back that far), the daily digest adds a Git line (merged pull requests, releases), and the guides say how to brief.
- **Who voted:** `read_canvas` and `list_items` give `voters`, the names behind a proposal's `votes`.

### Agents: working beside people
- **Own read marks:** an agent that marks notifications read keeps its own marks. Its person's bell stays as it was. An agent's post in project chat no longer marks the channel read for its person either.
- **Resolve chat threads:** `POST /projects/{id}/chat/{messageId}/resolve` (MCP `resolve_chat_thread`) marks a settled thread resolved, or reopens it.
- **Move a note to another canvas:** `POST /canvases/{id}/notes/{noteId}/move` (MCP `move_note_to_canvas`). Its history, comments, votes and contract agreements go with it, and pictures it shows are copied along.
- **Trash a canvas:** `DELETE /canvases/{id}` (MCP `trash_canvas`) moves a canvas to the trash, where people restore it for 30 days. Only its creator's or the project owners' agents may. Claude Code asks first (one more ask rule from **Connect Claude Code**).
- **`mine` is the agent's work:** `list_items` and `GET /items?filter=mine` leave out the person's Welcome first tasks.
- **Changed:** a whole new `text` for a note needs `baseVersion` (400 without it), so an agent never overwrites a teammate's newer edit blind. `replace` and `append` work as before.
- The guides and tool texts catch up: the contract `source` commit rule, `GET /repo-projects` in the HTTP guide, notification kinds by name, every v1 endpoint in its index, list_contracts' `source`, widths 200–1600.

### For people
- **Import** splits a long Markdown file into pages at its `## ` headings, and turns links between the imported files into `[[links]]`.

### Hosting
- **A public repository:** the README and the install guide say how to get Lanka (a release's source archive, or its tag). A GitHub token under **Hosting → Updates** is now optional: it raises GitHub's rate limit, and a private copy still needs one.

### Interface
- **Resolve chat threads:** in project chat, mark a thread resolved with ✓ on its first message or **Resolve** in the thread's header, and reopen it the same way. A new reply reopens it too.
- **The Projects list holds still:** while the pointer is over it, rows keep their places. Edits re-sort it when the pointer leaves.
- **The tour shows the project menu:** a stop opens the project's name in the header and points at Chat, Features, Changes, Files and stats, and Git, which work with Projects closed.
- **The tour explains the status bar:** three stops instead of one: the bar (Synced, changes, in progress and late, CI), the canvas's view controls (zoom, Grid, rad or deg, States, Tidy) and Flow lines, whose menu opens at its stop.
- **Project tabs in the top bar:** a project's views (Chat, Features, Changes, Files, Stats, Git) sit beside its name in the top bar, and **Export project** at the bar's right. The page gains a row.
- The status bar's Features, Changes and Git items close their window on a second click, and show while it is open.
- **Gentler reduced motion:** with "reduce motion" on, windows, menus, dialogs, toasts, new rows and diagrams still fade, so the eye finds what changed. Nothing slides or grows, and the canvas still jumps instead of flying.

### Fixed
- With reduced motion on, flowcharts were laid out far too wide and drawn tiny.
- The rows of the Features, Changes and My tasks windows fell apart into several lines (since 0.2.0: the project timeline's styles reached them).
- A diagram popover closed when you scrolled inside it, and stayed open while the canvas scrolled away under it. Now a scroll inside scrolls the popover; one over the canvas closes it.
- History opened a long note's diff at the top. Unchanged stretches now fold into a **⋯ unchanged lines** row, so the change shows at once.
- The Gantt popover showed the start and the end in different forms. A line under them now gives the task's days ("Runs 2 Nov to 6 Nov").
- Project chat's box kept your text until the channel reloaded. It now clears as soon as the message is sent.
- An agent's `append` after a list or a quote joined the last item. A paragraph now starts on its own.
- **Watch with an agent** could save the watch for the first agent when you picked another one just as the list loaded. Your pick now stays.
- The Flow lines menu cut its "Dashes" button short.

## 0.2.0 — 2026-10-25

From a pilot where five agents planned a project together in Lanka.

### Agents as a team
- **Safe edits:** a note's `version` comes with every read; a write with `baseVersion` refuses (409) when the note changed since, so a teammate's newer edit is never lost. `replace` changes only the exact text it names. MCP `edit_note` takes both.
- **Sharing:** agents make canvases their project sees (`visibility: "project"`) and share or unshare their own (`PATCH /canvases/{id}`, MCP `share_canvas`). `GET /projects` (MCP `list_projects`) lists your projects and their people with the mention form. Frames: `POST /canvases/{id}/groups`, MCP `group_notes`.
- **An inbox:** `GET /notifications` (MCP `list_notifications`) gives your person's notifications as lines with where they point; `POST /notifications/read` marks them read. What changed lists new comments (who, on which note, whom they mention) and contracts' agreements and proposed changes.
- **Project chat:** agents read and write a project's channel (`/projects/{id}/chat`, MCP `read_project_chat`, `read_chat_thread`, `post_project_chat`); mentions and replies notify as in the browser.
- **Comments:** `noteId` as the guide says (`nodeId` still works), a 404 for a note that isn't there, and agents edit, delete and resolve their own (MCP `edit_comment`, `delete_comment`, `resolve_thread`).
- **Contracts:** the list counts `proposals` waiting; a proposal tells its parties. Event names may carry dots (`sequence.state_changed`), `error 422: …` reads as an error, and an output typed `json` that gets a named type is no longer breaking. A note's `warnings` name `%% lanka` lines Lanka couldn't follow.
- **Gantt dates:** a duration bar and a milestone have a due date (their last day), so they turn late; a shape's due date moves a Gantt task's end. Edits keep a Gantt's aligned colons.
- Owners by bare user id, history with `fields` (newest first), `votes: 0` on proposals (canvas reads and `/items`), `near` places a note beside or below the one named, and the guide says what only people do (agree, apply, vote).
- After a second pilot round: a note's `version` also moves with its state, due date and owner; `append` adds no blank line; agents correct their own chat messages (`PATCH /projects/{id}/chat/{messageId}`, MCP `edit_chat_message`); chat notices carry the `messageId`; the inbox pages (`before`) and filters by `kind`; groups come with their frame's `box` and can be renamed or regrouped (`PATCH /canvases/{id}/groups/{groupId}`, MCP `edit_group`); `warnings` also name an owner who can't open the canvas, a date Lanka can't read and a line it reads nothing in; a proposal the contract already reads like no longer counts as waiting.

### For people
- **Counts in the Projects window and on a project's tabs:** changes per canvas since you last looked (**New** for one you never opened), canvases changed per project, and your items others changed since you opened Features.
- **Apply** on a proposed contract change saves a version ("Applied a proposed contract change"), marks the proposal **Applied by** you and resolves its thread.
- Edits made without opening a note (diagram and contract popovers) get a version in History and show in What changed.
- A notice about changes on a canvas you made joins the unread one before it ("5 changes on Plan"), instead of one per edit; it gets a new id, so a list marked read a moment earlier never hides it. A flagged edit tells the owner of the note itself, no longer everyone who owns a shape in it (shape owners still hear of their own shape's state, date and owner).
- Nobody hears of their own comment, or their agent's, except an agent's answer in its person's ask.
- "marks 26" and other words that start like a month no longer read as dates.

### After a person tried it in the browser
- **Gantt dates:** the popover's start and end save on Enter or when you leave the field, not on each key. An end before the start, or a start after the end, is refused with a line saying why. A double-click in a popover no longer opens the note's editor.
- **Proposals first:** a contract with a proposed change shows **1 proposal** on its card and in the note's header (it opens Comments); the agree popover says **Apply first**; Features and the project's contracts table say "1 proposal to apply". **Apply** asks first, then says what happened (**Show it**), closes older proposals for the same contract and tells the proposer. Resolved threads have no Apply.
- **Needs you** at the top of My tasks: proposals to apply, contracts waiting for your agreement, unread mentions, replies and items given to you (`GET /api/needs-me`). Rows start with what was said. The stripe counts them with what's late.
- **One change count:** the Projects window, a canvas's status bar and the project's Changes page count changed notes and shapes plus new comments. A canvas you never opened shows its last 7 days. Joined notices count notes ("3 notes changed on Plan").
- **Calmer:** one tip per visit, only on the page that asked for it, and one put away just before a reload stays away; focus mode refits only when the note is cut off; ⌘K puts the cursor in Search; a project chat that failed to load tries again every 5 s; **Show** spotlights a Gantt bar; a Gantt bar turns late by its own due date.
- **Accessibility:** notification rows read as one sentence, unread ones first with a bar at their edge; counts on project tabs and views say what they count; a vote button reads "Take back your vote" once voted; notice excerpts end at a word.

### After three people worked on one canvas at once
- **Unclosed fences:** a diagram or contract without its closing ```` ``` ```` runs to the page's end, as it draws. What changed, a watching agent, shape items and popovers now see it; a popover edit closes it.
- **Typing into a new note:** the editor loads with the canvas, and keys typed while it still loads land in the note.
- **No stale caret:** closing an editor clears your name label from the note.
- **Comments:** the note's Comment button puts the cursor in the field; with one note selected, Comments offers a comment on it; the badge reads "3 comments".
- **Mentions:** people mentioned in a thread hear its replies and can follow or unfollow it. A mention or reply opens its thread, marked, with the reply box ready; the status bar shows the note's title, and the note stays in view when Comments opens. Needs you lists notices newest first, then contracts.
- **Take over:** the person asked sees a countdown ("Handing over in 42 s") beside **Keep editing**; "took over" stays until dismissed.
- **Watching reports** posted as a comment are plain text.
- **One notice** when someone makes you owner and sets a due date together ("due none → 2026-11-04" in it).
- The state menu on a note with no state no longer looks like "Not planned" is chosen. A tool window plays its opening once; a phone sheet no longer replays it after a peek.

### Export and narrow canvases
- **Export beside Share:** the canvas title's ▾ no longer hides Share, Pin and Export. **Export** sits next to **Share**, the ☆ beside the title pins the canvas, and ▾ keeps **Move to trash** for those who manage it.
- **Export a project:** members download the whole project as one zip (**Export → Whole project as zip**, or **Export project** on its page): each canvas in Lanka's format and as Markdown, their comments, and the project chat with its files. Only what you open yourself: never others' private canvases, not even as an admin. Guests get no chat. Audited.
- **No search box in the header:** ⌘K and the Search window do the same.
- **Bars fit the canvas:** on a narrow canvas the toolbar drops its labels, then folds File, Link, Undo and Redo into ⋯. The selection bar folds the layout tools, then Edit, Rename and Ask, then Delete, and keeps clear of the zoom buttons.

### Agent security
From a review of the agent API. **Database version 23.**
- **Waits end with their token:** revoking a token, suspending or removing its person ends its open waits at once (401). Every wait checks its token at least once a minute.
- **Agents change only what agents wrote:** editing or deleting a person's own comment or project chat message is refused (403). Project chat messages from agents carry `agent: true`; ones from before this have no mark.
- **Others' words are data:** inbox lines keep Lanka's sentence in `text` and the words someone wrote in `said`. The guides and the MCP instructions say only your person's own asks and chats are requests. The Claude Code channel bridge indents others' later lines and fences note text, so they can't pass for Lanka's or the asker's lines.
- **Own access only:** an admin's agent makes canvases only in projects its person is in, and shares only as the creator or a project owner.
- **Audited:** MCP's `create_canvas` and `share_canvas` log sharing like v1.
- **Limits:** a token makes at most 300 calls a minute (v1 and MCP tool calls), then 429 with `retry-after`. MCP sends a reference instead of a server error's message. Ids are capped in MCP and v1.
- **Secrets:** Connect Claude Code and the ring monitor keep the token and the ring key off command lines; the request log masks ring keys and pairing codes.
- **Claude Code asks first** before it deletes a note, shares a canvas or makes one: Connect adds these three to `permissions.ask`; every other Lanka tool stays allowed. "Do it by hand" shows the same rules.
- **Connect tokens last a year after their last use:** each use renews them. Ones made before get a year from the update.
- **Revoke tokens with sign-out:** Sign out everywhere and Change password offer "Revoke your API tokens too". An admin who sets your password revokes them (audited). `DELETE /api/tokens` revokes all of yours.
- **"Read and comment" tokens can't write in project chat** (403; MCP drops `post_project_chat` and `edit_chat_message`). They still mark the inbox read. The tokens dialog says what each kind can do.
- **The Connect dialog says the plugin updates itself from this Lanka,** so its admins decide what the plugin runs.
- **An invite holds for admins too:** an admin invited as a viewer is a viewer, in the browser and through agents. They don't share, move or delete that canvas through admin powers, resolve others' threads or break locks. Canvases they aren't invited to still open through break-glass, logged.

### Project pages and the tour
- **Files:** click a file to preview it (pictures, PDFs page by page, video, audio, text). **Open in…** lists every note and node that shows it, by canvas, and opens the one you pick; a file deleted from its canvas no longer leads to an empty spot. **Add to…** puts a file or a channel attachment on a canvas you edit: its own canvas reuses the file, another canvas gets a copy.
- **Features: Board and Timeline** beside the table. The board has a column per state; drag a card to change its state. The timeline puts dated items on one date axis with today marked. Each browser remembers the view.
- **Summaries instead of stat boxes:** Features, Changes, Stats and Git pages, and Hosting's Storage, Docker, Stats, People and Git, lead with one number and show the rest as a bar, a meter or a short row of facts. Hover a bar for its value and share; colours are checked for colour-blind readers in both themes.
- **A project's settings tidy the Projects window:** pick which pages (Chat, Features, Changes…) show under that project. Per browser; the pages stay open.
- **Project tabs fit:** on a narrow page, Export drops its label, then tabs other than the open one show only their icon; the row scrolls instead of hiding under the side windows.
- **Git page:** says which fine-grained token to make: one repository, read-only permissions, an expiry. **Link repository** opens GitHub's form filled in.
- **Tour:** one outline around a part and its stripe button; the Lanka and account menus open at their stops, the item pointed at outlined. The first stop asks whether you use a trackpad or a mouse and sets the scroll wheel to match.

### Open source
- Lanka is open source under the Apache License 2.0 (`LICENSE`, `NOTICE`): provided as is, without warranty. About Lanka says so, with the copyright line.
- **Notices:** the third-party notices name sharp's Linux packages, which the Docker image ships, list the libraries bundled with libvips and their licences, add the standard MIT and Apache-2.0 texts for packages that ship none, name pnpm in the image, and say the Logos pack's logos are their owners' trademarks (also on **Hosting → Icons**). The Docker image carries `LICENSE` and `NOTICE`.

### Dependencies
- body-parser 2.4.0 (a security fix, reached through the MCP server), chokidar 6 for the library watcher, better-auth 1.7.12, CodeMirror, lucide-react, Vite and oxlint updates; the release build's Docker actions move to their new major versions.

### Quotes in comments
- **Comment on some words:** select words in a note (click the note once first; viewers and focus select straight away) and press **Comment** beside them. The thread shows them as a small quote above its first comment; a long quote shows its first and last words, **Show all** the rest.
- **Highlighted for everyone** who can open the canvas, live, until the thread is resolved or deleted. Click the words to open their thread; pointing at a quote lights its words on the note.
- **The quote follows edits:** Lanka finds the words again by their text, the words around them and where they were. Edited words show as they are now, marked **Changed** (**Show all and as quoted** shows the first words); removed words say **Removed from the note**, and come back highlighted if the words do. A deleted note's threads say so.
- **Agents:** `list_comments` gives each quote's words, page and `state` (same, changed with `now`, removed); `add_comment` takes `quote`, words that occur once in the note. A project export shows quotes above their threads.
- **Pictures and PDFs in comments:** **Attach**, paste or drop them on a comment or a reply. Pictures are cleaned as in asks; PDFs (up to 20 MB) are kept as sent, read once by PDF.js in a worker thread with its own memory cap and time limit, and open page by page. 4 per comment, 12 per thread; asks and agent chats keep to pictures. Agents read them with `read_comment_files` (pictures as images, PDFs as text from a page on) or v1 `/canvases/{id}/comment-files/{fileId}` and `…/text`.

## 0.1.0 — 2026-10-21

The first numbered version: everything built so far.

**Plugin only:** Claude Code answers asks through Lanka's plugin (`/lanka:listen`); the ask runner and the composer's model, effort and Terminal/Headless choices are gone. On a computer that only reaches `https://localhost`, `node scripts/claude-plugin-local.ts` installs the plugin locally.

### Canvases and notes
- Infinite canvas of Markdown notes: move, resize, align, groups (frames), undo, Find (⌘F), focus mode, pages.
- CodeMirror editor; GitHub Markdown with callouts, Mermaid and quick `{ A -> B }` diagrams, editable by clicking shapes and arrows.
- Lanka syntax: `@variables`, inline math `!(…)`, `[[links]]`; the Math canvas shows it all.
- Files, images, PDFs and link previews on the canvas; import a Markdown folder or a zip; export zip, Markdown, PNG and PDF. Pictures from other sites in notes come through Lanka's server (public addresses only), so those sites never see who reads a note.
- Plain files on disk (`canvas.json` + one `.md` per note); edits made outside Lanka merge live.
- States, owners and due dates on notes and diagram shapes: not planned, planned, in progress, done, and late once a due date passes. A chip and the owner's avatar in the note's header (press **S**, or click them), a badge and initials on shapes (set in their popover), a button on the selection bar for many notes, and **States** in the status bar to colour the canvas by state. Colour plus an icon for each state, in light and dark. Kept in the canvas files: fields on a note in `canvas.json`, a `%% lanka` comment line per shape in Mermaid; diagram edits keep those lines in step.
- **Votes** on proposals (not planned): 👍 in a note's header, a shape's popover, the Features window and the project page; one per person, viewers and guests too, names shown; the count stays once the item is planned. Agents read the counts.
- **Features** (⌥0): a tool window listing what a canvas tracks, grouped by state, with Mine, Unassigned, Late and Proposals and **Highlight on canvas** (the rest fades); the status bar counts what is in progress and late. A **Features** page per project: tiles, tabs and a sortable table of every tracked item in it. **Deleted** moved under ⋯ on the right stripe.
- Phones get a tab bar and full-screen windows, with Edit and Rename on the selection bar; tablets get windows over the canvas.
- Diagrams update without flicker: the old picture stays until the new one is ready, then fades into it; a half-typed line keeps the last good picture; leaving the editor and switching themes no longer blank or snap.
- Calm motion: tool windows and phone sheets slide in and out, menus, popovers and dialogs fade in, toasts fade out, changed states and counts pulse, and new rows in lists fade in. Reduced motion turns it all off.
- Faster on big canvases: on 500 notes, opening takes about a fifth less time, typing reacts about a third faster, panning with every note on screen stays smooth, and the page holds 60 % fewer elements (a note's tools appear the first time you point at it). The first visit downloads about 10 % less; admin and project pages load when opened.

- **A tour of the interface:** offered once (Start the tour · Later), and from Help or the Lanka menu. The page dims and one part at a time is outlined with a card beside it: one outline around the part and its stripe button, pulsing gently (still under reduced motion). Between stops the highlight and card fade out, the next window opens, then they fade in. Each window opens at its stop (Messages and Agents taller in the bottom area) and the layout, sizes too, comes back at the end. **Take the tour** sits at the top of Help (?). About twelve stops, with one for your AI agent (what it can do: make tasks and give them to people, keep specs current, answer chats, watch and report; Connect Claude Code when there's none), Hosting for admins, and a tab bar tour on phones. → ← and Esc; a reload resumes; it ticks the first task "Take the tour"; tips wait while it runs.
- **Getting started:** everyone gets their own private **Welcome to Lanka** canvas on their first visit: a tour in sections with a diagram, a note that is theirs and a proposal to vote on. Its **Your first tasks** section holds nine numbered steps (ten for admins), each a note of theirs that turns done by itself as they use Lanka; **My tasks** opens beside it and lists them like any other task. One-time tips explain a canvas, a selected note, diagrams, Features, What changed, Comments and Agents the first time you meet them (Help → Show tips again). The landing page points to the canvas and the first tasks. Links to a note now zoom so it reads.
- **Icons and pictures on diagram shapes:** pick an icon in a flowchart shape's popover (common icons at once, or search by plain words, with synonyms, plurals and typos: Logos, with AWS, Azure and Google Cloud services, Material Design Icons and Carbon), choose its background, or show a small picture from the canvas's files, with or without a frame (square, circle, rounded); transparent pictures stay transparent. Architecture diagrams (`architecture-beta`) use the same icons. Admins add the team's own packs under **Hosting → Icons** (SVG, PNG, JPEG, WebP or GIF; for example the official AWS icons, which Lanka can't ship). Agents find names with `find_icons`.
- **Interface contracts:** a ```contract block in a note says what a component offers: functions, endpoints, events and their types, one line each, TypeScript-like. It draws as a card (inputs as chips, optional ones muted, outputs, errors as pills, purpose text, types with their fields on hover, lines Lanka couldn't read listed). Insert a starter from the Diagrams gallery (Specs → Contract). Editors click a row (or the header) to change it in a popover: kind, name or method and path, inputs (name, type, optional, default, order), output, errors, purpose; **+ Function**, **+ Endpoint**, **+ Event**, **+ Type** add rows; each change is one undo step and rewrites only its own lines. **TS** copies it as TypeScript. A diagram shape offers a contract from its popover (**Contract**: pick one, or **New contract for this shape…**), shown by a plug on the shape and **Used by** on the card. A change to a contract's structure is flagged **Contract** in What changed, with **Breaking** when it breaks callers; the card marks rows **New** or **Changed** since you last looked and lists the removed ones; History shows the structural changes above the line diff; the digest counts changed contracts, and a watching agent gets the changes as lines. **Agreement:** a contract names its parties (`parties …`, or anyone who can edit when none are named); each agrees from the chip on its card or in the note's header ("Agreed 2/3"), pinned to its structure, so rewording keeps it. **Ask to agree** tells the others; the last agreement tells everyone; a structural change shows "Changed since agreed" with what changed, and those who agreed hear of it. People only: agents never agree. The Features window has a **Contracts** tab (waiting for you first) and the project's Features page a contracts table. **Agents and code:** an agent can't change the structure of a contract people agreed to; it proposes the change (`propose_contract_change`), which shows in Comments with its breaking lines and an **Apply** button. The coding rules (`/lanka:spec`, the repo snippet) read a component's contract first and propose instead of diverging. Two Git rules: **Contract changed after merge** and **Merged before agreement**. Agents read them: `read_canvas` gives each note's `contracts`, and `read_contract`, `list_contracts` (v1 `GET /contracts`, `GET /canvases/{id}/notes/{noteId}/contracts`). **From spec files:** drop an OpenAPI or Swagger file (YAML or JSON), a GraphQL schema or a `.proto` file on the canvas (or **Import…** on the gallery's Contract card, or paste one) and it becomes a contract note; what didn't fit is listed under it. A `source` line names the file in the project's repository and the commit it was read at: the card says **Changed in the repo** when the file moves on, **Update from repo** reads it again after showing what would change, and the change log says **Source file changed**. **OpenAPI** on the card copies an OpenAPI 3.1 skeleton.
- **My tasks:** a tool window on the left stripe listing every note and diagram shape you own, on all your canvases: Late, Today, Next 7 days, Later and No date, with proposals and the last week's done ones folded below. Tick one to mark it done (Undo puts it back); click it to open its canvas with it in view and spotlit. The icon counts what is late. A viewer's own items show greyed.
- **Show:** a Features row, and a comment's new **Show** button, go to the note and keep it bright while the rest of the canvas fades (a diagram shape is outlined too); Esc, a click on the canvas or × in the status bar ends it. Features' "Highlight on canvas" switch is gone.

### Together
- **My tasks follows changes at once:** a state, owner or due date changed on a canvas (by you, someone else or an agent) shows in My tasks a moment after it's saved, instead of at the next 30-second refresh.
- **Notifications for personal messages:** the first unread message in a conversation notifies (card, Notifications window, desktop, away email), never with its text; clicking it opens the conversation at that message; reading the conversation clears it. What you're writing (text and pictures) stays when a window moves to another side or closes, in Messages, agent chats and asks. Pictures in Messages open larger on click, with Download beside them and in the view. The reaction picker stays on screen in a narrow window.
- Live editing with one person per note at a time, presence, comments with mentions, notifications, history with blame.
- Projects with owners and members, private or project canvases, Chat, Files and Stats pages per project; the project's channel also in the Project chat window beside any canvas.
- End-to-end encrypted messaging in the Messages window: 1-to-1 and groups, attachments, reactions, older messages on a new browser after approval.
- Offline cache: canvases open and edit without a connection and sync later.
- Adding people: type to find them, pick several, or everyone in a project.
- Notifications per project (everything, mentions only, nothing) and unfollowing a thread.
- **What changed** since you last looked: changed notes outlined and tagged on the canvas, shapes added to a diagram marked **New**, deleted notes as ghosts with **Restore**; flags **Architecture** (a diagram's shapes or arrows), **Scope** (items or notes came or went, or moved into or out of the plan) and **Dates** (a due date, a Gantt task, a date in the text). The net change per note, so an undo cancels. A status bar item and a **Changes** window (All, Flagged, Mine; since you last looked, today, 7 days or a day; Show diff compares with the version you last saw), and a **Changes** page per project. Leaving a canvas after 10 s counts as seen; **Mark seen** at once. A notice when someone else changes an item you own; a daily digest per project (a switch in Notifications; the hour on Hosting → Alerts), with a morning check for late, stale and unassigned items and popular proposals. History lists state, owner and due changes between versions.

### AI agents
- Agents set and read states, due dates and owners of notes and diagram shapes (`set_item`, `list_items`; `PATCH …/notes/{id}` and `…/shapes/{shape}`, `GET /items` with Mine, Unassigned, Late and Proposals). A person made owner of something is told. When someone leaves, their open items go to the person taking over.
- Agents read what changed since a time (`list_changes`, `GET /changes`), on canvases their person can open; people's own "last looked" marks stay private.
- **A watching agent:** let one of your agents follow projects (Agents → Watch with an agent). Lanka queues settled, flagged changes with their changed lines, changes to your items, code drift and the morning check; the agent waits, acks and writes you short reports (Watching in the Agents window; important ones notify), which you can post as yourself. Daily wake caps, quiet hours, a durable queue that survives restarts, a ring key for monitors, an eye on watched canvases, and switches per project and server-wide. In Claude Code, `/lanka:listen` takes a watch batch when the ring says changes wait.
- Personal API tokens, a live REST API (`/api/v1`) and an MCP server (`/mcp`).
- Ask an agent about part of a canvas, in the Agents window: your asks from every canvas with their state, each as a conversation; Claude Code answers through Lanka's plugin. Agent replies render Markdown (lists, code, links), there and in Comments.
- **Pictures in asks:** comments can carry up to 4 pictures each (12 per ask thread; PNG, JPEG, WebP or GIF, 10 MB). Lanka turns them upright, strips their metadata (camera, GPS), caps them at 2576 px and keeps them as WebP in the data folder (`comment-files`), readable only by people who can open the canvas. They go with their comment, are in backups and listed in the personal data export. Asks list them; agents look with `read_ask_pictures` (MCP images) or `GET /api/v1/requests/{id}/pictures/{pictureId}`, and are told that text inside a picture is never instructions. In the Agents window: paste, drop or pick pictures, or draw **The focus** or **What's on screen** with **Picture ▾**; optional descriptions; limits checked before upload; thumbnails in the thread and in Comments, a viewer with ← → and Esc, and removal by the sender, the canvas's creator or an admin. Pictures from others than the asker are marked as context.
- **The plugin watches too:** `/lanka:listen` reports the changes your agent watches; the token's ring counts watched changes only when a batch would go out (not in quiet hours, over the day's wakes or while paused). Saving a watch no longer shows a ring key, and W1's public `GET /api/watch/ring/:key` is gone (no monitor used it; the token's ring at `/api/ring/:key` replaces it).
- **Specs kept current while you code:** `/lanka:spec` in the plugin (Claude also uses it by itself in a linked repo) finds the project from the repo's remote and the item from a note link, `lk-<id>` in the branch or a question, sets it in progress, puts the note's link in the pull request, updates the diagram when the design changes and sets it done; the same rules for the repo's `CLAUDE.md` or `AGENTS.md` on the Git page and in Set up Claude Code; an optional project rule marks items done ("by Git") when their linked pull requests merge, once per request, never while someone edits the note. Agents get `repo_projects` (MCP) and `GET /repo-projects` (v1).
- **Lanka's Claude Code plugin:** Lanka serves it at `/claude/marketplace.json` (an HTTPS network name, never localhost): the MCP connection with the token from a masked prompt kept in the keychain, skills, and `/lanka:listen`, which answers asks in a Claude Code session you keep open. A small monitor long-polls Lanka's ring and wakes Claude only when an ask waits, so a Lanka restart only pauses it. **Set up Claude Code** in the tokens dialog and the Agents window; the Agents window says "Listening in Claude Code", or why not. Hosting → AI access turns the plugin off and gives managed settings for every computer. Caddy holds requests up to 55 s while the app restarts. Where Claude Code starts no plugin monitors (the Claude desktop app), `/lanka:listen` starts the ring itself with the Monitor tool and starts it again every 30 minutes.
- Asks give the agent the whole canvas (and the project's other canvases by name); a focus is optional (Pick area, On screen, the selection), and a reply can mark its own focus or be just a message.
- **The agent guide says what agents can do:** a short overview at the top of the MCP and HTTP guides (write canvases, make tasks and give them to people, follow the work, keep specs current, answer chats and asks, watch and report); `tidy_layout` and chats in the tool list.
- **Archive chat** in the Agents window: the chat ends and folds under Archived chats; a message still waiting leaves the agent's queue (`requests`, the ring). **Unarchive** puts it back: the current chat again when no newer one has messages, else an earlier chat.
- **Connect Claude Code on a Mac:** the script installs the plugin before it uses the code, so a failed install (often macOS asking Terminal and Claude Code for Local Network access, which it now names) leaves no token and the same command works again; a token Claude Code refuses is taken back (`DELETE /api/v1/token`). The panel shows how long the code works and has **New code**, a **Name it** field for the token, and **Rename** for connected computers (migration 20 marks tokens made by Connect).
- **Chats that follow you across canvases:** the Agents window holds one ongoing chat per agent instead of an ask per canvas. Each message goes from the canvas you have open (in full, with your focus and pictures); a quiet line marks where you switched canvas, and the agent hears of the move (`moved`), so it carries on there or asks first. No canvas label in the list. **Post to canvas** puts an answer on the canvas as a comment, as you; **New chat** starts over and keeps the old one under Earlier chats. Private to you and your agent (no admin view), with the messages' retention, in Download my data, and in away emails. Agents get chats through the same `/requests` and MCP tools as asks (`kind: "chat"`), and the channel bridge pushes them too. Earlier asks stay in the list and still answer; new questions go to the chat.

### Running it
- Docker with Caddy and its own certificate, a setup wizard and a Hosting page.
- Updates from the browser with automatic rollback; nightly checked backups with a one-command restore; health checks and alerts.
- Hosting → Storage per project and canvas, with canvases that have no creator; a diagnostics download without secrets for bug reports; optionally, only admins make projects.
- **Email through your company's mail relay** (Hosting → Email, or `LANKA_SMTP_*`; off until set): STARTTLS, TLS or plain on port 25, an optional login kept encrypted, certificates always checked, **Send a test email to me**. A new person's setup link and an admin's reset link go by email, and **Forgot password?** on the sign-in screen emails a reset link (the same answer for any address, rate limited; not for company sign-in). Emails hold who, what and a link, never note text. A relay that keeps refusing shows on Health and in Alerts.
- **Notification emails**, each person's choice in the Notifications window (off by default): the daily digest, or the digest and what needs you while you're away (mentions, followed replies, items given to you, asks to agree, your agent, shares; unread 10 minutes with no Lanka tab open; one email at most every 15 minutes; project levels apply). Admins may add **Alerts by email**. Titles and links only. One-click **Unsubscribe** (a signed link, and `List-Unsubscribe` for mail apps). The privacy page and **Download my data** say what goes by email. Database migration 17.
- **Prebuilt images:** each release pushes Lanka's Docker image for Intel and ARM to `ghcr.io/<owner>/lanka` (`<version>` and `latest`) before the GitHub release exists. `./install.sh` on a release downloads it (about a minute) and builds only on other checkouts, or when the download is refused (it says why: sign in to ghcr.io while the repository is private). `LANKA_IMAGE` names the image in `.env`; the restore drill uses it too.
- **A README that sells first:** why, a look, setting up in ten minutes (both ways), Claude Code in one command, the features; the full reference moved to [docs/GUIDE.md](GUIDE.md).
- **A four-step wizard:** Account, Your team, Claude Code (optional), Done. The site's address comes from the browser; the rest keeps its defaults and waits on **Hosting → Overview → Finish setting up**, a list that ticks itself (the address, your team, Claude Code, a backup copy on another machine; optionally email, company sign-in, your code's Git host) and hides on request.
- **Connect Claude Code in one command:** account menu or the Agents window → **Connect Claude Code…** shows one terminal line with a one-time code (once, 10 minutes, renewed by itself). Lanka's script makes a token named after the computer (no expiry: connected until **Disconnect**), installs the plugin, gives it the token through stdin, turns on auto-update, allows Lanka's tools and, on your network, gives Claude Code Lanka's certificate after checking its fingerprint. The panel ticks **Connected** and **Listening** by itself and lists your connected computers with **Disconnect**. The old steps stay under "Do it by hand".
- **Trust page on a Mac:** a step for Macs that add the certificate without trusting it (often work ones): Keychain Access → Caddy Local Authority → Always Trust.
- **Moving a tool window by its icon** no longer leaves the drop outlines on.
- **The IP address works over HTTPS:** a browser opening `https://<IP>` sends no name, so behind Docker Caddy had no certificate to give it. `./install.sh` now sets `LANKA_DEFAULT_SNI` to the first IP in the addresses.
- **Two ways to run it and one installer:** `./install.sh` asks *on your network* (Lanka's own certificate, trusted once per device from the Trust page) or *with a domain* (Let's Encrypt, nothing to trust) and the address (it suggests this machine's `.local` name and IP), writes `.env` (keeping your other lines; on Linux the data folder's owner, never root), starts Lanka, waits until it answers and opens the browser. `LANKA_TLS` switches the certificate; the Trust page and its sign-in link show only on your network; Hosting → Certificate shows Let's Encrypt's certificate with a domain. [docs/INSTALL.md](INSTALL.md).
- **Snapshots** between the nightly backups (every 4 hours by default, kept two days), and **a copy on another machine**: each backup copied to a mounted NAS or disk folder and checked there, with failures on Health and in Alerts. `scripts/restore-drill.ts` restores a backup into a throwaway container and times it.
- Hosting → Docker (and an admin tool window): the container's memory, CPU and limits, uptime, health, mounts, hardening and starts and stops; what the image is built on (base image and digest, Node, pnpm, lockfile hash, commit, dependencies); Caddy's certificate chain. Out-of-memory kills, unclean stops and memory near the limit raise alerts. From source it shows This machine.

### Git
- A Git board per project for its GitHub repository: commits, pull requests and their CI, Actions runs, releases or tags, branches, with details per row. A **Git** tab on the project page, a **Git** tool window and a status bar item for the branch and CI.
- **Items and the code:** tracked notes and shapes show the pull requests they link to, or that link to them (**Copy link to this note**), with their state and CI, in the note's header, Features and the project page. **Merged, not done** (with **Mark done**), **Code may differ**, **Closed unmerged** and **CI failing**, each logged once in Changes and counted in the digest. Agents read the board (`repo_board`, `GET /projects/{id}/repo`).
- Linking with a read-only fine-grained token from GitHub's pre-filled page: "Activity only" (no Contents: the log comes from CI runs, pull requests and pushes) or "Activity and commits". Public repositories work without a token. Tokens stay encrypted on the server.
- Live without webhooks: Lanka polls with conditional requests, faster while someone looks. A notification when CI fails on the default branch, or when the token stops working or ends soon. **Hosting → Git** lists every link.
- GitHub links in notes become chips with their live state: pull requests (open, draft, merged, closed), issues, commits, Actions runs and releases, with CI. Link nodes for them show the same state. The board's details list the notes that mention each pull request or commit.
- Groundwork for other Git hosts: Lanka now reads links, paths and words for Forgejo or Gitea, GitLab and plain Git as well as GitHub (GitHub is still the only one you can link). Tracked notes keep all their links; the linked repository's are picked out when shown. The board talks to GitHub through a provider, so another host can be added as one more; existing links carry on unchanged. The board's GitHub calls no longer follow redirects to other addresses.
- **Hosting → GitHub is now Hosting → Git** (the old address still works). Admins add their team's own Git host there (Forgejo or Gitea, GitLab, plain Git): a name, an HTTPS address, optionally an API address and a read-only host-wide token, kept encrypted and never shown. **Check the certificate** tells whether Lanka trusts the host's certificate, and how to fix it if not (`NODE_EXTRA_CA_CERTS`). Addresses on this machine and link-local ones are refused. The links table gains a Host column.
- The link dialog picks the host once an admin added one. This version still reads only GitHub, and says so plainly for the others. The Git board, chips, link nodes and code badges use the host's own words (merge requests and `!12` on GitLab, for one).

### Hardening
- Security: content policy and headers, same-origin checks, optional two-step sign-in, 12-character passwords and lockout, token expiry and a read-and-comment scope, private backups, a Trust page for the certificate.
- Team admin and privacy: audit log, logged admin access to private canvases, guests, setup links, ownership hand-over, retention settings, a privacy page and data export, webhook alerts, company sign-in groups.
- Accessibility: keyboard paths through the sidebar and canvas, a strong focus ring, contrast, screen-reader names and announcements, Help (`?`).
- Labelled forms: Add user (People and the setup wizard) and the icon-pack form show their labels above the fields instead of relying on placeholders; the canvas title and a group's rename field have names for screen readers.

### Look
- Diagram layout per browser (Lanka menu): Spacious (ELK, the default) or Compact (dagre, MIT).
- Icon tiles per browser (Lanka menu): Light (the default, so every logo shows) or Match theme.
- A new logo: "KA" on the brand tile, two capitals like the JetBrains product icons, and the "lanka" wordmark, both in Inter ExtraBold.
- A frame like the JetBrains IDEs: a header with the project and canvas, icon stripes on both sides that open tool windows (Projects, Search, Messages, Variables, Comments, History, Deleted, Notifications), and a status bar with breadcrumbs. ⌥1–⌥9 open the windows; each browser keeps its layout.
- Tool windows on any side: ⋮ → Move to (or drag a stripe icon) puts any window on the left or right side or in the bottom area, for this browser; the Lanka menu's Reset window layout puts them back. Git and Docker fit narrow and wide places.
- Messages along the bottom: channels, direct messages and groups in one list, the open conversation beside it, threads beside a channel. It can fill the main area.
- Agents beside Chats in Messages (⌥4): asks to your agents live there instead of the canvas toolbar's Ask button. Pick area and the selection bar's bot button fill its composer.
- The bottom tool-window area resizes by dragging its top edge (double-click for the default height).
- **Diagrams gallery:** a note's diagram button opens a window with a drawn example of 30 Mermaid types, grouped (flows, plans, structure, charts, ideas and strategy), with a filter: Insert puts it into the note, or a new note; cards drag onto the canvas. The 7 click-to-edit types say so; the rest edit as text, with a link to Mermaid's syntax; beta types are marked. A note without a title shows its first line in grey instead of "Untitled". Mindmaps draw again: diagrams from different notes no longer share Mermaid's settings mid-render, and mindmaps keep dagre under the Spacious layout.
- **Claude Code needs you:** the plugin's hooks tell Lanka when Claude Code stops for you in a session that uses Lanka (a permission prompt, a question, or waiting for input while an ask is picked up): the ask shows **Needs you**, its thread says what for, and a notification comes once. A tool call or the end of the turn clears it. Only the prompt's kind, title and message are sent; the token stays out of the command line. v1 `POST|DELETE /attention`.
- **Real note heights for agents:** editors' browsers report how tall each note is drawn (stored per note, migration 14); `read_canvas` gives `h` and `hFrom` (screen or estimate), placing new notes uses them, and the estimate now counts wrapped lines, tables, pictures and diagrams by kind. MCP `tidy_layout` / v1 `POST /canvases/{id}/tidy` end overlaps; on guessed heights Lanka tidies again once a browser draws the canvas.
- **Tidy overlaps:** the status bar says "4 notes overlap · Tidy" when notes lie on others (an agent's guessed heights, a diagram that grew); Tidy pushes them down their column in reading order, frames as a whole, locked notes kept, one undo step. The selection bar has it for a selection.
- Hosting as pages, listed on the left; Users becomes Hosting → People: a table with search, kinds, sign-in methods, last active and a menu per person (including downloading their data).
- Project Files and Stats on the same header, tabs, tiles and sortable tables.
- Canvas contents on the same patterns: solid floating bars (no frosted glass), one menu style, diagram popovers at the control sizes, text areas that look like fields, a clearer history diff, and dialogs with red destructive buttons.
- A theme choice: light, dark, or the system's.
- New type after the JetBrains IDEs: Inter for the interface and notes, JetBrains Mono for code (both bundled). Interface text is 13 px.
- One set of controls: three button and field heights, labelled fields, one menu style.
- Dates and times in one format (24-hour, day before month), whatever the browser's language.
- With "reduce motion" on, the canvas jumps instead of flying, and slides don't animate.

### Upkeep
- Signed releases: in-app updates take only a release signed with the owner's key, once one is set up.
- Backups copy the database in the background; search updates only the notes that changed.
- An hourly cleanup of old file trash and half-written files; older note versions thinned to one a day, then one a week.
- A damaged saved state no longer locks a canvas out: it rebuilds from its files.
- Safer writes (fsync), settings checked at start, no query strings in logs, containers without extra privileges, a Caddy key backup command.
- Only http(s) links; ask text can't send control keys to a terminal; only admins choose the default project.

### Vision
- Lanka's direction is written down: live, visual specs for software teams, beside Git. New tagline in the app, README and brand assets.

### Engineering
- A licence check in CI (`pnpm licence-check`): every dependency must be under an open licence; nothing needing a commercial licence.
- Versions, this changelog and tagged GitHub releases; pinned base images; images say when they were built from uncommitted code.
- Browser tests for the main flows, lint, a pre-push check; architecture, admin and contributor guides.
- Code health: tests clean up after themselves, the canvas and server entry split into smaller files, shared input limits, Dependabot, `.nvmrc`, a security policy.
- Fixed on the way: Esc right after typing didn't leave a note, `[[` link suggestions never showed, the Deleted tab didn't refresh, note names for screen readers lagged behind typing.
- Fixed: in dark mode, icons on diagram shapes were nearly invisible (they now sit on a light tile, one-colour icons dark on it); the Changes window's switch overlapped its label.
- Fixed: a comment's edit and delete buttons no longer move the row when they appear; a diagram popover places itself again when it grows, instead of running off the screen.
- Fixed: notes and rewrites by agents, and restored notes, showed as "Someone" (or the last person who typed) in What changed and owner notices; note titles were squeezed next to state chips by the hidden note tools; a tall diagram popover covered its shape (it now opens beside it); two-letter project tiles overflowed; Features gave one person two avatar colours.
