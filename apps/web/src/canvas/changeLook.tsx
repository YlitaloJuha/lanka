// How a change reads: its kind as a word, flags as an icon plus a word (never colour alone), and when it started.

import { CalendarClock, Network, Target } from 'lucide-react';
import { CHANGE_FLAGS, FLAG_LABELS, type CanvasChange, type ChangeFlag, type ChangeKind } from '@lanka/core';
import { formatShortDateTime, formatTime, isToday } from '../ui/dates.ts';

export const KIND_LABELS: Record<ChangeKind, string> = {
  edited: 'Edited',
  new: 'New',
  deleted: 'Deleted',
  added: 'Tracked',
  removed: 'Untracked',
  state: 'State',
  start: 'Start date',
  due: 'Due date',
  owner: 'Assignee',
  priority: 'Priority',
  estimate: 'Estimate',
  labels: 'Labels',
  milestone: 'Milestone',
  parent: 'Parent',
  blocker: 'Blocked by',
  files: 'Files',
  late: 'Late',
  stale: 'Stale',
  unassigned: 'No owner',
  votes: 'Votes',
  drift: 'Code',
  pr: 'Pull request',
};

const FLAG_ICONS = { architecture: Network, scope: Target, dates: CalendarClock } as const;

export function FlagChip({ flag, size = 12 }: { flag: ChangeFlag; size?: number }) {
  const Icon = FLAG_ICONS[flag];
  return (
    <span className={`ch-flag is-${flag}`}>
      <Icon size={size} aria-hidden /> {FLAG_LABELS[flag]}
    </span>
  );
}

/** A change's summary beside its kind ("Due date 2026-11-20 → …", not "Due date due …"). */
export const summaryOf = (c: CanvasChange) => c.summary.replace(/^(due|start|owner|priority|estimate|parent|labels) /, (m, k: string) => (k === c.kind ? '' : m));

/** "14:05" today, else "14 Oct, 14:05". */
export const sinceLabel = (iso: string) => (isToday(iso) ? `today ${formatTime(iso)}` : formatShortDateTime(iso));

/** The flags of several changes, once each, in order. */
export const flagsOf = (list: CanvasChange[]): ChangeFlag[] => CHANGE_FLAGS.filter((f) => list.some((c) => c.flags.includes(f)));

/** "Bea" or "Bea and Cai" or "Bea, Cai and 2 more". */
export function names(list: string[]): string {
  const all = [...new Set(list)];
  if (all.length <= 2) return all.join(' and ');
  return `${all.slice(0, 2).join(', ')} and ${all.length - 2} more`;
}
