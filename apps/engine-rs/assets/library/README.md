# Lanka canvas library

Every project is a folder here, and every canvas a folder inside its project, made of plain JSON
and Markdown. You can read and edit the files by hand or with an LLM. **Lanka watches this folder:
edits made here show up in open canvases within a second or two, and merge with what people are
typing.**

AI agents: read `AGENTS.md` first. `canvas.schema.json` is a JSON Schema for `canvas.json`.

- Use Markdown checklist items (`- [ ] Verify` and `- [x] Tested`). Lanka totals the boxes across the note’s pages.
  Keep examples in code. Checklist progress is independent of the tracked state and owner.
- Plain hex colours like `#368778` get copyable swatches. Use inline code for literal examples.
- To make a cover, put `![cover: Weather station](files/station.png)` alone on the first line of the note.
  Use an existing image, preserve useful alt text and leave ordinary images inline unless a cover is wanted.

When answering a Lanka chat, check `editMode` on each request. Use Lanka tools for all changes. In `read-only` mode, read and reply without staging or publishing changes. The default `suggest` mode stages Markdown notes, status changes and blank canvases for private review. Never edit library files to bypass review. Only `direct` permits live changes for that message. The person approves previous suggestions in Lanka.

In private chats, attach up to four images to reply_to_request with pictures (10 MB total). Each entry takes name, alt and either svg for a self-contained drawing or base64 for PNG, JPEG, GIF or WebP bytes. Draw illustrations directly in svg with an explicit width and height. Lanka renders them as static images. Keep a short caption in text. Leave out paths, external links and scripts.

For a visual answer, put a Markdown table or a fenced `mermaid` block directly in your reply. Start the block with `flowchart LR` or `sequenceDiagram`. For example, put `A[Forecast] --> B[Alert]` on the next line of a flowchart. Describe the takeaway in a sentence. Other Mermaid types appear as code. Avoid raw HTML and scripts. Keep a draft in chat until the person asks to put it on the canvas.

## Folder layout

```
<Project Name>/
  project.json                which project this is: { "id", "name" }
  <Canvas Title>/
    canvas.json               structure, layout, style — never the note text
    text/<nodeId>.md          a Text Node's body — plain Markdown
    files/<id>.<ext>          a file node's bytes (+ <id>-thumb.webp), or an image a note shows
```

A canvas is in the project whose folder holds it. **Moving a canvas folder into another project's
folder moves the canvas to that project** (Lanka picks it up, and who can open it follows the
project). Folder names are cosmetic: Lanka loads any folder that has a `canvas.json`, and knows a
project by the `id` in its `project.json`. Renaming a canvas or a project in Lanka moves its
folder. Folders starting with `.` are ignored (`.trash/` holds deleted canvases and unused files).

`project.json` holds the project's identity only: `id` (letters, digits, `_` and `-`), `name`,
and `host` (`{ "url", "projectId" }`) for a project kept on a team's host. Lanka keeps everything
else about a project (people, milestones) itself. Don't change an `id`. A project folder copied in
from another library becomes a project of its own.

A canvas folder outside any project folder (at the top, as older libraries kept them) still opens,
in the project Lanka last had it in, and moves into that project's folder when Lanka next starts.

## Create a canvas by hand

Make it inside a project's folder. Missing keys fall back to defaults, so a whole canvas can be this small:

`My Project/My Canvas/canvas.json`
```json
{
  "title": "My Canvas",
  "blocks": [
    { "id": "INTRO", "type": "smartNode", "x": 0, "y": 0, "w": 360 }
  ]
}
```

`My Project/My Canvas/text/INTRO.md`
```markdown
# Hello
Written by hand.
```

Rules:
- A node `id` uses letters, digits, `_` and `-` (up to 80). **Name its body file after it**:
  `text/<id>.md`. `content` may be left out; it is derived from the id.
- A note whose body file is missing keeps its text (Lanka writes the file back). To empty a note,
  write an empty file.
- A canvas without an `id` gets one, written back into `canvas.json`.
- Keys Lanka doesn't know are kept.
- Lanka rewrites `canvas.json` only when something changed, with sorted keys.
- A broken `canvas.json` is listed under "Couldn't load" instead of disappearing.
  Fix the file and the canvas comes back.

## canvas.json

Top level:
- `format` (1), `id`, `title`, `createdAt` / `updatedAt` (ISO-8601).
- `overrides` — per canvas: `snapToGrid` (`on` | `off`), `mathAngleMode` (`radians` | `degrees`).
- `groups` — frames around nodes: `{ "id", "title", "accentColorHex", "createdAt", "memberIDs": [nodeId, …] }`.
- `blocks` — the nodes (below).
- `viewport`, `isPinned`, `accentColorHex`, `canvasColorHex`, `backgroundStyleRaw` — kept but
  not used: views and pins are per person.

Each node:
- `id`, `type` — `smartNode` (Text Node) or `file` (file). A link is a note holding it; an old link card (`file` with `websiteURL`) loads as one.
- `x`, `y` — top-left position; negative numbers are fine. `w` — width (200–1600). `h` — 0 (auto).
- `z` — stacking order, higher is in front.
- `text` — Text Node header: `{ "title": "…" }`. The words live in the `.md` file.
- `file` — a file: `fileName`, `fileType`, `fileSize`, `mime`, `thumbnailPath`, `thumbnailAspectRatio`.
- `content` — path of the body or file bytes, inside the canvas folder.
- `style` — `hideHeader`, `isCollapsed` and colours (kept).

## Text Node Markdown

One node is one Markdown file (GitHub-flavoured):
- Headings, **bold**, *italic*, ~~strike~~, `code`, links, bare URLs, lists, task boxes `- [ ]`,
  quotes, `---`, tables, images. A single line break is a line break.
- The highlighter on words: `==words==` is yellow, `==green:words==`, `==pink:words==` and `==blue:words==` the
  other colours, with no space after the colon. On one line, and formatting can sit inside:
  `==the **hard** limit==`. It's emphasis for people reading, with no meaning of its own.
- Use Markdown checklist items (`- [ ] Verify` and `- [x] Tested`). Lanka totals the boxes across the note’s pages.
  Keep examples in code. Checklist progress is independent of the tracked state and owner.
- Plain hex colours like `#368778` get copyable swatches. Use inline code for literal examples.
- To make a cover, put `![cover: Weather station](files/station.png)` alone on the first line of the note.
  Use an existing image, preserve useful alt text and leave ordinary images inline unless a cover is wanted.
- Images inside the canvas folder by relative path: `![](files/<id>.png)`. Files under `files/` that
  no node and no note refers to are moved to `.trash/`.
- Callouts: `> [!note] Title`, then `>` lines. Kinds: note, tip, important, warning, caution,
  info, success, question, example, quote (plus aliases such as hint, danger, todo, faq).
- Diagrams: flowcharts, as a ` ```mermaid ` fence starting `flowchart LR` (or `TD`, or `graph`), or the
  shorthand `{ A -> B, B -> C }`. People edit them by clicking. Lanka draws all of Mermaid's flowchart syntax itself
  (every shape, arrow, nested subgraph, `classDef`/`class`/`:::`/`style`/`linkStyle`); prefer plain shapes and the
  popover's colours, which people can edit by clicking. Sequence diagrams (`sequenceDiagram`) are drawn too, as text
  people edit. Any other Mermaid type (class, state, Gantt, Kanban …) shows as its code, so write plans as tracked
  notes and structure as flowcharts.
  A flowchart is Ordered (laid out from its arrows and direction) unless a person set it to Freeflow: then the
  places they dragged shapes to are kept beside the note (its `flows` field in `canvas.json`; leave it as it is),
  and a shape you add lands near the shape it connects to. Edit the text as usual either way.
- **Icons in diagrams:** flowchart icon shapes `A@{ icon: "logos:aws-lambda", form: "rounded", label: "Fn" }`,
  and pictures from the canvas's files
  `B@{ img: "files/logo.png", label: "Pay", h: 48 }`. Packs: logos, mdi, carbon, plus the team's own
  (Hosting → Icons); look names up through the server (`find_icons`, `GET /api/v1/icons?q=`).
- **Pages:** a line `<!-- page -->` splits the node into pages. People see all pages at once, stacked with a thin
  "Page 2" line between them; they mark parts of a long note.
- **Variables:** `@name = value` (e.g. `@rate = 0.25`, `@total = @price * @count`). A row of only
  `@names`, numbers and `+ - * /` shows its result. A variable belongs to its note: it flows down the note and
  through its pages, never to other notes.
- **Inline math:** `!(expr)` — `+ - * / ^`, parentheses, `sqrt sin cos tan asin acos atan log ln
  exp abs floor ceil`, `pi`. `!(x = 3)` assigns inside this node. The note's variables are used by
  their bare name inside `!( )`: `!(total * 1.24)`, not `!(@total * 1.24)`.

## Layout

- Positions are canvas pixels; `x` grows right, `y` grows down. A 26 px grid looks tidy (not required).
- Widths: 280 is the default; 320–480 suits prose; up to 1600.
- Height is automatic. Reading a canvas gives each note's `h`: as a browser drew it (`hFrom: "screen"`) or
  Lanka's guess. For a note you add, guess about 44 px + 22 px per wrapped line, plus its diagrams (a top-down
  flowchart is about 90 px per step), and leave about 52 px between notes.
- Set several notes out in straight columns: one `x` and one width per column, the tops on one line, each note
  about 52 px under the one above. Don't stagger them: people read the layout too.
- Lanka keeps three layout rules, for people and agents alike, on every write:
  - **No overlaps.** A note you add or move onto another is nudged the least way off it (and off frames' labels);
    nothing else moves for it. A note that grows keeps its place, and loose notes it now covers move down their
    column. Frames never move by themselves.
  - **No stray notes.** A note lands at most 560 px from its nearest other note (edge to edge);
    farther and Lanka holds it at that distance. A canvas's first note may go anywhere.
  - **Frames latch.** A note added or moved with its centre inside a frame joins it where it lands and the frame
    grows to fit; a note moved out of its frame leaves it and the frame shrinks to the rest; a frame left with no notes
    goes. A frame's notes never move among themselves.
- Without `x`/`y`, Lanka finds free space: beside `near` (`side: "below"` keeps to its column), else right
  of the rightmost note in the top row, else below the lowest note.
- Reading order is top edge, then left edge.
- A canvas note shows a whole canvas on this one: a block with `"type": "canvas"` and `"lens": { "canvas": "<id>" }`,
  no body file, drawn as frosted glass with that canvas fuzzy behind it (people click it to go in). Through the server:
  `POST /canvases/{id}/canvas-notes`, MCP `add_canvas_note`, only for a canvas your person can open, never this one.
  `read_canvas` lists it under `items` (`kind: "canvas"`, `canvasId`); nothing about this canvas grants access
  to that one, and copies leave it behind as a plain note.
- Group related notes with a `groups` entry listing their ids (through the server: `POST /canvases/{id}/groups`, MCP
  `group_notes`): a titled frame drawn round the notes where they lie (place them first: no note moves).

## States, owners and dates

Lanka can track where a note or a diagram shape stands.

**A note:** optional keys on its block in `canvas.json`:
- `state` — `not-planned`, `planned`, `in-progress` or `done`. No state: not tracked.
- `start` — when work began, `YYYY-MM-DD`. Going `in-progress` through Lanka without one sets it to today.
- `due` — a date, `YYYY-MM-DD`.
- `owner` — one person: `@[Name](user:<id>)` as Lanka writes it, or an email or full name of someone with
  an account here. Tasks you make or set up are your person's: give them to your person, unless they name someone else or the repo or tracker says who. Never guess other people as owners.
- `priority` — `very-high`, `high`, `medium`, `low` or `very-low`.
- `estimate` — a number from 0 to 10000, in the project's unit (days, unless it counts hours). Part of a day is fine: 0.5.
- `labels` — up to 10 free words, each up to 40 characters, no commas.
- `parent` — the item it belongs to (an epic), as an item ref.
- `blockedBy` — items that must be done first (up to 20 refs). An item is blocked while one of them isn't done.
- `files` — the repo files it is about (up to 20): paths from the root of the project's linked Git repository, like
  `src/cart.ts`; a folder ends in `/` (`src/cart/`). Letters, digits, spaces and `. _ - @ + , =` only, no `..`.
  Lanka flags a done item when a linked file changes in the repo afterwards.
- `milestones` — the project's milestone it is in, by name: one at a time (up to 60 characters, no commas). The
  project keeps the milestones themselves (dates, Git tag); an item without one takes its parent's.

**Item refs** name another tracked item: `<noteId>` for a note, `<noteId>#<shape>` for a diagram shape, `#<shape>` for
a shape in the same note (`#2:<shape>` picks the note's second diagram when two share the id). Note ids stay with a note
when it moves to another canvas, so a ref finds its item on the same canvas first, then on other canvases you can open.
Renaming a shape rewrites refs to it.
A ref Lanka can't find shows in the note's `warnings`.

Late is never stored: an item is late when its due date has passed while it is planned or in progress. Project
timelines draw a bar from start to due, an open bar for a start alone and a diamond for a due date alone.

**A diagram shape:** one comment line per shape inside its Mermaid fence. Mermaid ignores it.
```
%% lanka <shape id>: <part>, <part>, …
```
Parts, in any order: a state word, `start 2026-11-02`, `due 2026-11-20`, `owner <person>`, `priority high`, `estimate 3`,
`label <word>` (one part per label), `milestone <name>` (one part per milestone), `parent <ref>`, `blocked by <ref>` (one part per blocker),
`file <path>` (one part per repo file or folder; a path that holds a comma is written in backticks after `file`), `mark yellow` (a highlighter over the shape: yellow, green, pink or blue; emphasis for people reading, listed under a note's `marks`, and on its own it doesn't track the shape either), `canvas <id>` (the canvas that sits inside the shape, which then draws as frosted glass with that canvas fuzzy behind it; listed under a note's `canvases`; `read_canvas` it if your person can open it; nothing about the outer canvas grants access to it; copies leave it behind; on its own it doesn't track the shape), and http(s) links (full links to pull
requests and commits in the project's linked Git repository show their state). Parts Lanka doesn't know are
kept. It works for flowchart shapes and subgraphs. Lanka writes these lines at the end of the diagram and keeps them
in step when shapes are deleted. Reading a canvas lists in a note's `warnings` the lines it couldn't follow.

An arrow says what it means with a type, and takes the highlighter too, on a line of its own, since arrows have no ids:
```
%% lanka arrow <from> -> <to> |<label>| #<n>: type call, mark pink
```
`type` is one of `call` (a request that waits for an answer: a function or an API), `event` (a message sent without waiting for an answer), `data` (data moving or being stored), `depends` (needs the other end to work or to build), `error` (the path taken when something fails), `blocks` (the other end can't start until this is done), `handoff` (work passing between people or teams), `trigger` (starts the other end: a schedule, a person or a webhook), `physical` (parts, power, fluid or a signal moving). Without one an arrow is
a plain flow line: the next step. The type draws the arrow's line and puts its symbol on it; it adds no logic. Write
`-->` (or `---` for no arrowhead, `<-->` for both ends) and let the type say the rest: Lanka has no dotted or thick lines of its own.
The label says which one: the function, the event, the data. Quote a label with brackets: `-->|"charge(amount)"|`. A type is
content: What changed counts it and copies keep it.
`<from>` and `<to>` are its shapes' Mermaid ids, so renaming a shape's words changes nothing. `|<label>|` is the arrow's own label, when it has one; it
tells arrows between the same two shapes apart. `#<n>` counts arrows with the same ends and label, from 1, and is left out for the first. Lanka keeps the line
in step with its popover's edits and drops it with its arrow. Edit an arrow's text by hand and Lanka looks for that exact arrow, then the one arrow left between
the two shapes; a line that finds neither marks nothing and shows in `warnings`. A note lists its typed arrows under `arrowTypes`. The mark is
emphasis, listed under a note's `arrowMarks`: not tracked, and copies leave it behind.

```mermaid
flowchart LR
  Search --> Notify --> Billing
  %% lanka Search: done
  %% lanka Notify: in-progress, start 2026-11-02, due 2026-11-20, owner ann@example.com, priority high, blocked by #Search, file src/notify/
  %% lanka Billing: not-planned, label payments, milestone 1.2, parent 6F1C2D3E-0A1B-4C5D-8E9F-123456789ABC
```

## A fuller example

`Trip/canvas.json`
```json
{
  "title": "Trip",
  "blocks": [
    { "id": "BUDGET", "type": "smartNode", "x": 0, "y": 0, "w": 312, "text": { "title": "Budget" } },
    { "id": "PLAN", "type": "smartNode", "x": 364, "y": 0, "w": 364, "text": { "title": "Plan" } }
  ],
  "groups": [{ "id": "G1", "title": "Trip", "memberIDs": ["BUDGET", "PLAN"] }]
}
```

`Trip/text/BUDGET.md`
```markdown
@nights = 3
@hotel = 120
@stay = @nights * @hotel
With tax: !(stay * 1.1)
```

`Trip/text/PLAN.md`
```markdown
{ Book -> Pack, Pack -> Travel }
See the Budget note for the cost.
<!-- page -->
# Packing
- [ ] Tickets
```
