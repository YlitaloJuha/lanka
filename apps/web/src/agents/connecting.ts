// Connecting to Claude: a person who has connected Claude Code, with no session listening yet. A session takes a while to
// start, longer the first time, so the panel waits this long before it says nothing is listening. A session that was
// listening and stopped isn't connecting: it says so at once.

import { useEffect, useState } from 'react';
import type { AgentChat, ApiToken } from '@lanka/core';

const WAIT_MS = 120_000;
/** How long a sent message waits for a Claude to pick it up before the chat offers to connect Claude Code. */
export const OFFER_MS = 20_000;

let since = Date.now();
const stopped = new Set<string>();
const listeners = new Set<() => void>();

/** Lanka has just started or connected one. */
export function expectAgent() {
  since = Date.now();
  stopped.clear();
  listeners.forEach((l) => l());
}

export function useConnecting(agent: ApiToken | undefined): boolean {
  const [now, setNow] = useState(() => Date.now());
  const left = since + WAIT_MS - now;
  useEffect(() => {
    const again = () => setNow(Date.now());
    listeners.add(again);
    const timer = left > 0 ? setTimeout(again, left + 50) : undefined;
    return () => {
      listeners.delete(again);
      clearTimeout(timer);
    };
  }, [left]);
  if (!agent?.connect || (agent.cli && agent.cli !== 'claude') || agent.ready || agent.attention || agent.trouble) return false;
  if (agent.listening) {
    stopped.add(agent.id);
    return false;
  }
  return left > 0 && !stopped.has(agent.id);
}

/** When this page first saw each message waiting: the wait counts on this clock, not the engine's. */
const seenWaiting = new Map<string, number>();

/** My last message has waited `OFFER_MS` and no Claude picked it up, none listens and none is starting: offer Connect. */
export function useNobodyCame(chat: AgentChat | undefined, agent: ApiToken | undefined, connecting: boolean): boolean {
  const last = chat?.messages.at(-1);
  const waiting = chat?.waiting && !chat.picked && !chat.endedAt && last && !last.byAgent ? last.id : undefined;
  /** The waiting message whose time ran out. */
  const [overdue, setOverdue] = useState<string>();
  useEffect(() => {
    if (!waiting) return;
    if (!seenWaiting.has(waiting)) seenWaiting.set(waiting, Date.now());
    const left = seenWaiting.get(waiting)! + OFFER_MS - Date.now();
    if (left <= 0) {
      setOverdue(waiting);
      return;
    }
    const timer = setTimeout(() => setOverdue(waiting), left);
    return () => clearTimeout(timer);
  }, [waiting]);
  if (!waiting || overdue !== waiting || connecting) return false;
  return !agent?.listening && !agent?.compacting && !agent?.attention;
}
