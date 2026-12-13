// Mine in a hosted project: a task assigned to the person's host identity counts as theirs in the panel's Tasks tab
// (with its late dot) and on the Overview page.

import { expect, test } from './test.ts';
import { clickCanvas, panelTab, publishedProject, stateOf } from './people.ts';
import { apiCanvas, apiNote, tokenOf } from './web-kit.ts';

test.use({ storageState: stateOf('ann') });

test('a task assigned to me through the host identity is Mine, in the panel and on the Overview page', async ({ page, request }) => {
  await page.goto('/');
  const auth = await tokenOf(page, 'E2E mine hosted');
  const projectId = await publishedProject(page, `E2E Mine hosted ${Date.now()}`);
  const id = await apiCanvas(request, auth, 'E2E Mine hosted', 'project', projectId);
  await apiNote(request, auth, id, 'Pay the invoice', { x: 40, y: 120, w: 320 });
  await page.goto(`/c/${id}`);
  await page.getByRole('group', { name: /^Note: Pay the invoice/ }).locator('.lk-node-title').click();
  await page.keyboard.press('s');
  const menu = page.getByRole('dialog', { name: 'Track this note' });
  await menu.getByRole('radio', { name: 'In progress' }).click();
  await menu.getByLabel('Due date', { exact: true }).fill('2000-01-02');
  const search = menu.getByRole('combobox', { name: 'Assignee' });
  await search.click();
  await search.pressSequentially('Ann');
  await page.getByRole('listbox', { name: 'People' }).getByRole('option', { name: /Ann Admin/ }).click();
  await expect(menu.getByRole('button', { name: 'Assignee: Ann Admin. Choose another' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');

  await clickCanvas(page);
  await panelTab(page, 'Tasks');
  const win = page.getByRole('region', { name: 'Tasks', exact: true });
  await expect(win.getByRole('tab', { name: /^Mine 1/ })).toBeVisible();
  await win.getByRole('tab', { name: /^Mine/ }).click();
  await expect(win.getByRole('button', { name: /^Pay the invoice/ })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Tasks, late and yours' })).toHaveAttribute('title', /1 open for you/);

  // The page reads the engine's index, which follows the canvas a moment after a change
  await expect.poll(async () => ((await (await page.request.get('/api/items?filter=mine')).json()) as { items: { canvasId: string }[] }).items.filter((i) => i.canvasId === id).length).toBe(1);
  await page.getByRole('complementary', { name: 'Panel' }).getByRole('link', { name: 'Project overview' }).click();
  await expect(page).toHaveURL(/\/p\/[^/]+\/features$/);
  const mine = page.getByRole('tab', { name: /^Mine/ });
  await expect(async () => {
    await page.getByRole('button', { name: 'Refresh' }).click();
    await expect(mine).toContainText('1', { timeout: 3000 });
  }).toPass({ timeout: 30_000 });
  await mine.click();
  await expect(page.getByRole('button', { name: /Pay the invoice/ }).first()).toBeVisible();
});
