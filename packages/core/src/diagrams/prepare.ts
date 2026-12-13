// Prepares a Text Node for rendering: shorthand → Mermaid fences, `@` rows and `!(math)` evaluated in
// document order (across pages), results spliced in as private-use sentinels the renderer swaps for chips.
// Variables stay inside their note.

import { evaluateInline, evaluateRow, findInlineMath, type EvaluatedRow, type InlineMathResult } from '../syntax/evaluator.ts';
import type { EvalOptions } from '../syntax/math.ts';
import { findDiagramBlocks, type DiagramBlock } from '../syntax/shorthand.ts';
import { findShorthandBlocks, mermaidFromShorthand } from '../syntax/shorthand.ts';

export const MATH_OPEN = '';
export const MATH_CLOSE = '';
export const ROW_OPEN = '';
export const ROW_CLOSE = '';

export interface PreparedPage {
  markdown: string;
  math: InlineMathResult[];
  /** For each of `math`, where its `!(…)` is in the page as written: 0-based line, columns. */
  mathSpots: { line: number; from: number; to: number }[];
  rows: EvaluatedRow[];
  /** For each of `rows`, its 0-based line in the page as written. */
  rowLines: number[];
  /** Diagram blocks of the page, keyed by the 1-based line of their opening fence in `markdown`. */
  diagrams: Map<number, DiagramBlock>;
}

export interface PreparedBody {
  pages: PreparedPage[];
  /** Everything in scope at the end: the note's `@` and inline assignments. */
  scope: Map<string, number>;
}

const FENCE = /^\s*(```|~~~)/;
const BLOCK_PREFIX = /^\s*(?:>\s?)*(?:[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)?/;

/** Row text without list, task or quote markers (Weave rows carry bare content). */
export const rowContent = (line: string) => line.replace(BLOCK_PREFIX, '');

/** `start`: what earlier pages set, for one page evaluated on its own (a page in its editor). */
export function prepareBody(pages: readonly string[], opts: EvalOptions = {}, start: ReadonlyMap<string, number> = new Map()): PreparedBody {
  const scope = new Map<string, number>(start);
  const prepared = pages.map((page) => preparePage(page, scope, opts));
  return { pages: prepared, scope };
}

function preparePage(page: string, scope: Map<string, number>, opts: EvalOptions): PreparedPage {
  const { lines, origin } = expandShorthand(page.split('\n'));
  const math: InlineMathResult[] = [];
  const mathSpots: PreparedPage['mathSpots'] = [];
  const rows: EvaluatedRow[] = [];
  const rowLines: number[] = [];
  let inFence = false;
  const out = lines.map((line, i) => {
    if (FENCE.test(line)) {
      inFence = !inFence;
      return line;
    }
    if (inFence) return line;

    const row = evaluateRow(rowContent(line), scope);
    if (row.kind !== 'prose') {
      rows.push(row);
      rowLines.push(origin[i]!);
      return `${line} ${ROW_OPEN}${rows.length - 1}${ROW_CLOSE}`;
    }

    let rebuilt = '';
    let cursor = 0;
    for (const span of findInlineMath(line)) {
      const result = evaluateInline(span.expr, scope, opts);
      if (!result) continue;
      rebuilt += line.slice(cursor, span.location) + `${MATH_OPEN}${math.length}${MATH_CLOSE}`;
      math.push(result);
      mathSpots.push({ line: origin[i]!, from: span.location, to: span.location + span.length });
      cursor = span.location + span.length;
    }
    return rebuilt + line.slice(cursor);
  });
  return { markdown: out.join('\n'), math, mathSpots, rows, rowLines, diagrams: diagramLines(page) };
}

/** Where each diagram's fence lands in the prepared Markdown (shorthand expands to more lines). */
function diagramLines(page: string): Map<number, DiagramBlock> {
  const out = new Map<number, DiagramBlock>();
  let delta = 0;
  for (const block of findDiagramBlocks(page)) {
    out.set(block.start + delta + 1, block);
    if (block.kind === 'shorthand') delta += mermaidFromShorthand(block.body).split('\n').length + 2 - (block.end - block.start + 1);
  }
  return out;
}

/** Shorthand blocks become Mermaid fences; `origin` maps each output line back to its line as written. */
function expandShorthand(lines: string[]): { lines: string[]; origin: number[] } {
  const blocks = findShorthandBlocks(lines);
  const origin = lines.map((_, i) => i);
  if (blocks.length === 0) return { lines, origin };
  const out: string[] = [];
  const from: number[] = [];
  let i = 0;
  for (const b of blocks) {
    out.push(...lines.slice(i, b.start));
    from.push(...origin.slice(i, b.start));
    const fence = ['```mermaid', ...mermaidFromShorthand(b.body).split('\n'), '```'];
    out.push(...fence);
    from.push(...fence.map(() => b.start));
    i = b.end + 1;
  }
  return { lines: [...out, ...lines.slice(i)], origin: [...from, ...origin.slice(i)] };
}
