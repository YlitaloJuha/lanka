// The sidebar's fixed shortcuts and floating Settings window.

import { expect, test, type Page } from './test.ts';
import { stateOf } from './people.ts';

test.use({ storageState: stateOf('ann') });

const tools = (page: Page) => page.getByRole('group', { name: 'Sidebar actions' });
const shortcut = (page: Page, name: string) => tools(page).getByRole('button', { name, exact: true });

test('four visible shortcuts stay at the foot of the sidebar', async ({ page }) => {
  await page.goto('/tasks');
  const bar = tools(page);
  await expect(bar).toBeVisible();
  await expect(shortcut(page, 'Usage')).toHaveCount(0);
  expect((await bar.boundingBox())!.y).toBeGreaterThan(page.viewportSize()!.height - 85);
  await expect(page.getByRole('button', { name: 'Lanka menu' })).toHaveCount(0);
  for (const name of ['Settings', 'Connect AI', 'Help', 'Profile']) await expect(shortcut(page, name)).toBeInViewport();
  await shortcut(page, 'Help').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  for (const name of ['Settings', 'Connect AI', 'Help', 'Profile']) await expect(shortcut(page, name)).toBeInViewport();
});

test('Profile keeps Personalize and the device preferences', async ({ page }) => {
  await page.goto('/tasks');
  await shortcut(page, 'Profile').click();
  await page.getByRole('menuitem', { name: /Personalize/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Personalize' });
  for (const group of ['Theme', 'Accent colour', 'Surfaces', 'Diagram layout', 'Icon tiles', 'Scroll wheel', 'Sounds for state changes']) await expect(dialog.getByRole('radiogroup', { name: group })).toBeVisible();
  await dialog.getByRole('radiogroup', { name: 'Scroll wheel' }).getByRole('radio', { name: 'Zooms' }).click();
  await page.keyboard.press('Escape');
  await page.reload();
  await shortcut(page, 'Profile').click();
  await page.getByRole('menuitem', { name: /Personalize/ }).click();
  await expect(dialog.getByRole('radiogroup', { name: 'Scroll wheel' }).getByRole('radio', { name: 'Zooms' })).toHaveAttribute('aria-checked', 'true');
  await dialog.getByRole('radiogroup', { name: 'Scroll wheel' }).getByRole('radio', { name: 'Pans' }).click();
});

test('Profile opens upward and returns keyboard focus on Escape', async ({ page }) => {
  await page.goto('/tasks');
  const profile = shortcut(page, 'Profile');
  await profile.press('Enter');
  const menu = page.getByRole('menu', { name: 'Profile' });
  await expect(menu.getByRole('menuitem', { name: /Personalize/ })).toBeFocused();
  await expect(menu).toBeInViewport({ ratio: 1 });
  expect((await menu.boundingBox())!.y).toBeLessThan((await profile.boundingBox())!.y);
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', { name: 'Theme' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(profile).toBeFocused();
});

test('Settings floats over the same workspace and closes back to it after changing sections', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 850 });
  await page.goto('/tasks');
  const tasks = await page.locator('.tasks-page').elementHandle();
  await shortcut(page, 'Settings').click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'General', level: 1 })).toBeVisible();
  await expect(dialog).toBeInViewport({ ratio: 1 });
  await expect.poll(async () => Math.round((await dialog.boundingBox())!.x)).toBe(40);
  await expect(page.locator('.app.shell')).toHaveCSS('filter', /blur/);
  await dialog.getByLabel('Canvas order').selectOption('name');
  await dialog.getByRole('link', { name: 'Providers' }).click();
  await expect(page).toHaveURL(/\/settings\/ai$/);
  await expect(dialog.locator('.ai-cli')).toHaveCount(2);
  await expect(dialog.getByText('MCP server (Streamable HTTP)')).toBeVisible();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page).toHaveURL(/\/tasks$/);
  expect(await tasks!.evaluate((el) => el.isConnected)).toBe(true);
  await expect(page.locator('.app.shell')).toHaveCSS('filter', 'none');
  await shortcut(page, 'Settings').click();
  await expect(dialog.getByLabel('Canvas order')).toHaveValue('name');
  await dialog.getByLabel('Canvas order').selectOption('edited');
  await page.mouse.click(15, 60);
  await expect(page).toHaveURL(/\/tasks$/);
});

test('Usage stays inside Settings with navigation, search and workspace history', async ({ page }) => {
  await page.goto('/tasks');
  await shortcut(page, 'Settings').click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  const nav = dialog.getByRole('navigation', { name: 'Settings pages' });
  const usage = nav.getByRole('link', { name: 'Usage' });
  await usage.click();
  await expect(usage).toHaveAttribute('aria-current', 'page');
  await expect(dialog.getByRole('heading', { name: 'Usage', level: 1 })).toHaveCount(1);
  await expect(dialog.getByRole('button', { name: 'Close', exact: true })).toHaveCount(1);
  await expect(dialog.getByRole('tab', { name: 'Tokens' })).toBeVisible();
  await expect(page).toHaveURL(/\/settings\/usage$/);
  await page.reload();
  await expect(usage).toHaveAttribute('aria-current', 'page');
  await page.keyboard.press('/');
  const search = nav.getByRole('searchbox');
  await expect(search).toBeFocused();
  await search.fill('limits');
  await search.press('Enter');
  await expect(search).toHaveValue('');
  await nav.getByRole('link', { name: 'Providers' }).click();
  await expect(dialog.getByRole('heading', { name: 'Providers', level: 1 })).toBeVisible();
  await usage.click();
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/\/tasks$/);
  await page.goForward();
  await expect(dialog).toBeVisible();
});

test('Settings searches controls and supports keyboard navigation and deep links', async ({ page }) => {
  await page.goto('/settings');
  const nav = page.getByRole('navigation', { name: 'Settings pages' });
  const search = nav.getByRole('searchbox', { name: 'Search settings' });
  await expect(search).toBeVisible();
  await page.keyboard.press('/');
  await expect(search).toBeFocused();
  await search.fill('model effort');
  await expect(nav.getByRole('link')).toHaveCount(1);
  await search.press('Enter');
  await expect(nav.getByRole('link', { name: 'Providers' })).toHaveAttribute('aria-current', 'page');
  await expect(search).toHaveValue('');
  await search.fill('no match here');
  await expect(nav.getByRole('status')).toHaveText('No matching settings');
  await search.press('Escape');
  await search.press('ArrowDown');
  await expect(nav.getByRole('link', { name: 'General' })).toBeFocused();
  await page.keyboard.press('End');
  await expect(nav.getByRole('link', { name: 'Advanced' })).toBeFocused();
  await page.goBack();
  await expect(nav.getByRole('link', { name: 'General' })).toHaveAttribute('aria-current', 'page');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Settings' })).toHaveCount(0);
  await expect(page).toHaveURL(/\/$/);
});
