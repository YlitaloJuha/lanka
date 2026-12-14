// The canvas's view controls, a slim column at its bottom left: zoom (+, the percentage fits, −), snap to grid and the
// angle unit.

import { useEffect, useMemo, useRef, useState } from 'react';
import { getViewportForBounds, useReactFlow, useReactFlowStoreApi, useOptionsStore, useViewportStore } from '@xyflow/react';
import { BookOpen, ChevronLeft, ChevronRight, Grid3x3, ListChecks, Minus, Plus, Presentation, X } from 'lucide-react';
import { boundingBox, MAX_GAP, type groupsMap, type GroupManifest } from '@lanka/core';
import { motionMs } from '../motion.ts';
import { ShellPortal } from '../shell/context.tsx';
import type { FlowNode, TextFlowNode } from './types.ts';
import { CanvasPresentation } from './CanvasPresentation.tsx';

/** Screen pixels for the toolbar, frame titles and zoom controls. */
export const FIT_PADDING = { top: 88, bottom: 28, left: 64, right: 24 };

/** Show the layout, a reachable gap at either end and one screen of working room.
 * A larger map can zoom farther out. Nothing is written to the shared canvas. */
export function useZoomLimit(nodes: FlowNode[], ready: boolean, moving: boolean) {
  const rf = useReactFlow();
  const width = useViewportStore((s) => s.width);
  const height = useViewportStore((s) => s.height);
  const bounds = useMemo(() => boundingBox(nodes.map((n) => ({
    id: n.id, ...n.position, w: n.measured?.width ?? n.width ?? 0, h: n.measured?.height ?? n.height ?? 0,
  }))), [nodes]);
  const w = Math.max(1, width - FIT_PADDING.left - FIT_PADDING.right);
  const h = Math.max(1, height - FIT_PADDING.top - FIT_PADDING.bottom);
  const limit = width && height
    ? Math.min(w / (w + (bounds?.w ?? 0) + 2 * MAX_GAP), h / (h + (bounds?.h ?? 0) + 2 * MAX_GAP))
    : Number.EPSILON;
  // React Flow applies a new minimum to future gestures only. Recover an old saved view or
  // a map that shrank on deletion, but never move the camera from under a dragged note.
  const below = useViewportStore((s) => s.transform[2] < limit - 1e-8);
  useEffect(() => {
    if (!ready || !below || moving) return;
    if (!bounds) {
      void rf.zoomTo(limit);
      return;
    }
    void rf.setViewport({
      x: FIT_PADDING.left + w / 2 - (bounds.x + bounds.w / 2) * limit,
      y: FIT_PADDING.top + h / 2 - (bounds.y + bounds.h / 2) * limit,
      zoom: limit,
    });
  }, [ready, below, moving, bounds, w, h, limit, rf]);
  return limit;
}

/** Walk the live notes in Find order, finishing each frame before starting the next. */
export function ReadingControls({ title, nodes, groups, selected, focused, read, back, status, toggleStatus }: {
  title: string;
  nodes: TextFlowNode[];
  groups: ReturnType<typeof groupsMap>;
  selected?: string;
  focused?: string;
  read(id: string): void;
  back(): void;
  status: boolean;
  toggleStatus(): void;
}) {
  const [presenting, setPresenting] = useState(false);
  const tools = !focused && (
    <ShellPortal slot="actions">
      <button className="btn small ghost lk-status-toggle" aria-pressed={status} data-tour="status" aria-label="Engineering status" title="Engineering status, blockers and checks" onClick={toggleStatus}>
        <ListChecks size={15} aria-hidden /> <span>Status</span>
      </button>
      <button className="btn small ghost" onClick={() => read(selected ?? nodes.reduce((a, b) => readingOrder(a, b) <= 0 ? a : b).id)} data-tour="read" aria-label="Read canvas" title="Read the canvas, starting at the selected note">
        <BookOpen size={14} aria-hidden /> Read
      </button>
      {nodes.some((n) => n.type === 'text') && (
        <button className="icon" onClick={(e) => {
          e.currentTarget.focus({ preventScroll: true });
          setPresenting(true);
        }} aria-label="Present canvas" title="Present canvas">
          <Presentation size={16} aria-hidden />
        </button>
      )}
    </ShellPortal>
  );
  if (!focused && !presenting) return tools;
  const byMember = new Map<string, GroupManifest>();
  groups.forEach((g) => g.memberIDs.forEach((id) => byMember.set(id, g)));
  const sections = new Map<GroupManifest | string, TextFlowNode[]>();
  for (const n of [...nodes].sort(readingOrder)) {
    const key = byMember.get(n.id) ?? n.id;
    const section = sections.get(key);
    if (section) section.push(n);
    else sections.set(key, [n]);
  }
  const ordered = [...sections.values()].flat();
  if (presenting) return (
    <>
      {tools}
      <CanvasPresentation title={title} notes={ordered.filter((n) => n.type === 'text')} groups={byMember} start={selected} close={() => setPresenting(false)} />
    </>
  );
  const index = ordered.findIndex((n) => n.id === focused);
  if (index < 0) return null;
  const section = focused && byMember.get(focused)?.title;
  return (
    <div className="lk-toolbar lk-reading" role="group" aria-label="Reading controls">
      <button className="lk-tool lk-reading-exit" onClick={back} data-tour="read" aria-label="Exit reading" aria-keyshortcuts="Escape" title="Exit reading and return to the canvas (Esc)">
        <X size={15} aria-hidden /> Exit reading <kbd aria-hidden>Esc</kbd>
      </button>
      <span className="lk-sep" />
      <button className="lk-tool icon-only" disabled={!index} aria-label="Previous note" title="Previous note" onClick={() => read(ordered[index - 1]!.id)}>
        <ChevronLeft size={16} aria-hidden />
      </button>
      <span className="lk-reading-position" aria-live="polite">
        {section && <strong>{section}</strong>} {index + 1} of {ordered.length}
      </span>
      <button className="lk-tool icon-only" disabled={index === ordered.length - 1} aria-label="Next note" title="Next note" onClick={() => read(ordered[index + 1]!.id)}>
        <ChevronRight size={16} aria-hidden />
      </button>
    </div>
  );
}

export const readingOrder = (a: TextFlowNode, b: TextFlowNode) => a.position.y - b.position.y || a.position.x - b.position.x;

interface Props {
  snapOn: boolean;
  onToggleSnap(): void;
  degrees: boolean;
  onToggleDegrees(): void;
  /** Viewers see the zoom only. */
  readOnly: boolean;
}

/** Fit a subset or the whole canvas, without zooming past 100%. */
export function useFitCanvas() {
  const rf = useReactFlow();
  const flow = useReactFlowStoreApi();
  return (ids?: string[]) => {
    const { width, height } = flow.viewportStore.getState();
    const { minZoom } = flow.optionsStore.getState();
    const nodes = ids ?? rf.getNodes();
    if (!width || !height || !nodes.length) return;
    const b = rf.getNodesBounds(nodes);
    if (!b.width || !b.height) return;
    void rf.setViewport(getViewportForBounds(b, width, height, minZoom, 1, FIT_PADDING), { duration: motionMs(300) });
  };
}

export function CanvasView(p: Props) {
  const rf = useReactFlow();
  const zoom = useViewportStore((s) => s.transform[2]);
  const flow = useReactFlowStoreApi();
  const atLimit = zoom <= useOptionsStore((s) => s.minZoom) + 1e-8;
  const pending = useRef<{ zoom: number } | null>(null);
  const fitCanvas = useFitCanvas();
  const fit = () => {
    pending.current = null;
    fitCanvas();
  };
  // Rapid clicks step from the previous destination, even halfway through its animation.
  const step = (by: number) => {
    const { minZoom, maxZoom } = flow.optionsStore.getState();
    const from = pending.current?.zoom ?? rf.getZoom();
    const target = { zoom: Math.min(maxZoom, Math.max(minZoom, Math.round(from * 10) / 10 + by)) };
    pending.current = target;
    void rf.zoomTo(target.zoom, { duration: motionMs(160) }).then(() => {
      if (pending.current === target) pending.current = null;
    });
  };
  return (
    <div className="lk-view" role="toolbar" aria-label="Canvas view" aria-orientation="vertical" data-tour="view">
      <button className="lk-view-btn" onClick={() => step(0.1)} title="Zoom in" aria-label="Zoom in">
        <Plus size={14} />
      </button>
      <button className="lk-view-btn lk-view-zoom" onClick={fit} title="Zoom: click to fit the canvas">
        {zoom < 0.01 ? '<1' : Math.round(zoom * 100)}%
      </button>
      <button className="lk-view-btn" disabled={atLimit} onClick={() => step(-0.1)} title="Zoom out" aria-label="Zoom out">
        <Minus size={14} />
      </button>
      {!p.readOnly && (
        <>
          <span className="lk-view-sep" aria-hidden />
          <button className={`lk-view-btn ${p.snapOn ? 'is-on' : ''}`} onClick={p.onToggleSnap} title={`Snap to grid: ${p.snapOn ? 'on' : 'off'}`} aria-label="Snap to grid" aria-pressed={p.snapOn}>
            <Grid3x3 size={14} />
          </button>
          <button className="lk-view-btn lk-view-unit" onClick={p.onToggleDegrees} title="Angle unit for sin, cos, tan and their inverses">
            {p.degrees ? 'deg' : 'rad'}
          </button>
        </>
      )}
    </div>
  );
}
