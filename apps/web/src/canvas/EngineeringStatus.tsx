import { useMemo, useState } from 'react';
import { ViewportPortal, useViewportStore } from '@xyflow/react';
import { Ban, ChevronRight, CircleDashed, ClipboardCheck, ListChecks, Paperclip, Scan, TriangleAlert, X } from 'lucide-react';
import { linkKey, nodePages, nodesMap, type TrackItem } from '@lanka/core';
import { useCanvasReviews } from '../data/project.ts';
import { useCanvas } from '../editor/canvas-context.ts';
import { useCanvasItems } from '../tasks/useFeatures.ts';
import { useItemLinks } from '../tasks/useItemLinks.ts';
import { lookLabel, stateLook, StateIcon } from '../ui/StateBadge.tsx';
import { reviewChanges, verification } from '../tasks/verification.ts';
import { VerificationReviews, type Checks } from './VerificationReviews.tsx';
import { useFitCanvas } from './CanvasView.tsx';
import type { TextFlowNode } from './types.ts';

export type StatusView = 'progress' | 'blocked' | 'checks';
type Task = { item: TrackItem; blocked: boolean };

function ProgressRing({ done, total }: { done: number; total: number }) {
  return <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden>
    <circle cx="8" cy="8" r="6" opacity=".22" />
    {done > 0 && <circle cx="8" cy="8" r="6" transform="rotate(-90 8 8)" pathLength="1" strokeDasharray={`${done / total} 1`} />}
  </svg>;
}

export default function EngineeringStatus({ nodes, view, change, trace, review, close, reviewing, setReviewing }: {
  reviewing?: string;
  setReviewing(id?: string): void;
  nodes: TextFlowNode[];
  view: StatusView;
  change(view: StatusView): void;
  trace(id: string, key: string, label: string): void;
  review(id: string): void;
  close(): void;
}) {
  const { doc, canvasId } = useCanvas();
  const reviews = useCanvasReviews(canvasId);
  const { items, titles } = useCanvasItems(doc);
  const links = useItemLinks();
  const tasks = useMemo(() => {
    const groups = new Map<string, Task[]>();
    let blocked = 0, done = 0;
    for (const item of items) {
      const waiting = !!links?.relations.get(linkKey({ canvasId, nodeId: item.nodeId, key: item.key }))?.blocked;
      if (item.state === 'done') done++;
      if (waiting) blocked++;
      if (view === 'blocked' && !waiting) continue;
      const group = groups.get(item.nodeId) ?? [];
      group.push({ item, blocked: waiting });
      groups.set(item.nodeId, group);
    }
    return { groups, blocked, done };
  }, [items, links, canvasId, view]);
  const summaries = useMemo(() => {
    const results = new Map<string, ReturnType<typeof verification>>();
    const map = nodesMap(doc);
    for (const [id, title] of titles) {
      const node = map.get(id);
      const pages = node && nodePages(node);
      if (!pages) continue;
      results.set(id, verification(title, pages.toArray().map((p) => p.toString())));
    }
    return results;
  }, [doc, titles]);
  const checks = useMemo(() => {
    const groups = new Map<string, Checks>();
    let total = 0, checked = 0, stale = 0;
    for (const [id, summary] of summaries) {
      const history = reviews?.get(id) ?? [];
      if (!summary.total && !summary.evidence && !history.length) continue;
      const changes = history[0] && reviewChanges(history[0].snapshot, summary.snapshot);
      if (changes?.changed) stale++;
      groups.set(id, { ...summary, title: titles.get(id) || 'Untitled', history, changes });
      total += summary.total;
      checked += summary.checked;
    }
    return { groups, total, checked, stale };
  }, [summaries, titles, reviews]);
  const fit = useFitCanvas();
  const matches = view === 'checks' ? checks.groups : tasks.groups;
  return (
    <>
      <div className="lk-toolbar lk-engineering" role="group" aria-label="Engineering status">
        <button className="lk-tool" aria-pressed={view === 'progress'} onClick={() => change('progress')}>
          <ProgressRing done={tasks.done} total={items.length} /><span>{tasks.done} of {items.length} done</span>
        </button>
        <button className="lk-tool" aria-pressed={view === 'blocked'} onClick={() => change('blocked')}>
          <Ban size={14} aria-hidden /> Blocked<span>{tasks.blocked}</span>
        </button>
        <button className="lk-tool" aria-pressed={view === 'checks'} onClick={() => change('checks')}>
          <ListChecks size={15} aria-hidden /> Checks<span>{checks.checked} of {checks.total}</span>
          {!!checks.stale && view !== 'checks' && <TriangleAlert size={14} className="lk-review-alert" aria-label="Needs review" />}
        </button>
        {view === 'checks' && reviews && !!checks.groups.size &&
          <button className="lk-tool" aria-haspopup="dialog" onClick={() => setReviewing('')}>
            <ClipboardCheck size={15} aria-hidden /> Reviews
            {!!checks.stale && <span className="lk-review-alert">{checks.stale} {checks.stale === 1 ? 'needs' : 'need'} review</span>}
          </button>}
        <button className="icon" aria-label="Fit matching notes" title="Fit matching notes" disabled={!matches.size} onClick={() => fit([...matches.keys()])}><Scan size={15} /></button>
        <button className="icon" aria-label="Close status" title="Close status (Esc)" onClick={close}><X size={15} /></button>
        {!matches.size && <div role="status" className="lk-engineering-empty">
          {view === 'checks' ? 'Add a Markdown checklist under “## Acceptance criteria” and link reports under “## Evidence”.'
            : view === 'blocked' ? 'No blocked tasks on this canvas.' : 'Give a note or diagram shape a state to track its progress.'}
        </div>}
      </div>
      {reviewing !== undefined && reviews && <VerificationReviews groups={checks.groups} initial={reviewing} read={review} close={() => setReviewing(undefined)} />}
      <ViewportPortal>
        {nodes.map((node) => {
          const group = view === 'checks' ? undefined : tasks.groups.get(node.id);
          const summary = view === 'checks' ? checks.groups.get(node.id) : undefined;
          if (!group && !summary) return null;
          return <StatusPin key={node.id} node={node} tasks={group} checks={summary} trace={trace} review={summary?.changes?.changed ? setReviewing : review} />;
        })}
      </ViewportPortal>
    </>
  );
}

function StatusPin({ node, tasks, checks, trace, review }: {
  node: TextFlowNode;
  tasks?: Task[];
  checks?: Checks;
  trace(id: string, key: string, label: string): void;
  review(id: string): void;
}) {
  const [picked, setPicked] = useState<string>();
  const width = node.measured?.width ?? 0;
  const x = node.position.x + width;
  const bottom = node.position.y + (node.measured?.height ?? 0);
  // A cover or checklist can push the bottom below the viewport. Keep the action on the visible edge.
  const zoom = useViewportStore((s) => s.transform[2]);
  const edge = useViewportStore((s) => {
    const [left, top, z] = s.transform;
    if (left + x * z <= 0 || left + x * z > s.width || top + bottom * z < 0) return;
    if (top + bottom * z <= s.height - 22) return 'bottom';
    if (top + node.position.y * z >= 22 && top + node.position.y * z < s.height) return 'top';
  });
  if (!edge || !zoom || !width || node.dragging) return null;
  const y = edge === 'top' ? node.position.y : bottom;
  const index = Math.max(0, tasks?.findIndex((t) => t.item.key === picked) ?? 0);
  const task = tasks?.[index];
  const look = task && stateLook(task.item);
  const state = task?.blocked ? 'Blocked' : look ? lookLabel(look) : 'No state';
  const multiple = tasks && tasks.length > 1;
  const space = width * zoom - 8 - (multiple ? 54 : 0);
  const compact = space < 135;
  const stale = checks?.changes?.changed;
  const label = checks ? `Review ${checks.title}, ${checks.checked} of ${checks.total} checks, ${checks.evidence} evidence link${checks.evidence === 1 ? '' : 's'}${stale ? ', Needs review' : ''}`
    : `Trace ${task?.item.label}, ${state}`;
  const done = checks ? checks.total > 0 && checks.total === checks.checked : look === 'done';
  const tone = stale || task?.blocked || look === 'late' ? 'waiting' : done ? 'complete' : 'active';
  return (
    <div className={`lk-blocker-pin lk-status-pin is-${tone} nodrag nopan`} style={{ transform: `translate(${x}px, ${y}px) scale(${1 / zoom}) translate(calc(-100% - 5px), ${edge === 'top' ? '-80%' : '-20%'})` }}>
      <button title={label} aria-label={label} style={{ maxWidth: Math.max(32, space) }} onClick={() => {
        if (checks) review(node.id);
        else if (task) trace(node.id, task.item.key, task.item.label);
      }}>
        {stale ? <><TriangleAlert size={14} aria-hidden />{space > 115 && 'Needs review'}{checks.total > 0 && space > 165 && <strong>{checks.checked}/{checks.total}</strong>}</> : checks ? <>
          {checks.total > 0 ? <>
            <ListChecks size={14} aria-hidden />
            {space > 62 && <strong>{checks.checked}/{checks.total}{!compact && ' checks'}</strong>}
          </> : null}
          {checks.evidence > 0 && (!compact || !checks.total) && <><Paperclip size={12} aria-hidden />{checks.evidence}{!checks.total && !compact && (checks.evidence === 1 ? ' link' : ' links')}</>}
        </> : <>
          {task?.blocked ? <Ban size={13} aria-hidden /> : look ? <StateIcon look={look} /> : <CircleDashed size={13} aria-hidden />}
          {space >= 105 && <>{state}{task?.item.key && space > 185 && <strong>{task.item.label}</strong>}</>}
        </>}
      </button>
      {multiple && <button aria-label="Next task in this note" onClick={() => setPicked(tasks[(index + 1) % tasks.length]!.item.key)}>
        {index + 1}/{tasks.length}<ChevronRight size={12} aria-hidden />
      </button>}
    </div>
  );
}
