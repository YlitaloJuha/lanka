// Projects, canvases and the trash read and write the project docs (issue #25 C6): a rename, a delete, a restore, a purge
// and project settings show at once and send no request; the engine's library follows, so a reload keeps them.

import type { Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { stateOf } from './people.ts';

test.use({ storageState: stateOf('ann') });

/** Requests that change something, made while `fn` runs. */
async function writesDuring(page: Page, fn: () => Promise<void>): Promise<string[]> {
  const seen: string[] = [];
  const on = (r: { method(): string; url(): string }) => {
    if (r.method() !== 'GET' && new URL(r.url()).pathname.startsWith('/api/')) seen.push(`${r.method()} ${new URL(r.url()).pathname}`);
  };
  page.on('request', on);
  try {
    await fn();
  } finally {
    page.off('request', on);
  }
  return seen;
}

test('a canvas renames, goes to the trash, comes back and goes for good with no request', async ({ page }) => {
  const tag = Date.now().toString(36);
  await page.goto('/');
  const headers = { origin: new URL(page.url()).origin };
  const project = (await (await page.request.post('/api/projects', { data: { name: `Docs ${tag}` }, headers })).json()) as { id: string };
  const canvas = (await (await page.request.post('/api/canvases', { data: { title: `Plan ${tag}`, projectId: project.id }, headers })).json()) as { id: string };
  await page.reload();
  const sidebar = page.getByRole('navigation', { name: 'Sidebar' });
  const row = sidebar.getByRole('link', { name: new RegExp(`^Plan ${tag}`) });
  await expect(row).toBeVisible();

  const renamed = await writesDuring(page, async () => {
    await row.focus();
    await page.keyboard.press('F2');
    await page.getByRole('textbox', { name: 'Canvas name' }).fill(`Roadmap ${tag}`);
    await page.keyboard.press('Enter');
    await expect(sidebar.getByRole('link', { name: new RegExp(`^Roadmap ${tag}`) })).toBeVisible();
  });
  expect(renamed).toEqual([]);
  // The engine renamed the canvas itself: its title holds after a reload
  await expect.poll(async () => ((await (await page.request.get('/api/canvases')).json()) as { canvases: { id: string; title: string }[] }).canvases.find((c) => c.id === canvas.id)?.title).toBe(`Roadmap ${tag}`);
  await page.reload();
  await expect(sidebar.getByRole('link', { name: new RegExp(`^Roadmap ${tag}`) })).toBeVisible();

  const trashed = await writesDuring(page, async () => {
    const live = sidebar.locator('.row', { has: page.getByRole('link', { name: new RegExp(`^Roadmap ${tag}`) }) });
    await live.hover();
    await live.getByRole('button', { name: `Delete Roadmap ${tag}` }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Move to trash' }).click();
    await expect(sidebar.getByRole('link', { name: new RegExp(`^Roadmap ${tag}`) })).toHaveCount(0, { timeout: 300 });
  });
  expect(trashed).toEqual([]);

  await sidebar.getByRole('button', { name: 'Deleted', exact: true }).click();
  const bin = page.getByRole('dialog', { name: 'Deleted' });
  await expect(bin.locator('.row-title', { hasText: `Roadmap ${tag}` })).toBeVisible();
  const restored = await writesDuring(page, async () => {
    await bin.locator('.row', { hasText: `Roadmap ${tag}` }).hover();
    await bin.getByRole('button', { name: `Restore Roadmap ${tag}` }).click();
    await expect(page).toHaveURL(new RegExp(`/c/${canvas.id}`), { timeout: 300 });
    await expect(sidebar.getByRole('link', { name: new RegExp(`^Roadmap ${tag}`) })).toBeVisible({ timeout: 300 });
  });
  expect(restored).toEqual([]);
  // The canvas opens from its folder again
  await expect(page.locator('.react-flow')).toBeVisible();

  const live = sidebar.locator('.row', { has: page.getByRole('link', { name: new RegExp(`^Roadmap ${tag}`) }) });
  await live.hover();
  await live.getByRole('button', { name: `Delete Roadmap ${tag}` }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Move to trash' }).click();
  await sidebar.getByRole('button', { name: 'Deleted', exact: true }).click();
  await bin.locator('.row', { hasText: `Roadmap ${tag}` }).hover();
  const purged = await writesDuring(page, async () => {
    await bin.getByRole('button', { name: `Delete Roadmap ${tag} for good` }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete for good' }).click();
    await expect(bin.locator('.row-title', { hasText: `Roadmap ${tag}` })).toHaveCount(0, { timeout: 300 });
  });
  expect(purged).toEqual([]);
  await expect.poll(async () => ((await (await page.request.get('/api/trash')).json()) as { canvases: { id: string }[] }).canvases.some((c) => c.id === canvas.id)).toBe(false);
});

test('a rename in one window preserves the watching and estimate settings saved in another', async ({ page, context }) => {
  const name = `Shared settings ${Date.now().toString(36)}`;
  const res = await page.request.post('/api/projects', { data: { name } });
  expect(res.status()).toBe(201);
  const { id } = (await res.json()) as { id: string };
  const open = async (p: Page) => {
    await p.goto('/');
    const nav = p.getByRole('navigation', { name: 'Sidebar' });
    await nav.locator('.project-head', { hasText: name }).hover();
    await nav.getByRole('button', { name: `${name}: settings` }).click();
    return p.getByRole('dialog', { name: /^Project: / });
  };
  const first = await open(page);
  const second = await open(await context.newPage());
  const watch = 'Agents may watch this project';
  const save = { name: 'Save changes', exact: true };
  await first.getByLabel(watch).uncheck();
  await first.getByLabel(watch).check();
  await expect(first.getByRole('button', save)).toBeDisabled();
  await first.getByLabel('Name').fill(name + ' renamed');
  await second.getByLabel(watch).uncheck();
  await second.getByLabel('Estimates in').selectOption('hours');
  await second.getByRole('button', save).click();
  await expect(first.getByLabel(watch)).not.toBeChecked();
  await expect(first.getByLabel('Estimates in')).toHaveValue('hours');
  await expect(first.getByLabel('Name')).toHaveValue(name + ' renamed');
  await first.getByRole('button', save).click();
  await expect(second.getByLabel('Name')).toHaveValue(name + ' renamed');
  await expect(second.getByRole('button', save)).toBeDisabled();
  await expect.poll(async () => {
    const { projects } = (await (await page.request.get('/api/projects')).json()) as { projects: { id: string }[] };
    return projects.find((p) => p.id === id);
  }).toMatchObject({ name: name + ' renamed', watchOff: true, estimateUnit: 'hours' });

  // Both dialogs are still open. Keep the local text until its author resolves a concurrent rename.
  await first.getByLabel('Name').fill(name + ' draft');
  await second.getByLabel('Name').fill(name + ' shared');
  await second.getByRole('button', save).click();
  await expect(first.getByRole('alert')).toContainText(name + ' shared');
  await expect(first.getByLabel('Name')).toHaveValue(name + ' draft');
  await expect(first.getByRole('button', save)).toBeDisabled();
  await first.getByRole('button', { name: 'Use updated name' }).click();
  await expect(first.getByLabel('Name')).toHaveValue(name + ' shared');
  await expect(first.getByRole('button', save)).toBeDisabled();
  await first.getByLabel('Name').fill(name + ' local');
  await second.getByLabel('Name').fill(name + ' other');
  await second.getByRole('button', save).click();
  await first.getByRole('button', { name: 'Keep my name' }).click();
  await first.getByRole('button', save).click();
  await expect(second.getByLabel('Name')).toHaveValue(name + ' local');
  await expect(second.getByLabel(watch)).not.toBeChecked();
});

test('a project’s name and settings save into its doc at once', async ({ page }) => {
  const tag = Date.now().toString(36);
  await page.goto('/');
  expect((await page.request.post('/api/projects', { data: { name: `Settings ${tag}` }, headers: { origin: new URL(page.url()).origin } })).status()).toBe(201);
  await page.reload();
  const sidebar = page.getByRole('navigation', { name: 'Sidebar' });
  await sidebar.locator('.project-head', { hasText: `Settings ${tag}` }).hover();
  await sidebar.getByRole('button', { name: `Settings ${tag}: settings` }).click();
  const dialog = page.getByRole('dialog', { name: `Project: Settings ${tag}` });
  const saved = await writesDuring(page, async () => {
    await dialog.getByLabel('Name').fill(`Renamed ${tag}`);
    await dialog.getByLabel('Estimates in').selectOption('hours');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(sidebar.getByRole('button', { name: `Renamed ${tag}`, exact: true })).toBeVisible({ timeout: 300 });
  });
  expect(saved).toEqual([]);
  await expect.poll(async () => ((await (await page.request.get('/api/projects')).json()) as { projects: { name: string; estimateUnit?: string }[] }).projects.find((p) => p.name === `Renamed ${tag}`)?.estimateUnit).toBe('hours');
  await page.reload();
  await expect(sidebar.getByRole('button', { name: `Renamed ${tag}`, exact: true })).toBeVisible();
});
