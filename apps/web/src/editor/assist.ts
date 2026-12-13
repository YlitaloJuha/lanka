// The Markdown assistant in a note's editor: the `/` menu, writing keys, lists that continue, nest and renumber, tasks
// ticked by a click or ⌘Enter, typed pairs and pasted links around a selection. The text stays plain Markdown.

import type { CompletionContext, CompletionResult } from '@codemirror/autocomplete';
import { deleteMarkupBackward, insertNewlineContinueMarkupCommand } from '@codemirror/lang-markdown';
import { syntaxTree } from '@codemirror/language';
import { EditorSelection, Prec, RangeSetBuilder, type EditorState, type Extension } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, keymap, type Command, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import {
  FLOWCHART_TEMPLATE,
  findBlocks,
  indentItems,
  insertBlock,
  linesKind,
  linkWords,
  mapPos,
  styleCaret,
  styleWords,
  textChanges,
  tickTasks,
  toggleLines,
  webUrl,
  type BlockId,
  type LineKind,
  type WordStyle,
} from '@lanka/core';

export const MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const MOD = MAC ? '⌘' : 'Ctrl+';

/** The note's new Markdown as small changes, so the selection stays on its words (or goes where `select` says). */
export function applyText(view: EditorView, next: string, select?: { anchor: number; head: number }, userEvent = 'input.format') {
  const changes = textChanges(view.state.doc.toString(), next);
  if (!changes.length && !select) return;
  const main = view.state.selection.main;
  const selection = select
    ? EditorSelection.single(select.anchor, select.head)
    : main.empty
      ? EditorSelection.cursor(mapPos(changes, main.head, 1))
      : EditorSelection.single(mapPos(changes, main.anchor, main.anchor < main.head ? 1 : -1), mapPos(changes, main.head, main.head > main.anchor ? -1 : 1));
  view.dispatch({ changes, selection, userEvent, scrollIntoView: true });
}

const text = (view: EditorView) => view.state.doc.toString();

// --- Commands: the keys and the format bar ---

export const styleCommand =
  (style: WordStyle): Command =>
  (view) => {
    const { from, to, empty } = view.state.selection.main;
    if (!empty) applyText(view, styleWords(text(view), from, to, style));
    else {
      const r = styleCaret(text(view), from, style);
      applyText(view, r.md, { anchor: r.at, head: r.at });
    }
    return true;
  };

export const linesCommand =
  (kind: LineKind): Command =>
  (view) => {
    const { from, to } = view.state.selection.main;
    applyText(view, toggleLines(text(view), from, to, kind));
    return true;
  };

/** A heading (level 2) on the lines, or none when they are one. */
export const headingCommand: Command = (view) => {
  const { from, to } = view.state.selection.main;
  const now = linesKind(text(view), from, to);
  return linesCommand(now === 'h1' || now === 'h2' || now === 'h3' ? now : 'h2')(view);
};

const tickCommand: Command = (view) => {
  const { from, to } = view.state.selection.main;
  const next = tickTasks(text(view), from, to);
  if (next === undefined) return false;
  applyText(view, next);
  return true;
};

const nestCommand =
  (out: boolean): Command =>
  (view) => {
    const { from, to } = view.state.selection.main;
    const next = indentItems(text(view), from, to, out);
    if (next === undefined) return false;
    applyText(view, next);
    return true;
  };

/** Enter on an empty item at the list's outer level ends the list, with the blank line Markdown needs after it. */
const endList: Command = (view) => {
  const { state } = view;
  const sel = state.selection.main;
  if (!sel.empty) return false;
  const line = state.doc.lineAt(sel.head);
  if (sel.head !== line.to || line.number === 1 || !/^(?:[-*+](?:[ \t]+\[[ xX]\])?|\d{1,9}[.)])[ \t]*$/.test(line.text)) return false;
  if (!state.doc.line(line.number - 1).text.trim()) return false;
  view.dispatch({ changes: { from: line.from, to: line.to, insert: state.lineBreak }, selection: { anchor: line.from + 1 }, userEvent: 'input', scrollIntoView: true });
  return true;
};

export interface AssistOptions {
  /** The format bar: after a mouse selection, from Alt+F10 (focus in it), or ⌘K (its link box). */
  openBar(mode: 'tools' | 'link', focus: boolean): void;
  /** Picture in the `/` menu: a file chooser, when the note can take uploads. */
  pickPicture?: () => ((view: EditorView) => void) | undefined;
}

// --- Typed pairs and pasted links around a selection ---

const PAIRS: Record<string, string> = { '*': '*', _: '_', '`': '`', '~': '~', '=': '=', '[': ']', '(': ')', '"': '"' };

const wrapPairs = EditorView.inputHandler.of((view, from, to, typed) => {
  const close = PAIRS[typed];
  const main = view.state.selection.main;
  if (!close || main.empty || from !== main.from || to !== main.to || view.composing) return false;
  view.dispatch({
    ...view.state.changeByRange((r) => (r.empty ? { range: r } : { changes: [{ from: r.from, insert: typed }, { from: r.to, insert: close }], range: EditorSelection.range(r.from + 1, r.to + 1) })),
    userEvent: 'input.wrap',
  });
  return true;
});

/** Where words aren't plain words: code, links, pictures, HTML. */
const NOT_WORDS = /^(?:InlineCode|FencedCode|CodeBlock|CodeText|CodeInfo|URL|Link|Image|Autolink|HTMLBlock|HTMLTag|CommentBlock|Comment)$/;

function inNonWords(state: EditorState, pos: number, side: -1 | 1) {
  for (let n: { name: string; parent: unknown } | null = syntaxTree(state).resolveInner(pos, side); n; n = n.parent as typeof n) if (NOT_WORDS.test(n.name)) return true;
  return false;
}

const pasteLink = EditorView.domEventHandlers({
  paste(event, view) {
    const main = view.state.selection.main;
    const data = event.clipboardData;
    const pasted = data?.getData('text/plain').trim() ?? '';
    if (main.empty || !pasted || /\s/.test(pasted) || data?.files.length) return false;
    const url = webUrl(pasted.startsWith('www.') ? `https://${pasted}` : pasted);
    const words = view.state.sliceDoc(main.from, main.to);
    if (!url || words.includes('\n') || webUrl(words.trim()) || inNonWords(view.state, main.from, 1) || inNonWords(view.state, main.to, -1)) return false;
    event.preventDefault();
    applyText(view, linkWords(text(view), main.from, main.to, url), undefined, 'input.paste');
    return true;
  },
});

// --- Tasks: the box takes a click ---

const taskBox = Decoration.mark({ class: 'cm-lk-task', attributes: { title: `Tick or untick (${MOD}Enter)` } });

const taskBoxes = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = this.find(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) this.decorations = this.find(u.view);
    }
    find(view: EditorView) {
      const b = new RangeSetBuilder<Decoration>();
      for (const { from, to } of view.visibleRanges) {
        syntaxTree(view.state).iterate({
          from,
          to,
          enter: (n) => {
            if (n.name === 'TaskMarker') b.add(n.from, n.to, taskBox);
          },
        });
      }
      return b.finish();
    }
  },
  {
    decorations: (v) => v.decorations,
    eventHandlers: {
      mousedown(e, view) {
        const box = e.button === 0 && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && e.target instanceof Element ? e.target.closest('.cm-lk-task') : null;
        if (!box) return false;
        const at = view.posAtDOM(box);
        const next = tickTasks(text(view), at, at);
        if (next === undefined) return false;
        e.preventDefault();
        applyText(view, next);
        return true;
      },
    },
  },
);

// --- The `/` menu ---

function putBlock(view: EditorView, id: BlockId, from: number, to: number, opts: AssistOptions) {
  if (id === 'picture') {
    const pick = opts.pickPicture?.();
    view.dispatch({ changes: { from, to }, userEvent: 'input.complete' });
    pick?.(view);
    return;
  }
  const r = insertBlock(text(view), from, to, id, FLOWCHART_TEMPLATE);
  applyText(view, r.md, { anchor: r.anchor, head: r.head }, 'input.complete');
}

/** A `/` at a line's start or after a space opens the blocks, filtered by the words typed after it. */
export function slashSource(opts: AssistOptions) {
  return (ctx: CompletionContext): CompletionResult | null => {
    const m = ctx.matchBefore(/(?:^|[ \t])\/(?:\p{L}[\p{L}\p{N} ]*)?$/u);
    if (!m) return null;
    const from = m.text.startsWith('/') ? m.from : m.from + 1;
    // Code, links and HTML keep their slashes
    if (inNonWords(ctx.state, from, -1)) return null;
    const blocks = findBlocks(ctx.state.sliceDoc(from + 1, ctx.pos)).filter((b) => b.id !== 'picture' || opts.pickPicture?.());
    if (!blocks.length) return null;
    return {
      from,
      filter: false,
      options: blocks.map((b) => ({ label: b.label, detail: b.syntax, type: 'lk-block', apply: (view, _c, f, t) => putBlock(view, b.id, f, t, opts) })),
    };
  };
}

// --- Everything together ---

export function markdownAssist(opts: AssistOptions): Extension {
  const linkKey: Command = (view) => {
    if (view.state.selection.main.empty) return false;
    opts.openBar('link', true);
    return true;
  };
  return [
    Prec.high(
      keymap.of([
        { key: 'Enter', run: endList },
        { key: 'Enter', run: insertNewlineContinueMarkupCommand({ nonTightLists: false }) },
        { key: 'Backspace', run: deleteMarkupBackward },
        { key: 'Mod-b', run: styleCommand('bold') },
        { key: 'Mod-i', run: styleCommand('italic') },
        { key: 'Mod-e', run: styleCommand('code') },
        { key: 'Mod-Shift-x', run: styleCommand('strike') },
        { key: 'Mod-k', run: linkKey },
        { key: 'Mod-Shift-7', run: linesCommand('number') },
        { key: 'Mod-Shift-8', run: linesCommand('bullet') },
        { key: 'Mod-Shift-9', run: linesCommand('task') },
        { key: 'Mod-Alt-1', run: linesCommand('h1') },
        { key: 'Mod-Alt-2', run: linesCommand('h2') },
        { key: 'Mod-Alt-3', run: linesCommand('h3') },
        { key: 'Mod-Enter', run: tickCommand },
        { key: 'Tab', run: nestCommand(false), shift: nestCommand(true) },
        { key: 'Alt-F10', run: () => (opts.openBar('tools', true), true) },
      ]),
    ),
    wrapPairs,
    pasteLink,
    taskBoxes,
  ];
}
