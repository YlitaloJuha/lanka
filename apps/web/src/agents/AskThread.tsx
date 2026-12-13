// The Agents panel, one ask as a conversation: my words on the right, the agent's (and anyone else's) on the left,
// the state at the end, a reply box along the bottom (a reply may mark its own focus). It is the same comment thread
// the canvas's Comments show.

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { BellRing, Bot, Check, Clock3, Hourglass, RotateCcw, ScanSearch } from 'lucide-react';
import type { AgentAttention, ApiToken, AppUser, CanvasArea, MyAsk } from '@lanka/core';
import { setResolved, writeComment } from '../data/project.ts';
import { PaneHead } from './PaneHead.tsx';
import { AgentText, CommentText } from '../markdown/CommentText.tsx';
import { formatClock, formatDateTime, formatTime, relativeTime } from '../ui/dates.ts';
import { firstLine } from './AskList.tsx';
import { askState } from './useAsks.ts';
import { useConnecting } from './connecting.ts';
import { asking, useAsking } from './asks.ts';
import { useKept } from '../ui/useKept.ts';
import { describe, FocusTools } from './AskComposer.tsx';
import { PictureButtons, PictureChips, usePictureDraft } from './PictureDraft.tsx';
import { PictureRow, threadPictures } from './Pictures.tsx';
import { LIMITS } from '@lanka/core';
import { Throbber } from '../ui/Throbber.tsx';

const covers = (t: MyAsk) => {
  if (!t.ask.area && !t.nodeId) return 'the whole canvas';
  const n = t.ask.area?.nodeIds.length ?? 1;
  return n ? `${n} ${n === 1 ? 'note' : 'notes'}` : 'an empty area';
};

/** The newest focus in the thread: a follow-up's own, else the ask's. */
const lastArea = (t: MyAsk): CanvasArea | undefined => t.comments.findLast((c) => c.area)?.area ?? t.ask.area;

const TROUBLE = {
  'no-monitor': { short: "Monitor didn't start", fix: "Claude Code didn't start Lanka's ring there: background (--bg) sessions and some company settings and providers don't run plugin monitors. Run /lanka:listen in a Claude Code window you keep open." },
  headless: { short: "Claude Code didn't answer", fix: 'Lanka ran Claude Code for you and it left your message untouched. Check it works in a terminal, or press Connect again in Connect Claude Code.' },
  'no-tools': { short: 'Not picking up asks', fix: "Claude Code hears the asks but doesn't fetch them; in that session, run /mcp reconnect all." },
} as const;

/** What an agent on its usage limit says about the message waiting for it. */
export const limitWords = (name: string, a: AgentAttention) => `${name} hit its usage limit${a.resetsAt ? `, until ${formatTime(a.resetsAt)}` : ''}. Your message stays here.`;

/** An agent's state in words, as `Listening` says it (for a tooltip and screen readers); `warn`: it needs a look. */
export function agentStateText(agent: ApiToken | undefined, connecting: boolean): { text: string; warn: boolean } {
  if (!agent) return { text: 'Not connected', warn: false };
  if (connecting) return { text: 'Connecting to Claude…', warn: false };
  if (agent.compacting) return { text: 'Compacting', warn: false };
  if (agent.attention) return { text: `${agent.attention.kind === 'usage_limit' ? 'Usage limit reached' : 'Needs you'}: ${agent.attention.message}`, warn: true };
  if (agent.trouble) return { text: `${TROUBLE[agent.trouble].short}: ${TROUBLE[agent.trouble].fix}`, warn: true };
  return { text: agent.listening ? (agent.via === 'claude-code' ? 'Listening in Claude Code' : 'Listening') : agent.ready ? 'Ready' : 'Not running', warn: false };
}

/** Whether an agent listens now, and where; a short warning when its Claude Code monitor needs a look, or Claude Code waits for you. */
export function Listening({ agent, short }: { agent?: ApiToken; short?: string }) {
  const connecting = useConnecting(agent);
  if (!agent) return null;
  if (connecting) {
    return (
      <span className="ask-listen is-connecting">
        <Throbber /> Connecting to Claude…
      </span>
    );
  }
  if (agent.compacting) {
    return (
      <span className="ask-listen is-on">
        <Throbber /> Compacting…
      </span>
    );
  }
  if (agent.attention) {
    return (
      <span className="ask-listen is-warn" title={agent.attention.message}>
        {agent.attention.kind === 'usage_limit' ? 'Usage limit reached' : 'Needs you in Claude Code'}
        <span className="sr-only">: {agent.attention.message}</span>
      </span>
    );
  }
  if (agent.trouble) {
    const t = TROUBLE[agent.trouble];
    return (
      <span className="ask-listen is-warn" title={t.fix}>
        {t.short}
        <span className="sr-only">: {t.fix}</span>
      </span>
    );
  }
  const state = agent.listening ? (agent.via === 'claude-code' ? 'Listening in Claude Code' : 'Listening') : agent.ready ? 'Ready' : 'Not running';
  const on = agent.listening || agent.ready;
  // `short`: the composer's dot and a word (the CLI's name), the whole state in its tooltip and for screen readers
  if (short)
    return (
      <span className={`ask-listen ${on ? 'is-on' : ''}`} title={`${short}: ${state}`}>
        {on ? short : 'Not running'}
        <span className="sr-only">: {state}</span>
      </span>
    );
  return <span className={`ask-listen ${on ? 'is-on' : ''}`}>{state}</span>;
}

interface Props {
  ask: MyAsk;
  me: AppUser;
  agent?: ApiToken;
  reload(): void;
  onBack(): void;
  onOpenCanvas(id: string): void;
  onShowArea(t: MyAsk, area: CanvasArea): void;
  /** The ask's canvas is open, so an area can be picked on it. */
  canvasOpen: boolean;
}

export function AskThread({ ask: t, me, agent, reload, onBack, onOpenCanvas, onShowArea, canvasOpen }: Props) {
  const [draft, setDraft] = useKept(`ask:${t.id}`, '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const scroller = useRef<HTMLDivElement>(null);
  const state = askState(t);
  const count = t.comments.length;
  const { draft: picked } = useAsking();
  const focus = picked?.canvasId === t.canvasId ? picked.area : undefined;
  const shown = lastArea(t);
  const pics = threadPictures(t.comments, t.comments[0]?.authorId);
  const pictures = usePictureDraft(t.canvasId, pics.length, `ask:${t.id}`);

  // A picked focus shows on the canvas while the thread is open
  useEffect(() => {
    asking.composing(true);
    return () => asking.composing(false);
  }, []);

  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [count, state]);

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(undefined);
    try {
      await fn();
      reload();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const send = async () => {
    const text = draft.trim();
    const files = pictures.docFiles;
    if ((!text && !files.length) || busy || pictures.uploading) return;
    if (await act(async () => writeComment(t.canvasId, { threadId: t.id, text, ...(files.length ? { files } : {}), ...(focus ? { area: focus } : {}) }))) {
      setDraft('');
      pictures.sent();
      asking.clear();
    }
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  };

  return (
    <section className="conv" aria-label={`Ask: ${firstLine(t)}`}>
      <PaneHead
        onBack={onBack}
        title={
          <>
            <span className="avatar ask-avatar" aria-hidden>
              <Bot size={14} />
            </span>
            <b className="conv-name">{t.ask.agentName}</b>
            <Listening agent={agent} />
            <span className="conv-meta ask-meta">
              on{' '}
              <button className="link" onClick={() => onOpenCanvas(t.canvasId)} title="Open the canvas">
                {t.canvasTitle}
              </button>{' '}
              · {covers(t)}
            </span>
          </>
        }
      >
        {shown && (
          <button className="btn small" onClick={() => onShowArea(t, shown)} title="Open the canvas and show the latest focus of this ask">
            <ScanSearch size={13} /> Show area
          </button>
        )}
        <button data-intent="complete" className="btn small" disabled={busy} onClick={() => void act(async () => setResolved(t.canvasId, t.id, !t.resolvedAt))}>
          {t.resolvedAt ? (
            <>
              <RotateCcw size={13} /> Reopen
            </>
          ) : (
            <>
              <Check size={13} /> Resolve
            </>
          )}
        </button>
      </PaneHead>
      <div className="chat-scroll" ref={scroller}>
        <div className="chat-column">
          {t.comments.map((c) => {
            const mine = !c.agent && c.authorId === me.id;
            return (
              <div key={c.id} className={`chat-group ${mine ? 'is-mine' : ''}`}>
                {!mine && <span className="chat-sender">{c.agent ? t.ask.agentName : c.authorName}</span>}
                <div className="chat-item">
                  {(c.deleted || c.text || !c.files?.length) && (
                    <div className="chat-line">
                      <div className={`chat-bubble ${c.agent ? 'is-agent' : ''} ${c.deleted || (!c.text && !c.files?.length) ? 'is-locked' : ''}`} title={formatDateTime(c.at)}>
                        {c.deleted ? 'Deleted' : c.text ? c.agent ? <AgentText text={c.text} /> : <CommentText text={c.text} /> : 'Picture removed'}
                      </div>
                    </div>
                  )}
                  <PictureRow canvasId={t.canvasId} all={pics} commentId={c.id} canRemove={() => true} onRemoved={reload} />
                </div>
                <span className="chat-time">
                  {formatClock(c.at)}
                  {c.editedAt && ' · edited'}
                  {c.area && ` · focus: ${describe(c.area).toLowerCase()}`}
                </span>
              </div>
            );
          })}
          <p className="chat-system ask-state" aria-live="polite">
            {state === 'waiting' && (
              <>
                <Clock3 size={13} /> Waiting for {t.ask.agentName} to pick it up
              </>
            )}
            {state === 'working' &&
              (agent?.attention?.kind === 'usage_limit' ? (
                <>
                  <Hourglass size={13} aria-hidden /> {limitWords(t.ask.agentName, agent.attention)}
                </>
              ) : agent?.attention ? (
                <>
                  <BellRing size={13} /> {t.ask.agentName} waits for you in Claude Code: {agent.attention.message}
                </>
              ) : agent?.compacting ? (
                <>
                  <Throbber /> {t.ask.agentName} is compacting its conversation
                </>
              ) : (
                <>
                  <Throbber /> {t.ask.agentName} is working on it
                </>
              ))}
            {state === 'resolved' && `Resolved by ${t.resolvedBy} · ${relativeTime(t.resolvedAt!)}`}
          </p>
        </div>
      </div>
      <div className={`conv-compose ${pictures.dragging ? 'is-dragging' : ''}`} {...pictures.drop}>
        {error && (
          <p className="form-error chat-error" role="alert">
            {error}
          </p>
        )}
        <div className="ask-tools">
          <FocusTools canvasId={t.canvasId} area={focus} canPick={canvasOpen} />
          <PictureButtons draft={pictures} canvasId={t.canvasId} focus={focus ?? shown} canDraw={canvasOpen} />
        </div>
        <PictureChips draft={pictures} />
        <div className="chat-compose">
          <textarea
            rows={2}
            placeholder={`Reply to ${t.ask.agentName}…`}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKey}
            onPaste={pictures.onPaste}
            maxLength={LIMITS.text}
            aria-label="Reply"
          />
          <button data-intent="send" className="btn primary" onClick={() => void send()} disabled={(!draft.trim() && !pictures.files.length) || busy || pictures.uploading}>
            {pictures.uploading ? 'Uploading…' : 'Send'}
          </button>
        </div>
      </div>
    </section>
  );
}
