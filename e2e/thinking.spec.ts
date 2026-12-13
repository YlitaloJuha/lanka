// The model and effort under the chat's composer (agents/RunPickers.tsx), as the desktop app shows them: a choice that can't be
// saved goes back, says why, and leaves no note about an open session's /effort. The app's own replies are stood in for here.

import { expect, test } from './test.ts';
import { newCanvas, openAgents, stateOf, clickCanvas } from './people.ts';

test.use({ storageState: stateOf('ann') });

test('an effort that can’t be saved goes back, says so, and leaves no /effort note', async ({ page, request }) => {
  await page.route('**/api/session', async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...(await res.json()), desktop: 'solo' } });
  });
  await page.route('**/api/claude/local', (route) => route.fulfill({ json: { thinking: { model: 'claude-opus-5-5', effort: 'medium' }, claude: null, connected: true, claudeDesktop: false } }));
  await page.route('**/api/claude/local/thinking', (route) => route.fulfill({ status: 500, json: { error: 'Lanka couldn’t save that' } }));

  await page.goto('/');
  const token = await page.evaluate(async () => {
    const res = await fetch('/api/tokens', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'E2E effort agent' }) });
    return ((await res.json()) as { token: string }).token;
  });
  // A session is listening on it: that's when the chat offers /effort for it
  await request.get('/api/v1/requests/wait?timeout=1', { headers: { authorization: `Bearer ${token}` } });
  await newCanvas(page, 'E2E Effort');
  await clickCanvas(page);
  await openAgents(page);
  await page.getByRole('region', { name: 'Assistant' }).getByRole('button', { name: /E2E effort agent/ }).click();
  const chat = page.getByRole('region', { name: 'Chat with E2E effort agent' });
  await chat.getByLabel('Message to E2E effort agent').fill('Hello');
  await chat.getByLabel('Message to E2E effort agent').press('Enter');

  const effort = (now: string) => chat.getByRole('button', { name: `Effort: ${now}` });
  await effort('Medium').click();
  await chat.getByRole('menu', { name: 'Effort' }).getByRole('menuitemradio', { name: /^Extra high/ }).click();
  await expect(chat.getByRole('alert')).toHaveText('Lanka couldn’t save that');
  await expect(effort('Medium')).toBeVisible();
  await expect(chat.getByText('Your open session keeps its own')).toHaveCount(0);

  // Saved: the open session's /effort is offered
  await page.unroute('**/api/claude/local/thinking');
  await page.route('**/api/claude/local/thinking', (route) => route.fulfill({ json: { thinking: { model: 'claude-opus-5-5', effort: 'xhigh' } } }));
  await effort('Medium').click();
  await chat.getByRole('menu', { name: 'Effort' }).getByRole('menuitemradio', { name: /^Extra high/ }).click();
  await expect(effort('Extra high')).toBeVisible();
  await expect(chat.getByRole('alert')).toHaveCount(0);
  await expect(chat.getByText('Your open session keeps its own model and effort')).toBeVisible();
  await expect(chat.getByRole('button', { name: 'Copy /effort xhigh' })).toBeVisible();
  // The model the same way
  await chat.getByRole('button', { name: 'Model: Opus 5.5' }).click();
  await chat.getByRole('menu', { name: 'Model' }).getByRole('menuitemradio', { name: /^Sonnet 5\.5/ }).click();
  await expect(chat.getByRole('button', { name: 'Model: Sonnet 5.5' })).toBeVisible();
  await expect(chat.getByRole('button', { name: 'Copy /model claude-sonnet-5-5' })).toBeVisible();
});
