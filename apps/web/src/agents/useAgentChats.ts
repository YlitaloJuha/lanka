// My agent chats (`/api/agent-chats`: the engine adds canvas titles and pictures), asked again as my own doc changes: the list, one chat, and which answers I haven't
// seen yet (per browser).

import { useCallback, useEffect, useState } from 'react';
import type { AgentChat, AgentChatSummary } from '@lanka/core';
import { api } from '../api.ts';
import { onMeChange } from '../data/me.ts';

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
  const reload = useCallback(() => void api.agentChats().then((r) => setChats(r.chats), () => {}), []);
  useLive(reload, enabled);
  return { chats, reload };
}

export function useAgentChat(id: string | undefined) {
  const [chat, setChat] = useState<AgentChat>();
  const [error, setError] = useState<string>();
  const reload = useCallback(() => {
    if (id) void api.agentChat(id).then(setChat, (e: Error) => setError(e.message));
  }, [id]);
  useLive(reload, !!id);
  return { chat: chat?.id === id ? chat : undefined, error, reload };
}
