// A canvas laid out as rows of framed sections, each a few columns of notes stacked by an estimated height. Used by the
// built-in templates (canvas-templates.ts) and by scripts/example-project.ts.

import { diagramHeight } from './canvas.ts';
import { newBlock, newId, type BlockManifest, type GroupManifest } from './format.ts';

export interface SectionNote {
  body: string;
  w?: number;
  /** Its id, when the caller needs to know it first (refs between notes). */
  id?: string;
  /** Header title; otherwise a leading `## heading` becomes it. */
  title?: string;
  /** Spec tracking: the note's facts. */
  track?: Partial<Pick<BlockManifest, 'state' | 'start' | 'due' | 'owner' | 'priority' | 'estimate' | 'labels' | 'milestones' | 'parent' | 'blockedBy'>>;
}

export interface Section {
  title: string;
  accent: string;
  columns: SectionNote[][];
}

export interface SectionCanvas {
  title: string;
  rows: Section[][];
}

/** Ids to keep from a canvas already on disk: notes and frames by title. */
export interface SectionReuse {
  blocks: Map<string, string>;
  groups: Map<string, string>;
}

const NOTE_W = 300;
const GAP = 40;
const SECTION_GAP = 100;
const FENCE = '```';

/** Rough rendered height, erring tall so stacked notes don't overlap. */
export function estimateHeight(body: string, w: number): number {
  const perLine = Math.floor((w - 52) / 7.6);
  let h = 64;
  let inFence: string | undefined;
  let diagram: string[] = [];
  for (const line of body.split('\n')) {
    if (line.startsWith(FENCE)) {
      if (inFence === undefined) {
        inFence = line.slice(3);
        diagram = [];
        if (inFence !== 'mermaid') h += 16;
      } else {
        // Flowcharts keep their old allowance; sequence diagrams by their rows, other Mermaid as code
        if (inFence === 'mermaid' && diagram[0] && !/^(flowchart|graph)/.test(diagram[0])) h += diagramHeight(diagram);
        inFence = undefined;
      }
      continue;
    }
    if (inFence === 'mermaid') {
      if (/^(flowchart|graph)/.test(line)) h += 220;
      if (diagram.length || line.trim()) diagram.push(line);
      continue;
    }
    if (inFence !== undefined) h += 19;
    else if (line.startsWith('{ ')) h += 120;
    else if (line.startsWith('# ')) h += 44;
    else if (line.startsWith('## ')) h += 34;
    else if (line.startsWith('|')) h += 32;
    else if (line.trim() === '') h += 10;
    else h += Math.ceil(line.length / perLine) * 24;
  }
  return Math.round(h * 1.1);
}

/** The notes (with `content` paths `text/<id>.md`), frames and note bodies (by id) of a sectioned canvas. */
export function layoutSections(c: SectionCanvas, now: string, reuse?: SectionReuse): { blocks: BlockManifest[]; groups: GroupManifest[]; bodies: Record<string, string> } {
  const blocks: BlockManifest[] = [];
  const groups: GroupManifest[] = [];
  const bodies: Record<string, string> = {};
  let y = 0;
  for (const row of c.rows) {
    let x = 0;
    let rowH = 0;
    for (const s of row) {
      const members: string[] = [];
      let cx = x;
      let sectionH = 0;
      for (const col of s.columns) {
        const colW = Math.max(...col.map((n) => n.w ?? NOTE_W));
        let cy = y;
        for (const n of col) {
          const w = n.w ?? NOTE_W;
          const heading = n.title ? undefined : /^## (.+)\n/.exec(n.body);
          const title = n.title ?? heading?.[1];
          const id = n.id ?? ((title && reuse?.blocks.get(title)) || newId());
          if (title) reuse?.blocks.delete(title);
          const body = heading ? n.body.slice(heading[0].length) : n.body;
          blocks.push(newBlock({ id, x: cx, y: cy, w, z: blocks.length, content: `text/${id}.md`, ...(title ? { text: { title } } : {}), ...n.track }, now));
          bodies[id] = body;
          members.push(id);
          cy += estimateHeight(body, w) + GAP;
        }
        sectionH = Math.max(sectionH, cy - GAP - y);
        cx += colW + GAP;
      }
      groups.push({ id: reuse?.groups.get(s.title) ?? newId(), title: s.title, accentColorHex: s.accent, createdAt: now, memberIDs: members });
      rowH = Math.max(rowH, sectionH);
      x = cx - GAP + SECTION_GAP;
    }
    y += rowH + SECTION_GAP;
  }
  return { blocks, groups, bodies };
}
