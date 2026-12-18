// Personalize: an accent colour, a surface tone and a canvas pattern from the Profile menu show at once, stay after a reload and go back.

import type { Locator } from '@playwright/test';
import { expect, test } from './test.ts';
import { newCanvas, stateOf } from './people.ts';

test.use({ storageState: stateOf('bea') });

/** Our own colour picker: open it from its swatch and type the hex. */
async function pickColour(within: Locator, label: string, hex: string) {
  await within.getByRole('button', { name: label }).click();
  await within.getByRole('group', { name: label }).getByLabel('Hex').fill(hex);
}

const token = (name: string) => `getComputedStyle(document.documentElement).getPropertyValue('${name}').trim()`;

test('an accent, a tone and your own colour; back to Lanka’s look', async ({ page }) => {
  await page.goto('/');
  const css = (name: string) => page.evaluate(token(name)) as Promise<string>;
  const accentBefore = await css('--accent-fill');
  const frameBefore = await css('--frame-bg');

  const open = async () => {
    await page.getByRole('button', { name: 'Profile', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Personalize…' }).click();
    return page.getByRole('dialog', { name: 'Personalize' });
  };
  const dialog = await open();
  await expect(dialog.getByRole('radio', { name: 'Lanka blue' })).toHaveAttribute('aria-checked', 'true');
  await expect(dialog.getByRole('radio', { name: 'Cool' })).toHaveAttribute('aria-checked', 'true');

  // It shows at once, behind the open dialog
  await dialog.getByRole('radio', { name: 'Teal' }).click();
  await expect.poll(() => css('--accent-fill')).toContain('#0d7a6e');
  await dialog.getByRole('radio', { name: 'Warm' }).click();
  await expect.poll(() => css('--frame-bg')).toContain('#e9e3d6');
  await expect(dialog.getByRole('button', { name: 'Done' })).toHaveCSS('background-color', 'rgb(13, 122, 110)');

  // A state's colour keeps its meaning
  expect(await css('--state-progress')).toContain('#1f57e0');

  // It stays after a reload, before the first paint
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await expect.poll(() => css('--accent-fill')).toContain('#0d7a6e');
  expect(await css('--frame-bg')).toContain('#e9e3d6');

  // Your own colour stays readable: a pale yellow gets darker, behind white text
  const again = await open();
  await pickColour(again, 'Your own accent colour', '#ffee88');
  // Esc closes the open picker, not the dialog
  await page.keyboard.press('Escape');
  await expect(again.getByRole('group', { name: 'Your own accent colour' })).toHaveCount(0);
  await expect(again).toBeVisible();
  await expect(again.getByRole('button', { name: 'Your own accent colour' })).toBeFocused();
  await expect.poll(() => css('--accent-fill')).not.toContain('#0d7a6e');
  expect(await css('--accent-fill')).not.toContain('#ffee88');
  await expect(again.getByRole('button', { name: 'Your own accent colour' })).toHaveClass(/is-on/);
  for (const name of ['Teal', 'Lanka blue']) await expect(again.getByRole('radio', { name })).toHaveAttribute('aria-checked', 'false');

  // A bad saved value is ignored, not applied
  await page.evaluate(() => localStorage.setItem('lanka.look', JSON.stringify({ accent: 'red;}body{display:none', surfaces: 'nope' })));
  await page.reload();
  expect(await css('--accent-fill')).toBe(accentBefore);
  expect(await css('--frame-bg')).toBe(frameBefore);
  await page.evaluate(() => localStorage.setItem('lanka.look', JSON.stringify({ accent: '#0d7a6e', surfaces: 'warm' })));
  await page.reload();

  // Revert to defaults: nothing of it stays
  const last = await open();
  await last.getByRole('button', { name: "Revert to defaults" }).click();
  await expect.poll(() => css('--accent-fill')).toBe(accentBefore);
  expect(await css('--frame-bg')).toBe(frameBefore);
  expect(await page.evaluate(() => localStorage.getItem('lanka.look'))).toBeNull();
  expect(await page.evaluate(() => document.documentElement.style.getPropertyValue('--accent'))).toBe('');
});

test('Lanka’s own look and older profiles both render without grain', async ({ page }) => {
  await page.goto('/');
  const frame = page.locator('.app.shell');
  await expect(frame).toHaveCSS('background-image', /radial-gradient/);
  await expect(frame).not.toHaveCSS('background-image', /feTurbulence/);
  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Personalize…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Personalize' });
  for (const name of ['Sync with OS', 'One colour', 'Lanka blue']) await expect(dialog.getByRole('radio', { name, exact: true })).toHaveAttribute('aria-checked', 'true');
  await expect(dialog.getByRole('slider', { name: 'Window opacity' })).toHaveAttribute('aria-valuenow', '100');
  await expect(dialog.getByRole('slider', { name: 'Window opacity' })).toHaveAttribute('aria-valuemin', '30');
  await expect(dialog.getByRole('slider', { name: /grain/i })).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('lanka.look'))).toBeNull();

  await page.evaluate(() => localStorage.setItem('lanka.look', JSON.stringify({ grain: 100, canvasGrain: 100, opacity: 80 })));
  await page.reload();
  await expect.poll(() => page.evaluate(token('--look-opacity'))).toBe('80%');
  await expect(frame).not.toHaveCSS('background-image', /feTurbulence/);
  await newCanvas(page, 'E2E Old profile');
  await expect(page.locator('.lk-canvas .react-flow')).toHaveCSS('background-image', 'none');
  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Personalize…' }).click();
  await dialog.getByRole('slider', { name: 'Window opacity' }).press('PageDown');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lanka.look')!))).toEqual({ opacity: 70 });
});

test('window opacity tints the canvas and its preview, keeping the notes, header and grid independent', async ({ page }) => {
  await page.addInitScript(() => Object.assign(window, { lankaApp: { isApp: true, frost: 'mac' } }));
  await page.goto('/');
  await newCanvas(page, 'E2E Window opacity');
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  await page.keyboard.type('Keep this readable');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Personalize…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Personalize' });
  await dialog.getByLabel('Background texture').selectOption('graph');
  const opacity = dialog.getByRole('slider', { name: 'Window opacity' });
  const canvas = '.lk-canvas .react-flow';
  const alpha = (selector: string) => page.locator(selector).first().evaluate((el) => {
    const ctx = document.createElement('canvas').getContext('2d')!;
    ctx.fillStyle = getComputedStyle(el).backgroundColor;
    ctx.fillRect(0, 0, 1, 1);
    return ctx.getImageData(0, 0, 1, 1).data[3]! / 255;
  });
  const preview = dialog.locator('.cv-preview');
  const opaquePreview = await preview.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(await alpha(canvas)).toBe(1);
  await opacity.press('Home');
  await expect.poll(() => alpha(canvas)).toBeCloseTo(0.3);
  await expect(preview).not.toHaveCSS('background-color', opaquePreview);
  expect(await alpha('.shell-main')).toBe(0);
  expect(await alpha('.shell-head')).toBe(1);
  expect(await alpha('.lk-node')).toBe(1);
  await expect(page.locator('.react-flow__background')).toHaveCount(2);
  expect(await alpha('.react-flow__background')).toBe(0);
  await dialog.getByRole('radiogroup', { name: 'Canvas colour' }).getByRole('radio', { name: 'Sky' }).click();
  await opacity.press('PageUp');
  await expect.poll(() => alpha(canvas)).toBeCloseTo(0.4);
  await dialog.getByRole('button', { name: 'Done' }).click();
  await page.reload();
  await expect.poll(() => alpha(canvas)).toBeCloseTo(0.4);
  await page.evaluate(() => { delete document.documentElement.dataset.frost; });
  await expect.poll(() => alpha(canvas)).toBe(1);
  expect(await alpha('.shell-main')).toBe(1);
});

test('more surface colours, your own too, and the canvas’s pattern; a bad saved one is ignored', async ({ page }) => {
  await page.goto('/');
  await newCanvas(page, 'E2E Look pattern');
  const css = (name: string) => page.evaluate(token(name)) as Promise<string>;
  const frameBefore = await css('--frame-bg');
  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Personalize…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Personalize' });

  // A tinted tone, then your own colour in its place
  await dialog.getByRole('radio', { name: 'Ocean' }).click();
  await expect.poll(() => css('--frame-bg')).not.toBe(frameBefore);
  const ocean = await css('--frame-bg');
  await pickColour(dialog, 'Your own surface colour', '#336633');
  await expect.poll(() => css('--frame-bg')).not.toBe(ocean);
  await expect(dialog.getByRole('radio', { name: 'Ocean' })).toHaveAttribute('aria-checked', 'false');
  await expect(dialog.getByRole('button', { name: 'Your own surface colour' })).toHaveClass(/is-on/);
  await dialog.getByRole('radio', { name: 'Cool' }).click();
  await expect.poll(() => css('--frame-bg')).toBe(frameBefore);

  // The pattern shows at once behind the dialog, and goes
  const pattern = page.locator('.lk-canvas .react-flow__background-pattern');
  await expect(pattern).toHaveClass(/dots/);
  await dialog.getByRole('combobox', { name: 'Background texture' }).selectOption('lines');
  await expect(pattern).toHaveClass(/lines/);
  await dialog.getByRole('combobox', { name: 'Background texture' }).selectOption('cross');
  await expect(pattern).toHaveClass(/cross/);
  await dialog.getByRole('combobox', { name: 'Background texture' }).selectOption('graph');
  await expect(pattern).toHaveCount(2);
  await dialog.getByRole('combobox', { name: 'Background texture' }).selectOption('none');
  await expect(pattern).toHaveCount(0);

  // Spacing and strength change the dots; both are saved with the look
  await dialog.getByRole('combobox', { name: 'Background texture' }).selectOption('lines');
  const gap = () => page.locator('.lk-canvas .react-flow__background-pattern').evaluate((el) => el.closest('svg')!.querySelector('pattern')!.getAttribute('width'));
  const defaultGap = await gap();
  await dialog.getByRole('slider', { name: 'Pattern spacing' }).press('End');
  await expect.poll(gap).not.toBe(defaultGap);
  const spacious = await gap();
  const ink = () => page.locator('.lk-canvas .react-flow__background-pattern').evaluate((el) => getComputedStyle(el).stroke);
  const inkBefore = await ink();
  await dialog.getByRole('slider', { name: 'Pattern contrast' }).press('Home');
  await expect.poll(ink).not.toBe(inkBefore);
  await expect(page.locator('.cv-preview')).toHaveAttribute('data-pattern', 'lines');
  await expect(page.locator('.cv-preview')).toHaveCSS('background-size', /^64px 64px/);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lanka.look')!))).toMatchObject({ pattern: 'lines', patternGap: 64, patternStrength: 0 });

  // It stays after a reload, and the saved look keeps them
  await dialog.getByRole('button', { name: 'Done' }).click();
  await page.reload();
  await expect(page.locator('.lk-canvas .react-flow__pane')).toBeVisible();
  await expect.poll(gap).toBe(spacious);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('lanka.look')!))).toMatchObject({ patternGap: 64, patternStrength: 0 });
  await page.evaluate(() => localStorage.setItem('lanka.look', JSON.stringify({ pattern: 'none' })));
  await page.reload();
  await expect(pattern).toHaveCount(0);

  // A bad saved value is ignored: dots, and Lanka's own surfaces
  await page.evaluate(() => localStorage.setItem('lanka.look', JSON.stringify({ pattern: 'nope', tint: 'red;}body{display:none' })));
  await page.reload();
  await expect(pattern).toHaveClass(/dots/);
  expect(await css('--frame-bg')).toBe(frameBefore);
  await page.evaluate(() => localStorage.removeItem('lanka.look'));
});

test('a colour per part: each its own, with its own text, on its own; a surface colours them all again', async ({ page }) => {
  await page.goto('/');
  await newCanvas(page, 'E2E Look parts');
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  await page.keyboard.type('# A note');
  await page.keyboard.press('Escape');
  const paint = (where: string) => page.evaluate((w) => getComputedStyle(document.querySelector(w)!).backgroundColor, where);
  const ink = (where: string) => page.evaluate((w) => getComputedStyle(document.querySelector(w)!).color, where);
  const CANVAS = '.lk-canvas .react-flow';
  const NOTE = '.lk-node';
  const FRAME = '.app.shell';
  const PAGE = '.shell-main';
  const before = { canvas: await paint(CANVAS), note: await paint(NOTE), frame: await paint(FRAME), page: await paint(PAGE) };

  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Personalize…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Personalize' });
  await dialog.getByText('Colour each part').click();
  const part = (name: string) => dialog.getByRole('radiogroup', { name: `${name} colour` });
  await dialog.getByRole('radiogroup', { name: 'Canvas colour' }).scrollIntoViewIfNeeded();
  await expect(part('Canvas').getByRole('radio', { name: 'Default' })).toHaveAttribute('aria-checked', 'true');

  // The canvas alone
  await part('Canvas').getByRole('radio', { name: 'Sky' }).click();
  await expect.poll(() => paint(CANVAS)).not.toBe(before.canvas);
  const ocean = await paint(CANVAS);
  expect(await paint(NOTE)).toBe(before.note);
  expect(await paint(FRAME)).toBe(before.frame);
  expect(await paint(PAGE)).toBe(before.page);

  // The notes alone: their surface and their words change together; a window's and a dialog's --panel doesn't
  const wordsBefore = await ink(NOTE);
  await part('Notes').getByRole('radio', { name: 'Clay' }).click();
  await expect.poll(() => paint(NOTE)).not.toBe(before.note);
  expect(await ink(NOTE)).not.toBe(wordsBefore);
  expect(await paint(CANVAS)).toBe(ocean);
  expect(await paint(PAGE)).toBe(before.page);

  // Windows and dialogs together; the frame on its own, with a colour of yours
  const dialogBefore = await paint('dialog[open]');
  await part('Windows').getByRole('radio', { name: 'Plum' }).click();
  await expect.poll(() => paint(PAGE)).not.toBe(before.page);
  await expect.poll(() => paint('dialog[open]')).not.toBe(dialogBefore);
  expect(await paint(NOTE)).not.toBe(await paint(PAGE));
  await pickColour(dialog, 'Your own colour for frame', '#336633');
  await expect.poll(() => paint(FRAME)).not.toBe(before.frame);
  await expect(dialog.locator('.look-part .colour-button.is-on')).toHaveCount(1);
  await expect(part('Frame').getByRole('radio', { checked: true })).toHaveCount(0);

  // It stays after a reload, before the first paint
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await expect(page.locator(NOTE).first()).toBeVisible();
  expect(await paint(CANVAS)).toBe(ocean);

  // Back to the same as the surfaces, one at a time; and it opens with the parts showing
  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Personalize…' }).click();
  await expect(part('Canvas')).toBeVisible();
  await part('Canvas').getByRole('radio', { name: 'Default' }).click();
  await expect.poll(() => paint(CANVAS)).toBe(before.canvas);

  // Dark uses the black base and still honours explicit colours for each part.
  await dialog.getByRole('radio', { name: 'Dark' }).click();
  await expect(page.locator('#lk-look-parts')).toHaveCount(1);
  await expect(dialog.getByText('Colour each part')).toBeVisible();
  await expect.poll(() => paint(NOTE)).not.toBe('rgb(10, 10, 11)');
  await dialog.getByRole('radio', { name: 'Light' }).first().click();
  await expect(page.locator('#lk-look-parts')).toHaveCount(1);

  // A surface colours every part again
  await dialog.getByRole('radiogroup', { name: 'Surfaces' }).getByRole('radio', { name: 'Warm' }).click();
  await expect(page.locator('#lk-look-parts')).toHaveCount(0);
  await expect.poll(() => paint(NOTE)).toBe('rgb(255, 253, 249)');
  await expect(part('Notes').getByRole('radio', { name: 'Same' })).toHaveAttribute('aria-checked', 'true');

  // A bad saved part is ignored
  await page.evaluate(() => localStorage.setItem('lanka.look', JSON.stringify({ parts: { canvas: 'red;}body{display:none', notes: 'nope' } })));
  await page.reload();
  await expect(page.locator(NOTE).first()).toBeVisible();
  await expect(page.locator('#lk-look-parts')).toHaveCount(0);
  await page.evaluate(() => localStorage.removeItem('lanka.look'));
});

test('Dark and Light win over the system, in the built app', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  const body = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const light = 'rgb(244, 246, 249)';
  const dark = 'rgb(0, 0, 0)';
  await expect.poll(body).toBe(light);
  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Personalize…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Personalize' });
  await dialog.getByRole('radio', { name: 'Dark' }).click();
  await expect.poll(body).toBe(dark);

  // A chosen look follows too, and survives a reload before the first paint
  await dialog.getByRole('radio', { name: 'Warm' }).click();
  await expect.poll(body).toBe('rgb(18, 16, 12)');
  await dialog.getByRole('radiogroup', { name: 'Surfaces' }).getByRole('radio', { name: 'Default' }).click();
  await expect.poll(body).toBe(dark);
  await page.reload();
  await expect.poll(body).toBe(dark);

  // Light on a dark system; then the system again
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Personalize…' }).click();
  await page.getByRole('radio', { name: 'Light' }).first().click();
  await expect.poll(body).toBe(light);
  await page.getByRole('radio', { name: 'Sync with OS' }).click();
  await expect.poll(body).toBe(dark);
  await page.emulateMedia({ colorScheme: 'light' });
  await expect.poll(body).toBe(light);
});

test('Personalize fits the window with nothing in it overlapping, and in one column when narrow', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 760 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Personalize…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Personalize' });
  /** Controls, labels and values whose boxes cross another's, or leave their column. */
  const clashes = () =>
    dialog.evaluate((d) => {
      const shown = (e: Element) => e.checkVisibility() && !e.closest('.look-actions');
      const els = [...d.querySelectorAll('h3, button, [role="slider"], .slider-thumb, output, .slider-row > span, p, .cv-preview')].filter(shown);
      const name = (e: Element) => `${e.className || e.tagName} "${(e.getAttribute('aria-label') ?? e.textContent ?? '').trim().slice(0, 20)}"`;
      const found: string[] = [];
      els.forEach((a, i) => {
        const p = a.getBoundingClientRect();
        for (const b of els.slice(i + 1)) {
          if (a.contains(b) || b.contains(a)) continue;
          const q = b.getBoundingClientRect();
          if (Math.min(p.right, q.right) - Math.max(p.left, q.left) > 0.5 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 0.5) found.push(`${name(a)} over ${name(b)}`);
        }
      });
      for (const col of d.querySelectorAll('.look-column, .look-canvas-controls, .slider')) {
        const c = col.getBoundingClientRect();
        for (const e of [...col.querySelectorAll('*')].filter(shown)) {
          const r = e.getBoundingClientRect();
          if (r.width && (r.right > c.right + 0.5 || r.left < c.left - 0.5)) found.push(`${name(e)} out of ${col.className}`);
        }
      }
      return found;
    });
  const box = (await dialog.boundingBox())!;
  expect([box.x >= 0, box.y >= 0, box.x + box.width <= 900, box.y + box.height <= 760]).toEqual([true, true, true, true]);
  for (const at of ['top', 'bottom'] as const) {
    await dialog.evaluate((d, end) => (d.scrollTop = end === 'top' ? 0 : d.scrollHeight), at);
    expect(await clashes(), at).toEqual([]);
  }
  // A narrow window: one column
  await page.setViewportSize({ width: 640, height: 760 });
  const [left, right] = await dialog.locator('.look-column').evaluateAll((cols) => cols.map((c) => c.getBoundingClientRect().left));
  expect(right).toBe(left);
  expect(await clashes()).toEqual([]);
});

test('Appearance and Personalize reserve room above the Done bar for the last row', async ({ page }) => {
  await page.goto('/');
  for (const settings of [true, false]) {
    if (settings) {
      await page.getByRole('group', { name: 'Sidebar actions' }).getByRole('button', { name: 'Settings', exact: true }).click();
      await page.getByRole('link', { name: 'Appearance' }).click();
    } else {
      await page.getByRole('button', { name: 'Profile', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Personalize…' }).click();
    }
    const dialog = page.getByRole('dialog', { name: settings ? 'Settings' : 'Personalize' });
    const sounds = dialog.getByRole('radiogroup', { name: 'Sounds for state changes' });
    for (const width of [1250, 900, 600]) {
      await page.setViewportSize({ width, height: 720 });
      await sounds.scrollIntoViewIfNeeded();
      const bounds = await dialog.evaluate((el) => {
        const fields = el.querySelector('.look')!;
        fields.scrollTop = fields.scrollHeight;
        const rect = (name: string) => el.querySelector(name)!.getBoundingClientRect();
        return {
          gap: rect('.look-actions').top - rect('.look-controls').bottom,
          footer: rect('.look-actions').top - rect('.look').bottom,
          right: rect('.look-controls').right - rect('.look').right,
        };
      });
      expect(bounds.footer).toBeGreaterThanOrEqual(-0.5);
      expect(bounds.gap).toBeGreaterThanOrEqual(10);
      expect(bounds.right).toBeLessThanOrEqual(0);
      await sounds.getByRole('radio', { checked: true }).click({ trial: true });
    }
    await dialog.getByRole('button', { name: 'Done' }).click();
    await expect(dialog).toHaveCount(0);
  }
});

test('with a keyboard alone: the menu, the dialog, and focus back', async ({ page }) => {
  await page.goto('/');
  // Down on the closed menu's button opens it, on its first item; arrows move, and wrap
  const menuButton = page.getByRole('button', { name: 'Profile', exact: true });
  await menuButton.focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: 'Personalize…' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: 'Theme' })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('menu').getByRole('menuitem').last()).toBeFocused();
  await page.keyboard.press('Home');
  await expect(page.getByRole('menuitem', { name: 'Personalize…' })).toBeFocused();
  await page.getByRole('menuitem', { name: 'Personalize…' }).focus();
  await page.keyboard.press('Enter');

  // The dialog opens on its first choice; arrows move and choose; each group is one Tab stop
  const dialog = page.getByRole('dialog', { name: 'Personalize' });
  await expect(dialog.getByRole('radio', { name: 'Sync with OS' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(dialog.getByRole('radio', { name: 'Light' }).first()).toBeFocused();
  await expect(dialog.getByRole('radio', { name: 'Light' }).first()).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('radio', { name: 'One colour' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('radio', { name: 'Lanka blue' })).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(dialog.getByRole('radio', { name: 'Slate' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Your own accent colour' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('slider', { name: 'Window opacity' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('radio', { name: 'Cool' })).toBeFocused();

  // Revert to defaults takes back everything in the dialog, Theme too
  await dialog.getByRole('button', { name: "Revert to defaults" }).click();
  await expect(dialog.getByRole('radio', { name: 'Sync with OS' })).toHaveAttribute('aria-checked', 'true');
  await expect(dialog.getByRole('radio', { name: 'Lanka blue' })).toHaveAttribute('aria-checked', 'true');

  // Esc closes it, and focus goes back to the menu's button
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(menuButton).toBeFocused();
});

test('an accent colour map: four corners with a preview, a turn and opacity; our own picker, by keys too', async ({ page }) => {
  await page.goto('/');
  const css = (name: string) => page.evaluate(token(name)) as Promise<string>;
  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Personalize…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Personalize' });
  expect(await css('--frame-glows')).toBe('');
  await expect(dialog.locator('input[type="color"], input[type="range"]')).toHaveCount(0);

  await dialog.getByRole('radio', { name: 'Four corners' }).click();
  await expect(dialog.getByRole('radiogroup', { name: 'Glow corner' }).getByRole('radio')).toHaveCount(4);
  await expect.poll(() => css('--frame-glows')).toContain('radial-gradient');
  await expect(page.locator('.app.shell')).toHaveCSS('background-image', /radial-gradient/);

  // A corner's colour from the picker's square, by keys, and its strength from a slider
  await dialog.getByRole('radio', { name: 'Top right corner' }).click();
  const before = await css('--frame-glows');
  await dialog.getByRole('button', { name: 'Top right colour' }).click();
  const square = dialog.getByRole('slider', { name: /Top right colour: saturation and brightness/ });
  await square.focus();
  await page.keyboard.press('Shift+ArrowLeft');
  await expect.poll(() => css('--frame-glows')).not.toBe(before);
  const strength = dialog.getByRole('slider', { name: 'Strength' });
  await strength.focus();
  await page.keyboard.press('End');
  await expect(strength).toHaveAttribute('aria-valuenow', '100');
  await page.keyboard.press('Home');
  await expect(strength).toHaveAttribute('aria-valuenow', '0');

  // The turn moves the corners and the window keeps its opacity
  const turned = await css('--frame-glows');
  await dialog.getByRole('slider', { name: 'Rotation' }).focus();
  await page.keyboard.press('PageUp');
  await expect.poll(() => css('--frame-glows')).not.toBe(turned);
  await dialog.getByRole('slider', { name: 'Window opacity' }).focus();
  await page.keyboard.press('PageDown');
  await expect.poll(() => css('--look-opacity')).toBe('90%');
  await expect(dialog.locator('.glow-preview')).not.toHaveCSS('background-image', /feTurbulence/);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('lanka.look') ?? '{}'));
  expect(saved.glow.corners).toHaveLength(4);
  expect(saved).toMatchObject({ opacity: 90 });

  // Back to one colour: the glow is the accent's again
  await dialog.getByRole('radio', { name: 'One colour' }).click();
  await expect.poll(() => css('--frame-glows')).toBe('');
});

test('Mac title bar keeps the Lanka controls beside the traffic lights, including with a collapsed sidebar', async ({ page }) => {
  await page.addInitScript(() => Object.assign(window, { lankaApp: { isApp: true, frost: 'mac' } }));
  await page.goto('/tasks');
  const mark = page.locator('.nav-mark');
  const back = page.getByRole('button', { name: 'Go back', exact: true });
  const next = page.getByRole('button', { name: 'Go forward', exact: true });
  const bar = page.locator('.nav-top');
  await expect(mark).toBeVisible();
  for (const toggle of ['Collapse sidebar', 'Expand sidebar']) {
    const button = bar.getByRole('button', { name: toggle });
    await expect(mark.locator('.brand-mark')).toBeVisible();
    await expect(mark.locator('.brand-word')).toBeVisible();
    let edge = 76;
    for (const control of [button, mark, back, next, bar.locator('.nav-bell')]) {
      const box = (await control.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(edge);
      expect(box.y + box.height / 2).toBeCloseTo(18);
      edge = box.x + box.width;
    }
    await button.click();
  }
  await expect(next).toBeDisabled();
  // Use a page in the workspace so the Mac history buttons stay available.
  await newCanvas(page, 'E2E Mac history');
  const canvas = page.url();
  await back.click();
  await expect(page).toHaveURL(/\/tasks/);
  await page.reload();
  await next.click();
  await expect(page).toHaveURL(canvas);
});

test('Personalize shows the selected accent in one live canvas preview', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Profile', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Personalize…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Personalize' });
  await expect(dialog.locator('.scheme-card')).toHaveCount(3);
  await expect(dialog.locator('.look-swatch')).toHaveCount(8);
  const preview = dialog.locator('.cv-preview');
  await expect(preview).toHaveCount(1);
  await dialog.getByRole('radio', { name: 'Dark' }).click();
  await expect(dialog).toHaveCSS('background-color', 'rgb(13, 13, 14)');
  const link = preview.locator('.cv-link path').first();
  const tile = preview.locator('.cv-icon').first();
  const lines = await link.getAttribute('d');
  await expect(tile).toBeVisible();
  const lightTile = await tile.evaluate((el) => getComputedStyle(el).backgroundColor);
  await dialog.getByRole('radio', { name: 'Curves' }).click();
  await expect(link).not.toHaveAttribute('d', lines!);
  await dialog.getByRole('radio', { name: 'Match theme' }).click();
  await expect.poll(() => tile.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(lightTile);
  await dialog.getByRole('radio', { name: 'Lines', exact: true }).click();
  await expect(link).toHaveAttribute('d', lines!);
  const ink = () => preview.locator('.cv-link').evaluate((el) => getComputedStyle(el).color);
  const initial = await ink();
  const teal = dialog.getByRole('radio', { name: 'Teal', exact: true });
  await teal.click();
  await expect(teal).toHaveAttribute('aria-checked', 'true');
  await expect.poll(ink).not.toBe(initial);
  await expect(preview.locator('.cv-preview-note').first()).toHaveCSS('border-top-color', await ink());
  await expect(dialog.getByRole('slider', { name: 'Window opacity' })).toBeVisible();
  await dialog.getByRole('radio', { name: 'Curves' }).click();
  await dialog.getByRole('button', { name: 'Revert to defaults' }).click();
  await expect(link).toHaveAttribute('d', lines!);
  await expect(dialog.getByRole('radiogroup', { name: 'Icon tiles' }).getByRole('radio', { name: 'Light' })).toBeChecked();
});
