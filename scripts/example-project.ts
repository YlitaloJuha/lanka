// Writes the "Lanka" example canvases (tour, architecture, math) into a project folder of a library:
// `node scripts/example-project.ts [library] [--project <name>] [--update]` (project "Lanka" unless named; made when missing).
// Notes are stacked in columns by an estimated height; frames group them. Existing canvases (matched by title, in any project) are left alone;
// `--update` rewrites them in place, keeping the canvas id and the ids of notes and frames with the same title.
// Notes it drops wait under Recently deleted (the panel's Changes → ⋯).

import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { decodeManifest, encodeManifest, FORMAT_VERSION, isoNow, newId, sanitizeFolderName, type CanvasManifest } from '../packages/core/src/canvases/format.ts';
import { encodeProjectFile, PROJECT_FILE, projectFolderName } from '../packages/core/src/canvases/project-file.ts';
import { welcomeCanvas } from '../packages/core/src/canvases/canvas-templates.ts';
import { layoutSections, type SectionCanvas, type SectionReuse } from '../packages/core/src/canvases/sections.ts';

type Canvas = SectionCanvas;

const fence = '```';
const lines = (...l: string[]) => l.join('\n');

// --- Canvases ---

const TOUR: Canvas = {
  title: 'Lanka · Tour',
  rows: [
    ...welcomeCanvas('Welcome to Lanka').rows,
    [
      {
        title: 'Start here',
        accent: '3b82f6',
        columns: [
          [
            {
              w: 420,
              title: 'Welcome',
              body: lines(
                '# Lanka',
                'Plan, spec and track engineering projects on one live canvas.',
                '',
                '- Specs, plans and tasks live on canvases the team edits together, not in branches: everyone sees every change as it happens.',
                '- Flows as diagrams, one canvas per area of the product, with the plan on them: states, owners, dates and milestones.',
                "- Runs on your computer, shared through your team's host; every canvas is a plain folder of Markdown and JSON.",
                '- Edit together live, comment, and ask the Assistant: Claude Code or Codex CLI, on the subscription you already have.',
                '',
                'Tour: Notes · Diagrams · Plans · Git · Together · AI · Files',
                '',
                'The other canvases in this project: Architecture, Math.',
              ),
            },
          ],
          [
            {
              w: 340,
              body: lines(
                '## Moving around',
                '- Double-click empty space: new note.',
                '- Click into a note’s words: edit them in place. Esc stops.',
                '- Trackpad: two fingers pan; pinch zooms.',
                '- Mouse: Personalize → Scroll wheel picks whether the wheel pans or zooms.',
                '- Choose **Read** or press F on a selected note. Step through notes with the arrows. **Exit reading** or Esc returns to the canvas.',
                '- ⌘F finds text on this canvas; ⌘K goes to any canvas, project or note.',
                '- ⌘. opens the panel: the canvas’s Tasks, Changes and Comments, or a selected note’s Details.',
                '- ⌘J opens a floating Assistant. Drag its title, or resize it from the top or right.',
                '- ? shows every shortcut and the note syntax, and Take the tour.',
              ),
            },
          ],
        ],
      },
    ],
    [
      {
        title: 'What it does',
        accent: '14b8a6',
        columns: [
          [
            {
              body: lines(
                '## Notes',
                '- Markdown, written as it is shown: tables, task lists, callouts, `==highlights==`.',
                '- Type `/` for headings, lists, a table, a flowchart, math or a picture.',
                '- Pages: one note, several pages.',
                '- Numbers: `@price = 12`, then `!(price * 3)` in the same note (see Lanka · Math).',
                '- New canvases start blank or from a template: Feature spec, Design doc, Decision record, Release plan, Incident review.',
                '- The canvas keeps itself tidy: no overlaps, no stray notes, frames that latch.',
              ),
            },
            {
              body: lines(
                '## Diagrams',
                '- Flowcharts and sequence diagrams in plain Mermaid, drawn by Lanka.',
                "- Click a flowchart's shape or arrow to edit it. Drag between shapes to connect them, or out of one to add the next.",
                '- Arrows say what they mean: a call, an event, data, a dependency, an error and more.',
                '- Shapes can show icons (AWS, Azure, Google Cloud and more) or a small picture.',
                '- A shape can hold a whole canvas: click it to go in.',
              ),
            },
          ],
          [
            {
              body: lines(
                '## Plans',
                '- States on notes and flowchart shapes: Proposal, Planned, In progress, Done, and Late once the due date passes (press S).',
                '- Start and due dates, priority, an estimate, labels, a parent and blockers; an assignee in a project shared with a team.',
                '- Milestones: a prototype, a review, a release, with progress and days left.',
                "- Each project's **Overview**: its milestones up front, then a table, a Kanban board and a timeline.",
                '- **Tasks** in the panel (⌘.) for this canvas; **My tasks** in the sidebar for everything you own.',
                '- Open **Status** to trace blockers and check acceptance criteria. Open **Reviews** in the project to follow decisions.',
                '- Vote 👍 on proposals.',
                '- Import issues from Jira, Linear, GitHub or a CSV.',
              ),
            },
          ],
          [
            {
              body: lines(
                '## Git',
                "- Link a project's repository on GitHub, GitLab, Gitea or Forgejo. Its **Git** page shows commits, pull requests, CI and releases.",
                "- Items show their pull requests' state; drift is flagged (Merged, not done; Code may differ).",
                '- Open an issue or start a branch from any item; **Implement…** hands it to Claude Code.',
                '- Links into the repository in notes become live chips.',
                '- Optional: items done when their pull request merges. A milestone with a tag ships with its release.',
              ),
            },
            {
              body: lines(
                '## Together',
                '- Share a project through a team host: an invite link and its password, then your computer signs in by itself.',
                "- Edit live, with each other's cursors. Owners, editors and viewers.",
                '- Comments on a note or on a few quoted words, with @mentions, pictures and PDFs.',
                '- **What changed** since you last looked: outlines, tags, Changes in the panel and a daily digest.',
                '- History per note. Deleted notes wait under Changes → ⋯ → Recently deleted, canvases under Deleted, for 30 days.',
              ),
            },
          ],
          [
            {
              body: lines(
                '## AI',
                '- Choose **Connect AI** at the bottom of the sidebar to use your Claude Code or Codex CLI sign-in.',
                '- Switch sessions in the list beside your chat. Choose the provider and model below your message.',
                '- Ask for a table, a flowchart or a sequence diagram right in the conversation.',
                '- Right-click words → **Ask the Assistant**: explain, challenge, turn into a flowchart or tasks.',
                '- Background runs appear under **Usage**. Choose **Limits** to see the latest allowances your CLI reported.',
                "- Lanka's Claude Code plugin: `/lanka:listen` answers your chats, `/lanka:spec` keeps specs current while you code, `/lanka:bring` brings a repo's docs and specs in.",
                '- An agent can watch projects and report what needs attention.',
                '- Any other agent: a token from Settings → Advanced, the live API at `/api/v1` and MCP at `/mcp`.',
              ),
            },
            {
              body: lines(
                '## Files',
                '- Drop pictures, PDFs, video and links on the canvas.',
                '- Import a Markdown folder or a zip. Export a canvas as zip, Markdown, PNG or PDF, or a whole project as a zip.',
                '- Everything is on your computer and works offline; a hosted project syncs when the host is back.',
                '- Nightly backups, and snapshots every 4 hours.',
                '- Or edit the files: the library’s `README.md` and `AGENTS.md` explain the format.',
              ),
            },
          ],
        ],
      },
      {
        title: "A note's life",
        accent: '10b981',
        columns: [
          [
            {
              w: 600,
              body: lines(
                "## A note's life",
                '{ Write -> Share, Share -> Discuss, Discuss -> Revise, Revise -> Discuss, Revise -> Plan, Plan -> Build, Build -> Done }',
              ),
            },
          ],
        ],
      },
    ],
  ],
};

const ARCHITECTURE: Canvas = {
  title: 'Lanka · Architecture',
  rows: [
    [
      {
        title: 'The big picture',
        accent: '3b82f6',
        columns: [
          [
            {
              w: 640,
              body: lines(
                '## The big picture',
                `${fence}mermaid`,
                'flowchart LR',
                '  D@{ icon: "logos:tauri", form: "rounded", label: "Desktop app: Tauri" }',
                '  E@{ icon: "logos:rust", form: "rounded", label: "Engine: Rust, axum, Yjs sync" }',
                '  DB@{ icon: "logos:sqlite", form: "rounded", label: "Journal and index (SQLite)" }',
                '  H@{ icon: "logos:rust", form: "rounded", label: "Team host" }',
                '  P@{ icon: "logos:claude-icon", form: "rounded", label: "Claude Code plugin" }',
                '  D -->|"HTTP + WebSocket"| E',
                '  E --> L[("Library folder")]',
                '  E --> DB',
                '  E --> K[("Backups")]',
                '  E <-->|"hosted projects"| H',
                '  P -->|"Lanka --mcp, the ring"| E',
                '  X["Codex CLI"] -->|"Lanka --mcp"| E',
                '  F["Editor or LLM"] -->|edits files| L',
                '  G["Git host"]',
                '  E -->|"read, polled"| G',
                '  %% lanka E: done',
                '  %% lanka DB: done',
                '  %% lanka H: done',
                '  %% lanka P: done',
                '  %% lanka X: done',
                '  %% lanka G: done',
                fence,
              ),
            },
          ],
          [
            {
              w: 500,
              body: lines(
                '## The parts',
                '| Folder | What |',
                '|---|---|',
                '| `apps/web` | The web UI: React, React Flow, CodeMirror, Yjs |',
                "| `apps/engine-rs` | The engine: one person's Lanka |",
                '| `apps/host-rs` | The team host: shared projects, accounts, invites |',
                '| `apps/desktop-rs` | The Tauri app for Mac and Windows |',
                '| `packages/core` | Shared TypeScript: format, Yjs layout, syntax |',
              ),
            },
          ],
        ],
      },
    ],
    [
      {
        title: 'Data',
        accent: '14b8a6',
        columns: [
          [
            {
              w: 380,
              body: lines(
                '## On disk',
                `${fence}text`,
                'data/',
                '  library/',
                '    My Project/',
                '      project.json     id, name, host',
                '      My Canvas/',
                '        canvas.json    layout, frames, plans',
                '        text/<id>.md   one file per note',
                '        files/         uploads',
                '    README.md          format guide',
                '    AGENTS.md          for AI agents',
                '  ydocs/               live state per doc',
                '  comment-files/       pictures and PDFs on comments',
                '  backups/             nightly and snapshots',
                '  journal.sqlite       history, change log',
                '  index.sqlite         search, items; rebuilt',
                '  lanka.key            seals Git tokens',
                fence,
                'Plain files: back them up, diff them, edit them.',
              ),
            },
          ],
          [
            {
              w: 340,
              body: lines(
                '## Live state',
                '- Each open canvas is a Yjs document, synced over a WebSocket; the engine runs Yjs in Rust.',
                '- One second after the last change the engine writes it back to the folder. A failed save retries and shows "Not saved yet".',
                "- Each project has a doc of its own (settings, comments, votes, milestones), and so does each person (look, notifications, agent chats); a person's never syncs.",
                '- Schema versions migrate at start; a newer database is refused.',
              ),
            },
          ],
          [
            {
              w: 300,
              body: lines('## Outside edits', 'A watcher sees changed files. Each change is merged three-way into the live document, so people typing keep their text.'),
            },
            {
              w: 300,
              track: { state: 'in-progress' },
              body: lines(
                '## Spec tracking',
                'Notes and diagram shapes carry a state, dates, an owner and more: fields in `canvas.json`, a `%% lanka` line per shape in Mermaid.',
                'Press S on a note, or click a shape, to set them.',
              ),
            },
          ],
        ],
      },
    ],
    [
      {
        title: 'Teams and privacy',
        accent: 'f59e0b',
        columns: [
          [
            {
              w: 340,
              body: lines(
                '## Team hosts',
                "- A team host keeps a team's shared projects and syncs them between the members' apps.",
                '- No passwords: people join with an invite link and its password, then each computer signs in with a key of its own, kept in the system’s safe storage.',
                '- Owners, editors and viewers; a viewer reads every change but edits nothing.',
                '- It never shows canvases in a browser: everyone uses the app.',
              ),
            },
            {
              w: 340,
              body: lines('## Offline', 'Projects live on your computer, so Lanka needs no network. A hosted project keeps working while its host is out of reach; both sides merge when it is back.'),
            },
          ],
          [
            {
              w: 340,
              body: lines(
                '## Guards',
                "- The engine listens on 127.0.0.1 and answers the app's window by its key.",
                '- Agent tokens expire; "read and comment" tokens change nothing; 300 calls a minute each.',
                '- Git tokens are sealed with `lanka.key` and never reach a page, a log or an export.',
                "- Writes and the live socket must come from Lanka's own address.",
                '- A strict content policy and security headers.',
                '- Pictures from other sites come through Lanka, so those sites never see who reads a note.',
              ),
            },
          ],
        ],
      },
    ],
    [
      {
        title: 'Running it',
        accent: '10b981',
        columns: [
          [
            {
              w: 320,
              body: lines(
                '## Updates',
                '- The desktop app looks for a new GitHub release soon after it starts and once a day.',
                '- Signed, downloaded in the background, then Restart to update.',
                '- An older app never runs on a newer database.',
              ),
            },
          ],
          [
            {
              w: 340,
              body: lines(
                '## Backups and restore',
                '- Nightly, and snapshots every 4 hours.',
                '- The database first, then notes and files.',
                '- Unchanged files are hard links to the last backup.',
                '- Checked before kept; a failure reaches the bell.',
                '- An optional copy on another machine, checked too.',
              ),
            },
          ],
          [
            {
              w: 320,
              body: lines(
                '## Health',
                '- `/api/health?deep=1`: database, a library write, disk, saving.',
                '- The engine waits for it before it says it is ready.',
                '- A canvas that can’t save, low disk and failed backups come as notifications.',
              ),
            },
          ],
          [
            {
              w: 340,
              body: lines(
                '## Releases and checks',
                '- Versions and `CHANGELOG.md`; `scripts/release.ts` tags `v<version>`.',
                '- A pushed tag builds the app for Mac and Windows and publishes a GitHub release.',
                '- oxlint, types, unit tests, cargo fmt, clippy and tests, Playwright browser tests.',
                '- A licence check: open licences only.',
                '- A pre-push hook runs them: it is the gate.',
              ),
            },
          ],
        ],
      },
      {
        title: 'Agents',
        accent: '8b5cf6',
        columns: [
          [
            {
              w: 340,
              body: lines(
                '## Agents',
                "- Connect AI: Claude Code (Lanka's plugin: tools, skills, hooks and the ring) and Codex CLI (Lanka's tools and MCP Apps). Subscriptions only, no API keys.",
                '- They reach the engine through `Lanka --mcp`: the app as an MCP server.',
                '- Codex replies from a listening terminal session. Claude Code can listen with `/lanka:listen` or run once for each message.',
                '- Writes go through the live document and keep the canvas’s layout rules, credited "Token (Person)".',
                '- A watching agent gets settled, flagged changes and writes short reports.',
                '- Agents bring a repo in: Markdown folders, files and links become canvases and notes.',
              ),
            },
          ],
          [
            {
              w: 560,
              body: lines('## A chat message', '{ You -> Assistant, Assistant -> Agent, Agent -> Canvas, Canvas -> You }'),
            },
          ],
          [
            {
              w: 560,
              title: 'Agent API',
              body: lines(
                'What other agents call: `/api/v1` with a personal token (Settings → Advanced). MCP at `/mcp` offers the same.',
                '',
                '- `GET /guide`: every endpoint',
                '- `GET /canvases`: the canvases you can open',
                '- `GET /canvases/{id}`: one canvas, with its notes',
                '- `POST /canvases/{id}/notes`: add a note (`text`, `x`, `y`, `w`)',
                '- `PATCH /canvases/{id}/notes/{noteId}`: change its text, state, dates or owner; `409` while someone is editing it',
              ),
            },
          ],
        ],
      },
    ],
  ],
};

const MATH: Canvas = {
  title: 'Lanka · Math',
  rows: [
    [
      {
        title: 'Math in notes',
        accent: '8b5cf6',
        columns: [
          [
            {
              w: 440,
              title: 'Math',
              body: lines(
                '# Math in notes',
                'Two kinds of math live in plain Markdown:',
                '',
                '- **`@` rows** hold a note’s variables: `@price = 120`. Later rows and pages of the same note use them.',
                '- **Inline math** `!( … )` works anywhere in a sentence: !(19.90 * 3).',
                '',
                'Results update as you type. Change a number and every row that uses it follows.',
                '',
                'Sections: Variables · Order · Operators · Functions · Angles · Formats · Errors',
              ),
            },
          ],
          [
            {
              w: 380,
              title: 'Cheat sheet',
              body: lines(
                '| Write | Meaning |',
                '| --- | --- |',
                '| `@rent = 1800` | set a variable |',
                '| `@rent * 12` | a row of only variables, numbers and `+ - * /` shows its result |',
                '| `!(2^10)` | inline math |',
                '| `!(x = 3)` | a name for this note only |',
                '| `!(rent / 30)` | inline math uses the note’s variables without the `@` |',
              ),
            },
            {
              w: 380,
              title: 'Tools',
              body: lines(
                '- Type `@` in a note to pick one of its variables; the list shows each value.',
                '- The **rad** / **deg** button in the canvas’s view controls (bottom left) sets the angle unit for this canvas.',
                '- Type `/` and pick math or a variable to have it written for you.',
              ),
            },
          ],
        ],
      },
    ],
    [
      {
        title: 'Variables',
        accent: '3b82f6',
        columns: [
          [
            {
              w: 340,
              title: 'Variables',
              body: lines(
                'Set them…',
                '',
                '@price = 120',
                '@count = 3',
                '',
                'Plain numbers show no result; they are inputs. Use them further down the same note:',
                '',
                '@subtotal = @price * @count',
                '',
                'A row of only variables and numbers is a question:',
                '',
                '@subtotal + 15',
              ),
            },
            {
              w: 340,
              title: 'Override',
              body: lines('A later row can set a variable again.', '', '@price = 120', '@count = 3', '@price * @count', '', 'From here on @price is 99:', '', '@price = 99', '@price * @count'),
            },
            {
              w: 340,
              title: 'One note each',
              body: lines('Variables stay in their note: other notes can’t see them. The pages of a note share them.', '', '@hours = 6', '<!-- page -->', 'Page two still knows the hours:', '', '@hours * 2'),
            },
          ],
          [
            {
              w: 360,
              title: 'Order',
              body: lines(
                '`*` and `/` come before `+` and `-`; otherwise left to right.',
                '',
                '@p1 = 2 + 3 * 4',
                '@p2 = 10 - 4 - 3',
                '@p3 = 100 / 4 / 5',
                '',
                '`@` rows take only `+ - * /`. For grouping, use a helper variable:',
                '',
                '@p_sum = 2 + 3',
                '@p4 = @p_sum * 4',
                '',
                'Inline math has parentheses: !((2 + 3) * 4)',
              ),
            },
          ],
        ],
      },
    ],
    [
      {
        title: 'Inline math',
        accent: '10b981',
        columns: [
          [
            {
              w: 360,
              title: 'Operators',
              body: lines(
                '- Power: !(2^10)',
                '- Powers group from the right: !(2^3^2)',
                '- Parentheses: !((1 + 2) * 3)',
                '- Minus sign: !(-3 * -3)',
                '- Write × without a sign: !(2pi) and !(3(4 + 5))',
                '- Big numbers: !(1.5e6 / 3)',
                '- Other signs work too: !(6 × 7), !(84 ÷ 2)',
              ),
            },
            {
              w: 360,
              title: 'Names in one note',
              body: lines(
                '`!(name = …)` makes a name for this note only:',
                '',
                '!(side = 12)',
                '',
                'Square !(side^2), cube !(side^3).',
                '',
                'Other notes can’t see `side`, nor this note’s `@` rows.',
              ),
            },
          ],
          [
            {
              w: 360,
              title: 'Functions',
              body: lines(
                '- `sqrt` !(sqrt(144))',
                '- `abs` !(abs(-7.5))',
                '- `floor`, `ceil` !(floor(2.7)), !(ceil(2.1))',
                '- `log` (base 10) !(log(1000))',
                '- `ln`, `exp` !(ln(exp(2)))',
                '- `exp(1)` is e: !(exp(1))',
                '- `pi` or `π`: !(pi / 2)',
              ),
            },
            {
              w: 360,
              title: 'Bare names',
              body: lines(
                'Inline math uses the note’s variables by their bare name, without `@`:',
                '',
                '@hourly = 85',
                '',
                'A 7.5 hour day: !(hourly * 7.5)',
                '',
                'Just the name shows its value: !(hourly)',
              ),
            },
          ],
          [
            {
              w: 380,
              title: 'Angles',
              body: lines(
                'This canvas uses radians. Switch **rad** at the canvas’s bottom left to **deg** and watch these change.',
                '',
                '- !(sin(pi / 6))',
                '- !(cos(pi))',
                '- !(tan(pi / 4))',
                '- !(atan(1) * 4): π in radians, 180 in degrees',
                '- !(acos(0)): 90 in degrees',
                '- !(sin(30)): 0.5 in degrees',
                '- `asin` too: !(asin(1))',
              ),
            },
          ],
        ],
      },
    ],
    [
      {
        title: 'Worked examples',
        accent: 'f59e0b',
        columns: [
          [
            {
              w: 340,
              title: 'Budget',
              body: lines(
                '@rent = 1800',
                '@salaries = 14500',
                '@software = 640',
                '@travel = 900',
                '@monthly = @rent + @salaries + @software + @travel',
                '@yearly = @monthly * 12',
                '@buffer = @yearly * 0.1',
                '@budget = @yearly + @buffer',
                '',
                'Per month with the buffer: !(budget / 12)',
              ),
            },
          ],
          [
            {
              w: 400,
              title: 'Loan',
              body: lines(
                '@loan = 250000',
                '@rate_year = 0.045',
                '@years = 25',
                '@rate_month = @rate_year / 12',
                '@payments = @years * 12',
                '',
                'The payment needs a power, so it is inline math:',
                '',
                '!(pay = loan * rate_month / (1 - (1 + rate_month)^(-payments)))',
                '',
                'Paid in all !(pay * payments), of which interest !(pay * payments - loan).',
                '',
                '`pay` stays in this note: `@` rows can’t use `^`.',
              ),
            },
          ],
          [
            {
              w: 360,
              title: 'Conversions',
              body: lines(
                'No units, just factors:',
                '',
                '- Marathon: !(km = 42.195) is !(km / 1.609344) miles',
                '- 20 °C is !(20 * 9 / 5 + 32) °F',
                '- 1 GiB is !(2^30) bytes',
                '- A day is !(24 * 60 * 60) seconds',
              ),
            },
          ],
          [
            {
              w: 340,
              title: 'Geometry',
              body: lines(
                'A circle:',
                '',
                '!(radius = 4)',
                '',
                '- Area !(pi * radius^2)',
                '- Circumference !(2pi * radius)',
                '',
                'A right triangle, sides 3 and 4:',
                '',
                '- Long side !(sqrt(3^2 + 4^2))',
                '- Angle !(atan(3 / 4)) (switch to deg: 36.87)',
              ),
            },
          ],
          [
            {
              w: 320,
              title: 'Average',
              body: lines(
                '@score_a = 7',
                '@score_b = 9',
                '@score_c = 8',
                '@score_d = 10',
                '@scores = @score_a + @score_b + @score_c + @score_d',
                '@average = @scores / 4',
                '',
                'Spread: !(score_d - score_a)',
              ),
            },
          ],
        ],
      },
    ],
    [
      {
        title: 'Formats and errors',
        accent: 'ef4444',
        columns: [
          [
            {
              w: 360,
              title: 'Formats',
              body: lines(
                'Numbers read the same everywhere: `,` groups thousands, `.` is the decimal point.',
                '',
                '- !(1500 * 1000)',
                '- Up to four decimals: !(1 / 3)',
                '- Very big: !(6.02e23)',
                '- Very small: !(1 / 4000)',
                '- Big with decimals: !(2 / 3 * 1e7)',
              ),
            },
          ],
          [
            {
              w: 380,
              title: 'Errors',
              body: lines(
                'These go wrong on purpose. Errors show in amber.',
                '',
                '@oops = @nothing + 1',
                '@grouped = (2 + 3) * 4',
                '',
                '- !(1 / 0)',
                '- !(sqrt(-4))',
                '- !(ln(0))',
                '- `side` lives in another note: !(side * 2)',
              ),
            },
          ],
        ],
      },
    ],
  ],
};

// --- Writing ---

function build(c: Canvas, now: string, reuse?: Reuse): { manifest: CanvasManifest; bodies: [string, string][] } {
  const { blocks, groups, bodies } = layoutSections(c, now, reuse);
  const manifest: CanvasManifest = {
    format: FORMAT_VERSION,
    id: reuse?.manifest.id ?? newId(),
    title: c.title,
    createdAt: reuse?.manifest.createdAt ?? now,
    updatedAt: now,
    isPinned: reuse?.manifest.isPinned ?? false,
    viewport: reuse?.manifest.viewport ?? { centerX: 0, centerY: 0, zoom: 1 },
    overrides: {},
    groups,
    blocks,
  };
  return { manifest, bodies: blocks.map((bl) => [bl.content!, bodies[bl.id]!] as [string, string]) };
}

/** What `--update` keeps from the canvas already on disk. */
interface Reuse extends SectionReuse {
  manifest: CanvasManifest;
}

const update = process.argv.includes('--update');
const args = process.argv.slice(2);
const projectAt = args.indexOf('--project');
const projectName = projectAt >= 0 ? args[projectAt + 1] : undefined;
const library = path.resolve(args.find((a, i) => !a.startsWith('--') && (projectAt < 0 || i !== projectAt + 1)) ?? 'data/library');
const now = isoNow();

/** Canvas folders: in project folders (a project.json beside them), or at the top of an older library. */
async function canvasFolders(): Promise<string[]> {
  const out: string[] = [];
  for (const name of existsSync(library) ? await readdir(library) : []) {
    if (name.startsWith('.')) continue;
    const dir = path.join(library, name);
    if (!existsSync(path.join(dir, PROJECT_FILE))) out.push(dir);
    else for (const sub of await readdir(dir)) if (!sub.startsWith('.')) out.push(path.join(dir, sub));
  }
  return out;
}

/** The library folder whose canvas has this title, in whichever project it is now. */
async function existing(title: string): Promise<{ dir: string; manifest: CanvasManifest } | undefined> {
  for (const dir of await canvasFolders()) {
    try {
      const manifest = decodeManifest(JSON.parse(await readFile(path.join(dir, 'canvas.json'), 'utf8')));
      if (manifest.title === title) return { dir, manifest };
    } catch {
      // Not a canvas folder
    }
  }
}

/** The project folder new example canvases go into: one named `--project` (default "Lanka"), made with its project.json when missing. Lanka takes it in as a project. */
async function projectFolder(): Promise<string> {
  const name = projectName?.trim() || 'Lanka';
  const dir = path.join(library, projectFolderName(name));
  if (!existsSync(path.join(dir, PROJECT_FILE))) {
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, PROJECT_FILE), encodeProjectFile({ id: randomUUID(), name }));
    console.log(`project   ${name}: ${dir}`);
  }
  return dir;
}

for (const c of [TOUR, ARCHITECTURE, MATH]) {
  const old = await existing(c.title);
  const dir = old?.dir ?? path.join(await projectFolder(), sanitizeFolderName(c.title));
  if ((old && !update) || (!old && existsSync(dir))) {
    console.log(`skipped (exists): ${dir}`);
    continue;
  }
  const reuse = old && {
    manifest: old.manifest,
    blocks: new Map(old.manifest.blocks.flatMap((b) => (b.text?.title ? [[b.text.title, b.id] as const] : []))),
    groups: new Map(old.manifest.groups.map((g) => [g.title, g.id] as const)),
  };
  const { manifest, bodies } = build(c, now, reuse);
  await mkdir(path.join(dir, 'text'), { recursive: true });
  if (c === TOUR) {
    await mkdir(path.join(dir, 'files'), { recursive: true });
    const asset = 'lanka-frost-valley.svg';
    const target = path.join(dir, 'files', asset);
    if (!existsSync(target)) await writeFile(target, await readFile(new URL('../apps/web/public/frost-valley.svg', import.meta.url)));
    for (const entry of bodies) entry[1] = entry[1].replace('](/frost-valley.svg)', `](files/${asset})`);
  }
  for (const [rel, body] of bodies) await writeFile(path.join(dir, rel), body + '\n');
  const kept = new Set(manifest.blocks.map((b) => b.id));
  for (const b of old?.manifest.blocks ?? []) {
    if (!kept.has(b.id) && b.content?.startsWith('text/')) await rm(path.join(dir, b.content), { force: true });
  }
  await writeFile(path.join(dir, 'canvas.json'), encodeManifest(manifest));
  console.log(`${old ? 'updated' : 'created'}  ${manifest.id}  ${c.title}`);
}
