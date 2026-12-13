// Canvas notes (canvas/CanvasNode.tsx): a whole canvas as a note of its own. Make one from the toolbar, go in through its
// glass and back, take it out (a plain note naming it stays) and undo; someone who can't open it sees a lock.

import { expect, test } from './test.ts';
import { newCanvas, pageAs, sharedCanvas, stateOf } from './people.ts';

test.use({ storageState: stateOf('ann') });

test('make one, go in and back, take it out and undo', async ({ page }) => {
  await page.goto('/');
  await newCanvas(page, 'E2E Canvas notes');
  const outer = /\/c\/([^/?#]+)/.exec(page.url())![1]!;
  await page.getByRole('button', { name: 'Canvas note', exact: true }).click();
  const note = page.locator('.react-flow__node').filter({ has: page.locator('.lk-canvas-note') });
  await expect(note).toHaveCount(1);
  await expect(note.locator('.lk-node-title')).toHaveText('Untitled Canvas');
  // The new canvas sits under this one in Projects
  await expect(page.getByRole('link', { name: /^Untitled Canvas/ })).toBeVisible();

  await note.getByRole('button', { name: 'Go into Untitled Canvas' }).click();
  await expect(page).not.toHaveURL(new RegExp(`/c/${outer}`));
  await expect(page.getByRole('banner').getByRole('button', { name: 'E2E Canvas notes' })).toBeVisible();
  await page.getByRole('banner').getByRole('button', { name: 'E2E Canvas notes' }).click();
  await expect(page).toHaveURL(new RegExp(`/c/${outer}`));

  await note.getByRole('button', { name: 'Canvas note menu' }).click();
  await page.getByRole('menuitem', { name: 'Take out' }).click();
  await expect(page.getByRole('group', { name: 'Note: Untitled Canvas' })).toBeVisible();
  await expect(page.locator('.lk-canvas-note')).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo (⌘Z)' }).click();
  await expect(page.locator('.lk-canvas-note')).toHaveCount(1);
});

test('someone who can’t open the canvas sees a lock and nothing of it', async ({ page, browser }) => {
  await page.goto('/');
  const bea = await pageAs(browser, 'bea');
  await bea.goto('/');
  const token = await page.evaluate(async () => ((await (await fetch('/api/tokens', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'E2E Canvas note' }) })).json()) as { token: string }).token);
  const headers = { authorization: `Bearer ${token}` };
  const secret = ((await (await page.request.post('/api/v1/canvases', { headers, data: { title: 'Ann secret' } })).json()) as { id: string }).id;
  // A hosted canvas holds Ann's own canvas, which never leaves her computer
  const outer = await sharedCanvas(page, bea, `E2E Canvas note shared ${Date.now()}`);
  await page.goto(`/c/${outer}`);
  expect((await page.request.post(`/api/v1/canvases/${outer}/canvas-notes`, { headers, data: { canvas: secret, x: 0, y: 0 } })).status()).toBe(201);
  await expect(page.locator('.lk-canvas-note .lk-node-title')).toHaveText('Ann secret');

  await bea.goto(`/c/${outer}`);
  const glass = bea.locator('.lk-canvas-note-glass');
  await expect(glass).toHaveAttribute('aria-label', "A canvas you can't open");
  await expect(glass).toHaveAttribute('aria-disabled', 'true');
  await expect(bea.locator('.lk-canvas-note')).not.toContainText('Ann secret');
  await glass.dispatchEvent('click');
  await expect(bea).toHaveURL(new RegExp(`/c/${outer}`));
});
