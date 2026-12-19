// One host, two teams (e2e/server.ts): Ann is in Team A only, Bea in both. Bea sees both teams' projects, each with its
// team; Ann can't reach Team B's project, even with its id, over HTTP or sync.

import { expect, test } from './test.ts';
import { arrived, hostAs, hostedProject, hostTokenOf, pageAs } from './people.ts';
import { HOST_URL, HOST_VIA } from './ports.ts';

const { connect } = await import('./support/host-conn.ts');

test('Bea sees Team A’s and Team B’s projects with their teams; Ann can’t open Team B’s, even with its id', async ({ browser }) => {
  const ann = await pageAs(browser, 'ann');
  const bea = await pageAs(browser, 'bea');
  await ann.goto('/');
  await bea.goto('/');
  const inA = await hostedProject(ann, bea, 'E2E Team A project');

  // Bea publishes one of her own into Team B (she is in two teams, so she names it)
  const made = await bea.request.post('/api/projects', { data: { name: 'E2E Team B project' } });
  const { id: inB } = (await made.json()) as { id: string };
  expect((await bea.request.post(`/api/projects/${inB}/publish`, { data: { host: HOST_VIA.bea } })).status()).toBe(400);
  expect((await bea.request.post(`/api/projects/${inB}/publish`, { data: { host: HOST_VIA.bea, team: 'team-b' } })).status()).toBe(200);
  const canvas = (await (await bea.request.post('/api/canvases', { data: { title: 'E2E Team B board', projectId: inB } })).json()) as { id: string };
  await arrived(bea, canvas.id);

  // Bea: both, each with its team
  await expect
    .poll(async () => {
      const { projects } = (await (await bea.request.get('/api/canvases')).json()) as { projects: { id: string; hosted?: { team?: string } }[] };
      return [inA, inB].map((id) => projects.find((p) => p.id === id)?.hosted?.team);
    }, { timeout: 15_000 })
    .toEqual(['Team A', 'Team B']);
  await bea.reload();
  const sidebar = bea.getByRole('navigation', { name: 'Sidebar' });
  const rail = bea.getByRole('navigation', { name: 'Workspaces' });
  await rail.getByRole('button', { name: /^Team A on / }).click();
  await expect(sidebar.locator('.project-head', { hasText: 'E2E Team A project' })).toBeVisible();
  await expect(sidebar.locator('.project-head', { hasText: 'E2E Team B project' })).toHaveCount(0);
  await rail.getByRole('button', { name: /^Team B on / }).click();
  await expect(sidebar.locator('.project-head', { hasText: 'E2E Team B project' })).toBeVisible();
  await expect(sidebar.locator('.project-head', { hasText: 'E2E Team A project' })).toHaveCount(0);
  await bea.goto('/settings/accounts');
  await expect(bea.getByRole('list', { name: 'Accounts' })).toContainText('Team A, Team B (admin)');

  // Ann: only Team A, and nothing of Team B's by its id
  const asAnn = hostAs(ann.request, 'ann');
  expect(((await (await asAnn.get('/api/teams')).json()) as { teams: { name: string }[] }).teams.map((t) => t.name)).toEqual(['Team A']);
  expect(((await (await asAnn.get('/api/projects')).json()) as { projects: { id: string }[] }).projects.map((p) => p.id)).not.toContain(inB);
  for (const route of [`/api/projects/${inB}/members`, `/api/projects/${inB}/invites`, `/api/projects/${inB}/blobs`, '/api/teams/team-b/members'])
    expect((await asAnn.get(route)).status(), route).toBe(404);
  for (const name of [`project:${inB}`, `canvas:${inB}:${canvas.id}`, `access:${inB}`]) await expect(connect(HOST_URL, name, hostTokenOf('ann')), name).rejects.toThrow('forbidden');
  // Her engine asked to sync it gets nothing of it
  await ann.request.put(`/api/projects/${inB}/host`, { data: { host: HOST_VIA.ann } });
  const { canvases } = (await (await ann.request.get('/api/canvases')).json()) as { canvases: { id: string }[] };
  expect(canvases.map((c) => c.id)).not.toContain(canvas.id);
});
