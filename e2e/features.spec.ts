// The panel's Tasks tab and the project Overview page: tracked notes grouped by state, the filters, a row that
// spotlights its item on the canvas (and makes it the panel's subject), and the page's tabs and table.

import { expect, test } from './test.ts';
import { newCanvas, panelTab, stateOf, clickCanvas } from './people.ts';
import { apiCanvas, apiNote, apiTrack, tokenOf } from './web-kit.ts';

test.use({ storageState: stateOf('ann') });

test('overview previews the project canvases, including untracked work, and opens the right map', async ({ page, request }) => {
  await page.goto('/');
  const headers = await tokenOf(page, 'E2E overview');
  const project = await page.evaluate(async () => (await (await fetch('/api/projects', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Weather stations' }),
  })).json() as { id: string }).id);
  await apiCanvas(request, headers, 'Trial notes', undefined, project);
  const spec = await apiCanvas(request, headers, 'Frost alerts', undefined, project);
  const draft = await apiCanvas(request, headers, 'Sensor design', undefined, project);
  await apiNote(request, headers, draft, 'Read temperature');
  const feed = await apiNote(request, headers, spec, 'Read forecast');
  const push = await apiNote(request, headers, spec, 'Send push alert', { x: 440 });
  await apiTrack(request, headers, spec, feed, { state: 'in-progress' });
  await apiTrack(request, headers, spec, push, { state: 'planned', blockedBy: [feed] });
  await page.goto('/p/' + project + '/features');
  const maps = page.getByRole('navigation', { name: 'Project canvases', exact: true });
  await expect(maps.getByRole('link')).toHaveCount(3);
  const frost = maps.getByRole('link', { name: /Frost alerts/ });
  await expect(frost.getByRole('img')).toBeVisible();
  await expect(frost.locator('svg .pc-dependency')).toHaveCount(1);
  await expect(frost.locator('svg .pc-waiting')).toHaveCount(1);
  await expect(maps.getByRole('link', { name: /Sensor design/ }).locator('svg .pc-dependency')).toHaveCount(0);
  await expect(frost).toContainText('1 blocked');
  const table = page.getByRole('table', { name: 'Tasks in Weather stations' });
  await expect(table.getByRole('columnheader', { name: /Estimate/ })).toHaveCount(0);
  await expect(table.getByRole('columnheader', { name: /Plan/ })).toBeVisible();
  await page.setViewportSize({ width: 800, height: 710 });
  await expect(maps.getByRole('link')).toHaveCount(2);
  await expect(table.getByRole('button', { name: 'Read forecast Frost alerts', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Next canvases' }).click();
  await expect(maps.getByRole('link')).toHaveCount(1);
  await page.getByRole('button', { name: 'Previous canvases' }).click();
  await page.setViewportSize({ width: 1360, height: 840 });
  await expect(maps.getByRole('link')).toHaveCount(3);
  await page.getByRole('button', { name: 'Hide canvas previews' }).click();
  await expect(maps).toBeHidden();
  await page.getByRole('button', { name: 'Show canvas previews' }).click();
  await maps.getByRole('link', { name: /Sensor design/ }).click();
  await expect(page).toHaveURL(new RegExp('/c/' + draft));
  await expect(page.getByRole('group', { name: 'Note: Read temperature' })).toBeVisible();
  await page.getByRole('navigation', { name: 'Breadcrumbs' }).getByRole('link', { name: 'Weather stations' }).click();
  await page.getByRole('button', { name: 'New canvas', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'New canvas' })).toBeVisible();
});

test('trace an engineering dependency across canvases and back to the exact shape without a repository', async ({ page, request }) => {
  await page.goto('/');
  const headers = await tokenOf(page, 'E2E engineering');
  const project = await page.evaluate(async () => (await (await fetch('/api/projects', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Field station' }),
  })).json() as { id: string }).id);
  const housing = await apiCanvas(request, headers, 'Mechanical', undefined, project);
  const pcb = await apiCanvas(request, headers, 'Electronics', undefined, project);
  const lab = await apiCanvas(request, headers, 'Validation', undefined, project);
  const size = await apiNote(request, headers, housing, '# Enclosure dimensions\nReview the mounting points before releasing the drawing.');
  await apiTrack(request, headers, housing, size, { state: 'in-progress' });
  const diagram = await apiNote(request, headers, pcb, ['# Board design', '```mermaid', 'flowchart LR', '  A[PCB layout] --> B[Fabrication]',
    '  %% lanka A: planned, blocked by ' + size, '  %% lanka B: planned, blocked by #A', '```'].join('\n'), { w: 490 });
  const fit = await apiNote(request, headers, lab, '# Fit check\nInspect the assembled prototype.');
  await apiTrack(request, headers, lab, fit, { state: 'planned', blockedBy: [diagram + '#B'] });
  await page.goto('/p/' + project + '/features');
  const table = page.getByRole('table', { name: 'Tasks in Field station' });
  await table.locator('button.pp-file').filter({ hasText: 'PCB layout' }).click();
  await page.getByRole('dialog', { name: 'Task: PCB layout' }).getByRole('button', { name: 'Trace task' }).click();
  const trace = page.getByRole('region', { name: 'Task connections' });
  await expect(trace.locator('header')).toContainText('PCB layout');
  await expect(page.locator('[data-flow-node="A"] rect').first()).toHaveCSS('stroke-width', '3px');
  await trace.getByRole('button', { name: /Blocked by.*Enclosure dimensions.*Mechanical/ }).click();
  await expect(page).toHaveURL(new RegExp('/c/' + housing));
  await expect(trace.locator('header')).toContainText('Enclosure dimensions');
  await expect(trace.getByRole('button', { name: /Blocks.*PCB layout.*Electronics/ })).toBeVisible();
  await trace.getByRole('button', { name: /Indirect impact.*2/ }).click();
  await trace.getByRole('button', { name: /Fit check.*Validation/ }).click();
  await expect(trace.locator('header')).toContainText('Fit check');
  await expect(trace.getByRole('button', { name: /Blocked by.*Fabrication/ })).toBeVisible();
  await trace.getByRole('button', { name: 'Back to Enclosure dimensions' }).click();
  await trace.getByRole('button', { name: 'Back to PCB layout' }).click();
  await expect(trace.locator('header')).toContainText('PCB layout');
  await expect(page.locator('[data-flow-node="A"] rect').first()).toHaveCSS('stroke-width', '3px');
  await page.keyboard.press('Escape');
  await expect(trace).toHaveCount(0);
});

test('the Tasks tab and page list what is tracked', async ({ page, request }) => {
  await page.goto('/');
  const token = await page.evaluate(async () => {
    const res = await fetch('/api/tokens', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'E2E features' }) });
    return ((await res.json()) as { token: string }).token;
  });
  const auth = { authorization: `Bearer ${token}` };
  await newCanvas(page, 'E2E Tasks');
  const canvasId = /\/c\/([^/?#]+)/.exec(page.url())![1]!;
  const add = async (text: string, x: number, track: Record<string, string>) => {
    const made = await request.post(`/api/v1/canvases/${canvasId}/notes`, { headers: auth, data: { text, x, y: 0 } });
    const { id } = (await made.json()) as { id: string };
    expect((await request.patch(`/api/v1/canvases/${canvasId}/notes/${id}`, { headers: auth, data: track })).status()).toBe(200);
    return id;
  };
  await add('Ship the beta', 0, { state: 'in-progress', start: '1999-12-01', due: '2000-01-01', owner: 'Ann Admin' });
  await add('Dark mode', 400, { state: 'not-planned', due: '2000-02-01' });
  const billing = await add('Billing\n\nInvoices go out monthly.\n<!-- page -->\nRefunds within a week.', 800, { state: 'planned', start: '2000-01-10' });
  await request.post(`/api/v1/canvases/${canvasId}/comments`, { headers: auth, data: { noteId: billing, text: 'Who signs off refunds?' } });

  // The panel's Tasks tab: its tooltip counts what is tracked
  await clickCanvas(page);
  await panelTab(page, 'Tasks');
  const win = page.getByRole('region', { name: 'Tasks', exact: true });
  // No assignees in a personal project: no Mine or Unassigned, no dot for late tasks of yours
  await expect(page.getByRole('tab', { name: 'Tasks', exact: true })).toHaveAttribute('title', /3 items: 0 done, 1 late$/);
  await expect(win.getByRole('tab', { name: /^(Mine|Unassigned)/ })).toHaveCount(0);
  // Filters that leave nothing say so, with the way back
  await win.getByLabel('Filter by name or label').fill('zzz');
  await expect(win.getByText('Nothing on this canvas matches “zzz”.')).toBeVisible();
  await win.getByRole('button', { name: 'Show all' }).click();
  await expect(win.getByLabel('Filter by name or label')).toHaveValue('');
  await expect(win.getByRole('tab', { name: 'All 3' })).toBeVisible();
  await expect(win.getByRole('region', { name: 'Late, 1' }).getByRole('button', { name: /^Ship the beta/ })).toBeVisible();
  await expect(win.getByRole('region', { name: 'Proposal, 1' })).toContainText('Dark mode');

  // A row goes to its note and spotlights it: the rest fades until × (or Esc, or a click on the canvas)
  await win.getByRole('button', { name: /^Ship the beta/ }).click();
  await expect(page.getByRole('group', { name: /^Note: Ship the beta/ })).toHaveClass(/selected/);
  await expect(page.getByText('Showing: Ship the beta')).toBeVisible();
  const dark = page.locator('.react-flow__node').filter({ hasText: 'Dark mode' });
  await expect(dark).toHaveCSS('opacity', '0.3');
  await page.getByRole('button', { name: 'Stop showing' }).click();
  await expect(dark).toHaveCSS('opacity', '1');
  // The note is the panel's now; back goes to the canvas's tasks
  await expect(page.getByRole('region', { name: 'Details' })).toBeVisible();
  await page.getByRole('button', { name: 'Back to the canvas' }).click();
  await expect(win).toBeVisible();

  // The page: the summary, tabs and the table, opened from the tab
  await page.getByRole('complementary', { name: 'Panel' }).getByRole('link', { name: 'Project overview' }).click();
  await expect(page).toHaveURL(/\/p\/[^/]+\/features$/);
  // (Ann's other canvases are in the project too: count this canvas's rows)
  const table = page.getByRole('table', { name: /^Tasks in / });
  const rows = table.getByRole('row').filter({ hasText: 'E2E Tasks' });
  await expect(rows).toHaveCount(3);
  await page.getByRole('tab', { name: /^Proposals \d/ }).click();
  await expect(rows).toHaveCount(1);
  await page.getByRole('tab', { name: /^All \d/ }).click();

  // The timeline: a bar from start to due, an open bar for a start alone, a diamond for a due date alone
  await page.getByRole('button', { name: 'Timeline' }).click();
  const timeline = page.getByRole('list', { name: 'Items by date' });
  await expect(timeline.locator('.tl-bar:not(.is-open)').and(page.getByRole('button', { name: /^Ship the beta: 1 Dec 1999 – 1 Jan 2000, Late/ }))).toBeVisible();
  await expect(timeline.locator('.tl-bar.is-open').and(page.getByRole('button', { name: /^Billing: Started 10 Jan 2000, no due date/ }))).toBeVisible();
  await expect(timeline.locator('.tl-mark').and(page.getByRole('button', { name: /^Dark mode: Due 1 Feb 2000/ }))).toBeVisible();
  // Kanban: rich cards by default, Compact is remembered
  await page.getByRole('button', { name: 'Kanban', exact: true }).click();
  const kanban = page.getByRole('list', { name: 'Kanban by state' });
  await expect(kanban).toHaveClass(/is-rich/);
  await expect(kanban.locator('.fb-kind').first()).toBeVisible();
  await page.getByRole('button', { name: 'Compact', exact: true }).click();
  await expect(kanban).toHaveClass(/is-compact/);
  await expect(kanban.locator('.fb-kind')).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('list', { name: 'Kanban by state' })).toHaveClass(/is-compact/);
  await page.getByRole('button', { name: 'Rich', exact: true }).click();
  await expect(page.getByRole('list', { name: 'Kanban by state' })).toHaveClass(/is-rich/);
  await page.getByRole('button', { name: 'Table' }).click();
  // A row opens in a dialog over the page: its facts, the whole note and its comments; the canvas is a button away
  await table.locator('button.pp-file').filter({ hasText: 'Billing' }).click();
  const panel = page.getByRole('dialog', { name: 'Task: Billing' });
  await expect(panel.getByRole('heading', { name: 'Billing', level: 2 })).toBeFocused();
  await expect(panel.locator('.ip-note')).toContainText('Invoices go out monthly.');
  await expect(panel.locator('.ip-note')).toContainText('Refunds within a week.');
  await expect(panel.locator('.ip-page-break')).toHaveText('Page 2');
  await expect(panel.locator('.ip-thread')).toContainText('Who signs off refunds?');
  await panel.getByRole('radio', { name: 'In progress' }).click();
  await expect(panel.getByRole('radio', { name: 'In progress' })).toHaveAttribute('aria-checked', 'true');
  await expect(rows.filter({ hasText: 'Billing' })).toContainText('In progress');
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await table.locator('button.pp-file').filter({ hasText: 'Billing' }).click();
  await panel.getByRole('button', { name: 'Open on the canvas' }).click();
  await expect(page).toHaveURL(new RegExp(`/c/${canvasId}`));

});
