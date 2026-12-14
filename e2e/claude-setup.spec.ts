// Connect Claude Code: Lanka runs on this computer, so the panel connects Claude Code here. The setup for another
// computer (a team server's HTTPS address, a one-time code, the steps by hand) went with the team server.

import { expect, test } from './test.ts';
import { openAgents, ownAgent, stateOf } from './people.ts';

// Playwright's default profile says Windows, where the command is left out
test.use({ storageState: stateOf('ann'), userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36' });

test('the Claude Code setup panel connects Claude Code on this computer', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('navigation', { name: 'Sidebar' })).toBeVisible();
  await ownAgent(page, 'Setup check');
  // No plug in Agents: Connect is in the Lanka menu (and offered in a chat no Claude answers: panel-tabs.spec.ts)
  await openAgents(page);
  await expect(page.getByRole('region', { name: 'Assistant', exact: true }).getByRole('button', { name: 'Connect Claude Code', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Lanka menu' }).click();
  await page.getByRole('menuitem', { name: 'Connect AI…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Connect AI' });
  await expect(dialog.getByRole('button', { name: 'Connect Claude Code', exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Connect Codex CLI' })).toBeVisible();
  await expect(dialog.locator('.ai-cli')).toHaveCount(2);
  await expect(dialog.getByText('Keep Lanka open while you use its tools.')).toBeVisible();
  await expect(dialog.getByText('Use them in the terminal', { exact: false })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test('Connect AI adds and removes Lanka in Codex’s config (temp folders, stub CLIs)', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Lanka menu' }).click();
  await page.getByRole('menuitem', { name: 'Connect AI…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Connect AI' });
  await dialog.getByRole('button', { name: 'Connect Codex CLI' }).click();
  await expect(dialog.getByRole('button', { name: 'Disconnect Codex CLI' })).toBeVisible();
  await expect(dialog.getByText('Added Lanka’s tools in')).toBeVisible();
  await dialog.getByText('Watch it work in a session of your own').click();
  const session = page.waitForResponse((response) => response.url().endsWith('/session') && response.request().method() === 'POST');
  await dialog.getByRole('button', { name: 'Start a session in a terminal' }).click();
  const started = await session;
  expect(started.url()).toContain('/api/ai/clis/codex/session');
  expect(started.status()).toBe(200);
  await dialog.getByRole('button', { name: 'Disconnect Codex CLI' }).click();
  await expect(dialog.getByRole('button', { name: 'Connect Codex CLI' })).toBeVisible();
});

test('Codex’s model is chosen in Connect AI and saved (stub CLIs)', async ({ page }) => {
  await page.goto('/');
  const open = async () => {
    await page.getByRole('button', { name: 'Lanka menu' }).click();
    await page.getByRole('menuitem', { name: 'Connect AI…' }).click();
    return page.getByRole('dialog', { name: 'Connect AI' });
  };
  let dialog = await open();
  const model = dialog.locator('.ai-cli').filter({ hasText: 'Codex CLI' }).getByRole('button', { name: /^Model: Default/ });
  await model.click();
  const menu = dialog.getByRole('menu', { name: 'Model' });
  await expect(menu).toBeInViewport({ ratio: 1 });
  const choices = menu.getByRole('menuitemradio');
  expect(await choices.evaluateAll((rows) => rows.every((row) => {
    const words = row.querySelector('.chat-pick-words')!.getBoundingClientRect();
    const button = row.getBoundingClientRect();
    return words.top >= button.top && words.bottom <= button.bottom;
  }))).toBe(true);
  const saved = () => page.waitForResponse((response) => response.url().endsWith('/api/claude/local/thinking') && response.ok());
  await Promise.all([saved(), dialog.getByRole('menuitemradio', { name: /^GPT-6\.2 Sol/ }).click()]);
  // Saving the other CLI’s effort must preserve the Codex model.
  await dialog.getByRole('button', { name: /^Effort:/ }).click();
  await Promise.all([saved(), dialog.getByRole('menuitemradio', { name: /^Medium/ }).click()]);
  await page.reload();
  dialog = await open();
  await dialog.getByRole('button', { name: 'Effort: Medium' }).click();
  await Promise.all([saved(), dialog.getByRole('menuitemradio', { name: /^Default/ }).click()]);
  await dialog.getByRole('button', { name: 'Model: GPT-6.2 Sol' }).click();
  await dialog.getByRole('menuitem', { name: 'Other model…' }).click();
  await dialog.getByLabel('Model id').fill('codex-test-1');
  await Promise.all([saved(), dialog.getByRole('button', { name: 'Use', exact: true }).click()]);
  await expect(dialog.getByRole('button', { name: 'Model: codex-test-1' })).toBeVisible();
  await page.reload();
  dialog = await open();
  await expect(dialog.getByRole('button', { name: 'Model: codex-test-1' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Model: codex-test-1' }).click();
  await dialog.getByRole('menuitemradio', { name: /^Default/ }).click();
  await expect(dialog.getByRole('button', { name: 'Model: codex-test-1' })).toHaveCount(0);
});

test('Codex runs on send and offers retry for a silent CLI without duplicating a message', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Lanka menu' }).click();
  await page.getByRole('menuitem', { name: 'Connect AI…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Connect AI' });
  await dialog.getByRole('button', { name: 'Connect Codex CLI' }).click();
  try {
    await expect(dialog.getByText('Configured', { exact: true })).toBeVisible();
    await expect(dialog.getByText(/No terminal needed/)).toBeVisible();
    await page.keyboard.press('Escape');
    await openAgents(page);
    const list = page.getByRole('region', { name: 'Chats', exact: true });
    await list.getByRole('button', { name: /New chat.*Codex CLI on this computer/ }).click();
    const chat = page.getByRole('region', { name: 'Chat with Codex CLI on this computer' });
    const input = chat.getByRole('textbox', { name: /Message to/ });
    await expect(chat.getByText(/isn’t running/)).toHaveCount(0);
    await input.fill('Check these notes');
    await input.press('Enter');
    await expect(chat.getByText('Codex didn’t reply.', { exact: true })).toBeVisible();
    await expect(chat.locator('.reply-phrase')).toHaveCount(0);
    await expect(chat.getByText(/Claude/)).toHaveCount(0);
    const retry = page.waitForResponse((response) => response.url().endsWith('/retry'));
    await chat.getByRole('button', { name: 'Retry' }).click();
    expect((await retry).status()).toBe(204);
    await expect(chat.locator('.chat-bubble')).toHaveCount(1);
  } finally {
    await page.evaluate(() => fetch('/api/ai/clis/codex/connect', { method: 'DELETE' }).then(() => {}));
  }
});
