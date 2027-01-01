// Flowcharts: parse Mermaid's flowchart text (every form it accepted) and the `{ a -> b }` shorthand into the model
// Lanka draws, and rewrite the text for each popover action. Lines an action doesn't touch are kept byte for byte,
// except that any edit writes chains (`A --> B --> C`), `&` groups (`A & B --> C`) and `;`-joined statements one per
// line. Lanka draws flowcharts and sequence diagrams (`sequence.ts`): other Mermaid types show as code.

import { findDiagramBlocks, mermaidFromShorthand, type DiagramBlock } from '../syntax/shorthand.ts';
import { OUTLINES_MAX } from '../base/limits.ts';
import { ICON_FORMS, ICON_NAME, isCanvasPicture, type IconForm } from './icons.ts';
import type { MarkerColour } from '../base/marker-colours.ts';
import { SHAPE_FORM, canonicalForm, shapeOfForm, type FlowForm } from './flow-forms.ts';
import { arrowEdit, joinTrackLines, matchArrowLines, parseArrowLine, splitTrackLines, syncTrackLines, trackEdit, trackLinesOf, type ArrowPatch, type ArrowType, type TrackPatch } from './track-lines.ts';

export type Shape =
  | 'box'
  | 'rounded'
  | 'stadium'
  | 'diamond'
  | 'circle'
  | 'hexagon'
  | 'parallelogram'
  | 'trapezoid'
  | 'subroutine'
  | 'database'
  | 'disk'
  | 'document'
  | 'documents'
  | 'cloud'
  | 'person'
  | 'processes'
  | 'other';
export type Direction = 'LR' | 'RL' | 'TB' | 'TD' | 'BT';

/** Bracket syntax, for shapes that have one. */
export const SHAPES: Partial<Record<Exclude<Shape, 'other'>, [string, string]>> = {
  box: ['[', ']'],
  rounded: ['(', ')'],
  stadium: ['([', '])'],
  diamond: ['{', '}'],
  circle: ['((', '))'],
  hexagon: ['{{', '}}'],
  parallelogram: ['[/', '/]'],
  trapezoid: ['[/', '\\]'],
  subroutine: ['[[', ']]'],
  database: ['[(', ')]'],
};

export { FLOW_FORMS, HOURGLASS, WORDLESS_FORMS, canonicalForm, formOf, formSize, insideForm, type FlowForm } from './flow-forms.ts';

/** `A@{ shape: … }` names (Mermaid 11.3+), used for shapes without brackets. */
export const SHAPE_NAMES: Record<Exclude<Shape, 'other'>, string> = {
  box: 'rect',
  rounded: 'rounded',
  stadium: 'stadium',
  diamond: 'diam',
  circle: 'circle',
  hexagon: 'hex',
  parallelogram: 'lean-r',
  trapezoid: 'trap-b',
  subroutine: 'subproc',
  database: 'cyl',
  disk: 'lin-cyl',
  document: 'doc',
  documents: 'docs',
  cloud: 'cloud',
  person: 'person',
  processes: 'processes',
};

export interface DiagramNode {
  id: string;
  label: string;
  shape: Shape;
  /** The form drawn, for shapes the popover doesn't offer (`shape` is then `other`). */
  form?: FlowForm;
  /** The flowchart subgraph it sits in (innermost). */
  group?: string;
  /** From a `style` line: a palette colour, or `custom` for any other style. */
  color?: ColorName | 'custom';
  /** Its own look from `classDef default`, its classes and `style` lines, safe properties only. */
  css?: FlowCss;
  /** From a `click` line: words shown on hover, and a web or mail address it opens. */
  tooltip?: string;
  link?: string;
  /** Flowcharts: an icon shape (`@{ icon: "logos:aws-lambda", form: rounded }`). */
  icon?: { name: string; form?: IconForm };
  /** Flowcharts: an image shape showing a picture from the canvas's files (`@{ img: "files/logo.png" }`), and the frame
   *  Lanka draws around it (`form`; Mermaid itself draws none). */
  image?: { path: string; form?: IconForm; w?: number; h?: number };
}

/** Safe CSS properties from a flowchart's styling, by name. */
export type FlowCss = Record<string, string>;

/** A flowchart subgraph with an id. `parent`: the subgraph it sits in. `direction`: its own `direction` line. */
export interface DiagramGroup {
  id: string;
  label: string;
  direction?: Direction;
  parent?: string;
  color?: ColorName | 'custom';
  css?: FlowCss;
  /** Named by its title only: Lanka gives it an id of its own (`subGraph<n>`), which no edit can use. */
  anon?: true;
}

export interface DiagramEdge {
  index: number;
  from: string;
  to: string;
  label?: string;
  /** `data-id` Mermaid gives a flowchart edge path (`L_from_to_k`). */
  mermaidId: string;
  /** Flowcharts: the head at `to`, and whether `from` has one too; none for an invisible link (`~~~`). */
  style?: { head: EdgeEnd; both: boolean };
  /** Flowcharts: a dotted (`-.->`) or thick (`==>`) line; none is a plain one. */
  line?: 'dotted' | 'thick';
  /** Flowcharts: circle (`--o`) or cross (`--x`) ends instead of arrowheads. */
  ends?: { head?: 'circle' | 'cross'; tail?: 'circle' | 'cross' };
  /** Flowcharts: its look from `linkStyle` lines. */
  css?: FlowCss;
  /** Flowcharts: an arrow with an id (`A e1@--> B`) set to move (`e1@{ animate: true }`). */
  animate?: 'fast' | 'slow';
  /** What it means (its `%% lanka arrow` line); none is a plain flow line. */
  type?: ArrowType;
  /** The highlighter on it (its `%% lanka arrow` line). */
  mark?: MarkerColour;
}

/** An arrow's end: Lanka writes plain lines, with an arrowhead or none. */
export type EdgeEnd = 'arrow' | 'none';

/** Shape and subgraph colours: fill, border and text, light enough to read in both themes. */
export const COLORS = {
  blue: ['#dbeafe', '#3b82f6', '#1e3a8a'],
  green: ['#dcfce7', '#22c55e', '#14532d'],
  yellow: ['#fef9c3', '#eab308', '#713f12'],
  orange: ['#ffedd5', '#f97316', '#7c2d12'],
  red: ['#fee2e2', '#ef4444', '#7f1d1d'],
  purple: ['#f3e8ff', '#a855f7', '#581c87'],
  gray: ['#f1f5f9', '#64748b', '#1e293b'],
} as const;
export type ColorName = keyof typeof COLORS;

export interface DiagramModel {
  kind: 'flowchart';
  direction: Direction;
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  /** Source id → id Mermaid uses in the SVG (differs for the shorthand). */
  mermaidIds: Map<string, string>;
  /** Flowchart subgraphs with an id, in text order: arrows may start or end on them. */
  groups?: DiagramGroup[];
  /** Its front matter's `title`, or `accTitle`. */
  title?: string;
  /** `accDescr`. */
  description?: string;
}

export type DiagramEdit =
  | { op: 'rename'; id: string; label: string }
  | { op: 'shape'; id: string; shape: Exclude<Shape, 'other'> }
  /** Flowcharts: show an icon instead of the shape (`icon` undefined: back to the plain shape). */
  | { op: 'icon'; id: string; icon?: string; form?: IconForm }
  /** Flowcharts: show a picture from the canvas's files instead of the shape (`img` undefined: back to the plain shape). */
  | { op: 'image'; id: string; img?: string; form?: IconForm }
  | { op: 'add'; from: string; label?: string; shape?: Exclude<Shape, 'other'> }
  | { op: 'connect'; from: string; to: string }
  /** A new unconnected shape; `group`: a subgraph to put it in. */
  | { op: 'addNode'; group?: string }
  // Flowchart subgraphs; `group` undefined = the top level
  | { op: 'moveToGroup'; id: string; group?: string }
  /** A new subgraph (inside `parent`), holding `ids`, or a new shape when none are given. */
  | { op: 'addGroup'; ids?: string[]; parent?: string }
  | { op: 'renameGroup'; id: string; label: string }
  | { op: 'groupDirection'; id: string; direction?: Direction }
  | { op: 'moveGroup'; id: string; by: -1 | 1 }
  /** `keep`: its shapes stay, at the level around it; otherwise they go too. */
  | { op: 'deleteGroup'; id: string; keep: boolean }
  | { op: 'deleteNode'; id: string }
  | { op: 'flip' }
  | { op: 'reconnect'; edge: number; from?: string; to?: string }
  | { op: 'reverse'; edge: number }
  | { op: 'edgeLabel'; edge: number; label: string }
  /** Flowcharts: head at the target, and whether the source end gets one too; the line becomes the plain one. */
  | { op: 'edgeStyle'; edge: number; head?: EdgeEnd; both?: boolean }
  /** Flowcharts: a shape's or subgraph's colour (`style` line); none clears it. */
  | { op: 'color'; id: string; color?: ColorName }
  | { op: 'deleteEdge'; edge: number }
  /** Spec tracking: a shape's `%% lanka` line. */
  | { op: 'track'; shape: string; set: TrackPatch }
  /** An arrow's `%% lanka arrow` line: what it means (`type`; `null`, a plain flow line) and the highlighter on it. */
  | { op: 'arrowLine'; edge: number; set: ArrowPatch };

// ============================================================================
// Flowchart lines
// ============================================================================

interface ShapeTok {
  open: string;
  close: string;
  label: string;
  quoted: boolean;
  /** `@{ shape: name, label: "…", … }`: the shape name and any other keys, as written. */
  expanded?: { name: string; extra: string[] };
}

interface RefTok {
  id: string;
  start: number;
  end: number;
  shape?: ShapeTok;
  /** `A:::name`. */
  cls?: string;
}

interface LinkTok {
  start: number;
  end: number;
  /** The arrow alone, e.g. `-->`, `-.->`, `==>`. */
  arrow: string;
  label?: string;
  /** `A e1@--> B`: the arrow's own id. */
  id?: string;
}

interface Statement {
  /** Every node reference, in order. */
  refs: RefTok[];
  links: LinkTok[];
  /** `A & B --> C`: the refs on each side of each link; `links[k]` joins every ref of `groups[k]` to every ref of `groups[k + 1]`. */
  groups: RefTok[][];
}

type Line =
  | { kind: 'blank' | 'opaque'; text: string }
  /** `id` is undefined for a title-only subgraph (`subgraph "Title"`); `key` is then Lanka's own (`subGraph<n>`). */
  | { kind: 'subgraph'; text: string; id?: string; title?: string; key: string }
  | { kind: 'end'; text: string }
  | { kind: 'header'; text: string; keyword: string; direction?: Direction }
  | { kind: 'stmt'; text: string; indent: string; body: string; trailing: string; stmt: Statement };

const ID = /^[\p{L}\p{N}_]+/u;
const OPAQUE = /^(%%|classDef\s|class\s|style\s|linkStyle\s|click\s|direction\s|accTitle\s*:|accDescr\b)/;
const SUBGRAPH = /^subgraph(?:\s([\s\S]*))?$/;
const END = /^end\s*;?$/;
const HEADER = /^(graph|flowchart(?:-elk)?)(?:\s+(TB|TD|BT|RL|LR))?$/;

// Longest openers first
const OPENERS: [string, string[]][] = [
  ['(((', [')))']],
  ['((', ['))']],
  ['([', ['])']],
  ['[[', [']]']],
  ['[(', [')]']],
  ['{{', ['}}']],
  ['[/', ['/]', '\\]']],
  ['[\\', ['\\]', '/]']],
  ['>', [']']],
  ['[', [']']],
  ['(', [')']],
  ['{', ['}']],
];

/** `@{ shape: cloud, label: "Internet" }` on one line; other keys are kept as written. */
function parseExpanded(s: string, at: number): { tok: ShapeTok; end: number } | undefined {
  if (!s.startsWith('@{', at)) return undefined;
  let i = at + 2;
  let quote = false;
  const parts: string[] = [];
  let cur = '';
  for (; i < s.length; i++) {
    const ch = s[i]!;
    if (ch === '"') quote = !quote;
    if (!quote && ch === '}') break;
    if (!quote && ch === ',') {
      parts.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  if (i >= s.length) return undefined;
  if (cur.trim()) parts.push(cur.trim());
  let name = 'rect';
  let label: string | undefined;
  let quoted = false;
  const extra: string[] = [];
  for (const part of parts) {
    const m = /^([\w-]+)\s*:([\s\S]*)$/.exec(part);
    if (!m) return undefined;
    const key = m[1]!;
    const raw = m[2]!.trimStart();
    if (key === 'shape') name = raw.replace(/^"|"$/g, '');
    else if (key === 'label') {
      quoted = raw.startsWith('"');
      label = raw.replace(/^"|"$/g, '');
    } else extra.push(part);
  }
  return { tok: { open: '@{', close: '}', label: label ?? '', quoted, expanded: { name, extra } }, end: i + 1 };
}

function parseShape(s: string, at: number): { tok: ShapeTok; end: number } | undefined {
  const expanded = parseExpanded(s, at);
  if (expanded) return expanded;
  for (const [open, closes] of OPENERS) {
    if (!s.startsWith(open, at)) continue;
    let i = at + open.length;
    let quoted = false;
    let label: string;
    if (s[i] === '"') {
      const q = s.indexOf('"', i + 1);
      if (q < 0) return undefined;
      label = s.slice(i + 1, q);
      quoted = true;
      i = q + 1;
      const close = closes.find((c) => s.startsWith(c, i));
      return close ? { tok: { open, close, label, quoted }, end: i + close.length } : undefined;
    }
    // Unquoted: up to the first closer
    let best = -1;
    let bestClose = '';
    for (const c of closes) {
      const k = s.indexOf(c, i);
      if (k >= 0 && (best < 0 || k < best)) {
        best = k;
        bestClose = c;
      }
    }
    if (best < 0) return undefined;
    label = s.slice(i, best);
    if (/[[\](){}"]/.test(label) && open.length === 1) return undefined;
    return { tok: { open, close: bestClose, label, quoted }, end: best + bestClose.length };
  }
  return undefined;
}

function parseRef(s: string, at: number): { ref: RefTok; end: number } | undefined {
  const m = ID.exec(s.slice(at));
  if (!m) return undefined;
  const shape = parseShape(s, at + m[0].length);
  let end = shape ? shape.end : at + m[0].length;
  const cls = /^:::([\w-]+)/.exec(s.slice(end));
  if (cls) end += cls[0].length;
  return { ref: { id: m[0], start: at, end, ...(shape ? { shape: shape.tok } : {}), ...(cls ? { cls: cls[1] } : {}) }, end };
}

const PLAIN_LINK = /^(?:<|o|x)?(?:-{2,}|={2,}|-\.+-|~{3,})(?:>|o|x)?/;
// `-- text -->`, `-. text .->`, `== text ==>`; the spaces around the text are optional (`-.text.->`)
const INLINE_LINK = /^(<?)(--|==|-\.)\s*([^|>\-=.\s][^|>]*?)(-{2,}>|-{3,}|={2,}>|={3,}|\.-+>|\.-+)/;

const EDGE_ID = /^([\p{L}\p{N}_]+)@(?=[<ox]?[-=~.])/u;

function parseLink(s: string, at: number): { link: LinkTok; end: number } | undefined {
  const named = EDGE_ID.exec(s.slice(at));
  const from = at + (named ? named[0].length : 0);
  const id = named ? { id: named[1]! } : {};
  const rest = s.slice(from);
  const inline = INLINE_LINK.exec(rest);
  if (inline) {
    const [all, lt, start, label, end] = inline;
    const arrow = lt! + normalizeInlineArrow(start!, end!);
    return { link: { start: at, end: from + all.length, arrow, label: label!.trim(), ...id }, end: from + all.length };
  }
  const plain = PLAIN_LINK.exec(rest);
  if (!plain) return undefined;
  let end = from + plain[0].length;
  let label: string | undefined;
  const pipe = /^\s*\|([^|]*)\|/.exec(s.slice(end));
  if (pipe) {
    label = pipe[1]!.trim();
    end += pipe[0].length;
  }
  return { link: { start: at, end, arrow: plain[0], label, ...id }, end };
}

/** `-- text -->` → `-->`, `-. text .->` → `-.->`, `== text ==>` → `==>`. */
function normalizeInlineArrow(start: string, end: string): string {
  if (start === '-.') return end.endsWith('>') ? '-.->' : '-.-';
  if (start === '==') return end.endsWith('>') ? '==>' : '===';
  return end.endsWith('>') ? '-->' : '---';
}

function parseStatement(body: string): Statement | undefined {
  const groups: RefTok[][] = [];
  const links: LinkTok[] = [];
  let i = 0;
  const ws = () => {
    while (i < body.length && /\s/.test(body[i]!)) i++;
  };
  // One ref, or several joined by `&`
  const group = (): RefTok[] | undefined => {
    const g: RefTok[] = [];
    for (;;) {
      const ref = parseRef(body, i);
      if (!ref) return undefined;
      g.push(ref.ref);
      i = ref.end;
      let j = i;
      while (j < body.length && /\s/.test(body[j]!)) j++;
      if (body[j] !== '&') return g;
      i = j + 1;
      ws();
    }
  };
  const first = group();
  if (!first) return undefined;
  groups.push(first);
  for (;;) {
    ws();
    if (i >= body.length) break;
    const link = parseLink(body, i);
    if (!link) return undefined;
    links.push(link.link);
    i = link.end;
    ws();
    const next = group();
    if (!next) return undefined;
    groups.push(next);
  }
  return { refs: groups.flat(), links, groups };
}

function parseLine(text: string): Line | undefined {
  const t = text.trim();
  if (!t) return { kind: 'blank', text };
  const body = t.endsWith(';') ? t.slice(0, -1).trimEnd() : t;
  const header = HEADER.exec(body);
  if (header) return { kind: 'header', text, keyword: header[1]!, direction: header[2] as Direction | undefined };
  if (OPAQUE.test(t)) return { kind: 'opaque', text };
  const sub = SUBGRAPH.exec(body);
  if (sub) return { kind: 'subgraph', text, key: '', ...subgraphName(sub[1] ?? '') };
  if (END.test(t)) return { kind: 'end', text };
  const indent = /^\s*/.exec(text)![0];
  const stmt = parseStatement(body);
  const trailing = text.slice(indent.length + body.length);
  return stmt ? { kind: 'stmt', text, indent, body, trailing, stmt } : undefined;
}

/** `UI["Title"]`, `UI [Title]` or `UI`; a bare title with spaces or quotes has no id. */
function subgraphName(rest: string): { id?: string; title?: string } {
  const t = rest.trim();
  if (!t) return {};
  const m = ID.exec(t);
  const after = m ? t.slice(m[0].length).trim() : t;
  if (m && (!after || after.startsWith('['))) {
    const title = after.endsWith(']') ? after.slice(1, -1).trim().replace(/^"|"$/g, '') : '';
    return { id: m[0], title: title || m[0] };
  }
  return { title: t.replace(/^"([\s\S]*)"$/, '$1') };
}

interface Flowchart {
  lines: Line[];
  /** Per line, the index of the `end` closing its innermost subgraph (undefined at the top level). */
  block: (number | undefined)[];
  subgraphs: Set<string>;
  /** Subgraph line index → its `end` line index. */
  ends: Map<number, number>;
}

/** One statement per entry: `@{ }` shapes and quoted labels that run over several lines joined, `;`-joined statements
 *  split, front matter and `accDescr { }` blocks kept whole. `no`: the line it starts on (from 1). */
function logicalLines(code: string): { text: string; no: number; front?: true }[] {
  const raw = code.split('\n');
  const out: { text: string; no: number; front?: true }[] = [];
  let i = 0;
  let first = 0;
  while (first < raw.length && !raw[first]!.trim()) first++;
  if (raw[first]?.trim() === '---') {
    let close = first + 1;
    while (close < raw.length && raw[close]!.trim() !== '---') close++;
    if (close < raw.length) {
      for (let k = 0; k <= close; k++) out.push({ text: raw[k]!, no: k + 1, front: true });
      i = close + 1;
    }
  }
  for (; i < raw.length; i++) {
    const no = i + 1;
    let text = raw[i]!;
    const t = text.trim();
    if (t.startsWith('%%')) {
      out.push({ text, no });
      continue;
    }
    if (/^accDescr\s*\{/.test(t)) {
      while (!raw[i]!.includes('}') && i + 1 < raw.length) text += '\n' + raw[++i]!;
      out.push({ text, no });
      continue;
    }
    while (unclosed(text) && i + 1 < raw.length) text += '\n' + raw[++i]!;
    for (const piece of splitStatements(text)) out.push({ text: piece, no });
  }
  return out;
}

/** A quote or `@{` still open at the end of `s`. */
function unclosed(s: string): boolean {
  let quote = false;
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (c === '"') quote = !quote;
    else if (!quote && c === '@' && s[i + 1] === '{') {
      depth++;
      i++;
    } else if (!quote && c === '}' && depth) depth--;
  }
  return quote || depth > 0;
}

/** `A-->B; B-->C` → its statements, each with the line's indent; a `;` at the end stays on the last. */
function splitStatements(text: string): string[] {
  const cuts: number[] = [];
  let quote = false;
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === '"') quote = !quote;
    else if (quote) continue;
    else if (c === '[' || c === '(' || c === '{') depth++;
    else if ((c === ']' || c === ')' || c === '}') && depth) depth--;
    else if (c === ';' && !depth && text.slice(i + 1).trim()) cuts.push(i);
  }
  if (!cuts.length) return [text];
  const indent = /^\s*/.exec(text)![0];
  const out = [text.slice(0, cuts[0])];
  cuts.forEach((c, k) => out.push(indent + text.slice(c + 1, cuts[k + 1]).trim()));
  return out;
}

function parse(code: string): { fc: Flowchart } | { error: string } {
  const lines: Line[] = [];
  const open: number[] = [];
  const parent: (number | undefined)[] = [];
  const endOf = new Map<number, number>();
  const subgraphs = new Set<string>();
  const START = 'A flowchart starts with flowchart or graph';
  let header = false;
  let groups = 0;
  for (const { text, no, front } of logicalLines(code)) {
    const line: Line | undefined = front ? { kind: 'opaque', text } : parseLine(text);
    const wrong = `Line ${no} isn’t flowchart syntax: ${text.trim()}`;
    if (!line) return { error: header ? wrong : START };
    if (!header && (line.kind === 'stmt' || line.kind === 'subgraph' || line.kind === 'end')) return { error: START };
    if (line.kind === 'header') {
      if (header) return { error: wrong };
      header = true;
    }
    const i = lines.length;
    if (line.kind === 'end') {
      const closed = open.pop();
      if (closed === undefined) return { error: `Line ${no}: end without a subgraph` };
      endOf.set(closed, i);
    }
    parent.push(open.at(-1));
    if (line.kind === 'subgraph') {
      line.key = line.id ?? `subGraph${groups}`;
      groups++;
      open.push(i);
      if (line.id) subgraphs.add(line.id);
    }
    lines.push(line);
  }
  if (!header) return { error: START };
  if (open.length) return { error: 'A subgraph has no end' };
  return { fc: { lines, block: parent.map((o) => (o === undefined ? undefined : endOf.get(o))), subgraphs, ends: endOf } };
}

/** Parses a flowchart (first line that isn't blank, a comment or front matter is `graph`/`flowchart`). */
export function parseFlowchart(code: string): Flowchart | undefined {
  const out = parse(code);
  return 'fc' in out ? out.fc : undefined;
}

/** Why a flowchart's text can't be drawn, or undefined when it can. */
export function flowchartProblem(code: string): string | undefined {
  const out = parse(code);
  return 'error' in out ? out.error : undefined;
}

const stmts = (fc: Flowchart) =>
  fc.lines.flatMap((l, i) => (l.kind === 'stmt' ? [{ line: l, index: i }] : []));

/** Mermaid's `data-id` for arrow `n` (from 0) between two shapes: it skips 1, so the second is `_2`. */
const edgeId = (pair: string, n: number) => `L_${pair}_${n ? n + 1 : 0}`;

function flowchartModel(fc: Flowchart): DiagramModel {
  const header = fc.lines.find((l) => l.kind === 'header') as Extract<Line, { kind: 'header' }>;
  const order: string[] = [];
  const labels = new Map<string, { label: string; shape: Shape; form?: FlowForm }>();
  const assets = new Map<string, Pick<DiagramNode, 'icon' | 'image'>>();
  const classes = new Map<string, string[]>();
  const addClass = (id: string, cls: string) => classes.set(id, [...(classes.get(id) ?? []), cls]);
  const edges: DiagramEdge[] = [];
  const pairCount = new Map<string, number>();
  // Arrow ids (`A e1@--> B`): `e1@{ … }` sets the arrow, it is no shape
  const edgeIds = new Set(stmts(fc).flatMap(({ line }) => line.stmt.links.flatMap((l) => (l.id ? [l.id] : []))));
  const animated = new Map<string, 'fast' | 'slow'>();
  const named = new Map<number, string>();
  for (const { line } of stmts(fc)) {
    for (const r of line.stmt.refs) {
      const extra = r.shape?.expanded?.extra;
      if (edgeIds.has(r.id)) {
        const speed = valueOf(extra, 'animation');
        if (speed === 'fast' || speed === 'slow') animated.set(r.id, speed);
        else if (valueOf(extra, 'animate') === 'true') animated.set(r.id, 'fast');
        continue;
      }
      if (!order.includes(r.id) && !fc.subgraphs.has(r.id)) order.push(r.id);
      if (r.cls) addClass(r.id, r.cls);
      if (r.shape) labels.set(r.id, { label: r.shape.label || r.id, ...shapeOf(r.shape) });
      const icon = valueOf(extra, 'icon');
      const form = valueOf(extra, 'form');
      const img = valueOf(extra, 'img');
      const shaped = (ICON_FORMS as readonly string[]).includes(form ?? '') ? { form: form as IconForm } : {};
      const size = (k: string) => {
        const v = Number(valueOf(extra, k));
        return v > 0 && v < 4000 ? { [k]: v } : {};
      };
      if (icon || img) assets.set(r.id, { ...(icon ? { icon: { name: icon, ...shaped } } : {}), ...(img ? { image: { path: img, ...shaped, ...size('w'), ...size('h') } } : {}) });
    }
    // Mermaid's order: link by link, every source then every target
    line.stmt.links.forEach((l, k) => {
      for (const { id: from } of line.stmt.groups[k]!)
        for (const { id: to } of line.stmt.groups[k + 1]!) {
          const pair = `${from}_${to}`;
          const n = pairCount.get(pair) ?? 0;
          pairCount.set(pair, n + 1);
          const st = linkStyle(l.arrow);
          const ends = { ...(st.headMark ? { head: st.headMark } : {}), ...(st.tailMark ? { tail: st.tailMark } : {}) };
          edges.push({
            index: edges.length,
            from,
            to,
            label: unquote(l.label),
            mermaidId: edgeId(pair, n),
            ...(st.invisible ? {} : { style: { head: st.head, both: st.tail !== 'none' } }),
            ...(st.line ? { line: st.line } : {}),
            ...(st.headMark || st.tailMark ? { ends } : {}),
          });
          if (l.id) named.set(edges.length - 1, l.id);
        }
    });
  }
  for (const [i, id] of named) if (animated.has(id)) edges[i]!.animate = animated.get(id)!;
  const marked = fc.lines.flatMap((l) => (l.kind === 'opaque' ? (parseArrowLine(l.text) ?? []) : []));
  for (const [line, edge] of matchArrowLines(marked, edges)) {
    if (line.type) edge.type = line.type;
    if (line.mark) edge.mark = line.mark;
  }
  // Styling: classDef, class, style, linkStyle, click; the title and accessible words
  const colors = new Map<string, ColorName | 'custom'>();
  const styled = new Map<string, FlowCss>();
  const defs = new Map<string, FlowCss>();
  const linkCss = new Map<number | 'default', FlowCss>();
  const clicks = new Map<string, Pick<DiagramNode, 'tooltip' | 'link'>>();
  let title: string | undefined;
  let accTitle: string | undefined;
  let description: string | undefined;
  let front = false;
  for (const l of fc.lines) {
    if (l.kind !== 'opaque') continue;
    const t = l.text.trim();
    if (t === '---') front = !front;
    if (front && t !== '---') title ??= /^title\s*:\s*(.*)$/.exec(l.text)?.[1]?.trim().replace(/^(["'])(.*)\1$/, '$2');
    if (front || t === '---' || t.startsWith('%%')) continue;
    let m: RegExpExecArray | null;
    if ((m = STYLE.exec(l.text))) {
      if (!colors.has(m[1]!)) colors.set(m[1]!, colorOf(m[2]!));
      styled.set(m[1]!, { ...styled.get(m[1]!), ...cleanCss(m[2]!) });
    } else if ((m = CLASSDEF.exec(l.text))) {
      const css = cleanCss(m[2]!);
      for (const name of m[1]!.split(',')) defs.set(name.trim(), { ...defs.get(name.trim()), ...css });
    } else if ((m = CLASS.exec(l.text))) {
      for (const id of m[1]!.split(',')) for (const name of m[2]!.split(',')) addClass(id.trim(), name.trim());
    } else if ((m = LINK_STYLE.exec(l.text))) {
      const css = cleanCss(m[2]!);
      for (const k of m[1] === 'default' ? ['default' as const] : m[1]!.split(',').map(Number)) linkCss.set(k, { ...linkCss.get(k), ...css });
    } else if ((m = CLICK.exec(l.text))) clicks.set(m[1]!, clickOf(m[2]!));
    else if ((m = /^\s*accTitle\s*:\s*([\s\S]*?)\s*$/.exec(l.text))) accTitle = m[1];
    else if ((m = /^\s*accDescr\s*:\s*([\s\S]*?)\s*$/.exec(l.text))) description = m[1];
    else if ((m = /^\s*accDescr\s*\{([\s\S]*?)\}/.exec(l.text)))
      description = m[1]!
        .split('\n')
        .map((x) => x.trim())
        .filter(Boolean)
        .join('\n');
  }
  const cssOf = (id: string, base: FlowCss = {}): FlowCss | undefined => {
    const css = { ...base };
    for (const c of classes.get(id) ?? []) Object.assign(css, defs.get(c));
    Object.assign(css, styled.get(id));
    return Object.keys(css).length ? css : undefined;
  };
  for (const e of edges) {
    const css = { ...linkCss.get('default'), ...linkCss.get(e.index) };
    if (Object.keys(css).length) e.css = css;
  }
  const home = new Map<string, string>();
  for (const { line, index } of stmts(fc)) {
    const g = groupOf(fc, index);
    if (g) for (const r of line.stmt.refs) if (!home.has(r.id) && !fc.subgraphs.has(r.id)) home.set(r.id, g);
  }
  const heading = title ?? accTitle;
  return {
    kind: 'flowchart',
    direction: header.direction ?? 'TB',
    nodes: order.map((id) => {
      const css = cssOf(id, defs.get('default'));
      const shape = labels.get(id);
      return {
        id,
        label: shape?.label ?? id,
        shape: shape?.shape ?? 'box',
        ...(shape?.form ? { form: shape.form } : {}),
        ...(home.has(id) ? { group: home.get(id) } : {}),
        ...(colors.has(id) ? { color: colors.get(id) } : {}),
        ...(css ? { css } : {}),
        ...clicks.get(id),
        ...assets.get(id),
      };
    }),
    edges,
    mermaidIds: new Map(order.map((id) => [id, id])),
    groups: fc.lines.flatMap((l, i) => {
      if (l.kind !== 'subgraph') return [];
      const dir = directionLine(fc, i);
      const parent = groupOf(fc, i);
      const css = cssOf(l.key);
      return [
        {
          id: l.key,
          label: l.title ?? l.key,
          ...(dir >= 0 ? { direction: DIRECTION.exec(fc.lines[dir]!.text)![1] as Direction } : {}),
          ...(parent ? { parent } : {}),
          ...(colors.has(l.key) ? { color: colors.get(l.key) } : {}),
          ...(css ? { css } : {}),
          ...(l.id ? {} : { anon: true as const }),
        },
      ];
    }),
    ...(heading ? { title: heading } : {}),
    ...(description ? { description } : {}),
  };
}

const CLASSDEF = /^\s*classDef\s+([\w-]+(?:\s*,\s*[\w-]+)*)\s+([\s\S]*?)\s*;?\s*$/;
const CLASS = /^\s*class\s+([\p{L}\p{N}_]+(?:\s*,\s*[\p{L}\p{N}_]+)*)\s+([\w-]+(?:\s*,\s*[\w-]+)*)\s*;?\s*$/u;
const LINK_STYLE = /^\s*linkStyle\s+(default|\d+(?:\s*,\s*\d+)*)\s+([\s\S]*?)\s*;?\s*$/;
const CLICK = /^\s*click\s+([\p{L}\p{N}_]+)\s+([\s\S]*?)\s*;?\s*$/u;

/** Style properties Lanka draws; anything else in a style is left out. */
const CSS_KEYS = new Set(['fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'stroke-opacity', 'fill-opacity', 'opacity', 'color', 'font-weight', 'font-style', 'font-size']);

/** `fill:#f96,stroke:#333` → its safe properties: plain values, colours and `rgb()`/`hsl()`, never `url()` or other calls. */
export function cleanCss(text: string): FlowCss {
  const out: FlowCss = {};
  const parts: string[] = [];
  let depth = 0;
  let cur = '';
  for (const c of text) {
    if (c === '(') depth++;
    if (c === ')') depth = Math.max(0, depth - 1);
    if ((c === ',' || c === ';') && !depth) {
      parts.push(cur);
      cur = '';
    } else cur += c;
  }
  parts.push(cur);
  for (const part of parts) {
    const colon = part.indexOf(':');
    if (colon < 0) continue;
    const key = part.slice(0, colon).trim().toLowerCase();
    const value = part.slice(colon + 1).trim().replace(/!important$/i, '').trimEnd();
    if (!CSS_KEYS.has(key) || !value || value.length > 64) continue;
    const safe = value.includes('(') ? /^(rgba?|hsla?)\([\d\s.,%/]+\)$/i.test(value) : /^[#\w.%\s-]+$/.test(value);
    if (safe) out[key] = value;
  }
  return out;
}

/** `click A "https://…" "Tooltip"`, `click A href "…"`, `click A callback "Tooltip"`: a safe link and the words. */
function clickOf(rest: string): Pick<DiagramNode, 'tooltip' | 'link'> {
  const words = rest.match(/"[^"]*"|\S+/g) ?? [];
  const quoted = (w?: string) => (w && /^".*"$/.test(w) ? w.slice(1, -1) : undefined);
  if (words[0] === 'href') words.shift();
  const url = quoted(words[0]);
  const tooltip = url !== undefined ? quoted(words[1]) : words.map(quoted).find((w) => w !== undefined);
  const link = url && /^(https?:\/\/|mailto:)[^\s<>"]+$/i.test(url) ? url : undefined;
  return { ...(tooltip ? { tooltip } : {}), ...(link ? { link } : {}) };
}

const DIRECTION = /^\s*direction\s+(TB|TD|BT|RL|LR)\b/;
const STYLE = /^\s*style\s+([\p{L}\p{N}_]+)\s+(.*?)\s*;?$/u;

function colorOf(style: string): ColorName | 'custom' {
  const fill = /(?:^|,)\s*fill\s*:\s*(#[0-9a-f]{3,8})/i.exec(style)?.[1]?.toLowerCase();
  return (Object.entries(COLORS).find(([, c]) => c[0] === fill)?.[0] as ColorName | undefined) ?? 'custom';
}

const styleText = (indent: string, id: string, color: ColorName) => {
  const [fill, stroke, text] = COLORS[color];
  return `${indent}style ${id} fill:${fill},stroke:${stroke},color:${text}`;
};

type Mark = 'circle' | 'cross';

/** `-.->` → an arrowhead at the target; `<==>` → at both ends; `~~~` → invisible. Circle and cross ends count as heads
 *  (`headMark`, `tailMark` say which). */
function linkStyle(arrow: string): { invisible: boolean; head: EdgeEnd; tail: EdgeEnd; line?: 'dotted' | 'thick'; headMark?: Mark; tailMark?: Mark } {
  const end = (c: string | undefined): EdgeEnd => (c ? 'arrow' : 'none');
  const mark = (c: string | undefined): Mark | undefined => (c === 'o' ? 'circle' : c === 'x' ? 'cross' : undefined);
  const tail = /^[<ox](?=[-=~])/.test(arrow) ? arrow[0] : undefined;
  const head = /[-=.~][>ox]$/.test(arrow) ? arrow.at(-1) : undefined;
  const body = arrow.slice(tail ? 1 : 0, head ? -1 : undefined);
  const line = body.includes('.') ? 'dotted' : body.startsWith('=') ? 'thick' : undefined;
  const [hm, tm] = [mark(head), mark(tail)];
  return { invisible: body.startsWith('~'), head: end(head), tail: end(tail), ...(line ? { line } : {}), ...(hm ? { headMark: hm } : {}), ...(tm ? { tailMark: tm } : {}) };
}

/** The plain line: `-->`, `---` or `<-->`. */
const arrowFor = (head: EdgeEnd, tail: EdgeEnd) => (head === 'none' && tail === 'none' ? '---' : `${tail === 'arrow' ? '<' : ''}--${head === 'arrow' ? '>' : ''}`);
const lead = (text: string) => /^\s*/.exec(text)![0];

/** Id of the innermost subgraph line `index` sits in. */
function groupOf(fc: Flowchart, index: number): string | undefined {
  const end = fc.block[index];
  if (end === undefined) return undefined;
  for (const [at, e] of fc.ends) if (e === end) return (fc.lines[at] as Extract<Line, { kind: 'subgraph' }>).key;
  return undefined;
}

/** The `direction` line directly inside the subgraph opened at `at`, or -1. */
function directionLine(fc: Flowchart, at: number): number {
  const end = fc.ends.get(at)!;
  for (let i = at + 1; i < end; i++) if (fc.block[i] === end && DIRECTION.test(fc.lines[i]!.text)) return i;
  return -1;
}

/** Indent of the lines directly inside the subgraph opened at `at`. */
function innerIndent(fc: Flowchart, at: number): string {
  const end = fc.ends.get(at)!;
  for (let i = at + 1; i < end; i++) if (fc.block[i] === end && fc.lines[i]!.kind !== 'blank') return lead(fc.lines[i]!.text);
  return `${lead(fc.lines[at]!.text)}  `;
}

/** Brackets for forms the popover doesn't offer. */
const OTHER_BRACKETS: [string, string, FlowForm][] = [
  ['(((', ')))', 'dbl-circ'],
  ['>', ']', 'odd'],
  ['[\\', '\\]', 'lean-l'],
  ['[\\', '/]', 'trap-t'],
];

function shapeOf(s: ShapeTok): { shape: Shape; form?: FlowForm } {
  if (s.expanded) {
    const form = canonicalForm(s.expanded.name);
    const shape = form ? shapeOfForm(form) : 'other';
    return shape === 'other' && form && form !== SHAPE_FORM.other ? { shape, form } : { shape };
  }
  for (const [name, [o, c]] of Object.entries(SHAPES) as [Shape, [string, string]][]) if (s.open === o && s.close === c) return { shape: name };
  const other = OTHER_BRACKETS.find(([o, c]) => s.open === o && s.close === c);
  return other ? { shape: 'other', form: other[2] } : { shape: 'other' };
}

/** Keys of an icon or image shape; choosing a plain shape drops them. */
const ASSET_KEYS = new Set(['icon', 'form', 'img', 'w', 'h', 'constraint', 'pos']);
const keyOf = (part: string) => /^([\w-]+)\s*:/.exec(part)?.[1] ?? '';
/** A key's value among `@{ }` parts, without quotes. */
const valueOf = (extra: string[] | undefined, key: string) => {
  const part = extra?.find((x) => keyOf(x) === key);
  return part?.replace(/^[\w-]+\s*:\s*/, '').replace(/^"|"$/g, '');
};

/** `id@{ shape: …, label: "…" }`, keeping any other keys. */
const expandedText = (id: string, name: string, label: string, extra: string[] = []) =>
  `${id}@{ shape: ${name}, label: "${label.replaceAll('"', '#quot;').replace(/\n/g, ' ')}"${extra.map((e) => `, ${e}`).join('')} }`;

/** A node written with a shape: brackets when the shape has them (and no other keys), else `@{ }`. */
function withShape(id: string, shape: Exclude<Shape, 'other'>, label: string, quoted?: boolean, extra: string[] = []): string {
  const br = SHAPES[shape];
  return br && !extra.length ? `${id}${shapeText(br[0], br[1], label, quoted)}` : expandedText(id, SHAPE_NAMES[shape], label, extra);
}

const refText = (r: RefTok, body: string) => body.slice(r.start, r.end);

/** Label text for a shape; quoted when Mermaid needs it, or when the author quoted it. */
const shapeText = (open: string, close: string, label: string, quoted = false) => {
  const clean = label.replaceAll('"', '#quot;').replace(/\n/g, ' ');
  // A leading or closing slash would make `[/a/]` Mermaid's parallelogram, or no shape at all
  const needs = quoted || /[[\](){}|<>;]/.test(clean) || /^[/\\]|[/\\]$/.test(clean) || clean.trim() !== clean || clean === '';
  return `${open}${needs ? `"${clean}"` : clean}${close}`;
};

const isCompound = (st: Statement) => st.links.length > 1 || st.groups.some((g) => g.length > 1);

/** Splits `A --> B --> C` and `A & B --> C` into one arrow per line, in Mermaid's edge order; a node's shape stays at its first appearance. */
function splitChains(fc: Flowchart): string[] {
  const out: string[] = [];
  for (const l of fc.lines) {
    if (l.kind !== 'stmt' || !isCompound(l.stmt)) {
      out.push(l.text);
      continue;
    }
    const { links, groups } = l.stmt;
    const shown = new Set<string>();
    const text = (r: RefTok) => {
      if (!r.shape || shown.has(r.id)) return r.id;
      shown.add(r.id);
      return refText(r, l.body);
    };
    if (!links.length) for (const r of groups[0]!) out.push(`${l.indent}${text(r)}${l.trailing}`);
    links.forEach((link, k) => {
      const arrow = l.body.slice(link.start, link.end);
      for (const a of groups[k]!) for (const b of groups[k + 1]!) out.push(`${l.indent}${text(a)} ${arrow} ${text(b)}${l.trailing}`);
    });
  }
  return out;
}

/** Normalized flowchart: chains and `&` groups split. Edge i is then the i-th statement with an arrow. */
function normalized(code: string): Flowchart | undefined {
  const fc = parseFlowchart(code);
  if (!fc) return undefined;
  return stmts(fc).some(({ line }) => isCompound(line.stmt)) ? parseFlowchart(splitChains(fc).join('\n')) : fc;
}

function edgeLine(fc: Flowchart, edge: number): number | undefined {
  let n = 0;
  for (const { line, index } of stmts(fc)) {
    if (line.stmt.links.length === 0) continue;
    if (n === edge) return index;
    n++;
  }
  return undefined;
}

/** Ids whose shape is written only on line `index`. */
function definedOnlyOn(fc: Flowchart, index: number, ids: string[]): RefTok[] {
  const line = fc.lines[index] as Extract<Line, { kind: 'stmt' }>;
  return line.stmt.refs.filter(
    (r) =>
      ids.includes(r.id) &&
      r.shape &&
      !fc.lines.some((l, i) => i !== index && l.kind === 'stmt' && l.stmt.refs.some((o) => o.id === r.id && o.shape)),
  );
}

function rebuild(line: Extract<Line, { kind: 'stmt' }>, refs: string[], links: string[]): string {
  let body = refs[0]!;
  for (let k = 0; k < links.length; k++) body += ` ${links[k]} ${refs[k + 1]}`;
  return `${line.indent}${body}${line.trailing}`;
}

function editFlowchart(code: string, edit: DiagramEdit): string {
  const fc = normalized(code);
  if (!fc) throw new Error('Not an editable flowchart');
  const lines = fc.lines.map((l) => l.text);
  const model = flowchartModel(fc);

  const forEachRef = (id: string, fn: (line: Extract<Line, { kind: 'stmt' }>, r: RefTok) => string | undefined) => {
    fc.lines.forEach((l, i) => {
      if (l.kind !== 'stmt') return;
      let body = l.body;
      for (const r of [...l.stmt.refs].reverse()) {
        if (r.id !== id) continue;
        const next = fn(l, r);
        if (next !== undefined) body = body.slice(0, r.start) + next + body.slice(r.end);
      }
      lines[i] = `${l.indent}${body}${l.trailing}`;
    });
  };

  const subgraphAt = (id: string) => fc.lines.findIndex((l) => l.kind === 'subgraph' && l.id === id);

  /** Removes statements that mention any of `ids` (and their `style` lines); shapes of other nodes written only there stay as bare lines. */
  const dropRefs = (ids: Set<string>, remove: Set<number>, inserts: Map<number, string[]>) => {
    fc.lines.forEach((l, i) => {
      const styled = l.kind === 'opaque' ? STYLE.exec(l.text)?.[1] : undefined;
      if (styled && ids.has(styled)) remove.add(i);
    });
    stmts(fc).forEach(({ line, index }) => {
      if (remove.has(index) || !line.stmt.refs.some((r) => ids.has(r.id))) return;
      remove.add(index);
      const keep = definedOnlyOn(fc, index, line.stmt.refs.map((r) => r.id).filter((x) => !ids.has(x)));
      if (keep.length) inserts.set(index, keep.map((r) => `${line.indent}${refText(r, line.body)}`));
    });
  };

  const firstRef = (id: string) => {
    for (const { line, index } of stmts(fc)) {
      const r = line.stmt.refs.find((x) => x.id === id);
      if (r) return { line, index, r };
    }
    return undefined;
  };

  switch (edit.op) {
    case 'rename':
    case 'shape':
    case 'icon':
    case 'image': {
      const node = model.nodes.find((n) => n.id === edit.id);
      if (!node) return code;
      if (edit.op === 'icon' && edit.icon !== undefined && !ICON_NAME.test(edit.icon)) return code;
      if (edit.op === 'image' && edit.img !== undefined && !isCanvasPicture(edit.img)) return code;
      const hasShape = fc.lines.some((l) => l.kind === 'stmt' && l.stmt.refs.some((r) => r.id === edit.id && r.shape));
      const make = (r: RefTok) => `${shaped(r)}${r.cls ? `:::${r.cls}` : ''}`;
      const shaped = (r: RefTok) => {
        const label = edit.op === 'rename' ? edit.label : r.shape?.label || node.label;
        const ex = r.shape?.expanded;
        const plain = ex?.extra.filter((x) => !ASSET_KEYS.has(keyOf(x))) ?? [];
        if (edit.op === 'shape') return withShape(r.id, edit.shape, label, !ex && r.shape?.quoted, plain);
        if (edit.op === 'icon' || edit.op === 'image') {
          const asset =
            edit.op === 'icon'
              ? edit.icon
                ? [`icon: "${edit.icon}"`, ...(edit.form ? [`form: ${edit.form}`] : [])]
                : []
              : edit.img
                ? [`img: "${edit.img}"`, ...(edit.form ? [`form: ${edit.form}`] : []), 'h: 48', 'constraint: on']
                : [];
          const shape = node.shape === 'other' ? 'box' : node.shape;
          if (!asset.length) return withShape(r.id, shape, label, !ex && r.shape?.quoted, plain);
          return expandedText(r.id, ex?.name ?? SHAPE_NAMES[shape], label, [...plain, ...asset]);
        }
        if (ex) return expandedText(r.id, ex.name, label, ex.extra);
        const [o, c] = r.shape ? [r.shape.open, r.shape.close] : SHAPES.box!;
        return `${r.id}${shapeText(o, c, label, r.shape?.quoted)}`;
      };
      if (hasShape) forEachRef(edit.id, (_l, r) => (r.shape ? make(r) : undefined));
      else {
        const f = firstRef(edit.id)!;
        const l = f.line;
        lines[f.index] = `${l.indent}${l.body.slice(0, f.r.start)}${make(f.r)}${l.body.slice(f.r.end)}${l.trailing}`;
      }
      return lines.join('\n');
    }

    case 'add': {
      // The new shape joins the source's subgraph: the line goes before that subgraph's `end`
      const id = uniqueId([...model.nodes.map((n) => n.id), ...fc.subgraphs]);
      const all = stmts(fc).filter(({ line }) => line.stmt.refs.some((r) => r.id === edit.from));
      const home = all.find(({ index }) => fc.block[index] !== undefined) ?? all[0];
      const end = home && fc.block[home.index];
      const indent = home?.line.indent ?? topIndent(fc);
      lines.splice(end ?? lastContentLine(fc) + 1, 0, `${indent}${edit.from} --> ${withShape(id, edit.shape ?? 'box', edit.label ?? 'New')}`);
      return lines.join('\n');
    }

    case 'addNode': {
      const id = uniqueId([...model.nodes.map((n) => n.id), ...fc.subgraphs]);
      const at = edit.group === undefined ? -1 : fc.lines.findIndex((l) => l.kind === 'subgraph' && l.id === edit.group);
      if (at < 0) {
        lines.splice(lastContentLine(fc) + 1, 0, `${topIndent(fc)}${id}[New]`);
        return lines.join('\n');
      }
      const end = fc.ends.get(at)!;
      const inside = stmts(fc).find(({ index }) => fc.block[index] === end);
      const indent = inside?.line.indent ?? `${/^\s*/.exec(fc.lines[at]!.text)![0]}  `;
      lines.splice(end, 0, `${indent}${id}[New]`);
      return lines.join('\n');
    }

    case 'connect': {
      // At the top level, so neither end is pulled into a subgraph
      const known = new Set([...model.nodes.map((n) => n.id), ...fc.subgraphs]);
      if (!known.has(edit.from) || !known.has(edit.to)) return code;
      if (model.edges.some((e) => e.from === edit.from && e.to === edit.to)) return code;
      lines.splice(lastContentLine(fc) + 1, 0, `${topIndent(fc)}${edit.from} --> ${edit.to}`);
      return lines.join('\n');
    }

    case 'deleteNode': {
      const remove = new Set<number>();
      const inserts = new Map<number, string[]>();
      dropRefs(new Set([edit.id]), remove, inserts);
      return lines.flatMap((t, i) => (remove.has(i) ? (inserts.get(i) ?? []) : [t])).join('\n');
    }

    case 'color': {
      const at = fc.lines.flatMap((l, i) => (l.kind === 'opaque' && STYLE.exec(l.text)?.[1] === edit.id ? [i] : []));
      if (!edit.color) return lines.filter((_t, i) => !at.includes(i)).join('\n');
      if (at.length) {
        lines[at[0]!] = styleText(lead(lines[at[0]!]!), edit.id, edit.color);
        return lines.filter((_t, i) => !at.slice(1).includes(i)).join('\n');
      }
      lines.splice(lastContentLine(fc) + 1, 0, styleText(topIndent(fc), edit.id, edit.color));
      return lines.join('\n');
    }

    case 'renameGroup': {
      const at = subgraphAt(edit.id);
      if (at < 0) return code;
      const label = edit.label.trim();
      const quoted = /\[\s*"/.test(fc.lines[at]!.text);
      lines[at] = `${lead(fc.lines[at]!.text)}subgraph ${edit.id}${label && label !== edit.id ? shapeText('[', ']', label, quoted) : ''}`;
      return lines.join('\n');
    }

    case 'groupDirection': {
      const at = subgraphAt(edit.id);
      if (at < 0) return code;
      const dir = directionLine(fc, at);
      if (!edit.direction) {
        if (dir >= 0) lines.splice(dir, 1);
      } else if (dir >= 0) lines[dir] = `${lead(lines[dir]!)}direction ${edit.direction}`;
      else lines.splice(at + 1, 0, `${innerIndent(fc, at)}direction ${edit.direction}`);
      return lines.join('\n');
    }

    case 'moveGroup': {
      // Swaps the subgraph with its neighbour at the same level; lines between them stay put
      const at = subgraphAt(edit.id);
      if (at < 0) return code;
      const level = [...fc.ends].filter(([s]) => fc.block[s] === fc.block[at]).sort((a, b) => a[0] - b[0]);
      const k = level.findIndex(([s]) => s === at);
      const other = level[k + edit.by];
      if (!other) return code;
      const [a, b] = edit.by < 0 ? [other, level[k]!] : [level[k]!, other];
      return [...lines.slice(0, a[0]), ...lines.slice(b[0], b[1] + 1), ...lines.slice(a[1] + 1, b[0]), ...lines.slice(a[0], a[1] + 1), ...lines.slice(b[1] + 1)].join('\n');
    }

    case 'deleteGroup': {
      const at = subgraphAt(edit.id);
      if (at < 0) return code;
      const end = fc.ends.get(at)!;
      const remove = new Set<number>([at, end]);
      const inserts = new Map<number, string[]>();
      const gone = new Set([edit.id]);
      if (edit.keep) {
        // Its lines move out one level; its own direction goes
        const outer = lead(fc.lines[at]!.text);
        const inner = innerIndent(fc, at);
        const extra = inner.startsWith(outer) ? inner.length - outer.length : 0;
        const dir = directionLine(fc, at);
        if (dir >= 0) remove.add(dir);
        for (let i = at + 1; i < end; i++) if (extra && lines[i]!.startsWith(inner.slice(0, outer.length + extra))) lines[i] = outer + lines[i]!.slice(outer.length + extra);
      } else {
        for (let i = at + 1; i < end; i++) {
          remove.add(i);
          const l = fc.lines[i]!;
          if (l.kind === 'stmt') for (const r of l.stmt.refs) gone.add(r.id);
          if (l.kind === 'subgraph' && l.id) gone.add(l.id);
        }
      }
      // Arrows to the subgraph itself (or to its shapes) go, or the id would turn into a plain shape
      dropRefs(gone, remove, inserts);
      return lines.flatMap((t, i) => (remove.has(i) ? (inserts.get(i) ?? []) : [t])).join('\n');
    }

    case 'addGroup': {
      const taken = new Set([...model.nodes.map((n) => n.id), ...fc.subgraphs]);
      let n = 1;
      while (taken.has(`g${n}`)) n++;
      const gid = `g${n}`;
      const parent = edit.parent === undefined ? -1 : subgraphAt(edit.parent);
      if (edit.parent !== undefined && parent < 0) return code;
      const indent = parent >= 0 ? innerIndent(fc, parent) : topIndent(fc);
      const inner = `${indent}  `;
      const ids = (edit.ids ?? []).filter((id) => model.nodes.some((x) => x.id === id));
      const block = [`${indent}subgraph ${gid}[Group]`, ...(ids.length ? [] : [`${inner}${uniqueId([...taken])}[New]`]), `${indent}end`];
      lines.splice(parent >= 0 ? fc.ends.get(parent)! : lastContentLine(fc) + 1, 0, ...block);
      let out = lines.join('\n');
      for (const id of ids) out = editFlowchart(out, { op: 'moveToGroup', id, group: gid });
      return out;
    }

    case 'moveToGroup': {
      const node = model.nodes.find((n) => n.id === edit.id);
      if (!node || node.group === edit.group) return code;
      const target = edit.group === undefined ? -1 : subgraphAt(edit.group);
      if (edit.group !== undefined && target < 0) return code;
      const id = edit.id;
      let decl = id;
      const remove = new Set<number>();
      const replace = new Map<number, string[]>();
      const moved: string[] = [];
      for (const { line, index } of stmts(fc)) {
        if (!line.stmt.refs.some((r) => r.id === id)) continue;
        const own = line.stmt.refs.find((r) => r.id === id && r.shape);
        if (own && decl === id) decl = refText(own, line.body);
        const bare = (r: RefTok) => (r.id === id ? id : refText(r, line.body));
        const end = fc.block[index];
        if (end === undefined) {
          // Top level: stays, without the node's shape (the declaration carries it); a lone declaration goes
          if (own && !line.stmt.links.length) remove.add(index);
          else if (own) replace.set(index, [rebuild(line, line.stmt.refs.map(bare), line.stmt.links.map((k) => line.body.slice(k.start, k.end)))]);
          continue;
        }
        // Inside a subgraph, any mention keeps the node there: arrows move to the top level, other ends stay declared here
        remove.add(index);
        if (!line.stmt.links.length) continue;
        const [a, b] = line.stmt.refs as [RefTok, RefTok];
        const keep = line.stmt.refs.filter(
          (r) => r.id !== id && (r.shape || !stmts(fc).some((o) => o.index !== index && fc.block[o.index] === end && o.line.stmt.refs.some((x) => x.id === r.id))),
        );
        replace.set(index, keep.map((r) => `${line.indent}${refText(r, line.body)}`));
        moved.push(`${topIndent(fc)}${a.id} ${line.body.slice(line.stmt.links[0]!.start, line.stmt.links[0]!.end)} ${b.id}${line.trailing}`);
      }
      const into = target >= 0 ? fc.ends.get(target)! : undefined;
      const last = lastContentLine(fc);
      const out: string[] = [];
      lines.forEach((t, i) => {
        if (i === into) out.push(`${innerIndent(fc, target)}${decl}`);
        if (remove.has(i)) out.push(...(replace.get(i) ?? []));
        else out.push(...(replace.get(i) ?? [t]));
        if (i === last) out.push(...(into === undefined ? [`${topIndent(fc)}${decl}`] : []), ...moved);
      });
      return out.join('\n');
    }

    case 'flip': {
      const i = fc.lines.findIndex((l) => l.kind === 'header');
      const h = fc.lines[i] as Extract<Line, { kind: 'header' }>;
      const flip: Record<Direction, Direction> = { LR: 'TB', TB: 'LR', TD: 'LR', RL: 'BT', BT: 'RL' };
      const next = flip[h.direction ?? 'TB'];
      const indent = /^\s*/.exec(h.text)![0];
      lines[i] = `${indent}${h.keyword} ${next}`;
      return lines.join('\n');
    }

    case 'reconnect':
    case 'reverse':
    case 'edgeLabel':
    case 'edgeStyle':
    case 'deleteEdge': {
      const index = edgeLine(fc, edit.edge);
      if (index === undefined) return code;
      const line = fc.lines[index] as Extract<Line, { kind: 'stmt' }>;
      const [a, b] = line.stmt.refs as [RefTok, RefTok];
      const link = line.stmt.links[0]!;
      const linkText = line.body.slice(link.start, link.end);

      if (edit.op === 'deleteEdge') {
        const keep = definedOnlyOn(fc, index, [a.id, b.id]);
        lines.splice(index, 1, ...keep.map((r) => `${line.indent}${refText(r, line.body)}`));
        return lines.join('\n');
      }
      if (edit.op === 'reverse') {
        lines[index] = rebuild(line, [refText(b, line.body), refText(a, line.body)], [linkText]);
        return lines.join('\n');
      }
      if (edit.op === 'edgeStyle') {
        const cur = linkStyle(link.arrow);
        if (cur.invisible) return code;
        const head = edit.head ?? cur.head;
        const arrow = arrowFor(head, (edit.both ?? cur.tail !== 'none') ? head : 'none');
        const label = link.label ? `|${link.label}|` : '';
        lines[index] = rebuild(line, [refText(a, line.body), refText(b, line.body)], [arrow + label]);
        return lines.join('\n');
      }
      if (edit.op === 'edgeLabel') {
        const label = edit.label.trim().replaceAll('|', '/').replaceAll('"', '#quot;');
        const text = link.label?.startsWith('"') || /[()[\]{}<>]/.test(label) ? `"${label}"` : label;
        lines[index] = rebuild(line, [refText(a, line.body), refText(b, line.body)], [label ? `${link.arrow}|${text}|` : link.arrow]);
        return lines.join('\n');
      }
      // reconnect
      const from = edit.from ?? a.id;
      const to = edit.to ?? b.id;
      if (from === a.id && to === b.id) return code;
      const moved = [from !== a.id ? a : undefined, to !== b.id ? b : undefined].filter((r): r is RefTok => !!r);
      const hoist = definedOnlyOn(fc, index, moved.map((r) => r.id)).map((r) => `${line.indent}${refText(r, line.body)}`);
      const refA = from === a.id ? refText(a, line.body) : from;
      const refB = to === b.id ? refText(b, line.body) : to;
      lines.splice(index, 1, ...hoist, rebuild(line, [refA, refB], [linkText]));
      return lines.join('\n');
    }

    default:
      return code;
  }
}

/** `"text"` → `text` (Mermaid's quoted labels). */
const unquote = (s?: string) => (s && /^".*"$/.test(s) ? s.slice(1, -1) : s);

/** Indent of lines outside any subgraph. */
function topIndent(fc: Flowchart): string {
  const top = stmts(fc).find(({ index }) => fc.block[index] === undefined)?.line.indent;
  if (top) return top;
  const sub = fc.lines.findIndex((l, i) => l.kind === 'subgraph' && fc.block[i] === undefined);
  return sub >= 0 ? lead(fc.lines[sub]!.text) : stmts(fc)[0]?.line.indent || '    ';
}

function lastContentLine(fc: Flowchart): number {
  for (let i = fc.lines.length - 1; i >= 0; i--) if (fc.lines[i]!.kind !== 'blank') return i;
  return fc.lines.length - 1;
}

function uniqueId(taken: string[]): string {
  let n = 1;
  while (taken.includes(`n${n}`)) n++;
  return `n${n}`;
}

// ============================================================================
// Shorthand `{ a -> b, b -> c }`
// ============================================================================

interface Shorthand {
  parts: string[][];
  multiline: boolean;
  indent: string;
}

function parseShorthand(body: string): Shorthand {
  const parts = body
    .split(/[,\n]/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) =>
      p
        .split('->')
        .map((n) => n.trim())
        .filter(Boolean),
    );
  const indent = /\n([ \t]*)\S/.exec(body)?.[1] ?? '  ';
  return { parts, multiline: body.includes('\n'), indent };
}

function shorthandModel(sh: Shorthand): DiagramModel {
  const order: string[] = [];
  const add = (l: string) => !order.includes(l) && order.push(l);
  const edges: DiagramEdge[] = [];
  const pairCount = new Map<string, number>();
  for (const p of sh.parts) p.forEach(add);
  const ids = new Map(order.map((l, i) => [l, `n${i}`]));
  for (const p of sh.parts) {
    for (let k = 0; k < p.length - 1; k++) {
      const pair = `${ids.get(p[k]!)}_${ids.get(p[k + 1]!)}`;
      const n = pairCount.get(pair) ?? 0;
      pairCount.set(pair, n + 1);
      edges.push({ index: edges.length, from: p[k]!, to: p[k + 1]!, mermaidId: edgeId(pair, n) });
    }
  }
  return { kind: 'flowchart', direction: 'LR', nodes: order.map((l) => ({ id: l, label: l, shape: 'box' })), edges, mermaidIds: ids };
}

function serializeShorthand(sh: Shorthand): string {
  const parts = sh.parts.filter((p) => p.length > 0).map((p) => p.join(' -> '));
  return sh.multiline ? `{\n${parts.map((p) => sh.indent + p).join(',\n')}\n}` : `{ ${parts.join(', ')} }`;
}

/** Edits the shorthand in place; returns undefined when the edit needs a full flowchart. */
function editShorthand(body: string, edit: DiagramEdit): string | undefined {
  const sh = parseShorthand(body);
  // One arrow per part, so edges map 1:1 to parts
  const pairs: string[][] = [];
  for (const p of sh.parts) {
    if (p.length === 1) pairs.push(p);
    for (let k = 0; k < p.length - 1; k++) pairs.push([p[k]!, p[k + 1]!]);
  }
  const edgeParts = pairs.filter((p) => p.length === 2);
  const clean = (l: string) => l.replace(/[,{}\n]|->/g, ' ').replace(/\s+/g, ' ').trim();
  const next: Shorthand = { ...sh, parts: pairs };
  switch (edit.op) {
    case 'rename': {
      const label = clean(edit.label);
      if (!label) return serializeShorthand(sh);
      next.parts = pairs.map((p) => p.map((n) => (n === edit.id ? label : n)));
      break;
    }
    case 'add': {
      const taken = new Set(pairs.flat());
      let label = clean(edit.label ?? 'New') || 'New';
      for (let n = 2; taken.has(label); n++) label = `${clean(edit.label ?? 'New') || 'New'} ${n}`;
      next.parts = [...pairs, [edit.from, label]];
      break;
    }
    case 'connect': {
      const { from, to } = edit;
      if (edgeParts.some(([a, b]) => a === from && b === to)) return serializeShorthand(sh);
      if (![from, to].every((n) => pairs.some((p) => p.includes(n)))) return serializeShorthand(sh);
      next.parts = [...pairs.filter((p) => !(p.length === 1 && (p[0] === from || p[0] === to))), [from, to]];
      break;
    }
    case 'deleteNode': {
      const others = new Set<string>();
      next.parts = pairs.filter((p) => {
        if (!p.includes(edit.id)) return true;
        p.forEach((n) => n !== edit.id && others.add(n));
        return false;
      });
      // Keep nodes that would otherwise vanish
      for (const n of others) if (!next.parts.some((p) => p.includes(n))) next.parts.push([n]);
      break;
    }
    case 'reconnect':
    case 'reverse':
    case 'deleteEdge': {
      const target = edgeParts[edit.edge];
      if (!target) return serializeShorthand(sh);
      const [from, to] = target as [string, string];
      const replacement =
        edit.op === 'deleteEdge' ? [] : edit.op === 'reverse' ? [[to, from]] : [[edit.from ?? from, edit.to ?? to]];
      const i = pairs.indexOf(target);
      next.parts = [...pairs.slice(0, i), ...replacement, ...pairs.slice(i + 1)];
      if (edit.op === 'deleteEdge' || edit.op === 'reconnect') {
        for (const n of [from, to]) if (!next.parts.some((p) => p.includes(n))) next.parts.push([n]);
      }
      break;
    }
    case 'addNode': {
      let label = 'New';
      for (let n = 2; pairs.some((p) => p.includes(label)); n++) label = `New ${n}`;
      next.parts = [...pairs, [label]];
      break;
    }
    default:
      return undefined;
  }
  return serializeShorthand(next);
}

// ============================================================================
// Blocks in a Text Node page
// ============================================================================

const FENCE = /^\s*(```|~~~)/;

/** The editable model of a block, or undefined when it stays text-only. */
export function diagramModel(block: DiagramBlock): DiagramModel | undefined {
  if (block.kind === 'shorthand') return shorthandModel(parseShorthand(block.body));
  const fc = normalized(block.body);
  return fc ? flowchartModel(fc) : undefined;
}

const FRONT_MATTER = /^---\s*$/;

/** The diagram type Lanka draws for a Mermaid fence's text (its first line after any front matter, `%%` comments and
 *  directives): a flowchart, a sequence diagram, or undefined for every other type, which shows as code. */
export function drawnDiagram(code: string): 'flowchart' | 'sequence' | undefined {
  const lines = code.split('\n');
  let i = 0;
  while (i < lines.length && !lines[i]!.trim()) i++;
  if (i < lines.length && FRONT_MATTER.test(lines[i]!.trim())) {
    i++;
    while (i < lines.length && !FRONT_MATTER.test(lines[i]!.trim())) i++;
    i++;
  }
  for (; i < lines.length; i++) {
    const t = lines[i]!.trim();
    if (!t || t.startsWith('%%')) continue;
    return /^(flowchart|graph)\b/i.test(t) ? 'flowchart' : /^sequenceDiagram\b/.test(t) ? 'sequence' : undefined;
  }
  return undefined;
}

/** A flowchart: the Mermaid Lanka draws and edits by clicking. */
export const isFlowchart = (code: string): boolean => drawnDiagram(code) === 'flowchart';

/**
 * Applies a popover action to the page text. Shorthand stays shorthand when it can express the
 * edit; shapes, direction and arrow labels turn it into a Mermaid block first.
 */
export function applyDiagramEdit(page: string, block: DiagramBlock, edit: DiagramEdit): string {
  const lines = page.split('\n');
  let replacement: string[];
  if (block.kind === 'shorthand' && (edit.op === 'track' || edit.op === 'arrowLine')) {
    // Tracking needs a Mermaid fence: the shorthand becomes the flowchart it renders as
    const code = mermaidFromShorthand(block.body);
    const ids = shorthandModel(parseShorthand(block.body)).mermaidIds;
    const out = edit.op === 'track' ? trackEdit(code, ids.get(edit.shape) ?? edit.shape, edit.set) : arrowEdit(code, edit.edge, edit.set);
    if (out === code) return page;
    replacement = ['```mermaid', ...out.split('\n'), '```'];
  } else if (block.kind === 'shorthand') {
    const inPlace = editShorthand(block.body, edit);
    if (inPlace !== undefined) replacement = inPlace.split('\n');
    else {
      const sh = shorthandModel(parseShorthand(block.body));
      const ids = sh.mermaidIds;
      const mapped = mapEditIds(edit, (label) => ids.get(label) ?? label);
      replacement = ['```mermaid', ...editFlowchart(mermaidFromShorthand(block.body), mapped).split('\n'), '```'];
    }
  } else {
    const edited =
      edit.op === 'track' ? trackEdit(block.body, edit.shape, edit.set) : edit.op === 'arrowLine' ? arrowEdit(block.body, edit.edge, edit.set) : editKeepingTrack(block.body, edit);
    replacement = [lines[block.start]!, ...edited.split('\n'), lines[block.end] ?? FENCE.exec(lines[block.start]!)![1]!];
  }
  return [...lines.slice(0, block.start), ...replacement, ...lines.slice(block.end + 1)].join('\n');
}

/** Edits with the `%% lanka` lines set aside, so no editor sees, moves or renames inside them; they go back at the end, in step. */
function editKeepingTrack(body: string, edit: DiagramEdit): string {
  const { code, lines } = splitTrackLines(body);
  if (!lines.length) return editFlowchart(body, edit);
  const edited = editFlowchart(code, edit);
  return edited === code ? body : joinTrackLines(edited, syncTrackLines(code, edited, lines, edit));
}

function mapEditIds(edit: DiagramEdit, f: (id: string) => string): DiagramEdit {
  switch (edit.op) {
    case 'rename':
    case 'shape':
    case 'icon':
    case 'image':
    case 'deleteNode':
      return { ...edit, id: f(edit.id) };
    case 'add':
      return { ...edit, from: f(edit.from) };
    case 'connect':
      return { ...edit, from: f(edit.from), to: f(edit.to) };
    case 'reconnect':
      return { ...edit, from: edit.from && f(edit.from), to: edit.to && f(edit.to) };
    default:
      return edit;
  }
}

// ============================================================================
// Templates
// ============================================================================

export const FLOWCHART_TEMPLATE = 'flowchart LR\n    A[Start] --> B{Decide}\n    B -->|yes| C(Do it)\n    B -->|no| D((Stop))';

/** Text that inserts a template as a Mermaid fence. */
export const templateFence = (code: string) => '```mermaid\n' + code + '\n```';

/** Blank lines under the name of a shape that holds a canvas: Mermaid's layout then leaves room for the picture in its glass. */
const GLASS_ROOM = `<br/>${'&nbsp;'.repeat(38)}<br/>&nbsp;<br/>&nbsp;<br/>&nbsp;`;

/** The flowchart as it is drawn: shapes that hold a canvas taller. Never written back. */
export function withGlassRoom(code: string, here?: string): string {
  if (!/canvas/i.test(code)) return code;
  const ids = [...new Set(trackLinesOf(code).flatMap((l) => (l.canvas && l.canvas !== here ? [l.id] : [])))].slice(0, OUTLINES_MAX);
  if (!ids.length) return code;
  let text = `\`\`\`mermaid\n${code}\n\`\`\`\n`;
  for (const id of ids) {
    const block = findDiagramBlocks(text)[0];
    const node = block && diagramModel(block)?.nodes.find((n) => n.id === id);
    if (!block || !node || node.icon || node.image) continue;
    // Always a box under the glass, whatever form it has in the text: a diamond would grow with its lines
    if (node.shape !== 'box') text = applyDiagramEdit(text, block, { op: 'shape', id, shape: 'box' });
    const now = findDiagramBlocks(text)[0];
    // A Markdown string ends in its backtick
    const label = node.label.endsWith('`') ? `${node.label.slice(0, -1)}${GLASS_ROOM}\`` : node.label + GLASS_ROOM;
    if (now) text = applyDiagramEdit(text, now, { op: 'rename', id, label });
  }
  return findDiagramBlocks(text)[0]?.body ?? code;
}
