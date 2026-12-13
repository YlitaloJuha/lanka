// "What changed": rules that flag important changes (no model involved). Architecture: a flowchart's structure changed
// (shapes, subgraphs, arrows). Scope: items came or went, or moved into or out of the plan. Dates: a due date, or a
// date written in the text changed.

import { diagramModel } from '../diagrams/diagram.ts';
import { findDiagramBlocks, type DiagramBlock } from '../syntax/shorthand.ts';
import type { DriftRule } from '../api.ts';
import { splitPages } from '../canvases/format.ts';
import { splitTrackLines } from '../diagrams/track-lines.ts';

export const DRIFT_LABELS: Record<DriftRule, string> = {
  merged: 'Merged, not done',
  'spec-moved': 'Code may differ',
  closed: 'Closed unmerged',
  ci: 'CI failing',
  'issue-closed': 'Issue closed, not done',
  'file-changed': 'File changed after done',
};

export type ChangeFlag = 'architecture' | 'scope' | 'dates';
export const CHANGE_FLAGS: readonly ChangeFlag[] = ['architecture', 'scope', 'dates'];
export const FLAG_LABELS: Record<ChangeFlag, string> = { architecture: 'Architecture', scope: 'Scope', dates: 'Dates' };

// --- Diagrams ---

interface Structure {
  shapes: string[];
  arrows: string[];
}

/** A flowchart's structure (Mermaid lines set aside, so tracking facts don't count as structure). */
function structureOf(block: DiagramBlock): Structure {
  const b: DiagramBlock = block.kind === 'mermaid' ? { ...block, body: splitTrackLines(block.body).code } : block;
  const out: Structure = { shapes: [], arrows: [] };
  const model = diagramModel(b);
  if (model) {
    out.shapes = [...model.nodes.map((n) => n.id), ...(model.groups ?? []).map((g) => `group:${g.id}`)];
    out.arrows = model.edges.map((e) => `${e.from}->${e.to}`);
  }
  return out;
}

/** Every diagram of a note, by its number (from 1, across pages). */
function diagramsOf(text: string): Structure[] {
  return splitPages(text).flatMap((page) => findDiagramBlocks(page).map(structureOf));
}

// --- Dates written in text ---

/**
 * How many changes a list is: each note or item that changed once, plus new comments. The sidebar's badges,
 * the Changes tab and the page header's count all show this number.
 */
export const changeCount = (changes: readonly { nodeId: string; key: string }[], comments = 0): number => new Set(changes.map((c) => `${c.nodeId}/${c.key}`)).size + comments;

/** Shapes `after` has that `before` didn't, per diagram number (from 1, across pages): flowchart and state nodes,
 *  groups, classes, sequence participants. */
export function addedShapes(before: string, after: string): Map<number, string[]> {
  const a = diagramsOf(before);
  const out = new Map<number, string[]>();
  diagramsOf(after).forEach((d, i) => {
    const had = new Set(a[i]?.shapes ?? []);
    const ids = [...new Set(d.shapes.filter((k) => !had.has(k) && !k.startsWith('idea:')).map((k) => k.replace(/^group:/, '')))];
    if (ids.length) out.set(i + 1, ids);
  });
  return out;
}

// --- The morning check ---
