// The Overview page's item panel: one task in a large dialog over the page (a click on a row, card or timeline bar),
// instead of jumping to the canvas. The note itself (every page) and its comments; beside them its state to change and
// its facts; the canvas is a button away.

import { useEffect, useMemo, useState } from 'react';
import { Copy, ExternalLink, GitPullRequest, MessageSquare, Waypoints, X } from 'lucide-react';
import { PRIORITY_LABELS, TRACK_STATES, prepareBody, canvasThreads, splitPages, stateLabel, type TrackState, type TrackedItem } from '@lanka/core';
import { api } from '../api.ts';
import { useCanvasProjectDoc, useStable } from '../data/project.ts';
import { CommentText } from '../markdown/CommentText.tsx';
import { Markdown } from '../markdown/Markdown.tsx';
import { copyText } from '../ui/CopyButton.tsx';
import { formatDue } from '../ui/dates.ts';
import { PersonAvatar } from '../ui/PersonAvatar.tsx';
import { BlockedChip, EstimateChip, LabelChips, MilestoneChips, PriorityIcon, ProgressChip, StateIcon, lookLabel, stateLook } from '../ui/StateBadge.tsx';
import { announce } from '../ui/announce.ts';
import { Loading } from '../ui/Throbber.tsx';
import { Modal } from '../ui/Modal.tsx';
import './item-panel.css';
import { When } from '../ui/Detail.tsx';

interface Props {
  item: TrackedItem;
  shared: boolean;
  onClose(): void;
  onOpenCanvas(): void;
  onTrace?: () => void;
  onMove(item: TrackedItem, state: TrackState | null): Promise<void>;
}

export function ItemPanel({ shared, item, onClose, onOpenCanvas, onTrace, onMove }: Props) {
  const [note, setNote] = useState<{ title: string; text: string } | null>();
  const doc = useCanvasProjectDoc(item.canvasId);
  const threads = useStable(doc ? canvasThreads(doc, item.canvasId).filter((t) => t.nodeId === item.nodeId && !t.resolvedAt) : undefined);
  const look = stateLook(item);
  const where = item.kind === 'shape' ? `Shape in a note on ${item.canvasTitle}` : `Note on ${item.canvasTitle}`;

  // Its note and its comments, fresh for each item
  useEffect(() => {
    let live = true;
    setNote(undefined);
    void api.noteText(item.canvasId, item.nodeId).then((n) => live && setNote(n), () => live && setNote(null));
    return () => {
      live = false;
    };
  }, [item.canvasId, item.nodeId]);

  const pages = useMemo(() => (note?.text ? prepareBody(splitPages(note.text)).pages : []), [note?.text]);

  const fact = (label: string, value: React.ReactNode) => (
    <>
      <dt>{label}</dt>
      <dd>{value ?? <span className="muted">–</span>}</dd>
    </>
  );

  return (
    <Modal title={`Task: ${item.label}`} onClose={onClose} head={false} className="ip-dialog">
      <div className="ip">
        <header className="ip-head">
          <div className="ip-title">
            {look ? <StateIcon look={look} size={16} /> : null}
            <h2 tabIndex={-1} data-autofocus>
              {item.label}
            </h2>
          </div>
          <button type="button" className="icon" title="Close (Esc)" aria-label="Close the task" onClick={onClose}>
            <X size={16} />
          </button>
        </header>
        <p className="ip-where muted small">{where}</p>
        <div className="ip-cols">
          <div className="ip-main">
          <section className="ip-section" aria-label="The note">
            <h3>{item.kind === 'shape' ? `The note it’s in${note?.title ? `: ${note.title}` : ''}` : 'The note'}</h3>
            {note === undefined ? (
              <Loading />
            ) : note === null ? (
              <p className="muted small">This note couldn't be read. Open it on the canvas.</p>
            ) : !note.text.trim() ? (
              <p className="muted small">Empty.</p>
            ) : (
              <div className="ip-note">
                {pages.map((p, i) => (
                  <div key={i} className="ip-page">
                    {i > 0 && (
                      <div className="ip-page-break" aria-hidden="true">
                        Page {i + 1}
                      </div>
                    )}
                    <Markdown source={p.markdown} />
                  </div>
                ))}
              </div>
            )}
          </section>
          <section className="ip-section" aria-label="Comments">
            <h3>
              <MessageSquare size={13} aria-hidden /> Comments{threads?.length ? ` · ${threads.length}` : ''}
            </h3>
            {threads === undefined ? (
              <Loading />
            ) : !threads.length ? (
              <p className="muted small">No open threads on this note.</p>
            ) : (
              threads.map((t) => (
                <div key={t.id} className="ip-thread">
                  {t.comments
                    .filter((c) => !c.deleted)
                    .map((c) => (
                      <div key={c.id} className="ip-comment">
                        <span className="ip-comment-by">
                          <PersonAvatar id={c.authorId} name={c.authorName} size={18} /> <b>{c.authorName}</b> <span className="muted small"><When at={c.at} what="Written" /></span>
                        </span>
                        <CommentText text={c.text} />
                      </div>
                    ))}
                </div>
              ))
            )}
            <p className="muted small">Reply on the canvas, where the thread sits by its note.</p>
          </section>
          </div>
          <div className="ip-side">
          <div className="ip-actions">
            <button type="button" className="btn small primary" onClick={onOpenCanvas}>
              <ExternalLink size={13} /> Open on the canvas
            </button>
            {onTrace && <button type="button" className="btn small" onClick={onTrace}>
              <Waypoints size={13} aria-hidden /> Trace task
            </button>}
            <button
              type="button"
              className="btn small ghost"
              onClick={() => void copyText(item.url).then((ok) => announce(ok ? 'Link copied' : "Couldn't copy the link"))}
            >
              <Copy size={13} /> Copy link
            </button>
          </div>
          {/* The state, changed here as on the board */}
          <div className="ip-states" role="radiogroup" aria-label="State">
            {TRACK_STATES.map((s) => (
              <button
                key={s}
                type="button"
                role="radio"
                aria-checked={item.state === s}
                className={`ip-state ${item.state === s ? 'is-on' : ''}`}
                disabled={item.readOnly}
                onClick={() => void onMove(item, item.state === s ? null : s)}
              >
                <StateIcon look={s} size={13} /> {stateLabel(s)}
              </button>
            ))}
          </div>
          {look === 'late' && <p className="ip-late small">Late: the due date has passed.</p>}

          <dl className="ip-facts">
            {shared && fact(
              'Assignee',
              item.owner ? (
                <span className="ip-owner">
                  <PersonAvatar id={item.owner.id ?? item.owner.name} name={item.owner.name} size={18} /> {item.owner.name}
                </span>
              ) : undefined,
            )}
            {fact('Start', item.start ? formatDue(item.start) : undefined)}
            {fact('Due', item.due ? <span className={look === 'late' ? 'is-late' : ''}>{formatDue(item.due)}</span> : undefined)}
            {shared && fact(
              'Priority',
              item.priority ? (
                <span className="ip-inline">
                  <PriorityIcon priority={item.priority} size={13} title={false} /> {PRIORITY_LABELS[item.priority]}
                </span>
              ) : undefined,
            )}
            {item.estimate !== undefined && fact('Estimate', <EstimateChip estimate={item.estimate} unit={item.estimateUnit} />)}
            {!!item.labels?.length && fact('Labels', <LabelChips labels={item.labels} />)}
            {!!item.milestones?.length && fact('Milestones', <MilestoneChips milestones={item.milestones} />)}
            {item.parent && fact('Part of', item.parent.label ?? item.parent.ref)}
            {!!item.blockedBy?.length &&
              fact(
                'Blocked by',
                <span className="ip-inline">
                  {item.blocked && <BlockedChip by={item.blockedBy.flatMap((b) => (b.state !== 'done' && b.label ? [b.label] : []))} />}
                  {item.blockedBy.map((b) => `${b.label ?? b.ref}${b.state ? ` (${lookLabel(b.state)})` : ''}`).join(', ')}
                </span>,
              )}
            {item.children && fact('Its items', <ProgressChip {...item.children} />)}
            {!!item.files?.length && fact('Repo files', <code className="ip-files">{item.files.join(', ')}</code>)}
            {item.votes !== undefined && (item.state === 'not-planned' || item.votes > 0) && fact('Votes', String(item.votes))}
            {!!item.code?.pulls.length &&
              fact(
                'Pull requests',
                <ul className="ip-pulls">
                  {item.code.pulls.map((p) => (
                    <li key={p.number}>
                      <a href={p.url} target="_blank" rel="noopener noreferrer">
                        <GitPullRequest size={12} aria-hidden /> #{p.number} {p.title}
                      </a>{' '}
                      <span className="muted small">{p.state}</span>
                    </li>
                  ))}
                </ul>,
              )}
            {fact('Changed', <When at={item.changedAt} what="Changed" />)}
          </dl>
          </div>
        </div>
      </div>
    </Modal>
  );
}
