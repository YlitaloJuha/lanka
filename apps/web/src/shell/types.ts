// What the shell knows about the page in view, and the badges it shows.

import type { AppUser, CanvasRole, EstimateUnit, ProjectRole, RepoSummary } from '@lanka/core';

/** A count, a dot, a red dot (`error`), or a count with a red dot while it grew since it was last looked at. */
export type Badge = number | 'dot' | 'error' | { count: number; unseen: boolean } | undefined;

export interface ShellContext {
  me: AppUser;
  /** The open canvas's project, or the project page's. */
  project?: { id: string; name: string; role?: ProjectRole; repo?: RepoSummary; estimateUnit?: EstimateUnit };
  canvas?: { id: string; title: string; role: CanvasRole };
  page: 'canvas' | 'project' | 'settings' | 'tasks' | 'empty';
}
