// Bugs in coming back: the view you left isn't the view you get, and a canvas that's gone offers no way back.

import { expect, test } from './test.ts';
import { stateOf } from './people.ts';
import { addInside, canvasWith, json, settled } from './break-glass-helpers.ts';

test.use({ storageState: stateOf('ann') });

test('coming back shows the lens on a later page of its note', async ({ page, request }) => {
  const { id, note, auth } = await canvasWith(page, request, 'Glass pages', 'First page\n\n<!-- page -->\n\n```mermaid\nflowchart LR\n  a[Pay] --> b[Ship]\n```\n');
  const inner = await json<{ id: string }>(page, '/api/canvases', 'POST', { title: 'Pages inner' });
  expect((await request.patch(`/api/v1/canvases/${id}/notes/${note}/shapes/a`, { headers: auth, data: { canvas: inner.body.id } })).status()).toBe(200);
  // Pages draw stacked: the lens on page 2 is in view with page 1
  await expect(page.locator('.lk-page-break')).toHaveText('Page 2');
  await expect(page.locator('.lk-lens')).toHaveAttribute('data-state', 'open');
  await page.locator('.lk-lens-host').click();
  await expect(page).toHaveURL(new RegExp(inner.body.id));
  await settled(page);
  await page.locator('.lk-lens-back').click();
  await expect(page).toHaveURL(new RegExp(id));
  await settled(page);
  await expect(page.locator('.lk-lens')).toBeVisible();
});

test('going into a canvas trashed a moment ago leaves a way back on the page', async ({ page, request }) => {
  // Outline asks already on their way would still answer "gone": let them finish first
  let asking = 0;
  const isAsk = (url: string) => url.includes('/api/canvas-outlines');
  page.on('request', (r) => void (isAsk(r.url()) && asking++));
  page.on('requestfinished', (r) => void (isAsk(r.url()) && asking--));
  page.on('requestfailed', (r) => void (isAsk(r.url()) && asking--));
  await canvasWith(page, request, 'Glass trashed race');
  await addInside(page);
  const inner = (await page.locator('.lk-lens').getAttribute('data-canvas'))!;
  await expect.poll(() => asking).toBe(0);
  // The lens can't hear yet: on a busy machine the outline event beats the click, and a lens that knows says so instead of going in
  await page.route('**/api/canvas-outlines**', () => {});
  await json(page, `/api/canvases/${inner}`, 'DELETE');
  await page.locator('.lk-lens-host').click();
  await expect(page).toHaveURL(new RegExp(inner));
  await expect(page.getByText('Canvas not found.')).toBeVisible();
  await settled(page);
  const main = page.locator('.shell-page > main');
  await expect(main.getByRole('button', { name: 'Go back' })).toBeVisible({ timeout: 3000 });
});
