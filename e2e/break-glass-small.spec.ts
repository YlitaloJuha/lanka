// Smaller bugs: a badge over the progress bar, an Esc that doesn't cancel the click, a double click landing on the new canvas, a copy keeping its canvas.

import { expect, test, type Page } from './test.ts';
import { pageAs, rewriteNote, sharedCanvas, stateOf } from './people.ts';
import { addInside, canvasWith, fence, FLOW, idOf, json, tokenOf } from './break-glass-helpers.ts';
import { ownRepo } from './git-kit.ts';

test.use({ storageState: stateOf('ann') });

// Shards share the CPUs: these specs get triple time
test.beforeEach(() => test.slow());

/** The new canvas's glass, once it has stopped moving (the page re-renders as the canvas opens). */
async function glassBox(page: Page) {
  const lens = page.locator('.lk-lens');
  let last = { x: NaN, y: NaN, width: 0, height: 0 };
  await expect
    .poll(async () => {
      await page.waitForTimeout(150);
      const now = await lens.boundingBox();
      const same = !!now && now.x === last.x && now.y === last.y;
      if (now) last = now;
      return same;
    })
    .toBe(true);
  return last;
}

test('the files badge doesn’t hide the progress bar’s done part', async ({ page, request }) => {
  await page.goto('/');
  const own = await ownRepo(page, request, 'Glass bar');
  await own.link('github_pat_full');
  const { id, note, auth } = await canvasWith(page, request, 'Glass bar', FLOW, own.name);
  const inner = await json<{ id: string }>(page, '/api/canvases', 'POST', { title: 'Bar inner', projectId: own.project });
  for (const state of ['done', ...Array<string>(9).fill('planned')]) {
    const n = ((await (await request.post(`/api/v1/canvases/${inner.body.id}/notes`, { headers: auth, data: { text: 'x', x: 0, y: 0 } })).json()) as { id: string }).id;
    await request.patch(`/api/v1/canvases/${inner.body.id}/notes/${n}`, { headers: auth, data: { state } });
  }
  const code = `flowchart LR\n  a[Pay] --> b[Ship]\n  %% lanka a: canvas ${inner.body.id}, file src/a.ts`;
  expect((await rewriteNote(request, auth, id, note, fence(code))).status()).toBe(200);
  await expect(page.locator('.lk-glass-done')).toHaveCount(1, { timeout: 15_000 });
  await expect(page.locator('.lk-files-badge')).toHaveCount(1);
  await page.waitForTimeout(500);
  const [done, badge] = await page.evaluate(() =>
    ['.lk-glass-done', '.lk-files-badge'].map((s) => {
      const r = document.querySelector(s)!.getBoundingClientRect();
      return { l: r.left, r: r.right, t: r.top, b: r.bottom };
    }),
  );
  const over = Math.min(done!.b, badge!.b) > Math.max(done!.t, badge!.t);
  const hidden = over ? Math.max(0, Math.min(done!.r, badge!.r) - Math.max(done!.l, badge!.l)) : 0;
  expect(hidden / (done!.r - done!.l)).toBeLessThan(0.5);
});

test('a drag from the glass cancelled by Esc goes nowhere when released', async ({ page, request }) => {
  const { id: outer } = await canvasWith(page, request, 'Glass esc');
  await addInside(page);
  const box = await glassBox(page);
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 10, y + 10, { steps: 3 });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(100);
  await page.mouse.up();
  await page.waitForTimeout(600);
  await expect(page).toHaveURL(new RegExp(outer));
});

test('under reduced motion a double click on the glass makes no note where it lands', async ({ page, request }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const { id: outer, auth } = await canvasWith(page, request, 'Glass double plain');
  await addInside(page);
  const box = await glassBox(page);
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.click(x, y);
  // The fade is over by now, so the second click reaches the new canvas
  await page.waitForTimeout(450);
  await page.mouse.click(x, y, { clickCount: 2 });
  await expect(page).not.toHaveURL(new RegExp(outer));
  await page.waitForTimeout(800);
  const read = (await (await request.get(`/api/v1/canvases/${idOf(page)}`, { headers: auth })).json()) as { notes: unknown[] };
  expect(read.notes.length).toBe(0);
});

test('a canvas imported from its own zip leaves the canvas inside behind, as other copies do', async ({ page, request }) => {
  const { id: outer, auth } = await canvasWith(page, request, 'Glass zip');
  await addInside(page);
  // Saved to the note's file, which the export reads
  await expect.poll(async () => ((await (await request.get(`/api/v1/canvases/${outer}`, { headers: auth })).json()) as { notes: { text: string }[] }).notes[0]!.text).toContain('canvas ');
  await page.waitForTimeout(2000);
  const res = await page.request.get(`/api/canvases/${outer}/export.zip`);
  expect(res.status()).toBe(200);
  const made = await page.evaluate(async (b64) => {
    const form = new FormData();
    form.append('kind', 'zip');
    form.append('title', 'Glass zip copy');
    form.append('file', new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: 'application/zip' }), 'c.zip');
    const r = await fetch('/api/import', { method: 'POST', body: form });
    return { status: r.status, body: (await r.json()) as { id: string } };
  }, (await res.body()).toString('base64'));
  expect(made.status).toBe(201);
  const read = (await (await request.get(`/api/v1/canvases/${made.body.id}`, { headers: auth })).json()) as { notes: { text: string }[] };
  expect(read.notes[0]!.text).toContain('a[Pay]');
  expect(read.notes[0]!.text).not.toContain('canvas ');
});

test('an editor on a hosted project gets Add a canvas inside, and the new canvas stays in that project', async ({ page, request, browser }) => {
  await page.goto('/');
  const auth = await tokenOf(page);
  const bea = await pageAs(browser, 'bea');
  await bea.goto('/');
  const outer = await sharedCanvas(page, bea, `Glass hosted ${Date.now()}`);
  await request.post(`/api/v1/canvases/${outer}/notes`, { headers: auth, data: { text: FLOW, x: 40, y: 160 } });
  const projectId = (await json<{ canvases: { id: string; projectId: string }[] }>(page, '/api/canvases', 'GET')).body.canvases.find((c) => c.id === outer)!.projectId;
  await bea.goto(`/c/${outer}`);
  await expect(bea.locator('.mermaid svg')).toBeVisible({ timeout: 15_000 });
  await addInside(bea);
  const inner = (await bea.locator('.lk-lens').getAttribute('data-canvas'))!;
  const listed = await json<{ canvases: { id: string; projectId: string }[] }>(bea, '/api/canvases', 'GET');
  expect(listed.body.canvases.find((c) => c.id === inner)?.projectId).toBe(projectId);
});
