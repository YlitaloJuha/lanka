// Bugs around a shape's popover: it crashes its note page when its shape's id goes away.

import { expect, test } from './test.ts';
import { rewriteNote, stateOf } from './people.ts';
import { CRASH, addInside, canvasWith, fence, shape } from './break-glass-helpers.ts';

test.use({ storageState: stateOf('ann') });

test('adding a canvas to a shape of a shorthand diagram gives glass, not a crashed note', async ({ page, request }) => {
  await canvasWith(page, request, 'Glass short add', 'Spec\n\n{ Pay -> Ship }\n');
  await expect(page.locator('.mermaid svg')).toBeVisible();
  await shape(page, 'Pay').click();
  await page.getByRole('button', { name: 'Add a canvas inside' }).click();
  await page.waitForTimeout(1500);
  await expect(page.getByText(CRASH)).toHaveCount(0);
  await expect(page.locator('.lk-lens')).toHaveAttribute('data-state', 'open');
});

test('a highlight on a shape of a shorthand diagram does not crash the note', async ({ page, request }) => {
  await canvasWith(page, request, 'Glass short mark', 'Spec\n\n{ Pay -> Ship }\n');
  await expect(page.locator('.mermaid svg')).toBeVisible();
  await shape(page, 'Pay').click();
  await page.locator('.dg-pop').getByRole('button', { name: /yellow/i }).first().click();
  await page.waitForTimeout(1200);
  await expect(page.getByText(CRASH)).toHaveCount(0);
});

test('a state on a shape of a shorthand diagram does not crash the note', async ({ page, request }) => {
  await canvasWith(page, request, 'Glass short state', 'Spec\n\n{ Pay -> Ship }\n');
  await expect(page.locator('.mermaid svg')).toBeVisible();
  await shape(page, 'Pay').click();
  await page.getByText('State, dates').click();
  await page.locator('.dg-pop').getByRole('radio', { name: 'In progress' }).click();
  await page.waitForTimeout(1200);
  await expect(page.getByText(CRASH)).toHaveCount(0);
});

test('a shape someone else deletes while its popover is open does not crash the note', async ({ page, request }) => {
  const { id, note, auth } = await canvasWith(page, request, 'Glass gone');
  await addInside(page);
  await shape(page, 'Pay').hover();
  await page.locator('.lk-glass-more').click();
  await expect(page.locator('.dg-pop')).toBeVisible();
  expect((await rewriteNote(request, auth, id, note, fence('flowchart LR\n  b[Ship] --> c[Done]'))).status()).toBe(200);
  await page.waitForTimeout(1500);
  await expect(page.getByText(CRASH)).toHaveCount(0);
  await expect(shape(page, 'Done')).toBeVisible();
});
