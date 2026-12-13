// Bugs for keyboard users: focus falls to the page's top when going out, when a slow canvas arrives, when a popover closes and when the glass repaints.

import { expect, test } from './test.ts';
import { stateOf } from './people.ts';
import { addInside, canvasWith, json, settled } from './break-glass-helpers.ts';

test.use({ storageState: stateOf('ann') });

/** Lenses on the diagram shown, not on the copy of the one before, fading out over it (Mermaid.tsx `fadeOut`). */
const LENS = '.mermaid .lk-lens';

test('the keyboard comes back to the lens it went in by', async ({ page, request }) => {
  await canvasWith(page, request, 'Glass focus out');
  await addInside(page);
  await page.locator(LENS).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.lk-lens-back')).toBeVisible();
  await settled(page);
  await page.locator('.lk-lens-back').press('Enter');
  await expect(page.locator(LENS)).toBeVisible();
  await settled(page);
  expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe('BODY');
});

test('a slow canvas still takes the focus on the way in', async ({ page, request }) => {
  const held: (() => void)[] = [];
  let slow = false;
  await page.routeWebSocket(/\/collab/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((m) => server.send(m));
    server.onMessage((m) => {
      if (slow) held.push(() => ws.send(m));
      else ws.send(m);
    });
  });
  const { id } = await canvasWith(page, request, 'Glass slow focus');
  await addInside(page);
  slow = true;
  await page.locator('.lk-lens-host').click();
  await expect(page).not.toHaveURL(new RegExp(id));
  // The move runs its course (past WAIT_MS) on the page still loading: the copy of the old page comes and goes
  await expect(page.locator('.lk-lens-ghost')).toHaveCount(1);
  await expect(page.locator('.lk-lens-ghost')).toHaveCount(0, { timeout: 15_000 });
  slow = false;
  for (const f of held.splice(0)) f();
  await settled(page);
  await expect(page.locator('.lk-lens-back')).toBeVisible();
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('MAIN');
});

test('Esc on the popover opened from ⋯ gives the focus back to ⋯', async ({ page, request }) => {
  await canvasWith(page, request, 'Glass keys more');
  await addInside(page);
  await page.locator('.lk-glass-more').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.dg-pop')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.dg-pop')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).not.toBe('BODY');
});

test('⋯ keeps the focus when what the lens shows changes', async ({ page, request }) => {
  const { auth } = await canvasWith(page, request, 'Glass more focus');
  await addInside(page);
  const inner = (await page.locator(LENS).getAttribute('data-canvas'))!;
  await page.locator('.lk-glass-more').focus();
  await expect(page.locator('.lk-glass-more')).toBeFocused();
  await request.post(`/api/v1/canvases/${inner}/notes`, { headers: auth, data: { text: 'Inside', x: 0, y: 0 } });
  await expect(page.locator(`${LENS} .lk-glass-note`)).toHaveCount(1, { timeout: 15_000 });
  await expect(page.locator('.lk-glass-more')).toBeFocused();
});

test('a lens keeps the focus when the diagram’s text changes', async ({ page, request }) => {
  const { id, note, auth } = await canvasWith(page, request, 'Glass text focus');
  await addInside(page);
  await page.locator(LENS).focus();
  // Marked, to see the lens painted anew
  await page.locator(LENS).evaluate((el) => el.setAttribute('data-before', ''));
  await request.patch(`/api/v1/canvases/${id}/notes/${note}/shapes/b`, { headers: auth, data: { state: 'done' } });
  await expect(page.locator('.lk-track-state')).toHaveCount(1, { timeout: 10_000 });
  await expect(page.locator(`${LENS}[data-before]`)).toHaveCount(0, { timeout: 10_000 });
  await expect(page.locator(LENS)).toBeFocused();
});

test('with two shapes on one canvas, the focus stays on the lens it was on', async ({ page, request }) => {
  const { id: outer, note, auth } = await canvasWith(page, request, 'Glass same');
  const inner = await json<{ id: string }>(page, '/api/canvases', 'POST', { title: 'Same inner' });
  await request.patch(`/api/v1/canvases/${outer}/notes/${note}/shapes/a`, { headers: auth, data: { canvas: inner.body.id } });
  await request.patch(`/api/v1/canvases/${outer}/notes/${note}/shapes/b`, { headers: auth, data: { canvas: inner.body.id } });
  await expect(page.locator(`${LENS}[data-state="open"]`)).toHaveCount(2);
  await page.locator(`${LENS}[data-shape="a"]`).focus();
  await request.post(`/api/v1/canvases/${inner.body.id}/notes`, { headers: auth, data: { text: 'Inside', x: 0, y: 0 } });
  await expect(page.locator(`${LENS}[data-shape="a"] .lk-glass-note`)).toHaveCount(1, { timeout: 15_000 });
  await expect(page.locator(`${LENS}[data-shape="a"]`)).toBeFocused();
});
