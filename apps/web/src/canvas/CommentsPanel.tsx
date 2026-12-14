// Comments tab of the canvas panel: threads per note, replies, resolve, @mentions.

import { Activity, Fragment, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Bot, Check, Clock3, LocateFixed, Pencil, RotateCcw, ScanSearch, Trash2, X } from 'lucide-react';
import type * as Y from 'yjs';
import { capQuote, locateQuote, mentionedIds, nodeDisplayTitle, nodePages, nodesMap, type AppUser, type CanvasArea, type Comment, type CommentThread, type DocFile, type NoteQuote, type Person } from '@lanka/core';
import { scrollBehavior } from '../motion.ts';
import { api } from '../api.ts';
import { editCommentText, removeComment, setResolved, writeComment } from '../data/project.ts';
import { setSpotlight } from './spotlight.tsx';
import { useY } from '../collab.ts';
import { colorFor, initials } from '../presence.ts';
import { relativeTime } from '../ui/dates.ts';
import { askConfirm } from '../ui/confirm.tsx';
import { Throbber } from '../ui/Throbber.tsx';
import { FollowButton } from '../notifications/FollowButton.tsx';
import { PictureRow, threadPictures } from '../agents/Pictures.tsx';
import { AttachButton, PictureChips, usePictureDraft } from '../agents/PictureDraft.tsx';
import { notesOf } from './useComments.ts';
import { CanvasContext } from '../editor/canvas-context.ts';
import { quoteDraft, showQuote, useQuoteDraft } from '../editor/quotes.ts';
import { markStep } from '../shell/onboarding.ts';
import { AgentText, CommentText } from '../markdown/CommentText.tsx';
import { MentionInput } from './MentionInput.tsx';
import { showTip } from '../onboarding/Tips.tsx';
import { Detail, When, WhenCard } from '../ui/Detail.tsx';

interface Props {
  canvasId: string;
  doc: Y.Doc;
  threads: CommentThread[];
  focusNode?: string;
  /** A thread to bring into view with its reply box open (a mention or reply notice). */
  thread?: string;
  /** The one selected note: offered for a new comment when no note is picked. */
  selected?: string;
  /** From `askCommentFocus`: a note's Comment button asked for the comment box. */
  focusKey?: number;
  me: AppUser;
  readOnly?: boolean;
  /** You may write here: may remove anyone's pictures. */
  canManage?: boolean;
  reload(): void | Promise<unknown>;
  openNode(id: string, opts?: { fit?: boolean }): void;
  onShowArea(area: CanvasArea): void;
}

let focusAsks = 0;
/** A key for `focusKey`: the comment box takes focus once per ask. */
export const askCommentFocus = () => ++focusAsks;

export function CommentsPanel({ canvasId, doc, threads, focusNode, thread, selected, focusKey, me, readOnly, canManage, reload, openNode, onShowArea }: Props) {
  useEffect(() => {
    showTip('comments');
  }, []);
  const nodes = nodesMap(doc);
  const tick = useY(nodes);
  const [people, setPeople] = useState<Person[]>([]);
  const [show, setShow] = useState<'open' | 'resolved'>(() => (threads.find((t) => t.id === thread)?.resolvedAt ? 'resolved' : 'open'));
  useEffect(() => {
    const t = threads.find((x) => x.id === thread);
    if (t) setShow(t.resolvedAt ? 'resolved' : 'open');
  }, [thread, focusKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const [only, setOnly] = useState(focusNode);
  // The last note selected, so a box being written in stays when the selection clears
  const [picked, setPicked] = useState(selected);
  useEffect(() => {
    if (selected) setPicked(selected);
  }, [selected]);
  const [error, setError] = useState<string>();
  useEffect(() => void api.canvasPeople(canvasId).then((r) => setPeople(r.people), () => {}), [canvasId]);

  const title = useMemo(() => {
    void tick;
    return (id: string) => {
      const n = nodes.get(id);
      return n ? nodeDisplayTitle(n) || 'Untitled' : 'Deleted note';
    };
  }, [nodes, tick]);
  /** A note's pages as they are now; none when it is gone. */
  const pagesOf = (id: string) => {
    const n = nodes.get(id);
    return n ? (nodePages(n)?.toArray().map((p) => p.toString()) ?? ['']) : undefined;
  };
  const draft = useQuoteDraft();

  /** To the note, with the rest of the canvas faded. */
  const goTo = (id: string) => {
    openNode(id, { fit: true });
    setSpotlight({ nodeId: id, label: title(id) });
  };

  const run = async (fn: () => Promise<unknown>) => {
    setError(undefined);
    try {
      await fn();
      reload();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const target = [only, picked].find((id) => id && nodes.has(id));
  const quoted = draft?.canvasId === canvasId && draft.nodeId === target ? draft.quote : undefined;
  const mine = threads.filter((t) => !only || notesOf(t).includes(only));
  const counted = { open: mine.filter((t) => !t.resolvedAt).length, resolved: mine.filter((t) => !!t.resolvedAt).length };
  const shown = mine.filter((t) => (show === 'open' ? !t.resolvedAt : !!t.resolvedAt));
  const byNote = new Map<string, CommentThread[]>();
  for (const t of shown) byNote.set(t.nodeId, [...(byNote.get(t.nodeId) ?? []), t]);

  return (
    <section className="cm-panel">
      <div className="cm-tools">
        <div className="segmented">
          <button className={show === 'open' ? 'is-on' : ''} onClick={() => setShow('open')}>
            Open <span className="cm-count">{counted.open}</span>
          </button>
          <button className={show === 'resolved' ? 'is-on' : ''} onClick={() => setShow('resolved')}>
            Resolved <span className="cm-count">{counted.resolved}</span>
          </button>
        </div>
        {only && (
          <button className="link" onClick={() => setOnly(undefined)}>
            All notes
          </button>
        )}
      </div>
      {target && (
        <Activity mode={readOnly ? 'hidden' : 'visible'}>
          <div className="cm-new">
            <span className="cm-new-label">Comment on “{title(target)}”</span>
            {quoted && <ThreadQuote quote={quoted} pages={pagesOf(target)} draft onRemove={() => quoteDraft.clear(canvasId)} />}
            <Composer
              key={target}
              canvasId={canvasId}
              keep={`comment:${canvasId}:${target}`}
              inThread={0}
              people={people}
              placeholder={quoted ? 'Comment on these words… @ to mention' : 'Write a comment… @ to mention'}
              submitLabel="Comment"
              focusKey={thread ? undefined : focusKey}
              send={async (text, files) => {
                writeComment(canvasId, { nodeId: target, text, ...(files.length ? { files } : {}), ...(quoted ? { quote: quoted } : {}) });
                markStep('comment');
                if (quoted) quoteDraft.clear(canvasId);
              }}
            />
          </div>
        </Activity>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
      {byNote.size === 0 && (
        <p className="lk-panel-empty">
          {show === 'resolved' ? 'Nothing resolved yet.' : only ? 'No open comments on this note.' : readOnly ? 'No open comments.' : 'No open comments. Select a note to comment on it.'}
        </p>
      )}
      {[...byNote].map(([nodeId, list]) => (
        <Fragment key={nodeId}>
          {!only &&
            (nodeId ? (
              <button className="cm-note-title" onClick={() => goTo(nodeId)} disabled={!nodes.has(nodeId)}>
                {title(nodeId)}
              </button>
            ) : (
              <span className="cm-note-title">On the canvas</span>
            ))}
          {list.map((t) => (
            <Thread
              key={t.id}
              canvasId={canvasId}
              thread={t}
              me={me}
              readOnly={readOnly}
              canManage={canManage}
              people={people}
              run={run}
              reload={reload}
              onShowArea={onShowArea}
              {...(t.id === thread && focusKey ? { target: focusKey } : {})}
              {...(nodeId && nodes.has(nodeId) ? { onShow: () => goTo(nodeId) } : {})}
              {...(t.quote ? { pages: pagesOf(nodeId) } : {})}
            />
          ))}
        </Fragment>
      ))}
    </section>
  );
}

/** Queued until an agent fetches the ask, then the bubbling dots until it answers. */
function AskStatus({ ask }: { ask: NonNullable<CommentThread['ask']> }) {
  if (ask.state === 'answered') {
    return (
      <span className="cm-ask-status is-done" title="Answered">
        <Check size={12} />
      </span>
    );
  }
  if (ask.pickedUp) {
    return (
      <span className="cm-ask-status is-working" title={`${ask.agentName} has it and is working on it`}>
        <Throbber /> working
      </span>
    );
  }
  return (
    <span className="cm-ask-status" title={`No agent has fetched this yet. ${ask.agentName} picks it up with /lanka:listen in Claude Code, or wait_for_requests or list_requests.`}>
      <Clock3 size={12} /> queued
    </span>
  );
}

function Thread({
  canvasId,
  thread,
  me,
  readOnly,
  canManage,
  people,
  run,
  reload,
  onShowArea,
  onShow,
  target,
  pages,
}: {
  canvasId: string;
  thread: CommentThread;
  me: AppUser;
  readOnly?: boolean;
  canManage?: boolean;
  people: Person[];
  run(fn: () => Promise<unknown>): Promise<void>;
  reload(): void;
  onShowArea(area: CanvasArea): void;
  /** Goes to the comment's note and spotlights it. */
  onShow?(): void;
  /** A notice led here (a focus key): in view, outlined, the reply box open. */
  target?: number;
  /** The note's pages now, for the thread's quote (none: the note is gone). */
  pages?: string[];
}) {
  const [replying, setReplying] = useState(false);
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!target) return;
    setReplying(true);
    if (thread.quote) showQuote(thread.id);
    const timer = setTimeout(() => {
      const el = box.current;
      let pane = el?.parentElement;
      while (pane && !(pane.scrollHeight > pane.clientHeight && /auto|scroll/.test(getComputedStyle(pane).overflowY))) pane = pane.parentElement;
      if (el && pane) pane.scrollBy({ top: el.getBoundingClientRect().top - pane.getBoundingClientRect().top - 8, behavior: scrollBehavior() });
    }, 60);
    return () => clearTimeout(timer);
  }, [target]); // eslint-disable-line react-hooks/exhaustive-deps
  const [editing, setEditing] = useState<string>();
  const root = thread.comments[0]!;
  const pictures = threadPictures(thread.comments, thread.ask ? root.authorId : undefined);

  const remove = (c: Comment) => {
    void askConfirm('Delete this comment?', { ok: 'Delete', danger: true }).then((yes) => void (yes && run(async () => removeComment(canvasId, thread.id, c.id))));
  };

  return (
    <article ref={box} className={`cm-thread ${thread.resolvedAt ? 'is-resolved' : ''} ${thread.ask ? 'is-ask' : ''} ${target ? 'is-target' : ''}`}>
      {thread.ask && (
        <div className="cm-ask">
          <Bot size={13} />
          <span className="cm-ask-to" title={thread.ask.agentName}>
            To <b>{thread.ask.agentName}</b>
          </span>
          {!thread.resolvedAt && <AskStatus ask={thread.ask} />}
          {thread.ask.area && (
            <button className="icon" title="Show the area on the canvas" onClick={() => onShowArea(thread.ask!.area!)}>
              <ScanSearch size={13} />
            </button>
          )}
        </div>
      )}
      {thread.quote && (
        <ThreadQuote
          quote={thread.quote}
          pages={pages}
          resolved={!!thread.resolvedAt}
          onHover={(on) => showQuote(on ? thread.id : undefined, 0)}
          {...(onShow
            ? {
                onShow: () => {
                  onShow();
                  showQuote(thread.id);
                },
              }
            : {})}
          nodeId={thread.nodeId}
        />
      )}
      {thread.comments.map((c) => (
        <div key={c.id} className="cm-comment">
          <header>
            {c.agent ? (
              <span className="avatar is-agent" title="An agent" style={{ width: 20, height: 20 }}>
                <Bot size={12} />
              </span>
            ) : (
              <span className="avatar" style={{ background: colorFor(c.authorId), width: 20, height: 20, fontSize: 8 }}>
                {initials(c.authorName)}
              </span>
            )}
            <b>{c.authorName}</b>
            <span className="cm-when">
              <When at={c.at} what="Written" />
              {c.editedAt && (
                <>
                  {' · '}
                  <Detail tip={<WhenCard at={c.editedAt} what="Edited" />} tabbable>
                    edited
                  </Detail>
                </>
              )}
            </span>
            {!readOnly && !c.deleted && (c.authorId === me.id || canManage) && (
              <span className="cm-actions">
                {c.authorId === me.id && (
                  <button className="icon" title="Edit" onClick={() => setEditing(c.id)}>
                    <Pencil size={12} />
                  </button>
                )}
                <button data-intent="delete" className="icon danger" title="Delete" onClick={() => remove(c)}>
                  <Trash2 size={12} />
                </button>
              </span>
            )}
          </header>
          {!c.deleted && editing === c.id && (
            <Activity mode={readOnly ? 'hidden' : 'visible'}>
              <MentionInput
                people={people}
                placeholder="Edit comment"
                initial={c.text}
                submitLabel="Save"
                onCancel={() => setEditing(undefined)}
                onSubmit={async (text) => {
                  await run(async () => editCommentText(canvasId, thread.id, c.id, text));
                  setEditing(undefined);
                }}
              />
            </Activity>
          )}
          {c.deleted ? (
            <div className="cm-text is-deleted">Deleted</div>
          ) : editing === c.id && !readOnly ? null : c.text ? (
            c.agent ? <AgentText text={c.text} /> : <CommentText text={c.text} />
          ) : !c.files?.length ? (
            <div className="cm-text is-deleted">Attachment removed</div>
          ) : null}
          <PictureRow
            canvasId={canvasId}
            all={pictures}
            commentId={c.id}
            canRemove={(p) => !readOnly && (p.authorId === me.id || !!canManage)}
            onRemoved={reload}
            {...(!c.deleted ? { files: c.files } : {})}
          />
        </div>
      ))}
      {thread.resolvedAt && <p className="cm-resolved">Resolved by {thread.resolvedBy} · {relativeTime(thread.resolvedAt)}</p>}
      {replying && (
        <Activity mode={readOnly ? 'hidden' : 'visible'}>
          <Composer
            canvasId={canvasId}
            keep={`reply:${thread.id}`}
            inThread={thread.comments.reduce((n, c) => n + (c.deleted ? 0 : (c.files?.length ?? 0)), 0)}
            people={people}
            placeholder="Reply… @ to mention"
            submitLabel="Reply"
            focusKey={target}
            onCancel={() => setReplying(false)}
            send={async (text, files) => {
              writeComment(canvasId, { threadId: thread.id, text, ...(files.length ? { files } : {}) });
              markStep('comment');
              setReplying(false);
            }}
          />
        </Activity>
      )}
      {(!replying || readOnly) && (
        <footer>
          {!readOnly && <button className="btn small" onClick={() => setReplying(true)}>Reply</button>}
          {thread.comments.some((c) => c.authorId === me.id || (!c.deleted && mentionedIds(c.text).includes(me.id))) && <FollowButton threadId={thread.id} />}
          {!readOnly && (
            <button data-intent="complete" className="btn small" onClick={() => void run(async () => setResolved(canvasId, thread.id, !thread.resolvedAt))}>
              {thread.resolvedAt ? (
                <>
                  <RotateCcw size={12} /> Reopen
                </>
              ) : (
                <>
                  <Check size={12} /> Resolve
                </>
              )}
            </button>
          )}
          {onShow && (
            <button className="btn small" title="Go to the note and fade the rest of the canvas" onClick={onShow}>
              <LocateFixed size={12} /> Show
            </button>
          )}
        </footer>
      )}
    </article>
  );
}

/** A comment box with attachments: Attach, paste or drop pictures and PDFs; they upload at once and go with the text. */
function Composer({
  canvasId,
  keep,
  inThread,
  send,
  ...input
}: {
  canvasId: string;
  /** Keeps the waiting files while the window is away. */
  keep: string;
  /** Files the thread has already. */
  inThread: number;
  people: Person[];
  placeholder: string;
  submitLabel: string;
  focusKey?: number;
  onCancel?(): void;
  send(text: string, files: DocFile[]): Promise<void>;
}) {
  const draft = usePictureDraft(canvasId, inThread, keep, true);
  const [error, setError] = useState<string>();
  return (
    <div className={`cm-compose ${draft.dragging ? 'is-dragging' : ''}`} {...draft.drop}>
      <PictureChips draft={draft} note="Everyone who can open the canvas sees them" />
      <MentionInput
        {...input}
        actions={<AttachButton draft={draft} />}
        allowEmpty={draft.files.length > 0}
        {...(draft.uploading ? { blocked: 'Uploading…' } : {})}
        onFiles={(files) => draft.add(files.map((f) => ({ blob: f, name: f.name || 'pasted.png' })))}
        onSubmit={async (text) => {
          setError(undefined);
          try {
            await send(text, draft.docFiles);
          } catch (e) {
            setError((e as Error).message);
            throw e;
          }
          draft.sent();
        }}
      />
      {error && (
        <p className="form-error small" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * The words a thread is about, shortened to their first and last words (Show all): as they are in the note now, marked
 * Changed (with the words as quoted) or Removed. Pointing at it lights its words on the canvas; a click goes there.
 */
function ThreadQuote({
  quote,
  pages,
  draft,
  resolved,
  nodeId,
  onShow,
  onHover,
  onRemove,
}: {
  quote: NoteQuote;
  pages?: string[];
  /** In the new-comment box, before it is sent. */
  draft?: boolean;
  resolved?: boolean;
  nodeId?: string;
  onShow?(): void;
  onHover?(on: boolean): void;
  onRemove?(): void;
}) {
  const canvas = useContext(CanvasContext);
  const key = pages?.join('\u0000');
  const spot = useMemo(() => (pages ? locateQuote(pages, quote) : undefined), [key, quote]); // eslint-disable-line react-hooks/exhaustive-deps
  const [all, setAll] = useState(false);
  const state = !pages ? 'gone' : !spot ? 'removed' : spot.state;
  const words = spot?.text ?? quote.text;
  const short = capQuote(words);
  const more = short.capped || state === 'changed';
  const shown = all ? words : short.text;
  const show =
    onShow && spot
      ? () => {
          if (nodeId && canvas && canvas.pageOf(nodeId) !== spot.page) canvas.setPage(nodeId, spot.page);
          onShow();
        }
      : undefined;
  const label = state === 'changed' ? 'Changed' : state === 'removed' ? 'Removed from the note' : state === 'gone' ? 'The note was deleted' : undefined;
  return (
    <figure className={`cm-quote is-${state} ${draft ? 'is-draft' : ''} ${resolved ? 'is-resolved' : ''}`} onMouseEnter={() => onHover?.(true)} onMouseLeave={() => onHover?.(false)}>
      <blockquote title={short.capped && !all ? words.slice(0, 1000) : undefined}>
        {show ? (
          <button type="button" className="cm-quote-text" aria-label={`Show the quoted words in the note: ${short.text}`} onClick={show}>
            {shown}
          </button>
        ) : (
          <span className="cm-quote-text">{shown}</span>
        )}
      </blockquote>
      {onRemove && (
        <button type="button" className="icon cm-quote-remove" title="Remove the quote" aria-label="Remove the quote" onClick={onRemove}>
          <X size={12} />
        </button>
      )}
      {(label || more) && (
        <figcaption>
          {label && <span className="cm-quote-flag">{label}</span>}
          {more && (
            <button type="button" className="link" aria-expanded={all} onClick={() => setAll(!all)}>
              {all ? 'Show less' : state === 'changed' ? 'Show all and as quoted' : 'Show all'}
            </button>
          )}
        </figcaption>
      )}
      {all && state === 'changed' && (
        <p className="cm-quote-was">
          Quoted as: <q>{quote.text}</q>
        </p>
      )}
    </figure>
  );
}
