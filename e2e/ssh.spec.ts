// The desktop SSH control talks only to the engine. A mock avoids live SSH sessions and local keys.
import type { SshAction, SshStatus } from '../packages/core/src/api.ts';
import { expect, test, type Page } from './test.ts';
import { stateOf } from './people.ts';

test.use({ storageState: stateOf('ann') });

const publicKey = 'ssh-ed25519 AAAADesktopKey';
const config = { host: 'server.example', user: 'forward', port: 22, hostKey: 'ssh-ed25519 AAAAServerKey', auto: true };

async function mockSsh(page: Page, initial: SshStatus = { status: 'off' }) {
  const calls: SshAction[] = [];
  let info = initial;
  await page.route('**/api/ssh', (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as SshAction;
      calls.push(body);
      switch (body.action) {
        case 'key': info = { ...info, publicKey }; break;
        case 'connect': info = { config, publicKey, status: 'connecting' }; break;
        case 'stop': info = { ...info, status: 'paused', message: undefined }; break;
        case 'reconnect': info = { ...info, status: 'connected', message: undefined }; break;
        case 'forget': info = { status: 'off' }; break;
      }
    }
    return route.fulfill({ json: info });
  });
  return { calls, update: (next: SshStatus) => { info = next; } };
}

test('SSH setup shows only public keys and leaves the invitation for the person to paste', async ({ page }) => {
  const ssh = await mockSsh(page);
  await page.goto('/join');
  await page.getByRole('button', { name: /SSH tunnel/ }).click();
  const dialog = page.getByRole('dialog', { name: 'SSH tunnel' });
  await expect(dialog).toContainText('without a passphrase');
  expect(ssh.calls).toEqual([]);
  await dialog.getByRole('button', { name: 'Create SSH key' }).click();
  await expect(dialog).toContainText(publicKey);
  await dialog.getByRole('button', { name: 'Copy key' }).click();
  await dialog.getByLabel('SSH host').fill(config.host);
  await dialog.getByLabel('SSH username').fill(config.user);
  const connect = dialog.getByRole('button', { name: 'Connect tunnel' });
  await dialog.getByLabel('Server public key').fill('SHA256:fingerprint');
  await expect(connect).toBeDisabled();
  await dialog.getByLabel('Server public key').fill(publicKey);
  await expect(connect).toBeDisabled();
  await expect(dialog).toContainText('this computer’s key');
  await dialog.getByLabel('Server public key').fill(config.hostKey);
  await expect(dialog.getByLabel('Port')).toHaveValue('22');
  await expect(dialog.getByLabel('Connect when Lanka starts')).toBeChecked();
  await connect.click();
  await expect(dialog.getByRole('status')).toContainText('Connecting');
  expect(ssh.calls).toEqual([{ action: 'key' }, { action: 'connect', ...config }]);
  await expect(dialog.getByRole('link', { name: 'Request access' })).toHaveCount(0);
  ssh.update({ status: 'connected', config, publicKey });
  await expect(dialog.getByRole('link', { name: 'Request access' })).toHaveAttribute('href', 'http://127.0.0.1:3400/#request');
  await dialog.getByRole('button', { name: 'Paste an invitation' }).click();
  await expect(page.getByLabel('Invitation link')).toBeFocused();
  await expect(page.getByLabel('Invitation link')).toHaveValue('');
});

test('Accounts keeps a saved SSH destination locked, stops retries, reconnects and confirms deletion', async ({ page }) => {
  const ssh = await mockSsh(page, { status: 'retrying', config, publicKey, message: 'Connection interrupted.' });
  await page.goto('/settings/accounts');
  await page.getByRole('button', { name: /SSH tunnel.*Retrying/ }).click();
  const dialog = page.getByRole('dialog', { name: 'SSH tunnel' });
  await expect(dialog).toContainText('Connection interrupted.');
  await expect(dialog).toContainText('forward@server.example:22');
  await expect(dialog.getByLabel('SSH host')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Stop tunnel' }).click();
  await expect(dialog).toContainText('Paused');
  await dialog.getByRole('button', { name: 'Reconnect' }).click();
  await expect(dialog).toContainText('Connected');
  const forget = dialog.getByRole('button', { name: 'Forget tunnel…' });
  await forget.click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click();
  expect(ssh.calls).toEqual([{ action: 'stop' }, { action: 'reconnect' }]);
  await forget.click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Forget tunnel' }).click();
  await expect(dialog.getByRole('button', { name: 'Create SSH key' })).toBeVisible();
  expect(ssh.calls.at(-1)).toEqual({ action: 'forget' });
});

test('SSH can restart automatically with the same server pin and reports a profile lock', async ({ page }) => {
  const ssh = await mockSsh(page, { status: 'paused', config: { ...config, auto: false }, publicKey });
  await page.goto('/settings/accounts');
  await page.getByRole('button', { name: /SSH tunnel.*Paused/ }).click();
  const dialog = page.getByRole('dialog', { name: 'SSH tunnel' });
  await dialog.getByText('View public keys').click();
  await expect(dialog).toContainText(config.hostKey);
  await dialog.getByLabel('Connect when Lanka starts').check();
  await dialog.getByRole('button', { name: 'Reconnect' }).click();
  await expect(dialog).toContainText('Connecting');
  expect(ssh.calls).toEqual([{ action: 'connect', ...config }]);
  await page.route('**/api/ssh', (route) => route.request().method() === 'POST'
    ? route.fulfill({ status: 409, json: { error: 'An existing workspace uses this profile.' } })
    : route.fallback());
  await dialog.getByRole('button', { name: 'Forget tunnel…' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Forget tunnel' }).click();
  await expect(dialog.getByRole('alert')).toContainText('An existing workspace uses this profile.');
  await expect(dialog.getByLabel('SSH host')).toHaveCount(0);
});

test('a paused tunnel allows correcting a mistyped host and pin before joining without deleting the device key', async ({ page }) => {
  const wrong = { ...config, host: 'mistyped.example', hostKey: 'ssh-ed25519 AAAAWrongKey' };
  const ssh = await mockSsh(page, { status: 'paused', config: wrong, publicKey });
  await page.goto('/settings/accounts');
  await page.getByRole('button', { name: /SSH tunnel.*Paused/ }).click();
  const dialog = page.getByRole('dialog', { name: 'SSH tunnel' });
  await dialog.getByRole('button', { name: 'Edit details' }).click();
  await expect(dialog.getByLabel('SSH host')).toHaveValue(wrong.host);
  await dialog.getByLabel('SSH host').fill(config.host);
  await dialog.getByLabel('Server public key').fill(config.hostKey);
  await dialog.getByRole('button', { name: 'Connect tunnel' }).click();
  await expect(dialog).toContainText('Connecting');
  expect(ssh.calls).toEqual([{ action: 'connect', ...config }]);
});
