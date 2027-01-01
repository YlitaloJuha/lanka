// The model and effort under the chat's composer (agents/RunPickers.tsx), as the desktop app shows them: a choice that can't be
// saved goes back, says why, and leaves no note about an open session's /effort. The app's own replies are stood in for here.

import { expect, test } from './test.ts';
import { newCanvas, openAgents, stateOf, clickCanvas, newChat, ownAgent } from './people.ts';

test.use({ storageState: stateOf('ann') });

// A token refresh can still be reading its response when the last assertion passes.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'wait' });
});

test('Codex effort supports the keyboard and saves independently of Claude', async ({ page }) => {
  const thinking = { model: 'opus', effort: 'max', models: { codex: 'gpt-6.2-sol' } };
  await page.route('**/api/claude/local', (route) => route.fulfill({ json: { thinking, claude: null, connected: true, claudeDesktop: false } }));
  await page.route('**/api/claude/local/thinking', (route) => route.fulfill({ json: route.request().postDataJSON() }));
  await page.goto('/');
  const name = 'E2E Codex reasoning';
  await ownAgent(page, name);
  await newCanvas(page, 'E2E Reasoning');
  await clickCanvas(page);
  await openAgents(page);
  await newChat(page).click();
  const chat = page.getByRole('region', { name: `Chat with ${name}` });
  const chip = chat.getByRole('button', { name: /^Codex CLI, Model: GPT-6\.2 Sol, Effort: Default/ });
  await chip.press('ArrowDown');
  const menu = chat.getByRole('menu', { name: 'Reasoning' });
  await expect(menu).toBeInViewport({ ratio: 1 });
  await expect(menu.getByRole('menuitemradio', { name: /^Max/ })).toHaveCount(0);
  await page.keyboard.press('ArrowRight');
  await expect(menu.getByRole('menuitemradio', { name: 'Default' })).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(chat.getByRole('menuitemradio', { name: 'GPT-6.2 Sol' })).toBeFocused();
  const search = chat.getByRole('textbox', { name: 'Search models' });
  const top = () => chat.locator('.chat-run-menu').evaluate((el) => (el as HTMLElement).offsetTop);
  const before = await top();
  await search.fill('luna');
  await expect(chat.getByRole('menu', { name: 'Model' }).getByRole('menuitemradio')).toHaveAccessibleName('GPT-6 Luna');
  expect(await top()).toBe(before);
  await page.keyboard.press('Escape');
  await expect(chip).toBeFocused();
  await chip.click();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('End');
  await expect(menu.getByRole('menuitemradio', { name: /^Extra high/ })).toBeFocused();
  const save = page.waitForRequest('**/api/claude/local/thinking');
  await page.keyboard.press('Enter');
  expect((await save).postDataJSON()).toEqual({ thinking: { ...thinking, efforts: { codex: 'xhigh' } } });
  await expect(chat.getByRole('button', { name: /^Codex CLI, .*Effort: Extra high/ })).toBeFocused();

  // The keyboard shortcut shown next to each model selects it and focuses its reasoning level.
  await chat.getByRole('button', { name: /^Codex CLI, .*Effort: Extra high/ }).click();
  const models = chat.getByRole('menu', { name: 'Model' });
  await expect(models.getByRole('menuitemradio', { name: 'GPT-6 Luna' })).toHaveAttribute('aria-keyshortcuts', 'Control+4');
  const choose = page.waitForRequest('**/api/claude/local/thinking');
  await page.keyboard.press('Control+4');
  expect((await choose).postDataJSON()).toEqual({ thinking: { ...thinking, models: { codex: 'gpt-6-luna' }, efforts: { codex: 'xhigh' } } });
  await expect(menu.getByRole('menuitemradio', { name: 'Extra high' })).toBeFocused();
  await models.getByRole('button', { name: 'Favorite GPT-6 Luna' }).click();
  await chat.getByRole('menuitemradio', { name: 'Favorites' }).click();
  await expect(models.getByRole('menuitemradio')).toHaveAccessibleName('GPT-6 Luna');
  await expect(models.getByRole('menuitemradio')).toBeChecked();
  const popover = chat.getByRole('dialog', { name: 'Model and reasoning' });
  await expect(popover.getByRole('button', { name: 'Propose' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(popover).toHaveCount(0);
  await chat.getByRole('button', { name: 'Propose' }).click();
  await chat.getByRole('menuitemradio', { name: 'Read only' }).click();
  await expect(chat.getByRole('button', { name: 'Read only' })).toBeVisible();
});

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

  const effort = (now: string) => chat.getByRole('button', { name: new RegExp(`^Claude Code, .*Effort: ${now}`) });
  await effort('Medium').click();
  await chat.getByRole('menu', { name: 'Reasoning' }).getByRole('menuitemradio', { name: /^Extra high/ }).click();
  await expect(chat.getByRole('alert')).toHaveText('Lanka couldn’t save that');
  await expect(effort('Medium')).toBeVisible();
  await expect(chat.getByText('Your open session keeps its own')).toHaveCount(0);

  // Saved: the open session's /effort is offered
  await page.unroute('**/api/claude/local/thinking');
  await page.route('**/api/claude/local/thinking', (route) => route.fulfill({ json: route.request().postDataJSON() }));
  await effort('Medium').click();
  await chat.getByRole('menu', { name: 'Reasoning' }).getByRole('menuitemradio', { name: /^Extra high/ }).click();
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

for (const [cli, provider, initial, choice, mode, elevated] of [
  ['codex', 'Codex', 'Read only', 'Workspace', 'on-request', 'Full access'],
  ['claude', 'Claude Code', 'Ask first', 'Plan', 'plan', 'Bypass permissions'],
] as const) {
  test(`${provider} permissions are independent of canvas access and sent with the message`, async ({ page }) => {
    const name = `E2E ${provider} permissions`;
    await page.goto('/');
    const { id, auth } = await ownAgent(page, name);
    await page.route('**/api/tokens', async (route) => {
      const res = await route.fetch();
      const { tokens } = await res.json();
      await route.fulfill({ response: res, json: { tokens: tokens.map((t: { id: string }) => t.id === id ? { ...t, connect: true, cli, ready: true } : t) } });
    });
    await page.reload();
    await newCanvas(page, name);
    await clickCanvas(page);
    await openAgents(page);
    await newChat(page).click();
    const chat = page.getByRole('region', { name: `Chat with ${name}` });
    const chip = (label: string) => chat.getByRole('button', { name: `${provider} permissions, ${label}`, exact: true });
    const menu = chat.getByRole('menu', { name: `${provider} permissions` });
    if (cli === 'claude') await page.setViewportSize({ width: 520, height: 610 });
    await chip(initial).press('ArrowDown');
    await expect(menu).toBeInViewport({ ratio: 1 });
    await expect(menu.getByRole('menuitemradio', { name: initial, exact: true })).toBeFocused();
    await menu.getByRole('menuitemradio', { name: choice, exact: true }).click();
    await chat.getByRole('button', { name: 'Propose' }).click();
    await chat.getByRole('menuitemradio', { name: 'Direct write' }).click();
    await chip(choice).click();
    await menu.getByRole('menuitemradio', { name: elevated }).click();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(chip(choice)).toBeVisible();
    await expect(chat.getByRole('button', { name: 'Direct write' })).toBeVisible();

    // The test token has no real CLI. Capture the runner option before forwarding to the test agent.
    const path = '**/api/agent-chats/*/messages';
    const sent: unknown[] = [];
    await page.route(path, async (route) => {
      const data = route.request().postDataJSON();
      sent.push({ ...data });
      delete data.providerMode;
      await route.continue({ postData: JSON.stringify(data) });
    });
    const box = chat.getByLabel(`Message to ${name}`);
    await box.fill('Update the title');
    await box.press('Enter');
    await expect(chat.getByRole('button', { name: 'Propose' })).toBeVisible();
    await expect(chip(choice)).toBeVisible();
    expect(sent).toMatchObject([{ providerMode: mode, direct: true }]);
    const [turn] = (await (await page.request.get('/api/v1/requests', { headers: auth })).json()).requests;
    expect((await page.request.post(`/api/v1/requests/${turn.id}/reply`, { headers: auth, data: { text: 'Updated title' } })).ok()).toBe(true);
    await expect(chat.getByText('Updated title')).toBeVisible();
    await chip(choice).click();
    await menu.getByRole('menuitemradio', { name: elevated }).click();
    await page.getByRole('button', { name: 'Allow for one message' }).click();
    await expect(chip(elevated)).toBeVisible();
    await box.fill('Draft a new note');
    await box.press('Enter');
    await expect(chip(choice)).toBeVisible();
    expect(sent[1]).toMatchObject({ providerMode: cli === 'codex' ? 'danger-full-access' : 'bypassPermissions' });
    expect(sent[1]).not.toHaveProperty('direct');
  });
}
