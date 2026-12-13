// The person's own doc (issue #25 C6): notifications arrive in the bell live from `me`, and marking them read or choosing
// what to hear about writes it there, with no request.

import type { Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { stateOf } from './people.ts';

test.use({ storageState: stateOf('ann') });

async function writesDuring(page: Page, fn: () => Promise<void>): Promise<string[]> {
  const seen: string[] = [];
  const on = (r: { method(): string; url(): string }) => {
    if (r.method() !== 'GET' && new URL(r.url()).pathname.startsWith('/api/')) seen.push(`${r.method()} ${new URL(r.url()).pathname}`);
  };
  page.on('request', on);
  try {
    await fn();
  } finally {
    page.off('request', on);
  }
  return seen;
}

test('a notification arrives live, and reading it sends no request', async ({ page, request }) => {
  await page.goto('/');
  const bell = page.getByRole('navigation', { name: 'Sidebar' }).getByRole('button', { name: /^Notifications/ });
  await expect(bell).toBeVisible();
  const before = (await bell.getAttribute('aria-label')) ?? '';

  // Ann's agent says it needs her: she hears of it at once, with no reload
  const tag = Date.now().toString(36);
  const token = await page.evaluate(async (name) => {
    const res = await fetch('/api/tokens', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) });
    return ((await res.json()) as { token: string }).token;
  }, `E2E heard ${tag}`);
  const auth = { authorization: `Bearer ${token}` };
  expect((await request.post('/api/v1/attention', { headers: auth, data: { kind: 'permission_prompt', message: `Heard ${tag}` } })).status()).toBe(200);
  await expect(bell).not.toHaveAttribute('aria-label', before);

  await bell.click();
  const inbox = page.getByRole('region', { name: 'Notifications' });
  await expect(inbox).toContainText(`Heard ${tag}`);
  const read = await writesDuring(page, async () => {
    await inbox.getByRole('button', { name: 'Mark all read' }).click();
    await expect(bell).toHaveAttribute('aria-label', 'Notifications', { timeout: 300 });
  });
  expect(read).toEqual([]);
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Sidebar' }).getByRole('button', { name: /^Notifications/ })).toHaveAttribute('aria-label', 'Notifications');
  await request.delete('/api/v1/attention', { headers: auth, data: {} });
});
