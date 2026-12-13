// A canvas inside a shape: the shape as frosted glass, going in with the camera and back out, Back and Forward, the trash, rings of canvases, reduced motion and the keyboard.

import type { APIRequestContext, Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { newCanvas, pageAs, rewriteNote, stateOf } from './people.ts';

test.use({ storageState: stateOf('ann') });

// Shards share the CPUs: these specs get triple time
test.beforeEach(() => test.slow());

const FLOW = 'Spec\n\n```mermaid\nflowchart LR\n  a[Pay] --> b[Ship]\n```\n';

async function tokenOf(page: Page) {
  const token = await page.evaluate(async () => {
    const res = await fetch('/api/tokens', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: `E2E lens ${Math.random()}` }) });
    return ((await res.json()) as { token: string }).token;
  });
  return { authorization: `Bearer ${token}` };
}

const idOf = (page: Page) => /\/c\/([^/?#]+)/.exec(page.url())![1]!;

/** A new canvas with one flowchart note, open in the page. */
async function canvasWithFlow(page: Page, request: APIRequestContext, title: string) {
  await page.goto('/');
  const auth = await tokenOf(page);
  await newCanvas(page, title);
  const id = idOf(page);
  const made = await request.post(`/api/v1/canvases/${id}/notes`, { headers: auth, data: { text: FLOW, x: 40, y: 160 } });
  const note = ((await made.json()) as { id: string }).id;
  await expect(page.locator('.mermaid svg')).toBeVisible();
  return { id, note, auth };
}

const shape = (page: Page, name: string) => page.locator('.mermaid g.node', { hasText: name }).first();

async function addInside(page: Page, name = 'Pay') {
  await shape(page, name).click();
  await page.getByRole('button', { name: 'Add a canvas inside' }).click();
  await expect(page.locator('.lk-lens')).toHaveAttribute('data-state', 'open');
  await page.keyboard.press('Escape');
  await expect(page.locator('.dg-pop')).toHaveCount(0);
}

const settled = async (page: Page) => {
  await expect(page.locator('.lk-lens-ghost')).toHaveCount(0);
  await expect(page.locator('.shell-page')).not.toHaveClass(/is-lens-moving/);
  await expect(page.locator('.shell-page > main')).toHaveCSS('opacity', '1');
};

test('a shape holds a canvas: add it, go in with the camera, come back to the same view', async ({ page, request }) => {
  const { id: outer, auth } = await canvasWithFlow(page, request, 'E2E Lens outer');
  await addInside(page);
  const lens = page.locator('.lk-lens');
  // Named after the shape, in the same project
  await expect(lens).toHaveAttribute('aria-label', 'Go into Pay');
  const before = await page.locator('.react-flow__viewport').getAttribute('style');

  await page.locator('.lk-lens-host').click();
  await expect(page).not.toHaveURL(new RegExp(outer));
  const inner = idOf(page);
  await expect(page.getByRole('banner').getByRole('textbox')).toHaveValue('Pay');
  await settled(page);
  const back = page.getByRole('banner').getByRole('button', { name: 'E2E Lens outer' });
  await expect(back).toBeVisible();

  // Filling it from an agent: the outer lens shows it when we return
  const made = await request.post(`/api/v1/canvases/${inner}/notes`, { headers: auth, data: { text: 'Inside', x: 0, y: 0 } });
  const madeId = ((await made.json()) as { id: string }).id;
  await request.patch(`/api/v1/canvases/${inner}/notes/${madeId}`, { headers: auth, data: { state: 'done' } });

  await back.click();
  await expect(page).toHaveURL(new RegExp(outer));
  await settled(page);
  await expect(page.locator('.react-flow__viewport')).toHaveAttribute('style', before!);
  await expect(page.locator('.lk-lens .lk-glass-note')).toHaveCount(1);
  await expect(page.locator('.lk-lens .lk-glass-done')).toHaveCount(1);
  await expect(lens).toHaveAttribute('aria-label', 'Go into Pay: 1 of 1 done');
});

test('a copy of the page stays at once, and fades over to the new page', async ({ page, request }) => {
  await canvasWithFlow(page, request, 'E2E Lens move');
  await addInside(page);
  await page.locator('.lk-lens-host').click();
  const seen = await page.evaluate(() => {
    const ghost = document.querySelector('.lk-lens-ghost');
    return { ghost: !!ghost, hidden: ghost?.getAttribute('aria-hidden'), inert: (ghost as HTMLElement | null)?.inert };
  });
  expect(seen).toEqual({ ghost: true, hidden: 'true', inert: true });
  // Only opacity moves
  const faded = await page.evaluate(async () => {
    const inner = document.querySelector('.lk-lens-ghost')?.firstElementChild;
    for (let i = 0; i < 300 && inner?.isConnected; i++) {
      const frames = inner.getAnimations().flatMap((a) => (a.effect as KeyframeEffect).getKeyframes());
      if (frames.length) return frames.every((f) => f.opacity !== undefined && !f.transform);
      await new Promise((r) => setTimeout(r, 10));
    }
    return false;
  });
  expect(faded).toBe(true);
  await settled(page);
  // Nothing left behind: focus is on the page, and no doubled ids from the copy
  await expect(page.locator('.lk-lens-ghost')).toHaveCount(0);
  await expect(page.locator('.shell-page > main')).toHaveCount(1);
});

test('Back and Forward go through the lens too', async ({ page, request }) => {
  const { id: outer } = await canvasWithFlow(page, request, 'E2E Lens history');
  await addInside(page);
  await page.locator('.lk-lens-host').click();
  await expect(page).not.toHaveURL(new RegExp(outer));
  const inner = idOf(page);
  await settled(page);

  await page.goBack();
  await expect(page).toHaveURL(new RegExp(outer));
  await settled(page);
  await expect(page.locator('.lk-lens')).toBeVisible();
  // Back doesn't stay on the way: this canvas has nothing around it
  await expect(page.locator('.lk-lens-back')).toHaveCount(0);

  await page.goForward();
  await expect(page).toHaveURL(new RegExp(inner));
  await settled(page);
  await expect(page.locator('.lk-lens-back')).toBeVisible();
});

test('a link straight to the inner canvas still shows the way out, and a reload keeps it', async ({ page, request, browser }) => {
  const { id: outer } = await canvasWithFlow(page, request, 'E2E Lens deep');
  await addInside(page);
  await page.locator('.lk-lens-host').click();
  await expect(page).not.toHaveURL(new RegExp(outer));
  const inner = idOf(page);
  await settled(page);
  await page.reload();
  await expect(page.locator('.lk-lens-back')).toHaveText('E2E Lens deep');

  const fresh = await pageAs(browser, 'ann');
  await fresh.goto(`/c/${inner}`);
  const out = fresh.locator('.lk-lens-back');
  await expect(out).toHaveText('E2E Lens deep');
  await out.click();
  await expect(fresh).toHaveURL(new RegExp(outer));
  await settled(fresh);
});

test('a canvas in the trash shows as gone, says so, and comes back', async ({ page, request }) => {
  const { id: outer } = await canvasWithFlow(page, request, 'E2E Lens trash');
  await addInside(page);
  const lens = page.locator('.lk-lens');
  const inner = await lens.getAttribute('data-canvas');
  expect((await page.evaluate((id) => fetch(`/api/canvases/${id}`, { method: 'DELETE' }).then((r) => r.status), inner)) < 300).toBe(true);
  await expect(lens).toHaveAttribute('data-state', 'gone');
  await page.locator('.lk-lens-host').click();
  await expect(page).toHaveURL(new RegExp(outer));
  await expect(page.locator('.dg-hint')).toContainText('in the trash');
  // Taking it out of the shape leaves a plain shape
  await shape(page, 'Pay').hover();
  await page.locator('.lk-glass-more').click();
  await page.getByRole('button', { name: 'Take out' }).click();
  await expect(lens).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.evaluate((id) => fetch(`/api/trash/${encodeURIComponent(id!)}/restore`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }), inner);
});

test('a ring of canvases can be walked without end, and a canvas never shows inside itself', async ({ page, request }) => {
  const { id: outer, note, auth } = await canvasWithFlow(page, request, 'E2E Lens ring');
  await addInside(page);
  await page.locator('.lk-lens-host').click();
  await expect(page).not.toHaveURL(new RegExp(outer));
  const inner = idOf(page);
  await settled(page);
  // The inner canvas holds the outer one
  const made = await request.post(`/api/v1/canvases/${inner}/notes`, { headers: auth, data: { text: FLOW, x: 40, y: 160 } });
  const innerNote = ((await made.json()) as { id: string }).id;
  expect((await request.patch(`/api/v1/canvases/${inner}/notes/${innerNote}/shapes/b`, { headers: auth, data: { canvas: outer } })).status()).toBe(200);
  for (const want of [outer, inner, outer]) {
    const glass = page.locator('.lk-lens');
    await expect(glass).toHaveAttribute('data-state', 'open');
    await page.locator('.lk-lens-host').click();
    await expect(page).toHaveURL(new RegExp(want));
    await settled(page);
  }
  const steps = await page.evaluate(() => JSON.parse(sessionStorage.getItem('lanka.lensTrail') ?? '[]') as unknown[]);
  expect(steps.length).toBeLessThanOrEqual(2);

  // By hand, in the text: a shape naming its own canvas gets no lens
  await request.patch(`/api/v1/canvases/${inner}/notes/${innerNote}/shapes/b`, { headers: auth, data: { canvas: null } });
  const self = `Spec\n\n\`\`\`mermaid\nflowchart LR\n  a[Pay] --> b[Ship]\n  %% lanka b: canvas ${outer}\n\`\`\`\n`;
  expect((await rewriteNote(request, auth, outer, note, self)).status()).toBe(200);
  await page.goto(`/c/${outer}`);
  await expect(page.locator('.mermaid svg')).toBeVisible();
  await expect(page.locator('.lk-lens[data-canvas="' + outer + '"]')).toHaveCount(0);
});

test('the keyboard reaches a lens and goes in; a click on it never opens the shape’s popover', async ({ page, request }) => {
  const { id: outer } = await canvasWithFlow(page, request, 'E2E Lens keys');
  await addInside(page);
  const lens = page.locator('.lk-lens');
  await lens.focus();
  await expect(lens).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).not.toHaveURL(new RegExp(outer));
  await settled(page);
  await expect(page.locator('.dg-pop')).toHaveCount(0);
  await expect(page.locator('.shell-page > main')).toBeFocused();
  await page.locator('.lk-lens-back').press('Enter');
  await expect(page).toHaveURL(new RegExp(outer));
  await settled(page);
  await expect(page.locator('.dg-pop')).toHaveCount(0);
});

test('reduced motion keeps the fade and drops the camera', async ({ page, request }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await canvasWithFlow(page, request, 'E2E Lens plain');
  await addInside(page);
  await page.locator('.lk-lens-host').click();
  const moved = await page.evaluate(() =>
    document
      .querySelector('.lk-lens-ghost')
      ?.firstElementChild?.getAnimations()
      .flatMap((a) => (a.effect as KeyframeEffect).getKeyframes())
      .some((f) => f.transform && f.transform !== 'none'),
  );
  expect(moved).toBe(false);
  await settled(page);
  await expect(page.locator('.lk-lens-back')).toBeVisible();
});

test('glass shapes get room in the layout, keep their words on top, and a drag still draws an arrow', async ({ page, request }) => {
  const { id: outer, note, auth } = await canvasWithFlow(page, request, 'E2E Lens room');
  const a = (await page.evaluate(() => fetch('/api/canvases', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Lens A' }) }).then((r) => r.json()))) as { id: string };
  const b = (await page.evaluate(() => fetch('/api/canvases', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Lens B' }) }).then((r) => r.json()))) as { id: string };
  expect((await request.patch(`/api/v1/canvases/${outer}/notes/${note}/shapes/a`, { headers: auth, data: { canvas: a.id } })).status()).toBe(200);
  expect((await request.patch(`/api/v1/canvases/${outer}/notes/${note}/shapes/b`, { headers: auth, data: { canvas: b.id } })).status()).toBe(200);
  const lenses = page.locator('.lk-lens');
  await expect(lenses).toHaveCount(2);
  await expect(lenses.first()).toHaveAttribute('data-state', 'open');
  await expect(lenses.last()).toHaveAttribute('data-state', 'open');
  // The shapes glide to their new places first: measure once they stand still
  const boxes = async () => [await lenses.first().boundingBox(), await lenses.last().boundingBox()] as const;
  let last: Awaited<ReturnType<typeof boxes>>;
  await expect
    .poll(async () => {
      const previous = last;
      last = await boxes();
      return !!last[0] && !!last[1] && JSON.stringify(last) === JSON.stringify(previous);
    }, { intervals: [300] })
    .toBe(true);
  const [one, two] = last!;
  if (!one || !two) throw new Error('Missing canvas lens');
  expect(one.height).toBeGreaterThan(90);
  expect(Math.abs(one.x - two.x) + Math.abs(one.y - two.y)).toBeGreaterThan(one.width * 0.9);
  // The text keeps the name as written: the room is only in the drawing
  const read = (await (await request.get(`/api/v1/canvases/${outer}`, { headers: auth })).json()) as { notes: { text: string }[] };
  expect(read.notes[0]!.text).not.toContain('nbsp');
  await expect(shape(page, 'Pay')).toContainText('Pay');
  const svg = (await page.locator('.mermaid svg').boundingBox())!;
  for (const b2 of [one, two]) expect(b2.y + b2.height).toBeLessThanOrEqual(svg.y + svg.height + 1);
  // A drag from the glass to empty space offers a new shape, as from any shape, and goes nowhere
  await page.mouse.move(one.x + one.width / 2, one.y + one.height / 2);
  await page.mouse.down();
  await page.mouse.move(one.x + one.width / 2 + 40, one.y + one.height + 60, { steps: 5 });
  await page.mouse.move(one.x + one.width / 2 + 60, one.y + one.height + 110, { steps: 5 });
  await page.mouse.up();
  await expect(page).toHaveURL(new RegExp(outer));
  await expect(page.locator('.dg-pop')).toBeVisible();
});

test('a double click on the glass goes in once, and makes no note on the canvas it lands on', async ({ page, request }) => {
  const { id: outer, auth } = await canvasWithFlow(page, request, 'E2E Lens double');
  await addInside(page);
  await page.locator('.lk-lens-host').dblclick();
  await expect(page).not.toHaveURL(new RegExp(outer));
  const inner = idOf(page);
  await settled(page);
  const read = (await (await request.get(`/api/v1/canvases/${inner}`, { headers: auth })).json()) as { notes: unknown[] };
  expect(read.notes).toHaveLength(0);
  await expect(page.locator('.react-flow__node')).toHaveCount(0);
  await expect(page.locator('.cm-content')).toHaveCount(0);
});

test('going somewhere else during the move leaves nothing behind', async ({ page, request }) => {
  const { id: outer } = await canvasWithFlow(page, request, 'E2E Lens leave');
  await addInside(page);
  const projects = page.getByRole('navigation', { name: 'Canvases' });
  await page.locator('.lk-lens-host').click();
  await projects.getByRole('link', { name: / overview$/ }).first().click();
  await expect(page).toHaveURL(/\/features/);
  await expect(page.locator('.lk-lens-ghost')).toHaveCount(0, { timeout: 4000 });
  await expect(page.locator('.shell-page')).not.toHaveClass(/is-lens-moving/);
  await expect(page.locator('.shell-page > main')).toHaveCSS('opacity', '1');
  await expect(page.locator('.shell-page > main')).toHaveCSS('pointer-events', 'auto');
  // And a lens straight after another
  await page.goto(`/c/${outer}`);
  await page.locator('.lk-lens-host').click();
  await expect(page).not.toHaveURL(new RegExp(outer));
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(outer));
  await settled(page);
  await page.locator('.lk-lens-host').click();
  await expect(page).not.toHaveURL(new RegExp(outer));
  await settled(page);
});

test('going in from a note being edited keeps the words and frees the note', async ({ page, request }) => {
  const { id: outer, auth } = await canvasWithFlow(page, request, 'E2E Lens editing');
  await addInside(page);
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  await page.locator('.cm-content[contenteditable="true"]').waitFor();
  await page.keyboard.type('Half a thought');
  await page.locator('.lk-lens-host').click();
  await expect(page).not.toHaveURL(new RegExp(outer));
  await settled(page);
  await expect
    .poll(async () => ((await (await request.get(`/api/v1/canvases/${outer}`, { headers: auth })).json()) as { notes: { text: string; editingBy?: unknown }[] }).notes.find((n) => n.text.includes('Half a thought'))?.editingBy ?? 'free', { timeout: 15_000 })
    .toBe('free');
});

test('a subgraph can hold a canvas too, and its popover offers it', async ({ page, request }) => {
  const { id: outer, note, auth } = await canvasWithFlow(page, request, 'E2E Lens subgraph');
  const text = 'Spec\n\n```mermaid\nflowchart LR\n  subgraph pay [Payments]\n    a[Card] --> b[Capture]\n  end\n  b --> c[Ship]\n```\n';
  expect((await rewriteNote(request, auth, outer, note, text)).status()).toBe(200);
  await page.locator('.mermaid g.cluster').first().locator('rect').first().click({ position: { x: 6, y: 6 } });
  await page.getByRole('button', { name: 'Add a canvas inside' }).click();
  const lens = page.locator('.lk-lens');
  await expect(lens).toHaveAttribute('data-shape', 'pay');
  await expect(lens).toHaveAttribute('aria-label', 'Go into Payments');
});

test('the note’s image export carries the lens, without an error', async ({ page, request }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await canvasWithFlow(page, request, 'E2E Lens export');
  await addInside(page);
  await page.getByRole('banner').getByRole('button', { name: 'Export' }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('menuitem', { name: /PNG/ }).click();
  expect((await download).suggestedFilename()).toMatch(/\.png$/);
  expect(errors).toEqual([]);
});

test('a saved legacy scale leaves the lens at native coordinates', async ({ page, request }) => {
  await canvasWithFlow(page, request, 'E2E Lens large');
  await addInside(page);
  await page.evaluate(() => {
    localStorage.setItem('lanka.uiScale', 'large');
  });
  await page.reload();
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ui-scale'))).toBe('');
  const lens = page.locator('.lk-lens');
  await expect(lens).toHaveAttribute('data-state', 'open');
  const from = page.url();
  await page.locator('.lk-lens-host').click();
  await expect.poll(() => page.url()).not.toBe(from);
  await settled(page);
});

test('in Projects an inner canvas sits under its holder, with a rim for its progress, and folds away', async ({ page, request }) => {
  const { id: outer, auth } = await canvasWithFlow(page, request, 'E2E Lens tree outer');
  await addInside(page);
  const inner = (await page.locator('.lk-lens').getAttribute('data-canvas'))!;
  const projects = page.getByRole('navigation', { name: 'Canvases' });
  const group = projects.getByRole('group', { name: 'Inside E2E Lens tree outer' });
  // The note around it saves within a moment or two, and the list follows
  await expect(group.getByRole('link', { name: /^Pay/ })).toBeVisible({ timeout: 15_000 });
  const made = await request.post(`/api/v1/canvases/${inner}/notes`, { headers: auth, data: { text: 'Inside', x: 0, y: 0 } });
  const note = ((await made.json()) as { id: string }).id;
  await request.patch(`/api/v1/canvases/${inner}/notes/${note}`, { headers: auth, data: { state: 'done' } });
  await request.post(`/api/v1/canvases/${inner}/notes`, { headers: auth, data: { text: 'Next', x: 0, y: 200 } }).then((r) => r.json()).then((n: { id: string }) => request.patch(`/api/v1/canvases/${inner}/notes/${n.id}`, { headers: auth, data: { state: 'planned' } }));
  await expect(group.getByRole('img', { name: '1 of 2 done' })).toBeVisible({ timeout: 15_000 });
  // Fold by its caret and by the keyboard; the link still goes to the outer canvas
  const parent = projects.getByRole('link', { name: /^E2E Lens tree outer/ });
  await expect(parent).toHaveAttribute('aria-expanded', 'true');
  await parent.locator('.row-caret').click();
  await expect(group).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(outer));
  await parent.focus();
  await page.keyboard.press('ArrowRight');
  await expect(group).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await expect(group).toHaveCount(0);
  // Folded, but open around the canvas you're on
  await page.goto(`/c/${inner}`);
  await expect(group.getByRole('link', { name: /^Pay/ })).toBeVisible();
});

test('inside, the page is framed in glass; the move is only what the compositor can run', async ({ page, request }) => {
  await canvasWithFlow(page, request, 'E2E Lens frame');
  await expect(page.locator('.lk-canvas')).not.toHaveClass(/is-inside/);
  await addInside(page);
  await page.locator('.lk-lens-host').click();
  await expect(page.locator('.shell-page > main')).toHaveCount(1);
  const props = await page.evaluate(() =>
    [...new Set([document.querySelector('.lk-lens-ghost > main'), document.querySelector('.shell-page > main')].flatMap((el) => el?.getAnimations() ?? []).flatMap((a) => (a.effect as KeyframeEffect).getKeyframes()).flatMap((f) => Object.keys(f)))].filter((k) => !['offset', 'computedOffset', 'easing', 'composite'].includes(k)),
  );
  expect(props.filter((k) => !['transform', 'opacity'].includes(k))).toEqual([]);
  await settled(page);
  await expect(page.locator('.lk-canvas')).toHaveClass(/is-inside/);
  expect(await page.locator('.lk-canvas').evaluate((el) => getComputedStyle(el, '::after').boxShadow)).toContain('inset');
  // The arrows of a canvas left behind don't run in its copy
  await page.locator('.lk-lens-back').click();
  const flowing = await page.evaluate(() => document.querySelector('.lk-lens-ghost')?.getAnimations({ subtree: true }).filter((a) => a instanceof CSSAnimation && a.playState === 'running').length ?? 0);
  expect(flowing).toBe(0);
  await settled(page);
});
