// A tracked item's detail popover in lists (My tasks, a project's Tasks): its state, deadline, owner, milestones and
// labels, where it lives, and its newest changes.

import { CircleDashed } from 'lucide-react';
import { PRIORITY_LABELS, estimateText, todayIso, type TrackedItem } from '@lanka/core';
import { DetailCard } from '../ui/Detail.tsx';
import { formatFullDay, relativeDay, relativeTime } from '../ui/dates.ts';
import { StateIcon, lookLabel, stateLook } from '../ui/StateBadge.tsx';

export function ItemCard({ item, hint }: { item: TrackedItem; hint?: string }) {
  const look = stateLook(item, todayIso());
  const day = (iso: string) => `${formatFullDay(iso)} · ${relativeDay(iso)}`;
  const rows: [string, string][] = [];
  if (item.due) rows.push(['Due', day(item.due)]);
  if (item.start) rows.push(['Started', day(item.start)]);
  rows.push(['Owner', item.owner?.name ?? 'Nobody']);
  if (item.priority) rows.push(['Priority', PRIORITY_LABELS[item.priority]]);
  if (item.estimate !== undefined) rows.push(['Estimate', estimateText(item.estimate, item.estimateUnit)]);
  if (item.milestones?.length) rows.push(['Milestone', item.milestones.map((m) => (m.via ? `${m.name} (from ${m.via})` : m.name)).join(', ')]);
  if (item.labels?.length) rows.push(['Labels', item.labels.join(', ')]);
  if (item.blocked) rows.push(['Blocked by', (item.blockedBy ?? []).filter((b) => b.found && b.state !== 'done').map((b) => b.label ?? b.ref).join(', ') || 'An open item']);
  if (item.children) rows.push(['Children', `${item.children.done} of ${item.children.total} done`]);
  rows.push(['On', [item.canvasTitle, item.project].filter(Boolean).join(' · ')]);
  for (const [i, r] of (item.recent ?? []).entries()) rows.push([i ? '' : 'Recent', `${r.what} · ${r.by}, ${relativeTime(r.at)}`]);
  if (!item.recent?.length) rows.push(['Changed', relativeTime(item.changedAt)]);
  return (
    <DetailCard
      icon={look ? <StateIcon look={look} size={13} /> : <CircleDashed size={13} aria-hidden />}
      title={item.label}
      aside={look ? lookLabel(look) : 'No state'}
      rows={rows}
    >
      {hint}
    </DetailCard>
  );
}
