// Adding pictures to an ask or a reply: paste, drop, Add picture, and Picture ▾ (the focus, or what's on screen,
// drawn in the browser); note comments take PDFs too (Attach). Each uploads at once with the progress note; Send waits
// for them. Limits are checked first.

import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, FileText, ImagePlus, Monitor, Paperclip, Pencil, ScanSearch, X } from 'lucide-react';
import { PDF_MIME, PICTURES, isPdf, type CanvasArea, type CommentFile, type DocFile } from '@lanka/core';
import { api } from '../api.ts';
import { announce } from '../ui/announce.ts';
import { usePopover } from '../ui/usePopover.ts';
import { areaInView, canvasShown, drawArea } from './asks.ts';
import { PictureMarkup } from './PictureMarkup.tsx';
import type { Mark } from './markup.ts';

export interface DraftPicture {
  key: string;
  name: string;
  /** A local copy to show while it uploads (none for a PDF). */
  preview: string;
  /** Retain the original for further edits until send or removal. */
  markup?: { source: string; marks: Mark[] };
  pdf?: boolean;
  file?: DocFile;
  error?: string;
  alt: string;
  /** Pictures belong to the canvas they went up on: elsewhere they wait, out of sight. */
  canvas?: string;
}

const TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const MB = PICTURES.bytes / 1e6;
export const PICTURE_LIMITS = `PNG, JPEG, WebP or GIF up to ${MB} MB. ${PICTURES.perMessage} per message, ${PICTURES.perThread} per ask.`;
export const FILE_LIMITS = `Pictures (PNG, JPEG, WebP or GIF) up to ${MB} MB and PDFs up to ${PICTURES.pdfBytes / 1e6} MB. ${PICTURES.perMessage} per comment, ${PICTURES.perThread} per thread.`;
const isPdfFile = (b: Blob, name: string) => b.type === PDF_MIME || (!b.type && /\.pdf$/i.test(name));
const sizeOf = (bytes: number) => (bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} kB`);
/** A PDF's facts for a chip or card: pages and size. */
export const pdfFacts = (f: CommentFile) => [f.pages && `${f.pages} ${f.pages === 1 ? 'page' : 'pages'}`, sizeOf(f.bytes)].filter(Boolean).join(' · ');

/** Picture drafts kept by key while their composer is away (its window moved to another side, or closed). */
const kept = new Map<string, DraftPicture[]>();

function releasePicture(d: DraftPicture) {
  if (d.preview) URL.revokeObjectURL(d.preview);
  if (d.markup) URL.revokeObjectURL(d.markup.source);
}

/** The pictures waiting to go with the next message; `inThread` counts the ones the thread already has; `keep`
 *  keeps them (uploads finishing meanwhile too) for the next composer with the same key; `pdf`: PDFs too (comments). */
export function usePictureDraft(canvasId: string | undefined, inThread: number, keep?: string, pdf = false) {
  const [all, setShown] = useState<DraftPicture[]>(() => (keep && kept.get(keep)) || []);
  const list = all.filter((d) => !d.canvas || d.canvas === canvasId);
  const [refused, setRefused] = useState<string>();
  const [dragging, setDragging] = useState(false);
  const live = useRef(all);
  const mounted = useRef(true);
  const setList = (v: DraftPicture[] | ((l: DraftPicture[]) => DraftPicture[])) => {
    const next = typeof v === 'function' ? v(live.current) : v;
    live.current = next;
    if (keep) {
      if (next.length) kept.set(keep, next);
      else kept.delete(keep);
    }
    if (mounted.current) setShown(next);
  };

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (!keep) live.current.forEach(releasePicture);
    };
  }, [keep]);

  const add = (items: { blob: Blob; name: string; alt?: string }[]) => {
    if (!items.length) return;
    if (!canvasId) {
      const why = 'Open a canvas to add a picture';
      setRefused(why);
      announce(why);
      return;
    }
    const no: string[] = [];
    let count = live.current.filter((d) => d.canvas === canvasId).length;
    for (const it of items) {
      const isDoc = pdf && isPdfFile(it.blob, it.name);
      if (!isDoc && !TYPES.includes(it.blob.type)) {
        no.push(
          /hei[cf]/i.test(`${it.blob.type} ${it.name}`)
            ? `${it.name}: HEIC can't be used; send it as JPEG or a screenshot`
            : `${it.name}: ${pdf ? 'attach PNG, JPEG, WebP, GIF or PDF' : 'pictures can be PNG, JPEG, WebP or GIF'}`,
        );
        continue;
      }
      if (it.blob.size > (isDoc ? PICTURES.pdfBytes : PICTURES.bytes)) {
        no.push(`${it.name}: over ${isDoc ? PICTURES.pdfBytes / 1e6 : MB} MB`);
        continue;
      }
      if (inThread + count >= PICTURES.perThread) {
        no.push(pdf ? `A thread holds at most ${PICTURES.perThread} pictures and PDFs` : `An ask holds at most ${PICTURES.perThread} pictures`);
        break;
      }
      if (count >= PICTURES.perMessage) {
        no.push(`At most ${PICTURES.perMessage} ${pdf ? 'files' : 'pictures'} per message`);
        break;
      }
      count++;
      const key = `${Date.now()}:${Math.random()}`;
      const draft: DraftPicture = { key, name: it.name, preview: isDoc ? '' : URL.createObjectURL(it.blob), alt: it.alt ?? '', canvas: canvasId, ...(isDoc ? { pdf: true } : {}) };
      setList((l) => [...l, draft]);
      api.uploadCommentFile(canvasId, it.blob, it.name).then(
        (file) => {
          setList((l) => l.map((d) => (d.key === key ? { ...d, file } : d)));
          announce(isDoc ? 'PDF added' : 'Picture added');
        },
        (e: Error) => setList((l) => l.map((d) => (d.key === key ? { ...d, error: e.message } : d))),
      );
    }
    setRefused(no.length ? no.join('. ') : undefined);
    if (no.length) announce(no.join('. '));
  };

  const replace = async (draft: DraftPicture, blob: Blob, marks: Mark[]) => {
    const { canvas, file: old } = draft;
    if (!canvas || !old || draft.pdf) throw new Error('The picture is not ready.');
    const name = draft.name.replace(/\.[^.]*$/, '') + (blob.type === 'image/webp' ? '.webp' : '.png');
    const file = await api.uploadCommentFile(canvas, blob, name);
    if (!mounted.current || !live.current.some((d) => d.key === draft.key && d.file?.id === old.id)) {
      void api.deleteCommentFile(canvas, file.id).catch(() => {});
      throw new Error('The draft changed. Open the picture again.');
    }
    const markup = { source: draft.markup?.source ?? draft.preview, marks };
    const preview = URL.createObjectURL(blob);
    setList((l) => l.map((d) => d.key === draft.key ? { ...d, preview, markup, file } : d));
    if (draft.markup) URL.revokeObjectURL(draft.preview);
    void api.deleteCommentFile(canvas, old.id).catch(() => {});
    announce('Picture updated');
  };

  const remove = (key: string) => {
    const d = live.current.find((x) => x.key === key);
    if (!d) return;
    releasePicture(d);
    setList((l) => l.filter((x) => x.key !== key));
    // Unsent: Lanka would sweep it after a day anyway
    if (d.file && (d.canvas ?? canvasId)) void api.deleteCommentFile((d.canvas ?? canvasId)!, d.file.id).catch(() => {});
    setRefused(undefined);
    announce(d.pdf ? 'PDF removed' : 'Picture removed');
  };

  /** After sending: the pictures belong to the message now. Ones added meanwhile stay for the next. */
  const sent = (ids?: string[]) => {
    const gone = live.current.filter((d) => !ids || (d.file && ids.includes(d.file.id)));
    gone.forEach(releasePicture);
    setList((l) => l.filter((d) => !gone.includes(d)));
    setRefused(undefined);
  };

  const ready = list.filter((d) => d.file);
  return {
    pdf,
    list,
    refused,
    dragging,
    uploading: list.some((d) => !d.file && !d.error),
    files: ready.map((d) => ({ id: d.file!.id, ...(d.alt.trim() ? { alt: d.alt.trim() } : {}) })),
    /** The same, whole, for a comment written straight into its doc. */
    docFiles: ready.map((d) => ({ ...d.file!, ...(d.alt.trim() ? { alt: d.alt.trim() } : {}) })),
    add,
    replace,
    remove,
    sent,
    describe: (key: string, alt: string) => setList((l) => l.map((d) => (d.key === key ? { ...d, alt } : d))),
    /** A picture that couldn't be made (drawing the canvas failed). */
    fail: (why: string) => {
      setRefused(why);
      announce(why);
    },
    onPaste: (e: ClipboardEvent) => {
      const files = [...e.clipboardData.files];
      if (!files.length) return;
      e.preventDefault();
      add(files.map((f) => ({ blob: f, name: f.name || 'pasted.png' })));
    },
    drop: {
      onDragOver: (e: DragEvent) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        setDragging(true);
      },
      onDragLeave: (e: DragEvent) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      },
      onDrop: (e: DragEvent) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        setDragging(false);
        add([...e.dataTransfer.files].map((f) => ({ blob: f, name: f.name })));
      },
    },
  };
}

export type PictureDraft = ReturnType<typeof usePictureDraft>;

/** Add picture (a file picker) and Picture ▾ (draws part of the open canvas). */
export function PictureButtons({ draft, canvasId, focus, canDraw }: { draft: PictureDraft; canvasId: string; focus?: CanvasArea; canDraw: boolean }) {
  // The menu opens upwards in a portal: the window around the composer clips
  const [at, setAt] = useState<{ bottom: number; left: number; shown: boolean }>();
  const [busy, setBusy] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const box = usePopover(!!at, (o) => !o && setAt(undefined), menu);
  const input = useRef<HTMLInputElement>(null);

  const draw = async (which: 'focus' | 'screen') => {
    const area = which === 'focus' ? focus : areaInView(canvasId);
    if (!area) return;
    setBusy(true);
    try {
      const blob = await drawArea(canvasId, area);
      const notes = area.nodeIds.length === 1 ? '1 note' : `${area.nodeIds.length} notes`;
      draft.add([{ blob, name: which === 'focus' ? 'focus.png' : 'on-screen.png', alt: which === 'focus' ? `The focus on the canvas (${notes})` : `The canvas as it showed on screen (${notes})` }]);
      setAt(undefined);
    } catch (e) {
      draft.fail((e as Error).message);
      setAt(undefined);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button type="button" className="btn small" onClick={() => input.current?.click()} title={`Add a picture, or paste or drop one. ${PICTURE_LIMITS}`}>
        <ImagePlus size={13} /> Add picture
      </button>
      <input
        ref={input}
        type="file"
        accept={TYPES.join(',')}
        multiple
        hidden
        onChange={(e) => {
          draft.add([...(e.target.files ?? [])].map((f) => ({ blob: f, name: f.name })));
          e.target.value = '';
        }}
      />
      <div className="popover-wrap" ref={box}>
        <button
          type="button"
          className="btn small"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setAt((now) => (now ? undefined : { bottom: window.innerHeight - r.top + 6, left: r.left, shown: canvasShown(canvasId) }));
          }}
          aria-expanded={!!at}
          aria-haspopup="menu"
          disabled={!canDraw}
          title={canDraw ? 'A picture of part of the canvas' : 'Open the canvas first'}
        >
          Picture <ChevronDown size={12} />
        </button>
        {at &&
          createPortal(
            <div ref={menu} className="popover pic-pop" role="menu" aria-label="Picture of the canvas" style={{ bottom: at.bottom, left: at.left }}>
              <button className="menu-item" role="menuitem" disabled={!focus || !at.shown || busy} onClick={() => void draw('focus')}>
                <ScanSearch size={14} /> The focus
              </button>
              <button className="menu-item" role="menuitem" disabled={!at.shown || busy} onClick={() => void draw('screen')}>
                <Monitor size={14} /> What's on screen
              </button>
              <p className="popover-note">
                {busy ? 'Drawing…' : !at.shown ? 'Show the canvas to draw it: make this window smaller.' : focus ? 'Drawn as the canvas looks now.' : 'Mark a focus to draw just that part.'}
              </p>
              <p className="popover-note">{PICTURE_LIMITS}</p>
            </div>,
            document.body,
          )}
      </div>
    </>
  );
}

/** Attach (a file picker for pictures and PDFs): note comments. */
export function AttachButton({ draft }: { draft: PictureDraft }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" className="btn small" onClick={() => input.current?.click()} title={`Attach pictures or PDFs, or paste or drop them. ${FILE_LIMITS}`}>
        <Paperclip size={13} /> Attach
      </button>
      <input
        ref={input}
        type="file"
        accept={[...TYPES, PDF_MIME].join(',')}
        multiple
        hidden
        aria-label="Attach pictures or PDFs"
        onChange={(e) => {
          draft.add([...(e.target.files ?? [])].map((f) => ({ blob: f, name: f.name })));
          e.target.value = '';
        }}
      />
    </>
  );
}

/** The waiting pictures and PDFs: a thumbnail (or a PDF icon), an optional description and × for each. */
export function PictureChips({ draft, note = 'Pictures go to your agent with your message', markup }: { draft: PictureDraft; note?: string; markup?: boolean }) {
  const [editing, setEditing] = useState<string>();
  const picture = editing && draft.list.find((d) => d.key === editing);
  if (!draft.list.length && !draft.refused) return null;
  return (
    <div className="pic-drafts">
      {draft.refused && (
        <p className="form-error small" role="alert">
          {draft.refused}
        </p>
      )}
      {draft.list.length > 0 && (
        <>
          <ul className="pic-draft-list" aria-label={draft.pdf ? 'Files to send' : 'Pictures to send'}>
            {draft.list.map((d, i) => (
              <li key={d.key} className={`pic-draft ${d.error ? 'is-error' : ''} ${d.pdf ? 'is-pdf' : ''}`}>
                {d.pdf ? (
                  <span className="pic-draft-icon" aria-hidden>
                    <FileText size={22} />
                  </span>
                ) : markup !== undefined ? (
                  <button type="button" className="pic-markup-open" aria-label={`Mark up picture ${i + 1}`} title="Mark up picture" aria-haspopup="dialog"
                    disabled={!markup || !!d.error} onClick={(event) => {
                      event.currentTarget.focus({ preventScroll: true });
                      setEditing(d.key);
                    }}>
                    <img src={d.preview} alt="" />
                    <span><Pencil size={12} aria-hidden /></span>
                  </button>
                ) : (
                  <img src={d.preview} alt="" />
                )}
                <span className="pic-draft-body">
                  <input
                    value={d.alt}
                    maxLength={PICTURES.alt}
                    placeholder="Describe it (optional)"
                    aria-label={`Description of ${d.pdf ? `PDF ${d.name}` : `picture ${i + 1}`}, for screen readers and ${draft.pdf ? 'agents' : 'the agent'}`}
                    onChange={(e) => draft.describe(d.key, e.target.value)}
                  />
                  <small role={d.error ? 'alert' : undefined}>
                    {d.error ?? (!d.file ? 'Uploading…' : isPdf(d.file) ? `${d.file.name} · ${pdfFacts(d.file)}` : `${d.file.width} × ${d.file.height}`)}
                  </small>
                </span>
                <button type="button" className="icon" aria-label={`Remove ${d.pdf ? `PDF ${d.name}` : `picture ${i + 1}`}`} title="Remove" onClick={() => draft.remove(d.key)}>
                  <X size={13} />
                </button>
              </li>
            ))}
          </ul>
          {picture && createPortal(
            <PictureMarkup key={picture.key} picture={picture} onCancel={() => setEditing(undefined)} onSave={async (blob, marks) => {
              await draft.replace(picture, blob, marks);
              setEditing(undefined);
            }} />,
            document.body,
          )}
          <p className="pic-drafts-note">
            {note} · {draft.list.length} of {PICTURES.perMessage}
          </p>
        </>
      )}
    </div>
  );
}
