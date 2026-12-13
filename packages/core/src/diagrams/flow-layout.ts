// Lanka's own flowchart layout: Ordered (layers along the arrows, in the direction: flow-layered.ts) or Freeflow (the
// places people dragged shapes to, kept beside the note; new shapes land near their neighbours as Ordered would put them).
// Sizes come from the caller's measure, so the same graph and sizes always give the same picture.

import type { DiagramModel, DiagramNode, Direction } from './diagram.ts';
import { boxLike, formOf, formSize, insideForm } from './flow-forms.ts';
import { layered } from './flow-layered.ts';

export interface FlowSize {
  w: number;
  h: number;
}

export interface FlowPoint {
  x: number;
  y: number;
}

/** A box by its top-left corner. */
export interface FlowBox extends FlowPoint, FlowSize {}

/** Label sizes, measured where the picture is drawn. */
export interface FlowMeasure {
  node(node: DiagramNode): FlowSize;
  edge(label: string): FlowSize;
  group(label: string): FlowSize;
  /** A picture's own size (a canvas file's address), once the browser knows it. */
  picture?(path: string): FlowSize | undefined;
}

type ShapeBox = FlowBox & { form: string; tile?: FlowSize & { form: string } };

export interface FlowLayout {
  /** Everything drawn, with room around it. */
  view: FlowBox;
  nodes: Map<string, ShapeBox>;
  /** Subgraphs, outermost first; `title` is where their name sits. */
  groups: Map<string, FlowBox & { title: FlowBox }>;
  /** Per arrow (by its index): the line's points, and its label's box. Invisible arrows have none. */
  edges: Map<number, { points: FlowPoint[]; label?: FlowBox; curved?: boolean }>;
}

/** Freeflow places: shape id → its centre. */
export type FlowPlaces = Record<string, FlowPoint>;

export interface FlowOptions {
  /** Curves instead of right-angled lines. */
  curves?: boolean;
  /** Keep the text's order in each layer, without reducing crossings (to compare with). */
  keepOrder?: boolean;
}

/** Room around the picture. */
export const FLOW_MARGIN = 8;
const GROUP_PAD = 14;
const GROUP_TITLE_GAP = 6;
/** A Freeflow shape that would land on another moves on this far past it. */
const FREE_GAP = 24;

// --- Shapes ---

/** An icon shape's tile, its label under it. */
export const ICON_TILE = 56;
export const ICON_GAP = 6;

/** An icon shape's box: the tile, and its label under it. */
export const iconSize = (text: FlowSize): FlowSize => ({ w: Math.ceil(Math.max(ICON_TILE, text.w)), h: Math.ceil(ICON_TILE + ICON_GAP + text.h) });

/** A picture shape's picture: its text's `w` and `h`, else its own proportions at 48 px high. */
export const PICTURE_SIDE = 48;
export function pictureSize(image: NonNullable<DiagramNode['image']>, own?: FlowSize): FlowSize {
  const h = image.h ?? (image.w && own?.w ? (image.w * own.h) / own.w : PICTURE_SIDE);
  const w = image.w ?? (own?.h ? (h * own.w) / own.h : h);
  return { w: Math.ceil(w), h: Math.ceil(h) };
}

/** A node's box: its form around the label; an icon's tile or a picture with the label under it. */
export function nodeSize(n: DiagramNode, measure: FlowMeasure, dir?: Direction): FlowSize {
  const text = measure.node(n);
  if (n.icon) return iconSize(text);
  if (n.image) {
    const p = pictureSize(n.image, measure.picture?.(n.image.path));
    return { w: Math.ceil(Math.max(p.w, text.w)), h: Math.ceil(p.h + ICON_GAP + text.h) };
  }
  return formSize(formOf(n), text, dir);
}

/** Whether `p` lies inside the shape drawn in `box` (for where arrows end). */
export const insideShape = (shape: string, box: FlowBox, p: FlowPoint): boolean => insideForm(shape, box, p);

/** Where the line from `out` towards `to` first meets the shape (the arrow's end), by halving. */
export function meetShape(shape: string, box: FlowBox, out: FlowPoint, to: FlowPoint): FlowPoint {
  if (insideShape(shape, box, out)) return out;
  if (!insideShape(shape, box, to)) {
    // On the box side (where Ordered ends lines): on along the line into the shape, else towards its centre
    const len = Math.hypot(to.x - out.x, to.y - out.y) || 1;
    const [ux, uy] = [(to.x - out.x) / len, (to.y - out.y) / len];
    const span = Math.max(box.w, box.h);
    let inner: FlowPoint | undefined;
    for (let d = 1; d <= span && !inner; d++) {
      const p = { x: to.x + ux * d, y: to.y + uy * d };
      if (insideShape(shape, box, p)) inner = p;
    }
    if (!inner) return meetShape(shape, box, out, { x: box.x + box.w / 2, y: box.y + box.h / 2 });
    to = inner;
  }
  let a = out;
  let b = to;
  for (let i = 0; i < 24; i++) {
    const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    if (insideShape(shape, box, m)) b = m;
    else a = m;
  }
  return { x: round2(a.x), y: round2(a.y) };
}

const round2 = (n: number) => Math.round(n * 100) / 100 + 0;

// --- Ordered: Lanka's layered layout ---

/** The Ordered picture: the arrows laid out in layers, in the flowchart's direction (flow-layered.ts). Same graph, same places. */
export function orderedLayout(model: DiagramModel, measure: FlowMeasure, opts: FlowOptions = {}): FlowLayout {
  const known = new Map((model.groups ?? []).map((g) => [g.id, g]));
  // A parent that is its own descendant (a broken text) leaves the subgraph at the top
  const parentOf = (id: string): string | undefined => {
    const p = known.get(id)?.parent;
    if (!p || !known.has(p)) return undefined;
    const seen = new Set<string>();
    for (let g: string | undefined = p; g && known.has(g) && !seen.has(g); g = known.get(g)!.parent) {
      if (g === id) return undefined;
      seen.add(g);
    }
    return p;
  };
  const crossing = crossingGroups(model);
  const dirs = new Map<string, Direction>();
  const dirOf = (id: string | undefined, seen = new Set<string>()): Direction => {
    if (!id || !known.has(id) || seen.has(id)) return model.direction;
    const g = known.get(id)!;
    // A direction of its own holds only when no arrow crosses its edge (Mermaid's rule)
    if (g.direction && !crossing.has(id)) return g.direction;
    seen.add(id);
    return dirs.get(id) ?? dirOf(parentOf(id), seen);
  };
  for (const g of model.groups ?? []) dirs.set(g.id, dirOf(g.id));
  const titles = new Map((model.groups ?? []).map((g) => [g.id, measure.group(g.label)]));
  const loops = new Set(model.edges.filter((e) => e.from === e.to).map((e) => e.from));
  const out = layered(
    {
      direction: model.direction,
      nodes: model.nodes.map((n) => ({ id: n.id, ...nodeSize(n, measure, known.get(n.group ?? '')?.direction ?? model.direction), group: n.group && known.has(n.group) ? n.group : undefined, loop: loops.has(n.id) })),
      groups: (model.groups ?? []).map((g) => {
        const title = titles.get(g.id)!;
        return {
          id: g.id,
          parent: parentOf(g.id),
          direction: dirs.get(g.id)!,
          pad: { top: Math.ceil(title.h) + GROUP_PAD + GROUP_TITLE_GAP, right: GROUP_PAD, bottom: GROUP_PAD, left: GROUP_PAD },
          minW: Math.ceil(title.w) + 2 * GROUP_PAD,
          titleW: Math.ceil(title.w),
        };
      }),
      edges: model.edges.map((e) => ({ index: e.index, from: e.from, to: e.to, ...(e.label ? { label: rounded(measure.edge(e.label)) } : {}) })),
    },
    { curves: opts.curves, keepOrder: opts.keepOrder },
  );
  const shift = (b: FlowBox): FlowBox => ({ x: round2(b.x + FLOW_MARGIN), y: round2(b.y + FLOW_MARGIN), w: round2(b.w), h: round2(b.h) });
  const nodes: FlowLayout['nodes'] = new Map();
  for (const n of model.nodes) {
    const b = out.nodes.get(n.id);
    if (!b) continue;
    const size = n.icon ? { w: ICON_TILE, h: ICON_TILE } : n.image ? pictureSize(n.image, measure.picture?.(n.image.path)) : undefined;
    const tile = size && { ...size, form: n.icon?.form === 'circle' ? 'circle' : 'rect' };
    nodes.set(n.id, { ...shift(b), form: tile ? 'rect' : formOf(n), ...(tile ? { tile } : {}) });
  }
  const groups: FlowLayout['groups'] = new Map();
  for (const g of [...(model.groups ?? [])].sort((a, b) => depthOf(a.id, parentOf) - depthOf(b.id, parentOf))) {
    const b = out.groups.get(g.id);
    if (!b) continue;
    const box = shift(b);
    const title = titleBox(box, titles.get(g.id)!);
    // Beside the arrows coming in on its side
    if (b.titleX !== undefined) title.x = round2(Math.min(Math.max(b.titleX + FLOW_MARGIN - title.w / 2, box.x + GROUP_PAD), box.x + box.w - GROUP_PAD - title.w));
    groups.set(g.id, { ...box, title });
  }
  const boxOf = (id: string): ShapeBox | undefined => nodes.get(id) ?? (groups.has(id) ? { ...groups.get(id)!, form: 'rect' } : undefined);
  const edges: FlowLayout['edges'] = new Map();
  for (const e of model.edges) {
    if (!e.style) continue;
    const [a, b] = [boxOf(e.from), boxOf(e.to)];
    if (!a || !b) continue;
    const drawn = out.edges.get(e.index);
    if (e.from === e.to) {
      edges.set(e.index, { points: loopPoints(tileBox(a)), curved: true });
      continue;
    }
    const points = drawn ? endOnShapes(drawn.points.map((p) => ({ x: round2(p.x + FLOW_MARGIN), y: round2(p.y + FLOW_MARGIN) })), a, b) : straight(a, b);
    const size = e.label ? rounded(measure.edge(e.label)) : undefined;
    const mid = midpoint(points);
    const label = drawn?.label ? shift(drawn.label) : size ? { x: round2(mid.x - size.w / 2), y: round2(mid.y - size.h / 2), ...size } : undefined;
    edges.set(e.index, { points, ...(label ? { label } : {}), ...(opts.curves && drawn ? { curved: true } : {}) });
  }
  return { view: viewOf(nodes, groups, edges), nodes, groups, edges };
}

const rounded = (s: FlowSize): FlowSize => ({ w: Math.ceil(s.w), h: Math.ceil(s.h) });

/** How deep a subgraph sits: outermost first in the picture. */
function depthOf(id: string, parentOf: (id: string) => string | undefined): number {
  let d = 0;
  for (let p = parentOf(id); p && d < 1000; p = parentOf(p)) d++;
  return d;
}

/** A subgraph's name: centred at the top of its box. */
const titleBox = (box: FlowBox, size: FlowSize): FlowBox => ({ x: round2(box.x + (box.w - size.w) / 2), y: round2(box.y + GROUP_PAD / 2 + 2), w: size.w, h: size.h });

/** Clip side approaches to the tile. From below, leave the caption clear. */
function tileBox(box: ShapeBox): ShapeBox {
  const tile = box.tile;
  return tile ? { ...tile, x: box.x + (box.w - tile.w) / 2, y: box.y } : box;
}

function endpoint(box: ShapeBox, out: FlowPoint, end: FlowPoint): FlowPoint {
  if (!box.tile) return boxLike(box.form) ? end : meetShape(box.form, box, out, end);
  const tile = tileBox(box);
  if (end.y >= box.y + box.h - 0.01 && out.y > end.y) return end;
  const target = { x: Math.max(tile.x, Math.min(tile.x + tile.w, end.x)), y: Math.min(end.y, tile.y + tile.h * 0.75) };
  return meetShape(tile.form, tile, out, target);
}

function endOnShapes(pts: FlowPoint[], from: ShapeBox, to: ShapeBox): FlowPoint[] {
  if (pts.length < 2) return pts;
  const out = [...pts];
  out[0] = endpoint(from, pts[1]!, pts[0]!);
  out[out.length - 1] = endpoint(to, pts.at(-2)!, pts.at(-1)!);
  return out;
}

/** Subgraphs an arrow crosses the edge of (one end in, one out), with their parents. */
function crossingGroups(model: DiagramModel): Set<string> {
  const parent = new Map((model.groups ?? []).map((g) => [g.id, g.parent]));
  const home = new Map(model.nodes.map((n) => [n.id, n.group]));
  const chain = (id: string) => {
    const out: string[] = [];
    const seen = new Set<string>();
    for (let g = parent.has(id) ? id : home.get(id); g && !seen.has(g); g = parent.get(g)) {
      seen.add(g);
      out.push(g);
    }
    return out;
  };
  const out = new Set<string>();
  for (const e of model.edges) {
    const [a, b] = [chain(e.from), chain(e.to)];
    // An arrow to the subgraph itself doesn't cross it
    for (const g of a) if (g !== e.from && !b.includes(g)) out.add(g);
    for (const g of b) if (g !== e.to && !a.includes(g)) out.add(g);
  }
  return out;
}

// --- Freeflow ---

const centreOf = (b: FlowBox): FlowPoint => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
const hits = (a: FlowBox, b: FlowBox) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

/** Every shape's centre in the Ordered picture: where Freeflow starts. */
export const placesOf = (layout: FlowLayout): FlowPlaces =>
  Object.fromEntries([...layout.nodes].map(([id, b]) => [id, { x: round2(b.x + b.w / 2), y: round2(b.y + b.h / 2) }]));

/**
 * The Freeflow picture: shapes at their places; a shape without one lands where Ordered put it beside a placed neighbour
 * (moved on past any shape it would cover). Subgraphs wrap their shapes; arrows run straight between edges.
 */
export function freeLayout(model: DiagramModel, ordered: FlowLayout, places: FlowPlaces, measure: Pick<FlowMeasure, 'group'>): FlowLayout {
  const nodes: FlowLayout['nodes'] = new Map();
  const placed = model.nodes.filter((n) => places[n.id] && ordered.nodes.has(n.id));
  const shift = meanShift(placed.map((n) => [centreOf(ordered.nodes.get(n.id)!), places[n.id]!]));
  for (const n of placed) {
    const b = ordered.nodes.get(n.id)!;
    const c = places[n.id]!;
    nodes.set(n.id, { ...b, x: round2(c.x - b.w / 2), y: round2(c.y - b.h / 2) });
  }
  const horizontal = model.direction === 'LR' || model.direction === 'RL';
  for (const n of model.nodes) {
    if (nodes.has(n.id)) continue;
    const b = ordered.nodes.get(n.id);
    if (!b) continue;
    const near = neighbourOf(model, n.id, nodes);
    const from = near ? centreOf(ordered.nodes.get(near)!) : undefined;
    const to = near ? centreOf(nodes.get(near)!) : undefined;
    const dx = from && to ? to.x - from.x : shift.x;
    const dy = from && to ? to.y - from.y : shift.y;
    const box = { ...b, x: round2(b.x + dx), y: round2(b.y + dy) };
    for (let i = 0; i < 200; i++) {
      const over = [...nodes.values()].find((o) => hits(box, { x: o.x - FREE_GAP / 2, y: o.y - FREE_GAP / 2, w: o.w + FREE_GAP, h: o.h + FREE_GAP }));
      if (!over) break;
      if (horizontal) box.y = round2(over.y + over.h + FREE_GAP);
      else box.x = round2(over.x + over.w + FREE_GAP);
    }
    nodes.set(n.id, box);
  }
  const groups = wrapGroups(model, nodes, measure);
  const edges: FlowLayout['edges'] = new Map();
  const boxOf = (id: string): ShapeBox | undefined => nodes.get(id) ?? (groups.has(id) ? { ...groups.get(id)!, form: 'rect' } : undefined);
  // Arrows between the same two shapes, either way: bent apart
  const pairKey = (x: string, y: string) => (x < y ? `${x}\u0000${y}` : `${y}\u0000${x}`);
  const pairs = new Map<string, number[]>();
  for (const e of model.edges) if (e.style && e.from !== e.to) pairs.set(pairKey(e.from, e.to), [...(pairs.get(pairKey(e.from, e.to)) ?? []), e.index]);
  for (const e of model.edges) {
    if (!e.style) continue;
    const a = boxOf(e.from);
    const b = boxOf(e.to);
    if (!a || !b) continue;
    const label = e.label ? ordered.edges.get(e.index)?.label : undefined;
    const twins = pairs.get(pairKey(e.from, e.to)) ?? [];
    const bend = twins.length > 1 ? (twins.indexOf(e.index) - (twins.length - 1) / 2) * PARALLEL_GAP : 0;
    const points = e.from === e.to ? loopPoints(tileBox(a)) : bend ? bent(a, b, bend) : straight(a, b);
    // A curve's middle: halfway between its chord's middle and its control point
    const mid = points.length === 3 ? { x: round2((points[0]!.x + 2 * points[1]!.x + points[2]!.x) / 4), y: round2((points[0]!.y + 2 * points[1]!.y + points[2]!.y) / 4) } : midpoint(points);
    edges.set(e.index, { points, ...(label ? { label: { ...label, x: round2(mid.x - label.w / 2), y: round2(mid.y - label.h / 2) } } : {}), ...(e.from === e.to || bend ? { curved: true } : {}) });
  }
  return { view: viewOf(nodes, groups, edges), nodes, groups, edges };
}

function meanShift(pairs: [FlowPoint, FlowPoint][]): FlowPoint {
  if (!pairs.length) return { x: 0, y: 0 };
  const sx = pairs.reduce((s, [a, b]) => s + b.x - a.x, 0);
  const sy = pairs.reduce((s, [a, b]) => s + b.y - a.y, 0);
  return { x: sx / pairs.length, y: sy / pairs.length };
}

/** The first shape an arrow joins to `id` that already has its place. */
function neighbourOf(model: DiagramModel, id: string, placed: Map<string, FlowBox>): string | undefined {
  for (const e of model.edges) {
    if (e.to === id && e.from !== id && placed.has(e.from)) return e.from;
    if (e.from === id && e.to !== id && placed.has(e.to)) return e.to;
  }
  return undefined;
}

/** Subgraphs around their shapes and inner subgraphs, innermost first; outermost first in the result. */
function wrapGroups(model: DiagramModel, nodes: FlowLayout['nodes'], measure: Pick<FlowMeasure, 'group'>): FlowLayout['groups'] {
  const list = model.groups ?? [];
  const depth = (id: string) => {
    let d = 0;
    const seen = new Set<string>();
    for (let g = list.find((x) => x.id === id); g?.parent && !seen.has(g.parent); g = list.find((x) => x.id === g!.parent)) {
      seen.add(g.parent);
      d++;
    }
    return d;
  };
  const boxes = new Map<string, FlowBox & { title: FlowBox }>();
  for (const g of [...list].sort((a, b) => depth(b.id) - depth(a.id))) {
    const inner: FlowBox[] = [...model.nodes.filter((n) => n.group === g.id && nodes.has(n.id)).map((n) => nodes.get(n.id)!), ...list.filter((c) => c.parent === g.id && boxes.has(c.id)).map((c) => boxes.get(c.id)!)];
    if (!inner.length) continue;
    const title = measure.group(g.label);
    const top = Math.ceil(title.h) + GROUP_PAD + GROUP_TITLE_GAP;
    const x0 = Math.min(...inner.map((b) => b.x)) - GROUP_PAD;
    const y0 = Math.min(...inner.map((b) => b.y)) - top;
    const x1 = Math.max(...inner.map((b) => b.x + b.w)) + GROUP_PAD;
    const y1 = Math.max(...inner.map((b) => b.y + b.h)) + GROUP_PAD;
    const w = Math.max(x1 - x0, Math.ceil(title.w) + 2 * GROUP_PAD);
    const box = { x: round2(x0 - (w - (x1 - x0)) / 2), y: round2(y0), w: round2(w), h: round2(y1 - y0) };
    boxes.set(g.id, { ...box, title: titleBox(box, title) });
  }
  return new Map([...boxes].sort(([a], [b]) => depth(a) - depth(b)));
}

/** A straight line between two shapes' edges. */
function straight(a: ShapeBox, b: ShapeBox): FlowPoint[] {
  const ca = centreOf(a);
  const cb = centreOf(b);
  return [freeEnd(a, cb), freeEnd(b, ca)];
}

function freeEnd(box: ShapeBox, out: FlowPoint): FlowPoint {
  const end = meetShape(box.form, box, out, centreOf(box));
  return box.tile ? endpoint(box, out, end) : end;
}

/** How far apart arrows between the same two shapes bend. */
const PARALLEL_GAP = 36;

/** A curve between two shapes, its middle `by` off the straight line (to one side whichever way the arrow runs). */
function bent(a: ShapeBox, b: ShapeBox, by: number): FlowPoint[] {
  const ca = centreOf(a);
  const cb = centreOf(b);
  const [lo, hi] = ca.x + ca.y <= cb.x + cb.y ? [ca, cb] : [cb, ca];
  const len = Math.hypot(hi.x - lo.x, hi.y - lo.y) || 1;
  const n = { x: -(hi.y - lo.y) / len, y: (hi.x - lo.x) / len };
  // The control point lies twice as far out as the curve's middle
  const c = { x: (ca.x + cb.x) / 2 + n.x * by * 2, y: (ca.y + cb.y) / 2 + n.y * by * 2 };
  return [freeEnd(a, c), { x: round2(c.x), y: round2(c.y) }, freeEnd(b, c)];
}

/** A loop out of a shape's top right and back into its right side. */
function loopPoints(b: FlowBox): FlowPoint[] {
  const r = b.x + b.w;
  return [
    { x: round2(r - b.w * 0.25), y: b.y },
    { x: round2(r + 24), y: round2(b.y - 24) },
    { x: r, y: round2(b.y + b.h * 0.35) },
  ];
}

/** The middle of a line along its length. */
export function midpoint(points: FlowPoint[]): FlowPoint {
  if (points.length === 1) return points[0]!;
  const lens = points.slice(1).map((p, i) => Math.hypot(p.x - points[i]!.x, p.y - points[i]!.y));
  let left = lens.reduce((s, l) => s + l, 0) / 2;
  for (let i = 0; i < lens.length; i++) {
    if (left <= lens[i]! || i === lens.length - 1) {
      const t = lens[i]! ? left / lens[i]! : 0;
      const a = points[i]!;
      const b = points[i + 1]!;
      return { x: round2(a.x + (b.x - a.x) * t), y: round2(a.y + (b.y - a.y) * t) };
    }
    left -= lens[i]!;
  }
  return points[0]!;
}

function viewOf(nodes: FlowLayout['nodes'], groups: FlowLayout['groups'], edges: FlowLayout['edges']): FlowBox {
  const boxes: FlowBox[] = [...nodes.values(), ...groups.values()];
  for (const e of edges.values()) {
    for (const p of e.points) boxes.push({ x: p.x, y: p.y, w: 0, h: 0 });
    if (e.label) boxes.push(e.label);
  }
  if (!boxes.length) return { x: 0, y: 0, w: 0, h: 0 };
  const x0 = Math.min(...boxes.map((b) => b.x)) - FLOW_MARGIN;
  const y0 = Math.min(...boxes.map((b) => b.y)) - FLOW_MARGIN;
  const x1 = Math.max(...boxes.map((b) => b.x + b.w)) + FLOW_MARGIN;
  const y1 = Math.max(...boxes.map((b) => b.y + b.h)) + FLOW_MARGIN;
  return { x: round2(x0), y: round2(y0), w: round2(x1 - x0), h: round2(y1 - y0) };
}

// --- Places beside the note ---

/** How many shapes a diagram keeps places for, and diagrams a note keeps them for. */
export const MAX_FLOW_PLACES = 500;
export const MAX_FLOWS = 50;
const SHAPE_ID = /^[^\s\u0000]{1,200}$/;
const COORD = 1e6;

/** A note's `flows` field, cleaned: diagram number → its Freeflow places. A diagram not in it is Ordered. */
export function cleanFlows(raw: unknown): Record<string, FlowPlaces> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, FlowPlaces> = {};
  for (const [no, places] of Object.entries(raw as Record<string, unknown>).slice(0, MAX_FLOWS)) {
    if (!/^\d{1,3}$/.test(no) || !places || typeof places !== 'object' || Array.isArray(places)) continue;
    const clean: FlowPlaces = {};
    for (const [id, p] of Object.entries(places as Record<string, unknown>).slice(0, MAX_FLOW_PLACES)) {
      const { x, y } = (p ?? {}) as { x?: unknown; y?: unknown };
      if (SHAPE_ID.test(id) && typeof x === 'number' && typeof y === 'number' && Math.abs(x) < COORD && Math.abs(y) < COORD) clean[id] = { x: round2(x), y: round2(y) };
    }
    out[no] = clean;
  }
  return Object.keys(out).length ? out : undefined;
}
