// Helpers for the web specs (e2e/web-*.spec.ts): agent tokens, canvases and notes through the API,
// a contrast audit of what's on screen.

import { expect, type APIRequestContext, type Page } from '@playwright/test';

export type Auth = Record<string, string>;

/** An API token for the signed-in person, made from their page. */
export async function tokenOf(page: Page, name = 'E2E web'): Promise<Auth> {
  const token = await page.evaluate(async (name) => {
    const res = await fetch('/api/tokens', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) });
    return ((await res.json()) as { token: string }).token;
  }, name);
  return { authorization: `Bearer ${token}` };
}

/** A new canvas through the agent API. `_visibility` is from before canvases were all their project's (C8): ignored. */
export async function apiCanvas(request: APIRequestContext, auth: Auth, title: string, _visibility?: 'private' | 'project', projectId?: string): Promise<string> {
  const res = await request.post('/api/v1/canvases', { headers: auth, data: { title, ...(projectId ? { projectId } : {}) } });
  expect(res.status()).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

export async function apiNote(request: APIRequestContext, auth: Auth, canvasId: string, text: string, at: { x?: number; y?: number; w?: number } = {}): Promise<string> {
  const res = await request.post(`/api/v1/canvases/${canvasId}/notes`, { headers: auth, data: { text, x: 0, y: 0, ...at } });
  expect(res.status()).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

export async function apiTrack(request: APIRequestContext, auth: Auth, canvasId: string, noteId: string, track: Record<string, unknown>) {
  const res = await request.patch(`/api/v1/canvases/${canvasId}/notes/${noteId}`, { headers: auth, data: track });
  expect(res.status(), await res.text()).toBe(200);
}

export const canvasIdOf = (page: Page) => /\/c\/([^/?#]+)/.exec(page.url())![1]!;

export const box = async (l: { boundingBox(): Promise<{ x: number; y: number; width: number; height: number } | null> }) => (await l.boundingBox())!;

/** Waits for the finite animations and transitions running now. */
export const settle = (page: Page) =>
  page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().endTime !== Infinity).map((a) => a.finished.catch(() => undefined))));

export type Miss = { what: string; ratio: number; need: number; fg: string; bg: string };

/**
 * Every visible text on screen (or inside `scope`) with its contrast against the background painted under it: each
 * ancestor's background composited in order (alpha included), the text colour over that. Needs 4.5:1, 3:1 for large text.
 */
export function audit(page: Page, scope?: string): Promise<Miss[]> {
  return page.evaluate((scope) => {
    const c = document.createElement('canvas');
    c.width = c.height = 1;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    const cache = new Map<string, number[]>();
    const rgba = (col: string): number[] => {
      const hit = cache.get(col);
      if (hit) return hit;
      g.clearRect(0, 0, 1, 1);
      g.fillStyle = 'rgba(0,0,0,0)';
      g.fillStyle = col;
      g.fillRect(0, 0, 1, 1);
      const d = g.getImageData(0, 0, 1, 1).data;
      const out = [d[0]!, d[1]!, d[2]!, d[3]! / 255];
      cache.set(col, out);
      return out;
    };
    const over = (top: number[], under: number[]) => [0, 1, 2].map((i) => top[i]! * top[3]! + under[i]! * (1 - top[3]!));
    const lum = (rgb: number[]) => {
      const f = (v: number) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      return 0.2126 * f(rgb[0]!) + 0.7152 * f(rgb[1]!) + 0.0722 * f(rgb[2]!);
    };
    const backOf = (el: Element) => {
      const chain: Element[] = [];
      for (let e: Element | null = el; e; e = e.parentElement) chain.unshift(e);
      let acc = [255, 255, 255];
      for (const e of chain) {
        const bg = rgba(getComputedStyle(e).backgroundColor);
        if (bg[3]! > 0) acc = over(bg, acc);
      }
      return acc;
    };
    const root = scope ? document.querySelector(scope) : document.body;
    const out: { what: string; ratio: number; need: number; fg: string; bg: string }[] = [];
    if (!root) return out;
    const seen = new Set<Element>();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      if (!el || seen.has(el) || !n.textContent?.trim()) continue;
      seen.add(el);
      if (el.closest('[aria-hidden="true"], :disabled, [aria-disabled="true"], svg, .sr-only, .visually-hidden, script, style, noscript')) continue;
      const s = getComputedStyle(el);
      if (s.visibility !== 'visible' || Number(s.opacity) === 0) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.right < 0 || r.top > innerHeight || r.left > innerWidth) continue;
      let hidden = false;
      for (let e: Element | null = el; e; e = e.parentElement) if (Number(getComputedStyle(e).opacity) < 0.2) hidden = true;
      if (hidden) continue;
      // Text over a picture or a pattern can't be judged from colours alone
      let image = false;
      for (let e: Element | null = el; e; e = e.parentElement) if (getComputedStyle(e).backgroundImage.includes('url(')) image = true;
      if (image) continue;
      const bg = backOf(el);
      const fg = over(rgba(s.color), bg);
      const [hi, lo] = [lum(fg), lum(bg)].sort((a, b) => b - a);
      const ratio = Math.round(((hi! + 0.05) / (lo! + 0.05)) * 100) / 100;
      const size = parseFloat(s.fontSize);
      const need = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700) ? 3 : 4.5;
      if (ratio < need) {
        const cls = (el.getAttribute('class') ?? '').split(/\s+/).filter(Boolean).slice(0, 2).join('.');
        const parentCls = (el.parentElement?.getAttribute('class') ?? '').split(/\s+/).filter(Boolean).slice(0, 1).join('.');
        out.push({ what: `${parentCls ? parentCls + ' > ' : ''}${el.tagName.toLowerCase()}${cls ? '.' + cls : ''} "${n.textContent.trim().slice(0, 24)}"`, ratio, need, fg: `rgb(${fg.map(Math.round).join(',')})`, bg: `rgb(${bg.map(Math.round).join(',')})` });
      }
    }
    return out;
  }, scope);
}

export const showMisses = (label: string, misses: Miss[]) => misses.map((m) => `${label}: ${m.what} ${m.ratio}:1 < ${m.need} (${m.fg} on ${m.bg})`);

/** A colour token's computed value on <html>. */
export const tokenValue = (page: Page, name: string) => page.evaluate((name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim(), name);

/** A CSS colour as rgb(), resolved by the page (light-dark, color-mix and all). */
export const resolvedColour = (page: Page, css: string) =>
  page.evaluate((css) => {
    const probe = document.createElement('span');
    probe.style.color = css;
    document.body.append(probe);
    const out = getComputedStyle(probe).color;
    probe.remove();
    return out;
  }, css);
