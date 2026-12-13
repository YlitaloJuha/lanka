// Milestones: a project's targets (a prototype, a review, a release). Their definitions live with the project (the server's database); items
// belong to them by name, in their own facts (`milestones` in canvas.json, `milestone <name>` parts of a `%% lanka`
// line). An item that names no milestone of a kind takes its parent's (up the chain), so an epic in a release brings
// its children along.

import { type ItemMilestone, type MilestoneKind, type MilestoneProgress, type MilestoneState } from '../api.ts';
import { trackDate, type TrackState } from '../canvases/format.ts';
import { todayIso } from '../canvases/format.ts';
import { isLate } from './track.ts';

/** What a milestone's goal and tag may hold, and how many a project keeps. */
export const MAX_MILESTONE_GOAL = 300;
export const MAX_MILESTONE_TAG = 100;
export const MAX_PROJECT_MILESTONES = 300;
/** Former names a milestone answers to after renames. */
export const MAX_MILESTONE_ALIASES = 10;
/** How far up the parent chain a milestone is inherited. */
const MAX_DEPTH = 12;

const DAY = 86_400_000;

/** A milestone as it reads in lists: its name. */
export const milestoneLabel = (m: { name: string }): string => m.name;

/** Calendar days from `a` to `b` (both `YYYY-MM-DD`). */
export function daysBetween(a: string, b: string): number {
  const ms = (d: string) => {
    const [y, m, day] = d.split('-').map(Number);
    return Date.UTC(y!, m! - 1, day!);
  };
  return Math.round((ms(b) - ms(a)) / DAY);
}

/** Closed; open and not started yet (a start after today); else current. */
export function milestoneState(m: { start?: string; closedAt?: string }, today = todayIso()): MilestoneState {
  if (m.closedAt) return 'closed';
  return m.start && m.start > today ? 'upcoming' : 'current';
}

/** Days from today to its end, for open milestones with one (negative: past it). */
export const daysLeft = (m: { due?: string; closedAt?: string }, today = todayIso()): number | undefined => (m.due && !m.closedAt ? daysBetween(today, m.due) : undefined);

/** "4 days left", "Ends today", "2 days over". */
export function daysLeftText(n: number): string {
  if (n === 0) return 'Ends today';
  if (n > 0) return `${n} ${n === 1 ? 'day' : 'days'} left`;
  return `${-n} ${n === -1 ? 'day' : 'days'} over`;
}

/** The milestone a name means: a current name first, then a former one (any case). */
export function findMilestone<T extends { name: string; aliases?: string[] }>(list: readonly T[], name: string): T | undefined {
  const key = name.trim().toLowerCase();
  return list.find((m) => m.name.toLowerCase() === key) ?? list.find((m) => m.aliases?.some((a) => a.toLowerCase() === key));
}

/** What's wrong with a milestone's dates, or undefined: nothing ends before it starts. */
export function milestoneDatesProblem(_kind: MilestoneKind, start: string | undefined, due: string | undefined): string | undefined {
  if (start !== undefined && !trackDate(start)) return 'start is a date, YYYY-MM-DD';
  if (due !== undefined && !trackDate(due)) return 'due is a date, YYYY-MM-DD';
  if (start && due && due < start) return 'It ends before it starts';
  return undefined;
}

/** The next open milestone of the same kind after `m` in the project's order (else the first open one before it). */
export function nextMilestone<T extends { id: string; kind: MilestoneKind; closedAt?: string }>(ordered: readonly T[], m: { id: string; kind: MilestoneKind }): T | undefined {
  const at = ordered.findIndex((x) => x.id === m.id);
  const open = (x: T) => x.id !== m.id && x.kind === m.kind && !x.closedAt;
  return ordered.slice(at + 1).find(open) ?? ordered.slice(0, Math.max(0, at)).find(open);
}

/** A milestone as items resolve to it. */
export interface MilestoneDef {
  id: string;
  name: string;
  kind: MilestoneKind;
  state: MilestoneState;
}

/**
 * Each item's milestones: the names it gives (resolved, or kept as written when no milestone has them), then for each
 * kind it names none of, the nearest ancestor's milestone of that kind (`via` that ancestor's label).
 */
export function itemMilestones<I>(
  items: Iterable<I>,
  o: {
    keyOf(i: I): string;
    namesOf(i: I): string[] | undefined;
    labelOf(i: I): string;
    /** Its parent, when found (and in the same project). */
    parentOf(i: I): I | undefined;
    resolve(name: string, i: I): MilestoneDef | undefined;
  },
): Map<string, ItemMilestone[]> {
  const out = new Map<string, ItemMilestone[]>();
  const own = (i: I): ItemMilestone[] =>
    (o.namesOf(i) ?? []).map((name) => {
      const d = o.resolve(name, i);
      return d ? { name: d.name, id: d.id, kind: d.kind, state: d.state } : { name };
    });
  for (const i of items) {
    const list = own(i);
    const have = new Set(list.flatMap((m) => (m.kind ? [m.kind] : [])));
    const seen = new Set([o.keyOf(i)]);
    let p = o.parentOf(i);
    for (let depth = 0; p && have.size < 2 && depth < MAX_DEPTH && !seen.has(o.keyOf(p)); depth++) {
      seen.add(o.keyOf(p));
      for (const m of own(p)) {
        if (!m.kind || have.has(m.kind) || list.some((x) => x.id === m.id)) continue;
        have.add(m.kind);
        list.push({ ...m, via: o.labelOf(p) });
      }
      p = o.parentOf(p);
    }
    if (list.length) out.set(o.keyOf(i), list);
  }
  return out;
}

/** An item as progress counts it. */
export interface ProgressItem {
  key: string;
  state?: TrackState;
  due?: string;
  estimate?: number;
  blocked?: boolean;
  /** Its parent's key, to find parents whose children carry the estimates. */
  parentKey?: string;
}

/** How far the items of one milestone are (proposals left out). A parent's own estimate counts only when none of its
 *  children in the milestone (`all` of its items, when `items` is a part of them) has an estimate: theirs stand for it.
 *  An item without one under such a parent is covered by it, not unestimated. */
export function milestoneProgress(items: readonly ProgressItem[], today = todayIso(), all: readonly ProgressItem[] = items): MilestoneProgress {
  const counted = items.filter((i) => i.state !== 'not-planned');
  const whole = all.filter((i) => i.state !== 'not-planned');
  const byKey = new Map(whole.map((i) => [i.key, i]));
  const split = new Set(whole.flatMap((i) => (i.estimate !== undefined && i.parentKey && byKey.has(i.parentKey) ? [i.parentKey] : [])));
  const covered = (i: ProgressItem) => {
    let p = i.parentKey ? byKey.get(i.parentKey) : undefined;
    for (let depth = 0; p && depth < MAX_DEPTH; depth++, p = p.parentKey ? byKey.get(p.parentKey) : undefined) if (p.estimate !== undefined) return !split.has(p.key);
    return false;
  };
  const p: MilestoneProgress = { items: 0, done: 0, inProgress: 0, estimate: 0, estimateDone: 0, unestimated: 0, late: 0, blocked: 0 };
  for (const i of counted) {
    p.items++;
    if (i.state === 'done') p.done++;
    if (i.state === 'in-progress') p.inProgress++;
    if (isLate(i, today)) p.late++;
    if (i.blocked && i.state !== 'done') p.blocked++;
    if (split.has(i.key)) continue;
    if (i.estimate === undefined) p.unestimated += covered(i) ? 0 : 1;
    else {
      p.estimate += i.estimate;
      if (i.state === 'done') p.estimateDone += i.estimate;
    }
  }
  p.estimate = Math.round(p.estimate * 100) / 100;
  p.estimateDone = Math.round(p.estimateDone * 100) / 100;
  return p;
}
