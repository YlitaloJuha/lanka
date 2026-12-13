// The panel's Changes tab (the canvas, nothing selected): what changed on this canvas since you last looked (or today,
// 7 days, a day), with All, Flagged and Mine, "Highlight on canvas" (the overlay), Mark seen, Show diff and Restore; its ⋯
// menu opens Recently deleted (SidePanel.tsx) in its place.

import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { useReactFlow, useReactFlowStoreApi } from '@xyflow/react';
import { ArrowLeft, ChevronDown, Ellipsis, GitCompareArrows, RotateCcw, Trash2 } from 'lucide-react';
import type { HocuspocusProvider } from '@hocuspocus/provider';
import type * as Y from 'yjs';
import { todayIso, type CanvasChange } from '@lanka/core';
import { clearQueryParam, useQueryParam } from '../router.ts';
import { api } from '../api.ts';
import { InPanel, useShell } from '../shell/context.tsx';
import { announce } from '../ui/announce.ts';
import { formatDateTime } from '../ui/dates.ts';
import { motionMs, useArrivals } from '../motion.ts';
import { Tabs } from '../ui/Tabs.tsx';
import { usePopover } from '../ui/usePopover.ts';
import { FlagChip, KIND_LABELS, names, sinceLabel, summaryOf } from './changeLook.tsx';
import { AgentReview, useAgentReview } from './AgentReview.tsx';
import { ChangeStatus } from './ChangeStatus.tsx';
import { useCanvasPeople } from '../ui/people.ts';
import { ownerIdOf, useCanvasItems } from '../tasks/useFeatures.ts';
import { requestCompare, type ChangesApi, type SinceMode } from '../markdown/useChanges.ts';
import { markStep } from '../shell/onboarding.ts';
import { showTip } from '../onboarding/Tips.tsx';
import { markViewSeen, useUnseen } from '../notifications/badges.ts';
import { Loading } from '../ui/Throbber.tsx';
import { When } from '../ui/Detail.tsx';
import { DeletedTab } from './SidePanel.tsx';

type Show = 'all' | 'flagged' | 'mine';

interface Props {
  changes: ChangesApi;
  doc: Y.Doc;
  canvasId: string;
  provider?: HocuspocusProvider;
  me: { id: string };
  readOnly: boolean;
  openNode(id: string): void;
  openHistory(id: string): void;
  /** The panel's header while it shows the canvas; none while a note is selected (the tab isn't offered). */
  subject?: ReactNode;
  /** Back to the canvas as the panel's subject: nothing selected. */
  onCanvas(): void;
}

/** The tab and the page header's count. Rendered by the canvas. */
export function CanvasChanges({ changes, doc, canvasId, provider, me, readOnly, openNode, openHistory, subject, onCanvas }: Props) {
  const shell = useShell();
  const review = useAgentReview(canvasId, doc);
  const team = useQueryParam('changes');
  useEffect(() => {
    if (team !== 'team') return;
    clearQueryParam('changes');
    onCanvas();
    changes.setOverlay(true);
    changes.setSince('week');
    shell.openPanel('changes', true);
  }, [team, onCanvas, changes, shell]);
  const changesOpen = shell.showing('changes');
  const total = changes.data?.changes.length ?? 0;
  const someChanged = total > 0;
  const unseen = useUnseen(canvasId, 'changes', total);
  useEffect(() => {
    if (changesOpen) markStep('changes');
  }, [changesOpen]);
  useEffect(() => {
    if (changesOpen) markViewSeen(canvasId, 'changes', total);
  }, [changesOpen, canvasId, total]);
  useEffect(() => {
    if (someChanged) showTip('changes');
  }, [someChanged]);
  const rf = useReactFlow();
  const flow = useReactFlowStoreApi();
  const [show, setShow] = useState<Show>('all');
  const [bin, setBin] = useState(false);
  const { items, titles } = useCanvasItems(doc);
  const people = useCanvasPeople(canvasId, items.some((i) => i.owner));
  const list = changes.data?.changes ?? [];
  const owned = new Set(items.filter((i) => ownerIdOf(i.owner, people) === me.id).map((i) => `${i.nodeId}/${i.key}`));
  const isMine = (c: CanvasChange) => owned.has(`${c.nodeId}/${c.key}`) || owned.has(`${c.nodeId}/`);
  const counts = { all: list.length, flagged: list.filter((c) => c.flags.length).length, mine: list.filter(isMine).length };
  const shown = list.filter((c) => show === 'all' || (show === 'flagged' ? c.flags.length > 0 : isMine(c)));
  const listRef = useRef<HTMLUListElement>(null);

  const go = (c: CanvasChange) => {
    if (c.kind === 'deleted') {
      const p = c.place;
      if (p) void rf.setCenter(p.x + p.w / 2, p.y + p.h / 2, { zoom: rf.getZoom(), duration: flow.viewportStore.getState().width ? motionMs(400) : 0 });
      changes.setOverlay(true);
    } else openNode(c.nodeId);
  };
  const showDiff = (c: CanvasChange) => {
    if (changes.since) requestCompare(c.nodeId, changes.since);
    openNode(c.nodeId);
    openHistory(c.nodeId);
  };
  const restore = (c: CanvasChange) =>
    void api.restoreNote(canvasId, c.nodeId).then(
      () => {
        announce(`Restored “${c.label}”`);
        changes.reload();
      },
      (e: Error) => announce(e.message),
    );

  // ↑ ↓ move between rows; the list scrolls itself (never its ancestors)
  const onKey = (e: KeyboardEvent<HTMLUListElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const rows = [...(listRef.current?.querySelectorAll<HTMLButtonElement>('.ch-row') ?? [])];
    const at = rows.indexOf(document.activeElement as HTMLButtonElement);
    const next = rows[Math.max(0, Math.min(rows.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))];
    const box = listRef.current?.parentElement;
    if (!next || !box) return;
    e.preventDefault();
    next.focus({ preventScroll: true });
    const b = box.getBoundingClientRect();
    const r = next.getBoundingClientRect();
    if (r.bottom > b.bottom) box.scrollBy({ top: r.bottom - b.bottom + 8 });
    else if (r.top < b.top) box.scrollBy({ top: r.top - b.top - 8 });
  };

  const first = changes.data && !changes.data.since && changes.mode === 'seen';
  const arrivals = useArrivals<HTMLDivElement>(shown.map((c) => `${c.nodeId}/${c.key}/${c.kind}`));
  return (
    <>
      {subject && (
      <InPanel
        tab="changes"
        subject={subject}
        badge={total ? { count: total, unseen } : undefined}
        hint={`${total ? `${total} ${total === 1 ? 'change' : 'changes'}` : review.edits.length ? 'No other changes' : 'Nothing changed'} ${changes.mode === 'seen' || !changes.since ? 'since you looked' : `since ${sinceLabel(changes.since)}`}`}
        actions={
          <>
            {!bin && (
              <button className="btn small ghost" onClick={() => void changes.markSeen()} disabled={!list.length || changes.mode !== 'seen'} title="Count everything here as seen: the list and the canvas clear">
                Mark seen
              </button>
            )}
            <MoreMenu bin={bin} onBin={setBin} />
          </>
        }
      >
        {bin ? (
          <section className="ft ch" aria-label="Recently deleted">
            <div className="ft-head ch-bin-head">
              <button className="btn small ghost" onClick={() => setBin(false)} title="Back to what changed">
                <ArrowLeft size={13} aria-hidden /> Changes
              </button>
              <h3>Recently deleted</h3>
            </div>
            <div className="lk-panel lk-in-panel nowheel">
              <DeletedTab canvasId={canvasId} provider={provider} readOnly={readOnly} openNode={openNode} />
            </div>
          </section>
        ) : (
        <div className="ft ch" ref={arrivals}>
          <div className="ft-head">
            <SinceMenu changes={changes} />
            {!!review.edits.length && <button className="btn small" onClick={review.open}>Review agent changes</button>}
            <Tabs<Show>
              label="Show"
              value={show}
              onChange={setShow}
              items={[
                { id: 'all', label: 'All', count: counts.all },
                { id: 'flagged', label: 'Flagged', count: counts.flagged },
                { id: 'mine', label: 'Mine', count: counts.mine },
              ]}
            />
            <label className="ft-switch" title="Outline changed notes, tag them, and show deleted ones where they were">
              <input type="checkbox" className="switch" checked={changes.overlay} onChange={(e) => changes.setOverlay(e.target.checked)} />
              Highlight on canvas
            </label>
          </div>
          <div className="ft-list">
            {changes.error && (
              <p className="form-error small panel-pad" role="alert">
                {changes.error}
              </p>
            )}
            <ul className="ft-rows" ref={listRef} onKeyDown={onKey}>
              {shown.map((c) => (
                <li key={`${c.nodeId}/${c.key}/${c.kind}`} className="ft-item" data-arrive={`${c.nodeId}/${c.key}/${c.kind}`}>
                  <button className="ft-row ch-row" onClick={() => go(c)} title={`${c.label}: ${KIND_LABELS[c.kind]}${c.summary ? `, ${c.summary}` : ''} · ${formatDateTime(c.at)}`}>
                    <span className="ch-line">
                      <b>{c.label}</b>
                      <span className="ch-by">{names(c.by)}</span>
                    </span>
                    <span className="ch-line">
                      <span className="ch-what">
                        {c.flags.map((f) => (
                          <FlagChip key={f} flag={f} />
                        ))}
                        <span className="ch-kind">{KIND_LABELS[c.kind]}</span>
                        <small>{summaryOf(c) || (c.key ? `Shape in “${titles.get(c.nodeId) ?? 'a note'}”` : '')}</small>
                      </span>
                      <small className="ch-when">
                        <When at={c.at} what="Changed" tabbable={false} />
                      </small>
                    </span>
                  </button>
                  {c.kind === 'edited' && changes.since && (
                    <button className="icon" onClick={() => showDiff(c)} title="Show diff: compare with the version you last saw, in History" aria-label={`Show diff of “${c.label}”`}>
                      <GitCompareArrows size={14} />
                    </button>
                  )}
                  {c.kind === 'deleted' && !readOnly && (
                    <button className="icon" onClick={() => restore(c)} title={`Restore “${c.label}”`} aria-label={`Restore “${c.label}”`}>
                      <RotateCcw size={14} />
                    </button>
                  )}
                </li>
              ))}
            </ul>
            {!shown.length && (
              <p className="lk-panel-empty panel-pad">
                {!changes.data
                  ? <Loading />
                  : first
                    ? 'Your first visit: from now on, what others change here shows up in this list and on the canvas.'
                    : list.length
                      ? 'Nothing here.'
                      : `${review.edits.length ? 'No other changes' : 'Nothing changed'} since ${changes.since ? sinceLabel(changes.since) : 'then'}.`}
              </p>
            )}
            {changes.mode === 'seen' && list.length > 0 && <p className="ch-rule panel-pad">These stay until you leave after 10 seconds here, or press Mark seen.</p>}
            {!!changes.data?.comments && <p className="ch-rule panel-pad">{changes.data.comments} new comment{changes.data.comments === 1 ? '' : 's'}: see Comments.</p>}
          </div>
        </div>
        )}
      </InPanel>
      )}
      <AgentReview review={review} openNode={openNode} readOnly={readOnly} />
      <ChangeStatus changes={changes} onCanvas={onCanvas} />
    </>
  );
}

/** The Changes tab's ⋯: Recently deleted, the canvas's notes and files kept 30 days. */
function MoreMenu({ bin, onBin }: { bin: boolean; onBin(on: boolean): void }) {
  const [open, setOpen] = useState(false);
  const box = usePopover(open, setOpen);
  return (
    <div className="popover-wrap" ref={box}>
      <button className="icon" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="menu" aria-label="More" title="More">
        <Ellipsis size={15} />
      </button>
      {open && (
        <div className="popover ch-more-menu" role="menu">
          <button
            className="menu-item"
            role="menuitemcheckbox"
            aria-checked={bin}
            onClick={() => {
              onBin(!bin);
              setOpen(false);
            }}
          >
            <Trash2 size={14} aria-hidden /> Recently deleted
          </button>
        </div>
      )}
    </div>
  );
}

const MODES: { id: Exclude<SinceMode, 'date'>; label: string }[] = [
  { id: 'seen', label: 'Since I last looked' },
  { id: 'today', label: 'Today' },
  { id: 'week', label: 'Last 7 days' },
];

/** "Since 14 Oct, 14:05 ▾": since you last looked, today, 7 days, or a day you pick. */
function SinceMenu({ changes }: { changes: ChangesApi }) {
  const [open, setOpen] = useState(false);
  const box = usePopover(open, setOpen);
  const label = changes.mode === 'seen' ? 'Since you last looked' : changes.mode === 'today' ? 'Today' : changes.mode === 'week' ? 'Last 7 days' : 'Since';
  return (
    <div className="popover-wrap ch-since" ref={box}>
      <button className="btn small" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="menu">
        {label}
        {changes.since && changes.mode !== 'today' && changes.mode !== 'week' && <span className="muted"> · {sinceLabel(changes.since)}</span>}
        <ChevronDown size={12} aria-hidden />
      </button>
      {open && (
        <div className="popover ch-since-menu" role="menu">
          {MODES.map((m) => (
            <button
              key={m.id}
              className="menu-item"
              role="menuitemradio"
              aria-checked={changes.mode === m.id}
              onClick={() => {
                changes.setSince(m.id);
                setOpen(false);
              }}
            >
              {m.label}
            </button>
          ))}
          <label className="menu-item ch-since-day">
            Since a day
            <input
              type="date"
              value={changes.mode === 'date' ? (changes.day ?? '') : ''}
              max={todayIso()}
              onChange={(e) => {
                if (!e.target.value) return;
                changes.setSince('date', e.target.value);
                setOpen(false);
              }}
            />
          </label>
        </div>
      )}
    </div>
  );
}
