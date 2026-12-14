// The Yjs docs the web app reads and writes (project docs, later `me`), on one socket to the engine's Hocuspocus.
// Reads are synchronous: a doc not synced yet reads empty. Writes are local and go out on their own.

import { useSyncExternalStore } from 'react';
import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider';
import * as Y from 'yjs';
import { rejoinOnReset } from '../collab.ts';

const collabUrl = () => `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/collab`;

let socket: HocuspocusProviderWebsocket | undefined;
/** The one socket every data doc rides on. */
function collabSocket(): HocuspocusProviderWebsocket {
  socket ??= new HocuspocusProviderWebsocket({ url: collabUrl() });
  return socket;
}

/** How long a doc nobody holds stays open: moving between pages doesn't reopen it. */
const LINGER_MS = 30_000;

interface Held {
  doc: Y.Doc;
  provider: HocuspocusProvider;
  synced: boolean;
  readOnly: boolean;
  /** Refused (no access, gone): it reads empty and isn't asked for again until held anew. */
  refused: boolean;
  holders: number;
  linger?: ReturnType<typeof setTimeout>;
  stateless: Set<(payload: string) => void>;
}

const held = new Map<string, Held>();
const listeners = new Set<() => void>();
/** Bumps on any change to any held doc: selectors recompute from it. */
let version = 0;
let pending = false;

function changed(): void {
  version++;
  if (pending) return;
  pending = true;
  queueMicrotask(() => {
    pending = false;
    for (const l of [...listeners]) l();
  });
}

function open(name: string): Held {
  const doc = new Y.Doc();
  const h: Held = { doc, synced: false, readOnly: true, refused: false, holders: 0, stateless: new Set(), provider: undefined as unknown as HocuspocusProvider };
  h.provider = new HocuspocusProvider({
    websocketProvider: collabSocket(),
    name,
    document: doc,
    onSynced: () => {
      h.readOnly = h.provider.authorizedScope !== 'read-write';
      h.refused = false;
      h.synced = true;
      changed();
    },
    onAuthenticationFailed: () => {
      h.readOnly = true;
      h.synced = false;
      h.refused = true;
      changed();
    },
    onStateless: ({ payload }) => h.stateless.forEach((fn) => fn(payload)),
  });
  rejoinOnReset(h.provider, () => {
    // Keep threads and their drafts mounted, but pause writes until the new role is known.
    h.readOnly = true;
    changed();
  });
  h.provider.attach();
  doc.on('update', changed);
  held.set(name, h);
  return h;
}

function close(name: string): void {
  const h = held.get(name);
  if (!h) return;
  held.delete(name);
  h.provider.destroy();
  h.doc.destroy();
  changed();
}

/** Holds a doc open until the returned release; the same doc for everyone holding it. */
export function holdDoc(name: string): () => void {
  let h = held.get(name);
  if (h?.refused && !h.holders) {
    close(name);
    h = undefined;
  }
  h ??= open(name);
  h.holders++;
  clearTimeout(h.linger);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const now = held.get(name);
    if (now !== h) return;
    h.holders--;
    if (!h.holders) h.linger = setTimeout(() => close(name), LINGER_MS);
  };
}

/** A held doc, or undefined when nobody holds it. */
export const docOf = (name: string): Y.Doc | undefined => held.get(name)?.doc;
/** Whether a held doc has the engine's state (until then it reads empty). */
export const isSynced = (name: string): boolean => !!held.get(name)?.synced;
/** Refused by the engine (no access, or gone). */
export const isRefused = (name: string): boolean => !!held.get(name)?.refused;
/** A viewer's local updates would otherwise be sent when edit access returns. */
export const isReadOnly = (name: string): boolean => held.get(name)?.readOnly ?? true;

/** Stateless messages from the engine on a held doc. */
export function onDocMessage(name: string, fn: (payload: string) => void): () => void {
  const h = held.get(name);
  h?.stateless.add(fn);
  return () => h?.stateless.delete(fn);
}

export function subscribeDocs(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export const docsVersion = () => version;

/** Re-renders on any change to a held doc; returns the change counter. */
export function useDocsVersion(): number {
  return useSyncExternalStore(subscribeDocs, docsVersion);
}

/** Every doc closes, the socket too (sign out). */
export function closeAllDocs(): void {
  for (const name of [...held.keys()]) close(name);
  socket?.destroy();
  socket = undefined;
}
