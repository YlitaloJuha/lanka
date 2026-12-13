// The person's own doc (`me`: notifications and read marks, notify levels and follows, seen marks, prefs, agent chats),
// held while signed in; the engine's hints arrive on it (`{ t: 'event' }`, server base/events.ts).

import type * as Y from 'yjs';
import { markFeaturesSeen, markNotificationsRead, markSeen, seenAt } from '@lanka/core';
import { docOf, docsVersion, holdDoc, isSynced, onDocMessage, subscribeDocs, useDocsVersion } from './docs.ts';

let name: string | undefined;
let release: (() => void) | undefined;
let offMessages: (() => void) | undefined;
const hints = new Map<string, Set<(data: unknown) => void>>();

/** Holds the person's doc: the plain `me` on the desktop app's engine, `me:<id>` on a server for many people. */
export function startMe(): () => void {
  stopMe();
  name = 'me';
  release = holdDoc(name);
  offMessages = onDocMessage(name, (payload) => {
    let m: { t?: string; event?: string; data?: unknown };
    try {
      m = JSON.parse(payload) as typeof m;
    } catch {
      return;
    }
    if (m.t === 'event' && m.event) for (const fn of [...(hints.get(m.event) ?? [])]) fn(m.data);
  });
  return stopMe;
}

function stopMe(): void {
  offMessages?.();
  release?.();
  offMessages = release = name = undefined;
}

/** The person's doc once it has the engine's state. */
export const meDoc = (): Y.Doc | undefined => (name && isSynced(name) ? docOf(name) : undefined);

/** The person's doc, re-rendering on its changes (and other held docs'). */
export function useMeDoc(): Y.Doc | undefined {
  useDocsVersion();
  return meDoc();
}

/** Runs `fn` when the engine hints that `event` happened (its index or library changed: ask again). */
export function onHint(event: string, fn: (data: unknown) => void): () => void {
  let set = hints.get(event);
  if (!set) hints.set(event, (set = new Set()));
  set.add(fn);
  return () => set.delete(fn);
}

/** Runs `fn` after each change to the person's doc (from this window, another, or the engine). */
export function onMeChange(fn: (doc: Y.Doc) => void): () => void {
  let seen = -1;
  return subscribeDocs(() => {
    const doc = meDoc();
    if (!doc || docsVersion() === seen) return;
    seen = docsVersion();
    fn(doc);
  });
}

// --- Writes into the person's doc ---

function own(): Y.Doc {
  const doc = meDoc();
  if (!doc) throw new Error('Your own settings aren’t loaded yet. Try again in a moment.');
  return doc;
}

/** Notifications read (all of them without `ids`). */
export function readNotifications(ids?: string[]): void {
  markNotificationsRead(own(), ids ?? 'all');
}

/** A canvas's changes count as seen up to `at` (now by default; a mark never moves back). Returns the mark. */
export function markCanvasSeen(canvasId: string, at = new Date().toISOString()): string {
  const doc = own();
  const was = seenAt(doc, canvasId);
  if (!was || was < at) markSeen(doc, canvasId, { at });
  return seenAt(doc, canvasId) ?? at;
}

/** Opened a project's Tasks: its items' changes count from now. */
export function markProjectSeen(projectId: string): void {
  markFeaturesSeen(own(), projectId, { at: new Date().toISOString() });
}
