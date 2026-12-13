// The highlighter: on a flowchart shape from its popover, stored in the diagram's text and read by agents; on words of a
// note from a selection, as `==words==` or `==pink:words==`.

import { expect, test, type Page } from './test.ts';
import { addNote, newCanvas, stateOf } from './people.ts';

test.use({ storageState: stateOf('ann') });

async function tokenOf(page: Page) {
  return page.evaluate(async () => {
    const res = await fetch('/api/tokens', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'E2E highlighter' }) });
    return ((await res.json()) as { token: string }).token;
  });
}

/** Drags across some words of a shown note. */
async function selectWords(page: Page, words: string) {
  await page.locator('.react-flow__node .lk-page .cm-content', { hasText: words }).first().waitFor();
  const box = await page.evaluate((words) => {
    for (const md of document.querySelectorAll('.react-flow__node .lk-page .cm-content')) {
      const walker = document.createTreeWalker(md, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
        const at = n.data.indexOf(words);
        if (at < 0) continue;
        const r = document.createRange();
        r.setStart(n, at);
        r.setEnd(n, at + words.length);
        const b = r.getBoundingClientRect();
        return { left: b.left, right: b.right, y: b.top + b.height / 2 };
      }
    }
    throw new Error(`"${words}" not shown`);
  }, words);
  await page.mouse.move(box.left + 1, box.y);
  await page.mouse.down();
  await page.mouse.move((box.left + box.right) / 2, box.y, { steps: 4 });
  await page.mouse.move(box.right - 1, box.y, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe(words);
  return box;
}

/** Selects words and right-clicks them: the menu that opens. */
async function menuOn(page: Page, words: string) {
  const box = await selectWords(page, words);
  await page.mouse.click((box.left + box.right) / 2, box.y, { button: 'right' });
  const menu = page.getByRole('menu', { name: 'Selected words' });
  await expect(menu).toBeVisible();
  return menu;
}

test('a shape: Highlight in its popover, in the text, for everyone, and not a tracked item', async ({ page, request }) => {
  await page.goto('/');
  const auth = { authorization: `Bearer ${await tokenOf(page)}` };
  await newCanvas(page, 'E2E Highlighter shapes');
  const canvasId = /\/c\/([^/?#]+)/.exec(page.url())![1]!;
  const made = await request.post(`/api/v1/canvases/${canvasId}/notes`, { headers: auth, data: { text: '# Flow\n```mermaid\nflowchart LR\n    A[Search] --> B[Notify]\n```\n' } });
  expect(made.status()).toBe(201);
  const noteId = ((await made.json()) as { id: string }).id;
  const textOf = async () => ((await (await request.get(`/api/v1/canvases/${canvasId}`, { headers: auth })).json()) as { notes: { id: string; text: string }[] }).notes.find((n) => n.id === noteId)!.text;

  const shape = page.locator('.mermaid g.node').filter({ hasText: 'Notify' });
  await expect(shape).toBeVisible();
  await shape.click();
  const row = page.locator('.dg-pop').getByRole('group', { name: 'Highlight' });
  await row.getByRole('button', { name: 'Yellow' }).click();
  await expect(page.locator('.mermaid rect.lk-mark.is-yellow')).toHaveCount(1);
  await expect(row.getByRole('button', { name: 'Yellow' })).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(textOf).toContain('%% lanka B: mark yellow');

  // Over the words, as a real marker is, and clicks go through it
  const band = page.locator('.mermaid rect.lk-mark.is-yellow');
  await expect(band).toHaveCSS('pointer-events', 'none');
  await expect(band).toHaveAccessibleName('Highlighted yellow');

  // In dark, the band is see-through, so the shape's light label stays readable
  await page.evaluate(() => localStorage.setItem('lanka.theme', 'dark'));
  await page.reload();
  await shape.click();
  await expect(band).toHaveCSS('fill', 'rgba(255, 214, 10, 0.3)');
  await expect(band).toHaveCSS('mix-blend-mode', 'normal');
  await page.evaluate(() => localStorage.removeItem('lanka.theme'));
  await page.reload();
  await shape.click();
  await expect(band).toHaveCSS('fill', 'rgba(255, 226, 70, 0.75)');
  await expect(band).toHaveCSS('mix-blend-mode', 'multiply');

  // Another colour replaces it, and it's still a plain shape: no state, not in the items
  await row.getByRole('button', { name: 'Pink' }).click();
  await expect(page.locator('.mermaid rect.lk-mark.is-pink')).toHaveCount(1);
  await expect(page.locator('.mermaid rect.lk-mark')).toHaveCount(1);
  await expect(page.locator('.mermaid .lk-track-state')).toHaveCount(0);
  const items = (await (await request.get(`/api/v1/items?canvas=${canvasId}`, { headers: auth })).json()) as { items?: unknown[] };
  expect(items.items ?? []).toEqual([]);

  // The chosen colour again takes it off, and the line goes
  await row.getByRole('button', { name: 'Pink' }).click();
  await expect(page.locator('.mermaid rect.lk-mark')).toHaveCount(0);
  await expect.poll(textOf).not.toContain('%% lanka');
  await page.keyboard.press('Escape');

  // An agent can mark a shape, and it shows at once; a bad colour is refused; a note has no such thing
  const set = await request.patch(`/api/v1/canvases/${canvasId}/notes/${noteId}/shapes/A`, { headers: auth, data: { mark: 'blue' } });
  expect(set.status()).toBe(200);
  await expect(page.locator('.mermaid rect.lk-mark.is-blue')).toHaveCount(1);
  expect((await request.patch(`/api/v1/canvases/${canvasId}/notes/${noteId}/shapes/A`, { headers: auth, data: { mark: 'purple' } })).status()).toBe(400);
  await expect(page.locator('.mermaid rect.lk-mark.is-blue')).toHaveCount(1);
});

/** Clicks an arrow on its line, wherever that runs. */
async function clickArrow(page: Page, dataId: string) {
  const at = await page.evaluate((dataId) => {
    const path = document.querySelector<SVGGeometryElement>(`.mermaid path.lk-edge-hit[data-id="${dataId}"]`);
    if (!path) throw new Error(`no arrow ${dataId}`);
    const p = path.getPointAtLength(path.getTotalLength() / 3).matrixTransform(path.getScreenCTM()!);
    return { x: p.x, y: p.y };
  }, dataId);
  await page.mouse.click(at.x, at.y);
}

/** Each band: its colour, the arrow its next sibling is, and whether it runs along that arrow's own path. */
const bands = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('.mermaid path.lk-arrow-mark')].map((b) => {
      const line = b.nextElementSibling!;
      return { colour: /is-(\w+)/.exec(b.getAttribute('class')!)![1], arrow: line.getAttribute('data-id'), along: !!b.getAttribute('d') && b.getAttribute('d') === line.getAttribute('d') };
    }),
  );

test('an arrow: Highlight in its popover, along its path in both layouts, staying on its arrow', async ({ page, request }) => {
  await page.goto('/');
  const auth = { authorization: `Bearer ${await tokenOf(page)}` };
  await newCanvas(page, 'E2E Highlighter arrows');
  const canvasId = /\/c\/([^/?#]+)/.exec(page.url())![1]!;
  const made = await request.post(`/api/v1/canvases/${canvasId}/notes`, { headers: auth, data: { text: '# Flow\n```mermaid\nflowchart LR\n    A[Search] -->|yes| B[Notify]\n    A -->|no| B\n    B --> C[Done]\n```\n' } });
  expect(made.status()).toBe(201);
  const noteId = ((await made.json()) as { id: string }).id;
  const noteOf = async () => ((await (await request.get(`/api/v1/canvases/${canvasId}`, { headers: auth })).json()) as { notes: { id: string; text: string; arrowMarks?: unknown[] }[] }).notes.find((n) => n.id === noteId)!;
  const textOf = async () => (await noteOf()).text;
  await expect(page.locator('.mermaid path.lk-edge-hit')).toHaveCount(3);

  // The second of two arrows between the same shapes: a click finds it, and the mark stays on it
  await clickArrow(page, 'L_A_B_2');
  const row = page.locator('.dg-pop').getByRole('group', { name: 'Highlight' });
  await row.getByRole('button', { name: 'Pink' }).click();
  await expect.poll(() => bands(page)).toEqual([{ colour: 'pink', arrow: 'L_A_B_2', along: true }]);
  await expect(row.getByRole('button', { name: 'Pink' })).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(textOf).toContain('%% lanka arrow A -> B |no|: mark pink');

  // Clicks go through it, it has a name, and it sits under the line
  const band = page.locator('.mermaid path.lk-arrow-mark');
  await expect(band).toHaveCSS('pointer-events', 'none');
  await expect(band).toHaveAccessibleName('Highlighted pink');
  await expect(band).toHaveCSS('stroke', 'rgba(255, 165, 210, 0.75)');
  await expect(band).toHaveCSS('mix-blend-mode', 'multiply');
  await expect(band).toHaveCSS('animation-name', 'none');

  // It arrives with the picture: no new SVG goes in without its band
  await page.evaluate(() => {
    const w = window as unknown as { svgsIn: number[] };
    w.svgsIn = [];
    new MutationObserver((list) => {
      for (const m of list) for (const n of m.addedNodes) if (n instanceof SVGSVGElement && !n.classList.contains('mermaid-leaving')) w.svgsIn.push(document.querySelectorAll('.mermaid > svg path.lk-arrow-mark').length);
    }).observe(document.querySelector('.mermaid')!, { childList: true });
  });
  await row.getByRole('button', { name: 'Green' }).click();
  await expect.poll(() => bands(page)).toEqual([{ colour: 'green', arrow: 'L_A_B_2', along: true }]);
  await expect.poll(() => page.evaluate(() => (window as unknown as { svgsIn: number[] }).svgsIn.length)).toBeGreaterThan(0);
  expect(await page.evaluate(() => (window as unknown as { svgsIn: number[] }).svgsIn)).not.toContain(0);

  // Marks on two arrows between the same shapes stay apart through the rest of the popover
  await page.keyboard.press('Escape');
  await clickArrow(page, 'L_A_B_0');
  await row.getByRole('button', { name: 'Yellow' }).click();
  await expect.poll(() => bands(page)).toEqual([
    { colour: 'yellow', arrow: 'L_A_B_0', along: true },
    { colour: 'green', arrow: 'L_A_B_2', along: true },
  ]);
  await page.keyboard.press('Escape');

  // A shape's new name changes nothing
  await page.locator('.mermaid g.node').filter({ hasText: 'Done' }).click();
  await page.locator('.dg-pop textarea').fill('Finished');
  await page.locator('.dg-pop textarea').press('Enter');
  await expect(page.locator('.mermaid g.node').filter({ hasText: 'Finished' })).toBeVisible();
  await expect.poll(textOf).toContain('C[Finished]');
  expect(await textOf()).toContain('%% lanka arrow A -> B |no|: mark green');

  // In Curves too, and readable in dark and Black: see-through, with no blending
  await page.evaluate(() => {
    localStorage.setItem('lanka.diagramLayout', 'dagre');
    localStorage.setItem('lanka.theme', 'dark');
  });
  await page.reload();
  await expect.poll(() => bands(page)).toEqual([
    { colour: 'yellow', arrow: 'L_A_B_0', along: true },
    { colour: 'green', arrow: 'L_A_B_2', along: true },
  ]);
  await expect(band.first()).toHaveCSS('stroke', 'rgba(255, 214, 10, 0.3)');
  await expect(band.first()).toHaveCSS('mix-blend-mode', 'normal');
  await page.evaluate(() => {
    localStorage.removeItem('lanka.diagramLayout');
    localStorage.setItem('lanka.theme', 'black');
  });
  await page.reload();
  await expect.poll(() => bands(page)).toHaveLength(2);
  await expect(band.first()).toHaveCSS('stroke', 'rgba(255, 214, 10, 0.3)');
  await page.evaluate(() => localStorage.removeItem('lanka.theme'));
  await page.reload();
  await expect.poll(() => bands(page)).toHaveLength(2);

  // Deleting the other arrow leaves this one marked, on its new number
  await clickArrow(page, 'L_A_B_0');
  await page.locator('.dg-pop').getByRole('button', { name: 'Delete arrow' }).click();
  await expect.poll(() => bands(page)).toEqual([{ colour: 'green', arrow: 'L_A_B_0', along: true }]);
  await expect.poll(textOf).not.toContain('|yes|');
  expect(await textOf()).toContain('%% lanka arrow A -> B |no|: mark green');

  // The same colour again takes it off, and the line goes
  await clickArrow(page, 'L_A_B_0');
  await row.getByRole('button', { name: 'Green' }).click();
  await expect(band).toHaveCount(0);
  await expect.poll(textOf).not.toContain('%% lanka');
  await page.keyboard.press('Escape');

  // An agent marks one and it shows at once; it's no item and no state
  const set = await request.patch(`/api/v1/canvases/${canvasId}/notes/${noteId}/arrows`, { headers: auth, data: { arrow: 'B->C', mark: 'blue' } });
  expect(set.status()).toBe(200);
  await expect.poll(() => bands(page)).toEqual([{ colour: 'blue', arrow: 'L_B_C_0', along: true }]);
  expect((await noteOf()).arrowMarks).toEqual([{ key: '1:B->C', from: 'B', to: 'C', mark: 'blue' }]);
  await expect(page.locator('.mermaid .lk-track-state')).toHaveCount(0);
  const items = (await (await request.get(`/api/v1/items?canvas=${canvasId}`, { headers: auth })).json()) as { items?: unknown[] };
  expect(items.items ?? []).toEqual([]);

  // Deleting the arrow takes the mark away
  await clickArrow(page, 'L_B_C_0');
  await page.locator('.dg-pop').getByRole('button', { name: 'Delete arrow' }).click();
  await expect(band).toHaveCount(0);
  await expect.poll(textOf).not.toContain('%% lanka');
});

test('a marked first line names the note without the marks, for screen readers too', async ({ page, request }) => {
  await page.goto('/');
  const auth = { authorization: `Bearer ${await tokenOf(page)}` };
  await newCanvas(page, 'E2E Highlighter title');
  const canvasId = /\/c\/([^/?#]+)/.exec(page.url())![1]!;
  expect((await request.post(`/api/v1/canvases/${canvasId}/notes`, { headers: auth, data: { text: '==Release plan==\nWhat ships when.' } })).status()).toBe(201);
  const note = page.getByRole('group', { name: 'Note: Release plan' });
  await expect(note).toBeVisible();
  await expect(note.locator('.lk-node-title')).toHaveText('Release plan');
  await expect(note.locator('mark.cm-lk-marked')).toHaveText('Release plan');
});

test('words: Highlight from the right-click menu, in the text, and off again', async ({ page }) => {
  await page.goto('/');
  await newCanvas(page, 'E2E Highlighter words');
  await addNote(page, 'The API returns JSON over HTTP to every client');
  const note = page.getByRole('group', { name: /^Note: The API returns/ });
  await note.locator('.lk-node-title').click();

  const yellow = (menu: Awaited<ReturnType<typeof menuOn>>) => menu.getByRole('group', { name: 'Highlight' }).getByRole('menuitemradio', { name: 'Yellow' });
  await yellow(await menuOn(page, 'JSON over HTTP')).click();
  const mark = note.locator('mark.cm-lk-marked');
  await expect(mark).toHaveText('JSON over HTTP');
  await expect(mark).toHaveCSS('background-color', /rgb/);
  await expect(note).toContainText('The API returns JSON over HTTP to every client');
  await expect(note).not.toContainText('==');

  // Undo takes it back; again, and it stays after a reload
  await page.keyboard.press('ControlOrMeta+z');
  await expect(mark).toHaveCount(0);
  await yellow(await menuOn(page, 'JSON over HTTP')).click();
  await expect(mark).toHaveText('JSON over HTTP');

  await page.waitForTimeout(1300);
  await page.reload();
  await expect(mark).toHaveText('JSON over HTTP');
  await note.locator('.lk-node-title').click();

  // A quote across the highlight still finds its words: reading never sees the marks
  await yellow(await menuOn(page, 'JSON over HTTP')).click();
  await expect(mark).toHaveCount(0);
  await expect(note).toContainText('The API returns JSON over HTTP to every client');
});
