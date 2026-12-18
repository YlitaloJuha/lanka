// My agent chats (`/api/agent-chats`: the engine adds canvas titles and pictures), asked again as my own doc changes: the list, one chat, and which answers I haven't
// seen yet (per browser).

import { useCallback, useEffect, useRef, useState } from 'react';
import type { AgentChat, AgentChatSummary, ApiToken } from '@lanka/core';
import { api } from '../api.ts';
import { onHint, onMeChange } from '../data/me.ts';

const SEEN_KEY = 'lanka.chatSeen';

function seenMap(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(SEEN_KEY) ?? '{}') as Record<string, string>;
  } catch {
    return {};
  }
}

/** The newest message I've seen in a chat. */
export function markSeen(chatId: string, at: string) {
  const all = seenMap();
  if ((all[chatId] ?? '') >= at) return;
  all[chatId] = at;
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify(all));
  } catch {
    // Private window: unseen until a reload
  }
}

/** The agent answered after I last looked. */
export const unseen = (c: AgentChatSummary) => !!c.last?.byAgent && (seenMap()[c.id] ?? '') < c.last.at;

// A token can serve many chats. Only this chat's pickup or run indicates active work.
export function sessionState(chat: AgentChatSummary, agent?: ApiToken) {
  if (!chat.endedAt && !chat.archivedAt) {
    if (chat.pendingApproval) return 'attention';
    if (chat.waiting) {
      if (agent?.trouble || (chat.picked && agent?.attention)) return 'attention';
      return chat.progress || chat.picked ? 'working' : 'queued';
    }
  }
  return unseen(chat) ? 'answered' : undefined;
}

/** Refreshes when my own doc changes (my chats live there: a message, an answer, an approval), 150 ms after the last change. */
function useLive(reload: () => void, enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    reload();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = onMeChange(() => {
      clearTimeout(timer);
      timer = setTimeout(reload, 150);
    });
    return () => {
      clearTimeout(timer);
      off();
    };
  }, [enabled, reload]);
}

export function useAgentChats(enabled: boolean) {
  const [chats, setChats] = useState<AgentChatSummary[]>();
  // A slow activity refresh must not replace a more recent answer or approval.
  const sent = useRef(0);
  const applied = useRef(0);
  const reload = useCallback(() => {
    const request = ++sent.current;
    void api.agentChats().then((r) => {
      if (request <= applied.current) return;
      applied.current = request;
      setChats(r.chats);
    }, () => {});
  }, []);
  useLive(reload, enabled);
  return { chats, reload };
}

export function useAgentChat(id: string | undefined) {
  const [chat, setChat] = useState<AgentChat>();
  const [error, setError] = useState<string>();
  // Let a slow response through until a newer one has actually arrived.
  const sent = useRef(0);
  const applied = useRef(0);
  const reload = useCallback(() => {
    if (!id) return;
    const request = ++sent.current;
    void api.agentChat(id).then((next) => {
      if (request <= applied.current) return;
      applied.current = request;
      setChat(next);
      setError(undefined);
    }, (e: Error) => {
      if (request <= applied.current) return;
      applied.current = request;
      setError(e.message);
    });
  }, [id]);
  useLive(reload, !!id);
  useEffect(() => {
    if (!id) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Tool events can arrive together. Refresh only this chat, at most ten times per second.
    const off = onHint('chat-progress', (chatId) => {
      if (chatId !== id || timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        reload();
      }, 100);
    });
    return () => {
      clearTimeout(timer);
      off();
    };
  }, [id, reload]);
  return { chat: chat?.id === id ? chat : undefined, error, reload };
}
