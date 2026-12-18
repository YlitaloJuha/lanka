// The right-click menu on a note: writing shortcuts on selected words, in the note and in its editor, Turn into, Claude's
// shortcuts going to the chat. And the Black theme.

import { expect, test, type Page } from './test.ts';
import { addNote, newCanvas, stateOf } from './people.ts';

test.use({ storageState: stateOf('ann') });

/** Where some words of a shown note are. */
const wordsBox = async (page: Page, words: string) => {
  // Notes draw once the editor's code is there
  await page.locator('.react-flow__node .lk-page .cm-content', { hasText: words }).first().waitFor();
  return page.evaluate((words) => {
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
};

/** Drags across some words, then right-clicks them. */
async function rightClickWords(page: Page, words: string) {
  return rightClickRun(page, words, words, words);
}

async function canvasWithToken(page: Page, title: string) {
  await page.goto('/');
  const token = await page.evaluate(async () => {
    const res = await fetch('/api/tokens', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'E2E menu agent' }) });
    return ((await res.json()) as { token: string }).token;
  });
  await newCanvas(page, title);
  return { token, canvasId: /\/c\/([^/?#]+)/.exec(page.url())![1]! };
}

test('words in a note: styles in its text, Turn into, a link, and clear', async ({ page, request }) => {
  const { token, canvasId } = await canvasWithToken(page, 'E2E Menu words');
  const auth = { authorization: `Bearer ${token}` };
  const noteId = ((await (await request.post(`/api/v1/canvases/${canvasId}/notes`, { headers: auth, data: { text: 'Plan\nThe bike needs a strong frame', x: 0, y: 0, w: 420 } })).json()) as { id: string }).id;
  const textOf = async () => ((await (await request.get(`/api/v1/canvases/${canvasId}`, { headers: auth })).json()) as { notes: { id: string; text: string }[] }).notes.find((n) => n.id === noteId)!.text;
  const note = page.getByRole('group', { name: /^Note: Plan/ });
  await note.locator('.lk-node-title').click();

  let menu = await rightClickWords(page, 'strong frame');
  await menu.getByRole('menuitem', { name: 'Bold' }).click();
  await expect(note.locator('strong')).toHaveText('strong frame');
  await expect.poll(textOf).toBe('Plan\nThe bike needs a **strong frame**');
  await expect(menu).toHaveCount(0);

  // Again takes it off
  menu = await rightClickWords(page, 'strong frame');
  await menu.getByRole('menuitem', { name: 'Bold' }).click();
  await expect.poll(textOf).toBe('Plan\nThe bike needs a strong frame');

  // A link, from its own panel
  menu = await rightClickWords(page, 'strong frame');
  await menu.getByRole('menuitem', { name: 'Link', exact: true }).click();
  await menu.getByLabel('Link address').fill('not a link');
  await expect(menu.getByRole('button', { name: 'Link' })).toBeDisabled();
  await menu.getByLabel('Link address').fill('https://frames.example.com/');
  await page.keyboard.press('Enter');
  await expect.poll(textOf).toBe('Plan\nThe bike needs a [strong frame](https://frames.example.com/)');

  // Clear formatting takes the link down to its words: a link keeps the browser's own menu, so it goes through the editor below
  await request.patch(`/api/v1/canvases/${canvasId}/notes/${noteId}`, { headers: auth, data: { text: 'Plan\nThe bike needs a ~~strong frame~~', baseVersion: ((await (await request.get(`/api/v1/canvases/${canvasId}`, { headers: auth })).json()) as { notes: { id: string; version: string }[] }).notes.find((n) => n.id === noteId)!.version } });
  await expect(note.locator('del, s')).toHaveText('strong frame');
  menu = await rightClickWords(page, 'strong frame');
  await menu.getByRole('menuitem', { name: 'Clear formatting' }).click();
  await expect.poll(textOf).toBe('Plan\nThe bike needs a strong frame');

  // Turn into: the line as a list
  menu = await rightClickWords(page, 'strong frame');
  await menu.getByRole('menuitem', { name: 'Turn into', exact: true }).click();
  await menu.getByRole('menuitem', { name: 'Bulleted list' }).click();
  await expect.poll(textOf).toBe('Plan\n- The bike needs a strong frame');
  await expect(note.locator('.cm-lk-li')).toContainText('The bike needs a strong frame');
});

/** Drags from the start of `first` to the end of `last`, on one line, whatever formatting is between them, then right-clicks in the words. */
async function rightClickRun(page: Page, first: string, last: string, words: string) {
  // Wait for the canvas and side panel to settle before dragging.
  const bounds = async () => {
    const a = await wordsBox(page, first);
    return [a, first === last ? a : await wordsBox(page, last)] as const;
  };
  let boxes: Awaited<ReturnType<typeof bounds>>;
  await expect.poll(async () => {
    const previous = boxes;
    boxes = await bounds();
    return JSON.stringify(previous) === JSON.stringify(boxes);
  }, { intervals: [100] }).toBe(true);
  const [a, b] = boxes!;
  await page.mouse.move(a.left, a.y);
  await page.mouse.down();
  await page.mouse.move((a.left + b.right) / 2, a.y, { steps: 4 });
  await page.mouse.move(b.right, a.y, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe(words);
  await page.mouse.click((a.left + b.right) / 2, a.y, { button: 'right' });
  const menu = page.getByRole('menu', { name: 'Selected words' });
  await expect(menu).toBeVisible();
  return menu;
}

test('highlight colours on words: pick one, change it, take it off; yellow stays plain in the text', async ({ page, request }) => {
  const { token, canvasId } = await canvasWithToken(page, 'E2E Menu colours');
  const auth = { authorization: `Bearer ${token}` };
  const noteId = ((await (await request.post(`/api/v1/canvases/${canvasId}/notes`, { headers: auth, data: { text: 'Pilot\nStart with two teams in March', x: 0, y: 0, w: 480 } })).json()) as { id: string }).id;
  const textOf = async () => ((await (await request.get(`/api/v1/canvases/${canvasId}`, { headers: auth })).json()) as { notes: { id: string; text: string }[] }).notes.find((n) => n.id === noteId)!.text;
  const note = page.getByRole('group', { name: /^Note: Pilot/ });
  await note.locator('.lk-node-title').click();
  const row = (menu: Awaited<ReturnType<typeof rightClickWords>>) => menu.getByRole('group', { name: 'Highlight' });

  let menu = await rightClickWords(page, 'two teams');
  for (const name of ['Yellow', 'Green', 'Pink', 'Blue']) await expect(row(menu).getByRole('menuitemradio', { name })).toHaveAttribute('aria-checked', 'false');
  await expect(row(menu).getByRole('menuitem', { name: 'Remove highlight' })).toHaveCount(0);
  await row(menu).getByRole('menuitemradio', { name: 'Pink' }).click();
  const mark = note.locator('mark.cm-lk-marked');
  await expect(mark).toHaveText('two teams');
  await expect(mark).toHaveClass(/is-pink/);
  await expect.poll(textOf).toBe('Pilot\nStart with ==pink:two teams== in March');
  await expect(note).not.toContainText('pink');
  await expect(note.getByText('Start with two teams in March')).toBeVisible();

  // Its colour shows, and another replaces it
  menu = await rightClickWords(page, 'two teams');
  await expect(row(menu).getByRole('menuitemradio', { name: 'Pink' })).toHaveAttribute('aria-checked', 'true');
  await row(menu).getByRole('menuitemradio', { name: 'Blue' }).click();
  await expect(mark).toHaveClass(/is-blue/);
  await expect.poll(textOf).toBe('Pilot\nStart with ==blue:two teams== in March');

  // Yellow goes unsaid
  menu = await rightClickWords(page, 'two teams');
  await row(menu).getByRole('menuitemradio', { name: 'Yellow' }).click();
  await expect(mark).toHaveClass(/is-yellow/);
  await expect.poll(textOf).toBe('Pilot\nStart with ==two teams== in March');

  // With nothing selected, a right-click on a highlight offers the same; the note's own shortcuts stay
  const box = await wordsBox(page, 'two teams');
  await page.mouse.click((box.left + box.right) / 2, box.y, { button: 'right' });
  menu = page.getByRole('menu', { name: 'This note' });
  await expect(menu.getByRole('menuitem', { name: 'Comment on this note' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Bold' })).toHaveCount(0);
  await row(menu).getByRole('menuitemradio', { name: 'Green' }).click();
  await expect(mark).toHaveClass(/is-green/);
  await page.mouse.click((box.left + box.right) / 2, box.y, { button: 'right' });
  await row(page.getByRole('menu', { name: 'This note' })).getByRole('menuitem', { name: 'Remove highlight' }).click();
  await expect(mark).toHaveCount(0);
  await expect.poll(textOf).toBe('Pilot\nStart with two teams in March');

  // The chosen colour again takes it off, and part of a highlight stands for all of it
  menu = await rightClickWords(page, 'two teams in March');
  await row(menu).getByRole('menuitemradio', { name: 'Green' }).click();
  await expect(mark).toHaveText('two teams in March');
  menu = await rightClickWords(page, 'teams');
  await expect(row(menu).getByRole('menuitemradio', { name: 'Green' })).toHaveAttribute('aria-checked', 'true');
  await row(menu).getByRole('menuitemradio', { name: 'Green' }).click();
  await expect(mark).toHaveCount(0);
  await expect.poll(textOf).toBe('Pilot\nStart with two teams in March');

  // Undo takes back a change of colour in one step
  menu = await rightClickWords(page, 'two teams');
  await row(menu).getByRole('menuitemradio', { name: 'Pink' }).click();
  await expect(mark).toHaveClass(/is-pink/);
  menu = await rightClickWords(page, 'two teams');
  await row(menu).getByRole('menuitemradio', { name: 'Blue' }).click();
  await expect(mark).toHaveClass(/is-blue/);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(mark).toHaveClass(/is-pink/);
});

test('highlighting words with formatting inside: it runs across them and the formatting stays', async ({ page, request }) => {
  const { token, canvasId } = await canvasWithToken(page, 'E2E Menu formatted');
  const auth = { authorization: `Bearer ${token}` };
  const start = 'Limits\nStop at the **hard** limit of 40\nThe *soft* one with ~~old~~ words\nRun `pnpm test` first, see [the docs](https://docs.example.com/) now\n**Bold letters** end here';
  const noteId = ((await (await request.post(`/api/v1/canvases/${canvasId}/notes`, { headers: auth, data: { text: start, x: 0, y: 0, w: 640 } })).json()) as { id: string }).id;
  const textOf = async () => ((await (await request.get(`/api/v1/canvases/${canvasId}`, { headers: auth })).json()) as { notes: { id: string; text: string }[] }).notes.find((n) => n.id === noteId)!.text;
  const note = page.getByRole('group', { name: /^Note: Limits/ });
  await note.locator('.lk-node-title').click();
  const paint = async (menu: Awaited<ReturnType<typeof rightClickRun>>, name: string) => menu.getByRole('group', { name: 'Highlight' }).getByRole('menuitemradio', { name }).click();

  // Bold in the middle
  await paint(await rightClickRun(page, 'the ', ' limit', 'the hard limit'), 'Yellow');
  await expect.poll(textOf).toContain('Stop at ==the **hard** limit== of 40');
  const bold = note.locator('mark.cm-lk-marked', { has: page.locator('strong') });
  await expect(bold).toHaveText('the hard limit');
  await expect(bold.locator('strong')).toHaveText('hard');
  await expect(note).not.toContainText('==');

  // Off again, all of it, with the bold as it was
  await paint(await rightClickRun(page, 'the ', ' limit', 'the hard limit'), 'Yellow');
  await expect.poll(textOf).toBe(start);
  await expect(note.locator('strong').first()).toHaveText('hard');

  // Italic and strikethrough, in a colour
  await paint(await rightClickRun(page, 'The ', ' words', 'The soft one with old words'), 'Pink');
  await expect.poll(textOf).toContain('==pink:The *soft* one with ~~old~~ words==');
  const mixed = note.locator('mark.cm-lk-marked.is-pink');
  await expect(mixed).toHaveText('The soft one with old words');
  await expect(mixed.locator('em')).toHaveText('soft');
  await expect(mixed.locator('del, s')).toHaveText('old');

  // Code and a link: whole, and the link still goes where it did
  await paint(await rightClickRun(page, 'Run ', ' now', 'Run pnpm test first, see the docs now'), 'Blue');
  await expect.poll(textOf).toContain('==blue:Run `pnpm test` first, see [the docs](https://docs.example.com/) now==');
  const wide = note.locator('mark.cm-lk-marked.is-blue');
  await expect(wide.locator('code')).toHaveText('pnpm test');
  await expect(wide.getByRole('link', { name: 'the docs' })).toHaveAttribute('href', 'https://docs.example.com/');

  // Starting inside bold and ending past it: the bold is cut in two, and all of it still reads bold
  await paint(await rightClickRun(page, 'letters', ' end', 'letters end'), 'Green');
  await expect.poll(textOf).toContain('**Bold** ==green:**letters** end== here');
  await expect(note.locator('mark.cm-lk-marked.is-green')).toHaveText('letters end');
  await expect(note.locator('mark.cm-lk-marked.is-green strong')).toHaveText('letters');
  await expect(note.locator('strong').filter({ hasText: 'Bold' })).toHaveText('Bold');
  await expect(note).not.toContainText('**');
});

test('a comment quote holds on words with formatting inside, before and after a highlight', async ({ page, request }) => {
  const { token, canvasId } = await canvasWithToken(page, 'E2E Menu formatted quote');
  const auth = { authorization: `Bearer ${token}` };
  await request.post(`/api/v1/canvases/${canvasId}/notes`, { headers: auth, data: { text: 'Quoted\nStop at the **hard** limit of 40', x: 0, y: 0, w: 480 } });
  const note = page.getByRole('group', { name: /^Note: Quoted/ });
  await note.locator('.lk-node-title').click();

  let menu = await rightClickRun(page, 'the ', ' limit', 'the hard limit');
  await menu.getByRole('menuitem', { name: 'Comment', exact: true }).click();
  const comments = page.getByRole('region', { name: 'Comments' });
  const box = comments.getByRole('textbox').first();
  await box.fill('Which limit?');
  await box.press('ControlOrMeta+Enter');
  await expect(comments.getByRole('article').getByText('Which limit?')).toBeVisible();
  const quoteNow = async () => {
    const res = (await (await request.get(`/api/v1/canvases/${canvasId}/comments`, { headers: auth })).json()) as { comments?: { quote?: { text: string; state: string } }[]; threads?: { quote?: { text: string; state: string } }[] };
    return (res.comments ?? res.threads ?? []).find((c) => c.quote)?.quote;
  };
  await expect.poll(quoteNow).toMatchObject({ text: 'the hard limit', state: 'same' });
  const highlighted = () => page.evaluate(() => new Set([...document.querySelectorAll<HTMLElement>('.react-flow__node .cm-lk-quoted[data-thread]')].map((el) => el.dataset.thread)).size);
  await expect.poll(highlighted).toBe(1);

  // The highlight comes and the quote stays on its words
  menu = await rightClickRun(page, 'the ', ' limit', 'the hard limit');
  await menu.getByRole('group', { name: 'Highlight' }).getByRole('menuitemradio', { name: 'Pink' }).click();
  await expect(note.locator('mark.cm-lk-marked.is-pink strong')).toHaveText('hard');
  await expect.poll(quoteNow).toMatchObject({ text: 'the hard limit', state: 'same' });
  await expect.poll(highlighted).toBe(1);
});

test('in the editor: the same shortcuts on its selection, one undo step away', async ({ page }) => {
  await canvasWithToken(page, 'E2E Menu editor');
  await addNote(page, 'Editing here');
  const note = page.getByRole('group', { name: /^Note: Editing here/ });
  await note.dblclick();
  const editor = page.locator('.cm-content[contenteditable="true"]');
  await expect(editor).toBeFocused();
  await page.keyboard.press('ControlOrMeta+a');
  await editor.click({ button: 'right' });
  const menu = page.getByRole('menu', { name: 'Selected words' });
  // The editor's words get a comment with their quote too
  await expect(menu.getByRole('menuitem', { name: 'Comment' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Paste' })).toBeVisible();
  await menu.getByRole('menuitem', { name: 'Italic' }).click();
  await expect(editor.locator('em')).toHaveText('Editing here');
  await expect(editor).toBeFocused();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(editor.locator('em')).toHaveCount(0);

  // The highlighter too: its colour, in the text as you see it, around what's selected
  await page.keyboard.press('ControlOrMeta+a');
  await editor.click({ button: 'right' });
  await menu.getByRole('group', { name: 'Highlight' }).getByRole('menuitemradio', { name: 'Green' }).click();
  await expect(editor.locator('mark.cm-lk-marked.is-green')).toHaveText('Editing here');
  await expect(editor).toBeFocused();
  await page.keyboard.press('ControlOrMeta+z');
  await expect(editor.locator('mark.cm-lk-marked')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);
});

test('Ask the Assistant: a shortcut sends the words to the chat, with the note as focus; Ask… leaves them to finish', async ({ page }) => {
  // Room for the note above the Agents window, which opens along the bottom
  await page.setViewportSize({ width: 1400, height: 1600 });
  await canvasWithToken(page, 'E2E Menu ask');
  await addNote(page, 'Motor\nThe hub motor weighs little');
  await page.getByRole('group', { name: /^Note: Motor/ }).locator('.lk-node-title').click();

  let menu = await rightClickWords(page, 'hub motor');
  await expect(menu).toContainText('Ask the Assistant');
  await menu.getByRole('menuitem', { name: 'Explain this' }).click();
  const chat = page.getByRole('region', { name: /^Chat with / });
  await expect(chat).toBeVisible({ timeout: 40_000 });
  await expect(chat.locator('.cm-text').last()).toContainText('Explain this:');
  await expect(chat.locator('.cm-text').last()).toContainText('“hub motor”');
  await expect(chat.getByText(/focus: 1 note/i).last()).toBeVisible();

  await chat.getByRole('button', { name: 'Suggest edits' }).click();
  await chat.getByRole('menuitemradio', { name: /^Direct edit/ }).click();
  await expect(chat.getByRole('button', { name: 'Direct edit' })).toBeVisible();
  // A spike: for what isn't known yet, and with no stray colon after a question
  menu = await rightClickWords(page, 'hub motor');
  await menu.getByRole('menuitem', { name: 'Make a spike' }).click();
  await expect(chat.locator('.cm-text').last()).toContainText('Make a spike for this: a small time-boxed task');
  await expect(chat.getByRole('button', { name: 'Suggest edits' })).toBeVisible();
  await expect(chat.locator('.cm-text').last()).toContainText('“hub motor”');

  menu = await rightClickWords(page, 'hub motor');
  await menu.getByRole('menuitem', { name: 'Ask…' }).click();
  const box = chat.getByLabel(/^Message to /);
  await expect(box).toHaveValue(/“hub motor”/);
  await expect(box).toBeFocused();
});

test('no words: the note’s own shortcuts; links keep the browser’s menu; Shift always does', async ({ page }) => {
  await canvasWithToken(page, 'E2E Menu note');
  await addNote(page, 'Whole note\nSome words and [a link](https://example.com/)');
  const note = page.getByRole('group', { name: /^Note: Whole note/ });
  const box = await wordsBox(page, 'Some words');
  await page.mouse.click(box.left + 4, box.y, { button: 'right' });
  const menu = page.getByRole('menu', { name: 'This note' });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Comment on this note' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Bold' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);

  await note.getByRole('link', { name: 'a link' }).click({ button: 'right' });
  await expect(page.getByRole('menu', { name: 'This note' })).toHaveCount(0);
  await page.keyboard.down('Shift');
  await page.mouse.click(box.left + 4, box.y, { button: 'right' });
  await page.keyboard.up('Shift');
  await expect(page.getByRole('menu', { name: 'This note' })).toHaveCount(0);
});

test('Dark gives pure black pages, keeps surface controls and accepts the old Black preference', async ({ page }) => {
  await canvasWithToken(page, 'E2E Black');
  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Personalize…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Personalize' });
  await expect(dialog.getByRole('heading', { name: 'Surfaces' })).toBeVisible();
  await dialog.getByRole('radiogroup', { name: 'Theme' }).getByRole('radio', { name: 'Dark' }).click();
  await expect(dialog.getByRole('heading', { name: 'Surfaces' })).toBeVisible();
  const island = () => page.evaluate(() => getComputedStyle(document.querySelector('.shell-main')!).backgroundColor);
  await expect.poll(island).toBe('rgb(0, 0, 0)');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.evaluate(() => localStorage.setItem('lanka.theme', 'black'));
  await page.reload();
  await page.locator('.shell-main').first().waitFor();
  await expect.poll(island).toBe('rgb(0, 0, 0)');
  await page.evaluate(() => localStorage.removeItem('lanka.theme'));
});
