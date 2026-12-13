// The Git board against the fake GitHub (e2e/server.ts): Ann links a repository with an activity-only token, the
// board and the sidebar's Git row show it, a revoked token shows (on the row too) and a new one mends it. Settings → Git
// adds a host; linking on a plain Git host (a link only, no board) says so.

import { expect, test, type Page } from './test.ts';
import { FAKE_GITLAB, pageAs } from './people.ts';
import { ownRepo, pickGithub } from './git-kit.ts';

async function personalId(page: Page): Promise<string> {
  const list = (await (await page.request.get('/api/canvases')).json()) as { projects: { id: string; name: string }[] };
  return list.projects.find((p) => p.name === 'Personal')!.id;
}

test('link a repository, read the board and the sidebar, mend a revoked token', async ({ browser, request }) => {
  const ann = await pageAs(browser, 'ann');
  await ann.goto('/');
  const own = await ownRepo(ann, request, 'Git board');
  const id = own.project;
  await ann.goto(`/p/${id}/git`);
  await expect(ann.getByRole('heading', { name: 'Git', level: 2 })).toBeVisible();

  await ann.getByRole('button', { name: 'Link repository' }).click();
  const dialog = ann.getByRole('dialog', { name: 'Link a repository' });
  // The host is picked right here: GitHub used before, or its kind with github.com prefilled
  await pickGithub(dialog);
  await dialog.getByLabel('Repository').fill(own.repo);
  const make = dialog.getByRole('link', { name: /Make a token on GitHub/ });
  await expect(make).toHaveAttribute('href', /target_name=ann.*actions=read.*pull_requests=read.*statuses=read/);
  await expect(make).not.toHaveAttribute('href', /contents=read/);
  await dialog.getByLabel('Paste it').fill('github_pat_activity');
  await dialog.getByRole('button', { name: 'Test and link' }).click();
  await expect(dialog).toHaveCount(0);

  const commits = ann.getByRole('table', { name: 'Commits' });
  await expect(commits.getByRole('button', { name: 'Add the Git board' })).toBeVisible();
  await expect(ann.getByText('Commits come from CI runs, pull requests and pushes.')).toBeVisible();
  await commits.getByRole('button', { name: 'Add the Git board' }).click();
  const details = ann.getByRole('complementary', { name: 'Details' });
  await expect(details.getByText('Polls GitHub with ETags.')).toBeVisible();
  await ann.getByRole('tab', { name: /^Pull requests/ }).click();
  await expect(ann.getByRole('table', { name: 'Pull requests' }).getByRole('button', { name: 'Git board styles' })).toBeVisible();
  expect(await ann.content()).not.toContain('github_pat_');

  // The sidebar: Git under the project, with no mark while CI passes
  const projects = ann.getByRole('region', { name: 'Projects' });
  const gitRow = projects.getByRole('link', { name: `${own.name} git` });
  await expect(gitRow).toHaveAttribute('aria-current', 'page');
  await expect(gitRow.getByRole('img', { name: /CI failed|needs attention/ })).toHaveCount(0);

  // GitHub stops accepting the token: the board says so; a new token mends it and adds the log
  await own.fake('revoke', { token: 'github_pat_activity' });
  await ann.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(ann.getByRole('main').getByRole('alert').filter({ hasText: 'GitHub refused the token' })).toBeVisible();
  await expect(gitRow.getByRole('img', { name: 'The repository link needs attention' })).toBeVisible();
  await ann.getByRole('main').getByRole('button', { name: 'Paste a new token' }).click();
  const swap = ann.getByRole('dialog', { name: `Token for ${own.repo}` });
  await swap.getByLabel('Activity and commits').check();
  await swap.getByLabel('Paste it').fill('github_pat_full');
  await swap.getByRole('button', { name: 'Test and save' }).click();
  await expect(swap).toHaveCount(0);
  await expect(ann.getByRole('main').getByRole('alert').filter({ hasText: 'GitHub refused the token' })).toHaveCount(0);
  await expect(ann.getByRole('tab', { name: /^Branches/ })).toBeVisible();

  // Settings → Git lists it (the old address moved there); unlinking leaves the project as it was
  await ann.goto('/hosting/github');
  await expect(ann).toHaveURL(/\/settings\/git$/);
  await expect(ann.getByRole('heading', { name: 'Git', level: 1 })).toBeVisible();
  const links = ann.getByRole('table', { name: 'Linked repositories' });
  await expect(links.getByRole('cell', { name: own.repo, exact: true })).toBeVisible();
  await expect(links.getByRole('row', { name: own.repo }).getByRole('cell', { name: 'GitHub', exact: true })).toBeVisible();
  await ann.goto(`/p/${id}/git`);
  await ann.getByRole('button', { name: 'More for this repository' }).click();
  await ann.getByRole('menuitem', { name: 'Unlink' }).click();
  await ann.getByRole('alertdialog').getByRole('button', { name: 'Unlink' }).click();
  await expect(ann.getByRole('button', { name: 'Link repository' })).toBeVisible();
  await ann.context().close();
});

test('a GitLab host: add it, link a project, read its merge requests in GitLab’s words', async ({ browser, request }) => {
  const ann = await pageAs(browser, 'ann');
  await ann.goto('/');
  const own = await ownRepo(ann, request, 'GitLab board');
  await ann.goto('/settings/git');
  await ann.getByRole('button', { name: 'Add host' }).click();
  const add = ann.getByRole('dialog', { name: 'Add a Git host' });
  await add.getByRole('radio', { name: 'GitLab' }).check();
  await expect(add.getByLabel('Web address')).toHaveValue('https://gitlab.com');
  await add.getByLabel('Name (optional)').fill('Team GitLab');
  await add.getByLabel('Web address').fill(FAKE_GITLAB);
  await add.getByRole('button', { name: 'Add host' }).click();
  await expect(add).toHaveCount(0);
  await expect(ann.getByRole('table', { name: 'Git hosts' }).getByRole('row', { name: /Team GitLab/ }).getByText('Yes')).toBeVisible();

  await ann.goto(`/p/${own.project}/git`);
  await ann.getByRole('button', { name: 'Link repository' }).click();
  const dialog = ann.getByRole('dialog', { name: 'Link a repository' });
  await dialog.getByLabel('Host').selectOption({ label: `Team GitLab · ${FAKE_GITLAB.replace('http://', '')}` });
  await dialog.getByLabel('Repository').fill('acme/widget');
  await expect(dialog.getByRole('link', { name: /Make a token on GitLab/ })).toHaveAttribute('href', /personal_access_tokens\?name=Lanka\+board&scopes=read_api/);
  await dialog.getByLabel('Paste it').fill('glpat-e2e');
  await dialog.getByRole('button', { name: 'Test and link' }).click();
  await expect(dialog).toHaveCount(0);

  await ann.getByRole('tab', { name: /^Merge requests/ }).click();
  await expect(ann.getByRole('table', { name: 'Merge requests' }).getByText('Add the gizmo')).toBeVisible();
  expect(await ann.content()).not.toContain('glpat-e2e');
  await ann.getByRole('button', { name: 'More for this repository' }).click();
  await ann.getByRole('menuitem', { name: 'Unlink' }).click();
  await ann.getByRole('alertdialog').getByRole('button', { name: 'Unlink' }).click();
  await expect(ann.getByRole('button', { name: 'Link repository' })).toBeVisible();
  await ann.context().close();
});

test('Settings adds a Git host; linking on a plain Git host says it has no board', async ({ browser }) => {
  const ann = await pageAs(browser, 'ann');
  const id = await personalId(ann);
  await ann.goto('/settings/git');
  await ann.getByRole('button', { name: 'Add host' }).click();
  const add = ann.getByRole('dialog', { name: 'Add a Git host' });
  // The four kinds side by side, GitHub first; github.com and gitlab.com prefilled, Gitea and Forgejo ask
  await expect(add.getByRole('radio', { name: 'GitHub' })).toBeFocused();
  await expect(add.getByRole('radio')).toHaveCount(4);
  await expect(add.getByRole('group', { name: 'Kind' }).locator('label')).toHaveText(['GitHub', 'GitLab', 'Gitea', 'Forgejo']);
  await expect(add.getByLabel('Web address')).toHaveValue('https://github.com');
  await add.getByRole('radio', { name: 'GitLab' }).check();
  await expect(add.getByLabel('Web address')).toHaveValue('https://gitlab.com');
  await add.getByRole('radio', { name: 'Gitea' }).check();
  await expect(add.getByLabel('Web address')).toHaveValue('');
  await add.getByLabel('Name (optional)').fill('Bare Repos');
  await add.getByLabel('Web address').fill('https://git.example.test');
  await add.getByLabel('Host-wide token (optional)').fill('f00dsecret0001');
  await add.getByRole('button', { name: 'Add host' }).click();
  await expect(add).toHaveCount(0);

  // A host that only keeps links (made through the API: the form offers the four kinds)
  const made = await ann.request.post('/api/git/hosts', { data: { kind: 'git', name: 'Plain Repos', webBase: 'https://plain.example.test' }, headers: { origin: new URL(ann.url()).origin } });
  expect(made.status(), await made.text()).toBe(201);
  await ann.reload();

  const hosts = ann.getByRole('table', { name: 'Git hosts' });
  const row = hosts.getByRole('row', { name: /Bare Repos/ });
  await expect(row.getByText('Yes')).toBeVisible();
  await expect(hosts.getByRole('row', { name: /Plain Repos/ }).getByText('Links only')).toBeVisible();
  await expect(ann.getByText('built in')).toHaveCount(0);
  expect(await ann.content()).not.toContain('f00dsecret');

  // Check: the name doesn't resolve here, and the page says so
  await row.getByRole('button', { name: 'Actions for Bare Repos' }).click();
  await ann.getByRole('menuitem', { name: 'Check the certificate' }).click();
  await expect(ann.getByRole('status').filter({ hasText: /Bare Repos:.*git\.example\.test/ })).toBeVisible();

  // The link dialog offers the host and says plainly it can't read it yet
  await ann.goto(`/p/${id}/git`);
  await ann.getByRole('button', { name: 'Link repository' }).click();
  const dialog = ann.getByRole('dialog', { name: 'Link a repository' });
  await dialog.getByLabel('Host', { exact: true }).selectOption({ label: 'Plain Repos · plain.example.test (links only)' });
  await expect(dialog.getByText("Lanka only keeps links to Plain Git hosts: it has no board for them. Pick GitHub, GitLab, Gitea or Forgejo.")).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Test and link' })).toBeDisabled();
  await dialog.getByLabel('Host', { exact: true }).selectOption({ label: 'Bare Repos · git.example.test' });
  await expect(dialog.getByRole('link', { name: /Make a token on Gitea/ })).toBeVisible();
  await dialog.getByLabel('Host', { exact: true }).selectOption({ label: 'Another host…' });
  await expect(dialog.getByLabel('Web address')).toHaveValue('https://github.com');
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  // Removing them
  await ann.goto('/settings/git');
  for (const name of ['Bare Repos', 'Plain Repos']) {
    await ann.getByRole('table', { name: 'Git hosts' }).getByRole('button', { name: `Actions for ${name}` }).click();
    await ann.getByRole('menuitem', { name: 'Remove' }).click();
    await ann.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click();
    await expect(ann.getByRole('table', { name: 'Git hosts' }).getByRole('row', { name })).toHaveCount(0);
  }
  await ann.context().close();
});
