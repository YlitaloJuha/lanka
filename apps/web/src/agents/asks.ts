// Between the canvas and the Agents composer (the Agents panel): the area an ask is about, picking one on the canvas,
// and showing an ask's area once its canvas is open.

import { useSyncExternalStore } from 'react';
import type { CanvasArea } from '@lanka/core';

interface State {
  /** The area the composer asks about; none means what the canvas shows. */
  draft?: { canvasId: string; area: CanvasArea };
  /** The composer is on screen: its area shows on the canvas. */
  composing: boolean;
  /** The canvas shows the area picker. */
  picking?: string;
  /** An area to show once that canvas is open. */
  show?: { canvasId: string; area: CanvasArea };
  /** Bumped when something asks for the composer (the selection bar). */
  compose: number;
  /** Words waiting for the chat: sent as they are, or left in its composer. */
  queued?: { canvasId: string; area: CanvasArea; text: string; send: boolean };
}

let state: State = { composing: false, compose: 0 };
const listeners = new Set<() => void>();
const set = (patch: Partial<State>) => {
  state = { ...state, ...patch };
  for (const l of listeners) l();
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export const useAsking = () => useSyncExternalStore(subscribe, () => state);

/** The open canvas: its visible area with the notes in it, and pictures of parts of it (set by the canvas). */
let viewArea: { canvasId: string; get(): CanvasArea; shown(): boolean; draw(area: CanvasArea): Promise<Blob> } | undefined;
export const setViewArea = (v: typeof viewArea) => {
  viewArea = v;
};
export const areaInView = (canvasId: string) => (viewArea?.canvasId === canvasId ? viewArea.get() : undefined);
/** The open canvas is on screen (not hidden behind a maximized window), so it can be drawn. */
export const canvasShown = (canvasId: string) => viewArea?.canvasId === canvasId && viewArea.shown();
/** A picture of part of the open canvas, as it looks now. */
export const drawArea = (canvasId: string, area: CanvasArea): Promise<Blob> =>
  viewArea?.canvasId === canvasId ? viewArea.draw(area) : Promise.reject(new Error('Open the canvas first'));

export const asking = {
  /** The selection bar: open the composer about this area. */
  about(canvasId: string, area: CanvasArea) {
    set({ draft: { canvasId, area }, picking: undefined, compose: state.compose + 1 });
  },
  /** The right-click menu: the chat, with this focus, and these words sent or waiting in its composer. */
  ask(canvasId: string, area: CanvasArea, text: string, send: boolean) {
    set({ draft: { canvasId, area }, queued: { canvasId, area, text, send }, picking: undefined, compose: state.compose + 1 });
  },
  /** The waiting words, once: for the chat that takes them. */
  takeQueued() {
    const { queued } = state;
    if (queued) set({ queued: undefined });
    return queued;
  },
  pick(canvasId: string) {
    set({ picking: canvasId });
  },
  picked(canvasId: string, area: CanvasArea) {
    set({ draft: { canvasId, area }, picking: undefined });
  },
  cancelPick() {
    set({ picking: undefined });
  },
  clear() {
    set({ draft: undefined, picking: undefined });
  },
  composing(on: boolean) {
    if (state.composing !== on) set({ composing: on, ...(on ? {} : { picking: undefined }) });
  },
  show(canvasId: string, area: CanvasArea) {
    set({ show: { canvasId, area } });
  },
  shown() {
    set({ show: undefined });
  },
};
