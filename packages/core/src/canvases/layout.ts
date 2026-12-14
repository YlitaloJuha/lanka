// The canvas's layout rules, the same in browsers and on the server. A placed note (moved or new) or a frame moved whole
// takes the least nudge off what it lands on; nothing else moves for it. A note that grows keeps its place and the loose
// notes it covers move down their column. A moved note lands within MAX_GAP of the rest. A note moved into a frame joins
// it, and out of its frame leaves it (a frame left empty goes). Frames form round their notes where they lie: the rules
// never move a frame's notes among themselves, and never move a frame unless it is the one being moved.

import * as Y from 'yjs';
import { CANVAS_NODE, FILE_NODE, TEXT_NODE } from './format.ts';
import { CANVAS_NODE_HEIGHT, MAX_GAP, ORIGIN_CANVAS, STACK_GAP, boundingBox, estimateNoteHeight, groupFrame, moveNodes, nodeText, type Point, type Rect } from './canvas.ts';
import { groupsMap, nodesMap, type NodeMap } from './ydoc.ts';

export type Box = Omit<Rect, 'id'>;

/** Settling done by itself (a browser's repair after typing, an undo or someone else's edit): not an undo step. */
export const ORIGIN_LAYOUT = 'lanka:layout';

/** Room a frame's label takes above its box (`.lk-frame-label`). */
export const FRAME_LABEL_ROOM = 30;

/** How far past its frame's edge a member's centre may go, in the note's own size, before it leaves. */
const HOLD = 0.2;

export interface LayoutFrame {
  id: string;
  members: string[];
}

/** A canvas as the rules see it: every note's box, the frames and the notes that never move. */
export interface Layout {
  rects: Rect[];
  frames: LayoutFrame[];
  locked?: ReadonlySet<string>;
}

export interface LayoutChange {
  /** Moved or new: they keep their place within reach of the rest, and latch into frames. */
  moved?: string[];
  /** Changed some other way (resized, or moved by someone else): they keep their place. */
  kept?: string[];
  /** The note being dragged: its centre picks the frame. The first moved note otherwise. */
  lead?: string;
  /** Frames dragged by their label: they move as a whole. */
  frames?: string[];
  /** False: moved notes keep their frames (align, distribute). */
  latch?: boolean;
  /** Frames' boxes when the move began; a note is in a frame while its centre is in that box. */
  before?: ReadonlyMap<string, Box>;
  /** Only what the change covers moves (on the server, where heights are guesses); otherwise every overlap settles. */
  around?: boolean;
}

export interface Arranged {
  /** New places: every moved note, and what moved out of the way. */
  points: Point[];
  /** Frames whose notes changed; one with no notes left on the canvas goes. */
  frames: LayoutFrame[];
  /** The frame the moved notes are in after the move. */
  joined?: string;
  /** The reach that held the move back (`MAX_GAP` around the nearest other note), and how far it held it. */
  held?: Box;
  shift?: { x: number; y: number };
}

const hits = (a: Box, b: Box) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

/** What a frame takes on the canvas: its box and the label above it. */
export const frameRoom = (box: Box): Box => ({ ...box, y: box.y - FRAME_LABEL_ROOM, h: box.h + FRAME_LABEL_ROOM });

/** Where a note may lie and still be within `gap` of `near`. */
export const reachOf = (near: Box, gap = MAX_GAP): Box => ({ x: near.x - gap, y: near.y - gap, w: near.w + 2 * gap, h: near.h + 2 * gap });

/** The shortest translation to bring a moving note within the gap of a stationary one.
 * Measure actual edges, including around corners. Empty space in a selection or frame is not an anchor. */
export function withinReach(box: Box | readonly Box[], others: readonly Box[], gap = MAX_GAP): { x: number; y: number; held?: Box } {
  const into = (at: number, size: number, lo: number, span: number) => (at + size < lo ? lo - at - size : at > lo + span ? lo + span - at : 0);
  let best: { x: number; y: number; near: Box; d: number } | undefined;
  const moving: readonly Box[] = 'x' in box ? [box] : box;
  for (const b of moving) {
    for (const o of others) {
      const x = into(b.x, b.w, o.x, o.w);
      const y = into(b.y, b.h, o.y, o.h);
      const d = Math.hypot(x, y);
      if (d <= gap) return { x: 0, y: 0 };
      if (!best || d < best.d) best = { x, y, near: o, d };
    }
  }
  if (!best) return { x: 0, y: 0 };
  const scale = (best.d - gap) / best.d;
  return { x: best.x * scale, y: best.y * scale, held: reachOf(best.near, gap) };
}

/** Each frame's box from the notes in it. */
export function frameBoxes(layout: Layout): Map<string, Box> {
  const byId = new Map(layout.rects.map((r) => [r.id, r]));
  const out = new Map<string, Box>();
  for (const f of layout.frames) {
    const box = groupFrame(f.members.flatMap((m) => (byId.has(m) ? [byId.get(m)!] : [])));
    if (box) out.set(f.id, box);
  }
  return out;
}

// --- Placing ---

/** The least move that takes every one of `boxes` off `others`, `STACK_GAP` clear of what they meet; none when they're clear. */
export function nudge(boxes: readonly Box[], others: readonly Box[]): { x: number; y: number } {
  const clearAt = (dx: number, dy: number) => !boxes.some((b) => others.some((o) => hits({ ...b, x: b.x + dx, y: b.y + dy }, o)));
  if (!boxes.length || clearAt(0, 0)) return { x: 0, y: 0 };
  const all = boundingBox(boxes.map((b) => ({ id: '', ...b })))!;
  // Nearest others first: the answer is an edge of one it ends up beside
  for (const r of [all.w + all.h, 4 * (all.w + all.h), 16 * (all.w + all.h), Infinity]) {
    const near = r === Infinity ? others : others.filter((o) => hits(o, reachOf(all, r + STACK_GAP)));
    const xs = new Set([0]);
    const ys = new Set([0]);
    for (const b of boxes)
      for (const o of near) {
        xs.add(o.x - b.w - STACK_GAP - b.x).add(o.x + o.w + STACK_GAP - b.x);
        ys.add(o.y - b.h - STACK_GAP - b.y).add(o.y + o.h + STACK_GAP - b.y);
      }
    const tries: [number, number, number][] = [];
    for (const x of xs) for (const y of ys) if (Math.hypot(x, y) <= r) tries.push([x, y, Math.hypot(x, y)]);
    tries.sort((a, b) => a[2] - b[2] || Math.abs(a[0]) - Math.abs(b[0]));
    for (const [x, y] of tries) if (clearAt(x, y)) return { x, y };
  }
  return { x: 0, y: 0 };
}

// --- Settling ---

interface Block {
  box: Box;
  ids: string[];
  /** Stays: frames, locked notes, and notes the change put or grew. */
  fixed: boolean;
  /** A frame no change touches: fixed, but pushed down whole by a changed block that grows over it. */
  push?: boolean;
  /** Changed by the change (or pushed by it): what it covers must move. */
  moved: boolean;
}

/** Fixed blocks stay; then the rest in reading order, each going down below every placed block it covers. Returns each block's drop. */
function stack(blocks: Block[], around: boolean): Map<Block, number> {
  const byPlace = (p: Block, q: Block) => p.box.y - q.box.y || p.box.x - q.box.x;
  const order = [...blocks.filter((b) => b.fixed && !b.push), ...blocks.filter((b) => b.push).sort(byPlace), ...blocks.filter((b) => !b.fixed).sort(byPlace)];
  const placed: Block[] = [];
  const drops = new Map<Block, number>();
  for (const b of order) {
    const due = b.push ? placed.some((p) => p.moved && hits(b.box, p.box)) : !b.fixed && (!around || b.moved || placed.some((p) => p.moved && hits(b.box, p.box)));
    if (due) {
      const from = b.box.y;
      for (let i = 0; i < 1000; i++) {
        const over = placed.filter((p) => hits(b.box, p.box));
        if (!over.length) break;
        b.box.y = Math.max(...over.map((p) => p.box.y + p.box.h)) + STACK_GAP;
      }
      if (b.box.y !== from) {
        drops.set(b, b.box.y - from);
        b.moved = true;
      }
    }
    placed.push(b);
  }
  return drops;
}

/** Each note's frame (the first that lists it). */
function ownerOf(at: Map<string, Rect>, frames: readonly LayoutFrame[]): Map<string, LayoutFrame> {
  const owner = new Map<string, LayoutFrame>();
  for (const f of frames) for (const m of f.members) if (at.has(m) && !owner.has(m)) owner.set(m, f);
  return owner;
}

/** The blocks that can't overlap: frames (with their label) holding their notes as they lie, and notes in no frame. */
function blocksOf(at: Map<string, Rect>, frames: readonly LayoutFrame[], locked: ReadonlySet<string>, changed: ReadonlySet<string>) {
  const owner = ownerOf(at, frames);
  const blocks: Block[] = [];
  for (const f of frames) {
    const members = f.members.filter((m) => owner.get(m) === f).map((m) => at.get(m)!);
    if (!members.length) continue;
    const moved = members.some((m) => changed.has(m.id));
    blocks.push({ box: frameRoom(groupFrame(members)!), ids: members.map((m) => m.id), fixed: true, moved, push: !moved && !members.some((m) => locked.has(m.id)) });
  }
  for (const r of at.values())
    if (!owner.has(r.id)) blocks.push({ box: { x: r.x, y: r.y, w: r.w, h: r.h }, ids: [r.id], fixed: locked.has(r.id) || changed.has(r.id), moved: changed.has(r.id) });
  return blocks;
}

/** Inside each frame, the notes a changed note covers drop below it (and what they then cover), `STACK_GAP` apart. */
function pushWithin(at: Map<string, Rect>, frames: readonly LayoutFrame[], locked: ReadonlySet<string>, changed: ReadonlySet<string>) {
  const owner = ownerOf(at, frames);
  for (const f of frames) {
    const members = f.members.filter((m) => owner.get(m) === f).map((m) => at.get(m)!);
    if (!members.some((m) => changed.has(m.id))) continue;
    members.sort((a, b) => a.y - b.y || a.x - b.x);
    const placed: { r: Rect; moved: boolean }[] = [];
    for (const r of members) {
      let moved = changed.has(r.id);
      if (!moved && !locked.has(r.id)) {
        for (let i = 0; i < 1000; i++) {
          const over = placed.filter((p) => p.moved && hits(r, p.r));
          if (!over.length) break;
          r.y = Math.max(...over.map((p) => p.r.y + p.r.h)) + STACK_GAP;
          moved = true;
        }
      }
      placed.push({ r, moved });
    }
  }
}

function settle(at: Map<string, Rect>, frames: readonly LayoutFrame[], locked: ReadonlySet<string>, changed: ReadonlySet<string>, around: boolean) {
  pushWithin(at, frames, locked, changed);
  for (const [b, dy] of stack(blocksOf(at, frames, locked, changed), around)) for (const id of b.ids) at.get(id)!.y += dy;
}

/** Whether anything lies over something else: notes and frames with their labels, (notes inside one frame are its own). */
export function overlaps(layout: Layout): boolean {
  const at = new Map(layout.rects.map((r) => [r.id, { ...r }]));
  const sorted = blocksOf(at, layout.frames, layout.locked ?? new Set(), new Set()).sort((a, b) => a.box.x - b.box.x);
  for (let i = 0; i < sorted.length; i++)
    for (let j = i + 1; j < sorted.length && sorted[j]!.box.x < sorted[i]!.box.x + sorted[i]!.box.w; j++) if (hits(sorted[i]!.box, sorted[j]!.box)) return true;
  return false;
}

// --- The rules ---

/**
 * The layout after a change: moved notes held within reach of the rest, latched into the frame their lead's centre is
 * in (or out of their own), nudged off what they landed on, then the loose notes that changed notes cover moved down.
 */
export function arrange(layout: Layout, change: LayoutChange = {}): Arranged {
  const at = new Map(layout.rects.map((r) => [r.id, { ...r }]));
  const locked = layout.locked ?? new Set<string>();
  const moved = new Set((change.moved ?? []).filter((id) => at.has(id)));
  const present = (f: LayoutFrame) => f.members.filter((m) => at.has(m));
  const dragged = new Set(change.frames ?? []);
  const whole = new Set(
    layout.frames
      .filter((f) => {
        const here = present(f);
        if (!here.length || !here.some((m) => moved.has(m))) return false;
        // Dragged by its label, all its notes moving, or new with them (an import)
        return dragged.has(f.id) || (here.length > 1 && here.every((m) => moved.has(m))) || (!!change.before && !change.before.has(f.id));
      })
      .map((f) => f.id),
  );
  const inWhole = new Set(layout.frames.filter((f) => whole.has(f.id)).flatMap(present));
  const loose = [...moved].filter((id) => !inWhole.has(id));
  const out: Arranged = { points: [], frames: [] };

  // Keep the selection together, relative to the closest pair of notes across its boundary.
  if (moved.size && moved.size < at.size) {
    const moving: Box[] = [];
    const stay: Box[] = [];
    for (const r of at.values()) (moved.has(r.id) ? moving : stay).push(r);
    const shift = withinReach(moving, stay);
    if (shift.held) {
      for (const id of moved) {
        const n = at.get(id)!;
        n.x += shift.x;
        n.y += shift.y;
      }
      out.held = shift.held;
      out.shift = { x: shift.x, y: shift.y };
    }
  }

  // Latching: into the frame the lead's centre is in, out of the others
  let frames = layout.frames;
  if (loose.length && change.latch !== false) {
    const lead = at.get(change.lead !== undefined && loose.includes(change.lead) ? change.lead : loose[0]!)!;
    const cx = lead.x + lead.w / 2;
    const cy = lead.y + lead.h / 2;
    const boxOf = (f: LayoutFrame) => change.before?.get(f.id) ?? groupFrame(present(f).filter((m) => !moved.has(m)).map((m) => at.get(m)!));
    const holds = (f: LayoutFrame) => {
      const b = boxOf(f);
      // A note in a frame stays while less than most of it is outside
      if (b && f.members.includes(lead.id)) return cx >= b.x - HOLD * lead.w && cx <= b.x + b.w + HOLD * lead.w && cy >= b.y - HOLD * lead.h && cy <= b.y + b.h + HOLD * lead.h;
      return !!b && cx >= b.x && cx <= b.x + b.w && cy >= b.y && cy <= b.y + b.h;
    };
    const into = layout.frames.filter((f) => !whole.has(f.id) && holds(f));
    const target = into.find((f) => f.members.includes(lead.id)) ?? into[0];
    if (target) out.joined = target.id;
    frames = layout.frames.map((f) => {
      if (whole.has(f.id)) return f;
      const members = f.id === target?.id ? [...f.members, ...loose.filter((id) => !f.members.includes(id))] : f.members.filter((m) => !loose.includes(m));
      if (members.length === f.members.length && members.every((m, i) => m === f.members[i])) return f;
      const next = { id: f.id, members };
      out.frames.push(next);
      return next;
    });
  }

  // Placing: frames moved whole, then the loose notes, each the least nudge off what stays
  const owner = ownerOf(at, frames);
  const units = [...frames.filter((f) => whole.has(f.id)).map((f) => ({ ids: present(f), whole: true })), ...(loose.length ? [{ ids: loose, whole: false }] : [])];
  for (const u of units) {
    const ids = new Set(u.ids);
    if (u.ids.some((id) => locked.has(id))) continue;
    const own = new Set(u.ids.flatMap((id) => (owner.has(id) ? [owner.get(id)!.id] : [])));
    const others: Box[] = [];
    for (const f of frames) {
      if (own.has(f.id)) continue;
      const box = groupFrame(f.members.filter((m) => owner.get(m) === f && !ids.has(m)).map((m) => at.get(m)!));
      if (box) others.push(frameRoom(box));
    }
    for (const r of at.values()) if (!ids.has(r.id) && (!owner.has(r.id) || (!u.whole && own.has(owner.get(r.id)!.id)))) others.push(r);
    const boxes = u.whole ? [frameRoom(groupFrame(u.ids.map((id) => at.get(id)!))!)] : u.ids.map((id) => at.get(id)!);
    const by = nudge(boxes, others);
    for (const id of u.ids) {
      at.get(id)!.x += by.x;
      at.get(id)!.y += by.y;
    }
  }

  const from = new Map(layout.rects.map((r) => [r.id, r]));
  settle(at, frames, locked, new Set([...moved, ...(change.kept ?? [])]), !!change.around);
  for (const r of at.values()) {
    const was = from.get(r.id)!;
    if (moved.has(r.id) || r.x !== was.x || r.y !== was.y) out.points.push({ id: r.id, x: r.x, y: r.y });
  }
  return out;
}

// --- On a canvas ---

/** A node's height for the rules when no drawn one is known: Lanka's guess from its text, picture or kind. */
export function guessHeight(doc: Y.Doc, id: string, node: NodeMap): number {
  const w = Number(node.get('w')) || 280;
  const type = node.get('type') ?? TEXT_NODE;
  if (type === TEXT_NODE) return estimateNoteHeight(nodeText(doc, id)?.text ?? '', w);
  if (type === FILE_NODE) return Math.round(w / ((node.get('file') as { thumbnailAspectRatio?: number } | undefined)?.thumbnailAspectRatio ?? 1.6)) + 50;
  if (type === CANVAS_NODE) return CANVAS_NODE_HEIGHT;
  return 200;
}

/** The canvas as the rules see it, with `heightOf` for each note's height. */
export function layoutOf(doc: Y.Doc, heightOf: (id: string, node: NodeMap) => number): Layout {
  const rects: Rect[] = [];
  nodesMap(doc).forEach((node, id) => {
    rects.push({ id, x: Number(node.get('x')) || 0, y: Number(node.get('y')) || 0, w: Number(node.get('w')) || 280, h: heightOf(id, node) });
  });
  const frames: LayoutFrame[] = [];
  groupsMap(doc).forEach((g, id) => frames.push({ id, members: [...g.memberIDs] }));
  return { rects, frames };
}

/** Writes an arrangement: places, then frames' notes (a frame with none left goes). */
export function applyLayout(doc: Y.Doc, arranged: Pick<Arranged, 'points' | 'frames'>, origin: unknown = ORIGIN_CANVAS): void {
  if (!arranged.points.length && !arranged.frames.length) return;
  doc.transact(() => {
    moveNodes(doc, arranged.points);
    const groups = groupsMap(doc);
    const nodes = nodesMap(doc);
    for (const f of arranged.frames) {
      const g = groups.get(f.id);
      if (!g) continue;
      if (!f.members.some((m) => nodes.has(m))) groups.delete(f.id);
      else groups.set(f.id, { ...g, memberIDs: f.members });
    }
  }, origin);
}

/** What `act` changed on the canvas: notes moved or added, and notes resized. A frame made or changed moves nothing. */
function changeOf(before: Layout, after: Layout): { moved: string[]; kept: string[] } {
  const was = new Map(before.rects.map((r) => [r.id, r]));
  const moved: string[] = [];
  const kept = new Set<string>();
  for (const r of after.rects) {
    const old = was.get(r.id);
    if (!old || old.x !== r.x || old.y !== r.y) moved.push(r.id);
    else if (old.w !== r.w || old.h !== r.h) kept.add(r.id);
  }
  return { moved, kept: [...kept] };
}

/**
 * Runs `act` and the rules on what it changed, in one transaction: with ORIGIN_CANVAS (the default) one undo step.
 * Frames latch by their boxes before `act`.
 */
export function withLayout<T>(
  doc: Y.Doc,
  heightOf: (id: string, node: NodeMap) => number,
  act: () => T,
  { origin = ORIGIN_CANVAS, ...opts }: Pick<LayoutChange, 'lead' | 'frames' | 'latch' | 'around'> & { origin?: unknown } = {},
): T {
  let out: T;
  doc.transact(() => {
    const before = layoutOf(doc, heightOf);
    out = act();
    const after = layoutOf(doc, heightOf);
    const change = changeOf(before, after);
    if (change.moved.length || change.kept.length) applyLayout(doc, arrange(after, { ...change, before: frameBoxes(before), ...opts }));
  }, origin);
  return out!;
}
