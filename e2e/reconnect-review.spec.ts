import { test, expect, type Page } from './test.ts';
import { apiNote, apiTrack } from './web-kit.ts';
import { addNote, ANN, BEA, hostAs, line, ownAgent, pageAs, rewriteNote, sharedCanvas } from './people.ts';

test.afterEach(() => line.mend());

const sync = async (page: Page) => (await (await page.request.get('/api/sync')).json()).hosts[0];
async function disconnect(bea: Page) {
  await line.cut();
  await expect.poll(async () => (await sync(bea)).state).toBe('offline');
}
const conflicts = async (page: Page) => (await (await page.request.get('/api/sync/conflicts')).json()).conflicts;

async function review(page: Page, id: string) {
  await page.getByRole('button', { name: 'Review conflicts' }).click();
  const dlg = page.getByRole('dialog', { name: 'Review sync conflicts' });
  await expect(dlg).toBeVisible();
  const select = dlg.getByRole('combobox', { name: 'Conflict' });
  if (await select.count()) await select.selectOption((await conflicts(page)).find((c: { canvasId: string }) => c.canvasId === id).id);
  return dlg;
}

test('overlapping offline replacements wait for review, recheck stale choices and publish one manual correction', async ({ browser }) => {
  test.setTimeout(75_000);
  const a = await pageAs(browser, 'ann'), b = await pageAs(browser, 'bea');
  const id = await sharedCanvas(a, b, 'Conflicting days');
  for (const p of [a, b]) await p.goto('/c/' + id);
  const ann = await ownAgent(a, 'Ann changes'), bea = await ownAgent(b, 'Bea changes');
  const notes = async (page: Page, headers: Record<string, string>) => (await (await page.request.get('/api/v1/canvases/' + id, { headers })).json()).notes;
  await addNote(a, 'Ship Monday');
  await expect(b.getByRole('group', { name: 'Note: Ship Monday' })).toBeVisible();
  const node = (await notes(b, bea.auth))[0].id;
  await disconnect(b);
  const write = async (page: Page, headers: Record<string, string>, day: string) =>
    expect((await rewriteNote(page.request, headers, id, node, 'Ship ' + day)).ok()).toBe(true);
  await write(a, ann.auth, 'Friday');
  await write(b, bea.auth, 'Tuesday');
  await addNote(b, 'Separate work');
  await line.mend();
  await expect(b.getByRole('button', { name: 'Review conflicts' })).toBeVisible({ timeout: 25_000 });
  await expect(a.getByRole('group', { name: 'Note: Ship Friday', exact: true })).toBeVisible();
  const first = (await conflicts(b)).find((c: { canvasId: string }) => c.canvasId === id);
  expect(first.reason).toBe('overlap');
  await write(a, ann.auth, 'Saturday');
  await expect.poll(async () => (await conflicts(b)).find((c: { canvasId: string }) => c.canvasId === id)?.revision).not.toBe(first.revision);
  expect((await b.request.post('/api/sync/conflicts/resolve', { data: { id: first.id, revision: first.revision, choices: [{ id: first.items[0].id, choice: 'mine' }] } })).status()).toBe(409);
  await b.reload();
  const dlg = await review(b, id);
  await expect(dlg.getByText('Ship Saturday', { exact: true })).toBeVisible();
  await expect(dlg.getByText('Ship Tuesday', { exact: true })).toBeVisible();
  await dlg.getByRole('button', { name: 'Merge manually' }).click();
  await dlg.getByRole('textbox', { name: 'Merged text' }).fill('Ship Sunday');
  await dlg.getByRole('button', { name: 'Apply choices' }).click();
  for (const page of [a, b]) {
    for (const note of ['Ship Sunday', 'Separate work']) await expect(page.getByRole('group', { name: 'Note: ' + note, exact: true })).toBeVisible();
    await expect.poll(async () => (await conflicts(page)).some((c: { canvasId: string }) => c.canvasId === id)).toBe(false);
  }
  // The host may not resend quiet peers for several seconds. The approval
  // must preserve both avatars even if the reviewer had reloaded the page.
  await expect(b.locator(`.people .avatar[aria-label="${ANN.name}"]`)).toBeVisible();
  await expect(a.locator(`.people .avatar[aria-label="${BEA.name}"]`)).toBeVisible();
});

test('a rejected offline note stays private through viewer → editor until its author explicitly shares it', async ({ browser }) => {
  test.setTimeout(75_000);
  const a = await pageAs(browser, 'ann'), b = await pageAs(browser, 'bea');
  const id = await sharedCanvas(a, b, 'Permission change');
  for (const p of [a, b]) await p.goto('/c/' + id);
  await addNote(a, 'Original');
  await expect(b.getByRole('group', { name: 'Note: Original' })).toBeVisible();
  const project = (await (await a.request.get('/api/canvases')).json()).canvases.find((c: { id: string }) => c.id === id).projectId;
  const host = hostAs(a.request, 'ann');
  const path = '/api/projects/' + project + '/members';
  const member = (await (await host.get(path)).json()).members.find((m: { name: string }) => m.name === BEA.name);
  await disconnect(b);
  await addNote(b, 'Waiting for approval');
  expect((await host.patch(path + '/' + member.id, { role: 'viewer' })).ok()).toBe(true);
  await line.mend();
  const pending = async () => (await conflicts(b)).find((c: { canvasId: string }) => c.canvasId === id);
  await expect(b.getByText('View only').first()).toBeVisible({ timeout: 25_000 });
  await expect.poll(async () => (await pending())?.writable).toBe(false);
  const blocked = await pending();
  const request = { id: blocked.id, revision: blocked.revision, choices: [{ id: blocked.items[0].id, choice: 'mine' }] };
  expect((await b.request.post('/api/sync/conflicts/resolve', { data: request })).status()).toBe(403);
  expect((await host.patch(path + '/' + member.id, { role: 'editor' })).ok()).toBe(true);
  await expect.poll(async () => (await pending())?.writable).toBe(true);
  await b.reload();
  const dlg = await review(b, id);
  await expect(a.getByRole('group', { name: 'Note: Waiting for approval' })).toHaveCount(0);
  await dlg.getByRole('button', { name: 'Share my edits' }).click();
  await dlg.getByRole('button', { name: 'Apply choices' }).click();
  await expect(a.getByRole('group', { name: 'Note: Waiting for approval' })).toBeVisible();
});

test('a task moved from Overview while offline conflicts with a different canvas status and can keep the team status', async ({ browser }) => {
  test.setTimeout(75_000);
  const a = await pageAs(browser, 'ann'), b = await pageAs(browser, 'bea');
  const id = await sharedCanvas(a, b, 'Review task state');
  await a.goto('/c/' + id);
  await b.goto('/');
  const ann = await ownAgent(a, 'Ann tasks'), bea = await ownAgent(b, 'Bea tasks');
  const project = (await (await a.request.get('/api/canvases')).json()).canvases.find((c: { id: string }) => c.id === id).projectId;
  const node = await apiNote(a.request, ann.auth, id, 'Review launch');
  await apiTrack(a.request, ann.auth, id, node, { state: 'planned' });
  const state = async (page: Page, headers: Record<string, string>) =>
    (await (await page.request.get('/api/v1/items?canvas=' + id, { headers })).json()).items[0]?.state;
  await expect.poll(() => state(b, bea.auth)).toBe('planned');
  await b.goto('/p/' + project + '/features');
  await b.getByRole('table', { name: /^Tasks in / }).locator('button.pp-file').filter({ hasText: 'Review launch' }).click();
  const task = b.getByRole('dialog', { name: 'Task: Review launch' });
  await expect(task.getByRole('radio', { name: 'Planned' })).toHaveAttribute('aria-checked', 'true');
  await disconnect(b);
  await task.getByRole('radio', { name: 'In progress' }).click();
  await expect(task.getByRole('radio', { name: 'In progress' })).toHaveAttribute('aria-checked', 'true');
  await b.keyboard.press('Escape');
  await apiTrack(a.request, ann.auth, id, node, { state: 'done' });
  await line.mend();
  await expect(b.getByRole('button', { name: 'Review conflicts' })).toBeVisible({ timeout: 25_000 });
  const dlg = await review(b, id);
  await expect(dlg).toContainText('Task status');
  await expect(dlg).toContainText('in-progress');
  await expect(dlg).toContainText('done');
  await dlg.getByRole('button', { name: 'Keep team version' }).click();
  await dlg.getByRole('button', { name: 'Apply choices' }).click();
  await expect.poll(() => state(b, bea.auth)).toBe('done');
  expect(await state(a, ann.auth)).toBe('done');
});

test('an offline edit to a deleted note stays recoverable until its author chooses whether to restore it', async ({ browser }) => {
  test.setTimeout(60_000);
  const a = await pageAs(browser, 'ann'), b = await pageAs(browser, 'bea');
  const id = await sharedCanvas(a, b, 'Recover deleted note');
  for (const p of [a, b]) await p.goto('/c/' + id);
  const ann = await ownAgent(a, 'Ann deletes'), bea = await ownAgent(b, 'Bea edits');
  const node = await apiNote(a.request, ann.auth, id, 'Draft');
  await expect(b.getByRole('group', { name: 'Note: Draft' })).toBeVisible();
  await disconnect(b);
  expect((await a.request.delete('/api/v1/canvases/' + id + '/notes/' + node, { headers: ann.auth })).ok()).toBe(true);
  expect((await rewriteNote(b.request, bea.auth, id, node, 'Saved offline')).ok()).toBe(true);
  await line.mend();
  await expect(b.getByRole('button', { name: 'Review conflicts' })).toBeVisible({ timeout: 25_000 });
  const dlg = await review(b, id);
  await expect(dlg.getByText('Deleted', { exact: true })).toBeVisible();
  await expect(dlg).toContainText('Saved offline');
  await expect(a.getByRole('group', { name: 'Note: Saved offline' })).toHaveCount(0);
  await dlg.getByRole('button', { name: 'Keep mine' }).click();
  await dlg.getByRole('button', { name: 'Apply choices' }).click();
  for (const page of [a, b]) await expect(page.getByRole('group', { name: 'Note: Saved offline' })).toHaveCount(1);
});
