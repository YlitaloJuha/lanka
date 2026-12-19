import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { HocuspocusProvider, WebSocketStatus } from '@hocuspocus/provider';
import { IndexeddbPersistence } from 'y-indexeddb';
import * as Y from 'yjs';
import { generationOf, metaMap, nodesMap } from '@lanka/core';

export type ConnectionStatus = 'connecting' | 'connected' | 'disconnected';

export interface CanvasConnection {
  doc: Y.Doc;
  provider: HocuspocusProvider;
}

const collabUrl = () => `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/collab`;

/** IndexedDB name of a canvas cache; per person, so a shared computer keeps people apart. */
const cacheName = (userId: string, canvasId: string) => `lanka:${userId}:${canvasId}`;
const epochCache = (name: string, epoch: string | null) => epoch ? `${name}:${epoch}` : name;

/** A deliberate discard replaces the local document. Never reauthenticate the superseded Y.Doc. */
export const epochToken = (epoch: string | null) => epoch ? `epoch:${epoch}` : '';
export function syncReplaced(payload: string): boolean {
  try {
    return JSON.parse(payload)?.t === 'sync-replaced';
  } catch {
    return false;
  }
}

/** How long after the server ends a canvas's session to start again: a moment, so a trash or a move underway has finished. */
const RESYNC_MS = 400;
const RESYNC_MAX_MS = 30_000;
const RESYNC_CALM_MS = 60_000;

/** Rejoin just this document after a server reset. The provider handles whole-socket reconnects itself. */
export function rejoinOnReset(provider: HocuspocusProvider, onReset?: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let tries = 0;
  let restarted = 0;
  const cancel = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  provider.on('close', () => {
    if (provider.configuration.websocketProvider.status !== WebSocketStatus.Connected || timer) return;
    onReset?.();
    tries = Date.now() - restarted < RESYNC_CALM_MS ? tries + 1 : 0;
    timer = setTimeout(() => {
      timer = undefined;
      restarted = Date.now();
      void provider.authenticate();
    }, Math.min(RESYNC_MS * 2 ** tries, RESYNC_MAX_MS));
  });
  provider.on('authenticated', cancel);
  provider.on('authenticationFailed', cancel);
  provider.on('destroy', cancel);
}

/** Asks the server which generation a canvas is on; undefined when it can't be reached. */
async function serverGeneration(id: string): Promise<{ generation: string | null; cacheEpoch?: string | null } | undefined> {
  try {
    const res = await fetch(`/api/canvases/${encodeURIComponent(id)}/generation`, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return res.status === 404 ? { generation: null } : undefined;
    return await res.json();
  } catch {
    return undefined;
  }
}

/**
 * One Y.Doc + provider per open canvas, kept in IndexedDB too: it opens at once from the cache and edits
 * made offline survive closing the tab. A cache of an older generation (the server rebuilt the canvas) is dropped first.
 */
export function useCanvasDoc(id: string, userId: string) {
  const [conn, setConn] = useState<CanvasConnection>();
  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const [synced, setSynced] = useState(false);
  const [cached, setCached] = useState(false);
  const [readOnly, setReadOnly] = useState(false);
  const [reset, setReset] = useState(0);

  useEffect(() => {
    let live = true;
    let doc = new Y.Doc();
    let local: IndexeddbPersistence | undefined;
    let provider: HocuspocusProvider | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    setSynced(false);
    setCached(false);

    const replace = () => {
      if (!live) return;
      live = false;
      provider?.detach();
      void local?.clearData();
      setConn(undefined);
      setStatus('connecting');
      setReset((r) => r + 1);
    };

    const load = async () => {
      const theirs = await serverGeneration(id);
      if (!live) return;
      if (reset && !theirs) {
        retry = setTimeout(load, 1500);
        return;
      }
      // Another tab may still hold the old database open. A replacement gets a distinct cache.
      const name = cacheName(userId, id);
      const key = `${name}:epoch`;
      const last = localStorage.getItem(key);
      const epoch = theirs ? theirs.cacheEpoch ?? null : last;
      if (epoch !== last) {
        indexedDB.deleteDatabase(epochCache(name, last));
        if (epoch) localStorage.setItem(key, epoch);
        else localStorage.removeItem(key);
      }
      const cache = epochCache(name, epoch);
      local = new IndexeddbPersistence(cache, doc);
      await local.whenSynced;
      if (!live) return;
      const mine = generationOf(doc);
      if (mine && theirs && theirs.generation !== mine) {
        // Rebuilt on the server since: this copy would merge in twice
        await local.clearData();
        if (!live) return;
        doc.destroy();
        doc = new Y.Doc();
        local = new IndexeddbPersistence(cache, doc);
        await local.whenSynced;
      }
      if (!live) return;
      setCached(nodesMap(doc).size > 0 || metaMap(doc).size > 0);
      provider = new HocuspocusProvider({
        url: collabUrl(),
        name: id,
        token: epochToken(epoch),
        document: doc,
        onStatus: ({ status }) => setStatus(status as ConnectionStatus),
        onSynced: () => setSynced(true),
        onAuthenticated: ({ scope }) => setReadOnly(scope === 'readonly'),
        onStateless: ({ payload }) => { if (syncReplaced(payload)) replace(); },
        onAuthenticationFailed: ({ reason }) => {
          if (reason === 'sync-replaced') replace();
          else void local?.clearData();
        },
      });
      rejoinOnReset(provider);
      setConn({ doc, provider });
    };
    void load();

    return () => {
      live = false;
      clearTimeout(retry);
      provider?.destroy();
      void local?.destroy();
      doc.destroy();
    };
  }, [id, userId, reset]);

  return { conn, status, synced: synced || cached, readOnly };
}

/** Drops every canvas cache of a person (sign out). */
export async function clearCanvasCaches(userId: string): Promise<void> {
  const all = (await indexedDB.databases?.()) ?? [];
  await Promise.all(
    all
      .filter((d) => d.name?.startsWith(`lanka:${userId}:`))
      .map((d) => new Promise<void>((resolve) => {
        const req = indexedDB.deleteDatabase(d.name!);
        req.onsuccess = req.onerror = req.onblocked = () => resolve();
      })),
  );
}

/** Re-renders when `type` (or anything inside it) changes. Returns a change counter. */
export function useY(type: Y.AbstractType<any> | undefined): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!type) return;
    const bump = () => setTick((t) => t + 1);
    type.observeDeep(bump);
    return () => type.unobserveDeep(bump);
  }, [type]);
  return tick;
}

/** Snapshot of a Y.Map of immutable values, including updates during the first render. */
export function useMapSnapshot<T>(type: Y.Map<T>): ReadonlyMap<string, T> {
  const store = useMemo(() => {
    let snapshot = new Map(type.entries());
    return {
      get: () => snapshot,
      subscribe(notify: () => void) {
        const refresh = () => {
          snapshot = new Map(type.entries());
          notify();
        };
        type.observe(refresh);
        // React checks get() again after subscribing. Include changes since the render.
        snapshot = new Map(type.entries());
        return () => type.unobserve(refresh);
      },
    };
  }, [type]);
  return useSyncExternalStore(store.subscribe, store.get);
}
