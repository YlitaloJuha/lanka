// Cloud testing (agents): Watch with an agent from the canvas menu (askWatch), and the Agents window around it.

import { expect, test, type Page } from './test.ts';
import { openAgents, stateOf } from './people.ts';

test.use({ storageState: stateOf('ann') });

/** A project of Ann's with one canvas in it, opened; the Agents window closed. */
async function canvasIn(page: Page, project: string, title: string, o: { watchOff?: boolean } = {}) {
  const ids = await page.evaluate(
    async ({ project, title, watchOff }) => {
      const json = (r: Response) => r.json() as Promise<{ id: string }>;
      const post = (url: string, body: object) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const p = await json(await post('/api/projects', { name: project }));
      if (watchOff) await fetch(`/api/projects/${p.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ watchOff: true }) });
      const c = await json(await post('/api/canvases', { title, projectId: p.id }));
      const t = await (await post('/api/tokens', { name: `Watcher ${project}` })).json();
      return { project: p.id, canvas: c.id, token: (t as { info: { id: string } }).info.id };
    },
    { project, title, watchOff: !!o.watchOff },
  );
  await page.goto(`/c/${ids.canvas}`);
  await expect(page.locator('.react-flow')).toBeVisible();
  // The Agents window closed, as most people have it while on a canvas
  const agents = page.getByRole('region', { name: 'Assistant' });
  if (await agents.isVisible()) await page.getByRole('button', { name: 'Close the Assistant' }).click();
  await expect(agents).toBeHidden();
  return ids;
}

const openWatch = async (page: Page) => {
  await page.getByRole('button', { name: 'Canvas menu' }).click();
  await page.getByRole('menuitem', { name: 'Watch with an agent…' }).click();
};

test('Watch with an agent… opens its dialog while the Agents window is closed', async ({ page }) => {
  await page.goto('/');
  await canvasIn(page, 'Cloud Watch A', 'Cloud Watch canvas A');
  await openWatch(page);
  await expect(page.getByRole('dialog', { name: 'Watch with an agent' })).toBeVisible({ timeout: 3000 });
});

test('Watch with an agent… on a canvas whose project turned watching off can still save a watch of other projects', async ({ page }) => {
  await page.goto('/');
  await canvasIn(page, 'Cloud Watch Open', 'Cloud Watch canvas open');
  await canvasIn(page, 'Cloud Watch Off', 'Cloud Watch canvas off', { watchOff: true });
  // The window open first, so the dialog shows at all (see the test above)
  await openAgents(page);
  await openWatch(page);
  const dialog = page.getByRole('dialog', { name: 'Watch with an agent' });
  await expect(dialog).toBeVisible();
  const off = dialog.getByLabel(/Cloud Watch Off/);
  // Ticked for you, and you can't untick it
  const stuck = (await off.isChecked()) && (await off.isDisabled());
  await dialog.getByLabel('Cloud Watch Open').check();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await expect(dialog).toHaveCount(0);
  expect(stuck).toBe(false);
});

test('changing a watch from another project’s canvas doesn’t add that project without asking', async ({ page }) => {
  await page.goto('/');
  const a = await canvasIn(page, 'Cloud Watch First', 'Cloud Watch first canvas');
  // Ann watches only "Cloud Watch First"
  await page.evaluate(
    async ({ tokenId, project }) =>
      fetch('/api/watch', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tokenId, projects: [project], kinds: ['flagged'], settleMin: 10, maxWakes: 20 }) }),
    { tokenId: a.token, project: a.project },
  );
  await canvasIn(page, 'Cloud Watch Second', 'Cloud Watch second canvas');
  await openAgents(page);
  await openWatch(page);
  const dialog = page.getByRole('dialog', { name: 'Watch with an agent' });
  await dialog.getByLabel('Agent').selectOption({ label: 'Watcher Cloud Watch First' });
  // Only the quiet hours change
  await dialog.getByLabel('Quiet hours').check();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  const subs = await page.evaluate(async () => ((await (await fetch('/api/watch')).json()) as { subs: { tokenId: string; projects: string[] }[] }).subs);
  expect(subs.find((s) => s.tokenId === a.token)?.projects).toEqual([a.project]);
});

test('a chat stays in the Agents window after its agent’s token is disconnected', async ({ page, request }) => {
  await page.goto('/');
  const made = await page.evaluate(async () => {
    const post = (url: string, body: object) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const t = (await (await post('/api/tokens', { name: 'Cloud chat agent' })).json()) as { token: string; info: { id: string } };
    const c = (await (await post('/api/agent-chats', { tokenId: t.info.id })).json()) as { id: string };
    await post(`/api/agent-chats/${c.id}/messages`, { text: 'Cloud chat: what does the budget note say?' });
    return { token: t.token, tokenId: t.info.id, chatId: c.id };
  });
  const auth = { authorization: `Bearer ${made.token}` };
  const { requests } = (await (await request.get('/api/v1/requests/wait?timeout=0', { headers: auth })).json()) as { requests: { id: string }[] };
  expect((await request.post(`/api/v1/requests/${requests[0]!.id}/reply`, { headers: auth, data: { text: 'It says 12.' } })).status()).toBe(201);

  // Disconnect (Lanka menu → Connect AI… → Disconnect, or Settings → Advanced): the token goes
  expect(await page.evaluate(async (id) => (await fetch(`/api/tokens/${id}`, { method: 'DELETE' })).status, made.tokenId)).toBeLessThan(300);
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Sidebar' })).toBeVisible();
  const agents = page.getByRole('region', { name: 'Assistant' });
  await openAgents(page);
  await expect(agents).toBeVisible();
  // The conversation is still on the server (GET /api/agent-chats), so it should be somewhere in the list
  const listed = await page.evaluate(async (id) => ((await (await fetch('/api/agent-chats')).json()) as { chats: { id: string }[] }).chats.some((c) => c.id === id), made.chatId);
  expect(listed).toBe(true);
  await expect(agents.getByRole('navigation', { name: 'Chats and asks' }).getByText('Cloud chat: what does the budget note say?')).toBeVisible({ timeout: 5000 });
});
