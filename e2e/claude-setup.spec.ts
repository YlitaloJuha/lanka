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
  const model = dialog.getByRole('button', { name: /^Model: Default/ });
  await expect(model.last()).toBeVisible();
  await model.last().click();
  await dialog.getByRole('menuitem', { name: 'Other model…' }).click();
  await dialog.getByLabel('Model id').fill('codex-test-1');
  await dialog.getByRole('button', { name: 'Use', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Model: codex-test-1' })).toBeVisible();
  await page.reload();
  dialog = await open();
  await expect(dialog.getByRole('button', { name: 'Model: codex-test-1' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Model: codex-test-1' }).click();
  await dialog.getByRole('menuitemradio', { name: /^Default/ }).click();
  await expect(dialog.getByRole('button', { name: 'Model: codex-test-1' })).toHaveCount(0);
});
