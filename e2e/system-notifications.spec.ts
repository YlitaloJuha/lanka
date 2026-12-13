// System notifications: the switch is on top of the Notifications window, with a test; a browser's refusal says what to do.

import { expect, test, type Page } from './test.ts';
import { stateOf } from './people.ts';

test.use({ storageState: stateOf('bea') });

/** Stands in for the browser's Notification, which a headless browser can't show. */
const fakeNotifications = (page: Page, permission: 'granted' | 'denied') =>
  page.addInitScript((given) => {
    const shown: string[] = [];
    (window as unknown as { shown: string[] }).shown = shown;
    class Fake {
      static permission = given;
      static requestPermission = async () => given;
      constructor(title: string, o: { body: string }) {
        shown.push(`${title}: ${o.body}`);
      }
    }
    (window as unknown as { Notification: unknown }).Notification = Fake;
  }, permission);

const openWindow = async (page: Page) => {
  await page.goto('/');
  await page.getByRole('button', { name: /^Notifications/ }).first().click();
  return page.getByRole('region', { name: 'Notifications' });
};

test('the switch comes first, and a test shows one at once', async ({ page }) => {
  await fakeNotifications(page, 'granted');
  const notes = await openWindow(page);
  const on = notes.getByRole('checkbox', { name: 'System notifications' });
  await expect(on).not.toBeChecked();
  // Above the list and every other setting
  const before = await notes.locator('.bell-system').evaluate((el) => !el.previousElementSibling);
  expect(before).toBe(true);
  await expect(notes.getByRole('button', { name: 'Send a test' })).toHaveCount(0);
  await on.check();
  await notes.getByRole('button', { name: 'Send a test' }).click();
  expect(await page.evaluate(() => (window as unknown as { shown: string[] }).shown)).toEqual(['Lanka: System notifications work.']);
  await expect(notes.getByText(/Nothing appears on a test\? Allow your browser/)).toBeVisible();
  await page.evaluate(() => localStorage.removeItem('lanka.desktopNotify'));
});

test('a browser that refuses them says where to change it', async ({ page }) => {
  await fakeNotifications(page, 'denied');
  const notes = await openWindow(page);
  await expect(notes.getByRole('checkbox', { name: 'System notifications' })).toBeDisabled();
  await expect(notes.getByText(/Your browser blocks them for this site/)).toBeVisible();
});
