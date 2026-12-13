import { useEffect, useRef } from 'react';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { json, jsonParseLinter } from '@codemirror/lang-json';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { linter, lintGutter } from '@codemirror/lint';
import { EditorState } from '@codemirror/state';
import { EditorView, keymap, lineNumbers } from '@codemirror/view';
import { tags as t } from '@lezer/highlight';
import { editorTheme } from './theme.ts';

const jsonHighlight = HighlightStyle.define([
  { tag: t.propertyName, color: 'var(--accent)' },
  { tag: t.string, color: 'var(--success)' },
  { tag: [t.number, t.bool, t.null], color: 'var(--warning)' },
  { tag: [t.brace, t.squareBracket, t.separator], color: 'var(--muted)' },
]);

const jsonTheme = EditorView.theme({
  '&': { height: '100%' },
  '.cm-scroller': { fontFamily: 'var(--mono)', fontSize: 'var(--text-small)', lineHeight: '1.55' },
  '.cm-gutters': { background: 'transparent', border: 'none', color: 'var(--faint)' },
  '.cm-line': { padding: '0 10px' },
  '.cm-content': { boxShadow: 'none' },
});

/** Offset of a JSON.parse error, from V8's message. */
function errorOffset(message: string, text: string): number | undefined {
  const pos = /at position (\d+)/.exec(message);
  if (pos) return Math.min(Number(pos[1]), text.length);
  const lc = /\(line (\d+) column (\d+)\)/.exec(message);
  if (!lc) return undefined;
  const lines = text.split('\n').slice(0, Number(lc[1]) - 1);
  return Math.min(lines.reduce((n, l) => n + l.length + 1, 0) + Number(lc[2]) - 1, text.length);
}

/** CodeMirror for canvas.json; JSON errors are marked as you type and the cursor starts at the first one. */
export function JsonEditor({ value, onChange }: { value: string; onChange(text: string): void }) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView>(null);
  const change = useRef(onChange);
  change.current = onChange;
  const initial = useRef(value);

  useEffect(() => {
    const doc = initial.current;
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc,
        extensions: [
          lineNumbers(),
          history(),
          keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
          json(),
          linter(jsonParseLinter(), { delay: 250 }),
          lintGutter(),
          syntaxHighlighting(jsonHighlight),
          editorTheme,
          jsonTheme,
          EditorView.updateListener.of((u) => u.docChanged && change.current(u.state.doc.toString())),
        ],
      }),
    });
    view.current = v;
    try {
      JSON.parse(doc);
    } catch (e) {
      const at = errorOffset((e as Error).message, doc);
      if (at !== undefined) v.dispatch({ selection: { anchor: at }, scrollIntoView: true });
    }
    v.focus();
    return () => {
      v.destroy();
      view.current = null;
    };
  }, []);

  // Replacements from outside, e.g. "Give it a new id"
  useEffect(() => {
    const v = view.current;
    if (v && v.state.doc.toString() !== value) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } });
  }, [value]);

  return <div ref={host} className="json-editor" />;
}
