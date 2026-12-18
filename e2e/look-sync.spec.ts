// A look follows its person: two browsers on the same engine follow each other through Personalize, on the built app, with no reload.
// The other specs keep this off (`lanka.lookSync` in setup.ts), so here each browser starts without it.

import { readFileSync } from 'node:fs';
import { expect, test, type Page } from './test.ts';
import { firstStart, freshEngine, stateOf, urlOf } from './people.ts';
import type { Browser } from '@playwright/test';

type Who = 'ann' | 'bea';

/** A signed-in browser of its own, new to this account, with what it has saved (`local`). */
async function browserOf(browser: Browser, who: Who, local: Record<string, string> = {}): Promise<Page> {
  const state = JSON.parse(readFileSync(stateOf(who), 'utf8')) as { cookies: unknown[]; origins: { origin: string; localStorage: { name: string; value: string }[] }[] };
  const origins = state.origins.map((o) => ({ ...o, localStorage: [...o.localStorage.filter((e) => e.name !== 'lanka.lookSync'), ...Object.entries(local).map(([name, value]) => ({ name, value }))] }));
  const context = await browser.newContext({ storageState: { ...state, origins } as never, baseURL: urlOf(who) });
  const page = await context.newPage();
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Profile', exact: true })).toBeVisible();
  return page;
}

/** A browser of its own on an engine at `url`, with what it has saved (`local`). */
async function browserAt(browser: Browser, url: string, local: Record<string, string> = {}): Promise<Page> {
  const localStorage = Object.entries(local).map(([name, value]) => ({ name, value }));
  const context = await browser.newContext({ baseURL: url, storageState: { cookies: [], origins: [{ origin: url, localStorage }] } });
  const page = await context.newPage();
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Profile', exact: true })).toBeVisible();
  return page;
}

const css = (page: Page, name: string, on = 'html') => page.evaluate(([name, on]) => getComputedStyle(document.querySelector(on!)!).getPropertyValue(name!).trim(), [name, on]);
const saved = (page: Page) => page.evaluate(() => [localStorage.getItem('lanka.look'), localStorage.getItem('lanka.theme')]);
const accountLook = (page: Page) => page.evaluate(async () => (await (await fetch('/api/me/look')).json()) as { look: Record<string, unknown>; at: number });
const setAccount = (page: Page, look: object) => page.evaluate(async (look) => void (await fetch('/api/me/look', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(look) })), look);

async function personalize(page: Page) {
  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Personalize…' }).click();
  return page.getByRole('dialog', { name: 'Personalize' });
}

test.afterAll(async ({ browser }) => {
  // What's left on the accounts reaches nobody else: the other specs keep this off
  for (const who of ['ann', 'bea'] as const) {
    const page = await browserOf(browser, who);
    await setAccount(page, {});
    await page.context().close();
  }
});

test('two browsers follow each other, colour per part and theme too, with no reload', async ({ browser }) => {
  test.setTimeout(60_000);
  const laptop = await browserOf(browser, 'bea');
  const other = await browserOf(browser, 'bea');
  await setAccount(laptop, {});
  await expect.poll(() => css(other, '--accent-fill')).toContain('#1f57e0');

  // An accent chosen on one shows on the other, and the Personalize there says so
  const dialog = await personalize(laptop);
  const otherDialog = await personalize(other);
  await other.evaluate(() => {
    const root = document.documentElement;
    const fades = { count: 0, on: false };
    (window as unknown as { fades: typeof fades }).fades = fades;
    new MutationObserver(() => {
      const on = root.classList.contains('is-look-change');
      if (on && !fades.on) fades.count++;
      fades.on = on;
    }).observe(root, { attributes: true, attributeFilter: ['class'] });
  });
  await dialog.getByRole('radio', { name: 'Teal' }).click();
  await expect.poll(() => css(other, '--accent-fill')).toContain('#0d7a6e');
  // One fade, through the same way as a choice made here
  await expect.poll(() => other.evaluate(() => (window as unknown as { fades: { count: number; on: boolean } }).fades)).toEqual({ count: 1, on: false });
  await expect(otherDialog.getByRole('radio', { name: 'Teal' })).toHaveAttribute('aria-checked', 'true');
  expect((await saved(other))[0]).toContain('#0d7a6e');

  // Surfaces and the pattern
  await dialog.getByRole('radio', { name: 'Warm' }).click();
  await expect.poll(() => css(other, '--frame-bg')).toContain('#e9e3d6');
  await dialog.getByRole('combobox', { name: 'Background texture' }).selectOption('lines');
  await expect(otherDialog.getByRole('combobox', { name: 'Background texture' })).toHaveValue('lines');

  // One part on its own: the frame, and only the frame
  await dialog.getByText('Colour each part').click();
  await dialog.getByRole('radiogroup', { name: 'Frame colour' }).getByRole('radio', { name: 'Plum' }).click();
  await expect.poll(() => css(other, '--frame-bg', '.app.shell')).not.toContain('#e9e3d6');
  expect(await css(other, '--island', '.shell-page')).toContain('#fffdf9');

  // The other way, while the first keeps its dialog open: the theme
  await otherDialog.getByRole('radio', { name: 'Dark' }).click();
  await expect.poll(() => laptop.evaluate(() => document.documentElement.dataset.theme)).toBe('dark');
  await expect(dialog.getByRole('radio', { name: 'Dark' })).toHaveAttribute('aria-checked', 'true');
  await expect.poll(() => css(laptop, '--island', '.shell-page')).toContain('#1b1814');

  const wheel = (d: typeof dialog) => d.getByRole('radiogroup', { name: 'Scroll wheel' });
  const otherWheel = await wheel(otherDialog).getByRole('radio', { checked: true }).textContent();
  await wheel(dialog).getByRole('radio', { checked: false }).click();
  await expect(wheel(otherDialog).getByRole('radio', { checked: true })).toHaveText(otherWheel!);
  await dialog.getByRole('button', { name: 'Done' }).click();

  // Revert to defaults follows as well: the same answer on both, and nothing left in either
  await otherDialog.getByRole('button', { name: "Revert to defaults" }).click();
  await expect.poll(async () => (await saved(laptop))[0]).toBeNull();
  await expect.poll(() => css(laptop, '--accent-fill')).toContain('#1f57e0');
  await expect(laptop.locator('#lk-look-parts')).toHaveCount(0);
  await expect.poll(async () => (await accountLook(laptop)).look).toEqual({});
});

test('this browser’s copy paints first, with the account unreachable too, and a page that slept catches up', async ({ browser }) => {
  test.setTimeout(60_000);
  const page = await browserOf(browser, 'bea');
  const dialog = await personalize(page);
  await dialog.getByRole('radio', { name: 'Violet' }).click();
  await expect.poll(async () => (await accountLook(page)).look).toEqual({ accent: '#6e3fc4' });
  await dialog.getByRole('button', { name: 'Done' }).click();

  // The first thing the page runs already has it, before any answer from the account
  await page.route('**/api/me/look', (route) => route.abort());
  await page.reload();
  await expect(page.getByRole('button', { name: 'Profile', exact: true })).toBeVisible();
  expect(await css(page, '--accent-fill')).toContain('#6e3fc4');

  // A change made elsewhere: the account's look is in the person's own doc, so it arrives here by itself
  const other = await browserOf(browser, 'bea');
  await setAccount(other, { accent: '#0d7a6e' });
  await page.unroute('**/api/me/look');
  await expect.poll(() => css(page, '--accent-fill')).toContain('#0d7a6e');
});

test('a browser with a look of its own meets the account: nothing is lost without asking', async ({ browser }) => {
  test.setTimeout(90_000);
  const question = (page: Page) => page.getByRole('status', { name: 'Which look to keep' });
  // An account no look ever reached: a new engine
  const engine = await freshEngine();
  try {
    const start = await (await browser.newContext({ baseURL: engine.url })).newPage();
    await firstStart(start, 'Fay Fresh');
    const prompt = start.getByRole('dialog', { name: 'New canvas' });
    await prompt.getByLabel('Title').fill('Fay Start');
    await prompt.getByRole('button', { name: 'Create canvas' }).click();
    await expect(start).toHaveURL(/\/c\//);
    await start.evaluate(() => fetch('/api/me/onboarding', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tipsOff: true, tour: 'ended' }) }));
    await start.context().close();
    const browserOf = (_b: Browser, _who: string, local: Record<string, string> = {}) => browserAt(browser, engine.url, local);

    // The first browser with a look starts the account, and asks nothing
    const first = await browserOf(browser, 'ann', { 'lanka.look': JSON.stringify({ accent: '#0d7a6e', surfaces: 'warm' }) });
    await expect.poll(async () => (await accountLook(first)).look).toEqual({ accent: '#0d7a6e', surfaces: 'warm' });
    await expect(question(first)).toHaveCount(0);

    // A browser with nothing of its own takes the account's, silently
    const empty = await browserOf(browser, 'ann');
    await expect.poll(() => css(empty, '--accent-fill')).toContain('#0d7a6e');
    await expect(question(empty)).toHaveCount(0);

    // One with another look: it stays as it is until the person says
    const own = await browserOf(browser, 'ann', { 'lanka.look': JSON.stringify({ accent: '#c2363d' }), 'lanka.theme': 'dark' });
    await expect(question(own)).toBeVisible();
    expect(await css(own, '--accent-fill')).toContain('#c2363d');
    expect(await own.evaluate(() => document.documentElement.dataset.theme)).toBe('dark');
    expect((await accountLook(own)).look).toEqual({ accent: '#0d7a6e', surfaces: 'warm' });
    await expect(question(empty)).toHaveCount(0);

    // A reload doesn't answer it
    await own.reload();
    await expect(question(own)).toBeVisible();

    // Keep this browser's: it goes to the account, and the others follow
    await question(own).getByRole('button', { name: "Keep this browser's" }).click();
    await expect(question(own)).toHaveCount(0);
    await expect.poll(() => css(empty, '--accent-fill')).toContain('#c2363d');
    await expect.poll(() => empty.evaluate(() => document.documentElement.dataset.theme)).toBe('dark');
    await own.reload();
    await expect(own.getByRole('button', { name: 'Profile', exact: true })).toBeVisible();
    await expect(question(own)).toHaveCount(0);

    // Use my account's: this browser takes it, and isn't asked again
    const another = await browserOf(browser, 'ann', { 'lanka.look': JSON.stringify({ accent: '#6e3fc4' }) });
    await question(another).getByRole('button', { name: "Use my account's" }).click();
    await expect.poll(() => css(another, '--accent-fill')).toContain('#c2363d');
    expect((await accountLook(another)).look).toEqual({ theme: 'dark', accent: '#c2363d' });
    await another.reload();
    await expect(another.getByRole('button', { name: 'Profile', exact: true })).toBeVisible();
    await expect(question(another)).toHaveCount(0);

    // Choosing something answers it too: the last change wins
    const third = await browserOf(browser, 'ann', { 'lanka.look': JSON.stringify({ accent: '#b8327a' }) });
    await expect(question(third)).toBeVisible();
    const dialog = await personalize(third);
    await dialog.getByRole('radio', { name: 'Green' }).click();
    await expect(question(third)).toHaveCount(0);
    await expect.poll(() => css(empty, '--accent-fill')).toContain('#1e7a45');
    await dialog.getByRole('button', { name: "Revert to defaults" }).click();
    await expect.poll(async () => (await accountLook(third)).look).toEqual({});
  } finally {
    await engine.stop();
  }
});


test('a light frame requests light native glass even on a dark desktop', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.addInitScript(() => {
    localStorage.setItem('lanka.lookSync', 'off');
    localStorage.setItem('lanka.theme', 'light');
    Object.assign(window, { lankaApp: { frost: 'mac', setTheme: (theme: string) => { document.documentElement.dataset.material = theme; } } });
  });
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-frost', 'mac');
  await expect(page.locator('html')).toHaveAttribute('data-material', 'light', { timeout: 1500 });
});
