// The frame: the sidebar, the page header, the right panel that follows the selection (⌘. opens and closes it, its
// width and tab are kept), ⌘K, the bell, Deleted, and an old window layout that doesn't break anything.

import { expect, test } from './test.ts';
import { addNote, newCanvas, panelTab, stateOf } from './people.ts';

test.use({ storageState: stateOf('ann') });

test('Local shows the KA tile, wordmark and navigation arrows when they fit', async ({ page }) => {
  await page.goto('/');
  const bar = page.locator('.nav-top');
  const back = bar.getByRole('button', { name: 'Go back' });
  const forward = bar.getByRole('button', { name: 'Go forward' });
  const tile = bar.locator('.brand-mark');
  const word = bar.locator('.brand-word');
  await expect(tile).toBeVisible();
  await expect(word).toBeVisible();
  await expect(back).toBeDisabled();
  await expect(forward).toBeDisabled();
  await page.getByRole('link', { name: /^My tasks/ }).click();
  await back.click();
  await expect(page).toHaveURL(/\/$/);
  await forward.click();
  await expect(page).toHaveURL(/\/tasks$/);
  await bar.getByRole('button', { name: 'Collapse sidebar' }).click();
  await expect(tile).toBeVisible();
  await expect(word).toBeHidden();
  await expect(back).toBeHidden();
  await bar.getByRole('button', { name: 'Expand sidebar' }).click();
  await page.evaluate(() => localStorage.setItem('lanka.frame', JSON.stringify({ size: { sidebar: 200 } })));
  await page.reload();
  await page.getByRole('button', { name: 'Hide workspaces' }).click();
  await expect(tile).toBeVisible();
  await expect(word).toBeVisible();
  await expect(back).toBeHidden();
  await expect(bar.locator('.nav-site')).toBeVisible();
  expect(await bar.locator('.nav-site').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test('collapsing the sidebar keeps its shortcuts and restores the project tree', async ({ page }) => {
  await page.goto('/');
  await newCanvas(page, 'E2E Wide canvas');
  const nav = page.getByRole('navigation', { name: 'Sidebar' });
  const width = () => page.locator('.react-flow').evaluate((el) => el.clientWidth);
  const before = await width();
  await nav.getByRole('button', { name: 'Collapse sidebar' }).click({ timeout: 2000 });
  await expect.poll(width).toBeGreaterThan(before + 150);
  await expect(nav.getByRole('region', { name: 'Projects' })).toHaveCount(0);
  await page.reload();
  await nav.getByRole('button', { name: /^Search/ }).click();
  await expect(page.getByRole('combobox', { name: 'Search' })).toBeFocused();
  await page.keyboard.press('Escape');
  await nav.getByRole('button', { name: 'Expand sidebar' }).click();
  await expect(nav.getByRole('link', { name: /^E2E Wide canvas/ })).toBeVisible();
  await expect.poll(width).toBe(before);
});

test('a slower search never leaves the previous note actionable', async ({ page }) => {
  await page.goto('/');
  const { canvases } = await (await page.request.get('/api/canvases')).json();
  const canvasId = canvases.find((c: { title: string }) => c.title === 'E2E Start').id;
  await page.route('**/api/search?*', (route) => route.fulfill({ json: { results: [{ title: 'Telemetry', canvasId, nodeId: 'old', snippet: 'Telemetry', canvasTitle: 'Pilot' }] } }));
  await page.keyboard.press('ControlOrMeta+k');
  const search = page.getByRole('combobox', { name: 'Search' });
  await search.fill('telemetry');
  const hit = page.getByRole('option', { name: /Telemetry/ });
  await expect(hit).toBeVisible();
  const pending = Promise.withResolvers<void>();
  await page.route('**/api/search?q=snowfall', async (route) => {
    await pending.promise;
    await route.fulfill({ json: { results: [] } });
  });
  await search.fill('snowfall');
  await search.press('Enter');
  try {
    await expect(search).toBeVisible({ timeout: 1500 });
    await expect(hit).toHaveCount(0);
  } finally {
    pending.resolve();
  }
  await expect(page.getByText('Nothing matches “snowfall”.')).toBeVisible();
});

test('a wide saved panel preserves the canvas in smaller windows and restores its width', async ({ page }) => {
  await page.goto('/');
  await newCanvas(page, 'E2E Narrow workspace');
  await page.evaluate(() => localStorage.setItem('lanka.frame', JSON.stringify({ panel: true, size: { panel: 640 } })));
  await page.setViewportSize({ width: 860, height: 630 });
  await page.reload();
  const panel = page.getByRole('complementary', { name: 'Panel' });
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Close the panel' })).toBeInViewport();
  await expect.poll(() => page.locator('.react-flow').evaluate((el) => el.clientWidth), { timeout: 2500 }).toBeGreaterThanOrEqual(300);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect.poll(() => panel.evaluate((el) => el.clientWidth)).toBe(640);
});

test('the panel follows the selection, opens with ⌘. and stays as it was after a reload', async ({ page }) => {
  await page.goto('/');
  await newCanvas(page, 'E2E Shell');
  await addNote(page, 'Shell note');
  const aside = page.getByRole('complementary', { name: 'Panel' });

  // The canvas: its tasks, changes (deleted notes in its ⋯ menu) and comments
  await expect(aside).toHaveCount(0);
  await page.locator('.react-flow__pane').click({ position: { x: 5, y: 5 } });
  await page.locator('.lk-canvas').focus();
  await page.keyboard.press('ControlOrMeta+.');
  await expect(aside).toBeVisible();
  await expect(aside.getByRole('tablist', { name: 'Panel' }).getByRole('tab')).toHaveText([/^Tasks/, /^Comments/, /^Changes/]);
  await aside.getByRole('tab', { name: /^Changes/ }).click();
  await page.getByRole('region', { name: 'Changes', exact: true }).getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Recently deleted' }).click();
  await expect(page.getByRole('region', { name: 'Recently deleted' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Recently deleted' })).toContainText('Nothing deleted in the last 30 days.');
  await page.getByRole('button', { name: 'Changes', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Recently deleted' })).toHaveCount(0);
  await aside.getByRole('tab', { name: /^Tasks/ }).click();

  // A note selected: its details, comments and history; Tasks' twin is its details. Back goes to the canvas.
  await page.getByRole('group', { name: 'Note: Shell note' }).locator('.lk-node-title').click();
  await expect(aside.getByRole('tablist', { name: 'Panel' }).getByRole('tab')).toHaveText([/^Details/, /^Comments/, /^History/]);
  await expect(aside.getByRole('heading')).toContainText('Shell note');
  await expect(page.getByRole('region', { name: 'Details' }).getByRole('radiogroup', { name: 'State' })).toBeVisible();
  await aside.getByRole('tab', { name: 'History' }).click();
  await expect(page.getByRole('region', { name: 'History' })).toBeVisible();
  await aside.getByRole('button', { name: 'Back to the canvas' }).click();
  await expect(page.getByRole('region', { name: 'Changes' })).toBeVisible();

  // Kept: open, at its tab, at its width
  await page.evaluate(() => {
    const f = JSON.parse(localStorage.getItem('lanka.frame')!);
    localStorage.setItem('lanka.frame', JSON.stringify({ ...f, size: { ...f.size, panel: 420 } }));
  });
  await page.reload();
  await expect(page.getByRole('region', { name: 'Changes' })).toBeVisible();
  await expect.poll(() => aside.evaluate((el) => Math.round(el.getBoundingClientRect().width))).toBe(420);

  // ⇧Esc inside closes it; ⌘. brings it back with the focus inside
  await page.getByRole('region', { name: 'Changes' }).getByRole('tab', { name: /^All/ }).focus();
  await page.keyboard.press('Shift+Escape');
  await expect(aside).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+.');
  await expect(aside).toBeVisible();
  await expect(aside.locator(':focus')).toHaveCount(1);

  // The page header names the project and the canvas
  await expect(page.getByRole('navigation', { name: 'Breadcrumbs' })).toContainText('Personal');
  await expect(page.getByRole('banner').getByRole('textbox', { name: 'Canvas title' })).toHaveValue('E2E Shell');
});

test('the sidebar: ⌘K goes anywhere, My tasks is a page, the bell, the Assistant below the page, Deleted at the bottom', async ({ page }) => {
  await page.goto('/');
  await newCanvas(page, 'E2E Sidebar');
  const sidebar = page.getByRole('navigation', { name: 'Sidebar' });
  await expect(page.getByRole('region', { name: 'Projects' }).getByRole('link', { name: /^E2E Sidebar/ })).toBeVisible();

  await page.keyboard.press('ControlOrMeta+k');
  const palette = page.getByRole('dialog', { name: 'Search and actions' });
  await expect(palette.getByRole('combobox', { name: 'Search' })).toBeFocused();
  await page.keyboard.type('my tasks');
  await expect(palette.getByRole('option', { name: /My tasks/ })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/tasks$/);
  await expect(page.getByRole('region', { name: 'My tasks' })).toBeVisible();
  await expect(sidebar.getByRole('link', { name: /^My tasks/ })).toHaveAttribute('aria-current', 'page');

  await sidebar.getByRole('button', { name: /^Notifications/ }).click();
  await expect(page.getByRole('region', { name: 'Notifications' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('region', { name: 'Notifications' })).toHaveCount(0);

  // The Assistant is a panel of its own under the page, on every page; the right panel has no tab for it
  await sidebar.getByRole('button', { name: /^Assistant/ }).click();
  await expect(page.getByRole('region', { name: 'Assistant', exact: true })).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Panel' }).getByRole('tab')).toHaveCount(0);

  await sidebar.getByRole('button', { name: 'Deleted', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Deleted' })).toBeVisible();
});

test('a browser with the old window layout opens with its widths and its canvas window as the panel', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => {
    localStorage.removeItem('lanka.frame');
    localStorage.setItem('lanka.layout', JSON.stringify({ open: { left: 'projects', right: 'comments', bottomLeft: 'agents', bottomRight: 'git' }, places: { agents: 'right-top' }, size: { left: 300, right: 400, bottom: 360, list: 280 }, maximised: true, hidden: false }));
  });
  await newCanvas(page, 'E2E Old layout');
  await page.reload();
  await expect(page.getByRole('region', { name: 'Comments' })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('lanka.layout'))).toBeNull();
  await panelTab(page, 'Tasks');
});
