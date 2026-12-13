// Personalize (shell/look.ts, look-colours.ts, LookDialog.tsx, CanvasPattern in Canvas.tsx), on the built app.
// Every visible text must keep 4.5:1 (3:1 when large) on the canvas page, in the Lanka menu and in the dialog, in both themes,
// with each surface tone (ours and your own from extreme colours) and each accent (ours and extreme ones of your own).
// Then: Back to Lanka's look, a reload, and a theme switch while a look is on.

import { writeFileSync } from 'node:fs';
import { expect, test, type APIRequestContext, type Page } from './test.ts';
import { panelTab, recentlyDeleted, stateOf } from './people.ts';
import { apiCanvas, apiNote, audit, settle, showMisses, tokenOf, type Miss } from './web-kit.ts';

test.use({ storageState: stateOf('ann'), viewport: { width: 1400, height: 900 } });

type Look = { accent?: string; surfaces?: string; tint?: string; pattern?: string; parts?: Record<string, string> };

const TONES: { label: string; look: Look }[] = [
  { label: 'Cool', look: {} },
  { label: 'Warm', look: { surfaces: 'warm' } },
  { label: 'own #ffff00', look: { tint: '#ffff00' } },
];
const ACCENTS: { label: string; hex?: string }[] = [
  { label: 'Lanka blue' },
  { label: 'Violet', hex: '#6e3fc4' },
  { label: 'Teal', hex: '#0d7a6e' },
  { label: 'Amber', hex: '#a35a00' },
  { label: 'Slate', hex: '#4b5668' },
  { label: 'own #ffff00', hex: '#ffff00' },
  { label: 'own #000000', hex: '#000000' },
  { label: 'own #00ffff', hex: '#00ffff' },
];

const NOTE = [
  '# Look audit',
  '',
  'Plain words, a [link](https://example.com) and ==marked words==.',
  '',
  '@nights = 3',
  '@hotel = 120',
  '',
  'The stay is @nights * @hotel, and `code` here.',
  '',
  '> [!note]',
  '> A callout.',
  '',
  '```mermaid',
  'flowchart LR',
  '    A[Search] --> B[Notify]',
  '%% lanka B: in-progress, owner ann@example.test, due 2000-01-01',
  '```',
].join('\n');

let canvasUrl = '';

async function seed(page: Page, request: APIRequestContext) {
  if (canvasUrl) {
    await page.goto('/');
    return canvasUrl;
  }
  await page.goto('/');
  const auth = await tokenOf(page, 'E2E look');
  const id = await apiCanvas(request, auth, 'E2E look audit');
  const note = await apiNote(request, auth, id, NOTE, { x: 0, y: 0, w: 460 });
  await apiNote(request, auth, id, '# Other note\n\nA second note.', { x: 520, y: 0, w: 300 });
  await request.post(`/api/v1/canvases/${id}/comments`, { headers: auth, data: { noteId: note, text: 'A comment, for the badge' } });
  canvasUrl = `/c/${id}`;
  return canvasUrl;
}

async function showWith(page: Page, url: string, theme: 'light' | 'dark', look: Look) {
  await page.emulateMedia({ colorScheme: theme });
  await page.evaluate(
    ({ theme, look }) => {
      localStorage.setItem('lanka.theme', theme);
      if (Object.keys(look).length) localStorage.setItem('lanka.look', JSON.stringify(look));
      else localStorage.removeItem('lanka.look');
    },
    { theme, look },
  );
  if (!page.url().endsWith(url)) await page.goto(url);
  else await page.reload();
  const note = page.getByRole('group', { name: /^Note: Look audit/ });
  await expect(note.locator('.mermaid svg')).toBeVisible();
  await expect(note.locator('.cm-lk-var').first()).toBeVisible();
  // Selected: the selection bar shows, and the note's header tools
  await note.locator('.lk-node-title').click();
  await expect(page.getByRole('toolbar', { name: 'Selection' })).toBeVisible();
  await settle(page);
}

/** One line per kind of miss, with the worst ratio. */
function fold(misses: Miss[]) {
  const by = new Map<string, Miss & { n: number }>();
  for (const m of misses) {
    const key = m.what.replace(/ ".*"$/, '');
    const was = by.get(key);
    if (!was) by.set(key, { ...m, n: 1 });
    else {
      was.n++;
      if (m.ratio < was.ratio) Object.assign(was, m, { n: was.n });
    }
  }
  return [...by.values()];
}

const results: { theme: string; tone: string; accent: string; where: string; misses: (Miss & { n: number })[] }[] = [];

for (const theme of ['light', 'dark'] as const) {
  for (const tone of TONES) {
    test(`contrast: ${theme}, ${tone.label} surfaces, every accent`, async ({ page, request }) => {
      test.setTimeout(150_000);
      const url = await seed(page, request);
      for (const accent of ACCENTS) {
        const look: Look = { ...tone.look, ...(accent.hex ? { accent: accent.hex } : {}) };
        await showWith(page, url, theme, look);
        const label = `${theme} · ${tone.label} · ${accent.label}`;
        const onPage = fold(await audit(page));
        results.push({ theme, tone: tone.label, accent: accent.label, where: 'canvas page', misses: onPage });
        expect.soft(showMisses(`${label} · canvas page`, onPage)).toEqual([]);

        await page.getByRole('button', { name: 'Lanka menu' }).click();
        const menu = page.locator('[data-tour-menu="lanka"]');
        await expect(menu).toBeVisible();
        await settle(page);
        const inMenu = fold(await audit(page, '[data-tour-menu="lanka"]'));
        results.push({ theme, tone: tone.label, accent: accent.label, where: 'Lanka menu', misses: inMenu });
        expect.soft(showMisses(`${label} · Lanka menu`, inMenu)).toEqual([]);

        await page.getByRole('menuitem', { name: /Personalize/ }).click();
        const dialog = page.getByRole('dialog', { name: 'Personalize' });
        await expect(dialog).toBeVisible();
        await settle(page);
        const inDialog = fold(await audit(page, 'dialog[open]'));
        results.push({ theme, tone: tone.label, accent: accent.label, where: 'Personalize', misses: inDialog });
        expect.soft(showMisses(`${label} · Personalize`, inDialog)).toEqual([]);
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
      }
      writeFileSync(test.info().outputPath('contrast.json'), JSON.stringify(results.filter((r) => r.theme === theme && r.tone === tone.label), null, 1));
    });
  }
}

const inlineTokens = (page: Page) =>
  page.evaluate(() => {
    const s = document.documentElement.style;
    const out: Record<string, string> = {};
    for (let i = 0; i < s.length; i++) if (s[i]!.startsWith('--') && !s[i]!.startsWith('--lightningcss') && !s[i]!.startsWith('--ui')) out[s[i]!] = s.getPropertyValue(s[i]!).trim();
    return out;
  });
const computed = (page: Page, names: string[]) => page.evaluate((names) => Object.fromEntries(names.map((n) => [n, getComputedStyle(document.documentElement).getPropertyValue(n).trim()])), names);

test('Back to Lanka’s look: every token, the pattern and the theme come back, and stay back after a reload', async ({ page, request }) => {
  const url = await seed(page, request);
  await page.emulateMedia({ colorScheme: 'light' });
  await page.evaluate(() => {
    localStorage.removeItem('lanka.look');
    localStorage.removeItem('lanka.theme');
  });
  await page.goto(url);
  await expect(page.locator('.react-flow__node').first()).toBeVisible();
  const names = ['--accent', '--accent-strong', '--accent-fill', '--bg', '--panel', '--frame-bg', '--fg', '--muted'];
  const lanka = await computed(page, names);
  const lankaPattern = await page.locator('.react-flow__background').count();

  await showWith(page, url, 'dark', { accent: '#ff00ff', tint: '#00ff00', pattern: 'graph' });
  expect(Object.keys(await inlineTokens(page)).length).toBeGreaterThan(5);
  // Dark by choice on a light system: Back goes to Sync with OS, so light
  await page.emulateMedia({ colorScheme: 'light' });
  await page.getByRole('button', { name: 'Lanka menu' }).click();
  await page.getByRole('menuitem', { name: /Personalize/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Personalize' });
  await dialog.getByRole('button', { name: /^Back to Lanka/ }).click();
  await expect(dialog.getByRole('radiogroup', { name: 'Theme' }).getByRole('radio', { name: 'Sync with OS' })).toHaveAttribute('aria-checked', 'true');
  await expect(dialog.getByRole('radiogroup', { name: 'Surfaces' }).getByRole('radio', { name: /Cool/ })).toHaveAttribute('aria-checked', 'true');
  await expect(dialog.getByRole('radiogroup', { name: 'Canvas pattern' }).getByRole('radio', { name: /Dots/ })).toHaveAttribute('aria-checked', 'true');
  await expect(dialog.getByRole('radiogroup', { name: 'Accent colour' }).getByRole('radio', { name: 'Lanka blue' })).toHaveAttribute('aria-checked', 'true');
  expect(await inlineTokens(page), 'no look tokens left on <html>').toEqual({});
  expect(await computed(page, names)).toEqual(lanka);
  expect(await page.evaluate(() => [localStorage.getItem('lanka.look'), localStorage.getItem('lanka.theme')])).toEqual([null, 'system']);
  await page.keyboard.press('Escape');
  expect(await page.locator('.react-flow__background').count()).toBe(lankaPattern);
  await page.reload();
  await expect(page.locator('.react-flow__node').first()).toBeVisible();
  expect(await computed(page, names)).toEqual(lanka);
});

test('a look survives a reload, and switching theme while it is on swaps every token to the other side', async ({ page, request }) => {
  const url = await seed(page, request);
  const look = { accent: '#0d7a6e', tint: '#ff8800', pattern: 'lines' };
  await showWith(page, url, 'light', look);
  const light = await inlineTokens(page);
  await page.reload();
  await expect(page.locator('.react-flow__node').first()).toBeVisible();
  expect(await inlineTokens(page), 'the same tokens after a reload').toEqual(light);

  // Dark from the dialog, then the system's own switch with Sync with OS
  await page.getByRole('button', { name: 'Lanka menu' }).click();
  await page.getByRole('menuitem', { name: /Personalize/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Personalize' });
  await dialog.getByRole('radiogroup', { name: 'Theme' }).getByRole('radio', { name: 'Dark' }).click();
  // The fade changes the look a moment after the click
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('html')).not.toHaveClass(/is-look-change/);
  const dark = await inlineTokens(page);
  expect(Object.keys(dark).sort()).toEqual(Object.keys(light).sort());
  const same = Object.keys(dark).filter((k) => dark[k] === light[k] && !k.startsWith('--accent-fill'));
  expect(same, 'tokens that kept their light value in dark').toEqual([]);
  await dialog.getByRole('radiogroup', { name: 'Theme' }).getByRole('radio', { name: 'Sync with OS' }).click();
  // The system is light: that look lands, its fade over, before the system switches
  await expect.poll(() => inlineTokens(page)).toEqual(light);
  await expect(page.locator('html')).not.toHaveClass(/is-look-change/);
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect.poll(() => inlineTokens(page)).toEqual(dark);
  await page.emulateMedia({ colorScheme: 'light' });
  await expect.poll(() => inlineTokens(page)).toEqual(light);
  // The body follows: no light surface left under a dark theme
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark');
  await page.keyboard.press('Escape');
  await page.evaluate(() => {
    localStorage.removeItem('lanka.look');
    localStorage.removeItem('lanka.theme');
  });
});

test('your own colours from the dialog: an extreme accent and an extreme surface are taken and kept readable', async ({ page, request }) => {
  const url = await seed(page, request);
  await showWith(page, url, 'light', {});
  await page.getByRole('button', { name: 'Lanka menu' }).click();
  await page.getByRole('menuitem', { name: /Personalize/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Personalize' });
  for (const [label, hex] of [['Your own accent colour', '#ffff00'], ['Your own surface colour', '#000000']] as const) {
    await dialog.getByRole('button', { name: label }).click();
    await dialog.getByRole('group', { name: label }).getByLabel('Hex').fill(hex);
  }
  expect(JSON.parse((await page.evaluate(() => localStorage.getItem('lanka.look')))!)).toEqual({ accent: '#ffff00', tint: '#000000' });
  await expect(dialog.getByRole('radiogroup', { name: 'Surfaces' }).getByRole('radio', { checked: true })).toHaveCount(0);
  await settle(page);
  expect(showMisses('dialog after choosing', fold(await audit(page, 'dialog[open]')))).toEqual([]);
  await page.keyboard.press('Escape');
  await page.evaluate(() => localStorage.removeItem('lanka.look'));
});

test('each canvas pattern shows as chosen, Plain shows none, and the choice stays after a reload', async ({ page, request }) => {
  const url = await seed(page, request);
  const shape = { dots: 'circle', lines: 'path', graph: 'path', cross: 'path' } as const;
  for (const pattern of ['dots', 'lines', 'graph', 'cross', 'none'] as const) {
    await showWith(page, url, 'light', pattern === 'dots' ? {} : { pattern });
    const backgrounds = page.locator('.react-flow__background');
    if (pattern === 'none') await expect(backgrounds).toHaveCount(0);
    else {
      await expect(backgrounds).toHaveCount(pattern === 'graph' ? 2 : 1);
      await expect(backgrounds.first().locator(`pattern ${shape[pattern]}`)).toHaveCount(1);
    }
    await page.getByRole('button', { name: 'Lanka menu' }).click();
    await page.getByRole('menuitem', { name: /Personalize/ }).click();
    const label = { dots: 'Dots', lines: 'Lines', graph: 'Graph paper', cross: 'Crosses', none: 'Plain' }[pattern];
    await expect(page.getByRole('dialog', { name: 'Personalize' }).getByRole('radiogroup', { name: 'Canvas pattern' }).getByRole('radio', { name: label })).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Escape');
  }
  await page.evaluate(() => localStorage.removeItem('lanka.look'));
});

const PART_LOOKS: { label: string; look: Look }[] = [
  { label: 'our tones, each part its own', look: { parts: { canvas: 'ocean', notes: 'clay', windows: 'plum', frame: 'forest' } } },
  { label: 'Warm surfaces, an extreme accent, Cool notes', look: { surfaces: 'warm', accent: '#ffff00', parts: { notes: 'cool', frame: 'rose' } } },
  { label: 'extremes of your own', look: { accent: '#00ffff', parts: { canvas: '#ffff00', notes: '#000000', windows: '#ff00ff', frame: '#00ff00' } } },
];

for (const theme of ['light', 'dark'] as const) {
  test(`contrast with a colour per part: ${theme}, the canvas page, a menu, Personalize and the panel`, async ({ page, request }) => {
    test.setTimeout(150_000);
    const url = await seed(page, request);
    for (const p of PART_LOOKS) {
      await showWith(page, url, theme, p.look);
      const label = `${theme} · ${p.label}`;
      expect(await page.locator('#lk-look-parts').count(), 'the part rules are on').toBe(1);
      expect.soft(showMisses(`${label} · canvas page`, fold(await audit(page)))).toEqual([]);

      await page.getByRole('button', { name: 'Lanka menu' }).click();
      await expect(page.locator('[data-tour-menu="lanka"]')).toBeVisible();
      await settle(page);
      expect.soft(showMisses(`${label} · Lanka menu`, fold(await audit(page, '[data-tour-menu="lanka"]')))).toEqual([]);

      await page.getByRole('menuitem', { name: /Personalize/ }).click();
      const dialog = page.getByRole('dialog', { name: 'Personalize' });
      await expect(dialog).toBeVisible();
      await settle(page);
      expect.soft(showMisses(`${label} · Personalize`, fold(await audit(page, 'dialog[open]')))).toEqual([]);
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);

      for (const name of ['Comments', 'Projects']) {
        await openArea(page, url, name);
        expect.soft(showMisses(`${label} · ${name}`, fold(await audit(page, areaOf(name))))).toEqual([]);
      }
    }
  });
}

const WINDOW_LOOKS: { label: string; theme: 'light' | 'dark'; look: Look }[] = [
  { label: 'Lanka’s own, light', theme: 'light', look: {} },
  { label: 'Lanka’s own, dark', theme: 'dark', look: {} },
  { label: 'dark, own #ffff00 surfaces, Lanka blue', theme: 'dark', look: { tint: '#ffff00' } },
  { label: 'light, own #000000 surfaces, own #ffff00 accent', theme: 'light', look: { tint: '#000000', accent: '#ffff00' } },
  { label: 'dark, Plum, own #00ffff accent', theme: 'dark', look: { surfaces: 'plum', accent: '#00ffff' } },
];
const WINDOWS = ['Comments', 'Recently deleted', 'History', 'Notifications', 'My tasks', 'Projects'];

const areaOf = (name: string) => `[aria-label="${name}"][role="region"], section[aria-label="${name}"]`;

/** One of the frame's areas, shown for an audit: the panel's tabs (History for the selected note), the bell's popover,
 *  My tasks (a page) and the sidebar's projects. */
async function openArea(page: Page, url: string, name: string) {
  if (name === 'My tasks') await page.goto('/tasks');
  else if (!page.url().endsWith(url)) await page.goto(url);
  if (name === 'Comments') await panelTab(page, name);
  if (name === 'Recently deleted') await recentlyDeleted(page);
  if (name === 'History') {
    await page.getByRole('group', { name: /^Note: Look audit/ }).locator('.lk-node-title').click();
    await panelTab(page, 'History');
  }
  if (name === 'Notifications') await page.getByRole('navigation', { name: 'Sidebar' }).getByRole('button', { name: /^Notifications/ }).click();
  await expect(page.locator(areaOf(name)).first()).toBeVisible();
  await settle(page);
}

test('contrast in the panel, the bell, My tasks and the sidebar: Comments, Recently deleted, History, Notifications, My tasks, Projects, in five looks', async ({ page, request }) => {
  test.setTimeout(150_000);
  const url = await seed(page, request);
  for (const w of WINDOW_LOOKS) {
    await showWith(page, url, w.theme, w.look);
    for (const name of WINDOWS) {
      await openArea(page, url, name);
      // Polled: a colour read mid-transition under load is not a miss
      await expect.configure({ soft: true }).poll(async () => {
        await settle(page);
        return showMisses(`${w.label} · ${name}`, fold(await audit(page, areaOf(name))));
      }).toEqual([]);
      if (name === 'Notifications') await page.keyboard.press('Escape');
    }
  }
});
