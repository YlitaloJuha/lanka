// A draft keeps its editable marks. Only the flattened picture goes with the chat message.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Check, Circle, Eraser, Highlighter, MoveUpRight, Pencil, Redo2, Square, Trash2, Type, Undo2, ZoomIn, ZoomOut } from 'lucide-react';
import { PICTURES } from '@lanka/core';
import { useModalDialog } from '../ui/Modal.tsx';
import { Loading } from '../ui/Throbber.tsx';
import { drawMark, hitMark, placeText, textSize, type Mark, type Point, type Tool } from './markup.ts';
import type { DraftPicture } from './PictureDraft.tsx';
import './markup.css';

const tools = [
  ['pen', Pencil, 'Pen', 'D', 'Drag to draw'],
  ['highlighter', Highlighter, 'Highlighter', 'H', 'Drag to highlight'],
  ['arrow', MoveUpRight, 'Arrow', 'A', 'Drag toward what you want to point out'],
  ['rectangle', Square, 'Rectangle', 'R', 'Drag from corner to corner'],
  ['ellipse', Circle, 'Ellipse', 'O', 'Drag around an area'],
  ['text', Type, 'Text', 'T', 'Click to place text, then press Enter'],
  ['eraser', Eraser, 'Eraser', 'E', 'Click a mark to remove it'],
] as const;
const colors = { Red: '#ed303b', Orange: '#ff8b21', Yellow: '#ffda27', Green: '#13b46c', Blue: '#2374ef', Black: '#16171b', White: '#ffffff' };
const widths = { Thin: 2, Medium: 4, Thick: 7 };

function point(e: PointerEvent<HTMLCanvasElement>): Point {
  const c = e.currentTarget;
  const r = c.getBoundingClientRect();
  const fraction = (v: number) => Math.max(0, Math.min(1, v));
  return { x: fraction((e.clientX - r.left) / r.width) * c.width, y: fraction((e.clientY - r.top) / r.height) * c.height };
}

function paint(canvas: HTMLCanvasElement, base: HTMLCanvasElement, marks: Mark[], pending?: Mark) {
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(base, 0, 0);
  for (const mark of marks) drawMark(ctx, mark);
  if (pending) drawMark(ctx, pending);
}

async function encode(canvas: HTMLCanvasElement) {
  const blob = (type: string) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.94));
  let image = await blob('image/png');
  if (image && image.size > PICTURES.bytes) image = await blob('image/webp');
  if (!image || image.size > PICTURES.bytes) throw new Error('Could not save this image within the picture size limit.');
  return image;
}

interface Props {
  picture: DraftPicture;
  onCancel(): void;
  onSave(blob: Blob, marks: Mark[]): Promise<void>;
}

export function PictureMarkup({ picture, onCancel, onSave }: Props) {
  const source = picture.markup?.source ?? picture.preview;
  const canvas = useRef<HTMLCanvasElement>(null);
  const [base, setBase] = useState<HTMLCanvasElement>();
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [tool, setTool] = useState<Tool | 'eraser'>('pen');
  const [color, setColor] = useState(colors.Red);
  const [size, setSize] = useState(widths.Medium);
  const [zoom, setZoom] = useState(1);
  const [initial] = useState(() => picture.markup?.marks ?? []);
  const [history, setHistory] = useState({ frames: [initial], index: 0 });
  const marks = history.frames[history.index]!;
  const stroke = useRef<{ id: number; mark: Mark } | undefined>(undefined);
  const [label, setLabel] = useState<{ anchor: Point; text: string }>();
  const width = base ? Math.max(1, size * Math.max(base.width, base.height) / 1040) : size;

  useEffect(() => {
    const img = new Image();
    img.onload = () => {
      const background = document.createElement('canvas');
      const scale = Math.min(1, PICTURES.longEdge / Math.max(img.naturalWidth, img.naturalHeight));
      background.width = Math.max(1, Math.round(img.naturalWidth * scale));
      background.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const ctx = background.getContext('2d');
      if (!ctx) return setError('Cannot open this picture for markup.');
      ctx.drawImage(img, 0, 0, background.width, background.height);
      setBase(background);
    };
    img.onerror = () => setError('Could not load this picture.');
    img.src = source;
    return () => { img.onload = img.onerror = null; };
  }, [source]);

  const textMark = useCallback(() => {
    if (!base || !label?.text.trim()) return;
    return placeText(base.getContext('2d')!, label.anchor, label.text, color, width);
  }, [base, label, color, width]);

  useLayoutEffect(() => {
    if (canvas.current && base) paint(canvas.current, base, marks, textMark() ?? stroke.current?.mark);
  }, [base, marks, textMark]);

  const commit = (next: Mark[]) => {
    setError(undefined);
    setHistory(({ frames, index }) => {
      const before = frames.slice(Math.max(0, index - 99), index + 1);
      return { frames: [...before, next], index: before.length };
    });
  };
  const finishLabel = () => {
    const text = textMark();
    if (text) commit([...marks, text]);
    setLabel(undefined);
  };
  const select = (next: typeof tool) => {
    if (label) finishLabel();
    setTool(next);
  };
  const step = (direction: -1 | 1) => {
    if (label) return setLabel(undefined);
    if (stroke.current) return;
    setHistory(({ frames, index }) => ({ frames, index: Math.max(0, Math.min(frames.length - 1, index + direction)) }));
  };
  const clearStroke = () => {
    stroke.current = undefined;
    if (canvas.current && base) paint(canvas.current, base, marks);
  };
  const dialog = useModalDialog(() => {
    if (saving) return;
    if (stroke.current) clearStroke();
    else if (label) setLabel(undefined);
    else onCancel();
  });

  const begin = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!base || saving || stroke.current || e.button !== 0 || !e.isPrimary) return;
    const c = e.currentTarget;
    c.focus({ preventScroll: true });
    if (label) return finishLabel();
    const p = point(e);
    if (tool === 'text') return setLabel({ anchor: p, text: '' });
    if (tool === 'eraser') {
      const tolerance = 6 * c.width / c.getBoundingClientRect().width;
      const i = marks.findLastIndex((m) => hitMark(c.getContext('2d')!, m, p, tolerance));
      if (i !== -1) commit(marks.toSpliced(i, 1));
      return;
    }
    c.setPointerCapture(e.pointerId);
    stroke.current = { id: e.pointerId, mark: { tool, color, width, points: [p] } };
    paint(c, base, marks, stroke.current.mark);
  };

  const extend = (e: PointerEvent<HTMLCanvasElement>, end = false) => {
    if (!base || stroke.current?.id !== e.pointerId) return;
    const { mark } = stroke.current;
    const free = mark.tool === 'pen' || mark.tool === 'highlighter';
    const p = point(e);
    const prev = mark.points.at(-1)!;
    if (p.x !== prev.x || p.y !== prev.y) mark.points[free ? mark.points.length : 1] = p;
    if (!end) return paint(e.currentTarget, base, marks, mark);
    stroke.current = undefined;
    const start = mark.points[0]!;
    if (free || p.x !== start.x || p.y !== start.y) commit([...marks, mark]);
    else clearStroke();
  };

  const done = async () => {
    const c = canvas.current;
    if (!c || !base || saving || !picture.file || stroke.current) return;
    const text = textMark();
    const next = text ? [...marks, text] : marks;
    if (next === initial) return onCancel();
    if (label) finishLabel();
    setSaving(true);
    setError(undefined);
    try {
      paint(c, base, next);
      await onSave(await encode(c), next);
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  };

  const onKey = (e: KeyboardEvent) => {
    if (saving || e.nativeEvent.isComposing || e.altKey || stroke.current) return;
    const key = e.key.toLowerCase();
    const mod = e.metaKey || e.ctrlKey;
    if (key === 'enter' && mod) void done();
    else if (e.target instanceof HTMLInputElement) {
      if (key !== 'enter') return;
      finishLabel();
      canvas.current?.focus({ preventScroll: true });
    } else if (mod && (key === 'z' || key === 'y')) step(e.shiftKey || key === 'y' ? 1 : -1);
    else {
      const match = !mod && tools.find((t) => t[3].toLowerCase() === key);
      if (!match) return;
      select(match[0]);
    }
    e.preventDefault();
    e.stopPropagation();
  };

  const problem = error || picture.error;
  return (
    <dialog {...dialog} className="modal markup-dialog" aria-label="Mark up picture" onKeyDown={onKey}>
      <header className="markup-header">
        <h2>Mark up picture</h2>
        <span className="markup-file">{picture.name}</span>
        <button type="button" className="btn ghost" onClick={onCancel} disabled={saving}>Cancel</button>
        <button type="button" className="btn primary" data-intent="complete" disabled={saving || !base || !picture.file} onClick={() => void done()}>
          {saving ? <Loading label="Saving…" /> : <><Check size={15} /> Done</>}
        </button>
      </header>
      <div className="markup-bar" inert={saving}>
        <div role="group" aria-label="Drawing tools">
          {tools.map(([id, Icon, name, key]) => (
            <button type="button" className="icon" key={id} title={`${name} (${key})`} aria-label={name} aria-pressed={tool === id} aria-keyshortcuts={key}
              data-autofocus={id === 'pen' || undefined} onClick={() => select(id)}>
              <Icon size={17} />
            </button>
          ))}
        </div>
        <div role="group" aria-label="Color">
          {Object.entries(colors).map(([name, value]) => (
            <button type="button" className="icon markup-color" key={name} aria-label={name} title={name} aria-pressed={value === color}
              onClick={() => { setColor(value); if (tool === 'eraser') setTool('pen'); }}>
              <span style={{ backgroundColor: value }} />
            </button>
          ))}
        </div>
        <div role="group" aria-label="Stroke width">
          {Object.entries(widths).map(([name, value]) => (
            <button type="button" className="icon" key={name} aria-label={name} title={name} aria-pressed={value === size} onClick={() => setSize(value)}>
              <span className="markup-width" style={{ height: value }} />
            </button>
          ))}
        </div>
        <div role="group" aria-label="Edit markup">
          <button type="button" className="icon" aria-label="Undo" title="Undo" disabled={!history.index && !label} onClick={() => step(-1)}><Undo2 size={17} /></button>
          <button type="button" className="icon" aria-label="Redo" title="Redo" disabled={!!label || history.index === history.frames.length - 1} onClick={() => step(1)}><Redo2 size={17} /></button>
          <button type="button" className="icon danger" aria-label="Clear markup" title="Clear markup" disabled={!marks.length && !label}
            onClick={() => { setLabel(undefined); if (marks.length) commit([]); }}><Trash2 size={16} /></button>
        </div>
      </div>
      <div className="markup-stage">
        {base ? (
          <div className="markup-sheet" style={{ width: `calc(min(100cqw, ${100 * base.width / base.height}cqh) * ${zoom})` }}>
            <canvas ref={canvas} width={base.width} height={base.height} tabIndex={0} aria-label="Picture to mark up" data-tool={tool}
              onPointerDown={begin} onPointerMove={(e) => extend(e)} onPointerUp={(e) => extend(e, true)}
              onLostPointerCapture={(e) => { if (stroke.current?.id === e.pointerId) clearStroke(); }} />
            {label && (
              <input autoFocus className="markup-label" aria-label="Text label" placeholder="Text label" maxLength={128}
                value={label.text} onChange={(e) => setLabel({ ...label, text: e.target.value })}
                style={{
                  left: `clamp(0px, ${100 * label.anchor.x / base.width}%, 100% - 190px)`,
                  top: label.anchor.y > base.height / 2 ? `max(0px, ${100 * label.anchor.y / base.height}% - 40px)` :
                    `calc(${100 * (label.anchor.y + textSize(width) * 1.2) / base.height}% + 8px)`,
                }} />
            )}
          </div>
        ) : !problem && <Loading label="Opening picture…" />}
      </div>
      <footer className="markup-footer">
        {problem ? <span className="form-error" role="alert">{problem}</span> :
          <span aria-live="polite">{!picture.file ? 'Uploading…' : tools.find((t) => t[0] === tool)?.[4]}</span>}
        <div role="group" aria-label="Zoom">
          <button type="button" className="icon" aria-label="Zoom out" title="Zoom out" disabled={zoom === 1} onClick={() => setZoom(zoom / 1.5)}><ZoomOut size={16} /></button>
          <button type="button" className="btn small ghost markup-fit" aria-label="Fit picture" title="Fit picture" onClick={() => setZoom(1)}>{zoom === 1 ? 'Fit' : `${Math.round(zoom * 100)}%`}</button>
          <button type="button" className="icon" aria-label="Zoom in" title="Zoom in" disabled={zoom >= 4} onClick={() => setZoom(zoom * 1.5)}><ZoomIn size={16} /></button>
        </div>
      </footer>
    </dialog>
  );
}
