// One surface: every page is the live editor (editor/live.ts), formatted, read-only until a click edits it in place; the
// Markdown's marks come back only under the caret. Typing, undo, task boxes, pages, blocks, quotes and another person's view.

import { expect, test, type Page } from './test.ts';
import { pageAs, sharedCanvas, stateOf } from './people.ts';

test.use({ storageState: stateOf('ann') });

const editor = (page: Page) => page.locator('.cm-editor.lk-live .cm-content[contenteditable="true"]');
const lineWith = (page: Page, words: string) => editor(page).locator('.cm-line', { hasText: words });

/** A canvas with one note of `text`, and a way to read its Markdown. */
async function noteOf(page: Page, title: string, text: string) {
  await page.goto('/');
  const { token, canvasId } = await page.evaluate(async (title) => {
    const send = async <T,>(method: string, url: string, body?: unknown) =>
      (await (await fetch(url, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })).json()) as T;
    const { token } = await send<{ token: string }>('POST', '/api/tokens', { name: 'E2E live' });
    const { projects } = await send<{ projects: { id: string; name: string }[] }>('GET', '/api/projects');
    const { id } = await send<{ id: string }>('POST', '/api/canvases', { title, projectId: projects.find((p) => p.name === 'Personal')!.id });
    return { token, canvasId: id };
  }, title);
  await page.goto(`/c/${canvasId}`);
  await expect(page.locator('.react-flow')).toBeVisible();
  const auth = { authorization: `Bearer ${token}` };
  const res = await page.request.post(`/api/v1/canvases/${canvasId}/notes`, { headers: auth, data: { text, x: 0, y: 0, w: 460 } });
  const noteId = ((await res.json()) as { id: string }).id;
  const textOf = async () => ((await (await page.request.get(`/api/v1/canvases/${canvasId}`, { headers: auth })).json()) as { notes: { id: string; text: string }[] }).notes.find((n) => n.id === noteId)!.text;
  return { textOf, note: page.locator(`.react-flow__node[data-id="${noteId}"]`) };
}

test('a note edits as it is shown: marks only under the caret, typing, undo and task boxes', async ({ page }) => {
  const { textOf, note } = await noteOf(page, 'E2E Live', '# Plan\n\nShip the **live editor** soon.\n\n- [ ] Write the note\n- Read the code\n\nThe end.');
  await note.locator('.lk-node-title').click();
  await page.keyboard.press('Enter');
  await expect(editor(page)).toBeFocused();

  // The caret is on the last line: everything above shows formatted
  await expect(lineWith(page, 'Plan')).toHaveText('Plan');
  await expect(lineWith(page, 'Ship the')).toHaveText('Ship the live editor soon.');
  await expect(lineWith(page, 'Plan')).toHaveClass(/cm-lk-h1/);
  await expect(editor(page).locator('.cm-lk-strong')).toHaveText('live editor');
  await expect(editor(page).locator('.cm-lk-bullet')).toHaveCount(1);

  // In the bold words their marks show, and only theirs
  await editor(page).locator('.cm-lk-strong').click();
  await expect(lineWith(page, 'Ship the')).toHaveText('Ship the **live editor** soon.');
  await expect(lineWith(page, 'Plan')).toHaveText('Plan');
  await page.keyboard.press('End');
  await expect(lineWith(page, 'Ship the')).toHaveText('Ship the live editor soon.');

  // Typing goes into the Markdown, and undo takes it back
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('End');
  await expect(lineWith(page, 'Plan')).toHaveText('# Plan');
  await page.keyboard.type(' for May');
  await expect.poll(textOf).toContain('# Plan for May\n');
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(textOf).toContain('# Plan\n');

  // A task's box ticks by a click
  await editor(page).locator('.cm-lk-taskmark').click();
  await expect.poll(textOf).toContain('- [x] Write the note');
  await expect(editor(page).locator('.cm-lk-taskmark')).toHaveClass(/is-done/);
});

test('every page edits in the live editor, the others stay formatted', async ({ page }) => {
  const { note } = await noteOf(page, 'E2E Live pages', '# Spec\n\nFirst page **words**.\n<!-- page -->\nSecond page **words**.');
  await expect(note.locator('.lk-page-break')).toHaveText(['Page 2']);
  await note.getByText('Second page').dblclick();
  await expect(editor(page)).toBeFocused();
  await expect(editor(page)).toContainText('Second page');
  await expect(editor(page)).not.toContainText('First page');
  await expect(note.locator('.lk-page').first().locator('.cm-lk-strong')).toHaveText('words');
  await expect(note.locator('.lk-page-break')).toHaveText(['Page 2']);
});

test("another person sees the live editor's typing, through the host", async ({ browser }) => {
  const ann = await pageAs(browser, 'ann');
  const bea = await pageAs(browser, 'bea');
  const id = await sharedCanvas(ann, bea, 'E2E Live together');
  await ann.goto(`/c/${id}`);
  await expect(ann.locator('.react-flow')).toBeVisible();
  await ann.getByRole('button', { name: 'Text', exact: true }).click();
  await expect(editor(ann)).toBeFocused();
  await ann.keyboard.type('# Budget\n\nCosts are **high**');
  await expect(lineWith(ann, 'Budget')).toHaveText('Budget');
  await expect(lineWith(ann, 'Costs are')).toContainText('high');

  // Bea joins after the first edit. Check delivery before checking how her editor formats it.
  await bea.goto(`/c/${id}`);
  await expect(bea.locator('.react-flow')).toBeVisible();
  const note = bea.getByRole('group', { name: 'Note: Budget' });
  await expect(note).toBeVisible({ timeout: 15_000 });
  await expect(note).toContainText('Costs are high', { timeout: 15_000 });
  await expect(note.locator('.cm-lk-strong')).toHaveText('high');

  await ann.keyboard.type(' this year');
  await expect(note).toContainText('Costs are high this year', { timeout: 15_000 });
});

test('flowcharts, tables, callouts and math show formatted; their Markdown opens where the caret goes (not a table’s)', async ({ page }) => {
  const text = [
    '# Checkout',
    '',
    'The ==total== takes !(2+3) days.',
    '',
    '> [!warning] Payment provider',
    '> Retries stay idempotent.',
    '',
    '| Step | Owner |',
    '|---|---|',
    '| Pay | Bea |',
    '',
    '```mermaid',
    'flowchart LR',
    '  Cart --> Pay',
    '```',
    '',
    'The end.',
  ].join('\n');
  const { textOf, note } = await noteOf(page, 'E2E Live blocks', text);
  await note.locator('.lk-node-title').click();
  await page.keyboard.press('Enter');
  await expect(editor(page)).toBeFocused();

  await expect(editor(page).locator('.cm-lk-embed.is-diagram .mermaid svg')).toBeVisible();
  await expect(editor(page).locator('.cm-lk-td').last()).toHaveText('Bea');
  await expect(editor(page).locator('.cm-lk-callout-icon')).toBeVisible();
  await expect(lineWith(page, 'Payment provider')).toHaveText('Payment provider');
  await expect(editor(page).locator('.lk-math')).toHaveText('2+3 = 5');
  await expect(editor(page).locator('.cm-lk-marked')).toHaveText('total');

  // A table stays a table with the caret in it (table-editing.spec.ts)
  await editor(page).locator('.cm-lk-td', { hasText: 'Bea' }).click();
  await expect(editor(page).locator('.cm-lk-tr', { hasText: 'Bea' })).toHaveText(/^\s*Pay\s+Bea\s*$/);

  // The flowchart's corner button opens its text; edited, it draws again once the caret leaves
  await editor(page).locator('.cm-lk-embed.is-diagram').hover();
  await editor(page).getByRole('button', { name: 'Edit the flowchart’s text' }).click();
  await expect(lineWith(page, '```mermaid')).toBeVisible();
  // ↓ goes by the lines' measured heights, which CodeMirror (and, for a table's rows, tables.ts) settles a few frames on
  await page.waitForTimeout(100);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('End');
  await page.keyboard.type(' --> Ship');
  await expect.poll(textOf).toContain('Cart --> Pay --> Ship');
  await lineWith(page, 'The end.').click();
  await expect(editor(page).locator('.cm-lk-embed.is-diagram .mermaid svg')).toContainText('Ship');
});

test('words selected in the editor get a comment with their quote, marked in the editor', async ({ page }) => {
  const { note } = await noteOf(page, 'E2E Live quotes', 'The API returns **JSON** over HTTP to every client');
  await note.locator('.lk-node-title').click();
  await page.keyboard.press('Enter');
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press('Home');
  for (let i = 0; i < 'The API returns '.length; i++) await page.keyboard.press('ArrowRight');
  for (let i = 0; i < '**JSON** over HTTP'.length; i++) await page.keyboard.press('Shift+ArrowRight');
  await editor(page).locator('.cm-lk-strong').click({ button: 'right' });
  await page.getByRole('menu', { name: 'Selected words' }).getByRole('menuitem', { name: 'Comment' }).click();

  const comments = page.getByRole('region', { name: 'Comments' });
  await expect(comments.locator('.cm-quote.is-draft')).toHaveText('JSON over HTTP');
  const marked = (sel: string) => editor(page).locator(sel).allTextContents().then((t) => t.join(''));
  await expect.poll(() => marked('.cm-lk-quoted.is-draft')).toBe('JSON over HTTP');
  const input = comments.getByPlaceholder('Comment on these words… @ to mention');
  await input.fill('Why not gRPC?');
  await input.press('Enter');
  await expect(comments.locator('.cm-thread').filter({ hasText: 'Why not gRPC?' }).locator('.cm-quote')).toHaveText('JSON over HTTP');
  await expect.poll(() => marked('.cm-lk-quoted[data-thread]')).toBe('JSON over HTTP');
});

test('a cover, copyable swatches and progress derived from the Markdown survive edits', async ({ page, context }) => {
  const source = '![cover: Trail](/icon-192.png)\n\nPine #34835B and `#123456`.\n\n- [x] Map\n- [ ] Walk\n\n```md\n- [ ] Example\n```';
  const { textOf, note } = await noteOf(page, 'Trail', source);
  const cover = note.getByRole('img', { name: 'Trail', exact: true });
  await expect(cover).toBeVisible();
  // Compare both widths in one frame, in note units, even while the canvas eases to its initial zoom.
  await expect.poll(() => cover.evaluate((img) => img.clientWidth - img.parentElement!.clientWidth)).toBe(0);
  const progress = note.getByRole('progressbar', { name: 'Checklist' });
  await expect(progress).toHaveAttribute('aria-valuenow', '50');
  await expect(note.locator('.cm-lk-swatch')).toHaveCount(1);
  if (context.browser()?.browserType().name() === 'chromium') {
    await context.grantPermissions(['clipboard-write', 'clipboard-read']);
    await note.getByRole('button', { name: 'Copy #34835B' }).click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('#34835B');
  }
  expect(await textOf()).toBe(source);
  await note.locator('.lk-node-title').click();
  await page.keyboard.press('Enter');
  await editor(page).locator('.cm-lk-taskmark').last().click();
  await expect(progress).toHaveAttribute('aria-valuenow', '100');
  await expect.poll(textOf).toBe(source.replace('[ ] Walk', '[x] Walk'));
});
