<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/feature-architecture-dark.jpg">
    <img alt="Lanka — From the big picture to individual tasks, live with your team. A city bike share team maps the rider’s journey, assigns the End trip task and plans pilot rides." src="docs/images/feature-architecture.jpg" width="100%">
  </picture>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/early-alpha-dark.svg">
    <img src="docs/images/early-alpha-light.svg" alt="Early alpha">
  </picture><br>
  Lanka is in early alpha. Back up your library before trying it with your team.
</p>

<p align="center">
  <b>Plan, spec and track engineering projects on one live canvas.</b><br>
  Map out the project with your team. Work through the details together, then turn notes and diagram steps into tasks on your Kanban board.
</p>

<p align="center">
  <strong>Download Lanka 1.0.1</strong><br>
  <a href="https://github.com/YlitaloJuha/lanka/releases/download/v1.0.1/Lanka_1.0.1_aarch64.dmg">Mac (Apple silicon)</a> ·
  <a href="https://github.com/YlitaloJuha/lanka/releases/download/v1.0.1/Lanka_1.0.1_x64-setup.exe">Windows (x64)</a> ·
  <a href="https://github.com/YlitaloJuha/lanka/releases/download/v1.0.1/Lanka_1.0.1_arm64-setup.exe">Windows (ARM64)</a> ·
  <a href="https://github.com/YlitaloJuha/lanka/releases/tag/v1.0.1">Release notes</a>
</p>

[Explore the features](https://ylitalojuha.github.io/lanka/) · [Build from source](docs/INSTALL.md#building-the-app) · [Self-host with Docker Compose](docs/INSTALL.md#docker-compose-on-linux)

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/canvas-dark.png">
    <img alt="Lanka’s desktop canvas with an illustrated riverside bike route, dock light colours, a station table, a pilot checklist and diagrams of the ride and return." src="docs/images/canvas-light.png" width="100%">
  </picture>
</p>

Try the bike share project in **New canvas → Welcome to Lanka**.

## Live specs

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/feature-live-dark.jpg">
    <img alt="Bea asks how to confirm a bike return when the rider’s phone is offline." src="docs/images/feature-live.jpg" width="100%">
  </picture>
</p>

- **Markdown notes on a canvas.** Tick a checklist and the progress bar follows. Copy a hex colour from its swatch or turn the first picture into a cover. Group notes, tables, equations and code in frames. Each note is a Markdown file you can open in any editor.
- **Diagrams from text.** Flowcharts and sequence diagrams in Mermaid's syntax, drawn by Lanka itself, with icons and pictures in their shapes. Click a shape to edit it; the text stays the source.
- **Edit together.** Work on different notes at the same time and see teammates’ pointers. A note shows who is editing it. Quote the exact line in a comment, attach a screenshot or PDF, then check **What changed** when you return.
- **Templates are worked examples.** A feature spec, design doc, decision record, release plan and incident review, each filled in as a real case, so you see how a good one reads before you overwrite it.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/feature-diagrams-dark.jpg">
    <img alt="The rider’s journey with task owners and progress beside the Mermaid source for the bike return sequence." src="docs/images/feature-diagrams.jpg" width="100%">
  </picture>
</p>

## A Markdown Kanban board for your spec

Choose a step in a flowchart, such as **End trip** in the bike share project. Set it to **In progress** and it appears on the project's Kanban board. Open the card to see the spec and the linked pull request. Drag it to **Done** and the shape on the canvas updates too.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/feature-plan-dark.jpg">
    <img alt="Bike share milestones, the Kanban board and a note with its assignee, status and dates." src="docs/images/feature-plan.jpg" width="100%">
  </picture>
</p>

- **Any note or shape is an item.** Press **S** for a state, start and due dates, priority, an estimate, labels, a parent and blockers, and in a team's project an owner. A flowchart's boxes show where the work is.
- **Overview, milestones up front.** A project's Overview leads with its milestones, their progress and days left, then every item from every canvas as a table, a **Kanban** board or a timeline.
- **My tasks** gathers what is yours across projects.
- **Import issues** from a Jira or Linear CSV export, another spreadsheet saved as CSV, or a linked GitHub repository.

### Moving from Jira to Lanka

Lanka is free under the MIT licence. The desktop app works offline on your own computer. To share projects, your team [runs one small server](docs/INSTALL.md#a-team-host).

Export a few Jira issues as CSV with all fields, then choose **Overview → Import issues** in Lanka. Preview the changes before you import.

| Jira data | What happens in Lanka |
|---|---|
| Issues and epics | Issues become Markdown notes. Each epic gets a frame around its items. |
| Statuses and assignees | Map statuses in the preview. In a shared project, match assignees to teammates. |
| Sprints and story points | The importer skips both. You can use Jira fix versions as milestones. |
| Later changes | Import a fresh CSV to update matching issues. If you also changed a field in Lanka, your edit stays. |

[See all supported fields and import limits](docs/MANUAL.md#importing-from-another-tracker)

## Git beside it

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/feature-git-dark.jpg">
    <img alt="Pull requests and CI results beside the tasks they implement, including the End trip card." src="docs/images/feature-git.jpg" width="100%">
  </picture>
</p>

- **Any Git host, all alike.** Link a project's repository on GitHub, GitLab, Gitea or Forgejo, hosted or your own server.
- **The Git board** shows commits, pull or merge requests with their CI, releases and branches; chips on notes link the work to the spec.
- **From item to branch.** Open an issue or a branch from an item; a milestone with a tag closes as shipped when that release is published.

## Review the spec with Claude Code or Codex CLI

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/feature-ai-dark.jpg">
    <img alt="Codex CLI diagrams when billing stops while Claude Code reviews bike returns without a phone signal." src="docs/images/feature-ai.jpg" width="100%">
  </picture>
</p>

Open **Connect AI** at the bottom of the sidebar. On macOS and Windows, choose **Set up** for one provider or **Set up all** for both. Lanka checks for existing tools, installs missing CLIs and guides you through browser sign-in. [Connect an existing installation](docs/GUIDE.md#connect-ai-claude-code-and-codex-cli) if you already use one.

Use **Assistant** to check a spec for missing details. For example, the bike share team could ask about a rider returning a bike without a signal.

> The bike is locked, but the rider’s phone is offline. How will they know billing has stopped? Check the plan for gaps and suggest a test for the pilot.

- **Show the exact problem.** Paste a screenshot, open its preview and draw an arrow or add a label. Choose a model and reasoning effort before sending.
- **Decide what can change.** Use **Read only** for a question. The default **Propose** gives you a [private preview](docs/MANUAL.md#review-suggestions-in-chat) where you can edit the wording and apply selected notes. **Direct write** applies to one message. The shield menu sets provider permissions separately. When a tool asks for permission, approve it once or decline it in chat.
- **Follow other chats.** Collapse the session list for more room. Hover over the sessions button or focus it with Tab to see what’s running, how long it’s taken and which chat needs your input.
- **Check usage.** [Usage](docs/GUIDE.md#assistant-usage) shows tokens, estimated costs and remaining allowances when your provider reports them for runs on this computer.

You can also work from a terminal or [an MCP app](docs/CLAUDE-CODE.md#mcp-app-views). Claude Code’s Lanka plugin can bring a repository’s docs onto a canvas and keep the spec up to date as you code.

## Work offline with your team

Run one Lanka host for your team with [Docker Compose on Linux](docs/INSTALL.md#docker-compose-on-linux) or [build the host from source](docs/INSTALL.md#build-the-host-from-source). Connect over HTTPS or choose the [built-in SSH tunnel](docs/INSTALL.md#ssh-only-access) for a private server. Invite people as editors or viewers. Editors can work on different notes together, and the host coordinates who can edit each note.

You can keep editing offline. If you and a teammate change the same text, **Review conflicts** shows both versions when you reconnect. Keep either one, merge the text yourself or defer the decision. While you decide, your teammates still see their version.

If you return with view-only access, you can copy your edits or keep them on your computer. Getting edit access back leaves them private until you choose to share them. [See how reconnecting works](docs/GUIDE.md#working-offline).

## Yours

- **Plain files.** Every canvas is a folder of Markdown and JSON on your disk, readable by people, scripts and agents.
- **Your machines.** Projects live on your computer and the host your team runs. AI is optional. When you use it, your chosen provider processes the context you share.
- **Open, all the way down.** MIT licensed, built only on openly licensed code, fonts and images.
- **Made for long days.** Choose a theme and accent in **Settings → Appearance**. Window opacity also applies to the canvas background on supported desktops. Navigate with the keyboard, zoom the canvas or read one note at a time.

## Get Lanka

- **[Download for Mac](https://github.com/YlitaloJuha/lanka/releases/download/v1.0.1/Lanka_1.0.1_aarch64.dmg)** · Apple silicon · Signed and notarized disk image (.dmg)
- **[Windows x64](https://github.com/YlitaloJuha/lanka/releases/download/v1.0.1/Lanka_1.0.1_x64-setup.exe)** · Intel and AMD PCs
- **[Windows ARM64](https://github.com/YlitaloJuha/lanka/releases/download/v1.0.1/Lanka_1.0.1_arm64-setup.exe)** · Windows on Arm PCs

Both Windows installers are unsigned and may trigger a SmartScreen warning.

[Verify the checksums](https://github.com/YlitaloJuha/lanka/releases/download/v1.0.1/SHA256SUMS) or [read the installation guide](docs/INSTALL.md). If you have an older library, [back it up before opening it with 1.0.1](docs/INSTALL.md#the-desktop-app).

| Read | For |
|---|---|
| [Guide](docs/GUIDE.md) | Everything Lanka does, by topic |
| [Manual](docs/MANUAL.md) | Notes, Lanka's syntax, diagrams, plans and what changed |
| [Claude Code and Codex CLI](docs/CLAUDE-CODE.md) | How Connect AI, the plugin and the MCP App views work |
| [Security](docs/SECURITY.md) | Reporting a problem privately |
| [Changelog](docs/CHANGELOG.md) | What changed |

## Repository layout

```
apps/web          The web app: React, Vite, React Flow, CodeMirror, Yjs
apps/engine-rs    The engine, lanka-engine (Rust): one person's Lanka
apps/desktop-rs   The desktop app (Tauri 2)
apps/host-rs      The team host, lanka-host (Rust)
apps/host-admin   The host's admin page, lanka-host admin (React)
apps/mcp-views    The MCP App views Lanka's tools show
crates/lanka-sync The sync protocol both Rust servers speak
packages/core     Shared TypeScript
e2e               Playwright browser tests
docs              Guide, manual, install, admin, architecture, changelog
```

## Develop

**Maintenance mode.** New features are on hold. Updates focus on security, compatibility and bugs that affect existing workflows.

Read [ARCHITECTURE.md](docs/ARCHITECTURE.md) and [DEVELOPING.md](docs/DEVELOPING.md), then [CONTRIBUTING.md](docs/CONTRIBUTING.md). Ideas go to Discussions, bugs to the issue forms, and security problems privately, as [SECURITY.md](docs/SECURITY.md) says.

## Licence

Lanka is open source under the [MIT License](LICENSE). Copyright (c) 2026 Juha Ylitalo. The open-source software inside Lanka and its licences are listed in [`docs/THIRD_PARTY_NOTICES.md`](docs/THIRD_PARTY_NOTICES.md): the web app's (in the app: About → third-party notices), the desktop app's, the engine's and the team host's.

Lanka is provided "as is", without warranties or conditions of any kind. You run it at your own risk: its authors aren't liable for data loss, breaches or other damage from its use (the licence's last paragraph). Whoever runs a team's host looks after it and the data in it.
