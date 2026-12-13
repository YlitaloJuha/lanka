// Quotes in comments: words selected in a note become a comment's quote, highlighted for everyone, following edits.

import { expect, test, type Page } from './test.ts';
import { addNote, pageAs, sharedCanvas } from './people.ts';

const NOTE = 'The API returns JSON over HTTP to every client';

/** The words marked on the canvas for open threads, one entry per thread (`draft`: the comment being written). */
const highlighted = (page: Page, draft = false) =>
  page.evaluate((draft) => {
    const by = new Map<string, string>();
    for (const el of document.querySelectorAll<HTMLElement>(draft ? '.react-flow__node .cm-lk-quoted.is-draft' : '.react-flow__node .cm-lk-quoted[data-thread]')) {
      const key = el.dataset.thread ?? 'draft';
      by.set(key, (by.get(key) ?? '') + el.textContent);
    }
    return [...by.values()];
  }, draft);

/** Where some words of a note are on screen. */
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

/** Rewrites a note in its editor (opened from the keyboard: a click on quoted words opens their thread); Esc closes a suggestion list first, then the editor. */
async function retype(page: Page, note: string, text: string) {
  await page.getByRole('group', { name: `Note: ${note}` }).locator('.lk-node-title').click();
  await page.keyboard.press('Enter');
  const editor = page.locator('.cm-content[contenteditable="true"]');
  await expect(editor).toBeFocused();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type(text);
  await page.keyboard.press('Escape');
  if (await expect(editor).toHaveCount(0, { timeout: 1000 }).then(() => false, () => true)) await page.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);
}

test('a comment quotes words of a note; everyone sees them highlighted, and the quote follows edits', async ({ browser }) => {
  test.setTimeout(60_000);
  const ann = await pageAs(browser, 'ann');
  const bea = await pageAs(browser, 'bea');
  await ann.goto('/');
  await bea.goto('/');
  // On a hosted project both edit: Ann's engine and Bea's, through the host
  const id = await sharedCanvas(ann, bea, 'E2E Quotes');
  await ann.goto(`/c/${id}`);
  await addNote(ann, NOTE);
  await bea.goto(`/c/${id}`);
  const note = bea.getByRole('group', { name: `Note: ${NOTE}` });
  await expect(note).toBeVisible();

  // Bea selects the note, then drags across the words
  await note.locator('.lk-node-title').click();
  const box = await wordsBox(bea, 'JSON over HTTP');
  await bea.mouse.move(box.left + 1, box.y);
  await bea.mouse.down();
  await bea.mouse.move((box.left + box.right) / 2, box.y, { steps: 4 });
  await bea.mouse.move(box.right - 1, box.y, { steps: 4 });
  await bea.mouse.up();
  await expect.poll(() => bea.evaluate(() => getSelection()?.toString())).toBe('JSON over HTTP');
  await bea.mouse.click((box.left + box.right) / 2, box.y, { button: 'right' });
  await bea.getByRole('menu', { name: 'Selected words' }).getByRole('menuitem', { name: 'Comment' }).click();

  const comments = bea.getByRole('region', { name: 'Comments' });
  await expect(comments.locator('.cm-quote.is-draft')).toHaveText('JSON over HTTP');
  await expect.poll(() => highlighted(bea, true)).toEqual(['JSON over HTTP']);
  const input = comments.getByPlaceholder('Comment on these words… @ to mention');
  await input.fill('Why not gRPC?');
  await input.press('Enter');
  const thread = comments.locator('.cm-thread').filter({ hasText: 'Why not gRPC?' });
  await expect(thread.locator('.cm-quote')).toHaveText('JSON over HTTP');
  await expect(comments.locator('.cm-quote.is-draft')).toHaveCount(0);

  // Ann sees the words highlighted on her canvas
  await expect.poll(() => highlighted(ann)).toEqual(['JSON over HTTP']);

  // Ann edits the quoted words: the quote shows the new ones, marked Changed, and the highlight follows
  await retype(ann, NOTE, NOTE.replace('JSON', 'XML'));
  await expect(thread.locator('.cm-quote')).toContainText('XML over HTTP');
  await expect(thread.locator('.cm-quote-flag')).toHaveText('Changed');
  await thread.getByRole('button', { name: 'Show all and as quoted' }).click();
  await expect(thread.locator('.cm-quote-was')).toContainText('JSON over HTTP');
  await expect.poll(() => highlighted(ann)).toEqual(['XML over HTTP']);
  await expect.poll(() => highlighted(bea)).toEqual(['XML over HTTP']);

  // A click on the highlight opens its thread
  const mark = await wordsBox(ann, 'XML over');
  await ann.mouse.click((mark.left + mark.right) / 2, mark.y);
  const annComments = ann.getByRole('region', { name: 'Comments' });
  await expect(annComments.locator('.cm-thread.is-target')).toContainText('Why not gRPC?');

  // Words gone: the thread stays, its quote says so, nothing is highlighted
  await retype(ann, NOTE.replace('JSON', 'XML'), 'The API talks to every client');
  await expect(thread.locator('.cm-quote-flag')).toHaveText('Removed from the note');
  await expect.poll(() => highlighted(bea)).toEqual([]);

  // The words back: the highlight comes back with them; resolving the thread takes it away
  await retype(ann, 'The API talks to every client', NOTE.replace('JSON', 'XML'));
  await expect.poll(() => highlighted(ann)).toEqual(['XML over HTTP']);
  await expect(thread.locator('.cm-quote-flag')).toHaveText('Changed');
  await thread.getByRole('button', { name: 'Resolve' }).click();
  await expect.poll(() => highlighted(ann)).toEqual([]);
  await expect.poll(() => highlighted(bea)).toEqual([]);
});
