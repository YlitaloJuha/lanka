// What changed on the open canvas since you last looked: the list (fresh every 30 s, and when the canvas's count moves),
// the time it starts from, the overlay switch, new shapes inside diagrams, and the visit rule for your mark: the list
// stays put while you are here; leaving after 10 s in view counts what you were shown as seen, and Mark seen counts at
// once.

import { createContext, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type * as Y from 'yjs';
import { addedShapes, nodeText, type CanvasChange, type CanvasChanges } from '@lanka/core';
import { refreshBadges, useBadges } from '../notifications/badges.ts';
import { markCanvasSeen } from '../data/me.ts';
import { api } from '../api.ts';
import { announce } from '../ui/announce.ts';

/** Since you last looked, today, the last 7 days, or a day you pick. */
export type SinceMode = 'seen' | 'today' | 'week' | 'date';

/** Time in view before leaving counts as having seen the changes. */
export const SEEN_AFTER_MS = 10_000;
const REFRESH_MS = 30_000;

export interface ChangesApi {
  data?: CanvasChanges;
  error?: string;
  mode: SinceMode;
  /** The day picked for `date` (YYYY-MM-DD). */
  day?: string;
  /** Where the list starts; undefined on a first visit. */
  since?: string;
  overlay: boolean;
  setOverlay(on: boolean): void;
  setSince(mode: SinceMode, day?: string): void;
  markSeen(): Promise<void>;
  reload(): void;
  /** The changes of each note, newest first. */
  byNode: Map<string, CanvasChange[]>;
}

const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).toISOString();

function sinceFor(mode: SinceMode, day: string | undefined): string | undefined {
  if (mode === 'today') return midnight(new Date());
  if (mode === 'week') return new Date(Date.now() - 7 * 86_400_000).toISOString();
  if (mode === 'date' && day) {
    const [y, m, d] = day.split('-').map(Number);
    return new Date(y!, (m ?? 1) - 1, d ?? 1).toISOString();
  }
  return undefined;
}

export function useChanges(canvasId: string): ChangesApi {
  const [data, setData] = useState<CanvasChanges>();
  const [error, setError] = useState<string>();
  const [mode, setMode] = useState<SinceMode>('seen');
  const [day, setDay] = useState<string>();
  /** Your mark when you arrived (or pressed Mark seen): 'seen' lists from here for the whole visit. */
  const [base, setBase] = useState<string>();
  const [overlay, setOverlay] = useState(true);
  const start = useMemo(() => sinceFor(mode, day), [mode, day]);
  const since = mode === 'seen' ? base : start;
  const request = useRef(0);
  /** The server's time of the last list in 'seen' mode: what leaving counts as seen. */
  const shownAt = useRef<string>(undefined);

  const load = useCallback(() => {
    // The first call asks the server for your mark (a first visit starts it)
    const id = ++request.current;
    void api.canvasChanges(canvasId, since).then(
      (r) => {
        if (id !== request.current) return;
        setData(r);
        setError(undefined);
        if (mode === 'seen') shownAt.current = r.asOf;
        if (mode === 'seen' && !since) setBase(r.since ?? r.seenAt);
      },
      (e: Error) => {
        if (id === request.current) setError(e.message);
      },
    );
  }, [canvasId, mode, since]);

  useEffect(() => {
    load();
    const timer = setInterval(() => !document.hidden && load(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);
  // Someone changed something here: the server's count for this canvas moved
  const counted = useBadges().canvases[canvasId];
  const latest = useRef(load);
  useEffect(() => {
    latest.current = load;
  }, [load]);
  useEffect(() => {
    if (counted !== undefined) latest.current();
  }, [counted]);

  // The visit rule: time in view adds up; leaving (or hiding the tab) after 10 s moves your mark to the last list shown
  useEffect(() => {
    let shown = 0;
    let from = document.hidden ? 0 : Date.now();
    const leave = () => {
      if (from) shown += Date.now() - from;
      from = 0;
      if (shown >= SEEN_AFTER_MS && shownAt.current) {
        try {
          markCanvasSeen(canvasId, shownAt.current);
        } catch {
          // Not loaded: the next visit counts
        }
        refreshBadges(800);
      }
    };
    const onVisible = () => {
      if (document.hidden) leave();
      else from = Date.now();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('pagehide', leave);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('pagehide', leave);
      leave();
    };
  }, [canvasId]);

  const markSeen = useCallback(async () => {
    try {
      const seenAt = markCanvasSeen(canvasId);
      refreshBadges(0);
      setMode('seen');
      setBase(seenAt);
      announce('Marked as seen');
    } catch (e) {
      setError((e as Error).message);
    }
  }, [canvasId]);

  const setSince = useCallback((m: SinceMode, d?: string) => {
    setMode(m);
    if (d) setDay(d);
  }, []);

  const byNode = useMemo(() => {
    const m = new Map<string, CanvasChange[]>();
    for (const c of data?.changes ?? []) m.set(c.nodeId, [...(m.get(c.nodeId) ?? []), c]);
    return m;
  }, [data]);

  return useMemo(
    () => ({ data, error, mode, day, since, overlay, setOverlay, setSince, markSeen, reload: load, byNode }),
    [data, error, mode, day, since, overlay, setSince, markSeen, load, byNode],
  );
}

// --- New shapes inside diagrams ---

/** Shape ids each diagram gained since then, by note and diagram number; for the diagram painter. */
export type NewShapes = (nodeId: string, diagram: number) => Set<string> | undefined;
export const NewShapesContext = createContext<NewShapes | undefined>(undefined);

/** For notes whose diagrams changed: their text then (the version you last saw) against now. */
export function useNewShapes(canvasId: string, doc: Y.Doc, changes: ChangesApi, me: string): NewShapes | undefined {
  const [marks, setMarks] = useState(new Map<string, Map<number, Set<string>>>());
  const since = changes.since;
  const notes = useMemo(
    () => [...changes.byNode.entries()].filter(([, list]) => list.some((c) => c.kind === 'edited' && c.flags.includes('architecture'))).map(([id]) => id),
    [changes.byNode],
  );
  const key = notes.join(',');
  useEffect(() => {
    if (!since || !notes.length) return void setMarks(new Map());
    let live = true;
    void Promise.all(
      notes.map(async (nodeId) => {
        const then = await textAt(canvasId, nodeId, since, me);
        const now = nodeText(doc, nodeId)?.text;
        return [nodeId, then === undefined || now === undefined ? new Map() : new Map([...addedShapes(then, now)].map(([no, ids]) => [no, new Set(ids)]))] as const;
      }),
    ).then((list) => live && setMarks(new Map(list)), () => {});
    return () => {
      live = false;
    };
  }, [canvasId, doc, since, key, me]); // eslint-disable-line react-hooks/exhaustive-deps
  return useMemo(() => (changes.overlay ? (nodeId: string, no: number) => marks.get(nodeId)?.get(no) : undefined), [marks, changes.overlay]);
}


/**
 * A note's text as of `since` (as the server reckons it): its last version then, the text from before history began,
 * or, for a note you made since then, what you wrote before anyone else.
 */
export async function textAt(canvasId: string, nodeId: string, since: string, me?: string): Promise<string | undefined> {
  const { versions } = await api.history(canvasId, nodeId);
  const oldestFirst = [...versions].reverse();
  const real = oldestFirst.filter((x) => x.source !== 'base');
  const firstTheirs = real.findIndex((x) => x.userId !== me);
  const v = versions.find((x) => x.at <= since) ?? (oldestFirst[0]?.source === 'base' ? oldestFirst[0] : firstTheirs > 0 ? real[firstTheirs - 1] : undefined);
  return v ? (await api.version(canvasId, nodeId, v.seq)).text : undefined;
}

// --- Show diff: the Changes tab asks History to compare with what you last saw ---

let compare: { nodeId: string; since: string } | undefined;
const compareSubs = new Set<() => void>();

export function requestCompare(nodeId: string, since: string) {
  compare = { nodeId, since };
  compareSubs.forEach((cb) => cb());
}

export function takeCompare(nodeId: string): string | undefined {
  if (compare?.nodeId !== nodeId) return undefined;
  const { since } = compare;
  compare = undefined;
  return since;
}

export function useCompareRequest(): { nodeId: string; since: string } | undefined {
  return useSyncExternalStore(
    (cb) => (compareSubs.add(cb), () => void compareSubs.delete(cb)),
    () => compare,
  );
}
