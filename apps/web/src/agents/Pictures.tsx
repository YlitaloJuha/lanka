// Pictures on comments (pictures in asks): thumbnails under a message and the viewer. Numbered across the thread, as
// the agent sees them; in an ask, pictures from anyone but the asker are context for the agent. PDFs on note comments
// show as file chips that open or download the file.

import { useEffect, useState, type ComponentProps } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Download, FileText, Trash2 } from 'lucide-react';
import { isPdf, type Comment, type CommentFile } from '@lanka/core';
import { api } from '../api.ts';
import { pdfFacts } from './PictureDraft.tsx';
import { Modal, openDialogCount } from '../ui/Modal.tsx';
import { announce } from '../ui/announce.ts';
import { askConfirm } from '../ui/confirm.tsx';
import './agents.css';

/** Markdown has already resolved the image URL, including the proxy for remote pictures. */
export function ReplyImage({ src, alt, title }: ComponentProps<'img'>) {
  const [open, setOpen] = useState(false);
  if (!src || typeof src !== 'string') return alt || null;
  const description = alt || title || '';
  return (
    <>
      <button type="button" className="pic-thumb" aria-label={description ? `Open picture: ${description}` : 'Open picture'} title={title || alt} onClick={(event) => {
        // WebKit leaves clicked buttons unfocused. Give the dialog a return target.
        event.currentTarget.focus({ preventScroll: true });
        setOpen(true);
      }}>
        <img src={src} alt={description} loading="lazy" />
      </button>
      {open && createPortal(
        <Modal title="Picture" onClose={() => setOpen(false)} className="pic-viewer" width={960}>
          <figure className="pic-view">
            <img src={src} alt={description} />
            {description && <figcaption>{description}</figcaption>}
          </figure>
        </Modal>,
        document.body,
      )}
    </>
  );
}

export interface ThreadPicture {
  file: CommentFile;
  n: number;
  of: number;
  commentId: string;
  author: string;
  authorId: string;
  /** In an ask, not from the asker: the agent takes it as context only. */
  context: boolean;
}

/** A thread's pictures in order (PDFs apart); `askerId` (asks only) marks the others' as context. */
export function threadPictures(comments: Comment[], askerId?: string): ThreadPicture[] {
  const pictures = (c: Comment) => (c.files ?? []).filter((f) => !isPdf(f));
  const live = comments.filter((c) => !c.deleted && pictures(c).length);
  const of = live.reduce((n, c) => n + pictures(c).length, 0);
  let n = 0;
  return live.flatMap((c) =>
    pictures(c).map((file) => ({ file, n: ++n, of, commentId: c.id, author: c.authorName, authorId: c.authorId, context: !!askerId && (c.agent || c.authorId !== askerId) })),
  );
}

export const pictureAlt = (p: ThreadPicture) => p.file.alt || `Picture ${p.n} of ${p.of} from ${p.author}`;

const openLabel = (p: ThreadPicture) => `Open picture ${p.n} of ${p.of}${p.file.alt ? `: ${p.file.alt}` : ` from ${p.author}`}${p.context ? ' (context for the agent)' : ''}`;

interface Props {
  canvasId: string;
  /** Every picture in the thread: the viewer moves through all of them. */
  all: ThreadPicture[];
  /** This message's. */
  commentId: string;
  canRemove(p: ThreadPicture): boolean;
  onRemoved(): void;
  /** This message's files, for its PDFs (note comments). */
  files?: CommentFile[];
}

/** One message's thumbnails and PDF chips; a thumbnail opens its viewer, a chip the file. */
export function PictureRow({ canvasId, all, commentId, canRemove, onRemoved, files }: Props) {
  const [open, setOpen] = useState<number>();
  const mine = all.filter((p) => p.commentId === commentId);
  const docs = (files ?? []).filter(isPdf);
  if (!mine.length && !docs.length) return null;
  return (
    <div className="pic-row">
      {docs.map((f) => (
        <a key={f.id} className="pic-file" href={api.commentFileUrl(canvasId, f.id)} target="_blank" rel="noopener noreferrer" download={f.name} aria-label={`Open PDF ${f.name}${f.alt ? `: ${f.alt}` : ''}`} title={f.alt || f.name}>
          <FileText size={20} aria-hidden />
          <span className="pic-file-body">
            <span className="pic-file-name">{f.name}</span>
            <small>{f.alt || pdfFacts(f)}</small>
          </span>
        </a>
      ))}
      {mine.map((p) => (
        <button key={p.file.id} type="button" className="pic-thumb" aria-label={openLabel(p)} title={p.file.alt || p.file.name} onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true });
          setOpen(all.indexOf(p));
        }}>
          <img src={api.commentFileUrl(canvasId, p.file.id)} alt="" loading="lazy" style={{ aspectRatio: `${p.file.width} / ${p.file.height}` }} />
          {p.context && (
            <span className="pic-tag" aria-hidden>
              Context
            </span>
          )}
        </button>
      ))}
      {open !== undefined && all[open] && (
        <PictureViewer
          canvasId={canvasId}
          all={all}
          start={open}
          canRemove={canRemove}
          onClose={() => setOpen(undefined)}
          onRemoved={() => {
            setOpen(undefined);
            onRemoved();
          }}
        />
      )}
    </div>
  );
}

/** Full size, with its description, Previous and Next (← →), Download and Remove. Esc closes. */
export function PictureViewer({ canvasId, all, start, canRemove, onClose, onRemoved }: Omit<Props, 'commentId'> & { start: number; onClose(): void }) {
  const [i, setI] = useState(start);
  const [error, setError] = useState<string>();
  const p = all[Math.min(i, all.length - 1)]!;
  const many = all.length > 1;
  const url = api.commentFileUrl(canvasId, p.file.id);

  useEffect(() => {
    if (!many) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      if (openDialogCount() > 1) return;
      e.preventDefault();
      setI((x) => (x + (e.key === 'ArrowLeft' ? -1 : 1) + all.length) % all.length);
    };
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('keydown', key);
    };
  }, [many, all.length]);

  const go = (d: number) => setI((x) => (x + d + all.length) % all.length);
  const remove = async () => {
    if (!(await askConfirm('Remove this picture? The agent and everyone in the thread lose it.', { ok: 'Remove', danger: true }))) return;
    try {
      await api.deleteCommentFile(canvasId, p.file.id);
      announce('Picture removed');
      onRemoved();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <Modal title={`Picture ${p.n} of ${p.of}`} onClose={onClose} className="pic-viewer" width={960}>
      <figure className="pic-view">
        <img src={url} alt={pictureAlt(p)} width={p.file.width} height={p.file.height} />
        <figcaption>
          {p.file.alt ? <span className="pic-view-alt">{p.file.alt}</span> : <span className="pic-view-none">No description</span>}
          <span className="pic-view-meta">
            From {p.author}
            {p.context && ' · context for the agent'} · {p.file.width} × {p.file.height}
          </span>
        </figcaption>
      </figure>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <footer className="modal-foot pic-view-foot">
        {many && (
          <>
            <button type="button" className="btn small" onClick={() => go(-1)} aria-label="Previous picture" data-autofocus>
              <ChevronLeft size={14} /> Previous
            </button>
            <span className="pic-view-count" aria-live="polite">
              {p.n} of {p.of}
            </span>
            <button type="button" className="btn small" onClick={() => go(1)} aria-label="Next picture">
              Next <ChevronRight size={14} />
            </button>
          </>
        )}
        <span className="foot-start" />
        <a className="btn small" href={url} download={p.file.name}>
          <Download size={14} /> Download
        </a>
        {canRemove(p) && (
          <button type="button" className="btn small danger" onClick={() => void remove()}>
            <Trash2 size={14} /> Remove picture
          </button>
        )}
      </footer>
    </Modal>
  );
}
