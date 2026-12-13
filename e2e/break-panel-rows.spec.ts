// Bugs found breaking the rows of the Projects tree: long titles, deep chains, touch, contrast. See REPORT.md (R1…). Each test fails today.

import type { Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { stateOf } from './people.ts';
import { apiCanvas, audit, box, settle, showMisses, tokenOf } from './web-kit.ts';
import { fillItems, flowCanvas, hold, insideOf, rowOf, treeOf } from './break-panel-kit.ts';

test.use({ storageState: stateOf('ann'), viewport: { width: 1400, height: 1000 } });

const LOOKS: { label: string; look: Record<string, string> }[] = [
  { label: 'Cool', look: {} },
  { label: 'Neutral', look: { surfaces: 'neutral' } },
  { label: 'Warm', look: { surfaces: 'warm' } },
  { label: 'Ocean', look: { surfaces: 'ocean' } },
  { label: 'Forest', look: { surfaces: 'forest' } },
  { label: 'Clay', look: { surfaces: 'clay' } },
  { label: 'Rose', look: { surfaces: 'rose' } },
  { label: 'Plum', look: { surfaces: 'plum' } },
  { label: 'own #ffff00', look: { tint: '#ffff00' } },
  { label: 'own #00ffff', look: { tint: '#00ffff' } },
  { label: 'own #ff0000', look: { tint: '#ff0000' } },
  { label: 'own #000000', look: { tint: '#000000' } },
];

async function showLook(page: Page, theme: 'light' | 'dark', look: Record<string, string>, url: string) {
  await page.emulateMedia({ colorScheme: theme });
  await page.evaluate(
    ({ theme, look }) => {
      localStorage.setItem('lanka.theme', theme);
      if (Object.keys(look).length) localStorage.setItem('lanka.look', JSON.stringify(look));
      else localStorage.removeItem('lanka.look');
    },
    { theme, look },
  );
  await page.goto(url);
}

/** The rim's filled part against its row and against its track, composited as the audit does. */
const rimContrast = (page: Page) =>
  rowOf(page, 'R6 inner').evaluate((row) => {
    const c = document.createElement('canvas');
    c.width = c.height = 1;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    const rgba = (col: string) => {
      g.clearRect(0, 0, 1, 1);
      g.fillStyle = 'rgba(0,0,0,0)';
      g.fillStyle = col;
      g.fillRect(0, 0, 1, 1);
      const d = g.getImageData(0, 0, 1, 1).data;
      return [d[0]!, d[1]!, d[2]!, d[3]! / 255];
    };
    const over = (t: number[], u: number[]) => [0, 1, 2].map((i) => t[i]! * t[3]! + u[i]! * (1 - t[3]!));
    const lum = (rgb: number[]) => {
      const f = (v: number) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      return 0.2126 * f(rgb[0]!) + 0.7152 * f(rgb[1]!) + 0.0722 * f(rgb[2]!);
    };
    const ratio = (a: number[], b: number[]) => {
      const [h, l] = [lum(a), lum(b)].sort((x, y) => y - x);
      return Math.round(((h! + 0.05) / (l! + 0.05)) * 100) / 100;
    };
    const chain: Element[] = [];
    for (let e: Element | null = row; e; e = e.parentElement) chain.unshift(e);
    let bg = [255, 255, 255];
    for (const e of chain) {
      const b = rgba(getComputedStyle(e).backgroundColor);
      if (b[3]! > 0) bg = over(b, bg);
    }
    const part = (s: string) => over(rgba(getComputedStyle(row.querySelector(s)!).stroke), bg);
    const [done, track] = [part('.rim-meter-value'), part('.rim-meter-track')];
    return { done: ratio(done, bg), apart: ratio(done, track), track: ratio(track, bg) };
  });

test('R1 the caret stays where you aim: a click on it folds, and stays on the page', async ({ page, request }) => {
  await page.goto('/');
  const auth = await tokenOf(page, 'R1');
  const title = 'R1 A very long canvas title about the payments and refunds and providers of the whole shop';
  const outer = await flowCanvas(request, auth, title);
  const inner = await apiCanvas(request, auth, 'R1 inner', 'project');
  await hold(request, auth, outer, inner);
  await expect(insideOf(page, title)).toBeVisible({ timeout: 15_000 });
  await page.mouse.move(900, 500);
  await page.waitForTimeout(150);
  const caret = await box(rowOf(page, 'R1 A very').locator('.row-caret'));
  const url = page.url();
  // Moving there hovers the row, which shows its actions and takes the room from the title
  await page.mouse.move(caret.x + caret.width / 2, caret.y + caret.height / 2, { steps: 4 });
  await page.waitForTimeout(150);
  const moved = await box(rowOf(page, 'R1 A very').locator('.row-caret'));
  expect.soft(caret.x - moved.x, 'pixels the caret ran from the pointer').toBe(0);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(300);
  expect(page.url(), 'the click opened the canvas instead of folding').toBe(url);
  await expect(insideOf(page, title)).toHaveCount(0, { timeout: 500 });
});

test('R2 with dates shown, the caret covers none of them', async ({ page, request }) => {
  await page.goto('/');
  const auth = await tokenOf(page, 'R2');
  const outer = await flowCanvas(request, auth, 'Hi');
  const inner = await apiCanvas(request, auth, 'R2 inner', 'project');
  await hold(request, auth, outer, inner);
  await expect(insideOf(page, 'Hi')).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'View options' }).click();
  await page.getByRole('checkbox', { name: 'Edited date' }).check();
  await page.keyboard.press('Escape');
  const overlap = await rowOf(page, 'Hi').evaluate((row) => {
    const c = row.querySelector('.row-caret')!.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(row.querySelector('.row-details')!);
    const d = range.getBoundingClientRect();
    return { x: Math.min(c.right, d.right) - Math.max(c.left, d.left), y: Math.min(c.bottom, d.bottom) - Math.max(c.top, d.top) };
  });
  expect(overlap.x > 0 && overlap.y > 0, `caret over the date by ${overlap.x} × ${overlap.y} px`).toBe(false);
});

test('R3 and R4 a chain of nine canvases: every name can be read, and hovering keeps the row in the panel', async ({ page, request }) => {
  await page.goto('/');
  const auth = await tokenOf(page, 'R3');
  const chain = [];
  for (let i = 0; i < 9; i++) chain.push(await flowCanvas(request, auth, `R3 level ${i}`));
  for (let i = 0; i < 8; i++) await hold(request, auth, chain[i]!, chain[i + 1]!.id);
  await expect(insideOf(page, 'R3 level 7')).toBeVisible({ timeout: 20_000 });
  await page.mouse.move(900, 500);
  const widths = await page.evaluate(() =>
    [...document.querySelectorAll('nav[aria-label="Canvases"] .row-title')].filter((t) => t.textContent!.startsWith('R3 level')).map((t) => [t.textContent, Math.round(t.getBoundingClientRect().width - 22)] as const),
  );
  // Past 22 px of fade, at least about a word
  expect.soft(widths.filter(([, w]) => w < 40), 'names with under 40 px to show').toEqual([]);
  await rowOf(page, 'R3 level 7').hover();
  await page.waitForTimeout(100);
  const nav = await treeOf(page).evaluate((e) => ({ client: e.clientWidth, scroll: e.scrollWidth }));
  expect(nav.scroll, 'the panel scrolls sideways: the row’s buttons ran out of it').toBeLessThanOrEqual(nav.client);
});

test('R5 text on selected and hovered rows keeps 4.5:1 on every look', async ({ page, request }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  const auth = await tokenOf(page, 'R5');
  const outer = await flowCanvas(request, auth, 'R5 holder');
  const inner = await apiCanvas(request, auth, 'R5 inner', 'private');
  const other = await apiCanvas(request, auth, 'R5 other', 'project');
  await fillItems(request, auth, inner, 1, 2);
  await hold(request, auth, outer, inner);
  await hold(request, auth, outer, other, 'b');
  await expect(insideOf(page, 'R5 holder')).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'View options' }).click();
  await page.getByRole('checkbox', { name: 'Edited date' }).check();
  await page.keyboard.press('Escape');
  const misses: string[] = [];
  for (const theme of ['light', 'dark'] as const) {
    for (const { label, look } of LOOKS) {
      await showLook(page, theme, look, `/c/${inner}`);
      await expect(insideOf(page, 'R5 holder').locator('.row-active')).toBeVisible();
      await page.mouse.move(900, 500);
      await settle(page);
      misses.push(...showMisses(`${theme} ${label} selected`, await audit(page, 'nav[aria-label="Canvases"] .row-active')));
      await rowOf(page, 'R5 other').hover();
      await page.waitForTimeout(150);
      misses.push(...showMisses(`${theme} ${label} hovered`, await audit(page, 'nav[aria-label="Canvases"] .row:hover')));
    }
  }
  expect(misses).toEqual([]);
});

test('R6 a rim’s filled part keeps 3:1 against its row and its track, selected or not, on every look', async ({ page, request }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  const auth = await tokenOf(page, 'R6');
  const outer = await flowCanvas(request, auth, 'R6 holder');
  const inner = await apiCanvas(request, auth, 'R6 inner', 'private');
  await fillItems(request, auth, inner, 1, 2);
  await hold(request, auth, outer, inner);
  await expect(rowOf(page, 'R6 inner').locator('.rim-meter')).toBeVisible({ timeout: 15_000 });
  const low: string[] = [];
  for (const theme of ['light', 'dark'] as const) {
    for (const { label, look } of LOOKS) {
      for (const [where, url] of [['plain', '/'], ['selected', `/c/${inner}`]] as const) {
        await showLook(page, theme, look, url);
        await expect(rowOf(page, 'R6 inner').locator('.rim-meter-value')).toBeVisible();
        await page.mouse.move(900, 500);
        await settle(page);
        const r = await rimContrast(page);
        if (r.done < 3) low.push(`${theme} ${label} ${where}: filled on row ${r.done}:1`);
        if (r.apart < 3) low.push(`${theme} ${label} ${where}: filled on track ${r.apart}:1`);
      }
    }
  }
  expect(low).toEqual([]);
});
