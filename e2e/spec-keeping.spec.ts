// Specs kept current while coding (P1b), against the fake GitHub: a project owner turns on "Mark items done when their
// linked pull request merges"; the PR merges and the note in progress turns Done "by Git". The Git page offers the
// rules for the repo's CLAUDE.md or AGENTS.md.

import { expect, test } from './test.ts';
import { newCanvas, ownAgent, pageAs } from './people.ts';
import { ownRepo } from './git-kit.ts';

test('a merged pull request marks its item done, and the repo gets coding rules', async ({ browser, request, baseURL }) => {
  const ann = await pageAs(browser, 'ann');
  await ann.goto('/');
  const own = await ownRepo(ann, request, 'Spec keeping');
  const team = own.project;
  const { auth, id: tokenId } = await ownAgent(ann, 'E2E spec');
  await ann.reload();
  await newCanvas(ann, 'E2E Spec keeping', own.name);
  const canvasId = /\/c\/([^/?#]+)/.exec(ann.url())![1]!;
  const { id: notify } = (await (await request.post(`/api/v1/canvases/${canvasId}/notes`, { headers: auth, data: { text: `# Notify\nShips in ${own.html}/pull/12`, x: 0, y: 0 } })).json()) as { id: string };
  await request.patch(`/api/v1/canvases/${canvasId}/notes/${notify}`, { headers: auth, data: { state: 'in-progress' } });
  await own.link('github_pat_activity');
  await ann.reload();

  try {
    // The project owner turns the rule on
    // Its ⚙ beside the project in the sidebar shows on hover
    await ann.getByRole('region', { name: 'Projects' }).getByRole('button', { name: own.name, exact: true }).hover();
    await ann.getByRole('button', { name: `${own.name}: settings` }).click();
    const dialog = ann.getByRole('dialog', { name: `Project: ${own.name}` });
    await dialog.getByLabel('Mark items done when their linked pull request merges').check();
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled();
    await dialog.getByRole('button', { name: 'Close' }).click();

    // The PR merges; the next look at the board marks the note done, as Git
    await own.fake('pull', { number: 12, state: 'merged' });
    await ann.goto(`/p/${team}/git`);
    await ann.getByRole('button', { name: 'Refresh' }).click();
    await expect(async () => {
      const items = (await (await ann.request.get(`/api/canvases/${canvasId}/items`)).json()) as { items: { nodeId: string; state?: string }[] };
      expect(items.items.find((i) => i.nodeId === notify)?.state).toBe('done');
    }).toPass({ timeout: 10_000 });
    const changes = (await (await ann.request.get(`/api/canvases/${canvasId}/changes?since=2000-01-01`)).json()) as { changes: { kind: string; by: string[]; summary: string }[] };
    expect(changes.changes.find((c) => c.by.includes('Git'))?.summary).toMatch(/Done/);
    expect(changes.changes.filter((c) => c.kind === 'drift')).toEqual([]);

    // The Git page: the rule's state and the rules for the repo
    const spec = ann.getByRole('region', { name: 'Specs while coding' });
    await expect(spec).toContainText('Items are marked done when a pull request linked to them merges.');
    await expect(spec.getByRole('button', { name: 'Copy the rules for the repo' })).toBeVisible();
    await spec.getByText('Show the rules').click();
    await expect(spec.locator('pre')).toContainText(`project "${own.name}"`);
    await expect(spec.locator('pre')).toContainText('Lanka marks the item done itself when the pull request merges.');

  } finally {
    await ann.request.patch(`/api/projects/${team}`, { data: { autoDone: false }, headers: { origin: baseURL! } });
    await own.unlink();
    await ann.evaluate(async ({ canvasId, tokenId }) => {
      await fetch(`/api/canvases/${canvasId}`, { method: 'DELETE' });
      await fetch(`/api/tokens/${tokenId}`, { method: 'DELETE' });
    }, { canvasId, tokenId });
    await ann.context().close();
  }
});
