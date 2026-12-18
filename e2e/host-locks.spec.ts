import { expect, test, type Page } from './test.ts';
import { addNote, line, pageAs, sharedCanvas } from './people.ts';

const editor = (page: Page) => page.locator('.cm-content[contenteditable="true"]');
const peer = (page: Page) => page.locator('.lk-node.is-peer-editing');

async function together(ann: Page, bea: Page) {
  const id = await sharedCanvas(ann, bea, 'E2E Shared locks');
  await ann.goto(`/c/${id}`);
  await addNote(ann, 'Shared note');
  await bea.goto(`/c/${id}`);
  await expect(bea.getByText('Shared note', { exact: true }).first()).toBeVisible({ timeout: 15_000 });
}

const edit = (page: Page) => page.locator('.cm-line').filter({ hasText: 'Shared note' }).first().click();

test('a hosted note has one editor across engines and can be handed over', async ({ browser }) => {
  const ann = await pageAs(browser, 'ann');
  const bea = await pageAs(browser, 'bea');
  await together(ann, bea);
  await edit(ann);
  await expect(editor(ann)).toBeFocused();
  await expect(peer(bea)).toBeVisible();
  await edit(bea);
  await expect(bea.getByText(/Ann Admin is editing/)).toBeVisible();
  await expect(editor(bea)).toHaveCount(0);
  await bea.getByRole('button', { name: 'Ask to take over' }).click();
  await ann.getByRole('button', { name: 'Hand over' }).click();
  await expect(editor(ann)).toHaveCount(0);
  await expect(editor(bea)).toBeFocused();
  await expect(peer(ann)).toBeVisible();
  await bea.close();
  await expect(peer(ann)).toHaveCount(0);
});

test('offline editing continues and an existing hosted lock wins on reconnect', async ({ browser }) => {
  const ann = await pageAs(browser, 'ann');
  const bea = await pageAs(browser, 'bea');
  await together(ann, bea);
  await edit(bea);
  await expect(peer(ann)).toBeVisible();
  await line.cut();
  try {
    await expect(peer(ann)).toHaveCount(0, { timeout: 15_000 });
    await expect(editor(bea)).toBeFocused();
    await bea.keyboard.press('End');
    await bea.keyboard.type(' offline');
    await edit(ann);
    await expect(editor(ann)).toBeFocused();
  } finally {
    await line.mend();
  }
  await expect(bea.getByText(/Ann Admin is editing/)).toBeVisible({ timeout: 30_000 });
  await expect(editor(bea)).toHaveCount(0);
  await expect(editor(ann)).toContainText('offline');
});

test('typing during a contested claim stays out of the note if the host denies it', async ({ browser }) => {
  const ann = await pageAs(browser, 'ann');
  const bea = await pageAs(browser, 'bea');
  let delay = false;
  const delayed: (() => void)[] = [];
  await bea.routeWebSocket(/\/collab/, (ws) => {
    const server = ws.connectToServer();
    server.onMessage((data) => {
      const text = data.toString();
      if (delay && (text.includes('"t":"locks"') || text.includes('"t":"denied"'))) delayed.push(() => ws.send(data));
      else ws.send(data);
    });
  });
  await together(ann, bea);
  delay = true;
  await edit(ann);
  await expect(editor(ann)).toBeFocused();
  await expect.poll(() => delayed.length).toBeGreaterThan(0);
  await edit(bea);
  await bea.keyboard.type('UNSENT');
  await expect(editor(bea)).toHaveCount(0);
  await expect.poll(() => delayed.length).toBeGreaterThan(1);
  delay = false;
  for (const deliver of delayed) deliver();
  await expect(bea.getByText(/Ann Admin is editing/)).toBeVisible();
  await expect(bea.getByRole('button', { name: 'Unlock', exact: true })).toHaveCount(0);
  await ann.keyboard.press('Escape');
  await expect(peer(bea)).toHaveCount(0);
  await edit(bea);
  await expect(editor(bea)).toBeFocused();
  await expect(editor(bea)).toHaveText('Shared note');
  await expect(peer(ann)).toBeVisible();
  await edit(ann);
  await ann.getByRole('button', { name: 'Unlock', exact: true }).click();
  await expect(editor(ann)).toBeFocused();
  await expect(editor(bea)).toHaveCount(0);
  await expect(editor(ann)).toHaveText('Shared note');
});
