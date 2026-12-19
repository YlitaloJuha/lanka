// Exercise optional delivery controls with intercepted host responses. No mail leaves the browser.
import path from 'node:path';
import { expect, test, type Page } from './test.ts';

const url = 'https://lanka.example.test';
const files = path.join(import.meta.dirname, '../apps/host-rs/assets/admin');
const recipient = { id: 'r1', name: 'Elli', email: 'elli@example.test' };
const link = { ...recipient, link: url + '/join/example', password: 'test-code', expiresAt: '2027-03-03T11:00:00Z' };

async function dashboard(page: Page, configured: boolean, passwords = false, health: Record<string, unknown> = {}) {
  const calls: { op: string; args: Record<string, unknown> }[] = [];
  const results: Record<string, unknown> = {
    status: { running: true, url, urlSet: true },
    health: { running: true, disk: {}, blobs: {}, ...health },
    'mail.status': { configured, passwords },
    'teams.list': { teams: [{ id: 't1', name: 'Harbor' }] },
    'teams.projects': { projects: [] },
    'teams.invites': { invites: [] },
    'people.list': { people: [{ id: 'u1', name: 'Elli', contactEmail: recipient.email, teams: ['Harbor'] }] },
    'people.devices': { devices: [] },
    'people.resetPassword': link,
    'requests.list': {
      requests: [{ ...recipient, createdAt: '2027-03-01T11:00:00Z' }],
      invitations: [{ ...recipient, id: 'i1', team: 'Harbor', expiresAt: link.expiresAt }],
    },
    'requests.invite': { ...link, delivery: 'manual' },
    'requests.approve': { ...link, delivery: 'sent' },
    'requests.resend': { ...link, delivery: 'failed' },
  };
  const checks = [
    { status: 'current', current: '1.0.0', latest: '1.0.0' },
    { status: 'empty', current: '1.0.0' },
    { status: 'available', current: '1.0.0', latest: '1.1.0' },
  ];
  await page.route(url + '/**', (route) => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname;
    if (pathname === '/admin/') return route.fulfill({ path: path.join(files, 'index.html') });
    if (pathname === '/admin.js' || pathname === '/admin.css') return route.fulfill({ path: path.join(files, pathname.slice(1)) });
    if (pathname === '/admin/api/sign-in') return route.fulfill({ json: { ok: true, session: 'operator' } });
    if (pathname === '/admin/api/context') return route.fulfill({ json: { data: '/tmp' } });
    if (pathname !== '/admin/api/call') return route.abort();
    const call = request.postDataJSON();
    calls.push(call);
    if (call.op === 'host.checkUpdate') {
      const result = checks.shift();
      return route.fulfill({ json: result ? { ok: true, result } : { ok: false, error: 'Could not reach GitHub.' } });
    }
    return route.fulfill({ json: { ok: true, result: results[call.op] } });
  });
  await page.goto(url + '/admin/#t=' + 'A'.repeat(43));
  await page.getByRole('link', { name: 'Access requests', exact: true }).click();
  return (op: string) => calls.filter((c) => c.op === op).map((c) => c.args);
}

test('Personal links require fresh email consent, with manual fallback after a delivery error', async ({ page }) => {
  const calls = await dashboard(page, true);
  const email = page.getByRole('checkbox', { name: 'Email the link' });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Review').click();
  await expect(email).not.toBeChecked();
  await email.check();
  await button('Approve and invite').click();
  await expect(page.getByRole('dialog')).toContainText('emailed the link to elli@example.test');
  expect(calls('requests.approve')).toEqual([{ id: recipient.id, team: 't1', emailLink: true }]);
  await button('Done').click();

  await button('Replace').click();
  await expect(email).not.toBeChecked();
  await email.check();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Replace' }).click();
  await expect(page.getByRole('alert')).toContainText('send this same link manually');
  await expect(page.locator('dialog code')).toHaveText([link.link, link.password]);
  expect(calls('requests.resend')).toEqual([{ id: 'i1', emailLink: true }]);
  await button('Done').click();

  await button('Invite person').click();
  await page.getByLabel('Name', { exact: true }).fill('Elli');
  await email.check();
  await page.getByLabel('Email', { exact: true }).fill(recipient.email);
  await expect(email).not.toBeChecked();
  await button('Create invitation').click();
  await expect(page.getByRole('dialog')).toContainText('Share the link only with elli@example.test');
  expect(calls('requests.invite')).toEqual([{ name: 'Elli', email: recipient.email, team: 't1', emailLink: false }]);
});

for (const enabled of [false, true]) {
  test(`Operator password reset when password login is ${enabled ? 'enabled' : 'disabled'}`, async ({ page }) => {
    const calls = await dashboard(page, false, enabled);
    await page.getByRole('button', { name: 'Review' }).click();
    await expect(page.getByRole('checkbox', { name: 'Email the link' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('navigation').getByRole('link', { name: 'People' }).click();
    await page.getByRole('link', { name: 'Elli' }).click();
    await page.getByRole('button', { name: 'Recovery link' }).click();
    await expect(page.getByRole('alertdialog')).toContainText('Existing devices stay signed in');
    await page.getByRole('button', { name: 'Cancel' }).click();
    expect(calls('people.recover')).toEqual([]);
    const reset = page.getByRole('button', { name: 'Reset password' });
    if (!enabled) return expect(reset).toHaveCount(0);
    await reset.click();
    await expect(page.getByRole('alertdialog')).toContainText('all existing devices will be revoked');
    await page.getByRole('button', { name: 'Cancel' }).click();
    expect(calls('people.resetPassword')).toEqual([]);
    await reset.click();
    await page.getByRole('button', { name: 'Create reset link' }).click();
    await expect(page.locator('dialog code')).toHaveText([link.link, link.password]);
    expect(calls('people.resetPassword')).toEqual([{ user: 'u1' }]);
  });
}

test('Checking GitHub Releases is manual and never upgrades the host', async ({ page }) => {
  const calls = await dashboard(page, false);
  await page.getByRole('navigation').getByRole('link', { name: 'Health' }).click();
  const check = page.getByRole('button', { name: 'Check for updates' });
  await expect(check).toBeVisible();
  expect(calls('host.checkUpdate')).toEqual([]);
  await check.click();
  await expect(page.getByText('Lanka 1.0.0 is up to date.')).toBeVisible();
  await check.click();
  await expect(page.getByText('No published release found')).toBeVisible();
  await check.click();
  await expect(page.getByText('Lanka 1.1.0 is available.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'View release on GitHub' })).toHaveAttribute('href', 'https://github.com/YlitaloJuha/lanka/releases/latest');
  await expect(page.getByText('docker compose pull lanka')).toBeVisible();
  await expect(page.getByText('docker compose up -d --build --wait')).toBeVisible();
  await check.click();
  await expect(page.getByText('Could not reach GitHub.')).toBeVisible();
  expect(calls('host.checkUpdate')).toEqual([{}, {}, {}, {}]);
});

test('Health separates a failed attempt from the last snapshot and warns about disk space', async ({ page }) => {
  await dashboard(page, false, false, {
    disk: { free: 500000000, total: 10000000000, level: 'critical' },
    lastBackup: { ok: false, at: '2027-01-03T03:00:00Z', error: 'Drive full' },
    backup: { count: 2, keep: 7, nextAt: null, latest: { at: '2027-01-01T03:00:00Z', stale: true, missingFiles: 2 } },
  });
  for (const name of ['Overview', 'Health']) {
    await page.getByRole('navigation').getByRole('link', { name }).click();
    await expect(page.getByText('95% used')).toBeVisible();
    await expect(page.getByText('Critically low disk space')).toBeVisible();
    await expect(page.getByText('Drive full')).toBeVisible();
    await expect(page.getByText('over 36 hours old')).toBeVisible();
    await expect(page.getByText('2 files missing')).toBeVisible();
    await expect(page.getByText('Nightly backups are off')).toBeVisible();
  }
});

test('Missing readings do not imply a full disk or disabled backups', async ({ page }) => {
  await dashboard(page, false);
  await page.getByRole('navigation').getByRole('link', { name: 'Health' }).click();
  await expect(page.getByText('Disk space unavailable')).toBeVisible();
  await expect(page.getByText('Backup status unavailable')).toBeVisible();
  await expect(page.locator('body')).not.toContainText(/NaN|undefined|Nightly backups are off|low disk space/);
});
