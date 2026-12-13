import { useEffect, useState } from 'react';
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

/** How long after the server ends a canvas's session to start again: a moment, so a trash or a move underway has finished. */
const RESYNC_MS = 400;
const RESYNC_MAX_MS = 30_000;
const RESYNC_CALM_MS = 60_000;

/** Asks the server which generation a canvas is on; undefined when it can't be reached. */
async function serverGeneration(id: string): Promise<string | null | undefined> {
  try {
    const res = await fetch(`/api/canvases/${encodeURIComponent(id)}/generation`, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return res.status === 404 ? null : undefined;
    return ((await res.json()) as { generation: string | null }).generation;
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

  useEffect(() => {
    let live = true;
    let doc = new Y.Doc();
    let local = new IndexeddbPersistence(cacheName(userId, id), doc);
    let provider: HocuspocusProvider | undefined;
    let resync: ReturnType<typeof setTimeout> | undefined;
    let tries = 0;
    let restarted = 0;
    setSynced(false);
    setCached(false);

    void (async () => {
      await local.whenSynced;
      const mine = generationOf(doc);
      const theirs = mine ? await serverGeneration(id) : undefined;
      if (!live) return;
      if (mine && theirs !== undefined && theirs !== mine) {
        // Rebuilt on the server since: this copy would merge in twice
        await local.clearData();
        if (!live) return;
        doc.destroy();
        doc = new Y.Doc();
        local = new IndexeddbPersistence(cacheName(userId, id), doc);
        await local.whenSynced;
      }
      if (!live) return;
      setCached(nodesMap(doc).size > 0 || metaMap(doc).size > 0);
      provider = new HocuspocusProvider({
        url: collabUrl(),
        name: id,
        document: doc,
        onStatus: ({ status }) => setStatus(status as ConnectionStatus),
        onSynced: () => setSynced(true),
        onAuthenticated: ({ scope }) => setReadOnly(scope === 'readonly'),
        // No longer allowed to see it: forget the copy too
        onAuthenticationFailed: () => void local.clearData(),
        // The server ended this canvas's session but kept the socket (a role changed, its place moved): start again on it.
        // Left alone, the provider would notice only at its 30 s silence timeout, with edits going nowhere while it looks synced
        onClose: () => {
          const open = () => provider?.configuration.websocketProvider.status === WebSocketStatus.Connected;
          if (resync || !open()) return;
          // Ending again soon after starting waits longer each time
          tries = Date.now() - restarted < RESYNC_CALM_MS ? tries + 1 : 0;
          resync = setTimeout(() => {
            resync = undefined;
            restarted = Date.now();
            if (live && open() && !provider?.isAuthenticated) void provider?.onOpen(new Event('open'));
          }, Math.min(RESYNC_MS * 2 ** tries, RESYNC_MAX_MS));
        },
      });
      setConn({ doc, provider });
    })();

    return () => {
      live = false;
      clearTimeout(resync);
      provider?.destroy();
      void local.destroy();
      doc.destroy();
    };
  }, [id, userId]);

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
