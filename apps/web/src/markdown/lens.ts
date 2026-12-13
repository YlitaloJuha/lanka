// Going into the canvas a shape holds, and back out: a cross-fade from a still copy of the page being left to the new
// canvas, which lays itself out under the copy first, so nothing moves or redraws while it fades.

import { refreshOutline } from './outlines.ts';
import { canvasPath, decodePart, navigate, setPopMotion } from '../router.ts';

/** After the browser has started what was just set going: heavy work then can't hold back what the compositor runs. */
function afterStart(fn: () => void) {
  let done = false;
  const go = () => {
    if (done) return;
    done = true;
    fn();
  };
  requestAnimationFrame(() => requestAnimationFrame(go));
  setTimeout(go, 80);
}

/** One step inwards: the canvas left, the lens's place on it, and the canvas gone into. */
export interface LensStep {
  canvasId: string;
  target: string;
  nodeId?: string;
  no?: number;
  shape?: string;
}

const TRAIL = 'lanka.lensTrail';
const FADE_MS = 280;
/** How long the fade waits for a canvas to be ready. */
const WAIT_MS = 900;

function readTrail(): LensStep[] {
  try {
    const got = JSON.parse(sessionStorage.getItem(TRAIL) ?? '[]') as unknown;
    return Array.isArray(got) ? (got as LensStep[]) : [];
  } catch {
    return [];
  }
}

function writeTrail(steps: LensStep[]) {
  try {
    sessionStorage.setItem(TRAIL, JSON.stringify(steps));
  } catch {
    // Private windows may refuse: the way back then comes from the server
  }
}

/** The steps that led to this canvas, in this tab. */
export function trailTo(canvasId: string): LensStep[] {
  const steps = readTrail();
  for (let i = steps.length - 1; i >= 0; i--) if (steps[i]!.target === canvasId) return steps.slice(0, i + 1);
  return [];
}

let walkedIn: { target: string; at: number } | undefined;

/** Just went in by this lens, and still here: the note holding it may not have reached the server yet. */
export const stepIsNew = (step: LensStep) => walkedIn?.target === step.target && Date.now() - walkedIn.at < 15_000;

/** The way back from a canvas that isn't there, if you came by a lens. */
export function backFromMissing(canvasId: string): (() => void) | undefined {
  const way = trailTo(canvasId);
  const step = way.at(-1);
  if (!step) return undefined;
  return () => {
    writeTrail(way.slice(0, -1));
    navigate(canvasPath(step.canvasId));
  };
}

/** Records a step; a canvas already on the way ends the walk there, so a ring of canvases can't grow the way back for ever. */
function pushStep(step: LensStep) {
  const way = trailTo(step.canvasId);
  const again = way.findIndex((s) => s.canvasId === step.target);
  writeTrail(again >= 0 ? way.slice(0, again) : [...way, step]);
}

// --- The fade ---

interface Move {
  target: string;
  host: HTMLElement;
  ghost: HTMLElement;
  going: boolean;
  anims: Animation[];
  timer: ReturnType<typeof setTimeout>;
}

let move: Move | undefined;
let movedAt = 0;
/** Where keyboard focus goes once the canvas has arrived. */
let focusOn: { way: 'in' | 'out'; target: string; from?: string; shape?: string } | undefined;

/** A move just ended or is running: a second click of a slow double click isn't for the new canvas. */
export const justMoved = () => performance.now() - movedAt < 900;

function settleFocus(page: HTMLElement) {
  const f = focusOn;
  focusOn = undefined;
  if (!f) return;
  const lens = f.way === 'out' && f.from ? page.querySelector<HTMLElement | SVGElement>(`.lk-lens[data-canvas="${CSS.escape(f.from)}"]${f.shape ? `[data-shape="${CSS.escape(f.shape)}"]` : ''}`) : undefined;
  if (lens) return lens.focus({ preventScroll: true });
  if (!page.hasAttribute('tabindex')) page.tabIndex = -1;
  page.focus({ preventScroll: true });
}

const hostOf = () => document.querySelector<HTMLElement>('.shell-page');
const pageIn = (host: HTMLElement) => host.querySelector<HTMLElement>(':scope > main');

/** A still copy of the page, in a box of the same size. */
function copyOfPage(page: HTMLElement): HTMLElement {
  const copy = page.cloneNode(true) as HTMLElement;
  copy.removeAttribute('tabindex');
  const from = page.querySelectorAll('canvas');
  copy.querySelectorAll('canvas').forEach((c, i) => {
    const was = from[i];
    if (was?.width && was.height) c.getContext('2d')?.drawImage(was, 0, 0);
  });
  const box = document.createElement('div');
  box.className = 'lk-lens-ghost';
  box.setAttribute('aria-hidden', 'true');
  box.inert = true;
  box.style.cssText = `left:${page.offsetLeft}px;top:${page.offsetTop}px;width:${page.offsetWidth}px;height:${page.offsetHeight}px`;
  box.append(copy);
  return box;
}

function endMove() {
  const m = move;
  if (!m) return;
  move = undefined;
  clearTimeout(m.timer);
  for (const a of m.anims) a.cancel();
  m.ghost.remove();
  m.host.classList.remove('is-lens-moving');
}

function startMove(way: 'in' | 'out', target: string, shape?: string, from?: string) {
  endMove();
  movedAt = performance.now();
  focusOn = { way, target, ...(shape ? { shape } : {}), ...(from ? { from } : {}) };
  const host = hostOf();
  const page = host && pageIn(host);
  if (!host || !page || !page.offsetWidth) return;
  const ghost = copyOfPage(page);
  host.append(ghost);
  host.classList.add('is-lens-moving');
  move = { target, host, ghost, going: false, anims: [], timer: setTimeout(go, WAIT_MS) };
}

/** The new page is ready, or won't be soon: only opacity moves, which the compositor runs by itself. */
function go() {
  const m = move;
  if (!m || m.going) return;
  m.going = true;
  clearTimeout(m.timer);
  const page = pageIn(m.host);
  const inner = m.ghost.firstElementChild as HTMLElement;
  const opts = { duration: FADE_MS, easing: 'ease-in-out', fill: 'both' as const };
  m.anims.push(inner.animate([{ opacity: 1 }, { opacity: 0 }], opts));
  if (page) m.anims.push(page.animate([{ opacity: 0 }, { opacity: 1 }], opts));
  const done = m;
  setTimeout(() => {
    if (move === done) endMove();
  }, FADE_MS + 20);
}

/** A canvas has laid itself out, diagrams too: from `Canvas.tsx`. */
export function lensArrived(canvasId: string) {
  if (walkedIn?.target !== canvasId) walkedIn = undefined;
  const host = hostOf();
  const page = host && pageIn(host);
  if (focusOn?.target === canvasId && page) settleFocus(page);
  if (move?.target === canvasId && !move.going) afterStart(go);
}

// --- Going in and out ---

/** Into the canvas a lens shows. */
export function enterLens(canvasId: string, target: string, place: { nodeId?: string; no?: number; shape?: string }) {
  pushStep({ canvasId, target, ...place });
  walkedIn = { target, at: Date.now() };
  startMove('in', target);
  afterStart(() => navigate(canvasPath(target), { still: true }));
}

/** Back out to the canvas around this one. */
export function leaveLens(canvasId: string, up: string) {
  const way = trailTo(canvasId);
  const step = way.at(-1);
  const known = step?.canvasId === up ? step : undefined;
  writeTrail(known ? way.slice(0, -1) : []);
  refreshOutline(canvasId);
  startMove('out', up, known?.shape, canvasId);
  afterStart(() => navigate(canvasPath(up), { still: true }));
}

const canvasOfPath = (path: string) => {
  const m = /^\/c\/([^/]+)$/.exec(path);
  return m ? decodePart(m[1]!) : undefined;
};

// Back and Forward fade through lenses too, when what they go between is one
setPopMotion((from, to, draw) => {
  const a = canvasOfPath(from);
  const b = canvasOfPath(to);
  if (!a || !b) return false;
  const step = trailTo(a).at(-1);
  if (step?.canvasId === b) {
    writeTrail(trailTo(a).slice(0, -1));
    refreshOutline(a);
    startMove('out', b, step.shape, a);
  } else {
    if (!document.querySelector(`.lk-lens[data-canvas="${CSS.escape(b)}"]`)) return false;
    pushStep({ canvasId: a, target: b });
    startMove('in', b);
  }
  if (!move) return false;
  afterStart(draw);
  return true;
});
