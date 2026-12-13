// The owner in a state menu: one row whichever it shows, and a search that floats, so nothing below it moves. A badge at
// a diagram's edge isn't cut off.

import { expect, test } from './test.ts';
import { stateOf, publishedProject } from './people.ts';
import { apiCanvas, apiNote, box, tokenOf } from './web-kit.ts';

test.use({ storageState: stateOf('ann') });

test('typing a name, choosing someone and changing them move nothing below the owner', async ({ page, request }) => {
  await page.goto('/');
  const auth = await tokenOf(page, 'E2E owner');
  const id = await apiCanvas(request, auth, 'E2E Owner row', 'project', await publishedProject(page, 'E2E Owner row project'));
  await apiNote(request, auth, id, 'Flow\n\n```mermaid\nflowchart LR\n  a[Pay] --> b[Ship]\n```\n', { x: 40, y: 120, w: 520 });
  await page.goto(`/c/${id}`);
  await page.locator('.mermaid g.node', { hasText: 'Pay' }).first().click();
  const pop = page.locator('.dg-pop');
  const trace = pop.getByRole('button', { name: 'Trace task' });
  await expect(trace).toBeDisabled();
  await pop.getByText('State, assignee, dates', { exact: true }).click();
  const start = pop.getByLabel('Start date', { exact: true });
  await start.scrollIntoViewIfNeeded();
  const where = async () => (await box(start)).y;
  const before = await where();

  const search = pop.getByRole('combobox', { name: 'Assignee' });
  await search.click();
  await search.pressSequentially('An');
  const list = page.getByRole('listbox', { name: 'People' });
  await expect(list).toBeVisible();
  expect(await list.evaluate((el) => getComputedStyle(el).position)).toBe('fixed');
  expect(await where()).toBe(before);
  const f = await box(search);
  const l = await box(list);
  expect(l.y).toBeGreaterThanOrEqual(f.y + f.height - 1);

  await list.getByRole('option', { name: /Ann Admin/ }).click();
  const chosen = pop.getByRole('button', { name: 'Assignee: Ann Admin. Choose another' });
  await expect(chosen).toBeVisible();
  await expect(trace).toBeEnabled();
  expect(await where()).toBe(before);
  // The name beside its picture, not under it
  const avatar = await box(chosen.locator('.avatar'));
  const words = await box(chosen.getByText('Ann Admin'));
  expect(words.x).toBeGreaterThanOrEqual(avatar.x + avatar.width);

  // Another owner in the same row; Esc goes back to who it is
  await chosen.click();
  await expect(pop.getByRole('combobox', { name: 'Another assignee' })).toBeFocused();
  expect(await where()).toBe(before);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(chosen).toBeVisible();
  await expect(pop).toBeVisible();
});

test('a badge on a shape at the foot of a diagram shows whole', async ({ page, request }) => {
  await page.goto('/');
  const auth = await tokenOf(page, 'E2E badge');
  const id = await apiCanvas(request, auth, 'E2E Badge edge', 'project', await publishedProject(page, 'E2E Badge edge project'));
  await apiNote(request, auth, id, 'Flow\n\n```mermaid\nflowchart LR\n  a@{ icon: "logos:aws-lambda", label: "Events" } --> b[Ship]\n  %% lanka a: planned, owner Ann Admin\n```\n', { x: 40, y: 120, w: 520 });
  await page.goto(`/c/${id}`);
  const svg = page.locator('.mermaid svg').first();
  await expect(svg).toBeVisible();
  const badge = page.locator('.mermaid svg .lk-track-owner').first();
  await expect(badge).toBeAttached();
  expect(await svg.evaluate((el) => getComputedStyle(el).overflow)).toBe('visible');
  const b = await box(badge);
  const n = await box(page.locator('.react-flow__node-text').first());
  expect(b.y + b.height).toBeLessThanOrEqual(n.y + n.height);
});
