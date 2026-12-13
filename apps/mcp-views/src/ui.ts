// What every view shares: the host's theme on Lanka's tokens, DOM building that never parses data as HTML, dates.

import type { HostContext } from './host.ts';

/** Host style variables a view takes: colours, fonts and radii only, never anything that loads. */
const TAKEN = /^--(color|font|border-radius)-[a-z0-9-]+$/;
const LOADS = /url\(|@\s*import|expression\(|image-set\(/i;

export function applyContext(c: HostContext): void {
  const root = document.documentElement;
  if (c.theme === 'light' || c.theme === 'dark') root.dataset.theme = c.theme;
  for (const [k, v] of Object.entries(c.styles?.variables ?? {})) {
    if (TAKEN.test(k) && typeof v === 'string' && !LOADS.test(v)) root.style.setProperty(k, v);
  }
}

type Child = Node | string | false | undefined | null;

/** An element with a class and children; strings become text, never markup. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, ...children: Child[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  for (const c of children) if (c !== false && c !== undefined && c !== null) e.append(c);
  return e;
}

export function show(root: HTMLElement, ...children: Child[]): void {
  root.replaceChildren(...(children.filter((c) => c !== false && c !== undefined && c !== null) as (Node | string)[]));
}

export const message = (text: string, cls = 'empty') => el('p', cls, text);

// --- Dates (en-GB, as the app) ---

const DAY = 86_400_000;
const FMT = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

/** `YYYY-MM-DD` as UTC milliseconds, or undefined. */
export function day(s: unknown): number | undefined {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(s)) return undefined;
  const t = Date.parse(`${s.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(t) ? undefined : t;
}

export const shortDate = (ms: number) => FMT.format(ms);

export function today(): number {
  const d = new Date();
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
}

export const days = (from: number, to: number) => Math.round((to - from) / DAY);
export { DAY };

// --- Item states ---

export const STATES = ['not-planned', 'planned', 'in-progress', 'done'] as const;
export type State = (typeof STATES)[number];
export const STATE_LABEL: Record<State, string> = { 'not-planned': 'Not planned', planned: 'Planned', 'in-progress': 'In progress', done: 'Done' };
export const isState = (s: unknown): s is State => typeof s === 'string' && (STATES as readonly string[]).includes(s);

/** A state badge: its word, coloured by state, with late in the danger colour. */
export function badge(state: unknown, late?: boolean): HTMLElement | undefined {
  if (!isState(state)) return undefined;
  return el('span', `badge is-${state}${late ? ' is-late' : ''}`, late ? `${STATE_LABEL[state]} · late` : STATE_LABEL[state]);
}
