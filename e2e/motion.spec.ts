// Motion (motion.ts): the panel comes in and plays out, menus and dialogs open with a short fade, nothing moves
// while a canvas opens, and reduced motion keeps the fades but nothing slides or grows.

import { expect, test, type Page } from './test.ts';
import { addNote, newCanvas, stateOf } from './people.ts';

test.use({ storageState: stateOf('ann') });

/** What the logger uses in the page (the browser tests have no DOM types). */
type Web = {
  motion: string[];
  addEventListener(type: string, fn: (e: { animationName: string }) => void, capture: boolean): void;
  Element: { prototype: { animate(this: unknown, ...args: unknown[]): unknown } };
};

/** The properties the panel's and each menu's CSS animations change, recorded as they start: a 160 ms fade can be over
 *  before a slow runner looks (the browser tests have no DOM types). */
async function watchFades(page: Page) {
  await page.addInitScript(() => {
    type El = { getAttribute(n: string): string | null; getAnimations(): { animationName?: string; effect: { getKeyframes(): Record<string, unknown>[] } }[] };
    const web = globalThis as unknown as { fades: { of: string; keys: string[] }[]; addEventListener(type: string, fn: (e: { target: El; animationName: string }) => void, capture: boolean): void };
    web.fades = [];
    web.addEventListener(
      'animationstart',
      (e) => {
        const of = (e.target.getAttribute('data-panel') ? 'panel' : null) ?? e.target.getAttribute('role');
        if (!of) return;
        const run = e.target.getAnimations().find((a) => a.animationName === e.animationName);
        const keys = [...new Set((run?.effect.getKeyframes() ?? []).flatMap((k) => Object.keys(k)))].filter((k) => !['offset', 'easing', 'composite', 'computedOffset'].includes(k));
        web.fades.push({ of, keys: keys.sort() });
      },
      true,
    );
  });
  return (of: string) => page.evaluate((name) => (globalThis as unknown as { fades: { of: string; keys: string[] }[] }).fades.filter((f) => f.of === name).map((f) => f.keys), of);
}

/** Names of the CSS animations and Web Animations that started since the page loaded (spinners and loading dots aside). */
async function watchMotion(page: Page) {
  await page.addInitScript(() => {
    const web = globalThis as unknown as Web;
    web.motion = [];
    web.addEventListener('animationstart', (e) => void (!/spin|throb|bd-/.test(e.animationName) && web.motion.push(e.animationName)), true);
    const animate = web.Element.prototype.animate;
    web.Element.prototype.animate = function (...args: unknown[]) {
      web.motion.push('waapi');
      return animate.apply(this, args);
    };
  });
  return () => page.evaluate(() => (globalThis as unknown as Web).motion.splice(0));
}

test('the panel comes in and plays out; menus and dialogs fade in; a canvas opens still', async ({ page }) => {
  const motion = await watchMotion(page);
  await page.goto('/');
  await newCanvas(page, 'E2E Motion');
  await addNote(page, 'Still note');
  const url = page.url();

  await page.goto(url);
  await expect(page.getByRole('group', { name: 'Note: Still note' })).toBeVisible();
  await page.waitForTimeout(600);
  expect(await motion()).toEqual([]);
  // The dots were for the loading: none left once the canvas is there
  await expect(page.locator('.lk-throbber')).toHaveCount(0);

  const panel = page.locator('[data-panel]');
  await page.getByRole('button', { name: 'Panel', exact: true }).click();
  await expect.poll(motion).toContain('lk-in');
  // The class goes once it has played
  await expect(panel).not.toHaveClass(/is-entering/);
  await page.getByRole('button', { name: 'Close the panel' }).click();
  await expect(panel).toHaveClass(/is-leaving/);
  await expect(panel).toHaveCount(0);

  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  await page.getByRole('menuitem', { name: 'About Lanka…' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  const seen: string[] = [];
  await expect
    .poll(async () => {
      seen.push(...(await motion()));
      return seen;
    })
    .toEqual(expect.arrayContaining(['lk-in', 'lk-out', 'lk-fade']));
});

test.describe('with reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });

  test('the panel and menus fade in place', async ({ page }) => {
    const fades = await watchFades(page);
    await page.goto('/');
    await newCanvas(page, 'E2E Reduced panel');
    const panel = page.locator('[data-panel]');
    const opener = page.getByRole('button', { name: 'Panel', exact: true });
    await expect(opener).toBeVisible();
    if (await panel.isVisible()) await page.getByRole('button', { name: 'Close the panel' }).click();
    await expect(panel).toHaveCount(0);
    const before = (await fades('panel')).length;
    await opener.click();
    await expect.poll(async () => (await fades('panel')).slice(before)).toEqual([['opacity']]);
    await expect(panel).not.toHaveClass(/is-entering/);
    await page.getByRole('button', { name: 'Close the panel' }).click();
    await expect(panel).toHaveClass(/is-leaving/);
    await expect(panel).toHaveCount(0);

    await page.getByRole('button', { name: 'Profile', exact: true }).click();
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    await expect.poll(() => fades('menu')).toEqual([['opacity']]);
  });

  // Mermaid measures shapes right after moving them: a transition on SVG content once spread a flowchart 5× too wide
  test('a flowchart keeps its size', async ({ page }) => {
    await page.goto('/');
    await newCanvas(page, 'E2E Still flowchart');
    const canvasId = /\/c\/([^/?#]+)/.exec(page.url())![1]!;
    await page.evaluate(async (id) => {
      const text = '# Flow\n```mermaid\nflowchart LR\n  a[Cart] --> b[Address and delivery] --> c{Payment ok?}\n```';
      await fetch(`/api/v1/canvases/${id}/notes`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, x: 0, y: 0, w: 600 }) });
    }, canvasId);
    const svg = page.locator('.mermaid svg[id]');
    await expect(svg).toBeVisible();
    const width = Number((await svg.getAttribute('viewBox'))!.split(' ')[2]);
    expect(width).toBeGreaterThan(300);
    expect(width).toBeLessThan(900);
  });
});
