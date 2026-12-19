// The My tasks page (`/tasks`): notes and diagram shapes you own across this workspace, by due date. A tick marks one done (Undo
// puts it back); a row opens its canvas with the item in view and spotlit.

import { useEffect, useRef } from 'react';
import { AtSign, Circle, CircleCheck, CircleDot, MessageSquare, Undo2, UserPlus, type LucideIcon } from 'lucide-react';
import { TRACK_LABELS, dueShown, todayIso, type NeedsMeItem, type TrackedItem } from '@lanka/core';
import { showNote, showTask } from '../shell/onboarding.ts';
import { canvasPath, navigate, projectPath, useCanvasRoute } from '../router.ts';
import { formatDue, relativeTime } from '../ui/dates.ts';
import { pop, useArrivals } from '../motion.ts';
import { BlockedChip, PriorityIcon } from '../ui/StateBadge.tsx';
import { FOLDED, GROUP_LABELS, groupTasks, isTaskLate, type TaskGroup } from './group.ts';
import { dropUndo, loadTasks, tick, undoTick, useMyTasks, type InWorkspace } from './useMyTasks.ts';
import { loadNeedsMe, seenNeed, useNeedsMe } from './useNeedsMe.ts';
import { Loading } from '../ui/Throbber.tsx';
import { Detail, DetailCard } from '../ui/Detail.tsx';
import { ItemCard } from './ItemCard.tsx';
import { formatFullDateTime } from '../ui/dates.ts';

const NEED_ICONS: Partial<Record<NeedsMeItem['kind'], LucideIcon>> = { mention: AtSign, reply: MessageSquare, assigned: UserPlus };

export default function MyTasks({ includes }: { includes: InWorkspace }) {
  const s = useMyTasks();
  const openCanvas = useCanvasRoute();
  const today = todayIso();

  const needs = useNeedsMe()?.filter(includes);
  // Fresh when it opens, and every 30 s while open
  useEffect(() => {
    void loadTasks();
    loadNeedsMe();
    const timer = setInterval(() => {
      if (document.hidden) return;
      void loadTasks();
      loadNeedsMe();
    }, 30_000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!s.undo) return;
    const remaining = s.undo.expires - Date.now();
    if (remaining <= 0) return void dropUndo();
    const timer = setTimeout(dropUndo, remaining);
    return () => clearTimeout(timer);
  }, [s.undo]);

  const groups = groupTasks(s.items?.filter(includes) ?? [], today);
  const arrivals = useArrivals<HTMLDivElement>(groups.flatMap(({ group, items }) => items.map((i) => `${group}:${i.canvasId}/${i.nodeId}/${i.key}`)));
  const list = useRef<HTMLDivElement>(null);

  const show = (i: TrackedItem) => {
    showTask(i);
    if (openCanvas !== i.canvasId) navigate(canvasPath(i.canvasId));
  };

  /** To the place a need points at: the note on its canvas, or the project. */
  const openNeed = (n: NeedsMeItem) => {
    seenNeed(n);
    if (n.canvasId) {
      if (n.nodeId) showNote(n.canvasId, { nodeId: n.nodeId, ...(n.threadId ? { thread: n.threadId } : {}) });
      if (openCanvas !== n.canvasId) navigate(canvasPath(n.canvasId));
    } else if (n.projectId) navigate(projectPath(n.projectId, 'features'));
  };

  const needRow = (n: NeedsMeItem, k: number) => {
    const Icon = NEED_ICONS[n.kind] ?? AtSign;
    return (
      <li key={`${n.kind}:${n.notificationId ?? `${n.canvasId}/${n.nodeId}`}:${k}`} className="ft-item mt-item mt-need">
        <span className="icon mt-tick" aria-hidden>
          <Icon size={15} />
        </span>
        <Detail
          className="mt-tip"
          tip={
            <DetailCard icon={<Icon size={13} aria-hidden />} title={n.title} aside={n.at ? relativeTime(n.at) : undefined} sub={n.where} rows={n.at ? [['At', formatFullDateTime(n.at)]] : []}>
              {n.detail}
            </DetailCard>
          }
        >
        <button type="button" className="ft-row" onClick={() => openNeed(n)}>
          <span className="ft-text">
            <b>{n.title}</b>
            <small>{[n.detail, n.where].filter(Boolean).join(' · ')}</small>
          </span>
          {n.at && <span className="ft-due">{relativeTime(n.at)}</span>}
        </button>
        </Detail>
      </li>
    );
  };

  const row = (i: TrackedItem, g: TaskGroup) => {
    const done = i.state === 'done';
    const late = isTaskLate(i, today);
    const where = [i.kind === 'shape' ? 'Shape' : '', i.canvasTitle, i.project].filter(Boolean).join(' · ');
    const tickLabel = done ? `Mark “${i.label}” in progress again` : `Mark “${i.label}” done`;
    return (
      <li key={`${i.canvasId}/${i.nodeId}/${i.key}`} className={`ft-item mt-item ${done ? 'is-done' : ''}`} data-arrive={`${g}:${i.canvasId}/${i.nodeId}/${i.key}`}>
        <button data-intent="complete"
          type="button"
          className="icon mt-tick"
          onClick={(e) => {
            if (!done) pop(e.currentTarget);
            void tick(i);
          }}
          disabled={!!i.readOnly}
          title={i.readOnly ? 'You can view this canvas but not change it' : tickLabel}
          aria-label={tickLabel}
          aria-pressed={done}
        >
          {done ? <CircleCheck size={16} /> : i.state === 'in-progress' ? <CircleDot size={16} /> : <Circle size={16} />}
        </button>
        <Detail className="mt-tip" tip={<ItemCard item={i} hint={`Click to show it on ${i.canvasTitle}`} />}>
        <button type="button" className="ft-row" onClick={() => show(i)}>
          <span className="ft-text">
            <b>
              <PriorityIcon priority={i.priority} /> {i.label}
            </b>
            <small>
              {i.state && i.state !== 'done' ? `${TRACK_LABELS[i.state]} · ` : ''}
              {where}
            </small>
          </span>
          {i.blocked && !done && <BlockedChip by={i.blockedBy?.flatMap((b) => (b.found && b.state !== 'done' ? [b.label ?? b.ref] : []))} />}
          {i.due && dueShown(i) && <span className={`ft-due ${late ? 'is-late' : ''}`}>{formatDue(i.due)}</span>}
        </button>
        </Detail>
      </li>
    );
  };

  return (
    <div className="ft mt" ref={arrivals}>
      <div className="ft-list" ref={list}>
        {!!needs?.length && (
          <section className="ft-group mt-needs" aria-label={`Needs you, ${needs.length}`}>
            <h3>Needs you · {needs.length}</h3>
            <ul className="ft-rows">{needs.map(needRow)}</ul>
          </section>
        )}
        {groups.map(({ group, items }) => {
          const body = <ul className="ft-rows">{items.map((i) => row(i, group))}</ul>;
          const label = `${GROUP_LABELS[group]} · ${items.length}`;
          return FOLDED.includes(group) ? (
            <details key={group} className="ft-group" open={groups.length === 1}>
              <summary>{label}</summary>
              {body}
            </details>
          ) : (
            <section key={group} className={`ft-group mt-${group}`} aria-label={`${GROUP_LABELS[group]}, ${items.length}`}>
              <h3>{label}</h3>
              {body}
            </section>
          );
        })}
        {s.items && !groups.length && <p className="lk-panel-empty panel-pad">Nothing on your plate. Notes and flowchart shapes with you as their owner show here.</p>}
        {!s.items && !s.error && <p className="lk-panel-empty panel-pad"><Loading /></p>}
      </div>
      {s.error && (
        <p className="form-error small mt-error" role="alert">
          {s.error}
        </p>
      )}
      {s.undo && includes(s.undo.item) && (
        <div className="lk-undo mt-undo" role="status">
          <span>
            “{s.undo.item.label}” {s.undo.to === 'done' ? 'done' : 'in progress again'}.
          </span>
          <button type="button" className="btn small" onClick={() => void undoTick()}>
            <Undo2 size={13} /> Undo
          </button>
        </div>
      )}
    </div>
  );
}
