// A canvas note: a whole canvas as a note of its own, in the same frosted glass as a shape that holds one. A click goes in;
// editors rename it, point it at another canvas or take it out (a plain note naming it stays).

import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { NodeResizeControl, ResizeControlVariant, type NodeProps } from '@xyflow/react';
import { CircleOff, Ellipsis, LayoutDashboard, Pencil, Replace } from 'lucide-react';
import { CANVAS_NODE_WIDTH, MAX_NODE_WIDTH, MIN_NODE_WIDTH, lensTarget, setNodeCanvas, setNodeTitle, takeOutCanvas, type CanvasEntry, type CanvasOutline, type TextMeta } from '@lanka/core';
import { libraryNow } from '../data/library.ts';
import { useY } from '../collab.ts';
import { RENAME_NODE, useCanvas } from '../editor/canvas-context.ts';
import { enterLens, justMoved } from '../markdown/lens.ts';
import { refreshOutline, useOutlines } from '../markdown/outlines.ts';
import { drawGlass } from '../markdown/trackBadges.ts';
import { RimMeter } from '../ui/RimMeter.tsx';
import { announce } from '../ui/announce.ts';
import { askConfirm } from '../ui/confirm.tsx';
import { usePopover } from '../ui/usePopover.ts';
import type { TextFlowNode } from './types.ts';

/** What a canvas note says of its canvas. */
export function canvasNoteWords(outline: CanvasOutline | undefined, title?: string): string {
  if (outline?.state === 'locked') return "A canvas you can't open";
  if (outline?.state === 'gone') return `${title || 'The canvas'}, in the trash`;
  return title || outline?.title || 'Canvas';
}

export const CanvasNode = memo(function CanvasNode({ id, data, selected }: NodeProps<TextFlowNode>) {
  const { canvasId, doc, readOnly, resizeNode } = useCanvas();
  const node = data.node;
  useY(node);
  const target = lensTarget(node);
  const outline = useOutlines(target ? [target] : []).get(target ?? '');
  const ownTitle = (node.get('text') as TextMeta | undefined)?.title;
  const words = canvasNoteWords(outline, ownTitle);
  const open = !!target && outline?.state !== 'locked' && outline?.state !== 'gone';
  const [renaming, setRenaming] = useState(false);

  useEffect(() => {
    const rename = (e: Event) => (e as CustomEvent<string>).detail === id && !readOnly && setRenaming(true);
    window.addEventListener(RENAME_NODE, rename);
    return () => window.removeEventListener(RENAME_NODE, rename);
  }, [id, readOnly]);

  const goIn = () => {
    if (!open || justMoved()) return;
    enterLens(canvasId, target!, { nodeId: id });
  };

  return (
    <div className={`lk-node lk-canvas-note ${selected ? 'is-selected' : ''} ${open ? '' : 'is-closed'}`}>
      <header className="lk-node-head">
        <LayoutDashboard size={13} className="lk-file-icon" aria-hidden />
        {renaming ? (
          <input
            className="lk-node-title-input bare nodrag nokey"
            autoFocus
            defaultValue={ownTitle ?? ''}
            placeholder={outline?.title || 'Title'}
            aria-label="Canvas note title"
            onBlur={(e) => {
              setRenaming(false);
              setNodeTitle(doc, id, e.currentTarget.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape') {
                e.currentTarget.value = ownTitle ?? '';
                e.currentTarget.blur();
              }
            }}
          />
        ) : (
          <span className="lk-node-title" title={words} onDoubleClick={() => !readOnly && setRenaming(true)}>
            {words}
          </span>
        )}
        <span className="lk-node-meta nodrag">
          {open && outline?.total ? <RimMeter done={outline.done ?? 0} total={outline.total} /> : null}
          {!readOnly && <CanvasNoteMenu id={id} target={target} name={outline?.title || ownTitle || 'A canvas'} onRename={() => setRenaming(true)} />}
        </span>
      </header>
      <div
        className={`lk-canvas-note-glass ${open ? 'nodrag' : ''}`}
        role="button"
        tabIndex={open ? 0 : -1}
        aria-disabled={!open}
        aria-label={open ? `Go into ${words}` : words}
        title={open ? `Go into ${words}` : words}
        onClick={goIn}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            e.stopPropagation();
            goIn();
          }
        }}
      >
        <Glass outline={outline} />
      </div>
      {!readOnly && (
        <NodeResizeControl position="right" variant={ResizeControlVariant.Line} minWidth={MIN_NODE_WIDTH} maxWidth={MAX_NODE_WIDTH} className="lk-resize" onResizeEnd={(_e, p) => resizeNode(id, p.width)} />
      )}
    </div>
  );
});

/** The board's glass, drawn at a fixed size and scaled to the note. */
export function Glass({ outline, width = CANVAS_NODE_WIDTH, height = 180 }: { outline?: CanvasOutline; width?: number; height?: number }) {
  const g = useRef<SVGGElement>(null);
  useLayoutEffect(() => {
    const el = g.current;
    if (!el) return;
    el.replaceChildren();
    drawGlass(el, outline, { x: 0, y: 0, width, height }, 1);
  }, [outline, width, height]);
  return (
    <svg className="cv-glass lk-canvas-note-svg" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden>
      <g ref={g} />
    </svg>
  );
}

function CanvasNoteMenu({ id, target, name, onRename }: { id: string; target?: string; name: string; onRename(): void }) {
  const { canvasId, doc } = useCanvas();
  const [open, setOpen] = useState(false);
  const [choices, setChoices] = useState<CanvasEntry[]>();
  const box = usePopover<HTMLSpanElement>(open, (o) => {
    setOpen(o);
    if (!o) setChoices(undefined);
  });
  const pick = async () => {
    try {
      const { canvases } = libraryNow();
      const here = canvases.find((c) => c.id === canvasId);
      setChoices(canvases.filter((c) => c.id !== canvasId && c.projectId === here?.projectId));
    } catch (e) {
      void askConfirm(`Couldn't list the canvases: ${(e as Error).message}`, { ok: 'OK' });
    }
  };
  return (
    <span className="popover-wrap" ref={box}>
      <button type="button" className="lk-node-more" title="Canvas note" aria-label="Canvas note menu" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Ellipsis size={14} />
      </button>
      {open && (
        <div className="popover lk-node-menu lk-canvas-note-menu" role="menu">
          {choices ? (
            choices.length ? (
              <select
                className="field"
                aria-label="A canvas to show in this note"
                autoFocus
                defaultValue={target}
                onChange={(e) => {
                  setNodeCanvas(doc, id, e.currentTarget.value);
                  refreshOutline(e.currentTarget.value);
                  announce('The note shows another canvas');
                  setOpen(false);
                }}
              >
                {choices.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </select>
            ) : (
              <p className="muted small">No other canvases in this project.</p>
            )
          ) : (
            <>
              <button type="button" className="menu-item" role="menuitem" onClick={() => (setOpen(false), onRename())}>
                <Pencil size={14} />
                <span>Rename</span>
                <span className="menu-kbd">F2</span>
              </button>
              <button type="button" className="menu-item" role="menuitem" onClick={() => void pick()}>
                <Replace size={14} />
                <span>Use a canvas…</span>
              </button>
              <button
                type="button"
                className="menu-item"
                role="menuitem"
                title="A plain note naming the canvas stays; the canvas stays in its project"
                onClick={() => {
                  setOpen(false);
                  takeOutCanvas(doc, id, name);
                  if (target) refreshOutline(target);
                  announce('Taken out: a plain note names the canvas');
                }}
              >
                <CircleOff size={14} />
                <span>Take out</span>
              </button>
            </>
          )}
        </div>
      )}
    </span>
  );
}
