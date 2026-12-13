// The engine's sync with hosts (`GET /api/sync`, `sync` events): how the host a hosted project syncs through is doing.

import { useEffect, useState } from 'react';
import type { SyncStatus } from '@lanka/core';
import { api } from '../api.ts';
import { onHint } from '../data/me.ts';

type HostSync = SyncStatus['hosts'][number];

let last: SyncStatus | undefined;
const watchers = new Set<(s: SyncStatus) => void>();
let stopEvents: (() => void) | undefined;

function show(s: SyncStatus) {
  last = s;
  for (const w of watchers) w(s);
}

function watch(fn: (s: SyncStatus) => void): () => void {
  watchers.add(fn);
  if (!stopEvents) {
    stopEvents = onHint('sync', (data) => show(data as SyncStatus));
    // A server with no hosts to sync with (not an engine) has no such route
    api.syncStatus().then(show, () => {});
  }
  return () => {
    watchers.delete(fn);
    if (!watchers.size) {
      stopEvents?.();
      stopEvents = undefined;
    }
  };
}

/** The host a project syncs through, with its state; undefined for a local project. */
export function useHostSync(projectId: string | undefined): HostSync | undefined {
  const [status, setStatus] = useState(last);
  useEffect(() => watch(setStatus), []);
  return projectId ? status?.hosts.find((h) => h.projects.includes(projectId)) : undefined;
}

/** Why this engine may not edit a project (a viewer on its host, or a copy detached from it); undefined when it may. */
export function useReadOnlyProject(projectId: string | undefined): NonNullable<SyncStatus['readOnly']>[number] | undefined {
  const [status, setStatus] = useState(last);
  useEffect(() => watch(setStatus), []);
  return projectId ? status?.readOnly?.find((r) => r.projectId === projectId) : undefined;
}

/** A host's address as people know it, or a stand-in when it isn't one. */
export const hostName = (host: string) => URL.parse(host)?.host ?? 'its host';
