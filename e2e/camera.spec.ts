// The camera a canvas reopens with (Canvas.tsx `onMoveEnd`, `loadViewport`): an empty canvas keeps none, so notes an agent adds later are in view.

import { expect, test } from './test.ts';
import { newCanvas, rewriteNote, stateOf } from './people.ts';
import { apiCanvas, apiNote, apiTrack, tokenOf } from './web-kit.ts';

test.use({ storageState: stateOf('ann') });

test('an incoming agent edit leaves the canvas in place at laptop width', async ({ page, request }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/');
  const headers = await tokenOf(page, 'E2E planning assistant');
  const id = await apiCanvas(request, headers, 'Release planning');
  const nodeId = await apiNote(request, headers, id, 'Plan\nReview the **hard** limit');
  const at = new Date().toISOString();
  const pending = Promise.withResolvers<void>();
  await page.route('**/api/canvases/' + id + '/changes*', async (route) => {
    await pending.promise;
    await route.fulfill({ json: {
      canvasId: id, canvasTitle: 'Release planning', since: at, seenAt: at, asOf: at, comments: 0,
      changes: [{ nodeId, label: 'Plan', key: '', summary: '', at, kind: 'edited', by: ['E2E planning assistant'], flags: [] }],
    } });
  });
  await page.goto('/c/' + id);
  const canvas = page.locator('.react-flow__pane');
  await expect(canvas).toBeVisible();
  const top = () => canvas.evaluate((el) => el.getBoundingClientRect().top);
  const header = page.getByRole('banner');
  await expect(header.getByRole('button', { name: 'Review changes' })).toBeVisible();
  await expect(header.locator('.head-chip.is-quiet')).toContainText('E2E planning assistant');
  const before = await top();
  pending.resolve();
  await expect(header.locator('[data-tour="changes"]')).toBeVisible();
  expect(await top()).toBe(before);
});

test('a first review badge keeps a long-titled canvas still at laptop width', async ({ page, request }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/');
  const headers = await tokenOf(page, 'E2E implementation assistant');
  await newCanvas(page, 'Brake light requirements and acceptance criteria');
  const id = /\/c\/([^/?#]+)/.exec(page.url())![1]!;
  const top = () => page.locator('.react-flow__pane').evaluate((el) => el.getBoundingClientRect().top);
  const before = await top();
  await apiNote(request, headers, id, 'Brake light');
  const header = page.getByRole('banner');
  await expect(header.getByRole('button', { name: 'Review changes' })).toBeVisible();
  await expect(header.locator('.head-chip.is-quiet')).toContainText('E2E implementation assistant');
  expect(await top()).toBe(before);
});

test('engineering status keeps completion separate from acceptance checks and evidence', async ({ page, request }) => {
  await page.goto('/');
  const headers = await tokenOf(page, 'E2E engineering status');
  const id = await apiCanvas(request, headers, 'Prototype review');
  const dimensions = await apiNote(request, headers, id, '# Enclosure dimensions\nReview the mounting points before releasing the drawing.', { w: 400 });
  await apiTrack(request, headers, id, dimensions, { state: 'in-progress' });
  const board = await apiNote(request, headers, id, '# PCB layout\nRoute the board after confirming the mounting hole positions.', { x: 490, w: 400 });
  await apiTrack(request, headers, id, board, { state: 'planned', blockedBy: [dimensions] });
  const note = await apiNote(request, headers, id, ['# Fit check', '## Acceptance criteria', '- [x] All screws seat fully', '- [ ] No contact with lid',
    '## Evidence', '[Inspection report](https://example.org/inspection)'].join('\n'), { y: 310, w: 400 });
  await apiTrack(request, headers, id, note, { state: 'done' });
  await apiNote(request, headers, id, '# Open questions\n- [ ] Should we change the gasket?', { x: 490, y: 310, w: 400 });
  await page.goto('/c/' + id);
  const toggle = page.getByRole('button', { name: 'Engineering status' });
  await toggle.click();
  const bar = page.getByRole('group', { name: 'Engineering status' });
  await expect(bar).toContainText('1 of 3 done');
  await bar.getByRole('button', { name: /Blocked.*1/ }).click();
  await page.getByRole('button', { name: 'Trace PCB layout, Blocked' }).click();
  const trace = page.getByRole('region', { name: 'Task connections' });
  await expect(trace).toContainText('Enclosure dimensions');
  await trace.getByRole('button', { name: 'Close trace' }).click();
  await expect(bar.getByRole('button', { name: /Blocked/ })).toHaveAttribute('aria-pressed', 'true');
  await bar.getByRole('button', { name: /Checks.*1 of 2/ }).click();
  const review = page.getByRole('button', { name: 'Review Fit check, 1 of 2 checks, 1 evidence link' });
  await review.click();
  await expect(page.getByRole('button', { name: 'Exit reading' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Inspection report' }).first()).toHaveAttribute('href', 'https://example.org/inspection');
  await page.getByRole('button', { name: 'Exit reading' }).click();
  await expect(review).toBeVisible();
  const updated = await rewriteNote(request, headers, id, note, '# Fit check\n## Acceptance criteria\n- [x] All screws seat fully\n- [x] No contact with lid\n## Evidence\n[Report](https://example.org/inspection)');
  expect(updated.ok()).toBe(true);
  await expect(bar.getByRole('button', { name: /Checks.*2 of 2/ })).toBeVisible();
  await expect(bar).toContainText('1 of 3 done');
  await apiTrack(request, headers, id, dimensions, { state: 'done' });
  await expect(bar).toContainText('2 of 3 done');
  await expect(bar.getByRole('button', { name: /Blocked.*0/ })).toBeVisible();
  await bar.getByRole('button', { name: 'Close status' }).click();
  await expect(bar).toHaveCount(0);
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await page.setViewportSize({ width: 490, height: 810 });
  const header = page.getByRole('banner');
  await expect(header.locator('.head-chip.is-quiet')).toBeVisible();
  await expect.poll(() => header.evaluate((el) => {
    const title = el.querySelector('.title-input')!.getBoundingClientRect();
    return [...el.querySelectorAll('.head-chip, .shell-head-actions button, .shell-head-panel')].every((item) => {
      const box = item.getBoundingClientRect();
      return !box.width || (box.right <= el.getBoundingClientRect().right && (box.left >= title.right || box.top >= title.bottom));
    });
  })).toBe(true);
});

test('a change tag stays clear of the blocker and status badges on a zoomed-out canvas', async ({ page, request }) => {
  await page.goto('/');
  const headers = await tokenOf(page, 'E2E map labels');
  const id = await apiCanvas(request, headers, 'Release status');
  const build = await apiNote(request, headers, id, '# Build', { w: 300 });
  const release = await apiNote(request, headers, id, '# Release', { y: 170, w: 300 });
  await apiTrack(request, headers, id, release, { state: 'planned' });
  await apiTrack(request, headers, id, build, { state: 'planned', blockedBy: [release] });
  await page.evaluate((id) => localStorage.setItem('lanka.viewport.' + id, JSON.stringify({ x: 200, y: 180, zoom: 0.46 })), id);
  const at = new Date().toISOString();
  await page.route('**/api/canvases/' + id + '/changes*', (route) => route.fulfill({ json: {
    canvasId: id, canvasTitle: 'Release status', since: at, seenAt: at, asOf: at, comments: 0,
    changes: [build, release].map((nodeId) => ({ nodeId, label: nodeId === build ? 'Build' : 'Release', key: '', summary: '', at, kind: 'unassigned', by: ['Maya Lind'], flags: [] })),
  } }));
  await page.goto('/c/' + id);
  const tags = page.locator('.ch-tag');
  await expect(tags.first()).toBeVisible();
  const badge = page.locator('.lk-blocker-pin').first();
  await expect(badge).toBeVisible();
  // Notes later in the stack have higher z-indices than the first few notes.
  await page.addStyleTag({ content: '.react-flow__node { z-index: 20 !important }' });
  const clickable = () => badge.evaluate((el) => {
    const box = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
  });
  expect(await clickable()).toBe(true);
  const clashes = () => page.locator('.lk-blocker-pin, .ch-tag').evaluateAll((els) => {
    const boxes = els.map((el) => el.getBoundingClientRect());
    return boxes.some((a, i) => boxes.slice(i + 1).some((b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top));
  });
  expect(await clashes()).toBe(false);
  await page.getByRole('button', { name: 'Engineering status' }).click();
  await expect(page.getByRole('button', { name: 'Trace Build, Blocked' })).toBeVisible();
  await expect(tags).toHaveCount(0);
  expect(await clickable()).toBe(true);
  await page.getByRole('button', { name: 'Close status' }).click();
  await expect(tags.first()).toBeVisible();
});

test('a map blocker previews the dependency and comes back to the original camera after tracing', async ({ page, request }) => {
  await page.goto('/');
  const headers = await tokenOf(page, 'E2E Map blockers');
  const id = await apiCanvas(request, headers, 'Frost alerts');
  const feed = await apiNote(request, headers, id, '# Weather feed\nRefresh the forecast every hour.', { x: 0, w: 420 });
  await apiTrack(request, headers, id, feed, { state: 'in-progress' });
  const notify = await apiNote(request, headers, id, '# Push alert\nWarn growers three hours before the low.', { x: 640, w: 420 });
  await apiTrack(request, headers, id, notify, { state: 'planned', blockedBy: [feed] });
  await apiNote(request, headers, id, 'Release notes', { x: 1350, w: 300 });
  await page.goto('/c/' + id);
  const cue = page.getByRole('button', { name: 'Trace Push alert, blocked by Weather feed' });
  await expect(cue).toBeVisible({ timeout: 3500 });
  const camera = page.locator('.react-flow__viewport');
  const before = await camera.evaluate((el) => el.style.transform);
  await cue.hover();
  await expect(page.locator('.lk-blocker-preview path')).toHaveCount(1);
  const reason = page.getByRole('tooltip').filter({ hasText: 'Blocked by Weather feed' });
  await expect(reason).toBeVisible({ timeout: 2000 });
  const tip = (await reason.boundingBox())!;
  expect(tip.y + tip.height).toBeLessThan((await cue.boundingBox())!.y);
  await cue.click();
  const trace = page.getByRole('region', { name: 'Task connections' });
  await trace.getByRole('button', { name: /Blocked by.*Weather feed/ }).click();
  await expect(trace.getByRole('button', { name: /Blocks.*Push alert/ })).toBeVisible();
  await expect.poll(() => camera.evaluate((el) => el.style.transform)).not.toBe(before);
  await page.keyboard.press('Escape');
  await expect(trace).toHaveCount(0);
  await expect.poll(() => camera.evaluate((el) => el.style.transform)).toBe(before);
  await expect(cue).toBeVisible();
  await cue.click();
  await expect(trace).toBeVisible();
  await expect.poll(() => camera.evaluate((el) => el.style.transform)).not.toBe(before);
  await page.locator('.react-flow__pane').click({ position: { x: 90, y: 145 } });
  await expect(trace).toHaveCount(0);
  await expect.poll(() => camera.evaluate((el) => el.style.transform), { timeout: 2000 }).toBe(before);
  await apiTrack(request, headers, id, feed, { state: 'done' });
  await expect(cue).toHaveCount(0);
  await expect(page.locator('.lk-blocker-preview')).toHaveCount(0);
});

test('the map lets you choose between blocked shapes in one diagram', async ({ page, request }) => {
  await page.goto('/');
  const headers = await tokenOf(page, 'E2E Map shapes');
  const id = await apiCanvas(request, headers, 'Map shapes');
  const note = await apiNote(request, headers, id, ['# Flow', '```mermaid', 'flowchart LR', '  A[Forecast] --> B[Push]', '  A --> C[Mail]',
    '  %% lanka A: planned', '  %% lanka B: planned, blocked by #A', '  %% lanka C: planned, blocked by #A', '```'].join('\n'), { w: 540 });
  await apiNote(request, headers, id, 'Release notes', { x: 1350, w: 300 });
  await page.goto('/c/' + id);
  const next = page.getByRole('button', { name: 'Next blocked task' });
  await expect(next).toBeVisible({ timeout: 3500 });
  await next.click();
  const cue = page.getByRole('button', { name: 'Trace Mail, blocked by Forecast' });
  await cue.focus();
  await expect(page.locator('[data-flow-node="A"] rect').first()).toHaveCSS('stroke-width', '3px');
  await cue.press('Enter');
  const trace = page.getByRole('region', { name: 'Task connections' });
  await expect(trace.locator('header')).toContainText('Mail');
  await expect(page.locator('[data-flow-node="A"] rect').first()).toHaveCSS('stroke-width', '3px', { timeout: 1500 });
  await expect(page.locator('[data-flow-node="B"] rect').first()).not.toHaveCSS('stroke-width', '3px');
  await expect(page.locator('[data-flow-node="C"] rect').first()).toHaveCSS('stroke-width', '3px');
  const finish = await request.patch(`/api/v1/canvases/${id}/notes/${note}/shapes/C`, { headers, data: { state: 'done' } });
  expect(finish.ok()).toBe(true);
  await expect(trace).toContainText('Depends on');
  await expect(trace).not.toContainText('Blocked by');
  await expect(page.locator('[data-flow-node="A"] rect').first()).not.toHaveCSS('stroke-width', '3px');
  await trace.getByRole('button', { name: 'Close trace' }).click();
  await expect(page.getByRole('button', { name: 'Trace Push, blocked by Forecast' })).toBeVisible();
  await expect(next).toHaveCount(0);
  await expect(page.locator('.lk-selbar')).toHaveCount(0);
});

test('removing the last slide ends the presentation even when a new note arrives', async ({ page, request }) => {
  await page.goto('/');
  const headers = await tokenOf(page, 'E2E Last slide');
  const id = await apiCanvas(request, headers, 'Last slide');
  await apiNote(request, headers, id, 'First draft');
  await page.goto('/c/' + id);
  const present = page.getByRole('button', { name: 'Present canvas' });
  const deck = page.getByRole('dialog', { name: 'Presentation' });
  await present.click();
  await expect(deck).toContainText('First draft');
  const other = await page.context().newPage();
  await other.goto(page.url());
  await other.locator('.lk-node-title').click();
  await other.keyboard.press('Delete');
  await page.bringToFront();
  await expect(deck).toHaveCount(0);
  await apiNote(request, headers, id, 'New draft');
  await expect(page.locator('.lk-node-title')).toContainText('New draft');
  await expect(deck).toHaveCount(0, { timeout: 1500 });
  await other.close();
});

test('present a live spec one note at a time without moving the map', async ({ page, request }) => {
  await page.goto('/');
  const headers = await tokenOf(page, 'E2E live presentation');
  await page.getByRole('button', { name: 'New canvas in Personal' }).click();
  const dialog = page.getByRole('dialog', { name: 'New canvas' });
  await dialog.locator('[data-template="feature-spec"]').click();
  await dialog.getByLabel('Title').fill('E2E Present');
  await dialog.getByRole('button', { name: 'Create canvas' }).click();
  const present = page.getByRole('button', { name: 'Present canvas' });
  await expect(present).toBeVisible({ timeout: 2500 });
  const camera = page.locator('.react-flow__viewport');
  const before = await camera.evaluate((el) => el.style.transform);
  await present.click();
  const slide = page.getByRole('dialog', { name: 'Presentation' });
  await expect(slide.getByRole('heading', { name: 'E2E Present' })).toHaveCount(1);
  await expect(slide).toContainText('The app warns a grower');
  const url = '/api/v1/canvases/' + /\/c\/([^/?#]+)/.exec(page.url())![1]!;
  const read = await (await request.get(url, { headers })).json() as { notes: { id: string; version: string; text: string }[] };
  const first = read.notes.find((n) => n.text.includes('The app warns a grower'))!;
  expect((await request.patch(`${url}/notes/${first.id}`, { headers, data: { baseVersion: first.version, text: first.text.replace('a grower', 'the station owner') } })).ok()).toBe(true);
  await expect(slide).toContainText('The app warns the station owner');
  await page.keyboard.press('ArrowRight');
  await expect(slide.getByRole('heading', { name: 'Problem' })).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(slide.locator('.mermaid g.node').first()).toBeVisible();
  await expect(slide.locator('.mermaid.is-editable')).toHaveCount(0);
  await page.keyboard.press('ArrowLeft');
  await expect(slide.getByRole('heading', { name: 'Goals and non-goals' })).toBeVisible();
  await slide.getByRole('button', { name: 'Plan', exact: true }).click();
  await expect(slide.getByRole('heading', { name: 'Build it' })).toBeVisible();
  await page.keyboard.press('End');
  await expect(slide.getByRole('button', { name: 'Next slide' })).toBeDisabled();
  await page.keyboard.press('Home');
  await expect(slide).toContainText('The app warns the station owner');
  await page.keyboard.press('Escape');
  await expect(slide).toHaveCount(0);
  await expect(present).toBeFocused();
  await expect.poll(() => camera.evaluate((el) => el.style.transform)).toBe(before);
});

test('the zoomed-out map leads into a readable spec and back to the same camera', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New canvas in Personal' }).click();
  const dialog = page.getByRole('dialog', { name: 'New canvas' });
  await dialog.locator('[data-template="feature-spec"]').click();
  await dialog.getByLabel('Title').fill('E2E Reading');
  await dialog.getByRole('button', { name: 'Create canvas' }).click();
  await page.mouse.move(10, 10);
  const lead = page.getByRole('group', { name: 'Note: E2E Reading' });
  await expect(lead.locator('.lk-map-label')).toBeVisible({ timeout: 3000 });
  await expect(lead.locator('.lk-map-label')).toContainText('The app warns a grower');
  const camera = page.locator('.react-flow__viewport');
  const before = await camera.evaluate((el) => el.style.transform);
  await page.getByRole('button', { name: 'Read canvas' }).click();
  await expect(lead).toHaveClass(/lk-focused/);
  const exit = page.getByRole('button', { name: 'Exit reading' });
  await expect(exit).toContainText('Exit reading');
  await expect(exit).toHaveAttribute('aria-keyshortcuts', 'Escape');
  await expect(lead.locator('.lk-map-label')).toHaveCount(0);
  await page.getByRole('button', { name: 'Next note' }).press('Enter');
  await expect(page.getByRole('group', { name: 'Note: Problem' })).toHaveClass(/lk-focused/);
  await page.getByRole('button', { name: 'Next note' }).click();
  await expect(page.getByRole('group', { name: 'Note: Goals and non-goals' })).toHaveClass(/lk-focused/);
  await page.getByRole('button', { name: 'Previous note' }).click();
  await page.getByRole('button', { name: 'Previous note' }).click();
  await expect(lead).toHaveClass(/lk-focused/);
  await page.getByRole('button', { name: 'Exit reading' }).click();
  await expect.poll(() => camera.evaluate((el) => el.style.transform)).toBe(before);
  await expect(lead).not.toHaveClass(/lk-focused/);
  await page.getByRole('button', { name: 'Read canvas' }).click();
  await expect(exit).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(exit).toHaveCount(0);
  await expect.poll(() => camera.evaluate((el) => el.style.transform)).toBe(before);
});

test('fitting a feature spec includes the top frame title on first open and on refit', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'New canvas in Personal' }).click();
  const dialog = page.getByRole('dialog', { name: 'New canvas' });
  await dialog.locator('[data-template="feature-spec"]').click();
  await dialog.getByRole('button', { name: 'Create canvas' }).click();
  const why = page.locator('.lk-frame-label', { hasText: 'Why' });
  await expect(why).toBeInViewport({ ratio: 0.99, timeout: 3000 });
  const toolbar = await page.locator('.lk-toolbar').boundingBox();
  await expect.poll(async () => (await why.boundingBox())!.y).toBeGreaterThan(toolbar!.y + toolbar!.height);
  const zoom = Number.parseInt(await page.locator('.lk-view-zoom').innerText(), 10);
  await page.getByRole('button', { name: 'Zoom in', exact: true }).evaluate((button: HTMLButtonElement) => {
    for (let i = 0; i < 4; i++) button.click();
  });
  await expect(page.locator('.lk-view-zoom')).toHaveText(`${(Math.round(zoom / 10) + 4) * 10}%`, { timeout: 2000 });
  await expect(why).not.toBeInViewport();
  await page.locator('.lk-view-zoom').click();
  await expect(why).toBeInViewport({ ratio: 0.99 });

  const id = page.url().split('/c/')[1]!;
  const firstNote = page.getByRole('group', { name: 'Note: Feature spec', exact: true });
  const nodeId = await firstNote.getAttribute('data-id');
  const at = new Date().toISOString();
  await page.route('**/api/canvases/' + id + '/changes*', (route) => route.fulfill({ json: {
    canvasId: id, canvasTitle: 'Feature spec', since: at, seenAt: at, asOf: at, comments: 0,
    changes: [{ nodeId, label: 'Feature spec', key: '', summary: '', at, kind: 'edited', by: ['Maya Lind'], flags: [] }],
  } }));
  await page.addInitScript((id) => localStorage.removeItem('lanka.viewport.' + id), id);
  await page.reload();
  await expect(why).toBeInViewport();
  await expect(firstNote.locator('.lk-node')).toHaveCSS('outline-style', 'solid');
  await expect(page.locator('.ch-tag')).toHaveCount(0);
});

test('an empty canvas moved about reopens on the notes an agent added since', async ({ page, request }) => {
  await page.goto('/');
  const token = await page.evaluate(async () => {
    const res = await fetch('/api/tokens', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'E2E Camera' }) });
    return ((await res.json()) as { token: string }).token;
  });
  await newCanvas(page, 'E2E Camera');
  const canvasId = /\/c\/([^/?#]+)/.exec(page.url())![1]!;
  const pane = page.locator('.react-flow__pane');
  await pane.hover();
  for (let i = 0; i < 6; i++) await page.mouse.wheel(1500, 1500);
  await page.waitForTimeout(600);

  const res = await request.post(`/api/v1/canvases/${canvasId}/notes`, { headers: { authorization: `Bearer ${token}` }, data: { text: 'From the agent', x: 0, y: 0, w: 280 } });
  const { id } = (await res.json()) as { id: string };
  await page.reload();
  await expect(page.locator(`.react-flow__node[data-id="${id}"]`)).toBeInViewport();
});

test('a zoomed-out note fits two whole title lines above its status', async ({ page, request }) => {
  await page.goto('/');
  const headers = await tokenOf(page, 'E2E short task');
  const id = await apiCanvas(request, headers, 'Short task');
  const note = await apiNote(request, headers, id, 'Review the revised dimensions and tolerances for the mounting bracket', { w: 490 });
  await apiTrack(request, headers, id, note, { state: 'done' });
  await page.goto('/c/' + id);
  await expect(page.locator('.lk-view-zoom')).toHaveText('100%');
  const label = page.locator('.lk-map-label');
  const out = page.getByRole('button', { name: 'Zoom out', exact: true });
  for (const zoom of [70, 50]) {
    const current = parseInt(await page.locator('.lk-view-zoom').innerText());
    for (let z = current; z > zoom; z -= 10) await out.click();
    await expect(page.locator('.lk-view-zoom')).toHaveText(zoom + '%');
    await expect(label.locator('span')).toHaveText('Done');
    const fit = await label.evaluate((box) => {
      const title = box.querySelector('strong')!;
      const status = box.querySelector('span')!;
      return {
        lines: title.offsetHeight / parseFloat(getComputedStyle(title).lineHeight),
        gap: status.offsetTop - title.offsetTop - title.offsetHeight,
        inside: status.offsetTop + status.offsetHeight <= box.clientHeight,
      };
    });
    expect(fit.lines).toBeCloseTo(2, 1);
    expect(fit.gap).toBeGreaterThan(0);
    expect(fit.inside).toBe(true);
  }
});

test('zoom out follows the spread of the notes, the window and an older saved view', async ({ page, request }) => {
  await page.setViewportSize({ width: 1280, height: 760 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  const headers = await tokenOf(page, 'E2E zoom limits');
  await page.evaluate(() => localStorage.setItem('lanka.wheel', 'zoom'));
  const out = page.getByRole('button', { name: 'Zoom out', exact: true });
  const zoom = () => page.locator('.lk-view-zoom').evaluate((el) => parseInt(el.textContent!));
  const open = async (spacing: number) => {
    const id = await apiCanvas(request, headers, 'Zoom spacing ' + spacing);
    for (let i = 0; i < 5; i++) await apiNote(request, headers, id, 'Note ' + i, { y: i * spacing, w: 280 });
    await page.goto('/c/' + id);
    await expect(page.locator('.react-flow__node-text')).toHaveCount(5);
    await expect(out).toBeEnabled();
    await out.evaluate((button: HTMLButtonElement) => {
      for (let i = 0; i < 12; i++) button.click();
    });
    await expect(out).toBeDisabled();
    return id;
  };
  const id = await open(140);
  const compact = await zoom();
  expect(compact).toBeGreaterThan(10);
  await page.locator('.lk-view-zoom').click();
  await expect(out).toBeEnabled();
  await page.mouse.move(900, 410);
  await page.mouse.wheel(0, 3000);
  await expect(out).toBeDisabled();
  expect(await zoom()).toBe(compact);
  await page.evaluate((id) => localStorage.setItem('lanka.viewport.' + id, JSON.stringify({ x: -3000, y: 2000, zoom: 0.02 })), id);
  await page.reload();
  await expect(out).toBeDisabled();
  await expect.poll(zoom).toBe(compact);
  await expect(page.locator('.react-flow__node-text').first()).toBeInViewport();
  await open(540);
  const spread = await zoom();
  expect(spread).toBeLessThan(compact);
  await page.setViewportSize({ width: 1280, height: 1000 });
  await expect.poll(zoom).toBeGreaterThan(spread);
  await expect(out).toBeDisabled();
  await page.locator('.lk-view-zoom').click();
  await expect(out).toBeEnabled();
  for (const note of await page.locator('.react-flow__node-text').all()) await expect(note).toBeInViewport();
});
