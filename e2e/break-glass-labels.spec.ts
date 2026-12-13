// Bugs in how a holder's label and its lines are read: withGlassRoom and the new canvas's title.

import { expect, test } from './test.ts';
import { rewriteNote, stateOf } from './people.ts';
import { addInside, canvasWith, fence, json, shape } from './break-glass-helpers.ts';

test.use({ storageState: stateOf('ann') });

test('a Markdown-string label still draws when its shape holds a canvas', async ({ page, request }) => {
  const { id, note, auth } = await canvasWith(page, request, 'Glass markdown', fence('flowchart LR\n  a["`**Bold** words`"] --> b[Ship]'));
  // Without a canvas it draws, bold and all
  await expect(page.locator('.mermaid svg strong').first()).toBeVisible();
  const inner = await json<{ id: string }>(page, '/api/canvases', 'POST', { title: 'Glass md inner' });
  expect((await request.patch(`/api/v1/canvases/${id}/notes/${note}/shapes/a`, { headers: auth, data: { canvas: inner.body.id } })).status()).toBe(200);
  await page.waitForTimeout(1500);
  await expect(page.locator('.mermaid-error, .mermaid-stale-msg')).toHaveCount(0);
  await expect(page.locator('.lk-lens')).toHaveCount(1);
});

test('a new canvas takes the shape’s name as it reads, not its source', async ({ page, request }) => {
  await canvasWith(page, request, 'Glass name', fence('flowchart LR\n  a["Say #quot;hi#quot; &amp; go"] --> b[Ship]'));
  await expect(page.locator('.mermaid g.node').first()).toContainText('Say "hi" & go');
  await page.locator('.mermaid g.node').first().click();
  await page.getByRole('button', { name: 'Add a canvas inside' }).click();
  await expect(page.locator('.lk-lens')).toHaveAttribute('aria-label', 'Go into Say "hi" & go');
});

test('a note moved into the canvas it holds draws a plain shape, not a tall empty box', async ({ page, request }) => {
  const { id: outer, note, auth } = await canvasWith(page, request, 'Glass self move');
  await addInside(page);
  const inner = (await page.locator('.lk-lens').getAttribute('data-canvas'))!;
  await page.waitForTimeout(1500);
  expect((await request.post(`/api/v1/canvases/${outer}/notes/${note}/move`, { headers: auth, data: { toCanvasId: inner } })).status()).toBeLessThan(300);
  await page.goto(`/c/${inner}`);
  await expect(page.locator('.mermaid svg')).toBeVisible();
  await page.waitForTimeout(600);
  await expect(page.locator('.lk-lens')).toHaveCount(0);
  expect((await shape(page, 'Pay').boundingBox())!.height).toBeLessThan(70);
});

test('two canvas lines for one shape make one lens', async ({ page, request }) => {
  const { id, note, auth } = await canvasWith(page, request, 'Glass twice');
  const a = await json<{ id: string }>(page, '/api/canvases', 'POST', { title: 'Twice A' });
  const b = await json<{ id: string }>(page, '/api/canvases', 'POST', { title: 'Twice B' });
  expect((await rewriteNote(request, auth, id, note, fence(`flowchart LR\n  a[Pay] --> b[Ship]\n  %% lanka a: canvas ${a.body.id}\n  %% lanka a: canvas ${b.body.id}`))).status()).toBe(200);
  await expect(page.locator('.lk-lens').first()).toHaveAttribute('data-state', 'open');
  await page.waitForTimeout(800);
  await expect(page.locator('.lk-lens')).toHaveCount(1);
});
