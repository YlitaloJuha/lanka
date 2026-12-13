// Linear-style data polish: the label picker (focused on its search, a stable order, Enter toggles, a label made from
// the search) and one assignee per task.

import { expect, test, type Page } from './test.ts';
import { addNote, pageAs, sharedCanvas, stateOf } from './people.ts';
import { apiCanvas, apiNote, apiTrack, tokenOf } from './web-kit.ts';

const openTrack = async (page: Page, note: string) => {
  await page.getByRole('group', { name: new RegExp(`^Note: ${note}`) }).locator('.lk-node-title').click();
  await page.keyboard.press('s');
  const menu = page.getByRole('dialog', { name: 'Track this note' });
  await expect(menu).toBeVisible();
  return menu;
};

test.describe('the label picker', () => {
  test.use({ storageState: stateOf('ann') });

  test('opens on its search, keeps its order as you pick, toggles with Enter and makes a label from the search', async ({ page, request }) => {
    await page.goto('/');
    const auth = await tokenOf(page, 'E2E labels');
    // A project of its own: the picker offers every label its project uses
    const made = await page.request.post('/api/projects', { data: { name: `E2E Labels ${Date.now()}` } });
    const { id: projectId } = (await made.json()) as { id: string };
    const id = await apiCanvas(request, auth, 'E2E Label picker', undefined, projectId);
    const other = await apiNote(request, auth, id, 'Checkout', { x: 0, y: 0, w: 300 });
    await apiTrack(request, auth, id, other, { state: 'planned', labels: ['zeta', 'api'] });
    const mine = await apiNote(request, auth, id, 'Receipts', { x: 400, y: 0, w: 300 });
    await apiTrack(request, auth, id, mine, { state: 'planned', labels: ['billing'] });
    await page.goto(`/c/${id}`);

    const menu = await openTrack(page, 'Receipts');
    // Open already: the item has a label
    await menu.getByRole('button', { name: 'Edit labels' }).click();
    const search = menu.getByRole('combobox', { name: 'Search labels' });
    await expect(search).toBeFocused();
    const list = menu.getByRole('listbox', { name: 'Labels' });
    const names = () => list.getByRole('option').allTextContents();
    const picked = (name: string) => list.getByRole('option', { name, exact: true });
    await expect.poll(names).toEqual(['api', 'billing', 'zeta']);
    await expect(picked('billing')).toHaveAttribute('aria-selected', 'true');

    // Typing filters; Enter toggles the first match
    await search.fill('ze');
    await expect.poll(names).toEqual(['zeta', 'Create label ze']);
    await search.press('Enter');
    await expect(picked('zeta')).toHaveAttribute('aria-selected', 'true');
    await search.fill('');
    await expect.poll(names).toEqual(['api', 'billing', 'zeta']);

    // Picking and unpicking move no row
    await search.press('Enter');
    await expect(picked('api')).toHaveAttribute('aria-selected', 'true');
    await search.press('ArrowDown');
    await search.press('Enter');
    await expect(picked('billing')).toHaveAttribute('aria-selected', 'false');
    await expect.poll(names).toEqual(['api', 'billing', 'zeta']);

    // A search no label matches becomes one
    await search.fill('Ops');
    await expect.poll(names).toEqual(['Create label Ops']);
    await search.press('Enter');
    await expect(search).toHaveValue('');
    await expect.poll(names).toEqual(['api', 'billing', 'Ops', 'zeta']);
    await expect(picked('Ops')).toHaveAttribute('aria-selected', 'true');

    // Esc closes the picker, not the menu; the item has the labels in the order they were picked
    await search.press('Escape');
    await expect(list).toHaveCount(0);
    await expect(menu.getByRole('button', { name: 'Edit labels' })).toBeFocused();
    await expect(menu).toBeVisible();
    type Note = { id: string; labels?: string[] };
    await expect
      .poll(async () => ((await (await request.get(`/api/v1/canvases/${id}`, { headers: auth })).json()) as { notes: Note[] }).notes.find((n) => n.id === mine)?.labels)
      .toEqual(['zeta', 'api', 'Ops']);
  });
});

test('a task has one assignee', async ({ browser }) => {
  test.setTimeout(120_000);
  const ann = await pageAs(browser, 'ann');
  const bea = await pageAs(browser, 'bea');
  await ann.goto('/');
  await bea.goto('/');
  const title = `E2E Assignee ${Date.now()}`;
  const canvasId = await sharedCanvas(ann, bea, title);

  // One assignee: one row, and choosing again replaces whoever it is
  await ann.goto(`/c/${canvasId}`);
  await addNote(ann, 'Ship the API');
  const menu = await openTrack(ann, 'Ship the API');
  await menu.getByRole('radio', { name: 'Planned' }).click();
  await menu.getByRole('button', { name: 'Assign to me' }).click();
  const chosen = menu.getByRole('button', { name: 'Assignee: Ann Admin. Choose another' });
  await expect(chosen).toBeVisible();
  await expect(menu.getByRole('button', { name: 'Assign to me' })).toHaveCount(0);
  await chosen.click();
  const another = menu.getByRole('combobox', { name: 'Another assignee' });
  await expect(another).toBeFocused();
  await another.pressSequentially('Ann');
  await another.press('Enter');
  await expect(menu.getByRole('button', { name: /^Assignee: / })).toHaveCount(1);
  await expect(async () => {
    await ann.keyboard.press('Escape');
    await expect(menu).toHaveCount(0, { timeout: 500 });
  }).toPass();
  const note = ann.getByRole('group', { name: /^Note: Ship the API/ });
  await expect(note.getByRole('button', { name: /^Assignee: / })).toHaveCount(1);
  await expect(note.getByRole('button', { name: 'Assignee: Ann Admin' })).toBeVisible();

  // Bea sees the one assignee
  await bea.goto(`/c/${canvasId}`);
  const hers = bea.getByRole('group', { name: /^Note: Ship the API/ });
  await expect(hers.getByRole('button', { name: 'Assignee: Ann Admin' })).toBeVisible({ timeout: 15_000 });
  await expect(hers.getByRole('button', { name: /^Assignee: / })).toHaveCount(1);
});
