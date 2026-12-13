// The panel's Tasks tab (the canvas, nothing selected): the canvas's tracked notes and shapes, grouped by state
// (highest priority first), with the filters Mine, Unassigned, Late, Blocked, Marked, Proposals and All, a milestone
// (the project's; an item without one takes its parent's) and, with a linked repo, a repo file or folder; a row takes
// you to its item and spotlights it.
// Items tied to pull requests show the first one's state and what is out of step, with Mark done once it merged.

import { type KeyboardEvent, type ReactNode, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { CircleCheck, CircleDashed, CircleDot, Search } from 'lucide-react';
import type * as Y from 'yjs';
import { TRACK_LABELS, dueShown, metaMap, milestoneLabel, childProgress, filesMatch, linkKey, ownerOf, priorityRank, todayIso, type ItemFilter, type TrackItem, type TrackState } from '@lanka/core';
import { InPanel, useShell, useSharedProject } from '../shell/context.tsx';
import { formatDue } from '../ui/dates.ts';
import { useArrivals } from '../motion.ts';
import { PersonAvatar } from '../ui/PersonAvatar.tsx';
import { api } from '../api.ts';
import { announce } from '../ui/announce.ts';
import { BlockedChip, CodeBadge, DriftNote, EstimateChip, LabelChips, MarkChips, MilestoneChips, PriorityIcon, ProgressChip, StateIcon, TrackCard, stateLook, type StateLook } from '../ui/StateBadge.tsx';
import { Detail } from '../ui/Detail.tsx';
import { useItemLinks, type ItemLinks } from '../tasks/useItemLinks.ts';
import { CodeContext } from '../tasks/useCode.ts';
import { openItemGit } from '../tasks/ItemGitDialog.tsx';
import { useRepoContext } from '../ui/RepoChip.tsx';
import { Tabs } from '../ui/Tabs.tsx';
import { useCanvasPeople } from '../ui/people.ts';
import { FILTER_LABELS, FILTER_ORDER, inFilter, ownerIdOf, setFeatureView, useCanvasItems, useFeatureView, useFileFilter } from '../tasks/useFeatures.ts';
import { FileFilter, NoneForFile } from '../tasks/RepoPathField.tsx';
import { setSpotlight } from './spotlight.tsx';
import { VotesContext, voteKey } from '../tasks/useVotes.ts';
import { VoteButton } from '../tasks/VoteButton.tsx';
import { markStep } from '../shell/onboarding.ts';
import { useY } from '../collab.ts';
import { navigate, projectPath } from '../router.ts';
import { showTip } from '../onboarding/Tips.tsx';
import { actionSound } from '../notifications/sound.ts';
import { useMilestones } from '../tasks/useMilestones.ts';

type Group = StateLook | 'none';
const GROUPS: Group[] = ['late', 'in-progress', 'planned', 'not-planned', 'done', 'none'];
const groupLabel = (g: Group) => (g === 'none' ? 'No state' : g === 'late' ? 'Late' : TRACK_LABELS[g as TrackState]);

interface Props {
  doc: Y.Doc;
  canvasId: string;
  me: { id: string; name: string };
  readOnly?: boolean;
  openNode(id: string, opts?: { fit?: boolean }): void;
  /** The panel's header while it shows the canvas; none while a note is selected (the tab isn't offered). */
  subject?: ReactNode;
}

/** The tab. Rendered by the canvas. */
export function CanvasFeatures({ doc, canvasId, me, readOnly = false, openNode, subject }: Props) {
  const shell = useShell();
  const meta = metaMap(doc);
  useY(meta);
  const canvasTitle = String(meta.get('title') ?? '').trim();
  const project = shell.ctx.project;
  const featuresOpen = shell.showing('tasks');
  const shared = useSharedProject();
  useEffect(() => {
    if (!featuresOpen) return;
    markStep('features');
    showTip('features');
  }, [featuresOpen]);
  const { items, titles, marked } = useCanvasItems(doc);
  const people = useCanvasPeople(canvasId, items.some((i) => i.owner));
  const view = useFeatureView();
  const today = todayIso();
  const links = useItemLinks();
  const [file] = useFileFilter();
  const shown = useMemo(
    () =>
      (view.filter === 'marked' ? marked : items).filter((i) => inFilter(withLinks(i, canvasId, links), view.filter as ItemFilter, me.id, people, today) && inMilestone(links?.milestonesOf(i.nodeId, i.key), view.milestone) && (!file || filesMatch(i.files, file))),
    [items, marked, view.filter, view.milestone, file, me.id, people, today, canvasId, links],
  );
  const lateMine = shared && items.some((i) => stateLook(i, today) === 'late' && ownerIdOf(i.owner, people) === me.id);
  const done = items.filter((i) => i.state === 'done').length;
  const late = items.filter((i) => stateLook(i, today) === 'late').length;
  const yours = shared ? items.filter((i) => ownerIdOf(i.owner, people) === me.id && i.state !== 'done').length : 0;
  const hint = items.length ? `${items.length} ${items.length === 1 ? 'item' : 'items'}: ${done} done${late ? `, ${late} late` : ''}${yours ? `, ${yours} open for you` : ''}` : 'No tracked items yet';
  if (!subject) return null;
  return (
    <>
      <InPanel tab="tasks" badge={lateMine ? 'dot' : undefined} hint={hint} subject={subject} actions={project ? <a className="btn small ghost" href={projectPath(project.id, 'features')} onClick={(e) => (e.preventDefault(), navigate(projectPath(project.id, 'features')))} title="Every canvas's tasks in this project">Project overview</a> : undefined}>
        <FeaturesList
          scope={{ title: canvasTitle, ...(project ? { project: { id: project.id, name: project.name } } : {}) }}
          canvasId={canvasId}
          readOnly={readOnly}
          items={items}
          marked={marked}
          shown={shown}
          titles={titles}
          people={people}
          me={me.id}
          show={(i) => {
            openNode(i.nodeId, { fit: true });
            setSpotlight({ nodeId: i.nodeId, key: i.key, ...(i.shape ? { shape: i.shape.id } : {}), label: i.label });
          }}
        />
      </InPanel>
    </>
  );
}

/** Whether an item's milestones hold the picked one (`none`: it is in none; '': any). */
const inMilestone = (ms: { id?: string }[] | undefined, m: string) => (m === 'none' ? !ms?.length : !m || !!ms?.some((x) => x.id === m));

/** An item with `blocked` from its links. */
const withLinks = (i: TrackItem, canvasId: string, links: ItemLinks | null) => ({ ...i, blocked: !!links?.relations.get(linkKey({ canvasId, nodeId: i.nodeId, key: i.key }))?.blocked });

function FeaturesList({
  scope,
  canvasId,
  readOnly,
  items,
  marked,
  shown,
  titles,
  people,
  me,
  show,
}: {
  /** What it lists: this canvas, and the way to the whole project. */
  scope: { title: string; project?: { id: string; name: string } };
  canvasId: string;
  readOnly: boolean;
  items: TrackItem[];
  marked: TrackItem[];
  shown: TrackItem[];
  titles: Map<string, string>;
  people: ReturnType<typeof useCanvasPeople>;
  me: string;
  /** Goes to the item and keeps it bright while the rest of the canvas fades. */
  show(i: TrackItem): void;
}) {
  const code = useContext(CodeContext);
  const shared = useSharedProject();
  const repo = useRepoContext();
  const markDone = (i: TrackItem) =>
    void api.setItem(canvasId, i.nodeId, i.key, { state: 'done' }).then(
      () => (announce(`“${i.label}” marked done`), actionSound('done')),
      (e: Error) => announce(e.message),
    );
  const view = useFeatureView();
  const [query, setQuery] = useState('');
  const list = useRef<HTMLDivElement>(null);
  const today = todayIso();
  const q = query.trim().toLowerCase();
  const matching = shown.filter((i) => !q || `${i.label} ${titles.get(i.nodeId) ?? ''} ${ownerOf(i.owner)?.name ?? ''} ${(i.labels ?? []).join(' ')}`.toLowerCase().includes(q));
  const votes = useContext(VotesContext);
  const itemLinks = useItemLinks();
  const relOf = (i: TrackItem) => itemLinks?.relations.get(linkKey({ canvasId, nodeId: i.nodeId, key: i.key }));
  const project = useShell().ctx.project;
  const unit = project?.estimateUnit;
  const ms = useMilestones(project?.id);
  const milestones = ms.milestones;
  const pickable = milestones.filter((m) => m.state !== 'closed' || m.id === view.milestone);
  // The filter is one for the whole visit: one this canvas can't use (nothing marked, another project's
  // milestone) falls back, instead of an empty list with nothing picked
  useEffect(() => {
    if (view.filter === 'marked' && !marked.length) setFeatureView({ filter: 'all' });
  }, [view.filter, marked.length]);
  useEffect(() => {
    if (ms.loaded && view.milestone && view.milestone !== 'none' && !milestones.some((m) => m.id === view.milestone)) setFeatureView({ milestone: '' });
  }, [ms.loaded, view.milestone, milestones]);
  const [file, setFile] = useFileFilter();
  const picked = (list: TrackItem[]) => (view.milestone || file ? list.filter((i) => inMilestone(itemLinks?.milestonesOf(i.nodeId, i.key), view.milestone) && (!file || filesMatch(i.files, file))) : list);
  const count = (i: TrackItem) => votes?.byKey.get(voteKey(i.nodeId, i.key))?.count ?? 0;
  // Proposals with the most votes first; then highest priority, unblocked before blocked
  const byRank = (a: TrackItem, b: TrackItem) => priorityRank(a.priority) - priorityRank(b.priority) || Number(!!relOf(a)?.blocked) - Number(!!relOf(b)?.blocked);
  const groups = GROUPS.map((g) => {
    const rows = matching.filter((i) => (stateLook(i, today) ?? 'none') === g);
    return { g, rows: g === 'not-planned' ? rows.sort((a, b) => count(b) - count(a) || byRank(a, b)) : rows.sort(byRank) };
  }).filter((x) => x.rows.length);
  const arrivals = useArrivals<HTMLDivElement>(groups.flatMap(({ g, rows }) => rows.map((i) => `${g}:${i.nodeId}/${i.key}`)));

  // ↑ ↓ move between rows; the list scrolls itself (never its ancestors)
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const rows = [...(list.current?.querySelectorAll<HTMLButtonElement>('.ft-row') ?? [])].filter((b) => b.offsetParent);
    const at = rows.indexOf(document.activeElement as HTMLButtonElement);
    const next = rows[Math.max(0, Math.min(rows.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))];
    if (!next || !list.current) return;
    e.preventDefault();
    next.focus({ preventScroll: true });
    const box = list.current.getBoundingClientRect();
    const r = next.getBoundingClientRect();
    if (r.bottom > box.bottom) list.current.scrollBy({ top: r.bottom - box.bottom + 8 });
    else if (r.top < box.top) list.current.scrollBy({ top: r.top - box.top - 8 });
  };

  const row = (i: TrackItem, g: string) => {
    const look = stateLook(i, today);
    const owner = shared ? ownerOf(i.owner) : undefined;
    const ownerId = owner && ownerIdOf(i.owner, people);
    const where = i.shape ? `Shape in “${titles.get(i.nodeId) ?? 'a note'}”` : 'Note';
    const c = code.items[`${i.nodeId}/${i.key}`];
    const rel = relOf(i);
    const blockers = rel?.blockedBy.flatMap((b) => (b.item && b.item.state !== 'done' ? [b.item.label] : [])) ?? [];
    const held = itemLinks?.milestonesOf(i.nodeId, i.key);
    return (
      <li key={`${i.nodeId}/${i.key}`} className="ft-item" data-arrive={`${g}:${i.nodeId}/${i.key}`}>
        <Detail className="mt-tip" tip={<TrackCard facts={i} {...(owner ? { ownerName: owner.name } : {})} {...(rel?.blocked ? { blockers } : {})} {...(rel?.children.length ? { progress: childProgress(rel.children) } : {})} hint={`${i.label} · ${where}. Click to show it`} />}>
        <button className="ft-row" onClick={() => show(i)}>
          {look ? <StateIcon look={look} size={14} /> : <CircleDashed size={14} className="lk-state-icon is-none" aria-hidden />}
          <span className="ft-text">
            <b>
              <PriorityIcon priority={i.priority} /> {i.label}
            </b>
            {c?.drift.length ? (
              <DriftNote drift={c.drift} changed={c.changed} />
            ) : (
              <small>
                {rel?.parent?.item ? `Part of ${rel.parent.item.label} · ` : ''}
                {where}
              </small>
            )}
            {(rel?.blocked || rel?.children.length || i.labels?.length || held || i.marks) && (
              <span className="ft-facts">
                {rel?.blocked && <BlockedChip by={blockers} />}
                {!!rel?.children.length && <ProgressChip {...childProgress(rel.children)} />}
                <MilestoneChips milestones={held} />
                <LabelChips labels={i.labels} />
                <MarkChips marks={i.marks} words={!i.key} />
              </span>
            )}
          </span>
          <EstimateChip estimate={i.estimate} unit={unit} />
          {i.due && dueShown(i) && <span className={`ft-due ${look === 'late' ? 'is-late' : ''}`}>{formatDue(i.due)}</span>}
          {owner && (
            <span className={`ft-owner ${ownerId === me ? 'is-me' : ''}`}>
              <PersonAvatar id={ownerId ?? owner.name} name={owner.name} size={18} role={ownerId === me ? 'Assignee: you' : 'Assignee'} />
            </span>
          )}
        </button>
        </Detail>
        {c && <CodeBadge pulls={c.pulls} issues={c.issues} drift={c.drift} />}
        {c?.drift.includes('merged') && !readOnly && (
          <button data-intent="complete" className="icon" onClick={() => markDone(i)} title={`Mark “${i.label}” done: its pull request merged`} aria-label={`Mark “${i.label}” done`}>
            <CircleCheck size={14} />
          </button>
        )}
        {repo && (
          <button className="icon ft-git" onClick={() => openItemGit({ canvasId, nodeId: i.nodeId, ...(i.key ? { shape: i.key } : {}) })} title={`Issue or branch for “${i.label}”`} aria-label={`Issue or branch for “${i.label}”`}>
            <CircleDot size={14} />
          </button>
        )}
        {votes && (i.state === 'not-planned' || count(i) > 0) && (
          <VoteButton
            count={count(i)}
            mine={!!votes.byKey.get(voteKey(i.nodeId, i.key))?.mine}
            voters={votes.byKey.get(voteKey(i.nodeId, i.key))?.voters.map((v) => v.name) ?? []}
            open={i.state === 'not-planned'}
            onToggle={() => votes.toggle(i.nodeId, i.key)}
            ready={votes.loaded}
          />
        )}
      </li>
    );
  };

  return (
    <div className="ft" ref={arrivals}>
      <div className="ft-head">
        {/* This window lists one canvas; the project's Overview page lists them all */}
        <p className="ft-scope">
          <span>
            On this canvas{scope.title ? ': ' : ''}
            {scope.title && <b>{scope.title}</b>}
          </span>
          {scope.project && (
            <a
              href={projectPath(scope.project.id, 'features')}
              onClick={(e) => {
                e.preventDefault();
                navigate(projectPath(scope.project!.id, 'features'));
              }}
            >
              All in {scope.project.name}
            </a>
          )}
        </p>
        <Tabs<ItemFilter>
          label="Show"
          value={view.filter}
          onChange={(filter) => setFeatureView({ filter })}
          items={[
            ...FILTER_ORDER.filter((f) => (shared || (f !== 'mine' && f !== 'unassigned') || view.filter === f) && (f !== 'blocked' || view.filter === 'blocked' || items.some((i) => relOf(i)?.blocked)) && (f !== 'marked' || view.filter === 'marked' || marked.length > 0)).map((f) => ({
              id: f,
              label: FILTER_LABELS[f],
              count: picked(f === 'marked' ? marked : items).filter((i) => f === 'all' || inFilter({ ...i, blocked: !!relOf(i)?.blocked }, f, me, people, today)).length,
            })),
          ]}
        />
        <div className="ft-tools">
          <label className="pe-search ft-search">
            <Search size={13} />
            <input className="bare" placeholder={shared ? 'Filter by name, owner or label' : 'Filter by name or label'} value={query} onChange={(e) => setQuery(e.target.value)} aria-label={shared ? 'Filter by name, owner or label' : 'Filter by name or label'} />
          </label>
          {(pickable.length > 0 || view.milestone) && (
            <select className="ft-milestone" value={view.milestone} onChange={(e) => setFeatureView({ milestone: e.target.value })} aria-label="Milestone">
              <option value="">Any milestone</option>
              {pickable.map((m) => (
                <option key={m.id} value={m.id}>
                  {milestoneLabel(m)}
                  {m.state === 'current' ? ' (current)' : ''}
                </option>
              ))}
              <option value="none">No milestone</option>
            </select>
          )}
          {repo && <FileFilter canvasId={canvasId} value={file} onChange={setFile} />}
        </div>
      </div>
      <div className="ft-list" ref={list} onKeyDown={onKey}>
        {groups.map(({ g, rows }) => {
          const body = <ul className="ft-rows">{rows.map((i) => row(i, g))}</ul>;
          return g === 'done' ? (
            <details key={g} className="ft-group" open={groups.length === 1}>
              <summary>
                {groupLabel(g)} · {rows.length}
              </summary>
              {body}
            </details>
          ) : (
            <section key={g} className="ft-group" aria-label={`${groupLabel(g)}, ${rows.length}`}>
              <h3>
                {groupLabel(g)} · {rows.length}
              </h3>
              {body}
            </section>
          );
        })}
        {!groups.length &&
          (file ? (
            <NoneForFile path={file} where="on this canvas" hidden={items.some((i) => filesMatch(i.files, file))} className="panel-pad" onClear={() => setFile('')} />
          ) : (
            items.length && (view.filter !== 'all' || view.milestone || q) ? (
              // Something is tracked, but the filters leave nothing: say which, and offer the way back
              <div className="lk-path-none panel-pad" role="status">
                <p>Nothing on this canvas matches {[view.filter !== 'all' && FILTER_LABELS[view.filter as ItemFilter], view.milestone && (view.milestone === 'none' ? 'No milestone' : (milestones.find((m) => m.id === view.milestone)?.name ?? 'that milestone')), q && `“${query.trim()}”`].filter(Boolean).join(' · ')}.</p>
                <button
                  type="button"
                  className="btn small"
                  onClick={() => {
                    setFeatureView({ filter: 'all', milestone: '' });
                    setQuery('');
                  }}
                >
                  Show all
                </button>
              </div>
            ) : (
              <p className="lk-panel-empty panel-pad">{items.length || view.filter === 'marked' ? 'Nothing here.' : 'Nothing tracked yet. Select a note and press S, or click a diagram shape, to give it a state, an owner or dates.'}</p>
            )
          ))}
      </div>
    </div>
  );
}
