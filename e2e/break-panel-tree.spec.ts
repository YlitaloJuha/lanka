// Bugs found breaking the Projects tree: what nests where, what moves a row, the keyboard. See REPORT.md (T1…). Each test fails today.

import { expect, test } from './test.ts';
import { arrived, hostedProject, pageAs, stateOf } from './people.ts';
import { apiCanvas, apiNote, tokenOf } from './web-kit.ts';
import { fillItems, flowCanvas, goneCount, hold, insideOf, postAs, quiet, rowOf, treeOf } from './break-panel-kit.ts';

test.use({ storageState: stateOf('ann'), viewport: { width: 1400, height: 900 } });

test('T2 renaming a canvas inside another never pulls it out', async ({ page, request }) => {
  await page.goto('/');
  const auth = await tokenOf(page, 'T2');
  const outer = await flowCanvas(request, auth, 'T2 outer');
  const inner = await apiCanvas(request, auth, 'T2 inner', 'project');
  await hold(request, auth, outer, inner);
  const group = insideOf(page, 'T2 outer');
  await expect(group.getByRole('link', { name: /^T2 inner/ })).toBeVisible({ timeout: 15_000 });
  await quiet(page);
  const row = group.locator('.row').first();
  await row.hover();
  await row.getByRole('button', { name: 'Rename T2 inner' }).click();
  await page.getByRole('textbox', { name: 'Canvas name' }).fill('T2 inner two');
  await page.keyboard.press('Enter');
  expect(await goneCount(page, () => group.count(), 1500), 'looks (every 100 ms) with the canvas out of its holder').toBe(0);
});

test('T3 a keyboard rename of a canvas inside another puts focus back on its link', async ({ page, request }) => {
  await page.goto('/');
  const auth = await tokenOf(page, 'T3');
  const outer = await flowCanvas(request, auth, 'T3 outer');
  const inner = await apiCanvas(request, auth, 'T3 inner', 'project');
  await hold(request, auth, outer, inner);
  const group = insideOf(page, 'T3 outer');
  await expect(group.getByRole('link', { name: /^T3 inner/ })).toBeVisible({ timeout: 15_000 });
  await quiet(page);
  await group.getByRole('link', { name: /^T3 inner/ }).focus();
  await page.keyboard.press('F2');
  await page.getByRole('textbox', { name: 'Canvas name' }).fill('T3 inner two');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(1500);
  await expect(group.getByRole('link', { name: /^T3 inner two/ })).toBeFocused({ timeout: 100 });
});

test('T4 the caret folds a branch around the canvas you are on, or isn’t offered', async ({ page, request }) => {
  await page.goto('/');
  const auth = await tokenOf(page, 'T4');
  const outer = await flowCanvas(request, auth, 'T4 outer');
  const inner = await apiCanvas(request, auth, 'T4 inner', 'project');
  await hold(request, auth, outer, inner);
  await page.goto(`/c/${inner}`);
  const group = insideOf(page, 'T4 outer');
  await expect(group).toBeVisible({ timeout: 15_000 });
  const parent = treeOf(page).getByRole('link', { name: /^T4 outer/ });
  const caret = parent.locator('.row-caret');
  if (await caret.count()) {
    await caret.click();
    await expect(group).toHaveCount(0, { timeout: 1000 });
  }
});

test('T5 a canvas held by a ring’s canvas nests whatever the sort order', async ({ page, request }) => {
  await page.goto('/');
  const auth = await tokenOf(page, 'T5');
  const a = await flowCanvas(request, auth, 'T5 1 ring A');
  const b = await flowCanvas(request, auth, 'T5 2 ring B');
  const tail = await flowCanvas(request, auth, 'T5 0 tail');
  await hold(request, auth, a, b.id);
  await hold(request, auth, b, a.id);
  await hold(request, auth, a, tail.id, 'b');
  await page.getByRole('button', { name: 'View options' }).click();
  await page.locator('.view-options').getByRole('button', { name: 'Name', exact: true }).click();
  await page.keyboard.press('Escape');
  await page.mouse.move(900, 500);
  await quiet(page);
  await expect(insideOf(page, 'T5 1 ring A').getByRole('link', { name: /^T5 2 ring B/ })).toBeVisible();
  // Listed first ("T5 0 …"), the tail goes on top; given a title that sorts after the ring, it nests
  await expect(insideOf(page, 'T5 1 ring A').getByRole('link', { name: /^T5 0 tail/ })).toBeVisible({ timeout: 1000 });
});

test('T6 a canvas held in its own project nests there, also when a holder elsewhere sorts first', async ({ page, request }) => {
  await page.goto('/');
  const auth = await tokenOf(page, 'T6');
  const project = (await postAs(page, '/api/projects', { name: 'T6 Other' })).body.id!;
  const inner = await apiCanvas(request, auth, 'T6 inner', 'project');
  const same = await flowCanvas(request, auth, 'T6 same');
  // Canvas ids are random: a holder in the other project whose id sorts before the one in this project
  let other: { id: string; note: string } | undefined;
  for (let i = 0; i < 40 && !other; i++) {
    const res = await request.post('/api/v1/canvases', { headers: auth, data: { title: `T6 elsewhere ${i}`, projectId: project, visibility: 'project' } });
    const id = ((await res.json()) as { id: string }).id;
    if (id < same.id) other = { id, note: await apiNote(request, auth, id, 'x\n\n```mermaid\nflowchart LR\n  a[Pay] --> b[Ship]\n```\n') };
  }
  test.skip(!other, 'no canvas id sorted first');
  await hold(request, auth, same, inner);
  await hold(request, auth, other!, inner);
  await quiet(page);
  await expect(insideOf(page, 'T6 same').getByRole('link', { name: /^T6 inner/ })).toBeVisible({ timeout: 1000 });
});

test('T7 canvases of a hosted project nest on the other member’s computer too, with their rims', async ({ page, request, browser }) => {
  await page.goto('/');
  const auth = await tokenOf(page, 'T7');
  const her = await pageAs(browser, 'bea');
  await her.goto('/');
  const project = await hostedProject(page, her, `T7 Hosted ${Date.now()}`);
  const made = async (title: string) => (await postAs(page, '/api/canvases', { title, projectId: project })).body.id!;
  const [holder, kid] = [await made('T7 holder'), await made('T7 kid')];
  const note = await apiNote(request, auth, holder, 'x\n\n```mermaid\nflowchart LR\n  a[Pay] --> b[Ship]\n```\n');
  await hold(request, auth, { id: holder, note }, kid);
  await fillItems(request, auth, kid, 1, 2);
  await arrived(her, kid);
  await quiet(page);
  await her.goto('/');
  await expect(treeOf(her).getByRole('link', { name: /^T7 kid/ })).toBeVisible({ timeout: 15_000 });
  await expect(insideOf(her, 'T7 holder').getByRole('img', { name: '1 of 2 done' })).toBeVisible({ timeout: 15_000 });
});

test('T8 a rim whose first ask failed shows once the server answers again', async ({ page, request }) => {
  await page.goto('/');
  const auth = await tokenOf(page, 'T8');
  const outer = await flowCanvas(request, auth, 'T8 outer');
  const inner = await apiCanvas(request, auth, 'T8 inner', 'project');
  await fillItems(request, auth, inner, 1, 2);
  let down = true;
  await page.route('**/api/canvas-outlines**', (r) => (down ? r.abort() : r.continue()));
  await hold(request, auth, outer, inner);
  const group = insideOf(page, 'T8 outer');
  await expect(group).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(500);
  down = false;
  // A change inside, which sends `outline`, and the window taking focus again
  await fillItems(request, auth, inner, 0, 1);
  await page.waitForTimeout(2500);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(group.locator('.rim-meter')).toBeVisible({ timeout: 2000 });
});

test('T10 Alt+← on a holder’s link stays the browser’s', async ({ page, request }) => {
  await page.goto('/');
  const auth = await tokenOf(page, 'T10');
  const outer = await flowCanvas(request, auth, 'T10 outer');
  const inner = await apiCanvas(request, auth, 'T10 inner', 'project');
  await hold(request, auth, outer, inner);
  const group = insideOf(page, 'T10 outer');
  await expect(group).toBeVisible({ timeout: 15_000 });
  const link = treeOf(page).getByRole('link', { name: /^T10 outer/ });
  await link.focus();
  await page.keyboard.press('Alt+ArrowLeft');
  await page.waitForTimeout(200);
  expect(await group.count(), 'Alt+← folded the branch').toBe(1);
});

test('T11 folding is a control assistive tech can reach', async ({ page, request }) => {
  await page.goto('/');
  const auth = await tokenOf(page, 'T11');
  const outer = await flowCanvas(request, auth, 'T11 outer');
  const inner = await apiCanvas(request, auth, 'T11 inner', 'project');
  await hold(request, auth, outer, inner);
  await expect(insideOf(page, 'T11 outer')).toBeVisible({ timeout: 15_000 });
  await expect(rowOf(page, 'T11 outer').getByRole('button', { name: /canvases inside/i })).toBeVisible({ timeout: 500 });
});

test('T12 Deleted: Restore can be reached without a mouse', async ({ page, request }) => {
  await page.goto('/');
  const auth = await tokenOf(page, 'T12');
  const id = await apiCanvas(request, auth, 'T12 in the trash', 'project');
  await page.evaluate((i) => fetch(`/api/canvases/${i}`, { method: 'DELETE' }), id);
  await page.getByRole('navigation', { name: 'Sidebar' }).getByRole('button', { name: 'Deleted', exact: true }).click();
  const win = page.getByRole('dialog', { name: 'Deleted' });
  await expect(win.locator('.row-title', { hasText: 'T12 in the trash' })).toBeVisible();
  await page.mouse.move(900, 500);
  // By role: `display: none` until the row is hovered takes it out of Tab order and the accessibility tree
  await expect(win.getByRole('button', { name: 'Restore T12 in the trash' })).toBeVisible({ timeout: 500 });
});
