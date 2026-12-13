// A note's header (TextNode.tsx: title, hover tools, facts; useToolSlots and NoteTools). At many widths and
// with many facts: when the tools appear, the facts stay where they were and on the title's row, the tools stay between the
// title and the facts, and every tool is still reachable, as a button or in ⋯.

import { expect, test, type Page } from './test.ts';
import { stateOf } from './people.ts';
import { apiCanvas, apiNote, apiTrack, tokenOf } from './web-kit.ts';

test.use({ storageState: stateOf('ann'), viewport: { width: 1600, height: 1000 } });

type Header = { head: { left: number; right: number; top: number; bottom: number }; title: { left: number; right: number; top: number }; meta: { left: number; right: number; top: number; bottom: number } | null; tools: { left: number; right: number; top: number }[]; more: number; titleWidth: number; rows: number };

const measure = (page: Page, noteId: string) =>
  page.evaluate((id): Header => {
    const node = document.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"]`)!;
    const head = node.querySelector('.lk-node-head')!;
    const r = (el: Element) => {
      const b = el.getBoundingClientRect();
      return { left: b.left, right: b.right, top: b.top, bottom: b.bottom };
    };
    const title = node.querySelector('.lk-node-title')!;
    const meta = node.querySelector('.lk-node-meta');
    const toolEls = [...node.querySelectorAll('.lk-node-tools > button, .lk-node-tools > a, .lk-node-tools > .popover-wrap > button, .lk-node-tools > * > button')].filter((el) => (el as HTMLElement).offsetWidth > 0);
    const kids = [...head.children].filter((el) => (el as HTMLElement).offsetWidth > 0);
    const rows = new Set(kids.map((el) => Math.round(el.getBoundingClientRect().top / 8))).size;
    return {
      head: r(head),
      title: r(title),
      meta: meta && (meta as HTMLElement).offsetWidth ? r(meta) : null,
      tools: toolEls.map((el) => r(el)),
      more: node.querySelectorAll('.lk-node-tools button[title="More tools"], .lk-node-tools button[aria-label="More tools"]').length,
      titleWidth: title.getBoundingClientRect().width,
      rows,
    };
  }, noteId);

const WIDTHS = Array.from({ length: 30 }, (_, i) => 200 + i * 12);

type Setup = { canvasId: string; id: string; auth: Record<string, string>; request: Parameters<typeof apiCanvas>[0] };

async function noteWithFacts(page: Page, request: Parameters<typeof apiCanvas>[0], title: string, facts: 'none' | 'some' | 'many'): Promise<Setup> {
  await page.goto('/');
  const auth = await tokenOf(page, 'E2E header');
  const canvasId = await apiCanvas(request, auth, title, 'project');
  const text = facts === 'many' ? '# A header with a fairly long title\n\nPage one\n<!-- page -->\nPage two\n<!-- page -->\nPage three' : '# A header with a fairly long title\n\nWords.';
  const id = await apiNote(request, auth, canvasId, text, { x: 0, y: 0, w: 400 });
  if (facts !== 'none') await apiTrack(request, auth, canvasId, id, { state: 'in-progress', owner: 'Ann Admin', due: '2000-01-01', ...(facts === 'many' ? { priority: 'high' } : {}) });
  if (facts === 'many') {
    await request.post(`/api/v1/canvases/${canvasId}/comments`, { headers: auth, data: { noteId: id, text: 'One' } });
    await request.post(`/api/v1/canvases/${canvasId}/comments`, { headers: auth, data: { noteId: id, text: 'Two' } });
  }
  await page.goto(`/c/${canvasId}`);
  await expect(page.locator(`.react-flow__node[data-id="${id}"]`)).toBeVisible();
  return { canvasId, id, auth, request };
}

async function widthTo(page: Page, s: Setup, w: number) {
  const res = await s.request.patch(`/api/v1/canvases/${s.canvasId}/notes/${s.id}`, { headers: s.auth, data: { w } });
  expect(res.status()).toBe(200);
  await expect.poll(() => page.locator(`.react-flow__node[data-id="${s.id}"]`).evaluate((el) => Math.round((el as HTMLElement).offsetWidth))).toBe(w);
}

async function check(page: Page, s: Setup, label: string) {
  const problems: string[] = [];
  const node = page.locator(`.react-flow__node[data-id="${s.id}"]`);
  for (const w of WIDTHS) {
    await page.mouse.move(1500, 980);
    await widthTo(page, s, w);
    await page.waitForTimeout(30);
    const calm = await measure(page, s.id);
    const nb = (await node.boundingBox())!;
    await page.mouse.move(nb.x + nb.width / 2, nb.y + nb.height - 12);
    await expect(node.locator('.lk-node-tools')).toBeVisible();
    await page.waitForTimeout(60);
    const hover = await measure(page, s.id);
    const at = `${label}, ${w} px`;
    if (calm.meta && hover.meta) {
      if (Math.abs(calm.meta.left - hover.meta.left) > 0.5 || Math.abs(calm.meta.top - hover.meta.top) > 0.5) problems.push(`${at}: the facts moved when the tools appeared (${Math.round(calm.meta.left - calm.head.left)},${Math.round(calm.meta.top - calm.head.top)} → ${Math.round(hover.meta.left - hover.head.left)},${Math.round(hover.meta.top - hover.head.top)} in the header)`);
      // A note too narrow for its facts keeps them on a row of their own, tools or no tools
      if (hover.meta.top > hover.title.top + 4 && calm.meta.top <= calm.title.top + 4) problems.push(`${at}: the facts went to a second row with the tools showing`);
      if (hover.meta.right > hover.head.right + 0.5) problems.push(`${at}: the facts run past the header's edge`);
    }
    for (const t of hover.tools) {
      if (t.top > hover.title.top + 8) problems.push(`${at}: a tool wrapped to a second row`);
      if (hover.meta && hover.meta.top <= t.top + 4 && t.right > hover.meta.left + 0.5) problems.push(`${at}: a tool overlaps the facts`);
      if (t.left < hover.title.right - 0.5) problems.push(`${at}: a tool overlaps the title`);
      if (t.right > hover.head.right + 0.5) problems.push(`${at}: a tool runs past the header's edge`);
    }
    if (hover.tools.length === 0) problems.push(`${at}: no tool and no ⋯ shown`);
    if (hover.titleWidth < 40) problems.push(`${at}: the title is squeezed to ${Math.round(hover.titleWidth)} px`);
  }
  return [...new Set(problems)];
}

test('no facts: at every width the tools fit beside the title', async ({ page, request }) => {
  test.setTimeout(120_000);
  const s = await noteWithFacts(page, request, 'E2E header plain', 'none');
  expect(await check(page, s, 'no facts')).toEqual([]);
});

test('state, owner and due date: the facts stay put and on the title’s row at every width', async ({ page, request }) => {
  test.setTimeout(120_000);
  const s = await noteWithFacts(page, request, 'E2E header facts', 'some');
  expect(await check(page, s, 'state, owner, late')).toEqual([]);
});

test('many facts (state, owner, late, priority, pages, comments): the facts stay put and on the title’s row', async ({ page, request }) => {
  test.setTimeout(150_000);
  const s = await noteWithFacts(page, request, 'E2E header many', 'many');
  expect(await check(page, s, 'many facts')).toEqual([]);
});

test('every tool is reachable at the narrowest note: the buttons shown plus ⋯ hold all of them', async ({ page, request }) => {
  const s = await noteWithFacts(page, request, 'E2E header reach', 'many');
  const note = page.locator(`.react-flow__node[data-id="${s.id}"]`);
  const toolsOf = async (node: typeof note) => {
    const b = (await node.boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + b.height - 12);
    await expect(node.locator('.lk-node-tools')).toBeVisible();
    const shown = await node.locator('.lk-node-tools button:visible').evaluateAll((els) => els.map((el) => el.getAttribute('title') ?? el.getAttribute('aria-label') ?? ''));
    const more = node.getByTitle('More tools');
    let inMenu: string[] = [];
    if (await more.count()) {
      await more.click();
      inMenu = await page.getByRole('menuitem').evaluateAll((els) => els.map((el) => (el.textContent ?? '').trim()));
      await page.keyboard.press('Escape');
    }
    return { shown, inMenu };
  };
  await widthTo(page, s, 700);
  const all = await toolsOf(note);
  await page.mouse.move(1500, 980);
  await widthTo(page, s, 200);
  const few = await toolsOf(note);
  const count = (t: { shown: string[]; inMenu: string[] }) => t.shown.filter((s) => s !== 'More tools').length + t.inMenu.length;
  expect(count(few), `narrow: ${JSON.stringify(few)}; wide: ${JSON.stringify(all)}`).toBe(count(all));
});

for (const facts of ['none', 'some', 'many'] as const) {
  test(`dragged as narrow as it goes by hand (${facts === 'none' ? 'no facts' : facts === 'some' ? 'state, owner, late' : 'many facts'}): the header still holds together`, async ({ page, request }) => {
    const s = await noteWithFacts(page, request, `E2E header drag ${facts}`, facts);
    const node = page.locator(`.react-flow__node[data-id="${s.id}"]`);
    await widthTo(page, s, 520);
    // Hover first (the tools measure what they need), then drag the right edge far to the left
    const b = (await node.boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + 20);
    await page.mouse.move(b.x + b.width - 1, b.y + b.height / 2, { steps: 4 });
    await page.mouse.down();
    await page.mouse.move(b.x + 40, b.y + b.height / 2, { steps: 12 });
    await page.mouse.up();
    const width = await node.evaluate((el) => (el as HTMLElement).offsetWidth);
    test.info().annotations.push({ type: 'narrowest by hand', description: `${width} px` });
    await expect.poll(() => s.request.get(`/api/v1/canvases/${s.canvasId}`, { headers: s.auth }).then(async (r) => ((await r.json()) as { notes: { id: string; w: number }[] }).notes.find((n) => n.id === s.id)?.w)).toBe(width);
    const problems: string[] = [];
    await page.mouse.move(1500, 980);
    await page.waitForTimeout(60);
    const calm = await measure(page, s.id);
    const nb = (await node.boundingBox())!;
    await page.mouse.move(nb.x + nb.width / 2, nb.y + nb.height - 12);
    await page.waitForTimeout(60);
    const hover = await measure(page, s.id);
    if (calm.meta && hover.meta && (Math.abs(calm.meta.left - hover.meta.left) > 0.5 || Math.abs(calm.meta.top - hover.meta.top) > 0.5)) problems.push(`${width} px: the facts moved when the tools appeared`);
    if (hover.meta && hover.meta.top > hover.title.top + 4) problems.push(`${width} px: the facts on a second row`);
    for (const t of hover.tools) if (t.top > hover.title.top + 8) problems.push(`${width} px: a tool on a second row`);
    expect([...new Set(problems)], `narrowest by hand: ${width} px`).toEqual([]);
  });
}
