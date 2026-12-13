// A project's Git board from the server's cache: fetched on open, again when the server says it changed (`repo`
// event) and when the tab comes back. Opening it keeps the server polling the host on the fast schedule.

import { useCallback, useEffect, useState } from 'react';
import type { RepoBoard } from '@lanka/core';
import { api } from '../api.ts';
import { onHint } from '../data/me.ts';

export function useRepoBoard(projectId: string) {
  const [board, setBoardState] = useState<RepoBoard>();
  /** When the board arrived: "now" for the view's 7-day and expiry sums. */
  const [at, setAt] = useState(0);
  const setBoard = useCallback((b: RepoBoard | undefined) => {
    setBoardState(b);
    setAt(Date.now());
  }, []);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setBoard(await api.repoBoard(projectId));
      setError(undefined);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [projectId, setBoard]);

  useEffect(() => {
    setBoard(undefined);
    void load();
    const off = onHint('repo', (data) => {
      if ((data as { projectId?: string } | undefined)?.projectId === projectId) void load();
    });
    const onVisible = () => document.visibilityState === 'visible' && void load();
    document.addEventListener('visibilitychange', onVisible);
    // Keeps the server's fast schedule going while the board is open
    const timer = setInterval(() => document.visibilityState === 'visible' && void load(), 4 * 60_000);
    return () => {
      off();
      document.removeEventListener('visibilitychange', onVisible);
      clearInterval(timer);
    };
  }, [projectId, load, setBoard]);

  const refresh = useCallback(async () => {
    setBusy(true);
    try {
      setBoard(await api.refreshRepo(projectId));
      setError(undefined);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [projectId, setBoard]);

  return { board, at, setBoard, error, busy, load, refresh };
}
