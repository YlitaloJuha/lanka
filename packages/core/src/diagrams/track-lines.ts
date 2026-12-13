// The `%% lanka` lines: one comment line per flowchart shape inside its Mermaid fence, with the shape's facts, and one per
// typed or marked arrow. Reading and writing them, the facts they share with notes, and keeping them in step with diagram edits.

import { isMarkerColour, type MarkerColour } from '../base/marker-colours.ts';
import { MENTION, webUrl } from '../syntax/links.ts';
import { diagramModel, isFlowchart, type DiagramEdge, type DiagramEdit, type DiagramModel } from './diagram.ts';
import { findDiagramBlocks } from '../syntax/shorthand.ts';
import {
  MAX_BLOCKERS,
  MAX_FILES,
  MAX_LABELS,
  MAX_MILESTONES,
  MAX_OWNER,
  isTrackState,
  splitPages,
  todayIso,
  trackDate,
  trackEstimate,
  trackFile,
  trackFiles,
  trackLabel,
  trackLabels,
  trackMilestone,
  trackMilestones,
  trackPriority,
  trackRef,
  trackRefs,
  type TrackPriority,
  type TrackState,
} from '../canvases/format.ts';
import { LIMITS } from '../base/limits.ts';

export interface TrackFacts {
  state?: TrackState;
  /** When work began (`YYYY-MM-DD`); set to today when an item goes in progress without one. */
  start?: string;
  due?: string;
  /** As written: a mention token `@[Name](user:<id>)`, an email or a name. */
  owner?: string;
  priority?: TrackPriority;
  /** In the project's unit (points unless it says hours or days). */
  estimate?: number;
  labels?: string[];
  /** The project's milestone it belongs to, by name. */
  milestones?: string[];
  /** The item it belongs to (an epic), as an item ref (`trackRef`). */
  parent?: string;
  /** Items that must be done first, as item refs. */
  blockedBy?: string[];
  /** Repo paths it is about, from the repo's root (a folder ends in `/`). */
  files?: string[];
  /** http(s) links, in order (links into the project's linked Git repo show their live state). */
  links?: string[];
}

/** The facts an item carries (links aside), in the order lines print them. */
export const TRACK_FACT_KEYS = ['state', 'priority', 'start', 'due', 'estimate', 'owner', 'labels', 'milestones', 'parent', 'blockedBy', 'files'] as const;
export type TrackFactKey = (typeof TRACK_FACT_KEYS)[number];

const isSet = (v: unknown) => (Array.isArray(v) ? v.length > 0 : v !== undefined && v !== null && v !== '');

/** Whether any fact is set (links aside). */
export const hasTrackFacts = (f: TrackFacts) => TRACK_FACT_KEYS.some((k) => isSet(f[k]));

/** The facts that are set, copied (links aside). */
export function trackFactsOf(f: TrackFacts): TrackFacts {
  const out: Record<string, unknown> = {};
  for (const k of TRACK_FACT_KEYS) if (isSet(f[k])) out[k] = Array.isArray(f[k]) ? [...(f[k] as string[])] : f[k];
  return out as TrackFacts;
}

/** What to change: a value sets it, `null` clears it, undefined leaves it. */
export interface TrackPatch {
  state?: TrackState | null;
  start?: string | null;
  due?: string | null;
  owner?: string | null;
  priority?: TrackPriority | null;
  estimate?: number | null;
  /** The whole list (`null` or `[]` clears it). */
  labels?: string[] | null;
  /** The whole list of milestone names (`null` or `[]` clears it). */
  milestones?: string[] | null;
  parent?: string | null;
  /** The whole list (`null` or `[]` clears it). */
  blockedBy?: string[] | null;
  /** The whole list of repo paths (`null` or `[]` clears it). */
  files?: string[] | null;
  links?: string[] | null;
  /** Shapes only: the highlighter's colour (`null` clears it). */
  mark?: MarkerColour | null;
  /** Shapes only: the canvas inside it, by id (`null` takes it out). */
  canvas?: string | null;
}


/** A patch's value for one fact on a plain record of facts: the value to keep, or undefined to drop it. */
export function patchedFact(key: TrackFactKey, now: unknown, patch: TrackPatch): unknown {
  const v = patch[key];
  if (v === undefined) return now;
  if (v === null) return undefined;
  switch (key) {
    case 'state':
      return isTrackState(v) ? v : now;
    case 'start':
    case 'due':
      return trackDate(v) ?? now;
    case 'owner':
      return typeof v === 'string' && cleanOwner(v) ? cleanOwner(v) : now;
    case 'priority':
      return trackPriority(v) ?? now;
    case 'estimate':
      return trackEstimate(v) ?? now;
    case 'labels':
      return Array.isArray(v) ? trackLabels(v) : now;
    case 'milestones':
      return Array.isArray(v) ? trackMilestones(v) : now;
    case 'parent':
      return trackRef(v) ?? now;
    case 'blockedBy':
      return Array.isArray(v) ? trackRefs(v) : now;
    case 'files':
      return Array.isArray(v) ? trackFiles(v) : now;
  }
}

// ============================================================================
// The `%% lanka` line
// ============================================================================

export interface TrackLine extends TrackFacts {
  id: string;
  links: string[];
  /** The highlighter's colour on it; not a tracked fact. */
  mark?: MarkerColour;
  /** The canvas inside it, by id; not a tracked fact. */
  canvas?: string;
  /** Parts Lanka doesn't know, kept as written. */
  other: string[];
}

const LINE = /^(\s*%%\s*lanka\s+)([^\s:]+)(\s*:)(.*)$/;

/** A canvas id on a line: what can sit in a URL and a line's part as it is. */
export const isCanvasRef = (v: unknown): v is string => typeof v === 'string' && v.length <= LIMITS.id && /^[\w-]+$/.test(v);

/** A shape's line or an arrow's: both set aside from the diagram's code. */
export const isTrackLine = (text: string) => LINE.test(text) || ARROW_LINE.test(text);

/** A `file` part whose path holds a comma, written in backticks. */
const QUOTED_FILE = /\bfile\s+`[^`\n]*`/gi;

/** Splits on commas, but never inside a mention token (names may hold commas) or a quoted file path. */
function splitParts(rest: string): string[] {
  const tokens: string[] = [];
  const masked = rest.replace(MENTION, (m) => `\u0000${tokens.push(m) - 1}\u0000`).replace(QUOTED_FILE, (m) => `\u0000${tokens.push(m) - 1}\u0000`);
  return masked
    .split(',')
    .map((p) => p.replace(/\u0000(\d+)\u0000/g, (_m, k: string) => tokens[+k]!).trim())
    .filter(Boolean);
}

const cleanOwner = (v: string): string | undefined => {
  const t = v.replace(/\s+/g, ' ').trim();
  return t && t.length <= MAX_OWNER ? t : undefined;
};

export function parseTrackLine(text: string): TrackLine | undefined {
  const m = LINE.exec(text);
  if (!m || m[2]!.length > LIMITS.id) return undefined;
  const line: TrackLine = { id: m[2]!, links: [], other: [] };
  for (const part of splitParts(m[4]!)) {
    const start = /^start\s+(\S+)$/.exec(part);
    const due = /^due\s+(\S+)$/.exec(part);
    const owner = /^owner\s+(.+)$/.exec(part);
    const priority = /^priority\s+(.+)$/i.exec(part);
    const estimate = /^estimate\s+(\S+)$/i.exec(part);
    const label = /^label\s+(.+)$/i.exec(part);
    const milestone = /^milestone\s+(.+)$/i.exec(part);
    const parent = /^parent\s+(\S+)$/i.exec(part);
    const blocker = /^blocked\s+by\s+(\S+)$/i.exec(part);
    const file = /^file\s+(?:`([^`]+)`|(.+))$/i.exec(part);
    const mark = /^mark\s+(\S+)$/i.exec(part);
    const colour = mark?.[1]?.toLowerCase();
    const inner = /^canvas\s+(\S+)$/i.exec(part);
    if (isMarkerColour(colour) && !line.mark) line.mark = colour;
    else if (inner && isCanvasRef(inner[1]) && !line.canvas) line.canvas = inner[1];
    else if (isTrackState(part) && !line.state) line.state = part;
    else if (start && trackDate(start[1]) && !line.start) line.start = trackDate(start[1]);
    else if (due && trackDate(due[1]) && !line.due) line.due = trackDate(due[1]);
    else if (owner && cleanOwner(owner[1]!) && !line.owner) line.owner = cleanOwner(owner[1]!);
    else if (priority && trackPriority(priority[1]) && !line.priority) line.priority = trackPriority(priority[1]);
    else if (estimate && trackEstimate(estimate[1]) !== undefined && line.estimate === undefined) line.estimate = trackEstimate(estimate[1]);
    else if (label && trackLabel(label[1])) {
      const l = trackLabel(label[1])!;
      if (!line.labels?.some((x) => x.toLowerCase() === l.toLowerCase()) && (line.labels?.length ?? 0) < MAX_LABELS) (line.labels ??= []).push(l);
    }
    else if (milestone && trackMilestone(milestone[1])) {
      const m = trackMilestone(milestone[1])!;
      if (!line.milestones?.some((x) => x.toLowerCase() === m.toLowerCase()) && (line.milestones?.length ?? 0) < MAX_MILESTONES) (line.milestones ??= []).push(m);
    }
    else if (parent && trackRef(parent[1]) && !line.parent) line.parent = trackRef(parent[1]);
    else if (blocker && trackRef(blocker[1])) {
      const r = trackRef(blocker[1])!;
      if (!line.blockedBy?.includes(r) && (line.blockedBy?.length ?? 0) < MAX_BLOCKERS) (line.blockedBy ??= []).push(r);
    }
    else if (file && trackFile(file[1] ?? file[2])) {
      const f = trackFile(file[1] ?? file[2])!;
      if (!line.files?.includes(f) && (line.files?.length ?? 0) < MAX_FILES) (line.files ??= []).push(f);
    }
    else if (/^https?:\/\//i.test(part) && webUrl(part)) line.links.push(part);
    else line.other.push(part);
  }
  return line;
}

/** The line's text, or undefined when it holds nothing (no line then). */
export function trackLineText(line: TrackLine, indent = ''): string | undefined {
  const parts = [
    line.state,
    line.priority && `priority ${line.priority}`,
    line.start && `start ${line.start}`,
    line.due && `due ${line.due}`,
    line.estimate !== undefined && `estimate ${line.estimate}`,
    line.owner && `owner ${line.owner}`,
    ...(line.labels ?? []).map((l) => `label ${l}`),
    ...(line.milestones ?? []).map((m) => `milestone ${m}`),
    line.parent && `parent ${line.parent}`,
    ...(line.blockedBy ?? []).map((r) => `blocked by ${r}`),
    ...(line.files ?? []).map((f) => `file ${f.includes(',') ? `\`${f}\`` : f}`),
    line.mark && `mark ${line.mark}`,
    line.canvas && `canvas ${line.canvas}`,
    ...line.links,
    ...line.other,
  ].filter(Boolean);
  return parts.length ? `${indent}%% lanka ${line.id}: ${parts.join(', ')}` : undefined;
}

export function patchTrackLine(line: TrackLine, patch: TrackPatch): TrackLine {
  const next: TrackLine = { ...line, links: [...line.links], other: [...line.other] };
  const facts = next as unknown as Record<string, unknown>;
  for (const k of TRACK_FACT_KEYS) {
    const v = patchedFact(k, facts[k], patch);
    if (v === undefined) delete facts[k];
    else facts[k] = v;
  }
  if (patch.links === null) next.links = [];
  else if (patch.links) next.links = patch.links.filter((u) => /^https?:\/\//i.test(u) && webUrl(u));
  // As with marks below: a second `canvas` part would come back after a clear
  if (patch.canvas === null || isCanvasRef(patch.canvas)) next.other = next.other.filter((p) => !/^canvas(\s|$)/i.test(p));
  if (patch.canvas === null) delete next.canvas;
  else if (isCanvasRef(patch.canvas)) next.canvas = patch.canvas;
  // Choosing or clearing a colour settles it: `mark` parts Lanka couldn't read go too, or they'd stay after every choice
  if (patch.mark === null || isMarkerColour(patch.mark)) next.other = next.other.filter((p) => !/^mark(\s|$)/i.test(p));
  if (patch.mark === null) delete next.mark;
  else if (isMarkerColour(patch.mark)) next.mark = patch.mark;
  return next;
}

/** The patch, with today as the start when it moves an item into progress that has no start (and sets none itself). */
export function withStart(patch: TrackPatch, start: unknown, today = todayIso()): TrackPatch {
  return patch.state === 'in-progress' && patch.start === undefined && !trackDate(start) ? { ...patch, start: today } : patch;
}

/** The body without its `%% lanka` lines, and those lines as written. */
export function splitTrackLines(body: string): { code: string; lines: string[] } {
  const code: string[] = [];
  const lines: string[] = [];
  for (const text of body.split('\n')) (isTrackLine(text) ? lines : code).push(text);
  return { code: code.join('\n'), lines };
}

/** Puts `lines` after the last line with content (Lanka keeps them at the end of the diagram). */
export function joinTrackLines(code: string, lines: string[]): string {
  if (!lines.length) return code;
  const out = code.split('\n');
  let last = out.length - 1;
  while (last >= 0 && out[last]!.trim() === '') last--;
  out.splice(last + 1, 0, ...lines);
  return out.join('\n');
}

/** Indent for new lines: like the first line after the diagram's header. */
function indentOf(code: string): string {
  const content = code.split('\n').filter((l) => l.trim() !== '' && !l.trim().startsWith('%%'));
  return content[1] ? /^\s*/.exec(content[1])![0] : '    ';
}

export const trackLinesOf = (body: string): TrackLine[] => body.split('\n').flatMap((t) => parseTrackLine(t) ?? []);

// ============================================================================
// Trackable shapes per diagram
// ============================================================================

export type TrackDiagram = 'flowchart';

export interface TrackShape {
  id: string;
  label: string;
}

export interface TrackShapes {
  kind: TrackDiagram;
  shapes: TrackShape[];
}

/** The shapes and subgraphs of a flowchart body (its `%% lanka` lines set aside) that can be tracked, or undefined (not a flowchart, or text-only). */
export function trackShapes(code: string): TrackShapes | undefined {
  const model = diagramModel({ kind: 'mermaid', start: 0, end: 0, body: code });
  if (!model) return undefined;
  return { kind: 'flowchart', shapes: [...model.nodes.map((n) => ({ id: n.id, label: n.label })), ...(model.groups ?? []).map((g) => ({ id: g.id, label: g.label }))] };
}

/** The diagram kind a body is, when shapes in it can be tracked: flowcharts only. */
export const trackDiagramOf = (code: string): TrackDiagram | undefined => (isFlowchart(code) ? 'flowchart' : undefined);

const modelOf = (code: string): DiagramModel | undefined => diagramModel({ kind: 'mermaid', start: 0, end: 0, body: code });

/** Keeps `%% lanka` lines in step after a popover edit (`edit`) of `before` (lines taken out) into `after`: a line whose
 *  shape is gone is dropped (a rename keeps a flowchart shape's id), and an arrow's line follows its arrow or goes with it. */
export function syncTrackLines(before: string, after: string, lines: string[], edit?: DiagramEdit): string[] {
  const was = modelOf(before);
  const now = modelOf(after);
  if (!was || !now) return lines;
  const has = new Set([...now.nodes, ...(now.groups ?? [])].map((s) => s.id));
  const arrows = lines.map(parseArrowLine);
  const found = matchArrowLines(arrows.filter((a) => !!a), was.edges);
  return lines.flatMap((text, i) => {
    const arrow = arrows[i];
    if (arrow) {
      const from = found.get(arrow);
      const to = from && arrowAfter(from, was.edges, now.edges, edit);
      return (to && arrowLineText(anchored(arrow, to, now.edges), /^\s*/.exec(text)![0])) || [];
    }
    const line = parseTrackLine(text);
    return !line || has.has(line.id) ? [text] : [];
  });
}

/** Sets a flowchart shape's facts (its `%% lanka` line) in a Mermaid body. */
export function trackEdit(body: string, id: string, patch: TrackPatch, today = todayIso()): string {
  const { code, lines: all } = splitTrackLines(body);
  let lines = all;
  const shape = trackShapes(code)?.shapes.find((s) => s.id === id);
  if (!shape) return body;
  const at = lines.findIndex((t) => parseTrackLine(t)?.id === id);
  const was: TrackLine = at >= 0 ? parseTrackLine(lines[at]!)! : { id, links: [], other: [] };
  const next = patchTrackLine(was, withStart(patch, was.start, today));
  const text = trackLineText(next, at >= 0 ? /^\s*/.exec(lines[at]!)![0] : indentOf(code));
  lines = lines.filter((t, i) => i === at || parseTrackLine(t)?.id !== id);
  const k = lines.findIndex((t) => parseTrackLine(t)?.id === id);
  if (k >= 0) {
    if (text) lines[k] = text;
    else lines.splice(k, 1);
  } else if (text) lines.push(text);
  return joinTrackLines(code, lines);
}

// ============================================================================
// Arrow lines: an arrow's type and the highlighter on it
// ============================================================================

/** What an arrow means, besides the plain flow line (no type). Context and a look, no logic. */
export const ARROW_TYPES = ['call', 'event', 'data', 'depends', 'error', 'blocks', 'handoff', 'trigger', 'physical'] as const;
export type ArrowType = (typeof ARROW_TYPES)[number];
export const isArrowType = (v: unknown): v is ArrowType => (ARROW_TYPES as readonly unknown[]).includes(v);

/** Each type's name, what it means, and what its label should say. */
export const ARROW_TYPE_INFO: Record<ArrowType, { name: string; means: string; hint: string }> = {
  call: { name: 'Call', means: 'A request that waits for an answer: a function or an API', hint: 'Function, e.g. charge(amount)' },
  event: { name: 'Event', means: 'A message sent without waiting for an answer', hint: 'Event, e.g. order.paid' },
  data: { name: 'Data', means: 'Data moving or being stored', hint: 'Data, e.g. invoices' },
  depends: { name: 'Depends on', means: 'Needs the other end to work or to build', hint: 'What it needs' },
  error: { name: 'Error', means: 'The path taken when something fails', hint: 'Error, e.g. timeout' },
  blocks: { name: 'Blocks', means: "The other end can't start until this is done", hint: 'Why it waits' },
  handoff: { name: 'Handoff', means: 'Work passing between people or teams', hint: 'What is handed over' },
  trigger: { name: 'Trigger', means: 'Starts the other end: a schedule, a person or a webhook', hint: 'When, e.g. every night' },
  physical: { name: 'Physical', means: 'Parts, power, fluid or a signal moving', hint: 'What moves, e.g. 24 V' },
};

// Arrows have no ids in Mermaid's text, and their numbers shift with every edit, so a line names its arrow by what the
// text says about it: `%% lanka arrow <from> -> <to> [|<label>|] [#<n>]: type <type>, mark <colour>`. Shape ids don't change when a
// shape is renamed. The label tells arrows between the same two shapes apart; `#n` counts twins (same ends and label).
// Lanka's own edits move a line with its arrow by that arrow's number (`arrowAfter`) and write the anchor afresh. A
// hand edit is found by the words alone: the exact arrow, else the one arrow left between the two shapes, whose label
// was probably changed. A line that finds nothing marks nothing, and the next popover edit drops it.

export interface ArrowLine {
  from: string;
  to: string;
  /** The arrow's label, when it has one. */
  label?: string;
  /** Among its twins, from 1. */
  nth: number;
  /** What it means; none is a plain flow line. Content, like the arrow's label. */
  type?: ArrowType;
  /** The highlighter's colour on it; not a tracked fact. */
  mark?: MarkerColour;
  /** Parts Lanka doesn't know, kept as written. */
  other: string[];
}

/** What to change on an arrow's line: a value sets it, `null` clears it, undefined leaves it. */
export interface ArrowPatch {
  type?: ArrowType | null;
  mark?: MarkerColour | null;
}

export type ArrowAnchor = Pick<ArrowLine, 'from' | 'to' | 'label' | 'nth'>;

const ANCHOR = '([\\p{L}\\p{N}_]+)\\s*->\\s*([\\p{L}\\p{N}_]+)(?:\\s*\\|([^|]*)\\|)?(?:\\s*#(\\d{1,4}))?';
const ARROW_LINE = new RegExp(`^\\s*%%\\s*lanka\\s+arrow\\s+${ANCHOR}\\s*:(.*)$`, 'u');
/** Text worth parsing for arrow lines. */
export const hasArrowLine = (code: string) => /%%\s*lanka\s+arrow\s/.test(code);

/** A label as anchors compare it. */
const arrowWords = (label: string | undefined) => (label ?? '').replace(/\s+/g, ' ').trim();

function anchorFrom(from: string, to: string, label: string | undefined, nth: string | undefined): ArrowAnchor | undefined {
  if (from.length > LIMITS.id || to.length > LIMITS.id) return undefined;
  const words = arrowWords(label);
  return { from, to, ...(words ? { label: words } : {}), nth: Math.max(1, Number(nth ?? 1)) };
}

export function parseArrowLine(text: string): ArrowLine | undefined {
  const m = ARROW_LINE.exec(text);
  const anchor = m && anchorFrom(m[1]!, m[2]!, m[3], m[4]);
  if (!anchor) return undefined;
  const line: ArrowLine = { ...anchor, other: [] };
  for (const part of splitParts(m![5]!)) {
    const colour = /^mark\s+(\S+)$/i.exec(part)?.[1]?.toLowerCase();
    const type = /^type\s+(\S+)$/i.exec(part)?.[1]?.toLowerCase();
    if (isMarkerColour(colour) && !line.mark) line.mark = colour;
    else if (isArrowType(type) && !line.type) line.type = type;
    else line.other.push(part);
  }
  return line;
}

const anchorText = (a: ArrowAnchor) => `${a.from} -> ${a.to}${a.label ? ` |${a.label}|` : ''}${a.nth > 1 ? ` #${a.nth}` : ''}`;

/** The line's text, or undefined when it holds nothing (no line then). */
export function arrowLineText(line: ArrowLine, indent = ''): string | undefined {
  const parts = [line.type && `type ${line.type}`, line.mark && `mark ${line.mark}`, ...line.other].filter(Boolean);
  return parts.length ? `${indent}%% lanka arrow ${anchorText(line)}: ${parts.join(', ')}` : undefined;
}

/** A value replaces the type or the mark and `null` clears it, with any part of that name Lanka couldn't read. */
export function patchArrowLine(line: ArrowLine, patch: ArrowPatch): ArrowLine {
  const { type, mark, ...rest } = line;
  const settles = (key: keyof ArrowPatch) => patch[key] !== undefined;
  const other = line.other.filter((p) => !(settles('type') && /^type(\s|$)/i.test(p)) && !(settles('mark') && /^mark(\s|$)/i.test(p)));
  const nextType = patch.type === undefined ? type : (patch.type ?? undefined);
  const nextMark = patch.mark === undefined ? mark : (patch.mark ?? undefined);
  return { ...rest, other, ...(nextType ? { type: nextType } : {}), ...(nextMark ? { mark: nextMark } : {}) };
}

const sameEnds = (a: Pick<DiagramEdge, 'from' | 'to'>, b: Pick<DiagramEdge, 'from' | 'to'>) => a.from === b.from && a.to === b.to;
const twinsOf = (a: Pick<DiagramEdge, 'from' | 'to' | 'label'>, edges: DiagramEdge[]) => edges.filter((e) => sameEnds(e, a) && arrowWords(e.label) === arrowWords(a.label));

/** How a line names this arrow now. */
function anchorOf(edge: DiagramEdge, edges: DiagramEdge[]): ArrowAnchor {
  const words = arrowWords(edge.label);
  return { from: edge.from, to: edge.to, ...(words ? { label: words } : {}), nth: twinsOf(edge, edges).indexOf(edge) + 1 };
}

/** The line with its anchor written afresh. */
function anchored(line: ArrowLine, edge: DiagramEdge, edges: DiagramEdge[]): ArrowLine {
  const { label: _was, ...rest } = line;
  return { ...rest, ...anchorOf(edge, edges) };
}

/** Which arrow each line means (see above); a line that finds none isn't in the map. */
export function matchArrowLines(lines: ArrowLine[], edges: DiagramEdge[]): Map<ArrowLine, DiagramEdge> {
  const out = new Map<ArrowLine, DiagramEdge>();
  const taken = new Set<DiagramEdge>();
  const wanted = new Set<string>();
  const unique = lines.filter((l) => !wanted.has(anchorText(l)) && wanted.add(anchorText(l)));
  const claim = (l: ArrowLine, e: DiagramEdge | undefined) => {
    if (!e || taken.has(e)) return;
    taken.add(e);
    out.set(l, e);
  };
  for (const l of unique) {
    const twins = twinsOf(l, edges);
    claim(l, twins[Math.min(l.nth, twins.length) - 1]);
  }
  for (const l of unique) {
    if (out.has(l)) continue;
    const left = edges.filter((e) => sameEnds(e, l) && !taken.has(e));
    if (left.length === 1) claim(l, left[0]);
  }
  return out;
}

/** The arrow `edit` made of `arrow` in the new text: edits of one arrow keep every arrow's number, one that deletes shifts those after it, and the rest may move lines but keep what an arrow says. */
function arrowAfter(arrow: DiagramEdge, was: DiagramEdge[], now: DiagramEdge[], edit: DiagramEdit | undefined): DiagramEdge | undefined {
  switch (edit?.op) {
    case 'deleteEdge':
      return arrow.index === edit.edge ? undefined : now[arrow.index > edit.edge ? arrow.index - 1 : arrow.index];
    case 'reverse':
    case 'reconnect':
    case 'edgeLabel':
    case 'edgeStyle':
      return now[arrow.index];
    default:
      return twinsOf(arrow, now)[twinsOf(arrow, was).indexOf(arrow)];
  }
}

/** Sets the type or the highlighter on arrow number `edge` of a Mermaid body (its `%% lanka arrow` line). */
export function arrowEdit(body: string, edge: number, patch: ArrowPatch): string {
  if (patch.mark !== undefined && patch.mark !== null && !isMarkerColour(patch.mark)) return body;
  if (patch.type !== undefined && patch.type !== null && !isArrowType(patch.type)) return body;
  const { code, lines } = splitTrackLines(body);
  const edges = modelOf(code)?.edges;
  const arrow = edges?.[edge];
  if (!edges || !arrow) return body;
  const parsed = lines.map(parseArrowLine);
  const found = matchArrowLines(parsed.filter((a) => !!a), edges);
  const at = parsed.findIndex((a) => a && found.get(a) === arrow);
  const was = parsed[at];
  const next = anchored(patchArrowLine(was ?? { from: arrow.from, to: arrow.to, nth: 1, other: [] }, patch), arrow, edges);
  const text = arrowLineText(next, was ? /^\s*/.exec(lines[at]!)![0] : indentOf(code));
  const out = [...lines];
  if (was) out.splice(at, 1, ...(text ? [text] : []));
  else if (text) out.push(text);
  return joinTrackLines(code, out);
}

/** The arrow a ref names; several when it doesn't say which of them; none when no arrow fits. */
export function findArrow(ref: ArrowAnchor, edges: DiagramEdge[]): DiagramEdge | DiagramEdge[] | undefined {
  const pair = edges.filter((e) => sameEnds(e, ref));
  const twins = twinsOf(ref, edges);
  if (twins.length) return twins[Math.min(ref.nth, twins.length) - 1];
  if (ref.label || !pair.length) return undefined;
  return pair.length === 1 ? pair[0] : pair;
}

/** A ref for an arrow, as `findArrow` reads it. */
export const arrowRefText = (edge: DiagramEdge, edges: DiagramEdge[], diagram?: number) => {
  const a = anchorOf(edge, edges);
  return `${diagram ? `${diagram}:` : ''}${a.from}->${a.to}${a.label ? `|${a.label}|` : ''}${a.nth > 1 ? `#${a.nth}` : ''}`;
};

export interface ArrowMark {
  /** A ref to it: `<diagram>:<from>-><to>`, with `|label|` and `#n` when they tell it apart. */
  key: string;
  from: string;
  to: string;
  /** The arrow's own label. */
  label?: string;
  mark: MarkerColour;
}

export interface ArrowTyped extends Omit<ArrowMark, 'mark'> {
  type: ArrowType;
}

/** A note's arrows that `pick` keeps, by their key (`<diagram>:<from>-><to>`…). */
function arrowsOf<T>(body: string, pick: (e: DiagramEdge) => T | undefined): (Omit<ArrowMark, 'mark'> & T)[] {
  const out: (Omit<ArrowMark, 'mark'> & T)[] = [];
  let diagram = 0;
  for (const page of splitPages(body)) {
    for (const block of findDiagramBlocks(page)) {
      diagram++;
      if (block.kind !== 'mermaid' || !hasArrowLine(block.body)) continue;
      const edges = diagramModel(block)?.edges ?? [];
      for (const e of edges) {
        const got = pick(e);
        if (got) out.push({ key: arrowRefText(e, edges, diagram), from: e.from, to: e.to, ...(arrowWords(e.label) ? { label: arrowWords(e.label) } : {}), ...got });
      }
    }
  }
  return out;
}

/** The highlighter on a note's arrows, as `shapeMarks` reads shapes': marks aren't tracked, so they aren't items. */
export const arrowMarks = (body: string): ArrowMark[] => arrowsOf(body, (e) => (e.mark ? { mark: e.mark } : undefined));

/** A note's typed arrows (the rest are plain flow lines). */
export const arrowTypes = (body: string): ArrowTyped[] => arrowsOf(body, (e) => (e.type ? { type: e.type } : undefined));

/** A note's text without the highlighter on its shapes and arrows, each `%% lanka` line in its usual form. Marks are
 *  emphasis, not content: What changed and drift compare this. */
export function withoutMarks(text: string): string {
  return text
    .split('\n')
    .flatMap((t) => {
      if (!t.includes('%%')) return [t];
      const indent = /^\s*/.exec(t)![0];
      const arrow = parseArrowLine(t);
      if (arrow) return arrowLineText(patchArrowLine(arrow, { mark: null }), indent) ?? [];
      const line = parseTrackLine(t);
      return line ? (trackLineText(patchTrackLine(line, { mark: null }), indent) ?? []) : [t];
    })
    .join('\n');
}
