# Third-party notices

Lanka is built with open-source software. Each part keeps its own licence, and Lanka uses open licences only: `pnpm licence-check` (`scripts/licences.ts`) fails on anything else.

The [MIT license](../LICENSE) covers Lanka’s own code. The tables below link to the notices distributed with each component. The web app’s list covers the front-end workspace packages, including the code used to build the embedded MCP App views.

| Part | Its notices | Where people find them |
|---|---|---|
| The web app (React, React Flow, CodeMirror, Yjs, the fonts and icon packs) | [`apps/web/public/third-party-notices.txt`](../apps/web/public/third-party-notices.txt) | **About Lanka → third-party notices** (`/third-party-notices.txt`) |
| The desktop app, with the engine it bundles (Tauri and the Rust crates) | [`apps/desktop-rs/third-party-notices.txt`](../apps/desktop-rs/third-party-notices.txt) | `third-party-notices.txt` in the app's resources |
| The engine on its own, from source | [`apps/engine-rs/third-party-notices.txt`](../apps/engine-rs/third-party-notices.txt) | The repository |
| The team host, with its admin page | [`apps/host-rs/third-party-notices.txt`](../apps/host-rs/third-party-notices.txt) | The repository |

## Verifying the notices

From the repository root, install the locked dependencies and run the checks with both pnpm and Cargo available. The generator skips the Rust lists when Cargo is missing.

```bash
pnpm install --frozen-lockfile
pnpm licence-check
node scripts/notices.ts
git diff -- '*third-party-notices.txt'
```

Check the generator output for all four files. For 1.0.0 it lists 195 packages for the web workspace, 151 crates for the host, 354 for the engine and 626 for the desktop app including its engine. The lists overlap. Review changes alongside the lockfiles and include updated notices in the same commit.

## Included licences

| Part | Licence | Note |
|---|---|---|
| Inter, JetBrains Mono (fonts) | SIL OFL 1.1 | Bundled unmodified (Latin and Latin Extended files only). The host's admin page bundles Inter. |
| Icon packs: Material Design Icons, Carbon, Logos | Apache-2.0, Apache-2.0, CC0-1.0 | Bundled unmodified; the desktop app keeps each pack's licence beside it (`icon-packs/`). |
| avif-parse (the engine); cssparser, selectors, dtoa-short, option-ext (through Tauri) | MPL-2.0 | Unmodified crates, compiled in; their source is on crates.io. |
| ICU4X (`icu_*`, `zerovec` and others, through `url`) | Unicode-3.0 | Permissive; the notice is kept. |
| webpki-root-certs (through rustls-platform-verifier: the engine's TLS, and Tauri's) | CDLA-Permissive-2.0 | Mozilla's CA roots as data; the notice is kept. |
| r-efi | MIT, Apache-2.0 or LGPL-2.1-or-later | Used under MIT or Apache-2.0. |

Everything else is MIT, MIT-0, ISC, Apache-2.0, BSD, 0BSD, Zlib, BSL-1.0, Unlicense or CC0-1.0, most of the Rust crates under MIT or Apache-2.0. Development tools Lanka doesn't ship are checked too, among them lightningcss (MPL-2.0, through Vite) and libvips (LGPL-3.0-or-later, through sharp, for `scripts/brand-assets.ts`). The desktop app is Tauri (MIT or Apache-2.0) and uses the system's web view.

The logos in the Logos icon pack are trademarks of their owners. Lanka uses them only to name their products; they imply no endorsement.
