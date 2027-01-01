// Canvas templates and Duplicate: a built-in template picked by keyboard, a blank canvas, a copy from the canvas menu, a team template
// someone else starts from, and taking it back.

import { expect, test } from './test.ts';
import { addNote, newCanvas, pageAs } from './people.ts';

test('New canvas starts from a built-in template, by keyboard', async ({ browser }) => {
  const ann = await pageAs(browser, 'ann');
  await ann.goto('/');
  await ann.getByRole('button', { name: 'New canvas in Personal' }).click();
  const dialog = ann.getByRole('dialog', { name: 'New canvas' });
  const blank = dialog.getByRole('radio', { name: /^Blank/ });
  await expect(blank).toBeFocused();
  await expect(blank).toBeChecked();

  await expect(dialog.getByRole('radio', { name: /^Feature spec/ })).toHaveCount(1);
  await ann.keyboard.press('ArrowDown');
  await expect(dialog.getByRole('radio', { name: /^Feature spec/ })).toBeChecked();
  await expect(dialog.getByRole('img', { name: /^Feature spec layout/ })).toBeVisible({ timeout: 2000 });
  await ann.keyboard.press('ArrowDown');
  await expect(dialog.getByRole('img', { name: /^Design doc layout/ })).toBeVisible();
  await ann.keyboard.press('ArrowUp');
  const title = dialog.getByLabel('Title');
  await expect(title).toHaveAttribute('placeholder', 'Feature spec');

  await title.fill('E2E Checkout');
  await ann.keyboard.press('Enter');
  await expect(ann.getByRole('banner').getByRole('textbox')).toHaveValue('E2E Checkout');
  await expect(ann.getByRole('group', { name: 'Note: E2E Checkout' })).toBeVisible();
  await expect(ann.getByRole('group', { name: 'Note: Interface' })).toBeVisible();
});

test('Engineering review starts with linked design tasks and unchecked requirements', async ({ browser }) => {
  const page = await pageAs(browser, 'ann');
  await page.goto('/');
  await page.getByRole('button', { name: 'New canvas in Personal' }).click();
  const dialog = page.getByRole('dialog', { name: 'New canvas' });
  await dialog.locator('[data-template="engineering-review"]').click();
  await expect(dialog.getByRole('radio', { name: 'Engineering review' })).toBeChecked();
  await dialog.getByLabel('Title').fill('Station enclosure');
  await dialog.getByRole('button', { name: 'Create canvas' }).click();
  await expect(page.locator('.mermaid svg').first()).toBeVisible();
  await page.getByRole('button', { name: 'Engineering status' }).click();
  const status = page.getByRole('group', { name: 'Engineering status' });
  await expect(status.getByRole('button', { name: /Checks.*0 of 4/ })).toBeVisible();
  await status.getByRole('button', { name: /Blocked.*2/ }).click();
  await page.setViewportSize({ width: 840, height: 700 });
  await status.getByRole('button', { name: 'Fit matching notes' }).click();
  await expect(page.getByRole('button', { name: 'Trace PCB layout, Blocked' })).toBeVisible();
  await page.getByRole('button', { name: 'Next task in this note' }).click();
  await page.getByRole('button', { name: 'Trace Fit check, Blocked' }).click();
  await expect(page.getByRole('region', { name: 'Task connections' })).toContainText('PCB layout');
});

test('New canvas, Blank: an empty canvas', async ({ browser }) => {
  const ann = await pageAs(browser, 'ann');
  await ann.goto('/');
  await ann.getByRole('button', { name: 'New canvas in Personal' }).click();
  const dialog = ann.getByRole('dialog', { name: 'New canvas' });
  await dialog.getByLabel('Title').fill('E2E Blank start');
  await dialog.getByRole('radio', { name: /^Blank/ }).focus();
  await ann.keyboard.press('Enter');
  await expect(ann.getByRole('banner').getByRole('textbox')).toHaveValue('E2E Blank start');
  await expect(ann.locator('.react-flow')).toBeVisible();
  await expect(ann.locator('.react-flow__node')).toHaveCount(0);
});

test('Duplicate copies a canvas; offered as a template, New canvas starts from it', async ({ browser }) => {
  const ann = await pageAs(browser, 'ann');
  await ann.goto('/');
  await newCanvas(ann, 'E2E Original');
  await addNote(ann, 'Keep me');

  await ann.getByRole('button', { name: 'Canvas menu' }).click();
  await ann.getByRole('menuitem', { name: 'Duplicate…' }).click();
  const copy = ann.getByRole('dialog', { name: 'Duplicate canvas' });
  await expect(copy.getByLabel('Title')).toHaveValue('Copy of E2E Original');
  await copy.getByRole('button', { name: 'Duplicate canvas' }).click();
  await expect(ann.getByRole('banner').getByRole('textbox')).toHaveValue('Copy of E2E Original');
  await expect(ann.getByRole('group', { name: 'Note: Keep me' })).toBeVisible();

  await ann.getByRole('button', { name: 'Canvas menu' }).click();
  await ann.getByRole('menuitem', { name: 'Offer as a template…' }).click();
  const offer = ann.getByRole('dialog', { name: 'Offer as a template' });
  await offer.getByLabel(/What it/).fill('E2E starter kit');
  await expect(offer.getByRole('radio', { name: /In Personal/ })).toBeChecked();
  await offer.getByRole('button', { name: 'Offer as template' }).click();
  await expect(offer).toHaveCount(0);
  const row = ann.getByRole('region', { name: 'Projects' }).locator('.row').filter({ has: ann.getByRole('link', { name: /^Copy of E2E Original/ }) });
  await expect(row.getByLabel('Template')).toBeVisible();

  await ann.getByRole('button', { name: 'New canvas in Personal' }).click();
  const made = ann.getByRole('dialog', { name: 'New canvas' });
  await made.locator('.tpl-row', { hasText: 'Copy of E2E Original' }).click();
  await expect(made.getByRole('radio', { name: /^Copy of E2E Original/ })).toBeChecked();
  await expect(made.getByText('E2E starter kit')).toBeVisible();
  await expect(made.getByRole('img', { name: /^Copy of E2E Original layout/ })).toBeVisible();
  await made.getByLabel('Title').fill('E2E From the template');
  await made.getByRole('button', { name: 'Create canvas' }).click();
  await expect(ann.getByRole('banner').getByRole('textbox')).toHaveValue('E2E From the template');
  await expect(ann.getByRole('group', { name: 'Note: Keep me' })).toBeVisible();

  await ann.getByRole('region', { name: 'Projects' }).getByRole('link', { name: /^Copy of E2E Original/ }).click();
  await expect(ann.getByRole('banner').getByRole('textbox')).toHaveValue('Copy of E2E Original');
  await ann.getByRole('button', { name: 'Canvas menu' }).click();
  await ann.getByRole('menuitem', { name: 'Template…' }).click();
  await ann.getByRole('dialog', { name: 'Template' }).getByRole('button', { name: 'Stop offering it' }).click();
  await expect(row.getByLabel('Template')).toHaveCount(0);

  await ann.getByRole('button', { name: 'New canvas in Personal' }).click();
  await expect(made.getByRole('radio', { name: /^Feature spec/ })).toBeVisible();
  await expect(made.getByRole('radio', { name: /^Copy of E2E Original/ })).toHaveCount(0);
});

test('the optional welcome canvas teaches visual Markdown with a local cover', async ({ browser }) => {
  const page = await pageAs(browser, 'ann');
  await page.goto('/');
  await page.getByRole('button', { name: 'New canvas in Personal' }).click();
  const dialog = page.getByRole('dialog', { name: 'New canvas' });
  await dialog.locator('[data-template="welcome"]').click();
  await dialog.getByLabel('Title').fill('Welcome to Lanka');
  await dialog.getByLabel('Title').press('Enter');
  const cover = page.locator('.lk-note-cover');
  await expect(cover).toBeVisible();
  await expect(cover).toHaveAttribute('src', /riverfront\.svg$/);
  await expect.poll(() => cover.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  await expect(page.getByRole('progressbar', { name: 'Checklist' })).toHaveAttribute('aria-valuenow', '33');
  await expect(page.locator('.cm-lk-swatch')).toHaveCount(4);
  await expect(page.locator('.mermaid svg').first()).toBeVisible();
  await expect(page.locator('.mermaid .icon-shape')).toHaveCount(5);
  const badge = page.locator('.mermaid .lk-track-state');
  await expect(badge).toBeVisible();
  await expect.poll(() => badge.evaluate((el) => {
    const bounds = el.getBoundingClientRect();
    const clip = el.closest('.cm-scroller')?.getBoundingClientRect();
    if (!el.isConnected || !clip || !bounds.width || !bounds.height) return false;
    return bounds.top >= clip.top && bounds.bottom <= clip.bottom && bounds.left >= clip.left && bounds.right <= clip.right;
  })).toBe(true);
});
