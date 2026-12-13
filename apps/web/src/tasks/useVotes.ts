// Votes on the open canvas's proposals, read from its project's doc and written into it; shared through a context
// with notes, diagram shapes and the panel's Tasks.

import { createContext, useCallback, useContext, useMemo } from 'react';
import type { HocuspocusProvider } from '@hocuspocus/provider';
import { canvasVotes, type ItemVotes } from '@lanka/core';
import { personIn, projectOfCanvas } from '../data/library.ts';
import { setVote, useCanvasProjectDoc, useStable } from '../data/project.ts';
import { announce } from '../ui/announce.ts';

export interface VotesApi {
  /** By `<nodeId>/<key>` (key '' for the note itself). */
  byKey: Map<string, ItemVotes>;
  toggle(nodeId: string, key: string): void;
  /** The first answer came (counts before it are zeros, not news). */
  loaded: boolean;
}

export const VotesContext = createContext<VotesApi | null>(null);

export const voteKey = (nodeId: string, key: string) => `${nodeId}/${key}`;

export function useVotes(canvasId: string, _provider?: HocuspocusProvider): VotesApi {
  const doc = useCanvasProjectDoc(canvasId);
  const me = personIn(projectOfCanvas(canvasId))?.id ?? '';
  const list = useStable(doc ? canvasVotes(doc, canvasId, me) : undefined);
  const byKey = useMemo(() => new Map((list ?? []).map((v) => [voteKey(v.nodeId, v.key), v])), [list]);
  const toggle = useCallback(
    (nodeId: string, key: string) => {
      const mine = !!byKey.get(voteKey(nodeId, key))?.mine;
      try {
        setVote(canvasId, nodeId, key, !mine);
        announce(mine ? 'Vote taken back' : 'Voted');
      } catch (e) {
        announce((e as Error).message);
      }
    },
    [canvasId, byKey],
  );
  const loaded = !!list;
  return useMemo(() => ({ byKey, toggle, loaded }), [byKey, toggle, loaded]);
}

/** One item's votes and a toggle; undefined outside a canvas. */
export function useItemVotes(nodeId: string, key: string): { count: number; mine: boolean; voters: string[]; toggle(): void; ready: boolean } | undefined {
  const api = useContext(VotesContext);
  if (!api) return undefined;
  const v = api.byKey.get(voteKey(nodeId, key));
  return { count: v?.count ?? 0, mine: !!v?.mine, voters: v?.voters.map((x) => x.name) ?? [], toggle: () => api.toggle(nodeId, key), ready: api.loaded };
}

/** "3 votes: Ann, Bea, Cai" (titles and screen readers). */
export const voteSummary = (count: number, voters: string[]) => `${count} vote${count === 1 ? '' : 's'}${voters.length ? `: ${voters.join(', ')}` : ''}`;
