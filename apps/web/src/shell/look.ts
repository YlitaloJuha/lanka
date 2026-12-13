// A personal look: an accent colour and surface tones, as CSS tokens on <html> and, for a colour per part, a stylesheet of its
// own, in the colours of the theme showing now (applyTheme calls it), and the canvas's pattern, which the canvas reads. Lanka's
// own look sets nothing, so styles.css stays the one source of the default. This browser's copy; look-sync.ts keeps it with the account.

import { useSyncExternalStore } from 'react';
import { cleanLook, type LookChoices, type LookPart } from '@lanka/core';
import { lookChange, lookLive } from '../motion.ts';
import { ACCENTS, BLACK, LOOK_TOKENS, accentTokens, glowLayers, grainLayer, partRules, surfaceTone } from './look-colours.ts';

export type Look = Omit<LookChoices, 'theme'>;

const KEY = 'lanka.look';
const STYLE_ID = 'lk-look-parts';
const NONE: Look = {};
const listeners = new Set<() => void>();
let cached: { raw: string | null; look: Look } | undefined;

export function readLook(): Look {
  const raw = localStorage.getItem(KEY);
  if (cached?.raw === raw) return cached.look;
  let look: Look = NONE;
  try {
    const { theme: _theme, ...clean } = cleanLook(JSON.parse(raw ?? '{}'));
    look = clean;
  } catch {
    // Not ours: Lanka's own look
  }
  cached = { raw, look };
  return look;
}

function applyParts(css: string) {
  const had = document.getElementById(STYLE_ID);
  if (!css) return had?.remove();
  const style = had ?? document.head.appendChild(Object.assign(document.createElement('style'), { id: STYLE_ID }));
  if (style.textContent !== css) style.textContent = css;
}

export function applyLook(look: Look = readLook()) {
  const root = document.documentElement;
  for (const k of LOOK_TOKENS) root.style.removeProperty(k);
  // The Black theme has surfaces of its own
  const black = !!root.dataset.black;
  const tone = black ? BLACK : surfaceTone(look);
  const lanka = (!look.accent || look.accent === ACCENTS[0].hex) && !tone?.['--frame-bg'] && !look.glow;
  const side = root.dataset.theme === 'dark' ? 1 : 0;
  for (const [k, values] of Object.entries({ ...tone, ...(lanka ? {} : accentTokens(look.accent ?? ACCENTS[0].hex, tone, look.glow)) })) root.style.setProperty(k, values[side]);
  if (look.glow) root.style.setProperty('--frame-glows', glowLayers(look.glow, side));
  if (look.opacity) root.style.setProperty('--look-opacity', `${look.opacity}%`);
  if (look.grain !== undefined) root.style.setProperty('--frame-grain', look.grain ? grainLayer(look.grain) : 'none');
  if (look.canvasGrain) root.style.setProperty('--canvas-grain', grainLayer(look.canvasGrain));
  applyParts(black ? '' : partRules(look, side));
}

/** Writes this browser's copy. */
export function storeLook(look: Look) {
  const { theme: _theme, ...clean } = cleanLook(look);
  if (Object.keys(clean).length) localStorage.setItem(KEY, JSON.stringify(clean));
  else localStorage.removeItem(KEY);
}

export const lookListeners = () => listeners.forEach((l) => l());

const edits = new Set<() => void>();
/** The person changed their look here. */
export function onLookEdited(fn: () => void) {
  edits.add(fn);
  return () => void edits.delete(fn);
}
export const lookEdited = () => edits.forEach((e) => e());

function save(look: Look) {
  storeLook(look);
  lookEdited();
  lookChange(() => {
    applyLook(readLook());
    lookListeners();
  });
}

/** A change that follows a drag: applied at once, with no fade. */
export function setLookLive(patch: { [K in keyof Look]: Look[K] | undefined }) {
  storeLook({ ...readLook(), ...patch } as Look);
  lookEdited();
  lookLive(() => {
    applyLook(readLook());
    lookListeners();
  });
}
export const setLook = (patch: { [K in keyof Look]: Look[K] | undefined }) => save({ ...readLook(), ...patch } as Look);
export const resetLook = () => save({});
/** One part's colour; none takes the surfaces. */
export const setPart = (part: LookPart, value: string | undefined) => setLook({ parts: { ...readLook().parts, [part]: value } });

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export const useLook = () => useSyncExternalStore(subscribe, readLook, () => NONE);
