<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/banner-dark.svg">
    <img alt="Lanka: plan, spec and track engineering projects on one live canvas" src="docs/brand/banner.svg" width="100%">
  </picture>
</p>

<p align="center">
  <b>Plan, spec and track engineering projects on one live canvas.</b><br>
  Lanka is a free, open-source Jira alternative you can self-host. Write specs together in Markdown, track the same notes on a Kanban board and link them to pull requests.
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/canvas-dark.png">
    <img alt="A frost alert plan with an illustrated field note, colour swatches, checklist progress, forecast table and two diagrams" src="docs/images/canvas-light.png" width="100%">
  </picture>
</p>

> **Lanka 1.0** is available as source. [Explore the features](https://ylitalojuha.github.io/lanka/), [build the desktop app for Mac or Windows](docs/INSTALL.md#building-the-app) or [set up a team host](docs/INSTALL.md#a-team-host).

## Why Lanka

Specs hide in branches, tasks drift in a tracker, and the diagram in the drawing tool stopped matching both a month ago. In Lanka they are one thing: the spec is a canvas of Markdown notes and diagrams, the plan is the states, owners and dates on those notes, and the whole team, people and agents, edits it live. Git and your AI sit beside it, not in another tab.

It stays small on purpose: one app per person, one host per team, plain files on disk, and no subscription of its own.

## Live specs

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/feature-live-dark.jpg">
    <img alt="Write the spec together, live: a spec note with a line a teammate just typed and her pointer beside it, the header saying who changed it, and her comment quoting the words it means" src="docs/images/feature-live.jpg" width="100%">
  </picture>
</p>

- **Markdown notes on a canvas.** Tick a checklist and the progress bar follows. Copy a hex colour from its swatch or turn the first picture into a cover. Group notes, tables, equations and code in frames. Each note is a Markdown file you can open in any editor.
- **Diagrams from text.** Flowcharts and sequence diagrams in Mermaid's syntax, drawn by Lanka itself, with icons and pictures in their shapes. Click a shape to edit it; the text stays the source.
- **Together, live.** Everyone sees each keystroke and pointer. Comments quote the words they mean and carry pictures and PDFs; **What changed** shows what moved since you last looked, and **History** keeps every version.
- **Templates are worked examples.** A feature spec, design doc, decision record, release plan and incident review, each filled in as a real case, so you see how a good one reads before you overwrite it.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/feature-diagrams-dark.jpg">
    <img alt="Diagrams you write as text: a flowchart's Mermaid text, the same flowchart drawn with icons, owners and states, and a sequence diagram" src="docs/images/feature-diagrams.jpg" width="100%">
  </picture>
</p>

## A Markdown Kanban board for your spec

In the frost alert example, **Push alert** is a step in a flowchart. Set it to **In progress** and it appears on the project's Kanban board. Open the card to see the spec and the linked pull request. Drag it to **Done** and the shape on the canvas updates too.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/feature-plan-dark.jpg">
    <img alt="The spec is the plan: milestones with progress and days left, a Kanban board of items from every canvas, and a note's state, assignee and dates" src="docs/images/feature-plan.jpg" width="100%">
  </picture>
</p>

- **Any note or shape is an item.** Press **S** for a state, start and due dates, priority, an estimate, labels, a parent and blockers, and in a team's project an owner. A flowchart's boxes show where the work is.
- **Overview, milestones up front.** A project's Overview leads with its milestones, their progress and days left, then every item from every canvas as a table, a **Kanban** board or a timeline.
- **My tasks** gathers what is yours across projects.
- **Import issues** from a Jira or Linear CSV export, another spreadsheet saved as CSV, or a linked GitHub repository.

<p align="center">
  <img alt="A project's Overview: milestones with progress and days left, then its items on a Kanban board" src="docs/images/overview.png" width="100%">
</p>

### Moving from Jira to Lanka

Lanka is free under the MIT licence. [Build the desktop app](docs/INSTALL.md#building-the-app) to work offline on your own computer. To share projects, your team [runs one small server](docs/INSTALL.md#a-team-host).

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
    <img alt="Git beside the spec: a repository's pull requests with their CI, and a Kanban card whose item links its pull request" src="docs/images/feature-git.jpg" width="100%">
  </picture>
</p>

- **Any Git host, all alike.** Link a project's repository on GitHub, GitLab, Gitea or Forgejo, hosted or your own server.
- **The Git board** shows commits, pull or merge requests with their CI, releases and branches; chips on notes link the work to the spec.
- **From item to branch.** Open an issue or a branch from an item; a milestone with a tag closes as shipped when that release is published.

## Check the spec with Codex or Claude

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/feature-ai-dark.jpg">
    <img alt="Codex CLI draws the snooze decision in a floating conversation alongside the field test notes and chat history." src="docs/images/feature-ai.jpg" width="100%">
  </picture>
</p>

- **Ask for a diagram in chat.** In this field test, growers can snooze frost alerts until 06:00. Codex draws the decision in the reply so you can check it against the plan before changing the canvas.
- **Choose who answers.** Link Codex CLI or Claude Code in [Connect AI](docs/GUIDE.md#connect-ai-claude-code-and-codex-cli). Use your existing subscription and open the Assistant with ⌘J. Switch conversations in the list on the left. Drag the title or resize the chat to keep the notes you need in view.
- **Review changes before sharing.** Private chat starts in [Suggest edits](docs/MANUAL.md#review-suggestions-in-chat). Ask for a shorter warning and a new field test. Edit the wording, select the notes you want and apply them together. **Shift+Tab** switches to **Direct edit** for one message.
- **Work from your terminal or an MCP app.** Lanka’s tools return text in the terminal. In [hosts that render MCP Apps](docs/CLAUDE-CODE.md#mcp-app-views), explore a canvas, move a card on the board or check progress on a milestone timeline. Compare an agent’s edits to text, diagrams and tasks in the chat or in [Review changes](docs/MANUAL.md#what-changed). Claude Code also gets a plugin that keeps the spec current as you code.

<p align="center">
  <img alt="Private preview of a revised snooze rule and a proposed field test. Checkboxes select the changes to share." src="docs/images/assistant.png" width="100%">
</p>

## Teams

- **One app per person.** Your Lanka runs on your computer, with no account and no password there.
- **A small host per team.** A team shares projects through `lanka-host`, one program it runs and manages itself behind HTTPS (no Docker). People join with an invite link and its password; their accounts are tied to their devices. Members edit, viewers read.
- **Works offline.** Edit on the train; changes meet when you reconnect.

## Yours

- **Plain files.** Every canvas is a folder of Markdown and JSON on your disk, readable by people, scripts and agents.
- **Your machines.** Your data stays on your computer and your team's host, with no cloud service in between.
- **Open, all the way down.** MIT licensed, built only on openly licensed code, fonts and images.
- **Try it on a field test.** Choose **Welcome to Lanka** in New canvas for an editable example with a cover, palette, checklist and an Assistant prompt.
- **Made for long days.** Choose light or dark mode and an accent for the frosted frame. Navigate with the keyboard, zoom the canvas or read one note at a time.

## Get Lanka

[Build the desktop app](docs/INSTALL.md#building-the-app) for local work or [set up a host](docs/INSTALL.md#a-team-host) to share projects with a team. If you have an older library, [back it up before opening it with 1.0.0](docs/INSTALL.md#the-desktop-app).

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
