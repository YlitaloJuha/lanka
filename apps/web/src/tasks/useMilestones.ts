// A project's milestones for its pages and pickers: names, dates and order come from the project doc (changes show at
// once, from anyone); each milestone's progress over its items comes from the engine's index, asked again when the
// milestones or the items change.

import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { milestonesOf, projectMilestones, type Milestone, type MilestoneProgress } from '@lanka/core';
import { api } from '../api.ts';
import { useLibrary } from '../data/library.ts';
import { useProjectDoc, useStable } from '../data/project.ts';
import { onHint } from '../data/me.ts';

export interface Milestones {
  milestones: Milestone[];
  /** Members (and admins) change them. */
  canEdit: boolean;
  loaded: boolean;
  error?: string;
}

interface Progress {
  progress: Map<string, MilestoneProgress>;
  canEdit?: boolean;
  error?: string;
}

const EMPTY: Milestones = { milestones: [], canEdit: false, loaded: false };
const progress = new Map<string, Progress>();
const subs = new Map<string, Set<() => void>>();
const loading = new Map<string, Promise<void>>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();

const emit = (projectId: string) => subs.get(projectId)?.forEach((cb) => cb());

/** Asks the engine for a project's progress per milestone; callers share one request at a time. */
export function reloadMilestones(projectId: string): Promise<void> {
  const busy = loading.get(projectId);
  if (busy) return busy;
  const run = api
    .milestones(projectId)
    .then(
      (r) => void progress.set(projectId, { progress: new Map(r.milestones.map((m) => [m.id, m.progress])), canEdit: r.canEdit }),
      (e: Error) => void progress.set(projectId, { ...(progress.get(projectId) ?? { progress: new Map() }), error: e.message }),
    )
    .finally(() => {
      loading.delete(projectId);
      emit(projectId);
    });
  loading.set(projectId, run);
  return run;
}

function reloadSoon(projectId: string, ms = 600): void {
  clearTimeout(timers.get(projectId));
  timers.set(
    projectId,
    setTimeout(() => void reloadMilestones(projectId), ms),
  );
}

let offEvent: (() => void) | undefined;
const watched = () => [...subs].filter(([, s]) => s.size).map(([id]) => id);
const onFocus = () => watched().forEach((id) => void reloadMilestones(id));

function subscribe(projectId: string, cb: () => void): () => void {
  let set = subs.get(projectId);
  if (!set) subs.set(projectId, (set = new Set()));
  set.add(cb);
  if (!progress.has(projectId)) void reloadMilestones(projectId);
  if (!offEvent) {
    // Items changed: their progress moved
    offEvent = onHint('items', () => watched().forEach((id) => reloadSoon(id, 1000)));
    window.addEventListener('focus', onFocus);
  }
  return () => {
    set.delete(cb);
    if (watched().length) return;
    offEvent?.();
    offEvent = undefined;
    window.removeEventListener('focus', onFocus);
  };
}

/** The project's milestones in its order (closed ones last). */
export function useMilestones(projectId: string | undefined): Milestones {
  const doc = useProjectDoc(projectId);
  const project = useLibrary().projects.find((p) => p.id === projectId);
  const known = useSyncExternalStore(
    (cb) => (projectId ? subscribe(projectId, cb) : () => {}),
    () => (projectId ? progress.get(projectId) : undefined),
  );
  // The milestones themselves changed (here or elsewhere): their progress may have too (a rename counts items anew)
  const names = useStable(doc ? milestonesOf(doc).map((m) => `${m.id}:${m.name}:${m.aliases.join('|')}:${m.closedAt ?? ''}`) : []);
  useEffect(() => {
    if (projectId && names.length) reloadSoon(projectId);
  }, [projectId, names]);
  const list = useStable(doc && projectId ? projectMilestones(doc, projectId, { progress: known?.progress, estimateUnit: project?.estimateUnit }) : undefined);
  const canEdit = known?.canEdit ?? !!(project?.myRole || project?.canManage);
  return useMemo(() => (list ? { milestones: list, canEdit, loaded: true, ...(known?.error ? { error: known.error } : {}) } : EMPTY), [list, canEdit, known?.error]);
}
