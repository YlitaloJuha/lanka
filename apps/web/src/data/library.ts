// Projects, canvases and the trash: names, titles, places, settings and trash dates come from the project docs; who may
// do what (roles, visibility), edit counts and dates, and Git summaries come from the engine's access list (`GET /api/canvases`,
// a team server's part that goes with step C8). Writes go into the docs; the engine makes the library follow (doc-writes.ts).

import { useEffect, useSyncExternalStore } from 'react';
import {
  canvasEntry,
  dropCanvas,
  projectCanvases,
  projectDocName,
  projectHealth,
  projectMeta,
  restoreCanvas as restoreEntry,
  setProjectMeta,
  trashCanvas as trashEntry,
  trashedCanvases,
  updateCanvas,
  type AppUser,
  type CanvasEntry,
  type CanvasList,
  type EstimateUnit,
  type LoadIssue,
  type ProjectInfo,
  type TrashedCanvas,
  type TrashedProject,
} from '@lanka/core';
import { ApiError, api } from '../api.ts';
import { docOf, docsVersion, holdDoc, isReadOnly, isSynced, subscribeDocs } from './docs.ts';

export interface Library {
  canvases: CanvasEntry[];
  issues: LoadIssue[];
  projects: ProjectInfo[];
  trash: TrashedCanvas[];
  trashedProjects: TrashedProject[];
  /** The access list has come at least once (or a saved copy, offline). */
  loaded: boolean;
  error?: string;
}

type Access = CanvasList & { gone: TrashedProject[] };

const EMPTY: Access = { canvases: [], issues: [], projects: [], gone: [] };
const listKey = (userId: string) => `lanka.list:${userId}`;
const offline = (e: unknown) => e instanceof TypeError || (e instanceof ApiError && (e.status === 0 || (e.status >= 502 && e.status <= 504)));

let me: AppUser | undefined;
let access: Access = EMPTY;
let loaded = false;
let error: string | undefined;
let accessVersion = 0;
const releases = new Map<string, () => void>();
const listeners = new Set<() => void>();

function emit(): void {
  accessVersion++;
  for (const l of [...listeners]) l();
}

/** Holds every listed project's doc open, so reads never wait. */
function holdProjects(): void {
  const ids = new Set(access.projects.map((p) => p.id));
  for (const [id, release] of releases) {
    if (ids.has(id)) continue;
    release();
    releases.delete(id);
  }
  for (const id of ids) if (!releases.has(id)) releases.set(id, holdDoc(projectDocName(id)));
}

let refreshes = 0;
let refreshedAt = 0;
/** Asks the engine again who may do what (a project or canvas came or went, or roles changed). */
export async function refreshLibrary(): Promise<void> {
  if (!me) return;
  const mine = ++refreshes;
  const who = me.id;
  try {
    const [list, bin] = await Promise.all([api.listCanvases(), api.trash().catch(() => ({ canvases: [], projects: [] }))]);
    if (mine !== refreshes || me?.id !== who) return;
    access = { ...list, gone: bin.projects };
    refreshedAt = Date.now();
    error = undefined;
    localStorage.setItem(listKey(who), JSON.stringify(list));
  } catch (e) {
    if (mine !== refreshes) return;
    const last = offline(e) && localStorage.getItem(listKey(who));
    if (last) access = { ...(JSON.parse(last) as CanvasList), gone: [] };
    else error = (e as Error).message;
  } finally {
    if (mine === refreshes) {
      loaded = true;
      holdProjects();
      emit();
    }
  }
}

/** A refresh when the list is older than `ms` (a canvas's popover opening: its last edit is fresh). */
export function refreshLibraryIfOld(ms: number): void {
  if (Date.now() - refreshedAt > ms) refreshLibrarySoon(0);
}

let soon: ReturnType<typeof setTimeout> | undefined;
/** A refresh shortly, once for a burst of changes. */
export function refreshLibrarySoon(ms = 400): void {
  clearTimeout(soon);
  soon = setTimeout(() => void refreshLibrary(), ms);
}

/** Starts the library for the person (App's Workspace). */
export function startLibrary(person: AppUser): () => void {
  const fresh = me?.id !== person.id;
  me = person;
  if (fresh) {
    access = EMPTY;
    loaded = false;
    const last = localStorage.getItem(listKey(person.id));
    if (last) {
      access = { ...(JSON.parse(last) as CanvasList), gone: [] };
      holdProjects();
    }
    emit();
  }
  void refreshLibrary();
  return () => {
    clearTimeout(soon);
  };
}

/** Drops what's kept for a person (sign out). */
export function stopLibrary(userId: string): void {
  localStorage.removeItem(listKey(userId));
  for (const release of releases.values()) release();
  releases.clear();
  me = undefined;
  access = EMPTY;
  loaded = false;
  emit();
}

// --- Reads: the access list, with each project doc's own words on top ---

const projectDoc = (projectId: string | undefined) => {
  if (!projectId) return undefined;
  const name = projectDocName(projectId);
  return isSynced(name) ? docOf(name) : undefined;
};

function compose(): Library {
  const projects = access.projects.map((p): ProjectInfo => {
    const doc = projectDoc(p.id);
    if (!doc) return p;
    const m = projectMeta(doc);
    const health = projectHealth(doc)?.health;
    const { estimateUnit: _e, autoDone: _a, watchOff: _w, ...rest } = p;
    return {
      ...rest,
      name: m.name || p.name,
      ...(health ? { health } : {}),
      ...(m.estimateUnit && m.estimateUnit !== 'days' ? { estimateUnit: m.estimateUnit } : {}),
      ...(m.autoDone ? { autoDone: true as const } : {}),
      ...(m.watchOff ? { watchOff: true as const } : {}),
    };
  });
  const listed = new Set(access.canvases.map((c) => c.id));
  const canvases: CanvasEntry[] = [];
  for (const c of access.canvases) {
    const entry = projectDoc(c.projectId) && canvasEntry(projectDoc(c.projectId)!, c.id);
    if (entry?.trashedAt) continue;
    if (!entry) {
      canvases.push(c);
      continue;
    }
    // Which shape holds it and whether it's a template are the engine's to say (its index and templates)
    canvases.push({ ...c, title: entry.title, folder: entry.folder });
  }
  // A canvas the docs list and the access list doesn't yet (made by an agent, restored, made elsewhere): it shows at once
  const unknown: string[] = [];
  const trash: TrashedCanvas[] = [];
  for (const p of access.projects) {
    const doc = projectDoc(p.id);
    if (!doc) continue;
    for (const entry of projectCanvases(doc)) {
      if (listed.has(entry.id)) continue;
      unknown.push(entry.id);
      canvases.push({
        id: entry.id,
        title: entry.title,
        folder: entry.folder,
        createdAt: entry.createdAt,
        updatedAt: entry.createdAt,
        nodeCount: 0,
        projectId: p.id,
        myRole: 'editor',
        canManage: p.canManage,
      });
    }
    const mine = p.canManage || p.myRole === 'owner';
    for (const t of trashedCanvases(doc)) {
      if (!mine && t.createdBy !== personIn(p.id)?.id) continue;
      trash.push({ id: t.id, title: t.title, projectId: p.id, deletedBy: t.trashedBy?.name ?? '', deletedAt: t.trashedAt! });
    }
  }
  refreshFor(unknown);
  trash.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
  return { canvases, issues: access.issues, projects, trash, trashedProjects: access.gone, loaded, error };
}

/** One refresh for each canvas the access list hasn't seen, however many renders see it. */
const asked = new Set<string>();
function refreshFor(ids: string[]): void {
  const fresh = ids.filter((id) => !asked.has(id));
  if (!fresh.length) return;
  for (const id of fresh) asked.add(id);
  refreshLibrarySoon();
}

let cached: { key: string; value: Library } | undefined;
function snapshot(): Library {
  const key = `${accessVersion}:${docsVersion()}`;
  if (cached?.key !== key) cached = { key, value: compose() };
  return cached.value;
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  const off = subscribeDocs(fn);
  return () => {
    listeners.delete(fn);
    off();
  };
}

/** Projects, canvases and the trash as they are now, outside React (a click's handler). */
export const libraryNow = (): Library => snapshot();

/** Projects, canvases and the trash, read now. */
export function useLibrary(): Library {
  return useSyncExternalStore(subscribe, snapshot);
}

/** The canvases you can open (pickers, links). */
export function useCanvasList(): CanvasEntry[] {
  return useLibrary().canvases;
}

/** Your projects. */
export function useProjects(): ProjectInfo[] {
  return useLibrary().projects;
}

/** Re-asks the engine on focus: roles and new projects from elsewhere. */
export function useLibraryRefreshOnFocus(): void {
  useEffect(() => {
    const onFocus = () => refreshLibrarySoon(0);
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);
}

// --- Writes: into the project's doc, at once ---

export function writableProjectDoc(projectId: string | undefined) {
  const doc = projectDoc(projectId);
  if (!projectId || !doc) throw new Error('That project isn’t loaded yet. Try again in a moment.');
  if (isReadOnly(projectDocName(projectId))) throw new Error('This project is read-only.');
  return doc;
}

/** The project a canvas is in, from the access list or the docs. */
export const projectOfCanvas = (canvasId: string): string | undefined => placeOf(canvasId);
/** Who is signed in (the library's person). */
export const currentPerson = (): AppUser | undefined => me;

/** Who you are in a project: your account on its host when it's hosted, else the library's person. */
export const personIn = (projectId: string | undefined): AppUser | undefined => me && asIn(me, projectId);

const mapped = new WeakMap<AppUser, Map<string, AppUser>>();

/** `personIn` for a person shown in a project's pages (the canvas, the project page). */
export function asIn<U extends AppUser>(person: U, projectId: string | undefined): U {
  const there = projectId ? access.projects.find((p) => p.id === projectId)?.me : undefined;
  if (!there) return person;
  // The same object while nothing changed, so effects keyed on it don't run again each render
  const key = `${there.id}\n${there.name}`;
  const kept = mapped.get(person) ?? new Map<string, AppUser>();
  mapped.set(person, kept);
  if (!kept.has(key)) kept.set(key, { ...person, id: there.id, name: there.name });
  return kept.get(key) as U;
}

const placeOf = (canvasId: string) => access.canvases.find((c) => c.id === canvasId)?.projectId ?? findInDocs(canvasId);
function findInDocs(canvasId: string): string | undefined {
  for (const p of access.projects) {
    const doc = projectDoc(p.id);
    if (doc && canvasEntry(doc, canvasId)) return p.id;
  }
  return undefined;
}

export function renameCanvas(canvasId: string, title: string): void {
  updateCanvas(writableProjectDoc(placeOf(canvasId)), canvasId, { title: title.trim() || 'Untitled' });
}

export function trashCanvas(canvasId: string): void {
  const projectId = placeOf(canvasId);
  const by = personIn(projectId);
  trashEntry(writableProjectDoc(projectId), canvasId, {}, by ? { id: by.id, name: by.name } : undefined);
}

export function restoreCanvas(canvasId: string): void {
  restoreEntry(writableProjectDoc(findInDocs(canvasId)), canvasId);
}

/** Gone for good: the entry leaves the doc and the engine removes the canvas with all that's kept about it. */
export function purgeCanvas(canvasId: string): void {
  dropCanvas(writableProjectDoc(findInDocs(canvasId)), canvasId);
}

export function setProjectSettings(projectId: string, patch: { name?: string; watchOff?: boolean; autoDone?: boolean; estimateUnit?: EstimateUnit}): void {
  setProjectMeta(writableProjectDoc(projectId), {
    ...(patch.name !== undefined ? { name: patch.name.trim() || 'New project' } : {}),
    ...(patch.watchOff !== undefined ? { watchOff: patch.watchOff } : {}),
    ...(patch.autoDone !== undefined ? { autoDone: patch.autoDone } : {}),
    ...(patch.estimateUnit !== undefined ? { estimateUnit: patch.estimateUnit === 'days' ? null : patch.estimateUnit } : {}),
  });
}
