// A project doc's comments, votes, milestones and updates: read now from the doc, written into it. The engine does the
// rest (notifications, asks to agents, milestone history and the items that name a milestone: canvases/doc-writes.ts).

import { useEffect, useRef } from 'react';
import type * as Y from 'yjs';
import {
  addComment,
  addMilestone,
  addThread,
  blankComment,
  deleteComment,
  deleteMilestone,
  deleteThread,
  editComment,
  orderMilestones,
  projectDocName,
  projectUpdates,
  recordReview,
  reopenMilestone,
  reopenThread,
  resolveThread,
  reviewsOf,
  threadOf,
  unvote,
  updateMilestone,
  vote,
  type CanvasArea,
  type DocFile,
  type MilestoneKind,
  type MilestonePatch,
  type NoteQuote,
  type ProjectUpdate,
  type VerificationSnapshot,
} from '@lanka/core';
import { docOf, docsVersion, holdDoc, isSynced, useDocsVersion } from './docs.ts';
import { personIn, projectOfCanvas, useCanvasList, useProjects } from './library.ts';

/** Stamps to the millisecond, as the engine compares them (core's default has whole seconds). */
const act = () => ({ at: new Date().toISOString() });

const synced = (projectId: string | undefined): Y.Doc | undefined => {
  if (!projectId) return undefined;
  const name = projectDocName(projectId);
  return isSynced(name) ? docOf(name) : undefined;
};

/** A project's doc, held open while the component is; undefined until it has the engine's state. Re-renders on its changes. */
export function useProjectDoc(projectId: string | undefined): Y.Doc | undefined {
  useDocsVersion();
  useEffect(() => {
    if (!projectId) return undefined;
    return holdDoc(projectDocName(projectId));
  }, [projectId]);
  return synced(projectId);
}

/** The same object while its JSON stays the same: a doc's other changes don't re-render what reads one part. */
export function useStable<T>(value: T): T {
  const last = useRef<{ json: string; value: T }>(undefined);
  const json = JSON.stringify(value) ?? '';
  if (!last.current || last.current.json !== json) last.current = { json, value };
  return last.current.value;
}

/** The project a canvas is in. */
export function useCanvasProject(canvasId: string): string | undefined {
  return useCanvasList().find((c) => c.id === canvasId)?.projectId ?? projectOfCanvas(canvasId);
}

/** The doc a canvas's comments and votes live in (none for a canvas shared from a project you aren't in). */
export function useCanvasProjectDoc(canvasId: string): Y.Doc | undefined {
  const projectId = useCanvasProject(canvasId);
  const mine = useProjects().some((p) => p.id === projectId);
  return useProjectDoc(mine ? projectId : undefined);
}

function docFor(canvasId: string): Y.Doc {
  const doc = synced(projectOfCanvas(canvasId));
  if (!doc) throw new Error('This canvas’s project isn’t loaded yet. Try again in a moment.');
  return doc;
}

function projectDoc(projectId: string): Y.Doc {
  const doc = synced(projectId);
  if (!doc) throw new Error('That project isn’t loaded yet. Try again in a moment.');
  return doc;
}

/** You, as the project's docs name you (your host account in a hosted project). */
function who(projectId: string | undefined): { id: string; name: string } {
  const p = personIn(projectId);
  if (!p) throw new Error('Not signed in');
  return { id: p.id, name: p.name };
}

// --- Comments ---

export interface CommentDraft {
  nodeId?: string;
  threadId?: string;
  text: string;
  files?: DocFile[];
  /** A new thread addressed to one of your agents. */
  ask?: { tokenId: string; agentName: string; area?: CanvasArea };
  /** A follow-up in your ask marking its own focus. */
  area?: CanvasArea;
  quote?: NoteQuote;
}

/** A new thread, or a reply (which reopens a resolved thread); returns the comment's id. */
export function writeComment(canvasId: string, d: CommentDraft): string {
  const doc = docFor(canvasId);
  const me = who(projectOfCanvas(canvasId));
  const text = d.text.trim();
  if (!text && !d.files?.length) throw new Error('Write something, or add a picture or PDF');
  const by = { by: me.id, name: me.name, text, ...(d.files?.length ? { files: d.files } : {}) };
  if (d.threadId) {
    const root = threadOf(doc, d.threadId);
    if (!root || root.canvasId !== canvasId) throw new Error('That thread is gone');
    const own = !!root.ask && root.comments[0]!.by === me.id;
    let made = '';
    doc.transact(() => {
      made = addComment(doc, root.id, { ...by, ...(own && d.area ? { area: d.area } : {}) }, act());
      if (root.resolved) reopenThread(doc, root.id, act());
    });
    return made;
  }
  const nodeId = d.nodeId ?? (d.ask ? '' : undefined);
  if (nodeId === undefined) throw new Error('Say which note');
  const ask = d.ask && { agent: d.ask.tokenId, name: d.ask.agentName, ...(d.ask.area ? { area: d.ask.area } : {}) };
  return addThread(doc, { ...by, canvasId, nodeId, ...(ask ? { ask } : {}), ...(d.quote ? { quote: d.quote } : {}) }, act()).commentId;
}

export function editCommentText(canvasId: string, threadId: string, commentId: string, text: string): void {
  editComment(docFor(canvasId), threadId, commentId, text.trim(), act());
}

/** A thread's first comment with replies is blanked, so the replies keep their place; a blanked one goes with its last reply. */
export function removeComment(canvasId: string, threadId: string, commentId: string): void {
  const doc = docFor(canvasId);
  const t = threadOf(doc, threadId);
  if (!t) return;
  const i = t.comments.findIndex((c) => c.id === commentId);
  if (i < 0) return;
  if (i === 0 && t.comments.length > 1) blankComment(doc, t.id, commentId, act());
  else if (i > 0 && t.comments[0]!.deleted && t.comments.length === 2) deleteThread(doc, t.id, act());
  else deleteComment(doc, t.id, commentId, act());
}

export function setResolved(canvasId: string, threadId: string, resolved: boolean): void {
  const doc = docFor(canvasId);
  if (resolved) resolveThread(doc, threadId, who(projectOfCanvas(canvasId)), act());
  else reopenThread(doc, threadId, act());
}

// --- Verification reviews ---

export function useCanvasReviews(canvasId: string) {
  const doc = useCanvasProjectDoc(canvasId);
  const cache = useRef<{ doc: Y.Doc; canvasId: string; version: number; history: ReturnType<typeof reviewsOf> }>(undefined);
  if (!doc) return;
  const version = docsVersion();
  if (cache.current?.doc !== doc || cache.current.canvasId !== canvasId || cache.current.version !== version)
    cache.current = { doc, canvasId, version, history: reviewsOf(doc, canvasId) };
  return cache.current.history;
}

export function writeReview(canvasId: string, nodeId: string, snapshot: VerificationSnapshot): void {
  recordReview(docFor(canvasId), canvasId, nodeId, who(projectOfCanvas(canvasId)), snapshot, act());
}

// --- Votes ---

export function setVote(canvasId: string, nodeId: string, key: string, on: boolean): void {
  const doc = docFor(canvasId);
  const at = { canvasId, nodeId, shape: key };
  if (on) vote(doc, at, who(projectOfCanvas(canvasId)), act());
  else unvote(doc, at, who(projectOfCanvas(canvasId)), act());
}

// --- Milestones ---

export function makeMilestone(projectId: string, input: MilestonePatch & { name: string; kind?: MilestoneKind }): string {
  const clean = <T,>(v: T | null | undefined) => (v === null || v === undefined || v === '' ? undefined : v);
  return addMilestone(
    projectDoc(projectId),
    { name: input.name, by: who(projectId).id, ...(input.kind ? { kind: input.kind } : {}), start: clean(input.start), due: clean(input.due), tag: clean(input.tag), goal: clean(input.goal) },
    act(),
  );
}

export function changeMilestone(projectId: string, id: string, patch: MilestonePatch): void {
  updateMilestone(projectDoc(projectId), id, patch, act());
}

export function reopenMilestoneNow(projectId: string, id: string): void {
  reopenMilestone(projectDoc(projectId), id, act());
}

export function orderMilestonesNow(projectId: string, ids: string[]): void {
  orderMilestones(projectDoc(projectId), ids, act());
}

export function deleteMilestoneNow(projectId: string, id: string): void {
  deleteMilestone(projectDoc(projectId), id, act());
}

// --- Project updates ---

/** A project's updates, latest first (none until its doc is loaded). */
export function useProjectUpdates(projectId: string | undefined): ProjectUpdate[] {
  const doc = useProjectDoc(projectId);
  return useStable(doc ? projectUpdates(doc) : []);
}
