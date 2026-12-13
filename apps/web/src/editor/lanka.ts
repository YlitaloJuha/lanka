// Lanka syntax in the editor: token styling and the `@` picker (and the `/` menu, from assist.ts, in the same list).

import { autocompletion, type Completion, type CompletionContext, type CompletionResult, type CompletionSource } from '@codemirror/autocomplete';
import { Decoration, EditorView, MatchDecorator, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { formatNumber } from '@lanka/core';

export interface EditorSyntax {
  variables(): ReadonlyMap<string, number>;
}

const mark = (cls: string) => Decoration.mark({ class: cls });

const TOKENS = /(?<math>!\((?:[^()\n]|\([^()\n]*\))*\))|(?<var>(?<![\p{L}\p{N}_@])@[\p{L}_][\p{L}\p{N}_]*)/gu;

const decorator = new MatchDecorator({
  regexp: TOKENS,
  decoration: (m) => mark(m.groups?.math ? 'cm-lk-math' : 'cm-lk-var'),
});

const tokenStyling = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = decorator.createDeco(view);
    }
    update(u: ViewUpdate) {
      this.decorations = decorator.updateDeco(u, this.decorations);
    }
  },
  { decorations: (v) => v.decorations },
);

const tokenTheme = EditorView.baseTheme({
  '.cm-lk-var': { padding: '0.05em 0.35em', color: 'var(--accent-strong)', background: 'var(--accent-soft)', borderRadius: '5px', fontWeight: '500' },
  '.cm-lk-math': { color: 'var(--syntax)' },
});

function variableSource(syntax: EditorSyntax) {
  return (ctx: CompletionContext): CompletionResult | null => {
    const word = ctx.matchBefore(/@[\p{L}_]?[\p{L}\p{N}_]*/u);
    if (!word) return null;
    const before = word.from > 0 ? ctx.state.sliceDoc(word.from - 1, word.from) : '';
    if (/[\p{L}\p{N}_@]/u.test(before)) return null;
    const options: Completion[] = [...syntax.variables()].map(([name, value]) => ({
      label: `@${name}`,
      detail: `= ${formatNumber(value)}`,
      type: 'variable',
    }));
    return options.length ? { from: word.from, options, validFor: /^@[\p{L}\p{N}_]*$/u } : null;
  };
}

/** Lanka syntax's colours in a page, edited or only shown. */
export const lankaTokens = [tokenStyling, tokenTheme];

/** The pickers: installed on every page (a page leaving its editing mode mustn't lose them mid-blur), offering only while `active`. */
export const lankaEditor = (syntax: EditorSyntax, more: CompletionSource[] = [], active: () => boolean = () => true) => [
  autocompletion({
    override: [variableSource(syntax), ...more].map((src): CompletionSource => (ctx) => (active() ? src(ctx) : null)),
    icons: false,
    optionClass: (c) => (c.type === 'lk-block' ? 'cm-lk-block' : ''),
    // Over a note on the canvas the wheel scrolls the list, not the canvas (React Flow's classes)
    tooltipClass: () => 'nowheel nopan nodrag',
  }),
];
