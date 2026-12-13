import { useEffect, useState } from 'react';
import { Lock, X } from 'lucide-react';
import type { LockNotice, Locks } from './useLocks.ts';

/** Seconds left until `until`, ticking. */
function SecondsLeft({ until }: { until: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const s = Math.max(0, Math.ceil((until - now) / 1000));
  return <> Handing over in {s} s.</>;
}

function text(n: LockNotice, title: string): string {
  switch (n.kind) {
    case 'denied':
      return `${n.by} is editing “${title}”.`;
    case 'asked':
      return `Asked ${n.by} to hand over “${title}”…`;
    case 'request':
      return `${n.from} wants to edit “${title}”.`;
    case 'declined':
      return `${n.by} is still editing “${title}”.`;
    case 'revoked':
      if (n.reason === 'takeover') return `${n.by ?? 'Someone'} took over “${title}”.`;
      if (n.reason === 'break') return `${n.by ?? 'An admin'} unlocked “${title}”.`;
      return `“${title}” was unlocked after 5 minutes without typing.`;
  }
}

/** Lock questions and news: someone is editing, wants to take over, or took over. */
export function LockNotices({ locks, titleOf, admin }: { locks: Locks; titleOf(node: string): string; admin: boolean }) {
  if (!locks.notices.length) return null;
  return (
    <div className="lk-locknotes">
      {locks.notices.map((n) => (
        <div key={n.id} className={`lk-locknote is-${n.kind}`} role={n.kind === 'request' ? 'alertdialog' : 'status'}>
          <Lock size={13} />
          <span>
            {text(n, titleOf(n.node))}
            {n.kind === 'request' && n.until && <SecondsLeft until={n.until} />}
          </span>
          {n.kind === 'denied' && (
            <>
              <button className="btn small" onClick={() => locks.takeover(n.node)}>
                Ask to take over
              </button>
              {admin && (
                <button className="btn small" onClick={() => locks.breakLock(n.node)} title="Close their editor and edit it yourself">
                  Unlock
                </button>
              )}
            </>
          )}
          {n.kind === 'request' && (
            <>
              <button className="btn small primary" onClick={() => locks.answer(n.node, true)}>
                Hand over
              </button>
              <button className="btn small" onClick={() => locks.answer(n.node, false)}>
                Keep editing
              </button>
            </>
          )}
          {n.kind !== 'request' && (
            <button className="icon" title="Dismiss" onClick={() => locks.dismiss(n.id)}>
              <X size={13} />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
