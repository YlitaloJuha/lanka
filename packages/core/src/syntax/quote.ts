// Quotes in note comments: the words a thread is about, found again after edits (like the W3C TextQuote selector:
// the words, the words around them and where they were). Everything works on a page's plain text (`quotableText`).

import { findInlineMath } from './evaluator.ts';
import type { MarkerColour } from '../base/marker-colours.ts';
import { LIMITS } from '../base/limits.ts';
import { MARKED_WORDS, formatCounts } from './marked-words.ts';
import { findShorthandBlocks } from './shorthand.ts';
import { markWords } from './word-format.ts';

export const QUOTE = {
  /** Characters kept on each side of a quote, to find it again. */
  context: 32,
  /** What a comment shows of a long quote before Show all. */
  shown: 160,
} as const;

/** The words a comment thread is about, as they were quoted (plain text, whitespace squashed). */
export interface NoteQuote {
  text: string;
  /** The words just before and after it then. */
  prefix: string;
  suffix: string;
  /** The note's page (0-based). */
  page: number;
  /** Where it began in that page's plain text: breaks ties between repeats. */
  at: number;
}

/** same: the words are there as quoted; changed: someone edited them; removed: they are gone from the note. */
export type QuoteState = 'same' | 'changed' | 'removed';

/** Where a quote is now, and its words there. */
export interface QuoteSpot {
  state: 'same' | 'changed';
  page: number;
  start: number;
  end: number;
  text: string;
  prefix: string;
  suffix: string;
}

// --- The words a reader sees ---

/** Fences drawn as pictures or cards: nothing in them is quotable. */
const PICTURE_FENCES = new Set(['mermaid']);
const FENCE_OPEN = /^\s*(?:>\s?)*(`{3,}|~{3,})\s*([^\s`]*)/;
const QUOTE_MARKS = /^\s*(?:>\s?)*/;
const QUOTE_MARKS_AT = /^\s*(?:>\s?)*/dg;
const MARKS_AT = new RegExp(MARKED_WORDS.source, 'dg');
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

// Text that remembers, per character, the stretch of the page's Markdown it came from; `UNTRACED` when only the words are wanted
interface Traced {
  s: string;
  from: number[];
  to: number[];
}

const UNTRACED: number[] = [];
const NOTHING: Traced = { s: '', from: [], to: [] };

const traced = (s: string, base: number | undefined): Traced =>
  base === undefined ? { s, from: UNTRACED, to: UNTRACED } : { s, from: Array.from({ length: s.length }, (_, i) => base + i), to: Array.from({ length: s.length }, (_, i) => base + i + 1) };

const part = (t: Traced, i: number, j: number): Traced => (t.from === UNTRACED ? { s: t.s.slice(i, j), from: UNTRACED, to: UNTRACED } : { s: t.s.slice(i, j), from: t.from.slice(i, j), to: t.to.slice(i, j) });

function joined(parts: Traced[]): Traced {
  const s = parts.map((p) => p.s).join('');
  if (parts.some((p) => p.from === UNTRACED)) return { s, from: UNTRACED, to: UNTRACED };
  const out: Traced = { s, from: [], to: [] };
  for (const p of parts) {
    for (let i = 0; i < p.s.length; i++) {
      out.from.push(p.from[i]!);
      out.to.push(p.to[i]!);
    }
  }
  return out;
}

function replacement(t: Traced, start: number, end: number, s: string): Traced {
  if (t.from === UNTRACED) return { s, from: UNTRACED, to: UNTRACED };
  return { s, from: Array.from({ length: s.length }, () => t.from[start]!), to: Array.from({ length: s.length }, () => t.to[end - 1]!) };
}

/** Every match of `re` (flags `dg`) replaced by what `make` gives: new text stands for the whole match, `group(n)` keeps a group as it is. */
function sub(t: Traced, re: RegExp, make: (m: RegExpExecArray, group: (n: number) => Traced) => Traced | string): Traced {
  const parts: Traced[] = [];
  let last = 0;
  re.lastIndex = 0;
  for (let m = re.exec(t.s); m; m = re.exec(t.s)) {
    if (!m[0]) re.lastIndex++;
    parts.push(part(t, last, m.index));
    const group = (n: number) => (m.indices![n] ? part(t, m.indices![n]![0], m.indices![n]![1]) : NOTHING);
    const end = m.index + m[0].length;
    const got = make(m, group);
    parts.push(typeof got === 'string' ? replacement(t, m.index, end, got) : got);
    last = end;
  }
  if (!parts.length) return t;
  parts.push(part(t, last, t.s.length));
  return joined(parts);
}

const dropped = () => '';
const keep =
  (...groups: number[]) =>
  (_: RegExpExecArray, group: (n: number) => Traced) =>
    joined(groups.map(group));

function trimmed(t: Traced): Traced {
  const body = t.s.trim();
  const at = body ? t.s.indexOf(body) : 0;
  return part(t, at, at + body.length);
}

/** A page's Markdown as the words a reader sees: no marks, no diagrams, no computed values. */
export const quotableText = (markdown: string): string => wordsOfPage(markdown, false).s;

/** A quote of the words a reader sees between `start` and `end` in the page's Markdown (a selection in its editor). */
export function quoteOfSource(markdown: string, start: number, end: number, page: number): NoteQuote | undefined {
  const t = wordsOfPage(markdown, true);
  let s = 0;
  while (s < t.s.length && t.to[s]! <= start) s++;
  let e = t.s.length;
  while (e > s && t.from[e - 1]! >= end) e--;
  return quoteAt(t.s, s, e, page);
}

function wordsOfPage(markdown: string, trace: boolean): Traced {
  const lines: string[] = [];
  const starts: number[] = [];
  let pos = 0;
  for (const m of markdown.matchAll(/\r\n?|\n/g)) {
    lines.push(markdown.slice(pos, m.index));
    starts.push(pos);
    pos = m.index + m[0].length;
  }
  lines.push(markdown.slice(pos));
  starts.push(pos);
  const shorthand = new Set(findShorthandBlocks(lines).flatMap((b) => Array.from({ length: b.end - b.start + 1 }, (_, i) => b.start + i)));
  const out: Traced[] = [];
  let fence: { mark: string; picture: boolean } | undefined;
  let table = false;
  const place = (i: number) => (trace ? starts[i]! : undefined);
  const add = (t: Traced, i: number) => {
    out.push(t, { s: '\n', from: [starts[i]! + lines[i]!.length], to: [starts[i]! + lines[i]!.length + 1] });
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (fence) {
      const close = /^(`{3,}|~{3,})\s*$/.exec(line.replace(QUOTE_MARKS, ''));
      if (close && close[1]![0] === fence.mark[0] && close[1]!.length >= fence.mark.length) fence = undefined;
      else if (!fence.picture) add(sub(traced(line, place(i)), QUOTE_MARKS_AT, dropped), i);
      continue;
    }
    const open = FENCE_OPEN.exec(line);
    if (open) {
      fence = { mark: open[1]!, picture: PICTURE_FENCES.has(open[2]!.toLowerCase()) };
      continue;
    }
    if (shorthand.has(i)) continue;
    if (isTableRule(line)) {
      table = true;
      continue;
    }
    if (!line.trim()) table = false;
    const opensTable = !table && line.includes('|') && isTableRule(lines[i + 1] ?? '');
    add(wordsOfLine(line, place(i), table || opensTable), i);
  }
  const page = sub(joined(out), /\s+/dg, () => ' ');
  return trimmed(page);
}

const isTableRule = (line: string) => {
  const s = line.replace(QUOTE_MARKS, '').trim();
  if (!s.includes('|')) return false;
  const cells = s.replace(/^\|/, '').replace(/\|$/, '').split('|');
  return cells.every((c) => /^\s*:?-+:?\s*$/.test(c));
};

// Remove complete inline comments while preserving the original offsets of adjacent text.
function withoutComments(t: Traced): Traced {
  let at = 0;
  const parts: Traced[] = [];
  while (at < t.s.length) {
    const start = t.s.indexOf('<!--', at);
    if (start < 0) break;
    const end = t.s.indexOf('-->', start + 4);
    if (end < 0) break;
    parts.push(part(t, at, start));
    at = end + 3;
  }
  return at ? joined([...parts, part(t, at, t.s.length)]) : t;
}

function withoutClosingHashes(t: Traced): Traced {
  const end = t.s.trimEnd().length;
  let i = end;
  while (t.s[i - 1] === '#') i--;
  if (i === end) return t;
  const start = t.s.slice(0, i).trimEnd().length;
  return start < i ? part(t, 0, start) : t;
}

// Keep the widest opening delimiter that can close around at least one character.
function hideCode(t: Traced, code: Traced[]): Traced {
  if (!t.s.includes('`')) return t;
  const runs = Array.from(t.s.matchAll(/`+|[\u2028\u2029]/g), (m) => ({ at: m.index, width: m[0][0] === '`' ? m[0].length : 0, later: 0 }));
  let widest = 0;
  for (let i = runs.length - 1; i >= 0; i--) {
    const run = runs[i]!;
    run.later = widest;
    widest = run.width ? Math.max(widest, run.width) : 0;
  }
  const parts: Traced[] = [];
  let last = 0;
  for (let i = 0; i < runs.length; i++) {
    const open = runs[i]!;
    const within = Math.floor((open.width - 1) / 2);
    const width = Math.min(open.width, Math.max(within, open.later));
    if (!width) continue;
    if (width > within) {
      i++;
      while (runs[i]!.width < width) i++;
    }
    const end = runs[i]!.at + runs[i]!.width;
    const body = part(t, open.at + width, end - width);
    const marker = `\u0001${code.push(body.s.trim() ? trimmed(body) : body) - 1}\u0002`;
    parts.push(part(t, last, open.at), replacement(t, open.at, end, marker));
    last = end;
  }
  return last ? joined([...parts, part(t, last, t.s.length)]) : t;
}

// End of a link destination starting at each offset, or zero. Skip parenthesised segments and allow a final quoted title.
function destinationEnds(s: string): Uint32Array {
  const ends = new Uint32Array(s.length + 1);
  let close = s.length;
  let quote = s.length;
  let titleEnd = 0;
  for (let i = s.length - 1; i >= 0; i--) {
    const c = s[i]!;
    if (c === ')') {
      close = i;
      ends[i] = i + 1;
    } else if (c === '(') ends[i] = close < s.length ? ends[close + 1]! : 0;
    else if (/\s/.test(c)) {
      const next = s[i + 1] ?? '';
      ends[i] = next === '"' ? titleEnd : /\s/.test(next) ? ends[i + 1]! : 0;
    } else {
      if (c === '"') {
        titleEnd = s[quote + 1] === ')' ? quote + 2 : 0;
        quote = i;
      }
      ends[i] = ends[i + 1]!;
    }
  }
  return ends;
}

function brackets(t: Traced, kind: 'image' | 'link' | 'reference'): Traced {
  const open = kind === 'image' ? '![' : '[';
  if (!t.s.includes(open) || (kind === 'link' && !t.s.includes(']('))) return t;
  const destinations = kind === 'link' ? destinationEnds(t.s) : undefined;
  const lastClose = kind === 'image' ? t.s.lastIndexOf(')') : -1;
  const parts: Traced[] = [];
  let last = 0;
  let at = 0;
  while (at < t.s.length) {
    const start = t.s.indexOf(open, at);
    if (start < 0) break;
    const label = start + open.length;
    const close = t.s.indexOf(']', label);
    if (close < 0) break;
    at = close + 1;
    let end = 0;
    if (t.s[at] === '(') {
      if (destinations) end = destinations[at + 1]!;
      else if (at < lastClose) end = t.s.indexOf(')', at + 1) + 1;
    } else if (t.s[at] === '[' && !destinations && (kind === 'image' || label < close)) {
      end = t.s.indexOf(']', at + 1) + 1;
      if (!end) break;
    }
    if (!end) continue;
    parts.push(part(t, last, start));
    if (kind !== 'image') parts.push(part(t, label, close));
    last = at = end;
  }
  return last ? joined([...parts, part(t, last, t.s.length)]) : t;
}

function angles(t: Traced, kind: 'address' | 'tag'): Traced {
  if (!t.s.includes('<')) return t;
  const open = kind === 'address' ? /<(?:https?|mailto):/g : /<\/?[A-Za-z]/g;
  const parts: Traced[] = [];
  let last = 0;
  for (let m = open.exec(t.s); m; m = open.exec(t.s)) {
    const start = open.lastIndex;
    let end = start;
    while (end < t.s.length && t.s[end] !== '>' && (kind === 'tag' || !/\s/.test(t.s[end]!))) end++;
    open.lastIndex = end + 1;
    if (t.s[end] !== '>' || (kind === 'address' && end === start)) continue;
    parts.push(part(t, last, m.index));
    if (kind === 'address') parts.push(part(t, m.index + 1, end));
    last = end + 1;
  }
  return last ? joined([...parts, part(t, last, t.s.length)]) : t;
}

function wordsOfLine(line: string, base: number | undefined, cells: boolean): Traced {
  let t = traced(line, base);
  // A single oversized line stays searchable with exact offsets, without repeated inline parsing.
  if (line.length > LIMITS.text) return t;
  t = sub(sub(t, /^\s*(?:>\s?)+/dg, dropped), /^\[![A-Za-z]+\][ \t]*(?:[+-][ \t]*)?/dg, dropped);
  if (/^\s{0,3}\[[^\]]+\]:\s*\S/.test(t.s)) return NOTHING;
  if (/^\s*(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,}|=+)\s*$/.test(t.s)) return NOTHING;
  t = withoutClosingHashes(sub(t, /^\s{0,3}#{1,6}(?:\s+|$)/dg, dropped));
  t = sub(sub(t, /^\s*(?:[-*+]|\d{1,9}[.)])\s+/dg, dropped), /^\[[ xX]\]\s+/dg, dropped);
  // Computed values aren't quoted: they change when other notes do
  for (const m of findInlineMath(t.s).reverse()) t = joined([part(t, 0, m.location), { s: ' ', from: [t.from[m.location]!], to: [t.to[m.location + m.length - 1]!] }, part(t, m.location + m.length, t.s.length)]);
  // Inline code keeps its text as written
  const code: Traced[] = [];
  t = hideCode(t, code);
  t = withoutComments(t);
  t = brackets(t, 'image');
  t = angles(t, 'address');
  t = brackets(t, 'link');
  t = brackets(t, 'reference');
  t = angles(t, 'tag');
  for (let k = 0; k < 3; k++) {
    t = sub(t, MARKS_AT, keep(2));
    t = sub(t, /(\*\*|__|~~)(?=\S)(.+?)(?<=\S)\1/dg, keep(2));
    t = sub(t, /(^|[^\w*\\])([*_])(?=\S)(.+?)(?<=\S)\2(?![\w*])/dg, keep(1, 3));
  }
  if (cells) t = sub(t, /(^|[^\\])(\|)/dg, (_, group) => joined([group(1), { ...group(2), s: ' ' }]));
  t = sub(t, /\\$/dg, dropped);
  t = sub(t, /\\([!-/:-@[-`{-~])/dg, (m) => m[1]!);
  t = sub(t, /&(#x[0-9a-f]+|#\d+|[a-z]+);/dgi, (m) => {
    const e = m[1]!;
    if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? m[0];
    const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
    return !n || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff) ? '�' : String.fromCodePoint(n);
  });
  return sub(t, /\u0001(\d+)\u0002/dg, (m) => code[Number(m[1])]!);
}

// --- Finding a quote again ---

/** Starts of `needle` in `text`, at most `max`. */
function occurrences(text: string, needle: string, max = 50): number[] {
  const out: number[] = [];
  if (!needle) return out;
  for (let at = text.indexOf(needle); at >= 0 && out.length < max; at = text.indexOf(needle, at + 1)) out.push(at);
  return out;
}

const sharedTail = (a: string, b: string) => {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n;
};
const sharedHead = (a: string, b: string) => {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
};

const words = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** How alike two passages are, by their words (0–1). */
export function similarity(a: string, b: string): number {
  const wa = words(a);
  const wb = words(b);
  if (!wa.length || !wb.length) return squash(a) === squash(b) ? 1 : 0;
  const left = new Map<string, number>();
  for (const w of wa) left.set(w, (left.get(w) ?? 0) + 1);
  let common = 0;
  for (const w of wb) {
    const n = left.get(w) ?? 0;
    if (n > 0) {
      common++;
      left.set(w, n - 1);
    }
  }
  return (2 * common) / (wa.length + wb.length);
}

type Anchor = { pos: number; weight: number; context: boolean };
type Found = { start: number; end: number; exact: boolean };

/**
 * Finds a quote in a page's plain text: where its words still are (the best context, then nearest where it was), else
 * where they were edited (the words around it or its own ends still there). None: the words are gone.
 */
export function findQuote(text: string, q: Pick<NoteQuote, 'text' | 'prefix' | 'suffix' | 'at'>): Found | undefined {
  const exact = squash(q.text);
  if (!exact || !text) return undefined;
  const prefix = q.prefix.trimStart();
  const suffix = q.suffix.trimEnd();
  const distance = (pos: number) => Math.abs(pos - q.at) / Math.max(1, text.length, q.at);
  const contextAt = (s: number, e: number) => sharedTail(text.slice(Math.max(0, s - QUOTE.context), s).trimEnd(), prefix.trimEnd()) + sharedHead(text.slice(e, e + QUOTE.context).trimStart(), suffix.trimStart());

  const hits = occurrences(text, exact, 200);
  let best: Found | undefined;
  let context = 0;
  if (hits.length) {
    let score = -Infinity;
    for (const s of hits) {
      const c = contextAt(s, s + exact.length);
      const v = c - distance(s);
      if (v > score) [best, score, context] = [{ start: s, end: s + exact.length, exact: true }, v, c];
    }
    // A short quote's words may be elsewhere too: where its own context still stands wins over a bare repeat
    const weak = exact.length < 24 && context < Math.min(8, prefix.length + suffix.length);
    if (!weak) return best;
  }
  const edited = fuzzy(text, exact, prefix, suffix, distance);
  return edited && (!best || (edited.framed && edited.found.end > edited.found.start)) ? edited.found : best;
}

/** Where a quote's words were edited: anchors for its start (the context before, its first words) and end (its last words, the context after). */
function fuzzy(text: string, exact: string, prefix: string, suffix: string, distance: (pos: number) => number): { found: Found; framed: boolean } | undefined {
  const starts: Anchor[] = [];
  const ends: Anchor[] = [];
  const sizes = (n: number) => [...new Set([32, 16, 8].map((k) => Math.min(k, n)).filter((k) => k > 0 && k >= Math.min(4, n)))];
  if (!prefix) starts.push({ pos: 0, weight: 8, context: true });
  if (!suffix) ends.push({ pos: text.length, weight: 8, context: true });
  for (const k of sizes(prefix.length)) for (const o of occurrences(text, prefix.slice(-k))) starts.push({ pos: skipSpace(text, o + k), weight: k, context: true });
  for (const k of sizes(suffix.length)) for (const o of occurrences(text, suffix.slice(0, k))) ends.push({ pos: backSpace(text, o), weight: k, context: true });
  const own = sizes(Math.floor(exact.length / 2)).filter((k) => k >= 4);
  for (const k of own) for (const o of occurrences(text, exact.slice(0, k))) starts.push({ pos: o, weight: k, context: false });
  for (const k of own) for (const o of occurrences(text, exact.slice(-k))) ends.push({ pos: o + k, weight: k, context: false });
  const near = (list: Anchor[]) => {
    const best = new Map<number, Anchor>();
    for (const a of list) {
      const was = best.get(a.pos);
      if (!was || was.weight < a.weight || (was.weight === a.weight && a.context)) best.set(a.pos, a);
    }
    return [...best.values()].sort((a, b) => distance(a.pos) - distance(b.pos)).slice(0, 40);
  };
  const s0 = near(starts);
  const e0 = near(ends);
  // One end found: guess the other by the quote's length, at a word's edge
  for (const a of s0.slice(0, 8)) e0.push({ pos: wordEnd(text, a.pos + exact.length), weight: 0, context: false });
  for (const a of e0.slice(0, 8)) s0.push({ pos: wordStart(text, a.pos - exact.length), weight: 0, context: false });

  const longest = exact.length * 3 + 64;
  let found: { found: Found; framed: boolean } | undefined;
  let score = -Infinity;
  for (const s of s0) {
    for (const e of e0) {
      if (e.pos < s.pos || e.pos - s.pos > longest) continue;
      const between = text.slice(s.pos, e.pos);
      const sim = similarity(exact, between);
      const framed = s.context && e.context && s.weight >= Math.min(8, prefix.length || 8) && e.weight >= Math.min(8, suffix.length || 8);
      if (sim < 0.5 && !(framed && /[\p{L}\p{N}]/u.test(between))) continue;
      const v = sim * 2 + (s.weight + e.weight) / QUOTE.context + (framed ? 1 : 0) - distance(s.pos) - Math.abs(between.length - exact.length) / (exact.length + 32) / 4;
      if (v > score) [found, score] = [{ found: { start: s.pos, end: e.pos, exact: false }, framed }, v];
    }
  }
  return found;
}

const skipSpace = (t: string, i: number) => (t[i] === ' ' ? i + 1 : i);
const backSpace = (t: string, i: number) => (i > 0 && t[i - 1] === ' ' ? i - 1 : i);
const wordEnd = (t: string, i: number) => {
  let k = Math.min(t.length, Math.max(0, i));
  while (k < t.length && /[\p{L}\p{N}]/u.test(t[k]!)) k++;
  return k;
};
const wordStart = (t: string, i: number) => {
  let k = Math.min(t.length, Math.max(0, i));
  while (k > 0 && /[\p{L}\p{N}]/u.test(t[k - 1]!)) k--;
  return k;
};

/** A quote of `plain[start, end)` on a page, its context around it; long ones end at a word's edge within `LIMITS.quote`. */
export function quoteAt(plain: string, start: number, end: number, page: number): NoteQuote | undefined {
  let s = Math.max(0, start);
  let e = Math.min(plain.length, end);
  while (s < e && /\s/.test(plain[s]!)) s++;
  while (e > s && /\s/.test(plain[e - 1]!)) e--;
  if (e - s > LIMITS.quote) {
    const cut = plain.lastIndexOf(' ', s + LIMITS.quote);
    e = cut > s + LIMITS.quote / 2 ? cut : s + LIMITS.quote;
  }
  if (e <= s) return undefined;
  return { text: plain.slice(s, e), prefix: plain.slice(Math.max(0, s - QUOTE.context), s), suffix: plain.slice(e, e + QUOTE.context), page, at: s };
}

/** Where a quote is on a note now: its page first, then (word for word) the others, nearest first. None: removed. */
export function locateQuote(pages: readonly string[], q: NoteQuote, plain = pages.map(quotableText)): QuoteSpot | undefined {
  const spot = (page: number, f: Found): QuoteSpot => {
    const t = plain[page]!;
    return { state: f.exact ? 'same' : 'changed', page, start: f.start, end: f.end, text: t.slice(f.start, f.end), prefix: t.slice(Math.max(0, f.start - QUOTE.context), f.start), suffix: t.slice(f.end, f.end + QUOTE.context) };
  };
  const own = plain[q.page] !== undefined ? findQuote(plain[q.page]!, q) : undefined;
  if (own?.exact) return spot(q.page, own);
  const others = plain.map((_, i) => i).filter((i) => i !== q.page).sort((a, b) => Math.abs(a - q.page) - Math.abs(b - q.page));
  for (const i of others) {
    const f = findQuote(plain[i]!, { ...q, at: 0 });
    if (f?.exact) return spot(i, f);
  }
  return own ? spot(q.page, own) : undefined;
}

/** A quote's state on a note now, as agents and exports say it. */
export function quoteNow(pages: readonly string[] | undefined, q: NoteQuote): { state: QuoteState; text?: string; page?: number } {
  const spot = pages && locateQuote(pages, q);
  if (!spot) return { state: 'removed' };
  return { state: spot.state, page: spot.page, ...(spot.state === 'changed' ? { text: spot.text } : {}) };
}

/** A quote short enough for a comment: its first and last words around an ellipsis. */
export function capQuote(text: string, max: number = QUOTE.shown): { text: string; capped: boolean } {
  const t = squash(text);
  if (t.length <= max) return { text: t, capped: false };
  const headEnd = t.lastIndexOf(' ', Math.round(max * 0.65));
  const tailStart = t.indexOf(' ', t.length - Math.round(max * 0.3));
  const head = t.slice(0, headEnd > max * 0.3 ? headEnd : Math.round(max * 0.65)).replace(/[\s,;:.-]+$/, '');
  const tail = t.slice(tailStart > 0 && tailStart < t.length - 1 ? tailStart + 1 : t.length - Math.round(max * 0.3));
  return { text: `${head} … ${tail}`, capped: true };
}

// --- The highlighter on words ---

function inFence(markdown: string, at: number): boolean {
  let fence: string | undefined;
  let pos = 0;
  for (const line of markdown.split('\n')) {
    const next = pos + line.length + 1;
    const here = pos <= at && at < next;
    const open = FENCE_OPEN.exec(line);
    if (fence) {
      if (here) return true;
      if (open && open[1]![0] === fence[0] && open[1]!.length >= fence.length && !open[2]) fence = undefined;
    } else if (open) {
      if (here) return true;
      fence = open[1];
    } else if (here) return false;
    pos = next;
  }
  return false;
}

/**
 * Where the quoted words are in the page's Markdown, from their first character to their last, whatever formatting sits
 * between them. Undefined when they aren't there, go across lines, or are in a code block, which shows marks as typed.
 */
export function quoteSpan(markdown: string, quote: Pick<NoteQuote, 'text' | 'at'>): { start: number; end: number } | undefined {
  const { text } = quote;
  if (!text) return undefined;
  const page = wordsOfPage(markdown, true);
  const hits = occurrences(page.s, text, 1000);
  if (!hits.length) return undefined;
  // Among repeats, the one the reader picked
  const at = hits.reduce((best, h) => (Math.abs(h - quote.at) < Math.abs(best - quote.at) ? h : best));
  const start = page.from[at]!;
  const end = page.to[at + text.length - 1]!;
  if (/[\r\n]/.test(markdown.slice(start, end)) || inFence(markdown, start)) return undefined;
  return { start, end };
}

/** The highlight on the stretch set to `colour`, or off (null); undefined when that would change the words a reader sees or lose formatting. */
export function setMarked(markdown: string, start: number, end: number, colour: MarkerColour | null): string | undefined {
  const next = markWords(markdown, start, end, colour);
  if (next === markdown || quotableText(next) !== quotableText(markdown)) return undefined;
  const now = formatCounts(next);
  return Object.entries(formatCounts(markdown)).every(([kind, n]) => (now[kind] ?? 0) >= n) ? next : undefined;
}
