// A note's header: the facts stay where they are when the hover tools appear, at any width they fit in.

import { expect, test } from './test.ts';
import { ANN, newCanvas, stateOf } from './people.ts';

test.use({ storageState: stateOf('ann'), viewport: { width: 1600, height: 1500 } });

test('the facts never move when the tools appear', async ({ page, request }) => {
  await page.goto('/');
  await newCanvas(page, 'Header widths');
  const canvasId = /\/c\/([^/?#]+)/.exec(page.url())![1]!;
  const { token } = await page.evaluate(async () => (await (await fetch('/api/tokens', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Header test' }) })).json()) as { token: string });
  const headers = { authorization: `Bearer ${token}` };
  const widths = Array.from({ length: 12 }, (_, i) => 345 + i * 5);
  const ids: string[] = [];
  for (const [i, w] of widths.entries()) {
    // Rows close enough that every note is on screen: the pointer can't rest on one below the window
    const made = await request.post(`/api/v1/canvases/${canvasId}/notes`, { headers, data: { text: '# Orders API\nA note.', x: (i % 2) * 440, y: Math.floor(i / 2) * 120, w } });
    const { id } = (await made.json()) as { id: string };
    await request.patch(`/api/v1/canvases/${canvasId}/notes/${id}`, { headers, data: { state: 'in-progress', owner: ANN.name, due: '2030-01-15', priority: 'high', estimate: 3 } });
    ids.push(id);
  }
  await page.goto(`/c/${canvasId}`);
  for (const id of ids) {
    const note = page.locator(`.react-flow__node[data-id="${id}"]`);
    const facts = note.locator('.lk-node-meta');
    await facts.waitFor();
    await page.mouse.move(5, 5);
    await expect(note.locator('.lk-node-tools button').first()).toBeHidden();
    const before = (await facts.boundingBox())!;
    await expect(note.locator('.cm-line').first()).toBeInViewport({ ratio: 0.8 });
    await note.locator('.cm-line').first().hover();
    await expect(note.locator('.lk-node-tools button').first()).toBeVisible();
    await page.waitForTimeout(80);
    expect(await facts.boundingBox()).toEqual(before);
  }
});

test('an estimate takes hours or days', async ({ page, request }) => {
  await page.goto('/');
  await newCanvas(page, 'Hours and days');
  const canvasId = /\/c\/([^/?#]+)/.exec(page.url())![1]!;
  const { token } = await page.evaluate(async () => (await (await fetch('/api/tokens', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Estimate test' }) })).json()) as { token: string });
  const made = await request.post(`/api/v1/canvases/${canvasId}/notes`, { headers: { authorization: `Bearer ${token}` }, data: { text: '# Pay\nA note.', x: 0, y: 0, w: 300 } });
  const { id } = (await made.json()) as { id: string };
  await page.reload();
  await page.locator(`.react-flow__node[data-id="${id}"]`).locator('.lk-node-title').click();
  await page.keyboard.press('s');
  const menu = page.getByRole('dialog', { name: 'Track this note' });
  await menu.getByText('Priority, estimate and more').click();
  const estimate = menu.getByLabel('Estimate', { exact: true });
  await estimate.fill('4h');
  await estimate.press('Enter');
  await expect(estimate).toHaveValue('4 h');
  await estimate.fill('2d');
  await estimate.press('Enter');
  await expect(estimate).toHaveValue('2 d');
  await estimate.fill('3');
  await estimate.press('Enter');
  await expect(estimate).toHaveValue('3 d');
  await estimate.fill('soon');
  await estimate.press('Enter');
  await expect(estimate).toHaveValue('3 d');
});
