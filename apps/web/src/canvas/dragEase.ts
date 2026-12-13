// A dragged note's picture runs a moment behind its true place, through a short critically damped spring, so it starts and
// stops softly. React Flow, the saved position and everyone else's view keep the true place: only CSS `translate` on the
// moving elements carries the difference, and it's gone once the note has landed. None of this under reduced motion.

import { useEffect, useState, type RefObject } from 'react';
import { reducedMotion } from '../motion.ts';
import { frameId, groupIdOf, isFrameId } from './types.ts';

/** The feel: how far behind the pointer a note runs at a steady speed, in ms. It settles in about three times this. */
export const DRAG_LAG_MS = 32;

/** Below these (px, px per ms) a landed note is at rest and its `translate` goes. */
const REST_GAP = 0.05;
const REST_SPEED = 0.01;
/** A landing never waits longer than this for React to draw the true place. */
const LANDING_MAX_MS = 1000;

/** One step of the spring on one axis, exact at any frame length. `gap` is the picture minus the true place, `speed` the picture's. */
export function springStep(gap: number, speed: number, ms: number, lagMs = DRAG_LAG_MS): [gap: number, speed: number] {
  const w = 2 / lagMs;
  const c = speed + w * gap;
  const fade = Math.exp(-w * ms);
  return [(gap + c * ms) * fade, (speed - c * w * ms) * fade];
}

/** What moves as one in a drag: the dragged notes, a dragged frame's notes, and every frame all of whose notes move. Notes come first. */
export function movingWith(
  dragged: readonly { id: string }[],
  notes: readonly { id: string }[],
  groups: { get(id: string): { memberIDs: string[] } | undefined; forEach(fn: (group: { memberIDs: string[] }, id: string) => void): void },
): string[] {
  const ids = new Set(notes.map((n) => n.id));
  const moving = new Set<string>();
  for (const { id } of dragged) {
    if (!isFrameId(id)) moving.add(id);
    else for (const m of groups.get(groupIdOf(id))?.memberIDs ?? []) if (ids.has(m)) moving.add(m);
  }
  const frames: string[] = [];
  groups.forEach((g, gid) => {
    const here = g.memberIDs.filter((m) => ids.has(m));
    if (here.length && here.every((m) => moving.has(m))) frames.push(frameId(gid));
  });
  return [...moving, ...frames];
}

/** Where React Flow last drew a node, from its `transform`. */
export function drawnAt(transform: string): { x: number; y: number } | undefined {
  const m = /translate\(([^,]+)px,\s*([^)]+)px\)/.exec(transform);
  return m ? { x: Number(m[1]), y: Number(m[2]) } : undefined;
}

type Flight = {
  ids: Set<string>;
  lead: string;
  leadEl: HTMLElement | undefined;
  els: HTMLElement[];
  toX: number;
  toY: number;
  gapX: number;
  gapY: number;
  speedX: number;
  speedY: number;
  last: number;
  shown: string;
  landing?: number;
};

/** `begin` when a drag starts, `end` when it stops. The picture follows the latest place in `notes`, whether or not React has drawn it yet. */
export function useDragEase(wrapper: RefObject<HTMLElement | null>, notes: RefObject<readonly { id: string; position: { x: number; y: number } }[]>) {
  const [ease] = useState(() => {
    let flight: Flight | undefined;
    let frame = 0;
    const clear = (f: Flight) => {
      for (const el of f.els) el.style.translate = '';
    };
    const land = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      if (flight) clear(flight);
      flight = undefined;
    };
    const tick = (now: number) => {
      frame = 0;
      const f = flight;
      if (!f) return;
      const to = notes.current.find((n) => n.id === f.lead)?.position;
      if (!to) return land();
      const ms = Math.max(0, now - f.last);
      f.last = now;
      [f.gapX, f.speedX] = springStep(f.gapX - (to.x - f.toX), f.speedX, ms);
      [f.gapY, f.speedY] = springStep(f.gapY - (to.y - f.toY), f.speedY, ms);
      f.toX = to.x;
      f.toY = to.y;
      const drawn = (f.leadEl && drawnAt(f.leadEl.style.transform)) ?? to;
      const x = to.x + f.gapX - drawn.x;
      const y = to.y + f.gapY - drawn.y;
      const rested = Math.hypot(f.gapX, f.gapY) < REST_GAP && Math.hypot(f.speedX, f.speedY) < REST_SPEED;
      if (f.landing !== undefined && rested && ((Math.abs(x) < 0.5 && Math.abs(y) < 0.5) || now - f.landing > LANDING_MAX_MS)) return land();
      const shown = `${x.toFixed(2)}px ${y.toFixed(2)}px`;
      if (shown !== f.shown) {
        f.shown = shown;
        for (const el of f.els) el.style.translate = shown;
      }
      frame = requestAnimationFrame(tick);
    };
    return {
      begin(ids: string[]) {
        const old = flight;
        if (old) clear(old);
        flight = undefined;
        const lead = ids[0];
        const place = notes.current.find((n) => n.id === lead)?.position;
        const root = wrapper.current;
        if (!lead || !place || !root || reducedMotion()) return land();
        const set = new Set(ids);
        const els = [...root.querySelectorAll<HTMLElement>('.react-flow__node, .ch-tag[data-arrive]')].filter((el) => set.has(el.dataset.id ?? el.dataset.arrive ?? ''));
        const box = root.querySelector<HTMLElement>('.react-flow__nodesselection-rect');
        if (box) els.push(box);
        // Picked up again while still landing: it goes on from where it is
        const carry = old && ids.some((id) => old.ids.has(id)) ? old : undefined;
        flight = {
          ids: set,
          lead,
          leadEl: els.find((el) => el.dataset.id === lead),
          els,
          toX: place.x,
          toY: place.y,
          gapX: carry?.gapX ?? 0,
          gapY: carry?.gapY ?? 0,
          speedX: carry?.speedX ?? 0,
          speedY: carry?.speedY ?? 0,
          last: performance.now(),
          shown: '',
        };
        frame ||= requestAnimationFrame(tick);
      },
      end() {
        if (flight) flight.landing = performance.now();
      },
      stop: land,
    };
  });
  useEffect(() => ease.stop, [ease]);
  return ease;
}
