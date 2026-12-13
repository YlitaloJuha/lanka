// Arrow types: picked in an arrow's popover, kept on its `%% lanka arrow` line, drawn as the type's line with its
// symbol.

import { expect, test, type Page } from './test.ts';
import { newCanvas, stateOf } from './people.ts';

test.use({ storageState: stateOf('ann') });

async function tokenOf(page: Page) {
  return page.evaluate(async () => {
    const res = await fetch('/api/tokens', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'E2E arrow types' }) });
    return ((await res.json()) as { token: string }).token;
  });
}

async function clickArrow(page: Page, dataId: string) {
  const at = await page.evaluate((dataId) => {
    const path = document.querySelector<SVGGeometryElement>(`.mermaid path.lk-edge-hit[data-id="${dataId}"]`);
    if (!path) throw new Error(`no arrow ${dataId}`);
    const p = path.getPointAtLength(path.getTotalLength() / 4).matrixTransform(path.getScreenCTM()!);
    return { x: p.x, y: p.y };
  }, dataId);
  await page.mouse.click(at.x, at.y);
}

test('an arrow: a type from its popover, its line and symbol, its own flow; ends are arrow, both or none', async ({ page, request }) => {
  await page.goto('/');
  const auth = { authorization: `Bearer ${await tokenOf(page)}` };
  await newCanvas(page, 'E2E Arrow types');
  const canvasId = /\/c\/([^/?#]+)/.exec(page.url())![1]!;
  const made = await request.post(`/api/v1/canvases/${canvasId}/notes`, { headers: auth, data: { text: '# Flow\n```mermaid\nflowchart LR\n    A[Shop] -->|order.paid| B[Mail]\n    B --> C[Done]\n```\n' } });
  expect(made.status()).toBe(201);
  const noteId = ((await made.json()) as { id: string }).id;
  const noteOf = async () => ((await (await request.get(`/api/v1/canvases/${canvasId}`, { headers: auth })).json()) as { notes: { id: string; text: string; arrowTypes?: unknown[] }[] }).notes.find((n) => n.id === noteId)!;
  await expect(page.locator('.mermaid path.lk-edge-hit')).toHaveCount(2);

  // Flow first, then the types; the chosen one says what it means, and the label's hint follows it
  await clickArrow(page, 'L_A_B_0');
  const pop = page.locator('.dg-pop');
  const types = pop.getByRole('group', { name: 'Arrow type' });
  await expect(types.getByRole('button')).toHaveCount(10);
  await expect(types.getByRole('button', { name: 'Flow' })).toHaveAttribute('aria-pressed', 'true');
  await types.getByRole('button', { name: 'Event' }).click();
  await expect(types.getByRole('button', { name: 'Event' })).toHaveAttribute('aria-pressed', 'true');
  await expect(pop.locator('.dg-hint')).toContainText('A message sent without waiting for an answer');
  await expect(pop.getByRole('textbox', { name: 'Arrow label' })).toHaveAttribute('placeholder', 'Event, e.g. order.paid');
  await expect.poll(async () => (await noteOf()).text).toContain('%% lanka arrow A -> B |order.paid|: type event');
  expect((await noteOf()).arrowTypes).toEqual([{ key: '1:A->B|order.paid|', from: 'A', to: 'B', label: 'order.paid', type: 'event' }]);

  // Its line, still, and its symbol before its label (a click on it opens the arrow)
  const line = page.locator('.mermaid path[data-edge="true"][data-id="L_A_B_0"]:not(.lk-edge-hit)');
  await expect(line).toHaveAttribute('data-arrow-type', 'event');
  await expect(line).toHaveCSS('stroke-dasharray', '6px, 4px');
  const symbol = page.locator('.mermaid .lk-arrow-symbol.is-event');
  await expect(symbol).toHaveAccessibleName('Event arrow');
  await expect(page.locator('.mermaid .lk-arrow-symbol')).toHaveCount(1);
  await expect(line).toHaveCSS('animation-name', 'none');
  await page.keyboard.press('Escape');
  await expect(pop).toHaveCount(0);
  await symbol.click();
  await expect(pop.getByRole('group', { name: 'Arrow type' }).getByRole('button', { name: 'Event' })).toHaveAttribute('aria-pressed', 'true');

  // A relation; the type again takes it off
  await types.getByRole('button', { name: 'Depends on' }).click();
  await expect(line).toHaveAttribute('data-arrow-type', 'depends');
  await types.getByRole('button', { name: 'Depends on' }).click();
  await expect.poll(async () => (await noteOf()).text).not.toContain('%% lanka arrow');
  await expect(page.locator('.mermaid .lk-arrow-symbol')).toHaveCount(0);

  // Ends: one arrowhead, both, or none; no line styles left
  await expect(pop.getByRole('button', { name: 'Dotted' })).toHaveCount(0);
  const ends = pop.getByRole('group', { name: 'Ends' });
  await expect(ends.getByRole('button', { name: 'Arrowhead', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await ends.getByRole('button', { name: 'Arrowheads at both ends' }).click();
  await expect.poll(async () => (await noteOf()).text).toContain('A[Shop] <-->|order.paid| B[Mail]');
  await clickArrow(page, 'L_A_B_0');
  await pop.getByRole('group', { name: 'Ends' }).getByRole('button', { name: 'No arrowhead' }).click();
  await expect.poll(async () => (await noteOf()).text).toContain('A[Shop] ---|order.paid| B[Mail]');
});
