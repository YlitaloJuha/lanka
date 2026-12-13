// System notifications (notifications/desktop.ts, SystemNotifications in Bell.tsx) for each permission state
// a browser can be in, and for each answer its prompt can get: allowed, refused, closed without an answer.

import { expect, test, type Page } from './test.ts';
import { stateOf } from './people.ts';
import { tokenOf } from './web-kit.ts';

test.use({ storageState: stateOf('bea') });

type Permission = 'default' | 'granted' | 'denied';
type FakeOptions = { permission: Permission; answer?: Permission; throws?: boolean };

/**
 * Stands in for the browser's Notification: `permission` changes the way a real browser's does when its prompt is answered,
 * and the page can be put in the background (`document.hidden`). `throws`: the constructor throws, as Chrome on Android's does.
 */
const fakeNotifications = (page: Page, o: FakeOptions) =>
  page.addInitScript((o) => {
    const w = window as unknown as { shown: string[]; asked: number; hiddenNow: boolean; Notification: unknown };
    w.shown = [];
    w.asked = 0;
    w.hiddenNow = false;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => w.hiddenNow });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (w.hiddenNow ? 'hidden' : 'visible') });
    class Fake {
      static permission: string = o.permission;
      static async requestPermission() {
        w.asked++;
        if (Fake.permission === 'default' && o.answer) Fake.permission = o.answer;
        return Fake.permission;
      }
      onclick: (() => void) | null = null;
      constructor(title: string, opts: { body?: string }) {
        if (o.throws) throw new TypeError("Failed to construct 'Notification': Illegal constructor. Use ServiceWorkerRegistration.showNotification() instead.");
        w.shown.push(`${title}: ${opts.body ?? ''}`);
      }
      close() {}
    }
    w.Notification = Fake;
  }, o);

const openWindow = async (page: Page) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.removeItem('lanka.desktopNotify'));
  await page.reload();
  await page.getByRole('button', { name: /^Notifications/ }).first().click();
  return page.getByRole('region', { name: 'Notifications' });
};

const asked = (page: Page) => page.evaluate(() => (window as unknown as { asked: number }).asked);
const stored = (page: Page) => page.evaluate(() => localStorage.getItem('lanka.desktopNotify'));

test.afterEach(async ({ page }) => {
  await page.evaluate(() => localStorage.removeItem('lanka.desktopNotify')).catch(() => {});
});

test('not asked yet, then allowed in the prompt: on, with a test, and still on after a reload', async ({ page }) => {
  await fakeNotifications(page, { permission: 'default', answer: 'granted' });
  const notes = await openWindow(page);
  const on = notes.getByRole('checkbox', { name: 'System notifications' });
  await expect(on).not.toBeChecked();
  await expect(on).toBeEnabled();
  await expect(notes.getByText('Get them on your computer while Lanka isn’t in front.')).toBeVisible();
  await on.check();
  await expect(on).toBeChecked();
  expect(await asked(page)).toBe(1);
  expect(await stored(page)).toBe('1');
  await expect(notes.getByRole('button', { name: 'Send a test' })).toBeVisible();
  // The fake's permission is set again on reload, as a browser remembers its answer
  await page.addInitScript(() => ((window as unknown as { Notification: { permission: string } }).Notification.permission = 'granted'));
  await page.reload();
  await page.getByRole('button', { name: /^Notifications/ }).first().click();
  await expect(page.getByRole('region', { name: 'Notifications' }).getByRole('checkbox', { name: 'System notifications' })).toBeChecked();
});

test('not asked yet, then refused in the prompt: the window says the browser blocks them, at once', async ({ page }) => {
  await fakeNotifications(page, { permission: 'default', answer: 'denied' });
  const notes = await openWindow(page);
  const on = notes.getByRole('checkbox', { name: 'System notifications' });
  await on.click();
  await expect.poll(() => asked(page)).toBe(1);
  expect(await page.evaluate(() => (window as unknown as { Notification: { permission: string } }).Notification.permission)).toBe('denied');
  await expect(on).not.toBeChecked();
  // What a reload shows (e2e/system-notifications.spec.ts): it should show now, without one
  await expect(notes.getByText(/Your browser blocks them for this site/), 'the blocked line, without a reload').toBeVisible({ timeout: 3000 });
  await expect(on, 'the switch, disabled like after a reload').toBeDisabled();
});

test('a second click after refusing gets an answer too, not silence', async ({ page }) => {
  await fakeNotifications(page, { permission: 'default', answer: 'denied' });
  const notes = await openWindow(page);
  const on = notes.getByRole('checkbox', { name: 'System notifications' });
  await on.click();
  await expect.poll(() => asked(page)).toBe(1);
  const before = await notes.locator('.bell-system p').textContent();
  if (await on.isEnabled()) {
    await on.click();
    await expect.poll(() => asked(page)).toBe(2);
  }
  const after = await notes.locator('.bell-system p').textContent();
  expect(after, `the line under the switch after two refused clicks (was "${before}")`).toMatch(/blocks them/);
});

test('the prompt closed without an answer: still off, still offered, nothing stored', async ({ page }) => {
  await fakeNotifications(page, { permission: 'default' });
  const notes = await openWindow(page);
  const on = notes.getByRole('checkbox', { name: 'System notifications' });
  await on.click();
  await expect.poll(() => asked(page)).toBe(1);
  await expect(on).not.toBeChecked();
  await expect(on).toBeEnabled();
  await expect(notes.getByText('Get them on your computer while Lanka isn’t in front.')).toBeVisible();
  expect(await stored(page)).toBeNull();
});

test('allowed earlier and turned off here: back on without a prompt, and off again', async ({ page }) => {
  await fakeNotifications(page, { permission: 'granted' });
  const notes = await openWindow(page);
  const on = notes.getByRole('checkbox', { name: 'System notifications' });
  // A browser tab is off until chosen, even with the permission
  await expect(on).not.toBeChecked();
  await on.check();
  expect(await asked(page)).toBe(0);
  await expect(notes.getByText(/Nothing appears on a test\? Allow your browser/)).toBeVisible();
  await on.uncheck();
  await expect(on).not.toBeChecked();
  expect(await stored(page)).toBe('0');
  await expect(notes.getByRole('button', { name: 'Send a test' })).toHaveCount(0);
});

test('no Notification in this browser: no switch at all, the rest of the window works', async ({ page }) => {
  await page.addInitScript(() => delete (window as unknown as { Notification?: unknown }).Notification);
  await page.goto('/');
  await page.getByRole('button', { name: /^Notifications/ }).first().click();
  const notes = page.getByRole('region', { name: 'Notifications' });
  await expect(notes.getByRole('checkbox', { name: 'Daily digest of what changed' })).toBeVisible();
  await expect(notes.getByRole('checkbox', { name: 'System notifications' })).toHaveCount(0);
});

test('on, and in the background: a new notice shows on the computer; in front it does not', async ({ page }) => {
  await fakeNotifications(page, { permission: 'granted' });
  const notes = await openWindow(page);
  await notes.getByRole('checkbox', { name: 'System notifications' }).check();
  await page.keyboard.press('Escape');

  // Two of Bea's agents need her, one while her tab is in front, one while it's hidden
  const shown = () => page.evaluate(() => (window as unknown as { shown: string[] }).shown);
  const needs = async (name: string, message: string) => {
    const auth = await tokenOf(page, name);
    expect((await page.request.post('/api/v1/attention', { headers: auth, data: { kind: 'permission_prompt', message } })).status()).toBe(200);
    return auth;
  };
  const front = await needs('E2E notify front', 'CW In front');
  await expect(page.getByRole('status').filter({ hasText: /CW In front/ })).toBeVisible();
  expect(await shown()).toEqual([]);

  await page.evaluate(() => ((window as unknown as { hiddenNow: boolean }).hiddenNow = true));
  const hidden = await needs('E2E notify hidden', 'CW While hidden');
  await expect.poll(shown).toEqual([expect.stringMatching(/CW While hidden/)]);
  await page.evaluate(() => ((window as unknown as { hiddenNow: boolean }).hiddenNow = false));
  for (const auth of [front, hidden]) await page.request.delete('/api/v1/attention', { headers: auth, data: {} });
});

test('where the browser has Notification but refuses to construct one (Chrome on Android): Send a test fails without a word', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await fakeNotifications(page, { permission: 'granted', throws: true });
  const notes = await openWindow(page);
  await notes.getByRole('checkbox', { name: 'System notifications' }).check();
  await notes.getByRole('button', { name: 'Send a test' }).click();
  await page.waitForTimeout(300);
  // Either the switch isn't offered where they can't show, or the test says it failed; never an uncaught error
  expect(errors, 'uncaught errors from Send a test').toEqual([]);
});
