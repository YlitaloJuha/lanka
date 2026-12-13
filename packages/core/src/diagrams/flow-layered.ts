// Lanka's own layered (Sugiyama) layout for Ordered flowcharts: cycles broken in text order, longest-path layers,
// crossings reduced by barycentre sweeps and swaps, places by priority, lines in tracks between the layers.
// Subgraphs are laid out inside out as blocks; an arrow across a subgraph's edge passes through a port on its border.
// Everything is worked out top-down ("canonical": layers run down the page) and turned to the direction at the end.

import type { Direction } from './diagram.ts';
import type { FlowBox, FlowPoint, FlowSize } from './flow-layout.ts';

export interface LayeredNode {
  id: string;
  w: number;
  h: number;
  group?: string;
  /** It has an arrow to itself: room for the loop beside it. */
  loop?: boolean;
}

export interface LayeredGroup {
  id: string;
  /** A valid parent (no cycles). */
  parent?: string;
  /** The direction its insides are laid out in. */
  direction: Direction;
  /** Room inside its border, as drawn. */
  pad: { top: number; right: number; bottom: number; left: number };
  /** Its drawn width at least (for its title). */
  minW: number;
  /** Its title's width: arrows into its titled side pass beside it. */
  titleW: number;
}

export interface LayeredEdge {
  index: number;
  /** A shape's or a subgraph's id. */
  from: string;
  to: string;
  label?: FlowSize;
}

export interface LayeredGraph {
  direction: Direction;
  nodes: LayeredNode[];
  groups: LayeredGroup[];
  edges: LayeredEdge[];
}

export interface LayeredOptions {
  curves?: boolean;
  /** Keep the text's order in each layer: no crossing reduction. */
  keepOrder?: boolean;
}

export interface Layered {
  nodes: Map<string, FlowBox>;
  /** Subgraphs, with the middle of their title across (`titleX`) where arrows pass by it. */
  groups: Map<string, FlowBox & { titleX?: number }>;
  /** Arrows this layout routes (not loops, nor arrows between a subgraph and what it holds). */
  edges: Map<number, { points: FlowPoint[]; label?: FlowBox }>;
}

const LAYER_GAP = 44;
const THIN_GAP = 16;
/** Beside a layer of labels: room for an arrow type's symbol before the label. */
const LABEL_GAP = 28;
const NODE_GAP = 28;
const EDGE_NODE_GAP = 16;
const EDGE_GAP = 12;
const PORT_STEP = 16;
const LOOP_ROOM = 26;
const LABEL_PAD = { w: 8, h: 4 };

type Kind = 'node' | 'block' | 'port' | 'dummy' | 'label' | 'title';

interface Item {
  key: string;
  kind: Kind;
  seq: number;
  /** Canonical size: `w` across the layer, `h` along the flow. */
  w: number;
  h: number;
  pad: number;
  layer: number;
  order: number;
  /** Canonical centre. */
  x: number;
  y: number;
  up: Link[];
  down: Link[];
  /** A block's own level. */
  inner?: Level;
  /** A port's place on its level's border, or a title's middle, as drawn (relative to the level's box). */
  at?: FlowPoint;
}

/** One step of an arrow between neighbouring layers: `a` above `b`. */
interface Link {
  a: Item;
  b: Item;
  seg: Seg;
  offA: number;
  offB: number;
  track: number;
}

/** An arrow's piece on one level, `from` and `to` as written. */
interface Seg {
  edge: number;
  from: Item;
  to: Item;
  /** Its ends pass on into a block through a port. */
  viaFrom: boolean;
  viaTo: boolean;
  label?: FlowSize;
  reversed: boolean;
  chain: Item[];
  links: Link[];
  labelItem?: Item;
  points: FlowPoint[];
  labelBox?: FlowBox;
}

interface Level {
  group?: LayeredGroup;
  dir: Direction;
  depth: number;
  items: Item[];
  segs: Seg[];
  ports: Map<number, Item>;
  portSide: Map<number, 'top' | 'bottom'>;
  /** Drawn size, and where each item sits in it. */
  size: FlowSize;
  boxes: Map<Item, FlowBox>;
  title?: Item;
}

const horizontal = (d: Direction) => d === 'LR' || d === 'RL';
const canon = (d: Direction, s: FlowSize): FlowSize => (horizontal(d) ? { w: s.h, h: s.w } : s);
const thin = (v: Item) => v.kind === 'dummy' || v.kind === 'port';
const solid = (v: Item) => v.kind === 'node' || v.kind === 'block';

export function layered(g: LayeredGraph, opts: LayeredOptions = {}): Layered {
  const groups = new Map(g.groups.map((x) => [x.id, x]));
  const nodeIds = new Map(g.nodes.map((n) => [n.id, n]));
  let seq = 0;
  const item = (key: string, kind: Kind, size: FlowSize = { w: 0, h: 0 }, pad = 0): Item => ({ key, kind, seq: seq++, w: size.w, h: size.h, pad, layer: 0, order: 0, x: 0, y: 0, up: [], down: [] });

  // --- Levels: the root and one per subgraph ---
  const levels = new Map<string | undefined, Level>();
  const depthOf = (id: string | undefined): number => (id ? 1 + depthOf(groups.get(id)?.parent) : 0);
  const level = (id: string | undefined): Level => {
    const known = levels.get(id);
    if (known) return known;
    const grp = id ? groups.get(id) : undefined;
    const made: Level = { group: grp, dir: grp?.direction ?? g.direction, depth: depthOf(id), items: [], segs: [], ports: new Map(), portSide: new Map(), size: { w: 0, h: 0 }, boxes: new Map() };
    levels.set(id, made);
    return made;
  };
  const items = new Map<string, Item>();
  /** A subgraph's block in its parent's level, made the first time something needs it. */
  const block = (id: string): Item => {
    const key = `g:${id}`;
    const known = items.get(key);
    if (known) return known;
    const grp = groups.get(id)!;
    const parent = grp.parent ? block(grp.parent) && level(grp.parent) : level(undefined);
    const made = item(key, 'block');
    made.inner = level(id);
    parent.items.push(made);
    items.set(key, made);
    return made;
  };
  level(undefined);
  for (const n of g.nodes) {
    const home = n.group && groups.has(n.group) ? n.group : undefined;
    if (home) block(home);
    const lv = level(home);
    const made = item(`n:${n.id}`, 'node', canon(lv.dir, n), n.loop ? LOOP_ROOM : 0);
    lv.items.push(made);
    items.set(made.key, made);
  }
  for (const grp of g.groups) block(grp.id);

  // --- Arrows: one piece per level they pass through ---
  const chainOf = (id: string): string[] => {
    const out: string[] = [];
    for (let p = nodeIds.has(id) ? nodeIds.get(id)!.group : groups.get(id)?.parent; p && groups.has(p) && !out.includes(p); p = groups.get(p)!.parent) out.push(p);
    return out;
  };
  const itemOf = (id: string) => items.get(nodeIds.has(id) ? `n:${id}` : `g:${id}`);
  const port = (grp: string, edge: number): Item => {
    const lv = level(grp);
    const known = lv.ports.get(edge);
    if (known) return known;
    const made = item(`p:${edge}`, 'port');
    lv.ports.set(edge, made);
    lv.items.push(made);
    return made;
  };
  const pieces = new Map<number, Seg[]>();
  const seg = (lv: Level, edge: number, from: Item, to: Item, viaFrom: boolean, viaTo: boolean, label?: FlowSize): Seg => {
    const s: Seg = { edge, from, to, viaFrom, viaTo, label, reversed: false, chain: [], links: [], points: [] };
    lv.segs.push(s);
    return s;
  };
  for (const e of g.edges) {
    if (e.from === e.to || !itemOf(e.from) || !itemOf(e.to)) continue;
    const [ca, cb] = [chainOf(e.from), chainOf(e.to)];
    const lca = ca.find((x) => cb.includes(x));
    const [ka, kb] = [lca ? ca.indexOf(lca) : ca.length, lca ? cb.indexOf(lca) : cb.length];
    const holder = (id: string, c: string[], k: number) => (k ? block(c[k - 1]!) : itemOf(id)!);
    const [ha, hb] = [holder(e.from, ca, ka), holder(e.to, cb, kb)];
    // A subgraph and what it holds: not laid out here
    if (ha === hb) continue;
    const out: Seg[] = [];
    for (let i = 0; i < ka; i++) out.push(seg(level(ca[i]), e.index, i ? block(ca[i - 1]!) : itemOf(e.from)!, port(ca[i]!, e.index), i > 0, false));
    out.push(seg(level(lca), e.index, ha, hb, ka > 0, kb > 0, e.label));
    for (let j = kb - 1; j >= 0; j--) out.push(seg(level(cb[j]), e.index, port(cb[j]!, e.index), j ? block(cb[j - 1]!) : itemOf(e.to)!, false, j > 0));
    pieces.set(e.index, out);
  }

  // --- Layers, outermost level first: a block's ports take the side its arrows come from ---
  const all = [...levels.values()];
  for (const lv of [...all].sort((a, b) => a.depth - b.depth)) layerLevel(lv);
  // --- Places, innermost first: a block's size comes from its insides ---
  for (const lv of [...all].sort((a, b) => b.depth - a.depth)) placeLevel(lv, opts, item);

  // --- Everything at its place on the page ---
  const out: Layered = { nodes: new Map(), groups: new Map(), edges: new Map() };
  const origin = new Map<Level, FlowPoint>();
  const walk = (lv: Level, at: FlowPoint) => {
    origin.set(lv, at);
    for (const [v, b] of lv.boxes) {
      const box = { x: at.x + b.x, y: at.y + b.y, w: b.w, h: b.h };
      if (v.kind === 'node') out.nodes.set(v.key.slice(2), box);
      if (v.kind === 'block') {
        const title = v.inner!.title?.at;
        out.groups.set(v.key.slice(2), title ? { ...box, titleX: at.x + title.x } : box);
        walk(v.inner!, box);
      }
    }
  };
  walk(level(undefined), { x: 0, y: 0 });
  const levelOf = new Map<Seg, Level>();
  for (const lv of all) for (const s of lv.segs) levelOf.set(s, lv);
  for (const [edge, segs] of pieces) {
    const points: FlowPoint[] = [];
    let label: FlowBox | undefined;
    for (const s of segs) {
      const at = origin.get(levelOf.get(s)!)!;
      const pts = s.points.map((p) => ({ x: p.x + at.x, y: p.y + at.y }));
      if (points.length && pts.length && near(points.at(-1)!, pts[0]!)) pts.shift();
      points.push(...pts);
      if (s.labelBox) label = { ...s.labelBox, x: s.labelBox.x + at.x, y: s.labelBox.y + at.y };
    }
    out.edges.set(edge, { points: opts.curves ? points : straighten(points), ...(label ? { label } : {}) });
  }
  return out;
}

const near = (a: FlowPoint, b: FlowPoint) => Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5;

/** Without repeated points or points in the middle of a straight run. */
function straighten(points: FlowPoint[]): FlowPoint[] {
  const out: FlowPoint[] = [];
  for (const p of points) {
    if (out.length && near(out.at(-1)!, p)) continue;
    if (out.length >= 2) {
      const [a, b] = [out.at(-2)!, out.at(-1)!];
      if ((Math.abs(a.x - b.x) < 0.01 && Math.abs(b.x - p.x) < 0.01) || (Math.abs(a.y - b.y) < 0.01 && Math.abs(b.y - p.y) < 0.01)) out.pop();
    }
    out.push(p);
  }
  return out;
}

// --- Layers ---

function layerLevel(lv: Level): void {
  const real = lv.items.filter((v) => v.kind !== 'port');
  const inner = lv.segs.filter((s) => s.from.kind !== 'port' && s.to.kind !== 'port');
  // Cycles: depth first from the sources, in text order; an arrow back up the path turns round
  const outs = new Map<Item, Seg[]>(real.map((v) => [v, []]));
  const ins = new Map<Item, number>(real.map((v) => [v, 0]));
  for (const s of inner) {
    outs.get(s.from)!.push(s);
    ins.set(s.to, ins.get(s.to)! + 1);
  }
  const state = new Map<Item, number>();
  const visit = (v: Item) => {
    state.set(v, 1);
    for (const s of outs.get(v)!) {
      const st = state.get(s.to);
      if (st === 1) s.reversed = true;
      else if (!st) visit(s.to);
    }
    state.set(v, 2);
  };
  for (const v of real) if (!ins.get(v) && !state.has(v)) visit(v);
  for (const v of real) if (!state.has(v)) visit(v);
  // Longest path from the sources; `minlen` 2 makes room for a label
  const up = (s: Seg) => (s.reversed ? s.to : s.from);
  const down = (s: Seg) => (s.reversed ? s.from : s.to);
  const minlen = (s: Seg) => (s.label ? 2 : 1);
  const succ = new Map<Item, Seg[]>(real.map((v) => [v, []]));
  const pred = new Map<Item, Seg[]>(real.map((v) => [v, []]));
  for (const s of inner) {
    succ.get(up(s))!.push(s);
    pred.get(down(s))!.push(s);
  }
  const waiting = new Map(real.map((v) => [v, pred.get(v)!.length]));
  const queue = real.filter((v) => !waiting.get(v));
  const topo: Item[] = [];
  for (let i = 0; i < queue.length; i++) {
    const v = queue[i]!;
    topo.push(v);
    for (const s of succ.get(v)!) {
      const w = down(s);
      w.layer = Math.max(w.layer, v.layer + minlen(s));
      waiting.set(w, waiting.get(w)! - 1);
      if (!waiting.get(w)) queue.push(w);
    }
  }
  // A source sits just above the first shape it leads to
  for (const v of [...topo].reverse()) if (!pred.get(v)!.length && succ.get(v)!.length) v.layer = Math.min(...succ.get(v)!.map((s) => down(s).layer - minlen(s)));
  const low = real.length ? Math.min(...real.map((v) => v.layer)) : 0;
  const tops = [...lv.ports].filter(([e]) => lv.portSide.get(e) === 'top');
  const shift = tops.length ? 1 - low : -low;
  for (const v of real) v.layer += shift;
  const last = real.length ? Math.max(...real.map((v) => v.layer)) : tops.length ? 0 : -1;
  for (const [e, p] of lv.ports) p.layer = lv.portSide.get(e) === 'top' ? 0 : last + 1;
  // Ports: in at the top, out at the bottom, whichever way the arrow points
  for (const s of lv.segs) {
    if (s.from.kind === 'port') s.reversed = lv.portSide.get(s.edge) !== 'top';
    else if (s.to.kind === 'port') s.reversed = lv.portSide.get(s.edge) === 'top';
    if (s.viaFrom) s.from.inner!.portSide.set(s.edge, s.reversed ? 'top' : 'bottom');
    if (s.viaTo) s.to.inner!.portSide.set(s.edge, s.reversed ? 'bottom' : 'top');
  }
}

// --- Places ---

function placeLevel(lv: Level, opts: LayeredOptions, item: (key: string, kind: Kind, size?: FlowSize, pad?: number) => Item): void {
  for (const v of lv.items) if (v.kind === 'block') Object.assign(v, canon(lv.dir, v.inner!.size));
  // Long arrows: a bend point in every layer they pass, the label in one of them
  const extra: Item[] = [];
  for (const s of lv.segs) {
    const [top, bottom] = s.reversed ? [s.to, s.from] : [s.from, s.to];
    const span = bottom.layer - top.layer;
    const at = top.layer + Math.max(1, Math.floor(span / 2));
    s.chain = [top];
    for (let l = top.layer + 1; l < bottom.layer; l++) {
      const label = s.label && l === at;
      const d = label ? item(`l:${s.edge}`, 'label', canon(lv.dir, { w: s.label!.w + LABEL_PAD.w, h: s.label!.h + LABEL_PAD.h })) : item(`d:${s.edge}`, 'dummy');
      d.layer = l;
      if (label) s.labelItem = d;
      s.chain.push(d);
      extra.push(d);
    }
    s.chain.push(bottom);
    for (let k = 0; k + 1 < s.chain.length; k++) {
      const link: Link = { a: s.chain[k]!, b: s.chain[k + 1]!, seg: s, offA: 0, offB: 0, track: 0 };
      s.links.push(link);
      link.a.down.push(link);
      link.b.up.push(link);
    }
  }
  // A subgraph's title, where arrows come in on its side (top down, or bottom up): a place of its own among the ports
  const titled = lv.dir === 'TB' || lv.dir === 'TD' ? 'top' : lv.dir === 'BT' ? 'bottom' : undefined;
  const side = [...lv.ports].filter(([e]) => lv.portSide.get(e) === titled).map(([, p]) => p);
  if (lv.group && side.length) {
    lv.title = item('t:', 'title', { w: lv.group.titleW, h: 0 });
    lv.title.layer = side[0]!.layer;
    extra.push(lv.title);
  }
  const everything = [...lv.items, ...extra];
  const count = everything.length ? Math.max(...everything.map((v) => v.layer)) + 1 : 0;
  const layers: Item[][] = Array.from({ length: count }, () => []);
  for (const v of everything) layers[v.layer]!.push(v);
  orderLayers(layers, opts.keepOrder);
  attach(lv, layers);
  placeAcross(layers);
  placeAlong(lv, layers, opts);
}

/** Crossing reduction: a depth-first start, then barycentre sweeps up and down with swaps; the best order wins. */
function orderLayers(layers: Item[][], keep?: boolean): void {
  const number = () => layers.forEach((l) => l.forEach((v, i) => (v.order = i)));
  for (const l of layers) l.sort((a, b) => a.seq - b.seq);
  number();
  if (keep) return;
  const snapshot = () => layers.map((l) => [...l]);
  let best = snapshot();
  let fewest = crossings(layers);
  // Depth first from the top, in text order
  const seen = new Set<Item>();
  const lists: Item[][] = layers.map(() => []);
  const visit = (v: Item) => {
    seen.add(v);
    lists[v.layer]!.push(v);
    for (const l of v.down) if (!seen.has(l.b)) visit(l.b);
  };
  for (const v of layers.flat().sort((a, b) => a.layer - b.layer || a.seq - b.seq)) if (!seen.has(v)) visit(v);
  lists.forEach((l, i) => layers[i]!.splice(0, l.length, ...l));
  number();
  const keepBest = () => {
    const c = crossings(layers);
    if (c < fewest) {
      fewest = c;
      best = snapshot();
      return true;
    }
    return false;
  };
  keepBest();
  let stale = 0;
  for (let round = 0; round < 40 && stale < 4 && fewest > 0; round++) {
    if (round % 2 === 0) for (let i = 1; i < layers.length; i++) sortLayer(layers[i]!, 'up');
    else for (let i = layers.length - 2; i >= 0; i--) sortLayer(layers[i]!, 'down');
    transpose(layers);
    stale = keepBest() ? 0 : stale + 1;
  }
  best.forEach((l, i) => (layers[i] = l));
  number();
}

const other = (l: Link, v: Item) => (l.a === v ? l.b : l.a);

function sortLayer(layer: Item[], side: 'up' | 'down'): void {
  const bary = new Map<Item, number>();
  for (const v of layer) {
    const ls = v[side];
    if (ls.length) bary.set(v, ls.reduce((s, l) => s + other(l, v).order, 0) / ls.length);
  }
  // A title keeps to the middle of the ports beside it
  const title = layer.find((v) => v.kind === 'title');
  if (title && bary.size) bary.set(title, [...bary.values()].reduce((a, b) => a + b, 0) / bary.size);
  const movable = layer.filter((v) => bary.has(v)).sort((a, b) => bary.get(a)! - bary.get(b)! || a.order - b.order);
  let k = 0;
  const next = layer.map((v) => (bary.has(v) ? movable[k++]! : v));
  next.forEach((v, i) => {
    layer[i] = v;
    v.order = i;
  });
}

/** Swaps neighbours while that crosses fewer arrows. */
function transpose(layers: Item[][]): void {
  const cost = (v: Item, w: Item) => {
    let c = 0;
    for (const side of ['up', 'down'] as const) for (const lv of v[side]) for (const lw of w[side]) if (other(lv, v).order > other(lw, w).order) c++;
    return c;
  };
  for (let pass = 0; pass < 4; pass++) {
    let better = false;
    for (const layer of layers)
      for (let i = 0; i + 1 < layer.length; i++) {
        const [v, w] = [layer[i]!, layer[i + 1]!];
        if (cost(v, w) > cost(w, v)) {
          layer[i] = w;
          layer[i + 1] = v;
          w.order = i;
          v.order = i + 1;
          better = true;
        }
      }
    if (!better) break;
  }
}

/** Crossings between neighbouring layers, by counting inversions. */
function crossings(layers: Item[][]): number {
  let total = 0;
  for (const layer of layers.slice(0, -1)) {
    const pairs = layer.flatMap((v) => v.down.map((l) => [l.a.order, l.b.order] as const)).sort((p, q) => p[0] - q[0] || p[1] - q[1]);
    const size = pairs.reduce((m, p) => Math.max(m, p[1]), 0) + 2;
    const tree: number[] = Array.from({ length: size }, () => 0);
    pairs.forEach(([, b], n) => {
      let below = 0;
      for (let i = b + 1; i > 0; i -= i & -i) below += tree[i]!;
      total += n - below;
      for (let i = b + 1; i < size; i += i & -i) tree[i]!++;
    });
  }
  return total;
}

/** Where each arrow leaves and reaches a shape: spread along its side, or at a block's port. */
function attach(lv: Level, layers: Item[][]): void {
  const portOffset = (v: Item, edge: number) => {
    const inner = v.inner!;
    const at = inner.ports.get(edge)!.at!;
    return horizontal(lv.dir) ? at.y - inner.size.h / 2 : at.x - inner.size.w / 2;
  };
  for (const v of layers.flat()) {
    if (!solid(v)) continue;
    for (const side of ['up', 'down'] as const) {
      const spread: Link[] = [];
      for (const l of v[side]) {
        const s = l.seg;
        const via = (s.from === v && s.viaFrom) || (s.to === v && s.viaTo);
        if (via) setOff(l, v, portOffset(v, s.edge));
        else spread.push(l);
      }
      spread.sort((p, q) => other(p, v).order - other(q, v).order || p.seg.edge - q.seg.edge);
      const step = spread.length > 1 ? Math.min(PORT_STEP, (v.w * 0.6) / (spread.length - 1)) : 0;
      spread.forEach((l, i) => setOff(l, v, (i - (spread.length - 1) / 2) * step));
    }
  }
}

const setOff = (l: Link, v: Item, off: number) => {
  if (l.a === v) l.offA = off;
  else l.offB = off;
};

/** Places across the layers: packed, then each shape moved towards the (lower) median of its neighbours, most connected first. */
function placeAcross(layers: Item[][]): void {
  const sep = (a: Item, b: Item) => a.w / 2 + a.pad + (thin(a) && thin(b) ? EDGE_GAP : thin(a) || thin(b) ? EDGE_NODE_GAP : NODE_GAP) + b.pad + b.w / 2;
  for (const layer of layers) layer.forEach((v, i) => (v.x = i ? layer[i - 1]!.x + sep(layer[i - 1]!, v) : 0));
  const flat = layers.flat();
  const want = (v: Item, side: 'up' | 'down'): number | undefined => {
    // A title: the middle of everything
    if (v.kind === 'title') return (Math.min(...flat.map((u) => u.x - u.w / 2)) + Math.max(...flat.map((u) => u.x + u.w / 2))) / 2;
    const ls = v[side];
    if (!ls.length) return undefined;
    const at = ls.map((l) => (l.a === v ? l.b.x + l.offB - l.offA : l.a.x + l.offA - l.offB)).sort((p, q) => p - q);
    // The lower median: with two neighbours, the line to the first runs straight
    return at[(at.length - 1) >> 1]!;
  };
  const rank = (v: Item, side: 'up' | 'down') => (v.kind === 'title' ? -1 : solid(v) ? v[side].length : 1e6);
  const place = (layer: Item[], side: 'up' | 'down') => {
    const done = layer.map(() => false);
    const turns = layer.map((_, i) => i).sort((i, j) => rank(layer[j]!, side) - rank(layer[i]!, side) || i - j);
    for (const i of turns) {
      const d = want(layer[i]!, side);
      if (d !== undefined) moveTo(layer, i, d, done, sep);
      done[i] = true;
    }
  };
  const rounds = ['up', 'down', 'up', 'down', 'up', 'down', 'up'] as const;
  for (const side of rounds) {
    if (side === 'down') for (let i = layers.length - 2; i >= 0; i--) place(layers[i]!, side);
    else for (let i = 1; i < layers.length; i++) place(layers[i]!, side);
  }
  const left = Math.min(...layers.flat().map((v) => v.x - v.w / 2 - v.pad));
  for (const v of layers.flat()) v.x -= left;
}

/** Moves layer[i] towards `x` as far as placed shapes allow, pushing unplaced ones along. */
function moveTo(layer: Item[], i: number, x: number, done: boolean[], sep: (a: Item, b: Item) => number): void {
  const v = layer[i]!;
  if (x < v.x) {
    let need = 0;
    for (let j = i - 1; j >= 0; j--) {
      need += sep(layer[j]!, layer[j + 1]!);
      if (done[j]) {
        x = Math.max(x, layer[j]!.x + need);
        break;
      }
    }
    v.x = x;
    for (let j = i - 1; j >= 0; j--) layer[j]!.x = Math.min(layer[j]!.x, layer[j + 1]!.x - sep(layer[j]!, layer[j + 1]!));
  } else if (x > v.x) {
    let need = 0;
    for (let j = i + 1; j < layer.length; j++) {
      need += sep(layer[j - 1]!, layer[j]!);
      if (done[j]) {
        x = Math.min(x, layer[j]!.x - need);
        break;
      }
    }
    v.x = x;
    for (let j = i + 1; j < layer.length; j++) layer[j]!.x = Math.max(layer[j]!.x, layer[j - 1]!.x + sep(layer[j - 1]!, layer[j]!));
  }
}

/** Places along the flow: layers with tracks for the bends between them; then the lines, and the drawn boxes. */
function placeAlong(lv: Level, layers: Item[][], opts: LayeredOptions): void {
  // Room inside the border, on each canonical side
  const p = lv.group?.pad ?? { top: 0, right: 0, bottom: 0, left: 0 };
  const pad =
    lv.dir === 'BT'
      ? { top: p.bottom, bottom: p.top, left: p.left, right: p.right }
      : lv.dir === 'LR'
        ? { top: p.left, bottom: p.right, left: p.top, right: p.bottom }
        : lv.dir === 'RL'
          ? { top: p.right, bottom: p.left, left: p.top, right: p.bottom }
          : { ...p };
  const portLayer = (l: Item[] | undefined) => !!l?.length && l.every((v) => v.kind === 'port' || v.kind === 'title');
  const band = layers.map((l) => Math.max(0, ...l.map((v) => v.h)));
  // Tracks: arrows going right start lower the further left they start, and the other way round
  const tracks = layers.slice(0, -1).map((l) => {
    const runs = l
      .flatMap((v) => v.down)
      .map((link) => ({ link, x1: link.a.x + link.offA, x2: link.b.x + link.offB }))
      .filter((r) => Math.abs(r.x1 - r.x2) >= 0.5);
    runs.sort((r, q) => {
      const [rr, qr] = [r.x2 > r.x1, q.x2 > q.x1];
      if (rr !== qr) return rr ? -1 : 1;
      return (rr ? q.x1 - r.x1 : r.x1 - q.x1) || r.link.seg.edge - q.link.seg.edge;
    });
    let most = 0;
    runs.forEach((r, i) => {
      const [lo, hi] = [Math.min(r.x1, r.x2), Math.max(r.x1, r.x2)];
      let t = 0;
      for (const q of runs.slice(0, i)) if (Math.min(q.x1, q.x2) < hi + EDGE_GAP / 2 && Math.max(q.x1, q.x2) > lo - EDGE_GAP / 2) t = Math.max(t, q.link.track + 1);
      r.link.track = t;
      most = Math.max(most, t + 1);
    });
    return most;
  });
  const solidLayer = (l: Item[]) => l.some(solid);
  const labelled = (l: Item[]) => l.some((v) => v.kind === 'label');
  const gapAt = (i: number) => {
    const base = portLayer(layers[i]) ? pad.top : portLayer(layers[i + 1]) ? pad.bottom : solidLayer(layers[i]!) && solidLayer(layers[i + 1]!) ? LAYER_GAP : labelled(layers[i]!) || labelled(layers[i + 1]!) ? LABEL_GAP : THIN_GAP;
    return Math.max(base, (tracks[i]! + 1) * EDGE_GAP);
  };
  const lengthOf = () => {
    let y = portLayer(layers[0]) ? 0 : pad.top;
    layers.forEach((_, i) => (y += band[i]! + (i + 1 < layers.length ? gapAt(i) : 0)));
    return layers.length && portLayer(layers.at(-1)) ? y : y + pad.bottom;
  };
  const flat = layers.flat();
  const right = flat.length ? Math.max(...flat.map((v) => v.x + v.w / 2 + v.pad)) : 0;
  // A subgraph is at least as wide as its title
  const minW = lv.group?.minW ?? 0;
  if (horizontal(lv.dir)) {
    const short = minW - lengthOf();
    if (short > 0) {
      pad.top += short / 2;
      pad.bottom += short / 2;
    }
  } else {
    const short = minW - (right + pad.left + pad.right);
    if (short > 0) {
      pad.left += short / 2;
      pad.right += short / 2;
    }
  }
  for (const v of flat) v.x += pad.left;
  const W = right + pad.left + pad.right;
  const H = lengthOf();
  const top: number[] = [];
  let y = portLayer(layers[0]) ? 0 : pad.top;
  layers.forEach((l, i) => {
    top[i] = y;
    for (const v of l) v.y = portLayer(l) ? (i ? H : 0) : y + band[i]! / 2;
    y += band[i]! + (i + 1 < layers.length ? gapAt(i) : 0);
  });
  const trackY = (link: Link) => {
    const i = link.a.layer;
    const gap = gapAt(i);
    const n = tracks[i]!;
    const from = top[i]! + band[i]!;
    // Next to a subgraph's title, the bends keep to the side away from it
    return portLayer(layers[i]) ? from + gap - (n - link.track) * EDGE_GAP : from + ((link.track + 1) * gap) / (n + 1);
  };

  // Lines, canonical
  for (const s of lv.segs) {
    let pts: FlowPoint[] = [];
    if (opts.curves) {
      // Straight through each layer it passes, bending only between layers
      const first = s.links[0]!;
      const end = s.links.at(-1)!;
      const via = [{ x: first.a.x + first.offA, y: first.a.y + first.a.h / 2 }];
      for (const v of s.chain.slice(1, -1)) via.push({ x: v.x, y: top[v.layer]! }, { x: v.x, y: top[v.layer]! + band[v.layer]! });
      via.push({ x: end.b.x + end.offB, y: end.b.y - end.b.h / 2 });
      pts.push(via[0]!);
      for (let k = 0; k + 1 < via.length; k++) {
        const [a, b] = [via[k]!, via[k + 1]!];
        const dy = (b.y - a.y) / 2;
        pts.push({ x: a.x, y: a.y + dy }, { x: b.x, y: b.y - dy }, b);
      }
    } else {
      for (const l of s.links) {
        const xa = l.a.x + l.offA;
        const xb = l.b.x + l.offB;
        const ya = l.a.y + l.a.h / 2;
        const yb = l.b.y - l.b.h / 2;
        if (Math.abs(xa - xb) < 0.5) pts.push({ x: xa, y: ya }, { x: xa, y: yb });
        else {
          const ty = trackY(l);
          pts.push({ x: xa, y: ya }, { x: xa, y: ty }, { x: xb, y: ty }, { x: xb, y: yb });
        }
      }
      pts = straighten(pts);
    }
    if (s.reversed) pts.reverse();
    s.points = pts.map((q) => toReal(lv.dir, W, H, q));
    if (s.labelItem && s.label) {
      const c = toReal(lv.dir, W, H, { x: s.labelItem.x, y: s.labelItem.y });
      s.labelBox = { x: c.x - s.label.w / 2, y: c.y - s.label.h / 2, w: s.label.w, h: s.label.h };
    }
  }
  lv.size = horizontal(lv.dir) ? { w: H, h: W } : { w: W, h: H };
  if (lv.title) lv.title.at = toReal(lv.dir, W, H, { x: lv.title.x, y: lv.title.y });
  for (const v of lv.items) {
    const c = toReal(lv.dir, W, H, { x: v.x, y: v.y });
    const real = horizontal(lv.dir) ? { w: v.h, h: v.w } : { w: v.w, h: v.h };
    if (v.kind === 'port') v.at = c;
    else lv.boxes.set(v, { x: c.x - real.w / 2, y: c.y - real.h / 2, w: real.w, h: real.h });
  }
}

/** A canonical point on the page, in a box `W` across and `H` along the flow. */
function toReal(dir: Direction, W: number, H: number, p: FlowPoint): FlowPoint {
  if (dir === 'BT') return { x: p.x, y: H - p.y };
  if (dir === 'LR') return { x: p.y, y: p.x };
  if (dir === 'RL') return { x: H - p.y, y: p.x };
  return { x: p.x, y: p.y };
}
