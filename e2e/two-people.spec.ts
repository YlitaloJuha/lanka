// Two people on one hosted canvas, each on their own engine (C8 dropped this with the shared server): Bea's reply, synced
// through the host, reaches Ann as a notification from her own engine, at once in her open window. Ann assigns Bea; Bea's
// edit shows in Ann's What changed; Bea's ask to agree reaches Ann.

import { expect, test, type Page } from './test.ts';
import { addNote, ANN, BEA, ownAgent, pageAs, panelTab, sharedCanvas } from './people.ts';
import { openView } from './mcp-app-host.ts';
import { apiNote } from './web-kit.ts';

/** What the person's engine told them, read by an agent of the test's own. */
const notices = async (page: Page, auth: Record<string, string>) =>
  ((await (await page.request.get('/api/v1/notifications', { headers: auth })).json()) as { notifications: { kind: string; said?: string }[] }).notifications;

test('Bea’s reply in Ann’s thread reaches Ann’s own engine as a notification, and her bell at once', async ({ browser }) => {
  test.setTimeout(90_000);
  const ann = await pageAs(browser, 'ann');
  const bea = await pageAs(browser, 'bea');
  await ann.goto('/');
  await bea.goto('/');
  const tag = Date.now().toString(36);
  const { auth } = await ownAgent(ann, `E2E two people ${tag}`);
  const canvasId = await sharedCanvas(ann, bea, `E2E Two people ${tag}`);
  await ann.goto(`/c/${canvasId}`);
  await bea.goto(`/c/${canvasId}`);
  await addNote(ann, 'Plan');
  await expect(bea.getByRole('group', { name: 'Note: Plan' })).toBeVisible({ timeout: 15_000 });

  // Ann starts a thread on the note
  await ann.getByRole('group', { name: 'Note: Plan' }).locator('.lk-node-title').click();
  await panelTab(ann, 'Comments');
  const box = ann.getByRole('region', { name: 'Comments' }).getByPlaceholder('Write a comment… @ to mention');
  await box.fill(`Ann asks ${tag}`);
  await box.press('Enter');

  // Bea answers in it, on her own engine
  await bea.getByRole('group', { name: 'Note: Plan' }).locator('.lk-node-title').click();
  await panelTab(bea, 'Comments');
  const thread = bea.getByRole('region', { name: 'Comments' }).locator('.cm-thread').filter({ hasText: `Ann asks ${tag}` });
  await expect(thread).toBeVisible({ timeout: 15_000 });
  await thread.getByRole('button', { name: 'Reply' }).click();
  await thread.getByPlaceholder('Reply… @ to mention').fill(`Bea answers ${tag}`);
  await thread.getByPlaceholder('Reply… @ to mention').press('Enter');

  // Ann's engine tells her, and her open window shows it without a reload
  await expect.poll(async () => (await notices(ann, auth)).find((n) => n.said === `Bea answers ${tag}`)?.kind, { timeout: 20_000 }).toBe('reply');
  await ann.getByRole('navigation', { name: 'Sidebar' }).getByRole('button', { name: /^Notifications/ }).click();
  await expect(ann.getByRole('region', { name: 'Notifications' })).toContainText(`Bea answers ${tag}`);
  await expect(ann.getByRole('region', { name: 'Notifications' })).toContainText(BEA.name);
  // Bea hears nothing of her own reply
  expect((await notices(bea, (await ownAgent(bea, `E2E two people ${tag}`)).auth)).filter((n) => n.said === `Bea answers ${tag}`)).toEqual([]);

  // It waits for Ann at the top of My tasks; opening it takes her to the thread and marks it read
  await ann.keyboard.press('Escape');
  await ann.getByRole('navigation', { name: 'Sidebar' }).getByRole('link', { name: /^My tasks/ }).click();
  const needs = ann.getByRole('region', { name: 'My tasks' }).getByRole('region', { name: /^Needs you, \d+$/ });
  const row = needs.getByRole('button', { name: new RegExp(`^Reply: Bea answers ${tag}`) });
  await expect(row).toContainText(BEA.name);
  await row.click();
  await expect(ann).toHaveURL(new RegExp(`/c/${canvasId}`));
  await expect
    .poll(async () => ((await (await ann.request.get('/api/needs-me')).json()) as { items: { title: string }[] }).items.some((i) => i.title === `Reply: Bea answers ${tag}`))
    .toBe(false);
});

/** Ann's shared canvas (Bea an editor) with one note of Ann's agent, open on both engines' pages. */
async function sharedWith(browser: Parameters<typeof pageAs>[0], name: string, note: string) {
  const ann = await pageAs(browser, 'ann');
  const bea = await pageAs(browser, 'bea');
  await ann.goto('/');
  await bea.goto('/');
  const tag = Date.now().toString(36);
  const { auth } = await ownAgent(ann, `E2E ${name} ${tag}`);
  const canvasId = await sharedCanvas(ann, bea, `E2E ${name} ${tag}`);
  const nodeId = await apiNote(ann.request, auth, canvasId, note, { x: 40, y: 120, w: 520 });
  return { ann, bea, canvasId, nodeId, tag, auth };
}

test('Ann can assign Bea on a shared canvas, and the task is in Bea’s My tasks', async ({ browser }) => {
  test.setTimeout(90_000);
  const { ann, bea, canvasId } = await sharedWith(browser, 'Assign Bea', 'Flow\n\n```mermaid\nflowchart LR\n  a[Pay] --> b[Ship]\n```\n');
  await ann.goto(`/c/${canvasId}`);
  await ann.locator('.mermaid g.node', { hasText: 'Pay' }).first().click();
  const pop = ann.locator('.dg-pop');
  await pop.getByText('State, assignee, dates', { exact: true }).click();
  const search = pop.getByRole('combobox', { name: 'Assignee' });
  await search.click();
  await search.pressSequentially('Be');
  await ann.getByRole('listbox', { name: 'People' }).getByRole('option', { name: new RegExp(BEA.name) }).click();
  await expect(pop.getByRole('button', { name: `Assignee: ${BEA.name}. Choose another` })).toBeVisible();
  // Bea's own engine counts it hers
  await expect
    .poll(async () => ((await (await bea.request.get('/api/items?filter=mine')).json()) as { items: { canvasId: string }[] }).items.some((i) => i.canvasId === canvasId), { timeout: 20_000 })
    .toBe(true);
});

test('an agent’s edit reaches an open teammate canvas and identifies the person behind it', async ({ browser }) => {
  const { ann, bea, canvasId, nodeId, tag } = await sharedWith(browser, 'Agent review', 'Plan one');
  await ann.goto(`/c/${canvasId}`);
  await bea.goto(`/c/${canvasId}`);
  await expect(bea.locator('.lk-node')).toContainText('Plan one', { timeout: 15_000 });
  await expect(ann.locator('.lk-node')).toContainText('Plan one');
  const observer = await ownAgent(ann, `Observer ${tag}`);
  const summary = await openView(await ann.context().newPage(), ann.request, observer.token, 'list_changes', { canvasId });
  const { auth } = await ownAgent(bea, `Planning ${tag}`);
  const edit = await bea.request.patch(`/api/v1/canvases/${canvasId}/notes/${nodeId}`, { headers: auth, data: { append: 'Second phase' } });
  expect(edit.ok()).toBe(true);
  await expect(ann.locator('.lk-node')).toContainText('Second phase');
  await expect.poll(async () => {
    const res = await ann.request.get(`/api/canvases/${canvasId}/changes`);
    return ((await res.json()) as { changes: { by: string[] }[] }).changes.flatMap((c) => c.by).join();
  }, { timeout: 10_000 }).toContain(`Planning ${tag} (${BEA.name})`);
  await expect(ann.locator('.head-chip[data-tour="changes"]')).toBeVisible({ timeout: 12_000 });
  await panelTab(ann, 'Changes');
  await expect(ann.getByRole('region', { name: 'Changes' })).toContainText(BEA.name);
  await summary.view.getByRole('button', { name: 'Refresh' }).click();
  await expect(summary.view.locator('.review-summary')).toContainText(`Planning ${tag} (${BEA.name})`);
  await expect(summary.view.getByRole('button', { name: 'Undo change' })).toHaveCount(0);
  expect(summary.problems).toEqual([]);
  const starts = new Set<string>();
  ann.on('request', (req) => {
    const url = new URL(req.url());
    const since = url.searchParams.get('since');
    if (url.pathname === `/api/canvases/${canvasId}/changes` && since && Date.parse(since) < Date.now() - 6 * 86_400_000) starts.add(since);
  });
  await ann.goto(`/c/${canvasId}?changes=team`);
  const panel = ann.getByRole('region', { name: 'Changes' });
  await expect(panel).toContainText(BEA.name);
  await panel.getByRole('button', { name: 'Last 7 days' }).click();
  await expect(panel.getByRole('menuitemradio', { name: 'Last 7 days' })).toBeChecked();
  expect(starts.size).toBe(1);
});

test('Bea’s edit shows in Ann’s What changed, as Bea’s', async ({ browser }) => {
  test.setTimeout(90_000);
  const { ann, bea, canvasId, tag, auth } = await sharedWith(browser, 'What changed', 'Plan one');
  // Ann has looked at the canvas: what comes after is new to her
  await expect.poll(async () => (await ann.request.get(`/api/canvases/${canvasId}/changes`)).status()).toBe(200);
  await bea.goto(`/c/${canvasId}`);
  const note = bea.getByRole('group', { name: 'Note: Plan one' });
  await expect(note).toBeVisible({ timeout: 15_000 });
  await note.locator('.lk-node-title').click();
  await bea.keyboard.press('Enter');
  const editor = bea.locator('.cm-content[contenteditable="true"]');
  await expect(editor).toBeFocused();
  await bea.keyboard.press('ControlOrMeta+End');
  await bea.keyboard.type(` and Bea ${tag}`);
  await bea.keyboard.press('Escape');
  await bea.keyboard.press('Escape');
  // On Ann's engine first, then in her list
  await expect
    .poll(async () => ((await (await ann.request.get(`/api/v1/canvases/${canvasId}`, { headers: auth })).json()) as { notes: { text: string }[] }).notes.map((n) => n.text).join(), { timeout: 20_000 })
    .toContain(`and Bea ${tag}`);
  await expect
    .poll(async () => ((await (await ann.request.get(`/api/canvases/${canvasId}/changes`)).json()) as { changes: { by: string[] }[] }).changes.flatMap((c) => c.by), { timeout: 20_000 })
    .toContain(BEA.name);
  await ann.goto(`/c/${canvasId}`);
  await panelTab(ann, 'Changes');
  const changes = ann.getByRole('region', { name: 'Changes' });
  await expect(changes).toContainText(BEA.name);
  await expect(changes).not.toContainText(ANN.name);
});

