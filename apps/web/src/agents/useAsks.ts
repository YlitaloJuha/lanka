// My asks across canvases: ask threads in the project docs, live as the docs change.

import { projectDocName, threadView, threadsOf, type MyAsk } from '@lanka/core';
import { docOf, isSynced } from '../data/docs.ts';
import { currentPerson, personIn, useLibrary } from '../data/library.ts';
import { useStable } from '../data/project.ts';

export type AskState = 'waiting' | 'working' | 'answered' | 'resolved';

export const askState = (t: MyAsk): AskState => (t.resolvedAt ? 'resolved' : t.ask.state === 'answered' ? 'answered' : t.ask.pickedUp ? 'working' : 'waiting');

export const lastAt = (t: MyAsk) => t.comments.at(-1)?.at ?? '';

/** Open first, then resolved; newest first within each. */
const order = (a: MyAsk, b: MyAsk) => Number(!!a.resolvedAt) - Number(!!b.resolvedAt) || lastAt(b).localeCompare(lastAt(a));

/** My asks, from the project docs: threads I addressed to one of my agents, on canvases I can open. */
export function useAsks(enabled: boolean) {
  const { canvases, projects } = useLibrary();
  const me = currentPerson()?.id;
  const titles = new Map(canvases.map((c) => [c.id, c.title]));
  const mine: MyAsk[] = [];
  if (enabled && me)
    for (const p of projects) {
      const name = projectDocName(p.id);
      const doc = isSynced(name) ? docOf(name) : undefined;
      if (!doc) continue;
      for (const t of threadsOf(doc)) {
        const root = t.comments[0];
        if (!t.ask || !root || root.by !== personIn(p.id)?.id || root.agent || !titles.has(t.canvasId)) continue;
        mine.push({ ...(threadView(t) as MyAsk), canvasTitle: titles.get(t.canvasId)! });
      }
    }
  const asks = useStable(enabled ? mine.sort(order) : undefined);
  return { asks, error: undefined as string | undefined, reload: () => {} };
}
