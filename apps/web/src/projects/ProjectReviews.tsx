import { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, CheckCircle2, CircleDashed, FileCheck2, FileClock, GitBranch, Square, TriangleAlert } from 'lucide-react';
import { downstream, latestReviews, linkKey, type CanvasEntry, type ProjectReviewNotes, type TrackedItem } from '@lanka/core';
import { api } from '../api.ts';
import { useProjectDoc } from '../data/project.ts';
import { showImpact, showNote, showTask } from '../shell/onboarding.ts';
import { blockerKeys } from '../tasks/useItemLinks.ts';
import { ImpactStep } from '../tasks/ImpactStep.tsx';
import { ReviewFacts, ReviewLines, ReviewState } from '../tasks/ReviewSummary.tsx';
import { reviewChanges, verification } from '../tasks/verification.ts';
import { formatDateTime } from '../ui/dates.ts';
import { Modal } from '../ui/Modal.tsx';
import { Tabs } from '../ui/Tabs.tsx';
import { Loading } from '../ui/Throbber.tsx';
import './project-reviews.css';

type Filter = 'all' | 'changed' | 'open' | 'unreviewed';
const labels = { all: 'All notes', changed: 'Changed', open: 'Open checks', unreviewed: 'Unreviewed' };
const icons = { changed: TriangleAlert, open: Square, unreviewed: CircleDashed, current: CheckCircle2 };

export default function ProjectReviews({ projectId, entries, items, loadedAt, error, open, close }: {
  projectId: string;
  entries: CanvasEntry[];
  items: TrackedItem[];
  loadedAt: number;
  error?: string;
  open(id: string): void;
  close(): void;
}) {
  const project = useProjectDoc(projectId);
  const [data, setData] = useState<ProjectReviewNotes>();
  const [failure, setFailure] = useState('');
  const [retry, setRetry] = useState(0);
  const [filter, setFilter] = useState<Filter>('all');
  const [selected, select] = useState('');
  useEffect(() => {
    let gone = false;
    if (!loadedAt && !error) return;
    setFailure('');
    void api.reviewNotes(projectId).then((result) => {
      if (!gone) setData(result);
    }, (e: Error) => {
      if (!gone) setFailure(e.message);
    });
    return () => { gone = true; };
  }, [projectId, loadedAt, error, retry]);

  const summaries = useMemo(() => data?.notes.map(({ canvasId, nodeId, title, pages }) => ({
    canvasId, nodeId, id: canvasId + '/' + nodeId, title: title || 'Untitled', ...verification(title, pages),
  })) ?? [], [data]);
  const canvases = new Map(entries.map((c) => [c.id, c.title]));
  const latest = project && latestReviews(project);
  const notes = summaries.flatMap((note) => {
    const last = latest?.get(note.id);
    if (!canvases.has(note.canvasId) || (!note.total && !note.evidence && !last)) return [];
    const diff = last && reviewChanges(last.snapshot, note.snapshot);
    const changed = !!diff?.changed, unreviewed = !last, open = note.checked < note.total;
    const status: keyof typeof icons = changed ? 'changed' : open ? 'open' : unreviewed ? 'unreviewed' : 'current';
    return [{ ...note, last, diff, changed, open, unreviewed, status, rank: changed ? 0 : open ? 1 : unreviewed ? 2 : 3 }];
  }).sort((a, b) => a.rank - b.rank || a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
  const filtered = (key: Filter) => key === 'all' ? notes : notes.filter((n) => n[key]);
  const shown = filtered(filter);
  const note = shown.find((n) => n.id === selected) ?? shown[0];
  const tasks = useMemo(() => items.map((i) => ({
    canvasId: i.canvasId, canvasTitle: i.canvasTitle, nodeId: i.nodeId, key: i.key, label: i.label, blockers: blockerKeys(i),
  })), [items]);
  const root = note && tasks.find((i) => i.canvasId === note.canvasId && i.nodeId === note.nodeId && !i.key);
  const impact = root ? downstream(root, tasks, (i) => i.blockers) : [];
  return <Modal title="Project reviews" onClose={close} width={860} className="pr-overview">
    {failure ? <div role="alert">{failure} <button className="btn small" onClick={() => setRetry(retry + 1)}>Retry</button></div>
      : !project || !data ? <Loading label="Reading project checks…" /> : <>
        {!!data.unreadable.length && <div role="alert">Couldn’t read {data.unreadable.join(', ')}.</div>}
        {!notes.length ? <div>Add a checklist under “## Requirements” or a report link under “## Evidence” on a project canvas.</div> : <>
          <Tabs<Filter> label="Review notes" value={filter} onChange={(f) => { setFilter(f); select(''); }}
            items={(Object.keys(labels) as Filter[]).map((id) => ({ id, label: labels[id], count: filtered(id).length }))} />
          {!note ? <div role="status">No notes match this filter.</div> :
            <div className="pr-columns">
              <div className="pr-notes" role="group" aria-label="Notes to review">
                {shown.map((n) => {
                  const Icon = icons[n.status];
                  const state = n.changed ? 'Needs review' : n.open ? `${n.total - n.checked} open` : n.unreviewed ? 'Unreviewed' : 'Up to date';
                  return <button key={n.id} aria-pressed={n.id === note.id} onClick={() => select(n.id)} className={'is-' + n.status}>
                    <Icon size={16} aria-hidden />
                    <span><strong>{n.title}</strong><small>{canvases.get(n.canvasId)} · {state}</small></span>
                  </button>;
                })}
              </div>
              <section key={note.id} className="pr-detail" aria-label="Review details">
                <div className="pr-head">
                  <div className="pr-context"><small>{canvases.get(note.canvasId)}</small><ReviewState reviewed={!!note.last} changed={note.changed} /></div>
                  <h3>{note.title}</h3>
                  <button className="btn primary" onClick={() => { showNote(note.canvasId, { nodeId: note.nodeId, review: true }); open(note.canvasId); }}>
                    Open review <ArrowUpRight size={14} aria-hidden />
                  </button>
                </div>
                <div className="pr-facts">
                  <ReviewFacts {...note} />
                  {note.last && <span><FileClock size={13} aria-hidden />{note.last.name || note.last.by} · {formatDateTime(note.last.at)}</span>}
                </div>
                {note.diff?.changed && note.last ? <>
                  {!!note.diff.before.size && <div className="review-before">
                    <strong className="review-caption"><FileClock size={15} aria-hidden />Last review</strong>
                    <ReviewLines snapshot={note.last.snapshot} changed={note.diff.before} onlyChanged />
                  </div>}
                  <div className="pr-after"><strong className="review-caption"><FileCheck2 size={15} aria-hidden />Current</strong>
                    {note.diff.after.size ? <ReviewLines snapshot={note.snapshot} changed={note.diff.after} onlyChanged /> :
                      <small>The highlighted entries were removed.</small>}
                  </div>
                </> : <ReviewLines snapshot={note.snapshot} />}
                <h4>Downstream tasks
                  {root && !error && !!impact.length && <button className="btn small" onClick={() => { showImpact({ ...root, fromReview: true }); open(root.canvasId); }}>
                    <GitBranch size={14} aria-hidden />Trace impact
                  </button>}
                </h4>
                {error ? <div role="alert">Couldn’t load task connections.</div> : !impact.length ? <span className="muted">No tasks depend on this note.</span> :
                  impact.map(({ item, depth, via }) => <button key={linkKey(item)} className="pr-trace" onClick={() => { showTask(item, []); open(item.canvasId); }}>
                    <ImpactStep depth={depth} /><span><span className="sr-only">Trace </span>{item.label}
                      <small>{item.canvasTitle}{depth > 1 && ' · Via ' + via.label}</small>
                    </span><ArrowUpRight size={14} aria-hidden />
                  </button>)}
              </section>
            </div>}
        </>}
      </>}
  </Modal>;
}
