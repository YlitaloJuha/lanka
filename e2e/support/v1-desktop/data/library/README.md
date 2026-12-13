# Lanka canvas library

Every canvas is a folder here, made of plain JSON and Markdown. You can read and edit
the files by hand or with an LLM. **Lanka watches this folder: edits made here show up
in open canvases within a second or two, and merge with what people are typing.**

AI agents: read `AGENTS.md` first. `canvas.schema.json` is a JSON Schema for `canvas.json`.

## Folder layout

```
<Canvas Title>/
  canvas.json               structure, layout, style — never the note text
  text/<nodeId>.md          a Text Node's body — plain Markdown
  files/<id>.<ext>          a file node's bytes (+ <id>-thumb.webp), or an image a note shows
```

The folder name is the canvas title. It is cosmetic: Lanka loads any folder that has a
`canvas.json`. Renaming a canvas in Lanka moves its folder. Folders starting with `.`
are ignored (`.trash/` holds deleted canvases and unused files).

## Create a canvas by hand

Missing keys fall back to defaults, so a whole canvas can be this small:

`My Canvas/canvas.json`
```json
{
  "title": "My Canvas",
  "blocks": [
    { "id": "INTRO", "type": "smartNode", "x": 0, "y": 0, "w": 360 }
  ]
}
```

`My Canvas/text/INTRO.md`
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
- `id`, `type` — `smartNode` (Text Node) or `file` (file or link).
- `x`, `y` — top-left position; negative numbers are fine. `w` — width (200–1600). `h` — 0 (auto).
- `z` — stacking order, higher is in front.
- `text` — Text Node header: `{ "title": "…" }`. The words live in the `.md` file.
- `file` — file or link: `fileName`, `fileType`, `fileSize`, `mime`, `thumbnailPath`,
  `thumbnailAspectRatio`, or for links `websiteURL`, `websiteTitle`, `websiteDescription`, `websiteSiteName`.
- `content` — path of the body or file bytes, inside the canvas folder.
- `style` — `hideHeader`, `isLocked`, `isCollapsed` and colours (kept; locked nodes can't be moved).

## Text Node Markdown

One node is one Markdown file (GitHub-flavoured):
- Headings, **bold**, *italic*, ~~strike~~, `code`, links, bare URLs, lists, task boxes `- [ ]`,
  quotes, `---`, tables, images. A single line break is a line break.
- The highlighter on words: `==words==` is yellow, `==green:words==`, `==pink:words==` and `==blue:words==` the
  other colours, with no space after the colon. On one line, and formatting can sit inside:
  `==the **hard** limit==`. It's emphasis for people reading, with no meaning of its own.
- Images inside the canvas folder by relative path: `![](files/<id>.png)`. Files under `files/` that
  no node and no note refers to are moved to `.trash/`.
- Callouts: `> [!note] Title`, then `>` lines. Kinds: note, tip, important, warning, caution,
  info, success, question, example, quote (plus aliases such as hint, danger, todo, faq).
- Diagrams: flowcharts, as a ` ```mermaid ` fence starting `flowchart LR` (or `TD`, or `graph`), or the
  shorthand `{ A -> B, B -> C }`. People edit them by clicking. Lanka draws flowcharts only: any other Mermaid type
  (sequence, Gantt, Kanban …) shows as its code, so write plans as tracked notes and structure as flowcharts.
- **Icons in diagrams:** flowchart icon shapes `A@{ icon: "logos:aws-lambda", form: "rounded", label: "Fn" }`,
  and pictures from the canvas's files
  `B@{ img: "files/logo.png", label: "Pay", h: 48 }`. Packs: logos, mdi, carbon, plus the team's own
  (Hosting → Icons); look names up through the server (`find_icons`, `GET /api/v1/icons?q=`).
- **Pages:** a line `<!-- page -->` splits the node into pages. People see all pages at once, stacked with a thin
  "Page 2" line between them; they mark parts of a long note.
- **Variables:** `@name = value` (e.g. `@rate = 0.25`, `@total = @price * @count`). A row of only
  `@names`, numbers and `+ - * /` shows its result. Variables flow to nodes below and to the right
  (by top edge, then left edge) and down through pages.
- **Inline math:** `!(expr)` — `+ - * / ^`, parentheses, `sqrt sin cos tan asin acos atan log ln
  exp abs floor ceil`, `pi`. `!(x = 3)` assigns inside this node. Canvas variables are used by
  their bare name inside `!( )`: `!(total * 1.24)`, not `!(@total * 1.24)`.
- **Wiki links:** `[[Node title]]` jumps to the node on the same canvas with that header title (or first line);
  case and spaces don't matter, and where two notes share a title it opens the one with the lower id. Not in code. A
  `[[Title]]` no note has is a broken link. To link a note on another canvas, paste its address
  (`<address>/c/<canvas>?node=<note>`). Every note lists the notes that link to it (Linked from). Renaming a note in
  Lanka rewrites the `[[Old]]` links on its canvas to the new title (a version labelled `relink`); editing a title
  in the files doesn't, so update the links yourself.

## Layout

- Positions are canvas pixels; `x` grows right, `y` grows down. A 26 px grid looks tidy (not required).
- Widths: 280 is the default; 320–480 suits prose; up to 1600.
- Height is automatic. Reading a canvas gives each note's `h`: as a browser drew it (`hFrom: "screen"`) or
  Lanka's guess. For a note you add, guess about 44 px + 22 px per wrapped line, plus its diagrams (a top-down
  flowchart is about 90 px per step), and leave about 52 px between notes.
- Set several notes out in straight columns: one `x` and one width per column, the tops on one line, each note
  about 52 px under the one above. Don't stagger them: people read the layout too.
- After adding or growing several notes, tidy them: MCP `tidy_layout`, or `POST /canvases/{id}/tidy` with
  optional `{ "noteIds": […] }`. Overlapping notes move down their column; Lanka tidies again once a browser
  draws the notes it had to guess. On a canvas others work on, pass your own `noteIds`: a whole-canvas tidy moves
  their notes too.
- Free space for a new note: right of the rightmost note in the top row, or below the lowest note.
- Reading order is top edge, then left edge. Variables flow that way, so put notes that use a
  variable below or to the right of the note that sets it.
- A canvas note shows a whole canvas on this one: a block with `"type": "canvas"` and `"lens": { "canvas": "<id>" }`,
  no body file, drawn as frosted glass with that canvas fuzzy behind it (people click it to go in). Through the server:
  `POST /canvases/{id}/canvas-notes`, MCP `add_canvas_note`, only for a canvas your person can open, never this one.
  `read_canvas` lists it under `items` (`kind: "canvas"`, `canvasId`); nothing about this canvas grants access
  to that one, and copies leave it behind as a plain note.
- Group related notes with a `groups` entry listing their ids (through the server: `POST /canvases/{id}/groups`, MCP
  `group_notes`): a titled frame that keeps a block of work together on a shared canvas.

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
- `ink` — the pen's strokes on this note or its shapes, drawn by people in the app (the canvas's top level has its own, on empty canvas), each with who drew it. Leave it as it is: it's marks for reading, and it defines nothing.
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
`file <path>` (one part per repo file or folder; a path that holds a comma is written in backticks after `file`), `contract <Name>` (an interface contract the
shape offers, found by its exact name in the note, then on the canvas, then in the project; one part per contract;
on its own it doesn't track the shape), `mark yellow` (a highlighter over the shape: yellow, green, pink or blue; emphasis for people reading, listed under a note's `marks`, and on its own it doesn't track the shape either), `canvas <id>` (the canvas that sits inside the shape, which then draws as frosted glass with that canvas fuzzy behind it; listed under a note's `canvases`; `read_canvas` it if your person can open it; nothing about the outer canvas grants access to it; copies leave it behind; on its own it doesn't track the shape), and http(s) links (full links to pull
requests and commits in the project's linked Git repository show their state). Parts Lanka doesn't know are
kept. It works for flowchart shapes and subgraphs. Lanka writes these lines at the end of the diagram and keeps them
in step when shapes are deleted. Reading a canvas lists in a note's `warnings` the lines it couldn't follow.

An arrow says what it means with a type, and takes the highlighter too, on a line of its own, since arrows have no ids:
```
%% lanka arrow <from> -> <to> |<label>| #<n>: type call, mark pink
```
`type` is one of `call` (a request that waits for an answer: a function or an API), `event` (a message sent without waiting for an answer), `data` (data moving or being stored), `depends` (needs the other end to work or to build), `error` (the path taken when something fails), `blocks` (the other end can't start until this is done), `handoff` (work passing between people or teams), `trigger` (starts the other end: a schedule, a person or a webhook), `physical` (parts, power, fluid or a signal moving). Without one an arrow is
a plain flow line: the next step. The type draws the arrow's line, puts its symbol on it and sets how it moves; it adds no logic. Write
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

## Interface contracts

A ```contract fence in a note says what a component or service offers: functions, endpoints, events and
the types they use, one line per member. People and agents read it as a card; Lanka tracks its changes and flags
the ones that break callers.

```contract
contract Orders
Takes orders from the shop and tracks them to delivery.
parties @[Ann](user:u1), bea@example.com
uses Common

createOrder(customer: CustomerId, items: Item[], note?: string) -> Order
  Creates a draft order.
  error NotFound: the customer doesn't exist

POST /orders/{id}/place (id: OrderId, coupon?: string) -> 200 Order
  header Idempotency-Key: string
  response header Location?: string
  error 409 Conflict: the order isn't a draft

event OrderPlaced(order: OrderId, total: Money)

type Item
  sku: string
  qty: int = 1
```

- `contract <Name>` starts a contract (without it, the note's title names it). A plain line under it is its
  purpose; `parties` names the people who agree to it (mention tokens, emails or names); `uses A, B` names
  contracts whose types it uses (here `CustomerId`, `OrderId`, `Order` and `Money` come from Common). Lanka
  finds a used contract by its exact name in the note, then on the canvas, then in the project. When two of them
  define a type, write `Common.Money`. Type names defined nowhere come back as `undefinedTypes`.
- Members: `name(inputs) -> Output` (a function; no `->` returns nothing), `GET|POST|PUT|PATCH|DELETE /path
  (inputs) -> Output` (an endpoint; list each `{param}` of the path among its inputs; `-> 201 Order` or `-> 204`
  gives its success status, when it isn't the usual: 201 for a POST that returns something, 200, or 204 for
  nothing), `event Name(fields)` (an
  event's name may carry dots, as wire names do: `event sequence.state_changed(state: string)`).
- Inputs and fields: `name: Type` is required, `name?: Type` optional, `name: Type = value` has a default.
- Types: `string`, `int`, `number`, `bool`, `date`, `datetime`, `bytes`, `json`, named types,
  `T[]`, `A | B`, `"a" | "b"`, `T | null`, `map<K, V>`. `type Name` with indented `field: Type` lines,
  `type Name { a: T, b?: U }` or `type Name = A | B`.
- Indented under a member: plain text is its purpose; `error <Name>: <when>`, `error 404 NotFound: <when>` or a status
  alone, `error 422: <when>`. Under an endpoint: `header Name: Type` (a request header; `Name?:` optional) and
  `response header Name: Type`. Header names compare without case.
- Blank lines and `#` or `//` comments are kept. Lines Lanka can't read are kept and listed as not read.
- Breaking (from the caller's side): a member removed or renamed, an endpoint's method or path changed, a required
  input added, an input made required, removed or narrowed, an output changed (other than narrowed) or removed,
  an output or event field removed, retyped or made optional, a success status changed, a required request
  header added, a request header made required or narrowed, a response header removed, retyped or made optional, a
  `uses` contract dropped. Optional inputs and headers, new members and fields, and widened input types don't
  break; nor does an output typed `json` that gets a named type (that narrows it), or a dropped request header.
  Errors and purpose text are listed, never breaking.
- People agree to a contract's structure: its members, their inputs, outputs, statuses, headers and errors, its
  types and its `uses`. Purpose text and comments aren't part of it: reword them freely. On an agreed contract,
  any structural change (an error line too) is proposed, and the parties agree again once someone applies it. Each
  contract is agreed on its own: when a contract it uses changes, its card says so and its parties are told.
- `lang c` in the header (or `c++`, `rust`, `go`, `python`; `language` reads too) says the contract uses that
  language's types. Its own names count as defined (C's size_t, `u8`, `[]byte`, `Optional[str]`); `*`, `&`,
  `const` and `mut` are part of a type; names with a package or namespace (`std::string`, `context.Context`) are
  library types, listed as `libraryTypes` and never undefined; Lanka's own names (`string`, `json`) count only
  where the language has them. Members and structs may be written the language's way: `int resize(const uint8_t
  *src, size_t len, out Image *dst);`, `pub fn load(&self, key: &str) -> Option<Bytes>`, `func (r *Repo) Load(key
  string) ([]byte, error)`, `def fetch(self, url: str) -> bytes:`, `struct Image {` … `};`, `type Meta
  struct {` … `}`, `class Point:`. Both forms give the same structure, and edits keep the form. `out` or `inout`
  before an input marks one the call writes: an `out` input follows the output rules; any type change to an `inout` one breaks. `raises Name: when` works like `error`.
  An input that gains `const`, `&mut T` → `&T`, `T` → `Option<T>` or Python `int` → `float` widens; a call
  turned `async` or `unsafe`, or `out` turned in, breaks. `lang` itself isn't part of the structure.
- A diagram shape offers contracts with `contract <Name>` parts in its `%% lanka` line (see above); the
  contract's card lists the shapes that offer it, on any canvas of the project.
- `source <path> @<commit>` in the header names the file the contract was read from: an OpenAPI, GraphQL or
  protobuf file, or a C or C++ header, Rust, Go or Python file (its public functions and types, with `lang`), in the
  project's linked repo, and the commit it was read at. When that file gets a newer commit, the
  change log says "Source file changed" and people can update the contract from it. People also drop such files on
  the canvas, or import them into a flowchart shape (its Import…), to start a contract. Leave the line as it is unless you read
  the contract from the file again yourself (then set the commit you read). The commit is the file's last one on the
  project's linked branch (`git fetch`, then `git log -1 --format=%h origin/<branch> -- <path>`): one from another
  branch reads as changed at once. Lanka checks it only while the repo is linked with Activity and commits.
- Flowcharts show structure; contracts define what is offered. One contract per note is easiest to follow.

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
See [[Budget]]: @stay
<!-- page -->
# Packing
- [ ] Tickets
```
