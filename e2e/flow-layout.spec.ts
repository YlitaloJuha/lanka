// Lanka draws flowcharts itself: Ordered (Lanka's own layers, laid out again on every change, the shapes gliding) or Freeflow
// (shapes where they're dragged, kept beside the note, so a reload keeps them). Back to Ordered asks first.

import type { Locator } from '@playwright/test';
import { expect, test, type Page } from './test.ts';
import { newCanvas, rewriteNote, stateOf } from './people.ts';

test.use({ storageState: stateOf('ann') });

const fence = (code: string) => '```mermaid\n' + code + '\n```';
const FLOW = 'flowchart LR\n  Cart([Cart]) --> Pay{Payment ok?}\n  Pay -- yes --> Done([Order placed])';

async function setUp(page: Page, title: string) {
  await page.goto('/');
  const token = await page.evaluate(async () => {
    const res = await fetch('/api/tokens', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'E2E flow layout' }) });
    return ((await res.json()) as { token: string }).token;
  });
  await newCanvas(page, title);
  const canvasId = /\/c\/([^/?#]+)/.exec(page.url())![1]!;
  const auth = { authorization: `Bearer ${token}` };
  const made = await page.request.post(`/api/v1/canvases/${canvasId}/notes`, { headers: auth, data: { title: 'Flow', text: fence(FLOW), x: 0, y: 0, w: 640 } });
  const { id } = (await made.json()) as { id: string };
  const note = page.locator(`.react-flow__node[data-id="${id}"]`);
  await expect(note.locator('.mermaid > svg.lk-flow')).toBeVisible();
  return { note, edit: (code: string) => rewriteNote(page.request, auth, canvasId, id, fence(code)) };
}

/** The layout row in the popover on the diagram's empty space (its corner). */
async function layoutRow(page: Page, note: Locator) {
  await note.locator('.mermaid > svg').click({ position: { x: 3, y: 3 } });
  return page.locator('.dg-pop').getByRole('radiogroup', { name: 'Diagram layout' });
}

/** Each shape's centre in the picture's own units (its group's translate). */
const places = (note: Locator) =>
  note.locator('.mermaid > svg.lk-flow').evaluate((svg) =>
    Object.fromEntries(
      [...svg.querySelectorAll('g[data-flow-node]')].map((g) => {
        const m = /translate\(([-\d.]+),\s*([-\d.]+)\)/.exec(g.getAttribute('transform') ?? '')!;
        return [(g as SVGGElement).dataset.flowNode!, { x: Number(m[1]), y: Number(m[2]) }];
      }),
    ),
  );

test('Ordered lays an edited flowchart out again: a new connected shape lands in the layer after its source', async ({ page }) => {
  const { note, edit } = await setUp(page, 'E2E Flow ordered');
  await expect((await layoutRow(page, note)).getByRole('radio', { name: 'Ordered' })).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  const before = await places(note);
  expect(before.Cart!.x).toBeLessThan(before.Pay!.x);
  expect(before.Pay!.x).toBeLessThan(before.Done!.x);
  // Watch for the glide: the shapes that move animate their transform
  await page.evaluate(() => {
    const web = globalThis as unknown as { glides: number };
    web.glides = 0;
    new MutationObserver(() => {
      for (const a of document.getAnimations()) {
        const t = (a.effect as KeyframeEffect | null)?.target as Element | null;
        if (t?.matches?.('g[data-flow-node]') && (a.effect as KeyframeEffect).getKeyframes().some((k) => k.transform)) web.glides++;
      }
    }).observe(document.body, { childList: true, subtree: true });
  });
  expect((await edit(FLOW + '\n  Cart --> Help[Help]')).status()).toBe(200);
  await expect(note.locator('g[data-flow-node="Help"]')).toBeVisible();
  // Help hangs off Cart: in Pay's layer (their columns overlap), a row of its own, before Done's layer
  const boxOf = async (id: string) => (await note.locator(`g[data-flow-node="${id}"] > .label-container`).boundingBox())!;
  const [help, pay, done] = [await boxOf('Help'), await boxOf('Pay'), await boxOf('Done')];
  expect(help.x < pay.x + pay.width && help.x + help.width > pay.x).toBe(true);
  expect(help.y >= pay.y + pay.height || help.y + help.height <= pay.y).toBe(true);
  expect(done.x).toBeGreaterThan(help.x + help.width);
  await expect.poll(() => page.evaluate(() => (globalThis as unknown as { glides: number }).glides)).toBeGreaterThan(0);
});

test('Freeflow keeps a dragged shape where it was put, through a reload; back to Ordered asks first', async ({ page }) => {
  const { note } = await setUp(page, 'E2E Flow freeflow');
  const ordered = await places(note);
  await (await layoutRow(page, note)).getByRole('radio', { name: 'Freeflow' }).click();
  await expect(page.locator('.dg-pop')).toHaveCount(0);
  await expect.poll(() => note.evaluate((n) => !!n.querySelector('.mermaid > svg.lk-flow'))).toBe(true);
  // Switching keeps the picture as it was
  expect(await places(note)).toEqual(ordered);

  const done = note.locator('g[data-flow-node="Done"] > .label-container');
  const box = (await done.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 40, box.y + box.height / 2 + 30, { steps: 6 });
  await page.mouse.move(box.x + box.width / 2 - 80, box.y + box.height / 2 + 90, { steps: 6 });
  await page.mouse.up();
  // No popover from the drag's click
  await expect(page.locator('.dg-pop')).toHaveCount(0);
  await expect.poll(async () => (await places(note)).Done!.y).toBeGreaterThan(ordered.Done!.y + 20);
  const moved = await places(note);
  expect(moved.Done!.x).toBeLessThan(ordered.Done!.x);
  expect(moved.Cart).toEqual(ordered.Cart);

  await page.reload();
  await expect(note.locator('.mermaid > svg.lk-flow')).toBeVisible();
  await expect.poll(() => places(note)).toEqual(moved);
  const row = await layoutRow(page, note);
  await expect(row.getByRole('radio', { name: 'Freeflow' })).toHaveAttribute('aria-checked', 'true');
  await row.getByRole('radio', { name: 'Ordered' }).click();
  const confirm = page.getByRole('alertdialog');
  await expect(confirm).toContainText('Lay this diagram out in order again?');
  await confirm.getByRole('button', { name: 'Lay out in order' }).click();
  await expect.poll(() => places(note)).toEqual(ordered);
  await expect((await layoutRow(page, note)).getByRole('radio', { name: 'Ordered' })).toHaveAttribute('aria-checked', 'true');
});

test('Freeflow: a new shape lands where empty space was clicked, a connected one where its arrow was dropped', async ({ page }) => {
  const { note } = await setUp(page, 'E2E Flow freeflow spot');
  await (await layoutRow(page, note)).getByRole('radio', { name: 'Freeflow' }).click();
  await expect(page.locator('.dg-pop')).toHaveCount(0);
  const svg = note.locator('.mermaid > svg.lk-flow');
  /** A screen point in the picture's own units, by its viewBox now. */
  const unitsAt = (x: number, y: number) =>
    svg.evaluate((s, [x, y]) => {
      const r = s.getBoundingClientRect();
      const v = (s as SVGSVGElement).viewBox.baseVal;
      const k = r.width / v.width;
      return { x: v.x + (x! - r.left) / k, y: v.y + (y! - r.top) / k };
    }, [x, y]);
  const fresh = async (before: Record<string, unknown>) => {
    await expect.poll(async () => Object.keys(await places(note)).length).toBe(Object.keys(before).length + 1);
    const now = await places(note);
    return now[Object.keys(now).find((k) => !(k in before))!]!;
  };
  const near = (a: { x: number; y: number }, b: { x: number; y: number }) => expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(3);

  // Empty space below Cart: a shape of its own, no arrows
  const box = (await svg.boundingBox())!;
  const cart = (await note.locator('g[data-flow-node="Cart"] > .label-container').boundingBox())!;
  const click = { x: cart.x + cart.width / 2, y: box.y + box.height - 4 };
  const spot = await unitsAt(click.x, click.y);
  let before = await places(note);
  await page.mouse.click(click.x, click.y);
  await page.locator('.dg-pop').getByRole('button', { name: '+ New shape' }).click();
  near(await fresh(before), spot);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(page.locator('.dg-pop')).toHaveCount(0);

  // An arrow from Done dropped on empty space: the new shape lands at the drop
  before = await places(note);
  const done = (await note.locator('g[data-flow-node="Done"] > .label-container').boundingBox())!;
  const handle = note.locator('g[data-flow-node="Done"] .lk-node-handle').nth(2);
  const h = (await handle.boundingBox())!;
  const drop = { x: done.x + done.width / 2, y: done.y + done.height + 70 };
  const dropSpot = await unitsAt(drop.x, drop.y);
  await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
  await page.mouse.down();
  await page.mouse.move(drop.x, drop.y - 30, { steps: 6 });
  await page.mouse.move(drop.x, drop.y, { steps: 6 });
  await page.mouse.up();
  const pop = page.locator('.dg-pop');
  await pop.getByRole('button', { name: /^(Box|\+ New shape)$/ }).first().click();
  near(await fresh(before), dropSpot);
});
