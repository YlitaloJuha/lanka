// A table's row and column controls: the grips and "+" edges over the table being edited (from tables.ts's
// `showTools`), and the menu a grip, a right-click or Shift+F10 opens.

import { useLayoutEffect, useRef, useState, type ComponentType } from 'react';
import { createPortal } from 'react-dom';
import type { EditorView } from '@codemirror/view';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BetweenHorizontalEnd,
  BetweenHorizontalStart,
  BetweenVerticalEnd,
  BetweenVerticalStart,
  Check,
  GripHorizontal,
  GripVertical,
  Plus,
  Trash2,
} from 'lucide-react';
import type { ColumnAlign, TableEdit } from '@lanka/core';
import { intent } from '../motion.ts';
import { useMenuKeys, usePopover } from '../ui/usePopover.ts';
import { holdTools, releaseTools, runTableEdit, tableAt, type TableMenuAt, type TableToolsAt } from './tables.ts';

type Icon = ComponentType<{ size?: number; 'aria-hidden'?: boolean }>;

const columnName = (at: { col: number; header: string }) => (at.header.trim() ? `column “${at.header.trim()}”` : `column ${at.col + 1}`);
const rowName = (row: number) => (row === 0 ? 'header row' : `row ${row}`);

/** The grips beside the row and above the column under the pointer (or the caret), and "+" along the right and bottom edges. */
export function TableTools({ view, at, openMenu }: { view: EditorView; at: TableToolsAt; openMenu(m: TableMenuAt): void }) {
  const { box, rowBox, colBox } = at;
  const open = (kind: 'row' | 'col', el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    openMenu({ table: at.table, row: at.row, col: at.col, kind, x: r.left, y: r.bottom + 4 });
  };
  const grip = (kind: 'row' | 'col') => {
    const label = kind === 'row' ? `${rowName(at.row)} options` : `${columnName(at)} options`;
    return {
      type: 'button' as const,
      tabIndex: -1,
      'aria-label': label[0]!.toUpperCase() + label.slice(1),
      title: kind === 'row' ? 'Row options' : 'Column options',
      'aria-haspopup': 'menu' as const,
      onMouseDown: (e: React.MouseEvent) => e.preventDefault(),
      onClick: (e: React.MouseEvent<HTMLButtonElement>) => open(kind, e.currentTarget),
    };
  };
  return createPortal(
    <div className="lk-table-tools" onMouseEnter={() => holdTools(view)} onMouseLeave={(e) => !(e.relatedTarget instanceof Node && view.contentDOM.contains(e.relatedTarget)) && releaseTools(view)}>
      <button className="lk-table-grip is-row" style={{ left: box.left + 1, top: rowBox.top + rowBox.height / 2 - 10 }} {...grip('row')}>
        <GripVertical size={12} aria-hidden />
      </button>
      <button className="lk-table-grip is-col" style={{ left: colBox.left + colBox.width / 2 - 10, top: box.top - 6 }} {...grip('col')}>
        <GripHorizontal size={12} aria-hidden />
      </button>
      <button
        type="button"
        tabIndex={-1}
        className="lk-table-add is-col"
        aria-label="Add a column"
        title="Add a column"
        style={{ left: box.left + box.width + 3, top: box.top, height: box.height }}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => runTableEdit(view, at.table, { op: 'insertColumn', at: at.cols }, { row: 0, col: at.cols, at: 'start' })}
        {...intent('create')}
      >
        <Plus size={12} aria-hidden />
      </button>
      <button
        type="button"
        tabIndex={-1}
        className="lk-table-add is-row"
        aria-label="Add a row"
        title="Add a row"
        style={{ left: box.left + 14, top: box.top + box.height + 3, width: box.width - 14 }}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => runTableEdit(view, at.table, { op: 'insertRow', at: at.rows }, { row: at.rows, col: 0, at: 'start' })}
        {...intent('create')}
      >
        <Plus size={12} aria-hidden />
      </button>
    </div>,
    view.dom,
  );
}

const ALIGNS: { align: ColumnAlign; label: string; icon: Icon }[] = [
  { align: 'left', label: 'Align left', icon: AlignLeft },
  { align: 'center', label: 'Align centre', icon: AlignCenter },
  { align: 'right', label: 'Align right', icon: AlignRight },
];

const stayOpen = () => {};

/** A row's, a column's, or a cell's (both) controls. */
export function TableMenu({ view, at, close }: { view: EditorView; at: TableMenuAt; close(): void }) {
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ top: at.y, left: at.x });
  usePopover(true, (open) => !open && leave(), box);
  useMenuKeys(box, true, stayOpen);
  useLayoutEffect(() => {
    const { offsetWidth, offsetHeight } = box.current!;
    setPos({ top: Math.max(8, Math.min(at.y, innerHeight - offsetHeight - 8)), left: Math.max(8, Math.min(at.x, innerWidth - offsetWidth - 8)) });
  }, [at.x, at.y]);
  const leave = () => {
    close();
    view.focus();
  };
  const table = tableAt(view.state, at.table);
  if (!table) return null;
  const { row, col } = at;
  const rows = table.rows.length;
  const cols = table.cols;
  const align = table.aligns[col] ?? 'none';
  const run = (edit: TableEdit, focus: { row: number; col: number; at?: 'start' | 'end' }) => {
    close();
    if (!runTableEdit(view, table.from, edit, focus)) view.focus();
  };
  const item = (label: string, icon: Icon, act: () => void, opts: { disabled?: boolean; danger?: boolean } = {}) => {
    const Glyph = icon;
    return (
      <button key={label} type="button" className={`menu-item${opts.danger ? ' danger' : ''}`} role="menuitem" disabled={opts.disabled} onMouseDown={(e) => e.preventDefault()} onClick={act}>
        <Glyph size={15} aria-hidden />
        <span>{label}</span>
      </button>
    );
  };
  const rowItems = (
    <>
      {row > 0 && item('Insert row above', BetweenHorizontalStart, () => run({ op: 'insertRow', at: row }, { row, col, at: 'start' }))}
      {item('Insert row below', BetweenHorizontalEnd, () => run({ op: 'insertRow', at: row + 1 }, { row: row + 1, col, at: 'start' }))}
      {row > 0 && item('Move row up', ArrowUp, () => run({ op: 'moveRow', row, to: row - 1 }, { row: row - 1, col }), { disabled: row < 2 })}
      {row > 0 && item('Move row down', ArrowDown, () => run({ op: 'moveRow', row, to: row + 1 }, { row: row + 1, col }), { disabled: row >= rows - 1 })}
      {row > 0 && item('Delete row', Trash2, () => run({ op: 'deleteRow', row }, { row: Math.min(row, rows - 2), col }), { danger: true })}
    </>
  );
  const colItems = (
    <>
      {item('Insert column left', BetweenVerticalStart, () => run({ op: 'insertColumn', at: col }, { row, col, at: 'start' }))}
      {item('Insert column right', BetweenVerticalEnd, () => run({ op: 'insertColumn', at: col + 1 }, { row, col: col + 1, at: 'start' }))}
      {item('Move column left', ArrowLeft, () => run({ op: 'moveColumn', col, to: col - 1 }, { row, col: col - 1 }), { disabled: col < 1 })}
      {item('Move column right', ArrowRight, () => run({ op: 'moveColumn', col, to: col + 1 }, { row, col: col + 1 }), { disabled: col >= cols - 1 })}
      <div className="menu-sep" />
      {ALIGNS.map((a) => {
        const on = align === a.align || (a.align === 'left' && align === 'none');
        const Glyph = a.icon;
        return (
          <button
            key={a.align}
            type="button"
            className="menu-item"
            role="menuitemradio"
            aria-checked={on}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => run({ op: 'align', col, align: a.align }, { row, col })}
          >
            <Glyph size={15} aria-hidden />
            <span>{a.label}</span>
            <Check size={14} className="menu-check" aria-hidden />
          </button>
        );
      })}
      <div className="menu-sep" />
      {item('Delete column', Trash2, () => run({ op: 'deleteColumn', col }, { row, col: Math.min(col, cols - 2) }), { disabled: cols < 2, danger: true })}
    </>
  );
  const name = at.kind === 'row' ? rowName(row) : at.kind === 'col' ? columnName({ col, header: table.rows[0]!.cells[col] ? view.state.sliceDoc(table.rows[0]!.cells[col]!.start, table.rows[0]!.cells[col]!.end) : '' }) : 'table cell';
  return createPortal(
    <div ref={box} className="menu lk-table-menu" role="menu" aria-label={name[0]!.toUpperCase() + name.slice(1)} style={{ top: pos.top, left: pos.left }} onContextMenu={(e) => e.preventDefault()}>
      {at.kind === 'cell' && <div className="menu-group">Row</div>}
      {at.kind !== 'col' && rowItems}
      {at.kind === 'cell' && <div className="menu-sep" />}
      {at.kind === 'cell' && <div className="menu-group">Column</div>}
      {at.kind !== 'row' && colItems}
    </div>,
    document.body,
  );
}
