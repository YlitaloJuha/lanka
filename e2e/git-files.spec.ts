// Git files against the fake GitHub: no Files row until the project links a repo; then the state menu suggests the
// repo's paths as you type, takes a folder typed by hand, shows each file's last change and its page on GitHub, and the
// note's header counts them. An agent finds the spec for a file; a push after the item is done flags it. Tasks filters
// by a file or a folder, in the window and on the project page (`?file=`).

import type { APIRequestContext, Browser, Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { newCanvas, ownAgent, pageAs, panelTab, clickCanvas } from './people.ts';
import { ownRepo } from './git-kit.ts';

const FILTERED = { 'FF board': 'src/board.ts', 'FF folder': 'src/board/', 'FF inner': 'src/board/filters.ts', 'FF guide': 'docs/Board guide.md' };
const EVERY = [...Object.keys(FILTERED), 'FF plain'];
const IN_BOARD = ['FF folder', 'FF inner'];

/** A project of the test's own without a repo yet; a new canvas in it, with one planned note and an agent's token. */
async function filterCanvas(browser: Browser, request: APIRequestContext, title: string) {
  const ann = await pageAs(browser, 'ann');
  await ann.goto('/');
  const own = await ownRepo(ann, request, title);
  const team = own.project;
  const { auth } = await ownAgent(ann, 'E2E file filter');
  await ann.reload();
  await newCanvas(ann, title, own.name);
  const canvasId = /\/c\/([^/?#]+)/.exec(ann.url())![1]!;
  const add = async (name: string, files?: string[]) => {
    const { id } = (await (await request.post(`/api/v1/canvases/${canvasId}/notes`, { headers: auth, data: { text: `# ${name}\nText.`, x: 0, y: EVERY.indexOf(name) * 200 } })).json()) as { id: string };
    expect((await request.patch(`/api/v1/canvases/${canvasId}/notes/${id}`, { headers: auth, data: { state: 'planned', ...(files ? { files } : {}) } })).status()).toBe(200);
  };
  await add('FF plain');
  return {
    ann,
    team,
    canvasId,
    link: async () => {
      await own.link('github_pat_full');
      for (const [name, file] of Object.entries(FILTERED)) await add(name, [file]);
    },
    done: async () => {
      await own.unlink();
      await ann.evaluate((c) => fetch(`/api/canvases/${c}`, { method: 'DELETE' }), canvasId);
    },
  };
}

/** The window's rows, or the project page's: other specs' canvases may share the page, so only ours count. */
const rowsIn = (page: Page, rows: string) => async () => (await page.locator(rows).allInnerTexts()).map((t) => t.trim()).filter((t) => EVERY.includes(t)).sort();

test('link repo files to a note, find its spec from a file, and see a change after done', async ({ browser, request, baseURL }) => {
  const ann = await pageAs(browser, 'ann');
  await ann.goto('/');
  const own = await ownRepo(ann, request, 'Git files');
  const team = own.project;
  const { auth } = await ownAgent(ann, 'E2E files');
  await ann.reload();
  await newCanvas(ann, 'E2E Files', own.name);
  const canvasId = /\/c\/([^/?#]+)/.exec(ann.url())![1]!;
  const { id: board } = (await (await request.post(`/api/v1/canvases/${canvasId}/notes`, { headers: auth, data: { text: '# Board\nThe board and its filters.', x: 0, y: 0 } })).json()) as { id: string };
  await request.patch(`/api/v1/canvases/${canvasId}/notes/${board}`, { headers: auth, data: { state: 'planned' } });
  const note = ann.getByRole('group', { name: /^Note: Board/ });
  const menu = ann.getByRole('dialog', { name: 'Track this note' });
  const openMenu = async () => {
    await note.locator('.lk-node-title').click();
    await ann.keyboard.press('s');
    await expect(menu).toBeVisible();
    const more = menu.getByText('Priority, estimate and more');
    if (!(await menu.locator('details.lk-plan[open]').count())) await more.click();
  };
  const closeMenu = () =>
    expect(async () => {
      await ann.keyboard.press('Escape');
      await expect(menu).toHaveCount(0, { timeout: 500 });
    }).toPass();

  // No linked repo: no Files row
  await openMenu();
  await expect(menu.getByText('Priority', { exact: true })).toBeVisible();
  await expect(menu.getByRole('combobox', { name: 'Add a file or folder' })).toHaveCount(0);
  await closeMenu();

  await own.link('github_pat_full');
  await ann.reload();

  // Suggestions as you type; a picked path becomes a row with its last change and its page on GitHub
  await openMenu();
  const field = menu.getByRole('combobox', { name: 'Add a file or folder' });
  await field.fill('board');
  const options = ann.getByRole('listbox', { name: 'Paths in the repository' });
  await expect(options.getByRole('option')).toHaveText(['docs/Board guide.md', 'src/board.ts', 'src/board/', 'src/board/filters.ts']);
  await options.getByRole('option', { name: 'docs/Board guide.md' }).click();
  const guide = menu.locator('.lk-plan-file').filter({ hasText: 'Board guide.md' });
  await expect(guide.getByRole('link')).toHaveAttribute('href', `${own.html}/blob/main/docs/Board%20guide.md`);
  await expect(guide.getByRole('link')).toHaveAttribute('aria-label', /last changed .* by Ann Admin: Write the board guide/);

  // A folder typed by hand; a path that isn't one is refused
  await field.fill('../secrets');
  await field.press('Enter');
  await expect(menu.getByRole('status').filter({ hasText: "That isn't a path in the repository" })).toBeVisible();
  await field.fill('src/board/');
  await field.press('Enter');
  await expect(menu.locator('.lk-plan-file').filter({ hasText: 'board/' }).getByRole('link')).toHaveAttribute('href', `${own.html}/tree/main/src/board`);
  await closeMenu();

  // The header counts them; the file is in canvas.json, and agents find the spec for a file in the folder
  await expect(note.locator('.lk-files-chip')).toHaveText('2');
  await expect(note.locator('.lk-files-chip')).toHaveAttribute('aria-label', '2 repo files: docs/Board guide.md, src/board/');
  const found = async (file: string) => ((await (await request.get(`/api/v1/items?file=${encodeURIComponent(file)}`, { headers: auth })).json()) as { items: { label: string }[] }).items.map((i) => i.label);
  await expect.poll(() => found('src/board/filters.ts')).toEqual(['Board']);
  expect(await found('src/elsewhere.ts')).toEqual([]);

  // Done, then a push changes a file in the folder: the header and Tasks say so
  await openMenu();
  await menu.getByRole('radio', { name: 'Done' }).click();
  await closeMenu();
  await expect.poll(async () => ((await (await request.get(`/api/v1/items?canvas=${canvasId}`, { headers: auth })).json()) as { items: { state?: string }[] }).items[0]?.state).toBe('done');
  await ann.waitForTimeout(1100);
  await own.fake('file', { path: 'src/board/filters.ts', push: 1 }, 'export const filters = ["state"];\n');
  await ann.request.post(`/api/projects/${team}/repo/refresh`, { headers: { origin: baseURL! } });
  await expect(note.locator('.lk-files-chip')).toHaveClass(/is-changed/, { timeout: 15_000 });
  await expect(note.locator('.lk-files-chip')).toHaveAttribute('aria-label', /changed after done: src\/board\//);
  await clickCanvas(ann);
  await panelTab(ann, 'Tasks');
  const row = ann.getByRole('region', { name: 'Tasks', exact: true }).locator('.ft-item').filter({ hasText: 'Board' });
  await expect(row.locator('.lk-drift')).toHaveText('File changed after done: src/board/');
  await openMenu();
  await expect(menu.locator('.lk-plan-file.is-changed')).toHaveText(/src\/board\//);
  await closeMenu();

  await own.unlink();
  await ann.evaluate((c) => fetch(`/api/canvases/${c}`, { method: 'DELETE' }), canvasId);
  await ann.context().close();
});

test('filter the Tasks window by a repo file or folder', async ({ browser, request }) => {
  const { ann, link, done } = await filterCanvas(browser, request, 'E2E File filter window');
  const features = ann.getByRole('region', { name: 'Tasks', exact: true });
  const field = features.getByRole('combobox', { name: 'Filter by file or folder' });
  const rows = rowsIn(ann, '.ft-row b');
  await clickCanvas(ann);
  await panelTab(ann, 'Tasks');
  await expect.poll(rows).toEqual(['FF plain']);

  // No linked repo: no filter
  await expect(field).toHaveCount(0);

  await link();
  await ann.reload();
  await expect.poll(rows).toEqual([...EVERY].sort());

  // A file from the suggestions: the item that names it, and the one naming the folder that holds it; the tabs follow
  await field.fill('filters');
  await features.getByRole('listbox', { name: 'Paths in the repository' }).getByRole('option', { name: 'src/board/filters.ts' }).click();
  const clear = features.getByRole('button', { name: /^Clear the file filter: / });
  await expect(clear).toHaveAccessibleName('Clear the file filter: src/board/filters.ts');
  await expect(clear).toBeFocused();
  await expect.poll(rows).toEqual(IN_BOARD);
  await expect(features.getByRole('tab', { name: /^All/ })).toContainText('2');

  // One click clears it, and the field takes the focus without covering the list
  await clear.click();
  await expect(field).toBeFocused();
  await expect(features.getByRole('listbox')).toHaveCount(0);
  await expect.poll(rows).toEqual([...EVERY].sort());

  // A folder typed by hand: what names it and the files in it; src/board.ts isn't in src/board/
  await field.fill('src/board/');
  await field.press('Enter');
  await expect(clear).toHaveAccessibleName('Clear the file filter: src/board/');
  await expect.poll(rows).toEqual(IN_BOARD);

  // Other filters may be what hides them, and it says so
  await features.getByRole('tab', { name: /^Late/ }).click();
  await expect(features.getByRole('status').filter({ hasText: 'Items about src/board/ exist, but your other filters hide them.' })).toBeVisible();
  await features.getByRole('tab', { name: /^All/ }).click();
  await clear.click();

  // A path no item names says so, with the way out; a path that can't be one is refused
  await field.fill('../secrets');
  await field.press('Enter');
  await expect(features.getByRole('status').filter({ hasText: "That isn't a path in the repository" })).toBeVisible();
  await field.fill('src/elsewhere.ts');
  await field.press('Enter');
  await expect(features.getByRole('status').filter({ hasText: 'No item on this canvas is about src/elsewhere.ts or a folder holding it.' })).toBeVisible();
  await expect.poll(rows).toEqual([]);
  await features.getByRole('button', { name: 'Clear the file filter', exact: true }).click();
  await expect.poll(rows).toEqual([...EVERY].sort());

  await done();
});

test('filter the project Overview page by a repo file or folder, kept in its address', async ({ browser, request }) => {
  const { ann, team, link, done } = await filterCanvas(browser, request, 'E2E File filter page');
  const page = `/p/${team}/features`;
  const field = ann.getByRole('combobox', { name: 'Filter by file or folder' });
  const clear = ann.getByRole('button', { name: /^Clear the file filter: / });
  const rows = rowsIn(ann, '.pp-file b');

  // No linked repo: no filter, and an address can't set one
  await ann.goto(`${page}?file=src%2Felsewhere.ts`);
  await expect.poll(rows).toEqual(['FF plain']);
  await expect(field).toHaveCount(0);
  await expect(clear).toHaveCount(0);

  await link();
  await ann.goto(page);
  await expect.poll(rows).toEqual([...EVERY].sort());

  // A folder from the suggestions goes into the address, and a reload keeps it
  await field.fill('src/board');
  await ann.getByRole('listbox', { name: 'Paths in the repository' }).getByRole('option', { name: 'src/board/', exact: true }).click();
  await expect(ann).toHaveURL(/[?&]file=src%2Fboard%2F(&|$)/);
  await expect(clear).toHaveAccessibleName('Clear the file filter: src/board/');
  await expect.poll(rows).toEqual(IN_BOARD);
  await ann.reload();
  await expect(clear).toHaveAccessibleName('Clear the file filter: src/board/');
  await expect.poll(rows).toEqual(IN_BOARD);

  // Clearing takes it out of the address
  await clear.click();
  await expect(ann).not.toHaveURL(/file=/);
  await expect(field).toBeFocused();
  await expect.poll(rows).toEqual([...EVERY].sort());

  // A file named in an address: the item naming it, and the one naming its folder
  await ann.goto(`${page}?file=${encodeURIComponent('src/board/filters.ts')}`);
  await expect(clear).toHaveAccessibleName('Clear the file filter: src/board/filters.ts');
  await expect.poll(rows).toEqual(IN_BOARD);

  // An address that isn't a path filters nothing
  await ann.goto(`${page}?file=${encodeURIComponent('../etc')}`);
  await expect.poll(rows).toEqual([...EVERY].sort());
  await expect(clear).toHaveCount(0);

  // Nothing about it: says so in every view, with the way out
  await ann.goto(`${page}?file=${encodeURIComponent('src/elsewhere/')}`);
  const none = ann.getByRole('status').filter({ hasText: 'No item in this project is about src/elsewhere/ or anything in it.' });
  await expect(none).toBeVisible();
  await ann.getByRole('button', { name: 'Kanban', exact: true }).click();
  await expect(none).toBeVisible();
  await ann.getByRole('button', { name: 'Timeline', exact: true }).click();
  await expect(none).toBeVisible();
  await ann.getByRole('button', { name: 'Clear the file filter', exact: true }).click();
  await expect(ann).not.toHaveURL(/file=/);
  await expect(none).toHaveCount(0);

  await done();
});
