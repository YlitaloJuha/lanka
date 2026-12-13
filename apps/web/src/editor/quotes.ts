// Quotes in comments on the canvas: the thread shown, the draft quote of a new comment and the one selected note (its
// words select). Notes mark quoted words in their editors (live.ts `setQuoted`).

import { useSyncExternalStore } from 'react';
import type { NoteQuote } from '@lanka/core';

// --- The thread shown: its quote stands out on its note, for a moment or until another ---

let active: string | undefined;
let activeTimer: ReturnType<typeof setTimeout> | undefined;
const activeListeners = new Set<() => void>();

export function showQuote(thread: string | undefined, ms = 2500): void {
  clearTimeout(activeTimer);
  if (thread !== active) {
    active = thread;
    for (const l of activeListeners) l();
  }
  if (thread && ms) activeTimer = setTimeout(() => showQuote(undefined), ms);
}

export const useShownQuote = () =>
  useSyncExternalStore(
    (cb) => {
      activeListeners.add(cb);
      return () => void activeListeners.delete(cb);
    },
    () => active,
  );

// --- The draft: words picked for a new comment ---

export interface QuoteDraft {
  canvasId: string;
  nodeId: string;
  quote: NoteQuote;
}

let draft: QuoteDraft | undefined;
const draftListeners = new Set<() => void>();

export const quoteDraft = {
  get: () => draft,
  set(d: QuoteDraft | undefined) {
    if (d === draft) return;
    draft = d;
    for (const l of draftListeners) l();
  },
  /** Drops the draft, only `canvasId`'s when given. */
  clear(canvasId?: string) {
    if (draft && (!canvasId || draft.canvasId === canvasId)) quoteDraft.set(undefined);
  },
  subscribe(cb: () => void) {
    draftListeners.add(cb);
    return () => void draftListeners.delete(cb);
  },
};

export const useQuoteDraft = () => useSyncExternalStore(quoteDraft.subscribe, quoteDraft.get);

/** The draft's quote when it is on this note. */
export const useNoteDraft = (canvasId: string, nodeId: string) =>
  useSyncExternalStore(quoteDraft.subscribe, () => (draft?.canvasId === canvasId && draft.nodeId === nodeId ? draft.quote : undefined));

// --- The one selected note: dragging in its body selects words; its header still moves it ---

let only: string | undefined;
const onlyListeners = new Set<() => void>();

export function setOnlySelected(id: string | undefined): void {
  if (id === only) return;
  only = id;
  for (const l of onlyListeners) l();
}

const subscribeOnly = (cb: () => void) => {
  onlyListeners.add(cb);
  return () => void onlyListeners.delete(cb);
};

export const useOnlySelected = (id: string) => useSyncExternalStore(subscribeOnly, () => only === id);
