// Git chips (G4) against the fake GitHub: links to the linked repo in a note show their state, other links stay
// plain, an address pasted on the canvas becomes a note with its chip, and the board lists the note under "Mentioned in".

import { expect, test } from './test.ts';
import { addNote, newCanvas, pageAs } from './people.ts';
import { ownRepo } from './git-kit.ts';

test('links to the linked repo become chips, a pasted one a note, and the board knows the note', async ({ browser, request }) => {
  const ann = await pageAs(browser, 'ann');
  await ann.goto('/');
  const own = await ownRepo(ann, request, 'Git chips');
  const id = own.project;
  await own.link('github_pat_activity');
  await ann.reload();

  await newCanvas(ann, 'E2E Chips', own.name);
  await addNote(ann, `Styles: ${own.html}/pull/12 then ${own.html}/pull/7 elsewhere https://github.com/bea/demo/pull/12`);
  const note = ann.locator('.lk-node').filter({ hasText: 'Styles:' });
  const open = note.locator('a.lk-repo-chip', { hasText: '#12' });
  await expect(open).toContainText('Git board styles');
  await expect(open).toHaveAttribute('aria-label', /#12 Git board styles · open · CI passed/);
  await expect(open).toHaveAttribute('href', `${own.html}/pull/12`);
  // An older PR the board doesn't hold: looked up once
  await expect(note.locator('a.lk-repo-chip', { hasText: '#7' })).toContainText('merged');
  // Another repo stays a plain link
  const other = note.locator('a[href="https://github.com/bea/demo/pull/12"]');
  await expect(other).toBeVisible();
  await expect(other).not.toHaveClass(/lk-repo-chip/);

  // An address pasted on the canvas becomes a note holding it, with its chip (no link card, no page fetched)
  const notes = ann.locator('.react-flow__node');
  const before = await notes.count();
  await ann.locator('.react-flow__pane').evaluate((el, url) => {
    const data = new DataTransfer();
    data.setData('text/plain', url);
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, `${own.html}/pull/12`);
  await expect(notes).toHaveCount(before + 1);
  const pasted = ann.getByRole('group', { name: `Note: ${own.html}/pull/12` }).locator('a.lk-repo-chip', { hasText: '#12' });
  await expect(pasted).toContainText('Git board styles');
  await expect(ann.locator('.lk-file')).toHaveCount(0);

  // The board lists the note under "Mentioned in" (the index updates after the save)
  await ann.goto(`/p/${id}/git`);
  await ann.getByRole('tab', { name: /^Pull requests/ }).click();
  await ann.getByRole('table', { name: 'Pull requests' }).getByRole('button', { name: 'Git board styles' }).click();
  const mentioned = ann.getByRole('region', { name: 'Mentioned in' });
  await expect(async () => {
    await ann.getByRole('button', { name: 'Close details' }).click();
    await ann.getByRole('table', { name: 'Pull requests' }).getByRole('button', { name: 'Git board styles' }).click();
    await expect(mentioned.getByRole('button', { name: /E2E Chips/ }).first()).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10_000 });
  await mentioned.getByRole('button', { name: /E2E Chips/ }).first().click();
  await expect(ann).toHaveURL(/\/c\//);

  await own.unlink();
  await ann.context().close();
});
