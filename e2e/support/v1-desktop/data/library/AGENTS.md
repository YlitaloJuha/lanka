# For AI agents

This folder is a Lanka canvas library: shared canvases of Markdown notes that people are
viewing and editing live. `README.md` explains the format; `canvas.schema.json` is a JSON
Schema for `canvas.json`.

1. **Check `.lanka/locks.json` before editing a note.** It lists the notes people are editing
   right now. Leave those alone and try again later.
2. Note text lives in `text/<id>.md`. Change `canvas.json` only for structure, layout and a note's
   tracking keys (`state`, `owner`, `priority`, `parent`, …: README → States, owners and dates), and keep keys you don't know.
3. New nodes get new ids (uppercase UUIDs, e.g. `3F2A…`) and go into free space (README → Layout).
4. Don't delete other canvases, `.trash/`, or files under `files/` that notes still use.
5. Your file edits appear live and are kept in each note's history as "Outside edit". Who may open
   a canvas is kept in Lanka, not here: a canvas folder you create is open to the default project.
6. **If you can reach the Lanka server, prefer it:** the MCP server at `/mcp` or the HTTP API at
   `/api/v1`, with an API token (account menu → Connect Claude Code… sets one up for Claude Code; API
   tokens… for other agents). It shows your edits live under
   your name, respects locks, and places new notes for you. `GET /api/v1/guide` explains it.
