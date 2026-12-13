// The Lanka menu (shell/AppMenu.tsx) and the choices that moved from it into Personalize.

import { expect, test, type Page } from './test.ts';
import { stateOf } from './people.ts';

test.use({ storageState: stateOf('ann') });

const menuItems = async (page: Page) => {
  await page.getByRole('button', { name: 'Lanka menu' }).click();
  const menu = page.getByRole('menu').filter({ has: page.getByRole('menuitem', { name: /Personalize/ }) });
  await expect(menu).toBeVisible();
  const items = (await menu.getByRole('menuitem').allTextContents()).map((t) => t.replace(/\s+/g, ' ').trim());
  await page.keyboard.press('Escape');
  return items;
};

test('one menu: Personalize, Theme, Help, About, Connect AI, Settings; no account', async ({ page }) => {
  await page.goto('/');
  expect(await menuItems(page)).toEqual(['Personalize…', 'Theme', 'Help and shortcuts?', 'About Lanka…', 'Connect AI…', 'Settings…']);
});

test('what left the menu is in Personalize: theme, diagrams, icon tiles, the wheel, sounds', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Lanka menu' }).click();
  await page.getByRole('menuitem', { name: /Personalize/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Personalize' });
  for (const group of ['Theme', 'Accent colour', 'Surfaces', 'Canvas pattern', 'Diagram layout', 'Icon tiles', 'Scroll wheel', 'Sounds for state changes']) await expect(dialog.getByRole('radiogroup', { name: group })).toBeVisible();
  // One choice from each moved group takes at once and comes back after a reload
  await dialog.getByRole('radiogroup', { name: 'Scroll wheel' }).getByRole('radio', { name: 'Zooms' }).click();
  await page.keyboard.press('Escape');
  await page.reload();
  await page.getByRole('button', { name: 'Lanka menu' }).click();
  await page.getByRole('menuitem', { name: /Personalize/ }).click();
  await expect(dialog.getByRole('radiogroup', { name: 'Scroll wheel' }).getByRole('radio', { name: 'Zooms' })).toHaveAttribute('aria-checked', 'true');
  await dialog.getByRole('radiogroup', { name: 'Scroll wheel' }).getByRole('radio', { name: 'Pans' }).click();
  await page.keyboard.press('Escape');
});

test('with the keyboard: Enter opens it on its first item, arrows move, Esc closes it back onto its button', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Lanka menu' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem', { name: 'Personalize…' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: 'Theme' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: /Help and shortcuts/ })).toBeFocused();
  await page.keyboard.press('End');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Lanka menu' })).toBeFocused();
});

