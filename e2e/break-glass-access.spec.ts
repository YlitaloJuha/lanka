// Bugs in what a lens and the way out know: a failed request is never asked again, the trail goes stale.

import { expect, test } from './test.ts';
import { stateOf } from './people.ts';
import { FLOW, addInside, canvasWith, goIn, json, shape } from './break-glass-helpers.ts';

test.use({ storageState: stateOf('ann') });

test('an outline request that failed is asked again, so the way out comes back', async ({ page, request }) => {
  await canvasWith(page, request, 'Glass retry');
  await addInside(page);
  await goIn(page);
  let fail = true;
  await page.route('**/api/canvas-outlines**', (route) => (fail ? route.abort() : route.continue()));
  await page.reload();
  await expect(page.locator('.react-flow')).toBeVisible();
  await page.waitForTimeout(1000);
  // The trail still says where it came from, and the frame shows; only the button is missing
  await expect(page.locator('.lk-canvas')).toHaveClass(/is-inside/);
  fail = false;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.locator('.lk-lens-back')).toBeVisible({ timeout: 8000 });
});

test('a canvas taken out of its shape shows no frame and no way back, whatever the tab remembers', async ({ page, request }) => {
  const { id: outer } = await canvasWith(page, request, 'Glass stale');
  await addInside(page);
  const inner = await goIn(page);
  // Leave by the address, so the trail stays
  await page.goto(`/c/${outer}`);
  await expect(page.locator('.lk-lens')).toHaveAttribute('data-state', 'open');
  await shape(page, 'Pay').hover();
  await page.locator('.lk-glass-more').click();
  await page.getByRole('button', { name: 'Take out' }).click();
  await expect(page.locator('.lk-lens')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await json<{ around: unknown[] }>(page, `/api/canvases/${inner}/around`, 'GET')).body.around.length, { timeout: 15_000 }).toBe(0);
  await page.locator(`a[href="/c/${inner}"]`).first().click();
  await expect(page).toHaveURL(new RegExp(inner));
  await page.waitForTimeout(800);
  await expect(page.locator('.lk-lens-back')).toHaveCount(0);
  await expect(page.locator('.lk-canvas')).not.toHaveClass(/is-inside/);
});

test('when the holder I came from is in the trash, the other holder is the way out', async ({ page, request }) => {
  const { id: a, auth } = await canvasWith(page, request, 'Glass holder C');
  await addInside(page);
  const inner = await goIn(page);
  const b = await json<{ id: string }>(page, '/api/canvases', 'POST', { title: 'Glass holder D' });
  const bNote = ((await (await request.post(`/api/v1/canvases/${b.body.id}/notes`, { headers: auth, data: { text: FLOW, x: 0, y: 0 } })).json()) as { id: string }).id;
  expect((await request.patch(`/api/v1/canvases/${b.body.id}/notes/${bNote}/shapes/a`, { headers: auth, data: { canvas: inner } })).status()).toBe(200);
  await expect.poll(async () => (await json<{ around: { id: string }[] }>(page, `/api/canvases/${inner}/around`, 'GET')).body.around.length, { timeout: 15_000 }).toBeGreaterThan(0);
  expect((await json(page, `/api/canvases/${a}`, 'DELETE')).status).toBeLessThan(300);
  // The server knows the way
  await expect.poll(async () => (await json<{ around: { title: string }[] }>(page, `/api/canvases/${inner}/around`, 'GET')).body.around.at(-1)?.title, { timeout: 15_000 }).toBe('Glass holder D');
  await page.reload();
  await expect(page.locator('.lk-lens-back')).toHaveText('Glass holder D');
});
