// The canvas's layout rules (core layout.ts, canvas/useLayoutRules.ts): a note dropped on another is nudged off it and
// nothing else moves, as one undo step; a drag too far from the rest stops at the limit with an edge showing; a group
// forms round its notes where they lie; frames latch (in joins, out leaves, a frame left empty goes) and their other
// notes stay put; a canvas that opens with overlaps settles once, with a notice, and undo brings them back.

import { expect, test, type APIRequestContext, type Page } from './test.ts';
import { newCanvas, stateOf } from './people.ts';

test.use({ storageState: stateOf('ann') });

// Shards share the CPUs: these specs get triple time
test.beforeEach(() => test.slow());

/** Core `MAX_GAP`: how far a moved note may land from its nearest other note. */
const MAX_GAP = 560;

const nodeEl = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
const title = (id: string) => `.react-flow__node[data-id="${id}"] .lk-node-title`;
const box = async (page: Page, selector: string) => (await page.locator(selector).boundingBox())!;

const drawnPlace = (page: Page, id: string) =>
  nodeEl(page, id).evaluate((el: unknown) => {
    const m = /translate\(([^,]+)px,\s*([^)]+)px\)/.exec((el as { style: { transform: string } }).style.transform)!;
    return { x: Number(m[1]), y: Number(m[2]) };
  });

async function tokenFor(page: Page, name: string) {
  await page.goto('/');
  const token = await page.evaluate(async (n) => {
    const res = await fetch('/api/tokens', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: n }) });
    return ((await res.json()) as { token: string }).token;
  }, name);
  return { authorization: `Bearer ${token}` };
}

type Read = { notes: { id: string; x: number; y: number; w: number; h: number }[]; groups: { id: string; members: string[] }[] };

/** A canvas in Personal with notes (text, x, y) already drawn. */
async function canvasWith(page: Page, request: APIRequestContext, name: string, notes: [string, number, number][]) {
  const headers = await tokenFor(page, name);
  await newCanvas(page, name);
  const canvasId = /\/c\/([^/?#]+)/.exec(page.url())![1]!;
  const ids: string[] = [];
  for (const [text, x, y] of notes) ids.push(((await (await request.post(`/api/v1/canvases/${canvasId}/notes`, { headers, data: { text, x, y, w: 280 } })).json()) as { id: string }).id);
  await page.reload();
  for (const id of ids) await expect(nodeEl(page, id)).toBeVisible();
  const read = async () => (await (await request.get(`/api/v1/canvases/${canvasId}`, { headers })).json()) as Read;
  const saved = async (id: string) => {
    const n = (await read()).notes.find((note) => note.id === id)!;
    return { x: n.x, y: n.y };
  };
  return { canvasId, ids, headers, read, saved };
}

/** Presses on `selector`, picks it up and moves it to (x, y) on screen in small steps; `release` lets go. */
async function pickUp(page: Page, selector: string) {
  const from = await box(page, selector);
  const x = from.x + 12;
  const y = from.y + from.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 2, y);
  return {
    to: (tx: number, ty: number) => page.mouse.move(tx, ty, { steps: 25 }),
    by: (dx: number, dy: number) => page.mouse.move(x + 2 + dx, y + dy, { steps: 25 }),
    release: () => page.mouse.up(),
  };
}

/** Whether any two of the notes are drawn over each other. */
async function anyOverlap(page: Page, ids: string[]) {
  const boxes = await Promise.all(ids.map((id) => box(page, `.react-flow__node[data-id="${id}"]`)));
  return boxes.some((a, i) => boxes.some((b, j) => j > i && a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y));
}

test('a note dropped on another is nudged off it; nothing else moves, and it lands as one undo step', async ({ page, request }) => {
  const { ids, saved } = await canvasWith(page, request, 'E2E Rules room', [['Top', 0, 0], ['Under', 0, 160], ['Side', 480, 0]]);
  const [top, under, side] = ids as [string, string, string];
  const before = { top: await saved(top), under: await saved(under), side: await saved(side) };

  const target = await box(page, title(top));
  const hold = await pickUp(page, title(side));
  await hold.to(target.x + 14, target.y + target.height / 2);
  // Live: Top stays where it is while Side is over it
  await page.waitForTimeout(300);
  expect(await drawnPlace(page, top)).toEqual(before.top);
  await hold.release();

  await expect.poll(() => saved(side)).not.toEqual(before.side);
  expect(await saved(top)).toEqual(before.top);
  expect(await saved(under)).toEqual(before.under);
  await expect.poll(() => anyOverlap(page, ids)).toBe(false);
  expect(await drawnPlace(page, top)).toEqual(before.top);

  // One undo step puts Side back
  await page.locator('.react-flow__pane').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => saved(side)).toEqual(before.side);
  expect(await saved(top)).toEqual(before.top);
  expect(await saved(under)).toEqual(before.under);
});

test('grouping a selection draws the frame round the notes where they lie; one undo takes it away', async ({ page, request }) => {
  // Outside sits where the frame will reach: it stays put too
  const { ids, read, saved } = await canvasWith(page, request, 'E2E Rules group', [['Alpha', 0, 0], ['Beta', 340, 120], ['Gamma', 0, 320], ['Outside', 340, 330]]);
  const [alpha, beta, gamma] = ids as [string, string, string, string];
  const places = async () => Promise.all(ids.map((id) => saved(id)));
  const before = await places();

  // Gamma first: it sits low, where the selection bar shows once something is selected
  await page.click(title(gamma));
  await page.click(title(alpha), { modifiers: ['Shift'] });
  await page.click(title(beta), { modifiers: ['Shift'] });
  await page.getByRole('button', { name: 'Group selected' }).click();
  await expect.poll(async () => (await read()).groups.map((g) => [...g.members].sort())).toEqual([[alpha, beta, gamma].sort()]);
  await expect(page.locator('.react-flow__node-frame')).toHaveCount(1);
  expect(await places()).toEqual(before);
  for (const id of ids) expect(await drawnPlace(page, id)).toEqual(before[ids.indexOf(id)]);
  // The frame hugs its notes: their box and the padding
  const frame = await box(page, '.react-flow__node-frame');
  const a = await box(page, `.react-flow__node[data-id="${alpha}"]`);
  const b = await box(page, `.react-flow__node[data-id="${beta}"]`);
  expect(frame.x).toBeLessThan(a.x);
  expect(frame.x + frame.width).toBeGreaterThan(b.x + b.width);
  expect(frame.x + frame.width - (b.x + b.width)).toBeLessThan(40);

  await page.locator('.react-flow__pane').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await read()).groups).toEqual([]);
  await expect(page.locator('.react-flow__node-frame')).toHaveCount(0);
  expect(await places()).toEqual(before);
});

test('a drag too far from the rest stops at the limit, with its edge showing', async ({ page, request }) => {
  const { ids, saved } = await canvasWith(page, request, 'E2E Rules reach', [['Home', 0, 0], ['Rover', 400, 0]]);
  const [home, rover] = ids as [string, string];
  // Zoomed out, a short drag on screen goes far on the canvas
  for (let i = 0; i < 5; i++) await page.getByRole('toolbar', { name: 'Canvas view' }).getByRole('button', { name: 'Zoom out' }).click();
  const viewport = page.locator('.react-flow__viewport');
  await expect.poll(async () => {
    const a = await viewport.getAttribute('style');
    await page.waitForTimeout(150);
    return a === (await viewport.getAttribute('style'));
  }).toBe(true);
  const from = await box(page, title(rover));
  const room = page.viewportSize()!.width - from.x - 40;
  const hold = await pickUp(page, title(rover));
  await hold.by(room, 0);
  await expect(page.locator('.lk-reach')).toBeVisible();
  await hold.release();
  await expect(page.locator('.lk-reach')).toHaveCount(0);
  const homeBox = await saved(home);
  await expect.poll(async () => (await saved(rover)).x).toBe(homeBox.x + 280 + MAX_GAP);
});

test('frames latch: a note dragged in joins, dragged out leaves, and a frame left empty goes; the frame’s notes stay put', async ({ page, request }) => {
  const { canvasId, ids, headers, read, saved } = await canvasWith(page, request, 'E2E Rules frames', [['Alpha', 0, 0], ['Beta', 0, 160], ['Loose', 480, 0]]);
  const [alpha, beta, loose] = ids as [string, string, string];
  const group = (await (await request.post(`/api/v1/canvases/${canvasId}/groups`, { headers, data: { noteIds: [alpha, beta], title: 'Area' } })).json()) as { id: string };
  const members = async () => (await read()).groups.find((g) => g.id === group.id)?.members;
  const frame = page.locator('.react-flow__node-frame .lk-frame');
  await expect(frame).toBeVisible();
  const stay = { alpha: await saved(alpha), beta: await saved(beta) };
  const looseAt = await saved(loose);
  const undo = async () => {
    await page.locator('.react-flow__pane').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('ControlOrMeta+z');
  };

  // In: the frame lights up while Loose is over it, and grows to hold it
  const onto = await box(page, title(beta));
  let hold = await pickUp(page, title(loose));
  await hold.to(onto.x + 14, onto.y + onto.height / 2);
  await expect(frame).toHaveClass(/is-latch/);
  await hold.release();
  await expect.poll(members).toEqual([alpha, beta, loose]);
  await expect(frame).not.toHaveClass(/is-latch/);
  await expect.poll(() => anyOverlap(page, ids)).toBe(false);
  const grown = await box(page, '.react-flow__node-frame');
  const held = await box(page, `.react-flow__node[data-id="${loose}"]`);
  expect(grown.y + grown.height).toBeGreaterThan(held.y + held.height);
  // Only Loose moved (nudged off Beta); the frame's notes are where they were
  expect({ alpha: await saved(alpha), beta: await saved(beta) }).toEqual(stay);

  const joined = await saved(loose);
  // One undo step takes it back out, to where it was; redo puts it back in
  await undo();
  await expect.poll(members).toEqual([alpha, beta]);
  await expect.poll(() => saved(loose)).toEqual(looseAt);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(members).toEqual([alpha, beta, loose]);
  await expect.poll(() => saved(loose)).toEqual(joined);
  // Picked up only once it is drawn back where it was (it glides there)
  await expect.poll(() => drawnPlace(page, loose)).toEqual(joined);
  // The target transform can be in place while the note is still gliding over Beta.
  await page.locator(title(loose)).hover();

  // Out again: the frame shrinks to the rest, which stay; one undo step brings it back in
  hold = await pickUp(page, title(loose));
  await hold.by(420, 0);
  await expect(frame).not.toHaveClass(/is-latch/);
  await hold.release();
  await expect.poll(members).toEqual([alpha, beta]);
  expect({ alpha: await saved(alpha), beta: await saved(beta) }).toEqual(stay);
  const shrunk = await box(page, '.react-flow__node-frame');
  expect(shrunk.height).toBeLessThan(grown.height + 1);
  const outside = await saved(loose);
  await undo();
  await expect.poll(members).toEqual([alpha, beta, loose]);
  await expect.poll(() => saved(loose)).toEqual(joined);
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect.poll(members).toEqual([alpha, beta]);
  await expect.poll(() => saved(loose)).toEqual(outside);

  // The last notes out: the frame fades as the move would leave it empty, then goes
  hold = await pickUp(page, title(alpha));
  await hold.by(-420, 0);
  await hold.release();
  await expect.poll(members).toEqual([beta]);
  hold = await pickUp(page, title(beta));
  await hold.by(-420, 0);
  await expect(frame).toHaveClass(/is-leaving/);
  await hold.release();
  await expect.poll(members).toBeUndefined();
  await expect(page.locator('.react-flow__node-frame')).toHaveCount(0);
  await undo();
  await expect.poll(members).toEqual([beta]);
});

test('a canvas that opens with overlaps settles once, with a notice; undo brings them back', async ({ page, request }) => {
  const headers = await tokenFor(page, 'E2E Rules open');
  const canvas = (await (await request.post('/api/v1/canvases', { headers, data: { title: 'E2E Rules open' } })).json()) as { id: string };
  const add = async (text: string, y: number) => ((await (await request.post(`/api/v1/canvases/${canvas.id}/notes`, { headers, data: { text, x: 0, y, w: 360 } })).json()) as { id: string }).id;
  // A picture is drawn taller than Lanka guesses (512 px square, as wide as the note), and a note right under the guess
  const logo = await add('# Logo\n![Logo](/icon-512.png)', 0);
  const under = await add('# Under it\nRight below the guess.', 320);
  const read = async () => (await (await request.get(`/api/v1/canvases/${canvas.id}`, { headers })).json()) as Read;
  const yOf = async (id: string) => (await read()).notes.find((n) => n.id === id)!.y;

  await page.goto(`/c/${canvas.id}`);
  await expect(page.locator('.lk-status').getByText(/Moved 1 note so none overlap/)).toBeVisible();
  await expect.poll(() => yOf(under)).toBeGreaterThan(320);
  await expect.poll(() => anyOverlap(page, [logo, under])).toBe(false);

  await page.locator('.react-flow__pane').click({ position: { x: 600, y: 40 } });
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => yOf(under)).toBe(320);
  // Left as they were, until those notes change again
  await page.waitForTimeout(800);
  expect(await yOf(under)).toBe(320);
});

test('a frame holds its note against a small pull; a note that grows pushes the frame below it down', async ({ page, request }) => {
  const { canvasId, ids, headers, read, saved } = await canvasWith(page, request, 'E2E Rules push', [['Option A', 0, 0], ['Option B', 0, 140], ['Decision', 0, 360], ['Why', 0, 500]]);
  const [first, options, decision, why] = ids as [string, string, string, string];
  const group = async (noteIds: string[], t: string) => ((await (await request.post(`/api/v1/canvases/${canvasId}/groups`, { headers, data: { noteIds, title: t } })).json()) as { id: string }).id;
  const top = await group([first, options], 'Options');
  await group([decision, why], 'Decision');
  await expect(page.locator('.react-flow__node-frame')).toHaveCount(2);
  const members = async () => (await read()).groups.find((g) => g.id === top)?.members;

  // A small pull out of the frame: the note stays in it
  const hold = await pickUp(page, title(options));
  await hold.by(150, 0);
  await hold.release();
  await expect.poll(members).toEqual([first, options]);
  await page.locator('.react-flow__pane').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => saved(options)).toEqual({ x: 0, y: 140 });

  // Growing the note pushes the frame below it down
  const before = await saved(decision);
  await page.locator(`.react-flow__node[data-id="${options}"] .cm-content`).click();
  await page.keyboard.press('End');
  for (let i = 0; i < 8; i++) await page.keyboard.press('Enter');
  await page.keyboard.type('more');
  await expect.poll(async () => (await saved(decision)).y).toBeGreaterThan(before.y);
  const frames = page.locator('.react-flow__node-frame');
  await expect
    .poll(async () => {
      const a = await frames.nth(0).boundingBox();
      const b = await frames.nth(1).boundingBox();
      return !!a && !!b && (a.y + a.height <= b.y || b.y + b.height <= a.y);
    })
    .toBe(true);
});

test('a note that grows inside a frame pushes the note below it in that frame down, and the frame holds both', async ({ page, request }) => {
  const { canvasId, ids, headers, saved } = await canvasWith(page, request, 'E2E Rules in frame', [['Scope frozen', 0, 0], ['Build', 0, 140], ['Ship', 400, 0]]);
  const [scope, build, ship] = ids as [string, string, string];
  await request.post(`/api/v1/canvases/${canvasId}/groups`, { headers, data: { noteIds: [scope, build, ship], title: 'Dates' } });
  await expect(page.locator('.react-flow__node-frame')).toHaveCount(1);
  const before = { build: await saved(build), ship: await saved(ship) };
  await page.locator(`.react-flow__node[data-id="${scope}"] .cm-content`).click();
  await page.keyboard.press('End');
  for (let i = 0; i < 8; i++) await page.keyboard.press('Enter');
  await page.keyboard.type('more');
  await expect.poll(async () => (await saved(build)).y).toBeGreaterThan(before.build.y);
  expect(await saved(ship)).toEqual(before.ship);
  await expect
    .poll(async () => {
      const a = await page.locator(`.react-flow__node[data-id="${scope}"]`).boundingBox();
      const b = await page.locator(`.react-flow__node[data-id="${build}"]`).boundingBox();
      const f = await page.locator('.react-flow__node-frame').boundingBox();
      return !!a && !!b && !!f && a.y + a.height <= b.y && b.y + b.height <= f.y + f.height;
    })
    .toBe(true);
});
