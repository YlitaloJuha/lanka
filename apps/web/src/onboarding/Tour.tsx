// The interface tour: the page dims, one part at a time is cut out and outlined, and a card beside it says what it
// is. The outline is one shape around a stop's parts and pulses gently. Between stops the highlight and card fade out,
// the next stop's panel tab or menu opens, then they fade in. The panel comes back as it was at the end. Where
// someone is lives in their onboarding state, so a reload resumes; the panel from before the tour waits in this
// browser.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AGENT_ABILITIES, TOUR_END, TOUR_STOPS, TOUR_TIPS, type TourStop } from '@lanka/core';
import { setWheelMode, useWheelMode } from '../shell/wheel.ts';
import { navigate } from '../router.ts';
import { useShell, type ShellApi } from '../shell/context.tsx';
import type { Frame } from '../shell/frame.ts';
import { announce } from '../ui/announce.ts';
import { dialogOpen } from '../ui/Modal.tsx';
import { MOTION } from '../motion.ts';
import { bridgeBoxes, outlinePath, snapBoxes, type Box } from './outline.ts';
import { markStep, seenTip, setTour, setTourMenu, useOnboarding } from '../shell/onboarding.ts';
import './onboarding.css';

const PANEL_KEY = 'lanka.tourPanel';
const PAD = 6;
const GAP = 14;
const EDGE = 12;
/** Between stops: the fade out, then time for the next tab or menu to open before the fade in. */
const FADE_OUT = MOTION.base;
const SETTLE = 450;

type Saved = Pick<Frame, 'panel' | 'tab'>;

function savePanel(f: Frame) {
  try {
    if (!localStorage.getItem(PANEL_KEY)) localStorage.setItem(PANEL_KEY, JSON.stringify({ panel: f.panel, tab: f.tab }));
  } catch {
    // a private window: the panel stays as the tour left it
  }
}

function restorePanel(shell: ShellApi) {
  let saved: Saved | undefined;
  try {
    saved = JSON.parse(localStorage.getItem(PANEL_KEY) ?? 'null') ?? undefined;
    localStorage.removeItem(PANEL_KEY);
  } catch {
    // nothing saved
  }
  if (!saved) return;
  if (saved.panel) shell.openPanel(saved.tab);
  else {
    shell.openPanel(saved.tab);
    shell.closePanel();
  }
}

/** The visible element a `data-tour` mark names. */
function find(target: string): HTMLElement | undefined {
  return [...document.querySelectorAll<HTMLElement>(`[data-tour="${target}"]`)].find((el) => el.getClientRects().length > 0);
}

/** The element's box with room around it, kept on screen so the whole outline shows. */
const boxOf = (el: Element): Box => {
  const r = el.getBoundingClientRect();
  const x = Math.max(1, r.left - PAD);
  const y = Math.max(1, r.top - PAD);
  return { x, y, w: Math.min(window.innerWidth - 1, r.right + PAD) - x, h: Math.min(window.innerHeight - 1, r.bottom + PAD) - y };
};

/** Beside the anchor (right, left, below, above) where the card covers it least; inside it only when every side would
 *  (the canvas), and in the middle without one. */
function place(anchor: Box | undefined, card: { w: number; h: number }): { left: number; top: number } {
  const W = window.innerWidth;
  const H = window.innerHeight;
  const clamp = (left: number, top: number) => ({ left: Math.max(EDGE, Math.min(left, W - card.w - EDGE)), top: Math.max(EDGE, Math.min(top, H - card.h - EDGE)) });
  if (!anchor) return clamp((W - card.w) / 2, (H - card.h) / 2);
  const midY = anchor.y + anchor.h / 2 - card.h / 2;
  const midX = anchor.x + anchor.w / 2 - card.w / 2;
  const sides = [clamp(anchor.x + anchor.w + GAP, midY), clamp(anchor.x - GAP - card.w, midY), clamp(midX, anchor.y + anchor.h + GAP), clamp(midX, anchor.y - GAP - card.h)];
  const covers = (p: { left: number; top: number }) =>
    Math.max(0, Math.min(p.left + card.w, anchor.x + anchor.w) - Math.max(p.left, anchor.x)) * Math.max(0, Math.min(p.top + card.h, anchor.y + anchor.h) - Math.max(p.top, anchor.y));
  const best = sides.reduce((a, b) => (covers(b) < covers(a) ? b : a));
  return covers(best) > card.w * card.h * 0.3 ? clamp(anchor.x + GAP * 2, anchor.y + anchor.h - card.h - GAP * 2) : best;
}

export function TourHost({ onConnect }: { onConnect(): void }) {
  const shell = useShell();
  const state = useOnboarding();
  const tour = state?.tour;
  const at = tour && typeof tour === 'object' ? tour.at : undefined;
  const [stops, setStops] = useState<TourStop[]>();
  const [holes, setHoles] = useState<Box[]>([]);
  const [anchors, setAnchors] = useState<Box[]>([]);
  const outline = useMemo(() => outlinePath(holes), [holes]);
  const [pos, setPos] = useState<{ left: number; top: number }>();
  const card = useRef<HTMLElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const wheel = useWheelMode();

  // The stops for this person and page, fixed while the tour runs (so a page change can't shift them)
  useEffect(() => {
    if (at === undefined) {
      setStops(undefined);
      return;
    }
    if (stops) return;
    // On a canvas page, wait for the canvas: its stops count too (a reload resumes at the same one)
    if (location.pathname.startsWith('/c/') && !shell.ctx.canvas) return;
    savePanel(shell.frame);
    setStops(TOUR_STOPS.filter((s) => !s.canvas || !!shell.ctx.canvas));
  }, [at, stops, shell]);

  // The stop on screen trails `at`: fade out, switch, settle, fade in
  const [shownAt, setShownAt] = useState(at);
  const [phase, setPhase] = useState<'in' | 'out'>('in');
  useEffect(() => {
    if (at === shownAt) return;
    if (at === undefined || shownAt === undefined || !stops) {
      setShownAt(at);
      return;
    }
    setPhase('out');
    const t = setTimeout(() => setShownAt(at), FADE_OUT);
    return () => clearTimeout(t);
  }, [at, shownAt, stops]);
  useEffect(() => {
    if (phase === 'in' || shownAt !== at) return;
    const t = setTimeout(() => setPhase('in'), SETTLE);
    return () => clearTimeout(t);
  }, [phase, shownAt, at]);

  const stop = stops && shownAt !== undefined ? stops[shownAt] : undefined;
  const atEnd = !!stops && shownAt !== undefined && shownAt >= stops.length;

  // The panel opens at its stop's tab and closes otherwise, so the part shows on its own
  useEffect(() => {
    if (!stops || shownAt === undefined) return;
    if (stop?.panel) shell.openPanel(stop.panel);
    else shell.closePanel();
    if (stop?.assistant) shell.openAssistant();
    else shell.closeAssistant();
    setTourMenu(stop?.menu ? { menu: stop.menu, item: stop.menuItem } : undefined);
    announce(stop ? `${stop.title}. ${stop.text}` : `${TOUR_END.title}. ${TOUR_END.text}`);
    next.current?.focus();
  }, [stops, shownAt]); // eslint-disable-line react-hooks/exhaustive-deps

  // The menu closes with the tour (ended, done, or this page gone)
  useEffect(() => {
    if (at === undefined) setTourMenu(undefined);
  }, [at]);
  useEffect(() => () => setTourMenu(undefined), []);

  // Where the parts are now (the panel slides in, the page can resize); again as it fades in
  useEffect(() => {
    if (!stops || shownAt === undefined) return;
    const measure = () => {
      const found: Box[] = [];
      if (stop) {
        for (const t of stop.targets) {
          const el = find(t);
          if (el) found.push(boxOf(el));
        }
        const panel = stop.panel && document.querySelector('[data-panel]');
        if (panel && panel.getClientRects().length) found.push(boxOf(panel));
        const menu = stop.menu && document.querySelector(`[data-tour-menu="${stop.menu}"]`);
        if (menu && menu.getClientRects().length) found.push(boxOf(menu));
      }
      setAnchors((was) => (JSON.stringify(was) === JSON.stringify(found) ? was : found));
      const joined = bridgeBoxes(snapBoxes(found));
      setHoles((was) => (JSON.stringify(was) === JSON.stringify(joined) ? was : joined));
    };
    measure();
    const t = setInterval(measure, 120);
    return () => clearInterval(t);
  }, [stops, shownAt, stop, phase]);

  useLayoutEffect(() => {
    const el = card.current;
    if (!el) return;
    const anchor = stop?.panel || stop?.menu ? (anchors.at(-1) ?? anchors[0]) : anchors[0];
    const p = place(anchor, { w: el.offsetWidth, h: el.offsetHeight });
    setPos((was) => (was && was.left === p.left && was.top === p.top ? was : p));
  }, [anchors, stop, atEnd]);

  const finish = (how: 'done' | 'ended') => {
    const shown = (stops ?? []).slice(0, how === 'done' ? undefined : (at ?? 0) + 1);
    for (const s of shown) {
      for (const tip of TOUR_TIPS[s.id] ?? []) seenTip(tip);
    }
    if (how === 'done') markStep('tour');
    restorePanel(shell);
    setTour(how);
  };
  const go = (to: number) => setTour({ at: Math.max(0, Math.min(to, stops?.length ?? 0)) });

  // → next, ← back, Esc ends; not while a dialog (Connect AI) is up
  useEffect(() => {
    if (at === undefined || !stops) return;
    const key = (e: KeyboardEvent) => {
      if (dialogOpen()) return;
      if (e.key === 'ArrowRight') go(at + 1);
      else if (e.key === 'ArrowLeft') go(at - 1);
      else if (e.key === 'Escape') finish('ended');
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  });

  if (at === undefined || !stops) return null;
  const total = stops.length;
  const title = stop?.title ?? TOUR_END.title;
  return createPortal(
    <div className="tour-layer" data-phase={phase} onPointerDown={(e) => !card.current?.contains(e.target as Node) && e.preventDefault()}>
      <svg className="tour-shade" aria-hidden>
        <defs>
          <mask id="tour-holes">
            <rect width="100%" height="100%" fill="white" />
            {outline && <path className="tour-lit" d={outline} fill="black" fillRule="evenodd" />}
          </mask>
        </defs>
        <rect className="tour-dim" width="100%" height="100%" mask="url(#tour-holes)" />
        {outline && (
          <g className="tour-lit">
            <path className="tour-glow" d={outline} />
            <path className="tour-ring" d={outline} />
          </g>
        )}
      </svg>
      <section ref={card} className="tour-card" role="dialog" aria-modal="true" aria-labelledby="tour-title" style={pos ?? { left: '50%', top: '50%', transform: 'translate(-50%, -50%)' }}>
        <div className="tour-body">
          <h2 id="tour-title">{title}</h2>
          <p>{stop?.text ?? TOUR_END.text}</p>
          {stop?.abilities && (
            <ul className="tour-abilities">
              {AGENT_ABILITIES.map((a) => (
                <li key={a.tour}>{a.tour}</li>
              ))}
            </ul>
          )}
          {stop?.action === 'ai' && (
            <button type="button" className="btn small" onClick={onConnect}>Connect AI</button>
          )}
          {stop?.action === 'wheel' && (
            <div className="tour-wheel">
              <span className="small">You move around with</span>
              <div className="segmented" role="group" aria-label="You move around with">
                <button type="button" className={wheel === 'pan' ? 'is-on' : undefined} aria-pressed={wheel === 'pan'} onClick={() => setWheelMode('pan')}>
                  A trackpad
                </button>
                <button type="button" className={wheel === 'zoom' ? 'is-on' : undefined} aria-pressed={wheel === 'zoom'} onClick={() => setWheelMode('zoom')}>
                  A mouse
                </button>
              </div>
              <span className="muted small">{wheel === 'pan' ? 'Two fingers pan, pinch zooms.' : 'The wheel zooms; drag with the right button to pan.'} Personalize, in the Lanka menu, changes it later.</span>
            </div>
          )}
          {stop?.action === 'hosting' && (
            <button
              type="button"
              className="btn small"
              onClick={() => {
                navigate('/settings');
                go((at ?? 0) + 1);
              }}
            >
              Open Settings
            </button>
          )}
        </div>
        <footer className="tour-foot">
          <button type="button" className="btn small ghost" onClick={() => finish('ended')}>
            End tour
          </button>
          {!atEnd && (
            <span className="muted small" aria-live="off">
              {(shownAt ?? 0) + 1} of {total}
            </span>
          )}
          <button type="button" className="btn small" onClick={() => go(at - 1)} disabled={at === 0}>
            Back
          </button>
          <button ref={next} type="button" className="btn small primary" onClick={() => (atEnd ? finish('done') : go(at + 1))}>
            {atEnd ? 'Done' : 'Next'}
          </button>
        </footer>
      </section>
    </div>,
    document.body,
  );
}
