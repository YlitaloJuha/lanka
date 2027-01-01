// Detail popovers (ui/Detail.tsx): a piece of info explains itself on hover after a moment and at once on keyboard focus;
// after one shows, its neighbours show at once. Submenus survive a diagonal move toward them (ui/Submenu.tsx); menus grow
// from where they were opened (motion.ts `growFrom`).

import { expect, test, type Page } from './test.ts';
import { stateOf } from './people.ts';
import { apiCanvas, apiNote, apiTrack, tokenOf } from './web-kit.ts';

test.use({ storageState: stateOf('ann') });

const DELAY_MS = 500;

/** A canvas with two tracked notes side by side, open, with their state chips drawn. */
async function twoTracked(page: Page, request: Parameters<typeof apiNote>[0], title: string) {
  await page.goto('/');
  const auth = await tokenOf(page, 'E2E detail');
  const canvasId = await apiCanvas(request, auth, title);
  const a = await apiNote(request, auth, canvasId, 'Popover alpha', { x: 0, w: 280 });
  const b = await apiNote(request, auth, canvasId, 'Popover beta', { x: 320, w: 280 });
  await apiTrack(request, auth, canvasId, a, { state: 'in-progress', priority: 'high', due: '2031-03-14' });
  await apiTrack(request, auth, canvasId, b, { state: 'planned' });
  await page.goto(`/c/${canvasId}`);
  const chipOf = (name: string) => page.getByRole('group', { name: new RegExp(`^Note: ${name}`) }).locator('.lk-state-chip');
  await expect(chipOf('Popover alpha')).toBeVisible();
  await expect(chipOf('Popover beta')).toBeVisible();
  return { login: chipOf('Popover alpha'), billing: chipOf('Popover beta') };
}

const centre = async (l: { boundingBox(): Promise<{ x: number; y: number; width: number; height: number } | null> }) => {
  const b = (await l.boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

// Keep the app's hover timer still while Playwright crosses the process boundary.
// On a busy runner even a short real-time wait can overshoot the whole delay.
async function timedChips(page: Page, request: Parameters<typeof apiNote>[0], title: string) {
  const start = Date.UTC(2027, 0, 1, 12);
  await page.clock.install({ time: start });
  const chips = await twoTracked(page, request, title);
  await page.clock.pauseAt(start + 60_000);
  return chips;
}

test('a detail popover opens on hover after a moment and closes on leave', async ({ page, request }) => {
  const { login } = await timedChips(page, request, 'E2E Detail hover');
  const tip = page.getByRole('tooltip');
  const at = await centre(login);
  await page.mouse.move(at.x, at.y);
  await page.clock.runFor(DELAY_MS - 1);
  await expect(tip).toHaveCount(0);
  await page.clock.runFor(1);
  await expect(tip).toBeVisible();
  await expect(tip).toContainText('In progress');
  await expect(tip).toContainText('High');
  // The due date in full, and how far off
  await expect(tip).toContainText('Friday, 14 March 2031');
  await expect(tip).toContainText(/in \d+ years?/);
  await page.mouse.move(at.x, at.y + 200);
  await expect(tip).toHaveCount(0);
});

test('a detail popover opens at once on keyboard focus, describes it, and Esc closes it', async ({ page, request }) => {
  const { login } = await twoTracked(page, request, 'E2E Detail focus');
  await page.keyboard.press('Shift');
  await login.focus();
  const tip = page.getByRole('tooltip');
  await expect(tip).toBeVisible({ timeout: DELAY_MS / 2 });
  await expect(tip).toContainText('Click or press S to change');
  const id = await tip.getAttribute('id');
  await expect(login).toHaveAttribute('aria-describedby', id!);
  await page.keyboard.press('Escape');
  await expect(tip).toHaveCount(0);
  await expect(login).toBeFocused();
  await expect(login).not.toHaveAttribute('aria-describedby', id!);
});

test('after one detail popover shows, its neighbours show at once until the pointer rests off them', async ({ page, request }) => {
  const { login, billing } = await timedChips(page, request, 'E2E Detail group');
  const tip = page.getByRole('tooltip');
  const a = await centre(login);
  const b = await centre(billing);
  await page.mouse.move(a.x, a.y);
  await page.clock.runFor(DELAY_MS);
  await expect(tip).toContainText('In progress');

  // Straight to the neighbour: no wait, no grow
  await page.mouse.move(b.x, b.y);
  await expect(tip).toContainText('Planned', { timeout: DELAY_MS / 2 });
  await expect(tip).toHaveClass(/is-quick/);

  // Rest off them, and the next one waits again
  await page.mouse.move(b.x, b.y + 220);
  await expect(tip).toHaveCount(0);
  await page.clock.runFor(900);
  await page.mouse.move(a.x, a.y);
  await page.clock.runFor(DELAY_MS - 1);
  await expect(tip).toHaveCount(0);
  await page.clock.runFor(1);
  await expect(tip).toContainText('In progress');
  await expect(tip).not.toHaveClass(/is-quick/);
});

test('a submenu stays open while the pointer crosses other rows toward it, and closes when it heads elsewhere', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  const row = page.getByRole('menuitem', { name: 'Theme' });
  const sub = page.getByRole('menu', { name: 'Theme' });
  const r = (await row.boundingBox())!;
  await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
  await expect(sub).toBeVisible();

  // Diagonally down and right to its last row, across the rows below Theme
  const last = (await sub.getByRole('menuitemradio').last().boundingBox())!;
  const from = { x: r.x + r.width * 0.4, y: r.y + r.height / 2 };
  const to = { x: last.x + 24, y: last.y + last.height / 2 };
  const under = page.getByRole('menuitem', { name: 'Accounts' });
  const accounts = (await under.boundingBox())!;
  expect(to.y).toBeGreaterThan(accounts.y + accounts.height);
  await page.mouse.move(from.x, from.y);
  // In one go: a pause on the way longer than the aim's 400 ms closes it, and a slow runner's checks between steps make one
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await expect(sub).toBeVisible();
  await page.waitForTimeout(500);
  await expect(sub).toBeVisible();
  await expect(sub.getByRole('menuitemradio').last()).toBeVisible();

  // Back to Theme, then straight down to another row: it closes
  await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
  await expect(sub).toBeVisible();
  await page.mouse.move(accounts.x + 20, accounts.y + accounts.height / 2, { steps: 4 });
  await expect(sub).toBeHidden();
});

test('a submenu works by keyboard: → opens it on its first row, ← closes it, Esc closes it alone', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Profile', exact: true }).focus();
  await page.keyboard.press('ArrowDown');
  const row = page.getByRole('menuitem', { name: 'Theme' });
  await expect(page.getByRole('menuitem', { name: 'Personalize…' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(row).toBeFocused();
  await page.keyboard.press('ArrowRight');
  const sub = page.getByRole('menu', { name: 'Theme' });
  await expect(sub.getByRole('menuitemradio').first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(sub.getByRole('menuitemradio').nth(1)).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(sub).toBeHidden();
  await expect(row).toBeFocused();
  await expect(row).toHaveAttribute('aria-expanded', 'false');
  await page.keyboard.press('ArrowRight');
  await expect(sub).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sub).toBeHidden();
  await expect(page.getByRole('menu').first()).toBeVisible();
});

test('a menu grows from where it was clicked', async ({ page }) => {
  await page.goto('/');
  const button = page.getByRole('button', { name: 'Profile', exact: true });
  const b = (await button.boundingBox())!;
  await page.mouse.click(b.x + 12, b.y + b.height / 2);
  const menu = page.getByRole('menu').first();
  await expect(menu).toBeVisible();
  await page.waitForTimeout(400);
  const [ox, oy] = await menu.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const [x, y] = getComputedStyle(el).transformOrigin.split(' ').map(parseFloat);
    return [r.left + x!, r.top + y!];
  });
  expect(Math.abs(ox - (b.x + 12))).toBeLessThan(6);
  // Profile sits below its menu. The origin stays on the nearest edge.
  const box = (await menu.boundingBox())!;
  expect(box.y + box.height).toBeLessThan(b.y);
  expect(Math.abs(oy - (box.y + box.height))).toBeLessThan(6);
});

test('Profile opens Accounts and restores focus after the dialog closes', async ({ page }) => {
  await page.goto('/tasks');
  const profile = page.getByRole('button', { name: 'Profile', exact: true });
  await profile.press('Enter');
  await page.getByRole('menuitem', { name: 'Accounts' }).press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(dialog.getByRole('heading', { name: 'Accounts', level: 1 })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(profile).toBeFocused();
  await expect(profile).toHaveAttribute('aria-expanded', 'false');
});
