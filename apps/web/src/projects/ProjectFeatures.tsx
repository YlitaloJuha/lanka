// Project Tasks (`/p/<id>/features`): every tracked note and diagram shape on the project's canvases you can open,
// with Mine, Unassigned, Late, Blocked, Marked and Proposals, a label, a milestone (`?milestone=`) and, with a linked repo, a repo
// file or folder (`?file=`), a summary of where work stands (the milestone's progress when one is picked), and a table, kanban or timeline; each item's priority, estimate,
// labels, milestones, parent and blockers, its pull request and what is out of step with the code, with Mark done once
// it merged. A row of canvas previews leads into the project's open milestones and tasks.

import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CalendarRange, CircleCheck, CircleDashed, CircleDot, Columns3, Copy, ExternalLink, Milestone, RefreshCw, Rows3, Search, Waypoints } from 'lucide-react';
import { showTask } from '../shell/onboarding.ts';
import { ProjectCanvases } from './ProjectCanvases.tsx';
import { PRIORITY_LABELS, dueShown, stateLabel, filesMatch, milestoneLabel, priorityRank, trackFile, type AppUser, type CanvasEntry, type ItemFilter, type ProjectInfo, type TrackState, type TrackedItem } from '@lanka/core';
import { refreshBadges } from '../notifications/badges.ts';
import { markProjectSeen } from '../data/me.ts';
import { api } from '../api.ts';
import { copyText } from '../ui/CopyButton.tsx';
import { formatDue } from '../ui/dates.ts';
import { DataTable, type Column } from '../ui/DataTable.tsx';
import { PageHeader, type MenuItem } from '../ui/PageHeader.tsx';
import { PersonAvatar } from '../ui/PersonAvatar.tsx';
import { BlockedChip, CodeBadge, DriftNote, EstimateChip, LabelChips, MarkChips, MilestoneChips, PriorityIcon, ProgressChip, StateIcon, lookLabel, type StateLook } from '../ui/StateBadge.tsx';
import { OTHER_COLOUR, SplitBar, Summary, SummaryDetails, type DetailRow, type Part } from '../ui/Summary.tsx';
import { Tabs } from '../ui/Tabs.tsx';
import { FileFilter, NoneForFile } from '../tasks/RepoPathField.tsx';
import { VoteButton } from '../tasks/VoteButton.tsx';
import { FeatureBoard, FeatureTimeline } from './FeatureViews.tsx';
import { actionSound } from '../notifications/sound.ts';
import { openItemGit } from '../tasks/ItemGitDialog.tsx';
import { ItemPanel } from './ItemPanel.tsx';
import { setQueryParam, useQueryParam } from '../router.ts';
import { MilestonesDialog, MilestoneStrip, MilestoneSummary } from './Milestones.tsx';
import { reloadMilestones, useMilestones } from '../tasks/useMilestones.ts';
import { setVote } from '../data/project.ts';
import { Loading } from '../ui/Throbber.tsx';
import { DayCard, Detail, DetailCard, When } from '../ui/Detail.tsx';
import { ItemCard } from '../tasks/ItemCard.tsx';

const FILTERS: ItemFilter[] = ['all', 'mine', 'unassigned', 'late', 'blocked', 'marked', 'proposals'];
const LABELS: Record<ItemFilter, string> = { all: 'All', mine: 'Mine', unassigned: 'Unassigned', late: 'Late', blocked: 'Blocked', marked: 'Marked', proposals: 'Proposals' };
const WEEK = 7 * 86_400_000;

type Look = 'table' | 'board' | 'timeline';
const LOOKS: { id: Look; label: string; icon: typeof Rows3 }[] = [
  { id: 'table', label: 'Table', icon: Rows3 },
  { id: 'board', label: 'Kanban', icon: Columns3 },
  { id: 'timeline', label: 'Timeline', icon: CalendarRange },
];
const LOOK_KEY = 'lanka.featuresView';
const COMPACT_KEY = 'lanka.kanbanCompact';
const savedLook = (): Look => {
  try {
    const v = localStorage.getItem(LOOK_KEY);
    return LOOKS.some((l) => l.id === v) ? (v as Look) : 'table';
  } catch {
    return 'table';
  }
};

const lookOf = (i: TrackedItem): StateLook | undefined => (i.late ? 'late' : i.state);
/** Late first, then what moves, what waits, and what is done. */
const ORDER: (StateLook | undefined)[] = ['late', 'in-progress', 'planned', 'not-planned', 'done', undefined];
const rank = (i: TrackedItem) => ORDER.indexOf(lookOf(i));

function matches(i: TrackedItem, f: ItemFilter, me: string): boolean {
  if (f === 'mine') return i.owner?.id === me;
  if (f === 'unassigned') return !i.owner && (i.state === 'planned' || i.state === 'in-progress');
  if (f === 'late') return !!i.late;
  if (f === 'proposals') return i.state === 'not-planned';
  if (f === 'blocked') return !!i.blocked;
  if (f === 'marked') return !!i.marks?.length;
  return true;
}

/** The names of what still blocks an item. */
const blockersOf = (i: TrackedItem) => i.blockedBy?.flatMap((b) => (b.found && b.state !== 'done' ? [b.label ?? b.ref] : [])) ?? [];

const ProjectReviews = lazy(() => import('./ProjectReviews.tsx'));

interface Props {
  project: ProjectInfo;
  canvases: CanvasEntry[];
  onCreate(): void;
  me: AppUser;
  onOpenCanvas(id: string, node?: string): void;
}

/** An item's key on this page: canvas, note and shape. */
const itemKey = (i: TrackedItem) => `${i.canvasId}/${i.nodeId}/${i.key}`;

export function ProjectFeatures({ project, canvases: entries, onCreate, me, onOpenCanvas }: Props) {
  const overview = useRef<HTMLElement>(null);
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    if (!overview.current) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setNarrow(entry.contentRect.width <= 735);
    });
    observer.observe(overview.current);
    return () => observer.disconnect();
  }, []);
  const [items, setItems] = useState<TrackedItem[]>();
  /** What the Marked filter lists: items with a mark, and what is highlighted without being an item. */
  const [marked, setMarked] = useState<TrackedItem[]>([]);
  /** When they came: "done in the last 7 days" counts from here. */
  const [loadedAt, setLoadedAt] = useState(0);
  const [error, setError] = useState<string>();
  const [filter, setFilter] = useState<ItemFilter>('all');
  const [canvas, setCanvas] = useState('');
  const [label, setLabel] = useState('');
  const [query, setQuery] = useState('');
  const [managing, setManaging] = useState(false);
  const [reviews, setReviews] = useState(false);
  const shared = !!project.hosted;
  /** The item open in its dialog: a click on it opens it here instead of on its canvas. */
  const [openKey, setOpenKey] = useState<string>();
  const ms = useMilestones(project.id);
  const milestoneParam = useQueryParam('milestone');
  const picked = milestoneParam && milestoneParam !== 'none' ? ms.milestones.find((m) => m.id === milestoneParam || m.name.toLowerCase() === milestoneParam.toLowerCase()) : undefined;
  const milestone = milestoneParam === 'none' ? 'none' : (picked?.id ?? '');
  const setMilestone = (v: string) => setQueryParam('milestone', v || undefined);
  const fileParam = useQueryParam('file');
  const file = (project.repo && trackFile(fileParam)) || '';
  const setFile = (v: string) => setQueryParam('file', v || undefined);
  const [compact, setCompactState] = useState<boolean>(() => {
    try {
      return localStorage.getItem(COMPACT_KEY) === '1';
    } catch {
      return false;
    }
  });
  const setCompact = (c: boolean) => {
    setCompactState(c);
    try {
      localStorage.setItem(COMPACT_KEY, c ? '1' : '0');
    } catch {
      // Private windows may refuse storage
    }
  };
  const [look, setLookState] = useState<Look>(savedLook);
  const setLook = (l: Look) => {
    setLookState(l);
    try {
      localStorage.setItem(LOOK_KEY, l);
    } catch {
      // Private windows may refuse storage
    }
  };

  const load = useCallback(
    () =>
      Promise.all([
        api.projectItems(project.id).then(
          (r) => {
            setItems(r.items);
            setLoadedAt(Date.now());
            setError(undefined);
          },
          (e: Error) => setError(e.message),
        ),
        api.projectItems(project.id, 'marked').then((r) => setMarked(r.items), () => {}),
        reloadMilestones(project.id),
      ]),
    [project.id],
  );
  // You looked at Tasks: its badge counts from now
  useEffect(() => {
    try {
      markProjectSeen(project.id);
      refreshBadges(800);
    } catch {
      // Not loaded yet: the next visit counts
    }
  }, [project.id]);

  // Fresh on focus, and every 30 s while in view
  useEffect(() => {
    void load();
    const onFocus = () => void load();
    const timer = setInterval(() => !document.hidden && void load(), 30_000);
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [load]);

  const all = useMemo(() => items ?? [], [items]);
  const canvases = useMemo(() => [...new Map([...all, ...marked].map((i) => [i.canvasId, i.canvasTitle])).entries()].sort((a, b) => a[1].localeCompare(b[1])), [all, marked]);
  const labels = useMemo(() => [...new Map(all.flatMap((i) => i.labels ?? []).map((l) => [l.toLowerCase(), l])).values()].sort((a, b) => a.localeCompare(b)), [all]);
  const inMilestone = (i: TrackedItem) => (milestone === 'none' ? !i.milestones?.length : !milestone || !!i.milestones?.some((m) => m.id === milestone));
  const inScope = (i: TrackedItem) => (!canvas || i.canvasId === canvas) && (!label || i.labels?.some((l) => l.toLowerCase() === label.toLowerCase())) && inMilestone(i) && (!file || filesMatch(i.files, file));
  const inCanvas = all.filter(inScope);
  const markedHere = marked.filter(inScope);
  const q = query.trim().toLowerCase();
  const shown = (filter === 'marked' ? markedHere : inCanvas).filter(
    (i) => matches(i, filter, me.id) && (!q || `${i.label} ${i.canvasTitle} ${i.owner?.name ?? ''} ${(i.labels ?? []).join(' ')} ${(i.milestones ?? []).map((m) => m.name).join(' ')}`.toLowerCase().includes(q)),
  );
  const noneForFile = !!file && !!items && !shown.length;
  const openMs = ms.milestones.filter((m) => m.state !== 'closed');
  const closedMs = ms.milestones.filter((m) => m.state === 'closed');

  const columns: Column<TrackedItem>[] = [
    {
      id: 'item',
      label: 'Item',
      sort: (a, b) => a.label.localeCompare(b.label),
      render: (i) => (
        <Detail className="pf-tip" tip={<ItemCard item={i} hint="Click to open it here" />}>
          <button className="pp-file" onClick={() => setOpenKey(itemKey(i))}>
            <span className="pp-file-text">
              <b>{i.label}</b>
              <small>
                {narrow ? i.canvasTitle : i.kind === 'shape' ? 'Diagram shape' : 'Note'}
                {i.marks && ' · '}
                <MarkChips marks={i.marks} words={i.kind === 'note'} />
              </small>
            </span>
          </button>
        </Detail>
      ),
    },
    {
      id: 'priority',
      label: 'Priority',
      sort: (a, b) => priorityRank(a.priority) - priorityRank(b.priority) || rank(a) - rank(b),
      render: (i) =>
        i.priority ? (
          <span className="pf-priority">
            <PriorityIcon priority={i.priority} size={13} title={false} /> {PRIORITY_LABELS[i.priority]}
          </span>
        ) : (
          '–'
        ),
    },
    { id: 'canvas', label: 'Canvas', sort: (a, b) => a.canvasTitle.localeCompare(b.canvasTitle), render: (i) => i.canvasTitle },
    {
      id: 'state',
      label: 'State',
      info: 'Late: the due date has passed while planned or in progress.',
      sort: (a, b) => rank(a) - rank(b),
      render: (i) => {
        const look = lookOf(i);
        return look ? (
          <span className={`pf-state is-${look}`}>
            <StateIcon look={look} size={13} /> {lookLabel(look)}
          </span>
        ) : (
          <span className="pf-state muted">
            <CircleDashed size={13} aria-hidden /> No state
          </span>
        );
      },
    },
    {
      id: 'plan',
      label: 'Plan',
      info: 'Blocked: an item it is blocked by isn’t done. A parent shows how many of its children are done. Labels are free words.',
      sort: (a, b) => Number(!!b.blocked) - Number(!!a.blocked) || (a.parent?.label ?? '~').localeCompare(b.parent?.label ?? '~'),
      render: (i) =>
        i.blocked || i.children || i.labels || i.parent ? (
          <span className="pf-plan">
            {i.blocked && <BlockedChip by={blockersOf(i)} />}
            {i.children && <ProgressChip {...i.children} />}
            {i.parent && (
              <Detail
                className="pf-parent"
                tabbable
                tip={
                  i.parent.found ? (
                    <DetailCard title={`Part of ${i.parent.label}`} aside={i.parent.state ? stateLabel(i.parent.state) : undefined} sub={i.parent.canvasTitle ? `On ${i.parent.canvasTitle}` : 'On this canvas'} />
                  ) : (
                    <DetailCard title="Part of an item you can't open" sub={`Its parent is ${i.parent.ref}: no such item, or on a canvas you can't open`} />
                  )
                }
              >
                Part of {i.parent.found ? i.parent.label : '?'}
              </Detail>
            )}
            <LabelChips labels={i.labels} />
          </span>
        ) : (
          '–'
        ),
    },
    ...(ms.milestones.length || all.some((i) => i.milestones)
      ? [
          {
            id: 'milestone',
            label: 'Milestone',
            info: 'The milestone it is in. Dashed: it takes it from its parent.',
            sort: (a: TrackedItem, b: TrackedItem) => (a.milestones?.[0]?.name ?? '~').localeCompare(b.milestones?.[0]?.name ?? '~'),
            render: (i: TrackedItem) => (i.milestones ? <MilestoneChips milestones={i.milestones} /> : '–'),
          } satisfies Column<TrackedItem>,
        ]
      : []),
    {
      id: 'estimate',
      label: 'Estimate',
      info: 'In the project’s unit (its settings): days unless hours.',
      align: 'end',
      sort: (a, b) => (a.estimate ?? -1) - (b.estimate ?? -1),
      render: (i) => (i.estimate !== undefined ? <EstimateChip estimate={i.estimate} unit={i.estimateUnit} /> : '–'),
    },
    ...(shared
      ? [
          {
      id: 'owner',
      label: 'Assignee',
      sort: (a: TrackedItem, b: TrackedItem) => (a.owner?.name ?? '~').localeCompare(b.owner?.name ?? '~'),
      render: (i: TrackedItem) =>
        i.owner ? (
          <span className="pf-owner">
            <PersonAvatar id={i.owner.id ?? i.owner.name} name={i.owner.name} size={20} />
            {i.owner.name}
          </span>
        ) : (
          <span className="muted">—</span>
        ),
          } satisfies Column<TrackedItem>,
        ]
      : []),
    {
      id: 'votes',
      label: 'Votes',
      info: 'Proposals take votes; once planned the count stays.',
      align: 'end',
      sort: (a, b) => (a.votes ?? 0) - (b.votes ?? 0),
      render: (i) =>
        i.state === 'not-planned' || i.votes ? (
          <VoteButton count={i.votes ?? 0} mine={!!i.voted} voters={[]} open={i.state === 'not-planned'} onToggle={() => void vote(i)} closedAs={lookOf(i) && lookLabel(lookOf(i)!)} />
        ) : (
          ''
        ),
    },
    {
      id: 'code',
      label: 'Code',
      info: 'The pull request an item links to (or that links to its note), and what is out of step: merged but not done, the spec changed after it merged, closed unmerged, CI failing, a linked file changed after the item was done.',
      sort: (a, b) => (b.code?.drift.length ?? -1) - (a.code?.drift.length ?? -1),
      render: (i) =>
        i.code ? (
          <span className="pf-code">
            <CodeBadge pulls={i.code.pulls} issues={i.code.issues} drift={i.code.drift} />
            <DriftNote drift={i.code.drift} changed={i.code.changed} />
          </span>
        ) : (
          '–'
        ),
    },
    { id: 'start', label: 'Start', mono: true, sort: (a, b) => (a.start ?? '9999').localeCompare(b.start ?? '9999'), render: (i) => (i.start ? <Detail tabbable tip={<DayCard day={i.start} what="Started" />}>{formatDue(i.start)}</Detail> : '–') },
    { id: 'due', label: 'Due', mono: true, sort: (a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999'), info: 'Shown when it is within a few days or past; the item’s details always show it.', render: (i) => (i.due && dueShown(i) ? <Detail tabbable className={i.late ? 'pf-late' : ''} tip={<DayCard day={i.due} what={i.late ? 'Late: was due' : 'Due'} late={!!i.late} />}>{formatDue(i.due)}</Detail> : '–') },
    { id: 'changed', label: 'Changed', mono: true, sort: (a, b) => a.changedAt.localeCompare(b.changedAt), render: (i) => <When at={i.changedAt} what={i.recent?.[0]?.what ?? 'Changed'} /> },
  ];
  // A vote goes to the item's canvas; the list comes back with the new count
  const vote = async (i: TrackedItem) => {
    try {
      setVote(i.canvasId, i.nodeId, i.key, !i.voted);
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const move = async (i: TrackedItem, state: TrackState | null) => {
    try {
      await api.setItem(i.canvasId, i.nodeId, i.key, { state });
      if (state === 'done') actionSound('done');
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const markDone = async (i: TrackedItem) => {
    try {
      await api.setItem(i.canvasId, i.nodeId, i.key, { state: 'done' });
      actionSound('done');
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const tracked = useMemo(() => new Set(all.map(itemKey)), [all]);
  const openTask = (i: TrackedItem, trace = false) => {
    showTask(i, trace ? [] : undefined);
    onOpenCanvas(i.canvasId);
  };
  const menu = (i: TrackedItem): MenuItem[] => [
    { label: 'Open on the canvas', icon: <ExternalLink size={14} />, onClick: () => openTask(i) },
    ...(tracked.has(itemKey(i)) ? [{ label: 'Trace task', icon: <Waypoints size={14} />, onClick: () => openTask(i, true) }] : []),
    { label: 'Copy link', icon: <Copy size={14} />, onClick: () => void copyText(i.url) },
    ...(i.code?.drift.includes('merged') ? [{ label: 'Mark done', icon: <CircleCheck size={14} />, onClick: () => void markDone(i) }] : []),
    ...(project.repo ? [{ label: 'Issue or branch…', icon: <CircleDot size={14} />, onClick: () => openItemGit({ canvasId: i.canvasId, nodeId: i.nodeId, ...(i.key ? { shape: i.key } : {}) }) }] : []),
  ];

  const openItem = openKey ? all.find((i) => itemKey(i) === openKey) ?? marked.find((i) => itemKey(i) === openKey) : undefined;
  const scope = filter === 'marked' ? markedHere : inCanvas;
  const optional: Record<string, (i: TrackedItem) => unknown> = {
    priority: (i) => i.priority,
    plan: (i) => i.blocked || i.children || i.labels?.length || i.parent,
    estimate: (i) => i.estimate !== undefined,
    votes: (i) => i.state === 'not-planned' || i.votes,
    code: (i) => i.code,
    start: (i) => i.start,
    due: (i) => i.due && dueShown(i),
  };
  const visible = columns.filter(({ id }) => (!narrow || ['item', 'state', 'votes'].includes(id)) && (!optional[id] || scope.some(optional[id])));
  return (
    <section ref={overview} className="pp-features">
      <div className="hosting-inner is-wide pp-files-inner">
        <div className="pf-heading">
          <h1>{project.name}</h1>
          {picked ? <MilestoneSummary m={picked} /> : <FeatureSummary items={inCanvas} loadedAt={loadedAt} />}
        </div>
        <ProjectCanvases entries={entries} items={all} pageSize={narrow ? 2 : 4} onOpen={onOpenCanvas} onCreate={project.canCreate ? onCreate : undefined} onReviews={() => setReviews(true)} />
        {reviews && <Suspense fallback={null}>
          <ProjectReviews projectId={project.id} entries={entries} items={all} loadedAt={loadedAt} error={error} open={onOpenCanvas} close={() => setReviews(false)} />
        </Suspense>}
        {openMs.length > 0 && <MilestoneStrip milestones={openMs} pickedId={picked?.id} onPick={(m) => setMilestone(m.id === picked?.id ? '' : m.id)} onManage={() => setManaging(true)} />}
        <PageHeader level={2} title="Tasks" help="Notes and flowchart shapes with a state, an owner or a date, on this project’s canvases you can open."
          action={!openMs.length && (ms.canEdit || ms.milestones.length > 0) && (
            <button className="btn small ghost" onClick={() => setManaging(true)} title={ms.milestones.length ? 'Manage milestones' : 'Create a milestone'}>
              <Milestone size={14} aria-hidden /> Milestones…
            </button>
          )}>
          {/* Which canvases: the summary, the tabs and the list all follow it */}
          <div className="pf-scope">
            <select value={canvas} onChange={(e) => setCanvas(e.target.value)} aria-label="Canvas">
              <option value="">All canvases</option>
              {canvases.map(([id, title]) => (
                <option key={id} value={id}>
                  {title} ({(filter === 'marked' ? marked : all).filter((i) => i.canvasId === id).length})
                </option>
              ))}
            </select>
            <Tabs<ItemFilter> label="Show" value={filter} onChange={setFilter} items={FILTERS.filter((f) => (shared || (f !== 'mine' && f !== 'unassigned') || filter === f) && (f !== 'marked' || filter === 'marked' || marked.length > 0)).map((f) => ({ id: f, label: LABELS[f], count: (f === 'marked' ? markedHere : inCanvas).filter((i) => matches(i, f, me.id)).length }))} />
          </div>
        </PageHeader>
        <div className="pp-files-tools">
          {labels.length > 0 && (
            <select value={label} onChange={(e) => setLabel(e.target.value)} aria-label="Label">
              <option value="">Any label</option>
              {labels.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
          )}
          {(ms.milestones.length > 0 || milestone) && (
            <select value={milestone} onChange={(e) => setMilestone(e.target.value)} aria-label="Milestone">
              <option value="">Any milestone</option>
              {openMs.length > 0 && (
                <optgroup label="Open">
                  {openMs.map((m) => (
                    <option key={m.id} value={m.id}>
                      {milestoneLabel(m)}
                      {m.state === 'current' ? ' (current)' : ''}
                    </option>
                  ))}
                </optgroup>
              )}
              {closedMs.length > 0 && (
                <optgroup label="Closed">
                  {closedMs.map((m) => (
                    <option key={m.id} value={m.id}>
                      {milestoneLabel(m)}
                    </option>
                  ))}
                </optgroup>
              )}
              <option value="none">No milestone</option>
            </select>
          )}
          {/* Any canvas of the project answers for its repo; with nothing tracked there is nothing to filter */}
          {project.repo && (all.length > 0 || file) && <FileFilter canvasId={all[0]?.canvasId} value={file} onChange={setFile} />}
          <label className="pe-search pp-search">
            <Search size={13} />
            <input className="bare" placeholder={narrow ? 'Search tasks' : 'Search items, assignees and labels'} value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search items, assignees and labels" />
          </label>
          <button className="icon" title="Refresh" aria-label="Refresh" onClick={() => void load()}>
            <RefreshCw size={14} />
          </button>
          <span className="pp-spacer" />
          <div className="segmented pf-looks" role="group" aria-label="View">
            {LOOKS.map(({ id, label, icon: Icon }) => (
              <button key={id} type="button" className={look === id ? 'is-on' : undefined} aria-pressed={look === id} onClick={() => setLook(id)} title={label}>
                <Icon size={13} aria-hidden /> <span>{label}</span>
              </button>
            ))}
          </div>
          {look === 'board' && (
            <div className="segmented pf-looks" role="group" aria-label="Kanban cards">
              {[false, true].map((c) => (
                <button key={String(c)} type="button" className={compact === c ? 'is-on' : undefined} aria-pressed={compact === c} onClick={() => setCompact(c)}>
                  {c ? 'Compact' : 'Rich'}
                </button>
              ))}
            </div>
          )}
        </div>
        {error && (
          <p className="form-error small" role="alert">
            {error}
          </p>
        )}
        {noneForFile && <NoneForFile path={file} where="in this project" hidden={all.some((i) => filesMatch(i.files, file))} className="pp-empty" onClear={() => setFile('')} />}
        {look === 'board' && items && !noneForFile && <FeatureBoard items={shown} compact={compact} onOpen={(i) => setOpenKey(itemKey(i))} onMove={move} />}
        {look === 'timeline' && items && !noneForFile && <FeatureTimeline items={shown} milestones={picked ? [picked] : milestone === 'none' ? [] : openMs} onOpen={(i) => setOpenKey(itemKey(i))} />}
        {(look === 'table' || !items) && !noneForFile && (
          <DataTable
            label={`Tasks in ${project.name}`}
            rows={shown}
            columns={visible}
            rowKey={itemKey}
            key={filter === 'proposals' ? 'by-votes' : 'by-state'}
            sort={filter === 'proposals' ? { by: 'votes', dir: 'desc' } : { by: 'state', dir: 'asc' }}
            menu={menu}
            menuLabel={(i) => `${i.label}: actions`}
            empty={!items ? (error ? '' : <Loading />) : all.length || filter === 'marked' ? 'Nothing here.' : 'Nothing tracked yet. On a canvas, select a note and press S, or click a diagram shape.'}
          />
        )}
        {managing && <MilestonesDialog projectId={project.id} projectName={project.name} milestones={ms.milestones} canEdit={ms.canEdit} onClose={() => setManaging(false)} />}
      </div>
      {openItem && <ItemPanel shared={shared} item={openItem} onClose={() => setOpenKey(undefined)} onOpenCanvas={() => openTask(openItem)}
        onTrace={tracked.has(itemKey(openItem)) ? () => openTask(openItem, true) : undefined} onMove={move} />}
    </section>
  );
}

/** Planned work done as the hero, every item by state in one bar, then late and done this week. */
function FeatureSummary({ items, loadedAt }: { items: TrackedItem[]; loadedAt: number }) {
  const count = (f: (i: TrackedItem) => boolean) => items.filter(f).length;
  const done = count((i) => i.state === 'done');
  const late = count((i) => !!i.late);
  const work = count((i) => i.state === 'planned' || i.state === 'in-progress' || i.state === 'done');
  const part = (look: StateLook, value: number, colour: string): Part => ({ id: look, label: lookLabel(look), value, colour, icon: <StateIcon look={look} /> });
  const parts: Part[] = [
    part('done', done, 'var(--state-done)'),
    part('in-progress', count((i) => i.state === 'in-progress' && !i.late), 'var(--state-progress)'),
    part('late', late, 'var(--state-late)'),
    part('planned', count((i) => i.state === 'planned' && !i.late), 'var(--state-planned)'),
    { ...part('not-planned', count((i) => i.state === 'not-planned'), 'var(--state-none)'), label: 'Proposals' },
    { id: 'none', label: 'No state', value: count((i) => !i.state), colour: OTHER_COLOUR },
  ];
  const doneWeek = count((i) => i.state === 'done' && loadedAt - Date.parse(i.changedAt) < WEEK);
  const blocked = count((i) => !!i.blocked);
  const row = (label: string, value: number, note: string, icon?: ReactNode): DetailRow => ({ label, value, note, zero: !value, ...(icon ? { icon } : {}) });
  return (
    <Summary value={work ? `${Math.round((done / work) * 100)}%` : items.length} label={work ? 'Planned work' : items.length === 1 ? 'Item' : 'Items'} note={work ? `${done} of ${work} done` : 'None planned yet'}>
      <div className="sum-line">
        {items.length > 0 && <SplitBar label="Items by state" parts={parts} legend={false} />}
        <SummaryDetails
          label="Items in detail"
          sections={[
            { title: 'By state', rows: parts.map((p) => ({ label: p.label, value: p.value, colour: p.colour, zero: !p.value, ...(p.icon ? { icon: p.icon } : {}) })) },
            {
              title: 'Other counts',
              rows: [
                row('Late', late, 'Due date passed', late ? <StateIcon look="late" size={14} /> : undefined),
                row('Blocked', blocked, 'Waiting for another item'),
                row('Done this week', doneWeek, 'In the last 7 days'),
              ],
            },
          ]}
        />
      </div>
    </Summary>
  );
}
