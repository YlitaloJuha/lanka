import { EditorView } from '@codemirror/view';

/** Room under a note's last line while it's edited. */
export const CONTENT_BOTTOM = 14;

export const editorTheme = EditorView.theme({
  '&': {
    fontSize: 'var(--text-note)',
    background: 'transparent',
  },
  '&.cm-focused': {
    outline: 'none',
  },
  '.cm-scroller': {
    fontFamily: 'var(--font)',
    lineHeight: '1.6',
  },
  '.cm-content': {
    padding: `4px 0 ${CONTENT_BOTTOM}px`,
    caretColor: 'var(--accent)',
  },
  '.cm-line': {
    padding: '0 14px',
  },
  '.cm-cursor, .cm-dropCursor': {
    borderLeftColor: 'var(--accent)',
    borderLeftWidth: '2px',
  },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': {
    background: 'color-mix(in srgb, var(--accent) 22%, transparent) !important',
  },
  '.cm-placeholder': {
    color: 'var(--faint)',
  },
  // The hint beside the line being written (AssistHint.tsx): faint, small, never in the way of a click
  '.lk-assist-hint': {
    position: 'absolute',
    zIndex: '1',
    textAlign: 'right',
    color: 'var(--faint)',
    fontFamily: 'var(--font)',
    fontSize: 'var(--text-small)',
    lineHeight: '16px',
    pointerEvents: 'none',
    userSelect: 'none',
  },
  '.lk-assist-hint > span': {
    whiteSpace: 'nowrap',
  },
  '.lk-assist-hint svg': {
    marginLeft: '4px',
    verticalAlign: '-2px',
  },
  '.lk-assist-key': {
    fontFamily: 'var(--mono)',
  },
  // A task's box takes a click (assist.ts)
  '.cm-lk-task': {
    fontFamily: 'var(--mono)',
    fontSize: '0.88em',
    color: 'var(--accent)',
    cursor: 'pointer',
    borderRadius: 'var(--radius-sm)',
  },
  '.cm-lk-task:hover': {
    background: 'var(--hover)',
  },
  // Tooltips and the completion list: the shared menu look (lines, corners, rows, the selected row)
  '.cm-tooltip': {
    border: '1px solid var(--line)',
    borderRadius: 'var(--radius)',
    background: 'var(--elevated)',
    boxShadow: 'var(--shadow-lg)',
    color: 'var(--fg-2)',
    fontFamily: 'var(--font)',
    fontSize: 'var(--text)',
    overflow: 'hidden',
  },
  // As specific as CodeMirror's own rule, which sets a monospace font
  '.cm-tooltip.cm-tooltip-autocomplete > ul': {
    fontFamily: 'var(--font)',
    boxSizing: 'border-box',
    // Six rows and half of the seventh, so a longer list shows it goes on
    maxHeight: 'calc(var(--control) * 6.5 + 4px)',
    padding: '4px',
  },
  '.cm-tooltip-autocomplete > ul > li': {
    display: 'flex',
    alignItems: 'center',
    minHeight: 'var(--control)',
    padding: '0 8px',
    borderRadius: 'var(--radius-sm)',
    lineHeight: '1.3',
  },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': {
    background: 'var(--row-selected)',
    color: 'var(--fg)',
  },
  '.cm-completionLabel': {
    color: 'var(--fg)',
  },
  '.cm-completionMatchedText': {
    color: 'var(--accent)',
    textDecoration: 'none',
    fontWeight: '600',
  },
  '.cm-completionDetail': {
    marginLeft: 'auto',
    paddingLeft: '12px',
    color: 'var(--muted)',
    fontSize: 'var(--text-small)',
    fontStyle: 'normal',
  },
  // The `/` menu shows the Markdown each row writes
  '.cm-lk-block .cm-completionDetail': {
    fontFamily: 'var(--mono)',
  },
  '.cm-tooltip.cm-completionInfo': {
    padding: '6px 10px',
    maxWidth: '320px',
    fontSize: 'var(--text-small)',
    lineHeight: '1.45',
  },
});
