// Tables edited while shown formatted (editor/tables.ts, TableMenu.tsx): cells take typing in place, Tab and Enter move
// between them, the row and column controls change the Markdown (aligned tables stay aligned), and two people edit one
// table through the host.

import type { Locator } from '@playwright/test';
import { expect, test, type Page } from './test.ts';
import { ownAgent, pageAs, sharedCanvas, stateOf } from './people.ts';
import { apiNote } from './web-kit.ts';

test.use({ storageState: stateOf('ann') });

const editor = (page: Page) => page.locator('.cm-editor.lk-live .cm-content[contenteditable="true"]');
const cell = (scope: Page | Locator, words: string) => scope.locator('.cm-lk-td').filter({ hasText: new RegExp(`^\\s*${words.replace(/[|\\^$*+?.()[\]{}]/g, '\\$&')}\\s*$`) }).first();

/** A canvas with one note of `text`, and a way to read its Markdown. */
async function noteOf(page: Page, title: string, text: string) {
  await page.goto('/');
  const { auth } = await ownAgent(page, `E2E tables ${title}`);
  const { id: projectId } = ((await (await page.request.get('/api/projects')).json()) as { projects: { id: string; name: string }[] }).projects.find((p) => p.name === 'Personal')!;
  const made = await page.request.post('/api/canvases', { data: { title, projectId } });
  const { id: canvasId } = (await made.json()) as { id: string };
  const noteId = await apiNote(page.request, auth, canvasId, text, { x: 0, y: 0, w: 560 });
  await page.goto(`/c/${canvasId}`);
  await expect(page.locator('.react-flow')).toBeVisible();
  const textOf = async () => ((await (await page.request.get(`/api/v1/canvases/${canvasId}`, { headers: auth })).json()) as { notes: { id: string; text: string }[] }).notes.find((n) => n.id === noteId)!.text;
  return { textOf, note: page.locator(`.react-flow__node[data-id="${noteId}"]`) };
}

async function edit(page: Page, note: Locator) {
  await note.locator('.lk-node-title').click();
  await page.keyboard.press('Enter');
  await expect(editor(page)).toBeFocused();
}

/** The caret after a cell's words: a click in its right padding. */
async function intoEnd(target: Locator) {
  const box = (await target.boundingBox())!;
  await target.click({ position: { x: box.width - 3, y: box.height / 2 } });
}

test('a table’s cells edit in place, with their formatting; Tab, Shift+Tab and Enter move between them', async ({ page }) => {
  const { textOf, note } = await noteOf(page, 'E2E Table cells', 'Intro\n\n| Feature | Syntax |\n|---|---|\n| Bold | **x** |\n| Math | !(1+1) |\n\nThe end.');
  await edit(page, note);
  // Shown as a table, its pipes and delimiter hidden, with the caret in the note
  await expect(editor(page).locator('.cm-lk-tr')).toHaveCount(3);
  await expect(cell(page, 'x').locator('.cm-lk-strong')).toHaveText('x');
  await expect(editor(page).locator('.cm-lk-td .lk-math')).toHaveText('1+1 = 2');

  await intoEnd(cell(page, 'Bold'));
  await page.keyboard.type(' text');
  await expect.poll(textOf).toContain('| Bold text | **x** |');
  await expect(editor(page).locator('.cm-lk-tr')).toHaveCount(3);

  await page.keyboard.press('Tab');
  await page.keyboard.type(' y');
  await expect.poll(textOf).toContain('| Bold text | **x** y |');
  await page.keyboard.press('Enter');
  await page.keyboard.type(' ok');
  await expect.poll(textOf).toContain('| Math | !(1+1) ok |');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.type('s');
  await expect.poll(textOf).toContain('| Maths | !(1+1) ok |');

  // Tab from the last cell adds a row; a pipe typed is a word
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.type('New|row');
  await expect.poll(textOf).toContain('| New\\|row |  |\n\nThe end.');
  await expect(editor(page).locator('.cm-lk-tr')).toHaveCount(4);
  // Backspace past a cell's start leaves the pipes alone
  for (let i = 0; i < 12; i++) await page.keyboard.press('Backspace');
  await expect.poll(textOf).toContain('| Maths | !(1+1) ok |\n| |  |\n\nThe end.');
});

test('rows and columns: insert, delete, move and align from the controls; an aligned table stays aligned; undo', async ({ page }) => {
  const table = ['| Feature   | Works |', '| --------- | ----- |', '| Bold      | yes   |', '| Highlight | yes   |'].join('\n');
  const { textOf, note } = await noteOf(page, 'E2E Table controls', `${table}\n\nAfter.`);
  await edit(page, note);

  await cell(page, 'Bold').hover();
  await page.getByRole('button', { name: 'Row 1 options' }).click();
  await page.getByRole('menu', { name: 'Row 1' }).getByRole('menuitem', { name: 'Insert row below' }).click();
  await page.keyboard.type('Mid');
  await expect.poll(textOf).toContain('| Bold      | yes   |\n| Mid       |       |\n| Highlight | yes   |');

  await cell(page, 'Mid').click({ button: 'right' });
  await page.getByRole('menu', { name: 'Table cell' }).getByRole('menuitem', { name: 'Move row down' }).click();
  await expect.poll(textOf).toContain('| Highlight | yes   |\n| Mid       |       |');
  await cell(page, 'Mid').click({ button: 'right' });
  await page.getByRole('menu', { name: 'Table cell' }).getByRole('menuitem', { name: 'Delete row' }).click();
  await expect.poll(textOf).toBe(`${table}\n\nAfter.`);

  await cell(page, 'Works').hover();
  await page.getByRole('button', { name: 'Add a column' }).click();
  await page.keyboard.type('Note');
  await expect.poll(textOf).toContain('| Feature   | Works | Note |\n| --------- | ----- | ---- |\n| Bold      | yes   |      |');

  await cell(page, 'Works').hover();
  await page.getByRole('button', { name: 'Column “Works” options' }).click();
  await page.getByRole('menu', { name: 'Column “Works”' }).getByRole('menuitemradio', { name: 'Align centre' }).click();
  await expect.poll(textOf).toContain('| --------- | :---: | ---- |');
  await expect(cell(page, 'yes')).toHaveClass(/is-center/);

  await cell(page, 'Note').hover();
  await page.getByRole('button', { name: 'Column “Note” options' }).click();
  await page.getByRole('menu', { name: 'Column “Note”' }).getByRole('menuitem', { name: 'Delete column' }).click();
  await expect.poll(textOf).toContain('| Feature   | Works |\n| --------- | :---: |');
  // One step back brings the column again
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(textOf).toContain('| Feature   | Works | Note |');

  // Shown, not edited: no controls
  await page.keyboard.press('Escape');
  await expect(editor(page)).toHaveCount(0);
  await cell(note, 'Bold').hover();
  await expect(page.getByRole('button', { name: /^(Row \d+|Header row|Column .*) options$/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add a row' })).toHaveCount(0);
});

test('a click in any column of a table puts the caret in that cell', async ({ page }) => {
  test.slow();
  const tables = [
    '| Status | Proposed |\n|---|---|\n| Decide by | 2026-12-10 |\n| Deciders | Ann, Bea |',
    '| Item | Owner | State |\n|---|---|---|\n| Menu | Ann | open |\n| Table | Bea | done |',
    // Empty cells: a caret before their pipe would be drawn in the next cell
    '| Status | Proposed | |\n|---|---|---|\n| Decide by | 2026-12-10 | |\n| Deciders | | Ann, Bea and a few more words to wrap the cell |',
    '| | | |\n|---|---|---|\n| Status | Proposed | x |\n| Decide by | | y |',
  ];
  for (const [n, table] of tables.entries()) {
    const { textOf, note } = await noteOf(page, `E2E Table columns ${n}`, `Intro\n\n${table}\n\nThe end.`);
    await edit(page, note);
    const rows = table.split('\n').filter((_, i) => i !== 1);
    for (const [r, line] of rows.entries()) {
      for (let c = 0; c < line.split('|').length - 2; c++) {
        const target = editor(page).locator(`.cm-lk-td[data-row="${r}"][data-col="${c}"]`).first();
        for (const at of [() => 3, (w: number) => w / 2, (w: number) => w - 3]) {
          // Measured afresh: the table redraws after each edit
          const box = (await target.boundingBox())!;
          const x = at(box.width);
          await page.mouse.click(box.x + x, box.y + box.height / 2);
          await page.keyboard.type('Z');
          await expect.poll(async () => (await textOf()).split('\n').filter((l) => l.startsWith('|') && !l.startsWith('|---'))[r]!.split('|')[c + 1], { message: `row ${r} column ${c} at ${x}` }).toContain('Z');
          await page.keyboard.press('Backspace');
          await expect.poll(async () => (await textOf()).replace(/ +/g, ' ')).toContain(table.replace(/ +/g, ' '));
        }
      }
    }
  }
});

test('two people edit one table through the host', async ({ browser }) => {
  test.setTimeout(90_000);
  const ann = await pageAs(browser, 'ann');
  const bea = await pageAs(browser, 'bea');
  await ann.goto('/');
  await bea.goto('/');
  const tag = Date.now().toString(36);
  const { auth } = await ownAgent(ann, `E2E table together ${tag}`);
  const canvasId = await sharedCanvas(ann, bea, `E2E Table together ${tag}`);
  const noteId = await apiNote(ann.request, auth, canvasId, 'Plan\n\n| Step | Owner |\n|---|---|\n| Pay | Ann |', { x: 40, y: 120, w: 520 });
  const textOf = async () => ((await (await ann.request.get(`/api/v1/canvases/${canvasId}`, { headers: auth })).json()) as { notes: { id: string; text: string }[] }).notes.find((n) => n.id === noteId)!.text;
  await ann.goto(`/c/${canvasId}`);
  await bea.goto(`/c/${canvasId}`);
  const annNote = ann.locator(`.react-flow__node[data-id="${noteId}"]`);
  const beaNote = bea.locator(`.react-flow__node[data-id="${noteId}"]`);
  await expect(cell(beaNote, 'Pay')).toBeVisible({ timeout: 15_000 });

  // Ann writes in a cell; Bea's table shows it
  await edit(ann, annNote);
  await intoEnd(cell(ann, 'Pay'));
  await ann.keyboard.type(' now');
  await expect.poll(textOf, { timeout: 15_000 }).toContain('| Pay now | Ann |');
  await expect(cell(beaNote, 'Pay now')).toBeVisible({ timeout: 15_000 });
  await ann.keyboard.press('Escape');
  await expect(editor(ann)).toHaveCount(0);

  // Bea adds a row and fills it; Ann's table grows, and the Markdown is one table
  await edit(bea, beaNote);
  await cell(bea, 'Ann').hover();
  await bea.getByRole('button', { name: 'Add a row' }).click();
  await bea.keyboard.type('Ship');
  await bea.keyboard.press('Tab');
  await bea.keyboard.type('Bea');
  await expect(cell(annNote, 'Ship')).toBeVisible({ timeout: 15_000 });
  await expect(cell(annNote, 'Bea')).toBeVisible();
  await expect(annNote.locator('.cm-lk-tr')).toHaveCount(3);
  await expect.poll(textOf, { timeout: 15_000 }).toContain('| Pay now | Ann |\n| Ship | Bea |');
});
