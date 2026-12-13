// Canvas editing: a new canvas, a note typed in Markdown, kept after a reload, deleted and restored; Esc and suggestions.

import { expect, test } from './test.ts';
import { addNote, newCanvas, recentlyDeleted, stateOf } from './people.ts';

test.use({ storageState: stateOf('ann') });

test('write a note and find it again after a reload', async ({ page }) => {
  await page.goto('/');
  await newCanvas(page, 'E2E Notes');
  await expect(page.getByRole('textbox', { name: 'Canvas title' })).toHaveValue('E2E Notes');
  await addNote(page, '# Launch checklist\n\nWrite the **browser tests**');

  const note = page.getByRole('group', { name: 'Note: Launch checklist' });
  await expect(note.getByRole('heading', { name: 'Launch checklist' })).toBeVisible();
  await expect(note.locator('strong')).toHaveText('browser tests');

  await page.reload();
  await expect(page.getByRole('group', { name: 'Note: Launch checklist' }).locator('strong')).toHaveText('browser tests');
});

test('a deleted note comes back from the Deleted window', async ({ page }) => {
  await page.goto('/');
  await newCanvas(page, 'E2E Deleted');
  await addNote(page, 'Short-lived note');
  // Saved 1 s after the last change; a note deleted before its first save isn't listed (Undo brings it back)
  await page.waitForTimeout(1500);
  const note = page.getByRole('group', { name: 'Note: Short-lived note' });
  await note.locator('.lk-node-title').click();
  await page.keyboard.press('Delete');
  await expect(note).toHaveCount(0);

  // Deleted notes wait in Changes → ⋯ → Recently deleted
  await (await recentlyDeleted(page)).getByRole('button', { name: 'Restore' }).click();
  await expect(page.getByRole('group', { name: 'Note: Short-lived note' })).toBeVisible();
});

test('Esc closes the suggestions first, then the editor', async ({ page }) => {
  await page.goto('/');
  await newCanvas(page, 'E2E Suggestions');
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  const editor = page.locator('.cm-content[contenteditable="true"]');
  await expect(editor).toBeFocused();
  // The @ list offers the note's own variables
  await page.keyboard.type('@rate = 2');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Rate: @ra');
  await expect(page.getByRole('listbox')).toContainText('@rate');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await expect(editor).toBeFocused();
  await page.keyboard.type('t');
  await expect(page.getByRole('option', { name: /@rate/ })).toBeVisible();
  // CodeMirror ignores keys for 75 ms after the list opens (interactionDelay)
  await page.waitForTimeout(150);
  await page.keyboard.press('Enter');
  await expect(editor).toContainText('Rate: @rate');
  await page.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);
  await expect(page.getByRole('group', { name: /^Note: @rate = 2/ })).toBeVisible();
});
