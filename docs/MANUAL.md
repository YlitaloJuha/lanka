# Lanka manual

The details of working in Lanka: what you can write in a note, how flowcharts work when you click them, how plans work, and how Lanka shows what changed. For installing and running Lanka, see [INSTALL.md](INSTALL.md) and the [guide](GUIDE.md). Press **?** in Lanka for the keys.

AI agents get the same rules in their own guide: the MCP tool `read_guide`, `GET /api/v1/guide`, and the `README.md` and `AGENTS.md` files at the top of the canvas library.

- [Starting a canvas](#starting-a-canvas)
- [Notes](#notes)
- [Pictures and PDFs in comments](#pictures-and-pdfs-in-comments)
- [Quotes in comments](#quotes-in-comments)
- [Variables and math](#variables-and-math)
- [Diagrams](#diagrams)
- [Plans: states, owners and dates](#plans-states-owners-and-dates)
- [Votes](#votes)
- [Tasks and My tasks](#tasks-and-my-tasks)
- [What changed](#what-changed)

---

## Your own look

The bottom of the sidebar keeps four shortcuts in view. **Settings** opens your preferences. Under **Assistant**, **Usage** shows assistant activity and the latest limits your providers reported. **Connect AI** opens the provider setup. **Help** includes the tour and keyboard shortcuts. Choose your initials for **Profile**, with Accounts, Personalize, Theme and About Lanka.

On Mac, the sidebar switch, Lanka logo and Back and Forward arrows sit beside the window buttons. The notifications bell sits at the far right.

**Collapse sidebar** leaves a strip of shortcuts and gives the rest of the space to your canvas. **Expand sidebar** brings the project tree back at its previous width. Lanka remembers your choice on this computer. In narrow windows the right panel opens over the page. Close it with its × or ⌘. (Ctrl+. on Windows).

**Details on hover.** States, dates, people, counts, badges, milestones and sync chips explain themselves: rest the pointer on one for a moment, or Tab to it, and a small card gives the full detail (a date in full with how far off, a person's role and whether they're online, a milestone's progress). Once one shows, its neighbours show at once as you move across. Esc or moving away closes it.

Open **Profile → Personalize…** or **Settings → Appearance** for a live canvas preview. Switch between **Lines** and **Curves** to see how connectors turn. The icon tiles on the sample notes show **Light** or **Match theme**.

- **Colour scheme** offers Sync with OS, Light and Dark. Dark uses black surfaces by default. You can also change the scheme in **Profile → Theme**.
- **Accent colour** lets you pick a preset, enter a colour or set the frame glow at all four corners. Lanka adjusts accents for readability. In progress stays blue and Late stays red.
- **Window opacity** under **Interface** adjusts the frame and canvas background together from 30% to 100% on Mac and Windows 11. Notes, controls and exported images stay opaque. The system’s reduced transparency setting keeps both backgrounds solid.
- **Surfaces** sets the colours of the canvas, page, panel and frame together. Choose a preset or your own colour.
- **Canvas** has its own colour and **Background texture**. Pick Dots, Lines, Graph paper, Crosses or Plain. Adjust pattern spacing from 8 to 64 px and change the contrast.

**Revert to defaults** restores Sync with OS, Lanka blue, 100% window opacity, right-angle connectors and light icon tiles. It keeps your preferred input device and sounds.

**Colour each part**, under the surfaces, gives a part a colour of its own: the canvas, the notes, the windows (the page, the panel, dialogs and menus) or the frame (the sidebar and what is around the page and the panel). **Same** follows the surfaces; otherwise take one of the eight or your own. A part's colour shows more strongly than the surfaces do, and its text moves with it, so it stays readable anywhere on the colour wheel, in light and dark. Cool and Neutral stay plain, for white notes on a coloured canvas. Choosing a surface again colours every part alike.

**Your look stays yours.** Lanka keeps the theme, accent, surfaces, part colours and pattern with your data, so they stay across restarts and updates, and never sync to a host. Diagram layout, icon tiles, the scroll wheel, sounds and the window layout stay with the window.

## Starting a canvas

**New canvas** (the + beside a project, ⌘K, or the empty page) asks where to start, in a short list with **Blank** focused: ↑ ↓ move, Enter starts, Tab goes on to an optional title, Esc closes it. **Import…** at its foot brings in Markdown, a zip or issues. With no canvases yet (a first start), it opens by itself; choose **Welcome to Lanka** for an example, or keep **Blank** for an empty canvas.

- **Blank**: an empty canvas.
- **A built-in template**, laid out in framed sections. Select one to preview the layout and note count before you start. The canvas's name goes into its first note.
- **Offered templates**: canvases offered as templates (below).

| Template | What you get |
|---|---|
| **Feature spec** | Why (the problem, goals), Design (a flow of the parts), Done when (acceptance checks as a tracked note, open questions), Plan (three planned tasks) |
| **Design doc** | Summary, Proposal, Alternatives, Rollout, Review |
| **Engineering review** | An enclosure design with a diagram linking mechanical and electronic components, four unchecked requirements and a place to record inspection evidence |
| **Decision record** | Context, the options as proposals to vote on, the outcome |
| **Release plan** | Dated milestones from today, the work as tracked notes, release day |
| **Incident review** | Summary, timeline, causes, and planned actions |
| **Welcome to Lanka** | A city bike share pilot with a cover image, dock light colours, a station table, an editable ride diagram, a checklist and a prompt to try in chat |

**Try the bike share project.** Choose **New canvas → Welcome to Lanka**. The city plans to put 100 e-bikes at 10 stops. Follow the ride from **Find a bike** to **End trip**. Click **End trip** to see its task, then tick a box in **Pilot rides** to update the progress bar.

Here’s how a team can build on that starting point. In **Bike returns**, Maya owns **End trip** and Bea checks the dock. The return diagram shows when billing stops. The rider can get the receipt later.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/canvas-dark.png">
  <img src="images/canvas-light.png" alt="The Bike returns canvas shows the riverside route, dock light colours, station counts, pilot checklist and the steps from finding a bike to ending the trip.">
</picture>

**Duplicate.** The canvas menu (▾ beside the title) → **Duplicate…** makes "Copy of …". Pick its project, as in New canvas.

**What a copy keeps.** Duplicate and offered templates follow one rule:

- Notes, frames, diagrams, pictures and files come along, with new ids.
- Owners and start and due dates are cleared. Work in progress or done goes back to **Planned**; proposals stay proposals. A copy is new work: nobody has started it, and nothing in it is late.
- Comments, history, votes and What changed stay with the original.

**Offered templates.** **Offer as a template…** in the canvas menu puts a canvas in New canvas, with a line on what it's for.

- **For its project**, or **for every project**. **Template…** in the same menu changes the line or stops offering it.
- The sidebar marks a template with a layout icon. Editing it changes what later canvases start with; canvases made from it before keep theirs.
- A template in the trash isn't offered; restored, it is again.

Agents do the same: `list_templates`, `create_canvas` with a `template`, `duplicate_canvas` and `set_template` (v1: `GET /templates`, `POST /canvases`, `POST /canvases/{id}/duplicate`, `PUT|DELETE /canvases/{id}/template`). Claude Code asks you before it duplicates a canvas or offers one.

---

## Notes

A note is one Markdown file. People on the canvas see it change as you type. While connected to the team host, one person at a time can type in a note. Other people see that person’s name. **Ask to take over** gives the editor a choice of **Hand over** or **Keep editing**. If they do not answer within a minute, the note passes to you. You can still update separate task fields while a teammate types.

If you lose contact with the host, you can edit locally. Someone else may be editing that note too. When you reconnect, **Review conflicts** shows competing changes. Pick your version, the team’s version or, for note text, write a combined version. **Apply choices** finishes the review. You can leave a review pending and come back later. See [Working offline](GUIDE.md#working-offline) for changes to your access.

**Reading a canvas.** Choose **Read** to start with the selected note or the first note on the map. The arrows walk through notes from top to bottom and left to right, finishing each frame before moving to the next. Choose **Exit reading** or press Esc to return to the same position and zoom.

Zoom out with **−**, the mouse wheel or a pinch. The limit follows the spread of your notes and frames and adjusts as you resize the window. Click the percentage to fit everything on screen.

Below 75% zoom, text notes show a larger title with a short excerpt where space allows. Tracked notes show their state, and linked pull requests and comments have a number. Hover over a note or select it to see the full text. Diagrams stay visible.

With nothing selected at this zoom, an amber marker shows which notes or diagram tasks are blocked. Hover over it or focus it with **Tab** to see what the task is waiting for. Click it to trace the task. If several tasks in one note are blocked, use the numbered arrow to cycle through them. The marker disappears when the last blocker is resolved or the task is done.

**Engineering status.** Choose **Status** beside **Read** on a canvas with notes. No repository is needed. The first button counts finished tasks on this canvas, including tracked shapes. **Blocked** shows tasks that are waiting for another task. Click a badge to trace the task or use the numbered arrow to cycle through tasks in the same note. **Fit matching notes** brings the current set into view.

**Checks** counts Markdown checkboxes under a heading or note title named **Requirements**, **Acceptance**, **Acceptance criteria** or **Verification**. To record a result, edit the original note and change `- [ ]` to `- [x]`. Add links to measurements, drawings or photos under **Evidence**. The paperclip counts links on that note. Click a badge to read the note. For example, the docking rail can be installed while the lock test is still open.

**Reviews.** In **Status → Checks → Reviews**, pick a note and choose **Record review**. Project members can see who reviewed it, when, the checkboxes as they stood, requirement text and evidence links. Only editors can record a review. You can record an incomplete checklist. **Up to date** means the note still matches that review, even if some checks are open.

**Project reviews.** On the project’s **Overview**, select **Reviews** beside **Canvases**. This includes notes without tasks and canvases beyond the first page of previews. **Changed** lists notes that differ from their latest review. **Open checks** lists notes with unticked boxes, and **Unreviewed** lists notes without a recorded review. Counts are by note, so the same note can appear in more than one filter.

Pick a note to see the changed lines or its current checks. **Open review** takes you to the full comparison on the canvas. **Downstream tasks** follows explicit **Blocked by** links from the note, even after the task is done. Select a task to trace it on its own canvas. For example, changing the docking rail can affect the lock sensor position and, in turn, the return test.

Choose **Trace impact** in that list or in a tracked note’s verification review to see the affected chain on the canvas. **Back to review** reopens the source comparison. Opening the trace leaves the review and checkboxes as they were.

If the required clearance around the lock sensor changes from 2 mm to 3 mm, the note shows **Needs review** even with every box ticked. Click that badge to compare the last review with the current note. **Read note** opens the original. Edits to checklist wording, ticks, paragraphs in the check sections or evidence URLs trigger a comparison. Reordering checks or changing a file behind the same URL does not. Recording again keeps the earlier results under **Review history**. If all checks and evidence are removed, the warning remains until you restore or replace them.

```md
## Acceptance criteria
- [x] The docking rail holds the bike securely.
- [ ] The dock light turns green when the lock engages.

## Evidence
[Dock inspection report](https://example.org/reports/dock-01)
```

Changing a task's state leaves the checks alone. Checking a box records the author's assessment. Lanka does not validate the linked report or sign off the design.

**Presenting a spec.** Use the presentation screen beside **Read** to fill the window with one live text note at a time. Start on a selected note or at the beginning. File cards and canvases inside the canvas are skipped. The slides follow the same frame order as **Read**. You can scroll a long note, and teammates’ edits appear as they work.

Use **←** and **→** to move between slides, **Home** and **End** to jump to the first and last, or choose a frame from the list on wider screens. **Esc** returns to the map at the same position and zoom.

**Working with notes**

| Do this | To |
|---|---|
| Double-click empty space | Make a new note (it starts wide, with room to write; drag its right edge to change that) |
| Click into a note's words, or select it and press **Enter** | Edit it right there, as it is shown ([more](#editing-a-note)) |
| **Esc**, or **Done** in its header | Stop editing, then clear the selection |
| Double-click the title, or **F2** | Rename it |
| Arrow keys | Move the selected notes |
| **Delete** | Delete the selected notes. They wait under **Recently deleted** (the panel's **Changes** → **⋯**) for 30 days |
| Select words in a note, right-click, then a colour under **Highlight** | Mark them with the highlighter: yellow, green, pink or blue. The same colour again, or **×**, takes it off, and another colour replaces it. Right-clicking highlighted words needs no selection |
| **F** | Focus on the note: it fills the view. **W** fits it to the width, **Esc** comes back |
| **Tab** | Move between notes |

**Files and links.** Drop files on the canvas, or paste them, and each becomes a file card: pictures, video and audio you can play in place, or a card to open or download (PDFs included). A web address dropped or pasted on the canvas becomes a note holding that link.

**Moving notes.** Drag a note by its header, or by its words while it isn't selected (a click edits, a drag moves). It eases along with the pointer and lands exactly where you let go. A selection, or a frame by its label, moves as one. Others see the note move when you drop it. With your system's reduce motion setting on, a note follows the pointer exactly, with no easing.

**The canvas keeps itself tidy.** Three rules hold for everyone, people and agents alike, however a note moves or appears (a drag, arrow keys, a wider note, a new note, a paste or drop, an import, undo, someone else's edit):

- **No overlaps.** A note you drop on another, or a frame you drop on something, is nudged the least way off it; nothing else moves. A note that grows as someone types pushes the loose notes below it down (a frame's notes stay put). It all lands as one undo step.
- **No stray notes.** A note stops within 560 px of its nearest neighbour, measured edge to edge even diagonally. A dashed line shows the limit. A selection or frame moves together, measured from its closest note to a note that stays put. The first note can go anywhere. Older notes already farther away stay there until moved.
- **Frames latch.** Drag a note into a frame and the frame lights up; let go and the note joins it right where you dropped it, the frame growing to fit. Drag a note out and it leaves; the frame shrinks to the notes left, and a frame left with no notes goes (it fades as you drag its last note out). A frame never rearranges its notes: they stay where you put them. A selection joins or leaves together, by the note you hold. Each is one undo step.

A canvas that opens with notes over each other (from before these rules, or edited outside Lanka) sets them apart once and says so; **Undo** puts them back as they were.

**What you can write.** GitHub-flavoured Markdown:

- Headings, **bold**, *italic*, ~~strike~~, `code`, links and bare URLs.
- A highlight: `==words==` is yellow, and `==green:words==`, `==pink:words==` and `==blue:words==` are the other colours ([more](#the-right-click-menu)).
- Lists, task boxes (`- [ ]`), quotes, tables and `---` lines.
- A single line break is a line break.
- **Checklist progress** updates when you tick boxes written as `- [ ]` or `- [x]`. It counts the whole note across pages, skipping quotations and code. Tracking state stays independent.
- **Colour swatches** appear beside hex values such as #368778. Click to copy. Backticks keep a colour code literal.
- **Cover images** span the top of a note. Put a picture alone on the first line and choose **Use image as cover** in the note tools. **Show image inline** reverses it. To set a cover in Markdown, start the image’s alt text with `cover: `, as in `![cover: Bike path by the river]`. Keep the existing image link.
- Pictures: drop or paste them into a note. Pictures from other sites (`![](https://…)`) come through Lanka, so those sites never see who reads the note. They must be on a public address.

### Editing a note

A note looks the same while you write it: there is no separate editing view. Click into its words and the caret goes where you clicked. Headings, lists, task boxes, quotes, callouts, tables, pictures, highlights, computed values, flowcharts stay formatted; the Markdown's marks (`**`, `#`, `>`, a link's address) show only on the words or line the caret is on, so you can still change them, and hide again when it moves on. A flowchart shows its Markdown when the caret goes into it: click its corner button (**</>**). A table stays a table while you edit it (see [Tables](#tables)). A task box ticks with a click. A link opens with a click on a note you aren't editing, and with ⌘-click (Ctrl-click) while you are. Copying copies the Markdown. Viewers, and everyone while someone else is editing a note, see it the same way, without a caret.

#### Tables

Click into a cell and type: the words go into the table's Markdown, with their formatting (bold, highlights, math, links, emoji) as anywhere else in a note. **Tab** and **⇧Tab** go to the next and previous cell, and **Tab** in the last cell adds a row. **Enter** goes to the cell below (**⇧Enter** above); under the last row it leaves the table onto a line of its own. **←** and **→** at a row's ends go to the row before or after, and out of the table at its edges. **Alt+↑** and **Alt+↓** move a row. A `|` you type is a word in the cell (written `\|`), and a deletion across cells clears their words but keeps the table. A table whose pipes were lined up stays lined up as you type; any other is changed only where you typed.

Point at a row or column for its grip: the row's on the left, the column's above it. A grip opens its menu: **Insert row above** or **below**, **Move row up** or **down**, **Delete row**; **Insert column left** or **right**, **Move column left** or **right**, **Align left**, **centre** or **right** (`:---`, `:---:`, `---:`), **Delete column**. Right-click a cell, or press **⇧F10** in it, for both. The **+** along the table's right and bottom edges adds a column or a row. Each change is one step of undo, and someone editing the note with you keeps their place. `/table` writes a new table. People who can only read a note get no grips.

**Writing without knowing Markdown.** The editor writes the Markdown for you, and the note stays plain Markdown:

- **The `/` menu.** Type `/` at the start of a line, or after a space, for headings, bulleted, numbered and task lists, a quote, a callout, a code block, a table, a flowchart, math, a variable, a divider, a link or a picture. Type to filter (`/todo`, `/table`), **↑ ↓** and **Enter** to pick, **Esc** to close. Each row shows the Markdown it writes. On a line of its own the block takes the line; after other words it goes on the next line, except links and math, which go where you typed. A slash between words (`and / or`) stays a slash, and code and links keep theirs.
- **Keys.** **⌘B** bold, **⌘I** italic, **⌘E** code, **⌘⇧X** strikethrough, **⌘K** a link for the selected words (paste or type the address, **Enter**). **⌘⌥1**, **⌘⌥2**, **⌘⌥3** make headings; **⌘⇧8**, **⌘⇧7** and **⌘⇧9** bulleted, numbered and task lists. Each one again takes it off. With nothing selected, a style goes on the word the cursor is in, or opens an empty pair to type into (again at its end steps out of it). On Windows and Linux, Ctrl stands for ⌘ and Alt for ⌥. With no words selected, ⌘K still searches.
- **Lists.** **Enter** starts the next item (numbered on, a task unticked); **Enter** on an empty item ends the list. **Tab** nests an item under the one above, **⇧Tab** takes it back out, and the numbers of both levels follow. **⌘Enter**, or a click on a task's `[ ]`, ticks it or unticks it.
- **Around a selection.** Typing `*`, `_`, `` ` ``, `~`, `=`, `[`, `(` or `"` over selected words puts it around them (twice for bold or a highlight). Pasting a web address over selected words makes them a link.
- **Right-click.** Selected words have the same options on the right-click menu: bold, italic, strikethrough, code and a link, **Turn into** for headings, lists, tasks and quotes, **Highlight**, **Comment** and **Clear formatting** ([more](#the-right-click-menu)).
- **The hint.** While you edit, a faint line at the right of the line you're on says **Use / for blocks and right-click selected text**, with a right-click symbol. It shows where it fits: beside your words, on two lines beside a note's last line, or under an empty note's **Write Markdown…**. It steps aside when your words reach it, while you select, and while a menu or the format bar is open.
- **The format bar.** Selecting words with the mouse shows a small bar over them: bold, italic, strikethrough, code, a link, a heading, lists and a quote, lit up when the words already have them. Selecting with the keys keeps it away; **⌥F10** (Alt+F10) brings it and moves into it, **← →** go along it, **Esc** goes back to the words. Typing puts it away.

**Very long lines.** Inline styles, highlights and link commands leave the selection unchanged if a line would exceed 8,000 UTF-16 units before or after the edit. Most characters count as one unit and many emoji count as two. You can still edit the Markdown directly. Quotes from longer lines include the Markdown as written. Split the line to use formatting shortcuts again.

**Callouts.** A quote that starts with a kind becomes a coloured box:

```markdown
> [!warning] Before the first ride
> Test the lock with the rider’s phone offline.
```

Kinds: note, tip, important, warning, caution, info, success, question, example, quote. Other names work too: hint (tip), attention (warning), danger, error, bug, failure (caution), todo (info), check, done (success), help, faq (question).

**Pages.** A line `<!-- page -->` splits a note into pages. All of them show, one under the other, with a thin **Page 2**, **Page 3** line where each starts, so nothing hides behind a pager. Click into a page to edit it there; typing a `<!-- page -->` line makes a new page when you're done.

**Links to code.** A full link into the project's linked repository (a pull request, issue, commit, CI run or release) shows its state as a chip. See [Git board](GUIDE.md#git-board).

---

## The right-click menu

Right-click on a note for shortcuts. Hold **Shift** for the browser's own menu. Links, pictures and diagrams keep theirs.

| With | You get |
|---|---|
| Words selected in a note, or in its editor | **Bold**, **Italic**, **Strikethrough**, **Code**, **Link**, **Clear formatting**, **Highlight** with its four colours, and **Turn into** (text, headings, lists, a task list, a quote) |
| Highlighted words, right-clicked with nothing selected | **Highlight**: change its colour or take it off |
| Words selected in a note | **Comment**, **Copy** |
| No words selected | **Comment on this note** |
| Always | **Ask the Assistant** (below) |
| You edit the canvas, and its project has a linked repo | **Implement…**: a Claude Code session on this note or these words ([guide](GUIDE.md#implement-with-claude-code)) |
| In the editor | **Cut**, **Copy**, **Paste** |

The writing shortcuts change the note's Markdown, and they keep the formatting you didn't ask to change. Words on more than one line can't be changed from the note: open its editor and select them there.

**The highlighter on words.** In the text, `==words==` is yellow and `==green:words==`, `==pink:words==` and `==blue:words==` are the other colours, with no space after the colon. You can type these too. A highlight stays on one line, and it runs across whatever formatting is inside it:

| In the text | On the note |
|---|---|
| `==the **hard** limit==` | A yellow highlight over all three words, with **hard** still bold |
| `==pink:see *this* [page](https://example.com)==` | A pink highlight with the italic and the link kept |
| ``==run `pnpm test` first==`` | A yellow highlight, with the code still code |

From the menu, selected words get their highlight as you see them:

- **Part of a highlight** stands for all of it: the colour or **×** changes the whole highlight.
- **Words reaching past bold or italic** cut it in two if needed, so `**hard limit** of 40` with "limit of 40" selected becomes `**hard** ==**limit** of 40==`. It reads the same, only highlighted.
- **Part of a link or code** takes the whole of it, since those can't be split. **Part of a word** takes the whole word.
- **Words reaching into another highlight** join it if it's the same colour, and cut it if it isn't.

**Ask the Assistant** sends the selected words and their note to your assistant.

| Shortcut | What it asks |
|---|---|
| **Explain this** | An explanation in the chat |
| **Challenge this** | What could go wrong, and what it assumes |
| **Make a spike** | A small time-boxed task on the canvas that finds out what you don't know yet, given to you |
| **Make it shorter** | The words rewritten in the note |
| **Turn into a flowchart** | A diagram of them on the canvas |
| **Turn into tasks** | Tracked items from them |
| **Ask…** | Leaves the words in the chat's composer for you to finish |

In private chat, [review suggestions](#review-suggestions-in-chat) before sharing them. Viewers only see shortcuts that leave the canvas unchanged. If you haven't connected an assistant yet, choose **Connect AI** in the sidebar to [set up Claude Code or Codex CLI](GUIDE.md#connect-ai-claude-code-and-codex-cli).

## Pictures and PDFs in comments

A comment or a reply can carry pictures and PDFs. Press **Attach** under the comment box, paste them, or drop them on the box. Each uploads at once and shows as a chip; give it a description if you like (screen readers and agents read it). Send waits until they are up, and a comment may be just its files.

| | Pictures | PDFs |
|---|---|---|
| Kinds | PNG, JPEG, WebP, GIF | PDF |
| Size | up to 10 MB | up to 20 MB |
| Kept | turned upright, metadata (camera, GPS) removed, WebP, at most 2576 px | as sent, metadata included; one with a password is refused |
| Shown | a thumbnail; click for full size | a chip with its pages and size; click to open or download it |

At most 4 files per comment and 12 per thread. Everyone who can open the canvas sees them. Remove a picture with **Remove** in its viewer (a PDF goes with its comment) (on a hosted project, where you may edit); deleting the comment removes its files. Asks and agent chats take pictures only.

**Agents** see a comment's files in `list_comments` and look at them with `read_comment_files`: pictures as images, PDFs as their text, page by page.

---

## Quotes in comments

A comment can be about some words of a note. Select them, right-click, choose **Comment**, and write. The thread shows the words as a small quote above its first comment, and the words stay highlighted on the note for everyone who can open the canvas.

**Selecting words.** Click a note once, then drag across its text. Move a selected note by its header. In focus (**F**), and for viewers (who can't move notes), the text selects straight away.

| You see | It means |
|---|---|
| Highlighted words on a note | An open thread is about them. Click them to open it |
| A quote above a thread | The words it is about. Click it to go there; pointing at it lights the words on the note |
| **Show all** | A long quote shows its first and last words; this shows the rest |
| **Changed** | Someone edited the words. The quote shows them as they are now; **Show all and as quoted** shows the words as first quoted |
| **Removed from the note** | The words are gone. The thread stays; nothing is highlighted. If the words come back (an undo, a restored version), so does the highlight |
| **The note was deleted** | The thread stays. Restoring the note from **Recently deleted** brings the highlight back |

**What can be quoted.** Words of the text: paragraphs, headings, lists, tables, callouts, code, links' words and `@` variables. Diagrams and pictures can't be quoted. Computed values (`!( )` results and `=` rows) are left out of a quote, since they change with the numbers.

**How Lanka finds the words again.** A quote keeps its words, a few words on each side and where it was. After edits Lanka looks for the words first; if they occur more than once, it takes the place with the same words around it, then the nearest. If the words were edited, the words around them, or the quote's own first and last words, show where they are now. Text moved to another page of the note is found there.

**Limits.** A quote is from one page and at most 2,000 characters; a longer selection ends at the last whole word. A quote starts a new thread: replies keep the thread's quote. Resolving a thread removes its highlight; reopening brings it back. While a note is open in the editor, its highlights pause on that page.

**Agents** see each quote in `list_comments`: the words, their page, and `state` (same, changed with the words `now`, or removed). They can start a quoted thread with `add_comment` and `quote` (words that occur once in the note). A project export shows each quote above its thread.

---

## Variables and math

**Variables.** A line that starts with `@name =` sets a variable and shows its value:

```markdown
@nights = 3
@hotel = 120
@stay = @nights * @hotel
```

- A line of only `@names`, numbers and `+ - * /` shows its result: `@stay + @flights`.
- Names start with a letter or `_`, then letters, digits or `_`.
- **A variable belongs to its note.** The lines below it, and the note's later pages, can use it; other notes can't. Type `@` in the editor to pick one of the note's variables.

**Inline math.** `!(…)` anywhere in a line works out the sum and shows the result:

```markdown
With tax: !(stay * 1.24)
Per night: !(stay / nights)
```

- Inside `!( )`, use a variable by its bare name: `!(stay * 1.24)`, not `!(@stay * 1.24)`.
- `!(x = 3)` sets `x` inside this note.

| Can use | |
|---|---|
| Operators | `+ - * / ^`, also `×`, `÷`, `·`, `−` |
| Grouping | `( )` |
| Functions | `sqrt`, `abs`, `floor`, `ceil`, `exp`, `ln` (natural log), `log` (base 10), `sin`, `cos`, `tan`, `asin`, `acos`, `atan` |
| Constants | `pi` or `π` |
| Numbers | `1200`, `0.25`, `2.5e6` |

- **Angles:** radians by default. The **rad / deg** switch in the canvas's view controls (bottom left) changes it for the whole canvas.
- **How results look:** whole numbers are grouped (`12,000`), others show up to 4 decimals, and very large or small ones as `2.67 × 10⁶`.
- **When it can't work it out,** the result says why: an unknown variable, division by zero, or a function outside its range (`sqrt` of a negative number, `log` of zero).

---

## Diagrams

Lanka draws two kinds of diagram: the **flowchart** and the **sequence diagram**. Each sits inside a note, and its text stays plain Mermaid, so people, agents and Git can all read it. You can type a flowchart, or click it and let Lanka write it.

**Two ways in:**

- **Insert a flowchart** among a note's tools adds a small one to the note; then click it to change it. Or write a Mermaid fence: ```` ```mermaid ````, then `flowchart LR` (left to right) or `flowchart TD` (top down), and the diagram.
- **The quick form:** `{ Unlock -> Ride, Ride -> Dock }`. Arrows in a chain (`A -> B -> C`), separated by commas or new lines. It draws as a left-to-right flowchart.

**Sequence diagrams** (` ```mermaid ` then `sequenceDiagram`) show who talks to whom, in order: participants and actors (`participant A as Alice`, `actor U`, or a database, queue and the other kinds with `participant D@{ "type": "database" }`), messages of every arrow kind (`->>` a call, `-->>` a reply, `-x` a lost one, `-)` async, `<<->>` both ways), activations (`activate`, or `+` and `-` on an arrow), notes (`Note left of`, `right of`, `over A,B`), blocks (`loop`, `alt`/`else`, `opt`, `par`/`and`, `critical`/`option`, `break`, `rect`), `box` groups, `create` and `destroy`, `autonumber` and a `title`. They are drawn in the same look as flowcharts, light and dark; you edit them as text.

Any other Mermaid type (class, state, ER, Gantt, pie, Kanban, mindmap, journey …) shows as its text, with a line saying Lanka draws flowcharts and sequence diagrams. The text stays editable. Plans belong in tracked notes and flowchart shapes; see [Plans](#plans-states-owners-and-dates).

**Clicking it:**

| Click a… | You can |
|---|---|
| shape | Rename it (**Shift+Enter** for a new line), pick its shape, colour, icon or picture, move it into a subgraph, add a connected shape, flip the diagram's direction, delete it. Give it a state, an owner and dates, or a canvas inside |
| arrow | Change its start and end, or click a new target. Pick its type (below). One arrowhead, arrowheads at both ends, or none. Label it, reverse it, delete it. A click on a type's symbol opens it too |
| subgraph | Rename it, set the direction inside (Auto, Across, Down), colour it, move it earlier or later, add a shape or subgraph inside, remove the box (shapes stay) or delete it all. Drag a shape onto a subgraph to move it in |
| empty space | Add a shape or a subgraph. Pick its layout: Ordered or Freeflow (below) |

- Point at a shape to see nudging arrows; drag from it to another shape to connect them, out and back onto itself for a loop, or to empty space for a new shape.
- **Ordered or Freeflow.** Click empty space in a flowchart: its popover has **Layout** (the ⓘ explains both):
  - **Ordered** (the default) lays the shapes out for you, in layers along the arrows and in the diagram's direction (`LR` or `TD`). Every change, yours, someone else's or an agent's, lays it out again, and the shapes glide to their new places (they jump under reduced motion).
  - **Freeflow** keeps the shapes where you drag them: drag a shape to move it, drag from its nudging arrows to connect. A new shape lands where you clicked the empty space, or where you dropped its arrow; one added by text lands near the shape it connects to. The places are kept with the note, for everyone on the canvas, and never in the diagram's text. Going back to Ordered asks first and lays the diagram out again; **Undo** brings the places back.
- **Personalize** → **Diagram layout** chooses the lines of Ordered flowcharts: Lines (right angles) or Curves.
- Lanka draws every flowchart itself, in its own look: each direction, every shape Mermaid has (brackets such as `([ ])`, `[( )]`, `{{ }}`, `>  ]`, `((( )))`, or `A@{ shape: … }` with any of Mermaid's names), every arrow (dotted, thick, invisible, longer, with circle `--o` or cross `--x` ends, both ways, with ids and `animate`), subgraphs inside subgraphs with their own direction (kept when no arrow crosses the subgraph's edge, as in Mermaid), statements joined by `;`, `@{ }` over several lines, and Mermaid's styling: `classDef`, `class`, `:::`, `style` and `linkStyle` (colours, borders, dashes and text; a fill without a text colour gets readable words in both themes). `click` gives a shape a tooltip and, in a note you only read, a web link. Comments, `%%{init}%%` lines and front matter are skipped; a front matter `title` shows above the diagram.
- A half-typed diagram keeps its last good picture; the error shows after a moment.

**Arrow types.** An arrow says what kind of link it is, for the people and the agents reading it. An arrow without a type is the plain flow line: the next step. A type changes the line and puts a symbol on it (before its label, or at its middle). It adds context only, no logic. Pick it at the top of the arrow's popover; the label's hint follows it.

| Type | Means | Line | Symbol |
|---|---|---|---|
| Flow | The next step | Slim | none |
| Call | A request that waits for an answer: a function or an API | Heavier | Function |
| Event | A message sent without waiting for an answer | Dashed | Lightning |
| Data | Data moving or being stored | A pipe | Database |
| Depends on | Needs the other end to work or to build | Dotted | Link |
| Error | The path taken when something fails | Red | Warning |
| Blocks | The other end can't start until this is done | Large dots | Lock |
| Handoff | Work passing between people or teams | Slim | Handshake |
| Trigger | Starts the other end: a schedule, a person or a webhook | Dash and dot | Play |
| Physical | Parts, power, fluid or a signal moving | Thick | Package |

The label says which one: `charge(amount)` for a call, `order.paid` for an event. Lanka quotes labels with brackets, so Mermaid reads them as words. Lanka draws arrows with Mermaid's plain line (`-->`, `---` without a head, `<-->` with two): the type gives the look, so the popover has no dotted or thick lines.

### Icons and pictures

A flowchart shape can show an icon instead of a box. In its popover, **Icon** offers common icons at once, or search by plain words ("motor", "sensor", "database", "aws lambda"). Packs: Logos (with AWS, Azure and Google Cloud services), Material Design Icons and Carbon. **Picture** shows a small picture from the canvas's files. Both can sit on a square, circle or rounded background. **Personalize** → **Icon tiles** gives icons a light tile or the shape's own colour.

In the text: `A@{ icon: "logos:aws-lambda", label: "Orders" }`, or `B@{ img: "files/logo.png" }`.

### A canvas inside a shape

A flowchart shape or subgraph can hold a whole canvas. The big picture stays on one page, and the detail sits one step in.

- **Add one:** click the shape, then **Add a canvas inside**. The new canvas takes the shape's name and the project of the canvas around it; you need to be able to edit that canvas. **Use a canvas…** puts an existing canvas of this project inside instead.
- **The glass:** the shape turns into a pane of frosted glass, taller than other shapes, with the notes and frames inside showing fuzzy behind it, live. The bar along its foot is how much of the work inside is done (proposals don't count).
- **Go in:** click the shape, or focus it and press Enter. The inner canvas fades in, framed in a rim of the same glass while you are inside. The first button of the toolbar names the canvas around this one and zooms back out to the same view; the breadcrumbs do too, and so do Back and Forward. A link straight to an inner canvas still shows the way out.
- **Edit the shape:** point at it and click **⋯** at its corner for the popover other shapes open with a click. Dragging out of it still draws an arrow.
- **In Projects:** an inner canvas sits under the canvas that holds it, on a guide line, with a rim around a small circle for how much is done. The caret after the outer canvas's name folds them away (← and → do too).
- **What it is:** the inner canvas is an ordinary canvas. It's found by search, and its items count in My tasks and Tasks. One that isn't in your library (say, a hosted project you're not in) shows a lock and nothing of what's inside.
- **Taking it out:** **Take out** in the shape's popover (its ⋯) leaves a plain shape, and the canvas stays in its project. Deleting the shape does the same. A canvas in the trash shows a bin on the glass, and comes back when restored.
- **Copies:** duplicates and templates leave the inner canvas behind, so a copy never edits the original's inside.
- **Rings:** canvases may hold each other. Walking round a ring is fine; a shape naming its own canvas just stays a plain shape.

In the text: `%% lanka pay: canvas <canvas id>`.

---


### Canvas notes

A canvas note is a whole canvas as a note of its own, without a flowchart shape around it.

- **Add one:** **Canvas note** in the canvas's toolbar makes a new canvas inside this one (in its project) and puts it on the canvas as a note.
- **The note** shows the same frosted glass as a shape that holds a canvas, with its name and progress ring. Click the glass, or focus it and press Enter, to go in; the way back is the same.
- **⋯** (editors): **Rename** (or F2) names the note, **Use a canvas…** shows another canvas of this project, and **Take out** leaves a plain note naming the canvas; the canvas stays in its project.
- **Access:** someone who can't open the canvas sees a lock and nothing of it.
- **Copies** (duplicates, templates, zip imports) leave the canvas behind: the note becomes a plain note with its name.

## Plans: states, owners and dates

Any note or diagram shape can be a tracked item. It has a state, and may have one owner, a start date and a due date. It may also have a priority, an estimate, labels, a parent and blockers (see [Priority, estimates and links](#priority-estimates-and-links)), files in the project's Git repository (see [Repo files](#repo-files)), and belong to a milestone (see [Milestones](#milestones)).

| State | Means |
|---|---|
| **Proposal** | Not planned yet. People can vote on it |
| **Planned** | Agreed to do |
| **In progress** | Someone is on it |
| **Done** | Finished |
| **Late** | Not set by anyone: a planned or in-progress item whose due date has passed |

A note with no state, owner, date, priority, estimate, label, milestone, parent or blocker isn't tracked.

**Start date.** When work began. Moving an item to **In progress** without one sets it to today; change or clear it in the same menu.

**Setting them**

- **A note:** select it and press **S**, or click the state chip in its header. The **◉** button on the selection bar sets many notes at once.
- **A flowchart shape:** click it; the popover has the state, owner and dates. Shapes and subgraphs can be tracked.
- **The highlighter:** the popover of a shape or an arrow also has **Highlight**, in yellow, green, pink or blue, to draw the eye while you review. On an arrow it's a band along the arrow's path, under its line. It's stored as `mark <colour>` on the shape's line or the arrow's own, so it stays put and everyone sees it. It isn't a state: nothing highlighted is tracked for it, and What changed doesn't count it. **Marked** in Tasks lists it all the same.
- **Assignee:** only in a project shared with a team (hosted); a personal project has no assignees, columns, filters or avatars. One person per task: you, or a member.  **Assign to me** is one click; choosing someone else replaces them. The new assignee is told. A note from before that named several people ("Ann, Bea") keeps the first when Lanka opens its canvas; a line at the end of the note lists the rest, and its History shows the change by Lanka.

**On the canvas.** A note shows a chip and the assignee's avatar in its header. A shape gets a badge and the assignee's initials. Late items turn red. **Due dates stay tucked away:** headers, cards and rows show one only when it is three days off or less, or past, and the item isn't done; the state menu and the task's dialog always show it. Tracked notes and shapes are always tinted by their state.

**Issues and branches.** With the project linked to Git, **Issue or branch…** opens an issue or starts a branch for the item. Find it among a note's tools, in its state menu, under a shape's state in its popover, and beside Tasks rows.

- **Issue:** its title is the item's name, its body a short excerpt and a link back to the note; edit both first. Lanka then adds `Issue: <link>` to the note, or the link to the shape's `%% lanka` line. The item shows the issue's state, and **Issue closed, not done** when it closes while the item is planned or in progress.
- **Branch:** named for the item and ending in its note's mark (`end-trip-lk-1a2b3c4d`), so pull requests from it tie back. Copy the `git` line to switch to it.
- Lanka writes them itself when the project has a write token, for people who edit the canvas. Otherwise copy the text, or open the host's own form, filled in. See [Issues and branches from items](GUIDE.md#issues-and-branches-from-items).

**In the text.** A note keeps `state`, `start`, `due`, `owner`, `priority`, `estimate`, `labels`, `milestones`, `parent`, `blockedBy` and `files` in `canvas.json`. A shape gets one comment line in its Mermaid fence, which Mermaid ignores:

```
%% lanka End: in-progress, start 2026-11-02, due 2026-11-20, owner maya@example.com, priority high, blocked by #Dock
```

The parts come in any order: a state (`not-planned`, `planned`, `in-progress`, `done`), `start <date>`, `due <date>`, `owner <person>`, `priority <level>`, `estimate <number>`, `label <word>` (one per label), `milestone <name>` (one per milestone), `parent <ref>`, `blocked by <ref>` (one per blocker), `file <path>` (one per repo file), `mark <colour>` (the highlighter), `canvas <id>` (the canvas inside the shape), and links. Lanka adds these lines at the end of the diagram and keeps them right when you rename or delete shapes.

A typed or highlighted arrow gets a line of its own. Arrows have no ids in Mermaid's text and their order shifts, so the line says which arrow it means:

```
%% lanka arrow Dock -> End |locked|: type event, mark pink
%% lanka arrow Dock -> End #2: mark blue
```

- `type <type>` is `call`, `event`, `data`, `depends`, `error`, `blocks`, `handoff`, `trigger` or `physical`.

- `Dock` and `End` are the shapes' ids, which stay when you give a shape a new name.
- `|locked|` is the arrow's label, when it has one. That keeps two arrows between the same shapes apart.
- `#2` counts arrows with the same ends and the same label, and is left out for the first.

The type and the mark follow their arrow through anything you do in a popover: reversing or reconnecting it, a new label, other arrows coming and going, shapes moving between subgraphs. It goes when the arrow or a shape at either end goes, and never passes to another arrow. If you edit the text by hand, Lanka looks for that exact arrow, then for the one arrow left between the two shapes, whose label was probably changed. So one case can't be told apart: delete a labelled arrow by hand and the mark moves to the only other arrow between those shapes. A line that finds no arrow marks nothing, shows as a warning to agents, and goes with the next popover edit. A type is content: What changed counts it, and a copy of a canvas keeps it. A copy leaves the mark behind. Text-only diagrams can't show either.

### Priority, estimates and links

These sit under **Priority, estimate and more** in the state menu (**S**, or the state chip) and in a shape's popover. The selection bar's **◉** sets them on many notes at once.

| Field | Means |
|---|---|
| **Priority** | Very high, High, Medium, Low or Very low |
| **Estimate** | Hours or days, as you like: `4h`, `2d`. A number alone counts the project's unit: days (the default) or hours, in the project's settings. A day is 8 hours, and part of a day reads in hours |
| **Labels** | Free words, up to 10. **Add labels** (or **Edit labels**) opens a picker on its search: every label the project uses, by name, ticked when the item has it. Type to filter, ↑ ↓ to move, **Enter** ticks or unticks; picking never moves a row. A search no label matches offers **Create label …**. Esc closes it |
| **Part of** | Its parent: the bigger item it belongs to, like an epic. The parent shows "3 of 5" children done |
| **Blocked by** | Items that must be done first. While one of them isn't done, the item shows **Blocked by** the first of them (and how many more), with all of them when you point at it |

**Picking an item.** Part of and Blocked by offer this canvas's items first, then the project's. Type to narrow them.

**On the canvas.** A note's header shows its priority, **Blocked by …** and "3 of 5", and, with a linked repo, what's out of step with the code in words (**Merged, not done**, **Code may differ**). A shape gets a priority mark at its top right and a red mark at its top left while blocked.

**How links are written.** A link names a note by its id, a shape by its note's id and its own (`<noteId>#<shape>`), and a shape in the same note as `#<shape>`. Note ids stay when a note moves to another canvas. Renaming a shape rewrites the links to it, on other canvases too (a note someone is editing just then keeps the old link). A link to an item you can't open shows only as a ref.

### Repo files

When the project links a Git repository, an item can say which code it is about. **Files** sits under **Priority, estimate and more**, in the state menu and in a shape's popover. Without a linked repository it isn't there.

- **Adding.** Type part of a path: Lanka suggests paths from the repository's newest commit on its main branch. Pick one, or type a whole path and press **Enter**. A folder ends in `/` (`src/cart/`) and covers everything in it. **Tab** fills in the suggestion, so you can open a folder up as you go. Up to 20 per item.
- **Each file** shows how long ago it last changed, and opens on the host. A file the main branch doesn't have shows grey.
- **No suggestions?** The project's token may not read files (on GitHub it needs **Contents: read**). You can still type paths. A very big repository gets some paths suggested, not all.
- **In the header.** A note shows how many files it links. The count turns amber with a warning sign when a file changed after the item was done.
- **Changed after done.** When a done item's file (or a file in its folder) gets a newer commit on the main branch, Lanka says **File changed after done** with the file: in Tasks, in What changed and to watching agents. Set the item back in progress, or done again once the spec still fits.
- **From a file to its spec.** In **Tasks**, filter by the file or a folder: see [Tasks and My tasks](#tasks-and-my-tasks). Agents ask Lanka for the items about a file before they change it (`list_items` with `file`).
- **In the text.** A note keeps `files` in `canvas.json`, paths from the repository's root. A shape's line gets `file <path>`, one per file: `%% lanka End: done, file billing/trip.go, file design/Bike returns.md`. A path with a comma goes in backticks.
- Copies of a canvas keep the files: they describe the design, not who did it or when.

### Milestones

A project can have **milestones**: dated goals such as **First 10 stations**, **Pilot rides** or **Citywide launch**. Each has a target date, an optional start, and an optional Git tag; when the project's linked repository publishes a release with that tag, the milestone closes as **shipped**.

A milestone is **upcoming** before its start, **current** from its start (or at once, with no start), and **closed** once someone closes it or its tag ships.

**Making them.** On the project's **Overview** page, choose **Milestones…** to make, edit, order, close, reopen or delete milestones. The button sits beside **Tasks** until you have an open milestone, then moves beside **Milestones**. A viewer on a hosted project only reads them. Names are unique in the project, in any case. A renamed milestone keeps its old names, so items that use them still count; Lanka writes the new name into them.

**Putting items in.** In the state menu, under **Priority, estimate, labels, milestones, parent, blockers**, pick a **Milestone**. An item is in one milestone at a time. A shape's popover has the same field; the selection bar's **◉** sets many at once.

**Children follow their parent.** An item with no milestone takes its parent's (up the chain, in the same project). So an epic in a milestone brings its parts along. The picker says "From its parent: Prototype A". Choose another to override it.

**Progress.** Each milestone counts the items in it that you can open:

- items done of all items, and the estimate done of the whole estimate;
- what is late, blocked and in progress, and the days left;
- proposals don't count;
- a parent's estimate counts only when its children in the milestone carry none, so work isn't counted twice; children without an estimate under it count as covered.

**Closing.** **Close…** offers to move the unfinished items to the next open milestone (or another one, or nowhere). Only items that name the milestone move; their children come along through the parent. Items on canvases you can only view, and notes someone is editing just then, stay. Their owners are told. A closed milestone keeps its items and history; **Reopen** brings it back (a shipped one then waits for a new tag).

**Who hears.** Owners of a milestone's unfinished items hear when its dates move, when it closes and their items move, and when it ships.

**In the text.** A note keeps its milestone's name as `milestones` in `canvas.json`; a shape as a `milestone <name>` part of its `%% lanka` line:

```
%% lanka Motor: in-progress, estimate 3, milestone Prototype A
```

A name the project doesn't have shows as an unknown chip; remove it in the state menu.

### Importing from another tracker

Bring a backlog in as tracked notes. Open **Import issues** on the project's **Overview** page, **Import issues here…** in a canvas's menu (▾ beside the title), or **Import → Issues from a tracker** from New canvas.

| From | How |
|---|---|
| **Jira** | A CSV export (Filters → Export → CSV, all fields) |
| **Linear** | A CSV export (Settings → Export → CSV) |
| **Any other CSV** | A spreadsheet with a column for the title; pick the columns under **Columns** |
| **GitHub issues** | The project's linked repository: open ones or all, with a label or in a milestone. Lanka reads them with the project's own link |

Lanka tells Jira and Linear apart by their columns; **Read as** changes it. Comma, semicolon and tab separated files work, quoted fields over several lines too. A file is at most 10 MB and 2000 items. Lanka sends nothing anywhere else.

**The preview.** Nothing is written until **Import**. Every choice previews again.

- **Into**: a new canvas (its name) or one you can edit in the project.
- **Columns** (CSV): which column means what. Repeated columns (Jira's several Labels columns) are read together.
- **Statuses**: each status as the tracker writes it, mapped to Proposal, Planned, In progress or Done, or **Don't import**. Cancelled and won't-do statuses start as Don't import.
- **Priorities**: each mapped to Lanka's five, or none.
- **Owners**: an assignee matches someone who can open the canvas, by email, then name. The rest stay without an owner; pick someone, or leave them. Lanka never makes up a person.
- **Milestones**: fix versions (Jira), project milestones (Linear), milestones (GitHub). One the project has is used. One it lacks is left out unless you tick **Make it**. Sprints and cycles aren't read.
- **Links back**: an issue's address with `{key}`, for exports without links.
- **Items**: each one New, Update (with what changes), Same, Deleted here, or Left out.

**What a note gets.** The title; the description as Markdown (Jira's markup and HTML turned into Markdown); the state, owner, priority, estimate (not story points), labels (a bug's type too), start and due dates, milestones; the epic or parent as **Part of**; "blocks" and "is blocked by" links as **Blocked by**. The note ends with a link to the issue: `Jira: [ATL-2](…)`, or `Issue: <link>` for GitHub, so Git chips and drift work. Epics are frames holding their items.

**Again later.** Import the same tracker again (a newer export, or GitHub again) and Lanka updates the notes it made, matched by the issue's key, wherever they are now:

- a field that changed in the tracker comes in;
- a field changed in Lanka too stays as it is here (the preview says "kept");
- new issues come in as new notes; notes you deleted here stay deleted;
- a note someone is editing just then is left as it is; the next import brings it in.

Owners hear once per import, not once per item. Each note's history says "Imported from a tracker".

Agents do the same with `preview_tracker_import` and `import_tracker` (v1: `POST /projects/{id}/tracker-import`). Claude Code asks you before it imports.

---

## Votes

People vote on proposals: items in state **Proposal**.

- Click 👍 in the note's header, the shape's popover, the panel's Tasks or the project's Overview page. Click again to take it back.
- One vote per person. Names are shown.
- Once the item is planned, voting stops and the count stays.
- Popular proposals show up in the morning check (see [What changed](#what-changed)).

---

## Tasks and My tasks

**Tasks**, in the panel (⌘.) with nothing selected, lists what the open canvas tracks.

**Tracing a task.** Click a tracked flowchart shape and choose **Trace task**, or open a task from **Tasks** or **My tasks** and choose **Trace** on the Showing chip. The canvas draws temporary lines to related notes and dims the rest. The card shows the task’s state and any linked issues, pull requests, checks and differences between the task and the code. Its comment button opens the discussion on the whole note.

Follow a parent, subtask or blocker by clicking its row. Amber outlines and lines identify active blockers. Trace follows links across canvases. Use the back arrow to retrace your steps. **Esc**, a click on empty space or the close button returns to the position and zoom where you started tracing on the current canvas. Tracing leaves the notes and diagram text unchanged.

**Indirect impact** lists tasks two or more dependency links downstream, including completed tasks that might need another look. Each appears once with its shortest distance and the previous task on that path. For example, if the lock sensor position depends on the docking rail design and the return test depends on the sensor position, tracing the rail design shows the return test two steps away. The list uses explicit **Blocked by** links in the project you can see. It does not infer dependencies from diagram arrows, drawings or Git.

**Trace impact** shows the chain on the map. The source has an amber outline, affected notes and diagram shapes have blue outlines, and unrelated notes fade. Solid arrows lead to direct dependents and dashed arrows continue to later steps. A note with several affected shapes shows its nearest step. Select a row to zoom to a note or follow it to another canvas. **Fit affected notes** brings the whole local chain back into view. **Back to source** returns from another canvas. **Esc** restores the previous view on the current canvas.

- Grouped by state: Late, In progress, Planned, Proposal, Done, No state. In each group: higher priority first (proposals: most votes first), and blocked items after the rest.
- Tabs: **Mine**, **Unassigned** (planned or in progress with no owner), **Late**, **Blocked**, **Marked**, **Proposals** and **All**, each with a count. **Blocked** shows when something is blocked. **Marked** shows when something is highlighted.
- **Marked** lists what someone highlighted: shapes, and notes with highlighted words. A few highlighted words are enough to list the note. Something with only a highlight shows here and nowhere else, under **No state**: a highlight doesn't track it. The project's Overview page has the same tab.
- Rows show the priority, the parent, **Blocked**, "3 of 5" children done, milestones, labels and the estimate, and a highlight as a swatch with its colour's name.
- Filter by name, owner or label, and by milestone (or items with none).
- **By repo file.** In a project with a linked repository, filter by a file or a folder: type part of a path and pick one, or type a whole path and press **Enter**. A file finds the items that name it or a folder holding it. A folder finds the items that name it, a file in it, or a folder holding it. **×** on the path clears it, and an empty list says why it's empty.
- Click a row to go to the item. It stays bright while the rest of the canvas fades. **Esc**, a click on the canvas or × on the **Showing** chip at the top ends it. The item is selected, so the panel shows its **Details**; ← in the panel's header (or Esc on the canvas) goes back to the list.
- The tab gets a dot while an item of yours is late. **Project overview** at its top opens the project's Overview page.
- Each project's **Overview** shows its most recently changed canvases first, including drafts with no tasks. Lines in each preview connect notes with a dependency on that canvas. Amber marks a note with blocked work and green marks a completed note. Select a preview to open that canvas, use the arrows to see more, or click **Canvases** to fold the previews away. **New canvas** starts one in this project. The summary shows how much planned work is done. Point at a segment of the progress bar for its state and count, or open **Details** for the counts by state, late, blocked, and done this week. Three views: a sortable **Table**; a **Kanban** board with a column per state, where dragging a card to another column changes its state (cards show priority, assignee, estimate, due date, labels, milestone, votes and the pull request; **Compact** gives smaller cards, and the browser remembers which); and a **Timeline** of dated items on one date axis, today marked: a bar from start to due, a bar that fades out for an item started with no due date, and a diamond for a due date alone. The table shows **Priority**, **Plan** (blocked, children, parent, labels), **Estimate**, **Start** and **Due** when they have values to show. In a narrow window it shows the canvas under each item, its state and any votes. Open an item for its details. A **Blocked** tab and a label filter narrow every view. On the Kanban, blocked cards sink to the bottom of their column and the rest go by priority. The browser remembers your view.
- **A task's dialog:** click an item in any view (a table row's name, a card, a timeline bar) and it opens in a dialog over the page instead of on its canvas: the note on the left, and on the right its state, which you can change there, every fact (owner, dates, priority, estimate, labels, milestones, parent, blockers, its items, repo files, votes, pull requests), the whole note with all its pages, and its open comment threads. **Open on the canvas** highlights the note or shape. **Trace task** opens its connections directly for tracked items. **Esc** or **×** closes the dialog. On a narrow screen the state and facts come first.
- **Milestones on the page.** Open milestones show as cards above the views, with their dates, days left and items done; click one to show only its items. The **Milestone** filter does the same, for closed ones and items with none too, and the address keeps it (`?milestone=`), so you can share the link. With one picked, its progress replaces the page's summary: items done, the estimate done, what's late, blocked and in progress. The table has a **Milestone** column; the board's cards show their milestones. The **Timeline** draws milestones above the items: a band from start to target, or a flag at the target, with a dashed line down the items.
- **A file on the page.** The page has the same repo file filter, and the address keeps it (`?file=`), so you can share the link. The summary, the tabs and all three views follow it.

**Follow a task from the diagram to the board.** Select **Overview → Kanban** in a project. In the team’s **City bike share** project, look for **End trip**. Its card in the **In progress** column shows Maya’s initials and pull request **#42**. Open the card and choose **Open on the canvas** to go back to the step in **Bike returns**.

![City bike share overview with three milestones and a Kanban board. End trip is in progress under First 10 stations.](images/overview.png)

**My tasks** (in the sidebar; a page of its own) lists everything you own, on every canvas you can open.

- **Needs you** comes first: unread mentions, replies and items given to you, newest first; a row starts with what was said, then who and where. Opening one takes you there and marks it read; a mention or reply opens its thread with the reply box ready.
- Then groups: **Late**, **Today**, **Next 7 days**, **Later** and **No date**. **Proposals** and **Done in the last 7 days** are folded below. In each group, what you can start comes first; blocked items come last. Then by due date and priority.
- Tick an item to mark it done. **Undo** puts it back for up to ten seconds, provided its state hasn't changed again.
- Click an item to open its canvas with the item in view.
- Its icon counts what is late plus what needs you.
- It updates a moment after anyone changes a state, owner or date.
- Items on canvases you can only view can't be ticked.

**Items and the code.** An item that links to a pull request, or that a pull request links to, shows the request's state and CI. See [Items and the code](GUIDE.md#git-board).

---

## What changed

When you come back to a canvas, Lanka shows what others changed since you last looked. On a shared canvas, edits also appear while you work. Open **Changes** to see who changed what. A teammate’s agent appears with the name of the person it worked for. Choose **Show diff** for a note or **Highlight on canvas** to locate the changes.

### Follow a conversation

Select the model beneath your draft to browse providers, search models or change the reasoning effort. The star keeps a model in Favorites on this device. The paperclip lets you attach pictures or point to part of the current canvas.

Paste a screenshot into your chat draft and click its thumbnail to open **Mark up picture**. Draw with the pen or highlighter, add arrows and shapes, or choose **Text**, click the picture and type a label. Select the eraser and click a mark to remove it. **Undo** and **Redo** work with ⌘Z and ⇧⌘Z on Mac, or Ctrl+Z and Ctrl+Shift+Z on Windows.

Choose **Done** to update just that attachment. You can reopen it to edit the marks until you send. **Cancel** leaves the draft unchanged. Your agent receives the marked image in the same position in the message.

While the assistant works, the status line shows elapsed time and any reported tool activity. Expand the step count for details. Once the answer arrives, choose **Worked for…** to review the reported steps.

Each question gets a mark at the left of the conversation once you have two questions. Hover or focus a mark to preview that exchange. Click it or press Enter to jump there. Use the up and down arrows to browse the marks.

When a tool needs approval, its request stays above your draft. Read the details and choose **Approve once** or **Decline**. You have four minutes to decide. You can continue drafting while you review. An approval leaves your canvas access setting unchanged.

### Review suggestions in chat

A rider docks a bike at 10:15. Their phone reconnects at 10:20. Should they pay for those extra five minutes?

To see how the team arrived at the rule shown above, start with an earlier version of the **End trip** note. Write “Stop billing when the rider taps End trip.” Open **AI chat** with Codex CLI or Claude Code. Leave **Propose** on and ask for two changes.

> Update the End trip note so billing stops when the dock locks. Send the receipt when the phone reconnects. Add a separate test note for a rider who docks at 10:15 and reconnects at 10:20.

The team still sees the original rule while you review the suggestions.

1. Choose **Review** in the reply. The **Only you** preview shows the proposed notes with headings, emphasis, links and lists rendered. A translucent note with a dashed border is new. Use the arrows to bring each suggestion to the front, even when two notes overlap.
2. Select **Changes** to compare the original and proposed notes in their formatted form. Expand **Compare Markdown** for a line-by-line diff. Fold a note to skip its details. Your selection and edits carry across views. Switch to **Team view** to check the shared notes. Return to **Preview** and choose the pencil to edit a suggestion’s text.
3. Tick the notes you want, then choose **Apply**. The team sees just that selection. Unchecked suggestions stay in chat. Closing the preview keeps the original suggestions. **Discard** removes all remaining suggestions for that canvas in this reply.
4. If a selected note changed or is locked, Lanka stops the whole selection. Leave that note out or request an updated suggestion.

![The private preview shows a revised End trip note and an Offline return test. The receipt should show 10:15.](images/assistant.png)

For a new canvas, choose **Review new canvas** and check the project name and selected notes. **Publish canvas** creates it with those notes and opens it. Until then, it stays in your chat. Once published, the initial notes appear in **Review changes**.

The shield beneath the message sets **provider permissions** for local runs that Lanka starts. This choice is separate from the model and canvas access. For example, Codex can have workspace access while every canvas change still needs your review.

- **Codex** offers Read only, Ask first, Workspace, Workspace · deny prompts and Full access.
- **Claude Code** offers Ask first, Plan, Accept edits, Deny prompts, Auto and Bypass permissions.
- Full access and Bypass permissions require confirmation and apply to one message. Other choices last for this chat until you change them or reload Lanka. Background runs still restrict shell tools. Full access can allow changes to files outside the workspace. An approval that requires an interactive terminal may fail in a background run. A session you started separately keeps its own permissions.

Open the canvas access menu beneath your message. **Read only** lets the agent read and answer without proposing or publishing changes. It stays selected in this chat until you change it or reload Lanka.

**Shift+Tab** in the message box switches between **Propose** and **Direct write**. Direct write lets the next message change the live canvas and resets on send. It leaves earlier suggestions alone. Use it for actions outside preview, such as imports or deletions, if your provider and permissions allow them.

### Review published edits

When an agent changes a note through this engine, choose **Review changes** in the header. Step through sessions with the arrows or pick an edit in the list. Compare changed lines, task details and diagrams. **Show on canvas** takes you to the note. **Mark all reviewed** clears the header count on this device. You can reopen the list from **Changes → Review agent changes**.

After applying the billing change, open **Review changes** and check that **End trip** now refers to the dock lock. If the agent also changed the return diagram, compare **Before** and **After** and expand **Changed lines** to read the source.

**Working at the same time.** On a hosted canvas, a teammate sees the new billing rule once you apply it or the agent makes a direct edit. They can open **Changes** and choose **Show diff** to compare the note with the version they last saw. The agent’s session list stays on the computer that ran the edit. In an MCP Apps client, refresh the canvas preview or ask for changes since a specific time. A refreshed preview compares the current notes with the previous preview.

**Review history.** The local list shows the latest 100 edits on this canvas. Lanka keeps these snapshots on this computer for 30 days. **Undo change** affects the live canvas for everyone. It requires edit access and stops if the note is locked or has changed again. The team’s **Changes** list and each note’s history remain available independently.

**On the canvas**

- Changed notes get an outline and a tag: what changed, who, when, and any flags.
- Shapes added to a diagram get a small **New** mark.
- Deleted notes show as dashed ghosts where they were, with **Restore**.
- Lanka nets the changes per note, so an edit that was undone doesn't show.

| Flag | When |
|---|---|
| **Architecture** | A diagram's shapes or arrows changed |
| **Scope** | Items or notes came or went, moved into or out of the plan, or changed milestone |
| **Dates** | A start or due date, or a date in the text changed |

**One count.** Everywhere Lanka counts changes (the page's header, the sidebar) it counts the same thing: changed notes and shapes, plus new comments.

**Changes.** The page's header says how many changes since when; click it for the panel's **Changes** (with nothing selected). Its tab counts them too, with a red dot when new ones came after you last looked there.

- **All**, **Flagged** or **Mine**.
- Since you last looked, today, the last 7 days, or a day.
- **Show diff** compares a note with the version you last saw.
- History lists state, owner, date, priority, estimate, label, milestone, parent and blocker changes between versions. A long note's diff folds the unchanged lines; **⋯ unchanged lines** shows them.

**When it counts as seen**

- Leaving a canvas after 10 seconds in view counts what you were shown. **Mark seen** counts it at once.
- Your first visit to a canvas shows nothing and starts the count.
- Your own edits, and your agents', never count.
- Edits made without opening the note (a diagram popover, a state chip) get a version in History too, under the name of whoever made them.

**Beyond the canvas**

- You hear at once when someone changes the state, due date, priority or owner of an item you own, adds a blocker to it, makes a flagged change to a note you own, or makes one on a canvas you created. While such a notice is unread, later ones about the same canvas join it: "5 notes changed on Plan, the latest by Bea". A due date set with the owner, by the same person, joins the "made you owner" notice.
- **Counts in the sidebar.** A canvas row shows how many notes and items others changed, plus new comments, since you last looked, with a red dot when more came after you last had it open; **New** marks one you never opened. A folded project shows a dot while one of its canvases has changes, and **Tasks** counts your items that others added, gave you or changed since you last opened Tasks. Opening a canvas, or Tasks, clears its count.
- Once a day, at the digest hour, a digest per project sums up what changed and opens the canvas with the most. Its morning check adds late, stale and unassigned items, and popular proposals. It's on unless you turn off **Daily digest of what changed** at the bottom of the bell's Notifications.
