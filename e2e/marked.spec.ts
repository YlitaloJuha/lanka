// The Marked filter: what people highlighted, tracked or not, in the Tasks window and on the project's page.

import { expect, test } from './test.ts';
import { newCanvas, panelTab, rewriteNote, stateOf } from './people.ts';

test.use({ storageState: stateOf('ann') });

test('Marked lists what someone highlighted, with its colour by name, in the window and on the page', async ({ page, request }) => {
  await page.goto('/');
  const token = await page.evaluate(async () => {
    const res = await fetch('/api/tokens', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'E2E marked' }) });
    return ((await res.json()) as { token: string }).token;
  });
  const auth = { authorization: `Bearer ${token}` };
  await newCanvas(page, 'E2E Marked');
  const canvasId = /\/c\/([^/?#]+)/.exec(page.url())![1]!;
  const add = async (text: string, x: number, track?: Record<string, string>) => {
    const made = await request.post(`/api/v1/canvases/${canvasId}/notes`, { headers: auth, data: { text, x, y: 0 } });
    const { id } = (await made.json()) as { id: string };
    if (track) expect((await request.patch(`/api/v1/canvases/${canvasId}/notes/${id}`, { headers: auth, data: track })).status()).toBe(200);
    return id;
  };
  const shape = async (noteId: string, id: string, data: Record<string, unknown>) => expect((await request.patch(`/api/v1/canvases/${canvasId}/notes/${noteId}/shapes/${id}`, { headers: auth, data })).status()).toBe(200);
  const flow = await add('# Flow\n```mermaid\nflowchart LR\n    A[Search] --> B[Notify]\n```\n', 0);
  const plan = await add('Release plan', 400, { state: 'planned' });
  await add('Dark mode', 800, { state: 'planned' });

  // Nothing marked: no tab
  await expect(page.getByRole('group', { name: /^Note: Dark mode/ })).toBeVisible();
  const win = await panelTab(page, 'Tasks');
  await expect(win.getByRole('tab', { name: 'All 2' })).toBeVisible();
  await expect(win.getByRole('tab', { name: /^Marked/ })).toHaveCount(0);

  // A tracked shape, a shape with only a mark, some words of a tracked note, some words of a note with nothing else
  await shape(flow, 'A', { state: 'planned', mark: 'pink' });
  await shape(flow, 'B', { mark: 'blue' });
  expect((await rewriteNote(request, auth, canvasId, plan, 'Release plan\n\nShip ==the beta== first')).status()).toBe(200);
  const risks = await add('Risks\n\nStill open: ==legal review==', 1200);

  // The tab counts all four; All still counts only what is tracked
  const tab = win.getByRole('tab', { name: 'Marked 4' });
  await expect(tab).toBeVisible();
  await expect(win.getByRole('tab', { name: 'All 3' })).toBeVisible();
  await tab.click();
  const rowOf = (name: string) => win.locator('.ft-item').filter({ has: page.getByRole('button', { name: new RegExp(`^${name}`) }) });
  for (const name of ['Search', 'Notify', 'Release plan', 'Risks']) await expect(rowOf(name)).toHaveCount(1);
  await expect(win.locator('.ft-item')).toHaveCount(4);

  // Each row names its colour beside the swatch; a note's marks are words
  const blue = rowOf('Notify').getByLabel('Highlighted blue');
  await expect(blue).toHaveText('Blue');
  await expect(blue.locator('.lk-mark-swatch')).toHaveClass(/is-blue/);
  expect(await blue.locator('.lk-mark-swatch').evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');
  await expect(rowOf('Search').getByLabel('Highlighted pink')).toHaveText('Pink');
  await expect(rowOf('Release plan').getByLabel('Words highlighted yellow')).toHaveText('Yellow');

  // A row with only a mark goes to its shape like any other
  await rowOf('Notify').getByRole('button', { name: /^Notify/ }).click();
  await expect(page.getByText('Showing: Notify')).toBeVisible();
  await page.getByRole('button', { name: 'Stop showing' }).click();
  await page.getByRole('button', { name: 'Back to the canvas' }).click();

  // Agents ask for the same; a mark alone joins no other list
  const items = async (query: string) => ((await (await request.get(`/api/v1/items?canvas=${canvasId}${query}`, { headers: auth })).json()) as { items: { label: string; marks?: string[] }[] }).items;
  expect((await items('&filter=marked')).map((i) => [i.label, i.marks]).sort()).toEqual([
    ['Notify', ['blue']],
    ['Release plan', ['yellow']],
    ['Risks', ['yellow']],
    ['Search', ['pink']],
  ]);
  expect((await items('')).map((i) => i.label).sort()).toEqual(['Dark mode', 'Release plan', 'Search']);

  // The page: the same tab, and each row's swatch by name
  await page.getByRole('complementary', { name: 'Panel' }).getByRole('link', { name: 'Project overview' }).click();
  await expect(page).toHaveURL(/\/p\/[^/]+\/features$/);
  const rows = page.getByRole('table', { name: /^Tasks in / }).getByRole('row').filter({ hasText: 'E2E Marked' });
  await expect(rows).toHaveCount(3);
  await expect(rows.filter({ hasText: 'Search' }).getByLabel('Highlighted pink')).toBeVisible();
  await page.getByRole('tab', { name: /^Marked \d/ }).click();
  await expect(rows).toHaveCount(4);
  await expect(rows.filter({ hasText: 'Notify' }).getByLabel('Highlighted blue')).toHaveText('Blue');
  await expect(rows.filter({ hasText: 'Risks' }).getByLabel('Words highlighted yellow')).toHaveText('Yellow');
  await expect(rows.filter({ hasText: 'Dark mode' })).toHaveCount(0);
  for (const name of ['Notify', 'Risks']) {
    await rows.filter({ hasText: name }).locator('button.pp-file').click();
    const item = page.getByRole('dialog', { name: 'Task: ' + name });
    await expect(item).toBeVisible({ timeout: 2000 });
    await item.getByRole('button', { name: 'Close the task' }).click();
  }

  // On the Kanban what has no state waits under No state, and on the canvas taking the marks off hides the tab
  await page.getByRole('button', { name: 'Kanban', exact: true }).click();
  await expect(page.getByLabel(/^No state: \d/).filter({ hasText: 'Notify' })).toBeVisible();
  await page.getByRole('button', { name: 'Table' }).click();
  await page.goto(`/c/${canvasId}`);
  await expect(win.getByRole('tab', { name: 'Marked 4' })).toBeVisible();
  await win.getByRole('tab', { name: /^All/ }).click();
  await shape(flow, 'A', { mark: null });
  await shape(flow, 'B', { mark: null });
  expect((await rewriteNote(request, auth, canvasId, plan, 'Release plan')).status()).toBe(200);
  await expect(win.getByRole('tab', { name: 'Marked 1' })).toBeVisible();
  expect((await rewriteNote(request, auth, canvasId, risks, 'Risks')).status()).toBe(200);
  await expect(win.getByRole('tab', { name: /^Marked/ })).toHaveCount(0);
});

test('the page leaves Marked out while nothing in the project is marked', async ({ page }) => {
  await page.route('**/items?filter=marked', (route) => route.fulfill({ json: { items: [] } }));
  await page.goto('/');
  await page.getByRole('link', { name: 'Personal overview' }).click();
  await expect(page.getByRole('tab', { name: /^All \d/ })).toBeVisible();
  await expect(page.getByRole('tab', { name: /^Marked/ })).toHaveCount(0);
});
