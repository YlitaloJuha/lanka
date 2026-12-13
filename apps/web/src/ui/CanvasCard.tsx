// A canvas's detail popover (sidebar rows, ⌘K): its last edit, who made it and what changed, its notes and items.

import { useEffect } from 'react';
import { FileText, LayoutTemplate } from 'lucide-react';
import { refreshLibraryIfOld } from '../data/library.ts';
import type { CanvasEntry } from '@lanka/core';
import { DetailCard, editRows } from './Detail.tsx';
import { formatFullDateTime, relativeTime } from './dates.ts';

const STALE_MS = 15_000;

export function CanvasCard({ entry, project, changed, meter, hint }: { entry: CanvasEntry; project?: string; changed?: number; meter?: { done: number; total: number }; hint?: string }) {
  // Opening it fetches the list again when it is old: the last edit fills in
  useEffect(() => {
    refreshLibraryIfOld(STALE_MS);
  }, []);
  const e = entry.lastEdit;
  const rows = e ? editRows(e) : [['Last edit', `${relativeTime(entry.updatedAt)}`] as [string, string]];
  rows.push(['Notes', String(entry.nodeCount)]);
  if (meter?.total) rows.push(['Items', `${meter.done} of ${meter.total} done`]);
  if (changed && changed > 0) rows.push(['New', `${changed} ${changed === 1 ? 'change' : 'changes'} since you last looked`]);
  else if (changed && changed < 0) rows.push(['New', "You haven't opened it yet"]);
  rows.push(['Created', formatFullDateTime(entry.createdAt)]);
  const Icon = entry.template ? LayoutTemplate : FileText;
  return (
    <DetailCard
      icon={<Icon size={13} aria-hidden />}
      title={entry.title}
      aside={entry.myRole === 'viewer' ? 'View only' : entry.template ? 'Template' : undefined}
      sub={project}
      rows={rows}
    >
      {hint}
    </DetailCard>
  );
}

/** "edited 3 hours ago by Ann", for a row's second line. */
export function editedWords(entry: CanvasEntry): string {
  const e = entry.lastEdit;
  return e ? `edited ${relativeTime(e.at)} by ${e.by}` : `edited ${relativeTime(entry.updatedAt)}`;
}
