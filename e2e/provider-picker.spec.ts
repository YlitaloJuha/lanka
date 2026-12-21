// The provider rail in the model picker. Stub CLIs and temporary homes.

import { randomBytes } from 'node:crypto';
import type { APIRequestContext, Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { ownAgent, openAgents, stateOf } from './people.ts';
import { ENGINE_KEY } from './ports.ts';

test.use({ storageState: stateOf('ann') });

const TAG = randomBytes(3).toString('hex');

/** What the bridge does for a CLI: a tool call on `/mcp` with the engine's key, as that CLI. */
async function mcp(request: APIRequestContext, as: string, name: string, args: Record<string, unknown>) {
  const res = await request.post('/mcp', {
    headers: { cookie: `lanka-engine=${ENGINE_KEY}`, 'x-lanka-as': as, accept: 'application/json, text/event-stream' },
    data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
  });
  return (await res.json()) as { result?: { content?: { text: string }[] }; error?: { message: string } };
}

const aiAction = (page: Page, id: string, method: 'POST' | 'DELETE') =>
  page.evaluate(async ([id, method]) => (await fetch(`/api/ai/clis/${id}/connect`, { method: method!, headers: { 'content-type': 'application/json' }, body: method === 'POST' ? '{}' : undefined })).status, [id, method]);

test('the provider selector lists both CLIs with their state and chats with the one picked', async ({ page, request }) => {
  const message = `hello codex ${TAG}`;
  const CLAUDE = `E2E picker ${TAG}`;
  const CODEX = 'Codex CLI on this computer';
  let thinking = { model: '', effort: 'medium' };
  await page.route('**/api/claude/local', (route) => route.fulfill({ json: { thinking } }));
  await page.route('**/api/claude/local/thinking', (route) => {
    thinking = route.request().postDataJSON().thinking;
    return route.fulfill({ json: { thinking } });
  });
  await page.goto('/');
  await ownAgent(page, CLAUDE);
  const assistant = await openAgents(page);
  await page.getByRole('navigation', { name: 'Chats and asks' }).getByRole('button', { name: 'New chat', exact: true }).click();
  const claudeChat = page.getByRole('region', { name: `Chat with ${CLAUDE}` });
  const picker = claudeChat.getByRole('button', { name: /^Claude Code, Model:/ });
  await expect(picker).toHaveAttribute('aria-haspopup', 'dialog');
  await expect(claudeChat.locator('.chat-state .provider-logo[data-cli="claude"]')).toHaveAttribute('aria-hidden', 'true');

  // An unconnected provider opens the Providers page over the current chat.
  await picker.click();
  const menu = page.getByRole('menu', { name: 'Providers', exact: true });
  await expect(menu.getByRole('menuitemradio')).toHaveCount(3);
  await expect(menu.locator('button[data-cli="claude"]')).toHaveAttribute('aria-checked', 'true');
  await expect(menu.locator('button[data-cli="codex"]')).toHaveAccessibleName(/Not connected/);
  await menu.locator('button[data-cli="codex"]').click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(page).toHaveURL(/\/settings\/ai$/);
  await expect(dialog.getByRole('heading', { name: 'Providers', level: 1 })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Connect Codex CLI', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Connect Codex CLI', exact: true }).press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(claudeChat).toBeVisible();

  expect(await aiAction(page, 'codex', 'POST')).toBe(200);
  try {
    // The open panel is restored on reload. Toggling it before it mounts can close it.
    await page.reload();
    await expect(assistant).toBeVisible();
    await page.getByRole('navigation', { name: 'Chats and asks' }).getByRole('button', { name: 'New chat', exact: true }).click();
    const empty = page.getByRole('region', { name: `Chat with ${CLAUDE}` });
    await empty.getByRole('button', { name: /^Claude Code, Model:/ }).click();
    const codex = menu.locator('button[data-cli="codex"]');
    await expect(codex).toHaveAccessibleName(/Ready/);
    const none = await mcp(request, 'codex', 'wait_for_requests', { timeoutSeconds: 1 });
    expect(none.error).toBeUndefined();
    await expect(codex).toHaveAccessibleName(/Ready/);

    // The search field opens focused. Left moves to providers, Esc returns to the composer.
    await expect(empty.getByRole('textbox', { name: 'Search models' })).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(menu.locator('button[data-cli="claude"]')).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(menu.locator('button[data-cli="codex"]')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(empty.getByRole('button', { name: /^Claude Code, Model:/ })).toBeFocused();

    // Picking Codex in an empty chat: a chat with Codex's own agent, the empty one closed; what I write goes to Codex only
    await empty.getByRole('button', { name: /^Claude Code, Model:/ }).click();
    await menu.locator('button[data-cli="codex"]').click();
    await expect(codex).toBeChecked();
    await expect(empty).toBeVisible();
    const models = page.getByRole('menu', { name: 'Model', exact: true });
    await expect(models.getByRole('menuitemradio', { name: 'GPT-6.2 Sol' })).toBeVisible();
    await expect(models.getByRole('menuitemradio', { name: /Opus/ })).toHaveCount(0);
    await models.getByRole('menuitemradio', { name: 'GPT-6.2 Sol' }).click();
    const codexChat = page.getByRole('region', { name: `Chat with ${CODEX}` });
    await expect(codexChat).toBeVisible();
    await expect(codexChat.getByRole('button', { name: /^Codex CLI, Model: GPT-6\.2 Sol/ })).toBeVisible();
    expect(thinking).toEqual({ model: '', effort: 'medium', models: { codex: 'gpt-6.2-sol' } });
    await expect(codexChat.locator('.chat-empty .provider-logo[data-cli="codex"]')).toBeVisible();
    await expect(codexChat.getByRole('button', { name: /^Codex CLI, Model:/ })).toHaveAttribute('title', /^Codex CLI: Listening/);
    const search = codexChat.getByRole('button', { name: 'Web search', exact: true });
    await expect(search).toHaveAttribute('aria-pressed', 'false');
    await search.click();
    await codexChat.getByLabel(`Message to ${CODEX}`).fill(message);
    await codexChat.getByLabel(`Message to ${CODEX}`).press('Enter');
    await expect(codexChat.locator('.chat-bubble').getByText(message)).toBeVisible();
    await expect(search).toHaveAttribute('aria-pressed', 'false');
    await expect
      .poll(async () => JSON.stringify(await mcp(request, 'codex', 'wait_for_requests', { timeoutSeconds: 0 })), { timeout: 15_000 })
      .toContain(message);
    expect(await aiAction(page, 'claude', 'POST')).toBe(200);
    const other = await mcp(request, 'claude', 'wait_for_requests', { timeoutSeconds: 0 });
    expect(other.error).toBeUndefined();
    expect(JSON.stringify(other)).not.toContain(message);
    await page.reload();
    await expect(assistant).toBeVisible();
    await page.getByRole('navigation', { name: 'Chats and asks' }).locator('.msg-row').filter({ hasText: message }).click();

    // A chat with words in it: picking another provider starts a new chat and keeps this one
    await codexChat.getByRole('button', { name: /^Codex CLI, Model:/ }).click();
    await menu.locator('button[data-cli="claude"]').click();
    await expect(models.getByRole('menuitemradio', { name: 'Opus 5.5' })).toBeVisible();
    await models.getByRole('menuitemradio', { name: /^Default/ }).click();
    const newChat = page.getByRole('region', { name: 'Chat with Claude Code on this computer' });
    await expect(newChat).toBeVisible();
    await expect(newChat.getByRole('button', { name: 'Web search', exact: true })).toHaveAttribute('aria-pressed', 'false');
    await expect(newChat.locator('.chat-empty')).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Chats and asks' }).locator('.msg-row').filter({ hasText: message })).toHaveCount(1);

    // The menu is whole inside the page, not clipped by the panel
    await newChat.getByRole('button', { name: /^Claude Code, Model:/ }).click();
    await expect(menu).toBeVisible();
    await page.waitForTimeout(500);
    expect((await menu.boundingBox())!.y).toBeGreaterThanOrEqual(0);
    // Each row is what a click at its centre reaches: nothing clips or covers the menu
    for (const c of ['claude', 'codex']) {
      const reached = await menu.locator(`button[data-cli="${c}"]`).evaluate((el) => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
      });
      expect(reached, c).toBe(true);
    }
    await page.keyboard.press('Escape');

    // A chat without messages can already contain a draft. It stays in the list and keeps that draft.
    const draft = newChat.getByRole('textbox', { name: /^Message to/ });
    await draft.fill('Still writing');
    await newChat.getByRole('button', { name: /^Claude Code, Model:/ }).click();
    await codex.click();
    await models.getByRole('menuitemradio', { name: /^Default/ }).click();
    await expect(codexChat).toBeVisible();
    await page.getByRole('navigation', { name: 'Chats and asks' }).getByRole('button', { name: /^New chat.*Claude Code on this computer/ }).first().click();
    await expect(draft).toHaveValue('Still writing');
  } finally {
    expect(await aiAction(page, 'codex', 'DELETE')).toBe(200);
    expect(await aiAction(page, 'claude', 'DELETE')).toBe(200);
  }
});
