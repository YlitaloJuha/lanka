// The Assistant, a chat with one agent: my words on the right, its turns on the left as initd shows
// them (ChatTurn.tsx: the steps folded into a line, answered permission prompts, the answer, a footer, what it changed), a quiet
// line where I moved to another canvas, the state at the end, and a composer that sends from the canvas I have open (its focus
// and pictures), with the connection state, model, effort and edit mode under it, and the provider's logo by the connection state.
// Private to me; the agent follows the canvas.

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ArchiveRestore, ArrowUp, BellRing, CircleDashed, Hourglass, Paperclip, RotateCcw, ShieldQuestion, Square } from 'lucide-react';
import { LIMITS, LISTEN_WORDS, type AgentApproval, type AgentChatMessage, type ApiToken, type AppUser } from '@lanka/core';
import { api } from '../api.ts';
import { PaneHead } from './PaneHead.tsx';
import { AgentText, CommentText } from '../markdown/CommentText.tsx';
import { markStep } from '../shell/onboarding.ts';
import { announce } from '../ui/announce.ts';
import { CopyButton } from '../ui/CopyButton.tsx';
import { EASE_OUT, MOTION, reducedMotion } from '../motion.ts';
import { setChatInView } from '../notifications/chat-in-view.ts';
import { Pill } from '../ui/Pill.tsx';
import { describe, FocusTools } from './AskComposer.tsx';
import { agentStateText, limitWords } from './AskThread.tsx';
import { SuggestionReview } from './SuggestionReview.tsx';
import { ApprovalCard } from './ApprovalCard.tsx';
import { ChatChapters } from './ChatChapters.tsx';
import { ReplyProgress } from './ReplyProgress.tsx';
import { TROUBLE, useConnecting, useNobodyCame } from './connecting.ts';
import { StartSession } from './StartSession.tsx';
import { ApprovalRow, ChangesCard, StepsLine, TurnFooter } from './ChatTurn.tsx';
import { elevated, permissionName, ProviderPermissions } from './ProviderPermissions.tsx';
import { cliOf, EditMode, WebSearch, type CanvasAccess } from './RunPickers.tsx';
import { asking, useAsking } from './asks.ts';
import { useKept } from '../ui/useKept.ts';
import { PictureButtons, PictureChips, usePictureDraft } from './PictureDraft.tsx';
import { PictureRow, ReplyImage, type ThreadPicture } from './Pictures.tsx';
import { markSeen, useAgentChat } from './useAgentChats.ts';
import { scrollFade } from './scroll-fade.ts';
import { Loading, Throbber } from '../ui/Throbber.tsx';
import { useMood, type Mood } from './mood.ts';
import { ProviderLogo } from './ProviderLogo.tsx';
import { agentCli, CLI_NAMES, ProviderPicker } from './ProviderPicker.tsx';

interface Props {
  chatId: string;
  visible: boolean;
  me: AppUser;
  agent?: ApiToken;
  /** The canvas open now: messages go from it. */
  canvas?: { id: string; title: string };
  workspace?: string;
  onBack(): void;
  /** An ended chat: open the agent's current one. */
  onCurrent(): void;
  onOpenCanvas(id: string): void;
  /** Connect AI…, offered when a message waits and nobody came for it. */
  onConnect(): void;
  /** Every agent: the provider selector's menu. */
  agents?: ApiToken[];
  /** Chat with another agent: a new chat (this one is closed when it is still empty). */
  onPickAgent(tokenId: string, hasDraft: boolean): Promise<void>;
}


/** The send button floats up to where the message lands, and pops into it; a fade under reduced motion. */
function bubbleUp(bubble: HTMLElement, from: DOMRect) {
  if (reducedMotion()) {
    bubble.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOTION.slow });
    return;
  }
  const to = bubble.getBoundingClientRect();
  const float = document.createElement('div');
  float.className = 'chat-float';
  float.setAttribute('aria-hidden', 'true');
  float.style.cssText = `left:${from.left}px;top:${from.top}px;width:${from.width}px;height:${from.height}px`;
  document.body.append(float);
  bubble.style.visibility = 'hidden';
  const dx = to.left + to.width / 2 - (from.left + from.width / 2);
  const dy = to.top + to.height / 2 - (from.top + from.height / 2);
  const rise = float.animate(
    [{ transform: 'translate(0, 0) scale(1)' }, { transform: `translate(${dx * 0.55}px, ${dy * 0.55}px) scale(0.86)`, offset: 0.55 }, { transform: `translate(${dx}px, ${dy}px) scale(1)` }],
    { duration: 340, easing: 'cubic-bezier(0.35, 0, 0.25, 1)' },
  );
  const land = () => {
    float.remove();
    bubble.style.visibility = '';
    bubble.animate([{ transform: 'scale(0.35)', opacity: 0.4 }, { transform: 'scale(1.07)', opacity: 1, offset: 0.6 }, { transform: 'scale(1)', opacity: 1 }], { duration: 240, easing: 'ease-out' });
  };
  rise.onfinish = land;
  rise.oncancel = land;
}

/** An answer arrives: its bubble settles, and its paragraphs and list rows follow one by one; fades alone under reduced motion. */
function answerIn(bubble: HTMLElement) {
  const still = reducedMotion();
  const rise = (el: Element, delay: number, duration: number) =>
    el.animate(still ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration, delay, easing: EASE_OUT, fill: 'backwards' });
  rise(bubble, 0, 320);
  const parts = bubble.querySelectorAll('p, li');
  parts.forEach((part, i) => rise(part, Math.min(120 + i * 110, 900), 340));
  const when = bubble.closest('.chat-group')?.querySelector('.chat-time');
  if (when) rise(when, Math.min(120 + parts.length * 110, 1000), 300);
}

export function AgentChat({ chatId, visible, me, agent, agents, canvas, workspace, onBack, onCurrent, onOpenCanvas, onConnect, onPickAgent }: Props) {
  const { chat, error: loadError, reload } = useAgentChat(chatId);
  const connecting = useConnecting(agent);
  const nobodyCame = useNobodyCame(chat, agent, connecting);
  const [retrying, setRetrying] = useState(false);
  const retry = async () => {
    setRetrying(true);
    setError(undefined);
    try {
      await api.retryAgentChat(chatId);
      announce('Retrying your message');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRetrying(false);
    }
  };
  const problem = chat?.waiting && !chat.picked && !agent?.running && !agent?.listening && agent?.trouble ? TROUBLE[agent.trouble] : undefined;
  const canRetry = agent?.ready && (problem || nobodyCame);
  /** A new model or effort, while a session of yours is open: it keeps its own; this command changes it there. */
  const [effortNote, setEffortNote] = useState<string | null>();
  const [draft, setDraft] = useKept(`agent-chat:${chatId}`, '');
  const [readOnly, setReadOnly] = useKept(`agent-chat-read-only:${chatId}`, false);
  const name = chat?.agentName ?? agent?.name ?? 'your agent';
  const cli = agent ? agentCli(agent) : cliOf(name);
  const local = agent?.cli;
  const [mode, setMode] = useKept(`agent-provider:${chatId}:${cli}`, '');
  const [once, setOnce] = useState<{ chatId: string; mode: string }>();
  const providerMode = once?.chatId === chatId ? once.mode : mode;
  const selectMode = (next: string) => {
    if (elevated(next)) setOnce({ chatId, mode: next });
    else {
      setOnce(undefined);
      setMode(next);
    }
  };
  const [direct, setDirect] = useState(false);
  const access = readOnly ? 'read-only' : direct ? 'direct' : 'suggest';
  const setAccess = (value: CanvasAccess) => {
    setReadOnly(value === 'read-only');
    setDirect(value === 'direct');
  };
  const [webSearch, setWebSearch] = useKept(`agent-chat-web:${chatId}`, false);
  const messageOptions = { ...(local && providerMode ? { providerMode } : {}), ...(readOnly ? { readOnly: true } : direct ? { direct: true } : {}), ...(webSearch ? { webSearch: true } : {}) };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const scroller = useRef<HTMLDivElement>(null);
  const followEnd = useRef(true);
  const scrollRef = useCallback((el: HTMLDivElement | null) => {
    scroller.current = el;
    if (el) {
      followEnd.current = true;
      const dispose = scrollFade(el);
      return () => { scroller.current = null; dispose?.(); };
    }
  }, []);
  const composer = useRef<HTMLDivElement>(null);
  /** Where the send button was when a message left, until that message shows. */
  const sentFrom = useRef<DOMRect | undefined>(undefined);
  /** How many messages this chat had: only ones arriving while it's open animate. */
  const shownCount = useRef<{ chat: string; count: number } | undefined>(undefined);
  const { draft: picked, queued } = useAsking();
  const focus = canvas && picked?.canvasId === canvas.id ? picked.area : undefined;
  const pictures = usePictureDraft(canvas?.id, 0, `agent-chat:${chatId}`);
  const count = chat?.messages.length ?? 0;
  const last = chat?.messages.at(-1);

  useEffect(() => {
    if (!visible) return;
    setChatInView(chatId);
    return () => setChatInView(undefined);
  }, [chatId, visible]);
  // A picked focus shows on the canvas while the chat is open
  useEffect(() => {
    if (!visible) return;
    asking.composing(true);
    return () => asking.composing(false);
  }, [visible]);
  // Defer scrolling for a new answer until the collapsed chat has a height again.
  const scrollPending = useRef(false);
  useEffect(() => {
    scrollPending.current = true;
  }, [count, chat?.waiting, chat?.picked, chat?.approvals?.length, problem, nobodyCame]);
  useEffect(() => {
    const el = scroller.current;
    if (visible && el && scrollPending.current && followEnd.current) {
      el.scrollTop = el.scrollHeight;
      scrollPending.current = false;
    }
  }, [visible, count, chat?.waiting, chat?.picked, chat?.approvals?.length, problem, nobodyCame]);
  useEffect(() => {
    if (visible && last) markSeen(chatId, last.at);
  }, [chatId, last, visible]);
  const raw: Mood = loadError || error || problem ? 'error' : !chat || chat.endedAt ? 'idle' : chat.approvals?.some((a) => a.state === 'waiting') || (last?.byAgent && last.options?.length) ? 'waiting' : chat.waiting ? 'thinking' : 'idle';
  useMood(raw, visible);
  useLayoutEffect(() => {
    const from = sentFrom.current;
    const el = scroller.current;
    if (!from || !el || !last || last.byAgent) return;
    sentFrom.current = undefined;
    followEnd.current = true;
    el.scrollTop = el.scrollHeight;
    const mine = [...el.querySelectorAll<HTMLElement>('.chat-group.is-mine .chat-bubble')].at(-1);
    if (mine && last.text) bubbleUp(mine, from);
  }, [count]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const before = shownCount.current;
    shownCount.current = chat ? { chat: chatId, count } : undefined;
    const el = scroller.current;
    if (before?.chat !== chatId || count <= before.count || !last?.byAgent || !el || !followEnd.current) return;
    el.scrollTop = el.scrollHeight;
    const answer = [...el.querySelectorAll<HTMLElement>('.chat-bubble.is-agent')].at(-1);
    if (answer) answerIn(answer);
  }, [chatId, chat, count]); // eslint-disable-line react-hooks/exhaustive-deps

  // The right-click menu's shortcuts: sent at once, from where the send button is, or left here to finish
  useEffect(() => {
    if (!queued || !chat) return;
    const q = asking.takeQueued();
    if (!q) return;
    if (!q.send) {
      setDraft((now) => (now.trim() ? `${now.trimEnd()}\n\n${q.text}` : q.text));
      setTimeout(() => composer.current?.querySelector('textarea')?.focus());
      return;
    }
    sentFrom.current = composer.current?.querySelector('.chat-send')?.getBoundingClientRect();
    api.sendAgentChat(chat.id, { text: q.text, canvasId: q.canvasId, area: q.area, ...(local && mode ? { providerMode: mode } : {}), ...(readOnly ? { readOnly: true } : {}) }).then(
      () => {
        markStep('ask');
        setDirect(false);
        setOnce(undefined);
        setWebSearch(false);
        asking.clear();
        reload();
      },
      (e: Error) => {
        sentFrom.current = undefined;
        setError(e.message);
      },
    );
  }, [queued, chat?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const cancel = async () => {
    if (!chat?.waiting || !last || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await api.cancelAgentChat(chat.id, last.id);
      announce('Reply cancelled');
      composer.current?.querySelector('textarea')?.focus();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      reload();
      setBusy(false);
    }
  };

  const send = async () => {
    const text = draft.trim();
    const files = pictures.files;
    if ((!text && !files.length) || busy || pictures.uploading || !chat || chat.approvals?.some(a => a.state === 'waiting')) return;
    const wasHere = !!composer.current?.contains(document.activeElement);
    const written = draft;
    sentFrom.current = composer.current?.querySelector('.chat-send')?.getBoundingClientRect();
    setBusy(true);
    setError(undefined);
    try {
      await api.sendAgentChat(chat.id, {
        text,
        ...(canvas ? { canvasId: canvas.id } : {}),
        ...(focus ? { area: focus } : {}),
        ...(files.length ? { files } : {}),
        ...messageOptions,
      });
      markStep('ask');
      setDirect(false);
      setOnce(undefined);
      setWebSearch(false);
      // Only what went: words typed meanwhile stay for the next message
      setDraft((now) => (now.startsWith(written) ? now.slice(written.length).trimStart() : now));
      pictures.sent(files.map((f) => f.id));
      asking.clear();
      reload();
    } catch (e) {
      sentFrom.current = undefined;
      setError((e as Error).message);
    } finally {
      setBusy(false);
      if (wasHere) setTimeout(() => composer.current?.querySelector('textarea')?.focus());
    }
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Tab' && e.shiftKey) {
      e.preventDefault();
      setAccess(access === 'suggest' ? 'direct' : 'suggest');
      announce(access === 'suggest' ? 'Direct write for the next message' : 'Propose');
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  };
  /** One of the answers the agent offered: sent as my message, from where its button was. */
  const pick = async (option: string, from: DOMRect) => {
    if (busy || !chat) return;
    sentFrom.current = from;
    setBusy(true);
    setError(undefined);
    try {
      await api.sendAgentChat(chat.id, { text: option, ...(canvas ? { canvasId: canvas.id } : {}), ...(focus ? { area: focus } : {}), ...messageOptions });
      setDirect(false);
      setOnce(undefined);
      setWebSearch(false);
      asking.clear();
      reload();
    } catch (e) {
      sentFrom.current = undefined;
      setError((e as Error).message);
    } finally {
      setBusy(false);
      setTimeout(() => composer.current?.querySelector('textarea')?.focus());
    }
  };

  const unarchive = async () => {
    try {
      const { current } = await api.unarchiveAgentChat(chatId);
      announce(current ? 'Chat back as your current chat' : 'Chat back under Earlier chats');
      reload();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const [tools, setTools] = useKept(`agent-chat-tools:${chatId}`, false);
  const state = agentStateText(agent, connecting);
  const head = (
    <PaneHead
      onBack={onBack}
      title={
        <>
          <b className="conv-name">{chat?.title ?? 'New chat'}</b>
          {chat?.archivedAt ? <Pill tone="neutral">Archived</Pill> : chat?.endedAt ? <Pill tone="neutral">Ended</Pill> : null}
        </>
      }
    >
      {chat?.archivedAt && (
        <button className="btn small" onClick={() => void unarchive()} title="Back in the list, open again if archiving ended it">
          <ArchiveRestore size={13} /> Unarchive
        </button>
      )}
    </PaneHead>
  );
  if (!chat)
    return (
      <section className="conv" aria-label={`Chat with ${name}`}>
        {head}
        <p className="msg-note">{loadError ?? <Loading />}</p>
      </section>
    );

  const pictureCount = chat.messages.reduce((n, m) => n + (m.files?.length ?? 0), 0);
  const approvals = chat.approvals ?? [];
  const pending = approvals.filter((a) => a.state === 'waiting');
  const offered = !chat.endedAt && !pending.length && last?.byAgent ? last.options : undefined;
  /** Approvals asked after message `i` and before the next one (`-1`: before the first). */
  const approvalsAt = (i: number) =>
    approvals.filter((a) => (i < 0 || a.at >= chat.messages[i]!.at) && (i + 1 >= chat.messages.length || a.at < chat.messages[i + 1]!.at));
  const cards = (list: AgentApproval[]) => list.map(a => <ApprovalRow key={a.id} approval={a} />);
  /** Nothing said yet: the provider's logo greets. */
  const empty = chat.messages.length === 0 && approvals.length === 0 && !chat.waiting;
  let n = 0;
  const picturesOf = (m: AgentChatMessage): ThreadPicture[] =>
    (m.files ?? []).map((file) => ({ file, n: ++n, of: pictureCount, commentId: m.id, author: m.byAgent ? name : me.name, authorId: m.byAgent ? '' : me.id, context: false }));

  return (
    <section className="conv" aria-label={`Chat with ${name}`}>
      {head}
      <div className="chat-history">
        <div className="chat-scroll" ref={scrollRef} onScroll={e => {
          const el = e.currentTarget;
          if (el.clientHeight) followEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 36;
        }}>
          <div className="chat-column">
            {chat.messages.length > 0 && cards(approvals.filter((a) => a.at < chat.messages[0]!.at))}
            {chat.messages.length === 0 && cards(approvals)}
            {empty && (
              <div className="chat-empty">
                <ProviderLogo cli={cli} size={48} />
                <b>How can I help?</b>
                <p>Ask about the canvas you have open, or point at part of it.</p>
              </div>
            )}
            {chat.messages.map((m, i) => {
              const before = m.byAgent ? undefined : chat.messages.slice(0, i).findLast((x) => !x.byAgent);
              const moved = before && (before.canvas?.id ?? '') !== (m.canvas?.id ?? '');
              const pics = picturesOf(m);
              const review = m.byAgent ? chat.messages[i - 1] : chat.messages[i + 1]?.byAgent ? undefined : m;
              return (
                <div key={m.id} data-chat-question={m.byAgent ? undefined : m.id}>
                  {moved && <p className="chat-system chat-moved">{m.canvas ? `On ${m.canvas.title}` : 'Not on a canvas'}</p>}
                  <div className={`chat-group ${m.byAgent ? '' : 'is-mine'}`}>
                    {m.byAgent && <span className="sr-only">{name}</span>}
                    {m.byAgent && m.run && <StepsLine run={m.run} />}
                    <div className="chat-item">
                      {(m.text || !pics.length) && (
                        <div className="chat-line">
                          <div className={`chat-bubble ${m.byAgent ? 'is-agent' : ''}`}>
                            {m.byAgent ? <AgentText text={m.text} image={ReplyImage} /> : <CommentText text={m.text} />}
                          </div>
                        </div>
                      )}
                      {pics.length > 0 && <PictureRow canvasId={m.canvas?.id ?? chat.id} all={pics} commentId={m.id} canRemove={(p) => p.authorId === me.id} onRemoved={reload} />}
                      {offered && m === last && (
                        <div className="chat-options" role="group" aria-label={`Answers ${name} offers`}>
                          {offered.map((o) => (
                            <button key={o} type="button" className="btn small chat-option" disabled={busy} onClick={(e) => void pick(o, e.currentTarget.getBoundingClientRect())}>
                              {o}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <TurnFooter at={m.at} {...(m.run ? { run: m.run } : {})} extra={[
                      ...(m.providerMode ? [`${CLI_NAMES[cli]} · ${permissionName(cli, m.providerMode)}`] : []),
                      ...(m.readOnly ? ['read only'] : []),
                      ...(m.direct ? ['direct write'] : []),
                      ...(m.webSearch ? ['web search'] : []),
                      ...(m.area ? [`focus: ${describe(m.area).toLowerCase()}`] : []),
                      ...(m.cancelled ? ['cancelled'] : []),
                    ]} />
                    {m.byAgent && m.run && <ChangesCard run={m.run} />}
                  </div>
                  {review && !review.cancelled && review.suggestions?.map((draft) => (
                    <SuggestionReview key={draft.revision} chatId={chat.id} messageId={review.id} draft={draft} reload={reload}
                      waiting={review === last && !!chat.waiting} onOpenCanvas={onOpenCanvas} />
                  ))}
                  {cards(approvalsAt(i))}
                </div>
              );
            })}
            {chat.waiting && !chat.endedAt && !problem && !nobodyCame && (
              <div className="chat-system ask-state chat-progress" aria-live="polite">
                {agent?.attention?.kind === 'usage_limit' ? (
                  <>
                    <Hourglass size={13} aria-hidden /> {limitWords(name, agent.attention)}
                  </>
                ) : agent?.compacting ? (
                  <>
                    <span className="chat-ring" aria-hidden /> {name} is compacting its conversation
                  </>
                ) : pending.length ? (
                  <>
                    <ShieldQuestion size={13} aria-hidden /> Waiting for your approval
                  </>
                ) : agent?.attention ? (
                  <>
                    <BellRing size={13} /> {name} waits for you in Claude Code: {agent.attention.message}
                  </>
                ) : (
                  <ReplyProgress key={last?.id} picked={!!chat.picked} since={last?.at} progress={chat.progress?.messageId === last?.id ? chat.progress : undefined} />
                )}
              </div>
            )}
            {(problem || canRetry) && !chat.endedAt && (
              <p className="chat-system ask-state chat-connect-offer" role="status">
                <span>{problem ? <><b>{problem.short}.</b> {problem.fix}</> : 'Your message is saved. Retry to pick up where you left off.'}</span>
                {agent?.trouble === 'codex-login' && <button type="button" className="btn small" onClick={onConnect}>Connect AI…</button>}
                {canRetry && (
                  <button type="button" className="btn small" disabled={retrying} onClick={() => void retry()}>
                    <RotateCcw size={13} aria-hidden /> Retry
                  </button>
                )}
                {agent?.trouble === 'codex-run' && <StartSession small cli="codex" />}
              </p>
            )}
            {nobodyCame && !canRetry && (
              <p className="chat-system ask-state chat-connect-offer" role="status">
                No {CLI_NAMES[cli]} picked this up.
                <button type="button" className="btn small primary" onClick={onConnect}>
                  Connect AI…
                </button>
                {agent && !agent.ready && <StartSession small cli={cli} />}
              </p>
            )}
            {effortNote !== undefined && agent?.listening && !chat.endedAt && (
              <p className="chat-system ask-state">
                Your open session keeps its own model and effort.{' '}
                {effortNote ? (
                  <>To change it, type <code>{effortNote}</code> in its window. <CopyButton text={effortNote} name={`Copy ${effortNote}`} /></>
                ) : 'Your choice applies to the next run Lanka starts.'}
              </p>
            )}
            {connecting && !chat.endedAt && (
              <p className="chat-system ask-state">
                <span className="chat-ring" aria-hidden /> Connecting to Claude… If a terminal window asks whether you trust the folder, say yes.
              </p>
            )}
            {agent && !agent.listening && !agent.ready && !agent.attention && !agent.trouble && !connecting && !nobodyCame && !chat.endedAt && (
              <p className="chat-system ask-state ask-listen-hint">
                <CircleDashed size={13} aria-hidden />
                {cli === 'claude' ? (
                  <>
                    {' '}
                    Not listening. In Claude Code, say <b>{LISTEN_WORDS}</b>
                    <CopyButton text={LISTEN_WORDS} name={`Copy ${LISTEN_WORDS}`} />
                  </>
                ) : (
                  <> {CLI_NAMES[cli]} isn’t running.</>
                )}
                <StartSession small cli={cli} />
              </p>
            )}
          </div>
        </div>
        <ChatChapters messages={chat.messages} scroller={scroller} />
      </div>
      {chat.endedAt ? (
        <div className="conv-compose">
          <p className="msg-note">
            {chat.archivedAt ? 'This chat is archived.' : 'This chat has ended.'}{' '}
            <button className="link" onClick={onCurrent}>
              Go to your current chat with {name}
            </button>
          </p>
        </div>
      ) : (
        <div className={`conv-compose ${pictures.dragging ? 'is-dragging' : ''}`} {...pictures.drop}>
          {error && (
            <p className="form-error chat-error" role="alert">
              {error}
            </p>
          )}
          {pending[0] && <ApprovalCard key={pending[0].id} approval={pending[0]} name={name} chatId={chat.id} count={pending.length} onDone={reload} />}
          {canvas && (focus || tools) && (
            <div className="ask-tools">
              <FocusTools canvasId={canvas.id} area={focus} />
              {tools && <PictureButtons draft={pictures} canvasId={canvas.id} focus={focus} canDraw />}
            </div>
          )}
          {workspace && canvas && <div className="chat-workspace" title={workspace + ' · ' + canvas.title}>{workspace} · {canvas.title}</div>}
          <PictureChips draft={pictures} markup={!busy} />
          <div className="chat-compose chat-box" ref={composer}>
            <textarea
              className="bare"
              data-autofocus
              rows={1}
              placeholder={pending.length ? 'Draft a follow-up while you review…' : offered ? 'Or write your own answer' : webSearch ? 'Search the web…' : readOnly ? 'Ask without making edits' : direct ? 'Edit the canvas directly' : 'Ask anything'}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={onKey}
              onPaste={pictures.onPaste}
              maxLength={LIMITS.text}
              aria-label={`Message to ${name}`}
            />
            <div className="chat-controls">
              {canvas && (
                <button type="button" className={`icon chat-more ${tools ? 'is-on' : ''}`} aria-label="Point at part of the canvas, or add a picture" aria-expanded={tools} title="Point at part of the canvas, or add a picture" onClick={() => setTools((t) => !t)}>
                  <Paperclip size={17} />
                </button>
              )}
              <ProviderPicker
                cli={cli} agents={agents} current={agent} stateText={state.text} warn={state.warn}
                onPick={(id) => onPickAgent(id, !!draft || !!pictures.list.length || busy)}
                onConnect={onConnect} onChanged={setEffortNote}
              />
              <div className="chat-actions">
                <WebSearch on={webSearch} onChange={setWebSearch} />
                {local && <ProviderPermissions cli={local} value={providerMode} onChange={selectMode} />}
                <EditMode value={access} onChange={setAccess} />
                {chat.waiting && (
                  <button type="button" className="btn destructive chat-stop" title="Cancel reply" aria-label="Cancel reply" disabled={busy || retrying} onClick={() => void cancel()}>
                    <Square size={12} fill="currentColor" aria-hidden />
                  </button>
                )}
                {(!chat.waiting || draft.trim() || pictures.files.length > 0 || pictures.uploading) && (
                  <button data-intent="send" className="btn primary chat-send" aria-label={pictures.uploading ? 'Uploading' : 'Send'} title={pictures.uploading ? 'Uploading…' : 'Send'} onClick={() => void send()} disabled={pending.length > 0 || (!draft.trim() && !pictures.files.length) || busy || pictures.uploading}>
                    {pictures.uploading ? <Throbber /> : <ArrowUp size={18} strokeWidth={2.5} aria-hidden />}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
