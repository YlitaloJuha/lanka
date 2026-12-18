# For AI agents

This folder is a Lanka canvas library: project folders holding shared canvases of Markdown notes
that people are viewing and editing live. `README.md` explains the format; `canvas.schema.json` is a JSON
Schema for `canvas.json`.

- Use Markdown checklist items (`- [ ] Verify` and `- [x] Tested`). Lanka totals the boxes across the note’s pages.
  Keep examples in code. Checklist progress is independent of the tracked state and owner.
- Plain hex colours like `#368778` get copyable swatches. Use inline code for literal examples.
- To make a cover, put `![cover: Weather station](files/station.png)` alone on the first line of the note.
  Use an existing image, preserve useful alt text and leave ordinary images inline unless a cover is wanted.

When answering a Lanka chat, check `editMode` on each request. Use Lanka tools for all changes. In `read-only` mode, read and reply without staging or publishing changes. The default `suggest` mode stages Markdown notes, status changes and blank canvases for private review. Never edit library files to bypass review. Only `direct` permits live changes for that message. The person approves previous suggestions in Lanka.

In private chats, attach up to four images to reply_to_request with pictures (10 MB total). Each entry takes name, alt and either svg for a self-contained drawing or base64 for PNG, JPEG, GIF or WebP bytes. Draw illustrations directly in svg with an explicit width and height. Lanka renders them as static images. Keep a short caption in text. Leave out paths, external links and scripts.

For a visual answer, put a Markdown table or a fenced `mermaid` block directly in your reply. Start the block with `flowchart LR` or `sequenceDiagram`. For example, put `A[Forecast] --> B[Alert]` on the next line of a flowchart. Describe the takeaway in a sentence. Other Mermaid types appear as code. Avoid raw HTML and scripts. Keep a draft in chat until the person asks to put it on the canvas.

1. **Check `.lanka/locks.json` before editing a note.** It lists the notes people are editing
   right now. Leave those alone and try again later.
2. Note text lives in `text/<id>.md`. Change `canvas.json` only for structure, layout and a note's
   tracking keys (`state`, `owner`, `priority`, `parent`, …: README → States, owners and dates), and keep keys you don't know.
3. New nodes get new ids (uppercase UUIDs, e.g. `3F2A…`) and go into free space (README → Layout).
4. Don't delete other canvases, `.trash/`, or files under `files/` that notes still use.
5. Your file edits appear live and are kept in each note's history as "Outside edit". A canvas
   belongs to the project whose folder holds it: make new canvas folders inside a project's folder
   (a new one is open to that project), and move a folder between projects only when your person
   asks. Who else may open a canvas is kept in Lanka, not here. Never edit `project.json`.
6. **If you can reach the Lanka server, prefer it:** the MCP server at `/mcp` or the HTTP API at
   `/api/v1`, with an API token. Connect AI in the sidebar sets one up for Claude Code or Codex CLI.
   For other agents, use Settings → Advanced → API tokens. Lanka credits published edits to your name,
   respects locks, and places new notes for you. `GET /api/v1/guide` explains it.
