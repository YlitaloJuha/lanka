// The workspace rail uses the account's teams, even with no shared projects.
import { expect, test } from './test.ts';
import { pageAs } from './people.ts';
import { HOST_VIA } from './ports.ts';

test('workspace selection scopes projects and search, remembers a canvas per workspace and follows deep links', async ({ browser }) => {
  const page = await pageAs(browser, 'bea');
  const project = 'Rail field station';
  const create = await page.request.post('/api/projects', { data: { name: project } });
  const { id } = await create.json();
  expect((await page.request.post(`/api/projects/${id}/publish`, { data: { host: HOST_VIA.bea, team: 'team-b' } })).ok()).toBe(true);
  const title = 'Rail enclosure';
  const canvas = (await (await page.request.post('/api/canvases', { data: { projectId: id, title } })).json()).id;
  // The engine indexes the whole library. A project-level assignment and a note hit both stay in their workspace.
  const assignment = 'Verify the seal';
  await page.route('**/api/needs-me', (route) => route.fulfill({ json: { items: [{ kind: 'assigned', projectId: id, title: assignment, where: project }] } }));
  await page.route('**/api/search?*', (route) => route.fulfill({ json: { results: [{ title, canvasId: canvas, nodeId: 'n', snippet: title, canvasTitle: title }] } }));
  await page.goto('/');
  const rail = page.getByRole('navigation', { name: 'Workspaces' });
  const team = rail.getByRole('button', { name: /^Team B on / });
  const local = rail.getByRole('button', { name: 'Local', exact: true });
  const projects = page.getByRole('region', { name: 'Projects' });
  await expect(local).toHaveAttribute('aria-pressed', 'true');
  await expect(projects).toContainText('Personal');
  await expect(projects).not.toContainText(project);
  await projects.getByText('E2E Start', { exact: true }).click();
  await expect(page).toHaveURL(/\/c\//);
  const localPath = page.url();
  await team.click();
  await expect(projects).toContainText(project);
  await expect(projects).not.toContainText('Personal');
  await projects.getByText(title, { exact: true }).click();
  await expect(page).toHaveURL(new RegExp('/c/' + canvas + '$'));
  const myTasks = page.getByRole('link', { name: /^My tasks/ });
  await myTasks.click();
  const tasks = page.getByRole('region', { name: 'My tasks' });
  await expect(tasks).toContainText(assignment);
  await local.click();
  await expect(page).toHaveURL(localPath);
  await myTasks.click();
  await expect(tasks).not.toContainText(assignment);
  await expect(projects).toContainText('Personal');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByRole('combobox', { name: 'Search' }).fill(title);
  await expect(page.getByText('Nothing matches “' + title + '”.')).toBeVisible();
  await page.keyboard.press('Escape');
  await team.click();
  await expect(page).toHaveURL(new RegExp('/c/' + canvas + '$'));
  await rail.getByRole('button', { name: 'Hide workspaces' }).click();
  await expect(rail).toHaveCount(0);
  await page.reload();
  await page.getByRole('button', { name: 'Show workspaces' }).click();
  await expect(team).toHaveAttribute('aria-pressed', 'true');
  await local.click();
  await page.goto('/c/' + canvas);
  await expect(team).toHaveAttribute('aria-pressed', 'true');
  await rail.getByRole('button', { name: 'Add workspace' }).click();
  await expect(page).toHaveURL(/\/join$/);
});

test('teams with the same name on different hosts have distinct icons and an empty workspace is usable', async ({ browser }) => {
  const page = await pageAs(browser, 'ann');
  const logo = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
  await page.route('**/api/accounts', (route) => route.fulfill({ json: {
    accounts: ['one', 'two'].map((host) => ({
      host: 'https://' + host + '.example',
      teams: [{ id: 'same-team', name: 'Harbor', role: 'member', logo: host === 'one' ? logo : 'https://other.example/icon.png' }],
    })),
  } }));
  await page.goto('/');
  const rail = page.getByRole('navigation', { name: 'Workspaces' });
  const first = rail.getByRole('button', { name: 'Harbor on one.example' });
  const second = rail.getByRole('button', { name: 'Harbor on two.example' });
  await expect(first.locator('img')).toHaveAttribute('src', logo);
  await expect(second).toHaveText('H');
  await first.click();
  await expect(page.getByRole('main')).toContainText('one.example');
  await expect(page.getByRole('region', { name: 'Projects' })).not.toContainText('Personal');
  await second.click();
  await expect(page.getByRole('main')).toContainText('two.example');
  await page.reload();
  await expect(second).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('main')).toContainText('two.example');
});
