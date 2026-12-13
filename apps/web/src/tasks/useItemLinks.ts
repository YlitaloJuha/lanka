// Parents, blockers and children on the open canvas: its own tracked items (live, from the document) and the items on
// other canvases its refs name or whose parent is here (from the server, on canvases you can open), and each item's
// milestones (its own, else its parent's in the same project). Pickers and Trace load the project's items on demand.

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type * as Y from 'yjs';
import { ItemIndex, findMilestone, itemMilestones, itemRefFor, itemRefParts, linkKey, nodesMap, relate, shapeIdShared, type ItemMilestone, type ItemRelations, type LinkItem, type TrackedItem, type TrackPriority } from '@lanka/core';
import { api } from '../api.ts';
import { useCanvasItems } from './useFeatures.ts';
import { useMilestones } from './useMilestones.ts';

export interface LinkedItem extends LinkItem {
  canvasId: string;
  canvasTitle?: string;
  /** Resolved by the engine for project items. The current canvas uses its live relations. */
  blockerKeys?: string[];
  priority?: TrackPriority;
  labels?: string[];
  /** The milestone names it gives itself, and its project (milestones pass down only within one). */
  milestones?: string[];
  projectId?: string;
}

export interface ItemLinks {
  canvasId: string;
  /** This canvas's items, then the ones elsewhere. */
  items: LinkedItem[];
  index: ItemIndex<LinkedItem>;
  relations: Map<string, ItemRelations<LinkedItem>>;
  /** An item's milestones on this canvas: its own, resolved, and its parent's of a kind it has none of (`via`). */
  milestonesOf(nodeId: string, key?: string): ItemMilestone[] | undefined;
  /** The project's items, once requested. */
  project?: LinkedItem[];
  projectFailed: boolean;
  loadProject(): void;
}

export const ItemLinksContext = createContext<ItemLinks | null>(null);

const REFRESH_MS = 60_000;

export function blockerKeys(i: TrackedItem) {
  return i.blockedBy?.flatMap((b) => b.found && b.canvasId && b.nodeId && b.key !== undefined ? [linkKey({ canvasId: b.canvasId, nodeId: b.nodeId, key: b.key })] : []) ?? [];
}

export function useItemLinksState(canvasId: string, doc: Y.Doc, projectId?: string): ItemLinks {
  const { items } = useCanvasItems(doc);
  const [elsewhere, setElsewhere] = useState<LinkedItem[]>([]);
  const [project, setProject] = useState<LinkedItem[]>();
  const [projectFailed, setProjectFailed] = useState(false);
  const request = useRef(0);
  const defs = useMilestones(projectId).milestones;

  // Notes the refs name that aren't on this canvas
  const nm = nodesMap(doc);
  const outside = [
    ...new Set(
      items.flatMap((i) =>
        [i.parent, ...(i.blockedBy ?? [])].flatMap((ref) => {
          const n = ref ? itemRefParts(ref)?.nodeId : undefined;
          return n && !nm.has(n) ? [n] : [];
        }),
      ),
    ),
  ]
    .sort()
    .join(',');
  const tracked = items.length > 0;
  useEffect(() => {
    if (!tracked) return void setElsewhere([]);
    let gone = false;
    const load = () =>
      void api.canvasLinks(canvasId, outside ? outside.split(',') : []).then(
        (r) => !gone && setElsewhere((now) => (JSON.stringify(now) === JSON.stringify(r.items) ? now : r.items)),
        () => {},
      );
    load();
    const timer = setInterval(() => !document.hidden && load(), REFRESH_MS);
    window.addEventListener('focus', load);
    return () => {
      gone = true;
      clearInterval(timer);
      window.removeEventListener('focus', load);
    };
  }, [canvasId, outside, tracked]);

  const loadProject = useCallback(() => {
    if (!projectId) return;
    const seq = ++request.current;
    void api.projectItems(projectId).then(
      (r) => {
        if (seq !== request.current) return;
        setProjectFailed(false);
        setProject(
          r.items.map((i) => ({
            canvasId: i.canvasId,
            canvasTitle: i.canvasTitle,
            nodeId: i.nodeId,
            key: i.key,
            label: i.label,
            blockerKeys: blockerKeys(i),
            ...(i.state ? { state: i.state } : {}),
            ...(i.priority ? { priority: i.priority } : {}),
            ...(i.labels ? { labels: i.labels } : {}),
          })),
        );
      },
      () => {
        if (seq !== request.current) return;
        setProject(undefined);
        setProjectFailed(true);
      },
    );
  }, [projectId]);

  // Only what links read: a note re-renders when a parent, blocker, state or label changes, not on every keystroke
  const here = items.map((i) => ({
    canvasId,
    nodeId: i.nodeId,
    key: i.key,
    label: i.label,
    ...(i.state ? { state: i.state } : {}),
    ...(i.priority ? { priority: i.priority } : {}),
    ...(i.labels ? { labels: i.labels } : {}),
    ...(i.milestones ? { milestones: i.milestones } : {}),
    ...(i.parent ? { parent: i.parent } : {}),
    ...(i.blockedBy ? { blockedBy: i.blockedBy } : {}),
  }));
  const named = defs.map((m) => ({ id: m.id, name: m.name, kind: m.kind, state: m.state, ...(m.aliases ? { aliases: m.aliases } : {}) }));
  const sig = JSON.stringify([canvasId, projectId, here, elsewhere, project, projectFailed, named]);
  const memo = useRef<{ sig: string; value: ItemLinks }>(undefined);
  if (memo.current?.sig !== sig) {
    const all: LinkedItem[] = [...here, ...elsewhere];
    const index = new ItemIndex(all);
    const relations = relate(all, index);
    const held = itemMilestones<LinkedItem>(all, {
      keyOf: linkKey,
      namesOf: (i) => i.milestones,
      labelOf: (i) => i.label,
      parentOf: (i) => {
        const p = relations.get(linkKey(i))?.parent?.item;
        return p && (p.canvasId === canvasId || (!!projectId && p.projectId === projectId)) ? p : undefined;
      },
      resolve: (name) => findMilestone(named, name),
    });
    const milestonesOf = (nodeId: string, key = '') => held.get(linkKey({ canvasId, nodeId, key }));
    memo.current = { sig, value: { canvasId, items: all, index, relations, milestonesOf, ...(project ? { project } : {}), projectFailed, loadProject } };
  }
  return memo.current.value;
}

/** An item's parent, blockers and children, for an item on the open canvas. */
export function useItemRelations(nodeId: string, key = ''): ItemRelations<LinkedItem> | undefined {
  const links = useContext(ItemLinksContext);
  return links?.relations.get(linkKey({ canvasId: links.canvasId, nodeId, key }));
}

export const useItemLinks = () => useContext(ItemLinksContext);

/** Items a picker offers from `from`: this canvas's, the ones elsewhere and the project's, each once, never `skip`. */
export function pickable(links: ItemLinks, skip: Set<string>): LinkedItem[] {
  const seen = new Set<string>(skip);
  const out: LinkedItem[] = [];
  for (const i of [...links.items, ...(links.project ?? [])]) {
    const k = linkKey(i);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(i);
  }
  return out;
}

/** The ref Lanka writes for `target` from note `from` (undefined for several notes at once: always the full form). */
export function refTo(links: ItemLinks, target: LinkedItem, from?: string): string {
  const same = [...links.items, ...(links.project ?? [])].filter((i) => i.canvasId === target.canvasId);
  return itemRefFor(target, from, shapeIdShared(same, target));
}

/** Labels already in use on this canvas and in the project, most used first. */
export function knownLabels(links: ItemLinks | null): string[] {
  const count = new Map<string, { label: string; n: number }>();
  for (const i of [...(links?.items ?? []), ...(links?.project ?? [])])
    for (const l of i.labels ?? []) {
      const k = l.toLowerCase();
      const now = count.get(k);
      count.set(k, { label: now?.label ?? l, n: (now?.n ?? 0) + 1 });
    }
  return [...count.values()].sort((a, b) => b.n - a.n || a.label.localeCompare(b.label)).map((x) => x.label);
}
