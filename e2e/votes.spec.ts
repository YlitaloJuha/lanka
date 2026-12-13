// Votes on proposals: Ann votes on a not-planned note in one window, her other window sees it at once, the Tasks window
// sorts proposals by votes, and planning the note closes voting with the count kept.

import { expect, test } from './test.ts';
import { ANN, newCanvas, pageAs, panelTab, clickCanvas } from './people.ts';

test('a vote on a proposal shows live and stays once planned', async ({ browser, request }) => {
  const ann = await pageAs(browser, 'ann');
  await ann.goto('/');
  const token = await ann.evaluate(async () => {
    const res = await fetch('/api/tokens', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'E2E votes' }) });
    return ((await res.json()) as { token: string }).token;
  });
  const auth = { authorization: `Bearer ${token}` };
  await newCanvas(ann, 'E2E Votes');
  const canvasId = /\/c\/([^/?#]+)/.exec(ann.url())![1]!;
  const add = async (text: string, x: number) => {
    const { id } = (await (await request.post(`/api/v1/canvases/${canvasId}/notes`, { headers: auth, data: { text, x, y: 0 } })).json()) as { id: string };
    await request.patch(`/api/v1/canvases/${canvasId}/notes/${id}`, { headers: auth, data: { state: 'not-planned' } });
    return id;
  };
  const dark = await add('Dark mode', 0);
  await add('Offline export', 400);

  // Ann votes from the note's header in another window
  const other = await pageAs(browser, 'ann');
  await other.goto(`/c/${canvasId}`);
  const otherNote = other.getByRole('group', { name: /^Note: Dark mode/ });
  const vote = otherNote.getByRole('button', { name: /^Vote for this proposal/ });
  await expect(vote).toHaveAttribute('aria-pressed', 'false');
  await vote.click();
  // Pressed, it says what another press does
  const voted = otherNote.getByRole('button', { name: /^Take back your vote/ });
  await expect(voted).toHaveAttribute('aria-pressed', 'true');
  await expect(voted).toHaveAccessibleName(`Take back your vote (1 vote: ${ANN.name})`);

  // The first window sees it at once; the Tasks window puts it first among proposals
  const annNote = ann.getByRole('group', { name: /^Note: Dark mode/ });
  await expect(annNote.getByRole('button', { name: `Take back your vote (1 vote: ${ANN.name})` })).toHaveAttribute('aria-pressed', 'true');
  await clickCanvas(ann);
  await panelTab(ann, 'Tasks');
  const proposals = ann.getByRole('region', { name: 'Tasks', exact: true }).getByRole('region', { name: 'Proposal, 2' });
  await expect(proposals.locator('.ft-row b')).toHaveText(['Dark mode', 'Offline export']);

  // Planned: voting closes, the count stays
  await request.patch(`/api/v1/canvases/${canvasId}/notes/${dark}`, { headers: auth, data: { state: 'planned' } });
  await expect(otherNote.getByLabel(`1 vote: ${ANN.name}, voting closed`)).toBeVisible();
  await expect(otherNote.getByRole('button', { name: /^Vote for this proposal/ })).toHaveCount(0);
  await ann.context().close();
  await other.context().close();
});
