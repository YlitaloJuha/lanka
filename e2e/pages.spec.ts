// Note pages draw stacked (TextNode.tsx `PageBreak`): every page in view with a thin "Page N" line where it starts; a
// double-click edits the page it lands on, and a typed page line makes a new page when editing ends.

import { expect, test } from './test.ts';
import { newCanvas, stateOf } from './people.ts';

test.use({ storageState: stateOf('ann') });

test('every page shows; a double-click edits that page; a page line typed in makes another', async ({ page }) => {
  await page.goto('/');
  const token = await page.evaluate(async () => ((await (await fetch('/api/tokens', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'E2E Pages' }) })).json()) as { token: string }).token);
  await newCanvas(page, 'E2E Pages');
  const canvasId = /\/c\/([^/?#]+)/.exec(page.url())![1]!;
  const made = await page.request.post(`/api/v1/canvases/${canvasId}/notes`, { headers: { authorization: `Bearer ${token}` }, data: { text: '# Spec\n\nFirst page words.\n<!-- page -->\nSecond page words.', x: 0, y: 0, w: 420 } });
  expect(made.status()).toBe(201);
  const note = page.getByRole('group', { name: /^Note: Spec/ });
  await expect(note.locator('.lk-page')).toHaveCount(2);
  await expect(note.locator('.lk-page-break')).toHaveText(['Page 2']);
  await expect(note).toContainText('First page words.');
  await expect(note).toContainText('Second page words.');

  // The second page opens in the editor; the first stays formatted above it
  await note.getByText('Second page words.').dblclick();
  const editor = note.locator('.cm-content[contenteditable="true"]');
  await expect(editor).toBeFocused();
  await expect(editor).toContainText('Second page words.');
  await expect(editor).not.toContainText('First page words.');
  await expect(note.locator('.lk-page').first()).toContainText('First page words.');

  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type('\n<!-- page -->\nThird page words.');
  await note.getByRole('button', { name: 'Done' }).click();
  await expect(editor).toHaveCount(0);
  await expect(note.locator('.lk-page-break')).toHaveText(['Page 2', 'Page 3']);
  await expect(note.locator('.lk-page').nth(2)).toContainText('Third page words.');
});
