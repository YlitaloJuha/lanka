// The app's own update, as the page shows it: Restart to update in the Profile menu and About once the app has one ready,
// the download where it can't replace itself, and About's link to the download page while nothing is found.

import { expect, test, type Page } from './test.ts';
import { stateOf } from './people.ts';

test.use({ storageState: stateOf('ann') });

/** The app's bridge, with an update in `state` that the test can change (`window.tellUpdate`). */
async function inTheApp(page: Page, state: object) {
  await page.addInitScript((first) => {
    const w = window as unknown as { lankaApp: object; restarts: number; tellUpdate(s: object): void };
    let listener: (s: object) => void = () => {};
    w.restarts = 0;
    w.tellUpdate = (s) => listener(s);
    w.lankaApp = {
      isApp: true,
      update: {
        state: async () => first,
        on: (l: (s: object) => void) => (listener = l),
        restart: () => w.restarts++,
      },
    };
  }, state);
  await page.goto('/');
}

const profileMenu = (page: Page) => page.getByRole('button', { name: 'Profile', exact: true });

test('a ready update: Restart to update in the Profile menu and About', async ({ page }) => {
  await inTheApp(page, { phase: 'downloading', version: '9.9.9' });
  await profileMenu(page).click();
  await expect(page.getByRole('menuitem', { name: 'About Lanka…' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Restart to update' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  await page.evaluate(() => (window as unknown as { tellUpdate(s: object): void }).tellUpdate({ phase: 'ready', version: '9.9.9' }));
  await profileMenu(page).click();
  await page.getByRole('menuitem', { name: 'Restart to update' }).click();
  expect(await page.evaluate(() => (window as unknown as { restarts: number }).restarts)).toBe(1);

  await profileMenu(page).click();
  await page.getByRole('menuitem', { name: 'About Lanka…' }).click();
  const about = page.getByRole('dialog', { name: 'About Lanka' });
  await expect(about.getByText('Lanka 9.9.9 is ready.')).toBeVisible();
  await about.getByRole('button', { name: 'Restart to update' }).click();
  expect(await page.evaluate(() => (window as unknown as { restarts: number }).restarts)).toBe(2);
});

test('an app that can’t replace itself offers the download', async ({ page }) => {
  await inTheApp(page, { phase: 'available', version: '9.9.9', url: 'https://github.com/YlitaloJuha/lanka/releases/tag/v9.9.9' });
  await profileMenu(page).click();
  await expect(page.getByRole('menuitem', { name: 'Download Lanka 9.9.9' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Restart to update' })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'About Lanka…' }).click();
  await expect(page.getByRole('dialog', { name: 'About Lanka' }).getByRole('link', { name: 'Download Lanka 9.9.9' })).toHaveAttribute('href', /releases\/tag\/v9\.9\.9$/);
});

test('nothing found: About points at the download page', async ({ page }) => {
  await inTheApp(page, { phase: 'none' });
  await profileMenu(page).click();
  await page.getByRole('menuitem', { name: 'About Lanka…' }).click();
  const about = page.getByRole('dialog', { name: 'About Lanka' });
  await expect(about.getByRole('link', { name: 'the download page' })).toHaveAttribute('href', 'https://github.com/YlitaloJuha/lanka/releases/latest');
  await expect(about.getByRole('button', { name: 'Restart to update' })).toHaveCount(0);
});

test('in a browser, About says nothing about updates', async ({ page }) => {
  await page.goto('/');
  await profileMenu(page).click();
  await page.getByRole('menuitem', { name: 'About Lanka…' }).click();
  const about = page.getByRole('dialog', { name: 'About Lanka' });
  await expect(about.getByText('Version')).toBeVisible();
  await expect(about.getByRole('link', { name: 'the download page' })).toHaveCount(0);
});
