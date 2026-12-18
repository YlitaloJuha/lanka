// Implement…: a real Claude Code session on a note, a shape or words, in a project with a linked repo. The session works out
// where the code is; the dialog says first what it needs, and Lanka starts it on this computer.

import { useEffect, useState, useSyncExternalStore } from 'react';
import { Hammer } from 'lucide-react';
import { IMPLEMENT_NEEDS, implementPromise, type ImplementBrief } from '@lanka/core';
import { api } from '../api.ts';
import { announce } from '../ui/announce.ts';
import { CopyButton } from '../ui/CopyButton.tsx';
import { Modal } from '../ui/Modal.tsx';
import { Loading } from '../ui/Throbber.tsx';

export interface ImplementTarget {
  canvasId: string;
  nodeId: string;
  /** A shape in the note, `<diagram>:<id>`. */
  shape?: string;
  /** Words picked in the note. */
  words?: string;
}

let open: ImplementTarget | undefined;
const subs = new Set<() => void>();
const show = (t?: ImplementTarget) => {
  open = t;
  for (const f of subs) f();
};
export const openImplement = (t: ImplementTarget) => show(t);

export function ImplementHost() {
  const t = useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => open,
  );
  return t ? <ImplementDialog key={`${t.canvasId}/${t.nodeId}/${t.shape ?? ''}/${t.words ?? ''}`} target={t} onClose={() => show(undefined)} /> : null;
}

function ImplementDialog({ target, onClose }: { target: ImplementTarget; onClose(): void }) {
  const [brief, setBrief] = useState<ImplementBrief>();
  const [error, setError] = useState<string>();
  const [blocked, setBlocked] = useState<string>();
  const [busy, setBusy] = useState(false);
  const { canvasId, nodeId, shape, words } = target;
  const item = { node: nodeId, ...(shape ? { shape } : {}), ...(words ? { words } : {}) };

  useEffect(() => {
    let live = true;
    api.implementBrief(canvasId, item).then(
      (b) => live && setBrief(b),
      (err) => live && setError((err as Error).message),
    );
    // Lanka says at once what's missing
    void api.claudeLocal().then(
      (info) => live && setBlocked(!info.claude ? 'Claude Code isn’t installed on this computer.' : !info.connected ? 'Choose Connect AI in the sidebar and connect Claude Code first.' : undefined),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [canvasId, nodeId, shape, words]); // eslint-disable-line react-hooks/exhaustive-deps

  const start = async () => {
    if (!brief || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await api.claudeLocalImplement({ canvasId, ...item });
      announce('Claude Code is starting in a terminal');
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={brief ? `Implement “${brief.label}”` : 'Implement'} onClose={onClose} width={560}>
      {!brief ? (
        <p className={error ? 'form-error' : 'muted'} role={error ? 'alert' : 'status'}>
          {error ?? <Loading label="Reading…" />}
        </p>
      ) : (
        <div className="stack impl">
          <p className="muted small">
            {brief.repo} on {brief.host}
          </p>
          <p className="impl-needs">{IMPLEMENT_NEEDS}</p>
          <p>{implementPromise(brief.request)}</p>
          <p className="small">
            New branch <code>{brief.branch}</code>
          </p>
          <details className="impl-prompt">
            <summary className="small">The prompt</summary>
            <pre tabIndex={0}>{brief.prompt}</pre>
          </details>
          {(blocked || error) && (
            <p className="form-error small" role="alert">
              {error ?? blocked}
            </p>
          )}
          <div className="row impl-actions">
            <CopyButton text={brief.prompt} label="Copy the prompt" name="Copy the prompt" />
            <span className="spacer" />
            <button type="button" className="btn" onClick={onClose}>
              Cancel
            </button>
            <button type="button" className="btn primary" disabled={busy || !!blocked} data-autofocus onClick={() => void start()}>
              <Hammer size={14} aria-hidden /> {busy ? 'Starting…' : 'Start Claude Code'}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
