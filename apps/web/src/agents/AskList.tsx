// The Agents panel, the list: my open chats under each agent, what my watching agents reported (Watching), earlier and archived
// chats, then my earlier asks (comment threads on canvases), open ones first, each with its state.

import type { KeyboardEvent } from 'react';
import { Archive, Search, SquarePen, X } from 'lucide-react';
import type { AgentChatSummary, AgentReport, ApiToken, MyAsk, WatchSub } from '@lanka/core';
import { relativeTime } from '../ui/dates.ts';
import { useArrivals } from '../motion.ts';
import { scrollFade } from './scroll-fade.ts';
import { Pill } from '../ui/Pill.tsx';
import { askState, lastAt, type AskState } from './useAsks.ts';
import { unseen } from './useAgentChats.ts';
import { When } from '../ui/Detail.tsx';

export const STATE: Record<AskState, { label: string; tone: 'neutral' | 'running' | 'ok' | 'info' | 'warn' }> = {
  waiting: { label: 'Waiting', tone: 'neutral' },
  working: { label: 'Working', tone: 'running' },
  answered: { label: 'Answered', tone: 'ok' },
  resolved: { label: 'Resolved', tone: 'neutral' },
};

export const firstLine = (t: MyAsk) => t.comments[0]?.text.split('\n').find((l) => l.trim())?.trim() || 'Ask';

interface Props {
  /** My chats with my agents. */
  chats?: AgentChatSummary[];
  /** Open (or start) the chat with an agent; an earlier chat by its id. */
  onChat(tokenId: string): void;
  asks?: MyAsk[];
  /** Your agents: one whose Claude Code waits for you marks its ask Needs you. */
  agents?: ApiToken[];
  /** Your watches and their reports. */
  watching?: { subs?: WatchSub[]; reports?: AgentReport[] };
  selected?: string;
  filter: string;
  onFilter(q: string): void;
  onSelect(id: string): void;
  /** Connect AI…, offered when there is no agent. */
  onNew(): void;
  /** The new-chat button at the top. */
  onNewChat(): void;
  /** The close button at the top, with its shortcut for the tooltip. */
  onClose(): void;
  closeKey: string;
  /** Archive a chat (it stays under Archived chats). */
  onArchive(id: string): void;
  error?: string;
}

export function AskList({ chats, onChat, asks, agents, watching, selected, filter, onFilter, onSelect, onNew, onNewChat, onClose, closeKey, onArchive, error }: Props) {
  const q = filter.trim().toLowerCase();
  const shown = (asks ?? []).filter((t) => !q || [firstLine(t), t.canvasTitle, t.ask.agentName].some((s) => s.toLowerCase().includes(q)));
  const open = shown.filter((t) => !t.resolvedAt);
  const resolved = shown.filter((t) => t.resolvedAt);
  const subs = watching?.subs ?? [];
  const reports = (watching?.reports ?? []).filter((r) => !q || [r.title, r.agentName, ...r.refs.map((x) => x.canvasTitle ?? '')].some((s) => s.toLowerCase().includes(q)));
  const current = (chats ?? []).filter((c) => !c.endedAt);
  const matches = (c: AgentChatSummary) => !q || [c.agentName, c.title ?? '', c.last?.text ?? ''].some((s) => s.toLowerCase().includes(q));
  const earlier = (chats ?? []).filter((c) => c.endedAt && !c.archivedAt && matches(c));
  const archived = (chats ?? []).filter((c) => c.archivedAt && matches(c));
  const people = (agents ?? []).filter((a) => !q || [a.name, current.find((c) => c.tokenId === a.id)?.title ?? '', current.find((c) => c.tokenId === a.id)?.last?.text ?? ''].some((s) => s.toLowerCase().includes(q)));
  const list = useArrivals<HTMLElement>([...shown.map((t) => t.id), ...reports.map((r) => `report:${r.id}`)]);
  const chatState = (c: AgentChatSummary | undefined, a?: ApiToken) =>
    c?.waiting && !c.endedAt && a?.trouble ? (
      <Pill tone="warn">Needs you</Pill>
    ) : c?.waiting && !c.endedAt && c.picked && a?.attention ? (
      <Pill tone="warn" title={a.attention.message}>
        Needs you
      </Pill>
    ) : c?.waiting && !c.endedAt ? (
      c.picked || a?.running ? <Pill tone="running">Thinking</Pill> : <Pill tone="neutral">Queued</Pill>
    ) : c && unseen(c) ? (
      <Pill tone="ok">Answered</Pill>
    ) : null;
  /** Several agents: which one a chat is with. */
  const several = (agents?.length ?? 0) > 1;
  /** ↑ ↓ move between the filter and the rows; Enter opens the one in focus. */
  const onKeys = (e: KeyboardEvent<HTMLElement>) => {
    if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const stops = [...(list.current?.querySelectorAll<HTMLElement>('.msg-filter input, .msg-row') ?? [])];
    const at = stops.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    e.preventDefault();
    stops[Math.min(stops.length - 1, Math.max(0, at + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
  };
  const chatRow = (key: string, on: boolean, name: string, c: AgentChatSummary | undefined, open: () => void, a?: ApiToken, archive = false) => {
    const state = chatState(c, a);
    return (
      <li key={key} className="msg-li">
        <button className={`msg-row ${state || several ? 'is-tall' : ''} ${c && unseen(c) ? 'is-unread' : ''} ${on ? 'is-on' : ''}`} aria-current={on || undefined} onClick={open}>
          <span className="msg-row-main">
            <span className="msg-row-top">
              <span className="msg-row-name">
                {c?.title ?? 'New chat'}
                {!several && <span className="sr-only"> with {name}</span>}
              </span>
              {c?.last && !state && !several && <When className="msg-row-time" at={c.last.at} what="Last message" tabbable={false} />}
            </span>
            {(state || several) && (
              <span className="ask-row-meta">
                <span className="msg-row-preview">{several && name}</span>
                {state ?? (c?.last && <When className="msg-row-time" at={c.last.at} what="Last message" tabbable={false} />)}
              </span>
            )}
          </span>
        </button>
        {archive && c && (
          <button type="button" className="icon msg-row-archive" aria-label={`Archive ${c.title ?? 'New chat'}`} title="Archive: the chat stays under Archived chats" onClick={() => onArchive(c.id)}>
            <Archive size={13} aria-hidden />
          </button>
        )}
      </li>
    );
  };
  const rows = (list: MyAsk[]) => (
    <ul className="msg-rows">
      {list.map((t) => {
        const state = askState(t);
        const needs = state === 'working' && agents?.find((a) => a.id === t.ask.tokenId)?.attention;
        return (
          <li key={t.id} data-arrive={t.id}>
            <button className={`msg-row is-tall ${state === 'answered' ? 'is-unread' : ''} ${selected === t.id ? 'is-on' : ''}`} aria-current={selected === t.id || undefined} onClick={() => onSelect(t.id)}>
              <span className="msg-row-main">
                <span className="msg-row-top">
                  <span className="msg-row-name">{firstLine(t)}</span>
                  <span className="msg-row-time">{relativeTime(lastAt(t))}</span>
                </span>
                <span className="ask-row-meta">
                  <span className="msg-row-preview">
                    {t.canvasTitle} · {t.ask.agentName}
                  </span>
                  {needs ? (
                    <Pill tone="warn" title={needs.message}>
                      Needs you
                    </Pill>
                  ) : (
                    <Pill tone={STATE[state].tone}>{STATE[state].label}</Pill>
                  )}
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );

  return (
    <nav className="msg-list" aria-label="Chats and asks" ref={list} onKeyDown={onKeys}>
      <div className="msg-top">
        <div className="msg-filter">
          <Search size={13} />
          <input className="bare" placeholder="Filter" value={filter} onChange={(e) => onFilter(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && filter && (e.preventDefault(), onFilter(''))} aria-label="Filter chats and asks" />
          {filter && (
            <button className="icon" title="Clear" aria-label="Clear the filter" onClick={() => onFilter('')}>
              <X size={12} />
            </button>
          )}
        </div>
        <button data-intent="create" className="icon" title="New chat" aria-label="New chat" onClick={onNewChat}>
          <SquarePen size={15} />
        </button>
        <button className="icon" title={`Close the Assistant (${closeKey})`} aria-label="Close the Assistant" onClick={onClose}>
          <X size={15} />
        </button>
      </div>
      <div className="msg-list-scroll" ref={scrollFade}>
        {error && <p className="msg-note form-error">{error}</p>}
        {agents && agents.length === 0 && (
          <p className="msg-note">
            No agents yet.{' '}
            <button className="link" onClick={onNew}>
              Connect AI
            </button>
            , then chat with it here.
          </p>
        )}
        {people.length > 0 && (
          <section aria-label="Chats">
            <h3 className="msg-group">Chats</h3>
            <ul className="msg-rows">
              {people.flatMap((a) => {
                // One row per session, or a shortcut to start the first one
                const open = current.filter((x) => x.tokenId === a.id);
                return open.length ? open.map((c) => chatRow(c.id, selected === `chat:${c.id}`, a.name, c, () => onSelect(`chat:${c.id}`), a, true)) : [chatRow(a.id, false, a.name, undefined, () => onChat(a.id), a)];
              })}
            </ul>
          </section>
        )}
        {(subs.length > 0 || reports.length > 0) && (
          <section aria-label="Watching">
            <h3 className="msg-group">Watching</h3>
            {subs.map((s) => (
              <p key={s.id} className="watch-line">
                {s.agentName} · <span className={`ask-listen ${s.listening ? 'is-on' : ''}`}>{s.listening ? 'Listening' : 'Not running'}</span> ·{' '}
                {s.paused ? 'Paused' : `${s.wakesToday} of ${s.maxWakes} today`}
                {s.waiting > 0 && ` · ${s.waiting} waiting`}
              </p>
            ))}
            <ul className="msg-rows">
              {reports.map((r) => (
                <li key={r.id} data-arrive={`report:${r.id}`}>
                  <button className={`msg-row is-tall ${r.read ? '' : 'is-unread'} ${selected === `report:${r.id}` ? 'is-on' : ''}`} aria-current={selected === `report:${r.id}` || undefined} onClick={() => onSelect(`report:${r.id}`)}>
                    <span className="msg-row-main">
                      <span className="msg-row-top">
                        <span className="msg-row-name">{r.title}</span>
                        <span className="msg-row-time">{relativeTime(r.at)}</span>
                      </span>
                      <span className="ask-row-meta">
                        <span className="msg-row-preview">
                          {[...new Set(r.refs.map((x) => x.canvasTitle).filter(Boolean))].join(', ') || r.agentName}
                        </span>
                        {r.importance === 'important' && <Pill tone="warn">Important</Pill>}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {earlier.length > 0 && (
          <section aria-label="Earlier chats">
            <h3 className="msg-group">Earlier chats</h3>
            <ul className="msg-rows">{earlier.map((c) => chatRow(c.id, selected === `chat:${c.id}`, c.agentName, c, () => onSelect(`chat:${c.id}`), undefined, true))}</ul>
          </section>
        )}
        {archived.length > 0 && (
          <details className="ask-archived" open={archived.some((c) => selected === `chat:${c.id}`) || undefined}>
            <summary className="msg-group">Archived chats ({archived.length})</summary>
            <ul className="msg-rows">{archived.map((c) => chatRow(c.id, selected === `chat:${c.id}`, c.agentName, c, () => onSelect(`chat:${c.id}`)))}</ul>
          </details>
        )}
        {open.length > 0 && (
          <section>
            <h3 className="msg-group">Earlier asks</h3>
            {rows(open)}
          </section>
        )}
        {resolved.length > 0 && (
          <section>
            <h3 className="msg-group">Resolved asks</h3>
            {rows(resolved)}
          </section>
        )}
        {q && shown.length === 0 && <p className="msg-note">Nothing matches “{filter.trim()}”.</p>}
      </div>
    </nav>
  );
}
