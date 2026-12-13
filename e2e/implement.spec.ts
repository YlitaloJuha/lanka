// Implement…: from a note's right-click menu or its Issue or branch dialog, in a project with a linked repo. The dialog says
// what the session needs before anything starts; Start opens a session in a terminal on this computer, or the prompt is there to copy.

import { expect, test, type Page } from './test.ts';
import { newCanvas, stateOf } from './people.ts';
import { ownRepo } from './git-kit.ts';
import { apiNote, tokenOf } from './web-kit.ts';

test.use({ storageState: stateOf('ann') });

const NEEDS = 'Claude Code needs this repository on your computer, or git access to clone it.';

/** A project of the test's own, linked to its own repo or not, on a new canvas with one note, which is then selected. */
async function canvasWithNote(page: Page, request: Parameters<typeof apiNote>[0], linked: boolean, title: string) {
  await page.goto('/');
  const auth = await tokenOf(page, 'E2E implement');
  const own = await ownRepo(page, request, title);
  if (linked) await own.link('github_pat_full');
  await page.reload();
  await newCanvas(page, title, own.name);
  const canvasId = /\/c\/([^/?#]+)/.exec(page.url())![1]!;
  const nodeId = await apiNote(request, auth, canvasId, '# Brake light\nIt lights when you brake.', { w: 420 });
  const note = page.getByRole('group', { name: /^Note: Brake light/ });
  await expect(note).toBeVisible();
  await page.waitForTimeout(450);
  return { canvasId, nodeId, note, own };
}

const rightClick = async (page: Page, words: string) => {
  await page.locator('.react-flow__node .lk-page .cm-content', { hasText: words }).first().waitFor();
  const spot = await page.evaluate((w) => {
    for (const md of document.querySelectorAll('.react-flow__node .lk-page .cm-content')) {
      const walker = document.createTreeWalker(md, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
        const at = n.data.indexOf(w);
        if (at < 0) continue;
        const r = document.createRange();
        r.setStart(n, at);
        r.setEnd(n, at + w.length);
        const b = r.getBoundingClientRect();
        return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
      }
    }
    throw new Error(`"${w}" not shown`);
  }, words);
  await page.mouse.click(spot.x, spot.y, { button: 'right' });
};

test('the dialog shows what it needs, offers Start, and gives the prompt to copy', async ({ page, request }) => {
  const { canvasId, nodeId, own } = await canvasWithNote(page, request, true, 'E2E Implement browser');
  await rightClick(page, 'It lights');
  await page.getByRole('menu', { name: 'This note' }).getByRole('menuitem', { name: 'Implement…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Implement “Brake light”' });
  await expect(dialog.getByText(NEEDS)).toBeVisible();
  await expect(dialog.getByText('It asks you before pushing and never merges.')).toBeVisible();
  await expect(dialog.getByText(`${own.repo} on GitHub`)).toBeVisible();
  await expect(dialog.locator('code').first()).toHaveText(/^brake-light.*-lk-|^brake-light/);
  await expect(dialog.getByRole('button', { name: 'Start Claude Code' })).toBeVisible();
  await dialog.locator('.impl-prompt summary').click();
  const prompt = dialog.locator('.impl-prompt pre');
  await expect(prompt).toBeVisible();
  await expect(prompt).toContainText('hard requirement');
  await expect(prompt).toContainText(`/c/${canvasId}?node=${nodeId}`);
  await expect(dialog.getByRole('button', { name: 'Copy the prompt' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test('Start Claude Code starts a session in a terminal (the stub claude on PATH; the test terminal opens no window)', async ({ page, request }) => {
  // Connected as far as the dialog knows: connecting for real would change Ann's engine for the other specs
  await page.route('**/api/claude/local', async (route) => route.fulfill({ json: { ...((await (await route.fetch()).json()) as object), connected: true } }));
  await canvasWithNote(page, request, true, 'E2E Implement start');
  await rightClick(page, 'It lights');
  await page.getByRole('menu', { name: 'This note' }).getByRole('menuitem', { name: 'Implement…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Implement “Brake light”' });
  const start = dialog.getByRole('button', { name: 'Start Claude Code' });
  await expect(start).toBeEnabled();
  const started = page.waitForResponse((r) => r.url().endsWith('/api/claude/local/implement'));
  await start.click();
  expect((await started).status()).toBe(200);
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.sr-only[aria-live="polite"]')).toHaveText('Claude Code is starting in a terminal');
});

test('picked words go along, and the Issue or branch dialog offers it too', async ({ page, request }) => {
  const { note } = await canvasWithNote(page, request, true, 'E2E Implement words');
  await note.locator('.lk-node-title').click();
  const box = await page.evaluate(() => {
    for (const md of document.querySelectorAll('.react-flow__node .lk-page .cm-content')) {
      const walker = document.createTreeWalker(md, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
        const at = n.data.indexOf('when you brake');
        if (at < 0) continue;
        const r = document.createRange();
        r.setStart(n, at);
        r.setEnd(n, at + 'when you brake'.length);
        const b = r.getBoundingClientRect();
        return { left: b.left, right: b.right, y: b.top + b.height / 2 };
      }
    }
    throw new Error('not shown');
  });
  await page.mouse.move(box.left, box.y);
  await page.mouse.down();
  await page.mouse.move(box.right, box.y, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe('when you brake');
  await page.mouse.click((box.left + box.right) / 2, box.y, { button: 'right' });
  await page.getByRole('menu', { name: 'Selected words' }).getByRole('menuitem', { name: 'Implement…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Implement “Brake light”' });
  await expect(dialog.locator('.impl-prompt pre')).toContainText('> when you brake');
  await dialog.getByRole('button', { name: 'Close', exact: true }).first().click();

  await page.evaluate(() => getSelection()?.removeAllRanges());
  await note.locator('.lk-node-title').click();
  await page.keyboard.press('s');
  const track = page.getByRole('dialog', { name: 'Track this note' });
  await track.getByRole('button', { name: 'Issue or branch…' }).click();
  await page.getByRole('dialog', { name: /^Issue and branch for/ }).getByRole('button', { name: 'Implement with Claude Code…' }).click();
  await expect(page.getByRole('dialog', { name: 'Implement “Brake light”' }).getByText(NEEDS)).toBeVisible();
});

test('never without a linked repo', async ({ page, request }) => {
  await canvasWithNote(page, request, false, 'E2E Implement no repo');
  await rightClick(page, 'It lights');
  const mine = page.getByRole('menu', { name: 'This note' });
  await expect(mine.getByRole('menuitem', { name: 'Explain this' })).toBeVisible();
  await expect(mine.getByRole('menuitem', { name: 'Implement…' })).toHaveCount(0);
});
