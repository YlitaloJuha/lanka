// Obsolete display preferences must not affect layout.

import { expect, test } from './test.ts';
import { stateOf } from './people.ts';

test.use({ storageState: stateOf('bea') });

const px = (page: import('@playwright/test').Page, selector: string, prop: string) =>
  page.evaluate(([s, p]) => parseFloat(getComputedStyle(document.querySelector(s!)!).getPropertyValue(p!)), [selector, prop]);

test('old display settings leave Lanka at the standard size', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('lanka.uiScale', 'large');
    localStorage.setItem('lanka.density', 'compact');
  });
  await page.goto('/');
  await expect(page.locator('.nav-row').first()).toBeVisible();
  await expect(page.locator('html')).not.toHaveAttribute('data-density');

  // Default: the sizes before density existed
  expect(await px(page, '.nav-row', 'height')).toBe(28);
  expect(await px(page, '.shell-head', 'height')).toBe(44);
  expect(await px(page, '.shell-head', 'padding-left')).toBe(12);
  expect(await px(page, '.app.shell', 'gap')).toBe(4);
  expect(await px(page, 'html', 'font-size')).toBe(13);

  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  await page.getByRole('menuitem', { name: /Personalize/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Personalize' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('radiogroup', { name: /Density|Scale|Interface size/i })).toHaveCount(0);
  expect(await px(page, '.look-dialog .look', 'padding-left')).toBe(20);
  expect(await px(page, '.app.shell', 'zoom')).toBe(1);
});
