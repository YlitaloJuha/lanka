// Writing shortcuts on a stretch of a page's Markdown: the right-click menu's bold, italic and the rest, and Turn into;
// the editor's keys for them, and its lists (tasks ticked, items nested and numbered).

import { mapPos, textChanges } from '../base/diff.ts';
import { LIMITS } from '../base/limits.ts';
import type { MarkerColour } from '../base/marker-colours.ts';
import { balanceWords, inlinePairs, isWhole, markOpen, marksOfLine, type InlinePair } from './marked-words.ts';

export const WORD_STYLES = { bold: '**', italic: '*', strike: '~~', code: '`' } as const;
export type WordStyle = keyof typeof WORD_STYLES;

export const LINE_KINDS = ['text', 'h1', 'h2', 'h3', 'bullet', 'number', 'task', 'quote'] as const;
export type LineKind = (typeof LINE_KINDS)[number];

const LINE_PREFIX = /^(?:#{1,6}[ \t]+|[-*+][ \t]+|\d+[.)][ \t]+|>[ \t]?)/;

/** The stretch without the spaces at its ends: marks have to hug the words. */
function hug(md: string, start: number, end: number): [number, number] {
  let [s, e] = [start, end];
  while (s < e && /\s/.test(md[s]!)) s++;
  while (e > s && /\s/.test(md[e - 1]!)) e--;
  return [s, e];
}

const splice = (md: string, start: number, end: number, text: string) => `${md.slice(0, start)}${text}${md.slice(end)}`;

const LETTER = /[\p{L}\p{N}]/u;
const DELIMITER = /[*_~`]/;

const STYLE_KIND = { bold: 'strong', italic: 'em', strike: 'strike', code: 'code' } as const;

/** The line a position is on, and its Markdown. */
function lineAt(md: string, at: number) {
  const from = md.lastIndexOf('\n', at - 1) + 1;
  const eol = md.indexOf('\n', at);
  const to = eol < 0 ? md.length : eol;
  return { from, to, text: md.slice(from, to) };
}

// Apply a selection atomically, only when every touched line can still be parsed after the edit.
function inlineEdit(md: string, start: number, end: number, edit: () => string): string {
  const { from, to } = touchedLines(md, start, end);
  const fits = (value: string) => value.slice(from, to + value.length - md.length).split('\n').every((line) => line.length <= LIMITS.text);
  if (!fits(md)) return md;
  const next = edit();
  return fits(next) ? next : md;
}

/** The stretch's text without the marks of pairs wholly inside it, those `which` picks. */
function withoutMarks(md: string, start: number, end: number, which: (p: InlinePair) => boolean): string {
  const line = lineAt(md, start);
  const cuts = inlinePairs(line.text)
    .filter((p) => start - line.from <= p.a && p.d <= end - line.from && which(p))
    .flatMap((p) => [[p.a, p.b], [p.c, p.d]] as const)
    .toSorted((x, y) => y[0] - x[0]);
  let out = md.slice(start, end);
  for (const [a, b] of cuts) out = `${out.slice(0, a + line.from - start)}${out.slice(b + line.from - start)}`;
  return out;
}

const removing = (md: string, line: { from: number }, p: InlinePair) => `${md.slice(0, line.from + p.a)}${md.slice(line.from + p.b, line.from + p.c)}${md.slice(line.from + p.d)}`;

/** `style` on the words from start to end, or off them when they have it. Across lines, each line's words get it, past any list or heading mark. */
export function styleWords(md: string, start: number, end: number, style: WordStyle): string {
  return inlineEdit(md, start, end, () => styleSelection(md, start, end, style));
}

function styleSelection(md: string, start: number, end: number, style: WordStyle): string {
  const mark = WORD_STYLES[style];
  const [s, e] = hug(md, start, end);
  if (s === e) return md;
  const words = md.slice(s, e);
  if (words.includes('\n')) {
    const lines = words.split('\n').map((line) => {
      const prefix = LINE_PREFIX.exec(line)?.[0] ?? '';
      const rest = line.slice(prefix.length).trim();
      return rest ? `${prefix}${mark}${rest}${mark}` : line;
    });
    return splice(md, s, e, lines.join('\n'));
  }
  const kind = STYLE_KIND[style];
  const b = balanceWords(md, s, e);
  const line = lineAt(b.md, b.start);
  const on = inlinePairs(line.text)
    .filter((p) => p.kind === kind && p.a <= b.start - line.from && b.end - line.from <= p.d)
    .toSorted((x, y) => x.d - x.a - (y.d - y.a))[0];
  if (on) return removing(b.md, line, on);
  // Inside code, nothing else shows as formatting; inside the same style, it would close too soon
  const inner = withoutMarks(b.md, b.start, b.end, (p) => (style === 'code' ? p.kind !== 'atom' : p.kind === kind));
  return splice(b.md, b.start, b.end, `${mark}${inner}${mark}`);
}

/** The highlight's colour when the stretch is in one. */
export function markColourAt(md: string, start: number, end: number): MarkerColour | undefined {
  const [s, e] = hug(md, start, end);
  const line = lineAt(md, s);
  if (s === e || e > line.to) return undefined;
  return marksOfLine(line.text).find((m) => m.a <= s - line.from && e - line.from <= m.d)?.colour;
}

/**
 * The words from start to end highlighted in `colour`, or not at all (null). A stretch inside a highlight changes all of
 * it. One half in another is cut there, unless it's the same colour, which joins. Whole words only where the words run on,
 * since marks must stand clear of them. Nothing but the highlighter's own marks changes, except bold or italic cut in two.
 */
export function markWords(md: string, start: number, end: number, colour: MarkerColour | null): string {
  return inlineEdit(md, start, end, () => markSelection(md, start, end, colour));
}

function markSelection(md: string, start: number, end: number, colour: MarkerColour | null): string {
  let [s, e] = hug(md, start, end);
  if (s === e) return md;
  if (md.slice(s, e).includes('\n')) {
    let out = md;
    const lines = md.slice(s, e).split('\n');
    let at = e;
    for (const text of lines.toReversed()) {
      const prefix = LINE_PREFIX.exec(text)?.[0].length ?? 0;
      out = markSelection(out, at - text.length + prefix, at, colour);
      at -= text.length + 1;
    }
    return out;
  }
  const line = lineAt(md, s);
  const marks = marksOfLine(line.text);
  const around = marks.find((m) => m.a <= s - line.from && e - line.from <= m.d);
  if (around) {
    if (!colour) return removing(md, line, around);
    if (colour === around.colour) return md;
    const words = line.text.slice(around.b, around.c);
    return splice(md, line.from + around.a, line.from + around.b, markOpen(colour, words));
  }
  if (colour) {
    const formats = inlinePairs(line.text).filter((p) => p.kind === 'strong' || p.kind === 'em' || p.kind === 'strike');
    for (let moved = true; moved; ) {
      const [s0, e0] = [s, e];
      // Marks stand clear of words, and don't cut a run of marks
      while (s > line.from && (/[\w=]/.test(md[s - 1]!) || (DELIMITER.test(md[s]!) && md[s - 1] === md[s]))) s--;
      while (e < line.to && (/[\w=]/.test(md[e]!) || (DELIMITER.test(md[e - 1]!) && md[e] === md[e - 1]))) e++;
      // Bold right against a word stops being bold with a mark just inside it: the mark goes around both
      for (const p of formats) {
        if (s === line.from + p.b && LETTER.test(line.text[p.a - 1] ?? '')) s = line.from + p.a;
        if (e === line.from + p.c && LETTER.test(line.text[p.d] ?? '')) e = line.from + p.d;
      }
      moved = s !== s0 || e !== e0;
    }
    for (const m of marks) {
      if (m.colour === colour && e > line.from + m.a && s < line.from + m.d) {
        s = Math.min(s, line.from + m.a);
        e = Math.max(e, line.from + m.d);
      }
    }
  }
  const b = balanceWords(md, s, e);
  const words = withoutMarks(b.md, b.start, b.end, (p) => p.kind === 'mark');
  if (!colour) return splice(b.md, b.start, b.end, words);
  // A bare link would take the closing marks for its own
  const url = inlinePairs(words).find((p) => p.kind === 'url' && !/\s/.test(words.slice(p.d)));
  const shown = url ? `${words.slice(0, url.a)}<${words.slice(url.a, url.d)}>${words.slice(url.d)}` : words;
  return splice(b.md, b.start, b.end, `${markOpen(colour, shown)}${shown}==`);
}

/** The words from start to end as plain text: no styles around or inside them, and links down to their words. */
export function clearWords(md: string, start: number, end: number): string {
  const [hs, he] = hug(md, start, end);
  if (hs === he) return md;
  if (md.slice(hs, he).includes('\n')) {
    let out = md;
    let at = he;
    for (const text of md.slice(hs, he).split('\n').toReversed()) {
      out = clearWords(out, at - text.length + (LINE_PREFIX.exec(text)?.[0].length ?? 0), at);
      at -= text.length + 1;
    }
    return out;
  }
  let { md: out, start: s, end: e } = balanceWords(md, hs, he);
  for (;;) {
    const line = lineAt(out, s);
    const [ls, le] = [s - line.from, e - line.from];
    const on = inlinePairs(line.text).find((p) => (p.kind === 'mark' ? p.a < ls && le <= p.d : p.b === ls && p.c === le && !isWhole(p)));
    if (!on) return splice(out, s, e, withoutMarks(out, s, e, (p) => p.kind !== 'atom'));
    out = removing(out, line, on);
    s -= on.b - on.a;
    e -= on.b - on.a;
  }
}

/** The words as a link to `url`. */
export function linkWords(md: string, start: number, end: number, url: string): string {
  return inlineEdit(md, start, end, () => linkSelection(md, start, end, url));
}

function linkSelection(md: string, start: number, end: number, url: string): string {
  const [s, e] = hug(md, start, end);
  if (s === e) return md;
  const b = balanceWords(md, s, e);
  return splice(b.md, b.start, b.end, `[${withoutMarks(b.md, b.start, b.end, (p) => p.kind === 'link')}](${url})`);
}

/** The lines a stretch touches: from the start of its first to the end of its last (a selection ending at a line's start stops before it). */
function touchedLines(md: string, start: number, end: number) {
  const from = md.lastIndexOf('\n', start - 1) + 1;
  const next = md.indexOf('\n', Math.max(start, end - 1));
  return { from, to: next < 0 ? md.length : next };
}

/** A line's indent, the mark that makes it a heading, list item or quote, and its words. */
const LINE_PARTS = /^([ \t]*)(#{1,6}[ \t]+|[-*+][ \t]+\[[ xX]\](?:[ \t]+|$)|[-*+][ \t]+|\d{1,9}[.)][ \t]+|>[ \t]?)?(.*)$/;

function lineParts(line: string): { indent: string; mark: string; rest: string; kind: LineKind } {
  const [, indent = '', mark = '', rest = ''] = LINE_PARTS.exec(line)!;
  const hashes = /^#+/.exec(mark)?.[0].length ?? 0;
  const kind: LineKind =
    hashes > 0 ? (hashes <= 3 ? (`h${hashes}` as LineKind) : 'text') : /^[-*+]/.test(mark) ? (mark.includes('[') ? 'task' : 'bullet') : /^\d/.test(mark) ? 'number' : mark ? 'quote' : 'text';
  return { indent, mark, rest, kind };
}

/** The kind every line the stretch touches has (blank lines aside), or undefined when they differ. */
export function linesKind(md: string, start: number, end: number): LineKind | undefined {
  const { from, to } = touchedLines(md, start, end);
  const kinds = new Set(
    md
      .slice(from, to)
      .split('\n')
      .filter((l) => l.trim())
      .map((l) => lineParts(l).kind),
  );
  return kinds.size === 0 ? 'text' : kinds.size === 1 ? [...kinds][0] : undefined;
}

/** Every line the stretch touches as `kind`: a heading, a list, a task, a quote or plain text. Blank lines and indents stay; a numbered list counts from 1 on each level. */
export function turnLines(md: string, start: number, end: number, kind: LineKind): string {
  const { from, to } = touchedLines(md, start, end);
  const counts = new Map<number, number>();
  const lines = md
    .slice(from, to)
    .split('\n')
    .map((line) => {
      const parts = lineParts(line);
      if (!parts.rest.trim()) return line;
      const depth = parts.indent.length;
      for (const d of counts.keys()) if (d > depth) counts.delete(d);
      const n = (counts.get(depth) ?? 0) + 1;
      counts.set(depth, n);
      const prefix = { text: '', h1: '# ', h2: '## ', h3: '### ', bullet: '- ', number: `${n}. `, task: parts.kind === 'task' ? parts.mark : '- [ ] ', quote: '> ' }[kind];
      return `${parts.indent}${prefix}${parts.rest}`;
    });
  return splice(md, from, to, lines.join('\n'));
}

/** `kind` on the lines, or plain text again when they all are that already. A numbered line joins the numbers of the list it's in. */
export function toggleLines(md: string, start: number, end: number, kind: LineKind): string {
  const target = linesKind(md, start, end) === kind ? 'text' : kind;
  const out = turnLines(md, start, end, target);
  return target === 'number' ? renumberList(out, touchedLines(md, start, end).from) : out;
}

const PAIR_STYLE: Partial<Record<InlinePair['kind'], WordStyle | 'link'>> = { strong: 'bold', em: 'italic', strike: 'strike', code: 'code', link: 'link' };

/** The styles the stretch (or the cursor) is in: bold, italic, strikethrough, code or a link. */
export function wordStylesAt(md: string, start: number, end: number): (WordStyle | 'link')[] {
  const [s, e] = start === end ? [start, end] : hug(md, start, end);
  const line = lineAt(md, s);
  if (e > line.to) return [];
  const [ls, le] = [s - line.from, e - line.from];
  const found = inlinePairs(line.text)
    .filter((p) => (s === e ? p.b <= ls && ls <= p.c : p.a <= ls && le <= p.d))
    .map((p) => PAIR_STYLE[p.kind])
    .filter((x) => x !== undefined);
  return [...new Set(found)];
}

const WORD_CHAR = /[\p{L}\p{N}_]/u;

/**
 * `style` at a bare cursor: a word it's in gets it; at the end of the style the cursor steps out of it, and further in it
 * comes off; elsewhere an empty pair opens around the cursor, and an empty pair closes again.
 */
export function styleCaret(md: string, at: number, style: WordStyle): { md: string; at: number } {
  const mark = WORD_STYLES[style];
  const line = lineAt(md, at);
  const t = line.text;
  if (t.length > LIMITS.text) return { md, at };
  const pos = at - line.from;
  let left = pos;
  while (left > 0 && t[left - 1] === mark[0]) left--;
  let right = pos;
  while (right < t.length && t[right] === mark[0]) right++;
  if (pos - left === mark.length && right - pos === mark.length) return { md: splice(md, at - mark.length, at + mark.length, ''), at: at - mark.length };
  const around = inlinePairs(t)
    .filter((p) => p.kind === STYLE_KIND[style] && p.b <= pos && pos <= p.c)
    .toSorted((x, y) => x.d - x.a - (y.d - y.a))[0];
  if (around) return pos === around.c ? { md, at: line.from + around.d } : { md: removing(md, line, around), at: at - (around.b - around.a) };
  if (LETTER.test(t[pos - 1] ?? '') && LETTER.test(t[pos] ?? '')) {
    let a = pos;
    while (a > 0 && WORD_CHAR.test(t[a - 1]!)) a--;
    let b = pos;
    while (b < t.length && WORD_CHAR.test(t[b]!)) b++;
    const next = styleWords(md, line.from + a, line.from + b, style);
    return { md: next, at: mapPos(textChanges(md, next), at, 1) };
  }
  if (t.length + 2 * mark.length > LIMITS.text) return { md, at };
  return { md: splice(md, at, at, mark + mark), at: at + mark.length };
}

const TASK_BOX = /^([ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+\[)([ xX])(?=\](?:[ \t]|$))/;

/** The tasks on the touched lines ticked, or all unticked when every one is done; undefined when there's no task there. */
export function tickTasks(md: string, start: number, end: number): string | undefined {
  const { from, to } = touchedLines(md, start, end);
  const lines = md.slice(from, to).split('\n');
  const boxes = lines.map((l) => TASK_BOX.exec(l));
  if (!boxes.some(Boolean)) return undefined;
  const mark = boxes.every((b) => !b || b[2] !== ' ') ? ' ' : 'x';
  return splice(md, from, to, lines.map((l, i) => (boxes[i] ? l.replace(TASK_BOX, `$1${mark}`) : l)).join('\n'));
}

// --- Nesting and numbering list items ---

const ITEM = /^([ \t]*)([-*+]|(\d{1,9})[.)])([ \t]+)/;

function itemOf(line: string) {
  const m = ITEM.exec(line);
  return m ? { indent: m[1]!.length, width: m[2]!.length + m[4]!.length, ordered: m[3] !== undefined } : undefined;
}
const indentOf = (line: string) => /^[ \t]*/.exec(line)![0].length;

/** The ordered items on line i's level of its list: line numbers, first to last (deeper lines and blank ones between). */
function runOf(lines: string[], i: number): number[] {
  const it = itemOf(lines[i]!);
  if (!it?.ordered) return [];
  const sibling = (k: number): boolean | undefined => {
    const line = lines[k]!;
    if (!line.trim() || indentOf(line) > it.indent) return undefined;
    const x = itemOf(line);
    return !!x && x.indent === it.indent && x.ordered;
  };
  const run = [i];
  for (let k = i - 1; k >= 0; k--) {
    const s = sibling(k);
    if (s === false) break;
    if (s) run.unshift(k);
  }
  for (let k = i + 1; k < lines.length; k++) {
    const s = sibling(k);
    if (s === false) break;
    if (s) run.push(k);
  }
  return run;
}

/** Numbers line i's list level in order, from its first item's number (or from `first`). */
function renumberRun(lines: string[], i: number, first?: number) {
  const run = runOf(lines, i);
  if (!run.length) return;
  const start = first ?? Number(ITEM.exec(lines[run[0]!]!)![3]);
  run.forEach((k, n) => (lines[k] = lines[k]!.replace(/^([ \t]*)\d+/, `$1${start + n}`)));
}

/** The numbered list the position is in, counted on from its first item on that level. */
export function renumberList(md: string, at: number): string {
  const lines = md.split('\n');
  renumberRun(lines, md.slice(0, at).split('\n').length - 1);
  return lines.join('\n');
}

/**
 * The list items the stretch touches (with the lines under them) one level in, under the item above, or out to the level
 * of the one they're in; numbered levels count again. Undefined when no list item is touched; unchanged when the items
 * can go no further.
 */
export function indentItems(md: string, start: number, end: number, out: boolean): string | undefined {
  const lines = md.split('\n');
  const { from, to } = touchedLines(md, start, end);
  const first = md.slice(0, from).split('\n').length - 1;
  let last = first + md.slice(from, to).split('\n').length - 1;
  const items = lines.slice(first, last + 1).flatMap((l, i) => (itemOf(l) ? [first + i] : []));
  if (!items.length) return undefined;
  const head = itemOf(lines[items[0]!]!)!;
  // The lines under the last item go with it
  const lastIndent = indentOf(lines[items.at(-1)!]!);
  while (last + 1 < lines.length && (!lines[last + 1]!.trim() ? last + 2 < lines.length && indentOf(lines[last + 2]!) > lastIndent : indentOf(lines[last + 1]!) > lastIndent)) last++;
  let shift = 0;
  for (let k = items[0]! - 1; k >= 0; k--) {
    const line = lines[k]!;
    if (!line.trim()) continue;
    const x = itemOf(line);
    if (x && (out ? x.indent < head.indent : x.indent === head.indent)) {
      shift = out ? x.indent - head.indent : x.width;
      break;
    }
    if (!out && indentOf(line) <= head.indent && !x) break;
    if (!out && indentOf(line) < head.indent) break;
  }
  if (out && !shift) shift = -head.indent;
  if (!shift) return md;
  for (let k = first; k <= last; k++) {
    const line = lines[k]!;
    if (!line.trim()) continue;
    lines[k] = shift > 0 ? `${' '.repeat(shift)}${line}` : line.slice(Math.min(-shift, indentOf(line)));
  }
  const moved = new Set(items);
  const spots = [...items];
  // The level they left: its items around them count again too
  for (const dir of [-1, 1]) {
    for (let k = dir < 0 ? first - 1 : last + 1; k >= 0 && k < lines.length; k += dir) {
      const line = lines[k]!;
      if (!line.trim()) continue;
      const x = itemOf(line);
      if (x && x.indent === head.indent) {
        spots.push(k);
        break;
      }
      if (indentOf(line) < head.indent || (!x && indentOf(line) <= head.indent)) break;
    }
  }
  for (const k of spots) {
    const top = runOf(lines, k)[0];
    if (top !== undefined) renumberRun(lines, k, moved.has(top) && !out ? 1 : undefined);
  }
  return lines.join('\n');
}
