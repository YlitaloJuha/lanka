// A PDF on the canvas is a plain file card: its name, size and a Download link; no reader.

import { expect, test } from './test.ts';
import { newCanvas, ownAgent, stateOf } from './people.ts';
import { tinyPdf } from './support/fake-pdf.ts';

test.use({ storageState: stateOf('ann') });

test('a PDF on the canvas is a file card', async ({ page, request }) => {
  await page.goto('/');
  const { auth } = await ownAgent(page, 'E2E PDF card');
  await newCanvas(page, 'E2E PDF card');
  const canvasId = /\/c\/([^/?#]+)/.exec(page.url())![1]!;
  const res = await request.post(`/api/v1/canvases/${canvasId}/files`, { headers: auth, data: { name: 'plan.pdf', base64: tinyPdf([['One'], ['Two']]).toString('base64') } });
  const { id } = (await res.json()) as { id: string };
  await page.reload();
  const card = page.locator(`.react-flow__node[data-id="${id}"]`);
  await expect(card.locator('.lk-file-card')).toContainText('plan.pdf');
  await expect(card.getByRole('link', { name: 'Download' })).toHaveAttribute('download', 'plan.pdf');
  await expect(card.locator('canvas')).toHaveCount(0);
});
