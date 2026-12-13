// Motion that follows the system's "reduce motion" setting: camera flights and smooth scrolls jump, slides and growth
// drop out, and fades stay (they lead the eye to what changed without moving anything). Buttons that do something meaningful
// answer with a short intent animation (`data-intent`); navigation and disclosure stay instant.

import { flushSync } from 'react-dom';
import { useLayoutEffect, useRef, type RefObject } from 'react';

const query = typeof matchMedia === 'undefined' ? undefined : matchMedia('(prefers-reduced-motion: reduce)');

export const reducedMotion = () => query?.matches ?? false;

/** The length of a movement (camera, slide) in ms, or 0 under reduced motion. Fades keep their length. */
export const motionMs = (ms: number) => (reducedMotion() ? 0 : ms);

/** `smooth`, or `auto` under reduced motion (for scrollBy and scrollTo). */
export const scrollBehavior = (): ScrollBehavior => (reducedMotion() ? 'auto' : 'smooth');

/** The lengths behind --motion-fast, --motion and --motion-slow. */
export const MOTION = { fast: 120, base: 160, slow: 200 } as const;
export const EASE_OUT = 'cubic-bezier(0.2, 0.8, 0.2, 1)';

// --- Menus grow from where they were opened ---

/** Where the last press was (startMotion): a menu grows from it. A key since means the keyboard opened it. */
let lastPress: { x: number; y: number; at: number } | undefined;

/** A menu or popover that just opened grows from the pointer that opened it, else from its trigger (the keyboard), within its own box.
 *  The scale and fade are CSS (`lk-in`); reduced motion keeps the fade alone. */
export function growFrom(el: HTMLElement | null | undefined, trigger?: Element | null) {
  if (!el) return;
  // The first frame of `lk-in` is already scaled: measure the box without it
  el.style.animation = 'none';
  const r = el.getBoundingClientRect();
  el.style.animation = '';
  if (!r.width) return;
  const press = lastPress && performance.now() - lastPress.at < 800 ? lastPress : undefined;
  const t = press ? undefined : trigger?.getBoundingClientRect();
  const x = press?.x ?? (t ? t.left + t.width / 2 : r.left + r.width / 2);
  const y = press?.y ?? (t ? t.top + t.height / 2 : r.top);
  const zoom = (el as HTMLElement & { currentCSSZoom?: number }).currentCSSZoom ?? 1;
  const within = (v: number, size: number) => Math.round(Math.min(size, Math.max(0, v)) / zoom);
  el.style.transformOrigin = `${within(x - r.left, r.width)}px ${within(y - r.top, r.height)}px`;
}

/** Something new on a canvas settles in; a fade alone under reduced motion. */
export function popIn(el: Element | null | undefined) {
  el?.animate(
    reducedMotion()
      ? [{ opacity: 0 }, { opacity: 1 }]
      : [{ opacity: 0, transform: 'translateY(8px) scale(0.95)' }, { opacity: 1, transform: 'scale(1.012)', offset: 0.7 }, { opacity: 1, transform: 'none' }],
    { duration: 320, easing: EASE_OUT },
  );
}

export const SLIDE_MS = 240;

const slides = new WeakMap<HTMLElement, Animation>();

/** Ends a slide at once: the slot takes its own size again. */
export function stopSlide(slot: HTMLElement) {
  slides.get(slot)?.cancel();
  slides.delete(slot);
}

/** A side window opening or closing moves the page over: its slot's size changes while the window inside keeps its own. No movement under reduced motion. */
export function slideSlot(slot: HTMLElement, window: HTMLElement, open: boolean, ms: number) {
  if (reducedMotion()) return;
  const across = slot.classList.contains('shell-side');
  const prop = across ? 'width' : 'height';
  // Reversing mid-way starts where it is
  const from = slides.has(slot) ? getComputedStyle(slot)[prop] : undefined;
  stopSlide(slot);
  const size = across ? slot.offsetWidth : slot.offsetHeight;
  if (!size) return;
  window.style[across ? 'minWidth' : 'minHeight'] = `${size}px`;
  // clip, not hidden: Chrome leaves the caret at the start as text goes into a box the slot hides
  slot.style.overflow = 'clip';
  const start = { [prop]: from ?? (open ? '0px' : `${size}px`) };
  const end = { [prop]: open ? `${size}px` : '0px' };
  const move = slot.animate([start, end], { duration: ms, easing: 'cubic-bezier(0.3, 0, 0.2, 1)', fill: open ? 'none' : 'forwards' });
  slides.set(slot, move);
  const done = () => {
    window.style.minWidth = '';
    window.style.minHeight = '';
    slot.style.overflow = '';
  };
  move.onfinish = done;
  move.oncancel = done;
}

const POP = { duration: 380, easing: 'cubic-bezier(0.3, 0, 0.3, 1)' };

/** Something small arriving or finishing: it swells past its size and settles. A fade alone under reduced motion. */
export function pop(el: Element | null | undefined) {
  el?.animate(reducedMotion() ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, scale: 0.4 }, { opacity: 1, scale: 1.2, offset: 0.55 }, { opacity: 1, scale: 0.96, offset: 0.8 }, { opacity: 1, scale: 1 }], POP);
}

/** The same for a mark inside a diagram, which sits where its `transform` attribute puts it. */
export function popMark(el: SVGGraphicsElement | null | undefined) {
  if (!el) return;
  const at = el.getAttribute('transform') ?? '';
  el.animate(
    reducedMotion()
      ? [{ opacity: 0 }, { opacity: 1 }]
      : [{ opacity: 0, transform: `${at} scale(0.4)` }, { opacity: 1, transform: `${at} scale(1.35)`, offset: 0.55 }, { opacity: 1, transform: `${at} scale(0.94)`, offset: 0.8 }, { opacity: 1, transform: `${at} scale(1)` }],
    POP,
  );
}

let openedAt = -Infinity;
/** Right after the app or a page opens, everything arrives at once: nothing should pop for that. */
const justOpened = () => performance.now() < 2500 || performance.now() - openedAt < 2000;

/** Pops the element when `on` turns true while it shows, not when it first shows that way. */
export function usePopWhen<T extends Element>(on: boolean): RefObject<T | null> {
  const ref = useRef<T>(null);
  const was = useRef<boolean>(undefined);
  useLayoutEffect(() => {
    if (on && was.current === false) pop(ref.current);
    was.current = on;
  }, [on]);
  return ref;
}

/** A badge: it pops when it appears, unless the page just opened, and pulses when its value changes. */
export function useBadgeMotion<T extends Element>(value: unknown): RefObject<T | null> {
  const ref = useRef<T>(null);
  const last = useRef<{ value: unknown }>(undefined);
  useLayoutEffect(() => {
    const before = last.current;
    last.current = { value };
    if (!before) {
      if (!justOpened()) pop(ref.current);
    } else if (!Object.is(before.value, value)) bump(ref.current);
  }, [value]);
  return ref;
}

/** Things that arrive in a row while it shows pop in (people joining): they carry `data-arrive` with their id. Not the first ones. */
export function usePopArrivals<T extends HTMLElement>(ids: readonly string[]): RefObject<T | null> {
  const ref = useRef<T>(null);
  const seen = useRef<Set<string>>(undefined);
  const key = ids.join('\n');
  useLayoutEffect(() => {
    const now = new Set(key ? key.split('\n') : []);
    const before = seen.current;
    seen.current = now;
    if (!before || justOpened()) return;
    for (const id of now) if (!before.has(id)) pop(ref.current?.querySelector(`[data-arrive="${CSS.escape(id)}"]`));
  }, [key]);
  return ref;
}

/** A short pulse on something that just changed (a count, a chip); a fade alone under reduced motion. */
export function bump(el: Element | null | undefined) {
  if (!el) return;
  el.animate(reducedMotion() ? [{ opacity: 0.4 }, { opacity: 1 }] : [{ scale: 0.8, opacity: 0.5 }, { scale: 1, opacity: 1 }], { duration: MOTION.base, easing: EASE_OUT });
}

/** Pulses the element when `value` changes after it first shows; `ready` false while the value is still loading. */
export function useBump<T extends Element>(value: unknown, ready = true): RefObject<T | null> {
  const ref = useRef<T>(null);
  const last = useRef<{ value: unknown }>(undefined);
  useLayoutEffect(() => {
    if (!ready) return;
    const before = last.current;
    last.current = { value };
    if (before && !Object.is(before.value, value)) bump(ref.current);
  }, [value, ready]);
  return ref;
}

/** Plays an element out (a fade, a few px toward `to`; in place under reduced motion), then calls `done`. */
export function playOut(el: Element | null | undefined, done: () => void, to = '0 -6px') {
  if (!el) return done();
  el.animate([{ opacity: 1, translate: '0 0' }, { opacity: 0, translate: reducedMotion() ? '0 0' : to }], { duration: MOTION.fast, easing: 'ease-in', fill: 'forwards' }).finished.then(done, done);
}

/** Rows that arrive in a list while it shows fade in. Not its first rows, nor many at once (a filter change):
 *  rows carry `data-arrive` with their id, inside the returned ref's element. */
export function useArrivals<T extends HTMLElement>(ids: readonly string[]): RefObject<T | null> {
  const ref = useRef<T>(null);
  const seen = useRef<Set<string>>(undefined);
  const key = ids.join('\n');
  useLayoutEffect(() => {
    const now = new Set(key ? key.split('\n') : []);
    const before = seen.current;
    seen.current = now;
    if (!before?.size) return;
    const fresh = [...now].filter((id) => !before.has(id));
    if (!fresh.length || fresh.length > 3) return;
    const from = reducedMotion() ? '0 0' : '0 -6px';
    for (const id of fresh) {
      ref.current?.querySelector(`[data-arrive="${CSS.escape(id)}"]`)?.animate([{ opacity: 0, translate: from }, { opacity: 1, translate: '0 0' }], { duration: MOTION.slow, easing: EASE_OUT });
    }
  }, [key]);
  return ref;
}

/** A click during a fade lands on its picture of the page: end the fade and give the click to what's really there. */
function passClicks(fade: { finished: Promise<void>; skipTransition(): void }) {
  const pass = (e: MouseEvent) => {
    if (e.target !== document.documentElement) return;
    fade.skipTransition();
    // Under the pointer may be a shape in a diagram: SVG has no click(). A field takes the cursor too
    void fade.finished.then(() => {
      const under = document.elementFromPoint(e.clientX, e.clientY);
      under?.closest<HTMLElement>('input, textarea, select, button, a, [contenteditable="true"], [tabindex]')?.focus({ preventScroll: true });
      return under;
    }).then((under) => under?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, clientX: e.clientX, clientY: e.clientY, view: window })));
  };
  document.addEventListener('click', pass, true);
  void fade.finished.finally(() => document.removeEventListener('click', pass, true));
}

let looksRunning = 0;

/** A look that follows a drag (a slider, a picker): applied at once, with no fade, and no control easing to it. */
export function lookLive(change: () => void) {
  const root = document.documentElement;
  root.classList.add('is-look-change');
  looksRunning++;
  change();
  setTimeout(() => {
    if (--looksRunning === 0) root.classList.remove('is-look-change');
  }, 100);
}

/** A new look (theme, accent, surfaces, pattern): everything at once, in one fade, with no control easing in late and diagrams
 *  already redrawn (`settled`, within reason). */
export function lookChange(change: () => void, settled?: () => Promise<void>) {
  const root = document.documentElement;
  root.classList.add('is-look-change');
  looksRunning++;
  let over = false;
  const end = () => {
    if (over) return;
    over = true;
    if (--looksRunning === 0) root.classList.remove('is-look-change');
  };
  const doc = document as Document & { startViewTransition?(update: () => void | Promise<void>): unknown };
  if (!doc.startViewTransition || document.hidden) {
    change();
    requestAnimationFrame(() => requestAnimationFrame(end));
    setTimeout(end, 100);
    return;
  }
  const fade = doc.startViewTransition(async () => {
    flushSync(change);
    await settled?.();
  }) as { ready: Promise<void>; finished: Promise<void>; skipTransition(): void };
  void fade.ready.catch(() => undefined);
  passClicks(fade);
  void fade.finished.finally(end);
}

/** A new page: the old one fades out and the new one in (`view-transition-name: lk-page`, styles.css), where the browser can. `change` draws it. */
export function pageChange(change: () => void) {
  openedAt = performance.now();
  const doc = document as Document & { startViewTransition?(update: () => void): unknown };
  if (!doc.startViewTransition || document.hidden) change();
  else {
    const fade = doc.startViewTransition(() => flushSync(change)) as { ready: Promise<void>; finished: Promise<void>; skipTransition(): void };
    // A fade that another page change cuts short rejects this; the change itself still happened
    void fade.ready.catch(() => undefined);
    passClicks(fade);
  }
}


// --- Intent: a button that does something meaningful answers the click

/** What a button does, and so how it moves (styles.css `.lk-intent`): its icon spins in, pops, flies off, shakes or bounces. */
export type Intent = 'create' | 'complete' | 'send' | 'join' | 'delete';

/** The class a button carries while it plays, and how long it does. */
export const INTENT_CLASS = 'lk-intent';
export const INTENT_MS = 260;

/** The intent attribute for a button: `<button {...intent('create')}>`. Menus, dropdowns, tabs and pages get none. */
export const intent = (kind: Intent) => ({ 'data-intent': kind });

const playing = new WeakMap<Element, ReturnType<typeof setTimeout>>();

/** Plays a button's intent once more from the start; nothing under reduced motion. */
export function playIntent(el: Element) {
  if (reducedMotion()) return;
  clearTimeout(playing.get(el));
  if (el.classList.contains(INTENT_CLASS)) {
    // A second click starts it again
    el.classList.remove(INTENT_CLASS);
    void (el as HTMLElement).offsetWidth;
  }
  el.classList.add(INTENT_CLASS);
  playing.set(el, setTimeout(() => el.classList.remove(INTENT_CLASS), INTENT_MS + 40));
}

let started = false;
/** Once, at the start (main.tsx): the page's input that motion answers. A press is where menus grow from (`growFrom`); a click on a
 *  `data-intent` button plays it (keys too: Enter and Space click). */
export function startMotion() {
  if (started || typeof window === 'undefined') return;
  started = true;
  window.addEventListener('pointerdown', (e) => (lastPress = { x: e.clientX, y: e.clientY, at: performance.now() }), true);
  window.addEventListener('keydown', () => (lastPress = undefined), true);
  window.addEventListener(
    'click',
    (e) => {
      const el = (e.target as Element | null)?.closest?.('[data-intent]');
      if (el && !(el as HTMLButtonElement).disabled) playIntent(el);
    },
    true,
  );
}
