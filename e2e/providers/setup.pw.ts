import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';
import { test } from './fixture.ts';

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const signIn = (page: Page, name: string) => page.getByRole('link', { name: `Open sign-in for ${name}` });
const read = (file: string) => readFileSync(file, 'utf8');

async function workspace(page: Page, url: string) {
  // Bypass the unrelated canvas tour.
  const api = page.request;
  await api.put(url + '/api/me/onboarding', { data: { tipsOff: true, tour: 'ended' }, failOnStatusCode: true });
  const project = await api.post(url + '/api/projects', { data: { name: 'Orbital' }, failOnStatusCode: true });
  await api.post(url + '/api/canvases', { data: { title: 'Plans', projectId: (await project.json()).id }, failOnStatusCode: true });
  await page.goto(url + '/settings/ai');
}

test('empty computer → both native installers → one browser at a time → both first replies', async ({ machine, page }) => {
  const { url, file } = machine;
  const status = async () => (await (await page.request.get(url + '/api/ai/clis/setup')).json()).setups;
  for (const id of ['claude', 'codex']) writeFileSync(file('hold-' + id), '');
  await expect(button(page, 'Set up Claude Code')).toBeVisible();
  await expect(button(page, 'Set up Codex CLI')).toBeVisible();
  await button(page, 'Set up all').click();
  for (const id of ['claude', 'codex']) await expect.poll(() => existsSync(file(id + '.installs'))).toBe(true);
  await expect(page.getByText('Installing…')).toHaveCount(2);
  unlinkSync(file('hold-claude'));
  await expect(signIn(page, 'Claude Code')).toHaveAttribute('href', /^https:\/\/claude.ai\/oauth\//);
  unlinkSync(file('hold-codex'));
  await expect(page.getByText('Up next')).toBeVisible();
  expect(await status()).toMatchObject({ claude: { phase: 'awaiting-code' }, codex: { phase: 'queued' } });
  expect(read(file('codex.calls'))).not.toContain('app-server');
  await page.getByLabel('Authorization code for Claude Code').fill('example#state');
  await button(page, 'Submit code for Claude Code').click();
  await expect(signIn(page, 'Codex CLI')).toHaveAttribute('href', /^https:\/\/auth\.openai\.com\/oauth\//);
  writeFileSync(file('finish-codex'), '');
  await expect.poll(status).toEqual({ claude: { phase: 'ready' }, codex: { phase: 'ready' } });
  expect(read(file('codex-config/config.toml'))).toContain('[mcp_servers.lanka]');
  expect(read(file('claude-config/settings.json'))).toContain('lanka@lanka');
  expect(existsSync(file('configured-claude'))).toBe(true);
  await button(page, 'Start using Lanka').click();
  await workspace(page, url);
  for (const [id, name] of [['codex', 'Codex CLI'], ['claude', 'Claude Code']] as const) {
    await button(page, 'Open chat with ' + name).click();
    const input = page.getByRole('textbox', { name: 'Message to ' + name + ' on this computer', exact: true });
    await input.fill('First question');
    await input.press('Enter');
    await expect(page.getByText('Reply from ' + id, { exact: true })).toBeVisible();
    expect(read(file(id + '.installs')).trim()).toBe('install');
    if (id === 'codex') await page.goto(url + '/settings/ai');
  }
  expect(existsSync(file('terminal.log'))).toBe(false);
});

test('skip, return in Settings, cancel, recover from installer failure and resume sign-in after reload', async ({ machine, page }) => {
  const { url, file } = machine;
  await button(page, 'Start without an agent').click();
  await workspace(page, url);
  expect(existsSync(file('codex.installs'))).toBe(false);
  writeFileSync(file('hold-codex'), '');
  await button(page, 'Set up Codex CLI').click();
  await expect.poll(() => existsSync(file('codex.installs'))).toBe(true);
  await button(page, 'Cancel setup for Codex CLI').click();
  await expect(page.getByText('Setup cancelled')).toBeVisible();
  unlinkSync(file('hold-codex'));
  writeFileSync(file('fail-codex'), '');
  const retry = button(page, 'Retry setup for Codex CLI');
  await retry.click();
  await expect(page.getByText('Setup failed')).toBeVisible();
  await expect(page.getByText(/private installer diagnostic/)).toHaveCount(0);
  unlinkSync(file('fail-codex'));
  await retry.click();
  await expect(signIn(page, 'Codex CLI')).toBeVisible();
  await button(page, 'Cancel setup for Codex CLI').click();
  await retry.click();
  await expect(signIn(page, 'Codex CLI')).toBeVisible();
  await page.reload();
  await expect(signIn(page, 'Codex CLI')).toBeVisible();
  writeFileSync(file('finish-codex'), '');
  await expect(button(page, 'Open chat with Codex CLI')).toBeVisible();
  expect(read(file('codex.installs')).trim().split(/\r?\n/)).toHaveLength(3);
  expect(read(file('codex.calls')).match(/app-server/g)).toHaveLength(2);
  expect(existsSync(file('claude.installs'))).toBe(false);
  expect(existsSync(file('terminal.log'))).toBe(false);
});

test('Claude reuses a signed-in install and repairs missing registration without losing personal settings', async ({ machine, page }) => {
  const { url, file } = machine;
  const settings = file('claude-config/settings.json');
  writeFileSync(settings, JSON.stringify({ theme: 'dark' }));
  writeFileSync(file('claude.signed'), '');
  await button(page, 'Set up Claude Code').click();
  await button(page, 'Start using Lanka').click();
  await workspace(page, url);
  await expect(button(page, 'Open chat with Claude Code')).toBeVisible();
  expect(JSON.parse(read(settings)).theme).toBe('dark');
  // Simulate resetting Claude without wiping Lanka's local agent token.
  writeFileSync(settings, JSON.stringify({ theme: 'light' }));
  await page.reload();
  await button(page, 'Set up Claude Code').click();
  await expect(button(page, 'Open chat with Claude Code')).toBeVisible();
  expect(JSON.parse(read(settings))).toMatchObject({ theme: 'light', enabledPlugins: { 'lanka@lanka': true } });
  expect(read(file('claude.calls'))).not.toContain('auth login');
  expect(read(file('claude.installs')).trim()).toBe('install');
  expect(existsSync(file('codex.installs'))).toBe(false);
});
