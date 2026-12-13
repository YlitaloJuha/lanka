// What changed since you last looked, as counts: the sidebar's rows and a project's tabs (`GET /api/badges`).
// Per browser, each view also keeps the count it showed when you last opened it: a count that grew since is unseen.

import { useEffect, useSyncExternalStore } from 'react';
import type { Badges } from '@lanka/core';
import { api } from '../api.ts';
import { onHint } from '../data/me.ts';

const EMPTY: Badges = { projects: {}, canvases: {} };
let current = EMPTY;
const subscribers = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | undefined;
let started = false;

async function load() {
  try {
    current = await api.badges();
    for (const fn of subscribers) fn();
  } catch {
    // Signed out or offline: keep the last counts
  }
}

/** Counts again soon: events come in bursts. */
export function refreshBadges(delay = 400): void {
  clearTimeout(timer);
  timer = setTimeout(() => void load(), delay);
}

function start() {
  if (started) return;
  started = true;
  void load();
  for (const name of ['badges', 'library', 'items', 'notify']) onHint(name, () => refreshBadges(1000));
  window.addEventListener('focus', () => refreshBadges(0));
  setInterval(() => !document.hidden && refreshBadges(0), 60_000);
}

const subscribe = (fn: () => void) => {
  subscribers.add(fn);
  return () => void subscribers.delete(fn);
};

export function useBadges(): Badges {
  start();
  return useSyncExternalStore(subscribe, () => current);
}

/** The count for a project view's tab or row: Tasks has one. */
export function viewCount(b: Badges, projectId: string, view: string): number {
  return view === 'features' ? (b.projects[projectId]?.features ?? 0) : 0;
}

// --- Seen marks ---

const SEEN_KEY = 'lanka.badgeSeen';
const seenKey = (projectId: string, view: string) => `${projectId}/${view}`;

function readSeen(): Record<string, number> {
  try {
    const v = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '{}') as unknown;
    return v && typeof v === 'object' ? (v as Record<string, number>) : {};
  } catch {
    return {};
  }
}

let seen = readSeen();

function setSeen(key: string, count: number) {
  if (seen[key] === count) return;
  seen = { ...seen, [key]: count };
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(seen));
  } catch {
    // Private windows may refuse storage: the mark holds until reload
  }
  for (const fn of subscribers) fn();
}

/** You have the view open with this count showing (a canvas: its id, view `canvas`). */
export const markViewSeen = (projectId: string, view: string, count: number) => setSeen(seenKey(projectId, view), count);

/** The view's count grew since you last opened it. A count that went down lowers the mark, so the next rise shows. */
export function useUnseen(projectId: string, view: string, count: number): boolean {
  const key = seenKey(projectId, view);
  const mark = useSyncExternalStore(subscribe, () => seen[key] ?? 0);
  useEffect(() => {
    if (count < mark) setSeen(key, count);
  }, [count, mark, key]);
  return count > mark;
}
