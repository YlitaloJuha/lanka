// A watching agent: Ann sets one up in the Agents window; a stand-in agent over /api/v1 reports; Ann sees the eye, the
// report under Watching and a notification, and posts it as a comment. (Her own edits never reach her watch, and edits
// synced from a host aren't in the change log yet, so the batches are unit-tested: agents/watching.test.ts.)

import { expect, test } from './test.ts';
import { newCanvas, openAgents, pageAs } from './people.ts';

const fence = (code: string) => '```mermaid\n' + code + '\n```';

// Shards share the CPUs: this spec gets triple time
test.beforeEach(() => test.slow());

test('a watching agent reports a flagged change, and its person posts it', async ({ browser, request }) => {
  const ann = await pageAs(browser, 'ann');
  await ann.goto('/');
  const tokenOf = (name: string) =>
    ann.evaluate(async (n) => {
      const res = await fetch('/api/tokens', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: n }) });
      return (await res.json()) as { token: string; info: { id: string } };
    }, name);
  const watcher = await tokenOf('Watcher');
  const writer = await tokenOf('E2E writer');
  await newCanvas(ann, 'E2E Watch');
  const canvasId = /\/c\/([^/?#]+)/.exec(ann.url())![1]!;
  const flow = (step: string) => `# Sign-in\n${fence(`flowchart LR\n  A[SSO] --> ${step}\n  C --> B[Home]`)}`;
  const { id } = (await (await request.post(`/api/v1/canvases/${canvasId}/notes`, { headers: { authorization: `Bearer ${writer.token}` }, data: { text: flow('C[Ann]'), x: 0, y: 0 } })).json()) as { id: string };

  // Set up the watch in the Agents window (a corner of the canvas: the diagram's empty space opens its own popover)
  await ann.locator('.react-flow__pane').click({ position: { x: 8, y: 8 } });
  await openAgents(ann);
  await ann.getByRole('button', { name: 'Canvas menu' }).click();
  await ann.getByRole('menuitem', { name: 'Watch with an agent…' }).click();
  const dialog = ann.getByRole('dialog', { name: 'Watch with an agent' });
  await dialog.getByRole('combobox', { name: 'Agent', exact: true }).selectOption({ label: 'Watcher' });
  await dialog.getByRole('checkbox', { name: 'Personal', exact: true }).check();
  // It runs with /lanka:listen; no ring key to copy any more
  await expect(dialog.locator('.watch-notes')).toContainText('/lanka:listen');
  await expect(dialog.getByRole('button', { name: 'Connect AI' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);
  // No waiting in a test: the same watch, settled at once
  const team = await ann.evaluate(async () => ((await (await fetch('/api/projects')).json()) as { projects: { id: string; name: string }[] }).projects.find((p) => p.name === 'Personal')!.id);
  await ann.evaluate(
    async ({ tokenId, project }) =>
      fetch('/api/watch', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tokenId, projects: [project], kinds: ['flagged', 'mine'], settleMin: 0, maxWakes: 20 }) }),
    { tokenId: watcher.info.id, project: team },
  );
  await ann.reload();
  await expect(ann.getByRole('img', { name: 'Watched by Watcher for Ann Admin' })).toBeVisible();

  // The watch loads separately. The bell enables preferences once Ann's own doc has synced,
  // so the report will arrive as a new notification after the bell's initial snapshot.
  const bell = ann.getByRole('navigation', { name: 'Sidebar' }).getByRole('button', { name: /^Notifications/ });
  await bell.click();
  await expect(ann.getByRole('combobox', { name: 'Notifications from Personal', exact: true })).toBeEnabled();
  await bell.click();

  // The watcher reports
  const agent = { authorization: `Bearer ${watcher.token}` };
  const report = await request.post('/api/v1/reports', {
    headers: agent,
    data: { title: 'Sign-in got a Notify step', text: 'A *Notify* step comes before **Ann** in the sign-in flow.', refs: [{ canvasId, nodeId: id }], importance: 'important' },
  });
  expect(report.status()).toBe(201);

  // Ann: a notification, the report under Watching, posted as a comment
  await expect(ann.locator('.toast').filter({ hasText: 'Watcher: Sign-in got a Notify step' })).toBeVisible({ timeout: 20_000 });
  const win = ann.getByRole('region', { name: 'Assistant' });
  await openAgents(ann);
  const watching = win.getByRole('region', { name: 'Watching' });
  await watching.getByRole('button', { name: /Sign-in got a Notify step/ }).click();
  await expect(win.getByRole('heading', { name: 'Sign-in got a Notify step', level: 2 })).toBeVisible();
  await expect(win.locator('.report-text strong')).toHaveText('Ann');
  await win.getByRole('button', { name: 'Post as a comment' }).click();
  await expect(ann.getByRole('group', { name: /^Note: Sign-in/ }).locator('.lk-comment-badge')).toContainText('1');

  await ann.evaluate((c) => fetch(`/api/canvases/${c}`, { method: 'DELETE' }), canvasId);
  await ann.context().close();
});
