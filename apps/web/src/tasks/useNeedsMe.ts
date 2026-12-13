// What needs you (`GET /api/needs-me`): unread mentions, replies and items given to you.
// Shown at the top of My tasks and counted by it in the sidebar; fresh on notifications, badge changes and focus.

import { useSyncExternalStore } from 'react';
import type { NeedsMeItem } from '@lanka/core';
import { readNotifications } from '../data/me.ts';
import { api } from '../api.ts';
import { onHint } from '../data/me.ts';

let items: NeedsMeItem[] | undefined;
const subs = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | undefined;
let listening = false;

export function loadNeedsMe(delay = 0): void {
  clearTimeout(timer);
  timer = setTimeout(
    () =>
      void api.needsMe().then(
        (r) => {
          items = r.items;
          for (const fn of subs) fn();
        },
        () => {
          if (items) return;
          items = [];
          for (const fn of subs) fn();
        },
      ),
    delay,
  );
}

function listen() {
  if (listening) return;
  listening = true;
  loadNeedsMe();
  for (const name of ['notify', 'notify-read', 'badges', 'items']) onHint(name, () => loadNeedsMe(800));
  window.addEventListener('focus', () => loadNeedsMe());
}

export function useNeedsMe(): NeedsMeItem[] | undefined {
  listen();
  return useSyncExternalStore(
    (fn) => (subs.add(fn), () => void subs.delete(fn)),
    () => items,
  );
}

/** Opening one: its notification is read now (the list drops it). */
export function seenNeed(i: NeedsMeItem): void {
  if (!i.notificationId) return;
  items = items?.filter((x) => x !== i);
  for (const fn of subs) fn();
  try {
    readNotifications([i.notificationId]);
  } catch {
    // Not loaded yet
  }
}
