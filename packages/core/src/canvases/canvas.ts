// Canvas layout operations on the Y.Doc, plus pure geometry for align, distribute and group frames.
// Every structural edit runs as one transaction with ORIGIN_CANVAS, so the canvas undo stack tracks it
// and text edits (other origins) stay out of it.

import * as Y from 'yjs';
import type { FileMeta } from '../api.ts';
import { CANVAS_NODE, DEFAULT_NODE_WIDTH, FILE_NODE, NEW_NOTE_WIDTH, TEXT_NODE, isSafeId, isoNow, newBlock, newId, type GroupManifest } from './format.ts';
import { joinPages, splitPages } from './format.ts';
import { applyTextDiff, groupsMap, insertNode, setNodePages, nodePages, nodesMap, type NodeMap } from './ydoc.ts';
import { unmarked } from '../syntax/marked-words.ts';

export const ORIGIN_CANVAS = 'lanka:canvas';
export const GRID = 26;
export const MIN_NODE_WIDTH = 200;
export const MAX_NODE_WIDTH = 1600;
export const GROUP_PADDING = 14;
/** Farthest a moved or new note may land from its nearest other note (layout.ts): about two default note widths. */
export const MAX_GAP = 2 * DEFAULT_NODE_WIDTH;
export const DEFAULT_GROUP_ACCENT = '64748b';

export interface Rect {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Point {
  id: string;
  x: number;
  y: number;
}

export type AlignAxis = 'left' | 'centerX' | 'right' | 'top' | 'centerY' | 'bottom';

/** The canvas's undo: one step per canvas action, and one per editing session for `editorOrigins` (a note editor's
 *  sync and its own undo, as origins or their classes), which merge until `stopCapturing()` or the next canvas action. */
export function createUndoManager(doc: Y.Doc, editorOrigins: unknown[] = []): Y.UndoManager {
  const um = new Y.UndoManager([nodesMap(doc), groupsMap(doc)], {
    trackedOrigins: new Set([ORIGIN_CANVAS, ...editorOrigins]),
    captureTimeout: 2 ** 31,
  });
  const split = (tr: Y.Transaction) => {
    if (tr.origin === ORIGIN_CANVAS) um.stopCapturing();
  };
  doc.on('beforeTransaction', split);
  doc.on('afterTransaction', split);
  const destroy = um.destroy.bind(um);
  um.destroy = () => {
    doc.off('beforeTransaction', split);
    doc.off('afterTransaction', split);
    destroy();
  };
  return um;
}

const canvasTx = (doc: Y.Doc, fn: () => void) => doc.transact(fn, ORIGIN_CANVAS);

// --- Node operations ---

export function maxZ(doc: Y.Doc): number {
  let z = 0;
  nodesMap(doc).forEach((n) => (z = Math.max(z, Number(n.get('z')) || 0)));
  return z;
}

/** Adds an empty Text Node with its top-left at (x, y), in front of all others. Returns its id. */
export function addTextNode(doc: Y.Doc, x: number, y: number, body = '', title?: string, w = NEW_NOTE_WIDTH): string {
  const id = newId();
  canvasTx(doc, () => {
    insertNode(doc, newBlock({ id, type: TEXT_NODE, x: round(x), y: round(y), w, z: maxZ(doc) + 1, ...(title ? { text: { title } } : {}) }), body);
  });
  return id;
}

// --- Canvas notes ---

export const CANVAS_NODE_WIDTH = 320;
/** A canvas note's height as drawn, near enough for placing it: its glass and header. */
export const CANVAS_NODE_HEIGHT = 230;

/** The canvas a canvas note shows; none for any other note. */
export function lensTarget(node: Y.Map<unknown> | undefined): string | undefined {
  if (node?.get('type') !== CANVAS_NODE) return undefined;
  const c = (node.get('lens') as { canvas?: unknown } | undefined)?.canvas;
  return isSafeId(c) ? c : undefined;
}

/** A canvas note showing `canvas`, its top-left at (x, y), in front of all others. Returns its id. */
export function addCanvasNode(doc: Y.Doc, canvas: string, x: number, y: number, w = CANVAS_NODE_WIDTH, title?: string): string {
  const id = newId();
  canvasTx(doc, () => insertNode(doc, newBlock({ id, type: CANVAS_NODE, x: round(x), y: round(y), w, z: maxZ(doc) + 1, lens: { canvas }, ...(title ? { text: { title } } : {}) })));
  return id;
}

/** Points a canvas note at another canvas. */
export function setNodeCanvas(doc: Y.Doc, id: string, canvas: string): void {
  const n = nodesMap(doc).get(id);
  if (n?.get('type') === CANVAS_NODE && isSafeId(canvas)) canvasTx(doc, () => n.set('lens', { canvas }));
}

/** A canvas note taken out: a plain note whose text is `name`; the canvas stays in its project. */
export function takeOutCanvas(doc: Y.Doc, id: string, name: string): void {
  const n = nodesMap(doc).get(id);
  if (n?.get('type') !== CANVAS_NODE) return;
  canvasTx(doc, () => {
    n.set('type', TEXT_NODE);
    n.delete('lens');
    setNodePages(n, [name]);
  });
}

export const FILE_NODE_WIDTH = 280;

/** A new file node's width for what it shows. */
export function fileNodeWidth(f: FileMeta): number {
  if (f.fileType === 'pdf') return 360;
  if (f.mime?.startsWith('image/') || f.mime?.startsWith('video/')) return (f.thumbnailAspectRatio ?? 1) < 0.8 ? 240 : 340;
  return 260;
}

/** Adds a file node (bytes already stored by the server). */
export function addFileNode(doc: Y.Doc, id: string, x: number, y: number, file: FileMeta, content?: string, w = FILE_NODE_WIDTH): void {
  canvasTx(doc, () => {
    insertNode(doc, newBlock({ id, type: FILE_NODE, x: round(x), y: round(y), w, z: maxZ(doc) + 1, content, file: JSON.parse(JSON.stringify(file)) }));
  });
}

export function moveNodes(doc: Y.Doc, points: Point[]): void {
  const nodes = nodesMap(doc);
  canvasTx(doc, () => {
    for (const p of points) {
      const n = nodes.get(p.id);
      if (!n) continue;
      if (n.get('x') !== round(p.x)) n.set('x', round(p.x));
      if (n.get('y') !== round(p.y)) n.set('y', round(p.y));
    }
  });
}

/** Moves nodes and raises them above the rest (a drop). */
export function dropNodes(doc: Y.Doc, points: Point[]): void {
  canvasTx(doc, () => {
    moveNodes(doc, points);
    bringToFront(doc, points.map((p) => p.id));
  });
}

export function setNodeWidth(doc: Y.Doc, id: string, w: number): void {
  const n = nodesMap(doc).get(id);
  const width = round(clamp(w, MIN_NODE_WIDTH, MAX_NODE_WIDTH));
  if (n && n.get('w') !== width) canvasTx(doc, () => n.set('w', width));
}

/** A note's title: the header title, else the first non-empty line (heading marks dropped). */
export function nodeDisplayTitle(node: NodeMap): string {
  return displayTitle((node.get('text') as { title?: unknown } | undefined)?.title, nodePages(node)?.get(0)?.toString());
}

/** Same rule for a node's stored title and body text. */
export function displayTitle(title: unknown, body: string | undefined): string {
  const custom = typeof title === 'string' ? title.trim() : '';
  if (custom) return custom;
  const lines = body?.split('\n');
  const cover = /^!\[cover:([^\]]*)\]\(.+\)\s*$/i.exec(lines?.[0] ?? '');
  const first = lines?.find((l, i) => (i !== 0 || !cover) && l.trim() !== '') || cover?.[1]?.trimStart();
  return first ? unmarked(first.replace(/^\s*#{1,6}\s+/, '')).trim() : '';
}

/** Sets the node's header title (empty removes it), as one undo step. */
export function setNodeTitle(doc: Y.Doc, id: string, title: string): void {
  const n = nodesMap(doc).get(id);
  if (!n) return;
  const meta = (n.get('text') as Record<string, unknown> | undefined) ?? {};
  const next = { ...meta, title: title.trim() || undefined };
  if (next.title === meta.title) return;
  canvasTx(doc, () => n.set('text', JSON.parse(JSON.stringify(next))));
}

export function bringToFront(doc: Y.Doc, ids: string[]): void {
  const nodes = nodesMap(doc);
  const zOf = (id: string) => Number(nodes.get(id)?.get('z')) || 0;
  const targets = ids.filter((id) => nodes.has(id));
  const othersMax = Math.max(-Infinity, ...[...nodes.keys()].filter((id) => !targets.includes(id)).map(zOf));
  if (targets.length === 0 || Math.min(...targets.map(zOf)) > othersMax) return;
  const top = maxZ(doc);
  canvasTx(doc, () => {
    targets.sort((a, b) => zOf(a) - zOf(b)).forEach((id, i) => nodes.get(id)!.set('z', top + 1 + i));
  });
}

/** Deletes nodes and drops them from groups; groups left empty are removed. */
export function deleteNodes(doc: Y.Doc, ids: string[]): void {
  if (ids.length === 0) return;
  const gone = new Set(ids);
  canvasTx(doc, () => {
    for (const id of ids) nodesMap(doc).delete(id);
    const groups = groupsMap(doc);
    for (const [gid, g] of [...groups.entries()]) {
      const members = g.memberIDs.filter((m) => !gone.has(m));
      if (members.length === g.memberIDs.length) continue;
      if (members.length === 0) groups.delete(gid);
      else groups.set(gid, { ...g, memberIDs: members });
    }
  });
}

// --- Pages ---

/**
 * Turns `<!-- page -->` lines typed inside a page into real page breaks.
 * Returns the index of the page that holds the text after the first break (or -1 if none).
 */
export function splitPageBreaks(doc: Y.Doc, id: string): number {
  const pages = nodePages(nodesMap(doc).get(id) ?? new Y.Map());
  if (!pages) return -1;
  let first = -1;
  canvasTx(doc, () => {
    for (let i = pages.length - 1; i >= 0; i--) {
      const parts = splitPages(pages.get(i).toString());
      if (parts.length < 2) continue;
      applyTextDiff(pages.get(i), parts[0]!);
      pages.insert(i + 1, parts.slice(1).map((t) => new Y.Text(t)));
      first = i + 1;
    }
  });
  return first;
}

/** A Text Node's title and full body (pages joined by the page marker), or undefined for other nodes. */
export function nodeText(doc: Y.Doc, id: string): { title: string; text: string } | undefined {
  const node = nodesMap(doc).get(id);
  const pages = node && nodePages(node);
  if (!node || !pages) return undefined;
  return { title: String((node.get('text') as { title?: unknown } | undefined)?.title ?? ''), text: joinPages(pages.toArray().map((t) => t.toString())) };
}

/**
 * Rough rendered height of a note's first page at width `w` (no layout engine on the server): the header, wrapped
 * lines, headings, table rows, pictures, code blocks and flowcharts by their size (other Mermaid shows as code).
 * Browsers report the real one (`node_height`).
 */
/** Stands for a page break while estimating heights. */
const PAGE_MARK = '\u0000page';

/** `![…](…)` on a line, in one pass: a regex backtracks over a long line of open picture links. */
const hasPicture = (line: string) => {
  const open = line.indexOf('![');
  const mid = open < 0 ? -1 : line.indexOf('](', open);
  return mid >= 0 && line.indexOf(')', mid + 3) >= 0;
};

/** Room a page divider takes where a page starts (pages draw stacked, `.lk-page-break`). */
export const PAGE_BREAK_ROOM = 34;

export function estimateNoteHeight(text: string, w = 280): number {
  const lines = splitPages(text).join(`\n${PAGE_MARK}\n`).split('\n');
  const perLine = Math.max(16, Math.floor((w - 28) / 7.4));
  let h = 44;
  let countedTasks = false;
  for (let i = 0; i < lines.length; i++) {
    if (!countedTasks && /^\s*(?:[-*+]|\d+[.)])\s+\[[ xX]\]\s/.test(lines[i]!)) {
      h += 36;
      countedTasks = true;
    }
    const line = lines[i]!;
    const fence = /^\s*(```|~~~)\s*(\S*)/.exec(line);
    if (fence) {
      let end = lines.findIndex((l, j) => j > i && l.trim().startsWith(fence[1]!));
      if (end < 0) end = lines.length;
      const body = lines.slice(i + 1, end);
      h += fence[2] === 'mermaid' ? diagramHeight(body) : 24 + 20 * body.length;
      i = end;
    } else if (line === PAGE_MARK) h += PAGE_BREAK_ROOM;
    else if (!line.trim()) h += 8;
    else if (/^\s*\|?\s*:?-{3,}/.test(line)) continue;
    else if (/^\s*\|/.test(line)) h += 37;
    else if (i === 0 && /^!\[cover:/i.test(line) && hasPicture(line)) h += Math.min(220, Math.round(w * 0.4));
    else if (hasPicture(line)) h += Math.round((w - 28) * 0.6);
    else h += Math.max(1, Math.ceil(line.length / perLine)) * (/^#{1,6}\s/.test(line) ? 30 : 22);
  }
  return Math.min(Math.round(h), 6000);
}

/** A Mermaid block's drawn height: a flowchart's from its direction and statement count, a sequence diagram's from its
 *  rows; any other type shows as code. */
export function diagramHeight(body: string[]): number {
  const lines = body.map((l) => l.trim()).filter((l) => l && !l.startsWith('%%'));
  const head = lines[0] ?? '';
  const n = Math.max(1, lines.length - 1);
  if (/^(flowchart|graph)(\s+(TD|TB|BT))?\s*$/.test(head)) return 80 + 90 * n;
  if (/^(flowchart|graph)/.test(head)) return 120 + 30 * n;
  if (/^sequenceDiagram\b/.test(head)) return 160 + 44 * lines.slice(1).filter((l) => !/^(participant|actor|create|autonumber|title|box|end|activate|deactivate|destroy)\b/.test(l)).length;
  return 48 + 20 * body.length;
}

// --- Groups ---

export function createGroup(doc: Y.Doc, memberIDs: string[], title = 'New Group'): string | undefined {
  const members = [...new Set(memberIDs)].filter((id) => nodesMap(doc).has(id));
  if (members.length < 2) return undefined;
  const id = newId();
  canvasTx(doc, () => {
    groupsMap(doc).set(id, { title, accentColorHex: DEFAULT_GROUP_ACCENT, createdAt: isoNow(), memberIDs: members } as GroupManifest);
  });
  return id;
}

export function renameGroup(doc: Y.Doc, id: string, title: string): void {
  const g = groupsMap(doc).get(id);
  if (g && g.title !== title) canvasTx(doc, () => groupsMap(doc).set(id, { ...g, title }));
}

/** Removes the group frame; its nodes stay. */
export function ungroup(doc: Y.Doc, ids: string[]): void {
  canvasTx(doc, () => ids.forEach((id) => groupsMap(doc).delete(id)));
}

// --- Geometry ---

export function boundingBox(rects: Rect[]): Omit<Rect, 'id'> | undefined {
  if (rects.length === 0) return undefined;
  const minX = Math.min(...rects.map((r) => r.x));
  const minY = Math.min(...rects.map((r) => r.y));
  const maxX = Math.max(...rects.map((r) => r.x + r.w));
  const maxY = Math.max(...rects.map((r) => r.y + r.h));
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

/** Frame around a group's members, padded by GROUP_PADDING. */
export function groupFrame(members: Rect[]): Omit<Rect, 'id'> | undefined {
  const box = boundingBox(members);
  if (!box) return undefined;
  const p = GROUP_PADDING;
  return { x: box.x - p, y: box.y - p, w: box.w + 2 * p, h: box.h + 2 * p };
}

/** Room kept between rects that aligning would otherwise put on top of each other. */
export const STACK_GAP = GRID;

/**
 * New positions that align rects to an edge or centre of their bounding box (Weave's rules). Rects that would overlap
 * stack instead, in their order: down a column (left, centre, right) or along a row (top, middle, bottom).
 */
export function alignRects(rects: Rect[], axis: AlignAxis): Point[] {
  const box = boundingBox(rects);
  if (!box || rects.length < 2) return [];
  const column = axis === 'left' || axis === 'centerX' || axis === 'right';
  return unstack(rects, rects.map((r) => {
    switch (axis) {
      case 'left':
        return { id: r.id, x: box.x, y: r.y };
      case 'right':
        return { id: r.id, x: box.x + box.w - r.w, y: r.y };
      case 'centerX':
        return { id: r.id, x: box.x + box.w / 2 - r.w / 2, y: r.y };
      case 'top':
        return { id: r.id, x: r.x, y: box.y };
      case 'bottom':
        return { id: r.id, x: r.x, y: box.y + box.h - r.h };
      case 'centerY':
        return { id: r.id, x: r.x, y: box.y + box.h / 2 - r.h / 2 };
    }
  }), column);
}

function unstack(rects: Rect[], points: Point[], column: boolean): Point[] {
  const size = new Map(rects.map((r) => [r.id, column ? r.h : r.w]));
  const order = [...points].sort((a, b) => (column ? a.y - b.y || a.x - b.x : a.x - b.x || a.y - b.y));
  const moved = new Map<string, Point>();
  let end = -Infinity;
  for (const p of order) {
    const at = column ? p.y : p.x;
    const start = at < end + STACK_GAP ? end + STACK_GAP : at;
    end = start + size.get(p.id)!;
    moved.set(p.id, column ? { ...p, y: start } : { ...p, x: start });
  }
  return points.map((p) => moved.get(p.id)!);
}

/** Evens out centre-to-centre spacing (needs 3+); the first and last by leading edge stay put. */
export function distributeRects(rects: Rect[], horizontal: boolean): Point[] {
  if (rects.length < 3) return [];
  const center = (r: Rect) => (horizontal ? r.x + r.w / 2 : r.y + r.h / 2);
  const sorted = [...rects].sort((a, b) => (horizontal ? a.x - b.x : a.y - b.y));
  const first = center(sorted[0]!);
  const step = (center(sorted[sorted.length - 1]!) - first) / (sorted.length - 1);
  return sorted.map((r, i) => {
    if (i === 0 || i === sorted.length - 1) return { id: r.id, x: r.x, y: r.y };
    const c = first + step * i;
    return horizontal ? { id: r.id, x: c - r.w / 2, y: r.y } : { id: r.id, x: r.x, y: c - r.h / 2 };
  });
}

export const snap = (v: number, grid = GRID) => Math.round(v / grid) * grid;

// --- Focus mode ---

/** Height never pushes the zoom below this (tall pages scroll instead); width may, down to FOCUS_FLOOR_ZOOM. */
export const FOCUS_MIN_ZOOM = 0.85;
export const FOCUS_FLOOR_ZOOM = 0.4;
export const FOCUS_MAX_ZOOM = 1.5;
export const FOCUS_PADDING = 48;
/** Page width may zoom in this far. */
export const FOCUS_WIDTH_MAX_ZOOM = 3;

/** `page`: the whole node fits (zoom capped). `width`: the node fills the free width; tall ones scroll. */
export type FocusFit = 'page' | 'width';

export interface FocusView {
  x: number;
  y: number;
  zoom: number;
  /** Tallest the node may be (flow units) before its body scrolls. */
  maxHeight: number;
}

/**
 * Camera for focusing one node: fit it in the screen with the zoom capped both ways, so small nodes
 * don't get huge and large ones don't get tiny. A node taller than the screen keeps its top in view
 * and scrolls inside. `left`/`right`: room taken by panels floating over the screen's edges.
 */
export function focusView(
  node: Omit<Rect, 'id'>,
  screen: { w: number; h: number; left?: number; right?: number },
  { pad = FOCUS_PADDING, fit = 'page' }: { pad?: number; fit?: FocusFit } = {},
): FocusView {
  const left = screen.left ?? 0;
  const free = screen.w - left - (screen.right ?? 0);
  const availW = Math.max(free - 2 * pad, 1);
  const availH = Math.max(screen.h - 2 * pad, 1);
  const fitW = availW / Math.max(node.w, 1);
  const fitH = availH / Math.max(node.h, 1);
  const zoom = fit === 'width' ? clamp(fitW, FOCUS_FLOOR_ZOOM, FOCUS_WIDTH_MAX_ZOOM) : clamp(Math.min(fitW, Math.max(fitH, FOCUS_MIN_ZOOM)), FOCUS_FLOOR_ZOOM, FOCUS_MAX_ZOOM);
  const maxHeight = availH / zoom;
  const h = Math.min(node.h, maxHeight);
  const cx = node.x + node.w / 2;
  const cy = node.y + h / 2;
  return { x: left + free / 2 - cx * zoom, y: screen.h / 2 - cy * zoom, zoom, maxHeight };
}

const round = (v: number) => Math.round(v * 100) / 100;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
