import { downstream, linkKey } from '@lanka/core';
import type { TaskTarget } from '../shell/onboarding.ts';
import type { ItemLinks, LinkedItem } from '../tasks/useItemLinks.ts';

type Edge = { from: string; to: string; depth: number };

/** Shortest distance for labels, all forward branches for drawing the local map. */
export function traceGraph(links: Pick<ItemLinks, 'canvasId' | 'items' | 'relations' | 'project'>, source: TaskTarget) {
  const { canvasId, relations } = links;
  const items = [...links.items.filter((i) => i.canvasId === canvasId), ...links.project?.filter((i) => i.canvasId !== canvasId) ?? []];
  const blockers = (i: LinkedItem) => i.canvasId !== canvasId ? i.blockerKeys ?? []
    : relations.get(linkKey(i))?.blockedBy.flatMap((b) => b.item ? [linkKey(b.item)] : []) ?? [];
  const root = items.find((i) => linkKey(i) === linkKey(source));
  const steps = root ? downstream(root, items, blockers) : [];
  const local = new Map<string, { item: LinkedItem; depth: number }>();
  const edges = new Map<string, Edge>();
  if (root?.canvasId === canvasId) local.set(linkKey(root), { item: root, depth: 0 });
  for (const { item, depth } of steps) {
    if (item.canvasId !== canvasId) continue;
    for (const blocker of blockers(item)) {
      const via = local.get(blocker);
      if (!via || via.depth >= depth || via.item.nodeId === item.nodeId) continue;
      const key = via.item.nodeId + '/' + item.nodeId;
      if (!edges.has(key)) edges.set(key, { from: via.item.nodeId, to: item.nodeId, depth });
    }
    local.set(linkKey(item), { item, depth });
  }
  return { root, steps, local: [...local.values()], edges: [...edges.values()] };
}
