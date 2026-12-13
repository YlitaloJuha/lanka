// A quiet hint beside the line being written: `/` for blocks, and (with a mouse) right-click for formatting. It shows
// only where it fits: on one line right of the words, or on two beside the note's last line, with nothing under it; in
// an empty note too narrow for it beside the placeholder, under the placeholder.

import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { MouseRight } from 'lucide-react';
import { completionStatus } from '@codemirror/autocomplete';
import type { EditorView } from '@codemirror/view';
import { CONTENT_BOTTOM } from './theme.ts';

/** The cursor's row, in the editor's own pixels: where it is, and the room right of its words. */
export interface HintRow {
  top: number;
  height: number;
  right: number;
  room: number;
  /** The whole line's width, for an empty note's hint under its placeholder. */
  full: number;
  last: boolean;
  empty: boolean;
}

/** Room kept between the words and the hint. */
const GAP = 16;

/** Where the hint can go now; undefined when it shouldn't show (a selection, a list open, the format bar, no focus). */
export function hintRow(view: EditorView, busy: boolean): HintRow | undefined {
  const sel = view.state.selection.main;
  if (busy || !sel.empty || !view.hasFocus || completionStatus(view.state)) return undefined;
  const line = view.state.doc.lineAt(sel.head);
  const end = view.coordsAtPos(line.to, -1) ?? view.coordsAtPos(line.to, 1);
  if (!end) return undefined;
  const box = view.dom.getBoundingClientRect();
  const content = view.contentDOM.getBoundingClientRect();
  const words = view.state.doc.length ? end.right : (view.contentDOM.querySelector('.cm-placeholder')?.getBoundingClientRect().right ?? end.right);
  const line0 = getComputedStyle(view.contentDOM.querySelector('.cm-line') ?? view.contentDOM);
  const [padLeft, padRight] = [parseFloat(line0.paddingLeft) || 0, parseFloat(line0.paddingRight) || 0];
  const edge = content.right - padRight * view.scaleX;
  return {
    top: (end.top - box.top) / view.scaleY,
    height: (end.bottom - end.top) / view.scaleY,
    right: (box.right - edge) / view.scaleX,
    room: (edge - words) / view.scaleX - GAP,
    full: (edge - content.left) / view.scaleX - padLeft,
    last: line.number === view.state.doc.lines,
    empty: !view.state.doc.length,
  };
}

export const sameRow = (a: HintRow | undefined, b: HintRow | undefined) =>
  a === b || (!!a && !!b && Math.abs(a.top - b.top) < 0.5 && Math.abs(a.height - b.height) < 0.5 && Math.abs(a.right - b.right) < 0.5 && Math.abs(a.room - b.room) < 0.5 && Math.abs(a.full - b.full) < 0.5 && a.last === b.last && a.empty === b.empty);

export function AssistHint({ view, row }: { view: EditorView; row: HintRow }) {
  const el = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const e = el.current;
    if (!e) return;
    const lineHeight = parseFloat(getComputedStyle(e).lineHeight) || e.offsetHeight;
    const place = (width: number) => {
      e.style.maxWidth = `${Math.max(0, width)}px`;
      // Its phrases don't break: one wider than the room spills sideways, so that doesn't fit
      return { lines: Math.round(e.offsetHeight / lineHeight), spills: e.scrollWidth > e.clientWidth + 1 };
    };
    let at = place(row.room);
    const beside = row.room > 0 && !at.spills && (at.lines === 1 || (at.lines === 2 && row.last));
    let under = false;
    if (!beside && row.empty) {
      at = place(row.full);
      under = !at.spills;
    }
    e.style.top = `${under ? row.top + row.height : row.top + (row.height - lineHeight) / 2}px`;
    e.style.visibility = beside || under ? '' : 'hidden';
    // Room under the note's last line for what hangs below it
    const below = under ? e.offsetHeight : beside && at.lines === 2 ? lineHeight : 0;
    view.contentDOM.style.paddingBottom = below ? `${CONTENT_BOTTOM + below}px` : '';
  }, [row, view]);
  useLayoutEffect(
    () => () => {
      view.contentDOM.style.paddingBottom = '';
    },
    [view],
  );
  return createPortal(
    <div ref={el} className="lk-assist-hint" aria-hidden style={{ right: row.right, visibility: 'hidden' }}>
      <span>
        Use <span className="lk-assist-key">/</span> for blocks
      </span>
      {' '}
      <span>
        and right-click selected text
        <MouseRight size={13} aria-hidden />
      </span>
    </div>,
    view.dom,
  );
}
