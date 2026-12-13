# A v1 desktop data folder

The desktop app's folder as Lanka v1 left it (schema 46), for the move to this version (`e2e/desktop-rs/v1-data.spec.ts`). Everything in it is made up.

- `lanka.sqlite.gz`: the database, gzipped (`copyV1Desktop` in `../v1-desktop.ts` unpacks it as `data/lanka.sqlite`).
- `data/`: the library (canvases at the top: Roadmap, API spec, Sketches; Old ideas in `.trash/`), a comment's picture, `desktop-solo.json` (the solo sign-in).
- `desktop.json`, `releases/`, `caddy/`: what the desktop host, the launcher and Caddy kept beside `data/`.

It was made with the v1 code at commit 16d52c4e (the last before the cuts of 2026-11-26), through its own routes and stores: one person (Ann, ann@example.com), a project Garden beside the starter project, a live edit saved as a Yjs state, comments with a picture and a reply, a resolved thread, milestones Alpha and Beta, a vote, a contract agreement, an agent chat, a notification, a look, seen marks and a trashed canvas. After it, names were set to Ann and the notification's kind to `reply`.
