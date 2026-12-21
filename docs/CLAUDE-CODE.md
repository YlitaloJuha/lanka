# Connecting AI CLIs to Lanka: Claude Code and Codex CLI

For developers. How to set it up is in the guide ([Connect AI](GUIDE.md#connect-ai-claude-code-and-codex-cli)); what you trust when you connect is in [SECURITY.md](SECURITY.md#agents-and-connected-computers).

## The goal

Each person connects Codex CLI or Claude Code to the Lanka engine on their computer. Hosted projects sync through that engine, so both clients can reach them.

1. **Work with canvases from the terminal** ("read this canvas", "add a note").
2. **Chats and asks from Lanka answered** in a session the person keeps open, without opening anything else.

The desktop app bundles the MCP server. All you need alongside Lanka is the CLI you use.

On startup Lanka checks the generated plugin files against this build. The marketplace version includes the plugin and guide content. A separate local marker records successful updates to the installed copy, so an unavailable CLI or a failed update is retried at the next start. Codex migration keeps custom settings, existing tokens and a backup of changed configuration. An existing stdio listener gets one refresh prompt per engine start when it polls before reading the guide. A terminal may need a fresh session to load changed hooks or a new tool catalogue.

## Guided setup

On macOS and Windows, **Set up** starts a local engine job with `POST /api/ai/clis/{id}/setup`. The app polls `GET /api/ai/clis/setup`. Closing Settings leaves the job running. `DELETE /api/ai/clis/{id}/setup` cancels it until registration begins. Jobs live in memory in `cli_setup.rs`.

`cli_install.rs` verifies an existing CLI with `--version` or runs the vendor installer and verifies the result. Installations can overlap. If the CLI needs a browser sign-in, `cli_login.rs` runs one at a time.

- Claude runs `claude auth login --claudeai`. If it asks for a code, `POST /api/ai/clis/claude/setup/code` passes the submitted code to that process through stdin.
- Codex runs `codex app-server`. Lanka sends `account/login/start`, waits for `account/login/completed` with the matching login ID and sends `account/login/cancel` if interrupted.

Lanka rechecks sign-in before registering its tools and verifies the connection. See the [offline provider tests](DEVELOPING.md#offline-provider-setup).

## The pieces

| Piece | Where | What it does |
|---|---|---|
| **MCP server** | `/mcp` (`apps/engine-rs/src/native/agents/mcp.rs`), same token as `/api/v1` | Lanka's tools. Change tools are left out for read-only tokens. |
| **MCP App views** | `apps/mcp-views/` (source), built into `apps/engine-rs/assets/mcp-views/` and served by `apps/engine-rs/src/native/agents/mcp_views.rs` | Pictures a host draws beside a tool's result ([MCP Apps](#mcp-app-views)): `ui://lanka/milestones` for `list_milestones`, `ui://lanka/items` for `list_items`, `ui://lanka/canvas` for `read_canvas`, and `ui://lanka/changes` for `list_changes` and individual edits. Available through the Codex stdio connection and to clients that advertise `io.modelcontextprotocol/ui`. |
| **`Lanka --mcp`** | The desktop app's executable (`apps/desktop-rs/src/cli.rs`) | The local MCP server on this computer, over stdio: no window, no single-instance lock. Reads `engine.json` (the engine's port and this start's key) and passes each JSON-RPC line to the engine's `/mcp` with the key, where it acts as a local agent: `Lanka --mcp --as <cli>` (`claude` or `codex`; `bridge.rs` `as_of`, sent as the `x-lanka-as` header) is that CLI's own agent, the newest token Connect AI made for it (`tokens.rs` `local_agent_as`; source `local` is Claude Code's, `local-codex` is Codex’s); without `--as` (an entry from before) it is Claude Code's, as the hooks always are. A CLI with no token of its own answers that it isn't connected. The desktop app's `--mcp` passes `--as` on to the engine (`cli.rs`). With the app closed, the bridge answers discovery from the bundled catalogue. Tool calls ask you to open Lanka. The next request finds the running engine without restarting the client. |
| **Plugin** | `apps/engine-rs/src/native/agents/plugin.rs` (`build_plugin`) | The MCP connection, the skills (`listen`, `spec`, `bring`, `canvases`), the ring monitor and the hooks. Holds no token. A new Lanka version is a new plugin version. In the desktop app, Connect writes it into `<data>/claude-plugin` with a local marketplace, and `.mcp.json` starts the app itself (`{ type: 'stdio', command: <the app>, args: ['--mcp', '--as', 'claude'], env: { LANKA_DESKTOP_DATA } }`; the engine learns the command from `LANKA_APP_EXE`, `LANKA_APP_ARGS`, `LANKA_APP_DATA`); each start rewrites it when it changed (`refreshLocalPlugin`), so moving the app is followed, and an older install's shell scripts are replaced (`refreshLocalPlugin` also updates Claude Code's copy). The ring, the `listen` skill and the hooks come only with the app. Lanka serves no plugin from an address: Claude Code connects on the person's own computer only. |
| **Connect** | Guided setup and **Connect only** (`POST /api/ai/clis/claude/connect`) both use `cli_connect` in `agents/ai_clis.rs`, which calls `claude_connect` in `plugin.rs`. | Writes the plugin folder (`writeLocalPlugin`), adds it as a local marketplace and installs the plugin with Claude Code's own commands, gives it a new local token through stdin (`claude plugin configure --values-stdin`; older local tokens are revoked unless a listening session uses one), and merges `~/.claude/settings.json` (the folder as a marketplace with auto-update, allow and ask rules; the old file kept as `settings.json.before-lanka`). If Claude Code is connected elsewhere, only an explicit **Connect** moves it here. **Settings → Providers** (`AiAccessSection`) shows the MCP address and how other clients connect with a token from Settings → Advanced; a token made there shows `claude mcp add` with it (Lanka's tools only, no skills or listening; `GET /api/claude/setup`). |
| **Ring** | `/api/ring/:key` (`apps/engine-rs/src/native/agents/rings.rs`) | Counts what waits for a token (asks, chats, watched changes) behind its own key, never the token. |
| **Ring monitor** | `Lanka --ring "${CLAUDE_PLUGIN_DATA}"` (`apps/desktop-rs/src/cli.rs`) | Long-polls the ring on the engine from `engine.json` and prints one line when something waits; an engine restart (new port or key) only pauses it. Armed when `/lanka:listen` runs; the skill saves its ring key with `Lanka --ring save <data> <key>` (`saveRing`), and `saved` starts it on that key through the Monitor tool where Claude Code starts no plugin monitors. |
| **Hooks** | `Lanka --hook <kind> "${CLAUDE_PLUGIN_ROOT}" "${CLAUDE_PLUGIN_DATA}"` (`apps/desktop-rs/src/cli.rs`; kinds `keyword`, `after`, `question`, `approve`, `notify`, `stop`, `limit`, `compact`, `compacted`) | Exec-form hooks (`command` is the app, `args` its arguments, `--lanka-data=<folder>` for its data folder): no shell, so nothing needs Git for Windows. They call the engine's `/api/v1` with `engine.json`'s key and `x-lanka-agent: local`, as the local agent (`guardRequests` `fromApp`). A hook takes about 0.2 s to start on an M-series Mac. Tell Lanka when Claude Code stops for the person (`POST`/`DELETE /api/v1/attention`): the chat shows **Needs you**. While a turn answers Lanka, send a terminal question (`AskUserQuestion`) back to be asked in Lanka, and ask approvals in the person's chat (`PermissionRequest` → `POST /api/v1/approvals`, then `GET /api/v1/approvals/:id?wait=50`; the hook's input goes to Lanka, which keeps only the tool and what it would do). On a prompt with the word "lanka", add Lanka's context once a session; on "lanka listen", ask for `/lanka:listen` (`UserPromptSubmit`, plain stdout; core `keywordContext`, `KEYWORD_LISTEN`). |

## How an answer happens

1. A person writes in a chat with an agent, or asks it about a canvas. Lanka stores it as work for that token.
2. The ring's count goes up. The monitor in the person's Claude Code wakes the session with one line.
3. The `listen` skill fetches the work (`wait_for_requests`, `reply_to_request`; `wait_for_events` for watching) and answers through Lanka's tools, as its person, with their own access.
4. Nobody reads the session's terminal, so it asks its person in Lanka: `reply_to_request` with the question, and `options` for a choice (buttons in their chat, a list in an ask). Their answer comes as their next message. While a turn answers Lanka (it called `wait_for_requests` or `list_requests`, until `Stop`), the `PreToolUse` hook on `AskUserQuestion` refuses the terminal question and tells Claude to ask in Lanka; the person's own turns at the desk keep it.
5. A step that needs approval is asked in the chat too: a card with what it would do, **Approve once** and **Decline** (`agent_approval`, migration 46; no answer in `approvalMs`, 4 minutes, is a no). A terminal session asks this way through the `PermissionRequest` hook while a turn answers Lanka; a background run through `--permission-prompt-tool` (below).
6. While Claude Code waits on a permission prompt or a question, the hooks raise **Needs you**; the next tool call clears it.
   Its usage limit raises the same way (`StopFailure`, no reset time), and while it compacts (`PreCompact`, `PostCompact`) the chat says so. A run Lanka starts reads these from its stream instead, with the reset time, and holds what waits until then.

Quiet hours cost nothing: no model call runs until the ring says something waits. A Lanka restart only pauses the monitor.

## Private chat edit modes

The shield in a local chat sets the CLI’s permission mode for runs Lanka starts. Canvas access is enforced separately. A provider’s permission to use a tool never grants permission to publish a draft.

Codex CLI and Claude Code receive `messageId` and `editMode` with each chat request. The engine enforces the mode for both MCP and HTTP tools. The person chooses it in the composer’s canvas access menu.

- In `read-only`, read the context and answer in chat. The engine rejects both draft and live canvas writes.
- In `suggest` (the default), use `add_note`, `edit_note`, `set_item` for a note’s state or `create_canvas` without a template. Use the returned draft ID for subsequent notes and `read_canvas` to check the draft. A result with `suggested: true` still needs the person’s review. Finish the edits before calling `reply_to_request`.
- In `direct`, permitted edits go live for that message. Existing proposals stay private. Normal tool permissions apply. Claude’s background permission handler can allow a draft canvas without granting permission to publish it.
- Only the person can [apply or discard suggestions](MANUAL.md#review-suggestions-in-chat) in Lanka. An agent token cannot call the review endpoint. If a request is stale or ambiguous, check requests again. Never fall back to writing library files.

A listener collects one chat at a time. Finish it before fetching the next. The engine remembers the last message for each token and bridge session across restarts. An empty background wait keeps that association, so a late call from a cancelled turn cannot become a live edit. To resume independent work after a reply, call `list_requests` and check that it returns no work. HTTP clients without a session share a single listener identity per token.

The engine stores up to 50 proposed changes per canvas and 2 MB of serialized drafts per message. Comment asks and independent terminal work retain their usual permissions.

## On your own Lanka: headless

The desktop app's own Lanka needs no listening session: `apps/engine-rs/src/native/agents/runner.rs` starts one `claude -p` when a chat or ask waits and no session is listening, with `--model` and `--effort` from the pickers under the chat's composer (core `AGENT_MODELS`, `AGENT_EFFORTS`; the person's `thinking` pref). Its stream (`--output-format stream-json`) gives the answer's run facts: time, tokens, cost, and the steps and changes `readRunStream` reads from its tool calls, which the chat folds into one line. The prompt is fixed and goes through stdin; the person's words come from Lanka's tools, as for a listening session. A `-p` run shows no trust dialog. It runs without `Bash`, `Edit`, `Write`, `NotebookEdit`, `WebFetch`, `AskUserQuestion` and `EnterPlanMode` (`UNATTENDED_DENY`): its questions go in its answer, with `options` for a choice. Anything else that needs approval goes to Lanka's MCP tool `permission_prompt` (`--permission-prompt-tool`), which asks in the person's chat and waits for Approve once or Decline; `MCP_TOOL_TIMEOUT` is the run's 10 minutes so the wait holds, and `LANKA_UNATTENDED=1` keeps the plugin's approval hook out of it. The prompt says the run stops after 10 minutes, that text outside `reply_to_request` reaches nobody, and never to run commands that wait for typing. A run that ends cleanly but leaves work it picked up unanswered gives it back and shows as trouble, instead of **Working** forever. It doesn't run while Claude Code here is connected to another Lanka, and watching projects still needs a session.

**Web search** applies to the next message. The engine passes `webSearch: true` to the agent and runs these requests separately from ordinary chats and canvas asks. Claude Code gets `--allowedTools WebSearch` for searches and `--disallowedTools` includes `WebSearch` otherwise. `WebFetch` stays disabled. Codex CLI gets `web_search="live"` or `web_search="disabled"` for that run. Listening terminals keep their own tool permissions. Both agents should link to sources or tell you when search is unavailable.

## Codex CLI

When a private background run needs confirmation of a permitted canvas action, Codex can call `permission_prompt` with that action and its input. The bridge checks the active message, session, token, access and enabled tools. The answer applies only to the request. The tool neither performs the edit nor changes permissions. Suggestions remain private until reviewed. The native CLI still runs noninteractively, with its shell tool disabled. The filesystem sandbox defaults to read-only and follows the selected Codex permission mode.

Codex CLI uses the same stdio bridge as Claude Code. Connect AI creates or reuses the “Codex CLI on this computer” token. The bridge passes `--as codex` to route requests to this agent. When no terminal is listening, a new message starts one [non-interactive Codex run](https://developers.openai.com/codex/noninteractive/). It calls `wait_for_requests` with a zero timeout and answers through `reply_to_request`. The chat’s **Retry** action wakes the agent again for pending work without inserting another message. Disconnect removes the server entry and token.

- `apps/engine-rs/src/native/agents/ai_clis.rs` serves `GET /api/ai/clis` for Claude Code and Codex CLI. Use `POST` or `DELETE` on `/api/ai/clis/{id}/connect` to connect or disconnect. A `POST` to `/api/ai/clis/{id}/session` opens a terminal with the chosen model and effort. Codex receives `--model` and `-c model_reasoning_effort=…` for explicit choices. The same local route prefix serves `/check` for sign-in status and `/login` for manual terminal sign-in. The older `/install` terminal route is separate from guided setup. Codex receives `LISTEN_PROMPT` to read the guide and loop over `wait_for_requests` and `reply_to_request`.
- **Codex:** `[mcp_servers.lanka]` (`command`, `args`, `[mcp_servers.lanka.env]` with `LANKA_DESKTOP_DATA`) in `$CODEX_HOME/config.toml`, else `~/.codex/config.toml`. `toml_edit` keeps every other table, comment and spacing. Connect checks that the entry is enabled and matches this installation, including its arguments and data folder. On macOS, `find_cli_in` also checks the ChatGPT and Codex app bundles after the usual CLI paths.
- **Writes:** parse first and write nothing when the file doesn't parse; copy the old file to `<file>.bak` only when the content changes (a second Connect keeps the first backup); write a temporary file and rename it. Disconnect removes only `lanka` (and does nothing when it isn't there).
- **Command:** the desktop app (`LANKA_APP_EXE`, `LANKA_APP_ARGS`) plus `--mcp --as <cli>` (`mcp_args`), else the engine's own executable (it answers `--mcp` too: tests, source runs); `LANKA_DESKTOP_DATA` names the app's data folder so `engine.json` is found. For a source engine, `refresh_source_bridge` writes this file on Codex Connect and on startup with Codex connected. The file is removed on Codex disconnect or clean shutdown.
- **Tests:** unit tests in `ai_clis.rs` use temp folders only; the e2e harness (`e2e/server.ts`) puts stub `claude` and `codex` on the PATH and a temp `HOME` and `CODEX_HOME` for each engine, so no run touches a real home folder or a real CLI.

## MCP App views

Hosts that render [MCP Apps](https://modelcontextprotocol.io/extensions/apps/overview) can display these views alongside each tool’s text answer. The terminal remains usable with text alone.

| Tool | View | What it shows |
|---|---|---|
| `list_milestones` | `ui://lanka/milestones` | Each milestone as a bar from start to due, filled by its done items, with today's line, days left and late, in progress and blocked counts. |
| `list_items` | `ui://lanka/items` | A board with a column per state (Not planned, Planned, In progress, Done) and a filter. A card's **State** menu or a drag to another column changes its state through `set_item`. |
| `list_changes`, `add_note`, `edit_note`, `move_node`, `delete_node`, `set_item` | `ui://lanka/changes` | Team summary or an individual edit, with changed lines, diagrams and task details. **Open in Lanka** asks the host to open the corresponding review. |
| `read_canvas` | `ui://lanka/canvas` | The canvas's notes at their places (pan by dragging, zoom with the buttons or a pinch, **Fit**), Markdown, Lanka's own flowcharts and sequence diagrams, state badges on notes and state colours on tracked shapes. A note opens whole on click. |

- Clients request views with `capabilities.extensions["io.modelcontextprotocol/ui"]` during initialization or through `params._meta["io.modelcontextprotocol/clientCapabilities"]`. The bridge remembers the choice and passes `x-lanka-ui: 1` on later requests to the stateless engine. With `--as codex`, it also offers the views when the client omits the extension. An explicit list of incompatible MIME types opts out.
- The [Codex MCP configuration](https://developers.openai.com/codex/mcp/) can serve a terminal and a graphical host. Lanka publishes `_meta.ui.resourceUri` on the tools above, lists their HTML resources and supplies `structuredContent` alongside text. Rendering depends on the [host’s MCP Apps support](https://developers.openai.com/plugins/build/chatgpt-ui).
- **Agent review.** Each stdio connection gets a session ID. Direct HTTP calls without a session group by token with a 15-minute inactivity gap. `list_changes` shows team activity and up to 30 recent local changes by this token. Large comparisons open in Lanka. Confirming **Undo change** calls `undo_agent_edit` on this connection. The engine checks the token, canvas access, editing locks and current note before restoring it.
- **Text and views.** A result keeps its original `content`. The app uses `structuredContent` for display, including the review details on an edit. `list_items` adds `canChange` (the token may call `set_item`) and `actor` (the agent's name); `read_canvas` keeps note text up to 100,000 characters in canvas order (`CANVAS_TEXT_BUDGET`; Claude keeps results above about 150,000 characters from views), the rest marked `textLeft` and loaded on click with `read_canvas`'s `noteIds` (up to 50).
- **Who acts:** a state change from the board is a `set_item` call on the same connection, so it is the AI CLI's agent, with its token, read-only filter and rate budget: the board says "changed by <agent> on your behalf". A read-only token can refresh the views and inspect the results. A run of moves costs one `list_items` refresh. The host may ask the person before a view's call.
- **View isolation.** Each view is one HTML file with its script and CSS inside, under the spec's default content policy (no `csp`, `domain` or `permissions` declared): no network, no engine address, key or token. Note text is data: Markdown is drawn as text nodes (raw HTML shows as text), links open only through the host (`ui/open-link`, web and mail links in notes, plus the review button’s Lanka link), pictures show as their words, and a view never sends `ui/message` or `ui/update-model-context`.
- **Look:** the host's `theme` and style variables (`--color-*`, `--font-*`, `--border-radius-*`; nothing that loads) over Lanka's own light-dark palette. A person's accent applies only inside Lanka.
- **Building:** `node apps/mcp-views/build.ts` bundles each view with esbuild into a single file in `apps/engine-rs/assets/mcp-views/`, which the engine embeds; `apps/mcp-views/views.test.ts` fails when they are stale, over 300 KB or reach for the network. Diagrams use the web app's `flowSvg.ts` and `sequenceSvg.ts` and its diagram CSS, without icons or pictures (nothing is fetched) and in the Ordered layout.
- **Tests:** Rust (`mcp_views.rs`, `mcp.rs`, `bridge.rs`) and a fake host (`e2e/mcp-app-host.ts`, `e2e/mcp-apps.spec.ts`); real hosts by hand ([DEVELOPING.md](DEVELOPING.md#mcp-app-views-in-real-hosts)).

## Limits from Claude Code

- Plugins install from an address only over HTTPS, from a network name: not `localhost`, `127.0.0.1` or plain `http://`. So Connect writes the plugin into a local folder and adds that as a marketplace.
- The Claude desktop app's Code tab starts no plugin monitors, so `/lanka:listen` runs the ring with Claude Code's Monitor tool there, and starts it again when it expires (`Lanka --ring save` hands over the key).
- Background sessions (`claude --bg`) start no plugin monitors, so they hear nothing.
- On Windows, Claude Code's Monitor tool needs Git for Windows, so listening in a session of your own needs it there. Lanka's hooks and MCP server don't, and the headless runs answer chats without it.
- Claude Code drops an MCP server that doesn't answer for about 31 seconds. The desktop app's engine comes back within seconds after a crash, and `Lanka --mcp` reads its new port and key on the next call.

## Sources

- [MCP](https://code.claude.com/docs/en/mcp): HTTP servers, headers, timeouts
- [MCP Apps](https://modelcontextprotocol.io/extensions/apps/overview) and its [specification](https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx): views, the host protocol, the default content policy
- [Plugin manifest reference](https://code.claude.com/docs/en/plugins-reference): skills, monitors, hooks
- [Marketplace reference](https://code.claude.com/docs/en/plugins/marketplace-reference): local marketplaces
- [Plugins for organizations](https://code.claude.com/docs/en/plugins/org): installing for everyone
