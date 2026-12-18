// Diagrams update without a blank frame: a watcher fails if a diagram ever shows "Rendering diagram…", the error box or
// nothing between renders, while someone else edits it (a half-typed line too), its owner edits and leaves the editor,
// and the theme switches. Lanka's own flowcharts glide to their new layout (flow-layout.spec.ts); under reduced motion
// the old picture fades out over the new one.

import { expect, test, type Page } from './test.ts';
import { newCanvas, rewriteNote, stateOf } from './people.ts';

test.use({ storageState: stateOf('ann') });

const fence = (code: string) => '```mermaid\n' + code + '\n```';
/** What the watcher uses in the page (the browser tests have no DOM types). */
type Watch = {
  MutationObserver: new (cb: (records: { addedNodes: Iterable<{ classList?: { contains(c: string): boolean } }> }[]) => void) => { observe(target: unknown, options: object): void };
  blanks: string[];
  fades: number;
};
const FLOW = 'flowchart LR\n  Cart([Cart]) --> Pay{Payment ok?}\n  Pay -- yes --> Done([Order placed])\n  %% lanka Pay: in-progress';

/** A canvas with one diagram note, made over the API, and an agent token to edit it as "someone else". */
async function setUp(page: Page, title: string) {
  await page.goto('/');
  const token = await page.evaluate(async () => {
    const res = await fetch('/api/tokens', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'E2E diagrams' }) });
    return ((await res.json()) as { token: string }).token;
  });
  await newCanvas(page, title);
  const canvasId = /\/c\/([^/?#]+)/.exec(page.url())![1]!;
  const auth = { authorization: `Bearer ${token}` };
  const made = await page.request.post(`/api/v1/canvases/${canvasId}/notes`, { headers: auth, data: { title: 'Flow', text: fence(FLOW), x: 0, y: 0, w: 520 } });
  const { id } = (await made.json()) as { id: string };
  const edit = (code: string) => rewriteNote(page.request, auth, canvasId, id, fence(code));
  const note = page.locator(`.react-flow__node[data-id="${id}"]`);
  await expect(note.locator('.mermaid > svg')).toBeVisible();
  // Every change inside the note is checked: a diagram on screen must always have a picture
  await note.evaluate((node) => {
    const web = globalThis as unknown as Watch;
    web.blanks = [];
    web.fades = 0;
    new web.MutationObserver((records) => {
      for (const r of records) for (const n of r.addedNodes) if (n.classList?.contains('mermaid-leaving')) web.fades++;
      const current = node.querySelector('.lk-page');
      if (!current || current.querySelector('.lk-editor, .lk-muted')) return;
      const blank = current.querySelector('.mermaid-loading') ? 'Rendering diagram…' : current.querySelector('.mermaid-error') ? 'error box' : current.querySelector('.mermaid > svg') ? '' : 'empty';
      if (blank) web.blanks.push(blank);
    }).observe(node, { childList: true, subtree: true });
  });
  const watched = () =>
    page.evaluate(() => {
      const web = globalThis as unknown as Watch;
      return { blanks: web.blanks, fades: web.fades };
    });
  return { note, edit, watched };
}

test('a diagram never goes blank while it updates', async ({ page }) => {
  const { note, edit, watched } = await setUp(page, 'E2E Diagram swap');
  // The picture fading out carries no connect handles: outside the diagram's box they'd flash as dots
  await page.evaluate(() => {
    const web = globalThis as unknown as { helpers: number };
    web.helpers = 0;
    new MutationObserver((list) => {
      for (const m of list) for (const n of m.addedNodes) if (n instanceof SVGSVGElement && n.classList.contains('mermaid-leaving')) web.helpers += n.querySelectorAll('.lk-node-handle, .lk-edge-hit').length;
    }).observe(document.body, { childList: true, subtree: true });
  });
  const svgId = () => note.locator('.mermaid > svg:not(.mermaid-leaving)').getAttribute('id');

  // Someone else types: a half-typed line, then the finished one
  await edit(`${FLOW}\n  Done -->`);
  await page.waitForTimeout(300);
  await edit(`${FLOW}\n  Done --> Mail[Send receipt]`);
  await expect(note.locator('.mermaid')).toContainText('Send receipt');
  await expect(note.locator('.mermaid-stale-msg')).toHaveCount(0);

  // A text that stays broken: the last picture stays, faded, and says why
  await edit(`${FLOW}\n  Done --> Mail[Send receipt]\n  Mail -->`);
  await expect(note.locator('.mermaid-stale-msg')).toContainText('Diagram error');
  await expect(note.locator('.mermaid')).toContainText('Send receipt');
  await edit(`${FLOW}\n  Done --> Mail[Send receipt]\n  Mail --> Bye([Thanks])`);
  await expect(note.locator('.mermaid')).toContainText('Thanks');
  await expect(note.locator('.mermaid-stale-msg')).toHaveCount(0);

  // Its owner edits the diagram and leaves the editor: the picture is back at once, then the new one
  await note.locator('.lk-node-title').click();
  await page.keyboard.press('Enter');
  const editor = page.locator('.cm-content[contenteditable="true"]');
  await expect(editor).toBeFocused();
  // A comment line just before the closing fence
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.press('Home');
  await page.keyboard.type('  %% checked\n');
  await page.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);
  await expect(note.locator('.mermaid > svg:not(.mermaid-leaving)')).toBeVisible();

  // The theme switches: each diagram dissolves into its new colours
  const before = await svgId();
  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Personalize…' }).click();
  await page.getByRole('radio', { name: 'Dark' }).click();
  await expect.poll(svgId).not.toBe(before);

  const { blanks, fades } = await watched();
  expect(await page.evaluate(() => (globalThis as unknown as { helpers: number }).helpers)).toBe(0);
  expect(blanks).toEqual([]);
  // The shapes glide instead of the picture dissolving
  expect(fades).toBe(0);
});

test.describe('with reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });

  test('a picture fading out keeps its look: its arrows stay lines, never filled shapes', async ({ page }) => {
    const { note, edit } = await setUp(page, 'E2E Diagram fade look');
    await note.evaluate((node) => {
      const web = globalThis as unknown as { MutationObserver: new (cb: (r: { addedNodes: Iterable<Element> }[]) => void) => { observe(t: unknown, o: object): void }; getComputedStyle(e: Element): { fill: string }; seen: string[] };
      web.seen = [];
      new web.MutationObserver((records) => {
        for (const r of records) for (const n of r.addedNodes) if (n.classList?.contains('mermaid-leaving')) for (const line of n.querySelectorAll('path[data-edge="true"]:not(.lk-edge-hit)')) web.seen.push(web.getComputedStyle(line).fill);
      }).observe(node, { childList: true, subtree: true });
    });
    expect((await edit(FLOW + '\n  Done --> Thanks[Thanks]')).status()).toBe(200);
    await expect.poll(() => page.evaluate(() => (globalThis as unknown as { seen: string[] }).seen.length)).toBeGreaterThan(0);
    expect(new Set(await page.evaluate(() => (globalThis as unknown as { seen: string[] }).seen))).toEqual(new Set(['none']));
  });


  test('a diagram still fades from the old picture to the new', async ({ page }) => {
    const { note, edit, watched } = await setUp(page, 'E2E Diagram swap, still');
    await edit(`${FLOW}\n  Done --> Mail[Send receipt]`);
    await expect(note.locator('.mermaid')).toContainText('Send receipt');
    const { blanks, fades } = await watched();
    expect(blanks).toEqual([]);
    expect(fades).toBeGreaterThan(0);
  });
});
