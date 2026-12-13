// Milestones: a project's dated goals made in the Overview page's dialog, an item put in one from its state menu (its
// child follows), the page filtered to one with its progress, the Timeline's milestone rows, the Tasks window's
// filter, and closing one that moves what isn't done to the next.

import { expect, test } from './test.ts';
import { ANN, panelTab, stateOf, clickCanvas } from './people.ts';

test.use({ storageState: stateOf('ann') });

const day = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

test('milestones: make, fill, follow and close', async ({ page, request }) => {
  test.setTimeout(60_000);
  await page.goto('/');
  const { token, projectId } = await page.evaluate(async () => {
    const json = <T,>(url: string, body: unknown) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json() as Promise<T>);
    const { token } = await json<{ token: string }>('/api/tokens', { name: 'E2E milestones' });
    const { id } = await json<{ id: string }>('/api/projects', { name: 'Rover crew' });
    return { token, projectId: id };
  });
  const auth = { authorization: `Bearer ${token}` };
  const made = await request.post('/api/v1/canvases', { headers: auth, data: { title: 'E2E Milestones', projectId } });
  const canvasId = ((await made.json()) as { id: string }).id;
  const add = async (text: string, x: number, track: Record<string, unknown>) => {
    const note = await request.post(`/api/v1/canvases/${canvasId}/notes`, { headers: auth, data: { text, x, y: 0 } });
    const { id } = (await note.json()) as { id: string };
    expect((await request.patch(`/api/v1/canvases/${canvasId}/notes/${id}`, { headers: auth, data: track })).status()).toBe(200);
    return id;
  };
  const search = await add('Search page', 0, { state: 'in-progress', owner: ANN.name, due: day(3), estimate: 5 });
  const filters = await add('Search filters', 400, { state: 'done', parent: search, due: day(2) });
  await add('Write the docs', 800, { state: 'planned', due: day(10) });

  // The Overview page: the dialog makes two prototypes (the first under way now) and a field test
  await page.goto(`/p/${projectId}/features`);
  await page.getByRole('button', { name: 'Milestones…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Milestones in Rover crew' });
  await expect(dialog.getByLabel('Kind')).toHaveCount(0);
  const create = async (name: string, start: string, end: string) => {
    await dialog.getByRole('button', { name: 'New milestone' }).click();
    await dialog.getByLabel('Name').fill(name);
    if (start) await dialog.getByLabel(/^Starts/).fill(start);
    await dialog.getByLabel('Target date').fill(end);
    await dialog.getByRole('button', { name: 'Create' }).click();
    await expect(dialog.getByRole('list', { name: 'Open milestones' }).getByText(name, { exact: true })).toBeVisible();
  };
  // Ending before it starts says so, as the server would
  await dialog.getByRole('button', { name: 'New milestone' }).click();
  await dialog.getByLabel('Name').fill('Prototype A');
  await dialog.getByLabel(/^Starts/).fill(day(5));
  await dialog.getByLabel('Target date').fill(day(-2));
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(dialog.getByRole('alert')).toContainText('ends before it starts');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await create('Prototype A', day(-2), day(5));
  await create('Prototype B', day(6), day(13));
  await create('Field test', '', day(20));
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  const cards = page.getByRole('list', { name: 'Open milestones' });
  await expect(cards.getByRole('button', { name: /Prototype A.*Current.*0 of 0 done/ })).toBeVisible();

  // On the canvas: the state menu puts the parent in Prototype A; its child takes it from the parent
  await page.goto(`/c/${canvasId}`);
  const note = page.getByRole('group', { name: /^Note: Search page/ });
  await note.locator('.lk-node-title').click();
  await page.keyboard.press('s');
  const menu = page.getByRole('dialog', { name: 'Track this note' });
  // The plan fields are open: the item has an estimate (its child, a parent)
  await menu.getByLabel('Milestone', { exact: true }).selectOption({ label: 'Prototype A' });
  await expect(menu.getByLabel('Milestone', { exact: true })).toHaveValue(/.+/);
  await expect(async () => {
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0, { timeout: 500 });
  }).toPass();
  type Held = { name: string; via?: string; kind?: string };
  type Note = { id: string; title: string; milestones?: Held[] };
  const notes = async () => ((await (await request.get(`/api/v1/canvases/${canvasId}`, { headers: auth })).json()) as { notes: Note[] }).notes;
  await expect.poll(async () => (await notes()).find((n) => n.id === search)?.milestones?.map((m) => m.name)).toEqual(['Prototype A']);
  expect((await notes()).find((n) => n.id === filters)?.milestones).toEqual([expect.objectContaining({ name: 'Prototype A', via: 'Search page' })]);

  // The child's menu says where its milestone comes from
  await page.getByRole('group', { name: /^Note: Search filters/ }).locator('.lk-node-title').click();
  await page.keyboard.press('s');
  await expect(menu.getByLabel('Milestone', { exact: true }).locator('option:checked')).toHaveText('From its parent: Prototype A');
  await expect(async () => {
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0, { timeout: 500 });
  }).toPass();

  // The Tasks window filters by milestone
  await clickCanvas(page);
  await panelTab(page, 'Tasks');
  const win = page.getByRole('region', { name: 'Tasks', exact: true });
  await win.getByLabel('Milestone', { exact: true }).selectOption({ label: 'Prototype A (current)' });
  const winRow = (label: string) => win.getByRole('button', { name: new RegExp(`^${label}`) });
  await expect(winRow('Search page')).toBeVisible();
  await expect(winRow('Write the docs')).toHaveCount(0);
  await win.getByLabel('Milestone', { exact: true }).selectOption({ label: 'No milestone' });
  await expect(winRow('Write the docs')).toBeVisible();
  await expect(winRow('Search page')).toHaveCount(0);
  await win.getByLabel('Milestone', { exact: true }).selectOption({ label: 'Any milestone' });

  // My tasks: Ann's items, with no sprint strip
  await page.getByRole('link', { name: /^My tasks/ }).click();
  const tasks = page.getByRole('region', { name: 'My tasks' });
  await expect(tasks.getByRole('button', { name: /^Search page/ })).toBeVisible();
  await expect(tasks.getByRole('group', { name: 'Current sprints' })).toHaveCount(0);

  // The page filtered to the milestone: its progress, the estimate counted once (the child carries none), and the table
  await page.goto(`/p/${projectId}/features`);
  await page.getByLabel('Milestone', { exact: true }).selectOption({ label: 'Prototype A (current)' });
  await expect(page).toHaveURL(/[?&]milestone=/);
  await expect(page.getByText('Of its items done')).toBeVisible();
  await expect(page.getByText('1 of 2 items')).toBeVisible();
  await expect(page.getByRole('meter', { name: 'Estimate done' })).toHaveAttribute('aria-valuetext', '0 of 5 d');
  await expect(page.getByText('No estimate')).toHaveCount(0);
  const table = page.getByRole('table', { name: 'Tasks in Rover crew' });
  await expect(table.getByText('Search filters')).toBeVisible();
  await expect(table.getByText('Write the docs')).toHaveCount(0);

  // The Timeline draws the picked milestone; with no pick, every open milestone with a date
  await page.getByRole('button', { name: 'Timeline' }).click();
  const rows = page.getByRole('list', { name: 'Milestones' });
  await expect(rows.getByRole('img', { name: /^Prototype A: .* · 1 of 2 done$/ })).toBeVisible();
  await expect(rows.getByRole('img')).toHaveCount(1);
  await page.getByLabel('Milestone', { exact: true }).selectOption({ label: 'Any milestone' });
  await expect(rows.getByRole('img')).toHaveCount(3);
  await expect(rows.getByRole('img', { name: /^Field test: target / })).toBeVisible();
  await page.getByRole('button', { name: 'Table' }).click();

  // Closing Prototype A moves the unfinished parent to Prototype B (the next one); the done child stays out of it
  await page.getByRole('button', { name: 'Milestones…' }).click();
  const one = dialog.getByRole('list', { name: 'Open milestones' }).getByRole('listitem').filter({ hasText: 'Prototype A' });
  await one.getByRole('button', { name: 'Close…' }).click();
  await expect(one.getByLabel('Move unfinished items to')).toHaveValue(/.+/);
  await expect(one.getByLabel('Move unfinished items to').locator('option:checked')).toHaveText('Prototype B');
  await one.getByRole('button', { name: 'Close Prototype A' }).click();
  await expect(dialog.getByText('Closed · 1')).toBeVisible();
  await expect.poll(async () => (await notes()).find((n) => n.id === search)?.milestones?.map((m) => m.name)).toEqual(['Prototype B']);
  expect((await notes()).find((n) => n.id === filters)?.milestones?.map((m) => `${m.name} via ${m.via}`)).toEqual(['Prototype B via Search page']);

  // Agents see the same, and the closed one keeps its history
  const listed = (await (await request.get(`/api/v1/projects/${projectId}/milestones`, { headers: auth })).json()) as { milestones: { name: string; state: string; progress: { items: number } }[] };
  expect(listed.milestones.map((m) => [m.name, m.state])).toEqual([
    ['Prototype B', 'upcoming'],
    ['Field test', 'current'],
    ['Prototype A', 'closed'],
  ]);
  await page.keyboard.press('Escape');
});
