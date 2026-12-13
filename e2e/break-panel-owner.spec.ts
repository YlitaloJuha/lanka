// Bugs found breaking the owner row and its picker: Esc, the floating list, focus, what moves. See REPORT.md (O1…). Each test fails today.

import type { APIRequestContext, Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { stateOf, publishedProject } from './people.ts';
import { apiCanvas, apiNote, box, settle, tokenOf } from './web-kit.ts';

test.use({ storageState: stateOf('ann'), viewport: { width: 1400, height: 900 } });

async function noteMenu(page: Page, request: APIRequestContext, title: string) {
  await page.goto('/');
  const auth = await tokenOf(page, title);
  const id = await apiCanvas(request, auth, title, 'project', await publishedProject(page, `${title} ${Date.now()}`));
  const note = await apiNote(request, auth, id, 'A note\n\nWords', { x: 100, y: 120, w: 420 });
  await page.goto(`/c/${id}`);
  await page.locator('.react-flow__node-text .lk-node-title').first().click();
  await page.keyboard.press('s');
  const menu = page.getByRole('dialog', { name: 'Track this note' });
  await expect(menu).toBeVisible();
  return { auth, id, note, menu };
}

async function shapePop(page: Page, request: APIRequestContext, title: string) {
  await page.goto('/');
  const auth = await tokenOf(page, title);
  const id = await apiCanvas(request, auth, title, undefined, await publishedProject(page, `${title} ${Date.now()}`));
  const note = await apiNote(request, auth, id, 'Flow\n\n```mermaid\nflowchart LR\n  a[Pay] --> b[Ship]\n```\n', { x: 40, y: 120, w: 520 });
  await page.goto(`/c/${id}`);
  await page.locator('.mermaid g.node', { hasText: 'Pay' }).first().click();
  const pop = page.locator('.dg-pop');
  await pop.getByText('State, assignee, dates', { exact: true }).click();
  return { auth, id, note, pop };
}

const people = (page: Page) => page.getByRole('listbox', { name: 'People' });

test('O1 note’s state menu: Esc with the list open closes only the list', async ({ page, request }) => {
  const { menu } = await noteMenu(page, request, 'O1');
  await menu.getByRole('combobox', { name: 'Assignee' }).click();
  await expect(people(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(people(page)).toHaveCount(0);
  await expect(menu).toBeVisible({ timeout: 500 });
});

test('O2 note’s state menu: Esc while choosing another owner goes back to who it is', async ({ page, request }) => {
  const { menu } = await noteMenu(page, request, 'O2');
  await menu.getByRole('combobox', { name: 'Assignee' }).click();
  await people(page).getByRole('option', { name: /Ann Admin/ }).click();
  const chosen = menu.getByRole('button', { name: 'Assignee: Ann Admin. Choose another' });
  await chosen.click();
  await expect(menu.getByRole('combobox', { name: 'Another assignee' })).toBeFocused();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(menu).toBeVisible({ timeout: 500 });
  await expect(chosen).toBeVisible();
});

test('O3 the selection bar’s state menu: Esc with the list open closes only the list', async ({ page, request }) => {
  await page.goto('/');
  const auth = await tokenOf(page, 'O3');
  const id = await apiCanvas(request, auth, 'O3', 'project', await publishedProject(page, 'O3 project'));
  await apiNote(request, auth, id, 'One\n\nW', { x: 40, y: 120, w: 300 });
  await apiNote(request, auth, id, 'Two\n\nW', { x: 400, y: 120, w: 300 });
  await page.goto(`/c/${id}`);
  // Notes are drawn by the editor once its code is there
  await expect(page.locator('.react-flow__node-text .cm-content')).toHaveCount(2);
  await page.locator('.react-flow__node-text .lk-node-title').first().click();
  await page.locator('.react-flow__node-text').nth(1).click({ modifiers: ['Shift'] });
  await page.getByRole('toolbar', { name: 'Selection' }).getByRole('button', { name: 'State, assignee and dates' }).click();
  const menu = page.getByRole('dialog', { name: 'Track 2 notes' });
  await menu.getByRole('combobox', { name: 'Assignee' }).click();
  await expect(people(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeVisible({ timeout: 500 });
});

test('O5 the list stays with its field when the popover scrolls', async ({ page, request }) => {
  await page.setViewportSize({ width: 1000, height: 500 });
  const { pop } = await shapePop(page, request, 'O5');
  const search = pop.getByRole('combobox', { name: 'Assignee' });
  await search.scrollIntoViewIfNeeded();
  await search.click();
  await expect(people(page)).toBeVisible();
  const p = await box(pop);
  await page.mouse.move(p.x + 20, p.y + 20);
  await page.mouse.wheel(0, -150);
  await page.waitForTimeout(250);
  const [f, l] = [await box(search.locator('..')), await box(people(page))];
  const gap = Math.min(Math.abs(l.y - (f.y + f.height)), Math.abs(f.y - (l.y + l.height)));
  expect(gap, 'px between the field and its list').toBeLessThanOrEqual(8);
});

test('O8 clearing the owner leaves the section open', async ({ page, request }) => {
  const { pop } = await shapePop(page, request, 'O8');
  const search = pop.getByRole('combobox', { name: 'Assignee' });
  await search.click();
  await people(page).getByRole('option', { name: /Ann Admin/ }).click();
  await pop.getByRole('button', { name: 'No assignee' }).click();
  await page.waitForTimeout(200);
  await expect(search, 'the section folded under the pointer').toBeVisible({ timeout: 300 });
});

test('O9 turning the only state off leaves the section open', async ({ page, request }) => {
  const { pop } = await shapePop(page, request, 'O9');
  const planned = pop.getByRole('radio', { name: 'Planned', exact: true });
  await planned.click();
  await expect(planned).toHaveAttribute('aria-checked', 'true');
  await planned.click();
  await page.waitForTimeout(200);
  await expect(planned, 'the section folded under the pointer').toBeVisible({ timeout: 300 });
});

test('O11 keyboard focus stays on the owner row after picking, Esc and clearing', async ({ page, request }) => {
  const { pop } = await shapePop(page, request, 'O11');
  const search = pop.getByRole('combobox', { name: 'Assignee' });
  await search.click();
  await search.pressSequentially('Ann');
  await page.keyboard.press('Enter');
  const chosen = pop.getByRole('button', { name: 'Assignee: Ann Admin. Choose another' });
  await expect(chosen).toBeVisible();
  await expect.soft(chosen, 'after picking with Enter').toBeFocused({ timeout: 300 });
  await chosen.focus();
  await page.keyboard.press('Enter');
  await expect(pop.getByRole('combobox', { name: 'Another assignee' })).toBeFocused();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(chosen).toBeVisible();
  await expect.soft(chosen, 'after Esc from choosing another').toBeFocused({ timeout: 300 });
  await pop.getByRole('button', { name: 'No assignee' }).focus();
  await page.keyboard.press('Enter');
  await page.waitForTimeout(150);
  const inRow = await page.evaluate(() => !!document.activeElement?.closest('.dg-pop'));
  expect(inRow, 'after clearing: focus left the popover for the page').toBe(true);
});

test('O12 an agent setting the owner leaves what you were typing', async ({ page, request }) => {
  const { pop, id, note } = await shapePop(page, request, 'O12');
  const search = pop.getByRole('combobox', { name: 'Assignee' });
  await search.click();
  await search.pressSequentially('Be');
  const auth = await tokenOf(page, 'O12 agent');
  expect((await request.patch(`/api/v1/canvases/${id}/notes/${note}/shapes/a`, { headers: auth, data: { owner: 'Ann Admin' } })).status()).toBe(200);
  await expect(pop.getByRole('combobox', { name: 'Another assignee' })).toHaveValue('Be');
  expect(await page.evaluate(() => !!document.activeElement?.closest('.dg-pop')), 'focus fell to the page, the words typed gone').toBe(true);
});

test('O13 a note’s state menu doesn’t stay behind when the canvas moves', async ({ page, request }) => {
  const { menu } = await noteMenu(page, request, 'O13');
  await settle(page);
  const before = await box(menu);
  const node = page.locator('.react-flow__node-text').first();
  const noteBefore = await box(node);
  await page.mouse.move(1200, 700);
  await page.mouse.wheel(0, 400);
  await page.waitForTimeout(300);
  const noteAfter = await box(node);
  expect(noteAfter.y).not.toBe(noteBefore.y);
  // Closed, as a shape's popover does, or moved along with its note
  if (await menu.count()) expect((await box(menu)).y - before.y, 'px the menu moved').toBeCloseTo(noteAfter.y - noteBefore.y, 0);
});

test('O15 a click on the field brings the list back after Esc', async ({ page, request }) => {
  const { pop } = await shapePop(page, request, 'O15');
  const search = pop.getByRole('combobox', { name: 'Assignee' });
  await search.click();
  await expect(people(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(people(page)).toHaveCount(0);
  await search.click();
  await expect(people(page)).toBeVisible({ timeout: 500 });
});

test('O16 pressing on the list’s edge or scrollbar keeps the list open', async ({ page, request }) => {
  const { pop } = await shapePop(page, request, 'O16');
  await pop.getByRole('combobox', { name: 'Assignee' }).click();
  await expect(people(page)).toBeVisible();
  const l = await box(people(page));
  // Its left edge halfway down: the rounded corner itself lets the press through to what lies under it
  await page.mouse.move(l.x + 1.5, l.y + l.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(250);
  await expect(people(page)).toBeVisible({ timeout: 100 });
  await page.mouse.up();
});

test('O17 a name nobody has says so', async ({ page, request }) => {
  const { pop } = await shapePop(page, request, 'O17');
  const search = pop.getByRole('combobox', { name: 'Assignee' });
  await search.click();
  await search.pressSequentially('zzzzzz');
  await expect(pop.getByText(/no one|nobody|no match|no people/i)).toBeVisible({ timeout: 500 });
});

test('O19 Me sits level with the field beside it', async ({ page, request }) => {
  const { pop } = await shapePop(page, request, 'O19');
  const [f, m] = [await box(pop.locator('.lk-track-who .pk-field')), await box(pop.getByRole('button', { name: 'Assign to me' }))];
  expect(Math.abs(f.y + f.height / 2 - (m.y + m.height / 2)), 'px between their middles').toBeLessThanOrEqual(1);
});
