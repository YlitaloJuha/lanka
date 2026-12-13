// Sounds made with WebAudio (no sound files): the notification chime (on unless turned off in the bell) and action
// sounds for state changes (per browser, Lanka menu, off unless turned on).

import { useSyncExternalStore } from 'react';

const KEY = 'lanka.notifySound';
const ACTIONS = 'lanka.actionSounds';

export const soundOn = () => localStorage.getItem(KEY) !== '0';
export const setSound = (on: boolean) => localStorage.setItem(KEY, on ? '1' : '0');

const listeners = new Set<() => void>();
export const actionSoundsOn = () => localStorage.getItem(ACTIONS) === '1';
export function setActionSounds(on: boolean) {
  localStorage.setItem(ACTIONS, on ? '1' : '0');
  listeners.forEach((l) => l());
  if (on) actionSound('done');
}
export const useActionSounds = () =>
  useSyncExternalStore(
    (fn) => (listeners.add(fn), () => void listeners.delete(fn)),
    actionSoundsOn,
    () => false,
  );

let ctx: AudioContext | undefined;

// Browsers only allow sound after the page was clicked or typed in once
if (typeof window !== 'undefined') {
  const unlock = () => {
    ctx ??= new AudioContext();
    void ctx.resume();
  };
  window.addEventListener('pointerdown', unlock, { once: true, capture: true });
  window.addEventListener('keydown', unlock, { once: true, capture: true });
}

/** Soft sine notes: frequency, start (s), length (s). */
function tones(notes: readonly (readonly [number, number, number])[], peak: number) {
  if (typeof AudioContext === 'undefined') return;
  ctx ??= new AudioContext();
  if (ctx.state === 'suspended') void ctx.resume();
  const now = ctx.currentTime;
  for (const [freq, at, length] of notes) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0, now + at);
    gain.gain.linearRampToValueAtTime(peak, now + at + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + at + length);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now + at);
    osc.stop(now + at + length + 0.05);
  }
}

export function jingle(): void {
  // E6 then A6: short, bright, quiet
  if (soundOn())
    tones(
      [
        [1318.5, 0, 0.45],
        [1760, 0.11, 0.45],
      ],
      0.08,
    );
}

/** A state changed by you: a soft tick, or a small rising pair for done. */
export function actionSound(kind: 'state' | 'done'): void {
  if (!actionSoundsOn()) return;
  if (kind === 'done')
    tones(
      [
        [1046.5, 0, 0.3],
        [1568, 0.08, 0.35],
      ],
      0.06,
    );
  else tones([[880, 0, 0.14]], 0.05);
}

/** After a track change: the state's sound, when the change set a state. */
export function stateSound(patch: { state?: string | null }): void {
  if (patch.state !== undefined) actionSound(patch.state === 'done' ? 'done' : 'state');
}
