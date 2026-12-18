// A button that does something meaningful answers the click with a short intent animation (motion.ts `data-intent`);
// opening a menu or a dropdown stays instant, and reduced motion plays nothing.

import { expect, test, type Page } from './test.ts';
import { stateOf } from './people.ts';

test.use({ storageState: stateOf('ann') });

/** Writes down every element as it takes the intent class, by its accessible name. */
const recordIntents = (page: Page) =>
  page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { __intents: string[] }).__intents = seen;
    new MutationObserver((changes) => {
      for (const c of changes) {
        const el = c.target as Element;
        if (el.classList.contains('lk-intent') && !/\blk-intent\b/.test(c.oldValue ?? '')) seen.push(el.getAttribute('aria-label') ?? el.getAttribute('title') ?? el.textContent?.trim() ?? '');
      }
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ['class'], attributeOldValue: true });
  });
const intents = (page: Page) => page.evaluate(() => (window as unknown as { __intents: string[] }).__intents);

test('an intent button plays its animation; a menu opening doesn’t', async ({ page }) => {
  await recordIntents(page);
  await page.goto('/');
  const create = page.locator('button.new-project');
  await expect(create).toHaveAttribute('data-intent', 'create');
  await create.click();
  await expect.poll(() => intents(page)).toEqual(['New project']);
  // It runs once, then lets go of its class
  await expect(create).not.toHaveClass(/lk-intent/);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  const menu = page.getByRole('button', { name: 'Profile', exact: true });
  await menu.click();
  await expect(page.getByRole('menu')).toBeVisible();
  await expect(menu).not.toHaveAttribute('data-intent');
  await page.keyboard.press('Escape');
  expect(await intents(page)).toEqual(['New project']);
});

test('reduced motion plays no intent', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await recordIntents(page);
  await page.goto('/');
  await page.locator('button.new-project').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(await intents(page)).toEqual([]);
});
