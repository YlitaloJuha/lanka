// Between a note's editor and the canvas's right-click menu, so the canvas's chunk needs no CodeMirror.

import { useSyncExternalStore } from 'react';
import type { NoteQuote } from '@lanka/core';

/** What the menu may do in an open editor. */
export interface EditorTarget {
  x: number;
  y: number;
  nodeId: string;
  /** The page is being edited here (not just shown). */
  editing: boolean;
  /** The selected words; empty with only a cursor. */
  words: string;
  /** The words as a comment quotes them, when they are words a reader sees. */
  quote?: NoteQuote;
  /** Highlighted words right-clicked with nothing selected: where they are in the page's Markdown. */
  marked?: { from: number; to: number };
  /** The page's Markdown and the selection as they are now. */
  source(): { text: string; start: number; end: number };
  /** The page's new Markdown, as one step of the editor's undo. */
  put(next: string): void;
  cut(): void;
  copy(): void;
  paste(): void;
  /** Focus back in the editor. */
  refocus(): void;
}

let target: EditorTarget | undefined;
const listeners = new Set<() => void>();
const tell = (t: EditorTarget | undefined) => {
  target = t;
  for (const l of listeners) l();
};

export const showEditorMenu = (t: EditorTarget) => tell(t);
export const closeEditorMenu = () => tell(undefined);
export const useEditorMenu = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => target,
  );

/** The smallest change from one text to another. */
export function changeBetween(a: string, b: string): { from: number; to: number; insert: string } {
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let s = 0;
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  return { from: p, to: a.length - s, insert: b.slice(p, b.length - s) };
}
