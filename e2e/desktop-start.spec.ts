// The desktop shell renders this local page before its engine can serve the workspace.
import { readFileSync } from 'node:fs';
import { MARK_PATHS, WORDMARK_PATHS } from '../apps/web/src/ui/brand.ts';
import { expect, test } from './test.ts';

const start = new URL('../apps/desktop-rs/ui/index.html', import.meta.url);

test('the offline startup page uses the app artwork and respects reduced motion', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await page.goto(start.href);
  const logo = page.getByRole('img', { name: 'Lanka' });
  await expect(logo).toBeVisible();
  expect(await logo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  const svg = readFileSync(new URL((await logo.getAttribute('src'))!, start), 'utf8');
  for (const path of [...MARK_PATHS, ...WORDMARK_PATHS]) expect(svg).toContain(path);
  await expect(page.getByRole('status')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).toBeHidden();
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
});

test('startup errors stay readable as plain text and retry goes through the desktop bridge', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 480 });
  await page.addInitScript(() => {
    Object.assign(window, { lankaApp: { retry: () => { location.search = ''; } } });
  });
  const error = 'Could not open <library>/' + 'a'.repeat(90);
  await page.goto(start.href + '?error=' + encodeURIComponent(error));
  await expect(page.getByRole('status')).toBeHidden();
  await expect(page.getByRole('alert')).toHaveText(error);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('status')).toBeVisible();
  await expect(page.getByRole('alert')).toBeHidden();
});
