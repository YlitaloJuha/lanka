// My tasks: the items you own, grouped by when they are due (in this browser's time zone); in each group what you can
// start comes before what is blocked, then by due date and priority.

import { priorityRank, todayIso, type TrackedItem } from '@lanka/core';

export type TaskGroup = 'late' | 'today' | 'week' | 'later' | 'none' | 'proposals' | 'done';

export const TASK_GROUPS: TaskGroup[] = ['late', 'today', 'week', 'later', 'none', 'proposals', 'done'];

export const GROUP_LABELS: Record<TaskGroup, string> = {
  late: 'Late',
  today: 'Today',
  week: 'Next 7 days',
  later: 'Later',
  none: 'No date',
  proposals: 'Proposals',
  done: 'Done in the last 7 days',
};

/** Folded below the open work. */
export const FOLDED: TaskGroup[] = ['proposals', 'done'];

const WEEK_MS = 7 * 86_400_000;

export function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  return todayIso(new Date(y!, (m ?? 1) - 1, (d ?? 1) + days));
}

/** Not done and not a proposal: planned, in progress, or owned without a state yet. */
export const isOpen = (i: Pick<TrackedItem, 'state'>) => i.state !== 'done' && i.state !== 'not-planned';

/** Open with a due date before today. */
export const isTaskLate = (i: Pick<TrackedItem, 'state' | 'due'>, today: string) => isOpen(i) && !!i.due && i.due < today;

export function groupOf(i: TrackedItem, today: string, now: number): TaskGroup | undefined {
  if (i.state === 'done') return now - Date.parse(i.changedAt) < WEEK_MS ? 'done' : undefined;
  if (i.state === 'not-planned') return 'proposals';
  if (!i.due) return 'none';
  if (i.due < today) return 'late';
  if (i.due === today) return 'today';
  return i.due <= addDays(today, 7) ? 'week' : 'later';
}

const byDue = (a: TrackedItem, b: TrackedItem) =>
  Number(!!a.blocked) - Number(!!b.blocked) ||
  (a.due ?? '9999').localeCompare(b.due ?? '9999') ||
  priorityRank(a.priority) - priorityRank(b.priority) ||
  Number(b.state === 'in-progress') - Number(a.state === 'in-progress') ||
  a.label.localeCompare(b.label, undefined, { numeric: true });

/** Non-empty groups in order; done ones newest first. */
export function groupTasks(items: TrackedItem[], today = todayIso(), now = Date.now()): { group: TaskGroup; items: TrackedItem[] }[] {
  const by = new Map<TaskGroup, TrackedItem[]>();
  for (const i of items) {
    const g = groupOf(i, today, now);
    if (g) by.set(g, [...(by.get(g) ?? []), i]);
  }
  return TASK_GROUPS.filter((g) => by.has(g)).map((group) => ({
    group,
    items: by.get(group)!.sort(group === 'done' ? (a, b) => b.changedAt.localeCompare(a.changedAt) : byDue),
  }));
}

export const lateCount = (items: TrackedItem[] | undefined, today = todayIso()) => items?.filter((i) => isTaskLate(i, today)).length ?? 0;
