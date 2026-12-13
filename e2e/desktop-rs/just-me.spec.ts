// The Tauri app on its own: it opens straight into Just me, and the sign-in sticks in its real window. Its engine is one
// process, the bundled lanka-engine, and quitting leaves nothing running. (A page's clipboard read isn't
// tested here: WebKit puts up its own Paste button for the person, which stalls a scripted page.)

import { existsSync, readFileSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { alive, ownPage, processTree, quit, startApp } from './app.ts';

const engines = (pid: number) => processTree(pid).filter((p) => p.args.includes('lanka-engine'));

test('first start: a name, then Lanka, and it stays signed in; quitting leaves nothing running', async () => {
  const run = await startApp();
  const page = await ownPage(run);
  // One engine: the bundled lanka-engine; no WebKit or Caddy of the app's own under it
  const tree = processTree(run.proc.pid!);
  expect(engines(run.proc.pid!)).toHaveLength(1);
  expect(tree.filter((p) => /caddy|electron/i.test(p.args))).toEqual([]);
  await page.firstStart();
  // Production settings: Secure cookies on the window's http://127.0.0.1 must stick
  await page.menu('reload');
  await page.signedIn();
  expect(await page.eval(() => (window as { lankaApp?: { isApp?: boolean } }).lankaApp?.isApp)).toBe(true);
  expect(await page.eval(() => [typeof (window as { require?: unknown }).require, typeof (window as { __TAURI__?: unknown }).__TAURI__])).toEqual(['undefined', 'undefined']);

  // A new-window link goes to the system's browser, not a new window
  await page.eval(() => void window.open('https://example.com/from-a-note'));
  await expect.poll(async () => (await page.state()).opened).toEqual(['https://example.com/from-a-note']);

  await quit(run, true);
  await expect.poll(() => tree.filter((p) => alive(p.pid))).toEqual([]);
  // A clean stop: the engine closed and took its running marker with it
  expect(existsSync(path.join(run.data, 'data', '.lanka-running'))).toBe(false);
  rmSync(run.data, { recursive: true, force: true });
});

test('opening the app again signs in by itself', async () => {
  const first = await startApp();
  await (await ownPage(first)).firstStart();
  await quit(first, true);

  const again = await startApp(first.data);
  const next = await ownPage(again);
  await next.signedIn();
  expect(await next.eval((d) => !!d.byText('Opening Lanka'))).toBe(false);
  await quit(again);
});

test('the engine: its port and key for this computer’s owner only, the key on every request, and back after a crash', async () => {
  const run = await startApp();
  const page = await ownPage(run);
  await page.firstStart();

  const file = path.join(run.data, 'engine.json');
  const state = JSON.parse(readFileSync(file, 'utf8')) as { port: number; key: string };
  expect(statSync(file).mode & 0o777).toBe(0o600);
  expect(new URL(await page.url()).origin).toBe(`http://127.0.0.1:${state.port}`);
  // Without the window's cookie, nothing answers: not the page, the API or the socket
  expect((await fetch(`http://127.0.0.1:${state.port}/`)).status).toBe(403);
  expect((await fetch(`http://127.0.0.1:${state.port}/api/session`)).status).toBe(403);
  expect((await fetch(`http://127.0.0.1:${state.port}/api/health`, { headers: { cookie: `lanka-engine=${state.key}` } })).status).toBe(200);

  const [first] = engines(run.proc.pid!);
  process.kill(first!.pid, 'SIGKILL');
  await expect.poll(() => engines(run.proc.pid!).filter((p) => p.pid !== first!.pid).length, { timeout: 30_000 }).toBe(1);
  // Same address and key: the page carries on, signed in
  await expect
    .poll(() => page.eval(() => fetch('/api/session').then((r) => r.json()).then((s: { user?: { name: string } }) => s.user?.name ?? null, () => null)), { timeout: 30_000 })
    .toBe('Maya Test');
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(state);
  await quit(run);
});
