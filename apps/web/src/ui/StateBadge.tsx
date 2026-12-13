// Spec-tracking states: one icon and colour token per state (late comes from the due date), used everywhere a state shows;
// an item's priority, whether it is blocked and how far its children are; and an item's pull or merge request, in the
// linked host's words, and what is out of step with the code (G4b).

import { Ban, ChevronDown, ChevronUp, ChevronsDown, ChevronsUp, Circle, CircleAlert, CircleCheck, CircleDashed, CircleDot, Equal, ListChecks, Milestone, TriangleAlert, type LucideIcon } from 'lucide-react';
import {
  DRIFT_LABELS,
  GIT_WORDS,
  LATE_LABEL,
  PRIORITY_LABELS,
  estimateText,
  isLate,
  milestoneLabel,
  stateLabel,
  type EstimateUnit,
  type ItemMilestone,
  type MarkerColour,
  type MilestoneKind,
  todayIso,
  type DriftRule,
  type GitWords,
  type ItemIssue,
  type ItemPull,
  type TrackPriority,
  type TrackState,
} from '@lanka/core';
import { formatDue, formatFullDay, relativeDay } from './dates.ts';
import { Detail, DetailCard } from './Detail.tsx';
import { CI_TEXT, CiIcon, PullIcon, useRepoContext } from './RepoChip.tsx';

export type StateLook = TrackState | 'late';

export const STATE_ICON: Record<StateLook, LucideIcon> = {
  'not-planned': CircleDashed,
  planned: Circle,
  'in-progress': CircleDot,
  done: CircleCheck,
  late: CircleAlert,
};

/** How an item looks: its state, or late when its due date has passed while planned or in progress. */
export function stateLook(f: { state?: TrackState; due?: string }, today = todayIso()): StateLook | undefined {
  if (isLate(f, today)) return 'late';
  return f.state;
}

export const lookLabel = (look: StateLook) => (look === 'late' ? LATE_LABEL : stateLabel(look));

/** "In progress · High priority · due 20 Nov · Ann Lee": for titles and screen readers. */
export function trackSummary(f: { state?: TrackState; due?: string; owner?: string; priority?: TrackPriority }, ownerName?: string, today = todayIso()): string {
  const look = stateLook(f, today);
  return [look && lookLabel(look), f.priority && priorityText(f.priority), f.due && `due ${formatDue(f.due)}`, ownerName && `owner ${ownerName}`].filter(Boolean).join(' · ');
}

/** A tracked item's detail popover: its state, then priority, dates in full, owner, blockers and children; `hint` says how to change it. */
export function TrackCard({ facts, ownerName, blockers, progress, hint }: { facts: { state?: TrackState; due?: string; start?: string; priority?: TrackPriority }; ownerName?: string; blockers?: string[]; progress?: { done: number; total: number }; hint?: string }) {
  const today = todayIso();
  const look = stateLook(facts, today);
  const day = (iso: string) => `${formatFullDay(iso)} · ${relativeDay(iso)}`;
  const rows: [string, string][] = [];
  if (facts.priority) rows.push(['Priority', PRIORITY_LABELS[facts.priority]]);
  if (facts.start) rows.push(['Starts', day(facts.start)]);
  if (facts.due) rows.push(['Due', day(facts.due)]);
  if (ownerName) rows.push(['Owner', ownerName]);
  if (blockers?.length) rows.push(['Blocked by', blockers.join(', ')]);
  if (progress) rows.push(['Children', `${progress.done} of ${progress.total} done`]);
  return (
    <DetailCard
      icon={look ? <StateIcon look={look} size={13} /> : <CircleDashed size={13} aria-hidden />}
      title={look ? lookLabel(look) : 'No state yet'}
      aside={look === 'late' && facts.state ? stateLabel(facts.state) : undefined}
      rows={rows}
    >
      {hint}
    </DetailCard>
  );
}

// --- Priority, blockers, children ---

export const PRIORITY_ICON: Record<TrackPriority, LucideIcon> = {
  'very-high': ChevronsUp,
  high: ChevronUp,
  medium: Equal,
  low: ChevronDown,
  'very-low': ChevronsDown,
};

/** "High priority". */
export const priorityText = (p: TrackPriority) => `${PRIORITY_LABELS[p]} priority`;

/** The priority's icon in its colour (an arrow's shape tells it apart without colour). */
export function PriorityIcon({ priority, size = 12, title = true }: { priority?: TrackPriority; size?: number; title?: boolean }) {
  if (!priority) return null;
  const Icon = PRIORITY_ICON[priority];
  return (
    <span className={`lk-priority is-${priority}`} {...(title ? { title: priorityText(priority) } : {})} role="img" aria-label={priorityText(priority)}>
      <Icon size={size} aria-hidden />
    </span>
  );
}

/** "Blocked by Login API (+1)": what it waits on, in words; every name in its detail popover. */
export function BlockedChip({ by = [], size = 11 }: { by?: string[]; size?: number }) {
  return (
    <Detail
      className="lk-blocked"
      tip={
        <DetailCard icon={<Ban size={13} aria-hidden />} title="Blocked" aside={by.length > 1 ? `${by.length} items` : undefined}>
          {by.length ? `Waits on ${by.join(', ')}: it can start once ${by.length === 1 ? 'that is' : 'those are'} done.` : 'It waits on something not done yet.'}
        </DetailCard>
      }
    >
      <Ban size={size} aria-hidden />
      {by.length ? (
        <>
          <span className="lk-blocked-by">Blocked by {by[0]}</span>
          {by.length > 1 && <span> (+{by.length - 1})</span>}
          {by.length > 1 && <span className="sr-only">: {by.slice(1).join(', ')}</span>}
        </>
      ) : (
        'Blocked'
      )}
    </Detail>
  );
}

/** "3/5": a parent's children done and in all. */
export function ProgressChip({ done, total, size = 11 }: { done: number; total: number; size?: number }) {
  const text = `${done} of ${total} ${total === 1 ? 'child' : 'children'} done`;
  return (
    <Detail
      className={`lk-progress ${done === total ? 'is-done' : ''}`}
      label={text}
      tip={
        <DetailCard icon={<ListChecks size={13} aria-hidden />} title="Children" aside={`${Math.round((done / total) * 100)}%`} sub={text}>
          <span className="lk-tip-bar" aria-hidden>
            <span style={{ width: `${(done / total) * 100}%` }} />
          </span>
        </DetailCard>
      }
    >
      <ListChecks size={size} aria-hidden /> {done}/{total}
    </Detail>
  );
}

/** An item's labels as small chips. */
export function LabelChips({ labels }: { labels?: string[] }) {
  if (!labels?.length) return null;
  return (
    <span className="lk-labels" aria-label={`Labels: ${labels.join(', ')}`}>
      {labels.map((l) => (
        <span key={l} className="lk-label" title={l}>
          {l}
        </span>
      ))}
    </span>
  );
}

/** The highlighter's colours on an item: a swatch and its name, so the colour isn't all that says so. `words`: on a note, it's some of its words. */
export function MarkChips({ marks, words }: { marks?: MarkerColour[]; words?: boolean }) {
  if (!marks?.length) return null;
  const what = words ? 'Words highlighted' : 'Highlighted';
  return (
    <span className="lk-marks">
      {marks.map((c) => (
        <span key={c} className="lk-mark-chip" title={`${what} ${c}`} aria-label={`${what} ${c}`}>
          <i className={`lk-mark-swatch is-${c}`} aria-hidden /> {c[0]!.toUpperCase() + c.slice(1)}
        </span>
      ))}
    </span>
  );
}

/** "3 d" in the project's unit. */
export function EstimateChip({ estimate, unit }: { estimate?: number; unit?: EstimateUnit }) {
  if (estimate === undefined) return null;
  const text = estimateText(estimate, unit);
  return (
    <Detail className="lk-estimate" tip={<DetailCard title="Estimate" aside={text} sub="How long it should take, in the project's unit" />}>
      {text}
    </Detail>
  );
}

/** A milestone's icon (a milestone post). */
export const MILESTONE_ICON: Record<MilestoneKind, LucideIcon> = { release: Milestone };

/** An item's milestone, by name; `via` a parent shows as such. */
export function MilestoneChips({ milestones }: { milestones?: ItemMilestone[] }) {
  if (!milestones?.length) return null;
  return (
    <span className="lk-labels">
      {milestones.map((m) => {
        const Icon = m.kind ? MILESTONE_ICON[m.kind] : Milestone;
        const what = m.kind ? milestoneLabel(m) : `${m.name}: no milestone of the project has this name`;
        return (
          <Detail
            key={m.name}
            className={`lk-milestone ${m.via ? 'is-via' : ''} ${m.kind ? '' : 'is-unknown'} ${m.state === 'closed' ? 'is-closed' : ''}`}
            tip={<DetailCard icon={<Icon size={13} aria-hidden />} title={m.name} aside={m.state === 'closed' ? 'Closed' : undefined} sub={what}>{m.via ? `From its parent ${m.via}` : undefined}</DetailCard>}
          >
            <Icon size={11} aria-hidden />
            {m.name}
          </Detail>
        );
      })}
    </span>
  );
}

/** The state's icon in its colour. */
export function StateIcon({ look, size = 12 }: { look: StateLook; size?: number }) {
  const Icon = STATE_ICON[look];
  return <Icon size={size} className={`lk-state-icon is-${look}`} aria-hidden />;
}

// --- Items and the code ---

/** "PR #44 Git board styles · merged · CI passed" (GitLab: "MR !44 …"), plus more and what is out of step. */
export function describePulls(pulls: ItemPull[], drift: DriftRule[] = [], w: GitWords = GIT_WORDS.github): string {
  const p = pulls[0]!;
  return [
    `${p.via === 'mention' ? 'Mentioned in' : w.requestShort} ${w.requestMark}${p.number} ${p.title}`,
    p.state,
    p.ci && CI_TEXT[p.ci],
    pulls.length > 1 && `${pulls.length - 1} more`,
    ...drift.map((d) => DRIFT_LABELS[d]),
  ]
    .filter(Boolean)
    .join(' · ');
}

/** "Issue #13 Login with SSO · closed · Issue closed, not done" */
export function describeIssues(issues: ItemIssue[], drift: DriftRule[] = []): string {
  const i = issues[0]!;
  return [`${i.via === 'mention' ? 'Mentioned in issue' : 'Issue'} #${i.number} ${i.title}`, i.state, issues.length > 1 && `${issues.length - 1} more`, ...drift.map((d) => DRIFT_LABELS[d])].filter(Boolean).join(' · ');
}

const stopDrag = (e: { stopPropagation(): void }) => e.stopPropagation();

/** An item's pull or merge request as a chip ("#44 merged ✓"), red when its CI fails, and its issue ("◉ #13"); links to them on their host. */
export function CodeBadge({ pulls, issues = [], drift = [] }: { pulls: ItemPull[]; issues?: ItemIssue[]; drift?: DriftRule[] }) {
  const w = useRepoContext()?.words ?? GIT_WORDS.github;
  const p = pulls[0];
  const i = issues[0];
  if (!p && !i) return null;
  const text = p && describePulls(pulls, drift, w);
  const issueText = i && describeIssues(issues, p ? [] : drift);
  return (
    <>
      {p && (
        <a className={`lk-repo-chip lk-code-badge nodrag ${p.ci === 'failure' ? 'is-failure' : `is-${p.state}`}`} href={p.url} target="_blank" rel="noopener noreferrer" title={text} aria-label={text} onPointerDown={stopDrag}>
          <PullIcon state={p.state} />
          <span className="rc-label">
            {w.requestMark}
            {p.number}
          </span>
          {p.state !== 'open' && <span className="rc-state">{p.state}</span>}
          <CiIcon ci={p.ci} />
          {pulls.length > 1 && <span className="rc-state">+{pulls.length - 1}</span>}
        </a>
      )}
      {i && (
        <a className={`lk-repo-chip lk-code-badge nodrag is-${i.state}`} href={i.url} target="_blank" rel="noopener noreferrer" title={issueText} aria-label={issueText} onPointerDown={stopDrag}>
          <CircleDot size={12} className="rc-kind" aria-hidden />
          <span className="rc-label">#{i.number}</span>
          {i.state !== 'open' && <span className="rc-state">{i.state}</span>}
          {issues.length > 1 && <span className="rc-state">+{issues.length - 1}</span>}
        </a>
      )}
    </>
  );
}

/** What is out of step with the code, as words with a warning icon (never colour alone). */
export function DriftNote({ drift, changed }: { drift: DriftRule[]; changed?: string[] }) {
  if (!drift.length) return null;
  const text = drift.map((d) => (d === 'file-changed' && changed?.length ? `${DRIFT_LABELS[d]}: ${changed.join(', ')}` : DRIFT_LABELS[d])).join(' · ');
  return (
    <Detail className="lk-drift" tip={<DetailCard icon={<TriangleAlert size={13} aria-hidden />} title="Out of step with the code" sub={text} />}>
      <TriangleAlert size={11} aria-hidden />
      <span className="lk-drift-text">{text}</span>
    </Detail>
  );
}
