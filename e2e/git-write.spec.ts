// Git write-back against the fake GitHub: without a write token the item's dialog offers text to copy and GitHub's
// filled-in form; Ann adds a write token on the Git page; then the note's dialog opens an issue (its link lands in
// the note, the note shows it) and makes a branch named for the note.

import { expect, test } from './test.ts';
import { newCanvas, ownAgent, pageAs, panelTab, clickCanvas } from './people.ts';
import { ownRepo } from './git-kit.ts';

test('open an issue and start a branch from an item, with text to copy until there is a write token', async ({ browser, request, baseURL }) => {
  const ann = await pageAs(browser, 'ann');
  await ann.goto('/');
  const own = await ownRepo(ann, request, 'Git write');
  const team = own.project;
  const { auth } = await ownAgent(ann, 'E2E write');
  await ann.reload();
  await newCanvas(ann, 'E2E Write', own.name);
  const canvasId = /\/c\/([^/?#]+)/.exec(ann.url())![1]!;
  const { id: login } = (await (await request.post(`/api/v1/canvases/${canvasId}/notes`, { headers: auth, data: { text: '# Login with SSO\nPeople sign in with the company account.', x: 0, y: 0 } })).json()) as { id: string };
  await request.patch(`/api/v1/canvases/${canvasId}/notes/${login}`, { headers: auth, data: { state: 'planned' } });
  await own.link('github_pat_activity');
  await ann.reload();
  const branch = `login-with-sso-lk-${login.slice(0, 8).toLowerCase()}`;

  // No write token: the Tasks row's dialog offers the text and GitHub's form
  await expect(ann.getByRole('group', { name: /^Note: Login with SSO/ })).toBeVisible();
  await clickCanvas(ann);
  await panelTab(ann, 'Tasks');
  const row = ann.getByRole('region', { name: 'Tasks', exact: true }).locator('.ft-item').filter({ hasText: 'Login with SSO' });
  await row.hover();
  await row.getByRole('button', { name: 'Issue or branch for “Login with SSO”' }).click();
  let dialog = ann.getByRole('dialog', { name: 'Issue and branch for “Login with SSO”' });
  await expect(dialog.getByLabel('Title')).toHaveValue('Login with SSO');
  await expect(dialog.getByLabel('Body')).toHaveValue(new RegExp(`^People sign in with the company account\\.\\n\\nFrom Lanka: \\[Login with SSO\\]\\(.*/c/${canvasId}\\?node=${login}\\) on E2E Write$`));
  await expect(dialog.getByText(/The project has no write token/)).toBeVisible();
  await expect(dialog.getByRole('link', { name: "Open GitHub's form" })).toHaveAttribute('href', new RegExp(`^${own.html.replaceAll('.', '\\.')}/issues/new\\?title=Login\\+with\\+SSO&body=People`));
  await expect(dialog.getByRole('button', { name: 'Copy title' })).toBeVisible();
  await dialog.getByRole('tab', { name: 'Branch' }).click();
  await expect(dialog.locator('.igd-line code')).toHaveText(`git switch -c ${branch}`);
  await expect(dialog.getByRole('button', { name: 'Make it on GitHub' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);

  // Ann adds a write token on the Git page; it never comes back
  await ann.goto(`/p/${team}/git`);
  await expect(ann.getByText(`Lanka writes nothing to ${own.repo}`, { exact: false })).toBeVisible();
  await ann.getByRole('button', { name: 'More for this repository' }).click();
  await ann.getByRole('menuitem', { name: 'Allow issues and branches…' }).click();
  const write = ann.getByRole('dialog', { name: `Write access to ${own.repo}` });
  await expect(write.getByRole('link', { name: /Make a token on GitHub/ })).toHaveAttribute('href', /target_name=ann.*issues=write&contents=write/);
  await write.getByRole('radio', { name: /Issues only/ }).check();
  await expect(write.getByRole('link', { name: /Make a token on GitHub/ })).not.toHaveAttribute('href', /contents=write/);
  await write.getByLabel('Paste it').fill('github_pat_nope');
  await write.getByRole('button', { name: 'Test and save' }).click();
  await expect(write.getByRole('alert')).toContainText('GitHub refused this token');
  await write.getByLabel('Paste it').fill('github_pat_write');
  await write.getByRole('button', { name: 'Test and save' }).click();
  await expect(write).toHaveCount(0);
  await expect(ann.getByText(/Write token from Ann Admin/)).toBeVisible();
  expect(await ann.content()).not.toContain('github_pat_');

  // From the note's header: an issue, its link written into the note, the note's badge
  await ann.goto(`/c/${canvasId}`);
  const note = ann.getByRole('group', { name: /^Note: Login with SSO/ });
  await note.hover();
  const more = note.getByTitle('More tools');
  if (await more.count()) {
    await more.click();
    await ann.getByRole('menuitem', { name: 'Issue or branch…' }).click();
  } else await note.getByTitle(/^Open an issue or start a branch for this note/).click();
  dialog = ann.getByRole('dialog', { name: 'Issue and branch for “Login with SSO”' });
  await dialog.getByLabel('Title').fill('Sign in with the company account');
  await dialog.getByRole('button', { name: 'Open issue on GitHub' }).click();
  await expect(dialog.getByRole('status')).toContainText('Opened #13 on GitHub. Its link is in the item now.');
  await expect(dialog.getByRole('link', { name: 'Open' })).toHaveAttribute('href', `${own.html}/issues/13`);

  await dialog.getByRole('tab', { name: 'Branch' }).click();
  await expect(dialog.getByLabel('Branch name')).toHaveValue(branch);
  await dialog.getByRole('button', { name: 'Make it on GitHub' }).click();
  await expect(dialog.getByRole('status')).toContainText(`Made ${branch} on GitHub from main.`);
  await expect(dialog.locator('.igd-line code')).toHaveText(`git fetch origin && git switch ${branch}`);
  await dialog.getByRole('button', { name: 'Done' }).click();

  await expect(note.locator('.lk-code-badge')).toHaveAttribute('aria-label', /^Issue #13 Sign in with the company account · open/);
  const text = (await (await request.get(`/api/v1/canvases/${canvasId}`, { headers: auth })).json()) as { notes: { id: string; text: string }[] };
  expect(text.notes.find((n) => n.id === login)!.text).toContain(`Issue: ${own.html}/issues/13`);

  await ann.request.delete(`/api/projects/${team}/repo/write`, { headers: { origin: baseURL! } });
  await own.unlink();
  await ann.evaluate((c) => fetch(`/api/canvases/${c}`, { method: 'DELETE' }), canvasId);
  await ann.context().close();
});
