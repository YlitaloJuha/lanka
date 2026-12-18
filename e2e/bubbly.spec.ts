// Small things pop as they arrive or finish: a done state, a tick, a note arriving, someone joining, an agreement;
// menus spring open. Nothing pops just because a page opened, and reduced motion keeps a fade alone.

import { randomBytes } from 'node:crypto';
import { expect, test, type Page } from './test.ts';
import { ANN, pageAs, sharedCanvas, stateOf } from './people.ts';
import { apiCanvas, apiNote, tokenOf } from './web-kit.ts';

test.use({ storageState: stateOf('ann') });

/** Writes down the class of everything that starts a pop, and when the page last changed. */
const recordPops = (page: Page) =>
  page.addInitScript(() => {
    const pops: string[] = [];
    const w = window as unknown as { __pops: string[]; __pageAt: number };
    w.__pops = pops;
    w.__pageAt = -Infinity;
    const push = history.pushState.bind(history);
    history.pushState = (...args: Parameters<typeof history.pushState>) => {
      w.__pageAt = performance.now();
      push(...args);
    };
    window.addEventListener('popstate', () => (w.__pageAt = performance.now()));
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (this: Element, keyframes: Keyframe[] | PropertyIndexedKeyframes | null, options?: number | KeyframeAnimationOptions) {
      if (Array.isArray(keyframes) && keyframes.some((k) => k.scale === 1.2 || /scale\((1\.35|0\.95)\)/.test(String(k.transform ?? '')))) pops.push((this.closest('.react-flow') ? 'canvas ' : '') + (this.getAttribute('class') ?? ''));
      return animate.call(this, keyframes, options);
    };
  });
const popped = (page: Page) => page.evaluate(() => (window as unknown as { __pops: string[] }).__pops.join('\n'));
/** Only what popped on the canvas: a count in the sidebar pops as it arrives, which on a slow computer is after the page's first moments. */
const poppedOnCanvas = async (page: Page) => (await popped(page)).split('\n').filter((p) => p.startsWith('canvas ')).join('\n');
/** Every note drawn, and past the moments after the app starts or a page changes, when nothing pops (motion.ts `justOpened`). */
const settled = async (page: Page) => {
  await expect(page.locator('.lk-page-loading')).toHaveCount(0);
  await page.waitForFunction(() => performance.now() > 2600 && performance.now() - (window as unknown as { __pageAt: number }).__pageAt > 2100);
};

const FLOW = 'Flow\n```mermaid\nflowchart LR\n  A[One] --> B[Two]\n```';

test('a note and a shape going done pop; nothing pops as the page opens', async ({ page, request }) => {
  await recordPops(page);
  await page.goto('/');
  const auth = await tokenOf(page, 'E2E bubbly');
  const canvasId = await apiCanvas(request, auth, 'E2E Bubbly done');
  const noteId = await apiNote(request, auth, canvasId, 'Plain note', { w: 300 });
  const flowId = await apiNote(request, auth, canvasId, FLOW, { x: 400, w: 400 });
  await page.goto(`/c/${canvasId}`);
  await expect(page.locator('.mermaid svg')).toBeVisible();
  await settled(page);
  expect(await poppedOnCanvas(page)).toBe('');

  await request.patch(`/api/v1/canvases/${canvasId}/notes/${noteId}`, { headers: auth, data: { state: 'done' } });
  await expect.poll(() => popped(page)).toContain('lk-state-chip');
  await request.patch(`/api/v1/canvases/${canvasId}/notes/${flowId}/shapes/A`, { headers: auth, data: { state: 'done' } });
  await expect.poll(() => popped(page)).toContain('lk-track-state');

  await page.reload();
  await expect(page.locator('.lk-track-state.is-done')).toBeVisible();
  await settled(page);
  expect(await poppedOnCanvas(page)).toBe('');
});

test('reduced motion keeps a fade: no pop', async ({ page, request }) => {
  await recordPops(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  const auth = await tokenOf(page, 'E2E bubbly');
  const canvasId = await apiCanvas(request, auth, 'E2E Bubbly calm');
  const noteId = await apiNote(request, auth, canvasId, 'Plain note', { w: 300 });
  await page.goto(`/c/${canvasId}`);
  await expect(page.getByRole('group', { name: /^Note: Plain note/ })).toBeVisible();
  await settled(page);
  await request.patch(`/api/v1/canvases/${canvasId}/notes/${noteId}`, { headers: auth, data: { state: 'done' } });
  await expect(page.locator('.lk-state-chip.is-done')).toBeVisible();
  expect(await popped(page)).toBe('');
});

test('a ticked task pops', async ({ page, request }) => {
  await recordPops(page);
  await page.goto('/');
  const auth = await tokenOf(page, 'E2E bubbly');
  const canvasId = await apiCanvas(request, auth, 'E2E Bubbly tick');
  const label = `BB Tick me ${randomBytes(3).toString('hex')}`;
  const noteId = await apiNote(request, auth, canvasId, `# ${label}`);
  await request.patch(`/api/v1/canvases/${canvasId}/notes/${noteId}`, { headers: auth, data: { state: 'planned', owner: ANN.name } });
  await page.reload();
  await page.getByRole('link', { name: /^My tasks/ }).click();
  await page.getByRole('region', { name: 'My tasks' }).getByRole('button', { name: `Mark “${label}” done` }).click();
  await expect.poll(() => popped(page)).toContain('mt-tick');
});

test('someone joining and a note arriving pop', async ({ browser, request }) => {
  const ann = await pageAs(browser, 'ann');
  const bea = await pageAs(browser, 'bea');
  await recordPops(ann);
  await recordPops(bea);
  await ann.goto('/');
  await bea.goto('/');
  const canvasId = await sharedCanvas(ann, bea, `E2E Bubbly people ${randomBytes(3).toString('hex')}`);
  const annAuth = await tokenOf(ann, 'E2E bubbly');
  await apiNote(request, annAuth, canvasId, 'Already here');
  await ann.goto(`/c/${canvasId}`);
  await settled(ann);
  expect(await popped(ann)).not.toContain('avatar');

  await bea.goto(`/c/${canvasId}`);
  await expect.poll(() => popped(ann), { timeout: 15_000 }).toContain('avatar');

  // A note already there doesn't settle in as the canvas opens; one that arrives does
  await expect(bea.getByRole('group', { name: /^Note: Already here/ })).toBeVisible();
  await settled(bea);
  expect(await popped(bea)).not.toContain('lk-node');
  await apiNote(request, annAuth, canvasId, 'Just arrived', { x: 400 });
  await expect.poll(() => popped(bea), { timeout: 15_000 }).toContain('lk-node');
});

test('menus spring open', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  const menu = page.getByRole('menu').first();
  await expect(menu).toHaveCSS('animation-name', 'lk-in');
  await expect(menu).toHaveCSS('animation-timing-function', 'cubic-bezier(0.34, 1.5, 0.64, 1)');
});

test('an upload shows a bar that says how far it is', async ({ page, request }) => {
  await page.goto('/');
  const auth = await tokenOf(page, 'E2E bubbly');
  const canvasId = await apiCanvas(request, auth, 'E2E Bubbly upload');
  await page.goto(`/c/${canvasId}`);
  await expect(page.locator('.react-flow')).toBeVisible();
  // Held a moment, so the bar can be seen
  await page.route('**/api/canvases/*/files**', async (route) => {
    await new Promise((r) => setTimeout(r, 1200));
    await route.continue();
  });
  // Files come in by dropping them on the canvas (or pasting): the toolbar has no File button
  await expect(page.getByRole('button', { name: 'File', exact: true })).toHaveCount(0);
  const drop = await page.evaluateHandle(() => {
    const dt = new DataTransfer();
    dt.items.add(new File(['x'.repeat(300_000)], 'big.bin', { type: 'application/octet-stream' }));
    return dt;
  });
  await page.locator('.react-flow__pane').dispatchEvent('drop', { dataTransfer: drop, clientX: 700, clientY: 400 });
  await expect(page.getByRole('progressbar', { name: 'Uploading big.bin' })).toBeVisible();
  await expect(page.getByRole('progressbar', { name: 'Uploading big.bin' })).toHaveCount(0);
});

test('things loading show the dots, with their words', async ({ page }) => {
  await page.route('**/api/about', async (route) => {
    await new Promise((r) => setTimeout(r, 1200));
    await route.continue();
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  await page.getByRole('menuitem', { name: /About/ }).click();
  const dialog = page.getByRole('dialog', { name: /About/ });
  await expect(dialog.locator('.lk-loading .lk-throbber')).toBeVisible();
  await expect(dialog.getByText('Loading…')).toBeVisible();
  await expect(dialog.locator('.lk-loading')).toHaveCount(0);
});

