import { useEffect, useState } from 'react';
import { CircleAlert, CircleCheck, Clock3, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import type { AgentChatSummary, ApiToken } from '@lanka/core';
import { onHint } from '../data/me.ts';
import { Detail } from '../ui/Detail.tsx';
import { elapsed } from './ChatTurn.tsx';
import { sessionState } from './useAgentChats.ts';

const priority = ['attention', 'working', 'queued', 'answered'] as const;
type State = (typeof priority)[number];
type Entry = { chat: AgentChatSummary; state: State };
const labels = { attention: 'Needs you', working: 'Working', queued: 'Queued', answered: 'Answered' };
const previewLimit = 4;

function StatusIcon({ state }: { state: State }) {
  if (state === 'working') return <span className="chat-ring" />;
  const Icon = state === 'attention' ? CircleAlert : state === 'queued' ? Clock3 : CircleCheck;
  return <Icon size={14} strokeWidth={2.25} />;
}

function SessionPreview({ items, reload }: { items: Entry[]; reload(): void }) {
  const [now, setNow] = useState(Date.now);
  const live = items.some(({ state }) => state === 'working' || state === 'queued');

  // Refresh activity only while the preview is visible. The regular chat list follows pickups and replies.
  useEffect(() => {
    if (!live) return;
    reload();
    const clock = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(clock);
  }, [live, reload]);
  useEffect(() => {
    if (!live) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = onHint('chat-progress', (id) => {
      if (timer !== undefined || !items.some(({ chat }) => chat.id === id)) return;
      timer = setTimeout(() => {
        timer = undefined;
        reload();
      }, 350);
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, [items, live, reload]);

  return (
    <div className="session-preview">
      <b>Other sessions</b>
      {items.slice(0, previewLimit).map(({ chat, state }) => {
        const activity = state === 'working' && chat.progress?.activity;
        const start = Date.parse(chat.progress?.startedAt ?? chat.last?.at ?? '');
        return (
          <div className="session-entry" key={chat.id}>
            <span className="session-icon" data-state={state} aria-hidden><StatusIcon state={state} /></span>
            <span className="session-name">{chat.title || chat.agentName}</span>
            <span className="session-activity">{chat.pendingApproval ? 'Approval needed' : activity || labels[state]}</span>
            {state === 'working' && Number.isFinite(start) && <span className="session-time">{elapsed(now - start)}</span>}
          </div>
        );
      })}
      {items.length > previewLimit && <span>+{items.length - previewLimit} more</span>}
    </div>
  );
}

interface Props {
  collapsed: boolean;
  onToggle(): void;
  chats?: AgentChatSummary[];
  agents?: ApiToken[];
  current?: string;
  reload(): void;
}

export function SessionsToggle({ collapsed, onToggle, chats, agents, current, reload }: Props) {
  const label = collapsed ? 'Expand sessions' : 'Collapse sessions';
  const Icon = collapsed ? PanelLeftOpen : PanelLeftClose;
  const items: Entry[] = [];
  const counts = { attention: 0, working: 0, queued: 0, answered: 0 };
  for (const chat of chats ?? []) {
    if (chat.id === current || chat.endedAt || chat.archivedAt) continue;
    const state = sessionState(chat, agents?.find((a) => a.id === chat.tokenId));
    if (!state) continue;
    counts[state]++;
    items.push({ chat, state });
  }
  items.sort((a, b) => priority.indexOf(a.state) - priority.indexOf(b.state));
  const top = items[0]?.state;
  const count = top === 'working' && counts.working > 1 ? counts.working : 0;
  const description = priority.filter((state) => counts[state]).map((state) => labels[state] + ' (' + counts[state] + ')').join(', ');
  return (
    <Detail className="chat-sessions-anchor" tip={top ? <SessionPreview items={items} reload={reload} /> : label}>
      <button type="button" className="icon chat-sessions" aria-label={label} aria-description={description || undefined}
        aria-expanded={!collapsed} aria-controls="assistant-sessions" onClick={onToggle}>
        <Icon size={16} aria-hidden />
        {top && (
          <span className={'session-mark session-icon' + (count > 9 ? ' has-many' : count ? ' has-count' : '')} data-state={top} aria-hidden>
            <StatusIcon state={top} />
            {count > 9 ? '9+' : count || null}
          </span>
        )}
      </button>
    </Detail>
  );
}
