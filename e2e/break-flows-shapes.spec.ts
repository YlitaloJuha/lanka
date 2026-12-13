// Bugs found by trying to break the new-shape popover (REPORT.md). Each test fails until its finding is fixed.

import { expect, test, type APIRequestContext, type Page } from './test.ts';
import { stateOf } from './people.ts';
import { apiCanvas, apiNote, tokenOf, type Auth } from './web-kit.ts';

test.use({ storageState: stateOf('ann'), viewport: { width: 1400, height: 900 } });

const FLOW = 'Flow\n\n```mermaid\nflowchart LR\n  a[Pay] --> b[Ship]\n  b --> c[Done]\n```\n';

async function canvas(page: Page, request: APIRequestContext, title: string, text = FLOW) {
  await page.goto('/');
  const auth = await tokenOf(page, `E2E ${title}`);
  const id = await apiCanvas(request, auth, title, 'project');
  await apiNote(request, auth, id, text, { x: 40, y: 160, w: 720 });
  await page.goto(`/c/${id}`);
  await expect(page.locator('.mermaid svg')).toBeVisible();
  return { id, auth };
}
const noteOf = async (request: APIRequestContext, auth: Auth, id: string) => ((await (await request.get(`/api/v1/canvases/${id}`, { headers: auth })).json()) as { notes: { id: string; text: string; version: string }[] }).notes[0]!;
const rewrite = async (request: APIRequestContext, auth: Auth, id: string, change: (text: string) => string) => {
  const n = await noteOf(request, auth, id);
  const res = await request.patch(`/api/v1/canvases/${id}/notes/${n.id}`, { headers: auth, data: { text: change(n.text), baseVersion: n.version } });
  expect(res.status()).toBe(200);
};
const shape = (page: Page, name: string) => page.locator('.mermaid g.node', { hasText: name }).first();
const label = (page: Page) => page.getByLabel('Shape label (Shift+Enter for a new line)');
const crash = (page: Page) => page.getByText(/This page couldn.t be shown/);

async function newShape(page: Page, from = 'Pay') {
  await shape(page, from).click();
  await page.locator('.dg-pop').getByRole('button', { name: '+ Connected shape' }).click();
  await expect(label(page)).toHaveValue('New');
  await expect(label(page)).toBeFocused();
}

test('#1 naming a new shape in a { a -> b } diagram keeps the note on screen', async ({ page, request }) => {
  await canvas(page, request, 'Break shorthand', 'Short\n\n{ Pay -> Ship }\n');
  await newShape(page);
  await label(page).fill('Refund');
  await label(page).press('Enter');
  await expect(page.locator('.mermaid')).toContainText('Refund');
  await expect(crash(page)).toHaveCount(0);
});

for (const name of ['/api/orders', '\\back', '/a/']) {
  test(`#2 a shape can be named ${name}`, async ({ page, request }) => {
    await canvas(page, request, `Break name ${name}`);
    await newShape(page);
    await label(page).fill(name);
    await label(page).press('Enter');
    await expect(page.locator('.mermaid-stale-msg')).toHaveCount(0, { timeout: 1500 });
    await page.waitForTimeout(1000);
    await expect(page.locator('.mermaid-stale-msg')).toHaveCount(0);
    await expect(shape(page, name)).toBeVisible();
    await page.reload();
    await expect(page.locator('.mermaid-error')).toHaveCount(0);
    await expect(shape(page, name)).toBeVisible();
  });
}

test('#3 another editor removing the shape closes its popover instead of crashing the note', async ({ page, request }) => {
  const { id, auth } = await canvas(page, request, 'Break shape gone');
  await newShape(page);
  await label(page).fill('Refund');
  await label(page).press('Enter');
  await expect(shape(page, 'Refund')).toBeVisible();
  await rewrite(request, auth, id, (text) => text.split('\n').filter((l) => !l.includes('Refund')).join('\n'));
  await expect(page.locator('.mermaid g.node', { hasText: 'Refund' })).toHaveCount(0);
  await page.waitForTimeout(300);
  await expect(crash(page)).toHaveCount(0);
  await expect(shape(page, 'Pay')).toBeVisible();
});

test('#3 another editor removing the arrow closes its popover instead of crashing the note', async ({ page, request }) => {
  const { id, auth } = await canvas(page, request, 'Break arrow gone');
  await page.locator('.mermaid .lk-edge-hit').last().click({ force: true });
  await expect(page.locator('.dg-pop')).toBeVisible();
  await rewrite(request, auth, id, (text) => text.replace('  b --> c[Done]\n', ''));
  await page.waitForTimeout(800);
  await expect(crash(page)).toHaveCount(0);
  await expect(shape(page, 'Pay')).toBeVisible();
});

test('#7 a name typed in a new shape survives clicking elsewhere', async ({ page, request }) => {
  await canvas(page, request, 'Break click away');
  await newShape(page);
  await label(page).fill('Typed name');
  await page.mouse.click(1330, 500);
  await expect(page.locator('.dg-pop')).toHaveCount(0);
  await expect(shape(page, 'Typed name')).toBeVisible();
});

test('#7 a name typed in a new shape survives choosing its state', async ({ page, request }) => {
  const { id, auth } = await canvas(page, request, 'Break state after name');
  await newShape(page);
  await label(page).fill('Typed then state');
  const pop = page.locator('.dg-pop');
  await pop.getByText('State, dates').click();
  await pop.getByRole('radio', { name: 'Planned', exact: true }).click();
  await page.mouse.click(1330, 500);
  await expect(pop).toHaveCount(0);
  await expect.poll(async () => (await noteOf(request, auth, id)).text).toContain('Typed then state');
});
