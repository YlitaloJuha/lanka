// What the cleanup in c887271 took away that the app still builds at run time: My tasks names its groups `mt-${group}`
// (tasks/MyTasks.tsx), so `.mt-late h3` was in use.

import type { Locator } from '@playwright/test';
import { expect, test } from './test.ts';
import { stateOf } from './people.ts';
import { apiCanvas, apiNote, apiTrack, resolvedColour, tokenOf } from './web-kit.ts';

test.use({ storageState: stateOf('ann') });

test('My tasks: the Late heading is in the late colour, the other headings are not', async ({ page, request }) => {
  await page.goto('/');
  const auth = await tokenOf(page, 'E2E cleanup');
  const canvasId = await apiCanvas(request, auth, 'E2E late heading');
  const late = await apiNote(request, auth, canvasId, '# CW Overdue thing');
  await apiTrack(request, auth, canvasId, late, { state: 'planned', due: '2000-01-02', owner: 'Ann Admin' });
  const later = await apiNote(request, auth, canvasId, '# CW Far off thing', { x: 400 });
  await apiTrack(request, auth, canvasId, later, { state: 'planned', due: '2999-01-02', owner: 'Ann Admin' });

  await page.reload();
  await page.getByRole('link', { name: /^My tasks/ }).click();
  const win = page.getByRole('region', { name: 'My tasks' });
  const lateGroup = win.getByRole('region', { name: /^Late, \d+$/ });
  await expect(lateGroup.getByRole('button', { name: /^CW Overdue thing/ })).toBeVisible();
  // The group is still built as mt-late
  await expect(lateGroup).toHaveClass(/\bmt-late\b/);
  const lateColour = await resolvedColour(page, 'var(--state-late)');
  const colourOf = (h3: Locator) => h3.evaluate((el) => getComputedStyle(el).color);
  await expect.poll(() => colourOf(lateGroup.locator('h3')), 'the Late heading in --state-late, as before c887271').toBe(lateColour);
  const laterHeading = await colourOf(win.getByRole('region', { name: /^Later, \d+$/ }).locator('h3'));
  expect(laterHeading, 'a heading that is not late').not.toBe(lateColour);
});
