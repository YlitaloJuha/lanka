import { lazy, Suspense, useEffect, useState } from 'react';
import { newId, type CanvasEntry, type IssueDetail, type LoadIssue } from '@lanka/core';
import { api } from '../api.ts';
import { CopyButton } from '../ui/CopyButton.tsx';
import { Modal } from '../ui/Modal.tsx';
import { Loading } from '../ui/Throbber.tsx';

const JsonEditor = lazy(() => import('../editor/JsonEditor.tsx').then((m) => ({ default: m.JsonEditor })));

/** A canvas that doesn't load: the error, and its canvas.json to fix here. */
export function IssueDialog({ issue, onClose, onFixed }: { issue: LoadIssue; onClose(): void; onFixed(entry: CanvasEntry): void }) {
  const [detail, setDetail] = useState<IssueDetail>();
  const [text, setText] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.issue(issue.folder).then(
      (d) => {
        setDetail(d);
        setText(d.text);
      },
      (e: Error) => setError(e.message),
    );
  }, [issue.folder]);

  const save = async () => {
    setBusy(true);
    setError(undefined);
    try {
      const r = await api.fixIssue(issue.folder, text);
      if (r.ok) onFixed(r.entry);
      else setError(r.line ? `${r.error} (line ${r.line})` : r.error);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const giveNewId = () => {
    try {
      const raw = JSON.parse(text) as Record<string, unknown>;
      setText(JSON.stringify({ ...raw, id: newId() }, null, 2));
    } catch {
      setError('Fix the JSON first, then give it a new id.');
    }
  };

  return (
    <Modal title={`“${issue.folder}” doesn't load`} onClose={onClose} width={780}>
      <div className="issue-dialog">
        <p className="issue-error">{issue.message}</p>
        {issue.duplicateOf && (
          <p className="muted small">
            Two folders have the same canvas id. Give this one a new id, and both load. “{issue.duplicateOf}” stays as it is.
          </p>
        )}
        {!detail && <p className="muted">{error ?? <Loading />}</p>}
        {detail && (
          <>
            <div className="h-row">
              <code className="h-path">{detail.path}</code>
              <CopyButton text={detail.path} />
            </div>
            <Suspense fallback={<div className="json-editor muted pad"><Loading label="Loading editor…" /></div>}>
              <JsonEditor value={text} onChange={setText} />
            </Suspense>
            {error && <p className="form-error" role="alert">{error}</p>}
            <div className="issue-actions">
              {issue.duplicateOf && (
                <button className="btn" onClick={giveNewId}>
                  Give it a new id
                </button>
              )}
              <span className="spacer" />
              <button className="btn" onClick={onClose}>
                Cancel
              </button>
              <button className="btn primary" onClick={save} disabled={busy}>
                Save and load
              </button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
