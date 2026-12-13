// Publish, invite, join (issue #25 Y4): Ann publishes a local project to the host and makes an invite link with its
// password; Bea opens it (the app turns `lanka://join` into her engine's /join page), types the password, joins as her
// name (a new account on the host, or the one her computer has there), and both edit one canvas. A wrong password is
// refused. Add a device brings Bea's second computer onto the same account.

import type { Browser, Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { addNote, ANN, arrived, BEA, firstStart, freshEngine, newCanvas, pageAs } from './people.ts';
import { HOST_URL, HOST_VIA } from './ports.ts';

const hostName = new URL(HOST_URL).host;

test('Ann publishes and invites; Bea joins through the link; both edit the same canvas', async ({ browser }) => {
  const ann = await pageAs(browser, 'ann');
  const bea = await pageAs(browser, 'bea');
  const project = 'E2E Invite project';
  await ann.goto('/');
  expect((await ann.request.post('/api/projects', { data: { name: project } })).status()).toBe(201);
  await ann.reload();
  await newCanvas(ann, 'E2E Invite board', project);
  await addNote(ann, 'From Ann');
  const path = new URL(ann.url()).pathname;
  // A local project has no Invite
  await expect(ann.getByRole('button', { name: 'Invite', exact: true })).toHaveCount(0);

  // Publish from the project's settings
  await ann.getByRole('navigation', { name: 'Sidebar' }).locator('.project-head', { hasText: project }).hover();
  await ann.getByRole('button', { name: `${project}: settings` }).click();
  const settings = ann.getByRole('dialog', { name: `Project: ${project}` });
  await settings.getByRole('button', { name: `Publish to ${hostName}…` }).click();
  await ann.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(settings.getByRole('heading', { name: `Team A on ${hostName}` })).toBeVisible({ timeout: 15_000 });
  await expect(settings.getByRole('list', { name: 'Members' }).getByRole('listitem')).toHaveText([new RegExp(`${ANN.name}.*Owner`)]);
  await settings.getByRole('button', { name: 'Close' }).click();

  // Invite on the hosted project's canvas
  await ann.getByRole('button', { name: 'Invite', exact: true }).click();
  const invite = ann.getByRole('dialog', { name: `Invite to ${project}` });
  await invite.getByLabel('Invite as').selectOption('editor');
  await invite.getByRole('button', { name: 'Make an invite link' }).click();
  const url = await invite.getByLabel('Invite link', { exact: true }).textContent();
  const password = (await invite.getByLabel('Invite password', { exact: true }).textContent())!;
  expect(password).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}$/);
  const token = new URL(url!).pathname.split('/').pop()!;
  expect(url).toBe(`${HOST_URL}/join/${token}`);
  await expect(invite.getByRole('list', { name: 'Invite links' }).getByRole('listitem')).toHaveCount(1);
  await invite.getByRole('button', { name: 'Close' }).click();

  // Bea's app opens the link on her engine (which reaches the host through its line)
  await bea.goto(`/join?host=${encodeURIComponent(HOST_VIA.bea)}&token=${token}`);
  await expect(bea.getByRole('heading', { name: `Join ${project} in Team A on ${new URL(HOST_VIA.bea).host}` })).toBeVisible();
  await expect(bea.getByText('You’re invited as an editor')).toBeVisible();
  // Her computer has an account on the host: she joins as it
  await expect(bea.getByText(`You join as ${BEA.name}`)).toBeVisible();
  await bea.getByLabel('Invite password').fill('wxyz-wxyz');
  await bea.getByRole('button', { name: `Join as ${BEA.name}` }).click();
  await expect(bea.getByRole('alert')).toHaveText('That invite password isn’t right.');
  await bea.getByLabel('Invite password').fill(password);
  await bea.getByRole('button', { name: `Join as ${BEA.name}` }).click();
  await expect(bea).toHaveURL(/\/p\/[^/]+\/features$/);

  await arrived(bea, path.split('/').pop()!);
  await bea.goto(path);
  await expect(bea.getByRole('group', { name: 'Note: From Ann' })).toBeVisible({ timeout: 15_000 });
  await addNote(bea, 'From Bea');
  await expect(ann.getByRole('group', { name: 'Note: From Bea' })).toBeVisible({ timeout: 15_000 });

  // Ann sees Bea among the members
  await ann.getByRole('button', { name: 'Invite', exact: true }).click();
  await expect(ann.getByRole('dialog', { name: `Invite to ${project}` }).getByRole('list', { name: 'Members' }).getByRole('listitem')).toHaveCount(2);
  await expect(ann.getByRole('dialog', { name: `Invite to ${project}` }).getByText(BEA.name)).toBeVisible();
});

test('a dead invite link says so', async ({ browser }) => {
  const bea = await pageAs(browser, 'bea');
  await bea.goto(`/join?host=${encodeURIComponent(HOST_VIA.bea)}&token=not-a-token`);
  await expect(bea.getByRole('alert')).toHaveText(/expired, was used up or was revoked/);
});

/** A new computer's engine with its first start done as `name` (the New canvas prompt put away). */
async function newComputer(browser: Browser, name: string) {
  const engine = await freshEngine();
  const context = await browser.newContext({ baseURL: engine.url });
  const page = await context.newPage();
  await firstStart(page, name);
  const prompt = page.getByRole('dialog', { name: 'New canvas' });
  await expect(prompt).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(prompt).toHaveCount(0);
  return { engine, page };
}

/** Opens a link as the app does, on this engine's /join page. */
const openLink = (page: Page, url: string) => page.goto(`/join?host=${encodeURIComponent(new URL(url).origin)}&token=${new URL(url).pathname.split('/').pop()}`);

test('Bea, new to the host, joins as "Bea" with the invite password and edits the same canvas; Add a device brings her second computer', async ({ browser }) => {
  test.setTimeout(120_000);
  const ann = await pageAs(browser, 'ann');
  const project = 'E2E Join as project';
  await ann.goto('/');
  const made = await ann.request.post('/api/projects', { data: { name: project } });
  const { id } = (await made.json()) as { id: string };
  expect((await ann.request.post(`/api/projects/${id}/publish`, { data: { host: HOST_VIA.ann } })).status()).toBe(200);
  await ann.reload();
  await newCanvas(ann, 'E2E Join as board', project);
  await addNote(ann, 'Ann was here');
  const path = new URL(ann.url()).pathname;
  const invite = (await (await ann.request.post(`/api/projects/${id}/host/invites`, { data: { role: 'editor' } })).json()) as { url: string; password: string };

  const first = await newComputer(browser, 'Bea');
  const second = await newComputer(browser, 'Bea on her laptop');
  try {
    const bea = first.page;
    await openLink(bea, invite.url);
    await expect(bea.getByRole('heading', { name: `Join ${project} in Team A on ${hostName}` })).toBeVisible();
    await expect(bea.getByLabel('Join as')).toHaveValue('Bea');
    await bea.getByLabel('Invite password').fill('wxyz-wxyz');
    await bea.getByRole('button', { name: 'Join as Bea' }).click();
    await expect(bea.getByRole('alert')).toHaveText('That invite password isn’t right.');
    await bea.getByLabel('Invite password').fill(invite.password);
    await bea.getByRole('button', { name: 'Join as Bea' }).click();
    await expect(bea).toHaveURL(/\/p\/[^/]+\/features$/);

    await arrived(bea, path.split('/').pop()!);
    await bea.goto(path);
    await expect(bea.getByRole('group', { name: 'Note: Ann was here' })).toBeVisible({ timeout: 15_000 });
    await addNote(bea, 'Bea joined');
    await expect(ann.getByRole('group', { name: 'Note: Bea joined' })).toBeVisible({ timeout: 15_000 });

    // Add a device: a link and password from Bea's first computer bring her second onto the same account
    await bea.goto('/settings/accounts');
    const row = bea.getByRole('listitem', { name: `Bea on ${HOST_URL.replace(/^https:\/\//, '')}` });
    await expect(row).toContainText('Signed in');
    await row.getByRole('button', { name: 'Add a device…' }).click();
    const dialog = bea.getByRole('dialog', { name: 'Add a device' });
    const link = await dialog.getByLabel('Link', { exact: true }).inputValue();
    const code = await dialog.getByLabel('Password', { exact: true }).inputValue();
    expect(code).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}$/);
    await dialog.getByRole('button', { name: 'Done' }).click();

    const laptop = second.page;
    await openLink(laptop, link);
    await expect(laptop.getByRole('heading', { name: `Add this computer to Bea on ${hostName}` })).toBeVisible();
    await laptop.getByLabel('Password that came with the link').fill(code);
    await laptop.getByRole('button', { name: 'Add this computer' }).click();
    await expect(laptop).toHaveURL(/\/settings\/accounts$/);
    await expect(laptop.getByRole('listitem', { name: `Bea on ${HOST_URL.replace(/^https:\/\//, '')}` })).toContainText('Signed in');
    // Her projects come with the account
    await arrived(laptop, path.split('/').pop()!);
    await laptop.goto(path);
    await expect(laptop.getByRole('group', { name: 'Note: Bea joined' })).toBeVisible({ timeout: 15_000 });

    // Both computers are on the account
    await bea.reload();
    await row.getByRole('button', { name: 'Devices…' }).click();
    await expect(bea.getByRole('dialog', { name: `Devices on ${HOST_URL.replace(/^https:\/\//, '')}` }).getByRole('list', { name: 'Devices' }).getByRole('listitem')).toHaveCount(2);
  } finally {
    await first.engine.stop();
    await second.engine.stop();
  }
});
