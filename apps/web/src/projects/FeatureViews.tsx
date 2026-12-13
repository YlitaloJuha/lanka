// The project Overview page's other views: a board by state (drag a card to change it; highest priority first) and a
// timeline of start and due dates, with the milestones' spans and target dates.

import { useState, type CSSProperties, type DragEvent } from 'react';
import { CalendarClock, ThumbsUp } from 'lucide-react';
import { MILESTONE_KIND_LABELS, dueShown, milestoneLabel, priorityRank, todayIso, type Milestone, type TrackState, type TrackedItem } from '@lanka/core';
import { formatDayMonth, formatDue } from '../ui/dates.ts';
import { PersonAvatar } from '../ui/PersonAvatar.tsx';
import { Detail } from '../ui/Detail.tsx';
import { ItemCard } from '../tasks/ItemCard.tsx';
import { MilestoneCard } from './Milestones.tsx';
import { BlockedChip, CodeBadge, EstimateChip, LabelChips, MILESTONE_ICON, MarkChips, MilestoneChips, PriorityIcon, ProgressChip, StateIcon, lookLabel, type StateLook } from '../ui/StateBadge.tsx';

const DAY = 86_400_000;
const itemKey = (i: TrackedItem) => `${i.canvasId}/${i.nodeId}/${i.key}`;
const lookOf = (i: TrackedItem): StateLook | undefined => (i.late ? 'late' : i.state);

// --- Board ---

type Column = { state: TrackState | null; label: string; look?: StateLook };
const COLUMNS: Column[] = [
  { state: 'not-planned', label: 'Proposals', look: 'not-planned' },
  { state: 'planned', label: 'Planned', look: 'planned' },
  { state: 'in-progress', label: 'In progress', look: 'in-progress' },
  { state: 'done', label: 'Done', look: 'done' },
];
const DONE_SHOWN = 12;

/** Cards in columns by state; dropping a card in another column sets its state. */
export function FeatureBoard({ items, compact, onOpen, onMove }: { items: TrackedItem[]; compact?: boolean; onOpen(i: TrackedItem): void; onMove(i: TrackedItem, state: TrackState | null): Promise<void> }) {
  const [dragging, setDragging] = useState<string>();
  const [allDone, setAllDone] = useState(false);
  const [over, setOver] = useState<string>();
  const [moved, setMoved] = useState<Record<string, TrackState | null>>({});
  const stateOf = (i: TrackedItem) => (itemKey(i) in moved ? moved[itemKey(i)] : (i.state ?? null));
  const columns = items.some((i) => !stateOf(i)) ? [...COLUMNS, { state: null, label: 'No state' } as Column] : COLUMNS;
  const drop = (e: DragEvent, col: Column) => {
    e.preventDefault();
    setOver(undefined);
    // The card moves to another column, so its own dragend never comes
    setDragging(undefined);
    const it = items.find((i) => itemKey(i) === e.dataTransfer.getData('text/x-lanka-item'));
    if (!it || stateOf(it) === col.state) return;
    setMoved((m) => ({ ...m, [itemKey(it)]: col.state }));
    void onMove(it, col.state).finally(() =>
      setMoved((m) => {
        const next = { ...m };
        delete next[itemKey(it)];
        return next;
      }),
    );
  };
  return (
    <div className={`fb-board ${compact ? 'is-compact' : 'is-rich'}`} role="list" aria-label="Kanban by state">
      {columns.map((col) => {
        const id = col.state ?? 'none';
        const cards = items
          .filter((i) => stateOf(i) === col.state)
          .sort(
            (a, b) =>
              (col.state === 'not-planned'
                ? (b.votes ?? 0) - (a.votes ?? 0)
                : col.state === 'done'
                  ? b.changedAt.localeCompare(a.changedAt)
                  : Number(!!a.blocked) - Number(!!b.blocked) || priorityRank(a.priority) - priorityRank(b.priority) || (a.due ?? '9999').localeCompare(b.due ?? '9999')),
          );
        const shown = col.state === 'done' && !allDone ? cards.slice(0, DONE_SHOWN) : cards;
        return (
          <section
            key={id}
            role="listitem"
            className={`fb-col ${over === id ? 'is-over' : ''}`}
            aria-label={`${col.label}: ${cards.length}`}
            onDragOver={(e) => {
              if (!dragging) return;
              e.preventDefault();
              setOver(id);
            }}
            onDragLeave={(e) => e.currentTarget === e.target && setOver(undefined)}
            onDrop={(e) => drop(e, col)}
          >
            <header>
              {col.look && <StateIcon look={col.look} size={14} />}
              <h3>{col.label}</h3>
              <span className="fb-count">{cards.length}</span>
            </header>
            <ul>
              {shown.map((i) => {
                const look = itemKey(i) in moved ? (moved[itemKey(i)] ?? undefined) : lookOf(i);
                return (
                  <li
                    key={itemKey(i)}
                    className={`fb-card ${dragging === itemKey(i) ? 'is-dragging' : ''} ${i.late && !(itemKey(i) in moved) ? 'is-late' : ''}`}
                    draggable={!i.readOnly}
                    onDragStart={(e) => {
                      e.dataTransfer.setData('text/x-lanka-item', itemKey(i));
                      e.dataTransfer.effectAllowed = 'move';
                      setDragging(itemKey(i));
                    }}
                    onDragEnd={() => (setDragging(undefined), setOver(undefined))}
                  >
                    <Detail className="fb-tip" tip={<ItemCard item={i} hint={i.readOnly ? 'You can view this canvas but not change it' : 'Click to open it; drag the card to another column to change its state'} />}>
                      <button type="button" className="fb-title" onClick={() => onOpen(i)}>
                        {look && <StateIcon look={look} />}
                        <b>{i.label}</b>
                        <PriorityIcon priority={i.priority} />
                      </button>
                    </Detail>
                    {!compact && (
                      <span className="fb-kind">
                        {i.kind === 'shape' ? 'Diagram shape' : 'Note'} · <span className="fb-canvas">{i.canvasTitle}</span>
                      </span>
                    )}
                    {(i.blocked || i.children || i.labels || i.milestones || i.marks || (!compact && i.code)) && (
                      <span className="fb-meta">
                        {i.blocked && <BlockedChip by={i.blockedBy?.flatMap((b) => (b.found && b.state !== 'done' ? [b.label ?? b.ref] : []))} />}
                        {i.children && <ProgressChip {...i.children} />}
                        <MilestoneChips milestones={i.milestones} />
                        <LabelChips labels={i.labels} />
                        <MarkChips marks={i.marks} words={i.kind === 'note'} />
                        {!compact && i.code && <CodeBadge pulls={i.code.pulls} issues={i.code.issues} drift={i.code.drift} />}
                      </span>
                    )}
                    {compact ? (
                    <span className="fb-meta">
                      <EstimateChip estimate={i.estimate} unit={i.estimateUnit} />
                      {i.due && dueShown(i) && (
                        <span className={i.late ? 'fb-late' : undefined}>
                          {i.late ? `${lookLabel('late')} · ` : ''}
                          {formatDue(i.due)}
                        </span>
                      )}
                      {col.state === 'not-planned' && !!i.votes && (
                        <span className="fb-votes" aria-label={`${i.votes} votes`}>
                          <ThumbsUp size={11} aria-hidden /> {i.votes}
                        </span>
                      )}
                      {i.owner && <PersonAvatar id={i.owner.id ?? i.owner.name} name={i.owner.name} size={18} />}
                    </span>
                    ) : (
                      <span className="fb-foot">
                        <EstimateChip estimate={i.estimate} unit={i.estimateUnit} />
                        {i.due && (
                          <span className={`fb-due ${i.late ? 'fb-late' : ''}`}>
                            <CalendarClock size={12} aria-hidden /> {i.late ? `${lookLabel('late')} · ` : ''}
                            {formatDue(i.due)}
                          </span>
                        )}
                        {!!i.votes && (
                          <span className="fb-votes" aria-label={`${i.votes} votes`}>
                            <ThumbsUp size={11} aria-hidden /> {i.votes}
                          </span>
                        )}
                        {i.owner && <PersonAvatar id={i.owner.id ?? i.owner.name} name={i.owner.name} size={20} />}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
            {cards.length > shown.length && (
              <button type="button" className="btn small ghost fb-more" onClick={() => setAllDone(true)}>
                Show {cards.length - shown.length} more done earlier
              </button>
            )}
            {!cards.length && <p className="fb-empty muted small">Nothing here.</p>}
          </section>
        );
      })}
    </div>
  );
}

// --- Timeline ---

const dayOf = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y!, m! - 1, d!) / DAY;
};
const dateOf = (day: number) => {
  const d = new Date(day * DAY);
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
};
const LOOK_COLOUR: Record<StateLook, string> = {
  'not-planned': 'var(--state-none)',
  planned: 'var(--state-planned)',
  'in-progress': 'var(--state-progress)',
  done: 'var(--state-done)',
  late: 'var(--state-late)',
};

/** Where a row's mark goes: a bar from start to due, an open bar for a start alone, a diamond for a due date alone. */
function markOf(i: TrackedItem): { from: number; to?: number; bar: boolean } {
  const start = i.start ? dayOf(i.start) : undefined;
  const due = i.due ? dayOf(i.due) : undefined;
  if (start === undefined) return { from: due!, bar: false };
  if (due === undefined) return { from: start, bar: true };
  return { from: Math.min(start, due), to: Math.max(start, due) + 1, bar: true };
}

const datesText = (i: TrackedItem) => (i.start && i.due ? `${formatDue(i.start)} – ${formatDue(i.due)}` : i.start ? `Started ${formatDue(i.start)}, no due date` : `Due ${formatDue(i.due!)}`);

/** A milestone's span on the axis: from its start (when it has one) to the end of its target day, else its target day. */
function spanOf(m: Milestone): { from: number; to?: number } | undefined {
  if (!m.due) return undefined;
  return m.start ? { from: dayOf(m.start), to: dayOf(m.due) + 1 } : { from: dayOf(m.due) };
}

/** Items with a start or due date on a shared date axis, today and the milestones marked; the rest counted below. */
export function FeatureTimeline({ items, milestones = [], onOpen }: { items: TrackedItem[]; milestones?: Milestone[]; onOpen(i: TrackedItem): void }) {
  const dated = items.filter((i) => i.start || i.due).sort((a, b) => (a.start ?? a.due)!.localeCompare((b.start ?? b.due)!) || (a.due ?? '').localeCompare(b.due ?? '') || a.label.localeCompare(b.label));
  const marks = milestones.flatMap((m) => {
    const s = spanOf(m);
    return s ? [{ m, ...s }] : [];
  });
  const today = dayOf(todayIso());
  if (!dated.length) return <p className="tl-empty muted">Nothing here has a start or due date. Give items dates on the canvas (select a note and press S) to see them on a timeline.</p>;
  const days = [...dated.flatMap((i) => [i.start, i.due].flatMap((d) => (d ? [dayOf(d)] : []))), ...marks.flatMap((x) => [x.from, ...(x.to !== undefined ? [x.to - 1] : [])])];
  let from = Math.min(today, ...days) - 3;
  let to = Math.max(today, ...days) + 4;
  if (to - from < 28) {
    const pad = Math.ceil((28 - (to - from)) / 2);
    from -= pad;
    to += pad;
  }
  const span = to - from;
  const pos = (day: number) => ((day - from) / span) * 100;
  const at = (day: number) => `${pos(day)}%`;
  // Mondays for up to four months, else the first of each month
  const ticks: number[] = [];
  for (let d = from; d <= to; d++) {
    const date = dateOf(d);
    if (span <= 120 ? date.getDay() === 1 : date.getDate() === 1) ticks.push(d);
  }
  const undated = items.length - dated.length;
  const releases = marks.filter((x) => x.to === undefined);
  /** Releases' target days as lines down every row. */
  const releaseLines = releases.map((x) => <span key={x.m.id} className="tl-release" style={{ left: at(x.from) }} />);
  const kinds = new Set(dated.map((i) => (i.start ? (i.due ? 'bar' : 'open') : 'due')));
  return (
    <figure className="tl-timeline">
      <div className="tl-row tl-axis" aria-hidden>
        <span />
        <span className="tl-plot">
          {ticks
            .filter((d) => Math.abs(d - today) > span * 0.1)
            .map((d) => (
              <span key={d} className="tl-tick" style={{ left: at(d) }}>
                {formatDayMonth(dateOf(d))}
              </span>
            ))}
          <span className="tl-today-label" style={{ left: at(today) }}>
            Today
          </span>
        </span>
      </div>
      {marks.length > 0 && (
        <ol className="tl-rows tl-milestones" aria-label="Milestones">
          {marks.map(({ m, from: a, to: b }) => {
            const Icon = MILESTONE_ICON[m.kind];
            const text = `${milestoneLabel(m)}: ${m.start && m.due ? `${formatDue(m.start)} – ${formatDue(m.due)}` : `target ${formatDue(m.due!)}`} · ${m.progress.done} of ${m.progress.items} done`;
            return (
              <li key={m.id} className="tl-row">
                <Detail className="tl-label tl-ms-label" tabbable tip={<MilestoneCard m={m} />}>
                  <Icon size={14} aria-hidden />
                  <span>
                    <b>{m.name}</b>
                    <small>
                      {MILESTONE_KIND_LABELS[m.kind]} · {m.progress.done} of {m.progress.items} done
                    </small>
                  </span>
                </Detail>
                <span className="tl-plot">
                  {ticks.map((d) => (
                    <span key={d} className="tl-grid" style={{ left: at(d) }} />
                  ))}
                  <span className="tl-today" style={{ left: at(today) }} />
                  {b === undefined ? (
                    <Detail className="tl-ms-flag" style={{ left: at(a) }} label={text} tip={<MilestoneCard m={m} />}>{null}</Detail>
                  ) : (
                    <Detail className={`tl-ms-span is-${m.kind}`} style={{ left: at(a), width: `${pos(b) - pos(a)}%` }} label={text} tip={<MilestoneCard m={m} />}>{null}</Detail>
                  )}
                </span>
              </li>
            );
          })}
        </ol>
      )}
      <ol className="tl-rows" aria-label="Items by date">
        {dated.map((i) => {
          const look = lookOf(i);
          const m = markOf(i);
          const style = m.bar
            ? { left: at(m.from), width: `${(m.to === undefined ? 100 : pos(m.to)) - pos(m.from)}%` }
            : { left: at(m.from) };
          const tipAt = m.bar ? (m.from + (m.to ?? Math.max(today + 1, m.from + 1))) / 2 : m.from;
          return (
            <li key={itemKey(i)} className="tl-row">
              <Detail className="tl-label-tip" tip={<ItemCard item={i} hint={`Click to open it in ${i.canvasTitle}`} />}>
              <button type="button" className="tl-label" onClick={() => onOpen(i)}>
                {look && <StateIcon look={look} />}
                <span>
                  <b>
                    <PriorityIcon priority={i.priority} /> {i.label}
                  </b>
                  <small>
                    {i.blocked ? 'Blocked · ' : ''}
                    {i.canvasTitle}
                    {i.marks && ' · '}
                    <MarkChips marks={i.marks} words={i.kind === 'note'} />
                  </small>
                </span>
              </button>
              </Detail>
              <span className="tl-plot">
                {ticks.map((d) => (
                  <span key={d} className="tl-grid" style={{ left: at(d) }} />
                ))}
                <span className="tl-today" style={{ left: at(today) }} />
                {releaseLines}
                <button
                  type="button"
                  className={m.bar ? `tl-bar${m.to === undefined ? ' is-open' : ''}` : 'tl-mark'}
                  style={{ ...style, ...({ '--bar': look ? LOOK_COLOUR[look] : 'var(--chart-other)' } as CSSProperties) }}
                  aria-label={`${i.label}: ${datesText(i)}${look ? `, ${lookLabel(look)}` : ''}${i.blocked ? ', blocked' : ''}${i.owner ? `, ${i.owner.name}` : ''}`}
                  onClick={() => onOpen(i)}
                />
                <span className="tl-tip" style={{ left: at(tipAt) }}>
                  <b>{datesText(i)}</b>
                  {[look && lookLabel(look), i.blocked && 'blocked', i.owner?.name].filter(Boolean).join(' · ') || 'No state'}
                </span>
              </span>
            </li>
          );
        })}
      </ol>
      <figcaption className="tl-foot muted small">
        <span className="tl-key" aria-hidden>
          {kinds.has('bar') && (
            <span>
              <i className="tl-key-bar" /> Start to due
            </span>
          )}
          {kinds.has('open') && (
            <span>
              <i className="tl-key-bar is-open" /> Started, no due date
            </span>
          )}
          {kinds.has('due') && (
            <span>
              <i className="tl-key-due" /> Due date
            </span>
          )}
          {marks.some((x) => x.to !== undefined) && (
            <span>
              <i className="tl-key-span" /> Milestone span
            </span>
          )}
          {releases.length > 0 && (
            <span>
              <i className="tl-key-release" /> Target date
            </span>
          )}
        </span>
        {undated > 0 && (
          <span>
            {undated} {undated === 1 ? 'item has' : 'items have'} no dates: see them in the table or on the kanban.
          </span>
        )}
      </figcaption>
    </figure>
  );
}
