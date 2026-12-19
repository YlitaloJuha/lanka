# Lanka brand

**Plan, spec and track engineering projects on one live canvas.**

## Words

| Use | Copy |
|---|---|
| Tagline | Plan, spec and track engineering projects on one live canvas. |
| One line | Lanka is a free, open-source Jira alternative you can self-host. Write specs together in Markdown, track the same notes on a Kanban board and link them to pull requests. |
| Banner line | Specs, milestones and tasks on canvases your team edits together, beside your Git and your AI. On your machines. |
| Pills | Live co-editing · Diagrams · Milestones & Kanban · Any Git host · AI assistant |

The tagline stands as it is in the README, About Lanka, the empty page, the page description (`apps/web/index.html`), the web manifest, `package.json`, the Claude Code plugin and its marketplace, the banners (`scripts/brand-assets.ts`) and the landing page (`site/index.html`): change it everywhere at once. Lanka is a small app: one per person, a small host per team, plain files, the AI subscriptions people already have. Say that plainly; don't promise what was cut (see the changelog).

## Logo

| File | Use |
|---|---|
| `mark.svg`, `mark-512.png` | The mark: "KA" on the brand tile, two capitals like the JetBrains product icons. App icon, avatars, favicons. |
| `lockup.svg` / `lockup-white.svg` | Mark and wordmark side by side, for light / dark backgrounds. |
| `wordmark.svg` / `wordmark-white.svg` | The "lanka" wordmark alone. |
| `banner.svg` / `banner-dark.svg` | Promotional banners, light and dark: the lockup, the tagline, the banner line and pills, and a small canvas (a spec note in progress, a milestone's progress, a flow whose shapes carry states). |
| `social-preview.png` | Social preview (1280 × 640). The landing page uses this image. To use it for the repository too, upload it under **Settings → General → Social preview**. |

The mark and wordmark are Inter ExtraBold letters turned into outlines (filled paths, made once with fontTools and HarfBuzz from the bundled Inter, so its kerning applies; "lanka" is tracked −0.04 em). They need no font, so they look the same everywhere. Their geometry lives in `apps/web/src/ui/brand.ts`; the app's `Logo` and `Wordmark` components and `scripts/brand-assets.ts` (favicons, app icons, these files) all draw from it. Regenerate with `node scripts/brand-assets.ts`.

- Keep clear space around the mark of at least a quarter of its size.
- Don't recolour the letters, stretch the tile, or set "lanka" in another font in place of the wordmark.

The desktop startup screen loads `apps/desktop-rs/ui/lanka.svg` before the engine starts. Regenerate it with `node scripts/brand-assets.ts`. It uses the Mac title bar’s proportions and the same outlines in both themes.

## Colour

| Token | Light | Dark | Use |
|---|---|---|---|
| Lanka blue (`--accent`) | `#1f57e0` | `#4c8dff` | Links, icons, focus, selection |
| Fill (`--accent-fill`) | `#1f57e0` | `#2d68e6` | Behind white text: buttons, badges, the mark |
| Ink (`--fg`) | `#111723` | `#e7ecf3` | Text |
| Muted (`--muted`) | `#5c6677` | `#8f99a9` | Secondary text |
| Background (`--bg`) | `#f4f6f9` | `#0b0f16` | Page |
| Panel (`--panel`) | `#ffffff` | `#141a23` | Cards and notes |

Neutrals are cool slate, tinted toward the brand blue (a person may pick Neutral or Warm surfaces). One accent at a time: Lanka blue unless a person picks another in Personalize. Controls, badges and text use it solid; a gradient appears only in the frame's glow. Ink, muted text and the accent meet WCAG AA (4.5 : 1) on panels in both modes, and white on the fill does too; `--faint` is text-grade too (at least 4.5 : 1 on every surface). Accent text on the frame or on an accent tint is `--accent-strong`.

## Type

- **Inter** for the interface and notes: the interface font of the JetBrains IDEs.
- **JetBrains Mono** for code, values, variables, math and diffs.

Both are bundled with the app (OFL 1.1, Latin and Latin Extended), so Lanka works offline. The mark and wordmark are outlines, not text, so they don't depend on the font being loaded.

| Token | Size | Use |
|---|---|---|
| `--text-h1` | 18 px | Page titles |
| `--text-h2` | 16 px | Dialog and section titles |
| `--text-note` | 14 px | Note text |
| `--text` | 13 px | The interface |
| `--text-small` | 12 px | Secondary text, group headers (semibold, no capitals) |
| `--text-min` | 11 px | Badges and tab labels; nothing smaller |

Controls come in three heights: `--control-sm` 24 px, `--control` 28 px (the default) and `--control-lg` 32 px (dialog footers). Click targets are at least 24 px (`--target`).

## The frame

Lanka's frame is calm, like Linear: a sidebar on the frame, with separate surfaces for the page, the right panel and the Assistant. The frame is frosted glass with a glow of the accent. In the desktop app the window blurs what is behind it (vibrancy on a Mac, Mica on Windows 11) and the frame and canvas let it through at the person's window opacity. On Windows 10, in a plain browser or when the system asks for less transparency both stay solid. A person can make the glow four corners, each with its own colour and strength. Text on the frame stays readable against every corner.

| Token | Light | Dark | Use |
|---|---|---|---|
| `--frame-bg` | `#e4e8ee` | `#262d38` | The frame: the sidebar and what is around the islands, drawn as `--frame-tint` (at `--frame-opacity`) under `--frame-glow` and `--frame-glow-far`. Muted text on it is `--frame-muted`. |
| `--island` | `#ffffff` | `#141a23` | The page and the right panel |
| `--elevated` | `#ffffff` | `#1a212c` | Floating bars, menus, popovers, dialogs: solid, with `--line` and a shadow |
| `--line` / `--line-strong` | `#e1e5ec` / `#ccd2dc` | `#222a36` / `#313b4a` | Borders |
| `--row-selected` | accent at 14 % | accent at 14 % | The selected row in lists and tables |

- **Sizes:** the page's and the panel's headers are 44 px (`--header-h`). Islands have 10 px corners (`--island-radius`) and sit 4 px apart (`--island-gap`).
- **Corners:** menus, popovers and dialogs 12 px (`--radius-lg`); floating bars and tooltips 8 px (`--radius`); controls 6 px (`--radius-sm`).
- **The frame and canvas share window opacity.** Notes, headers, panels, floating bars, menus, popovers and dialogs stay solid `--elevated` with `--line` and a shadow; nothing uses `backdrop-filter`. Dialogs dim the page with `--scrim`.
- **Content hues:** `--syntax` (code keywords, math chips), `--info`, `--success`, `--warning`, `--danger`. Pills pair a hue with a shape, so state never rests on colour alone.

Every colour is a token with a light and a dark value (`light-dark()`), so dark mode needs no extra rules.

## Screenshots

The README and landing page follow a city e-bike sharing project from station planning to pilot rides. Keep the **End trip** task linked to pull request **#42** across the diagram, board and Git views. Billing stops when the dock locks.

- `feature-architecture.jpg` and `feature-architecture-dark.jpg` show the project plan, the bike return rule and assigned tasks.
- `canvas-light.png` and `canvas-dark.png` show the desktop frame with the riverside cover, dock light swatches, station table and pilot checklist. The cover artwork lives in `apps/web/public/riverfront.svg`. Regenerate both with `node scripts/feature-panels.ts canvas`.
- The manual builds on the Welcome to Lanka pilot. Run `node scripts/feature-panels.ts overview assistant` to capture the project board in light mode and the private review of the offline return test in dark mode.

To capture an app view, run `node scripts/capture-server.ts` alongside `pnpm dev`, then call `await lankaCapture('name')` in the browser console. The helper in `apps/web/src/dev/capture.ts` saves the picture in `docs/images`.

The six feature panels pair a short caption with a scene built from the app’s components. Run `node scripts/feature-panels.ts` to render the six panels and the example canvas in both themes, plus the two manual views. Pass a name (`architecture`, `live`, `diagrams`, `plan`, `git` or `ai`) to render one pair, `--theme` to select a theme or `--out <dir>` to preview changes elsewhere. Edit the captions in `apps/web/src/dev/scenes/Panel.tsx`, scenes in `scenes.tsx` and sample data in `demo.ts`. Check that each caption describes something visible in its scene.

## Voice

Plain, short sentences. Say what something does, not how impressive it is. "Notes", "canvas", "project", "ask" are the words people see; "the Assistant" for the panel, "Connect AI" for linking Claude Code and Codex CLI. In copy about Lanka, lead with what a person does with it, name the AI tools and Git hosts it works with, and never promise what Lanka doesn't do.
