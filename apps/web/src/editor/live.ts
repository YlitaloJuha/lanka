// The live preview: a note's Markdown edited as it is shown. The text stays the exact Markdown (the page's Y.Text);
// decorations draw it formatted, and its marks show again only on the span or line under the caret.

import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { languages } from '@codemirror/language-data';
import { HighlightStyle, syntaxHighlighting, syntaxTree } from '@codemirror/language';
import { Facet, StateEffect, StateField, type EditorState, type Extension, type Range } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { styleTags, tags as t } from '@lezer/highlight';
import {
  CALLOUT_HEAD,
  MARKED_WORDS,
  calloutKind,
  findDiagramBlocks,
  drawnDiagram,
  mermaidFromShorthand,
  prepareBody,
  tickTasks,
  type CalloutKind,
  type EvaluatedRow,
  type InlineMathResult,
} from '@lanka/core';
import { leadingImage } from './note-visuals.ts';
import { applyText } from './assist.ts';
import { CalloutHead, ChipWidget, ColourWidget, EmbedWidget, ImageWidget, MathWidget, NoteLineWidget, RowWidget, pictureUrl, type BlockEmbed, type Embeds } from './live-widgets.ts';
import { tableView } from './tables.ts';
import './live.css';

/** Markdown as Lanka reads it: GFM, and indented text stays text (no indented code). */
export const markdownSyntax = () =>
  markdown({ base: markdownLanguage, codeLanguages: languages, addKeymap: false, pasteURLAsLink: false, extensions: [{ remove: ['IndentedCode'] }, { props: [styleTags({ LinkMark: t.content })] }] });

type Node = ReturnType<ReturnType<typeof syntaxTree>['resolveInner']>;

// --- Where the caret is: marks show only for carets in a focused editor, and not while the pointer is down ---

interface Live {
  focus: boolean;
  pointer: boolean;
}

export const setLive = StateEffect.define<Partial<Live>>();

export const liveState = StateField.define<Live>({
  create: () => ({ focus: false, pointer: false }),
  update(v, tr) {
    for (const e of tr.effects) if (e.is(setLive)) v = { ...v, ...e.value };
    return v;
  },
});

/** The carets that show marks: none for a selection, while the pointer is down (a drag mustn't move the words), unfocused or read-only. */
export function revealCarets(state: EditorState): number[] {
  const live = state.field(liveState, false);
  if (!live?.focus || live.pointer || !state.facet(EditorView.editable)) return [];
  return state.selection.ranges.filter((r) => r.empty).map((r) => r.head);
}

const touches = (carets: readonly number[], from: number, to: number) => carets.some((c) => c >= from && c <= to);
const inside = (carets: readonly number[], from: number, to: number) => carets.some((c) => c > from && c < to);

// --- What the note gives the editor ---

export interface LiveOptions {
  firstPage?(): boolean;
  /** A picture's address as the page loads it (default: `pictureUrl` without the canvas's files). */
  pictureUrl?(url: string): string | undefined;
  /** Flowcharts: the note draws them into the elements this store gives it. */
  embeds?: Embeds;
  /** What `!(…)` and `@` rows see where the page starts, and the angle unit. */
  scope?(): ReadonlyMap<string, number>;
  degrees?(): boolean;
  /** A click on words a comment quotes. */
  openThread?(thread: string): void;
  /** Task boxes tick while the page isn't being edited (this person may change the note). */
  canWrite?(): boolean;
  /** A change made while the page isn't being edited (a task ticked): one step of the canvas's undo. */
  write?(next: string): void;
  /** A link into the project's linked repo: its key, for a chip. */
  repoRef?(url: string): string | undefined;
}

export const liveOptions = Facet.define<LiveOptions, LiveOptions>({ combine: (v) => v[0] ?? {} });

/** Evaluate the page again: what comes before it changed. */
export const setScope = StateEffect.define<null>();

type MathSpot = { from: number; to: number; r: InlineMathResult };

interface Results {
  math: MathSpot[];
  rows: { line: number; r: EvaluatedRow }[];
}

const NO_RESULTS: Results = { math: [], rows: [] };

/** The page's `!(…)` and `@` rows, evaluated as the formatted note does, where they are written. */
function evaluate(state: EditorState): Results {
  const text = state.doc.toString();
  if (!text.includes('!(') && !text.includes('@')) return NO_RESULTS;
  const o = state.facet(liveOptions);
  const page = prepareBody([text], { degrees: o.degrees?.() ?? false }, o.scope?.()).pages[0]!;
  return {
    math: page.mathSpots.map((at, i) => {
      const l = state.doc.line(at.line + 1);
      return { from: l.from + at.from, to: l.from + at.to, r: page.math[i]! };
    }),
    rows: page.rowLines.map((n, i) => ({ line: n + 1, r: page.rows[i]! })),
  };
}

export const liveResults = StateField.define<Results>({
  create: evaluate,
  update: (v, tr) => (tr.docChanged || tr.effects.some((e) => e.is(setScope)) ? evaluate(tr.state) : v),
});

interface Embed {
  info: BlockEmbed;
  from: number;
  to: number;
  /** Where the caret goes to edit its text. */
  sourceAt: number;
}

/** The page's diagrams (flowchart and sequence fences, shorthand), when the note can draw them. */
function embedsOf(state: EditorState): Embed[] {
  if (!state.facet(liveOptions).embeds) return [];
  const doc = state.doc;
  const text = doc.toString();
  if (!/```|~~~|\{/.test(text)) return [];
  const out: Embed[] = [];
  const add = (kind: BlockEmbed['kind'], code: string, start: number, end: number, fenced: boolean) => {
    const last = Math.min(end, doc.lines - 1);
    out.push({ info: { kind, code, line: start }, from: doc.line(start + 1).from, to: doc.line(last + 1).to, sourceAt: doc.line(Math.min(fenced ? start + 2 : start + 1, last + 1)).from });
  };
  for (const b of findDiagramBlocks(text)) {
    const code = b.kind === 'shorthand' ? mermaidFromShorthand(b.body) : b.body;
    if (b.kind === 'mermaid' && !drawnDiagram(code)) continue;
    add('diagram', code, b.start, b.end, b.kind === 'mermaid');
  }
  return out.sort((a, b) => a.from - b.from);
}

const embedSpans = StateField.define<Embed[]>({
  create: embedsOf,
  update: (v, tr) => (tr.docChanged ? embedsOf(tr.state) : v),
});

/** Words a comment quotes (`thread`), or the words of the comment being written (none). */
export interface QuotedSpan {
  from: number;
  to: number;
  thread?: string;
  /** The thread shown now: its words stand out. */
  on?: boolean;
}

export const setQuoted = StateEffect.define<QuotedSpan[]>();

const quoted = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    for (const e of tr.effects)
      if (e.is(setQuoted))
        return Decoration.set(
          e.value
            .filter((q) => q.from < q.to && q.to <= tr.state.doc.length)
            .map((q) => (q.thread ? Decoration.mark({ class: q.on ? 'cm-lk-quoted is-on' : 'cm-lk-quoted', attributes: { 'data-thread': q.thread } }) : mark('cm-lk-quoted is-draft')).range(q.from, q.to)),
          true,
        );
    return tr.docChanged ? deco.map(tr.changes) : deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

/** The state the decorations read (the note's options, the caret, results, flowcharts); enough for tests without a view. */
export const liveFields = (opts: LiveOptions = {}): Extension => [liveOptions.of(opts), liveState, liveResults, embedSpans];

// --- Decorations ---

const cache = new Map<string, Decoration>();
const mark = (cls: string, tagName?: string) =>
  cache.get(`m ${cls} ${tagName}`) ?? (cache.set(`m ${cls} ${tagName}`, Decoration.mark({ class: cls, ...(tagName ? { tagName } : {}) })), cache.get(`m ${cls} ${tagName}`)!);
const line = (cls: string) => cache.get(`l ${cls}`) ?? (cache.set(`l ${cls}`, Decoration.line({ class: cls, line: true })), cache.get(`l ${cls}`)!);
/** A heading's line, a heading for screen readers too. */
const heading = (level: string) =>
  cache.get(`h ${level}`) ?? (cache.set(`h ${level}`, Decoration.line({ class: `cm-lk-h cm-lk-h${level}`, line: true, attributes: { role: 'heading', 'aria-level': level } })), cache.get(`h ${level}`)!);
const hide = Decoration.replace({});
const MARK = mark('cm-lk-mark');
const MARKS_AT = new RegExp(MARKED_WORDS.source, 'dg');
const NOT_WORDS = /^(?:InlineCode|FencedCode|CodeBlock|HTMLBlock|HTMLTag|CommentBlock|Comment|URL|Autolink)$/;

/** Formatted words, in the elements that say what they are (for screen readers too). */
const STYLES: Record<string, { cls: string; marks: string; tag: string }> = {
  Emphasis: { cls: 'cm-lk-em', marks: 'EmphasisMark', tag: 'em' },
  StrongEmphasis: { cls: 'cm-lk-strong', marks: 'EmphasisMark', tag: 'strong' },
  Strikethrough: { cls: 'cm-lk-strike', marks: 'StrikethroughMark', tag: 's' },
  // A single tilde strikes through, as the renderer reads it
  Subscript: { cls: 'cm-lk-strike', marks: 'SubscriptMark', tag: 's' },
  InlineCode: { cls: 'cm-lk-code', marks: 'CodeMark', tag: 'code' },
};

/** Blocks whose insides the inline pass leaves alone. */
const OPAQUE = /^(?:FencedCode|CodeBlock|HTMLBlock|CommentBlock|ProcessingInstructionBlock)$/;

const BULLETS = /[-*+]/;

/** Inline marks, headings, lists, tasks, quotes and rules in `ranges` (the visible part). */
export function inlineDecorations(state: EditorState, carets: readonly number[], ranges: readonly { from: number; to: number }[]): DecorationSet {
  const out: Range<Decoration>[] = [];
  const tree = syntaxTree(state);
  const doc = state.doc;
  const opts = state.facet(liveOptions);
  const results = state.field(liveResults, false) ?? NO_RESULTS;
  /** Inside a computed value's `!(…)`: its own chip stands for it. */
  const inMath = (pos: number) => results.math.some((m) => pos >= m.from && pos < m.to);
  const inCode = (pos: number) => {
    for (let n: Node | null = tree.resolveInner(pos, 1); n; n = n.parent) if (NOT_WORDS.test(n.name)) return true;
    return false;
  };
  const calloutOf = new Map<number, CalloutKind | null>();
  /** A quote whose first line starts `[!kind]` is a callout. */
  const callout = (bq: Node) => {
    if (!calloutOf.has(bq.from)) {
      const head = /^[ \t]*(?:>[ \t]?)+/.exec(doc.lineAt(bq.from).text);
      const m = CALLOUT_HEAD.exec(doc.lineAt(bq.from).text.slice(head?.[0].length ?? 0));
      calloutOf.set(bq.from, m ? calloutKind(m[1]!) : null);
    }
    return calloutOf.get(bq.from)!;
  };
  const onLine = (pos: number) => {
    const l = doc.lineAt(pos);
    return touches(carets, l.from, l.to);
  };
  /** A mark's range and the spaces after it, kept on its line. */
  const withSpace = (from: number, to: number) => {
    const end = doc.lineAt(from).to;
    let e = to;
    while (e < end && /[ \t]/.test(doc.sliceString(e, e + 1))) e++;
    return e;
  };

  for (const { from, to } of ranges) {
    tree.iterate({
      from,
      to,
      enter: (ref) => {
        const name = ref.name;
        if (OPAQUE.test(name)) return false;
        const style = STYLES[name];
        if (style && inMath(ref.from)) return false;
        if (style) {
          out.push(mark(style.cls, style.tag).range(ref.from, ref.to));
          const shown = touches(carets, ref.from, ref.to);
          for (const m of ref.node.getChildren(style.marks)) out.push((shown ? MARK : hide).range(m.from, m.to));
          return name !== 'InlineCode';
        }
        if (/^ATXHeading\d$/.test(name)) {
          out.push(heading(name.slice(-1)).range(doc.lineAt(ref.from).from));
          const shown = onLine(ref.from);
          for (const m of ref.node.getChildren('HeaderMark')) {
            if (shown) out.push(MARK.range(m.from, m.to));
            else if (m.from === ref.from) out.push(hide.range(m.from, withSpace(m.from, m.to)));
            else {
              let s = m.from;
              while (s > ref.from && /[ \t]/.test(doc.sliceString(s - 1, s))) s--;
              out.push(hide.range(s, m.to));
            }
          }
          return;
        }
        if (/^SetextHeading\d$/.test(name)) {
          const first = doc.lineAt(ref.from);
          const mk = ref.node.getChild('HeaderMark');
          for (let n = first.number; mk && n < doc.lineAt(mk.from).number; n++) out.push(heading(name.slice(-1)).range(doc.line(n).from));
          if (mk) out.push(line('cm-lk-setext').range(doc.lineAt(mk.from).from));
          return;
        }
        if (name === 'Link' || name === 'Autolink') {
          link(ref.node);
          return false;
        }
        if (name === 'Image') {
          image(ref.node);
          return false;
        }
        if (name === 'URL' && !/^(?:Link|Image|Autolink|LinkReference)$/.test(ref.node.parent?.name ?? '')) {
          const url = doc.sliceString(ref.from, ref.to);
          if (!touches(carets, ref.from, ref.to) && chip(ref.from, ref.to, url, url)) return;
          out.push(linkMark(url).range(ref.from, ref.to));
          return;
        }
        if (name === 'Escape') {
          if (!touches(carets, ref.from, ref.to)) out.push(hide.range(ref.from, ref.from + 1));
          return;
        }
        if (name === 'QuoteMark') {
          if (onLine(ref.from)) out.push(MARK.range(ref.from, ref.to));
          else out.push(hide.range(ref.from, Math.min(withSpace(ref.from, ref.to), ref.to + 1)));
          return;
        }
        if (name === 'ListMark') listMark(ref.node);
        if (name === 'HorizontalRule') {
          if (!onLine(ref.from)) out.push(line('cm-lk-hr').range(doc.lineAt(ref.from).from));
          return;
        }
        return;
      },
    });
    lines(from, to);
    for (const m of results.math) {
      if (m.to < from || m.from > to) continue;
      out.push(touches(carets, m.from, m.to) ? mark('cm-lk-math-src').range(m.from, m.to) : Decoration.replace({ widget: new MathWidget(m.r) }).range(m.from, m.to));
    }
    for (const r of results.rows) {
      const l = doc.line(r.line);
      if (l.to < from || l.from > to || (r.r.literal && !r.r.error)) continue;
      out.push(Decoration.widget({ widget: new RowWidget(r.r), side: 1 }).range(l.to));
    }
  }

  function image(node: Node) {
    if (node.from === 0 && opts.firstPage?.() && leadingImage(doc.line(1).text)?.marker) {
      // The note draws the cover. Keep its source editable even when the caret moves away.
      if (state.facet(EditorView.editable)) out.push(mark('cm-lk-image-src').range(node.from, node.to));
      return;
    }
    if (touches(carets, node.from, node.to)) {
      out.push(mark('cm-lk-image-src').range(node.from, node.to));
      return;
    }
    const url = node.getChild('URL');
    const marks = node.getChildren('LinkMark');
    const raw = url ? doc.sliceString(url.from, url.to) : '';
    const src = raw && (opts.pictureUrl ? opts.pictureUrl(raw) : pictureUrl(raw));
    if (!src) return;
    const alt = marks.length >= 2 ? doc.sliceString(marks[0]!.to, marks[1]!.from) : '';
    out.push(Decoration.replace({ widget: new ImageWidget(src, alt) }).range(node.from, node.to));
  }

  /** `==words==` and `==colour:words==`: the highlighter, its marks shown while the caret is in it. */
  function highlights(l: { from: number; text: string }) {
    if (!l.text.includes('==')) return;
    for (const m of l.text.matchAll(MARKS_AT)) {
      const a = l.from + m.index;
      const b = a + m[0].length;
      const w = m.indices!.groups!.words!;
      if (inCode(a)) continue;
      out.push(mark(`cm-lk-marked is-${m.groups!.colour ?? 'yellow'}`, 'mark').range(l.from + w[0], l.from + w[1]));
      const shown = touches(carets, a, b);
      out.push((shown ? MARK : hide).range(a, l.from + w[0]));
      out.push((shown ? MARK : hide).range(l.from + w[1], b));
    }
  }

  /** Link words: a real link (`a href`) to a web address, so it reads and opens as one. */
  function linkMark(url: string | undefined) {
    const href = url && webAddress(url);
    return href ? Decoration.mark({ tagName: 'a', class: 'cm-lk-link', attributes: { href, target: '_blank', rel: 'noopener noreferrer' } }) : mark('cm-lk-link');
  }

  function link(node: Node) {
    const marks = node.getChildren('LinkMark');
    const shown = touches(carets, node.from, node.to);
    const urlNode = node.getChild('URL');
    const url = urlNode ? doc.sliceString(urlNode.from, urlNode.to) : undefined;
    if (!shown && url && chip(node.from, node.to, url, node.name === 'Autolink' || marks.length < 2 ? url : doc.sliceString(marks[0]!.to, marks[1]!.from))) return;
    if (node.name === 'Autolink') {
      if (urlNode) out.push(linkMark(url).range(urlNode.from, urlNode.to));
      for (const m of marks) out.push((shown ? MARK : hide).range(m.from, m.to));
      return;
    }
    const open = marks[0];
    const close = marks[1];
    // `[words]` and `[words][label]` without a definition stay words, as the formatted note shows them
    if (!open || !close || close.from <= open.to || !node.getChild('URL')) return;
    out.push(linkMark(url).range(open.to, close.from));
    if (shown) {
      out.push(MARK.range(open.from, open.to));
      out.push(MARK.range(close.from, node.to));
    } else {
      out.push(hide.range(open.from, open.to));
      out.push(hide.range(close.from, node.to));
    }
  }

  /** A link into the linked repo, away from the caret, as a chip the note draws. */
  function chip(from: number, to: number, url: string, text: string): boolean {
    const refKey = opts.embeds && opts.repoRef?.(url);
    if (!refKey) return false;
    const bare = text === url || text === url.replace(/^https?:\/\//, '');
    out.push(Decoration.replace({ widget: new ChipWidget({ kind: 'repo', href: url, refKey, bare, text }, opts.embeds!) }).range(from, to));
    return true;
  }

  function listMark(m: Node) {
    const item = m.parent;
    if (!item) return;
    const l = doc.lineAt(m.from);
    let end = withSpace(m.from, m.to) === m.to ? m.to : m.to + 1;
    const task = item.getChild('Task')?.getChild('TaskMarker');
    const bullet = BULLETS.test(doc.sliceString(m.from, m.to));
    let cls = bullet ? 'cm-lk-bullet' : 'cm-lk-num';
    if (task && task.from === end) {
      end = withSpace(task.from, task.to) === task.to ? task.to : task.to + 1;
      cls = `cm-lk-taskmark${/x/i.test(doc.sliceString(task.from, task.to)) ? ' is-done' : ''}`;
    }
    if (inside(carets, m.from, end)) cls += ' is-shown';
    out.push(mark(cls).range(m.from, end));
    // Nesting shows as the line's indent: the spaces before the marker hide unless the caret is in them
    let s = m.from;
    while (s > l.from && /[ \t]/.test(doc.sliceString(s - 1, s))) s--;
    if (s === l.from && m.from > l.from && !carets.some((c) => c > l.from && c <= m.from)) out.push(hide.range(l.from, m.from));
  }

  /** Line classes: list items and what continues them, quotes, blank lines. */
  function lines(from: number, to: number) {
    for (let pos = from; pos <= to; ) {
      const l = doc.lineAt(pos);
      pos = l.to + 1;
      if (l.text.includes('#')) {
        for (const m of l.text.matchAll(/(?<![\w#/])#(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{3,4})(?!\w)/gi)) {
          const at = l.from + m.index;
          if (at < from || at >= to || inCode(at) || inMath(at)) continue;
          let literal = false;
          for (let n: Node | null = tree.resolveInner(at, 1); n; n = n.parent) {
            if (/^(?:Link|Image|Table|Escape)$/.test(n.name)) literal = true;
          }
          if (!literal) out.push(Decoration.widget({ widget: new ColourWidget(m[0]), side: -1 }).range(at));
        }
      }
      const lead = /^[ \t]*/.exec(l.text)![0].length;
      let depth = 0;
      let first = false;
      let task = false;
      let quotes = 0;
      let outer: Node | undefined;
      let code = false;
      for (let n: Node | null = tree.resolveInner(l.from + lead, 1); n; n = n.parent) {
        if (n.name === 'ListItem') {
          if (!depth) {
            first = doc.lineAt(n.from).number === l.number;
            task = !!n.getChild('Task');
          }
          depth++;
        } else if (n.name === 'Blockquote') {
          quotes++;
          outer = n;
        }
        else if (n.name === 'FencedCode') code = true;
      }
      const cls: string[] = [];
      if (depth) cls.push(first ? 'cm-lk-li' : 'cm-lk-li-cont', `is-depth-${Math.min(depth, 8)}`, ...(task ? ['is-task'] : []));
      const kind = outer && callout(outer);
      if (outer && kind) {
        const head = doc.lineAt(outer.from).number === l.number;
        cls.push('cm-lk-callout', `is-${kind}`, ...(head ? ['is-head'] : []), ...(doc.lineAt(outer.to).number === l.number ? ['is-tail'] : []));
        if (head && !touches(carets, l.from, l.to)) {
          const marks = /^[ \t]*(?:>[ \t]?)+/.exec(l.text)![0].length;
          const m = CALLOUT_HEAD.exec(l.text.slice(marks))!;
          out.push(Decoration.replace({ widget: new CalloutHead(kind, !l.text.slice(marks + m[0].length).trim()) }).range(l.from + marks, l.from + marks + m[0].length));
        }
      } else if (quotes) cls.push('cm-lk-quote', `is-quote-${Math.min(quotes, 4)}`);
      if (!l.text.trim() && !code) cls.push('cm-lk-blank');
      if (cls.length) out.push(line(cls.join(' ')).range(l.from));
      if (!code) highlights(l);
    }
  }

  return Decoration.set(out, true);
}

/**
 * What takes whole lines: code blocks boxed with their fences hidden (with the line break beside them), and the
 * note's flowcharts drawn in their place; each shows its Markdown once the caret goes in.
 */
export function blockDecorations(state: EditorState, carets: readonly number[]): DecorationSet {
  const out: Range<Decoration>[] = [];
  const doc = state.doc;
  const store = state.facet(liveOptions).embeds;
  const editable = state.facet(EditorView.editable);
  const opts = state.facet(liveOptions);
  if (!editable && opts.firstPage?.()) {
    const first = doc.line(1);
    const image = leadingImage(first.text);
    if (image?.marker && opts.pictureUrl?.(image.url)) {
      let end = first.to;
      if (doc.lines > 1) end = doc.line(2).text || doc.lines === 2 ? doc.line(2).from : doc.line(3).from;
      out.push(hide.range(0, end));
    }
  }
  const drawn = store ? (state.field(embedSpans, false) ?? []).filter((e) => !touches(carets, e.from, e.to)) : [];
  for (const e of drawn) out.push(Decoration.replace({ widget: new EmbedWidget(e.info, store!, e.sourceAt, editable), block: true }).range(e.from, e.to));
  syntaxTree(state).iterate({
    enter: (ref) => {
      if (drawn.some((e) => ref.from >= e.from && ref.from <= e.to)) return false;
      // Tables are drawn over their own Markdown (tables.ts)
      if (ref.name === 'Table') return false;
      if (ref.name === 'FencedCode') {
        const first = doc.lineAt(ref.from);
        const last = doc.lineAt(ref.to);
        const marks = ref.node.getChildren('CodeMark');
        const closed = marks.length > 1 && last.number > first.number && doc.lineAt(marks[marks.length - 1]!.from).number === last.number;
        const lastContent = closed ? last.number - 1 : last.number;
        const content = lastContent > first.number;
        const open = touches(carets, ref.from, ref.to) || !content;
        const top = open ? first.number : first.number + 1;
        const bottom = open ? last.number : lastContent;
        for (let n = top; n <= bottom; n++) {
          const fence = n === first.number || (closed && n === last.number);
          out.push(line(['cm-lk-codeblock', n === top && 'is-first', n === bottom && 'is-last', fence && 'is-fence'].filter(Boolean).join(' ')).range(doc.line(n).from));
        }
        const info = ref.node.getChild('CodeInfo');
        if (info && /^mermaid$/i.test(doc.sliceString(info.from, info.to)) && content && !drawnDiagram(doc.sliceString(doc.line(first.number + 1).from, doc.line(lastContent).to)))
          out.push(Decoration.widget({ widget: new NoteLineWidget('Lanka draws flowcharts and sequence diagrams, so this diagram shows as text.'), block: true, side: 1 }).range(last.to));
        if (!open) {
          // Hidden with the line break before it, so the next line still starts a line (and keeps its classes)
          out.push(first.from > 0 ? hide.range(first.from - 1, first.to) : hide.range(first.from, first.to + 1));
          if (closed) out.push(hide.range(doc.line(last.number - 1).to, last.to));
        }
        return false;
      }
      if (/^(?:Paragraph|ATXHeading\d|SetextHeading\d|HTMLBlock|CommentBlock|HorizontalRule)$/.test(ref.name)) return false;
      return;
    },
  });
  return Decoration.set(out, true);
}

// --- In the editor ---

const blocks = StateField.define<DecorationSet>({
  create: (s) => blockDecorations(s, revealCarets(s)),
  update(deco, tr) {
    if (tr.docChanged || tr.selection || tr.reconfigured || tr.effects.some((e) => e.is(setLive) || e.is(setScope)) || syntaxTree(tr.startState) !== syntaxTree(tr.state)) return blockDecorations(tr.state, revealCarets(tr.state));
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

const inline = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = this.build(view);
    }
    update(u: ViewUpdate) {
      // Mid-composition the words around the caret stay as they are (an IME loses its text when they change)
      if (u.view.composing) this.decorations = this.decorations.map(u.changes);
      else if (u.docChanged || u.viewportChanged || u.selectionSet || u.transactions.some((tr) => tr.effects.some((e) => e.is(setLive) || e.is(setScope))) || syntaxTree(u.startState) !== syntaxTree(u.state)) this.decorations = this.build(u.view);
    }
    build(view: EditorView) {
      return inlineDecorations(view.state, revealCarets(view.state), view.visibleRanges);
    }
  },
  { decorations: (v) => v.decorations },
);

/** Focus follows the editor's own (CodeMirror's focus notice can miss a quick blur and focus). */
function syncFocus(view: EditorView) {
  const focus = view.hasFocus;
  if (view.state.field(liveState).focus !== focus) view.dispatch({ effects: setLive.of({ focus }) });
}

/** Focus, the pointer's press and release, and the end of a composition, as state the decorations read. */
const events = ViewPlugin.fromClass(
  class {
    up: () => void;
    view: EditorView;
    timer = 0;
    constructor(view: EditorView) {
      this.view = view;
      this.up = () => {
        if (view.state.field(liveState).pointer) view.dispatch({ effects: setLive.of({ pointer: false }) });
      };
      window.addEventListener('mouseup', this.up, true);
      window.addEventListener('blur', this.up);
      this.later();
    }
    update(u: ViewUpdate) {
      if (u.focusChanged || u.view.hasFocus !== u.state.field(liveState).focus) this.later();
    }
    later() {
      clearTimeout(this.timer);
      this.timer = window.setTimeout(() => syncFocus(this.view));
    }
    destroy() {
      clearTimeout(this.timer);
      window.removeEventListener('mouseup', this.up, true);
      window.removeEventListener('blur', this.up);
    }
  },
  {
    eventObservers: {
      focus(_e, view) {
        view.plugin(events)?.later();
      },
      blur(_e, view) {
        view.plugin(events)?.later();
      },
      // After CodeMirror has placed the caret from where the press was, so the words don't move under it first; a press a
      // table cell or a block's button took places the caret itself
      mousedown(e, view) {
        if (e.button === 0 && !e.defaultPrevented) queueMicrotask(() => view.dispatch({ effects: setLive.of({ pointer: true }) }));
      },
      compositionend(_e, view) {
        setTimeout(() => view.dispatch({ effects: setLive.of({}) }));
      },
    },
    eventHandlers: {
      mousedown(e, view) {
        if (e.button !== 0 || e.shiftKey || e.altKey || !(e.target instanceof Element)) return false;
        const box = e.target.closest('.cm-lk-taskmark:not(.is-shown)');
        const opts = view.state.facet(liveOptions);
        const editable = view.state.facet(EditorView.editable);
        if (box && (editable || opts.canWrite?.())) {
          const at = view.posAtDOM(box);
          const next = tickTasks(view.state.doc.toString(), at, at);
          if (next === undefined) return false;
          e.preventDefault();
          if (editable || !opts.write) applyText(view, next);
          else opts.write(next);
          return true;
        }
        const words = (e.metaKey || e.ctrlKey) && e.target.closest('.cm-lk-link');
        if (words) {
          const url = linkAt(view.state, view.posAtDOM(words));
          if (!url) return false;
          e.preventDefault();
          window.open(url, '_blank', 'noopener,noreferrer');
          return true;
        }
        return false;
      },
      click(e, view) {
        // A page that isn't being edited opens its links with a plain click
        const link = e.button === 0 && !view.state.facet(EditorView.editable) && e.target instanceof Element ? e.target.closest('.cm-lk-link') : null;
        const url = link && linkAt(view.state, view.posAtDOM(link));
        if (url) {
          e.preventDefault();
          window.open(url, '_blank', 'noopener,noreferrer');
          return true;
        }
        const words = e.button === 0 && view.state.selection.main.empty && e.target instanceof Element ? e.target.closest<HTMLElement>('.cm-lk-quoted[data-thread]') : null;
        const open = view.state.facet(liveOptions).openThread;
        if (!words || !open) return false;
        open(words.dataset.thread!);
        return false;
      },
    },
  },
);

/** The words of the highlight (`==words==`) at `pos`, outside code. */
export function highlightAt(state: EditorState, pos: number): { from: number; to: number } | undefined {
  const l = state.doc.lineAt(pos);
  for (const m of l.text.matchAll(MARKS_AT)) {
    const w = m.indices!.groups!.words!;
    if (pos >= l.from + m.index && pos <= l.from + m.index + m[0].length) return { from: l.from + w[0], to: l.from + w[1] };
  }
  return undefined;
}

/** The web address of the link at `pos`. */
export function linkAt(state: EditorState, pos: number): string | undefined {
  for (let n: Node | null = syntaxTree(state).resolveInner(pos, 1); n; n = n.parent) {
    if (n.name === 'URL') return webAddress(state.sliceDoc(n.from, n.to));
    if (n.name === 'Link' || n.name === 'Autolink') {
      const url = n.getChild('URL');
      return url ? webAddress(state.sliceDoc(url.from, url.to)) : undefined;
    }
  }
  return undefined;
}

const webAddress = (url: string) => (/^https?:\/\//i.test(url) ? url : /^www\./i.test(url) ? `https://${url}` : /^mailto:/i.test(url) ? url : undefined);

/** Colours for code in code blocks and faint marks; the formatting itself comes from the decorations. */
const liveHighlight = HighlightStyle.define([
  { tag: [t.processingInstruction, t.meta, t.contentSeparator], color: 'var(--faint)' },
  { tag: t.quote, color: 'var(--muted)' },
  { tag: [t.keyword, t.operatorKeyword], color: 'var(--syntax)' },
  { tag: [t.string, t.special(t.string)], color: 'var(--success)' },
  { tag: [t.number, t.bool, t.atom], color: 'var(--warning)' },
  { tag: t.comment, color: 'var(--faint)', fontStyle: 'italic' },
]);

/** Everything the live preview adds to a note's editor (with `markdownSyntax`). */
export const livePreview = (opts: LiveOptions = {}): Extension => [
  liveFields(opts),
  tableView,
  quoted,
  blocks,
  inline,
  events,
  syntaxHighlighting(liveHighlight),
  EditorView.editorAttributes.of({ class: 'lk-live' }),
];
