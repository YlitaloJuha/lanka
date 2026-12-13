// What a shape's lens shows of the canvas inside: asked of the server in batches, refreshed when that canvas changes.

import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { OUTLINES_MAX, type CanvasOutline } from '@lanka/core';
import { api } from '../api.ts';
import { onHint } from '../data/me.ts';

const KEEP_MS = 5 * 60_000;
const RETRY_MS = 15_000;
const known = new Map<string, { at: number; outline: CanvasOutline }>();
const wanted = new Set<string>();
const missed = new Set<string>();
const subscribers = new Set<() => void>();
let version = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let listening = false;

async function ask() {
  timer = undefined;
  const ids = [...wanted].slice(0, OUTLINES_MAX);
  for (const id of ids) wanted.delete(id);
  if (wanted.size) timer = setTimeout(() => void ask(), 0);
  let changed = false;
  try {
    const { outlines } = await api.canvasOutlines(ids);
    const at = Date.now();
    for (const id of ids) {
      const outline = outlines.find((o) => o.id === id) ?? ({ id, state: 'locked' } as const);
      // Someone typing inside changes nothing a lens shows, most of the time: no repaint then
      if (JSON.stringify(known.get(id)?.outline) !== JSON.stringify(outline)) changed = true;
      known.set(id, { at, outline });
    }
  } catch {
    // Offline or signed out: the lens keeps what it showed, and asks again
    for (const id of ids) missed.add(id);
    setTimeout(retry, RETRY_MS);
    return;
  }
  if (!changed) return;
  version++;
  for (const fn of subscribers) fn();
}

const retry = () => {
  for (const id of missed) want(id);
  missed.clear();
};

const want = (id: string) => {
  wanted.add(id);
  timer ??= setTimeout(() => void ask(), 30);
};

/** Asks again for a canvas a lens shows (it may have just been made, filled or taken away). */
export function refreshOutline(id: string) {
  if (known.has(id)) want(id);
}

function listen() {
  if (listening) return;
  listening = true;
  onHint('outline', (data) => refreshOutline((data as { canvasId: string }).canvasId));
  // Sharing changes what a lens may show, and it comes as a change to the list
  onHint('library', () => {
    for (const id of known.keys()) want(id);
  });
  window.addEventListener('focus', () => {
    retry();
    const now = Date.now();
    for (const [id, hit] of known) if (now - hit.at > KEEP_MS / 5) want(id);
  });
}

const subscribe = (fn: () => void) => {
  listen();
  subscribers.add(fn);
  return () => void subscribers.delete(fn);
};

/** The outlines of these canvases, as far as the server has said. */
export function useOutlines(ids: readonly string[]): ReadonlyMap<string, CanvasOutline> {
  const v = useSyncExternalStore(subscribe, () => version, () => version);
  const key = ids.join(',');
  useEffect(() => {
    const now = Date.now();
    for (const id of key ? key.split(',') : []) {
      const hit = known.get(id);
      if (!hit || now - hit.at > KEEP_MS) want(id);
    }
  }, [key, v]);
  return useMemo(() => new Map((key ? key.split(',') : []).flatMap((id) => (known.has(id) ? [[id, known.get(id)!.outline] as const] : []))), [key, v]); // eslint-disable-line react-hooks/exhaustive-deps
}
