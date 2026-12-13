// Tables in the live preview, drawn over their own Markdown: each row line a table row, each cell's words in a table
// cell, the pipes and the delimiter line hidden. Typing in a cell is an ordinary edit of the page's text; keys move
// between cells, an edit can't break the pipes, an aligned table stays aligned, and the row and column controls
// (TableTools.tsx, TableMenu.tsx) change it through core `editTable`.

import { syntaxTree } from '@codemirror/language';
import { EditorSelection, EditorState, Facet, Prec, RangeSet, RangeSetBuilder, StateEffect, StateField, Transaction, type Extension, type SelectionRange, type Range, type TransactionSpec } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType, keymap, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { ySyncAnnotation } from 'y-codemirror.next';
import { cellEdit, editTable, formatTable, isAlignedTable, tableAligns, tableChanges, tableLines, type ColumnAlign, type TableCell, type TableEdit } from '@lanka/core';

// --- Where the tables are ---

export interface TableRow {
  from: number;
  to: number;
  cells: TableCell[];
}

/** A table in the page: rows (0 the header) with their cells, positions in the page. */
export interface TableSpot {
  from: number;
  to: number;
  rows: TableRow[];
  aligns: ColumnAlign[];
  cols: number;
}

function findTables(state: EditorState): TableSpot[] {
  const out: TableSpot[] = [];
  const doc = state.doc;
  syntaxTree(state).iterate({
    enter: (ref) => {
      // A table in a quote stays its Markdown (its lines start with the quote's marks)
      if (ref.name !== 'Table') return /^(?:Paragraph|Blockquote|ATXHeading\d|SetextHeading\d|FencedCode|CodeBlock|HTMLBlock|CommentBlock)$/.test(ref.name) ? false : undefined;
      const from = doc.lineAt(ref.from).from;
      const end = ref.to > ref.from && doc.sliceString(ref.to - 1, ref.to) === '\n' ? ref.to - 1 : ref.to;
      const to = doc.lineAt(end).to;
      const text = doc.sliceString(from, to);
      const lines = tableLines(text);
      if (lines.length < 2 || !lines[1]!.delimiter) return false;
      const shift = (c: TableCell): TableCell => ({ from: c.from + from, to: c.to + from, start: c.start + from, end: c.end + from });
      const rows = lines.filter((l) => !l.delimiter).map((l) => ({ from: l.from + from, to: l.to + from, cells: l.cells.map(shift) }));
      out.push({ from, to, rows, aligns: tableAligns(text), cols: lines[0]!.cells.length });
      return false;
    },
  });
  return out;
}

export const tableSpots = StateField.define<TableSpot[]>({
  create: findTables,
  update: (v, tr) => (tr.docChanged || syntaxTree(tr.startState) !== syntaxTree(tr.state) ? findTables(tr.state) : v),
});

export interface CellAt {
  table: TableSpot;
  row: number;
  col: number;
}

/** The cell `pos` is in (its words, or the spaces and pipe around them). */
export function cellAt(state: EditorState, pos: number): CellAt | undefined {
  for (const table of state.field(tableSpots, false) ?? []) {
    if (pos < table.from || pos > table.to) continue;
    const row = table.rows.findIndex((r) => pos >= r.from && pos <= r.to);
    if (row < 0) return undefined;
    const cells = table.rows[row]!.cells;
    let col = cells.findIndex((c) => pos >= c.start && pos <= c.end);
    if (col < 0) col = cells.findIndex((c) => pos >= c.from && pos <= c.to);
    if (col < 0) col = pos < (cells[0]?.from ?? 0) ? 0 : cells.length - 1;
    return { table, row, col: Math.max(0, col) };
  }
  return undefined;
}

/** Where the caret goes in a cell: after its words (`end`) or before them, inside the spaces of an empty one. */
const caretIn = (c: TableCell, at: 'start' | 'end') => (at === 'start' ? c.start : c.end);

/**
 * The caret's place and side in a cell. A cell of spaces only keeps to them (end, side -1): before its pipe, side 1
 * would lie at the hidden pipe, and the browser puts the caret in the next cell.
 */
export function cellCaret(c: TableCell, at: 'start' | 'end'): { pos: number; assoc: -1 | 1 } {
  const spaces = c.from < c.to && c.start === c.end;
  return at === 'start' && !spaces ? { pos: c.start, assoc: 1 } : { pos: c.end, assoc: -1 };
}

// --- How they're drawn ---

class EmptyCell extends WidgetType {
  cls: string;
  row: number;
  col: number;
  constructor(cls: string, row: number, col: number) {
    super();
    this.cls = cls;
    this.row = row;
    this.col = col;
  }
  eq(o: EmptyCell) {
    return o.cls === this.cls && o.row === this.row && o.col === this.col;
  }
  toDOM() {
    const td = document.createElement('span');
    td.className = this.cls;
    td.dataset.row = String(this.row);
    td.dataset.col = String(this.col);
    td.append('​');
    return td;
  }
  ignoreEvent() {
    return false;
  }
}

/** Before each row, nothing to see: a block CodeMirror counts in its heights, drawn again (`gen`) to have the row measured again. */
class RowMark extends WidgetType {
  gen: number;
  constructor(gen: number) {
    super();
    this.gen = gen;
  }
  eq(o: RowMark) {
    return o.gen === this.gen;
  }
  toDOM() {
    const d = document.createElement('div');
    d.className = 'cm-lk-rowmark';
    return d;
  }
  get estimatedHeight() {
    return 0;
  }
}

const ALIGN_CLASS: Record<ColumnAlign, string> = { none: '', left: '', center: ' is-center', right: ' is-right' };
const hidden = Decoration.replace({});

interface Drawn {
  deco: DecorationSet;
  /** Bumped to draw the rows again, so CodeMirror measures them again. */
  gen: number;
  /** What the caret steps over: pipes, padding, the delimiter line. */
  atomic: RangeSet<Decoration>;
}

function drawTables(state: EditorState, gen = 0): Drawn {
  const deco: Range<Decoration>[] = [];
  const atomic = new RangeSetBuilder<Decoration>();
  const hide = (from: number, to: number) => {
    if (to <= from) return;
    deco.push(hidden.range(from, to));
    atomic.add(from, to, hidden);
  };
  for (const t of state.field(tableSpots, false) ?? []) {
    const delimiterEnd = state.doc.lineAt(t.rows[0]!.to + 1).to;
    t.rows.forEach((row, r) => {
      const head = r === 0;
      const last = r === t.rows.length - 1;
      deco.push(Decoration.line({ line: true, class: `cm-lk-tr${head ? ' is-head' : ''}${last ? ' is-last' : ''}` }).range(row.from));
      deco.push(Decoration.widget({ widget: new RowMark(gen), block: true, side: -1 }).range(row.from));
      let at = row.from;
      row.cells.forEach((c, i) => {
        const cls = `cm-lk-td${i === 0 ? ' is-first' : ''}${i === t.cols - 1 ? ' is-end' : ''}${ALIGN_CLASS[t.aligns[i] ?? 'none']}`;
        // The cell holds its padding too (collapsed by CSS), so a space typed after its words stays in it; the caret
        // steps over the padding as over the pipes
        hide(at, c.from);
        const attributes = { 'data-row': String(r), 'data-col': String(i) };
        if (c.from < c.to) deco.push(Decoration.mark({ class: c.start < c.end ? cls : `${cls} is-empty`, inclusive: true, attributes }).range(c.from, c.to));
        else deco.push(Decoration.widget({ widget: new EmptyCell(`${cls} is-empty`, r, i), side: 1 }).range(c.from));
        if (c.start < c.end) {
          if (c.from < c.start) atomic.add(c.from, c.start, hidden);
          if (c.end < c.to) atomic.add(c.end, c.to, hidden);
        }
        at = c.to;
      });
      const end = head ? delimiterEnd : row.to;
      hide(at, end);
      for (let i = row.cells.length; i < t.cols; i++) deco.push(Decoration.widget({ widget: new EmptyCell(`cm-lk-td is-empty is-missing${i === t.cols - 1 ? ' is-end' : ''}`, r, i), side: 1 }).range(end));
    });
  }
  return { deco: Decoration.set(deco, true), atomic: atomic.finish(), gen };
}

const remeasureRows = StateEffect.define<null>();

const drawn = StateField.define<Drawn>({
  create: drawTables,
  update(v, tr) {
    if (tr.effects.some((e) => e.is(remeasureRows))) return drawTables(tr.state, v.gen + 1);
    return tr.docChanged || syntaxTree(tr.startState) !== syntaxTree(tr.state) ? drawTables(tr.state, v.gen) : v;
  },
  // Outermost, so a cell stays one element whatever marks its words carry
  provide: (f) => [Prec.lowest(EditorView.decorations.from(f, (d) => d.deco)), EditorView.atomicRanges.of((v) => v.state.field(f).atomic)],
});

/** What the tables draw (for tests). */
export const tableDecorations = (state: EditorState) => state.field(drawn).deco;

/**
 * A table row's height comes from the whole table (its columns' widths), so it can change while its own line doesn't, and
 * CodeMirror keeps the height it measured before; carets moving up and down go by those heights. Rows whose height is off
 * are drawn again, which has them measured again.
 */
const rowHeights = ViewPlugin.fromClass(
  class {
    view: EditorView;
    last = 0;
    constructor(view: EditorView) {
      this.view = view;
      this.check();
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.geometryChanged || u.viewportChanged || u.heightChanged) this.check();
    }
    check() {
      if (!this.view.state.field(tableSpots, false)?.length) return;
      this.view.requestMeasure({
        key: this,
        read: (view) => {
          for (const t of view.state.field(tableSpots)) {
            for (const row of t.rows) {
              if (row.from < view.viewport.from || row.from > view.viewport.to) continue;
              const { node } = view.domAtPos(row.from);
              const line = (node instanceof Element ? node : node.parentElement)?.closest('.cm-line');
              if (line && Math.abs(line.getBoundingClientRect().height / (view.scaleY || 1) - view.lineBlockAt(row.from).height) > 1) return true;
            }
          }
          return false;
        },
        write: (off, view) => {
          if (!off) return;
          // At most a few times a second, so a layout that never settles can't loop
          const wait = 250 - (performance.now() - this.last);
          if (wait > 0) return void setTimeout(() => this.check(), wait);
          this.last = performance.now();
          queueMicrotask(() => view.dispatch({ effects: remeasureRows.of(null) }));
        },
      });
    }
  },
);

/** Tables as tables, in every page (edited or only shown). */
export const tableView: Extension = [tableSpots, drawn, rowHeights];

/** The table that starts at `from` (or, after an edit moved it, holds `from`). */
export const tableAt = (state: EditorState, from: number) => {
  const all = state.field(tableSpots, false) ?? [];
  return all.find((t) => t.from === from) ?? all.find((t) => from >= t.from && from <= t.to);
};

// --- Editing them ---

export interface TableMenuAt {
  table: number;
  row: number;
  col: number;
  /** Which controls: a row's, a column's, or both (right-click, Shift+F10). */
  kind: 'row' | 'col' | 'cell';
  x: number;
  y: number;
}

/** Where the row and column controls go, in the editor's own pixels (TableTools.tsx). */
export interface TableToolsAt {
  table: number;
  rows: number;
  cols: number;
  row: number;
  col: number;
  /** The column's header words, for the controls' names. */
  header: string;
  box: { left: number; top: number; width: number; height: number };
  rowBox: { top: number; height: number };
  colBox: { left: number; width: number };
}

export interface TableOptions {
  openMenu?(at: TableMenuAt): void;
  showTools?(at: TableToolsAt | undefined): void;
  /** A control's change is one step of undo of its own. */
  stopCapturing?(): void;
}

export const tableOptions = Facet.define<TableOptions, TableOptions>({ combine: (v) => v[0] ?? {} });

const tableEdit = Transaction.userEvent.of('input.table');

/** Runs `edit` on the table at `from`; the caret goes to `focus` (row, column) in the result. */
export function runTableEdit(view: EditorView, from: number, edit: TableEdit, focus?: { row: number; col: number; at?: 'start' | 'end' }): boolean {
  const t = tableAt(view.state, from);
  if (!t || !view.state.facet(EditorView.editable)) return false;
  const old = view.state.sliceDoc(t.from, t.to);
  const next = editTable(old, edit);
  if (next === old) return false;
  const changes = tableChanges(old, next).map((c) => ({ from: c.from + t.from, to: c.to + t.from, insert: c.insert }));
  let selection: SelectionRange | undefined;
  if (focus) {
    const rows = tableLines(next).filter((l) => !l.delimiter);
    const row = rows[Math.max(0, Math.min(focus.row, rows.length - 1))];
    const cell = row?.cells[Math.max(0, Math.min(focus.col, row.cells.length - 1))];
    if (cell) {
      const at = cellCaret(cell, focus.at ?? 'end');
      selection = EditorSelection.cursor(t.from + at.pos, at.assoc);
    }
  }
  const stop = view.state.facet(tableOptions).stopCapturing;
  stop?.();
  view.dispatch({ changes, ...(selection ? { selection } : {}), annotations: tableEdit, scrollIntoView: true });
  stop?.();
  view.focus();
  return true;
}

const editable = (s: EditorState) => s.facet(EditorView.editable);

/** The caret in a table (no selection across cells). */
function caretCell(state: EditorState): CellAt | undefined {
  const r = state.selection.main;
  if (!editable(state)) return undefined;
  const at = cellAt(state, r.head);
  if (!at || (!r.empty && cellAt(state, r.anchor)?.table !== at.table)) return undefined;
  return at;
}

/** The caret to `pos`; at a cell's end it keeps to the words before it (-1), at its start to those after (1). */
const go = (view: EditorView, pos: number, assoc: -1 | 0 | 1 = 0) => (view.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(pos, assoc)]), scrollIntoView: true, userEvent: 'select' }), true);

const goCell = (view: EditorView, c: TableCell, at: 'start' | 'end') => go(view, cellCaret(c, at).pos, cellCaret(c, at).assoc);

function nextCell(view: EditorView, back: boolean): boolean {
  const at = caretCell(view.state);
  if (!at) return false;
  const { table: t, row, col } = at;
  const flat = (r: number, c: number) => r * t.cols + c;
  const n = flat(row, col) + (back ? -1 : 1);
  if (n < 0) return true;
  if (n >= t.rows.length * t.cols) return runTableEdit(view, t.from, { op: 'insertRow', at: t.rows.length }, { row: t.rows.length, col: 0 });
  const r = Math.floor(n / t.cols);
  const cell = t.rows[r]!.cells[n % t.cols];
  if (!cell) return runTableEdit(view, t.from, { op: 'cell', row: r, col: n % t.cols, text: '' }, { row: r, col: n % t.cols });
  return go(view, caretIn(cell, 'end'), -1);
}

/** Enter: the cell below; under the last row, out of the table onto a line of its own (a line right under a table is a row). */
function cellBelow(view: EditorView, up: boolean): boolean {
  const at = caretCell(view.state);
  if (!at) return false;
  const { table: t, row, col } = at;
  const r = row + (up ? -1 : 1);
  if (r < 0) return true;
  const cell = t.rows[r]?.cells[col];
  if (cell) return go(view, caretIn(cell, 'end'), -1);
  if (r < t.rows.length) return go(view, caretIn(t.rows[r]!.cells.at(-1)!, 'end'), -1);
  const doc = view.state.doc;
  const last = doc.lineAt(t.to).number;
  const blank = last < doc.lines && !doc.line(last + 1).text.trim();
  if (blank && last + 1 < doc.lines) return go(view, doc.line(last + 2).from);
  const insert = blank ? '\n' : '\n\n';
  const from = blank ? doc.line(last + 1).to : t.to;
  view.dispatch({ changes: { from, insert }, selection: { anchor: from + insert.length }, scrollIntoView: true, userEvent: 'input' });
  return true;
}

/** ← at a row's start and → at its end go to the row before or after, and out of the table at its edges. */
function sideways(view: EditorView, back: boolean): boolean {
  const r = view.state.selection.main;
  const at = r.empty && caretCell(view.state);
  if (!at) return false;
  const { table: t, row, col } = at;
  const cells = t.rows[row]!.cells;
  if (back ? col !== 0 || r.head !== cells[0]!.start : col !== cells.length - 1 || r.head !== cells[col]!.end) return false;
  if (back) return row > 0 ? go(view, caretIn(t.rows[row - 1]!.cells.at(-1)!, 'end'), -1) : t.from > 0 ? go(view, t.from - 1) : true;
  return row < t.rows.length - 1 ? goCell(view, t.rows[row + 1]!.cells[0]!, 'start') : t.to < view.state.doc.length ? go(view, t.to + 1) : true;
}

function moveRow(view: EditorView, up: boolean): boolean {
  const at = caretCell(view.state);
  if (!at) return false;
  const to = at.row + (up ? -1 : 1);
  if (at.row > 0 && to > 0 && to < at.table.rows.length) runTableEdit(view, at.table.from, { op: 'moveRow', row: at.row, to }, { row: to, col: at.col });
  return true;
}

function openMenuAtCaret(view: EditorView): boolean {
  const at = caretCell(view.state);
  const open = view.state.facet(tableOptions).openMenu;
  if (!at || !open) return false;
  const c = view.coordsAtPos(view.state.selection.main.head);
  open({ table: at.table.from, row: at.row, col: at.col, kind: 'cell', x: c?.left ?? 0, y: c?.bottom ?? 0 });
  return true;
}

const tableKeys = Prec.high(
  keymap.of([
    { key: 'Tab', run: (v) => nextCell(v, false), shift: (v) => nextCell(v, true) },
    { key: 'Enter', run: (v) => cellBelow(v, false), shift: (v) => cellBelow(v, true) },
    { key: 'ArrowLeft', run: (v) => sideways(v, true) },
    { key: 'ArrowRight', run: (v) => sideways(v, false) },
    { key: 'Alt-ArrowUp', run: (v) => moveRow(v, true) },
    { key: 'Alt-ArrowDown', run: (v) => moveRow(v, false) },
    { key: 'Shift-F10', run: openMenuAtCaret },
    { key: 'ContextMenu', run: openMenuAtCaret },
  ]),
);

/**
 * Edits by keys and pastes stay inside cells (a deletion across cells clears their words; line breaks and pipes in
 * typed or pasted words become words), and a table whose pipes lined up is lined up again in the same step.
 */
/** A caret put in a cell's padding (a click beside its words) goes to the edge of its words. */
const snapCaret = EditorState.transactionFilter.of((tr) => {
  const sel = tr.selection;
  if (!sel || tr.docChanged || !tr.isUserEvent('select') || sel.ranges.length !== 1 || !sel.main.empty) return tr;
  const at = cellAt(tr.state, sel.main.head);
  const c = at?.table.rows[at.row]?.cells[at.col];
  if (!c || c.start === c.end) return tr;
  const head = sel.main.head;
  const to = head > c.end && head <= c.to ? c.end : head < c.start && head >= c.from ? c.start : head;
  return to === head ? tr : [tr, { selection: EditorSelection.create([EditorSelection.cursor(to, to === c.end ? -1 : 1)]), sequential: true }];
});

const keepTables = EditorState.transactionFilter.of((tr) => {
    if (!tr.docChanged || tr.annotation(ySyncAnnotation) || tr.annotation(Transaction.userEvent) === 'input.table' || !(tr.isUserEvent('input') || tr.isUserEvent('delete'))) return tr;
    const tables = tr.startState.field(tableSpots, false) ?? [];
    if (!tables.length) return tr;
    const changes: { from: number; to: number; insert: string }[] = [];
    let guarded = false;
    tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
      const insert = inserted.toString();
      const t = tables.find((x) => fromA >= x.from && toA <= x.to && !(fromA === x.from && toA === x.to));
      // Typing at a table's very start or end edge stays outside it
      if (!t || (fromA === toA && (fromA === t.from || fromA === t.to) && !cellAt(tr.startState, fromA))) return void changes.push({ from: fromA, to: toA, insert });
      const text = tr.startState.sliceDoc(t.from, t.to);
      const kept = cellEdit(text, fromA - t.from, toA - t.from, insert).map((c) => ({ from: c.from + t.from, to: c.to + t.from, insert: c.insert }));
      if (kept.length !== 1 || kept[0]!.from !== fromA || kept[0]!.to !== toA || kept[0]!.insert !== insert) guarded = true;
      changes.push(...kept);
    });
    let first: TransactionSpec | Transaction = tr;
    let after: EditorState = tr.state;
    if (guarded) {
      if (!changes.length) return [];
      const end = changes.at(-1)!;
      const spec: TransactionSpec = { changes, selection: { anchor: tr.startState.changes(changes).mapPos(end.from, 1) }, userEvent: tr.annotation(Transaction.userEvent) ?? 'input', scrollIntoView: true };
      first = spec;
      after = tr.startState.update({ ...spec, filter: false }).state;
    }
    if (tr.isUserEvent('input.type.compose')) return first instanceof Transaction ? first : [first];
    const changeSet = guarded ? tr.startState.changes(changes) : tr.changes;
    const lineUp: { from: number; to: number; insert: string }[] = [];
    for (const t of tables) {
      if (!changes.some((c) => c.from >= t.from && c.to <= t.to)) continue;
      if (!isAlignedTable(tr.startState.sliceDoc(t.from, t.to))) continue;
      const from = changeSet.mapPos(t.from, -1);
      const to = changeSet.mapPos(t.to, 1);
      const now = after.sliceDoc(from, to);
      if (isAlignedTable(now) || tableLines(now).length < 2) continue;
      lineUp.push(...tableChanges(now, formatTable(now)).map((c) => ({ from: c.from + from, to: c.to + from, insert: c.insert })));
    }
    if (!lineUp.length) return first instanceof Transaction ? first : [first];
    return [first as TransactionSpec, { changes: lineUp, sequential: true }];
});

// --- The pointer: which cell it's over, for the controls ---

const tools = ViewPlugin.fromClass(
  class {
    view: EditorView;
    hover: { row: number; col: number; pos: number } | undefined;
    shown = false;
    leave = 0;
    constructor(view: EditorView) {
      this.view = view;
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.selectionSet || u.geometryChanged || u.viewportChanged || u.focusChanged || u.startState.facet(EditorView.editable) !== u.state.facet(EditorView.editable)) this.measure();
    }
    over(target: EventTarget | null) {
      const cell = target instanceof Element ? target.closest<HTMLElement>('.cm-lk-td') : null;
      clearTimeout(this.leave);
      if (cell && this.view.contentDOM.contains(cell)) {
        const next = { row: Number(cell.dataset.row), col: Number(cell.dataset.col), pos: this.view.posAtDOM(cell) };
        if (this.hover?.row !== next.row || this.hover.col !== next.col || this.hover.pos !== next.pos) {
          this.hover = next;
          this.measure();
        }
      } else if (this.hover)
        // A moment to reach a control outside the cells
        this.leave = window.setTimeout(() => {
          this.hover = undefined;
          this.measure();
        }, 400);
    }
    keep() {
      clearTimeout(this.leave);
    }
    measure() {
      this.view.requestMeasure({ key: this, read: (v) => this.read(v), write: (at) => this.write(at) });
    }
    read(view: EditorView): TableToolsAt | undefined {
      if (!editable(view.state)) return undefined;
      const spot = this.hover ? cellAt(view.state, this.hover.pos) : view.hasFocus ? caretCell(view.state) : undefined;
      if (!spot) return undefined;
      const { table: t } = spot;
      const row = this.hover ? Math.min(this.hover.row, t.rows.length - 1) : spot.row;
      const col = this.hover ? Math.min(this.hover.col, t.cols - 1) : spot.col;
      const lineEl = (pos: number) => {
        const { node } = view.domAtPos(pos);
        return (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>('.cm-line') ?? undefined;
      };
      const first = lineEl(t.rows[0]!.from);
      const last = lineEl(t.rows.at(-1)!.from);
      const here = lineEl(t.rows[row]!.from);
      const head = first?.querySelectorAll<HTMLElement>('.cm-lk-td')[col];
      if (!first || !last || !here || !head) return undefined;
      const base = view.dom.getBoundingClientRect();
      const sx = view.scaleX || 1;
      const sy = view.scaleY || 1;
      const a = first.getBoundingClientRect();
      const b = last.getBoundingClientRect();
      const r = here.getBoundingClientRect();
      const c = head.getBoundingClientRect();
      const words = t.rows[0]!.cells[col];
      return {
        table: t.from,
        rows: t.rows.length,
        cols: t.cols,
        row,
        col,
        header: words ? view.state.sliceDoc(words.start, words.end) : '',
        box: { left: (a.left - base.left) / sx, top: (a.top - base.top) / sy, width: a.width / sx, height: (b.bottom - a.top) / sy },
        rowBox: { top: (r.top - base.top) / sy, height: r.height / sy },
        colBox: { left: (c.left - base.left) / sx, width: c.width / sx },
      };
    }
    write(at: TableToolsAt | undefined) {
      if (!at && !this.shown) return;
      this.shown = !!at;
      this.view.state.facet(tableOptions).showTools?.(at);
    }
    destroy() {
      clearTimeout(this.leave);
      if (this.shown) this.view.state.facet(tableOptions).showTools?.(undefined);
    }
  },
  {
    eventObservers: {
      mousemove(e, view) {
        view.plugin(tools)?.over(e.target);
      },
      mouseleave(e, view) {
        const into = e.relatedTarget instanceof Element && e.relatedTarget.closest('.lk-table-tools');
        if (into) view.plugin(tools)?.keep();
        else view.plugin(tools)?.over(null);
      },
    },
    eventHandlers: {
      contextmenu(e, view) {
        const cell = e.target instanceof Element ? e.target.closest<HTMLElement>('.cm-lk-td') : null;
        const open = view.state.facet(tableOptions).openMenu;
        if (e.shiftKey || !cell || !open || !editable(view.state)) return false;
        const at = cellAt(view.state, view.posAtDOM(cell));
        if (!at) return false;
        e.preventDefault();
        open({ table: at.table.from, row: Number(cell.dataset.row), col: Number(cell.dataset.col), kind: 'cell', x: e.clientX, y: e.clientY });
        return true;
      },
      // A press in a cell's padding can land in the next cell's words: the caret goes to this cell's nearer edge; an empty
      // cell has no words to click into, so the caret goes in its spaces
      mousedown(e, view) {
        const cell = e.button === 0 && !e.shiftKey && editable(view.state) && e.target instanceof Element ? e.target.closest<HTMLElement>('.cm-lk-td') : null;
        if (!cell) return false;
        const row = Number(cell.dataset.row);
        const col = Number(cell.dataset.col);
        const at = cellAt(view.state, view.posAtDOM(cell));
        const c = at?.table.rows[row]?.cells[col];
        const empty = cell.classList.contains('is-empty');
        if (!empty) {
          const hit = cellAt(view.state, view.posAtCoords({ x: e.clientX, y: e.clientY }, false));
          if (!c || (hit && hit.table === at!.table && hit.row === row && hit.col === col)) return false;
        }
        e.preventDefault();
        view.focus();
        const box = cell.getBoundingClientRect();
        if (c) goCell(view, c, empty || e.clientX < box.left + box.width / 2 ? 'start' : 'end');
        else if (at) runTableEdit(view, at.table.from, { op: 'cell', row, col, text: '' }, { row, col, at: 'start' });
        return true;
      },
    },
  },
);

/** The pointer went onto the controls (they stay), or off them (they go, unless it's back over a cell). */
export const holdTools = (view: EditorView) => view.plugin(tools)?.keep();
export const releaseTools = (view: EditorView) => view.plugin(tools)?.over(null);

/** The editing half: keys, edits kept in cells, the controls (each acts only on a page being edited). */
export const tableEditing = (opts: TableOptions): Extension => [tableOptions.of(opts), tableKeys, keepTables, snapCaret, tools];
