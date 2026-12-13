// My tasks: what Ann owns across canvases, by due date; a tick marks one done (Undo puts it back), a row opens its
// canvas with the note spotlit, the sidebar counts what is late, and a change made elsewhere shows within moments.

import { expect, test, type APIRequestContext } from './test.ts';
import { ownAgent, stateOf } from './people.ts';

test.use({ storageState: stateOf('ann') });

test('Undo expires away from My tasks and disappears on a newer change', async ({ page, request }) => {
  await page.goto('/');
  const { auth: headers } = await ownAgent(page, 'E2E Task changes');
  const { id } = await (await request.post('/api/v1/canvases', { headers, data: { title: 'E2E Task changes' } })).json();
  const notes = `/api/v1/canvases/${id}/notes`;
  const note = await (await request.post(notes, { headers, data: { text: '# MT Shared state' } })).json();
  const change = async (state: string) => expect((await request.patch(`${notes}/${note.id}`, { headers, data: { state, owner: 'Ann Admin' } })).status()).toBe(200);
  await change('planned');
  const tasks = page.getByRole('link', { name: /^My tasks/ });
  await tasks.click();
  const tick = page.getByRole('button', { name: 'Mark “MT Shared state” done' });
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  await tick.click();
  await expect(undo).toBeVisible();
  await change('in-progress');
  await expect(tick).toBeVisible();
  await expect(undo).toHaveCount(0, { timeout: 1500 });
  await tick.click();
  await expect(undo).toBeVisible();
  await page.getByRole('link', { name: /^E2E Task changes/ }).first().click();
  await expect(page.locator('.react-flow')).toBeVisible();
  await page.clock.setFixedTime(new Date(Date.now() + 15_000));
  await tasks.click();
  await expect(page.getByRole('region', { name: 'My tasks' })).toBeVisible();
  await expect(undo).toHaveCount(0, { timeout: 1500 });
});

test('My tasks lists your items, ticks them off and shows them', async ({ page, request }) => {
  await page.goto('/');
  const token = await page.evaluate(async () => {
    const res = await fetch('/api/tokens', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'E2E my tasks' }) });
    return ((await res.json()) as { token: string }).token;
  });
  const auth = { authorization: `Bearer ${token}` };
  const canvas = async (title: string) => ((await (await request.post('/api/v1/canvases', { headers: auth, data: { title } })).json()) as { id: string }).id;
  const add = async (canvasId: string, text: string, x: number, track: Record<string, string>) => {
    const made = await request.post(`/api/v1/canvases/${canvasId}/notes`, { headers: auth, data: { text, x, y: 0 } });
    const { id } = (await made.json()) as { id: string };
    expect((await request.patch(`/api/v1/canvases/${canvasId}/notes/${id}`, { headers: auth, data: track })).status()).toBe(200);
    return id;
  };
  const stateOn = async (r: APIRequestContext, canvasId: string, noteId: string) => {
    const read = (await (await r.get(`/api/v1/canvases/${canvasId}`, { headers: auth })).json()) as { notes: { id: string; state?: string }[] };
    return read.notes.find((n) => n.id === noteId)?.state;
  };

  const first = await canvas('E2E Tasks one');
  const second = await canvas('E2E Tasks two');
  const overdue = await add(first, '# MT Overdue brief', 0, { state: 'planned', due: '2000-01-02', owner: 'Ann Admin' });
  await add(first, '# MT Nobody owns', 400, { state: 'planned' });
  const other = await add(second, '# MT Other canvas', 0, { state: 'in-progress', owner: 'Ann Admin' });

  // The sidebar counts late items; the page groups by due date
  await page.reload();
  const link = page.getByRole('navigation', { name: 'Sidebar' }).getByRole('link', { name: /^My tasks/ });
  await expect(link).toHaveAccessibleName(/^My tasks, \d+ late or waiting for you$/);
  await link.click();
  const win = page.getByRole('region', { name: 'My tasks' });
  const late = win.getByRole('region', { name: /^Late, \d+$/ });
  await expect(late.getByRole('button', { name: /^MT Overdue brief/ })).toBeVisible();
  await expect(win.getByRole('region', { name: /^No date, \d+$/ }).getByRole('button', { name: /^MT Other canvas/ })).toBeVisible();
  await expect(win.getByText('MT Nobody owns')).toHaveCount(0);

  // Tick: done at once, on the canvas too; Undo puts it back
  await win.getByRole('button', { name: 'Mark “MT Overdue brief” done' }).click();
  await expect(late.getByRole('button', { name: /^MT Overdue brief/ })).toHaveCount(0);
  await expect(win.getByText(/Done in the last 7 days · \d+/)).toBeVisible();
  await expect.poll(() => stateOn(request, first, overdue)).toBe('done');
  await win.getByRole('button', { name: 'Undo' }).click();
  await expect(late.getByRole('button', { name: /^MT Overdue brief/ })).toBeVisible();
  await expect.poll(() => stateOn(request, first, overdue)).toBe('planned');

  // A row opens its canvas with the note in view and spotlit
  await win.getByRole('button', { name: /^MT Other canvas/ }).click();
  await expect(page).toHaveURL(new RegExp(`/c/${second}`));
  await expect(page.getByText('Showing: MT Other canvas')).toBeVisible();
  await expect(page.getByRole('group', { name: /^Note: MT Other canvas/ })).toHaveClass(/selected/);
  await page.getByRole('button', { name: 'Trace', exact: true }).click({ timeout: 2000 });
  await expect(page.getByRole('region', { name: 'Task connections' })).toContainText('MT Other canvas');
  await page.keyboard.press('Escape');

  // Set done elsewhere (here an agent): My tasks follows within moments, not at its 30 s refresh
  await link.click();
  const noDate = win.getByRole('region', { name: /^No date, \d+$/ });
  await expect(noDate.getByRole('button', { name: /^MT Other canvas/ })).toBeVisible();
  expect((await request.patch(`/api/v1/canvases/${second}/notes/${other}`, { headers: auth, data: { state: 'done' } })).status()).toBe(200);
  await expect(noDate.getByRole('button', { name: /^MT Other canvas/ })).toHaveCount(0, { timeout: 8000 });
});
