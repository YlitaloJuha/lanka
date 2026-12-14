// Claude Code needs you: the plugin's hook tells Lanka (POST /api/v1/attention) while an ask is picked up; the ask's
// row, the thread and a notification say so, and it clears when Claude Code moves on.

import { expect, test } from './test.ts';
import { newCanvas, openAgents, stateOf, widePanel, clickCanvas } from './people.ts';

test.use({ storageState: stateOf('ann') });
// Wide: the list beside the open ask
test.beforeEach(({ page }) => widePanel(page));

test('an ask shows when Claude Code waits for you', async ({ page, request }) => {
  await page.goto('/');
  const made = await page.evaluate(async () => {
    const res = await fetch('/api/tokens', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'E2E Claude' }) });
    return (await res.json()) as { token: string; info: { id: string } };
  });
  const auth = { authorization: `Bearer ${made.token}` };
  await newCanvas(page, 'E2E Attention');
  const canvasId = /\/c\/([^/?#]+)/.exec(page.url())![1]!;
  await page.evaluate(
    ({ canvasId, tokenId }) =>
      fetch(`/api/canvases/${canvasId}/comments`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'Check the flow', ask: { tokenId } }) }),
    { canvasId, tokenId: made.info.id },
  );
  await request.get('/api/v1/requests/wait?timeout=1', { headers: auth });

  await clickCanvas(page);
  await openAgents(page);
  const win = page.getByRole('region', { name: 'Assistant' });
  const row = win.getByRole('button', { name: /Check the flow/ });
  await expect(row).toContainText('Working');

  // The hook: a permission prompt
  expect((await request.post('/api/v1/attention', { headers: auth, data: { kind: 'permission_prompt', title: 'Permission needed', message: 'Claude needs your permission to use Bash' } })).status()).toBe(200);
  await expect(row).toContainText('Needs you');
  await expect(page.locator('.toasts')).toContainText('E2E Claude needs you in Claude Code');
  await row.click();
  await expect(win.getByText('E2E Claude waits for you in Claude Code: Claude needs your permission to use Bash')).toBeVisible();

  // Approved: the next hook (or any call with the token) clears it
  await request.delete('/api/v1/attention', { headers: auth, data: {} });
  await expect(win.locator('.reply-phrase').filter({ hasText: 'Gathering the threads…' })).toBeVisible();
  await expect(row).toContainText('Working');

  // Compacting: nothing it needs you for, and it goes on by itself
  expect((await request.post('/api/v1/compacting', { headers: auth, data: {} })).status()).toBe(200);
  await expect(win.getByText('E2E Claude is compacting its conversation')).toBeVisible();
  await expect(win.locator('.ask-state .lk-throbber').first()).toBeVisible();
  await request.delete('/api/v1/compacting', { headers: auth, data: {} });
  await expect(win.locator('.reply-phrase').filter({ hasText: 'Gathering the threads…' })).toBeVisible();

  // Its usage limit: said plainly, with a notification, and the message stays
  expect((await request.post('/api/v1/attention', { headers: auth, data: { kind: 'usage_limit' } })).status()).toBe(200);
  await expect(win.getByText('E2E Claude hit its usage limit. Your message stays here.')).toBeVisible();
  await expect(page.locator('.toasts')).toContainText('E2E Claude hit its usage limit');
  await request.delete('/api/v1/attention', { headers: auth, data: {} });
  await expect(win.locator('.reply-phrase').filter({ hasText: 'Gathering the threads…' })).toBeVisible();
});
