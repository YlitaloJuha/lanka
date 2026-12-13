// Items and the code against the fake GitHub: a note in progress links PR #12; the PR merges (and its description
// links to another note); Tasks shows "#12 merged" and "Merged, not done", Mark done clears it, and the other note
// shows the PR that mentions it.

import { expect, test } from './test.ts';
import { newCanvas, ownAgent, pageAs, panelTab, clickCanvas } from './people.ts';
import { ownRepo } from './git-kit.ts';

test('trace a diagram task to its parent, blocker and merged code', async ({ browser, request }) => {
  const page = await pageAs(browser, 'ann');
  await page.goto('/');
  const own = await ownRepo(page, request, 'Trace');
  const { auth } = await ownAgent(page, 'E2E Trace');
  await page.reload();
  await newCanvas(page, 'E2E Trace', own.name);
  const canvas = /\/c\/([^/?#]+)/.exec(page.url())![1]!;
  const notes = `/api/v1/canvases/${canvas}/notes`;
  const add = async (text: string, x: number) => (await (await request.post(notes, { headers: auth, data: { text, x, y: 0 } })).json()).id as string;
  const parent = await add('# Frost alerts\nWarn growers before the first frost.', 0);
  await request.patch(`${notes}/${parent}`, { headers: auth, data: { state: 'planned' } });
  await add(['# Delivery', '```mermaid', 'flowchart LR', '  A[Station] --> B[Notify]', '  %% lanka A: planned',
    `  %% lanka B: in-progress, blocked by #A, parent ${parent}, ${own.html}/pull/12`, '```'].join('\n'), 430);
  await own.fake('pull', { number: 12, state: 'merged' });
  await own.link('github_pat_activity');
  await page.reload();
  await page.locator('.mermaid g.node').filter({ hasText: 'Notify' }).click();
  await page.getByRole('button', { name: 'Trace task' }).click({ timeout: 2500 });
  const trace = page.getByRole('region', { name: 'Task connections' });
  await expect(trace).toContainText('Notify');
  await expect(trace).toContainText('Station');
  await expect(trace).toContainText('Merged, not done');
  await expect(trace.getByRole('link', { name: /PR #12/ })).toHaveAttribute('href', /\/pull\/12$/);
  await expect(page.locator('.lk-trace-wires path')).toHaveCount(1);
  await trace.getByRole('button', { name: /Frost alerts/ }).click();
  await expect(trace).toContainText('Subtask');
  await expect(trace.getByRole('button', { name: 'Back to Notify' })).toBeVisible();
  await trace.getByRole('button', { name: /Subtask.*Notify/ }).click();
  await trace.getByRole('button', { name: /Station/ }).click();
  await expect(trace.getByRole('button', { name: /Blocks.*Notify/ })).toBeVisible({ timeout: 2000 });
  await page.keyboard.press('Escape');
  await expect(trace).toHaveCount(0);
  await expect(page.locator('.lk-trace-wires')).toHaveCount(0);
  await own.unlink();
  await page.context().close();
});

test('a merged pull request on an item in progress offers Mark done', async ({ browser, request, baseURL }) => {
  const ann = await pageAs(browser, 'ann');
  await ann.goto('/');
  const own = await ownRepo(ann, request, 'Items code');
  const team = own.project;
  const { auth } = await ownAgent(ann, 'E2E code');
  await ann.reload();
  await newCanvas(ann, 'E2E Code', own.name);
  const canvasId = /\/c\/([^/?#]+)/.exec(ann.url())![1]!;
  const add = async (text: string, x: number) => ((await (await request.post(`/api/v1/canvases/${canvasId}/notes`, { headers: auth, data: { text, x, y: 0 } })).json()) as { id: string }).id;
  const notify = await add(`# Notify\nShips in ${own.html}/pull/12`, 0);
  const billing = await add('# Billing\nInvoices per team.', 420);
  await request.patch(`/api/v1/canvases/${canvasId}/notes/${notify}`, { headers: auth, data: { state: 'in-progress' } });

  // The PR merges, and its description links to the Billing note; then the project links the repository
  await own.fake('pull', { number: 12, state: 'merged', body: `Spec: ${baseURL}/c/${canvasId}?node=${billing}` });
  await own.link('github_pat_activity');
  await ann.reload();

  // The notes: Notify's own PR, and the PR that mentions Billing
  const notifyNote = ann.getByRole('group', { name: /^Note: Notify/ });
  await expect(notifyNote.locator('.lk-code-badge')).toHaveAttribute('aria-label', /PR #12 Git board styles · merged/);
  await expect(ann.getByRole('group', { name: /^Note: Billing/ }).locator('.lk-code-badge')).toHaveAttribute('aria-label', /^Mentioned in #12/);

  // Tasks: merged, not done; Mark done clears it
  await clickCanvas(ann);
  await panelTab(ann, 'Tasks');
  const win = ann.getByRole('region', { name: 'Tasks', exact: true });
  const row = win.locator('.ft-item').filter({ hasText: 'Notify' });
  await expect(row).toContainText('Merged, not done');
  await expect(row.locator('.lk-code-badge')).toContainText('#12');
  await row.getByRole('button', { name: 'Mark “Notify” done' }).click();
  await expect(notifyNote.getByRole('button', { name: /^State: Done/ })).toBeVisible();
  await expect(row).not.toContainText('Merged, not done');

  // The Changes log has the signal; the project page shows the code column
  const changes = (await (await ann.request.get(`/api/canvases/${canvasId}/changes?since=2000-01-01`)).json()) as { changes: { kind: string; summary: string }[] };
  expect(changes.changes.filter((c) => c.kind === 'drift').map((c) => c.summary)).toEqual(['Merged, not done (PR #12)']);
  await ann.goto(`/p/${team}/features`);
  await expect(ann.getByRole('table', { name: /^Tasks in / }).getByRole('row').filter({ hasText: 'Notify' }).locator('.lk-code-badge')).toContainText('#12');

  await own.unlink();
  await ann.evaluate((c) => fetch(`/api/canvases/${c}`, { method: 'DELETE' }), canvasId);
  await ann.context().close();
});
