// My tasks in the browser: the items you own (`GET /api/items?filter=mine`), shared by the page and the sidebar's
// badge. Loads once the sidebar shows, on window focus, when someone gives you an item, when a Getting started step
// turns its first task done, when milestones change, and every 30 s while the page is open.

import { useEffect, useSyncExternalStore } from 'react';
import { todayIso, type AppNotification, type TrackState, type TrackedItem } from '@lanka/core';
import { api } from '../api.ts';
import { markStep } from '../shell/onboarding.ts';
import { stateSound } from '../notifications/sound.ts';
import { onHint } from '../data/me.ts';
import type { Badge } from '../shell/types.ts';
import { lateCount } from './group.ts';
import { useNeedsMe } from './useNeedsMe.ts';

export interface TasksState {
  items?: TrackedItem[];
  error?: string;
  /** The last tick, for Undo. */
  undo?: { item: TrackedItem; to: TrackState; expires: number };
}

let state: TasksState = {};
const subs = new Set<() => void>();
const set = (patch: Partial<TasksState>) => {
  state = { ...state, ...patch };
  subs.forEach((cb) => cb());
};

let loading: Promise<void> | undefined;
export function loadTasks(): Promise<void> {
  loading ??= api
    .myItems('mine')
    .then(
      (r) => {
        const undo = state.undo;
        const current = undo && r.items.find((i) => keyOf(i) === keyOf(undo.item));
        set({ items: r.items, error: undefined, undo: current && !current.readOnly && current.state === undo?.to ? undo : undefined });
      },
      (e: Error) => set({ error: e.message }),
    )
    .finally(() => (loading = undefined));
  return loading;
}

export const useMyTasks = () =>
  useSyncExternalStore(
    (cb) => (subs.add(cb), () => void subs.delete(cb)),
    () => state,
  );

const keyOf = (i: TrackedItem) => `${i.canvasId}/${i.nodeId}/${i.key}`;

function put(i: TrackedItem, to: TrackState | undefined) {
  const { state: _old, ...rest } = i;
  const next: TrackedItem = { ...rest, ...(to ? { state: to } : {}), changedAt: new Date().toISOString() };
  set({ items: state.items?.map((x) => (keyOf(x) === keyOf(i) ? next : x)) });
}

async function setState(i: TrackedItem, to: TrackState | undefined, expectedState?: TrackState): Promise<boolean> {
  put(i, to);
  try {
    await api.setItem(i.canvasId, i.nodeId, i.key, { state: to ?? null, expectedState });
    stateSound({ state: to ?? null });
    return true;
  } catch (e) {
    put(i, i.state);
    set({ error: (e as Error).message });
    return false;
  } finally {
    void loadTasks();
  }
}

/** Done straight away (a done one goes back to in progress), with Undo. */
export async function tick(i: TrackedItem): Promise<void> {
  const to: TrackState = i.state === 'done' ? 'in-progress' : 'done';
  set({ undo: undefined, error: undefined });
  if (!(await setState(i, to))) return;
  set({ undo: { item: i, to, expires: Date.now() + 10_000 } });
  markStep('track');
}

export async function undoTick(): Promise<void> {
  const u = state.undo;
  if (!u) return;
  set({ undo: undefined });
  if (Date.now() >= u.expires) return;
  const current = state.items?.find((i) => keyOf(i) === keyOf(u.item));
  if (current?.state === u.to && !current.readOnly) await setState(current, u.item.state, u.to);
}

export const dropUndo = () => state.undo && set({ undo: undefined });

let listening = false;
function listen() {
  if (listening) return;
  listening = true;
  window.addEventListener('focus', () => void loadTasks());
  onHint('notify', (data) => {
    if ((data as AppNotification).kind === 'assigned') void loadTasks();
  });
  onHint('milestones', () => void loadTasks());
  // An item of mine changed on some canvas (by me, someone else or an agent): the server's index has it now
  let soon: ReturnType<typeof setTimeout> | undefined;
  onHint('items', () => {
    clearTimeout(soon);
    soon = setTimeout(() => void loadTasks(), 150);
  });
}

export type InWorkspace = (item: { canvasId?: string; projectId?: string }) => boolean;

/** The sidebar's count by My tasks: late items and what needs you; the first call starts loading. */
export function useTasksBadge(includes: InWorkspace): Badge {
  const s = useMyTasks();
  const needs = useNeedsMe();
  useEffect(() => {
    listen();
    if (!state.items) void loadTasks();
  }, []);
  // Both loaded first, so the count doesn't pulse on its way up
  if (!s.items || !needs) return undefined;
  return lateCount(s.items.filter(includes), todayIso()) + needs.filter(includes).length || undefined;
}
