// Getting started for a new person (an engine of its own): no welcome canvas, but the New canvas prompt (blank or a
// template, the first choice focused, Esc closes it); a template's notes on the canvas it makes; one-time tips show once.

import { expect, test } from './test.ts';
import { firstStart, freshEngine } from './people.ts';

test('a first run shows the New canvas prompt, not a welcome canvas; a template makes a canvas with its notes', async ({ browser }) => {
  test.setTimeout(60_000);
  const engine = await freshEngine();
  const context = await browser.newContext({ baseURL: engine.url });
  try {
    const page = await context.newPage();
    await firstStart(page, 'Cai Newcomer');

    // The prompt, on the landing page: no canvas was made
    const prompt = page.getByRole('dialog', { name: 'New canvas' });
    await expect(prompt).toBeVisible();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('heading', { name: /welcome to Lanka/i })).toHaveCount(0);
    expect(((await (await page.request.get('/api/canvases')).json()) as { canvases: unknown[] }).canvases).toEqual([]);
    const blank = prompt.getByRole('radio', { name: /^Blank/ });
    await expect(blank).toBeFocused();
    await expect(blank).toBeChecked();

    // Esc puts it away; the landing page offers it again
    await page.keyboard.press('Escape');
    await expect(prompt).toHaveCount(0);
    await page.getByRole('main').getByRole('button', { name: 'New canvas' }).click();
    await expect(blank).toBeFocused();

    // ↓ to a template (once they're listed), Enter: a canvas with that template's notes
    await expect(prompt.getByRole('radio', { name: /^Feature spec/ })).toHaveCount(1);
    await page.keyboard.press('ArrowDown');
    await expect(prompt.getByRole('radio', { name: /^Feature spec/ })).toBeChecked();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/c\//);
    await expect(page.getByRole('banner').getByRole('textbox')).toHaveValue('Feature spec');
    await expect(page.getByRole('group', { name: 'Note: Feature spec' })).toBeVisible();
    await expect(page.getByRole('group', { name: /^Note: Problem/ })).toBeVisible();

    // The tour is offered first (e2e/tour.spec.ts takes it); Later puts it away
    const offer = page.getByRole('status', { name: 'A tour of Lanka' });
    await expect(offer).toBeVisible();
    await offer.getByRole('button', { name: 'Later' }).click();
    await expect(offer).toHaveCount(0);

    // A tip, once
    const tip = page.getByRole('status', { name: 'Tip: A canvas' });
    await expect(tip).toBeVisible();
    const saved = page.waitForResponse((r) => r.url().endsWith('/api/me/onboarding') && !!r.request().postData()?.includes('"canvas"'));
    await tip.getByRole('button', { name: 'Got it' }).click();
    await expect(tip).toHaveCount(0);
    await saved;

    // One tip a visit: selecting a note shows the next one only after a reload
    const problem = page.getByRole('group', { name: /^Note: Problem/ });
    await problem.locator('.lk-node-title').click();
    const selected = page.getByRole('status', { name: 'Tip: A selected note' });
    await expect(selected).toHaveCount(0);
    await page.reload();
    await problem.locator('.lk-node-title').click();
    await expect(selected).toBeVisible();
    await selected.getByRole('button', { name: 'Got it' }).click();

    // Seen tips stay seen; with a canvas there, no prompt on the landing page
    await page.reload();
    await expect(problem).toBeVisible();
    await expect(page.getByRole('status', { name: 'Tip: A canvas' })).toHaveCount(0);
    await expect(page.getByRole('status', { name: 'A tour of Lanka' })).toHaveCount(0);
    await page.goto('/');
    await expect(page.getByRole('main').getByRole('button', { name: 'New canvas' })).toBeVisible();
    await expect(prompt).toHaveCount(0);
  } finally {
    await context.close();
    await engine.stop();
  }
});
