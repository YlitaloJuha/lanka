import { useSyncExternalStore } from 'react';
import type { ProjectView } from './router.ts';

export type SortKey = 'edited' | 'created' | 'name';

export interface SidebarPrefs {
  sort: SortKey;
  showEdited: boolean;
  showCreated: boolean;
  /** Project views left out of the rows under each project. */
  hiddenViews: ProjectView[];
  /** Per project id: views left out under that project too (its settings dialog). */
  projectViews: Record<string, ProjectView[]>;
}

const KEY = 'lanka.sidebar';
const DEFAULTS: SidebarPrefs = { sort: 'edited', showEdited: false, showCreated: false, hiddenViews: [], projectViews: {} };

const strings = (v: unknown): ProjectView[] => (Array.isArray(v) ? v.filter((x): x is ProjectView => typeof x === 'string') : []);

function read(): SidebarPrefs {
  try {
    const saved = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') } as SidebarPrefs;
    const per = saved.projectViews && typeof saved.projectViews === 'object' ? saved.projectViews : {};
    return { ...saved, hiddenViews: strings(saved.hiddenViews), projectViews: Object.fromEntries(Object.entries(per).map(([id, v]) => [id, strings(v)])) };
  } catch {
    return DEFAULTS;
  }
}

let prefs = read();
const subs = new Set<() => void>();

export function setSidebarPrefs(patch: Partial<SidebarPrefs>) {
  prefs = { ...prefs, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    // Private windows may refuse storage: the choice holds until reload
  }
  subs.forEach((cb) => cb());
}

/** Sidebar view options, kept per browser and shared by every part that shows or sets them. */
export function useSidebarPrefs() {
  const now = useSyncExternalStore(
    (cb) => (subs.add(cb), () => void subs.delete(cb)),
    () => prefs,
  );
  return [now, setSidebarPrefs] as const;
}

/** The views left out under one project: hidden everywhere, or there. */
export const hiddenUnder = (p: SidebarPrefs, projectId: string) => new Set([...p.hiddenViews, ...(p.projectViews[projectId] ?? [])]);

/** Shows or hides one view under one project. */
export function showViewIn(projectId: string, view: ProjectView, show: boolean) {
  const now = prefs.projectViews[projectId] ?? [];
  const next = show ? now.filter((v) => v !== view) : [...new Set([...now, view])];
  const rest = Object.fromEntries(Object.entries(prefs.projectViews).filter(([id]) => id !== projectId));
  setSidebarPrefs({ projectViews: next.length ? { ...rest, [projectId]: next } : rest });
}
