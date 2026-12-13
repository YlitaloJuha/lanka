// Spec tracking on the open canvas: its tracked notes and shapes (from the live document), the filters the Tasks
// window offers (kept for this browser session).

import { useSyncExternalStore } from 'react';
import type * as Y from 'yjs';
import { folderDocOfNode, isLate, itemsOf, nodeDisplayTitle, nodesMap, ownerOf, resolvePerson, todayIso, untrackedMarks, type ItemFilter, type Person, type TrackItem } from '@lanka/core';
import { useRepoContext } from '../ui/RepoChip.tsx';

interface CanvasItems {
  items: TrackItem[];
  titles: Map<string, string>;
  /** What the Marked filter lists: items with a mark, and what is highlighted without being an item. */
  marked: TrackItem[];
}

/** One per open canvas, shared by the panel's Tasks and Changes tabs: each note's items and title are kept, and a moment
 *  after the document changes only the notes that changed are read again. */
class ItemsStore {
  state: CanvasItems = { items: [], titles: new Map(), marked: [] };
  private doc: Y.Doc;
  private perNode = new Map<string, { items: TrackItem[]; title: string; marked: TrackItem[] }>();
  private dirty = new Set<string>();
  private everything = true;
  private subs = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(doc: Y.Doc) {
    this.doc = doc;
  }

  subscribe = (cb: () => void) => {
    this.subs.add(cb);
    if (this.subs.size === 1) {
      nodesMap(this.doc).observeDeep(this.changed);
      this.everything = true;
      this.read();
    }
    return () => {
      this.subs.delete(cb);
      if (this.subs.size) return;
      nodesMap(this.doc).unobserveDeep(this.changed);
      clearTimeout(this.timer);
      this.timer = undefined;
    };
  };

  private changed = (events: Y.YEvent<Y.AbstractType<unknown>>[]) => {
    const nm = nodesMap(this.doc);
    for (const e of events) {
      if (e.target === nm) for (const key of e.changes.keys.keys()) this.dirty.add(key);
      else if (e.path.length) this.dirty.add(String(e.path[0]));
    }
    this.timer ??= setTimeout(this.read, 250);
  };

  private read = () => {
    this.timer = undefined;
    const nm = nodesMap(this.doc);
    if (this.everything) this.perNode.clear();
    for (const id of this.everything ? [...nm.keys()] : this.dirty) {
      const node = nm.get(id);
      if (!node) this.perNode.delete(id);
      else {
        const one = folderDocOfNode(this.doc, id);
        const items = itemsOf(one);
        this.perNode.set(id, { items, title: nodeDisplayTitle(node) || 'Untitled', marked: [...items.filter((i) => i.marks), ...untrackedMarks(one, items)] });
      }
    }
    this.everything = false;
    this.dirty.clear();
    const items: TrackItem[] = [];
    const titles = new Map<string, string>();
    const marked: TrackItem[] = [];
    nm.forEach((_n, id) => {
      const one = this.perNode.get(id);
      if (!one) return;
      items.push(...one.items);
      marked.push(...one.marked);
      titles.set(id, one.title);
    });
    this.state = { items, titles, marked };
    this.subs.forEach((cb) => cb());
  };
}

const stores = new WeakMap<Y.Doc, ItemsStore>();

/** The canvas's tracked items, refreshed a moment after the document changes. */
export function useCanvasItems(doc: Y.Doc): CanvasItems {
  let store = stores.get(doc);
  if (!store) stores.set(doc, (store = new ItemsStore(doc)));
  return useSyncExternalStore(store.subscribe, () => store.state);
}

/** The account an item's owner means, when Lanka can tell. */
export const ownerIdOf = (owner: string | undefined, people: Person[]) => ownerOf(owner)?.id ?? resolvePerson(owner, people)?.id;

/** Whether an item shows under a filter (`mine`: owned by `me`; `blocked`: a blocker isn't done, from its links). */
export function inFilter(i: { state?: TrackItem['state']; due?: string; owner?: string; blocked?: boolean; marks?: TrackItem['marks'] }, filter: ItemFilter, me: string, people: Person[], today = todayIso()): boolean {
  switch (filter) {
    case 'mine':
      return ownerIdOf(i.owner, people) === me;
    case 'unassigned':
      return !i.owner && (i.state === 'planned' || i.state === 'in-progress');
    case 'late':
      return isLate(i, today);
    case 'proposals':
      return i.state === 'not-planned';
    case 'blocked':
      return !!i.blocked;
    case 'marked':
      return !!i.marks?.length;
    default:
      return true;
  }
}

export const FILTER_LABELS: Record<ItemFilter, string> = { mine: 'Mine', unassigned: 'Unassigned', late: 'Late', blocked: 'Blocked', marked: 'Marked', proposals: 'Proposals', all: 'All' };
export const FILTER_ORDER: ItemFilter[] = ['mine', 'unassigned', 'late', 'blocked', 'marked', 'proposals', 'all'];

// --- The filter, for this browser session ---

interface View {
  filter: ItemFilter;
  /** A milestone's id, `none` (in none), or '' (any). */
  milestone: string;
  /** Per project: the repo path filtered by. A path means nothing in another project's repo. */
  files: Record<string, string>;
}

let view: View = { filter: 'all', milestone: '', files: {} };
const subs = new Set<() => void>();

export function setFeatureView(patch: Partial<View>) {
  view = { ...view, ...patch };
  subs.forEach((cb) => cb());
}

export function useFeatureView(): View {
  return useSyncExternalStore(
    (cb) => (subs.add(cb), () => void subs.delete(cb)),
    () => view,
  );
}

/** The repo path the window filters by ('': none). Only with a linked repo. */
export function useFileFilter(): [string, (path: string) => void] {
  const { files } = useFeatureView();
  const projectId = useRepoContext()?.projectId;
  return [projectId ? (files[projectId] ?? '') : '', (path) => projectId && setFeatureView({ files: { ...view.files, [projectId]: path } })];
}
