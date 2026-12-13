// Rendered diagram pictures kept for the page's life, and one render at a time per diagram. A diagram that mounts again
// (leaving the editor, reopening a canvas, switching the theme back) shows its picture at once instead of "Rendering
// diagram…"; while someone types, renders skip the texts in between.


import type { DiagramLayout } from './diagramLayout.ts';
/** A rendered picture and the text it came from. */
export interface Picture {
  svg: string;
  code: string;
  dark: boolean;
  layout: DiagramLayout;
  /** A Freeflow flowchart's places (JSON), drawn by Lanka; none when Ordered. */
  free?: string;
}

/** The newest entries first to stay: past `max`, the least recently used goes. */
export class PictureCache<T> {
  private map = new Map<string, T>();
  private max: number;

  constructor(max: number) {
    this.max = max;
  }

  get(key: string): T | undefined {
    const v = this.map.get(key);
    if (v !== undefined) {
      this.map.delete(key);
      this.map.set(key, v);
    }
    return v;
  }

  set(key: string, value: T) {
    this.map.delete(key);
    this.map.set(key, value);
    while (this.map.size > this.max) this.map.delete(this.map.keys().next().value!);
  }

  get size() {
    return this.map.size;
  }
}

export const pictureKey = (dark: boolean, layout: DiagramLayout, code: string, free = '') => `${dark ? 'dark' : 'light'}\u0000${layout}\u0000${code}\u0000${free}`;
export const placeKey = (dark: boolean, layout: DiagramLayout, place: { nodeId: string; no: number }) =>
  `${dark ? 'dark' : 'light'}\u0000${layout}\u0000${place.nodeId}\u0000${place.no}`;

/** Pictures by theme, layout and text. */
export const pictures = new PictureCache<string>(120);
/** The last picture of each diagram on a canvas (note and fence number, per theme and layout), whatever its text was. */
export const places = new PictureCache<Picture>(400);

/** What to show when a diagram mounts: its exact picture, else the last one drawn in its place (replaced once the
 *  new text renders), else nothing yet. */
export function firstPicture(code: string, dark: boolean, layout: DiagramLayout, place?: { nodeId: string; no: number }, free = ''): Picture | undefined {
  const svg = pictures.get(pictureKey(dark, layout, code, free));
  if (svg) return { svg, code, dark, layout, ...(free ? { free } : {}) };
  return place ? places.get(placeKey(dark, layout, place)) : undefined;
}

let drawing = 0;
/** Once diagrams being drawn have been: for a new theme, so colours and pictures change together. Never longer than `maxMs`. */
export async function whenDiagramsDrawn(maxMs = 900) {
  const end = Date.now() + maxMs;
  // A first look after the change has reached the diagrams
  await new Promise((r) => setTimeout(r, 0));
  while (drawing > 0 && Date.now() < end) await new Promise((r) => setTimeout(r, 16));
}

/** Runs one job at a time; inputs that arrive meanwhile wait, and only the newest of them runs next. `done` hears
 *  whether a newer input is already waiting (`latest` false), so a stale failure can be ignored. */
export class LatestRunner<I, O> {
  private busy = false;
  private next: { input: I } | undefined;
  private disposed = false;
  private run: (input: I) => Promise<O>;
  private done: (input: I, out: O | Error, latest: boolean) => void;

  constructor(run: (input: I) => Promise<O>, done: (input: I, out: O | Error, latest: boolean) => void) {
    this.run = run;
    this.done = done;
  }

  push(input: I) {
    this.next = { input };
    void this.pump();
  }

  dispose() {
    this.disposed = true;
    this.next = undefined;
  }

  private async pump() {
    if (this.busy || !this.next || this.disposed) return;
    const { input } = this.next;
    this.next = undefined;
    this.busy = true;
    drawing++;
    let out: O | Error;
    try {
      out = await this.run(input);
    } catch (e) {
      out = e instanceof Error ? e : new Error(String(e));
    }
    this.busy = false;
    drawing--;
    if (this.disposed) return;
    this.done(input, out, !this.next);
    void this.pump();
  }
}
