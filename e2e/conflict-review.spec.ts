import { expect, test } from './test.ts';
import { openAgents, stateOf } from './people.ts';
import { audit, settle } from './web-kit.ts';
import type { SyncConflict } from '../packages/core/src/api.ts';

test.use({ storageState: stateOf('ann') });

const overlap: SyncConflict = {
  id: 'one', projectId: 'plan', project: 'Plan', canvasId: 'later', title: 'Release notes', reason: 'overlap', writable: true, revision: 'r1',
  items: [
    { id: 'text', nodeId: 'a', label: 'Launch', field: 'Text', base: 'Friday', mine: 'Saturday', theirs: 'Sunday', editable: true },
    { id: 'gone', nodeId: 'b', label: 'Rollout', field: 'Note', base: 'Stage one', mine: null, theirs: 'Stage two', editable: false },
  ],
};

test('conflicts on another canvas survive closing the dialog, require all decisions and reject a stale review', async ({ page }) => {
  let current = structuredClone(overlap);
  const posts: unknown[] = [];
  await page.route('**/api/sync/conflicts', (route) => route.fulfill({ json: { conflicts: posts.length < 2 ? [current] : [] } }));
  await page.route('**/api/sync/conflicts/resolve', (route) => {
    posts.push(route.request().postDataJSON());
    if (posts.length === 1) {
      current = { ...current, revision: 'r2', items: [{ ...current.items[0]!, theirs: 'Monday' }, current.items[1]!] };
      return route.fulfill({ status: 409, json: { error: 'Changed again' } });
    }
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto('/tasks');
  const review = page.getByRole('button', { name: 'Review conflicts' });
  await review.click();
  const dialog = page.getByRole('dialog', { name: 'Review sync conflicts' });
  await expect(dialog).toContainText('Release notes');
  const apply = dialog.getByRole('button', { name: 'Apply choices' });
  await expect(apply).toBeDisabled();
  await dialog.getByRole('button', { name: 'Merge manually' }).click();
  const draft = dialog.getByRole('textbox', { name: 'Merged text' });
  await draft.fill('Saturday or Sunday');
  await dialog.getByRole('button', { name: 'Review later' }).click();
  await page.getByRole('group', { name: 'Sidebar actions' }).getByRole('button', { name: 'Settings', exact: true }).click();
  const settings = page.getByRole('dialog', { name: 'Settings', exact: true });
  await expect(settings).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(settings).toBeHidden();
  await review.click();
  await expect(draft).toHaveValue('Saturday or Sunday');
  await expect(apply).toBeDisabled();
  await dialog.getByRole('button', { name: 'Keep team version' }).last().click();
  await apply.click();
  await expect(dialog.getByRole('alert')).toContainText('changed');
  await expect(apply).toBeDisabled();
  await dialog.getByRole('button', { name: 'Refresh comparison' }).click();
  await expect(dialog).toContainText('Monday');
  await expect(apply).toBeDisabled();
  await dialog.getByRole('button', { name: 'Keep team version' }).first().click();
  await dialog.getByRole('button', { name: 'Keep mine' }).last().click();
  await apply.click();
  await expect(review).toHaveCount(0);
  await expect(dialog).toHaveCount(0);
  expect(posts).toEqual([
    { id: 'one', revision: 'r1', choices: [{ id: 'text', choice: 'manual', text: 'Saturday or Sunday' }, { id: 'gone', choice: 'theirs' }] },
    { id: 'one', revision: 'r2', choices: [{ id: 'text', choice: 'theirs' }, { id: 'gone', choice: 'mine' }] },
  ]);
});

test('the Assistant leaves the conflict review button reachable in a short window', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 600 });
  await page.route('**/api/sync/conflicts', (route) => route.fulfill({ json: { conflicts: [overlap] } }));
  await page.goto('/tasks');
  await openAgents(page);
  await page.getByRole('button', { name: 'Review conflicts' }).click({ timeout: 5000 });
  await expect(page.getByRole('dialog', { name: 'Review sync conflicts' })).toBeVisible();
});

test('a viewer can compare versions, defer or explicitly discard the local edits without sharing', async ({ page }) => {
  const access: SyncConflict = { ...overlap, id: 'two', reason: 'access', writable: false, items: [{ ...overlap.items[0]!, editable: false }] };
  const posts: unknown[] = [];
  await page.route('**/api/sync/conflicts', (route) => route.fulfill({ json: { conflicts: posts.length ? [overlap] : [access, overlap] } }));
  await page.route('**/api/sync/conflicts/resolve', (route) => {
    posts.push(route.request().postDataJSON());
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Review conflicts' }).click();
  const dialog = page.getByRole('dialog', { name: 'Review sync conflicts' });
  await expect(dialog.getByRole('button', { name: 'Share my edits' })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Merge manually' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Keep team version' }).click();
  await dialog.getByRole('button', { name: 'Apply choices' }).click();
  const confirm = page.getByRole('alertdialog');
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  expect(posts).toHaveLength(0);
  await dialog.getByRole('button', { name: 'Apply choices' }).click();
  await confirm.getByRole('button', { name: 'Discard my edits' }).click();
  await expect(dialog.getByRole('button', { name: 'Merge manually' })).toBeVisible();
  expect(posts).toEqual([{ id: 'two', revision: 'r1', choices: [{ id: 'text', choice: 'theirs' }] }]);
});

test('review opens and closes by keyboard and stays readable at desktop and narrow widths', async ({ page }) => {
  await page.route('**/api/sync/conflicts', (route) => route.fulfill({ json: { conflicts: [overlap] } }));
  await page.goto('/tasks');
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => localStorage.setItem('lanka.theme', t), theme);
    await page.setViewportSize({ width: theme === 'light' ? 1260 : 470, height: 840 });
    await page.reload();
    const review = page.getByRole('button', { name: 'Review conflicts' });
    await expect(review).toBeVisible();
    await settle(page);
    expect(await audit(page, '.sync-review-banner')).toEqual([]);
    await review.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Review sync conflicts' });
    await expect(dialog.getByRole('button', { name: 'Review later' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(review).toBeFocused();
    await page.keyboard.press('Enter');
    await dialog.getByRole('button', { name: 'Merge manually' }).press('Space');
    await page.keyboard.press('Tab');
    await expect(dialog.getByRole('textbox', { name: 'Merged text' })).toBeFocused();
    await settle(page);
    expect(await audit(page, '.sync-review')).toEqual([]);
    expect(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth)).toBe(true);
  }
});
