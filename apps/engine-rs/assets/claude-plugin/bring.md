# Bring this repo's specs into Lanka

Your person wants this repo's docs, designs and plans on their team's Lanka canvases, where
the team edits them live. Lanka's tools do the writing; you read the repo here.

1. Find the project: `git remote get-url origin`, then `repo_projects` with it. Several: ask which. None (the repo
   isn't linked in Lanka): ask your person which project (`list_projects`), and suggest a project owner links the
   repo on the project's Git page later (drift, Done on merge and the Git board need it). Never repeat the remote: it
   can hold a password.
2. Look first: `list_canvases` for that project, and `search`. Update what is there; never make a second copy.
3. Read the repo: README, docs/, decision records, architecture notes, API specs, TODO or roadmap files. Skip generated files and other code.
4. Propose the plan in one message: the canvases (one per area, such as Overview, Architecture, APIs, Plan), what
   goes on each, and what stays out. Make them after a yes.
5. Documents as they are: `import_markdown` with each file's path and text, one call per canvas. Lanka makes a note
   per file (long files whole, with their `## ` sections) and a column per folder.
   Pictures the documents show come along (an SVG as text, others as base64); other files with `add_file`.
6. Notes you write: one idea per note, about 60 lines at most; longer as pages (`<!-- page -->`) or several notes. End
   each with where it came from ("From docs/arch.md"). For a column, `add_note` with `near` the note above and
   `side: "below"`.
7. Diagrams: Mermaid flowcharts drawn from what the docs and code show (`find_icons` for icons), and sequence diagrams for who calls whom; Lanka shows other Mermaid types as code. Mark planned or unbuilt parts
   with `%% lanka` lines. Never invent components.
8. Plans: issues as tracked notes with `preview_tracker_import` then `import_tracker` (the linked repo's GitHub
   issues, `source: "github"`, or a Jira, Linear or other tracker's CSV export your person gives you): each a note
   with its state, owner, priority, labels, parent and blockers, and a link back (`Issue: <link>` for GitHub). Open
   work from TODO files as notes with state planned. Set an owner only when the repo or tracker says who.
9. Group each area's notes (`group_notes`).
11. Report one line per canvas, with its link, and say what you left out.

Claude Code may ask your person before each `create_canvas`, `import_markdown` and `import_tracker`: one more reason to agree the plan first.
