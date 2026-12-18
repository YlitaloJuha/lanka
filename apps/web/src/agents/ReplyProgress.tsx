import { useEffect, useState } from 'react';
import { Terminal } from 'lucide-react';
import type { AgentRunProgress } from '@lanka/core';
import { elapsed } from './ChatTurn.tsx';

/** Only the state changes are announced. A long-running tool can stay quiet for minutes. */
export function ReplyProgress({ picked = false, since, progress }: { picked?: boolean; since?: string; progress?: AgentRunProgress }) {
  const start = Date.parse(progress?.startedAt ?? since ?? '');
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!Number.isFinite(start)) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [start]);
  return (
    <>
      {progress?.activity ? <Terminal size={15} aria-hidden /> : <span className="chat-ring" aria-hidden />}
      <span className="reply-phrase">{progress?.activity ?? (picked || progress ? 'Working' : 'Waiting for agent')}</span>
      {Number.isFinite(start) && <span className="reply-elapsed" aria-hidden>{elapsed(now - start)}</span>}
      {!!progress?.steps.length && (
        <details className="reply-steps">
          <summary>{progress.steps.length} {progress.steps.length === 1 ? 'step' : 'steps'}</summary>
          <ol className="chat-steps-list" aria-label="Activity">
            {progress.steps.map((step, index) => <li key={index}>{step.tool}{step.failed && ' · Failed'}</li>)}
          </ol>
        </details>
      )}
    </>
  );
}
