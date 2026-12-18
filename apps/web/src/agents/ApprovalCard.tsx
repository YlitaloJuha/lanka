import { useEffect, useState } from 'react';
import { ShieldQuestion } from 'lucide-react';
import type { AgentApproval } from '@lanka/core';
import { api } from '../api.ts';
import { announce } from '../ui/announce.ts';
import { formatClock } from '../ui/dates.ts';

function kind(tool: string) {
  if (tool.startsWith('Lanka: ')) return 'Canvas approval';
  if (['Bash', 'PowerShell', 'Shell'].includes(tool)) return 'Command approval';
  if (['Edit', 'MultiEdit', 'NotebookEdit', 'Write'].includes(tool)) return 'File change approval';
  return tool === 'Read' ? 'File read approval' : 'Permission request';
}

// Render supplied text literally. Name directional overrides and invisible control characters.
export function visibleRequest(text: string) {
  return text.replace(/[\p{Cf}\p{Cc}]/gu, c => c === '\n' || c === '\t' ? c : `⟨U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}⟩`);
}

type Props = { approval: AgentApproval; name: string; chatId: string; count: number; onDone(): void };

/** Pin the next request above the draft, even when the reader is visiting older chapters. */
export function ApprovalCard({ approval, name, chatId, count, onDone }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const decide = async (allow: boolean) => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await api.decideApproval(chatId, approval.id, allow);
      announce(allow ? 'Request approved' : 'Request declined');
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    } finally {
      onDone();
    }
  };
  const tool = visibleRequest(approval.tool);
  const action = new Map([
    ['Lanka: create_canvas', 'Create a canvas'],
    ['Lanka: add_note', 'Add a note'],
    ['Lanka: edit_note', 'Edit a note'],
    ['Lanka: set_item', 'Update an item'],
  ]).get(tool);
  const end = Date.parse(approval.at) + 4 * 60_000;
  const expires = Number.isFinite(end) ? new Date(end).toISOString() : undefined;
  useEffect(() => {
    if (!expires) return;
    const timer = setTimeout(onDone, Math.max(1000, end - Date.now() + 250));
    return () => clearTimeout(timer);
  }, [end, expires, onDone]);
  return (
    <div className="chat-approval" role="group" aria-label={`${name} asks to use ${tool}`} aria-busy={busy}>
      <div className="chat-approval-head">
        <ShieldQuestion size={16} aria-hidden />
        <b>{kind(approval.tool)}</b>
        <span>{name}</span>
        {count > 1 && <span>{count} pending</span>}
      </div>
      <div className="chat-approval-request">
        <b>{action ?? tool}</b>
        {action && <span className="muted"> · {tool}</span>}
        {approval.detail && approval.detail !== '{}' && (
          <pre className="chat-approval-detail" dir="ltr" tabIndex={0}>{visibleRequest(approval.detail)}</pre>
        )}
      </div>
      <div className="chat-approval-actions">
        {expires && <span>Expires at <time dateTime={expires}>{formatClock(expires)}</time></span>}
        <button type="button" className="btn small" disabled={busy} onClick={() => void decide(false)}>Decline</button>
        <button type="button" data-intent="agree" className="btn small primary" disabled={busy} onClick={() => void decide(true)}>Approve once</button>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
    </div>
  );
}
