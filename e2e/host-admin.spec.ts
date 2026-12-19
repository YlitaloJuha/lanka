// The host's admin page (`lanka-host admin`, on its own data folder): its link signs in once, then the first admin, a team and a
// person from the browser.

import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { HOST_BIN } from './binaries.ts';
import { firstStart, freshEngine } from './people.ts';
import { PORT } from './ports.ts';
import { expect, test } from './test.ts';

test('The admin page makes the first admin, a team and someone in it; its link signs in only once', async ({ page, browser }) => {
  const data = mkdtempSync(path.join(tmpdir(), 'lanka-admin-'));
  const child = spawn(HOST_BIN, ['admin', '--no-open', '--port', '0'], {
    env: { ...process.env, LANKA_HOST_DATA: data, LANKA_HOST_URL: 'https://lanka.example.test' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    const link = await new Promise<string>((resolve, reject) => {
      let out = '';
      child.stdout.on('data', (b: Buffer) => {
        out += b.toString();
        const m = out.match(/http:\/\/127\.0\.0\.1:\d+\/#t=\S+/);
        if (m) resolve(m[0]);
      });
      child.on('exit', (code) => reject(new Error(`lanka-host admin exited with ${code}: ${out}`)));
    });

    await page.goto(link);
    await expect(page.getByRole('heading', { name: 'Set up this host' })).toBeVisible();
    await expect(page).not.toHaveURL(/#t=/);
    await page.getByLabel('Their name').fill('Ann');
    await page.getByRole('button', { name: 'Make the first admin' }).click();
    const made = page.getByRole('dialog', { name: 'Ann is the host’s admin' });
    await expect(made).toContainText('https://lanka.example.test/join/');
    await made.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByRole('link', { name: 'Team', exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'New team' }).click();
    await page.getByRole('dialog', { name: 'New team' }).getByLabel('Name').fill('Bravo');
    await page.getByRole('button', { name: 'Create team' }).click();
    // A refusal shows in the dialog, where it can be read
    await page.getByRole('button', { name: 'New team' }).click();
    const again = page.getByRole('dialog', { name: 'New team' });
    await again.getByLabel('Name').fill('Bravo');
    await again.getByRole('button', { name: 'Create team' }).click();
    await expect(again.getByRole('alert')).toContainText('Bravo');
    await again.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('link', { name: 'Bravo', exact: true }).click();
    await page.getByRole('button', { name: 'Add someone' }).click();
    await page.getByRole('dialog', { name: 'Add someone to Bravo' }).getByLabel('Their name').fill('Bea');
    await page.getByRole('button', { name: 'Make their account' }).click();
    const setup = page.getByRole('dialog', { name: 'Setup link for Bea' });
    await expect(setup).toContainText('Password');
    await setup.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByRole('region', { name: 'People' }).getByRole('link', { name: 'Bea' })).toBeVisible();

    await page.getByRole('link', { name: 'People', exact: true }).click();
    await expect(page.getByRole('row', { name: /Bea\s+User\s+Bravo/ })).toBeVisible();

    // Another browser can't sign in with the same link
    const other = await browser.newContext();
    const second = await other.newPage();
    await second.goto(link);
    await expect(second.getByRole('heading', { name: 'Sign in from the terminal' })).toBeVisible();
    await expect(second.getByText('This link was used or replaced')).toBeVisible();
    await other.close();
  } finally {
    child.kill();
    rmSync(data, { recursive: true, force: true });
  }
});

type Dashboard = { url: string; download: string; env: NodeJS.ProcessEnv };

async function withDashboard(run: (info: Dashboard) => Promise<void>, passwords = false) {
  const data = mkdtempSync(path.join(tmpdir(), 'lanka-dashboard-'));
  const port = String(PORT + 3003);
  const url = 'http://127.0.0.1:' + port;
  const download = 'https://downloads.example.test/lanka?os=mac&source=host';
  const env = {
    ...process.env,
    LANKA_HOST_DATA: data,
    LANKA_HOST_PORT: port,
    LANKA_HOST_BIND: '127.0.0.1',
    LANKA_HOST_URL: url,
    LANKA_HOST_WEB_ADMIN: '1',
    LANKA_HOST_PASSWORDS: passwords ? '1' : '0',
    LANKA_HOST_DOWNLOAD_URL: download,
    LANKA_HOST_BACKUPS: path.join(data, 'backups'),
  };
  const host = spawn(HOST_BIN, ['serve'], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  const closed = new Promise((resolve) => host.on('exit', resolve));
  try {
    await new Promise<void>((resolve, reject) => {
      host.stdout.on('data', (b: Buffer) => {
        if (b.toString().includes('Lanka host listening')) resolve();
      });
      host.on('exit', (code) => reject(new Error('Host exited with ' + code)));
    });
    await run({ url, download, env });
  } finally {
    host.kill();
    await closed;
    rmSync(data, { recursive: true, force: true });
  }
}

test('Hosted admin signs in once, creates a team invitation and revokes it from Overview', async ({ page, browser }) => {
  await withDashboard(async ({ url, download, env }) => {
    await page.goto(url);
    await expect(page.getByRole('link', { name: 'Get Lanka' })).toHaveAttribute('href', download);
    await page.getByRole('link', { name: 'Host admin' }).click();
    await expect(page.getByLabel('Admin code or link')).toBeVisible();
    const link = JSON.parse(execFileSync(HOST_BIN, ['admin-link', '--json'], { env, encoding: 'utf8' })).link;
    await page.goto(link);
    await expect(page.getByRole('heading', { name: 'Set up this host' })).toBeVisible();
    await expect(page).not.toHaveURL(/#t=/);
    await page.getByLabel('Their name').fill('Ann');
    await page.getByLabel('The first team').fill('Pilot');
    await page.getByRole('button', { name: 'Make the first admin' }).click();
    await page.getByRole('dialog', { name: 'Ann is the host’s admin' }).getByRole('button', { name: 'Done' }).click();
    await expect(page.getByRole('region', { name: 'Host' })).toContainText('Running');
    await page.reload();
    await page.getByRole('button', { name: 'Shared link' }).click();
    const dialog = page.getByRole('dialog', { name: 'Invite link to Pilot' });
    await expect(dialog.getByLabel('Joins')).toHaveValue('');
    await dialog.getByLabel('People who can use it').fill('2');
    await dialog.getByRole('button', { name: 'Make the link' }).click();
    await expect(dialog).toContainText(url + '/join/');
    const invite = await dialog.locator('code').first().innerText();
    const password = await dialog.locator('code').nth(1).innerText();
    await dialog.getByRole('button', { name: 'Done' }).click();

    const guest = await browser.newPage();
    await guest.goto(invite);
    await expect(guest.getByRole('heading', { name: 'Join Pilot' })).toBeVisible();
    await expect(guest.getByRole('link', { name: 'Get Lanka' })).toHaveAttribute('href', download);

    // A real desktop engine joins from the dashboard's link. Revoke its remaining use.
    const engine = await freshEngine();
    try {
      const teammate = await browser.newPage({ baseURL: engine.url });
      await firstStart(teammate, 'Lee');
      await teammate.getByRole('dialog', { name: 'New canvas' }).getByRole('button', { name: 'Join workspace' }).click();
      await teammate.getByLabel('Invitation link', { exact: true }).fill(invite);
      await teammate.getByRole('button', { name: 'Preview invitation' }).click();
      await expect(teammate.getByRole('heading', { name: 'Join Pilot on ' + new URL(url).host })).toBeVisible();
      await teammate.getByLabel('Invite password').fill(password);
      await teammate.getByRole('button', { name: 'Join as Lee' }).click();
      await expect(teammate.getByRole('list', { name: 'Accounts' })).toContainText('Pilot');
      await teammate.close();
    } finally {
      await engine.stop();
    }
    await page.getByRole('button', { name: 'Refresh' }).click();
    await expect(page.getByRole('region', { name: 'Host' }).getByRole('link', { name: /People/ })).toContainText('2');
    await expect(page.getByRole('row', { name: /Team\s+1/ })).toBeVisible();
    await page.getByRole('button', { name: 'Revoke' }).click();
    await page.getByRole('button', { name: 'Revoke' }).last().click();
    await expect(page.getByText('No live invite links.')).toBeVisible();
    expect((await guest.reload())?.status()).toBe(404);

    await guest.goto(link);
    await expect(guest.getByRole('alert')).toContainText('expired or used link');
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByLabel('Admin code or link')).toBeVisible();
    await guest.close();
  });
});

test('A colleague starts from a server address and activates a personal invitation to a branded workspace', async ({ browser, page }) => {
  await withDashboard(async ({ url, env }) => {
    const cli = (...args: string[]) => JSON.parse(execFileSync(HOST_BIN, [...args, '--json'], { env, encoding: 'utf8' }));
    const first = cli('first-admin', 'Aino', '--team', 'Harbor');
    await page.goto(cli('admin-link').link);
    await page.getByRole('link', { name: 'Settings', exact: true }).click();
    await page.getByLabel('Server name').fill('Harbor Studio');
    await page.locator('input[type=file]').setInputFiles('apps/web/public/icon-192.png');
    await expect(page.locator('.host-profile img')).toBeVisible();
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Server settings saved.')).toBeVisible();

    const owner = await freshEngine();
    const guest = await freshEngine();
    try {
      const a = await browser.newPage({ baseURL: owner.url });
      await firstStart(a, 'Aino');
      const token = new URL(first.link).pathname.split('/').pop();
      expect((await a.request.post('/api/join', { data: { host: url, token, password: first.password } })).ok()).toBe(true);
      const project = await (await a.request.post('/api/projects', { data: { name: 'Field station' } })).json();
      const board = await (await a.request.post('/api/canvases', { data: { projectId: project.id, title: 'Station enclosure', template: 'engineering-review' } })).json();
      expect((await a.request.post('/api/projects/' + project.id + '/publish', { data: { host: url } })).ok()).toBe(true);

      const b = await browser.newPage({ baseURL: guest.url });
      await firstStart(b, 'Elli');
      await b.getByRole('dialog', { name: 'New canvas' }).getByRole('button', { name: 'Join workspace' }).click();
      await b.getByRole('button', { name: 'Request access' }).click();
      const address = b.getByLabel('Server address');
      await address.fill('harbor.example');
      const open = b.getByRole('link', { name: 'Open server' });
      await expect(open).toHaveAttribute('href', 'https://harbor.example/#request');
      await address.fill('https://person@harbor.example');
      await expect(open).toHaveCount(0);
      await address.fill(url);
      const popup = b.waitForEvent('popup');
      await open.click();
      const site = await popup;
      await expect(site.getByRole('heading', { name: 'Harbor Studio' })).toBeVisible();
      await expect(site.locator('img.logo')).toBeVisible();
      await site.getByLabel('Your name').fill('Elli');
      await site.getByLabel('Work email').fill('elli@example.test');
      await site.getByLabel('Message').fill('Field station project');
      await site.getByRole('button', { name: 'Send request' }).click();
      await expect(site.getByRole('status')).toContainText('Request received');

      await page.getByRole('link', { name: 'Access requests', exact: true }).click();
      await expect(page.getByText('elli@example.test')).toBeVisible();
      await page.getByRole('button', { name: 'Review', exact: true }).click();
      const review = page.getByRole('dialog', { name: 'Review access request' });
      await review.getByLabel('Project', { exact: true }).selectOption({ label: 'Field station' });
      await expect(review.getByLabel('Role')).toHaveValue('viewer');
      await review.getByLabel('Role').selectOption('editor');
      await review.getByRole('button', { name: 'Approve and invite' }).click();
      const invitation = page.getByRole('dialog', { name: 'Invitation for Elli' });
      const link = await invitation.locator('code').first().innerText();
      const password = await invitation.locator('code').nth(1).innerText();
      await invitation.getByRole('button', { name: 'Done' }).click();
      await b.getByRole('button', { name: 'I have an invitation' }).click();
      await b.getByLabel('Invitation link', { exact: true }).fill(link);
      await b.getByRole('button', { name: 'Preview invitation' }).click();
      await expect(b.getByRole('heading', { name: /Join Field station in Harbor/ })).toBeVisible();
      await expect(b.getByText(/invited as an editor/)).toBeVisible();
      await b.getByLabel('Invitation code').fill(password);
      await b.getByRole('button', { name: 'Join as Elli' }).click();
      const workspace = b.getByRole('button', { name: /^Harbor on / });
      await expect(workspace).toHaveAttribute('aria-pressed', 'true');
      await expect(workspace.locator('img')).toBeVisible();
      await b.getByRole('navigation', { name: 'Project canvases' }).getByTitle('Station enclosure').click();
      await expect(b).toHaveURL(guest.url + '/c/' + board.id);
      expect((await site.goto(link))?.status()).toBe(404);
      await Promise.all([a.close(), b.close(), site.close()]);
    } finally {
      await Promise.all([owner.stop(), guest.stop()]);
    }
  });
});

test('personal sign-up, another computer and operator password reset', async ({ browser, page }) => {
  await withDashboard(async ({ url, env }) => {
    const cli = (...args: string[]) => JSON.parse(execFileSync(HOST_BIN, [...args, '--json'], { env, encoding: 'utf8' }));
    cli('first-admin', 'Ann', '--team', 'Harbor');
    await page.goto(cli('admin-link').link);
    await page.getByRole('button', { name: 'Invite person' }).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Name', { exact: true }).fill('Elli');
    const email = 'elli@example.test';
    await dialog.getByLabel('Email', { exact: true }).fill(email);
    await dialog.getByRole('button', { name: 'Create invitation' }).click();
    const readLink = async () => {
      const link = await dialog.locator('code').first().innerText();
      const code = await dialog.locator('code').nth(1).innerText();
      await dialog.getByRole('button', { name: 'Done' }).click();
      return { link, code };
    };
    const invite = await readLink();
    const one = await freshEngine();
    const two = await freshEngine();
    const first = await browser.newPage({ baseURL: one.url });
    const second = await browser.newPage({ baseURL: two.url });
    try {
      await firstStart(first, 'Elli');
      await firstStart(second, 'Elli');
      const old = 'the first local test phrase';
      const next = 'a new local test phrase';
      const enroll = async ({ link, code }: typeof invite, pass: string, reset: boolean) => {
        await first.goto('/join');
        await first.getByLabel('Invitation link', { exact: true }).fill(link);
        await first.getByRole('button', { name: 'Preview invitation' }).click();
        await first.getByLabel('Invitation code').fill(code);
        await first.getByLabel('New password', { exact: true }).fill(pass);
        await first.getByLabel('Confirm password', { exact: true }).fill(pass);
        await first.getByRole('button', { name: reset ? 'Reset password' : 'Join as Elli' }).click();
        await expect(first).toHaveURL(/settings\/accounts/);
        expect((await page.request.get(link)).status()).toBe(404);
      };
      await enroll(invite, old, false);
      await second.goto('/join');
      await second.getByRole('button', { name: 'Sign in with password' }).click();
      await second.getByLabel('Server address').fill(url);
      await second.getByLabel('Email', { exact: true }).fill(email);
      await second.getByLabel('Password', { exact: true }).fill(old);
      await second.getByRole('button', { name: 'Sign in', exact: true }).click();
      await expect(second).toHaveURL(/settings\/accounts/);
      const accounts = () => second.request.get('/api/accounts?check=1').then((r) => r.json());
      expect((await accounts()).accounts[0].teams[0].name).toBe('Harbor');
      await page.getByRole('link', { name: 'People', exact: true }).click();
      await page.getByText('Elli', { exact: true }).first().click();
      await page.getByRole('button', { name: 'Reset password' }).click();
      await page.getByRole('button', { name: 'Create reset link' }).click();
      await enroll(await readLink(), next, true);
      await expect.poll(async () => (await accounts()).accounts[0].state).not.toBe('signed-in');
      const signIn = (password: string) => second.request.post('/api/accounts/password', { data: { host: url, email, password } });
      expect((await signIn(old)).status()).toBe(422);
      expect((await signIn(next)).ok()).toBe(true);
    } finally {
      await Promise.all([first.close(), second.close()]);
      await Promise.all([one.stop(), two.stop()]);
    }
  }, true);
});
