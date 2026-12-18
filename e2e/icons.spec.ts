// Node graphics: an icon from the bundled packs on a flowchart shape, a framed picture,
// and a comment's Show, which goes to its note and spotlights it; the comment's hover tools don't move anything.

import { expect, test } from './test.ts';
import { newCanvas, panelTab, stateOf } from './people.ts';

test.use({ storageState: stateOf('ann') });

// A 1 × 1 PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

test('icons on shapes, a team pack, and Show from a comment', async ({ page, request }) => {
  await page.goto('/');
  const token = await page.evaluate(async () => {
    const res = await fetch('/api/tokens', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'E2E icons' }) });
    return ((await res.json()) as { token: string }).token;
  });
  const auth = { authorization: `Bearer ${token}` };
  await newCanvas(page, 'E2E Icons');
  const canvasId = /\/c\/([^/?#]+)/.exec(page.url())![1]!;
  const made = await request.post(`/api/v1/canvases/${canvasId}/notes`, { headers: auth, data: { text: '# Services\n```mermaid\nflowchart LR\n    A[Orders] --> B[Queue]\n```', x: 0, y: 0 } });
  const { id: noteId } = (await made.json()) as { id: string };
  await request.post(`/api/v1/canvases/${canvasId}/notes`, { headers: auth, data: { text: '# Elsewhere', x: 700, y: 0 } });

  // The shape's popover: Icon, search, pick; the shape becomes the icon and the text says so
  const shape = page.locator('.mermaid g.node').filter({ hasText: 'Orders' });
  await expect(shape).toBeVisible();
  await shape.click();
  const pop = page.locator('.dg-pop');
  await pop.getByRole('button', { name: 'Icon', exact: true }).click();
  await expect(pop.getByRole('listbox', { name: 'Common icons' }).getByRole('option')).toHaveCount(40);
  await pop.getByLabel('Search icons').fill('customers');
  await expect(pop.getByRole('option', { name: /^mdi:account · / })).toBeVisible();
  await pop.getByLabel('Search icons').fill('aws lambda');
  await pop.getByRole('option', { name: /logos:aws-lambda/ }).click();
  await expect(page.locator('.mermaid g.icon-shape svg')).toHaveCount(1);
  const text = async () => ((await (await request.get(`/api/v1/canvases/${canvasId}`, { headers: auth })).json()) as { notes: { id: string; text: string }[] }).notes.find((n) => n.id === noteId)!.text;
  await expect.poll(text).toContain('icon: "logos:aws-lambda"');

  // Icon tiles: light by default; Match theme (Personalize) keeps Mermaid's shape colour, and Light brings it back
  const tileFill = () => page.locator('.mermaid g.icon-shape > g.icon-shape2 :is(path, rect, circle)').first().evaluate((el) => (globalThis as unknown as { getComputedStyle(el: unknown): { fill: string } }).getComputedStyle(el).fill);
  const light = await tileFill();
  expect(light).toBe('rgb(243, 244, 246)');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Personalize…' }).click();
  await page.getByRole('radio', { name: 'Match theme' }).click();
  await expect.poll(tileFill).not.toBe(light);
  await page.getByRole('radio', { name: 'Light', exact: true }).last().click();
  await expect.poll(tileFill).toBe(light);
  await page.keyboard.press('Escape');

  // Picture: upload one for the other shape, then a circle frame around it
  await page.keyboard.press('Escape');
  await page.locator('.mermaid g.node').filter({ hasText: 'Queue' }).click();
  await pop.getByRole('button', { name: 'Picture', exact: true }).click();
  await pop.getByLabel('Picture to upload').setInputFiles({ name: 'queue.png', mimeType: 'image/png', buffer: PNG });
  const picture = page.locator('.mermaid g.image-shape');
  await expect(picture.locator('.lk-pic-frame')).toHaveCount(1);
  await picture.click();
  await pop.getByRole('radiogroup', { name: 'Picture frame' }).getByRole('radio', { name: 'Circle' }).click();
  await expect(picture.locator('circle.lk-pic-frame')).toHaveCount(1);
  await expect.poll(text).toMatch(/img: "files\/[^"]+\.png", form: circle/);
  await page.keyboard.press('Escape');

  // A comment: its hover tools appear without moving the row; Show goes to the note and spotlights it
  await request.post(`/api/v1/canvases/${canvasId}/comments`, { headers: auth, data: { nodeId: noteId, text: 'Which queue?' } });
  await page.locator('.react-flow__pane').click({ position: { x: 5, y: 5 } });
  await panelTab(page, 'Comments');
  const comments = page.getByRole('region', { name: 'Comments' });
  const comment = comments.locator('.cm-comment').first();
  await expect(comment).toContainText('Which queue?');
  const before = await comment.boundingBox();
  await comment.hover();
  await expect(comment.getByTitle('Delete')).toBeVisible();
  expect((await comment.boundingBox())?.height).toBe(before?.height);
  await comments.getByRole('button', { name: 'Show' }).click();
  await expect(page.getByText('Showing: Services')).toBeVisible();
  await expect(page.locator('.react-flow__node').filter({ hasText: 'Elsewhere' })).toHaveCSS('opacity', '0.3');
  await page.locator('.react-flow__pane').click({ position: { x: 5, y: 5 } });
  await expect(page.getByText('Showing: Services')).toHaveCount(0);
});
