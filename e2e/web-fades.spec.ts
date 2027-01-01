// Page fades (pageChange in motion.ts, from navigate in router.ts). A new page fades through a view
// transition while the frame stays. Quick repeated changes, a click while it fades, Back and Forward, a dialog, reduced
// motion, and a browser without view transitions.

import { randomBytes } from 'node:crypto';
import { expect, test, type Page } from './test.ts';
import { stateOf } from './people.ts';
import { apiCanvas, apiNote, box, tokenOf } from './web-kit.ts';

test.use({ storageState: stateOf('ann'), viewport: { width: 1400, height: 900 } });

/** Counts view transitions and how each ended; errors on the page too. */
const watchTransitions = (page: Page) =>
  page.addInitScript(() => {
    const w = window as unknown as { vt: { started: number; ready: number; finished: number; skipped: string[] } };
    w.vt = { started: 0, ready: 0, finished: 0, skipped: [] };
    const start = Document.prototype.startViewTransition;
    if (!start) return;
    Document.prototype.startViewTransition = function (this: Document, ...args: Parameters<typeof start>) {
      const t = start.apply(this, args);
      w.vt.started++;
      t.ready.then(
        () => w.vt.ready++,
        (e: Error) => w.vt.skipped.push(`${e.name}: ${e.message}`),
      );
      t.finished.finally(() => w.vt.finished++);
      return t;
    } as typeof start;
  });
const vt = (page: Page) => page.evaluate(() => (window as unknown as { vt: { started: number; ready: number; finished: number; skipped: string[] } }).vt);
/** Every fade started so far has ended (pages watched by `watchTransitions`). */
const fadesDone = (page: Page) => expect.poll(async () => ((v) => v.finished === v.started)(await vt(page)), { message: 'the fades end' }).toBe(true);

/** This worker's canvases: a worker started again after a failure makes its own, and rows find only theirs. */
const TAG = randomBytes(3).toString('hex');
let ids: string[] = [];
async function canvases(page: Page, request: Parameters<typeof apiCanvas>[0]) {
  if (ids.length) return ids;
  await page.goto('/');
  const auth = await tokenOf(page, 'E2E fades');
  for (const t of [`E2E Fade one ${TAG}`, `E2E Fade two ${TAG}`, `E2E Fade three ${TAG}`, `E2E Fade four ${TAG}`]) ids.push(await apiCanvas(request, auth, t, 'project'));
  return ids;
}

const rowOf = (page: Page, title: string) => page.getByRole('region', { name: 'Projects' }).getByRole('link', { name: new RegExp(`^${title}`) }).first();
const titleShown = (page: Page) => page.getByRole('banner').getByRole('textbox');

/** A row's box once the list has stopped moving (rows reorder as the index catches up). */
async function steady(row: Parameters<typeof box>[0]) {
  let last = await box(row);
  await expect.poll(async () => {
    await new Promise((r) => setTimeout(r, 200));
    const now = await box(row);
    const same = now.x === last.x && now.y === last.y;
    last = now;
    return same;
  }).toBe(true);
  return last;
}

async function projectsOpen(page: Page) {
  const region = page.getByRole('region', { name: 'Projects' });
  const toggle = page.getByRole('button', { name: /^Projects/ }).first();
  // During startup neither control exists yet. Wait for the sidebar before choosing a path.
  await expect(region.or(toggle).first()).toBeVisible();
  if (!(await region.isVisible())) await toggle.click();
  await expect(rowOf(page, `E2E Fade one ${TAG}`)).toBeVisible();
}

test('a page change fades, and a click on another canvas while it fades is not lost', async ({ page, request }) => {
  const [one, two, three, four] = await canvases(page, request);
  await watchTransitions(page);
  await page.goto(`/c/${one}`);
  await expect(titleShown(page)).toHaveValue(`E2E Fade one ${TAG}`);
  await projectsOpen(page);
  // The control: two clicks, each once the fade before it has ended, both land (the rows hold their order while the pointer is over the tree)
  await fadesDone(page);
  const b4 = await steady(rowOf(page, `E2E Fade four ${TAG}`));
  await page.mouse.click(b4.x + 20, b4.y + b4.height / 2);
  await expect(page).toHaveURL(new RegExp(`/c/${four}`));
  await fadesDone(page);
  const b1 = await steady(rowOf(page, `E2E Fade one ${TAG}`));
  await page.mouse.click(b1.x + 20, b1.y + b1.height / 2);
  await expect(page).toHaveURL(new RegExp(`/c/${one}`));
  await fadesDone(page);
  const b2 = await steady(rowOf(page, `E2E Fade two ${TAG}`));
  const b3 = await steady(rowOf(page, `E2E Fade three ${TAG}`));
  // Click again once the first fade has a snapshot, even on a slow renderer.
  const before = await vt(page);
  await page.mouse.click(b2.x + 20, b2.y + b2.height / 2);
  await expect(page).toHaveURL(new RegExp(`/c/${two}`));
  await expect.poll(async () => (await vt(page)).ready).toBe(before.ready + 1);
  // What the second click will hit, as the browser sees it now
  const under = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.tagName.toLowerCase(), { x: b3.x + 20, y: b3.y + b3.height / 2 });
  test.info().annotations.push({ type: 'under the pointer mid-fade', description: String(under) });
  await page.mouse.click(b3.x + 20, b3.y + b3.height / 2);
  await expect.poll(async () => (await vt(page)).started).toBe(before.started + 2);
  await expect(page, `the second click took effect (under the pointer mid-fade: <${under}>)`).toHaveURL(new RegExp(`/c/${three}`), { timeout: 3000 });
  await expect(titleShown(page)).toHaveValue(`E2E Fade three ${TAG}`);
  expect((await vt(page)).skipped).toEqual([]);
});

test('a sidebar press that spans the end of a page fade opens the selected canvas', async ({ page, request }) => {
  const [one, two, three] = await canvases(page, request);
  await watchTransitions(page);
  await page.goto(`/c/${one}`);
  await projectsOpen(page);
  await fadesDone(page);
  // Hold the animation so the press always starts during it, regardless of renderer speed.
  const paused = await page.addStyleTag({ content: '::view-transition-new(lk-page) { animation-play-state: paused; }' });
  const before = (await vt(page)).ready;
  await rowOf(page, `E2E Fade two ${TAG}`).click();
  await expect(page).toHaveURL(new RegExp(`/c/${two}`));
  await expect.poll(async () => (await vt(page)).ready).toBe(before + 1);
  const target = await steady(rowOf(page, `E2E Fade three ${TAG}`));
  await page.mouse.move(target.x + 20, target.y + target.height / 2);
  await page.mouse.down();
  const during = await vt(page);
  expect(during.finished).toBeLessThan(during.started);
  await paused.evaluate((style) => (style as HTMLStyleElement).remove());
  await fadesDone(page);
  await page.mouse.up();
  await expect(page).toHaveURL(new RegExp(`/c/${three}`));
  await expect(titleShown(page)).toHaveValue(`E2E Fade three ${TAG}`);
});

test('quick changes, one after another: each lands, Back and Forward walk through them and always show the page they name', async ({ page, request }) => {
  const list = await canvases(page, request);
  const titles = [`E2E Fade one ${TAG}`, `E2E Fade two ${TAG}`, `E2E Fade three ${TAG}`, `E2E Fade four ${TAG}`];
  await watchTransitions(page);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/');
  await projectsOpen(page);
  // Keyboard: Enter on each row as fast as the keys go (keys aren't held back by a transition)
  for (const t of titles) {
    await rowOf(page, t).focus();
    await page.keyboard.press('Enter');
  }
  await expect(page).toHaveURL(new RegExp(`/c/${list[3]}`));
  await expect(titleShown(page)).toHaveValue(`E2E Fade four ${TAG}`);
  const v = await vt(page);
  expect(v.started, 'one fade per change').toBe(4);
  // Back and Forward, quickly: the page shown is the one in the address
  for (const [step, want] of [['back', 2], ['back', 1], ['back', 0], ['forward', 1], ['forward', 2], ['back', 1]] as const) {
    if (step === 'back') await page.goBack();
    else await page.goForward();
    await expect(page).toHaveURL(new RegExp(`/c/${list[want]}`));
    await expect(titleShown(page)).toHaveValue(titles[want]!);
  }
  expect(errors.filter((e) => /transition|InvalidState/i.test(e))).toEqual([]);
});

test('Back and Forward change pages the way a click does: with the fade', async ({ page, request }) => {
  const [one, two] = await canvases(page, request);
  await watchTransitions(page);
  await page.goto(`/c/${one}`);
  await projectsOpen(page);
  await fadesDone(page);
  await rowOf(page, `E2E Fade two ${TAG}`).click();
  await expect(page).toHaveURL(new RegExp(`/c/${two}`));
  await fadesDone(page);
  const afterClick = (await vt(page)).started;
  expect(afterClick).toBe(1);
  await page.goBack();
  await expect(titleShown(page)).toHaveValue(`E2E Fade one ${TAG}`);
  expect((await vt(page)).started, 'a fade on Back too').toBe(afterClick + 1);
});

test('under reduced motion the change only fades: nothing moves or grows', async ({ page, request }) => {
  const [one] = await canvases(page, request);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`/c/${one}`);
  await projectsOpen(page);
  const row = rowOf(page, `E2E Fade two ${TAG}`);
  // Start the change and look at what runs in the next frames
  const seen = await row.evaluate(async (a) => {
    (a as HTMLAnchorElement).click();
    const out = new Set<string>();
    for (let i = 0; i < 12; i++) {
      await new Promise((r) => requestAnimationFrame(r));
      for (const an of document.getAnimations()) {
        const eff = an.effect as KeyframeEffect | null;
        if (!eff?.pseudoElement?.startsWith('::view-transition')) continue;
        const frames = eff.getKeyframes();
        const props = new Set(frames.flatMap((k) => Object.keys(k)).filter((p) => !['offset', 'easing', 'composite', 'computedOffset'].includes(p)));
        for (const p of props) if (new Set(frames.map((k) => String(k[p]))).size > 1) out.add(`${eff.pseudoElement} ${p}`);
      }
    }
    return [...out];
  });
  expect(seen.length, 'a fade still runs (fades stay under reduced motion)').toBeGreaterThan(0);
  expect(seen.filter((s) => !s.endsWith(' opacity')), 'only opacity changes').toEqual([]);
});

test('without view transitions (older browsers): pages change at once, nothing breaks', async ({ page, request }) => {
  const [one, two] = await canvases(page, request);
  await page.addInitScript(() => delete (Document.prototype as { startViewTransition?: unknown }).startViewTransition);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`/c/${one}`);
  expect(await page.evaluate(() => 'startViewTransition' in document)).toBe(false);
  await projectsOpen(page);
  await rowOf(page, `E2E Fade two ${TAG}`).click();
  await expect(page).toHaveURL(new RegExp(`/c/${two}`));
  await expect(titleShown(page)).toHaveValue(`E2E Fade two ${TAG}`);
  await page.goBack();
  await expect(titleShown(page)).toHaveValue(`E2E Fade one ${TAG}`);
  expect(errors).toEqual([]);
});

test('a dialog that leads to a new page: the dialog goes, the new page shows, nothing is left over the page', async ({ page, request }) => {
  await canvases(page, request);
  await watchTransitions(page);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await projectsOpen(page);
  await page.getByRole('button', { name: 'New canvas in Personal' }).click();
  const dialog = page.getByRole('dialog', { name: 'New canvas' });
  await dialog.getByLabel('Title').fill(`E2E Fade from a dialog ${TAG}`);
  await dialog.getByRole('button', { name: 'Create canvas' }).click();
  await expect(titleShown(page)).toHaveValue(`E2E Fade from a dialog ${TAG}`);
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.querySelectorAll('dialog[open]').length)).toBe(0);
  // The page takes clicks again once the fade is over
  await fadesDone(page);
  const hit = await page.evaluate(() => {
    const el = document.querySelector('.react-flow__pane')!.getBoundingClientRect();
    return document.elementFromPoint(el.left + el.width / 2, el.top + el.height / 2)?.className ?? '';
  });
  expect(String(hit)).toMatch(/react-flow/);
  expect((await vt(page)).skipped).toEqual([]);
  expect(errors).toEqual([]);
});

test('a fade cut short throws nothing, and a click passed on during a fade can land on a diagram', async ({ page, request }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const [one, two] = await canvases(page, request);
  await watchTransitions(page);
  await page.goto('/');
  const auth = await tokenOf(page, 'E2E fades diagram');
  const flow = await apiCanvas(request, auth, `E2E Fade flow ${TAG}`, 'project');
  await apiNote(request, auth, flow, 'Flow\n\n```mermaid\nflowchart LR\n  a[Pay] --> b[Ship]\n```\n', { x: 40, y: 160, w: 420 });
  await page.goto(`/c/${flow}`);
  const shape = page.locator('.mermaid g.node', { hasText: 'Pay' }).first();
  await expect(shape).toBeVisible();
  await projectsOpen(page);
  const at = await box(shape);
  await page.goto(`/c/${one}`);
  await expect(titleShown(page)).toHaveValue(`E2E Fade one ${TAG}`);
  await projectsOpen(page);
  const row = await steady(rowOf(page, `E2E Fade flow ${TAG}`));
  // Back, and straight on a click where the shape will be
  await page.mouse.click(row.x + 20, row.y + row.height / 2);
  await page.waitForTimeout(60);
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  await expect(page).toHaveURL(new RegExp(`/c/${flow}`));
  await fadesDone(page);
  // Changes faster than a fade, in a row
  await page.evaluate((list) => {
    for (const id of list) {
      history.pushState(null, '', `/c/${id}`);
      window.dispatchEvent(new PopStateEvent('popstate'));
    }
  }, [one, two, flow, one]);
  await expect(page).toHaveURL(new RegExp(`/c/${one}`));
  await fadesDone(page);
  expect(errors).toEqual([]);
});

test('a new theme changes everything at once: one fade, nothing easing in late, diagrams already redrawn', async ({ page, request }) => {
  await watchTransitions(page);
  await page.addInitScript(() => {
    const w = window as unknown as { atReady: { easing: number; dark: boolean; leaving: number }[] };
    w.atReady = [];
    const start = Document.prototype.startViewTransition;
    Document.prototype.startViewTransition = function (this: Document, ...args: Parameters<typeof start>) {
      const t = start.apply(this, args);
      void t.ready.then(() => {
        const svg = document.querySelector('.mermaid svg');
        w.atReady.push({
          easing: document.getAnimations().filter((a) => a instanceof CSSTransition && a.playState === 'running').length,
          dark: !!svg && svg.outerHTML.includes(document.documentElement.dataset.theme === 'dark' ? 'data-lk-dark' : 'data-lk-light'),
          leaving: document.querySelectorAll('.mermaid-leaving').length,
        });
      });
      return t;
    } as typeof start;
  });
  await page.goto('/');
  const auth = await tokenOf(page, 'E2E theme');
  const flow = await apiCanvas(request, auth, 'E2E Theme flow', 'project');
  await apiNote(request, auth, flow, 'Flow\n\n```mermaid\nflowchart LR\n  a[Pay] --> b[Ship]\n```\n', { x: 40, y: 160, w: 420 });
  await page.goto(`/c/${flow}`);
  await expect(page.locator('.mermaid svg')).toBeVisible();
  const fillOf = () => page.locator('.mermaid g.node rect, .mermaid g.node path').first().evaluate((el) => getComputedStyle(el).fill);
  const light = await fillOf();
  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Personalize…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Personalize' });
  const before = (await vt(page)).started;
  await dialog.getByRole('button', { name: 'Dark', exact: true }).or(dialog.getByRole('radio', { name: 'Dark', exact: true })).first().click();
  await expect.poll(() => vt(page).then((v) => v.started)).toBe(before + 1);
  await expect.poll(() => page.evaluate(() => (window as unknown as { atReady: unknown[] }).atReady.length)).toBeGreaterThan(0);
  const [first] = await page.evaluate(() => (window as unknown as { atReady: { easing: number; leaving: number }[] }).atReady.slice(-1));
  expect(first!.easing).toBe(0);
  expect(first!.leaving).toBe(0);
  await expect(page.locator('html')).not.toHaveClass(/is-look-change/, { timeout: 3000 });
  expect(await fillOf()).not.toBe(light);
  // An accent too: one fade, no easing
  const later = (await vt(page)).started;
  await dialog.getByRole('button', { name: 'Teal', exact: true }).or(dialog.getByRole('radio', { name: 'Teal', exact: true })).first().click();
  await expect.poll(() => vt(page).then((v) => v.started)).toBe(later + 1);
  await page.evaluate(() => localStorage.removeItem('lanka.look'));
  await page.evaluate(() => localStorage.removeItem('lanka.theme'));
});
