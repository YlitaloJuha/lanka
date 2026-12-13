// Presence: who is on a canvas, where their pointer is, and which node they edit (Yjs awareness).

import { useEffect, useState } from 'react';
import type { Awareness } from 'y-protocols/awareness';
import { colorFor, presenceUser, type PresenceUser } from '@lanka/core';

export { colorFor, presenceUser, type PresenceUser };

/** Two letters from a name; an agent's "Token (Person)" counts as its token name. */
export const initials = (name: string) =>
  name
    .replace(/\s*\([^)]*\)\s*$/, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('') || '?';

export interface PeerState {
  clientId: number;
  user: PresenceUser;
  /** Pointer in flow coordinates. */
  pointer?: { x: number; y: number };
  /** An AI agent writing through the API (shown by the server for a short while). */
  agent?: boolean;
}

/** Other clients on this canvas. */
export function usePeers(awareness: Awareness | undefined): PeerState[] {
  const [peers, setPeers] = useState<PeerState[]>([]);
  useEffect(() => {
    if (!awareness) return;
    const update = () => {
      const out: PeerState[] = [];
      awareness.getStates().forEach((state, clientId) => {
        if (clientId === awareness.clientID || !state.user) return;
        out.push({ clientId, user: state.user as PresenceUser, pointer: state.pointer, ...(state.agent ? { agent: true } : {}) });
      });
      setPeers(out);
    };
    update();
    awareness.on('change', update);
    return () => awareness.off('change', update);
  }, [awareness]);
  return peers;
}
