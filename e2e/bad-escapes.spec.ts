// A broken percent escape in a link or an address shows nothing for it, instead of a crash screen.

import { expect, test } from './test.ts';
import { stateOf } from './people.ts';

test.use({ storageState: stateOf('ann') });

test('a note with a broken note link still shows', async ({ page }) => {
  await page.goto('/');
  const made = await page.evaluate(async () => {
    const post = async (url: string, body: object, headers: Record<string, string> = {}) =>
      (await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })).json();
    const { token, info } = (await post('/api/tokens', { name: 'E2E escapes' })) as { token: string; info: { id: string } };
    const auth = { authorization: `Bearer ${token}` };
    const canvas = (await post('/api/v1/canvases', { title: 'E2E Broken escape' }, auth)) as { id: string };
    await post(`/api/v1/canvases/${canvas.id}/notes`, { text: 'See [this](#lk-node:%E0) now' }, auth);
    return { canvas: canvas.id, token: info.id };
  });
  await page.goto(`/c/${made.canvas}`);
  await expect(page.getByText('See this now')).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: 'hit a problem' })).toHaveCount(0);
  await page.evaluate(async ({ canvas, token }) => {
    await fetch(`/api/canvases/${canvas}`, { method: 'DELETE' });
    await fetch(`/api/tokens/${token}`, { method: 'DELETE' });
  }, made);
});

test('an address with a broken escape opens no canvas and no crash screen', async ({ page }) => {
  // The server refuses such an address itself; inside the app, Back can still land on one
  await page.goto('/');
  await expect(page.locator('.app')).toBeVisible();
  await page.evaluate(() => {
    history.pushState({}, '', '/c/%E0');
    dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(page.locator('.app')).toBeVisible();
  await expect(page.getByRole('alert').filter({ hasText: 'hit a problem' })).toHaveCount(0);
});
