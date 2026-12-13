// A monkey: random clicks, keys, drags and typing on a seeded canvas, as Ann. Fails on an uncaught error, a crash screen
// or a server error. Off unless asked for: MONKEY_MS=150000 MONKEY_SEED=1,2,3 pnpm test:e2e e2e/monkey.spec.ts

import { expect, test } from './test.ts';
import { newCanvas, stateOf } from './people.ts';

test.use({ storageState: stateOf('ann') });
test.setTimeout(20 * 60_000);
test.skip(!process.env.MONKEY_MS, 'only when asked for');

const MS = Number(process.env.MONKEY_MS ?? 120_000);
const SEEDS = (process.env.MONKEY_SEED ?? '1').split(',').map(Number);

const FLOW = 'Spec\n\n```mermaid\nflowchart LR\n  a[Pay] --> b[Ship]\n  b --> c{Done?}\n  subgraph s [Group]\n    d[One] --> e[Two]\n  end\n  c --> d\n  %% lanka a: in-progress, due 2026-01-01\n  %% lanka b: planned\n```\n\n@x = 2\n\nTotal: !(x * 3)\n\n==marked words== and [[Other]] and a list:\n\n- one\n- two\n\n<!-- page -->\n\nSecond page\n';

/** Things a monkey shouldn't press: they leave the app, end the session or need a real machine. */
const OFF_LIMITS = /sign out|log out|delete account|connect claude|reset|remove|trash|delete|break|suspend|anonymi|purge|restore|update|install|download|export|back up|restart/i;

for (const seed of SEEDS) {
  test(`monkey ${seed}`, async ({ page, request }) => {
    let r = seed * 2654435761;
    const rnd = () => {
      r ^= r << 13;
      r ^= r >>> 17;
      r ^= r << 5;
      return (r >>> 0) / 4294967296;
    };
    const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)]!;

    const problems: string[] = [];
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error' && !/Failed to load resource|net::|favicon|ResizeObserver|status of 4|"NaN"|-NaN/.test(m.text())) problems.push(`console: ${m.text().slice(0, 300)}`);
    });
    page.on('response', (res) => {
      if (res.status() >= 500) problems.push(`${res.status()} ${res.request().method()} ${new URL(res.url()).pathname}`);
    });
    page.on('dialog', (d) => void d.dismiss().catch(() => undefined));
    page.on('popup', (p) => void p.close().catch(() => undefined));

    await page.goto('/');
    const token = await page.evaluate(async () => ((await (await fetch('/api/tokens', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: `monkey ${Math.random()}` }) })).json()) as { token: string }).token);
    const auth = { authorization: `Bearer ${token}` };
    await newCanvas(page, `Monkey ${seed}`);
    const id = /\/c\/([^/?#]+)/.exec(page.url())![1]!;
    await request.post(`/api/v1/canvases/${id}/notes`, { headers: auth, data: { text: FLOW, x: 60, y: 120, w: 620 } });
    await request.post(`/api/v1/canvases/${id}/notes`, { headers: auth, data: { text: 'Plain note', x: 60, y: 620, w: 300 } });
    await expect(page.locator('.mermaid svg').first()).toBeVisible();

    const log: string[] = [];
    const end = Date.now() + MS;
    const size = page.viewportSize()!;
    const keys = ['Escape', 'Enter', 'Tab', 'Shift+Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Delete', 'Backspace', 'F2', 'ControlOrMeta+z', 'ControlOrMeta+Shift+z', 'ControlOrMeta+k', 'ControlOrMeta+f', 'ControlOrMeta+a', 'ControlOrMeta+d', 'Alt+0', 'Alt+1', 'Alt+2', 'Alt+3', 'Alt+4', 'Alt+5', 'Alt+6', 'Alt+7', 'Alt+8', 'Alt+9', '?', 'p', 'h', 's', 'g', 'n', ' '];
    const words = ['hello', '[[Other', '@x = 5', '!(x * 2)', '==mark==', '```mermaid\nflowchart TD\nq-->r\n```', '\n', '- item\n', '# Title\n', '%% lanka a: done\n', '<img src=x onerror=alert(1)>', '**bold** `code`', '🙂 åäö', '<!-- page -->\n', ')))((('];
    while (Date.now() < end) {
      if (page.url().includes('/settings') && rnd() < 0.5) await page.goto(`/c/${id}`).catch(() => undefined);
      if (problems.length) break;
      const roll = rnd();
      let step = '';
      try {
        if (roll < 0.42) {
          // A random visible button, link, tab or menu item
          const all = await page.locator('button:visible, a[href]:visible, [role="menuitem"]:visible, [role="tab"]:visible, [role="radio"]:visible, summary:visible, .lk-lens:visible, .mermaid g.node:visible').all();
          if (all.length) {
            const el = pick(all);
            const name = ((await el.getAttribute('aria-label').catch(() => '')) || (await el.getAttribute('title').catch(() => '')) || (await el.innerText({ timeout: 300 }).catch(() => '')) || '').slice(0, 50);
            if (!OFF_LIMITS.test(name)) {
              step = `click "${name}"`;
              log.push(step);
              await el.click({ timeout: 700, trial: false, force: rnd() < 0.2 }).catch(() => undefined);
            }
          }
        } else if (roll < 0.6) {
          const k = pick(keys);
          step = `key ${k}`;
          log.push(step);
          await page.keyboard.press(k);
        } else if (roll < 0.72) {
          const [x, y] = [rnd() * size.width, rnd() * size.height];
          step = `click at ${Math.round(x)},${Math.round(y)}`;
          log.push(step);
          if (rnd() < 0.3) await page.mouse.dblclick(x, y);
          else await page.mouse.click(x, y);
        } else if (roll < 0.84) {
          const [x, y, x2, y2] = [rnd() * size.width, rnd() * size.height, rnd() * size.width, rnd() * size.height];
          step = `drag ${Math.round(x)},${Math.round(y)} to ${Math.round(x2)},${Math.round(y2)}`;
          log.push(step);
          await page.mouse.move(x, y);
          await page.mouse.down();
          await page.mouse.move((x + x2) / 2, (y + y2) / 2, { steps: 3 });
          await page.mouse.move(x2, y2, { steps: 3 });
          await page.mouse.up();
        } else if (roll < 0.94) {
          const w = pick(words);
          step = `type ${JSON.stringify(w)}`;
          log.push(step);
          await page.keyboard.insertText(w);
        } else if (roll < 0.97) {
          step = 'wheel';
          log.push(step);
          await page.mouse.move(rnd() * size.width, rnd() * size.height);
          await page.mouse.wheel((rnd() - 0.5) * 800, (rnd() - 0.5) * 800);
        } else {
          step = pick(['back', 'forward', 'reload'] as const);
          log.push(step);
          if (step === 'back') await page.goBack({ timeout: 3000 }).catch(() => undefined);
          else if (step === 'forward') await page.goForward({ timeout: 3000 }).catch(() => undefined);
          else await page.reload({ timeout: 8000 }).catch(() => undefined);
        }
      } catch {
        // A step that can't happen: the page moved on
      }
      await page.waitForTimeout(rnd() < 0.2 ? 250 : 30);
      const crashed = await page.locator('text=/Something went wrong|This part of the page|Couldn.t show/i').count().catch(() => 0);
      if (crashed) problems.push(`crash screen after: ${step}`);
    }
    await test.info().attach('steps', { body: log.slice(-40).join('\n') });
    if (problems.length) console.log(`\n--- monkey ${seed} ---\nlast steps:\n${log.slice(-40).join('\n')}\n--- problems:\n${[...new Set(problems)].join('\n')}\n`);
    expect([...new Set(problems)]).toEqual([]);
  });
}
