// What a browser gives for free, in the Tauri app's real window: downloads, drops, pages that try to leave, the guide and
// Back, the frosted frame, and the updater's word in the menu.

import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { ENGINE_EXE, ROOT, ownPage, quit, startApp, type AppRun } from './app.ts';

test('startup loads the bundled logo without an engine and retries into the workspace', async () => {
  const data = mkdtempSync(path.join(os.tmpdir(), 'lanka-start-'));
  const engine = path.join(data, path.basename(ENGINE_EXE));
  const run = await startApp(data, { LANKA_DESKTOP_ENGINE: engine, LANKA_WEB_DIST: path.join(ROOT, 'apps/web/dist') });
  try {
    await run.win.waitForUrl(/[?]error=/);
    await run.win.until((d) => d.visible(d.byRole('button', 'Try again')));
    await run.win.until(() => !!document.querySelector<HTMLImageElement>('img[alt="Lanka"]')?.naturalWidth);
    expect(await run.win.eval(() => document.getElementById('failed-text')?.textContent)).toContain(path.basename(engine));
    copyFileSync(ENGINE_EXE, engine);
    await run.win.eval((d) => d.click(d.byRole('button', 'Try again')!));
    const page = await ownPage(run);
    await page.firstStart();
  } finally {
    await quit(run);
  }
});

test('downloads and drops work; a file never replaces the page', async () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'lanka-downloads-'));
  const run = await startApp(undefined, { LANKA_DESKTOP_DOWNLOADS: folder });
  const page = await ownPage(run);
  await page.firstStart();
  await page.newBlankCanvas();
  const url = await page.url();

  const finished = async () => (await page.state()).downloads.filter((d) => d.state !== 'started');
  const clickLink = (href: string, name: string) =>
    page.eval(
      (_, [href, name]) => {
        const a = document.createElement('a');
        a.href = href === 'blob' ? URL.createObjectURL(new Blob(['from a blob'])) : href!;
        a.download = name!;
        document.body.append(a);
        a.click();
        a.remove();
      },
      [href, name],
    );

  await clickLink('blob', 'blob.txt');
  await expect.poll(async () => (await finished()).map((d) => [path.basename(d.path), d.state])).toEqual([['blob.txt', 'completed']]);
  expect(readFileSync(path.join(folder, 'blob.txt'), 'utf8')).toBe('from a blob');

  await clickLink('data:text/plain;charset=utf-8,from%20data', 'data.txt');
  await expect.poll(async () => (await finished()).map((d) => path.basename(d.path))).toContain('data.txt');
  expect(readFileSync(path.join(folder, 'data.txt'), 'utf8')).toBe('from data');

  // An export from the engine: it has this window's key, which the system's browser wouldn't
  const exportUrl = `/api/canvases/${new URL(url).pathname.split('/')[2]}/export.md`;
  await clickLink(exportUrl, 'mine.md');
  await expect.poll(async () => (await finished()).length).toBe(3);
  const exported = (await finished())[2]!;
  expect(exported.state).toBe('completed');
  expect(readFileSync(exported.path, 'utf8')).toContain('Untitled Canvas');

  // A new-window link to a download on this Lanka stays with this window's key, and the page stays too
  const count = (await finished()).length;
  await page.eval((_, u) => void window.open(u), exportUrl);
  await expect.poll(async () => (await finished()).length).toBe(count + 1);
  expect(await page.url()).toBe(url);

  // A dropped file lands on the canvas
  await page.until((d) => d.visible(document.querySelector('.react-flow__pane')));
  const files = () => page.eval(() => document.querySelectorAll('.react-flow__node .lk-file').length);
  const before = await files();
  await page.eval(() => {
    const el = document.querySelector('.react-flow__pane')!;
    const data = new DataTransfer();
    data.items.add(new File(['a,b'], 'dropped.csv', { type: 'text/csv' }));
    const at = { clientX: 500, clientY: 400, bubbles: true, cancelable: true, dataTransfer: data };
    el.dispatchEvent(new DragEvent('dragover', at));
    el.dispatchEvent(new DragEvent('drop', at));
  });
  await expect.poll(files).toBe(before + 1);

  // A file the page would navigate to: refused, and nothing opens
  await page.eval(() => {
    location.href = 'file:///etc/hosts';
  });
  await new Promise((r) => setTimeout(r, 500));
  expect(await page.url()).toBe(url);
  expect((await page.state()).opened).toEqual([]);

  await quit(run);
  rmSync(folder, { recursive: true, force: true });
  expect(existsSync(folder)).toBe(false);
});

/** A throwaway minisign key's public half (scripts/desktop-rs-update-test.ts makes its own); this test never downloads. */
const TEST_PUBKEY = 'dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDJCRTc4MUQ4MkI3QUY0NzUKUldSMTlIb3IySUhuSzBRVTRVZHpVVFJjSDA0V0FHZTVyZ0dEZy9UTHp3UmJTZlpJL2tIdXRhRUwK';

test('the updater on a feed: a newer release where the app can’t replace itself offers its download; the same version or a 404 says nothing', async () => {
  // A development build can't replace itself, so it only points at the release
  let version = '99.0.0';
  let missing = false;
  const asked: string[] = [];
  // Hold the first reply until the initial menu has been observed, even on a slow cold start.
  let respond!: () => void;
  const initialMenu = new Promise<void>((ready) => { respond = ready; });
  const server = createServer(async (req, res) => {
    asked.push(req.url ?? '');
    await initialMenu;
    if (missing || req.url !== '/latest.json') return void res.writeHead(404).end();
    res.writeHead(200, { 'content-type': 'application/json' });
    const platform = { signature: 'x', url: `http://127.0.0.1/Lanka_${version}.app.tar.gz` };
    res.end(JSON.stringify({ version, pub_date: '2026-11-29T00:00:00Z', platforms: { 'darwin-aarch64': platform, 'darwin-x86_64': platform, 'windows-x86_64': platform, 'linux-x86_64': platform } }));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const feed = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
  const env = { LANKA_UPDATE_FEED: feed, LANKA_UPDATER_PUBKEY: TEST_PUBKEY };
  const helpItems = async (run: AppRun) => ((await run.win.state()).menu.Help ?? []).filter((i) => i.id !== 'about-lanka' && i.id !== 'update-check').map((i) => i.label);

  const run = await startApp(undefined, env);
  const page = await ownPage(run);
  expect(await helpItems(run)).toEqual([]);
  respond();
  await expect.poll(() => helpItems(run), { timeout: 30_000 }).toEqual(['Download Lanka 99.0.0']);
  await page.menu('update-download');
  expect((await page.state()).opened).toEqual(['https://github.com/YlitaloJuha/lanka/releases/tag/v99.0.0']);
  // The page hears it through the bridge
  expect(await page.eval(() => (window as unknown as { lankaApp: { update: { state(): Promise<unknown> } } }).lankaApp.update.state())).toEqual({
    phase: 'available',
    version: '99.0.0',
    url: 'https://github.com/YlitaloJuha/lanka/releases/tag/v99.0.0',
  });
  await quit(run);

  for (const quietly of [() => (version = '0.0.1'), () => (missing = true)]) {
    quietly();
    asked.length = 0;
    const quiet = await startApp(undefined, env);
    await ownPage(quiet);
    await expect.poll(() => asked.length, { timeout: 30_000 }).toBeGreaterThan(0);
    await new Promise((r) => setTimeout(r, 1_000));
    expect(await helpItems(quiet)).toEqual([]);
    await quit(quiet);
  }
  await new Promise((r) => server.close(r));
});

test('a link to the API guide opens in the window, and Back leads out of it: the keys, the View menu', async () => {
  const run = await startApp();
  const page = await ownPage(run);
  await page.firstStart();
  await page.newBlankCanvas();
  const url = await page.url();
  const openGuide = async () => {
    await page.eval(() => {
      const a = document.createElement('a');
      a.href = '/api/v1/guide';
      a.target = '_blank';
      document.body.append(a);
      a.click();
      a.remove();
    });
    await page.waitForUrl(/\/api\/v1\/guide$/);
    await page.until(() => document.body.innerText.includes('# Lanka agent API'));
  };

  await openGuide();
  await page.eval((d) => d.press(navigator.platform.startsWith('Mac') ? 'Meta+[' : 'Alt+ArrowLeft', document.body));
  await page.waitForUrl(url);
  await page.signedIn();

  await openGuide();
  await page.menu('back');
  await page.waitForUrl(url);
  await page.signedIn();
  await quit(run);
});

test('Settings loads inside the desktop window and survives reload', async () => {
  const run = await startApp();
  const page = await ownPage(run);
  await page.firstStart();
  await page.newBlankCanvas();
  const canvas = await page.url();
  await page.eval((d) => d.click(d.byRole('button', /^Settings$/)!));
  await page.waitForUrl(/\/settings$/);
  await page.until((d) => d.visible(d.byLabel('Canvas order')));
  await page.eval((d) => d.click(d.byRole('link', /^Appearance$/)!));
  await page.waitForUrl(/\/settings\/appearance$/);
  await page.menu('reload');
  await page.until((d) => d.visible(d.byRole('dialog', 'Settings')) && d.visible(d.byRole('heading', /^Appearance$/)));
  await page.until((d) => d.visible(d.byRole('slider', 'Window opacity')));
  expect(await page.eval((d) => !!d.byText(/grain/i, d.byRole('dialog', 'Settings')!))).toBe(false);
  await page.eval((d) => d.press('Escape'));
  await page.waitForUrl(canvas);
  await page.until((d) => d.visible(document.querySelector('.react-flow__pane')));
  await quit(run);
});

test('the frame is frosted where the system blurs the window: see-through, with the accent’s glow', async () => {
  test.skip(process.platform !== 'darwin', 'Vibrancy is the Mac’s; Windows 11 gets Mica, Windows 10 a solid frame');
  const run = await startApp();
  const page = await ownPage(run);
  await page.firstStart();
  await page.newBlankCanvas();
  const look = await page.eval(() => {
    const root = document.documentElement;
    const shell = getComputedStyle(document.querySelector('.app.shell')!);
    return {
      frost: root.dataset.frost,
      titlebar: !!document.querySelector('.lk-titlebar'),
      page: getComputedStyle(root).backgroundColor,
      opacity: getComputedStyle(root).getPropertyValue('--frame-opacity').trim(),
      frame: shell.backgroundImage,
      top: shell.paddingTop,
      controls: [...document.querySelectorAll('.mac-bar button')].map((button) => {
        const r = button.getBoundingClientRect();
        return r.y + r.height / 2;
      }),
      island: getComputedStyle(document.querySelector('.shell-main')!).backgroundColor,
    };
  });
  expect(look).toMatchObject({ frost: 'mac', titlebar: true, page: 'rgba(0, 0, 0, 0)', opacity: '100%', top: '40px', controls: [18, 18, 18, 18] });
  expect(look.frame).toContain('radial-gradient');
  // The default page stays opaque until the owner changes Window opacity.
  expect(look.island).toMatch(/^rgb\(/);
  await page.eval((d) => d.click(d.byRole('button', /^Settings$/)!));
  await page.until((d) => d.visible(d.byLabel('Canvas order')));
  await page.eval((d) => d.click(d.byRole('link', /^Appearance$/)!));
  await page.until((d) => d.visible(d.byRole('slider', 'Window opacity')));
  await page.eval((d) => d.press('Home', d.byRole('slider', 'Window opacity')));
  await page.until((d) => d.byRole('slider', 'Window opacity')?.getAttribute('aria-valuenow') === '30');
  await page.eval((d) => d.press('Escape'));
  await page.until((d) => d.visible(document.querySelector('.react-flow__pane')));
  const paper = await page.eval(() => {
    const alpha = (selector: string) => {
      const ctx = document.createElement('canvas').getContext('2d')!;
      ctx.fillStyle = getComputedStyle(document.querySelector(selector)!).backgroundColor;
      ctx.fillRect(0, 0, 1, 1);
      return Math.round(ctx.getImageData(0, 0, 1, 1).data[3]! / 2.55);
    };
    return {
      reduced: matchMedia('(prefers-reduced-transparency: reduce)').matches,
      shell: alpha('.app.shell'), page: alpha('.shell-main'), canvas: alpha('.react-flow'), header: alpha('.shell-head'),
    };
  });
  expect(paper).toMatchObject({ shell: 0, page: 0, canvas: paper.reduced ? 100 : 30, header: 100 });
  await quit(run);
});

test('About and Check for Updates use the same branded dialog', async () => {
  const run = await startApp();
  try {
    const page = await ownPage(run);
    await page.firstStart();
    const commands = Object.values((await page.state()).menu).flat().map((i) => i.id);
    expect(commands).toContain('about-lanka');
    expect(commands).toContain('update-check');
    await page.menu('about-lanka');
    await page.until(() => !!document.querySelector('.about-legal')?.textContent?.includes('Juha Ylitalo'));
    await page.eval(() => {
      const original = window.fetch;
      window.fetch = (input, init) => input === '/api/updates/check'
        ? Promise.resolve(Response.json({ status: 'current', current: '1.0.0' }))
        : original(input, init);
    });
    await page.menu('update-check');
    await page.until(() => !!document.querySelector('.about [role=status]')?.textContent?.includes('up to date'));
  } finally {
    await quit(run);
  }
});
