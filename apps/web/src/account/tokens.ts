// Your API tokens as lists show them: which have expired, a line of facts, and the live ones (your agents).

import { useEffect, useState } from 'react';
import type { ApiToken } from '@lanka/core';
import { api } from '../api.ts';
import { onHint } from '../data/me.ts';
import { relativeTime } from '../ui/dates.ts';

export const isExpired = (t: ApiToken, now = Date.now()) => !!t.expiresAt && Date.parse(t.expiresAt) <= now;

/** "Read and comment · used 2 hours ago · expires 16 Jan" */
export function tokenFacts(t: ApiToken): string {
  return [
    t.readOnly ? 'Read and comment' : 'Read and write',
    t.lastUsedAt ? `used ${relativeTime(t.lastUsedAt)}` : 'never used',
    isExpired(t) ? 'expired' : t.connect && t.expiresAt ? `expires ${relativeTime(t.expiresAt)} unless used` : t.expiresAt ? `expires ${relativeTime(t.expiresAt)}` : 'never expires',
  ].join(' · ');
}

/** Ask every `useAgents` to look again at once: Connect AI has just changed what is connected. */
export function refreshAgents() {
  refreshers.forEach((r) => r());
}
const refreshers = new Set<() => void>();

/** Tokens that haven’t expired; `listening` refreshes every 20 s while shown, and at once on the `asks` event (Claude Code needs you) or `refreshAgents`. */
export function useAgents(enabled: boolean) {
  const [agents, setAgents] = useState<ApiToken[]>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    if (!enabled) return;
    const load = () =>
      api.tokens().then(
        ({ tokens }) => setAgents(tokens.filter((t) => !isExpired(t))),
        (e: Error) => setError(e.message),
      );
    void load();
    const timer = setInterval(() => void load(), 20_000);
    const off = onHint('asks', () => void load());
    const again = () => void load();
    refreshers.add(again);
    return () => {
      clearInterval(timer);
      refreshers.delete(again);
      off();
    };
  }, [enabled]);
  return { agents, error };
}
