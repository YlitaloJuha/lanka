// Items and the code on the open canvas (G4b): pull requests tied to tracked items and linking to notes, from the Git
// board's cache. Fresh when the board changes (the `repo` event) and a moment after the canvas does.

import { createContext, useContext, useEffect, useState } from 'react';
import type * as Y from 'yjs';
import { nodesMap, type CanvasCode, type ItemCode } from '@lanka/core';
import { api } from '../api.ts';
import { onHint } from '../data/me.ts';

const EMPTY: CanvasCode = { items: {}, notes: {} };

export const CodeContext = createContext<CanvasCode>(EMPTY);

export function useCanvasCode(canvasId: string, doc: Y.Doc, enabled: boolean): CanvasCode {
  const [code, setCode] = useState<CanvasCode>(EMPTY);
  useEffect(() => {
    if (!enabled) return void setCode(EMPTY);
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Unchanged answers keep the same object, so the notes reading it don't all re-render
    const load = () => void api.canvasCode(canvasId).then((next) => setCode((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next)), () => {});
    // The server indexes a canvas after it saves (about a second)
    const soon = (ms = 1800) => {
      clearTimeout(timer);
      timer = setTimeout(load, ms);
    };
    load();
    const nm = nodesMap(doc);
    const onDoc = () => soon();
    nm.observeDeep(onDoc);
    const off = onHint('repo', () => soon(300));
    return () => {
      clearTimeout(timer);
      nm.unobserveDeep(onDoc);
      off();
    };
  }, [canvasId, doc, enabled]);
  return code;
}

/** A note's pull requests: its own (when tracked), else the ones linking to it. */
export function useNoteCode(nodeId: string): ItemCode | undefined {
  const code = useContext(CodeContext);
  const own = code.items[`${nodeId}/`];
  if (own) return own;
  const mentions = code.notes[nodeId];
  return mentions?.length ? { pulls: mentions, drift: [] } : undefined;
}
