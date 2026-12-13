// The harness's host: Ann and Bea are signed in to it (setup.ts), each beside their own engine.

import { randomUUID } from 'node:crypto';
import { expect, test } from './test.ts';
import { ANN, BEA, hostAs } from './people.ts';

test('Ann publishes a project to the host; Bea sees it once she joins with Ann’s invite and its password', async ({ request }) => {
  const ann = hostAs(request, 'ann');
  const bea = hostAs(request, 'bea');
  expect(((await (await ann.get('/api/auth/session')).json()) as { user: { name: string } }).user.name).toBe(ANN.name);

  const id = `e2e-${randomUUID()}`;
  expect((await ann.post('/api/projects', { id, name: 'E2E hosted' })).status()).toBe(201);
  expect((await bea.get(`/api/projects/${id}/members`)).status()).toBe(404);

  const invite = (await (await ann.post(`/api/projects/${id}/invites`, { role: 'editor' })).json()) as { token: string; password: string };
  expect((await bea.post('/api/join', { token: invite.token, password: invite.password })).ok()).toBe(true);
  const members = (await (await bea.get(`/api/projects/${id}/members`)).json()) as { members: { name: string }[] };
  expect(members.members.map((m) => m.name).sort()).toEqual([ANN.name, BEA.name]);
  const listed = (await (await bea.get('/api/projects')).json()) as { projects: { id: string }[] };
  expect(listed.projects.map((p) => p.id)).toContain(id);
});
