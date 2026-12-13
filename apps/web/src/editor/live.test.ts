import { describe, expect, it } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import { ensureSyntaxTree } from '@codemirror/language';
import type { Decoration, DecorationSet, WidgetType } from '@codemirror/view';
import { blockDecorations, inlineDecorations, liveFields, liveState, markdownSyntax, revealCarets, setLive, type LiveOptions } from './live.ts';
import { CalloutHead, ChipWidget, EmbedWidget, Embeds, ImageWidget, MathWidget, NoteLineWidget, RowWidget } from './live-widgets.ts';
import { tableDecorations, tableView } from './tables.ts';

/** A note as the live preview shows it. `caret` in `doc` is the caret (none: the note isn't being edited). */
function live(doc: string, opts: LiveOptions = {}, caret = '|') {
  const at = doc.indexOf(caret);
  const text = doc.replace(caret, '');
  let state = EditorState.create({ doc: text, selection: { anchor: Math.max(0, at) }, extensions: [markdownSyntax(), liveFields(opts), tableView] });
  state = state.update({ effects: setLive.of({ focus: at >= 0 }) }).state;
  ensureSyntaxTree(state, state.doc.length, 5000);
  state = state.update({}).state;
  const carets = revealCarets(state);
  return seen(state, [inlineDecorations(state, carets, [{ from: 0, to: state.doc.length }]), blockDecorations(state, carets), tableDecorations(state)]);
}

function seen(state: EditorState, sets: DecorationSet[]) {
  const hidden: { from: number; to: number; widget?: string }[] = [];
  const marks: string[] = [];
  const lines = new Map<number, string[]>();
  for (const set of sets) {
    for (let it = set.iter(); it.value; it.next()) {
      const d: Decoration = it.value;
      const spec = d.spec as { class?: string; line?: boolean; widget?: WidgetType };
      if (spec.line) {
        const n = state.doc.lineAt(it.from).number;
        lines.set(n, [...(lines.get(n) ?? []), ...(spec.class ?? '').split(' ')]);
      } else if (spec.widget && named(spec.widget) === 'rowmark') continue;
      else if (spec.widget || !spec.class) hidden.push({ from: it.from, to: it.to, widget: spec.widget && named(spec.widget) });
      else marks.push(`${state.sliceDoc(it.from, it.to)}=${spec.class}`);
    }
  }
  hidden.sort((a, b) => a.from - b.from || a.to - b.to);
  let text = '';
  let pos = 0;
  for (const h of hidden) {
    text += state.sliceDoc(pos, h.from) + (h.widget ? `⟨${h.widget}⟩` : '');
    pos = Math.max(pos, h.to);
  }
  text += state.sliceDoc(pos);
  return { text, marks, line: (n: number) => lines.get(n) ?? [] };
}

/** A widget as the tests read it. */
function named(w: WidgetType): string {
  if (w instanceof MathWidget) return w.r.error ? `${w.r.lhs} ⚠` : `${w.r.lhs} = ${w.r.value}`;
  if (w instanceof RowWidget) return `= ${w.r.output ?? w.r.error}`;
  if (w instanceof ImageWidget) return `img ${w.src}`;
  if (w instanceof CalloutHead) return `${w.kind}${w.label ? ' label' : ''}`;
  if (w instanceof EmbedWidget) return w.info.kind;
  if (w instanceof ChipWidget) return `chip ${w.info.refKey} ${w.info.bare ? 'bare' : w.info.text}`;
  if (w instanceof NoteLineWidget) return 'note';
  // Tables' hidden row marks (tables.ts)
  if (w.estimatedHeight === 0) return 'rowmark';
  return '?';
}

describe('the live preview', () => {
  it('shows formatted text with no marks when nobody edits it', () => {
    const v = live('# Title\nSome **bold**, *em*, `code`, ~~gone~~ and ~gone~.');
    expect(v.text).toBe('Title\nSome bold, em, code, gone and gone.');
    expect(v.line(1)).toContain('cm-lk-h1');
    expect(v.marks).toEqual(expect.arrayContaining(['**bold**=cm-lk-strong', '*em*=cm-lk-em', '`code`=cm-lk-code', '~~gone~~=cm-lk-strike', '~gone~=cm-lk-strike']));
  });

  it('shows the marks of the span under the caret only, also right beside it', () => {
    expect(live('Some **bo|ld** and *em*').text).toBe('Some **bold** and em');
    expect(live('Some **bold**| and *em*').text).toBe('Some **bold** and em');
    expect(live('Some **bold** a|nd *em*').text).toBe('Some bold and em');
    expect(live('***b|oth*** x').text).toBe('***both*** x');
  });

  it("shows a heading's marks on the caret's line only", () => {
    const v = live('# One\n## Tw|o');
    expect(v.text).toBe('One\n## Two');
    expect(v.line(2)).toContain('cm-lk-h2');
  });

  it('shows a link as its words until the caret is in it', () => {
    const v = live('See [Lanka](https://example.com "home") now');
    expect(v.text).toBe('See Lanka now');
    expect(v.marks).toContain('Lanka=cm-lk-link');
    expect(live('See [La|nka](https://example.com) now').text).toBe('See [Lanka](https://example.com) now');
    expect(live('Go to <https://example.com>').text).toBe('Go to https://example.com');
    expect(live('Go to https://example.com').marks).toContain('https://example.com=cm-lk-link');
    // Brackets without an address are words, as the formatted note shows them
    expect(live('See [this] and [that][ref]').text).toBe('See [this] and [that][ref]');
  });

  it('keeps list markers in the gutter: bullets, numbers, nesting', () => {
    const v = live('- one\n  - two\n1. three');
    expect(v.text).toBe('- one\n- two\n1. three');
    expect(v.line(1)).toEqual(expect.arrayContaining(['cm-lk-li', 'is-depth-1']));
    expect(v.line(2)).toEqual(expect.arrayContaining(['cm-lk-li', 'is-depth-2']));
    expect(v.marks).toEqual(expect.arrayContaining(['- =cm-lk-bullet', '1. =cm-lk-num']));
    // Inside the marker it is text again
    expect(live('-| one').marks).toContain('- =cm-lk-bullet is-shown');
    expect(live('- one|').marks).toContain('- =cm-lk-bullet');
    expect(live('  |- two').text).toBe('  - two');
  });

  it('draws task boxes, ticked or not', () => {
    const v = live('- [ ] buy\n- [x] sold');
    expect(v.marks).toEqual(expect.arrayContaining(['- [ ] =cm-lk-taskmark', '- [x] =cm-lk-taskmark is-done']));
    expect(live('- [|x] sold').marks).toContain('- [x] =cm-lk-taskmark is-done is-shown');
  });

  it("hides quote marks off the caret's line", () => {
    const v = live('> quoted\n> mo|re');
    expect(v.text).toBe('quoted\n> more');
    expect(v.line(1)).toContain('cm-lk-quote');
    expect(v.line(2)).toContain('cm-lk-quote');
  });

  it('hides code fences until the caret goes into the block', () => {
    const v = live('a\n```js\nlet x\nlet y\n```\nb');
    expect(v.text).toBe('a\nlet x\nlet y\nb');
    expect(v.line(3)).toEqual(expect.arrayContaining(['cm-lk-codeblock', 'is-first']));
    expect(v.line(4)).toEqual(expect.arrayContaining(['cm-lk-codeblock', 'is-last']));
    const w = live('a\n```js\nlet |x\n```\nb');
    expect(w.text).toBe('a\n```js\nlet x\n```\nb');
    expect(w.line(2)).toEqual(expect.arrayContaining(['cm-lk-codeblock', 'is-first', 'is-fence']));
    // An unclosed fence and an empty one keep their lines
    expect(live('```\nopen').text).toBe('open');
    expect(live('```\n```').text).toBe('```\n```');
  });

  it('keeps indented text as text (Lanka has no indented code)', () => {
    expect(live('Para\n\n    four spaces').line(3)).not.toContain('cm-lk-codeblock');
  });

  it('hides escapes and draws rules', () => {
    expect(live('\\*not em\\*').text).toBe('*not em*');
    expect(live('a\n\n---\n\nb').line(3)).toContain('cm-lk-hr');
    expect(live('a\n\n--|-\n\nb').line(3)).not.toContain('cm-lk-hr');
  });

  it('reveals nothing for a selection, while the pointer is down, or without focus', () => {
    let state = EditorState.create({ doc: 'a **b** c', extensions: [markdownSyntax(), liveState] });
    state = state.update({ effects: setLive.of({ focus: true }), selection: EditorSelection.cursor(4) }).state;
    expect(revealCarets(state)).toEqual([4]);
    expect(revealCarets(state.update({ selection: EditorSelection.range(2, 6) }).state)).toEqual([]);
    expect(revealCarets(state.update({ effects: setLive.of({ pointer: true }) }).state)).toEqual([]);
    expect(revealCarets(state.update({ effects: setLive.of({ focus: false }) }).state)).toEqual([]);
  });

  it('draws highlights, their marks shown while the caret is in them, not in code', () => {
    const v = live('a ==hot== b ==pink:cool== `==no==`');
    expect(v.text).toBe('a hot b cool ==no==');
    expect(v.marks).toEqual(expect.arrayContaining(['hot=cm-lk-marked is-yellow', 'cool=cm-lk-marked is-pink']));
    expect(v.marks.filter((m) => m.includes('marked'))).toHaveLength(2);
    expect(live('a ==h|ot== b').text).toBe('a ==hot== b');
  });

  it('shows computed values in place of their math, and rows their results', () => {
    const v = live('total !(2+3) here\n@a = 4\n@a * 2');
    expect(v.text).toBe('total ⟨2+3 = 5⟩ here\n@a = 4\n@a * 2⟨= 8⟩');
    const w = live('total !(2|+3) here');
    expect(w.text).toBe('total !(2+3) here');
    expect(w.marks).toContain('!(2+3)=cm-lk-math-src');
    // The page sees what comes before it, and math's stars aren't emphasis
    expect(live('!(a*b*2)', { scope: () => new Map([['a', 2], ['b', 3]]) }).text).toBe('⟨a*b*2 = 12⟩');
  });

  it('draws pictures until the caret is in them', () => {
    expect(live('See ![a cat](cat.png) here').text).toBe('See ⟨img cat.png⟩ here');
    expect(live('See ![a cat](cat.png) here', { pictureUrl: (u) => `/files/${u}` }).text).toBe('See ⟨img /files/cat.png⟩ here');
    expect(live('![x](https://example.com/a.png)').text).toBe(`⟨img /api/image?u=${encodeURIComponent('https://example.com/a.png')}⟩`);
    expect(live('![x](javascript:alert(1))').text).toBe('![x](javascript:alert(1))');
    expect(live('See ![a c|at](cat.png) here').text).toBe('See ![a cat](cat.png) here');
  });

  it('draws callouts with their icon, the label when they have no title', () => {
    const v = live('> [!warning] Careful\n> body');
    expect(v.text).toBe('⟨warning⟩Careful\nbody');
    expect(v.line(1)).toEqual(expect.arrayContaining(['cm-lk-callout', 'is-warning', 'is-head']));
    expect(v.line(2)).toEqual(expect.arrayContaining(['cm-lk-callout', 'is-tail']));
    expect(v.line(1)).not.toContain('cm-lk-quote');
    expect(live('> [!danger]\n> body').text).toBe('⟨caution label⟩\nbody');
    expect(live('> [!tip] Hi|\n> body').text).toBe('> [!tip] Hi\nbody');
  });

  it('draws a table as rows of cells over its Markdown, its pipes and delimiter hidden, with the caret in it too', () => {
    const table = '| a | b |\n|---|--:|\n| 1 | **2** |';
    for (const doc of [`${table}\n\nafter`, `| a‸ | b |\n|---|--:|\n| 1 | **2** |\n\nafter`]) {
      const v = live(doc, {}, '‸');
      expect(v.text).toBe(' a  b \n 1  2 \n\nafter');
      expect(v.line(1)).toEqual(expect.arrayContaining(['cm-lk-tr', 'is-head']));
      expect(v.line(3)).toEqual(expect.arrayContaining(['cm-lk-tr', 'is-last']));
      expect(v.marks).toEqual(expect.arrayContaining([' a =cm-lk-td is-first', ' b =cm-lk-td is-end is-right']));
    }
  });

  it("draws the note's flowcharts and sequence diagrams when it can, their text once the caret goes in", () => {
    const embeds = new Embeds();
    const doc = 'a\n```mermaid\nflowchart LR\nA-->B\n```\n{ x -> y }\nb';
    expect(live(doc, { embeds }).text).toBe('a\n⟨diagram⟩\n⟨diagram⟩\nb');
    expect(live(doc.replace('A-->B', 'A-|->B'), { embeds }).text).toBe('a\n```mermaid\nflowchart LR\nA-->B\n```\n⟨diagram⟩\nb');
    // Sequence diagrams draw too; other Mermaid diagrams stay text, and without a note to draw them flowcharts are code
    expect(live('```mermaid\nsequenceDiagram\nA->>B: hi\n```\nb', { embeds }).text).toBe('⟨diagram⟩\nb');
    expect(live('```mermaid\nclassDiagram\nclass Animal\n```\nb', { embeds }).text).toBe('classDiagram\nclass Animal⟨note⟩\nb');
    expect(live('```mermaid\nflowchart LR\nA-->B\n```\nb').text).toBe('flowchart LR\nA-->B\nb');
  });

  it('draws links into the linked repo as chips, the link once the caret is in it', () => {
    const embeds = new Embeds();
    const repoRef = (url: string) => (/github\.com\/ann\/demo\/pull\/(\d+)$/.exec(url) ? `pr:${RegExp.$1}` : undefined);
    expect(live('See [the fix](https://github.com/ann/demo/pull/12) and https://github.com/ann/demo/pull/13.', { embeds, repoRef }).text).toBe('See ⟨chip pr:12 the fix⟩ and ⟨chip pr:13 bare⟩.');
    expect(live('See [the f|ix](https://github.com/ann/demo/pull/12).', { embeds, repoRef }).text).toBe('See [the fix](https://github.com/ann/demo/pull/12).');
    expect(live('See [elsewhere](https://example.com/x).', { embeds, repoRef }).text).toBe('See elsewhere.');
  });
});

describe('brackets', () => {
  it('a bare [words] keeps its brackets at full strength; Markdown marks stay faint', async () => {
    const { highlightTree, tagHighlighter, tags } = await import('@lezer/highlight');
    const doc = 'See [[Diagrams]] and **bold**';
    const state = EditorState.create({ doc, extensions: [markdownSyntax()] });
    const tree = ensureSyntaxTree(state, doc.length, 5000)!;
    const faint: string[] = [];
    highlightTree(tree, tagHighlighter([{ tag: tags.processingInstruction, class: 'faint' }]), (from, to) => faint.push(doc.slice(from, to)));
    expect(faint).toEqual(['**', '**']);
  });
});
