// README feature panels (docs/images/feature-<name>.jpg, and -dark): each feature's scene made of the web app's own
// components on demo data, in one set layout (apps/web/scenes.html, src/dev/scenes/: dev only, never in the build). This
// starts Vite on the web app, opens each panel in Chromium and saves it. No engine: the scenes answer their own API calls.
// node scripts/feature-panels.ts [panel…] [--theme light|dark] [--out <dir>]
// (no panel: all; no theme: both; --out: somewhere other than docs/images)

import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';
import { PANEL } from '../apps/web/src/dev/scenes/stage.ts';

const root = path.join(import.meta.dirname, '..');
const web = path.join(root, 'apps/web');
const sharp = createRequire(path.join(root, 'package.json'))('sharp') as (input: Buffer) => {
  jpeg(o: { quality: number; chromaSubsampling: string; mozjpeg: boolean }): { toFile(p: string): Promise<{ size: number }> };
};
// Vite is the web app's (not the root's), so its types are too: the little this uses
type Vite = { createServer(o: object): Promise<{ listen(): Promise<unknown>; close(): Promise<void>; config: { server: { port?: number } } }> };
const { createServer } = (await import(pathToFileURL(createRequire(path.join(web, 'package.json')).resolve('vite')).href)) as Vite;

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i < 0 ? undefined : (args.splice(i, 2)[1] ?? '');
};
const theme = flag('--theme');
const out = path.resolve(flag('--out') ?? path.join(root, 'docs/images'));
const wanted = args.filter((a) => !a.startsWith('--'));
const NAMES = ['architecture', 'canvas', 'overview', 'assistant', 'live', 'diagrams', 'plan', 'git', 'ai'];
const names = wanted.length ? wanted : NAMES;
for (const n of names) if (!NAMES.includes(n)) throw new Error(`No panel ${n} (${NAMES.join(', ')})`);
const looks = theme ? [theme] : ['light', 'dark'];

const log = (s: string) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${s}`);

// Its own port, clear of `pnpm dev` (5173) and the preview configs
const server = await createServer({ root: web, configFile: path.join(web, 'vite.config.ts'), logLevel: 'error', server: { port: 5189, strictPort: true } });
await server.listen();
const base = `http://localhost:${server.config.server.port}`;
const browser = await chromium.launch();
let failed = false;
try {
  for (const look of looks) {
    const context = await browser.newContext({ viewport: { width: PANEL.w, height: PANEL.h }, deviceScaleFactor: PANEL.dpr, colorScheme: look === 'dark' ? 'dark' : 'light', reducedMotion: 'reduce', locale: 'en-GB' });
    for (const name of names) {
      if ((name === 'assistant' && look !== 'dark') || (name === 'overview' && look !== 'light')) continue;
      const page = await context.newPage();
      if (name === 'overview') await page.setViewportSize({ width: 1440, height: 960 });
      if (name === 'assistant') await page.setViewportSize({ width: 1024, height: 540 });
      if (name === 'canvas') await page.setViewportSize({ width: 1440, height: 840 });
      const notes: string[] = [];
      page.on('console', (m) => (m.type() === 'warning' || m.type() === 'error') && notes.push(`${m.type()}: ${m.text()}`));
      page.on('pageerror', (e) => notes.push(`error: ${e.message}`));
      await page.goto(`${base}/scenes.html?panel=${name}&theme=${look}`);
      await page.locator('html[data-ready]').waitFor({ state: 'attached', timeout: 60_000 });
      await page.locator('.lk-note-cover').evaluateAll((images) => Promise.all(images.map((img) => (img as HTMLImageElement).decode())));
      if (name === 'overview') {
        await page.getByRole('button', { name: 'Hide canvas previews' }).click();
        await page.getByRole('button', { name: 'Kanban', exact: true }).click();
        await page.getByText('End trip', { exact: true }).first().waitFor();
      }
      if (name === 'assistant') {
        await page.getByRole('button', { name: /Review 2 suggestions/ }).click();
        await page.getByText('Offline return test', { exact: true }).waitFor();
        await page.locator('.proposal-dialog .react-flow__node').last().waitFor();
      }
      if (['canvas', 'assistant', 'overview'].includes(name)) {
        const file = path.join(out, name === 'canvas' ? `canvas-${look}.png` : `${name}.png`);
        await page.screenshot({ path: file });
        log(path.relative(root, file));
      } else {
        const file = path.join(out, `feature-${name}${look === 'dark' ? '-dark' : ''}.jpg`);
        const png = await page.screenshot({ type: 'png' });
        const info = await sharp(png).jpeg({ quality: 80, chromaSubsampling: '4:4:4', mozjpeg: true }).toFile(file);
        log(`${path.relative(root, file)}: ${Math.round(info.size / 1024)} KB`);
      }
      for (const n of notes) console.log(`  ${n}`);
      if (notes.some((n) => n.startsWith('error'))) failed = true;
      await page.close();
    }
    await context.close();
  }
} finally {
  await browser.close();
  await server.close();
}
if (failed) process.exitCode = 1;
