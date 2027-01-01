// The highlighter on words: `==words==` is yellow, `==pink:words==` any other colour, on one line, formatting inside or not.
// Also a line's inline structure, read as the renderer reads it, so writing shortcuts keep every other mark whole.

import { LIMITS } from '../base/limits.ts';
import { findInlineMath } from './evaluator.ts';
import { MARKER_COLOURS, type MarkerColour } from '../base/marker-colours.ts';

/** `colour` (none is yellow) and `words`. Not inside a word or a run of `=`; a space after the colon means those are its words. */
export const MARKED_WORDS = new RegExp(`(?<![\\w=])==(?:(?<colour>${MARKER_COLOURS.join('|')}):)?(?=[^\\s=])(?<words>.+?)(?<=[^\\s=])==(?![\\w=])`, 'g');

const COLOUR_FIRST = new RegExp(`^(?:${MARKER_COLOURS.join('|')}):[^\\s=]`);

/** Text with the highlighter's marks off. */
export const unmarked = (s: string) => s.replace(MARKED_WORDS, '$<words>');

/** What opens a highlight on these words: yellow goes unsaid, unless they'd read as a colour. */
export const markOpen = (colour: MarkerColour, words: string) => (colour === 'yellow' && !COLOUR_FIRST.test(words) ? '==' : `==${colour}:`);

// --- A line's structure ---

/** `a..d` is the whole thing, `b..c` what's inside. */
export interface InlinePair {
  kind: 'strong' | 'em' | 'strike' | 'link' | 'code' | 'atom' | 'url' | 'mark';
  a: number;
  b: number;
  c: number;
  d: number;
  colour?: MarkerColour;
}

/** What can't be split or hold other marks. */
export const isWhole = (p: InlinePair) => p.kind === 'code' || p.kind === 'atom' || p.kind === 'url';

const WS = /\s/;
const PUNCT = /[\p{P}\p{S}]/u;
const ATOM = [/!\[[^\]\n]*\](?:\([^)\n]*\)|\[[^\]\n]*\])/y, /\[\[[^[\]\n]+\]\]/y, /<(?:(?:https?|mailto):[^>\s]+|\/?[A-Za-z][^>\n]*|!--.*?--)>/y];
const LINK_TAIL = /\((?:[^()\s]|\([^)]*\))*(?:\s+"[^"]*")?\)|\[[^\]\n]*\]/y;
const BARE_URL = /https?:\/\/[^\s<]*[^\s<!"'*,.:;?_~)\]]/y;

const stuck = (re: RegExp, line: string, at: number) => {
  re.lastIndex = at;
  return re.exec(line)?.[0].length ?? 0;
};

interface Run {
  ch: string;
  at: number;
  left: number;
  used: number;
  size: number;
  opens: boolean;
  closes: boolean;
}

/** A delimiter run's powers, by CommonMark's flanking rules. */
function runAt(line: string, at: number, size: number): Run {
  const ch = line[at]!;
  const [before, after] = [line[at - 1] ?? ' ', line[at + size] ?? ' '];
  const leftFlank = !WS.test(after) && (!PUNCT.test(after) || WS.test(before) || PUNCT.test(before));
  const rightFlank = !WS.test(before) && (!PUNCT.test(before) || WS.test(after) || PUNCT.test(after));
  const under = ch === '_';
  return { ch, at, left: size, used: 0, size, opens: under ? leftFlank && (!rightFlank || PUNCT.test(before)) : leftFlank, closes: under ? rightFlank && (!leftFlank || PUNCT.test(after)) : rightFlank };
}

/** CommonMark's emphasis pairing, nearest opener first. */
function pairRuns(runs: Run[]): InlinePair[] {
  const out: InlinePair[] = [];
  for (let k = 0; k < runs.length; k++) {
    const close = runs[k]!;
    if (!close.closes) continue;
    for (let j = k - 1; j >= 0 && close.left > 0; j--) {
      const open = runs[j]!;
      if (!open.opens || !open.left || open.ch !== close.ch) continue;
      if (open.ch === '~' ? open.size !== close.size : (open.closes || close.opens) && (open.size + close.size) % 3 === 0 && (open.size % 3 !== 0 || close.size % 3 !== 0)) continue;
      for (let i = j + 1; i < k; i++) runs[i]!.left = 0;
      while (open.left > 0 && close.left > 0) {
        const use = close.ch === '~' ? close.size : open.left >= 2 && close.left >= 2 ? 2 : 1;
        const a = open.at + open.left - use;
        const c = close.at + close.used;
        out.push({ kind: close.ch === '~' ? 'strike' : use === 2 ? 'strong' : 'em', a, b: a + use, c, d: c + use });
        open.left -= use;
        close.left -= use;
        close.used += use;
      }
    }
  }
  return out;
}

const within = (p: InlinePair, q: InlinePair) => q.a <= p.a && p.d <= q.d && q !== p;

/** Highlights by the renderer's rule: in one parent, with what's inside its other children out of sight. */
function marksIn(line: string, pairs: InlinePair[], lo: number, hi: number, out: InlinePair[]) {
  const here = pairs.filter((p) => p.a >= lo && p.d <= hi);
  const kids = here.filter((p) => !here.some((q) => within(p, q)));
  let masked = '';
  let at = lo;
  for (const k of kids.toSorted((x, y) => x.a - y.a)) {
    masked += line.slice(at, k.a) + '￼'.repeat(k.d - k.a);
    at = k.d;
  }
  masked += line.slice(at, hi);
  if (masked.includes('==')) {
    for (const m of masked.matchAll(MARKED_WORDS)) {
      const a = lo + m.index;
      const d = a + m[0].length;
      const b = d - 2 - m.groups!.words!.length;
      out.push({ kind: 'mark', a, b, c: d - 2, d, colour: (m.groups!.colour as MarkerColour | undefined) ?? 'yellow' });
    }
  }
  for (const k of kids) if (!isWhole(k)) marksIn(line, pairs, k.b, k.c, out);
}

/** The formatting on one line: bold, italic, strikethrough, links, code, highlights, and what can't be split. */
export function inlinePairs(line: string): InlinePair[] {
  // Match quote extraction: keep oversized single lines intact as plain text.
  if (line.length > LIMITS.text) return [];
  const pairs: InlinePair[] = [];
  const runs: Run[] = [];
  const brackets: number[] = [];
  const maths = findInlineMath(line);
  for (let i = 0; i < line.length; ) {
    const ch = line[i]!;
    if (ch === '\\') {
      i += 2;
      continue;
    }
    const math = maths.find((m) => m.location === i);
    if (math) {
      pairs.push({ kind: 'atom', a: i, b: i, c: i + math.length, d: i + math.length });
      i += math.length;
      continue;
    }
    if (ch === '`') {
      let n = 1;
      while (line[i + n] === '`') n++;
      let close = line.indexOf('`'.repeat(n), i + n);
      while (close >= 0 && (line[close + n] === '`' || line[close - 1] === '`')) close = line.indexOf('`'.repeat(n), close + 1);
      if (close >= 0) pairs.push({ kind: 'code', a: i, b: i + n, c: close, d: close + n });
      i = close >= 0 ? close + n : i + n;
      continue;
    }
    const atom = ch === '!' || ch === '[' || ch === '<' ? Math.max(...ATOM.map((re) => stuck(re, line, i))) : 0;
    if (atom) {
      pairs.push({ kind: 'atom', a: i, b: i, c: i + atom, d: i + atom });
      i += atom;
      continue;
    }
    const url = ch === 'h' && !/[A-Za-z]/.test(line[i - 1] ?? '') ? stuck(BARE_URL, line, i) : 0;
    if (url) {
      pairs.push({ kind: 'url', a: i, b: i, c: i + url, d: i + url });
      i += url;
      continue;
    }
    if (ch === '[') brackets.push(i);
    if (ch === ']') {
      const open = brackets.pop();
      const tail = stuck(LINK_TAIL, line, i + 1);
      if (open !== undefined && tail) {
        pairs.push({ kind: 'link', a: open, b: open + 1, c: i, d: i + 1 + tail });
        i += 1 + tail;
        continue;
      }
    }
    if (ch === '*' || ch === '_' || ch === '~') {
      let n = 1;
      while (line[i + n] === ch) n++;
      if (ch !== '~' || n <= 2) runs.push(runAt(line, i, n));
      i += n;
      continue;
    }
    i++;
  }
  const links = pairs.filter((p) => p.kind === 'link');
  const paired = pairRuns(runs).filter((p) => !links.some((l) => (p.a < l.a && l.a < p.d && p.d < l.d) || (l.a < p.a && p.a < l.c && l.c < p.d)));
  const all = [...pairs, ...paired];
  const marks: InlinePair[] = [];
  marksIn(line, all, 0, line.length, marks);
  return [...all, ...marks];
}

/** The highlights on one line, not counting anything in code. */
export const marksOfLine = (line: string) => inlinePairs(line).filter((p) => p.kind === 'mark');

const FENCE = /^\s*(?:>\s?)*(`{3,}|~{3,})\s*(\S*)/;

/** The colours highlighted on a page's words, outside code. */
export function markedColours(markdown: string): MarkerColour[] {
  if (!markdown.includes('==')) return [];
  const found = new Set<MarkerColour>();
  let fence: string | undefined;
  for (const line of markdown.split(/\r\n?|\n/)) {
    const open = FENCE.exec(line);
    if (fence) {
      if (open && open[1]![0] === fence[0] && open[1]!.length >= fence.length && !open[2]) fence = undefined;
      continue;
    }
    if (open) {
      fence = open[1];
      continue;
    }
    if (line.includes('==')) for (const m of marksOfLine(line)) found.add(m.colour!);
  }
  return MARKER_COLOURS.filter((c) => found.has(c));
}

/** How many of each kind of formatting a page has, highlights and what can't hold marks aside. */
export function formatCounts(markdown: string): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const line of markdown.split(/\r\n?|\n/)) for (const p of inlinePairs(line)) if (p.kind !== 'mark') counts[p.kind] = (counts[p.kind] ?? 0) + 1;
  return counts;
}

// --- A stretch with no mark half in it ---

const growOver = (p: InlinePair, s: number, e: number): [number, number] | undefined => {
  if (e <= p.a || s >= p.d || (s <= p.a && e >= p.d)) return undefined;
  if (isWhole(p) || p.kind === 'link') {
    if (!isWhole(p) && s >= p.b && e <= p.c) return undefined;
    return [Math.min(s, p.a), Math.max(e, p.d)];
  }
  if (e <= p.b) return [Math.min(s, p.a), p.a];
  if (s >= p.c) return [p.d, Math.max(e, p.d)];
  if (s >= p.b && e <= p.c) return undefined;
  // From its first word or to its last: its marks come along
  const from = s <= p.b ? Math.min(s, p.a) : s;
  const to = e >= p.c ? Math.max(e, p.d) : e;
  return from === s && to === e ? undefined : [from, to];
};

/**
 * The words from start to end on one line, widened over code and links and over any mark they reach an end of. Bold or
 * italic the stretch only half covers is closed and opened again at its edge, so a mark around it nests properly.
 */
export function balanceWords(md: string, start: number, end: number): { md: string; start: number; end: number } {
  const from = md.lastIndexOf('\n', start - 1) + 1;
  const eol = md.indexOf('\n', start);
  const to = eol < 0 ? md.length : eol;
  if (end > to) return { md, start, end };
  const line = md.slice(from, to);
  const pairs = inlinePairs(line);
  let [s, e] = [start - from, end - from];
  for (let moved = true, turns = 0; moved && turns < 32; turns++) {
    moved = false;
    for (const p of pairs) {
      const grown = growOver(p, s, e);
      if (grown) {
        [s, e] = grown;
        moved = true;
      }
    }
  }
  const byPlace = pairs.toSorted((x, y) => x.a - y.a || y.d - x.d);
  const left = byPlace.filter((p) => p.b < s && s < p.c && e >= p.d);
  const right = byPlace.filter((p) => s <= p.a && p.b < e && e < p.c);
  const opener = (p: InlinePair) => line.slice(p.a, p.b);
  const closer = (p: InlinePair) => line.slice(p.c, p.d);
  // Marks hug words: the spaces at the cut stay between the two parts
  let before = s;
  while (before > 0 && WS.test(line[before - 1]!)) before--;
  let after = e;
  while (after < line.length && WS.test(line[after]!)) after++;
  const head = left.length ? `${line.slice(0, before)}${left.toReversed().map(closer).join('')}${line.slice(before, s)}` : line.slice(0, s);
  const body = `${left.map(opener).join('')}${line.slice(s, e)}${right.toReversed().map(closer).join('')}`;
  const tail = right.length ? `${line.slice(e, after)}${right.map(opener).join('')}${line.slice(after)}` : line.slice(e);
  const out = `${head}${body}${tail}`;
  return { md: `${md.slice(0, from)}${out}${md.slice(to)}`, start: from + head.length, end: from + head.length + body.length };
}
