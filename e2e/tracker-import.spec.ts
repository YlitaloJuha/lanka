// Issues from another tracker: Ann imports a Jira-style CSV from the Overview page (a status mapped by hand, its fix
// version made a milestone, an assignee nobody matches left without an owner), opens the new canvas with the epic framed;
// then imports a newer export into the same canvas from its menu, which updates the one item that changed. And the
// linked repository's GitHub issues, from the fake GitHub.

import { expect, test, type Page } from './test.ts';
import { pageAs } from './people.ts';
import { ownRepo } from './git-kit.ts';

// Shards share the CPUs: these specs get triple time
test.beforeEach(() => test.slow());

async function teamId(page: Page): Promise<string> {
  const list = (await (await page.request.get('/api/canvases')).json()) as { projects: { id: string; name: string }[] };
  return list.projects.find((p) => p.name === 'Personal')!.id;
}

/** A made-up Jira export; `p` keeps keys and the version apart between runs. */
const exportOf = (p: string, card: { title: string; status: string }) =>
  [
    'Summary,Issue key,Issue id,Issue Type,Status,Priority,Assignee,Labels,Parent,Inward issue link (Blocks),Fix versions,Description',
    `Pay faster,${p}-1,${p}01,Epic,In Progress,High,Ann Admin,checkout,,,,"h2. Goal\nPay in *two* clicks."`,
    `${card.title},${p}-2,${p}02,Story,${card.status},Medium,Ann Admin,ui,${p}01,${p}-3,Prototype ${p},"* Number\n* Expiry"`,
    `Payment service,${p}-3,${p}03,Story,In Review,Highest,Someone Else,api,${p}01,,,`,
    `Old coupons,${p}-4,${p}04,Bug,Won't Do,Low,,,,,,`,
  ].join('\n');

test('import a Jira export as tracked notes, then update it from a newer export', async ({ browser }) => {
  const ann = await pageAs(browser, 'ann');
  await ann.goto('/');
  const team = await teamId(ann);
  const p = `Q${Date.now().toString(36).toUpperCase()}`;
  const title = `E2E Backlog ${p}`;

  await ann.goto(`/p/${team}/features`);
  await ann.getByRole('button', { name: 'Import issues' }).click();
  const dialog = ann.getByRole('dialog', { name: 'Import' });
  await expect(dialog.getByRole('tab', { name: 'Issues from a tracker' })).toHaveAttribute('aria-selected', 'true');
  await dialog.locator('input[type="file"]').setInputFiles({ name: 'backlog.csv', mimeType: 'text/csv', buffer: Buffer.from(exportOf(p, { title: 'Card form', status: 'To Do' })) });
  await expect(dialog.getByText(/^4 items: 3 new, 1 left out on a new canvas, backlog, 1 epic framed with its items\./)).toBeVisible();
  await expect(dialog.getByLabel('Read it as')).toHaveValue('jira');
  await dialog.getByLabel('Its name').fill(title);
  await expect(dialog.getByText(new RegExp(`on a new canvas, ${title}`))).toBeVisible();

  // Owners: matched by name; the one nobody matches stays without
  await expect(dialog.getByLabel('Ann Admin (2)')).toHaveValue(/.+/);
  await expect(dialog.getByLabel('Someone Else (1)')).toHaveValue('');
  await expect(dialog.getByText('No match')).toBeVisible();
  // A status mapped by hand; the fix version made a milestone
  await dialog.getByLabel('In Review (1)').selectOption({ label: 'Planned' });
  await dialog.getByRole('checkbox', { name: 'Make it' }).check();
  const rows = dialog.getByRole('table', { name: 'Items' });
  await expect(rows.getByRole('row').filter({ hasText: 'Old coupons' })).toContainText('Left out');
  await expect(rows.getByRole('row').filter({ hasText: 'Payment service' })).toContainText('Planned');
  await dialog.getByRole('button', { name: 'Import 3 new' }).click();
  await expect(dialog.getByText(`${title}: 3 new notes. Made Prototype ${p}.`)).toBeVisible();
  await dialog.getByRole('button', { name: 'Open it' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(ann.getByRole('banner').getByRole('textbox')).toHaveValue(title);
  await expect(ann.getByRole('group', { name: /^Note: Card form/ })).toBeVisible();
  await expect(ann.locator('.lk-frame-label').filter({ hasText: 'Pay faster' })).toBeVisible();

  const canvasId = /\/c\/([^/?#]+)/.exec(ann.url())![1]!;
  const items = async () => ((await (await ann.request.get(`/api/canvases/${canvasId}/items`)).json()) as { items: { label: string; state?: string; owner?: { name: string }; milestones?: { name: string }[]; parent?: { label: string } }[] }).items;
  const card = (await items()).find((i) => i.label === 'Card form')!;
  expect(card).toMatchObject({ state: 'planned', owner: { name: 'Ann Admin' }, parent: { label: 'Pay faster' } });
  expect(card.milestones?.map((m) => m.name)).toEqual([`Prototype ${p}`]);
  expect((await items()).find((i) => i.label === 'Payment service')).toMatchObject({ state: 'planned' });

  // A newer export, into this canvas from its menu: only the card changed
  await ann.getByRole('button', { name: 'Canvas menu' }).click();
  await ann.getByRole('menuitem', { name: 'Import issues here…' }).click();
  const again = ann.getByRole('dialog', { name: 'Import' });
  await again.locator('input[type="file"]').setInputFiles({ name: 'backlog-2.csv', mimeType: 'text/csv', buffer: Buffer.from(exportOf(p, { title: 'Card form v2', status: 'In Progress' })) });
  // The status mapped as before; only the card then changes
  await again.getByLabel('In Review (1)').selectOption({ label: 'Planned' });
  await expect(again.getByText(new RegExp(`^4 items: 0 new, 1 to update, 2 the same, 1 left out on ${title}`))).toBeVisible();
  await expect(again.getByRole('table', { name: 'Items' }).getByRole('row').filter({ hasText: 'Card form v2' })).toContainText(/Update.*(title, state|state, title)/);
  await again.getByRole('button', { name: 'Import 0 new, update 1' }).click();
  await expect(again.getByText(`${title}: 0 new notes, 1 updated.`)).toBeVisible();
  await again.getByRole('button', { name: 'Open it' }).click();
  await expect(ann.getByRole('group', { name: /^Note: Card form v2/ })).toBeVisible();
  expect((await items()).find((i) => i.label === 'Card form v2')).toMatchObject({ state: 'in-progress' });
  await ann.context().close();
});

test('import the linked repository’s GitHub issues', async ({ browser, request }) => {
  // Numbers and a label of their own, so a second run finds nothing imported before and no other issue
  const n = 5000 + (Date.now() % 4000) * 3;
  const label = `e2e-${n}`;
  const ann = await pageAs(browser, 'ann');
  await ann.goto('/');
  const own = await ownRepo(ann, request, 'Tracker import');
  const team = own.project;
  await own.fake(
    'backlog',
    {},
    JSON.stringify([
      { number: n, title: 'Board filters', body: 'Filter the board by person.', labels: [label, 'priority: high'], assignees: ['ann'] },
      { number: n + 1, title: 'Filter by person', body: `Part of #${n}\n\nA picker above the board.`, labels: [label] },
      { number: n + 2, title: 'Dark board', state: 'closed', reason: 'not_planned', labels: [label] },
    ]),
  );
  await own.link('github_pat_activity');
  const title = `E2E Issues ${n}`;

  await ann.goto(`/p/${team}/features`);
  await ann.getByRole('button', { name: 'Import issues' }).click();
  const dialog = ann.getByRole('dialog', { name: 'Import' });
  await dialog.getByRole('tab', { name: `Issues on ${own.repo}` }).click();
  await dialog.getByLabel('Issues', { exact: true }).selectOption({ label: 'Open and closed' });
  await dialog.getByLabel('With the label').fill(label);
  await dialog.getByRole('button', { name: 'Read issues' }).click();
  await expect(dialog.getByText(/^3 items: 2 new, 1 left out on a new canvas/)).toBeVisible();
  await expect(dialog.getByLabel('Closed as not planned (1)')).toHaveValue('skip');
  await dialog.getByLabel('Its name').fill(title);
  await expect(dialog.getByText(new RegExp(`on a new canvas, ${title}`))).toBeVisible();
  await dialog.getByRole('button', { name: 'Import 2 new' }).click();
  await expect(dialog.getByText(`${title}: 2 new notes.`)).toBeVisible();
  await dialog.getByRole('button', { name: 'Open it' }).click();
  await expect(ann.getByRole('group', { name: /^Note: Filter by person/ })).toBeVisible();

  const canvasId = /\/c\/([^/?#]+)/.exec(ann.url())![1]!;
  const items = ((await (await ann.request.get(`/api/canvases/${canvasId}/items`)).json()) as { items: { label: string; priority?: string; links: string[]; parent?: { label: string } }[] }).items;
  expect(items.find((i) => i.label === 'Board filters')).toMatchObject({ priority: 'high', links: [`${own.html}/issues/${n}`] });
  expect(items.find((i) => i.label === 'Filter by person')).toMatchObject({ parent: { label: 'Board filters' } });
  await own.unlink();
  await ann.context().close();
});
