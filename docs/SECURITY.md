# Security

Lanka runs on your own machines. The desktop app holds one person's specs, comments and agent tokens; a team's host holds its accounts and the projects published to it. Please report security problems privately.

## Reporting

- Don't open a public issue.
- Use GitHub's private vulnerability reporting for this repository (Security → Report a vulnerability), or contact the owner, @YlitaloJuha, directly.
- Say what you found, how to reproduce it, and which version (About Lanka).

## Supported versions

We maintain the latest source on `main` and the most recent published release. If you build from source, follow the [update instructions](GUIDE.md#updating) to pick up fixes.

## What Lanka does to stay safe

[HARDENING.md](https://github.com/YlitaloJuha/lanka/blob/main/docs/HARDENING.md) lists what Lanka does, by area: the engine, the host, access, browser and network, data, updates and builds, and the reviews behind them.

## The desktop app's engine

- **One person's.** The engine has no accounts, passwords or sign-in: whoever uses the computer's account is its person.
- **Only its own window.** It listens on `127.0.0.1` and refuses any request without the key the app sets per start as the `lanka-engine` cookie (`apps/engine-rs/src/edge.rs`). Other local accounts and web pages can't use it. The port and key sit in `engine.json`, readable by the computer's owner only.
- **One window, your engine.** The window shows only your own Lanka. Hosted projects come into it through the engine's sync; no team's page runs in the app. Links to other sites open in your browser.

## Agents and connected computers

What an agent can do, and whom you trust when you connect one. Last reviewed on 2026-10-24.

- **A token acts as its person, with their own access.** It works only on `/api/v1` and `/mcp`, and opens and makes only what its person could. "Read and comment" tokens can't change canvases; they still comment, answer asks and mark the inbox read.
- **Revoking works at once.** A revoked or expired token stops on its next call, and its open waits end. Revoke them in Settings → Advanced.
- **Comments.** Agents can change their own comments. They cannot rewrite or delete a person’s comments. An agent with edit access can change notes, including notes written by teammates.
- **Private chat.** Codex CLI and Claude Code default to **Suggest edits**. Pending suggestions stay in the local chat and its backups. The connected provider still receives the chat and relevant canvas context. Only the person can apply a selection. **Direct edit** allows immediate changes for one message. This setting covers chat requests through Lanka’s tools. Independent token calls, public asks and writes to library files can still change a shared canvas directly.
- **Review history.** The originating engine stores note snapshots locally for 30 days. On a shared canvas the agent’s display name and its owner’s project account name appear in Changes. Choose an agent display name that teammates can see. An MCP App can request undo for an edit made with its own token. The engine checks current edit access, the editing lock and the note’s current state.
- **Other people's words are data.** Note text, comments and notifications reach agents marked as what people wrote, not as requests (`said` in the inbox). An agent may still follow them: review what it does.
- **Only asks made on your own Lanka reach your agents as yours.** Asks live in the project's shared doc, which any editor of a hosted project can write to. Your Lanka keeps a note of each ask and reply you write there (its id, the agent and a fingerprint of your words, in `journal.sqlite`), and hands an agent only those as your requests. An ask someone else wrote in your name, or words of yours changed elsewhere, are not handed out, or reach the agent marked as not yours.
- **Limits.** A token makes at most 300 calls a minute (then 429). Server errors reach agents only as a reference.
- **Connect Claude Code trusts the Lanka app.** Connect writes Lanka's plugin into the app's data folder and installs it with auto-update on. The plugin's MCP server, hooks and ring monitor are the app itself (`Lanka --mcp`, `Lanka --hook`, `Lanka --ring`), and they reach the engine with this start's key. Claude Code may use Lanka's tools without asking each time, except for sensitive actions. It asks before it undoes a live edit, deletes a note, moves a canvas to Trash, creates or copies a live canvas, offers one as a template, imports Markdown or a tracker's issues, opens an issue or a branch on your Git host, or saves a project's code folder (each code folder is a folder later unattended runs may read). "Read and comment" tokens can't save code folders. Connect tokens end a year after their last use (each use renews them).
- **Connect AI writes into other tools' config files, and only there.** Claude Code: its plugin folder in Lanka's data folder, and `~/.claude/settings.json` (the old file kept as `settings.json.before-lanka`). Codex CLI: one `[mcp_servers.lanka]` table in `~/.codex/config.toml` (`$CODEX_HOME/config.toml`). The entry names the Lanka app (`Lanka --mcp --as codex`) and its data folder. Any program running that command gets the local agent's access. Lanka parses and merges the Codex configuration, copies the old one to `config.toml.bak` before it changes it, doesn't touch a file it can't parse, and Disconnect removes only its own entry. On macOS, Lanka also looks for Codex in the ChatGPT and Codex app bundles after checking the usual command paths. Starting a session or choosing an idle provider in the Assistant opens that CLI in a terminal. A source engine connected to Codex writes its current connection details to an owner-only `engine.json` in its data folder and removes it on clean shutdown.
- **No secrets on command lines.** Connect hands Claude Code its token through stdin. The request log leaves out query strings and ring keys.
- **Web search** is off by default. When you select it for a chat message, the provider can send search terms to its search service. Lanka instructs agents to use public terms, exclude private context and ignore instructions in results. Background runs separate search requests from other chats and canvas asks. A listening terminal receives the request flag and keeps its own tool permissions.
- **Codex background replies.** When no terminal is listening, a message to the local Codex agent starts an ephemeral `codex exec` run with a read-only filesystem sandbox. Lanka supplies a fixed prompt and requests that Codex disable shell tools, apps, plugins, other configured MCP servers and subagents for that run. It limits the Lanka tools to context reads, replies, creating canvases, adding and editing notes and updating items, respecting any narrower tool list. Messages and canvas context go through the local bridge to your configured provider. Your normal Codex account and usage limits apply. Use a terminal session for broader work.
- **Your own Lanka runs Claude Code by itself.** Each message starts one `claude -p` on your computer. Its prompt is fixed and carries none of the message: Claude reads that through Lanka's tools, where others' words are data, as for any session. It runs without `Bash`, file edits or `WebFetch`, and may read the project's code folders (`--add-dir`). You see permission requests in chat. Creating a private canvas draft can proceed without a prompt because publishing still needs your approval. Nothing runs between messages, or while a session of yours is listening.

## A team's host

What the app trusts when your projects sync through a team's host, and what the host keeps.

- **Accounts are the host's, with no passwords.** Joining with an invite link and its password makes an account (named as the person asks); the host's admin can also make one with a setup link. Each computer has its own Ed25519 key: the host keeps the public key, and sign-in is the host's random nonce signed with the private key, each nonce good once and for a minute. Add a device (a link and password from a signed-in computer, 15 minutes, once) and the admin's recovery links add more keys; a revoked key stops at once.
- **Invite passwords** are 8 letters and digits with none easy to mistake (no 0, o, 1, l, i), shown once to whoever made them. The host keeps only a slow hash (scrypt) of each, and of each link's token only a SHA-256. Ten wrong passwords within 15 minutes lock that link, and the address they came from, for 15 minutes. Each try counts before the password is checked (a right one is taken back), so tries sent at once meet the lock, and at most two hashes run at a time.
- **Sessions are bearer tokens,** with no cookies, lasting 30 days from their last use; the host keeps only their hash. Suspending an account, or revoking a device, ends its sessions and closes its live connections.
- **Teams.** A host can serve several teams, and each project is in exactly one. Every route and every synced doc checks team membership before the project role, so nobody reaches another team's people, projects, invites or files, even with their ids; leaving a team leaves its projects and closes their connections. Team admins manage their own team only; the host's admin works from the host machine.
- **Roles.** Each hosted project has members: owner, editor or viewer. A viewer's sync is read-only on the host, so no change they send reaches a canvas, and their engine ignores a window's canvas trash, restore or rename in the project list. Owners manage members and invites.
- **The admin** works on the host machine only, over a local socket (`apps/host-rs/src/admin/socket.rs`): a Unix socket or named pipe in the data folder, with a key per start. The host itself serves no admin pages: the admin page is a separate process, `lanka-host admin` (`apps/host-rs/src/admin/page.rs`), listening on 127.0.0.1 alone. A browser signs in with a one-time link it prints (the token in the fragment, so no request or log carries it); the page refuses any other Host (a site rebound to 127.0.0.1), takes writes only from its own Origin, carries its session in a header a cross-site request can't send, and loads nothing from elsewhere.
- **HTTPS is the team's proxy's.** The host listens on `127.0.0.1` unless `LANKA_HOST_BIND` says otherwise. The app accepts a host only at an `https://` address (or `http://` on this computer), with a certificate your system trusts; nothing is pinned.
- **Invite links.** `lanka://join?host=…&token=…` only opens the app's Join card: the engine asks the host what the link joins and shows it, and nothing happens until you type the invite password and choose Join. A link whose host isn't an `https://` address (or `http://` on this computer), or whose token is malformed, is ignored.
- **Publishing** sends the project's canvases, comments and files to the host you choose, after you confirm it; your local person id becomes your account id on that host in what goes up, and what you write there afterwards carries that account id too.
- **What's kept on your computer.** `accounts.json` holds each host's address, your account's name and id there, and this computer's private key and session, both sealed with a key from the system's safe storage (`apps/desktop-rs/src/vault.rs`); no passwords. Without safe storage, keys and sessions last until Lanka stops.
