import { expect, test, type Page, type WebSocketRoute } from './test.ts';
import { addNote, BEA, hostAs, line, pageAs, panelTab, sharedCanvas } from './people.ts';
import type { SyncConflict } from '../packages/core/src/api.ts';

test.afterEach(() => line.mend());

const original = (page: Page) => page.getByRole('group', { name: 'Note: Original' });
const privateNote = (page: Page) => page.getByRole('group', { name: 'Note: Private draft' });

/** Keep an old copy open on a second connection that misses the engine's reset message. */
async function staleWindow(page: Page, id: string) {
  let online = true;
  const sockets: WebSocketRoute[] = [];
  await page.routeWebSocket(/\/collab/, (ws) => {
    if (!online) return void ws.close();
    ws.connectToServer();
    sockets.push(ws);
  });
  await page.goto('/c/' + id);
  await expect(original(page)).toBeVisible();
  return async () => {
    online = false;
    await page.context().setOffline(true);
    await Promise.all(sockets.map((s) => s.close()));
    await expect(page.getByText('Offline · changes sync later', { exact: true })).toBeVisible();
    return async () => {
      online = true;
      await page.context().setOffline(false);
      await expect(page.getByText('Offline · changes sync later', { exact: true })).toHaveCount(0, { timeout: 20_000 });
    };
  };
}

async function setup(ann: Page, bea: Page, title: string) {
  const id = await sharedCanvas(ann, bea, title);
  for (const p of [ann, bea]) await p.goto('/c/' + id);
  await addNote(ann, 'Original');
  await expect(original(bea)).toBeVisible();
  const project = (await (await ann.request.get('/api/canvases')).json()).canvases.find((c: { id: string }) => c.id === id).projectId;
  const path = '/api/projects/' + project + '/members';
  const host = hostAs(ann.request, 'ann');
  const member = (await (await host.get(path)).json()).members.find((m: { name: string }) => m.name === BEA.name);
  const role = async (role: 'viewer' | 'editor') => expect((await host.patch(path + '/' + member.id, { role })).ok()).toBe(true);
  await line.cut();
  await expect(bea.getByRole('status').filter({ hasText: 'offline · changes sync later' })).toBeVisible({ timeout: 15_000 });
  return { id, role, project };
}

async function discard(page: Page, project: string, canvas?: string) {
  await line.mend();
  const waiting = async () => {
    const data = (await (await page.request.get('/api/sync/conflicts')).json()) as { conflicts: SyncConflict[] };
    return data.conflicts.find((c) => c.projectId === project && (c.canvasId ?? undefined) === canvas);
  };
  await expect.poll(async () => (await waiting())?.writable, { timeout: 25_000 }).toBe(false);
  const conflict = (await waiting())!;
  await page.getByRole('button', { name: 'Review conflicts' }).click();
  const dialog = page.getByRole('dialog', { name: 'Review sync conflicts' });
  const list = dialog.getByRole('combobox', { name: 'Conflict' });
  if (await list.isVisible()) await list.selectOption(conflict.id);
  await expect(dialog.getByRole('button', { name: 'Share my edits' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Keep team version' }).click();
  await dialog.getByRole('button', { name: 'Apply choices' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Discard my edits' }).click();
  await expect.poll(waiting).toBeUndefined();
}

test('discard replaces the open canvas and invalidates a closed cache and a window that missed the reset', async ({ browser }) => {
  test.setTimeout(90_000);
  const ann = await pageAs(browser, 'ann'), bea = await pageAs(browser, 'bea');
  const { id, project, role } = await setup(ann, bea, 'Discard local note');
  await addNote(bea, 'Private draft');
  const cached = await pageAs(browser, 'bea');
  await cached.goto('/c/' + id);
  await expect(privateNote(cached)).toBeVisible();
  await cached.goto('/tasks');
  const old = await pageAs(browser, 'bea');
  const cut = await staleWindow(old, id);
  await expect(privateNote(old)).toBeVisible();
  const resume = await cut();
  await role('viewer');
  await discard(bea, project, id);
  await expect(privateNote(bea)).toHaveCount(0);
  await expect(original(bea)).toBeVisible();
  await role('editor');
  await expect(bea.getByRole('button', { name: 'Text', exact: true })).toBeVisible();
  await cached.goto('/c/' + id);
  await resume();
  for (const page of [cached, old]) {
    await expect(privateNote(page)).toHaveCount(0, { timeout: 20_000 });
    await expect(original(page)).toBeVisible();
  }
  await addNote(old, 'Safe to share');
  for (const page of [ann, bea, cached]) {
    await expect(page.getByRole('group', { name: 'Note: Safe to share' })).toBeVisible();
    await expect(privateNote(page)).toHaveCount(0);
  }
});

async function comments(page: Page) {
  await original(page).locator('.lk-node-title').click();
  return panelTab(page, 'Comments');
}

test('discard replaces the project doc and an old window cannot republish its offline comment', async ({ browser }) => {
  test.setTimeout(90_000);
  const ann = await pageAs(browser, 'ann'), bea = await pageAs(browser, 'bea');
  const { id, project, role } = await setup(ann, bea, 'Discard local comment');
  const owner = await comments(ann);
  const member = await comments(bea);
  const box = 'Write a comment… @ to mention';
  await member.getByPlaceholder(box).fill('Private comment');
  await member.getByRole('button', { name: 'Comment', exact: true }).click();
  const old = await pageAs(browser, 'bea');
  const cut = await staleWindow(old, id);
  const stale = await comments(old);
  await expect(stale.getByText('Private comment')).toBeVisible();
  const resume = await cut();
  await role('viewer');
  await discard(bea, project);
  await expect(member.getByText('Private comment')).toHaveCount(0);
  await role('editor');
  await expect(member.getByPlaceholder(box)).toBeVisible();
  await resume();
  await expect(stale.getByText('Private comment')).toHaveCount(0, { timeout: 20_000 });
  await stale.getByPlaceholder(box).fill('Public comment');
  await stale.getByRole('button', { name: 'Comment', exact: true }).click();
  for (const panel of [member, owner]) {
    await expect(panel.getByText('Public comment')).toBeVisible();
    await expect(panel.getByText('Private comment')).toHaveCount(0);
  }
});
