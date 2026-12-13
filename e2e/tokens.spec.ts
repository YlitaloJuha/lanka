// API tokens (Settings → Advanced): the panel says what each kind can do, and a token made there works for the agent API.

import { expect, test } from './test.ts';
import { stateOf } from './people.ts';

test.use({ storageState: stateOf('ann') });

test('the tokens panel says what each kind can do', async ({ page }) => {
  await page.goto('/settings/advanced');
  const tokens = page.locator('.h-card').filter({ has: page.getByRole('heading', { name: 'API tokens' }) });
  await expect(tokens.getByText('Read and write: everything you can do on canvases, as you.')).toBeVisible();
  await tokens.getByLabel('Can').selectOption({ label: 'Read and comment' });
  await expect(tokens.getByText('It can’t change canvases.')).toBeVisible();

  const token = await page.evaluate(async () => {
    const res = await fetch('/api/tokens', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'E2E tokens' }) });
    return ((await res.json()) as { token: string }).token;
  });
  expect((await page.request.get('/api/v1/canvases', { headers: { authorization: `Bearer ${token}` } })).status()).toBe(200);
  const gone = await page.evaluate(async () => {
    const { tokens } = (await (await fetch('/api/tokens')).json()) as { tokens: { id: string; name: string }[] };
    return (await fetch(`/api/tokens/${tokens.find((t) => t.name === 'E2E tokens')!.id}`, { method: 'DELETE' })).status;
  });
  expect(gone).toBe(204);
  expect((await page.request.get('/api/v1/canvases', { headers: { authorization: `Bearer ${token}` } })).status()).toBe(401);
});
