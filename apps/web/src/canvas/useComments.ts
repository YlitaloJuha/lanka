// Comment threads of the open canvas, read from its project's doc (they change live; nothing to fetch).

import { useMemo } from 'react';
import type { HocuspocusProvider } from '@hocuspocus/provider';
import { canvasThreads, type CommentThread } from '@lanka/core';
import { useCanvasProjectDoc, useStable } from '../data/project.ts';
import type { QuoteMark } from '../editor/useNoteQuotes.ts';

const NONE: CommentThread[] = [];
const reload = () => {};

export function useComments(canvasId: string, _provider?: HocuspocusProvider) {
  const doc = useCanvasProjectDoc(canvasId);
  const threads = useStable(doc ? canvasThreads(doc, canvasId) : NONE);

  /** Comments in open threads, per note (an ask counts on every note in its area). */
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of threads) {
      if (t.resolvedAt) continue;
      const n = t.comments.filter((c) => !c.deleted).length;
      for (const id of notesOf(t)) m.set(id, (m.get(id) ?? 0) + n);
    }
    return m;
  }, [threads]);

  /** Open threads' quotes, per note. */
  const quotes = useMemo(() => {
    const m = new Map<string, QuoteMark[]>();
    for (const t of threads) if (t.quote && t.nodeId && !t.resolvedAt) m.set(t.nodeId, [...(m.get(t.nodeId) ?? []), { thread: t.id, quote: t.quote }]);
    return m;
  }, [threads]);

  return { threads, counts, quotes, reload };
}

/** The notes a thread is about: the note it hangs on, plus every note in an ask's area. */
export const notesOf = (t: CommentThread): string[] => [...new Set([t.nodeId, ...(t.ask?.area?.nodeIds ?? [])].filter(Boolean))];
