// A project's milestones on its Overview page: the open ones as cards (pick one to filter), the picked one's progress
// in the summary's place, and the dialog that makes, edits, orders, closes (moving unfinished items on) and deletes
// them.

import { useState, type FormEvent } from 'react';
import { ArrowDown, ArrowUp, ExternalLink, Milestone as MilestoneIcon, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import {
  MAX_MILESTONE,
  MAX_MILESTONE_GOAL,
  MAX_MILESTONE_TAG,
  MILESTONE_KIND_LABELS,
  MILESTONE_STATE_LABELS,
  daysLeftText,
  estimateTotal,
  milestoneDatesProblem,
  milestoneLabel,
  nextMilestone,
  type Milestone,
  type MilestoneKind,
} from '@lanka/core';
import { api } from '../api.ts';
import { askConfirm } from '../ui/confirm.tsx';
import { formatDue, formatFullDay, relativeDay } from '../ui/dates.ts';
import { Detail, DetailCard } from '../ui/Detail.tsx';
import { Modal } from '../ui/Modal.tsx';
import { MILESTONE_ICON } from '../ui/StateBadge.tsx';
import { Meter, Summary, SummaryDetails } from '../ui/Summary.tsx';
import { announce } from '../ui/announce.ts';
import { reloadMilestones } from '../tasks/useMilestones.ts';
import { changeMilestone, deleteMilestoneNow, makeMilestone, orderMilestonesNow, reopenMilestoneNow } from '../data/project.ts';

/** "3 Nov – 14 Nov", "Due 20 Nov", "From 3 Nov", or "No dates". */
export function milestoneDates(m: Pick<Milestone, 'start' | 'due' | 'kind'>): string {
  if (m.start && m.due) return `${formatDue(m.start)} – ${formatDue(m.due)}`;
  if (m.due) return `${m.kind === 'release' ? 'Target' : 'Ends'} ${formatDue(m.due)}`;
  if (m.start) return `From ${formatDue(m.start)}`;
  return 'No date yet';
}

/** "4 days left", "Shipped as v1.2", "Closed", or nothing. */
function whenText(m: Milestone): string | undefined {
  if (m.shipped) return `Shipped as ${m.shipped.tag}`;
  if (m.closedAt) return 'Closed';
  if (m.state === 'upcoming' && m.start) return `Starts ${formatDue(m.start)}`;
  return m.daysLeft !== undefined ? daysLeftText(m.daysLeft) : undefined;
}

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);

/** The milestone's name with its kind's icon. */
export function MilestoneName({ m }: { m: Pick<Milestone, 'name' | 'kind'> }) {
  const Icon = MILESTONE_ICON[m.kind];
  return (
    <span className="ms-name">
      <Icon size={14} aria-hidden />
      <b>{m.name}</b>
    </span>
  );
}

/** A milestone in full, for its detail popover: state, dates with how far off, progress and what holds it up. */
export function MilestoneCard({ m }: { m: Milestone }) {
  const Icon = MILESTONE_ICON[m.kind];
  const p = m.progress;
  const day = (iso: string) => `${formatFullDay(iso)} · ${relativeDay(iso)}`;
  const rows: [string, string][] = [];
  if (m.start) rows.push(['Starts', day(m.start)]);
  if (m.due) rows.push([m.kind === 'release' ? 'Target' : 'Ends', day(m.due)]);
  if (m.shipped) rows.push(['Shipped', m.shipped.tag]);
  rows.push(['Items', `${p.done} of ${p.items} done`]);
  if (p.estimate > 0) rows.push(['Estimate', `${p.estimateDone} of ${estimateTotal(p.estimate, m.estimateUnit)}`]);
  if (p.late) rows.push(['Late', `${p.late}`]);
  if (p.blocked) rows.push(['Blocked', `${p.blocked}`]);
  return (
    <DetailCard icon={<Icon size={13} aria-hidden />} title={m.name} aside={`${MILESTONE_STATE_LABELS[m.state]} · ${pct(p.done, p.items)}%`} rows={rows}>
      <span className="lk-tip-bar" aria-hidden>
        <span style={{ width: `${pct(p.done, p.items)}%` }} />
      </span>
    </DetailCard>
  );
}

/** Open milestones as cards; picking one filters the page to it. */
export function MilestoneCards({ milestones, pickedId, onPick }: { milestones: Milestone[]; pickedId?: string; onPick(m: Milestone): void }) {
  const open = milestones.filter((m) => m.state !== 'closed');
  if (!open.length) return null;
  return (
    <ul className="ms-cards" aria-label="Open milestones">
      {open.map((m) => {
        const p = m.progress;
        const when = whenText(m);
        return (
          <li key={m.id}>
            <Detail className="ms-card-wrap" tip={<MilestoneCard m={m} />}>
            <button type="button" className={`ms-card is-${m.state}${m.id === pickedId ? ' is-picked' : ''}`} aria-pressed={m.id === pickedId} onClick={() => onPick(m)}>
              <span className="ms-card-head">
                <MilestoneName m={m} />
                <span className="ms-state">{MILESTONE_STATE_LABELS[m.state]}</span>
              </span>
              <span className="ms-card-dates muted small">
                {milestoneDates(m)}
                {when ? ` · ${when}` : ''}
              </span>
              <span className="ms-bar" aria-hidden>
                <span style={{ width: `${pct(p.done, p.items)}%` }} />
              </span>
              <span className="ms-card-facts small">
                <span>
                  {p.done} of {p.items} done
                </span>
                {p.estimate > 0 && <span className="mono">{`${p.estimateDone} of ${estimateTotal(p.estimate, m.estimateUnit)}`}</span>}
                {p.late > 0 && <span className="pf-late">{p.late} late</span>}
                {p.blocked > 0 && <span className="ms-blocked">{p.blocked} blocked</span>}
              </span>
            </button>
            </Detail>
          </li>
        );
      })}
    </ul>
  );
}

export function MilestoneStrip({ milestones, pickedId, onPick, onManage }: { milestones: Milestone[]; pickedId?: string; onPick(m: Milestone): void; onManage(): void }) {
  return (
    <section className="ms-strip" aria-label="Milestones">
      <div className="ms-strip-head">
        <h2 className="ms-strip-title">Milestones</h2>
        <button className="btn small" onClick={onManage} title="The project’s milestones">
          <MilestoneIcon size={13} aria-hidden /> Milestones…
        </button>
      </div>
      <MilestoneCards milestones={milestones} pickedId={pickedId} onPick={onPick} />
    </section>
  );
}

/** The picked milestone's progress where the page's summary goes: items done, the estimate burned, what's late. */
export function MilestoneSummary({ m }: { m: Milestone }) {
  const p = m.progress;
  const when = whenText(m);
  return (
    <div className="ms-summary">
      <p className="ms-summary-head">
        <MilestoneName m={m} />
        <span className="ms-state">{MILESTONE_KIND_LABELS[m.kind]} · {MILESTONE_STATE_LABELS[m.state]}</span>
        <span className="muted small">{milestoneDates(m)}</span>
        {m.shipped?.url && (
          <a className="small" href={m.shipped.url} target="_blank" rel="noreferrer">
            {m.shipped.tag} <ExternalLink size={11} aria-hidden />
          </a>
        )}
      </p>
      {m.goal && <p className="ms-goal">{m.goal}</p>}
      <Summary value={p.items ? `${pct(p.done, p.items)} %` : 0} label={p.items ? 'Of its items done' : 'Items'} note={p.items ? `${p.done} of ${p.items} items` : 'Nothing in it yet'}>
        <div className="sum-line">
          {p.estimate > 0 && <Meter label="Estimate done" value={p.estimateDone} max={p.estimate} shown={`${p.estimateDone} of ${estimateTotal(p.estimate, m.estimateUnit)}`} good />}
          <SummaryDetails
            label="Milestone in detail"
            sections={[
              {
                title: 'In this milestone',
                rows: [
                  ...(when ? [{ label: m.closedAt ? 'Closed' : 'Time', value: when }] : []),
                  { label: 'In progress', value: p.inProgress, zero: !p.inProgress },
                  { label: 'Late', value: p.late, note: 'Due date passed', zero: !p.late },
                  { label: 'Blocked', value: p.blocked, note: 'Waiting for another item', zero: !p.blocked },
                  ...(p.estimate > 0 && p.unestimated ? [{ label: 'No estimate', value: p.unestimated, note: p.unestimated === 1 ? 'Item' : 'Items' }] : []),
                ],
              },
            ]}
          />
        </div>
      </Summary>
    </div>
  );
}

// --- Managing them ---

interface Draft {
  name: string;
  kind: MilestoneKind;
  start: string;
  due: string;
  tag: string;
  goal: string;
}

const draftOf = (m?: Milestone): Draft => ({ name: m?.name ?? '', kind: m?.kind ?? 'release', start: m?.start ?? '', due: m?.due ?? '', tag: m?.tag ?? '', goal: m?.goal ?? '' });

/** Name, dates, Git tag and goal; checked as the server checks them. */
function MilestoneForm({ initial, saveLabel, onSave, onCancel }: { initial: Draft; saveLabel: string; onSave(d: Draft): Promise<void>; onCancel(): void }) {
  const [d, setD] = useState(initial);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<Draft>) => (setD((x) => ({ ...x, ...patch })), setError(undefined));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const problem = !d.name.trim() ? 'Give it a name' : milestoneDatesProblem(d.kind, d.start || undefined, d.due || undefined);
    if (problem) return setError(problem);
    setBusy(true);
    try {
      await onSave(d);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="ms-form" onSubmit={(e) => void submit(e)}>
      <div className="ms-form-row">
        <label className="field ms-form-name">
          Name
          <input value={d.name} maxLength={MAX_MILESTONE} placeholder="Prototype ready" onChange={(e) => set({ name: e.target.value })} data-autofocus />
        </label>
      </div>
      <div className="ms-form-row">
        <label className="field">
          Starts (optional)
          <input type="date" value={d.start} onChange={(e) => set({ start: e.target.value })} />
        </label>
        <label className="field">
          Target date
          <input type="date" value={d.due} onChange={(e) => set({ due: e.target.value })} />
        </label>
      </div>
      <label className="field">
        Git tag (optional)
        <input value={d.tag} maxLength={MAX_MILESTONE_TAG} placeholder="v1.2.0" onChange={(e) => set({ tag: e.target.value })} />
        <span className="field-hint">When the project’s linked repository publishes a release with this tag, the milestone closes as shipped.</span>
      </label>
      <label className="field">
        Goal (optional)
        <input value={d.goal} maxLength={MAX_MILESTONE_GOAL} placeholder="What it is for, in a line" onChange={(e) => set({ goal: e.target.value })} />
      </label>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="ms-form-actions">
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
        <button data-intent="create" type="submit" className="btn primary" disabled={busy}>
          {saveLabel}
        </button>
      </div>
    </form>
  );
}

const fields = (d: Draft) => ({ name: d.name.trim(), kind: d.kind, start: d.start || null, due: d.due || null, tag: d.kind === 'release' ? d.tag.trim() || null : null, goal: d.goal.trim() || null });

/** Closing: where its unfinished items go (the next one of its kind by default), or nowhere. */
function CloseForm({ projectId, m, all, onDone, onCancel }: { projectId: string; m: Milestone; all: Milestone[]; onDone(): void; onCancel(): void }) {
  const others = all.filter((x) => x.id !== m.id && x.state !== 'closed');
  const [to, setTo] = useState(nextMilestone(all, m)?.id ?? '');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const left = m.progress.items - m.progress.done;
  const close = async () => {
    setBusy(true);
    try {
      const r = await api.closeMilestone(projectId, m.id, to || undefined);
      const target = others.find((x) => x.id === to)?.name;
      announce(`${m.name} closed${r.moved ? `; ${r.moved} ${r.moved === 1 ? 'item' : 'items'} moved to ${target}` : ''}${r.skipped ? `; ${r.skipped} could not move` : ''}`);
      onDone();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <div className="ms-close">
      <p className="small">
        {left > 0 ? `${left} of its items ${left === 1 ? 'isn’t' : 'aren’t'} done.` : 'Everything in it is done.'} Items that name it move; children that take it from their parent move with the parent.
      </p>
      {left > 0 && (
        <label className="field">
          Move unfinished items to
          <select value={to} onChange={(e) => setTo(e.target.value)} data-autofocus>
            <option value="">Leave them in {m.name}</option>
            {others.map((x) => (
              <option key={x.id} value={x.id}>
                {milestoneLabel(x)}
              </option>
            ))}
          </select>
        </label>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="ms-form-actions">
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
        <button data-intent="complete" type="button" className="btn primary" disabled={busy} onClick={() => void close()} data-autofocus={left > 0 ? undefined : true}>
          Close {m.name}
        </button>
      </div>
    </div>
  );
}

/** Make, edit, order, close, reopen and delete the project's milestones (members); a read-only list for others. */
export function MilestonesDialog({ projectId, projectName, milestones, canEdit, onClose }: { projectId: string; projectName: string; milestones: Milestone[]; canEdit: boolean; onClose(): void }) {
  const [editing, setEditing] = useState<string>();
  const [closing, setClosing] = useState<string>();
  const [error, setError] = useState<string>();
  const open = milestones.filter((m) => m.state !== 'closed');
  const closed = milestones.filter((m) => m.state === 'closed');
  const refresh = () => reloadMilestones(projectId);
  const act = async (fn: () => Promise<unknown>) => {
    setError(undefined);
    try {
      await fn();
    } catch (err) {
      setError((err as Error).message);
    }
  };
  const move = (m: Milestone, by: -1 | 1) => {
    const ids = open.map((x) => x.id);
    const at = ids.indexOf(m.id);
    const to = at + by;
    if (to < 0 || to >= ids.length) return;
    [ids[at], ids[to]] = [ids[to]!, ids[at]!];
    void act(async () => orderMilestonesNow(projectId, ids)).then(() => announce(`${m.name} moved ${by < 0 ? 'up' : 'down'}`));
  };
  const remove = async (m: Milestone) => {
    if (!(await askConfirm(`Delete ${m.name}? Items in it lose it, and its history goes too. Closing keeps both.`, { ok: 'Delete', danger: true }))) return;
    void act(async () => deleteMilestoneNow(projectId, m.id));
  };

  const row = (m: Milestone, at: number) => {
    const when = whenText(m);
    if (editing === m.id)
      return (
        <li key={m.id} className="ms-row is-editing">
          <MilestoneForm
            initial={draftOf(m)}
            saveLabel="Save"
            onCancel={() => setEditing(undefined)}
            onSave={async (d) => {
              changeMilestone(projectId, m.id, fields(d));
              setEditing(undefined);
            }}
          />
        </li>
      );
    return (
      <li key={m.id} className={`ms-row is-${m.state}`}>
        <div className="ms-row-main">
          <Detail tabbable tip={<MilestoneCard m={m} />}>
            <MilestoneName m={m} />
          </Detail>
          <span className="ms-state">{MILESTONE_STATE_LABELS[m.state]}</span>
          <span className="muted small">
            {milestoneDates(m)}
            {when ? ` · ${when}` : ''}
            {m.tag && !m.shipped ? ` · tag ${m.tag}` : ''}
          </span>
          <span className="muted small ms-row-count">
            {m.progress.done} of {m.progress.items} done
          </span>
        </div>
        {m.goal && <p className="ms-goal small">{m.goal}</p>}
        {canEdit && closing !== m.id && (
          <div className="ms-row-tools">
            {m.state !== 'closed' ? (
              <>
                <button type="button" className="icon" aria-label={`Move ${m.name} up`} title="Move up" disabled={at === 0} onClick={() => move(m, -1)}>
                  <ArrowUp size={14} />
                </button>
                <button type="button" className="icon" aria-label={`Move ${m.name} down`} title="Move down" disabled={at === open.length - 1} onClick={() => move(m, 1)}>
                  <ArrowDown size={14} />
                </button>
                <button type="button" className="btn small" onClick={() => (setEditing(m.id), setClosing(undefined))}>
                  <Pencil size={12} /> Edit
                </button>
                <button type="button" className="btn small" onClick={() => (setClosing(m.id), setEditing(undefined))}>
                  Close…
                </button>
              </>
            ) : (
              <button type="button" className="btn small" onClick={() => void act(async () => reopenMilestoneNow(projectId, m.id))}>
                <RotateCcw size={12} /> Reopen
              </button>
            )}
            <button data-intent="delete" type="button" className="icon" aria-label={`Delete ${m.name}`} title="Delete" onClick={() => void remove(m)}>
              <Trash2 size={14} />
            </button>
          </div>
        )}
        {closing === m.id && (
          <CloseForm
            projectId={projectId}
            m={m}
            all={milestones}
            onCancel={() => setClosing(undefined)}
            onDone={() => {
              setClosing(undefined);
              void refresh();
            }}
          />
        )}
      </li>
    );
  };

  return (
    <Modal title={`Milestones in ${projectName}`} onClose={onClose} width={620} className="ms-dialog">
      <div className="stack">
        <p className="muted small">A milestone has a target date, maybe a start, and may wait for a Git tag. Put items in one from an item’s plan fields on the canvas; children without one take their parent’s.</p>
        {canEdit &&
          (editing === 'new' ? (
            <MilestoneForm
              initial={draftOf()}
              saveLabel="Create"
              onCancel={() => setEditing(undefined)}
              onSave={async (d) => {
                const made = fields(d);
                makeMilestone(projectId, made);
                setEditing(undefined);
                announce(`${made.name} created`);
              }}
            />
          ) : (
            <button data-intent="create" type="button" className="btn ms-new" onClick={() => (setEditing('new'), setClosing(undefined))} data-autofocus>
              <Plus size={14} /> New milestone
            </button>
          ))}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {open.length > 0 && <ul className="ms-rows" aria-label="Open milestones">{open.map(row)}</ul>}
        {closed.length > 0 && (
          <details className="ms-closed">
            <summary>Closed · {closed.length}</summary>
            <ul className="ms-rows" aria-label="Closed milestones">
              {closed.map(row)}
            </ul>
          </details>
        )}
        {!milestones.length && <p className="muted">No milestones yet.{canEdit ? '' : ' Members of the project make them.'}</p>}
      </div>
    </Modal>
  );
}
