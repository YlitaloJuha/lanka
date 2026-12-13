// A watching agent, your side: your watches and your agents' reports (`/api/watch`, `/api/reports`), live through the
// per-user `reports` event; and a small store that opens a report from a notification.

import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { AgentReport, WatchSub } from '@lanka/core';
import { api } from '../api.ts';
import { onHint } from '../data/me.ts';

export function useWatching(enabled: boolean) {
  const [subs, setSubs] = useState<WatchSub[]>();
  const [allowed, setAllowed] = useState(true);
  const [reports, setReports] = useState<AgentReport[]>();
  const [unread, setUnread] = useState(0);
  const reload = useCallback(async () => {
    const [w, r] = await Promise.all([api.watch().catch(() => undefined), api.reports().catch(() => undefined)]);
    if (w) {
      setSubs(w.subs);
      setAllowed(w.allowed);
    }
    if (r) {
      setReports(r.reports);
      setUnread(r.unread);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    void reload();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void reload(), 150);
    };
    const off = onHint('reports', soon);
    // Listening and waiting counts move without an event
    const every = setInterval(() => !document.hidden && void reload(), 20_000);
    return () => {
      clearTimeout(timer);
      clearInterval(every);
      off();
    };
  }, [enabled, reload]);

  return { subs, allowed, reports, unread, reload };
}

// --- Open a report from elsewhere (a notification) ---

let wanted: string | undefined;
const subs = new Set<() => void>();

export function openReport(id: string) {
  wanted = id;
  subs.forEach((cb) => cb());
}

/** An agent chat in the Agents panel. */
export function openChat(chatId?: string) {
  wanted = `chat:${chatId ?? ''}`;
  subs.forEach((cb) => cb());
}

/** An ask's thread in the Agents panel, or just the panel. */
export function openAsk(threadId?: string) {
  wanted = `ask:${threadId ?? ''}`;
  subs.forEach((cb) => cb());
}

export function takeReport(): string | undefined {
  const id = wanted;
  wanted = undefined;
  return id;
}

export const useReportRequest = () =>
  useSyncExternalStore(
    (cb) => (subs.add(cb), () => void subs.delete(cb)),
    () => wanted,
  );

// --- The canvas menu asks for the Watch dialog; the Agents panel, always mounted, shows it ---

let watchAsk: { project?: string } | undefined;
const watchListeners = new Set<() => void>();

export function askWatch(project?: string) {
  watchAsk = project ? { project } : {};
  watchListeners.forEach((l) => l());
}

export const useWatchAsk = () =>
  useSyncExternalStore(
    (fn) => {
      watchListeners.add(fn);
      return () => watchListeners.delete(fn);
    },
    () => watchAsk,
  );

