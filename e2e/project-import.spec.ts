// A whole project's zip comes back as a new project from the New project dialog.

import { expect, test } from './test.ts';
import { pageAs } from './people.ts';

test('a project exported as a zip imports as a new project, with its canvases and milestones', async ({ browser, baseURL }) => {
  const page = await pageAs(browser, 'ann');
  const headers = { origin: baseURL! };
  await page.goto('/');
  const project = (await (await page.request.post('/api/projects', { data: { name: 'E2E Moving' }, headers })).json()) as { id: string };
  await page.request.post('/api/canvases', { data: { title: 'Moving plan', projectId: project.id }, headers });
  await page.request.post(`/api/projects/${project.id}/milestones`, { data: { name: 'Move day', due: '2027-01-15' }, headers });
  const zip = await (await page.request.get(`/api/projects/${project.id}/export.zip`)).body();

  await page.getByRole('region', { name: 'Projects' }).getByTitle('New project').click();
  const dialog = page.getByRole('dialog', { name: 'New project' });
  await dialog.getByLabel('Project zip').setInputFiles({ name: 'E2E Moving.zip', mimeType: 'application/zip', buffer: zip });

  await expect(page).toHaveURL(/\/p\/[^/]+\/features$/);
  const imported = new URL(page.url()).pathname.split('/')[2]!;
  expect(imported).not.toBe(project.id);
  await expect(dialog).toHaveCount(0);
  const canvases = (await (await page.request.get('/api/canvases')).json()) as { canvases: { title: string; projectId: string }[] };
  expect(canvases.canvases.filter((c) => c.projectId === imported).map((c) => c.title)).toEqual(['Moving plan']);
  const milestones = (await (await page.request.get(`/api/projects/${imported}/milestones`)).json()) as { milestones: { name: string; due?: string }[] };
  expect(milestones.milestones).toEqual([expect.objectContaining({ name: 'Move day', due: '2027-01-15' })]);
});

test('New project takes the name first, creates with Enter and restores keyboard focus on Escape', async ({ browser }) => {
  const page = await pageAs(browser, 'ann');
  await page.goto('/');
  const open = page.getByRole('region', { name: 'Projects' }).getByTitle('New project');
  const dialog = page.getByRole('dialog', { name: 'New project' });
  const name = dialog.getByRole('textbox', { name: 'Project name' });
  await open.click();
  await expect(name).toBeFocused();
  const header = await dialog.getByRole('heading', { name: 'New project' }).boundingBox();
  expect((await name.boundingBox())!.y).toBeGreaterThan(header!.y + header!.height);
  await name.fill('   ');
  await expect(dialog.getByRole('button', { name: 'Create project' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(open).toBeFocused();
  await open.click();
  await name.fill('  North Ridge  ');
  await name.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Project: North Ridge' })).toBeVisible();
});
