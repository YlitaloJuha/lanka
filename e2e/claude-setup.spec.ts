// The same agent setup on first launch and in Settings. Install and login flows use synthetic responses.

import type { AiCli, AiSetup } from '../packages/core/src/api.ts';
import { expect, test, type Page } from './test.ts';
import { openAgents, ownAgent, skipAgentSetup, stateOf } from './people.ts';

test.use({ storageState: stateOf('ann'), userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36' });

const missing: AiCli[] = [
  { id: 'claude', name: 'Claude Code', what: 'Add tools', found: false, connected: false, hooks: true, canSetup: true, installCommand: 'claude-installer' },
  { id: 'codex', name: 'Codex CLI', what: 'Add tools', found: false, connected: false, hooks: false, canSetup: true, installCommand: 'codex-installer' },
];

async function openProviders(page: Page) {
  await page.getByRole('group', { name: 'Sidebar actions' }).getByRole('button', { name: 'Connect AI', exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/ai$/);
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(dialog.getByRole('heading', { name: 'Providers', level: 1 })).toBeVisible();
  return dialog;
}

test('Connect AI opens local providers in Settings above the Assistant', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('navigation', { name: 'Sidebar' })).toBeVisible();
  await ownAgent(page, 'Setup check');
  const assistant = await openAgents(page);
  await expect(assistant.getByRole('button', { name: 'Connect Claude Code', exact: true })).toHaveCount(0);
  const dialog = await openProviders(page);
  await expect(dialog.getByRole('button', { name: 'Connect Claude Code', exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Connect Codex CLI', exact: true })).toBeVisible();
  await expect(dialog.locator('.ai-cli')).toHaveCount(2);
  await expect(dialog.locator('.ai-cli-head .provider-logo[data-cli]')).toHaveCount(2);
  await expect(dialog.getByText('Detected', { exact: true })).toHaveCount(2);
  await expect(dialog.getByText('Keep Lanka open while you use its tools.')).toBeVisible();
  await expect(dialog.getByText('Use them in the terminal', { exact: false })).toBeVisible();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(assistant).toBeVisible();
});

test('first start offers both missing providers but lets you start without an agent', async ({ page }) => {
  let firstStart = true;
  await page.route('**/api/session', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), firstStart } });
  });
  await page.route('**/api/me/name', (route) => {
    firstStart = false;
    return route.fulfill({ json: {} });
  });
  await page.route('**/api/ai/clis', (route) => route.fulfill({ json: { clis: missing } }));
  let attempts = 0;
  await page.route('**/api/ai/clis/*/setup', (route) => {
    attempts++;
    return route.abort();
  });
  await page.goto('/');
  await page.getByLabel('What should Lanka call you?').fill('Ann');
  await page.getByRole('button', { name: 'Trackpad', exact: true }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Set up all' })).toBeVisible();
  for (const cli of missing) await expect(page.getByRole('button', { name: `Set up ${cli.name}` })).toBeVisible();
  await expect(page.locator('.ai-setup .btn.primary')).toHaveAccessibleName('Set up Claude Code');
  await expect(page.getByRole('button', { name: 'Start without an agent' })).toBeVisible();
  await skipAgentSetup(page);
  await expect(page.getByRole('navigation', { name: 'Sidebar' })).toBeVisible();
  expect(attempts).toBe(0);
});

test('set up all starts both installers without npm, follows queued sign-ins and submits a browser code', async ({ page }) => {
  const setups: Partial<Record<AiCli['id'], AiSetup>> = {};
  const starts: string[] = [];
  await page.route('**/api/ai/clis', (route) => route.fulfill({ json: { clis: missing.map((cli) => {
    const setup = setups[cli.id];
    return { ...cli, setup, found: setup?.phase === 'ready', connected: setup?.phase === 'ready' };
  }) } }));
  await page.route('**/api/ai/clis/setup', (route) => route.fulfill({ json: { setups } }));
  await page.route('**/api/ai/clis/*/setup', (route) => {
    const id = route.request().url().split('/').at(-2) as AiCli['id'];
    starts.push(id);
    setups[id] = { phase: 'downloading' };
    return route.fulfill({ json: setups[id] });
  });
  let code = '';
  await page.route('**/api/ai/clis/claude/setup/code', (route) => {
    code = route.request().postDataJSON().code;
    setups.claude = { phase: 'ready' };
    setups.codex = { phase: 'signing-in', url: 'https://auth.openai.com/authorize' };
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto('/settings/ai');
  const claude = page.locator('.ai-cli').filter({ hasText: 'Claude Code' });
  const codex = page.locator('.ai-cli').filter({ hasText: 'Codex CLI' });
  await expect(claude.getByText('claude-installer')).not.toBeVisible();
  await page.getByRole('button', { name: 'Set up all' }).click();
  await expect.poll(() => [...starts].sort()).toEqual(['claude', 'codex']);
  await expect(page.getByRole('button', { name: /Cancel setup for/ })).toHaveCount(2);
  setups.claude = { phase: 'awaiting-code', url: 'https://claude.ai/oauth/authorize' };
  setups.codex = { phase: 'queued' };
  await expect(codex.getByText(/Up next/)).toBeVisible();
  await expect(claude.getByRole('link', { name: 'Open sign-in for Claude Code' })).toHaveAttribute('href', setups.claude.url!);
  await claude.getByLabel('Authorization code for Claude Code').fill('  sample-code  ');
  await claude.getByRole('button', { name: 'Submit code for Claude Code' }).click();
  await expect(codex.getByRole('link', { name: 'Open sign-in for Codex CLI' })).toBeVisible();
  expect(code).toBe('sample-code');
  await expect(claude.getByRole('button', { name: 'Disconnect Claude Code' })).toBeVisible();
  setups.codex = { phase: 'ready' };
  await expect(codex.getByRole('button', { name: 'Disconnect Codex CLI' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Cancel setup for/ })).toHaveCount(0);
  expect(starts).toHaveLength(2);
});

test('one missing CLI can be set up directly while a provider connected elsewhere stays put', async ({ page }) => {
  let setup: AiSetup | undefined;
  const starts: string[] = [];
  await page.route('**/api/ai/clis', (route) => route.fulfill({ json: { clis: [
    { ...missing[0], found: true, elsewhere: 'Lanka Work' },
    { ...missing[1], setup, found: setup?.phase === 'ready', connected: setup?.phase === 'ready' },
  ] } }));
  await page.route('**/api/ai/clis/setup', (route) => route.fulfill({ json: { setups: { codex: setup } } }));
  await page.route('**/api/ai/clis/*/setup', (route) => {
    starts.push(route.request().url().split('/').at(-2)!);
    setup = { phase: 'installing' };
    return route.fulfill({ json: setup });
  });
  await page.goto('/settings/ai');
  await expect(page.getByRole('button', { name: 'Connect Claude Code', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Set up (all|Claude Code)/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Set up Codex CLI' }).click();
  await expect(page.getByRole('button', { name: 'Cancel setup for Codex CLI' })).toBeVisible();
  setup = { phase: 'connecting' };
  await expect(page.getByText('Connecting to Lanka…')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cancel setup for Codex CLI' })).toHaveCount(0);
  await expect(page.getByLabel(/Authorization code for/)).toHaveCount(0);
  await expect(page.getByRole('link', { name: /Open sign-in for/ })).toHaveCount(0);
  setup = { phase: 'ready' };
  await expect(page.getByRole('button', { name: 'Disconnect Codex CLI' })).toBeVisible();
  expect(starts).toEqual(['codex']);
});

test('returning to an active setup allows cancel and retry, including installer failure', async ({ page }) => {
  let setup: AiSetup = { phase: 'installing' };
  let retries = 0;
  await page.route('**/api/ai/clis', (route) => route.fulfill({ json: { clis: [{ ...missing[1], setup }] } }));
  await page.route('**/api/ai/clis/setup', (route) => route.fulfill({ json: { setups: { codex: setup } } }));
  await page.route('**/api/ai/clis/codex/setup', (route) => {
    if (route.request().method() === 'DELETE') {
      setup = { phase: 'cancelled' };
      return route.fulfill({ json: { ok: true } });
    }
    setup = ++retries === 1 ? { phase: 'failed', error: 'Installer unavailable' } : { phase: 'verifying' };
    return route.fulfill({ json: setup });
  });
  await page.goto('/settings/ai');
  const cancel = page.getByRole('button', { name: 'Cancel setup for Codex CLI' });
  await cancel.click();
  const retry = page.getByRole('button', { name: 'Retry setup for Codex CLI' });
  await retry.click();
  await expect(page.getByText('Installer unavailable')).toBeVisible();
  await retry.click();
  await expect(cancel).toBeVisible();
  await expect(page.getByText('Installer unavailable')).toHaveCount(0);
  expect(retries).toBe(2);
});

test('AI providers in Settings recover from detection errors and offer manual alternatives when automatic setup is unavailable', async ({ page }) => {
  let state = 'failed';
  let checks = 0;
  let installs = 0;
  await page.route('**/api/ai/clis/codex/install', (route) => {
    installs++;
    state = 'found';
    return route.fulfill({ json: { ok: true } });
  });
  await page.route('**/api/ai/clis/codex/check', (route) => route.fulfill({ json: { auth: ++checks === 1 ? 'signed-out' : 'signed-in' } }));
  await page.route('**/api/ai/clis', async (route) => {
    if (state === 'failed') return route.fulfill({ status: 500, json: { error: 'Detection failed' } });
    const res = await route.fetch();
    const { clis } = await res.json();
    const codex = clis.find((cli: { id: string }) => cli.id === 'codex');
    codex.canSetup = false;
    if (state === 'missing') Object.assign(codex, { found: false, connected: false, path: undefined, canInstall: true });
    await route.fulfill({ response: res, json: { clis } });
  });
  await page.goto('/settings/ai');
  await expect(page.getByText('Detection failed')).toBeVisible();
  state = 'missing';
  const refresh = page.getByRole('button', { name: 'Refresh providers' });
  await refresh.click();
  const codex = page.locator('.ai-cli').filter({ hasText: 'Codex CLI' });
  await expect(codex.getByText('Not found', { exact: true })).toBeVisible();
  await codex.getByText('Setup details').click();
  await expect(codex.getByRole('button', { name: 'Copy install command for Codex CLI' })).toBeVisible();
  await expect(codex.getByRole('button', { name: 'Connect Codex CLI', exact: true })).toHaveCount(0);
  const install = codex.getByRole('button', { name: 'Install in terminal…' });
  await install.click();
  const confirm = page.getByRole('alertdialog');
  await expect(confirm).toContainText('npm install -g @openai/codex');
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  expect(installs).toBe(0);
  await install.click();
  await confirm.getByRole('button', { name: 'Install', exact: true }).click();
  await expect(codex.getByText('Finish the installation in your terminal, then return to Lanka.')).toBeVisible();
  expect(installs).toBe(1);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByText('Detection failed')).toHaveCount(0);
  await expect(codex.getByRole('button', { name: 'Connect Codex CLI', exact: true })).toBeVisible();
  await codex.getByText('Setup details').click();
  await expect(codex.getByRole('button', { name: 'Copy sign-in command for Codex CLI' })).toBeVisible();
  await expect(codex.getByText('codex login', { exact: true })).toBeVisible();
  await expect(codex.getByText(/\/codex$/)).toBeVisible();
  expect(checks).toBe(0);
  const check = codex.getByRole('button', { name: 'Check sign-in' });
  await check.click();
  await expect(codex.getByText('Signed out', { exact: true })).toBeVisible();
  const login = page.waitForResponse((response) => response.url().endsWith('/api/ai/clis/codex/login') && response.request().method() === 'POST');
  await codex.getByRole('button', { name: 'Open sign-in' }).click();
  expect((await login).ok()).toBe(true);
  await expect(codex.getByText('Finish signing in through your terminal, then check again.')).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(codex.getByText('Signed in', { exact: true })).toBeVisible();
  expect(checks).toBe(2);
  await expect(codex.getByRole('button', { name: 'Connect Codex CLI', exact: true })).toBeVisible();
});

test('a successful sign-in offers retry instead of repeating the previous Codex failure', async ({ page }) => {
  await page.route('**/api/ai/clis', (route) => route.fulfill({ json: { clis: [{ ...missing[1], found: true, connected: true }] } }));
  await page.route('**/api/tokens', (route) => route.fulfill({ json: { tokens: [{ id: 'test', name: 'Codex CLI', cli: 'codex', trouble: 'codex-login', connect: true, ready: true }] } }));
  await page.route('**/api/ai/clis/codex/check', (route) => route.fulfill({ json: { auth: 'signed-in' } }));
  await page.goto('/settings/ai');
  const provider = page.locator('.ai-cli');
  await expect(provider.getByText('Sign in to Codex', { exact: true })).toBeVisible();
  await expect(provider.getByRole('button', { name: 'Sign in for Codex CLI' })).toBeVisible();
  await expect(provider.getByText(/codex login/)).toHaveCount(0);
  await provider.getByRole('button', { name: 'Check sign-in' }).click();
  await expect(provider.getByText('Signed in', { exact: true })).toBeVisible();
  await expect(provider.getByText('Retry the saved message in your chat.')).toBeVisible();
  await expect(provider.getByText('Sign in to Codex', { exact: true })).toHaveCount(0);
});

test('unsupported platforms have provider installation guides and manual commands', async ({ page }) => {
  await page.route('**/api/ai/clis', async (route) => {
    const res = await route.fetch();
    const { clis } = await res.json();
    for (const cli of clis) Object.assign(cli, { found: false, connected: false, path: undefined, canInstall: false, canSetup: false });
    await route.fulfill({ response: res, json: { clis } });
  });
  await page.goto('/settings/ai');
  const details = page.getByRole('button', { name: 'Setup details' });
  await expect(details).toHaveCount(2);
  for (const button of await details.all()) await button.click();
  await expect(page.getByRole('link', { name: 'Installation guide for Claude Code' })).toHaveAttribute('href', /^https:\/\/code\.claude\.com\//);
  await expect(page.getByRole('link', { name: 'Installation guide for Codex CLI' })).toHaveAttribute('href', /^https:\/\/github\.com\/openai\/codex/);
  await expect(page.getByRole('button', { name: /Copy install command/ })).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Install in terminal…' })).toHaveCount(0);
});

test('Connect AI adds and removes Lanka in Codex’s config (temp folders, stub CLIs)', async ({ page }) => {
  await page.goto('/');
  const dialog = await openProviders(page);
  await dialog.getByRole('button', { name: 'Connect Codex CLI', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Disconnect Codex CLI' })).toBeVisible();
  await expect(dialog.getByText('Added Lanka’s tools in')).toBeVisible();
  await dialog.getByText('Watch it work in a session of your own').click();
  const session = page.waitForResponse((response) => response.url().endsWith('/session') && response.request().method() === 'POST');
  await dialog.getByRole('button', { name: 'Start a session in a terminal' }).click();
  const started = await session;
  expect(started.url()).toContain('/api/ai/clis/codex/session');
  expect(started.status()).toBe(200);
  await dialog.getByRole('button', { name: 'Disconnect Codex CLI' }).click();
  await expect(dialog.getByRole('button', { name: 'Connect Codex CLI', exact: true })).toBeVisible();
});

test('Codex’s model is chosen in Connect AI and saved (stub CLIs)', async ({ page }) => {
  await page.goto('/');
  const dialog = await openProviders(page);
  const model = dialog.locator('.ai-cli').filter({ hasText: 'Codex CLI' }).getByRole('button', { name: /^Model: Default/ });
  await model.click();
  const menu = dialog.getByRole('menu', { name: 'Model' });
  await expect(menu).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole('menu', { name: 'Providers', exact: true })).toHaveCount(0);
  const choices = menu.getByRole('menuitemradio');
  expect(await choices.evaluateAll((rows) => rows.every((row) => {
    const words = row.querySelector('.chat-pick-words')!.getBoundingClientRect();
    const button = row.getBoundingClientRect();
    return words.top >= button.top && words.bottom <= button.bottom;
  }))).toBe(true);
  const saved = () => page.waitForResponse((response) => response.url().endsWith('/api/claude/local/thinking') && response.ok());
  await Promise.all([saved(), dialog.getByRole('menuitemradio', { name: /^GPT-6\.2 Sol/ }).click()]);
  await page.keyboard.press('Escape');
  // Saving the other CLI’s effort must preserve the Codex model.
  await dialog.locator('.ai-cli').filter({ hasText: 'Claude Code' }).getByRole('button', { name: /^Effort:/ }).click();
  await Promise.all([saved(), dialog.getByRole('menuitemradio', { name: /^Medium/ }).click()]);
  await page.reload();
  await dialog.getByRole('button', { name: 'Effort: Medium' }).click();
  await Promise.all([saved(), dialog.getByRole('menu', { name: 'Effort' }).getByRole('menuitemradio', { name: /^Default/ }).click()]);
  await dialog.getByRole('button', { name: 'Model: GPT-6.2 Sol' }).click();
  await dialog.getByRole('menuitem', { name: 'Other model…' }).click();
  await dialog.getByLabel('Model id').fill('codex-test-1');
  await Promise.all([saved(), dialog.getByRole('button', { name: 'Use', exact: true }).click()]);
  await expect(dialog.getByRole('button', { name: 'Model: codex-test-1' })).toBeVisible();
  await page.reload();
  await expect(dialog.getByRole('button', { name: 'Model: codex-test-1' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Model: codex-test-1' }).click();
  await dialog.getByRole('menu', { name: 'Model' }).getByRole('menuitemradio', { name: /^Default/ }).click();
  await expect(dialog.getByRole('button', { name: 'Model: codex-test-1' })).toHaveCount(0);
});

test('overlapping picks on different providers keep the last successful save when the next fails', async ({ page }) => {
  const first = Promise.withResolvers<void>();
  const requests: unknown[] = [];
  await page.route('**/api/claude/local', (route) => route.fulfill({ json: { thinking: { model: '', effort: '' } } }));
  await page.route('**/api/claude/local/thinking', async (route) => {
    const body = route.request().postDataJSON();
    requests.push(body.thinking);
    if (requests.length === 1) {
      await first.promise;
      await route.fulfill({ json: body });
    } else await route.fulfill({ status: 500, json: { error: 'Couldn’t save effort' } });
  });
  await page.goto('/settings/ai');
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  const codex = dialog.locator('.ai-cli').filter({ hasText: 'Codex CLI' });
  const claude = dialog.locator('.ai-cli').filter({ hasText: 'Claude Code' });
  await codex.getByRole('button', { name: 'Model: Default' }).click();
  await codex.getByRole('menuitemradio', { name: 'GPT-6.2 Sol' }).click();
  await page.keyboard.press('Escape');
  await claude.getByRole('button', { name: 'Effort: Default' }).click();
  await claude.getByRole('menuitemradio', { name: 'High', exact: true }).click();
  await expect(claude.getByRole('button', { name: 'Effort: High' })).toBeVisible();
  await expect.poll(() => requests.length).toBe(1);
  first.resolve();
  await expect(claude.getByText('Couldn’t save effort')).toBeVisible();
  await expect(codex.getByRole('button', { name: 'Model: GPT-6.2 Sol' })).toBeVisible();
  await expect(claude.getByRole('button', { name: 'Effort: Default' })).toBeVisible();
  const thinking = { model: '', effort: '', models: { codex: 'gpt-6.2-sol' } };
  expect(requests).toEqual([thinking, { ...thinking, effort: 'high' }]);
});

test('Codex runs on send and offers retry for a silent CLI without duplicating a message', async ({ page }) => {
  await page.goto('/');
  const dialog = await openProviders(page);
  await dialog.getByRole('button', { name: 'Connect Codex CLI', exact: true }).click();
  try {
    await expect(dialog.getByText('Configured', { exact: true })).toBeVisible();
    await expect(dialog.getByText(/No terminal needed/)).toBeVisible();
    await dialog.getByRole('button', { name: 'Open chat with Codex CLI' }).click();
    await expect(dialog).toHaveCount(0);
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
