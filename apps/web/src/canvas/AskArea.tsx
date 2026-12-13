// The canvas side of "Ask an agent" (the composer is in the Agents panel): the area an ask is about, picked by dragging,
// taken from the selection or from what the canvas shows, and drawn while composing or when an ask shows it.

import { useEffect, useRef, useState } from 'react';
import { getNodesBounds, useReactFlow, type Node, type XYPosition } from '@xyflow/react';
import { Bot } from 'lucide-react';
import type { CanvasArea } from '@lanka/core';

const PAD = 16;
const isNote = (n: Node) => n.type !== 'frame';

/** The selected nodes' bounds, with a little room. */
export function areaOf(nodes: Node[]): CanvasArea {
  const b = getNodesBounds(nodes);
  return { x: Math.round(b.x - PAD), y: Math.round(b.y - PAD), w: Math.round(b.width + PAD * 2), h: Math.round(b.height + PAD * 2), nodeIds: nodes.filter(isNote).map((n) => n.id) };
}

/** A screen rectangle as a canvas area, with the notes it touches. */
export function areaIn(rf: { screenToFlowPosition(p: XYPosition): XYPosition; getNodes(): Node[] }, r: { left: number; top: number; right: number; bottom: number }): CanvasArea {
  const a = rf.screenToFlowPosition({ x: r.left, y: r.top });
  const b = rf.screenToFlowPosition({ x: r.right, y: r.bottom });
  const inside = rf.getNodes().filter((n) => {
    if (!isNote(n)) return false;
    const w = n.measured?.width ?? n.width ?? 0;
    const h = n.measured?.height ?? n.height ?? 0;
    return n.position.x < b.x && n.position.x + w > a.x && n.position.y < b.y && n.position.y + h > a.y;
  });
  return { x: Math.round(a.x), y: Math.round(a.y), w: Math.round(b.x - a.x), h: Math.round(b.y - a.y), nodeIds: inside.map((n) => n.id) };
}

/** Drag a box over any part of the canvas; notes it touches come along. Esc cancels. */
export function AreaPicker({ onPick, onCancel }: { onPick(area: CanvasArea): void; onCancel(): void }) {
  const rf = useReactFlow();
  const box = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number }>();

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onCancel();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onCancel]);

  const finish = (d: NonNullable<typeof drag>) => {
    setDrag(undefined);
    if (Math.abs(d.x1 - d.x0) < 8 || Math.abs(d.y1 - d.y0) < 8) return;
    onPick(areaIn(rf, { left: Math.min(d.x0, d.x1), top: Math.min(d.y0, d.y1), right: Math.max(d.x0, d.x1), bottom: Math.max(d.y0, d.y1) }));
  };

  const origin = () => box.current!.getBoundingClientRect();
  return (
    <div
      ref={box}
      className="lk-area-picker"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrag({ x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY });
      }}
      onPointerMove={(e) => drag && setDrag({ ...drag, x1: e.clientX, y1: e.clientY })}
      onPointerUp={() => drag && finish(drag)}
    >
      <div className="lk-area-hint">
        <Bot size={14} /> Drag over the part of the canvas to ask about · Esc cancels
        <button className="btn small" onPointerDown={(e) => e.stopPropagation()} onClick={onCancel}>
          Cancel
        </button>
      </div>
      {drag && (
        <div
          className="lk-area-rect"
          style={{
            left: Math.min(drag.x0, drag.x1) - origin().left,
            top: Math.min(drag.y0, drag.y1) - origin().top,
            width: Math.abs(drag.x1 - drag.x0),
            height: Math.abs(drag.y1 - drag.y0),
          }}
        />
      )}
    </div>
  );
}

/** The area of an ask, drawn on the canvas (inside the viewport, so it pans and zooms along). */
export function AreaMark({ area }: { area: CanvasArea }) {
  return <div className="lk-area-mark" style={{ transform: `translate(${area.x}px, ${area.y}px)`, width: area.w, height: area.h }} />;
}
