import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Check, CloudAlert, Pencil, RefreshCw } from 'lucide-react';
import { diffLines, type ConflictChoice, type ConflictItem, type SyncConflict } from '@lanka/core';
import { api, ApiError } from '../api.ts';
import { onHint } from '../data/me.ts';
import { announce } from '../ui/announce.ts';
import { askConfirm } from '../ui/confirm.tsx';
import { CopyButton } from '../ui/CopyButton.tsx';
import { Field } from '../ui/Field.tsx';
import { Modal } from '../ui/Modal.tsx';
import { Loading } from '../ui/Throbber.tsx';
import './sync-conflicts.css';

interface Review {
  conflict: SyncConflict;
  choices: Map<string, ConflictChoice>;
  stale?: boolean;
}

const start = (conflict: SyncConflict): Review => ({ conflict, choices: new Map() });
const nameOf = (c: SyncConflict) => c.canvasId ? `${c.project} / ${c.title}` : c.project;

/** The engine owns the queue. Keep unfinished decisions in this window while people switch pages or defer review. */
export function SyncConflicts() {
  const [queue, setQueue] = useState<SyncConflict[]>([]);
  const [open, setOpen] = useState<string>();
  const [drafts, setDrafts] = useState(new Map<string, Review>());
  const request = useRef(0);

  const refresh = useCallback(async () => {
    const n = ++request.current;
    const result = await api.syncConflicts().catch(() => undefined);
    if (!result || n !== request.current) return;
    const { conflicts } = result;
    setQueue(conflicts);
    if (!conflicts.length) setOpen(undefined);
    setDrafts((old) => old.size ? new Map([...old].filter(([id]) => conflicts.some((c) => c.id === id))) : old);
    return conflicts;
  }, []);

  useEffect(() => {
    const check = () => void refresh();
    const off = onHint('sync-conflicts', check);
    window.addEventListener('focus', check);
    window.addEventListener('online', check);
    // Catch a hint missed while the window's connection to the engine was down.
    const timer = setInterval(() => !document.hidden && check(), 60_000);
    check();
    return () => {
      off();
      window.removeEventListener('focus', check);
      window.removeEventListener('online', check);
      clearInterval(timer);
    };
  }, [refresh]);

  const count = queue.length;
  const notice = count === 1 ? '1 sync conflict needs review' : `${count} sync conflicts need review`;
  useEffect(() => {
    if (count) announce(notice);
  }, [count, notice]);

  const current = queue.find((c) => c.id === open) ?? queue[0];
  if (!current) return null;
  const save = (review: Review) => setDrafts((old) => new Map(old).set(review.conflict.id, review));
  const select = (id: string) => {
    if (!drafts.has(id)) save(start(queue.find((c) => c.id === id)!));
    setOpen(id);
  };
  const resolved = async () => {
    // Permission to share may reveal specific edits that also need review.
    const updated = await refresh();
    setDrafts((old) => {
      const next = new Map(old);
      next.delete(current.id);
      return next;
    });
    if (!updated) {
      setQueue((all) => all.filter((c) => c.id !== current.id || c.revision !== current.revision));
      if (count === 1) setOpen(undefined);
    }
    announce(`Applied choices for ${current.title}.`);
  };
  return (
    <>
      <div className="sync-review-banner">
        <CloudAlert size={16} aria-hidden />
        <span>{notice}{count === 1 && <span className="sync-review-name"> · {nameOf(current)}</span>}</span>
        <button className="btn small" onClick={() => select(current.id)}>Review conflicts</button>
      </div>
      {open && (
        <ReviewDialog key={current.id} current={current} queue={queue} review={drafts.get(current.id) ?? start(current)}
          save={save} select={select} refresh={refresh} resolved={resolved} close={() => setOpen(undefined)} />
      )}
    </>
  );
}

interface DialogProps {
  current: SyncConflict;
  queue: SyncConflict[];
  review: Review;
  save(review: Review): void;
  select(id: string): void;
  refresh(): Promise<SyncConflict[] | undefined>;
  resolved(): Promise<void>;
  close(): void;
}

function ReviewDialog({ current, queue, review, save, select, refresh, resolved, close }: DialogProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const { conflict, choices } = review;
  const { id, revision, items, reason } = conflict;
  const stale = review.stale || revision !== current.revision || conflict.writable !== current.writable;
  const overlap = reason === 'overlap' && !items.some((item) => item.id === 'document');
  const decisions = items.flatMap((item) => choices.get(item.id) ?? []);
  const ready = decisions.length === items.length && decisions.length > 0 && (current.writable || decisions.every((d) => d.choice === 'theirs'));

  const apply = async () => {
    if (!ready || busy || stale) return;
    if (!overlap && decisions.some((d) => d.choice === 'theirs')) {
      const confirmed = await askConfirm(`Discard your unshared edits to “${conflict.title}” on this computer? The team version will replace them.`, { ok: 'Discard my edits', danger: true });
      if (!confirmed) return;
    }
    setBusy(true);
    setError(undefined);
    try {
      await api.resolveSyncConflict({ id, revision, choices: decisions });
      await resolved();
    } catch (e) {
      if (e instanceof ApiError && [403, 404, 409].includes(e.status)) {
        save({ ...review, stale: true });
        void refresh();
      } else setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const reload = async () => {
    setBusy(true);
    setError(undefined);
    const updated = await refresh();
    const latest = updated?.find((c) => c.id === id);
    if (latest) save(start(latest));
    else if (!updated) setError('Couldn’t load the latest changes. Try again.');
    setBusy(false);
  };

  const leave = () => { if (!busy) close(); };
  return (
    <Modal title="Review sync conflicts" width={840} className="sync-review" onClose={leave}>
      {queue.length > 1 ? (
        <Field label="Conflict">
          <select value={id} onChange={(e) => select(e.target.value)} disabled={busy}>
            {queue.map((c, i) => <option key={c.id} value={c.id}>{i + 1} of {queue.length} · {nameOf(c)}</option>)}
          </select>
        </Field>
      ) : <h3>{nameOf(conflict)}</h3>}
      <p className="sync-review-intro">
        {overlap ? 'You and a teammate changed the same content. Choose what to keep for each change.'
          : reason === 'access' ? 'Your edit access changed while you were offline.'
          : reason === 'rejoin' ? 'You rejoined with unshared edits on this computer.' : 'Review your unshared changes together.'}
        {' '}{current.writable ? 'Further edits here stay local until you finish this review.'
          : 'You need edit access to share your changes. You can wait, copy your work or discard it and keep the team version.'}
      </p>
      <div className="sync-review-items">
        {items.map((item) => (
          <Comparison key={`${revision}:${item.id}`} item={item} overlap={overlap} writable={current.writable} disabled={busy || !!stale} selected={choices.get(item.id)}
            choose={(value) => save({ conflict, choices: new Map(choices).set(item.id, value) })} />
        ))}
      </div>
      {stale && (
        <div className="sync-review-warning" role="alert">
          <span>The versions or your access changed. Copy any draft you want to keep. Refreshing clears your choices.</span>
          <button className="btn" onClick={reload} disabled={busy}><RefreshCw size={14} />Refresh comparison</button>
        </div>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
      <footer className="modal-foot">
        <span className="foot-start muted" role="status">{decisions.length} of {items.length} chosen</span>
        <button className="btn" onClick={leave} disabled={busy} data-autofocus>Review later</button>
        <button className="btn primary" data-intent="complete" disabled={busy || !!stale || !ready} onClick={apply}>
          {busy ? <Loading label="Please wait…" /> : <><Check size={15} />Apply choices</>}
        </button>
      </footer>
    </Modal>
  );
}

interface ComparisonProps {
  item: ConflictItem;
  overlap: boolean;
  writable: boolean;
  disabled: boolean;
  selected?: ConflictChoice;
  choose(value: ConflictChoice): void;
}

function Comparison({ item, overlap, writable, disabled, selected, choose }: ComparisonProps) {
  const { id, label, field, base, mine, theirs, editable } = item;
  const [draft, setDraft] = useState(selected?.choice === 'manual' ? selected.text : mine ?? theirs ?? '');
  const manual = selected?.choice === 'manual';
  return (
    <section className="sync-comparison" aria-label={label}>
      <h4>{label}{field && field !== label && <span> · {field}</span>}</h4>
      {overlap && base !== null && <details><summary>Before going offline</summary><pre>{base || <em>Empty</em>}</pre></details>}
      <div className="sync-sides">
        {(['mine', 'theirs'] as const).map((side) => {
          const value = item[side];
          const title = side === 'mine' ? 'My edits' : 'Team version';
          const chosen = selected?.choice === side;
          return (
            <div className="sync-side" key={side} data-chosen={chosen}>
              <div><strong>{title}</strong>{value && <CopyButton text={value} name={`Copy ${title.toLowerCase()}`} />}</div>
              <Preview base={base} value={value} />
              <button className="btn small" aria-pressed={chosen} disabled={disabled || (side === 'mine' && !writable)} onClick={() => choose({ id, choice: side })}>
                {chosen && <Check size={14} />}{side === 'theirs' ? 'Keep team version' : overlap ? 'Keep mine' : 'Share my edits'}
              </button>
            </div>
          );
        })}
      </div>
      {editable && overlap && (
        <button className="btn small" aria-pressed={manual} disabled={disabled || !writable} onClick={() => choose({ id, choice: 'manual', text: draft })}>
          <Pencil size={13} />Merge manually
        </button>
      )}
      {manual && (
        <Field label="Merged text">
          <textarea rows={5} value={selected.text} readOnly={disabled || !writable} onChange={(e) => {
            setDraft(e.target.value);
            choose({ id, choice: 'manual', text: e.target.value });
          }} />
        </Field>
      )}
    </section>
  );
}

const Preview = memo(function Preview({ value, base }: { value: string | null; base: string | null }) {
  if (value === null || !value || !base) return <pre>{value || <em>{value === null ? (base === null ? 'Absent' : 'Deleted') : 'Empty'}</em>}</pre>;
  const lines = diffLines(base.split('\n'), value.split('\n')).filter((line) => line.op !== 'del');
  return <pre>{lines.map(({ op, text }, i) => <span key={i}>{i > 0 && '\n'}{op === 'add' ? <mark>{text}</mark> : text}</span>)}</pre>;
});
