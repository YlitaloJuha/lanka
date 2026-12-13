// Spec tracking: a state, start and due dates, and owner on notes (canvas.json fields) and on flowchart shapes (one
// `%% lanka <id>: <part>, …` comment line per shape inside the Mermaid fence: `track-lines.ts`). Late is worked out from the due date.

import type * as Y from 'yjs';
import type { MarkerColour } from '../base/marker-colours.ts';
import { MENTION } from '../syntax/links.ts';
import { httpLinks } from '../git/repo-refs.ts';
import { markedColours } from '../syntax/marked-words.ts';
import { ORIGIN_CANVAS, displayTitle } from '../canvases/canvas.ts';
import { deepEqual, nodesMap, type NodeMap } from '../canvases/ydoc.ts';
import { findDiagramBlocks } from '../syntax/shorthand.ts';
import {
  FILE_NODE,
  TEXT_NODE,
  TRACK_PRIORITIES,
  TRACK_STATES,
  isTrackPriority,
  isTrackState,
  splitPages,
  todayIso,
  trackDate,
  type BlockManifest,
  type FolderDoc,
  type TrackPriority,
  type TrackState,
} from '../canvases/format.ts';
import {
  TRACK_FACT_KEYS,
  hasTrackFacts,
  patchedFact,
  splitTrackLines,
  trackDiagramOf,
  trackFactsOf,
  trackLinesOf,
  trackShapes,
  withStart,
  type TrackDiagram,
  type TrackFacts,
  type TrackLine,
  type TrackPatch,
} from '../diagrams/track-lines.ts';

export { TRACK_PRIORITIES, TRACK_STATES, isTrackPriority, isTrackState, trackDate, type TrackPriority, type TrackState };

export const TRACK_LABELS: Record<TrackState, string> = {
  'not-planned': 'Proposal',
  planned: 'Planned',
  'in-progress': 'In progress',
  done: 'Done',
};
export const LATE_LABEL = 'Late';

/** A state's name. */
export const stateLabel = (s: TrackState) => TRACK_LABELS[s];

export const PRIORITY_LABELS: Record<TrackPriority, string> = {
  'very-high': 'Very high',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
  'very-low': 'Very low',
};

/** Most first; no priority last. */
export const priorityRank = (p: TrackPriority | undefined) => (p ? TRACK_PRIORITIES.indexOf(p) : TRACK_PRIORITIES.length);

// ============================================================================
// People and dates
// ============================================================================

export interface TrackPerson {
  id: string;
  name: string;
  email?: string;
}

/** The token Lanka writes for an owner. */
export function ownerToken(p: { id: string; name: string }): string {
  const name = p.name.replace(/[[\]\n\r]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Someone';
  return `@[${name}](user:${p.id})`;
}

/** An owner as written: the account id and name of a token, else the text as the name. */
export function ownerOf(text: string | undefined): { id?: string; name: string } | undefined {
  if (!text) return undefined;
  const m = new RegExp(`^${MENTION.source}$`).exec(text.trim());
  return m ? { id: m[2]!, name: m[1]! } : { name: text.trim() };
}

/** The person an owner means: a token's id, an email, or a name only one person has. */
export function resolvePerson(text: string | undefined, people: TrackPerson[]): TrackPerson | undefined {
  const o = ownerOf(text);
  if (!o) return undefined;
  if (o.id) return people.find((p) => p.id === o.id);
  // A bare id, or `user:<id>`
  const byId = people.find((p) => p.id === o.name || `user:${p.id}` === o.name);
  if (byId) return byId;
  const key = o.name.toLowerCase();
  const byEmail = people.find((p) => p.email?.toLowerCase() === key);
  if (byEmail) return byEmail;
  const named = people.filter((p) => p.name.trim().toLowerCase() === key);
  return named.length === 1 ? named[0] : undefined;
}

// --- One assignee per task ---

/** How many days ahead a due date shows on cards and rows. */
export const DUE_SOON_DAYS = 3;

/** Cards and rows show a due date only when it is near or past and the item isn't done; details always show it. */
export function dueShown(f: { state?: TrackState; due?: string }, today = todayIso()): boolean {
  if (!f.due || f.state === 'done') return false;
  const soon = new Date(`${today}T00:00:00Z`);
  soon.setUTCDate(soon.getUTCDate() + DUE_SOON_DAYS);
  return f.due <= soon.toISOString().slice(0, 10);
}

/** Due before today while planned or in progress. */
export const isLate = (f: { state?: TrackState; due?: string }, today = todayIso()): boolean =>
  !!f.due && f.due < today && (f.state === 'planned' || f.state === 'in-progress');

// ============================================================================
// Items of a canvas
// ============================================================================

export interface TrackItem extends TrackFacts {
  nodeId: string;
  /** '' for the note itself; `<diagram>:<id>` for a shape (diagrams counted from 1 across the note's pages). */
  key: string;
  label: string;
  links: string[];
  shape?: { diagram: number; id: string; kind: TrackDiagram };
  /** The line names an id the (editable) diagram doesn't have. */
  missing?: boolean;
  /** The highlighter's colours on it (`noteMarks`); not a tracked fact. */
  marks?: MarkerColour[];
}

export const shapeKey = (diagram: number, id: string) => `${diagram}:${id}`;

/** Every tracked note and shape: notes with a state, date or owner; flowchart shapes with a `%% lanka` line. */
export function itemsOf(doc: FolderDoc): TrackItem[] {
  const items: TrackItem[] = [];
  for (const b of doc.manifest.blocks) {
    const body = b.type === TEXT_NODE ? (doc.bodies[b.id] ?? '') : undefined;
    const found: TrackItem[] = hasTrackFacts(b) ? [{ nodeId: b.id, key: '', label: blockLabel(b, body), ...facts(b), links: blockLinks(body) }] : [];
    if (body !== undefined) found.push(...shapeItems(b.id, body));
    const marks = found.length && body ? noteMarks(body) : undefined;
    for (const i of found) items.push(marks?.has(i.key) ? { ...i, marks: marks.get(i.key)!.colours } : i);
  }
  return items;
}

/** What is highlighted without being an item, in the same form with no facts. Marks aren't tracked, so these join only the Marked filter. */
export function untrackedMarks(doc: FolderDoc, items = itemsOf(doc)): TrackItem[] {
  const tracked = new Set(items.map((i) => `${i.nodeId}/${i.key}`));
  const out: TrackItem[] = [];
  for (const b of doc.manifest.blocks) {
    if (b.type !== TEXT_NODE) continue;
    const body = doc.bodies[b.id] ?? '';
    for (const [key, m] of noteMarks(body)) {
      if (tracked.has(`${b.id}/${key}`)) continue;
      const shape = m.shape ? { shape: { diagram: Number(key.split(':')[0]), id: m.shape, kind: 'flowchart' as const } } : {};
      out.push({ nodeId: b.id, key, label: m.label ?? blockLabel(b, body), links: [], marks: m.colours, ...shape });
    }
  }
  return out;
}

const facts = trackFactsOf;

/** A note's http(s) links (its text). Links into the project's linked repo are picked out when read (`item-code.ts`), on
 *  whichever host it is. */
function blockLinks(body: string | undefined): string[] {
  return body !== undefined ? httpLinks(body) : [];
}

function blockLabel(b: BlockManifest, body: string | undefined): string {
  if (b.type === FILE_NODE) {
    const f = (b.file ?? {}) as { fileName?: string };
    return f.fileName || 'File';
  }
  return displayTitle(b.text?.title, body) || 'Untitled';
}

function shapeItems(nodeId: string, body: string): TrackItem[] {
  const out: TrackItem[] = [];
  let diagram = 0;
  for (const page of splitPages(body)) {
    for (const block of findDiagramBlocks(page)) {
      diagram++;
      if (block.kind !== 'mermaid') continue;
      const code = splitTrackLines(block.body).code;
      const kind = trackDiagramOf(code);
      const lines = trackLinesOf(block.body);
      if (!kind || !lines.length) continue;
      const info = trackShapes(code);
      const byId = new Map<string, TrackLine>();
      for (const l of lines) if (!byId.has(l.id)) byId.set(l.id, l);
      const seen = new Set<string>();
      for (const s of info?.shapes ?? []) {
        const line = byId.get(s.id);
        if (line && (hasTrackFacts(line) || line.links.length)) out.push(item(nodeId, diagram, kind, s, line, line));
        seen.add(s.id);
      }
      for (const line of byId.values()) {
        if (seen.has(line.id) || !(hasTrackFacts(line) || line.links.length)) continue;
        // A text-only diagram can't be checked; an editable one doesn't have this id
        out.push({ ...item(nodeId, diagram, kind, { id: line.id, label: line.id }, line, line), ...(info ? { missing: true } : {}) });
      }
    }
  }
  return out;
}

/** The highlighter on a note's shapes (`mark <colour>` parts): marks aren't tracked, so they aren't items. */
export function shapeMarks(body: string): { key: string; shape: string; label: string; mark: MarkerColour }[] {
  const out: { key: string; shape: string; label: string; mark: MarkerColour }[] = [];
  let diagram = 0;
  for (const page of splitPages(body)) {
    for (const block of findDiagramBlocks(page)) {
      diagram++;
      if (block.kind !== 'mermaid' || !block.body.includes('mark')) continue;
      const labels = new Map((trackShapes(splitTrackLines(block.body).code)?.shapes ?? []).map((s) => [s.id, s.label]));
      for (const l of trackLinesOf(block.body)) if (l.mark && labels.has(l.id)) out.push({ key: shapeKey(diagram, l.id), shape: l.id, label: labels.get(l.id) || l.id, mark: l.mark });
    }
  }
  return out;
}

/** The highlighter on a note, by item key: '' for its words (any highlighted words mark the note), `<diagram>:<id>` for
 *  a shape. Lists read marks only from here. */
export function noteMarks(body: string): Map<string, { colours: MarkerColour[]; shape?: string; label?: string }> {
  const out = new Map<string, { colours: MarkerColour[]; shape?: string; label?: string }>();
  const words = markedColours(body);
  if (words.length) out.set('', { colours: words });
  for (const s of shapeMarks(body)) if (!out.has(s.key)) out.set(s.key, { colours: [s.mark], shape: s.shape, label: s.label });
  return out;
}

function item(nodeId: string, diagram: number, kind: TrackDiagram, s: { id: string; label: string }, f: TrackFacts, line: TrackLine | undefined): TrackItem {
  return { nodeId, key: shapeKey(diagram, s.id), label: s.label || s.id, ...facts(f), links: line?.links ?? [], shape: { diagram, id: s.id, kind } };
}

// ============================================================================
// Changes between two versions of a canvas
// ============================================================================

// ============================================================================
// Facts on a live note
// ============================================================================

/** Spec tracking on notes and files: the facts of every node given (`TRACK_FACT_KEYS`), as one canvas undo step; `null`
 *  clears. Going in progress without a start sets it to today. */
export function setNodeTrack(doc: Y.Doc, ids: string[], set: TrackPatch): void {
  doc.transact(() => {
    for (const id of ids) {
      const n = nodesMap(doc).get(id);
      if (n) patchNodeTrack(n, set);
    }
  }, ORIGIN_CANVAS);
}

/** One node's facts, changed in place (inside the caller's transaction). */
export function patchNodeTrack(n: NodeMap, set: TrackPatch, today?: string): void {
  const patch = withStart(set, n.get('start'), today);
  for (const k of TRACK_FACT_KEYS) {
    const now = n.get(k);
    const v = patchedFact(k, now, patch);
    if (v === undefined) {
      if (n.has(k)) n.delete(k);
    } else if (!deepEqual(now, v)) n.set(k, v);
  }
}
