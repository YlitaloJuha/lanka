// Detail popovers across the app (ui/Detail.tsx): a canvas row in the sidebar says who last changed it, what and when;
// a task in My tasks gives its deadline, owner, state and recent changes.

import { expect, test } from './test.ts';
import { stateOf } from './people.ts';
import { apiCanvas, apiNote, apiTrack, tokenOf } from './web-kit.ts';

test.use({ storageState: stateOf('ann') });

test('a canvas row in the sidebar shows its last edit on hover', async ({ page, request }) => {
  await page.goto('/');
  const auth = await tokenOf(page, 'E2E hover');
  const canvasId = await apiCanvas(request, auth, 'E2E Hover canvas');
  const note = await apiNote(request, auth, canvasId, '# Hover checkout\nThe cart.');
  await apiTrack(request, auth, canvasId, note, { state: 'planned' });

  const row = page.getByRole('navigation', { name: 'Canvases' }).getByRole('link', { name: /^E2E Hover canvas/ });
  const tip = page.getByRole('tooltip');
  await expect(async () => {
    await page.reload();
    await row.hover();
    await expect(tip).toContainText('Last edit', { timeout: 2000 });
  }).toPass();
  await expect(tip).toContainText('E2E Hover canvas');
  await expect(tip).toContainText('Hover checkout');
  await expect(tip).toContainText(/just now|minute/);
  await expect(tip).toContainText(/Notes\s*1/);

  // Keyboard focus shows it at once and describes the link
  await page.mouse.move(600, 600);
  await expect(tip).toHaveCount(0);
  await page.keyboard.press('Shift');
  await row.focus();
  await expect(tip).toContainText('Last edit');
  await expect(row).toHaveAttribute('aria-describedby', (await tip.getAttribute('id'))!);
});

test('a task in My tasks shows its deadline, owner and recent changes on hover', async ({ page, request }) => {
  await page.goto('/');
  const auth = await tokenOf(page, 'E2E hover tasks');
  const canvasId = await apiCanvas(request, auth, 'E2E Hover tasks');
  const note = await apiNote(request, auth, canvasId, '# Hover deadline task');
  await apiTrack(request, auth, canvasId, note, { state: 'in-progress', owner: 'Ann Admin', due: '2031-03-14', labels: ['ui'] });

  await page.goto('/tasks');
  const win = page.getByRole('region', { name: 'My tasks' });
  const task = win.getByRole('button', { name: /^Hover deadline task/ });
  await expect(task).toBeVisible();
  await task.hover();
  const tip = page.getByRole('tooltip');
  await expect(tip).toContainText('Hover deadline task');
  await expect(tip).toContainText('In progress');
  await expect(tip).toContainText('Friday, 14 March 2031');
  await expect(tip).toContainText(/in \d+ years?/);
  await expect(tip).toContainText('Ann Admin');
  await expect(tip).toContainText('ui');
  await expect(tip).toContainText('E2E Hover tasks');
  await expect(tip).toContainText('Recent');
});
