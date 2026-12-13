// Who you are in a hosted project (issue #25): Ann and Bea, each on their own engine, edit and comment on one hosted
// canvas; each sees the other by name, and what each writes carries their account on the host, not their engine's own id.

import { expect, test, type Page } from './test.ts';
import { addNote, ANN, BEA, pageAs, panelTab, sharedCanvas } from './people.ts';

/** The person's account id on the host (one host in the e2e run). */
const accountOf = async (page: Page) => ((await (await page.request.get('/api/accounts')).json()) as { accounts: { userId: string }[] }).accounts[0]!.userId;

const authorsOn = async (page: Page, canvasId: string) =>
  ((await (await page.request.get(`/api/canvases/${canvasId}/comments`)).json()) as { threads: { comments: { authorId: string; authorName: string; text: string }[] }[] }).threads.flatMap((t) => t.comments.map((c) => [c.text, c.authorId]));

async function comment(page: Page, note: string, text: string) {
  await page.getByRole('group', { name: `Note: ${note}` }).locator('.lk-node-title').click();
  await panelTab(page, 'Comments');
  const box = page.getByRole('region', { name: 'Comments' }).getByPlaceholder('Write a comment… @ to mention');
  await box.fill(text);
  await box.press('Enter');
}

const threadWith = (page: Page, text: string) => page.getByRole('region', { name: 'Comments' }).locator('.cm-comment').filter({ hasText: text });

test('Ann and Bea edit and comment on a hosted canvas: each sees the other’s name, and both write as their host accounts', async ({ browser }) => {
  test.setTimeout(90_000);
  const ann = await pageAs(browser, 'ann');
  const bea = await pageAs(browser, 'bea');
  await ann.goto('/');
  await bea.goto('/');
  const canvasId = await sharedCanvas(ann, bea, `E2E Project me ${Date.now()}`);
  const [annId, beaId] = await Promise.all([accountOf(ann), accountOf(bea)]);

  // The library names each of them in the project by their account
  for (const [page, id] of [[ann, annId], [bea, beaId]] as const) {
    const { canvases, projects } = (await (await page.request.get('/api/canvases')).json()) as { canvases: { id: string; projectId: string }[]; projects: { id: string; me?: { id: string } }[] };
    const projectId = canvases.find((c) => c.id === canvasId)!.projectId;
    expect(projects.find((p) => p.id === projectId)?.me?.id).toBe(id);
  }

  // Both edit: a note each, and each sees the other there by name (and not themselves)
  await ann.goto(`/c/${canvasId}`);
  await bea.goto(`/c/${canvasId}`);
  await addNote(ann, 'From Ann');
  await expect(bea.getByRole('group', { name: 'Note: From Ann' })).toBeVisible({ timeout: 15_000 });
  await addNote(bea, 'From Bea');
  await expect(ann.getByRole('group', { name: 'Note: From Bea' })).toBeVisible({ timeout: 15_000 });
  await expect(ann.locator(`.people .avatar[aria-label="${BEA.name}"]`)).toBeVisible({ timeout: 15_000 });
  await expect(bea.locator(`.people .avatar[aria-label="${ANN.name}"]`)).toBeVisible({ timeout: 15_000 });
  await expect(ann.locator(`.people .avatar[aria-label="${ANN.name}"]`)).toHaveCount(0);
  await expect(bea.locator(`.people .avatar[aria-label="${BEA.name}"]`)).toHaveCount(0);

  // Both comment on Bea's note
  await comment(ann, 'From Bea', 'Ann asks about this');
  await comment(bea, 'From Bea', 'Bea answers here');
  for (const page of [ann, bea]) {
    await expect(threadWith(page, 'Ann asks about this').locator('b')).toHaveText(ANN.name, { timeout: 15_000 });
    await expect(threadWith(page, 'Bea answers here').locator('b')).toHaveText(BEA.name, { timeout: 15_000 });
  }
  // Each edits only their own comment
  await expect(threadWith(ann, 'Ann asks about this').getByTitle('Edit')).toBeVisible();
  await expect(threadWith(ann, 'Bea answers here').getByTitle('Edit')).toHaveCount(0);
  await expect(threadWith(bea, 'Bea answers here').getByTitle('Edit')).toBeVisible();
  await expect(threadWith(bea, 'Ann asks about this').getByTitle('Edit')).toHaveCount(0);

  // Both engines hold the comments under the host accounts
  const expected = [
    ['Ann asks about this', annId],
    ['Bea answers here', beaId],
  ];
  for (const page of [ann, bea]) await expect.poll(async () => (await authorsOn(page, canvasId)).sort(), { timeout: 15_000 }).toEqual(expected);
});
