import { expect, test } from './test.ts';
import { stateOf } from './people.ts';
import { apiCanvas, apiNote, tokenOf } from './web-kit.ts';

test.use({ storageState: stateOf('ann') });

test('large canvases show words before all editors mount and keep the last note searchable', async ({ page, request }) => {
  await page.goto('/');
  const auth = await tokenOf(page, 'E2E large canvas');
  const id = await apiCanvas(request, auth, 'Progressive loading');
  const count = 84;
  for (let i = 0; i < count; i++) {
    await apiNote(request, auth, id, `Release item ${i}\n\n**Details**`, { x: (i % 12) * 500, y: Math.floor(i / 12) * 300 });
  }

  // Observe the first render even when the machine finishes mounting before Playwright can poll.
  await page.addInitScript(() => {
    const observer = new MutationObserver(() => {
      if (document.querySelector('.lk-page-deferred')?.textContent?.includes('Release item')) {
        performance.mark('words-before-editors');
        observer.disconnect();
      }
    });
    observer.observe(document, { childList: true, subtree: true });
  });
  await page.goto(`/c/${id}`);
  await expect(page.locator('.react-flow__node .cm-editor')).toHaveCount(count);
  expect(await page.evaluate(() => performance.getEntriesByName('words-before-editors').length)).toBe(1);
  await expect(page.locator('.lk-page-deferred')).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+f');
  await page.getByLabel('Find in canvas', { exact: true }).fill('Release item 83');
  await expect(page.locator('.lk-find-count')).toHaveText('1 / 1');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('group', { name: /Note: Release item 83/ }).locator('strong')).toHaveText('Details');
});

test('Windows desktop isolates the moving grid even without window blur', async ({ page, request }) => {
  await page.goto('/');
  const id = await apiCanvas(request, await tokenOf(page, 'E2E Windows grid'), 'Windows grid');
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'platform', { value: 'Win32' });
    Object.defineProperty(window, 'lankaApp', { value: { isApp: true } });
  });
  await page.goto(`/c/${id}`);
  await expect(page.locator('.lk-canvas .react-flow__background')).toHaveCSS('will-change', 'transform');
});
