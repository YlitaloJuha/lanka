// Spec tracking on the canvas: a note's state, owner and dates (S opens the menu), undo, a diagram shape's state
// from its popover, an agent's change arriving live, and Colour by state.

import { expect, test } from './test.ts';
import { addNote, newCanvas, publishedProject, stateOf } from './people.ts';
import { apiCanvas, apiNote, tokenOf } from './web-kit.ts';

test.use({ storageState: stateOf('ann') });

test('Trace follows the right task when diagrams reuse a shape ID', async ({ page, request }) => {
  await page.goto('/');
  const auth = await tokenOf(page, 'E2E Diagram trace');
  const id = await apiCanvas(request, auth, 'Trace two diagrams');
  const flow = (name: string) => ['```mermaid', 'flowchart LR', `  A[${name}] --> B[End]`, '  %% lanka A: planned', '```'].join('\n');
  await apiNote(request, auth, id, `# Delivery\n${flow('Schedule')}\n\n${flow('Publish')}`);
  await page.goto('/c/' + id);
  const shapes = page.locator('.mermaid [data-flow-node="A"]');
  await expect(shapes).toHaveCount(2);
  await shapes.last().click();
  await page.locator('.dg-pop').getByRole('button', { name: 'Trace task' }).click();
  const trace = page.getByRole('region', { name: 'Task connections' });
  await expect(trace).toContainText('Publish');
  const stroke = () => shapes.evaluateAll((els) => els.map((el) => getComputedStyle(el.querySelector('.label-container, rect')!).strokeWidth));
  await expect.poll(stroke).toEqual([expect.not.stringMatching(/^3px$/), '3px']);
  await trace.getByRole('button', { name: 'Close trace' }).click();
  await expect(trace).toHaveCount(0);
});

test('states, owners and dates on notes and diagram shapes', async ({ page, request }) => {
  await page.goto('/');
  const token = await page.evaluate(async () => {
    const res = await fetch('/api/tokens', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'E2E tracker' }) });
    return ((await res.json()) as { token: string }).token;
  });
  const auth = { authorization: `Bearer ${token}` };
  const projectId = await publishedProject(page, 'E2E Tracking project');
  await page.goto(`/p/${projectId}/features`);
  await newCanvas(page, 'E2E Tracking', 'E2E Tracking project');
  const canvasId = /\/c\/([^/?#]+)/.exec(page.url())![1]!;

  // A note: S opens its menu; state, owner and due date show in its header and its name; In progress sets the start
  await addNote(page, 'Notify people');
  const note = page.getByRole('group', { name: /^Note: Notify people/ });
  await note.locator('.lk-node-title').click();
  await page.keyboard.press('s');
  const menu = page.getByRole('dialog', { name: 'Track this note' });
  // No state yet: the menu itself has focus, so no state looks chosen
  await expect(menu).toBeFocused();
  await expect(menu.getByLabel('Start date', { exact: true })).toHaveValue('');
  await menu.getByRole('radio', { name: 'In progress' }).click();
  const today = await page.evaluate(() => new Date().toLocaleDateString('sv'));
  await expect(menu.getByLabel('Start date', { exact: true })).toHaveValue(today);
  await menu.getByRole('button', { name: 'Assign to me' }).click();
  await menu.getByLabel('Due date', { exact: true }).fill('2099-01-02');
  await expect(menu.getByText('Ann Admin')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(note.getByRole('button', { name: 'State: In progress · due 2 Jan 2099 · owner Ann Admin' })).toBeVisible();
  await expect(note.getByRole('button', { name: 'Assignee: Ann Admin' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Note: Notify people, In progress · due 2 Jan 2099 · owner Ann Admin' })).toBeVisible();
  const read = async () =>
    (await (await request.get(`/api/v1/canvases/${canvasId}`, { headers: auth })).json()) as { notes: { title: string; state?: string; start?: string; owner?: { name: string }; shapes?: { id: string; state?: string; start?: string }[] }[] };
  await expect.poll(async () => (await read()).notes.find((n) => n.title === 'Notify people')?.owner?.name).toBe('Ann Admin');
  expect((await read()).notes.find((n) => n.title === 'Notify people')?.start).toBe(today);

  // Canvas undo takes it back
  await page.keyboard.press('ControlOrMeta+z');
  await expect(note).not.toContainText('2 Jan 2099');

  // A diagram shape: its popover's state row writes a %% lanka line; the shape gets a badge
  const made = await request.post(`/api/v1/canvases/${canvasId}/notes`, { headers: auth, data: { text: '# Flow\n```mermaid\nflowchart LR\n    A[Search] --> B[Notify]\n```', x: 0, y: 260 } });
  expect(made.status()).toBe(201);
  const shape = page.locator('.mermaid g.node').filter({ hasText: 'Notify' });
  await expect(shape).toBeVisible();
  await shape.click();
  const pop = page.locator('.dg-pop');
  await pop.getByText('State, assignee, dates').click();
  await pop.getByRole('radio', { name: 'Done' }).click();
  await expect(page.locator('.mermaid .lk-track-state.is-done')).toHaveCount(1);
  await expect.poll(async () => (await read()).notes.find((n) => n.title === 'Flow')?.shapes?.find((s) => s.id === 'B')?.state).toBe('done');
  await page.keyboard.press('Escape');

  // An agent's change shows at once
  const flow = (await read()).notes.find((n) => n.title === 'Flow') as unknown as { id: string };
  const set = await request.patch(`/api/v1/canvases/${canvasId}/notes/${flow.id}/shapes/A`, { headers: auth, data: { state: 'in-progress', owner: 'Ann Admin' } });
  expect(set.status()).toBe(200);
  expect((await read()).notes.find((n) => n.title === 'Flow')?.shapes?.find((s) => s.id === 'A')?.start).toBe(today);
  await expect(page.locator('.mermaid .lk-track-state.is-in-progress')).toHaveCount(1);
  await expect(page.locator('.mermaid .lk-track-owner')).toHaveCount(1);

  // States always show: each shape is filled with its own state's tint, and there's no switch for it
  const fillOf = (state: string) => page.locator(`.mermaid g.lk-tracked.is-${state} > :is(.label-container, rect:first-child, path:first-child, polygon, circle:first-child)`).first().evaluate((el) => getComputedStyle(el).fill);
  expect(await fillOf('in-progress')).not.toBe(await fillOf('done'));
  await expect(page.getByRole('button', { name: 'States' })).toHaveCount(0);
});
