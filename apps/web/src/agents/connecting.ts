// Connecting to Claude: a person who has connected Claude Code, with no session listening yet. A session takes a while to
// start, longer the first time, so the panel waits this long before it says nothing is listening. A session that was
// listening and stopped isn't connecting: it says so at once.

import { useEffect, useState } from 'react';
import type { AgentChat, ApiToken } from '@lanka/core';

const WAIT_MS = 120_000;
/** How long to wait for an external listener before offering setup. */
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

/** Offer a saved message again after reopening the app, or suggest setup for an idle external agent. */
export function useNobodyCame(chat: AgentChat | undefined, agent: ApiToken | undefined, connecting: boolean): boolean {
  const last = chat?.messages.at(-1);
  const waiting = chat?.waiting && !chat.picked && !chat.endedAt && last && !last.byAgent ? last.id : undefined;
  /** The waiting message whose time ran out. */
  const [overdue, setOverdue] = useState<string>();
  const delay = agent?.ready ? 1500 : OFFER_MS;
  useEffect(() => {
    if (!waiting) return;
    if (!seenWaiting.has(waiting)) seenWaiting.set(waiting, Date.now());
    const left = seenWaiting.get(waiting)! + delay - Date.now();
    if (left <= 0) {
      setOverdue(waiting);
      return;
    }
    const timer = setTimeout(() => setOverdue(waiting), left);
    return () => clearTimeout(timer);
  }, [waiting, delay]);
  if (!waiting || overdue !== waiting || connecting || agent?.running || agent?.trouble) return false;
  return !agent?.listening && !agent?.compacting && !agent?.attention;
}

export const TROUBLE = {
  'codex-login': { short: 'Sign in to Codex', fix: 'Run codex login in Terminal, then retry here.' },
  'codex-model': { short: 'Model unavailable', fix: 'Choose a different Codex model, then retry.' },
  'codex-limit': { short: 'Codex usage limit reached', fix: 'Your message is saved. Retry when your limit resets.' },
  'codex-run': { short: 'Codex didn’t reply', fix: 'Check that Codex CLI is up to date and signed in, or start a terminal session to see what happened.' },
  'no-monitor': { short: "Monitor didn't start", fix: "Claude Code didn't start Lanka's ring there: background (--bg) sessions and some company settings and providers don't run plugin monitors. Run /lanka:listen in a Claude Code window you keep open." },
  headless: { short: "Claude Code didn't answer", fix: 'Lanka ran Claude Code for you and it left your message untouched. Check it works in a terminal, or press Connect again in Connect Claude Code.' },
  'no-tools': { short: 'Not picking up asks', fix: "Claude Code hears the asks but doesn't fetch them; in that session, run /mcp reconnect all." },
} as const;
