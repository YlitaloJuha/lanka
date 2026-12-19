<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/banner-dark.svg">
    <img alt="Lanka: plan, spec and track engineering projects on one live canvas" src="docs/brand/banner.svg" width="100%">
  </picture>
</p>

<p align="center">
  <b>Plan, spec and track engineering projects on one live canvas.</b><br>
  Lanka is a free, open-source Jira alternative you can self-host. Turn Markdown notes and diagram steps into Kanban cards, link pull requests and review changes with Claude Code or Codex CLI.
</p>

<p align="center">
  <strong>Download Lanka 1.0.0</strong><br>
  <a href="https://github.com/YlitaloJuha/lanka/releases/download/v1.0.0/Lanka_1.0.0_aarch64.dmg">Mac (Apple silicon)</a> ·
  <a href="https://github.com/YlitaloJuha/lanka/releases/download/v1.0.0/Lanka_1.0.0_x64-setup.exe">Windows (x64)</a> ·
  <a href="https://github.com/YlitaloJuha/lanka/releases/tag/v1.0.0">Release notes</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/canvas-dark.png">
    <img alt="A frost alert plan with an illustrated field note, colour swatches, checklist progress, forecast table and two diagrams" src="docs/images/canvas-light.png" width="100%">
  </picture>
</p>

[Explore the features](https://ylitalojuha.github.io/lanka/) · [Build from source](docs/INSTALL.md#building-the-app) · [Set up a team host](docs/INSTALL.md#a-team-host)

## Why Lanka

A grower needs three hours to cover a crop before frost. If the forecast says 05:00, the station should send an alert at 02:00. What happens if the grower snoozes it?

Draw that decision in a flowchart. Put the forecast table and a field test checklist beside it. Assign the alert step to a teammate and link their pull request. The next person who opens the spec can see the rule, the test and the code that implements it.

To try the field test, choose **New canvas → Welcome to Lanka**. You can work on your own without a Lanka account, or invite teammates to a project on your own host.

## Live specs

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/feature-live-dark.jpg">
    <img alt="A teammate edits the frost alert checklist and comments on a specific line." src="docs/images/feature-live.jpg" width="100%">
  </picture>
</p>

- **Markdown notes on a canvas.** Tick a checklist and the progress bar follows. Copy a hex colour from its swatch or turn the first picture into a cover. Group notes, tables, equations and code in frames. Each note is a Markdown file you can open in any editor.
- **Diagrams from text.** Flowcharts and sequence diagrams in Mermaid's syntax, drawn by Lanka itself, with icons and pictures in their shapes. Click a shape to edit it; the text stays the source.
- **Edit together.** Work on different notes at the same time and see teammates’ pointers. A note shows who is editing it. Quote the exact line in a comment, attach a screenshot or PDF, then check **What changed** when you return.
- **Templates are worked examples.** A feature spec, design doc, decision record, release plan and incident review, each filled in as a real case, so you see how a good one reads before you overwrite it.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/feature-diagrams-dark.jpg">
    <img alt="The frost alert flowchart with owners and task states beside a snooze sequence and its Mermaid source." src="docs/images/feature-diagrams.jpg" width="100%">
  </picture>
</p>

## A Markdown Kanban board for your spec

In the frost alert example, **Push alert** is a step in a flowchart. Set it to **In progress** and it appears on the project's Kanban board. Open the card to see the spec and the linked pull request. Drag it to **Done** and the shape on the canvas updates too.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/feature-plan-dark.jpg">
    <img alt="Weather station milestones, the Kanban board and a note with its assignee, status and dates." src="docs/images/feature-plan.jpg" width="100%">
  </picture>
</p>

- **Any note or shape is an item.** Press **S** for a state, start and due dates, priority, an estimate, labels, a parent and blockers, and in a team's project an owner. A flowchart's boxes show where the work is.
- **Overview, milestones up front.** A project's Overview leads with its milestones, their progress and days left, then every item from every canvas as a table, a **Kanban** board or a timeline.
- **My tasks** gathers what is yours across projects.
- **Import issues** from a Jira or Linear CSV export, another spreadsheet saved as CSV, or a linked GitHub repository.

<p align="center">
  <img alt="Weather station milestones and a Kanban board with the Push alert step in progress and linked to pull request #42." src="docs/images/overview.png" width="100%">
</p>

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
    <img alt="Pull requests and CI results beside the tasks they implement, including the Push alert card." src="docs/images/feature-git.jpg" width="100%">
  </picture>
</p>

- **Any Git host, all alike.** Link a project's repository on GitHub, GitLab, Gitea or Forgejo, hosted or your own server.
- **The Git board** shows commits, pull or merge requests with their CI, releases and branches; chips on notes link the work to the spec.
- **From item to branch.** Open an issue or a branch from an item; a milestone with a tag closes as shipped when that release is published.

## Review the spec with Claude Code or Codex CLI

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/feature-ai-dark.jpg">
    <img alt="Codex CLI diagrams when to send the alert or wait until 06:00. Claude Code is working on quiet hours in another chat." src="docs/images/feature-ai.jpg" width="100%">
  </picture>
</p>

Open **Connect AI** at the bottom of the sidebar. On macOS and Windows, choose **Set up** for one provider or **Set up all** for both. Lanka checks for existing tools, installs missing CLIs and guides you through browser sign-in. [Connect an existing installation](docs/GUIDE.md#connect-ai-claude-code-and-codex-cli) if you already use one.

Open **Assistant** on the sample canvas and ask a question like this.

> Draw the snooze decision. If the grower snoozes the first alert, what happens at 06:00? Propose a field test for that case.

- **Show the exact problem.** Paste a screenshot, open its preview and draw an arrow or add a label. Choose a model and reasoning effort before sending.
- **Decide what can change.** Use **Read only** for a question. The default **Suggest edits** gives you a [private preview](docs/MANUAL.md#review-suggestions-in-chat) where you can edit the wording and apply selected notes. **Direct edit** applies to one message. When a tool asks for permission, approve it once or decline it in chat.
- **Follow other chats.** Collapse the session list for more room. Hover over the sessions button or focus it with Tab to see what’s running, how long it’s taken and which chat needs your input.
- **Check usage.** [Usage](docs/GUIDE.md#assistant-usage) shows tokens, estimated costs and remaining allowances when your provider reports them for runs on this computer.

<p align="center">
  <img alt="A private preview with the revised 06:00 snooze rule and a new field test both selected for sharing." src="docs/images/assistant.png" width="100%">
</p>

You can also work from a terminal or [an MCP app](docs/CLAUDE-CODE.md#mcp-app-views). Claude Code’s Lanka plugin can bring a repository’s docs onto a canvas and keep the spec up to date as you code.

## Work offline with your team

A team runs one [Lanka host](docs/INSTALL.md#a-team-host) using Docker Compose. Connect over HTTPS or choose the [built-in SSH tunnel](docs/INSTALL.md#ssh-only-access) for a private server. Invite people as editors or viewers. Editors can work on different notes together, and the host coordinates who can edit each note.

Imagine you change the field test to Saturday while offline. A teammate moves it to Sunday. When you reconnect, **Review conflicts** shows both versions. Keep either one, merge the text yourself or defer the decision. Your team still sees Sunday until you share a change.

If you return with view-only access, you can copy your edits or keep them on your computer. Getting edit access back leaves them private until you choose to share them. [See how reconnecting works](docs/GUIDE.md#working-offline).

## Yours

- **Plain files.** Every canvas is a folder of Markdown and JSON on your disk, readable by people, scripts and agents.
- **Your machines.** Projects live on your computer and the host your team runs. AI is optional. When you use it, your chosen provider processes the context you share.
- **Open, all the way down.** MIT licensed, built only on openly licensed code, fonts and images.
- **Made for long days.** Choose a theme and accent in **Settings → Appearance**. Window opacity also applies to the canvas background on supported desktops. Navigate with the keyboard, zoom the canvas or read one note at a time.

## Get Lanka

- **[Download for Mac](https://github.com/YlitaloJuha/lanka/releases/download/v1.0.0/Lanka_1.0.0_aarch64.dmg)** · Apple silicon · Signed and notarized disk image (.dmg)
- **[Download for Windows](https://github.com/YlitaloJuha/lanka/releases/download/v1.0.0/Lanka_1.0.0_x64-setup.exe)** · x64 · Unsigned installer (.exe). Windows SmartScreen may show a warning.

[Verify the checksums](https://github.com/YlitaloJuha/lanka/releases/download/v1.0.0/SHA256SUMS) or [read the installation guide](docs/INSTALL.md). If you have an older library, [back it up before opening it with 1.0.0](docs/INSTALL.md#the-desktop-app).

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

Read [ARCHITECTURE.md](docs/ARCHITECTURE.md) and [DEVELOPING.md](docs/DEVELOPING.md), then [CONTRIBUTING.md](docs/CONTRIBUTING.md). Ideas go to Discussions, bugs to the issue forms, and security problems privately, as [SECURITY.md](docs/SECURITY.md) says.

## Licence

Lanka is open source under the [MIT License](LICENSE). Copyright (c) 2026 Juha Ylitalo. The open-source software inside Lanka and its licences are listed in [`docs/THIRD_PARTY_NOTICES.md`](docs/THIRD_PARTY_NOTICES.md): the web app's (in the app: About → third-party notices), the desktop app's, the engine's and the team host's.

Lanka is provided "as is", without warranties or conditions of any kind. You run it at your own risk: its authors aren't liable for data loss, breaches or other damage from its use (the licence's last paragraph). Whoever runs a team's host looks after it and the data in it.
