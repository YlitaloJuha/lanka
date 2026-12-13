// Builds the MCP App views into single HTML files the engine embeds (apps/engine-rs/assets/mcp-views/<view>.html):
// each view's script bundled by esbuild and inlined with its CSS, nothing loaded from anywhere.
// `node apps/mcp-views/build.ts` writes them; `views.test.ts` fails when they are stale or over budget.

import { build, type Plugin } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const HERE = import.meta.dirname;
export const OUT = path.resolve(HERE, '../engine-rs/assets/mcp-views');
export const VIEWS = { changes: 'Review changes', milestones: 'Lanka milestones', items: 'Lanka items', canvas: 'Lanka canvas' } as const;
export type ViewName = keyof typeof VIEWS;
/** Bytes a view may weigh: Claude keeps large results from views, and the host loads the HTML every time. */
export const BUDGET = 300_000;

/** The web app's diagram rules (`lk-flow`, `lk-seq`), so diagrams look as they do in Lanka. */
export function diagramCss(): string {
  const css = readFileSync(path.resolve(HERE, '../web/src/markdown/markdown.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const out: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < css.length; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}' && --depth === 0) {
      const block = css.slice(from, i + 1).trim();
      if (/lk-(flow|seq)/.test(block)) out.push(block);
      from = i + 1;
    }
  }
  return out.join('\n');
}

const safe = (s: string, tag: string) => s.replaceAll(`</${tag}`, `<\\/${tag}`);

const CORE = path.resolve(HERE, '../../packages/core/src') + path.sep;

/** Core's modules are pure: what a view doesn't use is left out (its index would bring the guides and the tour). */
const pureCore: Plugin = {
  name: 'pure-core',
  setup(b) {
    b.onResolve({ filter: /.*/ }, async (args) => {
      if (args.pluginData === 'pure-core') return undefined;
      const r = await b.resolve(args.path, { kind: args.kind, importer: args.importer, resolveDir: args.resolveDir, pluginData: 'pure-core' });
      return r.path.startsWith(CORE) ? { ...r, sideEffects: false } : r;
    });
  },
};

async function one(name: ViewName): Promise<string> {
  const js = await build({
    entryPoints: [path.join(HERE, 'src', `${name}.ts`)],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    minify: true,
    legalComments: 'none',
    charset: 'utf8',
    write: false,
    logLevel: 'silent',
    plugins: [pureCore],
  });
  const css = readFileSync(path.join(HERE, 'src', 'views.css'), 'utf8') + (name === 'canvas' || name === 'changes' ? `\n${diagramCss()}` : '');
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="color-scheme" content="light dark">',
    `<title>${VIEWS[name]}</title>`,
    `<style>${safe(css, 'style')}</style>`,
    '</head>',
    '<body>',
    '<div id="root"><p class="empty">Waiting for Lanka…</p></div>',
    `<script>${safe(js.outputFiles[0]!.text, 'script')}</script>`,
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

/** Every view's HTML, by name. */
export async function buildViews(): Promise<Record<ViewName, string>> {
  const names = Object.keys(VIEWS) as ViewName[];
  const html = await Promise.all(names.map(one));
  return Object.fromEntries(names.map((n, i) => [n, html[i]!])) as Record<ViewName, string>;
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  for (const [name, html] of Object.entries(await buildViews())) {
    writeFileSync(path.join(OUT, `${name}.html`), html);
    console.log(`${name}.html: ${(html.length / 1024).toFixed(0)} KB`);
  }
}
