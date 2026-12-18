// Bugs found by trying to break theme and page fades (REPORT.md). Each test fails until its finding is fixed.

import { createRequire } from 'node:module';
import { expect, test, type APIRequestContext, type Page } from './test.ts';
import { stateOf } from './people.ts';
import { apiCanvas, apiNote, tokenOf } from './web-kit.ts';

test.use({ storageState: stateOf('ann'), viewport: { width: 1400, height: 900 } });

type Raw = { data: Buffer; info: { channels: number } };
const sharp = createRequire(new URL('../package.json', import.meta.url))('sharp') as (b: Buffer) => { raw(): { toBuffer(o: { resolveWithObject: true }): Promise<Raw> } };

async function flow(page: Page, request: APIRequestContext, title: string) {
  await page.goto('/');
  const auth = await tokenOf(page, `E2E ${title}`);
  const id = await apiCanvas(request, auth, title, 'project');
  const note = await apiNote(request, auth, id, 'Flow\n\n```mermaid\nflowchart LR\n  a[Pay] --> b[Ship]\n```\n', { x: 40, y: 160, w: 420 });
  return { id, auth, note };
}
const personalize = async (page: Page) => {
  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Personalize…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Personalize' });
  await expect(dialog).toBeVisible();
  return dialog;
};
const mean = async (shot: Buffer) => {
  const { data, info } = await sharp(shot).raw().toBuffer({ resolveWithObject: true });
  const sum = [0, 0, 0];
  for (let i = 0; i < data.length; i += info.channels) for (let c = 0; c < 3; c++) sum[c]! += data[i + c]!;
  return sum.map((v) => v / (data.length / info.channels));
};

test('#4 the Personalize dialog stays on screen while a new theme fades in', async ({ page, request }) => {
  const { id } = await flow(page, request, 'Break fade dialog');
  await page.goto(`/c/${id}`);
  await expect(page.locator('.mermaid svg')).toBeVisible();
  const dialog = await personalize(page);
  const done = dialog.getByRole('button', { name: 'Done' });
  await page.waitForTimeout(400);
  const clip = (await done.boundingBox())!;
  const [r0, , b0] = await mean(await page.screenshot({ clip }));
  expect(b0! - r0!, 'Done is the blue button before the fade').toBeGreaterThan(60);
  // The fade, held halfway
  await page.evaluate(() => (document.querySelector('dialog[open] [role="radiogroup"] button:nth-child(3)') as HTMLButtonElement).click());
  await page.waitForFunction(() => {
    const on = document.getAnimations().filter((a) => (a.effect as KeyframeEffect | null)?.pseudoElement?.startsWith('::view-transition'));
    for (const a of on) {
      a.pause();
      a.currentTime = 110;
    }
    return on.length > 0;
  });
  await page.waitForTimeout(100);
  const [r1, , b1] = await mean(await page.screenshot({ clip }));
  expect(b1! - r1!, 'Done still shows halfway through the fade').toBeGreaterThan(60);
});

test('#10 a theme chosen in one tab leaves no dark diagrams on another tab’s light page', async ({ page, request, context }) => {
  const { id, auth, note } = await flow(page, request, 'Break two tabs');
  await page.goto(`/c/${id}`);
  await expect(page.locator('.mermaid svg')).toBeVisible();
  const other = await context.newPage();
  await other.goto(`/c/${id}`);
  await expect(other.locator('.mermaid svg')).toBeVisible();
  const dialog = await personalize(other);
  await dialog.getByRole('radiogroup', { name: 'Theme' }).getByRole('radio', { name: 'Dark' }).click();
  await expect(other.locator('html')).toHaveAttribute('data-theme', 'dark');
  await other.close();
  // Back in the first tab, an agent's edit redraws the diagram
  const read = (await (await request.get(`/api/v1/canvases/${id}`, { headers: auth })).json()) as { notes: { id: string; version: string; text: string }[] };
  const n = read.notes.find((x) => x.id === note)!;
  await request.patch(`/api/v1/canvases/${id}/notes/${note}`, { headers: auth, data: { text: n.text.replace('Pay', 'Paid'), baseVersion: n.version } });
  await expect(page.locator('.mermaid')).toContainText('Paid');
  await page.waitForTimeout(500);
  const seen = await page.evaluate(() => {
    const shape = document.querySelector('.mermaid g.node rect, .mermaid g.node path')!;
    // rgb(…), or color(srgb …) from a colour mixed in CSS (Lanka's own flowcharts)
    const fill = getComputedStyle(shape).fill;
    const k = fill.startsWith('color(') ? 255 : 1;
    const [r, g, b] = fill.match(/[\d.]+/g)!.map((v) => Number(v) * k);
    return { page: document.documentElement.dataset.theme, shapes: r! + g! + b! < 300 ? 'dark' : 'light' };
  });
  expect(seen.shapes).toBe(seen.page);
});

test('#13 quick changes keep the new-look fade to the end', async ({ page, request }) => {
  const { id } = await flow(page, request, 'Break quick looks');
  await page.goto(`/c/${id}`);
  await expect(page.locator('.mermaid svg')).toBeVisible();
  await personalize(page);
  const frames = await page.evaluate(async () => {
    const radios = [...document.querySelectorAll('dialog[open] button[role="radio"]')] as HTMLButtonElement[];
    radios.find((b) => b.textContent === 'Dark')!.click();
    await new Promise((r) => setTimeout(r, 30));
    radios.find((b) => b.getAttribute('aria-label') === 'Teal')!.click();
    const out = { fading: 0, withoutClass: 0 };
    const start = performance.now();
    while (performance.now() - start < 800) {
      await new Promise((r) => requestAnimationFrame(r));
      if (!document.getAnimations().some((a) => (a.effect as KeyframeEffect | null)?.pseudoElement?.startsWith('::view-transition'))) continue;
      out.fading++;
      if (!document.documentElement.classList.contains('is-look-change')) out.withoutClass++;
    }
    return out;
  });
  expect(frames.fading).toBeGreaterThan(0);
  expect(frames.withoutClass, 'frames of the second fade without is-look-change').toBe(0);
});

test('#18 the system going dark runs no fade when the theme is set by hand', async ({ page, request }) => {
  const { id } = await flow(page, request, 'Break OS flip');
  await page.addInitScript(() => {
    const w = window as unknown as { fades: number };
    w.fades = 0;
    const start = Document.prototype.startViewTransition;
    Document.prototype.startViewTransition = function (this: Document, ...args: Parameters<typeof start>) {
      w.fades++;
      return start.apply(this, args);
    } as typeof start;
    localStorage.setItem('lanka.theme', 'light');
  });
  await page.goto(`/c/${id}`);
  await expect(page.locator('.mermaid svg')).toBeVisible();
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => (window as unknown as { fades: number }).fades)).toBe(0);
});

test('#19 a page still loading says so instead of showing an empty island', async ({ page, request }) => {
  const { id } = await flow(page, request, 'Break slow page');
  await page.goto(`/c/${id}`);
  await expect(page.locator('.mermaid svg')).toBeVisible();
  await page.route('**/assets/**', async (route) => {
    await new Promise((r) => setTimeout(r, 2500));
    await route.continue();
  });
  await page.evaluate(() => {
    history.pushState(null, '', '/settings');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await page.waitForTimeout(800);
  expect((await page.locator('.shell-page').innerText()).trim()).not.toBe('');
});
