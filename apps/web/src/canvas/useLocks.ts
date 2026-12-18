// Node locks on the client: the lock table, asking for a lock, take-over prompts. Server side: the engine's locks (`apps/engine-rs`).

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { HocuspocusProvider } from '@hocuspocus/provider';
import { newId, type LockEvent, type LockRequest, type LockRevokeReason, type NodeLock } from '@lanka/core';

export type LockNotice = { id: string; node: string } & (
  | { kind: 'denied'; by: string }
  | { kind: 'asked'; by: string }
  /** `until`: when the node goes to them unless you answer Keep editing. */
  | { kind: 'request'; from: string; until?: number }
  | { kind: 'declined'; by: string }
  | { kind: 'revoked'; reason: LockRevokeReason; by?: string }
);

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type NoticeInput = DistributiveOmit<LockNotice, 'id'>;

export interface Locks {
  /** Locks held by other people, or by your other tabs. */
  others: Map<string, NodeLock>;
  notices: LockNotice[];
  dismiss(id: string): void;
  /** Resolves false (and shows a notice) when someone else holds the node. */
  acquire(node: string): Promise<boolean>;
  release(node: string): void;
  /** Keeps a held lock from going idle; call while typing. */
  touch(node: string): void;
  takeover(node: string): void;
  answer(node: string, release: boolean): void;
  /** Admins: free the node, then take it. */
  breakLock(node: string): void;
}

const TOUCH_EVERY = 20_000;
/** Give up a stalled online request. Offline editors ask again when their engine is back. */
const ANSWER_TIMEOUT = 5000;

export function useLocks(provider: HocuspocusProvider | undefined, handlers: { onRevoked(node: string): void; onGranted(node: string): void; editing(): string | undefined }): Locks {
  const [all, setAll] = useState<NodeLock[]>([]);
  const [socketId, setSocketId] = useState<string>();
  const [notices, setNotices] = useState<LockNotice[]>([]);
  const waiting = useRef(new Map<string, (ok: boolean) => void>());
  const asked = useRef(new Set<string>());
  const touched = useRef(new Map<string, number>());
  const on = useRef(handlers);
  on.current = handlers;

  const others = useMemo(() => new Map(all.filter((l) => l.socketId !== socketId).map((l) => [l.node, l])), [all, socketId]);
  const othersRef = useRef(others);
  othersRef.current = others;

  const notify = useCallback((n: NoticeInput) => setNotices((list) => [...list.filter((x) => x.node !== n.node), { ...n, id: newId() } as LockNotice]), []);
  const dismiss = useCallback((id: string) => setNotices((list) => list.filter((x) => x.id !== id)), []);
  const send = useCallback((m: LockRequest) => provider?.sendStateless(JSON.stringify(m)), [provider]);

  useEffect(() => {
    if (!provider) return;
    const onMessage = ({ payload }: { payload: string }) => {
      let ev: LockEvent;
      try {
        ev = JSON.parse(payload) as LockEvent;
      } catch {
        return;
      }
      switch (ev.t) {
        case 'welcome':
          setSocketId(ev.socketId);
          setAll(ev.locks);
          break;
        case 'locks':
          setAll(ev.locks);
          break;
        case 'granted': {
          const wait = waiting.current.get(ev.node);
          waiting.current.delete(ev.node);
          if (wait) wait(true);
          else if (asked.current.has(ev.node)) on.current.onGranted(ev.node);
          asked.current.delete(ev.node);
          setNotices((list) => list.filter((x) => x.node !== ev.node));
          break;
        }
        case 'denied':
          if (!waiting.current.has(ev.node)) on.current.onRevoked(ev.node);
          waiting.current.get(ev.node)?.(false);
          waiting.current.delete(ev.node);
          if (ev.by) notify({ kind: 'denied', node: ev.node, by: ev.by });
          break;
        case 'takeover-request':
          notify({ kind: 'request', node: ev.node, from: ev.from, ...(ev.ms ? { until: Date.now() + ev.ms } : {}) });
          break;
        case 'takeover-declined':
          asked.current.delete(ev.node);
          notify({ kind: 'declined', node: ev.node, by: ev.by });
          break;
        case 'revoked':
          touched.current.delete(ev.node);
          on.current.onRevoked(ev.node);
          notify({ kind: 'revoked', node: ev.node, reason: ev.reason, by: ev.by });
          break;
      }
    };
    const hello = () => {
      provider.sendStateless(JSON.stringify({ t: 'hello' } satisfies LockRequest));
      // A new session (the connection came back, or the server started it again): locks ended with the old one
      const node = on.current.editing();
      if (!node) return;
      waiting.current.set(node, (ok) => {
        if (!ok) on.current.onRevoked(node);
      });
      provider.sendStateless(JSON.stringify({ t: 'lock', node } satisfies LockRequest));
    };
    const disconnected = () => {
      setAll([]);
      for (const resolve of waiting.current.values()) resolve(true);
      waiting.current.clear();
    };
    provider.on('disconnect', disconnected);
    provider.on('stateless', onMessage);
    provider.on('synced', hello);
    if (provider.isSynced) hello();
    return () => {
      provider.off('disconnect', disconnected);
      provider.off('stateless', onMessage);
      provider.off('synced', hello);
    };
  }, [provider, notify]);

  // "Still editing" fades on its own; being taken out of an editor stays until dismissed; a question goes once its time
  // is up (it was handed over, or the asker left)
  useEffect(() => {
    const passing = new Set(notices.filter((n) => n.kind === 'declined').map((n) => n.id));
    const timers = passing.size ? [setTimeout(() => setNotices((list) => list.filter((n) => !passing.has(n.id))), 6000)] : [];
    for (const n of notices) {
      if (n.kind !== 'request' || !n.until) continue;
      timers.push(setTimeout(() => setNotices((list) => list.filter((x) => x.id !== n.id)), Math.max(0, n.until - Date.now()) + 3000));
    }
    return () => timers.forEach(clearTimeout);
  }, [notices]);

  const acquire = useCallback(
    (node: string) => {
      if (!provider?.isSynced) return Promise.resolve(true);
      const held = othersRef.current.get(node);
      if (held) {
        notify({ kind: 'denied', node, by: held.name });
        return Promise.resolve(false);
      }
      return new Promise<boolean>((resolve) => {
        waiting.current.set(node, resolve);
        send({ t: 'lock', node });
        touched.current.set(node, Date.now());
        setTimeout(() => {
          if (waiting.current.get(node) !== resolve) return;
          waiting.current.delete(node);
          if (provider.isSynced) send({ t: 'unlock', node });
          resolve(!provider.isSynced);
        }, ANSWER_TIMEOUT);
      });
    },
    [provider, send, notify],
  );

  const release = useCallback(
    (node: string) => {
      touched.current.delete(node);
      waiting.current.get(node)?.(false);
      waiting.current.delete(node);
      send({ t: 'unlock', node });
    },
    [send],
  );

  const touch = useCallback(
    (node: string) => {
      const last = touched.current.get(node) ?? 0;
      if (Date.now() - last < TOUCH_EVERY) return;
      touched.current.set(node, Date.now());
      send({ t: 'touch', node });
    },
    [send],
  );

  const takeover = useCallback(
    (node: string) => {
      asked.current.add(node);
      send({ t: 'takeover', node });
      notify({ kind: 'asked', node, by: othersRef.current.get(node)?.name ?? 'them' });
    },
    [send, notify],
  );

  const answer = useCallback(
    (node: string, releaseIt: boolean) => {
      send({ t: 'answer', node, release: releaseIt });
      setNotices((list) => list.filter((x) => !(x.node === node && x.kind === 'request')));
    },
    [send],
  );

  const breakLock = useCallback(
    (node: string) => {
      asked.current.add(node);
      send({ t: 'break', node });
      send({ t: 'lock', node });
    },
    [send],
  );

  return { others, notices, dismiss, acquire, release, touch, takeover, answer, breakLock };
}
