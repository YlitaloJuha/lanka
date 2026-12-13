// Links between tracked items: a parent (an epic and its children) and blockers, named by item refs (format.ts
// `trackRef`): `#<shape>` in the same note, `<noteId>` or `<noteId>#<shape>` anywhere. Note ids survive moves between
// canvases, so a ref finds its item on the same canvas first, then on any other canvas given.

import { itemRefParts, type TrackState } from '../canvases/format.ts';

/** What links need to know of an item. No `canvasId`: one canvas alone. */
export interface LinkItem {
  canvasId?: string;
  nodeId: string;
  /** '' for a note, `<diagram>:<id>` for a shape. */
  key: string;
  label: string;
  state?: TrackState;
  parent?: string;
  blockedBy?: string[];
}

export const linkKey = (i: { canvasId?: string; nodeId: string; key: string }) => `${i.canvasId ?? ''}/${i.nodeId}/${i.key}`;

const shapeOf = (key: string) => key.slice(key.indexOf(':') + 1);
const diagramOf = (key: string) => Number(key.slice(0, key.indexOf(':')));

/** The ref Lanka writes for `target` from note `from`: `#<shape>` in the same note, else `<noteId>` or
 *  `<noteId>#<shape>`; the diagram number only when `ambiguous` (another diagram in the note has that id). */
export function itemRefFor(target: { nodeId: string; key: string }, from?: string, ambiguous = false): string {
  if (!target.key) return target.nodeId;
  const shape = ambiguous ? target.key : shapeOf(target.key);
  return `${target.nodeId === from ? '' : target.nodeId}#${shape}`;
}

/** Whether `items` has another shape with `key`'s id in the same note (its ref then names the diagram). */
export const shapeIdShared = (items: { nodeId: string; key: string }[], target: { nodeId: string; key: string }) =>
  !!target.key && items.some((i) => i.nodeId === target.nodeId && i.key && i.key !== target.key && shapeOf(i.key) === shapeOf(target.key));

/** Items by note, to find what refs name. */
export class ItemIndex<T extends LinkItem> {
  private byNode = new Map<string, T[]>();

  constructor(items: Iterable<T>) {
    for (const i of items) {
      const list = this.byNode.get(i.nodeId);
      if (list) list.push(i);
      else this.byNode.set(i.nodeId, [i]);
    }
  }

  /** The item `ref` names, written on `from` (its note and canvas): on the same canvas first, never `from` itself. A
   *  bare word that names no note is read as a shape in the same note. */
  resolve(ref: string, from: { canvasId?: string; nodeId: string; key?: string }): T | undefined {
    const p = itemRefParts(ref);
    if (!p) return undefined;
    let node = p.nodeId ?? from.nodeId;
    let shape = p.shape;
    if (p.nodeId && !p.shape && !this.byNode.has(p.nodeId)) {
      node = from.nodeId;
      shape = p.nodeId;
    }
    const self = (i: T) => (i.canvasId ?? '') === (from.canvasId ?? '') && i.nodeId === from.nodeId && i.key === (from.key ?? '');
    const found = (this.byNode.get(node) ?? []).filter((i) => !self(i) && (shape ? !!i.key && shapeOf(i.key) === shape && (p.diagram === undefined || diagramOf(i.key) === p.diagram) : i.key === ''));
    if (found.length < 2) return found[0];
    const here = (i: T) => ((i.canvasId ?? '') === (from.canvasId ?? '') ? 0 : 1);
    return [...found].sort((a, b) => here(a) - here(b) || (a.key ? diagramOf(a.key) : 0) - (b.key ? diagramOf(b.key) : 0))[0];
  }
}

export interface ItemRelations<T> {
  /** Its parent's ref, and the item when found. */
  parent?: { ref: string; item?: T };
  blockedBy: { ref: string; item?: T }[];
  /** A blocker that is found isn't done (and the item itself isn't). */
  blocked: boolean;
  /** Items whose parent it is. */
  children: T[];
}

/** Each item's parent, blockers and children among `items` (by `linkKey`). */
export function relate<T extends LinkItem>(items: T[], index = new ItemIndex(items)): Map<string, ItemRelations<T>> {
  const out = new Map<string, ItemRelations<T>>();
  const of = (i: T) => {
    const k = linkKey(i);
    let r = out.get(k);
    if (!r) out.set(k, (r = { blockedBy: [], blocked: false, children: [] }));
    return r;
  };
  for (const i of items) {
    const r = of(i);
    if (i.parent) {
      const p = index.resolve(i.parent, i);
      r.parent = { ref: i.parent, ...(p ? { item: p } : {}) };
      if (p) of(p).children.push(i);
    }
    for (const ref of i.blockedBy ?? []) {
      const b = index.resolve(ref, i);
      r.blockedBy.push({ ref, ...(b ? { item: b } : {}) });
      if (b && b.state !== 'done' && i.state !== 'done') r.blocked = true;
    }
  }
  return out;
}

/** Follow reverse blocker links breadth first. A completed dependency still matters when its specification changes. */
export function downstream<T extends LinkItem>(root: T, items: T[], blockers: (item: T) => string[]) {
  const dependents = new Map<string, T[]>();
  for (const item of items) {
    for (const key of blockers(item)) {
      const list = dependents.get(key);
      if (list) list.push(item);
      else dependents.set(key, [item]);
    }
  }
  const seen = new Set([linkKey(root)]);
  const queue = [{ item: root, via: root, depth: 0 }];
  for (const { item: via, depth } of queue) {
    for (const item of dependents.get(linkKey(via)) ?? []) {
      const key = linkKey(item);
      if (seen.has(key)) continue;
      seen.add(key);
      queue.push({ item, via, depth: depth + 1 });
    }
  }
  return queue.slice(1);
}

/** "3 of 5 done": children done and in all. */
export const childProgress = (children: { state?: TrackState }[]) => ({ done: children.filter((c) => c.state === 'done').length, total: children.length });
