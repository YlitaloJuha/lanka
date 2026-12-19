// Member removal and role changes on hosted projects (issue #25 Y5): Ann, the owner, changes Bea's role or removes her on
// the host. Bea's engine follows: a viewer sees every change and edits nothing; a removed member keeps a read-only copy.

import { randomBytes } from 'node:crypto';
import { expect, test, type Page } from './test.ts';
import { addNote, arrived, BEA, hostAs, hostedProject, newCanvas, pageAs, panelTab } from './people.ts';
import { PORTS } from './ports.ts';

/** Ann's new canvas in a new hosted project, open on both engines with one note. */
async function together(ann: Page, bea: Page, name: string, title: string, note: string): Promise<{ projectId: string; path: string }> {
  // Both engines keep their projects across retries and repeated runs.
  const project = `${name} ${randomBytes(3).toString('hex')}`;
  await ann.goto('/');
  await bea.goto('/');
  const projectId = await hostedProject(ann, bea, project);
  await ann.goto('/p/' + projectId + '/features');
  await newCanvas(ann, title, project);
  const path = new URL(ann.url()).pathname;
  await arrived(bea, path.split('/').pop()!);
  await bea.goto(path);
  // The library can list the canvas before Bea has opened its document.
  await expect(bea.getByRole('banner').getByRole('textbox')).toHaveValue(title);
  await expect(bea.locator('.react-flow')).toBeVisible();
  await addNote(ann, note);
  await expect(bea.getByRole('group', { name: `Note: ${note}` })).toBeVisible();
  return { projectId, path };
}

/** Bea's account id on the host. */
async function beaOnHost(ann: Page, projectId: string): Promise<string> {
  const res = await hostAs(ann.request, 'ann').get(`/api/projects/${projectId}/members`);
  const { members } = (await res.json()) as { members: { id: string; name: string }[] };
  return members.find((m) => m.name === BEA.name)!.id;
}

const host = `127.0.0.1:${PORTS.line}`;

async function commentsOn(page: Page, note: string) {
  await page.getByRole('group', { name: `Note: ${note}` }).locator('.lk-node-title').click();
  return panelTab(page, 'Comments');
}

test('comments follow a change to viewer and back to editor without reloading', async ({ browser }) => {
  test.setTimeout(90_000);
  const ann = await pageAs(browser, 'ann');
  const bea = await pageAs(browser, 'bea');
  const { projectId } = await together(ann, bea, 'E2E Comment roles', 'E2E Access', 'Review');
  const id = await beaOnHost(ann, projectId);
  const role = async (role: 'viewer' | 'editor') => {
    expect((await hostAs(ann.request, 'ann').patch(`/api/projects/${projectId}/members/${id}`, { role })).ok()).toBe(true);
    await expect(bea.getByRole('status').filter({ hasText: 'View only' })).toHaveCount(role === 'viewer' ? 1 : 0, { timeout: 15_000 });
  };
  const owner = await commentsOn(ann, 'Review');
  const member = await commentsOn(bea, 'Review');
  const box = 'Write a comment… @ to mention';
  await member.getByPlaceholder(box).fill('Looks good');
  await role('viewer');
  await owner.getByPlaceholder(box).fill('Ready for feedback');
  await owner.getByRole('button', { name: 'Comment', exact: true }).click();
  await expect(member.locator('.cm-comment', { hasText: 'Ready for feedback' })).toBeVisible({ timeout: 15_000 });
  await expect(member.getByPlaceholder(box)).toBeHidden();
  await expect(member.getByRole('button', { name: 'Reply', exact: true })).toHaveCount(0);
  await role('editor');
  await expect(member.getByPlaceholder(box)).toHaveValue('Looks good');
  await member.getByRole('button', { name: 'Comment', exact: true }).click();
  await expect(owner.locator('.cm-comment', { hasText: 'Looks good' })).toBeVisible({ timeout: 15_000 });
  await bea.reload();
  await expect((await commentsOn(bea, 'Review')).locator('.cm-comment', { hasText: 'Looks good' })).toBeVisible();
});

test('made a viewer, Bea sees every change and can edit nothing; made an editor again, she can', async ({ browser }) => {
  const ann = await pageAs(browser, 'ann');
  const bea = await pageAs(browser, 'bea');
  const { projectId } = await together(ann, bea, 'E2E Viewer project', 'E2E Look only', 'Before');
  const id = await beaOnHost(ann, projectId);

  expect((await hostAs(ann.request, 'ann').patch(`/api/projects/${projectId}/members/${id}`, { role: 'viewer' })).status()).toBeLessThan(300);
  await expect(bea.getByRole('status').filter({ hasText: 'View only' })).toBeVisible({ timeout: 15_000 });
  await expect(bea.getByRole('button', { name: 'Text', exact: true })).toHaveCount(0);
  expect((await bea.request.post('/api/canvases', { data: { title: 'Sneaky', projectId } })).status()).toBe(403);
  await addNote(ann, 'Still arrives');
  await expect(bea.getByRole('group', { name: 'Note: Still arrives' })).toBeVisible({ timeout: 15_000 });

  expect((await hostAs(ann.request, 'ann').patch(`/api/projects/${projectId}/members/${id}`, { role: 'editor' })).status()).toBeLessThan(300);
  await expect(bea.getByRole('status').filter({ hasText: 'View only' })).toHaveCount(0, { timeout: 15_000 });
  await addNote(bea, 'Editing again');
  await expect(ann.getByRole('group', { name: 'Note: Editing again' })).toBeVisible({ timeout: 15_000 });
});

test('removed, Bea’s engine detaches the project and keeps a read-only copy', async ({ browser }) => {
  const ann = await pageAs(browser, 'ann');
  const bea = await pageAs(browser, 'bea');
  const { projectId } = await together(ann, bea, 'E2E Removed project', 'E2E Kept copy', 'Mine to keep');
  const id = await beaOnHost(ann, projectId);

  expect((await hostAs(ann.request, 'ann').delete(`/api/projects/${projectId}/members/${id}`)).status()).toBeLessThan(300);
  await expect(bea.getByRole('status').filter({ hasText: `Read-only copy · removed from ${host}` })).toBeVisible({ timeout: 15_000 });
  await expect(bea.getByRole('group', { name: 'Note: Mine to keep' })).toBeVisible();
  await expect(bea.getByRole('button', { name: 'Text', exact: true })).toHaveCount(0);
  expect((await bea.request.post('/api/canvases', { data: { title: 'Sneaky', projectId } })).status()).toBe(403);
  // It's local now and stays put after a reload; Ann's later edits don't reach it
  const sync = (await (await bea.request.get('/api/sync')).json()) as { hosts: { projects: string[] }[] };
  expect(sync.hosts.flatMap((h) => h.projects)).not.toContain(projectId);
  await addNote(ann, 'After she left');
  await bea.reload();
  await expect(bea.getByRole('group', { name: 'Note: Mine to keep' })).toBeVisible();
  await expect(bea.getByRole('group', { name: 'Note: After she left' })).toHaveCount(0);
});
