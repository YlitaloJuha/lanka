// Dragging notes (canvas/dragEase.ts): the picture eases behind the pointer and lands exactly where the note is saved; a
// selection and a frame move as one; others see one move, at the drop; snapping, undo and arrow keys work as before;
// reduced motion is 1:1.

import { expect, test, type APIRequestContext, type Page } from './test.ts';
import { newCanvas, pageAs, stateOf } from './people.ts';

test.use({ storageState: stateOf('ann') });

type Part = { id: string; x: number; y: number; translate: string; transform: string };
/** What the frame sampler uses in the page (the browser tests have no DOM types). */
type Web = {
  samples: Part[][];
  sampling: boolean;
  document: { querySelectorAll(s: string): Iterable<{ dataset: { id?: string }; style: { translate: string; transform: string }; className: string; getBoundingClientRect(): { x: number; y: number } }> };
  requestAnimationFrame(fn: () => void): void;
};

/** Records where every node and the selection box are drawn, each frame. Started once a drag is under way, so it reads each frame after the ease has written it. */
const startSampling = (page: Page) =>
  page.evaluate(() => {
    const web = globalThis as unknown as Web;
    web.samples = [];
    web.sampling = true;
    const tick = () => {
      if (!web.sampling) return;
      web.samples.push(
        [...web.document.querySelectorAll('.react-flow__node, .react-flow__nodesselection-rect')].map((el) => {
          const box = el.getBoundingClientRect();
          return { id: el.dataset.id ?? 'box', x: box.x, y: box.y, translate: el.style.translate, transform: el.style.transform };
        }),
      );
      web.requestAnimationFrame(tick);
    };
    web.requestAnimationFrame(tick);
  });

const stopSampling = (page: Page) =>
  page.evaluate(() => {
    const web = globalThis as unknown as Web;
    web.sampling = false;
    return web.samples;
  });

/** What the redraw hook uses in the page. */
type Redraw = {
  console: { log(s: string): void };
  performance: { now(): number };
  document: { body: unknown; querySelectorAll(s: string): Iterable<{ textContent: string | null }> };
  MutationObserver: new (fn: () => void) => { observe(el: unknown, o: { childList: boolean; subtree: boolean }): void; disconnect(): void };
};

const nodeEl = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);

/** The node's box once it has stopped moving (a reload can still be laying the canvas out). */
async function steadyBox(page: Page, id: string) {
  let last = (await nodeEl(page, id).boundingBox())!;
  await expect
    .poll(async () => {
      await page.waitForTimeout(200);
      const now = (await nodeEl(page, id).boundingBox())!;
      const same = now.x === last.x && now.y === last.y;
      last = now;
      return same;
    })
    .toBe(true);
  return last;
}

/** A canvas in Personal with notes (text, x, y) already drawn; the view fits them. */
async function canvasWith(page: Page, request: APIRequestContext, title: string, notes: [string, number, number][]) {
  await page.goto('/');
  const token = await page.evaluate(async (name) => {
    const res = await fetch('/api/tokens', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) });
    return ((await res.json()) as { token: string }).token;
  }, title);
  const headers = { authorization: `Bearer ${token}` };
  await newCanvas(page, title);
  const canvasId = /\/c\/([^/?#]+)/.exec(page.url())![1]!;
  const add = async (text: string, x: number, y: number) => {
    const res = await request.post(`/api/v1/canvases/${canvasId}/notes`, { headers, data: { text, x, y, w: 280 } });
    return ((await res.json()) as { id: string }).id;
  };
  const ids: string[] = [];
  for (const [text, x, y] of notes) ids.push(await add(text, x, y));
  await page.reload();
  for (const id of ids) await expect(nodeEl(page, id)).toBeVisible();
  const saved = async (id: string) => {
    const read = (await (await request.get(`/api/v1/canvases/${canvasId}`, { headers })).json()) as { notes: { id: string; x: number; y: number }[] };
    const n = read.notes.find((note) => note.id === id)!;
    return { x: n.x, y: n.y };
  };
  return { canvasId, ids, saved, add, headers };
}

const box = async (page: Page, selector: string) => (await page.locator(selector).boundingBox())!;

/** React Flow starts a drag at the pointer's first move and takes the note from there: this first step is not part of it. */
const PICK_UP = 2;

/** Presses on `selector`, picks it up, moves it by (dx, dy) in small steps and lets go. `lifted` runs once it's picked up. */
async function drag(page: Page, selector: string, dx: number, dy: number, lifted?: () => Promise<unknown>) {
  const from = await box(page, selector);
  const x = from.x + from.width / 2 + PICK_UP;
  const y = from.y + from.height / 2;
  await page.mouse.move(x - PICK_UP, y);
  await page.mouse.down();
  await page.mouse.move(x, y);
  await lifted?.();
  await page.mouse.move(x + dx, y + dy, { steps: 40 });
  // Let a busy page draw the last move before letting go
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await page.mouse.up();
}

/** Whether `selector` lies wholly in the window and stayed put over a tenth of a second. */
async function onScreenAndStill(page: Page, selector: string) {
  const a = await box(page, selector);
  await page.waitForTimeout(100);
  const b = await box(page, selector);
  const view = page.viewportSize()!;
  return a.x === b.x && a.y === b.y && b.x >= 0 && b.y >= 0 && b.x + b.width <= view.width && b.y + b.height <= view.height;
}

const title = (id: string) => `.react-flow__node[data-id="${id}"] .lk-node-title`;

const landed = (page: Page, id: string) => expect.poll(() => nodeEl(page, id).evaluate((el: unknown) => (el as { style: { translate: string } }).style.translate)).toBe('');

const drawnPlace = (page: Page, id: string) =>
  nodeEl(page, id).evaluate((el: unknown) => {
    const m = /translate\(([^,]+)px,\s*([^)]+)px\)/.exec((el as { style: { transform: string } }).style.transform)!;
    return { x: Number(m[1]), y: Number(m[2]) };
  });

/** How far `b` is drawn from `a` over the frames in which both show, as the widest spread on either axis. */
function spread(samples: Part[][], a: string, b: string) {
  const gaps = samples.flatMap((s) => {
    const pa = s.find((p) => p.id === a);
    const pb = s.find((p) => p.id === b);
    return pa && pb ? [{ x: pb.x - pa.x, y: pb.y - pa.y }] : [];
  });
  expect(gaps.length).toBeGreaterThan(0);
  const xs = gaps.map((g) => g.x);
  const ys = gaps.map((g) => g.y);
  return Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
}

const eased = (samples: Part[][], id: string) => samples.flatMap((s) => s.filter((p) => p.id === id && p.translate && !/^0(\.0+)?px 0(\.0+)?px$/.test(p.translate)));

test('a note eases behind the pointer and lands exactly where it is saved; others see one move', async ({ page, request, browser }) => {
  const { canvasId, ids, saved } = await canvasWith(page, request, 'E2E Drag ease', [['Mover', 0, 0]]);
  const id = ids[0]!;
  const other = await pageAs(browser, 'ann');
  await other.goto(`/c/${canvasId}`);
  await expect(nodeEl(other, id)).toBeVisible();

  const start = (await nodeEl(page, id).boundingBox())!;
  const before = await saved(id);
  const drawnBefore = await drawnPlace(other, id);
  await startSampling(other);
  await drag(page, title(id), 300, 140, () => startSampling(page));
  await landed(page, id);
  const samples = await stopSampling(page);

  // It eased, and never stepped back on a straight way
  expect(eased(samples, id).length).toBeGreaterThan(0);
  const xs = samples.flatMap((s) => s.filter((p) => p.id === id).map((p) => p.x));
  for (let i = 1; i < xs.length; i++) expect(xs[i]!).toBeGreaterThanOrEqual(xs[i - 1]! - 0.5);

  // Where it is drawn is where the pointer put it, and what's saved
  const end = (await nodeEl(page, id).boundingBox())!;
  expect(Math.abs(end.x - start.x - 300)).toBeLessThan(1);
  expect(Math.abs(end.y - start.y - 140)).toBeLessThan(1);
  await expect.poll(() => saved(id)).not.toEqual(before);
  expect(await drawnPlace(page, id)).toEqual(await saved(id));

  // Others: still until the drop, then in one move to the same place
  await expect.poll(() => drawnPlace(other, id)).toEqual(await saved(id));
  const seen = (await stopSampling(other)).flatMap((s) => s.filter((p) => p.id === id));
  expect(new Set(seen.map((p) => p.transform)).size).toBeLessThanOrEqual(2);
  expect(seen.every((p) => p.translate === '')).toBe(true);
  expect(seen[0]!.transform).toContain(`${drawnBefore.x}px`);

  // And it's there after a reload
  await page.reload();
  await expect(nodeEl(page, id)).toBeVisible();
  expect(await drawnPlace(page, id)).toEqual(await saved(id));
});

test('a file card lands where it is dropped, and is still there after a reload', async ({ page, request }) => {
  // Leave room for the open workspace rail and the full drag outside the auto-pan zone.
  await page.setViewportSize({ width: 1440, height: 720 });
  const { canvasId, ids, headers } = await canvasWith(page, request, 'E2E Drag file', [['Beside', 0, 0]]);
  const res = await request.post(`/api/v1/canvases/${canvasId}/files`, { headers, data: { name: 'plan.txt', base64: Buffer.from('A plan').toString('base64'), near: ids[0], side: 'right' } });
  const { id } = (await res.json()) as { id: string };
  await page.reload();
  await expect(nodeEl(page, id)).toBeVisible();
  // Room to its right: fitted to two notes, the card sits near the window's edge, where a drag pans the canvas
  for (let i = 0; i < 4; i++) await page.getByRole('toolbar', { name: 'Canvas view' }).getByRole('button', { name: 'Zoom out' }).click();
  const start = await steadyBox(page, id);
  expect(start.x + start.width / 2 + 220).toBeLessThan(page.viewportSize()!.width - 100);
  const before = await drawnPlace(page, id);
  await drag(page, `.react-flow__node[data-id="${id}"]`, 220, 120);
  await landed(page, id);
  const end = (await nodeEl(page, id).boundingBox())!;
  expect(Math.abs(end.x - start.x - 220)).toBeLessThan(1);
  const dropped = await drawnPlace(page, id);
  expect(dropped).not.toEqual(before);
  await page.reload();
  await expect(nodeEl(page, id)).toBeVisible();
  await expect.poll(() => drawnPlace(page, id)).toEqual(dropped);
});

test('picked up again while still landing, a note goes on and lands right', async ({ page, request }) => {
  const { ids, saved } = await canvasWith(page, request, 'E2E Drag again', [['Again', 0, 0]]);
  const id = ids[0]!;
  const start = (await nodeEl(page, id).boundingBox())!;
  const head = await box(page, title(id));
  const x = head.x + head.width / 2;
  const y = head.y + head.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + PICK_UP, y);
  await page.mouse.move(x + PICK_UP + 200, y + 40, { steps: 6 });
  await page.mouse.up();
  // Quick as a person can: the note is still landing, and has come back under the pointer
  await page.waitForTimeout(60);
  await page.mouse.down();
  await page.mouse.move(x + 2 * PICK_UP + 200, y + 40);
  await page.mouse.move(x + 2 * PICK_UP + 260, y + 90, { steps: 6 });
  await page.mouse.up();
  await landed(page, id);
  const end = (await nodeEl(page, id).boundingBox())!;
  expect(Math.abs(end.x - start.x - 260)).toBeLessThan(1);
  expect(Math.abs(end.y - start.y - 90)).toBeLessThan(1);
  await expect.poll(async () => drawnPlace(page, id)).toEqual(await saved(id));
});

test('a selected group moves as one, by a note or by the selection box', async ({ page, request }) => {
  const { ids, saved } = await canvasWith(page, request, 'E2E Drag group', [['Alpha', 0, 0], ['Beta', 380, 90], ['Gamma', 0, 400]]);
  const [a, b, c] = ids as [string, string, string];
  const startA = await saved(a);
  const startB = await saved(b);

  await page.click(title(a));
  await page.click(title(b), { modifiers: ['Shift'] });
  await drag(page, title(a), 120, 90, () => startSampling(page));
  await landed(page, a);
  await landed(page, b);
  const samples = await stopSampling(page);
  expect(eased(samples, a).length).toBeGreaterThan(0);
  expect(spread(samples, a, b)).toBeLessThan(0.1);
  expect(eased(samples, c)).toEqual([]);
  await expect.poll(() => saved(a)).not.toEqual(startA);
  const nowA = await saved(a);
  const nowB = await saved(b);
  expect(nowB.x - nowA.x).toBe(startB.x - startA.x);
  expect(nowB.y - nowA.y).toBe(startB.y - startA.y);

  // A box drawn around them leaves the selection box, which moves with them
  await page.locator('.react-flow__pane').click({ position: { x: 5, y: 5 } });
  const boxA = (await nodeEl(page, a).boundingBox())!;
  const boxB = (await nodeEl(page, b).boundingBox())!;
  await page.mouse.move(boxA.x - 12, boxA.y - 12);
  await page.mouse.down();
  await page.mouse.move(boxB.x + boxB.width + 12, boxB.y + boxB.height + 12, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator('.react-flow__nodesselection-rect')).toBeVisible();
  await drag(page, '.react-flow__nodesselection-rect', 60, 50, () => startSampling(page));
  await landed(page, a);
  const again = await stopSampling(page);
  expect(eased(again, a).length).toBeGreaterThan(0);
  expect(spread(again, a, b)).toBeLessThan(0.1);
  expect(spread(again, a, 'box')).toBeLessThan(0.1);
  await expect.poll(() => saved(a)).not.toEqual(nowA);
  const lastA = await saved(a);
  const lastB = await saved(b);
  expect(lastB.x - lastA.x).toBe(startB.x - startA.x);
  expect(lastB.y - lastA.y).toBe(startB.y - startA.y);
});

test('Shift pressed just as the canvas redraws still adds to the selection', async ({ page, request, browserName }) => {
  test.skip(browserName !== 'chromium', 'slows the page through Chromium');
  const { ids, add } = await canvasWith(page, request, 'E2E Drag shift', [['Alpha', 0, 40], ['Beta', 380, 90]]);
  const [a, b] = ids as [string, string];
  await page.click(title(a));
  await expect(nodeEl(page, a)).toHaveClass(/selected/);
  // A note from elsewhere redraws the slowed canvas; the page then stays busy, so the key lands before that redraw's effects run
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 20 });
  await page.evaluate(() => {
    const web = globalThis as unknown as Redraw;
    const seen = new web.MutationObserver(() => {
      if (![...web.document.querySelectorAll('.react-flow__node')].some((el) => el.textContent?.includes('Over Alpha'))) return;
      seen.disconnect();
      web.console.log('redrawn');
      for (const until = web.performance.now() + 500; web.performance.now() < until; );
    });
    seen.observe(web.document.body, { childList: true, subtree: true });
  });
  const redrawn = page.waitForEvent('console', (m) => m.text() === 'redrawn');
  await add('Over Alpha', 0, 40);
  await redrawn;
  await page.keyboard.down('Shift');
  await page.click(title(b));
  await page.keyboard.up('Shift');
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await expect(page.getByTitle('Group selected')).toBeEnabled();
});

test('a frame and its notes move as one; a note dragged alone stretches its frame', async ({ page, request }) => {
  const { ids, saved } = await canvasWith(page, request, 'E2E Drag frame', [['Alpha', 0, 40], ['Beta', 380, 90], ['Gamma', 0, 260]]);
  const [a, b, c] = ids as [string, string, string];
  await page.click(title(a));
  await page.click(title(b), { modifiers: ['Shift'] });
  await page.getByTitle('Group selected').click();
  const frameEl = page.locator('.react-flow__node-frame');
  await expect(frameEl).toBeVisible();
  const frame = (await frameEl.getAttribute('data-id'))!;
  const startA = await saved(a);
  const startB = await saved(b);

  // By its label (with nothing selected: the selection bar floats over it)
  await page.locator('.react-flow__pane').click({ position: { x: 5, y: 5 } });
  await drag(page, '.lk-frame-label', 140, 70, () => startSampling(page));
  await landed(page, a);
  await landed(page, frame);
  const byLabel = await stopSampling(page);
  expect(eased(byLabel, a).length).toBeGreaterThan(0);
  expect(spread(byLabel, a, b)).toBeLessThan(0.1);
  expect(spread(byLabel, a, frame)).toBeLessThan(0.1);
  expect(eased(byLabel, c)).toEqual([]);
  await expect.poll(() => saved(a)).not.toEqual(startA);
  const nowA = await saved(a);
  const nowB = await saved(b);
  expect(nowB.x - nowA.x).toBe(startB.x - startA.x);
  expect(nowB.y - nowA.y).toBe(startB.y - startA.y);

  // All its notes selected: the frame goes along
  await page.click(title(a));
  await page.click(title(b), { modifiers: ['Shift'] });
  await drag(page, title(a), 60, 40, () => startSampling(page));
  await landed(page, a);
  const selected = await stopSampling(page);
  expect(spread(selected, a, frame)).toBeLessThan(0.1);

  // One note alone: the frame only stretches, and fits it again when it lands
  await page.locator('.react-flow__pane').click({ position: { x: 5, y: 5 } });
  await expect(page.locator('.react-flow__node.selected')).toHaveCount(0);
  // The drags above pull the notes toward the right edge, and a slow runner's first fit can leave Beta off it: fit, and wait for the view to settle
  await page.getByTitle('Zoom: click to fit the canvas').click();
  // The whole note, not just its title: the fit may not have started yet (WebKit), and a drag off the window's edge pans
  await expect.poll(() => onScreenAndStill(page, `.react-flow__node[data-id="${b}"]`)).toBe(true);
  await page.click(title(b));
  // Its centre stays in the frame: it stays in, and the frame stretches
  await drag(page, title(b), 80, 10, () => startSampling(page));
  await landed(page, b);
  const alone = await stopSampling(page);
  expect(eased(alone, b).length).toBeGreaterThan(0);
  expect(eased(alone, frame)).toEqual([]);
  const frameBox = (await frameEl.boundingBox())!;
  const noteBox = (await nodeEl(page, b).boundingBox())!;
  expect(frameBox.x + frameBox.width).toBeGreaterThan(noteBox.x + noteBox.width);
  expect(frameBox.y + frameBox.height).toBeGreaterThan(noteBox.y + noteBox.height);
});

test('snapping, undo and arrow keys work as before', async ({ page, request }) => {
  const { ids, saved } = await canvasWith(page, request, 'E2E Drag snap', [['Snappy', 0, 0]]);
  const id = ids[0]!;
  const start = await saved(id);

  // Snap to grid: it lands on the grid, drawn and saved
  await page.getByTitle('Snap to grid: off').click();
  await drag(page, title(id), 57, 43);
  await landed(page, id);
  await expect.poll(() => saved(id)).not.toEqual(start);
  const snapped = await saved(id);
  expect(snapped.x % 26).toBe(0);
  expect(snapped.y % 26).toBe(0);
  expect(await drawnPlace(page, id)).toEqual(snapped);
  await page.getByTitle('Snap to grid: on').click();

  // One undo step back to where it was
  await nodeEl(page, id).focus();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => drawnPlace(page, id)).toEqual(start);
  await expect.poll(() => saved(id)).toEqual(start);

  // Arrow keys move it straight away, with no easing
  await page.click(title(id));
  await startSampling(page);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => drawnPlace(page, id)).toEqual({ x: start.x + 5, y: start.y + 5 });
  await expect.poll(() => saved(id)).toEqual({ x: start.x + 5, y: start.y + 5 });
  const samples = await stopSampling(page);
  expect(samples.flat().filter((p) => p.id === id).every((p) => p.translate === '')).toBe(true);
});

test.describe('with reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });

  test('a dragged note follows 1:1, with no easing', async ({ page, request }) => {
    const { ids, saved } = await canvasWith(page, request, 'E2E Drag still', [['Still', 0, 0], ['Other', 380, 0]]);
    const [a, b] = ids as [string, string];
    const start = (await nodeEl(page, a).boundingBox())!;
    await page.click(title(a));
    await page.click(title(b), { modifiers: ['Shift'] });
    await drag(page, title(a), 200, 100, () => startSampling(page));
    const samples = await stopSampling(page);
    expect(samples.flat().every((p) => p.translate === '')).toBe(true);
    expect(spread(samples, a, b)).toBeLessThan(0.1);
    const end = (await nodeEl(page, a).boundingBox())!;
    expect(Math.abs(end.x - start.x - 200)).toBeLessThan(1);
    expect(Math.abs(end.y - start.y - 100)).toBeLessThan(1);
    await expect.poll(async () => drawnPlace(page, a)).toEqual(await saved(a));
  });
});
