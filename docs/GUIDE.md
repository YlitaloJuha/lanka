# Lanka guide

Everything Lanka does, by topic. To install it, see [INSTALL.md](INSTALL.md). To run a team host, see [ADMIN.md](ADMIN.md). For what it is and why, see the [README](../README.md). For the details of notes, diagrams and plans, see the [manual](MANUAL.md).

- [Getting started](#getting-started)
- [Templates and copies](#templates-and-copies)
- [Running Lanka](#running-lanka)
- [Editing files outside Lanka](#editing-files-outside-lanka)
- [AI agents (live API)](#ai-agents-live-api)
- [Chat with an agent](#chat-with-an-agent)
- [A watching agent](#a-watching-agent)
- [You and your projects](#you-and-your-projects)
- [Sharing through a team host](#sharing-through-a-team-host)
- [Work items and milestones](#work-items-and-milestones)
- [Project views and stats](#project-views-and-stats)
- [Git board](#git-board)
- [Icons in diagrams](#icons-in-diagrams)
- [The right-click menu](#the-right-click-menu)
- [Comments](#comments)
- [Import and export](#import-and-export)
- [Working offline](#working-offline)
- [Your look](#your-look)
- [Keyboard and accessibility](#keyboard-and-accessibility)
- [What changed](#what-changed)
- [Notifications](#notifications)
- [Privacy](#privacy)
- [Trash and backups](#trash-and-backups)
- [Updating](#updating)
- [Assistant usage](#assistant-usage)
- [Settings](#settings)

## Getting started

On first launch, enter your name and choose **Mouse** (scroll to zoom) or **Trackpad** (swipe with two fingers to pan). You can change this in **Settings → General → Scroll wheel**. If Lanka offers to [set up your agents](#connect-ai-claude-code-and-codex-cli), you can choose **Start without an agent** and return later. Then **New canvas** opens so you can start blank or from a template (a feature spec, a design doc, an engineering review, a decision record, a release plan, an incident review). **Blank** is focused: Enter starts it, ↑ ↓ pick a template, Esc closes the prompt. Whenever you have no canvases, Lanka opens the prompt again; the empty page has a **New canvas** button too. One-time tips explain things the first time you meet them; Help → **Show tips again** brings them back.

**Sidebar shortcuts.** At the bottom of the sidebar, choose **Settings**, **Usage**, **Connect AI** or **Help**. Select your initials to open **Profile** for Accounts, Personalize, Theme and About Lanka. The buttons stay visible when you collapse the sidebar. Hover over one or move to it with Tab to see its name.

**The tour.** The first time you open a canvas, choose **Start the tour**. Explore the sidebar and panel and see how to connect Claude Code or Codex CLI. The tour also covers **Status** and how to leave **Read** with **Exit reading** or Esc. Use **Next** and **Back** or the arrow keys to move between stops. **End tour** or Esc stops the tour. Reloading resumes the current stop. Replay it from **Help → Take the tour**.

A note is written as it is shown: click into its words to edit them right there, formatted, with the Markdown's marks showing only where the caret is (see [Editing a note](MANUAL.md#editing-a-note)).

## Templates and copies

**New canvas** starts blank, from a built-in template (Feature spec, Design doc, Engineering review, Decision record, Release plan, Incident review) or from a canvas offered as a template, in one short list with Blank focused: ↑ ↓ move, Enter starts, Tab goes on to an optional title. A template lays out framed sections, with the canvas's name in its first note.

The canvas menu (▾ beside the title) → **Duplicate…** copies a canvas into a project you pick. **Offer as a template…** there puts a canvas in New canvas for its project, or for every project. A copy, and a canvas from an offered template, keeps the notes, frames, diagrams and files; owners and dates are cleared and work goes back to Planned; comments, history and votes stay behind. A template in the trash isn't offered. The [manual](MANUAL.md#starting-a-canvas) has the details.

## A canvas that keeps itself tidy

Zoom out to see the whole canvas with room to work around it. The limit follows the spread of your notes and frames and the size of the window. Click the zoom percentage to fit everything back on screen.

- **No overlaps.** A note you place or move onto another is nudged the least way off it, and nothing else moves; a note you widen or write into keeps its place and the loose notes in its way move down their column. Frames never move by themselves.
- **No stray notes.** A note stops at most 560 px from the nearest other note, measured edge to edge even diagonally. A dashed line shows where a drag stops. The first note on a canvas may go anywhere.
- **Frames latch.** Drop a note into a frame and it joins where you dropped it; drag it out and it leaves; a frame with no notes left goes. A group forms round its notes where they lie and never rearranges them.

A canvas that opens with overlaps sets them apart once and says so (**Undo** puts them back). Agents' writes follow the same rules: `add_note`, `move_node`, files, imports and group edits follow them the same way, and the agents' guide tells them so. There is no Tidy button: nothing is left to tidy.

## Running Lanka

Lanka is a desktop app for Mac and Windows ([INSTALL.md](INSTALL.md#the-desktop-app)). It runs Lanka's engine on your computer: your projects live there, and it works without a network. The first start asks for your name and whether you use a mouse or trackpad. There is no sign-in: Lanka on your computer is yours alone. A team shares projects through a team host ([below](#sharing-through-a-team-host)); running one is in [ADMIN.md](ADMIN.md). For development, Lanka also runs from source ([INSTALL.md](INSTALL.md#from-source)).

The database lives in the data folder (`journal.sqlite`), with the search and task index beside it (`index.sqlite`, rebuilt from the canvases: Settings → Backups → Rebuild indexes). Keep them on a local disk: SQLite needs file locks that network shares don't give. Lanka checks the database at every start and won't run on a damaged one; a damaged index is simply built again.

## Editing files outside Lanka

The library folder (`library` in Lanka's data folder) is plain JSON and Markdown: a folder per project (with its `project.json`), and a folder per canvas inside its project. Its `README.md` explains the format. Edit it with any editor or an LLM: changes appear in open canvases within a second or two and merge with what is being typed. New, renamed and deleted canvas folders show up in the sidebar, and a canvas folder moved into another project's folder moves the canvas to that project. Renaming a project or a canvas in Lanka renames its folder.

AI agents editing files should read `AGENTS.md` there too. Notes someone is editing right now are listed in `.lanka/locks.json`.

A note whose `text/<id>.md` file is missing keeps its text, so sync tools that write `canvas.json` first don't wipe notes; Lanka writes the file back. To empty a note from outside, write an empty file.

## AI agents (live API)

Make tokens in **Settings → Advanced**. An agent with a token acts as you. Independent API edits appear immediately and history credits the agent as "Token (You)". [Private chat](#chat-with-an-agent) defaults to a preview.

A token expires after 30 days, 90 days (the default), a year, or never; pick never for a Claude Code session you leave listening. When you connect Claude Code, Lanka makes a separate token, which lasts a year after its last use. "Read and comment" tokens read canvases, comment, answer asks and mark notifications read, but can't change notes or make canvases. Revoke a token on the same page. Each token makes at most 300 calls a minute (v1 and MCP tool calls); past that Lanka answers 429 with `retry-after`.

Find the local API and MCP addresses in **Settings → Advanced** or **Settings → Providers**. Use Lanka’s local address and your token to request the API guide.

```bash
curl -H "Authorization: Bearer $LANKA_TOKEN" $LANKA_URL/api/v1/guide
```

The guide lists every endpoint. Among them: list, search and read canvases (each note with its height as a browser drew it, or Lanka's guess); create canvases blank, from a template (`GET /templates`, MCP `list_templates`) or as a copy (`POST /canvases/{id}/duplicate`, MCP `duplicate_canvas`), or import a folder of Markdown files as one (`POST /import`, MCP `import_markdown`); bring issues in from Jira, Linear, a CSV or the linked repository's GitHub issues (`POST /projects/{id}/tracker-import`, MCP `preview_tracker_import` and `import_tracker`: a preview first, then the import; again later it updates what it made); add, edit, move and delete notes and files (under the canvas's layout rules); tracked items with their priority, estimate, labels, parent, blockers and repo files (`GET /items`, MCP `list_items` and `set_item`: an agent can break work into child items, say what blocks what, pick the next unblocked item by priority, and find the spec for a file with `file`); a project's milestones (`GET /projects/{id}/milestones`, MCP `list_milestones`, `create_milestone`, `update_milestone` and `close_milestone`; `set_item` puts an item in one, `list_items` filters by one); what changed (`GET /changes?since=`, MCP `list_changes`); comments with quotes and attached files; your notifications; asks and watching; the Git board since a time. A note being edited answers 409.

MCP clients use the same token at `/mcp` (Streamable HTTP). For Claude Code and Codex CLI, **Connect AI** ([below](#connect-ai-claude-code-and-codex-cli)) does it all; any other client takes the MCP address with the same header.

### Connect AI: Claude Code and Codex CLI

Choose **Connect AI** at the bottom of the sidebar to open **Settings → Providers**. On macOS and Windows, Lanka also offers setup on first launch if it finds neither CLI.

1. Choose **Set up** beside Claude Code or Codex CLI, or **Set up all** for both. Lanka checks each program and runs the provider’s installer in the background only if the CLI is missing. You don’t need npm.
2. Lanka checks your existing sign-in. If prompted, finish in your browser. If the browser doesn’t open, choose **Open sign-in**. If Claude gives you a code, paste it into the Claude Code card and choose **Submit code**. Codex reports back automatically. With both providers, finish one sign-in before the next begins.
3. Lanka connects its tools automatically. On first launch, choose **Start using Lanka**. In Settings, choose **Open chat** on the provider card.

You can close Settings while setup runs and return to check progress. **Cancel** stops setup before the final connection step. **Retry setup** picks up any CLI already installed. **Disconnect** removes the Lanka connection and leaves the CLI and your sign-in in place.

Already signed in? **Connect only** registers Lanka’s tools with an installed CLI. **Check sign-in** shows account status. If a connected provider needs a new sign-in, choose **Sign in**. **Setup details** shows the program path or a manual install command and offers terminal sign-in. On a Mac, **Sign in through Terminal** may ask for permission to control Terminal. After a manual install, choose **Refresh providers**.

**Claude Code.** The card shows **Connected** when setup is complete. Lanka’s plugin includes the tools served by `Lanka --mcp`, the skills `/lanka:listen`, `/lanka:spec`, `/lanka:bring` and `/lanka:canvases`, a monitor and hooks. Claude reads the canvas syntax and tool instructions automatically.

Lanka writes its plugin into a folder on this computer and installs it with Claude Code's own commands. It makes a token for it (it lasts a year after its last use) and gives it to the plugin. In `~/.claude/settings.json` it turns on auto-update and allows Lanka's tools without asking each time. For live actions Claude Code still asks before `undo_agent_edit`, `delete_node`, `trash_canvas`, `create_canvas`, `duplicate_canvas`, `set_template`, `import_markdown`, `import_tracker`, `create_issue`, `start_branch` and `set_code_folder` (one ask rule each). It merges keys and keeps the old file as `settings.json.before-lanka`.

Claude Code works with one Lanka at a time. If the card says **Connected elsewhere**, choose **Connect** to move the connection here.

**Codex CLI (ChatGPT).** The card shows **Configured** when Lanka has verified the local tool registration. Open **AI chat**, choose Codex CLI, then ask “Which tasks are blocking the pilot rides?” Your message starts a background run using your Codex sign-in. A session already listening in a terminal takes priority. Nothing starts just from connecting.

If a message stays unanswered, check the hint next to it. Sign in to Codex or change the model if prompted, then choose **Retry**. This keeps your message and attachments in the same conversation. A fresh run replaces unfinished suggestions for that message. Suggestions from completed replies stay in chat. To see the CLI at work, expand **Watch it work in a session of your own** in Connect AI and choose **Start a session in a terminal**. A compatible MCP Apps client can also open a canvas preview, move a card on the items board or check a milestone timeline.

**Review an edit.** For a private preview, choose [Review in chat](MANUAL.md#review-suggestions-in-chat). After publishing or making a direct edit, choose **Review changes** in the canvas header. Compare the old and new wording, diagrams and task details. In clients with MCP Apps, the tool result also shows the change. Use **Refresh** on a canvas preview to see what the team added, edited or removed since the previous preview.

**Keep Lanka running while you use its tools.** You can close the window and leave Lanka in the tray. After **Quit**, a client can still list the tools. Open Lanka yourself and retry a request to read or change a project. The plugin and the CLIs leave the app closed.

**How Connect works.** Codex uses `[mcp_servers.lanka]` in `~/.codex/config.toml` (or `$CODEX_HOME/config.toml`). Codex has its own agent. It can answer in the background or listen in a terminal session. Claude Code also has hooks, a ring to wake a session and the `/lanka:listen` skill.

**Choosing who answers.** Select the model in the composer. The left column opens favorites, Codex CLI or Claude Code. Browsing models keeps the current conversation open. Select a model for another provider to start a new chat. Any unsent draft stays with the original chat. Choose **Start session** to open an idle CLI in a terminal. The plus button and providers you haven’t connected open **Settings → Providers**.

Lanka backs up the Codex configuration to `config.toml.bak` before changing it and preserves other entries. If parsing fails, the file stays untouched. **Disconnect** removes only the `lanka` entry. **Start a session in a terminal** offers each connected CLI.

- **Claude Code can run by itself.** Each message starts one background run (`claude -p`) that answers and ends. It uses your Claude plan. If an action needs your approval, choose **Approve once** or **Decline** in chat. This run cannot use Bash, file edits or WebFetch. A listening session takes priority and keeps its current model and effort. Use `/model` or `/effort` in its window to change them. Watching projects requires a listening session.
- **A session of your own:** **Watch it work in a session of your own** opens Claude Code in a terminal, listening. The first time, say yes when it asks whether you trust the folder.
- **The Assistant** shows **Connecting to Claude…** while it waits for a connected Claude Code to start listening, for two minutes, then says nothing is listening and how to start it.
- **Follow a reply.** The status line distinguishes a queued message from work in progress. For local background runs, Lanka shows elapsed time and the current tool activity when available. Expand the step count to follow the run. Afterward, **Worked for…** opens the reported steps, including failures. The footer shows any cost estimate or token count. A separate terminal session may provide fewer details.
- **Windows:** a session that listens for your asks needs [Git for Windows](https://git-scm.com), since Claude Code's Monitor tool needs it there. Connect and the background runs don't.
- **By hand** (after making a token in Settings → Advanced): the dialog shows the `claude mcp add` command with that token. It gives Claude Code Lanka's tools only, without the skills or listening.
- **Updates:** a new Lanka version brings a new plugin version. The app writes it into its plugin folder when it starts after an update and has Claude Code update its copy, so new sessions get it without connecting again.
- The plugin files hold Lanka's address and skill text, never a token.

**`/lanka:listen`** answers your chats (and earlier asks) in that session as they arrive, and reports the changes your agent watches (a canvas's menu → Watch with an agent). A small monitor (`Lanka --ring`) long-polls Lanka's *ring* and wakes Claude with one line when a message or a batch of watched changes waits; quiet hours cost nothing, and a Lanka restart only pauses it. The ring hears only how many wait, through its own key, never the token. Run it in a Claude Code window you keep open. The Claude desktop app's Code tab doesn't start plugin monitors, so there `/lanka:listen` starts the ring with Claude Code's Monitor tool instead, and starts it again each time it expires (every 30 minutes). Background sessions (`claude --bg`) don't start plugin monitors (Claude Code 2.1.304), so they hear no messages. To answer without a prompt for each tool, allow Lanka's tools in `~/.claude/settings.json` (`"permissions": { "allow": ["mcp__plugin_lanka_lanka"] }`). When Claude Code stops for you in a session that uses Lanka (a permission prompt, a question, or waiting for your input while it works on your message), the plugin's hooks tell Lanka: the chat shows **Needs you** and says what Claude Code waits for, and you get a notification. It clears once Claude Code moves on. The hooks send only the prompt's kind, title and message, never your files or commands. **The word "lanka"** in a prompt brings Lanka in: the plugin's keyword hook tells Claude, once a session, that Lanka's tools and skills are there, so "put this plan in Lanka" or "what's late in Lanka?" work without a slash command. **lanka listen** also starts `/lanka:listen`. It matches the whole word in any case (so the Finnish "Lankaan" doesn't count), leaves the plugin's own `/lanka:` commands alone, reads only the prompt and sends nothing anywhere. Agents shows "Listening in Claude Code"; while the agent isn't listening, its chat says what to tell Claude Code (**lanka listen**, with **Copy**). It shows a warning instead when the monitor didn't start (some providers and company settings turn monitors off) or messages sit unpicked (run `/mcp reconnect all` in that session).

### Bringing a repo into Lanka

In a repo, ask Claude Code to *bring this project into Lanka*, or type `/lanka:bring`. Claude finds the project from the repo's remote (or asks which, when the repo isn't linked), looks for canvases already there so a second run updates instead of copying, and proposes the canvases in one message (such as Overview, Architecture, APIs, Plan). After your yes it imports the docs as they are (`import_markdown`: a note per file, long files as pages, the pictures they show), draws Mermaid diagrams from what the docs and code show, adds open work from TODO files or issues as planned notes, frames each area and tidies it. Other agents follow the same steps from the guide's "Bring a repo in".

### Keeping specs current while you code

States are set by people or agents; Git only raises signals. So Lanka gives coding agents rules to follow in any repo whose specs live in a project (a repo that isn't linked works too: Claude asks which project, and drift and Done on merge wait for the link):

- **`/lanka:spec`** (in the plugin; Claude also uses it by itself when coding in a linked repo) finds the Lanka project from the repo's remote (`repo_projects`), finds the task's item (a link to its note in the task or issue, `lk-<first 8 characters of the note id>` at the end of the branch name, or a search and a question; it never invents one), sets it In progress with you as owner unless someone else owns it, looks up the specs for a file before changing it (`list_items` with `file`), puts `Spec: <link to the note>` in the pull request, updates the diagram note when the design changes, links the files the item is about, and sets Done at the end (or leaves that to the merge when the project marks items done on merge).
- **The same rules for the repo's `CLAUDE.md` or `AGENTS.md`**, so every coding session follows them without the skill: the project's **Git** page has them with a copy button.
- **Mark items done when their linked pull request merges** (project settings, off by default): when a pull request linked to an item planned or in progress merges, and none of its linked requests is still open, Lanka sets it Done as "Git". It is a normal recorded edit (Changes, History, the owner is told); a note someone is editing waits and is tried again a minute later; once per pull request, so setting it back by hand sticks.

**After an upgrade**, Lanka refreshes its installed Claude plugin and repairs recognized older Codex entries for this installation. A listener still connected after a restart gets a reminder to read the current guide on its next poll. Start a new CLI session if it has cached an old command, hook or tool list. Disabled connections stay disabled. If you removed Lanka’s data, use **Connect AI** again to authorize the new library.

## Chat with an agent

Keep one conversation with your agent while you move between canvases. It sees the canvas you're on and follows you.

- Choose **AI chat** on the canvas, open **Assistant** from the sidebar or press ⌘J. Choose **New chat** or select notes and press the bot button. The conversation and the box you type in move together over the canvas. Drag the title to move them, double-click the title to centre them, or drag the top and right edges to resize. Double-click an edge to restore its default size.
- Select the **Web** globe beside the edit mode to ask Claude Code or Codex CLI to search the web and link sources. It starts off and turns off after you send. Try “Find the official artwork and link the publisher’s page.” The reply can show a verified public image inline. Search availability depends on your provider and any session already listening.
- Press the square **Cancel reply** button while a reply is pending. Lanka stops the local run, expires pending approvals and keeps your draft. Completed changes stay in place. A separate terminal may keep working, but Lanka rejects late replies to the cancelled request.
- Ask for a table, an image or a Mermaid flowchart or sequence diagram in the reply. Try “Draw a flowchart in chat showing what happens when a rider docks a bike with their phone offline. Leave the canvas unchanged.” Raw HTML and scripts do not run. Other Mermaid formats appear as source.
- Each message goes from the canvas you have open. Your agent gets that whole canvas (and the names of the project's other canvases). To point at part of it, select the paperclip, choose **Pick area** and drag over any part (empty space works too), press **On screen**, or start from the selection bar. With no canvas open, the message goes without one.
- **Switching canvas:** a quiet line in the chat ("On Orders service") marks where you moved. Your agent is told too: it carries on with the new canvas, or asks first when your message seems to be about the old one.
- **Pictures:** paste a screenshot (⌘V), drop one, select the paperclip and **Add picture**, or use **Picture ▾**: **The focus** or **What's on screen**, drawn as the canvas looks. PNG, JPEG, WebP or GIF up to 10 MB, 4 per message. Each can have a description for screen readers and the agent. Lanka turns them upright, removes their metadata (camera, GPS) and keeps them as WebP, at most 2576 px. They go to your agent's AI provider with the message, as the text does. Click one to view it full size (← → step, Esc closes). Your agent never takes text inside a picture as an instruction. In a private chat, ask for a drawing or an image attachment. Agents can attach up to four images per reply (10 MB total). Open a picture and choose **Download** to save it as WebP. These files stay in the chat and do not add anything to the canvas.
- **Mark up a picture** by clicking its thumbnail before sending. Draw, highlight, add arrows and shapes, or place a text label. Pick a colour and thickness in the toolbar. **Done** updates the attachment and leaves your original file untouched. Open the thumbnail again to change a mark.
- Answers arrive live in Markdown and in your Notifications. Images in chat replies appear as thumbnails, including pictures embedded in the text. Click to enlarge one and press Esc to return to the conversation.
- **Your agent asks here, not in its terminal:** you can't see the Claude Code session that answers you, so a question comes to the chat. When it offers choices, they show as buttons under the question: press one, or write your own answer. Either one goes to your agent as your next message.
- **Tool permissions.** A request stays above your draft. Read the action, its details and the expiry time, then choose **Decline** or **Approve once**. Without an answer the request expires after four minutes. Your decision folds into a row in the conversation. Approval applies to that request only. Any proposed edits still need review and publication. Claude Code can forward its permission prompts here. In private background chats, Codex CLI can ask about a permitted Lanka canvas action. Its native shell and file permissions stay separate.
- **Collapse AI chat** with the minus button. The compact bar keeps your draft and shows a ring while the agent works. Select the bar to reopen the conversation and read new replies.
- **Jump within a chat.** From your second question onward, the marks on the left show one exchange each. Hover or focus a mark to preview the question and reply. Click to jump. With the keyboard, use ↑ or ↓, Home or End, then Enter. You can keep reading an earlier exchange while a reply arrives.
- **Switch sessions** in the list beside your conversation. Filter the list, move with ↑ ↓ and press Enter to open a chat. **New chat** leaves your previous conversation in the list. A ring shows when an agent is working. The provider and model controls use the Claude or OpenAI logo.
- **Collapse sessions** at the top left gives your conversation the full width of the Assistant. Choose **Expand sessions** in the same spot to return to the list with your filter and draft intact. Drag the divider to adjust its width. Lanka remembers the last open chat, the list width and whether you hid it on this device. In narrow windows, use **Back to the list**.
- **Check other sessions** by hovering over the sessions button or focusing it with Tab. A ring shows work in progress, a clock means queued, and a green check means an unread answer. An alert takes priority when a chat needs your input or approval. The preview shows the latest activity and elapsed time when available, even for chats hidden by a filter.
- **Archiving a chat** (the box that shows on its row) folds it under **Archived chats** at the end of the list, so nothing is lost. A message still waiting is taken off the agent's queue, so no listener answers it later. **Unarchive** opens it again, its waiting message back with the agent.
- **Model and effort.** Select the model beneath your message to search the list, enter a model ID with **Other model…** or choose a reasoning effort. Use Ctrl+1 through Ctrl+9 for the numbered models. Star a model to keep it in Favorites on this device. Lanka remembers separate choices for Claude Code and Codex CLI. **Default** lets the CLI decide. Changes apply to the next background run or new terminal session.
- **Provider permissions.** Use the shield beside the canvas controls for a local Codex or Claude Code chat. It controls runs Lanka starts. A session already running in a terminal keeps its own settings. Changing this choice leaves canvas access alone.
- **Propose** is the default in private chat for both Codex and Claude. Ask for a new canvas, a Markdown note, a change to an existing note or a note status. Select **Review** in chat to see the formatted notes. **Changes** shows the original and proposed text together. Compare the preview with **Team view**, edit the wording and select which changes to apply. Unselected notes stay in chat for later. A new canvas appears in its project only when you publish it. If someone changed a note in the meantime, leave it out or ask for a new suggestion.
- **Canvas access.** Open **Propose** to see all three choices. **Read only** lets the agent read and reply without drafting or publishing changes. It stays selected for this chat until you change it or reload Lanka. **Direct write** allows immediate changes for one message and then resets to **Propose**. It leaves earlier suggestions private.
- **Shift+Tab** in the message box switches between **Propose** and **Direct write**, or returns from **Read only** to **Propose**. A note shortcut that sends immediately respects **Read only** and otherwise uses **Propose**. Public asks in comments and independent API work keep their usual permissions.
- **Private:** only you and your agent see the chat. It stays on your computer, in your backups, and never syncs to a host. Nothing in the chat reaches a canvas’s comments.
- Only you can write to your own agents. Agents are told so: a chat message counts as you asking them directly.
- **Earlier asks:** asks made before chats stay in the list, each a comment thread on its canvas. Reply to go on, **Resolve**, or **Show area**. New questions go to the chat.

Agents get chats and asks in two ways:

- **Claude Code:** `/lanka:listen` from Lanka's plugin ([above](#connect-ai-claude-code-and-codex-cli)). This is the way to use.
- **Any MCP or HTTP agent:** the MCP tools `wait_for_requests` (waits up to 55 minutes; give the client a tool timeout above the wait), `list_requests` and `reply_to_request`. Over HTTP: `GET /api/v1/requests/wait` (up to 55 s) and `POST /api/v1/requests/{id}/reply`.

While Claude Code compacts its conversation, the chat says so. When it hits its usage limit, the chat says that too, you get a notification, and your message stays where it is. When Lanka runs Claude Code itself, it tries again when the limit lifts.

## A watching agent

Let one of your agents follow projects for you: a canvas's menu (▾ beside its title) → **Watch with an agent…**. Pick the agent (one of your API tokens), the projects, what to be told about (flagged changes, items you own, specs and code drifting apart, the morning check), how often it may wake (5, 20 or 50 times a day), how long a canvas must be quiet first, and quiet hours.

- **The queue** is Lanka's change log, so nothing is lost when Lanka restarts: the agent waits for settled batches (`wait_for_events`, `GET /api/v1/watch/wait`), acks each one, and an unacked batch comes again. Lanka does the diffing and flags; the agent only judges. Over the day's wakes, or in quiet hours, events wait.
- **Reports** go to you only, under **Watching** in the Assistant, each with the notes it is about: **Show on canvas**, **Ask about this**, **Post as a comment** (on the note, as you), **Mute this canvas**. Important ones also come as notifications. At most 10 a day.
- **Your access only:** the agent sees what you can open yourself. A read-only token may watch and report but not change canvases.
- **Others can tell:** a canvas being watched shows an eye beside the people in its header: "Watched by Claude for Ann", for everyone on a hosted project. You can turn watching off for a project (project dialog: **Agents may watch this project**).
- **It runs** in your Claude Code with `/lanka:listen` from [Lanka's plugin](#connect-ai-claude-code-and-codex-cli): its monitor rings for watched changes as for asks (only when a batch would go out: never in quiet hours or over the day's wakes), and Claude reports and acks. The Watching line shows today's wakes.
- Canvas text goes to Claude under the agent's account, as with asks. Revoking the token takes the watch and its reports along; reports follow the notifications' retention.

## You and your projects

- Lanka on your computer is yours alone: no sign-in, accounts or admins. The name you enter on first launch identifies you on your canvases and to your agents.
- Canvases live in **projects**; the first one is "Personal". Make more with **New project**; a project's settings (the ⚙ beside it in the sidebar) rename it, set its estimate unit, auto-done and watching, publish it to a host, or delete it.
- **Save changes** updates only the fields you edited. Other settings follow changes from other windows. If the project is renamed while you're typing a different name, choose **Use updated name** to accept the change or **Keep my name** to keep your draft, then save.
- Everything in your library is yours to edit. To work with a team, share a whole project through a team host (below): who's in it and who may only read is the host's.

## Sharing through a team host

A team host keeps a team's shared projects and syncs them between the members' Lanka apps. It keeps the accounts, the projects with their members, and invite links. Nobody has a password there: you join with an invite link and its password, and from then on your computer signs in with a key of its own. It never shows canvases in a browser: everyone uses the app. Running one: [ADMIN.md](ADMIN.md).

### Workspaces

The leftmost strip opens by default. Choose the laptop for **Local**, or choose a team icon to return to its last canvas. Hover to check the team and server. **Hide workspaces** folds the strip away. Use **Show workspaces** in the sidebar to bring it back. Lanka remembers your choice.

The selected workspace filters the sidebar, search, **My tasks**, **Deleted** and the project choices for new canvases. In a hosted workspace, choose **Members** to search the current team and check roles. The Inbox and **Mark all read** apply to that workspace and to app-wide alerts. Notifications for other workspaces still appear as alerts. Assistant shows the workspace of a canvas, request or report. Chats remain available across workspaces. When importing or duplicating a canvas, check the destination workspace and project before confirming. Opening a link to another workspace switches to it. Create a new project in Local and publish it when you want to share it.

### Accounts

- **Settings → Accounts** lists the team hosts you have an account on. You can also reach it from **Profile → Accounts**. An account comes from joining: an invite link from a project's owner (below), or a setup link from the host's admin.
- Your computer keeps its own key for each account, sealed with a key kept in your system's safe storage (the Keychain on a Mac, your Windows account's protection on Windows), never in a plain file. Lanka signs in automatically with that key. Where there is no safe storage (some Linux desktops), the key lasts until Lanka stops, and the page says so.
- When a host ends your session (30 days unused, or an admin suspended you for a while), Lanka signs in again with the key. One the host no longer knows (you or an admin revoked this computer) shows **Signed out**; ask for an invite, or use **Add a device** on another of your computers. A host that doesn't answer leaves you signed in and shows **Can't reach host**.
- **Sign in with password** under **Join workspace** connects another computer if you created a password with a personal invitation. Enter the server address, invited email and account password. If you forget it, request a reset from the operator. Opening a reset link, entering the code and setting a new password revokes all old devices. Use the new password on each other computer.
- **Add a device…** gives a link and a password, valid 15 minutes, once. Open the link on your other computer's Lanka and type the password: that computer joins the same account and gets your projects. **Devices…** lists the computers on your account and revokes one you lost.
- **Sign out** ends the session on the host; **Sign in** signs in again with the key. The trash button removes the account from this computer (and takes this computer off it on the host).
- An address that doesn't answer, or one that isn't a Lanka host, says so. A host whose certificate this computer doesn't trust can't be reached: hosts use certificates your system trusts.

### Optional SSH tunnel

Use this when your administrator runs Lanka on a private server and provides SSH access. A regular HTTPS invitation works without this step.

1. Choose **Join workspace → SSH tunnel** or **Settings → Accounts → SSH tunnel**. Choose **Create SSH key**. Lanka stores the dedicated private key in a protected file on this computer, separate from the key vault and without a passphrase.
2. Choose **Copy key** and send the public key to the administrator. Ask them to authorize only forwarding to `127.0.0.1:3400` on the server. They supply the SSH host, port (usually 22), username and the server’s full `ssh-ed25519` public key. Verify that key with them before connecting. A fingerprint alone won’t work.
3. Enter those details. **Connect when Lanka starts** is checked by default. Clear it for manual startup, then choose **Connect tunnel**. Keep port 3400 free on this computer. The one saved tunnel connects `http://127.0.0.1:3400` here to `127.0.0.1:3400` on the server.
4. Once the status is **Connected**, choose **Paste an invitation** and paste the link for that local address, or choose **Request access** to open the server in your browser. The workspace still requires a Lanka account. If you already have an account password, use **Sign in with password** with `http://127.0.0.1:3400`.

Lanka retries interrupted connections while the tunnel is active. **Stop tunnel** pauses the connection and disables automatic startup. Use **Reconnect** to resume. To correct a hostname or server key before joining, stop the tunnel, choose **Edit details**, verify the server key with your administrator and choose **Connect tunnel** again. **Forget tunnel…** removes this computer’s SSH profile and dedicated key after confirmation. Ask the administrator to remove the old public key from the server. Lanka protects existing workspace connections against switching the local address to another server.

### Publish, invite, join

- **Publish:** a project's settings → **Host** → **Publish to <host>…**. Its canvases, comments and files go to the host, and from then on it syncs: what you or others change shows on every member's computer within moments, with each other's cursors. You are its owner. You need an account on that host first.
- **Invite:** **Invite** in a hosted project's canvas header, or the Host section of its settings. Pick **Can edit** or **Can view**, then **Make an invite link**. Send the link and its **invite password** (about eight letters and digits, easy to say aloud), best by two ways: the link in a chat, the password in a call. You see them only then. A link lasts 7 days and works once unless you said otherwise; each shows its uses left and when it ends, and the trash button revokes it. Ten wrong passwords lock a link for 15 minutes. Owners make and revoke invites.
- **Teams:** a host can serve several teams; each hosted project is in one, shown in the project's settings, and Settings → Accounts lists your teams on each host. Publishing on a host where you're in several asks which team. A team's admins invite people to the team or to one of its projects.
- **Join workspace** is available from the **+** in Workspaces, **Settings → Accounts**, the first New canvas prompt and the empty start page. If you have only an address, choose **Request access**, enter the server domain and open its welcome page. Give your name, work email and the project you need. On an invite-only server, contact the operator directly.
- **Personal invitation** from the operator establishes a new account. Paste the link into **Join workspace** or choose **Open in Lanka** in the browser. Check the server, your name and project role, then enter the one-time code within 72 hours. If the server asks for a new password, enter a passphrase of at least 15 characters and confirm it. The computer uses its own device key for later sign-ins. If you already have an account on this host, ask the operator to add it to the project. Use **Add a device** to connect another computer.
- **Shared invitation** links also work in **Join workspace**. Choose **Preview invitation** and check the host, team and project before entering the invite password.
- **Join** for a shared invitation opens one card in the app showing **Join <project> in <team> on <host>** (a team invite: **Join <team> on <host>**), the invite password, and **Join as** with your name. The first time on a host that makes your account there; on a host where your computer has one already, the project joins that account. The project's canvases come from the host to your computer.
- **Roles:** an **owner** publishes and invites; an **editor** edits; a **viewer** sees every change but can't edit (the canvas header says **View only**). The host's admins change roles and remove members ([ADMIN.md](ADMIN.md)). Removed from a project, or the project deleted on the host, you keep a read-only copy; delete it when you no longer need it.
- Comments stay live when your role changes. In **View only**, you can read new comments. If you were typing a comment, leave its panel open. Your draft returns when you can edit again.

## Work items and milestones

Any note or flowchart shape with a state is an item of the plan. Select it and press **S**, or open a shape's popover:

- **Assignee, state and dates:** proposal, planned, in progress, done (late when its due date has passed), one assignee (only in a project shared with a team), a start and a due date. Due dates show on cards and rows only when near (three days) or past. See [Plans](MANUAL.md#plans-states-owners-and-dates).
- **Priority, estimate, labels, parent and blockers** under **Priority, estimate and more** in the same menu. The label picker opens on its search, keeps its order as you pick, ticks with Enter and makes a new label from the search. An epic counts its children done; an item is **Blocked** while one of its blockers isn't done. The estimate's unit (days or hours) is a project setting. See [Priority, estimates and links](MANUAL.md#priority-estimates-and-links).
- **Repo files:** with a linked repository, the same fold has **Files**: the code the item is about. See [Files on items](#files-on-items).
- **What someone highlighted:** the **Marked** tab, in the panel's Tasks and on the project's Overview page, lists highlighted shapes and notes with highlighted words, tracked or not. A highlight tracks nothing: it notifies nobody, What changed doesn't count it, and something with only a highlight joins no other list. Agents ask for it with `filter=marked`.
- **Milestones:** dated goals such as a prototype, a design review or a release. **Milestones…** on the project's Overview page makes them; an item joins one from its plan fields, and children take their parent's. Closing one can move what is left to the next one; one with a Git tag closes as shipped when that release is published. See [Milestones](MANUAL.md#milestones).
- **From another tracker:** **Import issues** on the Overview page brings Jira, Linear, GitHub or CSV issues in as items, and updates them on the next import. See [Import and export](#import-and-export).

A shape's or arrow's popover also has **Highlight**, in four colours, to draw the eye while you review: over the shape, or along the arrow under its line. It's kept in the diagram's text, stays on its arrow as the diagram changes, and isn't tracked: What changed doesn't count it, and copies leave it behind. Agents read it from a note's `marks` and `arrowMarks` and set it with `set_item`. See [Plans](MANUAL.md#plans-states-owners-and-dates).

## Project views and stats

Each project in the sidebar lists its views (**Overview** and **Git** once a repository is linked) above its canvases; the Git row turns red when CI fails or the link needs attention. Canvases sort by last edit, creation or name (view options, beside **Projects**); while the pointer is over the list its rows hold still, and they re-sort when it leaves. The view options → **Project views** hides the ones you don't use. A project's settings (the ⚙ beside it in the sidebar) hide more for that project only. A hidden view also leaves the page tabs; the tab of the page you're on stays. On a project's page its views are tabs in the page's header, beside the project's name, with **Export project** at its right. When the header runs short the tabs fold to icons, the open one keeps its name, and the row scrolls.

- **Files** live on canvases, where everyone sees them: drop a file on a canvas to add it. There is no separate file list. Files an older Lanka kept on no canvas were put on their own canvas, in a group named **Files**, when you upgraded.
- **Stats** (from the project's settings) shows totals, editing activity and a sortable row per canvas.
- **Settings** (the ⚙ beside the project in the sidebar): the name, estimate unit and options, the host (publish, or members and invite links), **Stats** and **Link a repository…**, and what you see: notifications and which pages show.
- **Summaries:** the Tasks, Stats and Git pages, and Settings → Git, start with one number. A bar, a meter or a few smaller facts sit beside it. Point at a bar's part for its value and share.
- **Git** (a tab once a repository is linked in the project's settings) is the project's Git board. See [Git board](#git-board).

## Git board

Each project can link one Git repository, on GitHub, GitLab (gitlab.com or self-hosted), Gitea or Forgejo: in one dialog the project picks the host (one used before, or a kind and address: GitHub, GitLab, Gitea or Forgejo, github.com and gitlab.com prefilled), pastes a token if it needs one and names the repository: no detour to Settings. The board is on the project's **Git** page (its row in the sidebar). The board, chips and badges use the host's own words (merge requests and `!12` on GitLab, for one).

- **What it shows:** commits, pull requests with their CI, Actions runs (running, passed, failed), releases or tags, and branches. Issues feed the chips and items (below). Click a row for its details and CI runs. The project's Git row in the sidebar turns red when CI fails on its branch.
- **Linking:** the project's settings → **Link a repository…**. Type `owner/name`, pick what Lanka may read, then **Make a token on GitHub**: GitHub's page opens filled in. Choose only this repository, create the token, paste it, **Test and link**. Leave the token empty for a public repository.
- **What Lanka may read:**
  - **Activity only** (default): Actions, Issues, Pull requests and Commit statuses, read-only. No Contents, so the token can't read files or download the code. The log is then built from CI runs, pull requests and pushes, and says so. Releases show as tags.
  - **Activity and commits:** adds Contents: read, for the full log, releases and branches. The token can then read code.
  - Pull requests: read still shows the lines a pull request changes, and Actions: read its build logs. Lanka itself never asks for either.
- **Tokens:** fine-grained only (`github_pat_…`). Lanka tests each one against GitHub, keeps it encrypted in the database, and never sends it back to a page, log or export. Backups contain it (encrypted), like other secrets. **Paste a new token…** replaces it; **Unlink** forgets it. To end it for good, delete it on GitHub (Settings → Developer settings → Fine-grained tokens).
- **How fresh:** GitHub can't reach your computer, so Lanka asks. With the board open: runs every 30 s while one is going, else every minute; nobody looking: every 15 minutes. Unchanged answers don't count against GitHub's limit (5,000 an hour per token). Without a token GitHub allows 60 an hour per address, so a public repository updates every 5 minutes with the board open.
- **Alerts:** when CI fails on the default branch, you get a notification and the Git icon a dot. When GitHub refuses the token, or it ends within 14 days, you hear about it.
- **Settings → Git** lists every linked repository: its host, state, who linked it, when its token ends and how many requests it used this hour.
- **Git hosts:** no host is built in. A host shows up on **Settings → Git** once a project links a repository on it; there you also change a host's token or remove it, and **Add host** (the same kind and address form as the link dialog, plus an optional name, API address and read-only host-wide token) adds one ahead of time, and **Check the certificate** of each. In **Link a repository** you pick the host and write the repository as `group/project` (GitLab, subgroups too) or `owner/name`; with a host-wide token you can use it instead of pasting a token per project. Each host takes its own personal access token (GitLab `read_api`, and `api` for write-back; Gitea and Forgejo `read:repository`, `read:issue`, and `write:issue`, `write:repository` for write-back); **Link a repository** opens the host's token page. Steps, and how to trust a private certificate authority (add it to the system's trust store): [docs/ADMIN.md](ADMIN.md#your-own-git-host).
- **Links in notes:** paste a full GitHub link to the linked repository into a note: a pull request, issue, commit, Actions run or release. It shows as a chip with its live state: open, draft, merged or closed, CI passed, failed or running. Hover for the title, author and time; a click opens GitHub. Links to other repositories stay plain links, and so does anything Lanka can't see. Short forms such as `#12` aren't turned into chips.
- **Releases ship milestones:** a milestone with a Git tag closes as shipped when the board sees a published release with that tag. Its items' owners are told. See [Milestones](MANUAL.md#milestones).
- **Mentioned in:** a pull request's or commit's details on the board list the notes that link to it; a click opens the note.
- **Items and the code:** a tracked note or shape is tied to the pull requests and issues it links to (in its text, or its diagram line), to any pull request or issue whose description links to the note (its address, `…/c/<canvas>?node=<note>`), and to any pull request from a branch whose name ends in the note's mark (`…-lk-1a2b3c4d`, the first 8 characters of its id; **Start a branch** names it so). The note's header, the **Tasks** window and the project's Overview page (a **Code** column) show the PR's state and CI, and the issue's. Rules, not guesses, mark what is out of step: **Merged, not done** (with **Mark done**), **Code may differ** (the note's words changed after the PR merged; links alone don't count), **Closed unmerged**, **CI failing**, and **Issue closed, not done** (every issue on an item that is planned or in progress is closed, and no pull request on it is open). Each shows once in **Changes** and counts in the daily digest. All of it comes from the board's cache: no extra GitHub calls. Agents read the board with `repo_board` (MCP) or `GET /api/v1/projects/{id}/repo`.
- **Files on items:** see [below](#files-on-items).
- Chips use the board's data. Items it doesn't hold (an older pull request, say) cost one GitHub call each, at most 30 per 10 minutes per repository (6 an hour without a token), and are kept for an hour (2 minutes while open or running). Issues need Issues: read on the token; the pre-filled token has it. A token made before it leaves issue links plain and items without their issues: paste a new one.

### Issues and branches from items

The board reads; with a **write token** Lanka can also open an issue or start a branch for an item (a tracked note or flowchart shape). Without one, it gives you the text to use instead.

- **Open it:** **Issue or branch…** among a note's tools (⋯ when the note is narrow), in the state menu (S), in a diagram shape's popover under its state, beside a row in the panel's **Tasks**, or in a row's menu on the project's Overview page. It shows where the project links a repository.
- **Issue:** the title is the item's name; the body a short excerpt of the note and a link back to it. Edit both, then **Open issue on GitHub**. Lanka writes `Issue: <its link>` at the end of the note (or puts the link on a shape's `%% lanka` line), so the chip, the note's badge and the drift rules see it at once. If someone else is editing the note, Lanka opens nothing and says so; your own editing doesn't stop it.
- **Branch:** the name is the item's words and its note's mark (`login-with-sso-lk-1a2b3c4d`), so pull requests from it tie back to the item. **Make it on GitHub** makes it at the default branch's newest commit and gives `git fetch origin && git switch <name>` to copy; without the write token you copy `git switch -c <name>` and push it yourself.
- **Without a write token** (or as a viewer on a hosted project): **Copy title**, **Copy body**, and **Open GitHub's form**, filled in. Then paste the issue's link into the item.
- **Who may write:** you, on canvases you can edit, and your agents (`create_issue`, `start_branch`; never a read-only token). At most 20 issues and branches per project in 10 minutes.
- **The write token:** Git page → ▾ beside **Refresh** → **Allow issues and branches…** (**Write access…** once set). It is a token of its own: the board keeps reading with the read token, and a new read token or the same repository linked again keeps it; linking another repository drops it. Lanka tests it, keeps it encrypted, and never sends it to a page, agent, log or export. **Remove** forgets it; delete it on GitHub to end it.
- **Its permissions** (a fine-grained token, only this repository; **Make a token on GitHub** opens the form filled in): **Issues: Read and write** to open issues, and **Contents: Read and write** to make branches. Metadata: read comes with them. Contents: write could also push code; Lanka uses it only to make branches. Choose **Issues only** to leave it out: branches then stay a line to copy. When GitHub refuses a write for lack of a permission, the Git page says which one.

### Implement with Claude Code

In a project with a linked repo, right-click a note or selected words and choose **Implement…**, or press **Implement with Claude Code…** in an item's **Issue or branch…** dialog, which also covers flowchart shapes and Tasks rows. A new Claude Code session then works on that item.

**Claude Code needs the repository on your computer, or git access to clone it.** In the app it works in the project's **code folder** (below); without one, it checks the folder it starts in by its remote and otherwise asks you where the code is, or where to clone it with the access this computer already has. It never searches your computer for it. With neither, it stops, changes nothing and tells you what's missing. It never asks for a password or a token in the chat.

**The code folder** (the app only): on the project's **Git** page, **Code on this computer** says where you keep the project's code, like `~/code/my-project`. Claude Code works there when it answers you in Lanka and for **Implement…**, and may read there without asking. When it needs a folder you haven't set, it asks you in the chat and saves your answer. A folder must be the project's own: not your home folder, a disk, or Documents, Desktop, Downloads or iCloud Drive themselves. Searching those makes a Mac ask you for permission for each, under Lanka's name.

It works on a new branch, keeps the spec current as it goes, and puts the note's link in the pull or merge request. It asks you before pushing and never merges. In the app, **Start Claude Code** opens it in a terminal. A browser (Lanka run from source) can't start anything on your computer, so there you copy the prompt into Claude Code yourself. People who only view a canvas don't get this.

### Files on items

An item can name the files in the linked repository it is about. From a note you open its code; from a file, a person or an agent finds its spec; and Lanka says when a file changed after the item was done.

- **Adding them:** **Files** under **Priority, estimate and more**, in the state menu (S) and in a shape's popover. Type part of a path and pick one of the repository's paths, or type the whole path and press **Enter**. A folder ends in `/` and covers what is in it. Up to 20 per item. It shows where the project links a repository.
- **Each file** shows how long ago it last changed on the default branch and opens on GitHub. A note's header counts its files.
- **Suggestions** come from one call for the repository's tree at its newest commit, kept until the branch moves. They need **Contents: read** (**Activity and commits** when linking). Without it there are no suggestions and no error: type the paths. A very big repository gets some paths, not all.
- **File changed after done:** when a newer commit on the default branch changes a done item's file, or a file in its folder, the item says so: an amber count in the note's header, the file in the state menu, **File changed after done** in Tasks and once in **Changes**, the digest and watching agents. Each file's newest commit costs one GitHub call, from the chip lookups' budget (30 per 10 minutes per repository), and is kept until the branch moves.
- **From a file to its items:** the panel's **Tasks** and the project's Overview page filter by a file or a folder, with the same suggestions. A file finds the items naming it or a folder holding it; a folder also finds the items naming a file in it. The page keeps the filter in its address (`?file=`). It shows only where the project links a repository.
- **Agents:** `set_item` `files` (v1 `PATCH`) links them; `list_items` `file` (v1 `GET /items?file=`) finds the items about a file, or a folder holding it. A read-only token can look but not link. The rules for coding agents (`/lanka:spec`, the snippet for a repo's `CLAUDE.md`) say to look up a file's spec before changing it.
- **In the files:** `files` on a note in `canvas.json`, `file <path>` parts on a shape's `%% lanka` line. Copies keep them.

## Icons in diagrams

Click a flowchart shape, then **Icon**: common icons show at once; type plain words ("customer", "payment", "queue", "aws lambda") to search the bundled packs (Logos, with AWS, Azure and Google Cloud services; Material Design Icons; Carbon), best matches first, and pick one (pointing at an icon shows its name), then its background (none, square, circle, rounded). **Picture** shows a small picture from the canvas's own files instead, or uploads one, framed the same four ways. Icons sit on a light tile, so dark logos show in dark mode too; the **Personalize** → **Icon tiles** → Match theme gives them the shape's own colour. In the text it's `A@{ icon: "logos:aws-lambda", label: "Orders" }` or `B@{ img: "files/logo.png" }`.

Agents look names up with `find_icons` (MCP) or `GET /api/v1/icons?q=`. Every bundled pack is under an open licence.

## Arrow types

Click a flowchart arrow and pick what it means at the top of its popover: **Flow** (the plain line, the next step), **Call**, **Event**, **Data**, **Depends on**, **Error**, **Blocks**, **Handoff**, **Trigger** or **Physical**. Each type has its own line and a Lucide symbol before its label. It's context for the people and agents reading the diagram, not logic. The label says which one (`charge(amount)`, `order.paid`). It's kept on the arrow's `%% lanka arrow` line, What changed counts it, and copies keep it. Agents read it from a note's `arrowTypes` and set it with `set_item`. The table is in [Diagrams](MANUAL.md#diagrams).

## A canvas inside a shape

Any flowchart shape or subgraph can hold a canvas: click it, then **Add a canvas inside** (or **Use a canvas…**). The shape turns into frosted glass, with the notes inside fuzzy behind it and a bar for progress; a click fades over to that canvas, and the toolbar's first button, the path in the page's header, or Back take you out again. Its **⋯** opens the usual popover. In the sidebar the inner canvas sits under the outer one, with a rim for its progress. The inner canvas is an ordinary canvas in the same project; one that isn't in your library shows a lock. Copies leave it behind. Details in the [manual](MANUAL.md#a-canvas-inside-a-shape).

## The right-click menu

Right-click on a note. With words selected you get **Bold**, **Italic**, **Strikethrough**, **Code**, **Link**, **Clear formatting**, **Highlight** in yellow, green, pink or blue, **Turn into**, **Comment** and **Copy**, in a note and in its editor. They work on words with formatting inside them too, and a highlight keeps that formatting. In the text a highlight is `==words==` for yellow or `==pink:words==` for another colour, and you can type it. Right-click highlighted words, with nothing selected, to change the colour or take it off. **Ask the Assistant** sends the words or the note to your chat: **Explain this**, **Challenge this**, **Make a spike**, **Make it shorter**, **Turn into a flowchart**, **Turn into tasks**, or **Ask…** to finish the question yourself. Viewers get what changes nothing. Hold **Shift** for the browser's own menu. The [manual](MANUAL.md#the-right-click-menu) has the whole table.

## Comments

Click the comment button on a note to start a thread in the panel's **Comments**, or select words in a note, right-click and choose **Comment**: the thread quotes them and they stay highlighted for everyone, following edits (see [Quotes in comments](MANUAL.md#quotes-in-comments)). **Attach** adds pictures and PDFs to a comment or a reply (or paste or drop them): pictures up to 10 MB, PDFs up to 20 MB, 4 per comment and 12 per thread. Pictures are cleaned as in asks; PDFs are kept as sent and show as file chips that open or download. Type `@` to mention someone who can open the canvas (on a hosted project, its members). Editors and the thread's author resolve threads; a reply reopens one. AI agents can read and answer comments through the API and MCP (`list_comments`, `add_comment`), see what a thread quotes, and look at its pictures and PDFs (`read_comment_files`). **Show** on a thread goes to its note and fades the rest of the canvas until you press Esc or click the canvas; a row in **Tasks** does the same for its item.

## Import and export

- **Import:** in the New canvas prompt, choose **Import…**. Pick a folder of Markdown files (an Obsidian vault works) or a zip. You get a note per file, a group per subfolder, and the images. A long file becomes pages at its `## ` headings; links between the files stay as written. A zip exported from Lanka comes back as it was. You can also drop `.md` files straight onto a canvas.
- **Issues from another tracker:** **Import issues** on a project's Overview page (or **Import issues here…** in a canvas's menu) brings a Jira or Linear CSV export, any other CSV, or the linked repository's GitHub issues in as tracked notes: states, owners, priorities, estimates, labels, dates, milestones, epics as frames with their items, blockers, and a link back to each issue. A preview shows how statuses, priorities and assignees map before anything is written; owners come only from people who can open the canvas. Importing again later updates the notes it made, field by field, and keeps what was changed in Lanka. Details in the [manual](MANUAL.md#importing-from-another-tracker).
- **Export:** the **Export** menu downloads the canvas as a zip or as one Markdown file, or draws it as a PNG or PDF. Images show the selection, or everything when nothing is selected.
- **A whole project:** download it as one zip: **Export → Whole project as zip**, or **Export project** on the project's page. It holds each canvas in Lanka's format and as one Markdown file, their comments, the project's milestones (`milestones.md` and `milestones.json`, with progress over what you can open), plus a README of what's in it.
- **A project back in:** **New project → Import ZIP…** takes a zip from **Whole project as zip**, from this Lanka or another, and makes a new project you own: each canvas, with links between its canvases kept, and the milestones, closed ones closed. Comments and history stay in the zip to read.

## Working offline

Your projects live on your computer, so Lanka needs no network. If the window loses Lanka's engine for a moment, the page's header says "Offline · changes sync later"; keep editing, and your edits are saved when it's back.

A project on a team host works offline too. If the header says **offline · changes sync later** beside the host name, keep working on the canvases already on this computer. Your teammates will see your changes once the connection returns and any conflicts are resolved. New canvases from the team arrive then too. If the header says **Signed out**, sign in again in **Settings → Accounts**.

**Review conflicts** appears across the app when a shared canvas needs a decision. For example, if you changed Monday to Tuesday and a teammate changed it to Friday, you see both versions. The team keeps seeing Friday. Choose **Keep mine**, **Keep team version** or **Merge manually** for note text. Choose a version for each conflicting task field too. **Apply choices** shares the result along with any independent edits to that canvas. **Review later** leaves those edits on this computer. Refresh the comparison if someone changes it again. Copy a draft before refreshing or closing the window.

If you return as a viewer, you can copy your work, wait for edit access or explicitly discard your unshared changes. Regaining edit access leaves them private until you choose **Share my edits** and **Apply choices**. Check any remaining differences before sharing. Removal leaves a read-only copy. A new invite to the same project on the same host reconnects that copy and lets you review unshared edits. A restored canvas reopens on teammates’ computers without restarting Lanka.

## Your look

Select your initials at the bottom of the sidebar. **Profile → Theme** switches between Sync with OS, Light and Dark. On a Mac, the arrows beside the Lanka logo move back and forward between pages.

**Profile → Personalize…** and **Settings → Appearance** share the same live preview. Try a single accent colour or choose four colours for the corners of the frame. On Mac and Windows 11, **Window opacity** changes the frame and canvas background together. Notes stay solid. **Colour each part** gives the notes, windows and frame their own colours. See [Your own look](MANUAL.md#your-own-look) for details.

Lanka keeps these choices with your data, so they stay across restarts and updates; they are yours, and never sync to a host. Diagram layout, icon tiles, the scroll wheel, sounds and the window layout stay with the window. There is no team-wide look.

## Keyboard and accessibility

Choose **Help** in the sidebar or press **?** to see keyboard shortcuts and how to write notes. The sidebar, the panel and canvases work from the keyboard: ⌘K goes anywhere, ⌘. opens or closes the panel (Esc in it goes back to the page, ⇧Esc closes it, ← → move along its tabs), Tab reaches the toolbar, then the notes (named for screen readers); Enter edits, F2 renames, arrow keys move notes, Esc steps back. Focus rings stay visible, also in high-contrast (forced colours) mode, text meets 4.5 : 1 contrast, and buttons are at least 24 px. Uploads show their progress. With your system's reduce motion setting on, things fade instead of moving, and a dragged note follows the pointer exactly. **Profile → Personalize…** lets you choose Light, Dark or Sync with OS. Dark uses a black background. **Diagram layout** there picks Lines (right angles) or Curves for flowcharts, and **Scroll wheel** picks whether the wheel pans (the default, for trackpads) or zooms (for a mouse). Drag the sidebar's or the panel's inner edge to resize it; double-click goes back to the default width. Both keep their width.

## What changed

When you come back to a canvas, what others changed since you last looked shows on it: changed notes get an outline and a tag (what, who, when, and the flags **Architecture**, **Scope** or **Dates**), shapes added to a diagram get a small **New** mark, and deleted notes show as dashed ghosts where they were, with **Restore**. The page's header says "5 changes since 14 Oct, 14:05"; click it for the panel's **Changes** (with nothing selected; ⌘. opens the panel): All, Flagged and Mine, **Highlight on canvas**, a menu for since when (since you last looked, today, the last 7 days, a day), and **Show diff**, which compares the note with the version you last saw in History. History also lists state, owner and due changes between versions.

The changes stay while you are on the canvas. Leaving after 10 seconds in view counts what you were shown as seen; **Mark seen** counts it at once. Your first visit to a canvas shows nothing and starts the count. The sidebar counts each canvas's changes beside its name, and the daily digest opens the canvas with the most. Your own edits (and your agents') never count.

## Notifications

The **Notifications** popover (the bell at the top right on Mac or at the top of the sidebar elsewhere) shows when someone mentions you or replies in your thread on a hosted project, gives you a task or changes one you own, and when your agent answers or needs you. **System notifications**, at the top of it, show them on your computer while Lanka isn't in front: on by default in the app, your choice in a browser. **Send a test** shows one at once; if nothing appears, allow Lanka (or your browser) in your computer's notification settings. New ones also pop up as cards at the top right of the page, clear of the panel. **Play a sound for new notifications**, at the bottom of the popover, adds a short chime. **Personalize** → **Sounds for state changes** adds a sound when you change a state (off by default).

- **What changed:** you hear at once when someone else changes an item you own (its state, due date or owner, or a flagged edit of its note) or makes a flagged change on a canvas you created. Once a day, from 08:00 your computer's time, a digest per project sums up what changed on canvases you can open since you last looked: "Team: 3 canvases, 14 changes, 3 flagged". The same morning check marks items that are late, in progress with no change for 14 days, planned without an owner and due within 14 days, and proposals with 5 or more votes. Turn it off with **Daily digest of what changed** at the bottom of the bell's Notifications.
- **Per project** (at the bottom of Notifications, or in the project's settings): **Everything**, **Mentions only** (mentions, owning an item and changes to yours) or **Nothing**.
- **Unfollow** a thread (the button on a comment thread you wrote in): no more notifications about its replies; mentions still come.

## Privacy

Everything stays on your computer, except hosted projects, which sync through their host. Notifications are kept 90 days, editing minutes with names 90 days (then only totals); note versions and agent chats until you delete them.

Pictures in notes that live on other sites (`![](https://…)`) come through Lanka, so those sites never see who opens a note; the page loads no images from elsewhere. They come only from public addresses: put a picture from your intranet on the canvas instead. PNG, JPEG, GIF and WebP up to 10 MB; SVG and other formats are turned into PNG.

A server operator can send personal invitation links by email when the host has a mail relay. The one-time code is delivered separately. Desktop notifications stay in Lanka.

## Trash and backups

- Deleted canvases go to **Deleted** (at the very bottom of the sidebar, or ⌘K) for 30 days. Restore them, with their project, or delete them for good. Deleted projects wait there too. A template in Deleted isn't offered in New canvas; restored, it is again.
- Files taken off a canvas (cleanup, or their node deleted) are listed under **Recently deleted** (the panel's **Changes** with nothing selected, then its **⋯** menu) for 30 days. An hourly cleanup removes them after that, along with half-written files left by a crash.
- Backups copy the database in a background thread, so "Back up now" doesn't pause your work.
- Note versions: all of the last 30 days stay, then one per day, and after 90 days one per week; a note's first and newest versions always stay.
- Deleted notes stay under **Recently deleted** (**Changes** → **⋯**) for 30 days. Restore puts them back where they were.
- Every night (03:00 by default) Lanka backs up the database, every note and canvas.json, and the attached files (canvas files and comment pictures) to `data/backups`. Files that didn't change are hard links to the backup before, so each one adds little.
- **Snapshots** between the nights: the same backup every 4 hours by default (Off, or every 1 to 12 hours, in Settings → Backups), kept for two days. A bad afternoon then costs hours, not a day.
- **A copy on another machine:** mount a folder from a NAS or another computer and set `LANKA_BACKUP_COPY` to it in Lanka's environment ([ADMIN.md](ADMIN.md#a-copy-on-another-machine)). Each finished backup is copied there and checked (the database opened and checked, the notes archive read through), with unchanged files shared between copies. Settings → Backups shows the newest checked copy, a failed copy (also in Notifications), and warns when the folder sits on the same disk.
- A backup is checked before it counts. If one fails, you get a notification and the Backups card says so.
- Set the time and how many to keep, run one by hand, and download them under Settings → Backups.
- Backups hold your notes, settings and agent chats. Treat them as secrets, and don't hand them around. They don't hold the **key**, which encrypts Git tokens: it stays in `lanka.key` beside the database. Save it once, apart from the backups (a password manager suits it). Lanka makes the backups folder, each backup and the database readable by its own user only; on a NAS share, set its access to match.

To restore a backup, quit Lanka and put the backup's contents back over the data folder (the database, the notes and the files); keep what was there beside it. On another computer the backup's key (`lanka.key`) goes in first, or Git tokens must be entered again.

## Updating

Before opening an existing library with 1.0.0, quit Lanka and [back up the data folder](INSTALL.md#the-desktop-app). The journal upgrade runs on first launch. Returning to an older app requires restoring the older data folder.

Open **Profile → About Lanka** for the version, build, GitHub project, license and third-party notices. On the desktop, **Check for updates** looks for a public GitHub release without installing it. On macOS these commands are also in the **Lanka** menu. On Windows and Linux they are in **Help**.

If you built from source, pull the changes, run `pnpm install --frozen-lockfile` and [rebuild the app](INSTALL.md#building-the-app). If you installed a release with updates enabled, choose **Restart to update** when prompted. **Download Lanka …** means you need to install the new build manually.

### Releasing a version

For maintainers, preparing a source snapshot and publishing installers are separate steps. The [changelog](CHANGELOG.md) records the version. Run the following checks on the intended source revision. They leave Git history and tags untouched.

```bash
node scripts/release.ts --check 1.0.0
node scripts/release.ts --notes 1.0.0
pnpm licence-check
node scripts/notices.ts
```

Check the [third-party notices](THIRD_PARTY_NOTICES.md) and review any generated changes before publishing. The [release workflow](DEVELOPING.md#releases-and-updates) builds installers only after a release tag is pushed.

## Assistant usage

Choose **Usage** at the bottom of the sidebar or open **Settings → Usage**. The report opens over your workspace. Filter by provider, then choose **Tokens** or **Cost** for the past 7, 30 or 90 days. Hover over the chart or focus it and use the arrow keys to inspect a day. The table groups runs by provider or by day.

Lanka counts background runs on this computer when the CLI reports token usage. Input includes cached reads. **Cost** adds up the estimates the CLI supplied and shows how many runs reported a price. Your bill may differ. The report excludes separate terminal sessions and runs from before usage tracking began.

**Limits** shows the last allowance each provider reported during a background run, including the percentage left and any reset time. Check the report time before relying on it. **Refresh** reloads the reports saved on this computer. A report disappears at reset or, if the provider supplied no reset time, after 24 hours. If there is no current report, check the allowance in your provider’s CLI.

## Settings

Choose **Settings** at the bottom of the sidebar. It opens over your current canvas or page. Press **/** to search, then **Enter** to open the first match or **↑** and **↓** to choose another. **Esc** clears a search in progress. Close Settings with **×** or **Esc** to return to your work.

- **General** controls system notifications, notification sounds, the daily digest, canvas order and dates in the sidebar, and whether the scroll wheel pans or zooms.
- **Appearance** previews the theme, colours and canvas texture. It shares the choices in **Profile → Personalize…**.
- Under **Workspace**, manage team hosts in **Accounts** and repositories in **Git**.
- Under **Assistant**, open **Providers** to connect a CLI or [**Usage**](#assistant-usage) to review activity and limits.
- Under **This computer**, **Backups** covers scheduling, retention, snapshots, uploads, polling and rebuilding indexes. **Advanced** manages API tokens.

Problems (a canvas that can't be saved: it stays in memory and retries, "Not saved yet"; low disk space; failed backups) come as notifications. `GET /api/health?deep=1` checks the database, the library, disk space and saving; the engine waits for it before it says it's ready.

The nightly backup hour follows the computer's time zone (`TZ`).

Any of these can be fixed in Lanka's environment instead ([INSTALL.md](INSTALL.md#from-source)). The page then shows that value read-only. Lanka checks these settings at start and stops with a clear message when one is wrong (say `LANKA_BACKUP_HOUR=3am`). Logs leave out query strings, so searches don't land in them.
