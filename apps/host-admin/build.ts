// Builds the host's admin page into the files lanka-host embeds (apps/host-rs/assets/admin/): index.html, admin.js (bundled by
// esbuild) and admin.css (the web app's tokens and controls, the page's own rules, Inter inlined). Nothing is loaded from elsewhere.
// `node apps/host-admin/build.ts` writes them; `admin.test.ts` fails when they are stale or over budget.

import { build } from 'esbuild';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { markSvg } from '../web/src/ui/brand.ts';

const HERE = import.meta.dirname;
export const OUT = path.resolve(HERE, '../host-rs/assets/admin');
/** Bytes the three files may weigh together: they are part of the host's binary. */
export const BUDGET = 700_000;
export type PageFile = 'index.html' | 'admin.js' | 'admin.css';

const icon = `data:image/svg+xml,${encodeURIComponent(markSvg())}`;

const INDEX = [
  '<!doctype html>',
  '<html lang="en">',
  '<head>',
  '<meta charset="utf-8">',
  '<meta name="viewport" content="width=device-width, initial-scale=1">',
  '<meta name="color-scheme" content="light dark">',
  '<meta name="referrer" content="no-referrer">',
  '<title>Lanka host admin</title>',
  `<link rel="icon" href="${icon}">`,
  '<link rel="stylesheet" href="/admin.css">',
  '</head>',
  '<body>',
  '<div id="root"></div>',
  '<script src="/admin.js" defer></script>',
  '</body>',
  '</html>',
  '',
].join('\n');

/** The page's files, by name. */
export async function buildPage(): Promise<Record<PageFile, string>> {
  const r = await build({
    entryPoints: { admin: path.join(HERE, 'src', 'main.tsx') },
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    jsx: 'automatic',
    minify: true,
    legalComments: 'none',
    charset: 'utf8',
    define: { 'process.env.NODE_ENV': '"production"' },
    loader: { '.woff2': 'dataurl' },
    outdir: OUT,
    write: false,
    logLevel: 'silent',
  });
  const out = (ext: string) => r.outputFiles.find((f) => f.path.endsWith(ext))!.text;
  return { 'index.html': INDEX, 'admin.js': out('.js'), 'admin.css': out('.css') };
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  for (const [name, text] of Object.entries(await buildPage())) {
    writeFileSync(path.join(OUT, name), text);
    console.log(`${name}: ${(text.length / 1024).toFixed(0)} KB`);
  }
}
