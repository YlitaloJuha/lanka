// Recently deleted on a canvas (notes and files, kept 30 days), from the Changes tab's ⋯ menu (ChangesWindow.tsx).

import { useCallback, useEffect, useState } from 'react';
import { FileText, Image, Paperclip, RotateCcw } from 'lucide-react';
import type { HocuspocusProvider } from '@hocuspocus/provider';
import { FILE_NODE, type DeletedNote, type TrashedFile } from '@lanka/core';
import { api } from '../api.ts';
import { relativeTime } from '../ui/dates.ts';
import { Loading } from '../ui/Throbber.tsx';
import { When } from '../ui/Detail.tsx';

interface Props {
  canvasId: string;
  provider?: HocuspocusProvider;
  readOnly: boolean;
  openNode(id: string): void;
}

// --- Deleted notes (kept 30 days) ---

export function DeletedTab({ canvasId, provider, readOnly, openNode }: Props) {
  const [notes, setNotes] = useState<DeletedNote[]>();
  const [files, setFiles] = useState<TrashedFile[]>([]);
  const [error, setError] = useState<string>();
  const load = useCallback(
    () =>
      api.deletedNotes(canvasId).then(
        (r) => {
          setNotes(r.notes);
          setFiles(r.files);
        },
        (e: Error) => setError(e.message),
      ),
    [canvasId],
  );
  useEffect(() => {
    void load();
    if (!provider) return;
    // The server says when a save put notes here
    const onMessage = ({ payload }: { payload: string }) => {
      try {
        if ((JSON.parse(payload) as { t?: string }).t === 'deleted') void load();
      } catch {
        // not ours
      }
    };
    provider.on('stateless', onMessage);
    return () => {
      provider.off('stateless', onMessage);
    };
  }, [load, provider]);

  const run = async (fn: () => Promise<unknown>) => {
    setError(undefined);
    try {
      await fn();
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const restore = (n: DeletedNote) =>
    run(async () => {
      await api.restoreNote(canvasId, n.nodeId);
      setTimeout(() => openNode(n.nodeId), 300);
    });

  if (!notes) return <p className="lk-panel-empty">{error ?? <Loading />}</p>;
  if (notes.length === 0 && files.length === 0) return <p className="lk-panel-empty">Nothing deleted in the last 30 days.</p>;
  return (
    <section className="lk-media">
      {error && <p className="form-error" role="alert">{error}</p>}
      <ul className="lk-media-list">
        {notes.map((n) => (
          <li key={n.nodeId} className="lk-deleted-row">
            <span className="lk-media-thumb">{n.type === FILE_NODE ? <Image size={15} /> : <FileText size={15} />}</span>
            <span className="lk-media-text">
              <b>{n.title || 'Untitled'}</b>
              <small>
                {n.by ? `${n.by} · ` : ''}
                <When at={n.at} what="Added" tabbable={false} />
                {n.preview && n.preview !== n.title ? ` · ${n.preview}` : ''}
              </small>
            </span>
            {!readOnly && (
              <button className="btn small" onClick={() => void restore(n)} title="Put it back where it was">
                <RotateCcw size={13} /> Restore
              </button>
            )}
          </li>
        ))}
        {files.map((f) => (
          <li key={f.name} className="lk-deleted-row">
            <span className="lk-media-thumb">
              <Paperclip size={15} />
            </span>
            <span className="lk-media-text">
              <b>{f.name}</b>
              <small>File taken off the canvas · {relativeTime(f.at)}</small>
            </span>
            {!readOnly && (
              <button className="btn small" onClick={() => void run(() => api.restoreFile(canvasId, f.name))} title="Put it back on the canvas as a file">
                <RotateCcw size={13} /> Restore
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
