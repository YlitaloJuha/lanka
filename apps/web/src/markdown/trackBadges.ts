// Spec tracking on rendered flowcharts: tracked shapes get their state's outline (and fill, when colouring by state),
// a badge with the state's icon at the top right (the priority's arrows beside it), the owner's initials at the bottom
// right and a blocked sign at the top left. Drawn into the diagram's SVG after each render (markdown.css styles them).

import { ARROW_TYPE_INFO, PRIORITY_LABELS, diagramModel, hasArrowLine, ownerOf, splitTrackLines, todayIso, trackDiagramOf, trackLinesOf, type CanvasOutline, type TrackLine, type TrackPriority, type TrackState } from '@lanka/core';
import { colorFor, initials } from '../presence.ts';
import { popMark } from '../motion.ts';
import { iconElements } from './arrowTypes.ts';
import { stateLook, trackSummary, type StateLook } from '../ui/StateBadge.tsx';

const SVG = 'http://www.w3.org/2000/svg';
const LOOKS: StateLook[] = ['not-planned', 'planned', 'in-progress', 'done', 'late'];

interface Painted {
  id: string;
  el: SVGGraphicsElement;
  look?: StateLook;
  owner?: { id?: string; name: string };
  priority?: TrackPriority;
  summary: string;
}

function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

/** A shape's group: plain shapes, and flowchart icon and image shapes. */
export const SHAPE_G = 'g.node, g.icon-shape, g.image-shape';

/** Mermaid's element for each flowchart shape id, subgraphs too. */
function elementsById(root: Element): Map<string, SVGGraphicsElement> {
  const out = new Map<string, SVGGraphicsElement>();
  for (const g of root.querySelectorAll<SVGGElement>(SHAPE_G)) {
    const id = /-flowchart-(.+)-\d+$/.exec(g.id)?.[1];
    if (id && !out.has(id)) out.set(id, g);
  }
  const svgId = root.querySelector('svg')?.id;
  if (svgId) for (const g of root.querySelectorAll<SVGGElement>('g.cluster')) if (g.id.startsWith(`${svgId}-`)) out.set(g.id.slice(svgId.length + 1), g);
  return out;
}

/** The shape itself, not its group (its connect handles reach past the edge). */
const shapeOf = (el: SVGGraphicsElement) => (el instanceof SVGGElement ? el.querySelector<SVGGraphicsElement>(':scope > .label-container, :scope > rect, :scope > path, :scope > polygon, :scope > circle') : null) ?? el;

/** A shape's box in its group: `getBBox` leaves out the element's own transform, which a drawing may set on its shapes. */
const boxOf = (shape: SVGGraphicsElement, host: Element): DOMRect => {
  const b = shape.getBBox();
  const m = shape === host ? undefined : shape.transform?.baseVal.consolidate()?.matrix;
  if (!m) return b;
  const xs = [b.x, b.x + b.width].flatMap((x) => [b.y, b.y + b.height].map((y) => ({ x: x * m.a + y * m.c + m.e, y: x * m.b + y * m.d + m.f })));
  const [left, top] = [Math.min(...xs.map((c) => c.x)), Math.min(...xs.map((c) => c.y))];
  return new DOMRect(left, top, Math.max(...xs.map((c) => c.x)) - left, Math.max(...xs.map((c) => c.y)) - top);
};

/** How much smaller or larger the diagram is drawn than its own units. */
const drawnScale = (root: Element) => {
  const svg = root.querySelector('svg');
  const box = svg?.viewBox.baseVal;
  return svg && box?.width && svg.clientWidth ? svg.clientWidth / box.width : 1;
};

const hasFacts = (l: TrackLine) => !!(l.state || l.due || l.owner || l.priority || l.parent || l.blockedBy?.length);

function shapesIn(root: Element, code: string, today: string, blocked?: Set<string>): Painted[] {
  if (!trackDiagramOf(splitTrackLines(code).code)) return [];
  const lines = new Map<string, TrackLine>();
  for (const l of trackLinesOf(code)) if (!lines.has(l.id)) lines.set(l.id, l);
  if (!lines.size) return [];
  const out: Painted[] = [];
  const els = elementsById(root);
  for (const [id, f] of lines) {
    const el = els.get(id);
    if (!hasFacts(f) || !(el instanceof SVGGraphicsElement)) continue;
    const owner = ownerOf(f.owner);
    const look = stateLook(f as { state?: TrackState; due?: string }, today);
    if (look || owner || f.priority || blocked?.has(id)) out.push({ id, el, look, owner, ...(f.priority ? { priority: f.priority } : {}), summary: trackSummary(f, owner?.name, today) });
  }
  return out;
}

/** The state's icon, drawn small: the same shapes as the app's icons (dashed, plain, dot, check, alert). */
function stateBadge(look: StateLook): SVGGElement {
  const g = svgEl('g', { class: `lk-track-badge lk-track-state is-${look}` });
  g.append(svgEl('circle', { class: 'lk-tb-bg', r: 7.5 }));
  g.append(svgEl('circle', { class: `lk-tb-ring ${look === 'not-planned' ? 'is-dashed' : ''} ${look === 'done' ? 'is-filled' : ''}`, r: 5 }));
  if (look === 'in-progress') g.append(svgEl('circle', { class: 'lk-tb-mark-fill', r: 2 }));
  if (look === 'done') g.append(svgEl('path', { class: 'lk-tb-check', d: 'M-2.4 0.1 L-0.6 1.9 L2.5 -1.6' }));
  if (look === 'late') {
    g.append(svgEl('path', { class: 'lk-tb-mark', d: 'M0 -2.6 V0.4' }));
    g.append(svgEl('circle', { class: 'lk-tb-mark-fill', cy: 2.3, r: 0.9 }));
  }
  return g;
}

/** Lucide's arrows (chevrons up and down, equal) in a small circle. */
const PRIORITY_PATHS: Record<TrackPriority, string[]> = {
  'very-high': ['m17 11-5-5-5 5', 'm17 18-5-5-5 5'],
  high: ['m18 15-6-6-6 6'],
  medium: ['M5 9h14', 'M5 15h14'],
  low: ['m6 9 6 6 6-6'],
  'very-low': ['m7 6 5 5 5-5', 'm7 13 5 5 5-5'],
};

function priorityBadge(p: TrackPriority): SVGGElement {
  const g = svgEl('g', { class: `lk-track-badge lk-track-priority is-${p}` });
  g.append(svgEl('circle', { class: 'lk-tb-bg', r: 7.5 }));
  const icon = svgEl('g', { transform: 'translate(-6, -6) scale(0.5)' });
  for (const d of PRIORITY_PATHS[p]) icon.append(svgEl('path', { d }));
  g.append(icon);
  return g;
}

/** Lucide's ban sign: a blocker isn't done. */
function blockedBadge(): SVGGElement {
  const g = svgEl('g', { class: 'lk-track-badge lk-track-blocked' });
  g.append(svgEl('circle', { class: 'lk-tb-bg', r: 7.5 }));
  const icon = svgEl('g', { transform: 'translate(-6, -6) scale(0.5)' });
  icon.append(svgEl('circle', { cx: 12, cy: 12, r: 10 }), svgEl('path', { d: 'm4.9 4.9 14.2 14.2' }));
  g.append(icon);
  return g;
}

function ownerBadge(owner: { id?: string; name: string }): SVGGElement {
  const g = svgEl('g', { class: 'lk-track-badge lk-track-owner' });
  // Inline, so the picture's own `circle` rules don't win
  const dot = svgEl('circle', { r: 8.5 });
  dot.style.fill = colorFor(owner.id ?? owner.name);
  g.append(dot);
  const text = svgEl('text', { 'text-anchor': 'middle', dy: '0.35em' });
  text.textContent = initials(owner.name);
  g.append(text);
  return g;
}

const THUMB = ['M7 10v12', 'M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z'];

/** A proposal's votes: the thumbs-up icon (lucide's) and the count, filled when you voted. */
function voteBadge(v: { count: number; mine: boolean }): SVGGElement {
  const g = svgEl('g', { class: `lk-track-badge lk-track-votes ${v.mine ? 'is-mine' : ''}` });
  const w = 22 + String(v.count).length * 6.5;
  g.append(svgEl('rect', { x: -w / 2, y: -8, width: w, height: 16, rx: 8 }));
  const icon = svgEl('g', { transform: `translate(${-w / 2 + 4}, -5) scale(0.42)` });
  for (const d of THUMB) icon.append(svgEl('path', { d }));
  g.append(icon);
  const text = svgEl('text', { x: -w / 2 + 16, dy: '0.35em' });
  text.textContent = String(v.count);
  g.append(text);
  return g;
}

/**
 * Paints `root`'s rendered diagram for the `%% lanka` lines in `code` (and late Gantt bars); `votes` by shape id;
 * `blocked`: the shape ids with a blocker that isn't done. Safe to call again. Returns the shapes that are done, and
 * pops the mark of those that weren't in `doneBefore`.
 */
export function paintTracking(root: Element, code: string, today = todayIso(), votes?: Map<string, { count: number; mine: boolean }>, blocked?: Set<string>, doneBefore?: Set<string>): Set<string> {
  const done = new Set<string>();
  root.querySelectorAll('.lk-track-badge').forEach((el) => el.remove());
  for (const el of root.querySelectorAll('.lk-tracked')) el.classList.remove('lk-tracked', ...LOOKS.map((l) => `is-${l}`));
  for (const s of shapesIn(root, code, today, blocked)) {
    s.el.classList.add('lk-tracked');
    if (s.look) s.el.classList.add(`is-${s.look}`);
    // A group draws in its own space; a Gantt bar (a rect) in its parent's
    const host = s.el instanceof SVGGElement ? s.el : s.el.parentElement;
    if (!host) continue;
    // The shape itself, not the group (its connect handles reach past the edge)
    const shape = s.el instanceof SVGGElement ? s.el.querySelector<SVGGraphicsElement>(':scope > .label-container, :scope > rect, :scope > path, :scope > polygon, :scope > circle') : null;
    const b = boxOf(shape ?? s.el, s.el);
    const place = (badge: SVGGElement, x: number, y: number) => {
      badge.setAttribute('transform', `translate(${x}, ${y})`);
      const title = svgEl('title');
      title.textContent = s.summary;
      badge.prepend(title);
      badge.setAttribute('role', 'img');
      badge.setAttribute('aria-label', s.summary);
      host.append(badge);
    };
    if (s.look) {
      const badge = stateBadge(s.look);
      place(badge, b.x + b.width, b.y);
      if (s.look === 'done') {
        done.add(s.id);
        if (doneBefore && !doneBefore.has(s.id)) popMark(badge);
      }
    }
    if (s.priority) {
      const badge = priorityBadge(s.priority);
      const text = `${PRIORITY_LABELS[s.priority]} priority`;
      badge.setAttribute('transform', `translate(${b.x + b.width - (s.look ? 17 : 0)}, ${b.y})`);
      const title = svgEl('title');
      title.textContent = text;
      badge.prepend(title);
      badge.setAttribute('role', 'img');
      badge.setAttribute('aria-label', text);
      host.append(badge);
    }
    const isBlocked = !!blocked?.has(s.id);
    if (isBlocked) {
      const badge = blockedBadge();
      badge.setAttribute('transform', `translate(${b.x}, ${b.y})`);
      const title = svgEl('title');
      title.textContent = 'Blocked: an item it is blocked by isn’t done';
      badge.prepend(title);
      badge.setAttribute('role', 'img');
      badge.setAttribute('aria-label', 'Blocked');
      host.append(badge);
    }
    if (s.owner) place(ownerBadge(s.owner), b.x + b.width, b.y + b.height);
    const v = votes?.get(s.id);
    if (v?.count) {
      const badge = voteBadge(v);
      const label = `${v.count} vote${v.count === 1 ? '' : 's'}${v.mine ? ', including yours' : ''}`;
      badge.setAttribute('transform', `translate(${b.x + 4 + (isBlocked ? 18 : 0)}, ${b.y})`);
      const title = svgEl('title');
      title.textContent = label;
      badge.prepend(title);
      badge.setAttribute('role', 'img');
      badge.setAttribute('aria-label', label);
      host.append(badge);
    }
  }
  return done;
}

/** "What changed": a small "New" mark at the top left of flowchart shapes and subgraphs added since you last looked.
 *  Safe to call again. */
export function paintNew(root: Element, code: string, ids: Set<string> | undefined): void {
  root.querySelectorAll('.lk-new-badge').forEach((el) => el.remove());
  if (!ids?.size) return;
  if (!trackDiagramOf(splitTrackLines(code).code)) return;
  const els = elementsById(root);
  for (const id of ids) {
    const el = els.get(id);
    if (!el) continue;
    const host = el instanceof SVGGElement ? el : el.parentElement;
    if (!host) continue;
    // On the shape's top left corner, inside the diagram's padding
    const shape = el instanceof SVGGElement ? el.querySelector<SVGGraphicsElement>(':scope > .label-container, :scope > rect, :scope > path, :scope > polygon, :scope > circle') : null;
    const b = boxOf(shape ?? el, el);
    const g = svgEl('g', { class: 'lk-new-badge', transform: `translate(${b.x - 4}, ${b.y})`, role: 'img', 'aria-label': 'New since you last looked' });
    g.append(svgEl('rect', { x: 0, y: -7, width: 30, height: 14, rx: 7 }));
    const text = svgEl('text', { x: 15, 'text-anchor': 'middle', dy: '0.35em' });
    text.textContent = 'New';
    g.append(text);
    host.append(g);
  }
}

/** The highlighter on arrows: a band along the arrow's own path, in the same group and under its line, so it follows any layout. */
function paintArrowMarks(root: Element, code: string): void {
  if (!hasArrowLine(code)) return;
  const marked = diagramModel({ kind: 'mermaid', start: 0, end: 0, body: code })?.edges.filter((e) => e.mark);
  if (!marked?.length) return;
  const paths = new Map([...root.querySelectorAll('path[data-edge="true"]:not(.lk-edge-hit)')].map((p) => [p.getAttribute('data-id'), p]));
  for (const edge of marked) {
    const path = paths.get(edge.mermaidId);
    const d = path?.getAttribute('d');
    if (path && d) path.before(svgEl('path', { class: `lk-mark lk-arrow-mark is-${edge.mark}`, d, role: 'img', 'aria-label': `Highlighted ${edge.mark}` }));
  }
}

/** Arrow types: the type on its line (`data-arrow-type`: markdown.css draws its pattern), a sleeve under a data line, and
 *  the type's symbol at the arrow's middle, or just before its label. A click on the symbol opens the arrow. */
export function paintArrowTypes(root: Element, code: string): void {
  root.querySelectorAll('.lk-arrow-symbol, .lk-arrow-sleeve').forEach((el) => el.remove());
  root.querySelectorAll('[data-arrow-type]').forEach((el) => el.removeAttribute('data-arrow-type'));
  if (!hasArrowLine(code)) return;
  const typed = diagramModel({ kind: 'mermaid', start: 0, end: 0, body: code })?.edges.filter((e) => e.type);
  if (!typed?.length) return;
  const paths = new Map([...root.querySelectorAll<SVGPathElement>('path[data-edge="true"]:not(.lk-edge-hit)')].map((p) => [p.getAttribute('data-id'), p]));
  const labels = new Map([...root.querySelectorAll<SVGGraphicsElement>('g.edgeLabel [data-id]')].map((l) => [l.getAttribute('data-id'), l]));
  for (const edge of typed) {
    const path = paths.get(edge.mermaidId);
    const host = path?.parentElement;
    if (!path || !(host instanceof SVGGraphicsElement)) continue;
    const type = edge.type!;
    path.setAttribute('data-arrow-type', type);
    if (type === 'data') {
      const sleeve = path.cloneNode() as SVGPathElement;
      for (const a of ['id', 'style', 'marker-end', 'marker-start', 'data-edge', 'data-id', 'data-arrow-type']) sleeve.removeAttribute(a);
      sleeve.setAttribute('class', 'lk-arrow-sleeve');
      path.before(sleeve);
    }
    const at = labelStart(labels.get(edge.mermaidId), host) ?? midpoint(path);
    if (!at) continue;
    const info = ARROW_TYPE_INFO[type];
    const g = svgEl('g', { class: `lk-arrow-symbol is-${type}`, transform: `translate(${at.x}, ${at.y})`, 'data-id': edge.mermaidId, role: 'img', 'aria-label': `${info.name} arrow` });
    const title = svgEl('title');
    title.textContent = `${info.name}: ${info.means}`;
    const icon = svgEl('g', { transform: 'translate(-7, -7) scale(0.5833)' });
    icon.append(...iconElements(type));
    g.append(title, svgEl('circle', { r: 10 }), icon);
    host.append(g);
  }
}

/** Where a symbol goes before an arrow's label, in `host`'s units; none for an arrow without words. */
function labelStart(label: SVGGraphicsElement | undefined, host: SVGGraphicsElement): DOMPoint | undefined {
  const b = label?.getBBox();
  const to = label && host.getCTM()?.inverse().multiply(label.getCTM() ?? new DOMMatrix());
  if (!b || !to || b.width < 1 || !label?.textContent?.trim()) return undefined;
  return new DOMPoint(b.x - 15, b.y + b.height / 2).matrixTransform(to);
}

const midpoint = (path: SVGPathElement): DOMPoint | undefined => {
  const length = path.getTotalLength();
  if (!length) return undefined;
  const p = path.getPointAtLength(length / 2);
  return new DOMPoint(p.x, p.y);
};

/** The highlighter: a see-through band over a shape or subgraph (`mark <colour>` in its line), over the words as a real marker is, and along an arrow. Paint it before the badges. */
export function paintMarks(root: Element, code: string): void {
  root.querySelectorAll('.lk-mark').forEach((el) => el.remove());
  if (!code.includes('mark')) return;
  if (!trackDiagramOf(splitTrackLines(code).code)) return;
  paintArrowMarks(root, code);
  const els = elementsById(root);
  for (const line of trackLinesOf(code)) {
    if (!line.mark) continue;
    const el = els.get(line.id);
    const host = el instanceof SVGGElement ? el : el?.parentElement;
    if (!el || !host) continue;
    const shape = el instanceof SVGGElement ? el.querySelector<SVGGraphicsElement>(':scope > .label-container, :scope > rect, :scope > path, :scope > polygon, :scope > circle') : null;
    const b = boxOf(shape ?? el, el);
    const band = svgEl('rect', { class: `lk-mark is-${line.mark}`, x: b.x - 4, y: b.y - 4, width: b.width + 8, height: b.height + 8, rx: 5, role: 'img', 'aria-label': `Highlighted ${line.mark}` });
    host.append(band);
  }
}

/** A file mark and a count at the foot of shapes linked to repo files (`file <path>` parts in their line). */
export function paintFiles(root: Element, code: string, show = true): void {
  root.querySelectorAll('.lk-files-badge').forEach((el) => el.remove());
  if (!show || !code.includes('file ')) return;
  if (!trackDiagramOf(splitTrackLines(code).code)) return;
  const els = elementsById(root);
  for (const line of trackLinesOf(code)) {
    if (!line.files?.length) continue;
    const el = els.get(line.id);
    const host = el instanceof SVGGElement ? el : el?.parentElement;
    if (!el || !host) continue;
    const b = boxOf(shapeOf(el), el);
    const label = `${line.files.length === 1 ? 'Linked file' : 'Linked files'}: ${line.files.join(', ')}`;
    const width = line.files.length > 1 ? 30 : 20;
    // Clear of the owner's mark at the corner, on a small shape too
    const g = svgEl('g', { class: 'lk-files-badge', transform: `translate(${Math.min(b.x + 8, b.x + b.width - width - 14)}, ${b.y + b.height})`, role: 'img', 'aria-label': label });
    const title = svgEl('title');
    title.textContent = label;
    g.append(title, svgEl('rect', { x: 0, y: -8, width, height: 16, rx: 8 }));
    const icon = svgEl('g', { transform: 'translate(4, -6) scale(0.5)' });
    for (const d of ['M14 2v4a2 2 0 0 0 2 2h4', 'M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z']) icon.append(svgEl('path', { d }));
    g.append(icon);
    if (line.files.length > 1) {
      const n = svgEl('text', { x: 22, y: 0, dy: '0.35em', 'text-anchor': 'middle' });
      n.textContent = String(line.files.length);
      g.append(n);
    }
    host.append(g);
  }
}

// --- Glass: a shape that holds a canvas ---

const GLASS_RADIUS = 14;
let glassSeq = 0;

/** The frosted pane: the inner canvas's notes and frames, whole and out of focus, under frost, a sheen and a rim; a bar for how much is done. */
/** A lens's frosted glass over the outline of the canvas inside, into `g` over box `b` (a canvas note draws one too). */
export function drawGlass(g: SVGGElement, outline: CanvasOutline | undefined, b: Pick<DOMRect, 'x' | 'y' | 'width' | 'height'>, scale: number) {
  const seq = ++glassSeq;
  const rx = GLASS_RADIUS;
  const whole = { x: b.x, y: b.y, width: b.width, height: b.height };
  const defs = svgEl('defs');
  const clip = svgEl('clipPath', { id: `lk-glass-clip-${seq}` });
  clip.append(svgEl('rect', { ...whole, rx }));
  const blur = svgEl('filter', { id: `lk-glass-blur-${seq}`, x: '-20%', y: '-20%', width: '140%', height: '140%' });
  blur.append(svgEl('feGaussianBlur', { stdDeviation: 3.2 / scale }));
  const sheen = svgEl('linearGradient', { id: `lk-glass-sheen-${seq}`, x1: 0, y1: 0, x2: 0.35, y2: 1 });
  sheen.append(svgEl('stop', { offset: '0%', class: 'lk-glass-sheen-on' }), svgEl('stop', { offset: '60%', class: 'lk-glass-sheen-off' }));
  defs.append(clip, blur, sheen);
  g.append(defs, svgEl('rect', { ...whole, rx, class: 'lk-glass-base' }));
  const inside = svgEl('g', { 'clip-path': `url(#lk-glass-clip-${seq})` });
  const picture = svgEl('g', { filter: `url(#lk-glass-blur-${seq})` });
  picture.append(svgEl('rect', { ...whole, class: 'lk-glass-back' }));
  const preview = outline?.state === 'open' ? outline.preview : undefined;
  if (preview?.w && preview.h) {
    const s = Math.min(b.width / preview.w, b.height / preview.h) * 0.94;
    const map = svgEl('g', { transform: `translate(${b.x + b.width / 2 - (preview.w * s) / 2}, ${b.y + b.height / 2 - (preview.h * s) / 2}) scale(${s})` });
    for (const f of preview.frames) map.append(svgEl('rect', { class: 'lk-glass-frame', x: f.x, y: f.y, width: f.w, height: f.h, rx: 12 }));
    for (const n of preview.notes) map.append(svgEl('rect', { class: `lk-glass-note is-${n.kind}`, x: n.x, y: n.y, width: n.w, height: n.h, rx: 10 }));
    picture.append(map);
  }
  inside.append(picture, svgEl('rect', { ...whole, class: 'lk-glass-frost' }), svgEl('rect', { ...whole, style: `fill:url(#lk-glass-sheen-${seq})` }));
  g.append(inside, svgEl('rect', { x: b.x + 0.5, y: b.y + 0.5, width: b.width - 1, height: b.height - 1, rx, class: 'lk-glass-rim' }), svgEl('rect', { ...whole, rx, class: 'lk-glass-edge' }));
  if (outline?.state === 'open' && outline.total) {
    const [x, y, w] = [b.x + 12, b.y + b.height - 14, b.width - 24];
    g.append(svgEl('rect', { class: 'lk-glass-track', x, y, width: w, height: 3, rx: 1.5 }));
    if (outline.done) g.append(svgEl('rect', { class: 'lk-glass-done', x, y, width: (w * outline.done) / outline.total, height: 3, rx: 1.5 }));
  }
  if (outline?.state === 'locked' || outline?.state === 'gone') {
    const k = 0.8;
    const icon = svgEl('g', { class: 'lk-glass-icon', transform: `translate(${b.x + b.width / 2 - 12 * k}, ${b.y + b.height - 16 - 24 * k}) scale(${k})` });
    const paths = outline.state === 'locked' ? ['M7 11V7a5 5 0 0 1 10 0v4', 'M5 11h14v10H5z'] : ['M3 6h18', 'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6', 'M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2'];
    for (const d of paths) icon.append(svgEl('path', { d }));
    g.append(icon);
  }
}

function glassWords(outline: CanvasOutline | undefined): string {
  if (outline?.state === 'locked') return "A canvas you can't open";
  if (outline?.state === 'gone') return 'The canvas inside is in the trash';
  const title = outline?.title ? `Go into ${outline.title}` : 'Go into the canvas inside';
  return outline?.total ? `${title}: ${outline.done ?? 0} of ${outline.total} done` : title;
}

/** Which part of a lens has keyboard focus, to give it back after a repaint. */
export interface LensFocus {
  shape: string;
  more: boolean;
}

/** Shapes that hold a canvas become frosted glass, the canvas fuzzy behind it: `.lk-lens` under the shape's words (a click goes in), and for those who edit a ⋯ over them for its popover. */
export function paintLens(root: Element, code: string, outlines: ReadonlyMap<string, CanvasOutline>, self?: string, editable = false, kept?: LensFocus): void {
  const active = root.contains(document.activeElement) ? document.activeElement?.closest?.('.lk-lens, .lk-glass-more') : undefined;
  const focused = kept ?? (active ? { shape: active.getAttribute('data-shape') ?? '', more: active.classList.contains('lk-glass-more') } : undefined);
  root.querySelectorAll('.lk-lens, .lk-glass-more').forEach((el) => el.remove());
  root.querySelectorAll('.lk-lens-host').forEach((el) => el.classList.remove('lk-lens-host'));
  if (!/canvas/i.test(code)) return;
  const seen = new Set<string>();
  const lines = trackLinesOf(code).filter((l) => l.canvas && l.canvas !== self && !seen.has(l.id) && seen.add(l.id));
  if (!lines.length || !trackDiagramOf(splitTrackLines(code).code)) return;
  const els = elementsById(root);
  const scale = Math.min(drawnScale(root), 1) || 1;
  for (const line of lines) {
    const host = els.get(line.id);
    if (!host) continue;
    const shape = shapeOf(host);
    const b = (shape instanceof SVGRectElement || !host.classList.contains('icon-shape') ? shape : host).getBBox();
    host.classList.add('lk-lens-host');
    if (shape instanceof SVGRectElement) shape.setAttribute('rx', String(GLASS_RADIUS));
    const outline = outlines.get(line.canvas!);
    const words = glassWords(outline);
    const g = svgEl('g', {
      class: 'lk-lens nodrag nopan',
      tabindex: 0,
      role: 'button',
      'aria-label': words,
      'data-canvas': line.canvas!,
      'data-shape': line.id,
      ...(outline ? { 'data-state': outline.state } : {}),
    });
    const title = svgEl('title');
    title.textContent = words;
    g.append(title);
    drawGlass(g, outline, b, scale);
    host.insertBefore(g, host.firstChild);
    if (editable) {
      const more = svgEl('g', { class: 'lk-glass-more nodrag nopan', tabindex: 0, role: 'button', 'aria-label': 'Edit this shape', 'data-shape': line.id, transform: `translate(${b.x + 14}, ${b.y + 14})` });
      const moreTitle = svgEl('title');
      moreTitle.textContent = 'Edit this shape';
      more.append(moreTitle, svgEl('circle', { r: 10 }));
      for (const x of [-4, 0, 4]) more.append(svgEl('circle', { class: 'lk-glass-dot', cx: x, r: 1.3 }));
      host.append(more);
      if (focused?.shape === line.id && focused.more) more.focus({ preventScroll: true });
    }
    if (focused?.shape === line.id && !(focused.more && editable)) g.focus({ preventScroll: true });
  }
}
