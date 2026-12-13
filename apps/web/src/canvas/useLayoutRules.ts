// The layout rules in the browser (core layout.ts). A move (a drag or arrow keys) previews live: frames latch and the
// reach holds it back; it lands, nudged off whatever it was dropped on, as one undo step. Whatever else changes a note
// (it grows as someone types, a picture loads, someone else moves it, an undo) keeps its place and the loose notes it
// now covers move, soon after; a frame's notes never move among themselves. A canvas that opens with overlaps settles
// once, as one undo step, with a notice; undoing that leaves them.

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type * as Y from 'yjs';
import {
  ORIGIN_LAYOUT,
  applyLayout,
  arrange,
  frameBoxes,
  guessHeight,
  layoutOf,
  overlaps,
  withLayout,
  type Box,
  type Layout,
  type LayoutChange,
  type NodeMap,
  type Point,
} from '@lanka/core';
import { reducedMotion } from '../motion.ts';
import type { TextFlowNode } from './types.ts';

/** What a move would do, drawn while it lasts. */
export interface MovePreview {
  /** Where loose notes in the way go. */
  pushed: Map<string, Point>;
  /** Frames' notes after the move (only frames that change). */
  members: Map<string, string[]>;
  /** The frame the moving notes are in. */
  joined?: string;
  /** The reach holding the move back. */
  held?: Box;
  /** Frames' boxes as the move began: a frame about to go is drawn there. */
  before: Map<string, Box>;
}

interface Session {
  base: Layout;
  before: Map<string, Box>;
  moving: Set<string>;
  lead?: string;
  frames: string[];
}

/** How long notes glide when they make room (the CSS `.is-arranging` transition). */
const GLIDE_MS = 200;

/** Marks the undo step of the settle a canvas gets as it opens. */
const SETTLED = 'lanka:settled';

const NONE: ReadonlySet<string> = new Set();

export function useLayoutRules({
  doc,
  nodesRef,
  nodes,
  groupsTick,
  readOnly,
  ready,
  undo,
  onSettled,
}: {
  doc: Y.Doc;
  nodesRef: RefObject<readonly TextFlowNode[]>;
  /** The notes as drawn: the rules look again whenever they change. */
  nodes: readonly TextFlowNode[];
  groupsTick: unknown;
  readOnly: boolean;
  /** Every note drawn and the canvas synced: overlaps found now are the canvas's own. */
  ready: boolean;
  /** The canvas's undo: the opening settle is marked on it. */
  undo: Y.UndoManager | undefined;
  /** The first settle after opening moved this many notes. */
  onSettled(count: number): void;
}) {
  const [preview, setPreview] = useState<MovePreview>();
  /** Notes that make room glide there (and back), not what is being moved. */
  const [gliding, setGliding] = useState<ReadonlySet<string>>(NONE);
  const session = useRef<Session>(undefined);
  const glideTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  /** Heights as drawn here; a note not drawn yet (just added) gets Lanka's guess. */
  const heights = useCallback(() => {
    const drawn = new Map(nodesRef.current.map((n) => [n.id, n.measured?.height]));
    return (id: string, node: NodeMap) => drawn.get(id) || guessHeight(doc, id, node);
  }, [doc, nodesRef]);

  /** `ids` glide for a moment; `hold` keeps them gliding until the next call (a move under way). */
  const glide = useCallback((ids: Iterable<string>, hold = false) => {
    if (reducedMotion()) return;
    clearTimeout(glideTimer.current);
    setGliding((now) => {
      const next = new Set([...now, ...ids]);
      return next.size === now.size ? now : next;
    });
    if (!hold) glideTimer.current = setTimeout(() => setGliding(NONE), GLIDE_MS + 50);
  }, []);
  useEffect(() => () => clearTimeout(glideTimer.current), []);

  /** Runs `act` on the doc and the rules on what it changed: one undo step. */
  const place = useCallback(<T,>(act: () => T, opts: Pick<LayoutChange, 'lead' | 'frames' | 'latch'> = {}): T => withLayout(doc, heights(), act, opts), [doc, heights]);

  /** A move starts: `moving` notes (a dragged frame's notes too), `lead` the one under the pointer, `frames` dragged by their label. */
  const begin = useCallback(
    (moving: string[], lead?: string, frames: string[] = []) => {
      const base = layoutOf(doc, heights());
      session.current = { base, before: frameBoxes(base), moving: new Set(moving), ...(lead ? { lead } : {}), frames };
    },
    [doc, heights],
  );

  /** The moving notes are where `nodesRef` has them now (plus `more` moving ones): the preview follows. Returns how far the reach holds them back. */
  const track = useCallback(
    (more: string[] = []): { x: number; y: number } | undefined => {
      const s = session.current;
      if (!s) return undefined;
      for (const id of more) s.moving.add(id);
      const now = new Map(nodesRef.current.filter((n) => s.moving.has(n.id)).map((n) => [n.id, n.position]));
      const rects = s.base.rects.map((r) => (now.has(r.id) ? { ...r, x: now.get(r.id)!.x, y: now.get(r.id)!.y } : r));
      const out = arrange({ ...s.base, rects }, { moved: [...s.moving], ...(s.lead ? { lead: s.lead } : {}), frames: s.frames, before: s.before });
      const pushed = new Map(out.points.filter((p) => !s.moving.has(p.id)).map((p) => [p.id, p]));
      glide(pushed.keys(), true);
      setPreview({
        pushed,
        members: new Map(out.frames.map((f) => [f.id, f.members])),
        ...(out.joined ? { joined: out.joined } : {}),
        ...(out.held ? { held: out.held } : {}),
        before: s.before,
      });
      return out.shift;
    },
    [nodesRef, glide],
  );

  /** The move lands: `act` writes the moving notes' places; the rules do the rest, in the same undo step. */
  const end = useCallback(
    (act: () => void) => {
      const s = session.current;
      session.current = undefined;
      setPreview(undefined);
      if (!s) return act();
      glide([]);
      withLayout(doc, heights(), act, { ...(s.lead ? { lead: s.lead } : {}), frames: s.frames });
    },
    [doc, heights, glide],
  );

  const moving = useCallback(() => session.current?.moving, []);

  // Undoing the opening settle brings the overlaps back, and they stay until those notes change again
  const skip = useRef(false);
  useEffect(() => {
    if (!undo) return;
    const popped = ({ stackItem }: { stackItem: { meta: Map<unknown, unknown> } }) => {
      if (stackItem.meta.get(SETTLED)) skip.current = true;
    };
    undo.on('stack-item-popped', popped);
    return () => undo.off('stack-item-popped', popped);
  }, [undo]);

  // Settle around what changed since the last look: those notes keep their place
  const seen = useRef<Map<string, string>>(undefined);
  const busy = nodes.some((n) => n.resizing || n.dragging);
  useEffect(() => {
    if (readOnly || !ready || busy) return;
    const first = !seen.current;
    const timer = setTimeout(() => {
      if (session.current) return;
      const layout = layoutOf(doc, heights());
      const sig = new Map(layout.rects.map((r) => [r.id, `${r.x} ${r.y} ${r.w} ${r.h}`]));
      const prev = seen.current;
      seen.current = sig;
      if (skip.current) {
        skip.current = false;
        return;
      }
      if (!prev && !overlaps(layout)) return;
      if (!prev) {
        const out = arrange(layout);
        if (!out.points.length) return;
        applyLayout(doc, out);
        undo?.undoStack.at(-1)?.meta.set(SETTLED, true);
        onSettled(out.points.length);
        return;
      }
      const kept = layout.rects.filter((r) => prev.get(r.id) !== sig.get(r.id)).map((r) => r.id);
      if (!kept.length) return;
      const out = arrange(layout, { kept, around: true });
      if (!out.points.length) return;
      glide(out.points.map((p) => p.id));
      applyLayout(doc, out, ORIGIN_LAYOUT);
    }, first ? 0 : 120);
    return () => clearTimeout(timer);
  }, [nodes, groupsTick, readOnly, ready, busy, doc, heights, glide, onSettled, undo]);

  return { preview, gliding, place, begin, track, end, moving };
}
