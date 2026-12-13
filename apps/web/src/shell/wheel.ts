// The scroll wheel on a canvas (per browser, Personalize): pans, for trackpads, or zooms, for mice.
// Pinch and Ctrl + wheel zoom either way; right-drag pans either way.

import { useSyncExternalStore } from 'react';

export const WHEEL_MODES = [
  { id: 'pan', label: 'Pans (trackpad)' },
  { id: 'zoom', label: 'Zooms (mouse)' },
] as const;
export type WheelMode = (typeof WHEEL_MODES)[number]['id'];

const KEY = 'lanka.wheel';
const listeners = new Set<() => void>();

export const wheelMode = (): WheelMode => (localStorage.getItem(KEY) === 'zoom' ? 'zoom' : 'pan');

export function setWheelMode(mode: WheelMode) {
  localStorage.setItem(KEY, mode);
  listeners.forEach((l) => l());
}

export const useWheelMode = () =>
  useSyncExternalStore(
    (fn) => (listeners.add(fn), () => void listeners.delete(fn)),
    wheelMode,
    (): WheelMode => 'pan',
  );
