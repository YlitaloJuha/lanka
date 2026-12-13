// Work items: priority, estimate, labels, a parent and blockers set in a note's state menu (with the item picker),
// shown in note headers and on diagram shapes, kept live as a blocker gets done, and in Tasks, the project page and
// the agent API.

import { expect, test } from './test.ts';
import { newCanvas, panelTab, stateOf, clickCanvas } from './people.ts';

test.use({ storageState: stateOf('ann') });

test('priority, estimates, labels, parents and blockers', async ({ page, request }) => {
  await page.goto('/');
  const token = await page.evaluate(async () => {
    const res = await fetch('/api/tokens', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'E2E work items' }) });
    return ((await res.json()) as { token: string }).token;
  });
  const auth = { authorization: `Bearer ${token}` };
  await newCanvas(page, 'E2E Work items');
  const canvasId = /\/c\/([^/?#]+)/.exec(page.url())![1]!;
  const add = async (text: string, x: number, y: number, track: Record<string, unknown>) => {
    // A set width: notes sized to their text and chips can grow into each other with a runner's fonts
    const made = await request.post(`/api/v1/canvases/${canvasId}/notes`, { headers: auth, data: { text, x, y, w: 300 } });
    const { id } = (await made.json()) as { id: string };
    expect((await request.patch(`/api/v1/canvases/${canvasId}/notes/${id}`, { headers: auth, data: track })).status()).toBe(200);
    return id;
  };
  const epic = await add('Checkout', 0, 0, { state: 'planned' });
  const pay = await add('Pay by card', 400, 0, { state: 'in-progress', parent: epic, labels: ['payments', 'api'] });
  await add('Email receipt', 800, 0, { state: 'planned' });

  // The state menu: priority, estimate, a label (suggested from the canvas), a parent and a blocker (both picked)
  const note = page.getByRole('group', { name: /^Note: Email receipt/ });
  await note.locator('.lk-node-title').click();
  await page.keyboard.press('s');
  const menu = page.getByRole('dialog', { name: 'Track this note' });
  await menu.getByText('Priority, estimate and more').click();
  await menu.getByRole('radio', { name: 'Very high', exact: true }).click();
  await expect(menu.getByRole('radio', { name: 'Very high', exact: true })).toHaveAttribute('aria-checked', 'true');
  const estimate = menu.getByLabel('Estimate', { exact: true });
  await estimate.fill('3');
  await estimate.press('Enter');
  await menu.getByRole('button', { name: 'Add labels' }).click();
  const labels = menu.getByRole('combobox', { name: 'Search labels' });
  await labels.fill('pay');
  await expect(page.getByRole('option', { name: 'payments' })).toBeVisible();
  await labels.press('Enter');
  await labels.press('Escape');
  await expect(menu.getByRole('button', { name: 'Remove the label payments' })).toBeVisible();
  const parent = menu.getByRole('combobox', { name: 'The item this belongs to' });
  await parent.fill('Check');
  await page.getByRole('option', { name: 'Checkout', exact: true }).click();
  await expect(menu.getByRole('button', { name: 'Remove the parent Checkout' })).toBeVisible();
  const blocker = menu.getByRole('combobox', { name: 'Add an item that must be done first' });
  await blocker.fill('Pay');
  await page.getByRole('option', { name: 'Pay by card', exact: true }).click();
  await expect(menu.getByRole('button', { name: 'Remove the blocker Pay by card' })).toBeVisible();
  await expect(async () => {
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0, { timeout: 500 });
  }).toPass();

  // The headers: priority and Blocked on the item, children done on its parent
  await expect(note.getByRole('img', { name: 'Very high priority' })).toBeVisible();
  await expect(note.getByText('Blocked by Pay by card', { exact: true })).toBeVisible();
  const epicNote = page.getByRole('group', { name: /^Note: Checkout/ });
  await expect(epicNote.getByLabel('0 of 2 children done', { exact: true })).toBeVisible();

  // Written short in the file and read back whole by agents
  type Link = { ref: string; found: boolean; label?: string };
  type Note = { id: string; title: string; priority?: string; estimate?: number; labels?: string[]; parent?: Link; blockedBy?: Link[]; blocked?: true; children?: { done: number; total: number } };
  const read = async () => (await (await request.get(`/api/v1/canvases/${canvasId}`, { headers: auth })).json()) as { notes: Note[]; estimateUnit: string };
  await expect.poll(async () => (await read()).notes.find((n) => n.title === 'Email receipt')?.blockedBy?.[0]?.label).toBe('Pay by card');
  const receipt = (await read()).notes.find((n) => n.title === 'Email receipt')!;
  expect(receipt).toMatchObject({ priority: 'very-high', estimate: 3, labels: ['payments'], parent: { ref: epic, found: true, label: 'Checkout' }, blocked: true });
  expect(receipt.blockedBy).toEqual([expect.objectContaining({ ref: pay, found: true })]);
  expect((await read()).estimateUnit).toBe('days');
  const blocked = async () => ((await (await request.get(`/api/v1/items?filter=blocked&canvas=${canvasId}`, { headers: auth })).json()) as { items: { label: string }[] }).items.map((i) => i.label);
  await expect.poll(blocked).toEqual(['Email receipt']);

  // The blocker gets done: Blocked goes, the parent counts it
  expect((await request.patch(`/api/v1/canvases/${canvasId}/notes/${pay}`, { headers: auth, data: { state: 'done' } })).status()).toBe(200);
  await expect(note.getByText('Blocked by Pay by card', { exact: true })).toHaveCount(0);
  await expect(epicNote.getByLabel('1 of 2 children done', { exact: true })).toBeVisible();

  // A diagram shape: an agent sets its priority and a blocker in the same diagram; the shape gets both marks
  const made = await request.post(`/api/v1/canvases/${canvasId}/notes`, { headers: auth, data: { text: '# Flow\n```mermaid\nflowchart LR\n    A[Cart] --> B[Pay]\n```', x: 0, y: 320 } });
  const flow = ((await made.json()) as { id: string }).id;
  expect((await request.patch(`/api/v1/canvases/${canvasId}/notes/${flow}/shapes/A`, { headers: auth, data: { state: 'planned' } })).status()).toBe(200);
  const shape = await request.patch(`/api/v1/canvases/${canvasId}/notes/${flow}/shapes/B`, { headers: auth, data: { state: 'planned', priority: 'high', blockedBy: ['A'] } });
  expect(shape.status()).toBe(200);
  await expect(page.locator('.mermaid .lk-track-priority.is-high')).toHaveCount(1);
  await expect(page.locator('.mermaid .lk-track-blocked')).toHaveCount(1);
  const text = (await (await request.get(`/api/v1/canvases/${canvasId}`, { headers: auth })).json()) as { notes: { id: string; text: string }[] };
  expect(text.notes.find((n) => n.id === flow)?.text).toContain('%% lanka B: planned, priority high, blocked by #A');

  // The panel's Tasks: the Blocked tab, and the row's facts
  await clickCanvas(page);
  await panelTab(page, 'Tasks');
  const win = page.getByRole('region', { name: 'Tasks', exact: true });
  await win.getByRole('tab', { name: 'Blocked 1' }).click();
  await expect(win.getByRole('button', { name: /Pay/ })).toBeVisible();
  await win.getByRole('tab', { name: /^All \d/ }).click();
  await expect(win.getByLabel('Labels: payments').first()).toBeVisible();

  // The project page: the Priority column, and the label filter
  await page.getByRole('complementary', { name: 'Panel' }).getByRole('link', { name: 'Project overview' }).click();
  await expect(page).toHaveURL(/\/p\/[^/]+\/features$/);
  const table = page.getByRole('table', { name: /^Tasks in / });
  await expect(table.getByRole('row').filter({ hasText: 'Email receipt' })).toContainText('Very high');
  await page.getByLabel('Label', { exact: true }).selectOption('api');
  await expect(table.getByRole('row').filter({ hasText: 'E2E Work items' })).toHaveCount(1);
  await expect(table.getByRole('row').filter({ hasText: 'Pay by card' })).toBeVisible();
});
