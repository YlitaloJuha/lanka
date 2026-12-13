// Markdown (GFM) tables as the note editor edits them: where each cell is, a table's alignment, and the edits its
// controls make. An aligned table (pipes in line) stays aligned; any other changes as little as it can.

import type { TextChange } from '../base/diff.ts';

export type ColumnAlign = 'none' | 'left' | 'center' | 'right';

/** A cell: the part between pipes (`from`..`to`) and its words without the spaces around them (`start`..`end`). */
export interface TableCell {
  from: number;
  to: number;
  start: number;
  end: number;
}

export interface TableLine {
  from: number;
  to: number;
  cells: TableCell[];
  /** The `| --- | :-: |` line under the header. */
  delimiter: boolean;
}

/** Row `row` (0 the header, 1 the first under it) as a line of the table (the delimiter is line 1). */
export const tableRowLine = (row: number) => (row === 0 ? 0 : row + 1);

export type TableEdit =
  | { op: 'insertRow'; at: number }
  | { op: 'deleteRow'; row: number }
  | { op: 'moveRow'; row: number; to: number }
  | { op: 'insertColumn'; at: number }
  | { op: 'deleteColumn'; col: number }
  | { op: 'moveColumn'; col: number; to: number }
  | { op: 'align'; col: number; align: ColumnAlign }
  | { op: 'cell'; row: number; col: number; text: string };

// --- Reading ---

const DELIMITER = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;

/** One line as its pipes left it: an indent, an optional pipe before and after, the parts between. */
interface RawLine {
  indent: string;
  lead: boolean;
  segs: string[];
  trail: boolean;
  tail: string;
}

function splitLine(line: string): RawLine {
  const pipes: number[] = [];
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\\') i++;
    else if (line[i] === '|') pipes.push(i);
  }
  const first = line.search(/\S/);
  const last = line.length - 1 - (line.match(/\s*$/)?.[0].length ?? 0);
  const lead = pipes[0] === first && first >= 0;
  const trail = pipes.length > (lead ? 1 : 0) && pipes[pipes.length - 1] === last;
  const indent = lead ? line.slice(0, first) : '';
  const start = lead ? first + 1 : 0;
  const end = trail ? last : line.length;
  const inner = pipes.filter((p) => p >= start && p < end);
  const segs: string[] = [];
  let at = start;
  for (const p of inner) {
    segs.push(line.slice(at, p));
    at = p + 1;
  }
  segs.push(line.slice(at, end));
  return { indent, lead, segs, trail, tail: trail ? line.slice(last + 1) : '' };
}

const joinLine = (l: RawLine) => l.indent + (l.lead ? '|' : '') + l.segs.join('|') + (l.trail ? '|' : '') + l.tail;

/** Every line of `text` (a table, from its first line) with its cells, positions in `text`. */
export function tableLines(text: string): TableLine[] {
  const out: TableLine[] = [];
  let from = 0;
  text.split('\n').forEach((line, n) => {
    const raw = splitLine(line);
    const cells: TableCell[] = [];
    let at = from + raw.indent.length + (raw.lead ? 1 : 0);
    for (const seg of raw.segs) {
      const lead = seg.length - seg.trimStart().length;
      const words = seg.trim().length;
      cells.push({ from: at, to: at + seg.length, start: at + (words ? lead : Math.min(1, seg.length)), end: at + (words ? lead + words : Math.min(1, seg.length)) });
      at += seg.length + 1;
    }
    out.push({ from, to: from + line.length, cells, delimiter: n === 1 && DELIMITER.test(line) });
    from += line.length + 1;
  });
  return out;
}

const alignOf = (seg: string): ColumnAlign => {
  const s = seg.trim();
  return s.startsWith(':') && s.endsWith(':') && s.length > 1 ? 'center' : s.endsWith(':') ? 'right' : s.startsWith(':') ? 'left' : 'none';
};

export function tableAligns(text: string): ColumnAlign[] {
  const delim = text.split('\n')[1];
  return delim === undefined ? [] : splitLine(delim).segs.map(alignOf);
}

// --- Widths and alignment ---

const ZERO = /\p{M}|\u200b|\u200c|\u200d/u;
const WIDE = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]|\p{Emoji_Presentation}/u;

/** How many columns `s` takes in a monospaced editor: emoji and wide letters two, combining marks none. */
export function cellWidth(s: string): number {
  let w = 0;
  for (const ch of s) w += ZERO.test(ch) ? 0 : WIDE.test(ch) ? 2 : 1;
  return w;
}

/**
 * The pipes were lined up on purpose: every line has outer pipes, the same cells and the same width for each, and some
 * cell is padded past its words (a table whose cells only happen to be as wide doesn't count).
 */
export function isAlignedTable(text: string): boolean {
  const lines = text.split('\n').map(splitLine);
  const first = lines[0];
  if (!first || lines.length < 2) return false;
  const lined = lines.every((l) => l.lead && l.trail && l.indent === first.indent && l.segs.length === first.segs.length && l.segs.every((s, i) => cellWidth(s) === cellWidth(first.segs[i]!)));
  return lined && lines.some((l, n) => n !== 1 && l.segs.some((s) => cellWidth(s) - cellWidth(s.trim()) > 2));
}

interface Model {
  indent: string;
  rows: string[][];
  aligns: ColumnAlign[];
  /** Each column's room as written (an aligned table keeps it). */
  widths: number[];
  /** The delimiter written without spaces: `|-----|`. */
  tight: boolean;
}

function modelOf(text: string): Model {
  const lines = text.split('\n').map(splitLine);
  const cols = Math.max(...lines.map((l) => l.segs.length));
  const fill = (a: string[]) => [...a, ...Array<string>(Math.max(0, cols - a.length)).fill('')];
  const aligns = (lines[1]?.segs ?? []).map(alignOf);
  return {
    indent: lines[0]?.indent ?? '',
    rows: lines.filter((_, i) => i !== 1).map((l) => fill(l.segs.map((s) => s.trim()))),
    aligns: [...aligns, ...Array<ColumnAlign>(Math.max(0, cols - aligns.length)).fill('none')],
    // The room most rows have: a row typed into is wider than the rest until it's lined up again
    widths: fill([]).map((_, c) => Math.max(0, Math.min(99, ...lines.filter((l, n) => n !== 1 && l.segs[c] !== undefined).map((l) => cellWidth(l.segs[c]!) - 2)))),
    tight: !!lines[1]?.segs.length && lines[1].segs.every((s) => !/^\s/.test(s)),
  };
}

const dashes = (align: ColumnAlign, w: number) =>
  align === 'center' ? `:${'-'.repeat(Math.max(1, w - 2))}:` : align === 'left' ? `:${'-'.repeat(w - 1)}` : align === 'right' ? `${'-'.repeat(w - 1)}:` : '-'.repeat(w);

function printModel(m: Model): string {
  const widths = m.aligns.map((_, c) => Math.max(3, m.widths[c] ?? 0, ...m.rows.map((r) => cellWidth(r[c] ?? ''))));
  const pad = (s: string, w: number) => s + ' '.repeat(Math.max(0, w - cellWidth(s)));
  const line = (cells: string[]) => `${m.indent}| ${cells.join(' | ')} |`;
  const rows = m.rows.map((r) => line(widths.map((w, c) => pad(r[c] ?? '', w))));
  const delimiter = m.tight ? `${m.indent}|${widths.map((w, c) => dashes(m.aligns[c]!, w + 2)).join('|')}|` : line(widths.map((w, c) => dashes(m.aligns[c]!, w)));
  return [rows[0]!, delimiter, ...rows.slice(1)].join('\n');
}

/** The table with its pipes lined up (words left, alignment kept in the delimiter). */
export const formatTable = (text: string) => printModel(modelOf(text));

// --- Editing ---

/** Words as a cell holds them: on one line, its pipes escaped (one after a backslash already is). */
function escapeCell(s: string, before = ''): string {
  let out = '';
  let slashes = /\\*$/.exec(before)![0].length;
  for (const ch of s.replace(/\r?\n/g, ' ')) {
    out += ch === '|' && slashes % 2 === 0 ? '\\|' : ch;
    slashes = ch === '\\' ? slashes + 1 : 0;
  }
  return out;
}

const move = <T>(a: T[], from: number, to: number) => {
  if (from < 0 || from >= a.length) return a;
  const out = [...a];
  const [x] = out.splice(from, 1);
  out.splice(Math.max(0, Math.min(to, out.length)), 0, x!);
  return out;
};

function editModel(m: Model, e: TableEdit): Model {
  const cols = m.aligns.length;
  const body = m.rows.length;
  switch (e.op) {
    case 'insertRow':
      return { ...m, rows: [...m.rows.slice(0, Math.max(1, e.at)), Array<string>(cols).fill(''), ...m.rows.slice(Math.max(1, e.at))] };
    case 'deleteRow':
      return e.row < 1 || e.row >= body ? m : { ...m, rows: m.rows.filter((_, i) => i !== e.row) };
    case 'moveRow':
      return e.row < 1 || e.to < 1 || e.to >= body ? m : { ...m, rows: move(m.rows, e.row, e.to) };
    case 'insertColumn':
      return {
        ...m,
        rows: m.rows.map((r) => [...r.slice(0, e.at), '', ...r.slice(e.at)]),
        aligns: [...m.aligns.slice(0, e.at), 'none', ...m.aligns.slice(e.at)],
        widths: [...m.widths.slice(0, e.at), 0, ...m.widths.slice(e.at)],
      };
    case 'deleteColumn':
      return cols < 2 || e.col >= cols ? m : { ...m, rows: m.rows.map((r) => r.filter((_, i) => i !== e.col)), aligns: m.aligns.filter((_, i) => i !== e.col), widths: m.widths.filter((_, i) => i !== e.col) };
    case 'moveColumn':
      return e.to < 0 || e.to >= cols ? m : { ...m, rows: m.rows.map((r) => move(r, e.col, e.to)), aligns: move(m.aligns, e.col, e.to), widths: move(m.widths, e.col, e.to) };
    case 'align':
      return { ...m, aligns: m.aligns.map((a, i) => (i === e.col ? e.align : a)) };
    case 'cell':
      return { ...m, rows: m.rows.map((r, i) => (i === e.row ? r.map((c, j) => (j === e.col ? escapeCell(e.text).trim() : c)) : r)) };
  }
}

/** Spaces around the words: `| a |` rather than `|a|`. */
const spacedLine = (l: RawLine) => l.segs.some((s) => /^\s/.test(s) && /\s$/.test(s));

function editLines(lines: RawLine[], e: TableEdit): RawLine[] {
  const head = lines[0]!;
  const cols = head.segs.length;
  const emptySeg = (l: RawLine, delim: boolean) => (delim ? (spacedLine(l) ? ' --- ' : '---') : spacedLine(l) ? '  ' : ' ');
  const bodyCount = lines.length - 1;
  const lineOf = tableRowLine;
  switch (e.op) {
    case 'insertRow': {
      const at = lineOf(Math.max(1, Math.min(e.at, bodyCount)));
      const row: RawLine = { indent: head.indent, lead: head.lead || cols < 2, segs: Array.from({ length: Math.max(1, cols) }, () => emptySeg(head, false)), trail: head.trail || cols < 2, tail: '' };
      return [...lines.slice(0, at), row, ...lines.slice(at)];
    }
    case 'deleteRow':
      return e.row < 1 || e.row >= bodyCount ? lines : lines.filter((_, i) => i !== lineOf(e.row));
    case 'moveRow':
      return e.row < 1 || e.to < 1 || e.row >= bodyCount || e.to >= bodyCount ? lines : [...lines.slice(0, 2), ...move(lines.slice(2), e.row - 1, e.to - 1)];
    case 'insertColumn':
      return lines.map((l, i) => {
        const segs = [...l.segs];
        while (segs.length < e.at) segs.push(emptySeg(l, i === 1));
        segs.splice(e.at, 0, emptySeg(l, i === 1));
        return { ...l, segs, trail: l.trail || (e.at >= l.segs.length && !l.trail) };
      });
    case 'deleteColumn':
      if (cols < 2) return lines;
      return lines.map((l) => {
        const segs = l.segs.filter((_, i) => i !== e.col);
        return segs.length === l.segs.length ? l : { ...l, segs, lead: l.lead || segs.length < 2, trail: l.trail || segs.length < 2 };
      });
    case 'moveColumn':
      if (e.to < 0 || e.to >= cols) return lines;
      return lines.map((l) => {
        const segs = [...l.segs];
        while (segs.length < cols) segs.push(emptySeg(l, false));
        return { ...l, segs: move(segs, e.col, e.to) };
      });
    case 'align':
      return lines.map((l, i) => {
        if (i !== 1 || e.col >= l.segs.length) return l;
        const seg = l.segs[e.col]!;
        const core = seg.trim();
        const count = Math.max(1, (core.match(/-/g) ?? []).length);
        const next = e.align === 'center' ? `:${'-'.repeat(count)}:` : e.align === 'left' ? `:${'-'.repeat(count)}` : e.align === 'right' ? `${'-'.repeat(count)}:` : '-'.repeat(count);
        const at = seg.indexOf(core);
        return { ...l, segs: l.segs.map((s, j) => (j === e.col ? seg.slice(0, at) + next + seg.slice(at + core.length) : s)) };
      });
    case 'cell': {
      const n = lineOf(e.row);
      const l = lines[n];
      if (!l || e.row < 0) return lines;
      const segs = [...l.segs];
      while (segs.length <= e.col) segs.push(emptySeg(l, false));
      const seg = segs[e.col]!;
      const words = escapeCell(e.text).trim();
      if (seg.trim()) {
        const lead = seg.length - seg.trimStart().length;
        segs[e.col] = seg.slice(0, lead) + words + seg.slice(seg.trimEnd().length);
      } else segs[e.col] = spacedLine(l) || seg.length > 1 ? ` ${words} ` : words || ' ';
      return lines.map((x, i) => (i === n ? { ...x, segs } : x));
    }
  }
}

/** The table after `edit`: realigned when its pipes lined up, else changed only where the edit reaches. */
export function editTable(text: string, edit: TableEdit): string {
  if (isAlignedTable(text)) {
    const m = modelOf(text);
    const next = editModel(m, edit);
    return next === m ? text : printModel(next);
  }
  const lines = text.split('\n').map(splitLine);
  const next = editLines(lines, edit);
  return next === lines ? text : next.map(joinLine).join('\n');
}

// --- As changes, for an editor ---

function lineChange(a: string, b: string, at: number): TextChange | undefined {
  if (a === b) return undefined;
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let s = 0;
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  return { from: at + p, to: at + a.length - s, insert: b.slice(p, b.length - s) };
}

/** From table `a` to table `b` as small changes (positions in `a`): whole lines added or removed, else each line's own. */
export function tableChanges(a: string, b: string): TextChange[] {
  const la = a.split('\n');
  const lb = b.split('\n');
  const starts: number[] = [];
  la.reduce((at, l) => (starts.push(at), at + l.length + 1), 0);
  let p = 0;
  while (p < la.length && p < lb.length && la[p] === lb[p]) p++;
  let s = 0;
  while (s < la.length - p && s < lb.length - p && la[la.length - 1 - s] === lb[lb.length - 1 - s]) s++;
  const oldMid = la.slice(p, la.length - s);
  const newMid = lb.slice(p, lb.length - s);
  if (oldMid.length === newMid.length) return oldMid.flatMap((l, i) => lineChange(l, newMid[i]!, starts[p + i]!) ?? []);
  if (p + oldMid.length < la.length) {
    // Lines before a line that stays: each with its own line break
    const at = starts[p]!;
    return [{ from: at, to: starts[p + oldMid.length]!, insert: newMid.map((l) => `${l}\n`).join('') }];
  }
  // At the end: the line break goes before
  const from = p > 0 ? starts[p - 1]! + la[p - 1]!.length : 0;
  return [{ from, to: a.length, insert: newMid.map((l, i) => (p > 0 || i > 0 ? `\n${l}` : l)).join('') }];
}

/**
 * An edit of `text` (a table) kept inside its cells: one within a cell passes, its line breaks and pipes made words;
 * one across cells clears the words it covers and leaves the pipes and the delimiter line.
 */
export function cellEdit(text: string, from: number, to: number, insert: string): TextChange[] {
  const cells = tableLines(text)
    .filter((l) => !l.delimiter)
    .flatMap((l) => l.cells);
  const inOne = cells.find((c) => c.from <= from && to <= c.to);
  if (inOne) return [{ from, to, insert: escapeCell(insert, text.slice(inOne.from, from)) }];
  const out: TextChange[] = [];
  let put = insert;
  for (const c of cells) {
    const a = Math.max(from, c.from);
    const b = Math.min(to, c.to);
    if (a > b || (a === b && !put)) continue;
    out.push({ from: a, to: b, insert: put ? escapeCell(put, text.slice(c.from, a)) : '' });
    put = '';
  }
  return out.filter((c) => c.from < c.to || c.insert);
}
