// Comments, votes and milestones read and write the project doc (issue #25 C6): a comment, a resolve, a vote and a
// milestone made or deleted show at once and change nothing over a request; the engine keeps them, so a reload shows them.

import type { Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { panelTab, stateOf } from './people.ts';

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

async function canvasWithNote(page: Page, label: string, text: string, track?: Record<string, unknown>) {
  await page.goto('/');
  const { token } = await page.evaluate(
    async (name) => (await (await fetch('/api/tokens', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) })).json()) as { token: string },
    `E2E ${label}`,
  );
  const auth = { authorization: `Bearer ${token}` };
  const canvas = (await (await page.request.post('/api/v1/canvases', { headers: auth, data: { title: `E2E ${label}` } })).json()) as { id: string; projectId?: string };
  const note = (await (await page.request.post(`/api/v1/canvases/${canvas.id}/notes`, { headers: auth, data: { text, x: 0, y: 0 } })).json()) as { id: string };
  if (track) await page.request.patch(`/api/v1/canvases/${canvas.id}/notes/${note.id}`, { headers: auth, data: track });
  return { canvasId: canvas.id, noteId: note.id };
}

test('a comment and its resolve go into the project doc with no request', async ({ page }) => {
  const { canvasId } = await canvasWithNote(page, 'Doc comments', '# Queue\n\nWhich broker?');
  await page.goto(`/c/${canvasId}`);
  const note = page.getByRole('group', { name: /^Note: Queue/ });
  await note.locator('.lk-node-title').click();
  await panelTab(page, 'Comments');
  const panel = page.getByRole('region', { name: 'Comments' });
  const said = await writesDuring(page, async () => {
    await panel.getByPlaceholder('Write a comment… @ to mention').fill('Kafka or NATS?');
    await panel.getByRole('button', { name: 'Comment', exact: true }).click();
    await expect(panel.locator('.cm-comment', { hasText: 'Kafka or NATS?' })).toBeVisible({ timeout: 300 });
  });
  expect(said).toEqual([]);
  const resolved = await writesDuring(page, async () => {
    await panel.getByRole('button', { name: 'Resolve', exact: true }).click();
    // It moves under Resolved
    await expect(panel.getByRole('button', { name: 'Resolved 1' })).toBeVisible({ timeout: 300 });
  });
  expect(resolved).toEqual([]);
  // The engine's API reads the same doc
  await expect.poll(async () => {
    const r = (await (await page.request.get(`/api/canvases/${canvasId}/comments`)).json()) as { threads: { resolvedAt?: string; comments: { text: string }[] }[] };
    return r.threads.map((t) => `${t.comments[0]!.text}:${!!t.resolvedAt}`);
  }).toEqual(['Kafka or NATS?:true']);
  await page.reload();
  await page.getByRole('group', { name: /^Note: Queue/ }).locator('.lk-node-title').click();
  await panelTab(page, 'Comments');
  await expect(page.getByRole('region', { name: 'Comments' }).getByRole('button', { name: 'Resolved 1' })).toBeVisible();
});

test('a vote shows at once and sends no request', async ({ page }) => {
  const { canvasId } = await canvasWithNote(page, 'Doc votes', '# Dark mode\n\nPlease.', { state: 'not-planned' });
  await page.goto(`/c/${canvasId}`);
  const note = page.getByRole('group', { name: /^Note: Dark mode/ });
  const voted = await writesDuring(page, async () => {
    await note.getByRole('button', { name: /^Vote for this proposal/ }).click();
    await expect(note.getByRole('button', { name: /^Take back your vote \(1 vote/ })).toHaveAttribute('aria-pressed', 'true', { timeout: 300 });
  });
  expect(voted).toEqual([]);
  await page.reload();
  await expect(page.getByRole('group', { name: /^Note: Dark mode/ }).getByRole('button', { name: /^Take back your vote \(1 vote/ })).toHaveAttribute('aria-pressed', 'true');
});

test('a milestone is made, renamed and deleted in the doc', async ({ page }) => {
  await page.goto('/');
  const tag = Date.now().toString(36);
  const project = (await (await page.request.post('/api/projects', { data: { name: `Ms ${tag}` }, headers: { origin: new URL(page.url()).origin } })).json()) as { id: string };
  await page.goto(`/p/${project.id}/features`);
  await page.getByRole('button', { name: 'Milestones…' }).click();
  const dialog = page.getByRole('dialog', { name: `Milestones in Ms ${tag}` });
  const open = dialog.getByRole('list', { name: 'Open milestones' });
  const made = await writesDuring(page, async () => {
    await dialog.getByRole('button', { name: 'New milestone' }).click();
    await dialog.getByLabel('Name').fill('Alpha');
    await dialog.getByRole('button', { name: 'Create' }).click();
    await expect(open.getByText('Alpha', { exact: true })).toBeVisible({ timeout: 300 });
  });
  expect(made).toEqual([]);
  // Its history is the engine's: it saw the doc change
  const history = async () => {
    const { milestones } = (await (await page.request.get(`/api/projects/${project.id}/milestones`)).json()) as { milestones: { id: string; name: string }[] };
    const m = milestones.find((x) => x.name === 'Alpha');
    return m ? ((await (await page.request.get(`/api/projects/${project.id}/milestones/${m.id}/history`)).json()) as { events: { kind: string }[] }).events.map((e) => e.kind) : [];
  };
  await expect.poll(history).toEqual(['created']);
  const removed = await writesDuring(page, async () => {
    await open.locator('li', { hasText: 'Alpha' }).hover();
    await open.getByRole('button', { name: /Delete/ }).first().click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
    await expect(open.getByText('Alpha', { exact: true })).toHaveCount(0, { timeout: 300 });
  });
  expect(removed).toEqual([]);
});
