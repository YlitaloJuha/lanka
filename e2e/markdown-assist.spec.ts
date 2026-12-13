// Writing Markdown without knowing it: the `/` menu, the editor's keys, lists that continue, nest and renumber, tasks
// ticked, typed pairs and pasted links around a selection, the format bar, and Help listing it all.

import { expect, test, type Page } from './test.ts';
import { stateOf } from './people.ts';

test.use({ storageState: stateOf('ann') });

const editor = (page: Page) => page.locator('.cm-content[contenteditable="true"]');

/** A canvas with one note of `text`, open in its editor with the cursor at the end, and a way to read its Markdown. */
async function editNote(page: Page, title: string, text: string, w = 460) {
  await page.goto('/');
  const { token, canvasId } = await page.evaluate(async (title) => {
    const send = async <T,>(method: string, url: string, body?: unknown) =>
      (await (await fetch(url, { method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })).json()) as T;
    const { token } = await send<{ token: string }>('POST', '/api/tokens', { name: 'E2E assist' });
    const { projects } = await send<{ projects: { id: string; name: string }[] }>('GET', '/api/projects');
    const { id } = await send<{ id: string }>('POST', '/api/canvases', { title, projectId: projects.find((p) => p.name === 'Personal')!.id });
    return { token, canvasId: id };
  }, title);
  await page.goto(`/c/${canvasId}`);
  await expect(page.locator('.react-flow')).toBeVisible();
  const auth = { authorization: `Bearer ${token}` };
  const res = await page.request.post(`/api/v1/canvases/${canvasId}/notes`, { headers: auth, data: { text, x: 0, y: 0, w } });
  const noteId = ((await res.json()) as { id: string }).id;
  const textOf = async () => ((await (await page.request.get(`/api/v1/canvases/${canvasId}`, { headers: auth })).json()) as { notes: { id: string; text: string }[] }).notes.find((n) => n.id === noteId)!.text;
  const note = page.locator(`.react-flow__node[data-id="${noteId}"]`);
  await note.locator('.lk-node-title').click();
  await page.keyboard.press('Enter');
  await expect(editor(page)).toBeFocused();
  return { textOf, note };
}

/** The middle of a word in the open editor (fresh typing can leave it in several text nodes). */
const wordAt = (page: Page, word: string) =>
  editor(page).evaluate((el, word) => {
    for (const line of el.querySelectorAll('.cm-line')) {
      const nodes: Text[] = [];
      const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);
      const i = nodes.map((n) => n.data).join('').indexOf(word);
      if (i < 0) continue;
      const at = (offset: number): [Text, number] => {
        for (const n of nodes) {
          if (offset <= n.data.length) return [n, offset];
          offset -= n.data.length;
        }
        throw new Error('past the line');
      };
      const r = document.createRange();
      r.setStart(...at(i));
      r.setEnd(...at(i + word.length));
      const b = r.getBoundingClientRect();
      return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
    }
    throw new Error(`"${word}" not in the editor`);
  }, word);

/** Double-clicks a word in the open editor. */
async function dblclickWord(page: Page, word: string) {
  const at = await wordAt(page, word);
  await page.mouse.dblclick(at.x, at.y);
}

/** Selects the `n` characters before the cursor, `back` characters further left. */
async function selectBack(page: Page, n: number, back = 0) {
  for (let i = 0; i < back; i++) await page.keyboard.press('ArrowLeft');
  for (let i = 0; i < n; i++) await page.keyboard.press('Shift+ArrowLeft');
}

test('the / menu writes blocks, and lists continue and end on Enter', async ({ page }) => {
  const { textOf } = await editNote(page, 'E2E Assist slash', 'Shopping');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/');
  const list = page.getByRole('listbox');
  await expect(list.getByRole('option').first()).toContainText('Heading 1');
  await expect(list.getByRole('option', { name: /Task list/ })).toContainText('- [ ]');
  await page.keyboard.type('todo');
  await expect(list.getByRole('option')).toHaveCount(1);
  // CodeMirror ignores keys for 75 ms after the list opens (interactionDelay)
  await page.waitForTimeout(150);
  await page.keyboard.press('Enter');
  await page.keyboard.type('Milk');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Bread');
  await page.keyboard.press('Enter');
  // An empty item ends the list, with the blank line Markdown needs
  await page.keyboard.press('Enter');
  await page.keyboard.type('After');
  await expect.poll(textOf).toBe('Shopping\n- [ ] Milk\n- [ ] Bread\n\nAfter');

  // After words, a block goes below them; Esc closes the list and stays in the editor
  await page.keyboard.type(' /div');
  await expect(list.getByRole('option')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(list).toHaveCount(0);
  await expect(editor(page)).toBeFocused();
  await page.keyboard.type('ider');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await expect(list.getByRole('option', { name: /Divider/ })).toBeVisible();
  await page.waitForTimeout(150);
  await page.keyboard.press('Enter');
  await page.keyboard.type('End');
  await expect.poll(textOf).toBe('Shopping\n- [ ] Milk\n- [ ] Bread\n\nAfter\n\n---\nEnd');

  // A slash between words is only a slash
  await page.keyboard.type(' and / or');
  await expect(list).toHaveCount(0);
});

test('the / menu shows that it goes on, and the wheel over it scrolls the list, not the canvas', async ({ page }) => {
  await editNote(page, 'E2E Assist slash scroll', 'Blocks');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/');
  const list = page.getByRole('listbox');
  await expect(list.getByRole('option').first()).toContainText('Heading 1');
  const list0 = await list.evaluate((ul) => {
    const box = ul.getBoundingClientRect();
    const cut = [...ul.querySelectorAll('li')].filter((li) => li.getBoundingClientRect().top < box.bottom && li.getBoundingClientRect().bottom > box.bottom + 1);
    return { more: ul.scrollHeight > ul.clientHeight + 1, cut: cut.length, top: ul.scrollTop };
  });
  expect(list0.more).toBe(true);
  expect(list0.cut).toBe(1);
  const viewport = () => page.locator('.react-flow__viewport').evaluate((el) => (el as HTMLElement).style.transform);
  const before = await viewport();
  const box = (await list.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, 120);
  await expect.poll(() => list.evaluate((ul) => ul.scrollTop)).toBeGreaterThan(0);
  expect(await viewport()).toBe(before);
});

test('keys style words and lines, and each one toggles', async ({ page }) => {
  const { textOf } = await editNote(page, 'E2E Assist keys', 'A big word');
  await selectBack(page, 3, 5);
  await page.keyboard.press('ControlOrMeta+b');
  await expect.poll(textOf).toBe('A **big** word');
  // The selection stays on the words: again takes it off
  await page.keyboard.press('ControlOrMeta+b');
  await expect.poll(textOf).toBe('A big word');
  await page.keyboard.press('ControlOrMeta+i');
  await expect.poll(textOf).toBe('A *big* word');
  await page.keyboard.press('ControlOrMeta+i');
  await page.keyboard.press('ControlOrMeta+e');
  await expect.poll(textOf).toBe('A `big` word');
  await page.keyboard.press('ControlOrMeta+e');
  await page.keyboard.press('ControlOrMeta+Shift+x');
  await expect.poll(textOf).toBe('A ~~big~~ word');
  await page.keyboard.press('ControlOrMeta+Shift+x');
  await expect.poll(textOf).toBe('A big word');

  // A bare cursor in a word styles the word
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ControlOrMeta+b');
  await expect.poll(textOf).toBe('A **big** word');
  await page.keyboard.press('ControlOrMeta+b');
  await expect.poll(textOf).toBe('A big word');

  await page.keyboard.press('ControlOrMeta+Alt+2');
  await expect.poll(textOf).toBe('## A big word');
  await page.keyboard.press('ControlOrMeta+Alt+1');
  await expect.poll(textOf).toBe('# A big word');
  await page.keyboard.press('ControlOrMeta+Alt+1');
  await expect.poll(textOf).toBe('A big word');
  await page.keyboard.press('ControlOrMeta+Shift+8');
  await expect.poll(textOf).toBe('- A big word');
  await page.keyboard.press('ControlOrMeta+Shift+7');
  await expect.poll(textOf).toBe('1. A big word');
  await page.keyboard.press('ControlOrMeta+Shift+9');
  await expect.poll(textOf).toBe('- [ ] A big word');
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect.poll(textOf).toBe('- [x] A big word');
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect.poll(textOf).toBe('- [ ] A big word');
  await page.keyboard.press('ControlOrMeta+Shift+9');
  await expect.poll(textOf).toBe('A big word');
});

test('Tab nests list items and numbers each level; a click ticks a task', async ({ page }) => {
  const { textOf, note } = await editNote(page, 'E2E Assist lists', '1. Plan');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Build');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Ship');
  await expect.poll(textOf).toBe('1. Plan\n2. Build\n3. Ship');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Tab');
  await expect.poll(textOf).toBe('1. Plan\n   1. Build\n2. Ship');
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect.poll(textOf).toBe('1. Plan\n2. Build\n3. Ship');

  // Tasks: a click on the box ticks it
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('ControlOrMeta+Shift+9');
  await expect.poll(textOf).toBe('- [ ] Plan\n- [ ] Build\n- [ ] Ship');
  const box = note.locator('.cm-lk-task').nth(1);
  await expect(box).toHaveText('[ ]');
  await box.click();
  await expect.poll(textOf).toBe('- [ ] Plan\n- [x] Build\n- [ ] Ship');
});

test('typed pairs and pasted links go around the selection; Cmd+K asks for the address', async ({ page }) => {
  const { textOf } = await editNote(page, 'E2E Assist pairs', 'See the spec here');
  await selectBack(page, 4, 5);
  await page.keyboard.type('*');
  await page.keyboard.type('*');
  await expect.poll(textOf).toBe('See the **spec** here');
  await page.keyboard.type('`');
  await expect.poll(textOf).toBe('See the **`spec`** here');
  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(textOf).toBe('See the spec here');

  // A pasted address over selected words links them
  await page.keyboard.press('ControlOrMeta+End');
  await selectBack(page, 4, 5);
  await editor(page).evaluate((el) => {
    const data = new DataTransfer();
    data.setData('text/plain', 'https://example.test/spec');
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect.poll(textOf).toBe('See the [spec](https://example.test/spec) here');
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(textOf).toBe('See the spec here');

  // Cmd+K on a selection: the format bar's link box
  await page.keyboard.press('ControlOrMeta+End');
  await selectBack(page, 4);
  await page.keyboard.press('ControlOrMeta+k');
  const address = page.getByRole('textbox', { name: 'Link address' });
  await expect(address).toBeFocused();
  await address.fill('https://example.test/here');
  await page.keyboard.press('Enter');
  await expect.poll(textOf).toBe('See the spec [here](https://example.test/here)');
  await expect(editor(page)).toBeFocused();
});

test('the format bar: after a mouse selection, or Alt+F10 from the keys; Esc goes back to the words', async ({ page }) => {
  const { textOf } = await editNote(page, 'E2E Assist bar', 'Make it bold');
  const bar = page.getByRole('toolbar', { name: 'Format' });
  // Keys alone keep it quiet
  await selectBack(page, 4);
  await page.waitForTimeout(300);
  await expect(bar).toHaveCount(0);
  await page.keyboard.press('Alt+F10');
  await expect(bar.getByRole('button', { name: /^Bold/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(bar.getByRole('button', { name: /^Italic/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(textOf).toBe('Make it *bold*');
  await expect(bar.getByRole('button', { name: /^Italic/ })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(bar).toHaveCount(0);
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press('ControlOrMeta+b');
  await expect.poll(textOf).toBe('Make it ***bold***');

  // A word picked with the mouse
  await dblclickWord(page, 'Make');
  await expect(bar).toBeVisible();
  await bar.getByRole('button', { name: /^Heading/ }).click();
  await expect.poll(textOf).toBe('## Make it ***bold***');
  await expect(editor(page)).toBeFocused();
  await bar.getByRole('button', { name: /^Bulleted list/ }).click();
  await expect.poll(textOf).toBe('- Make it ***bold***');
  // Typing puts it away
  await page.keyboard.press('ArrowRight');
  await page.keyboard.type('!');
  await expect(bar).toHaveCount(0);
  // Esc closes it first, then leaves the editor
  await dblclickWord(page, 'Make');
  await expect(bar).toBeVisible();
  await editor(page).evaluate((el) => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  await expect(bar).toHaveCount(0);
  await expect(editor(page)).toBeFocused();
});

test('a quiet hint beside the line you write on; right-click has every option it names', async ({ page }) => {
  const { textOf } = await editNote(page, 'E2E Assist hint', '');
  await expect(page.locator('.cm-placeholder')).toHaveText('Write Markdown…');
  const hint = page.locator('.lk-assist-hint');
  await expect(hint).toBeVisible();
  await expect(hint).toContainText('/ for blocks');
  await expect(hint).toContainText('right-click selected text');
  await expect(hint.locator('svg')).toHaveCount(1);

  // It stays while you write, on your line, right of the words
  await page.keyboard.type('# Plan');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Ship it soon');
  await expect(hint).toBeVisible();
  const word = await wordAt(page, 'soon');
  const box = (await hint.boundingBox())!;
  expect(box.x).toBeGreaterThan(word.x + 20);
  expect(Math.abs(box.y + box.height / 2 - word.y)).toBeLessThan(12);
  await page.keyboard.press('ArrowUp');
  await expect.poll(async () => (await hint.boundingBox())!.y).toBeLessThan(box.y);

  // A selection, or words that reach it, put it away
  await page.keyboard.press('ControlOrMeta+End');
  await selectBack(page, 4);
  await expect(hint).toBeHidden();
  await page.keyboard.press('ArrowRight');
  await expect(hint).toBeVisible();
  const more = ' and this line runs on far enough to reach the hint';
  await page.keyboard.type(more);
  await expect(hint).toBeHidden();
  await selectBack(page, more.length);
  await page.keyboard.press('Backspace');
  await expect(hint).toBeVisible();

  // What the hint promises: the format bar's options on the editor's right-click menu
  await selectBack(page, 4);
  const at = await wordAt(page, 'soon');
  await page.mouse.click(at.x, at.y, { button: 'right' });
  const menu = page.getByRole('menu', { name: 'Selected words' });
  for (const name of ['Bold', 'Italic', 'Strikethrough', 'Code', 'Link']) await expect(menu.getByRole('menuitem', { name, exact: true })).toBeEnabled();
  await menu.getByRole('menuitem', { name: 'Turn into', exact: true }).click();
  for (const name of ['Heading 1', 'Heading 2', 'Heading 3', 'Bulleted list', 'Numbered list', 'Task list', 'Quote']) await expect(menu.getByRole('menuitem', { name, exact: true })).toBeVisible();
  await menu.getByRole('menuitem', { name: 'Task list', exact: true }).click();
  await expect.poll(textOf).toBe('# Plan\n- [ ] Ship it soon');
});

test('in a narrow note the hint goes under the empty note’s placeholder, then beside the words, and gives way rather than spill out', async ({ page }) => {
  const { note } = await editNote(page, 'E2E Assist narrow', '', 280);
  const hint = page.locator('.lk-assist-hint');
  await expect(hint).toBeVisible();
  const inside = async () => {
    const [h, n] = [(await hint.boundingBox())!, (await note.boundingBox())!];
    return h.x >= n.x && h.x + h.width <= n.x + n.width && h.y + h.height <= n.y + n.height;
  };
  await expect.poll(inside).toBe(true);
  await page.keyboard.type('# Go');
  await expect(hint).toBeVisible();
  await expect.poll(inside).toBe(true);
  await page.keyboard.type(' live with the editor');
  await expect(hint).toBeHidden();
});

test('Help lists the writing keys', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Lanka menu' }).click();
  await page.getByRole('menuitem', { name: 'Help and shortcuts' }).click();
  const help = page.getByRole('dialog', { name: 'Help' });
  const writing = help.locator('section', { has: page.getByRole('heading', { name: 'Writing in a note' }) });
  await expect(writing).toContainText('Bold');
  await expect(writing).toContainText('/');
  await expect(writing).toContainText('Tab');
  await expect(writing).toContainText('Right-click');
});
