import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { ensureSyntaxTree } from '@codemirror/language';
import { ySyncAnnotation } from 'y-codemirror.next';
import { markdownSyntax } from './live.ts';
import { cellAt, cellCaret, tableEditing, tableSpots, tableView } from './tables.ts';

const ALIGNED = '| Feature | Works |\n| ------- | ----- |\n| Bold    | yes   |';

function stateOf(doc: string) {
  let s = EditorState.create({ doc, extensions: [markdownSyntax(), tableView, tableEditing({})] });
  ensureSyntaxTree(s, s.doc.length, 5000);
  s = s.update({}).state;
  return s;
}

const type = (s: EditorState, from: number, to: number, insert: string, userEvent = 'input.type') => s.update({ changes: { from, to, insert }, userEvent }).state.doc.toString();

describe('the caret in a cell', () => {
  it('keeps to the spaces of an empty cell, never beside its hidden pipe on the side of the next cell', () => {
    const s = stateOf('| Status | Proposed | |\n|---|---|---|\n| Decide by | | y |');
    const [t] = s.field(tableSpots);
    for (const [r, c] of [[0, 2], [1, 1]] as const) {
      const cell = t!.rows[r]!.cells[c]!;
      for (const at of ['start', 'end'] as const) expect(cellCaret(cell, at)).toEqual({ pos: cell.end, assoc: -1 });
    }
    const words = t!.rows[0]!.cells[0]!;
    expect(cellCaret(words, 'start')).toEqual({ pos: words.start, assoc: 1 });
    expect(cellCaret(words, 'end')).toEqual({ pos: words.end, assoc: -1 });
  });
});

describe('tables in the editor', () => {
  it('finds a table’s rows and cells, and the cell at a place', () => {
    const s = stateOf(`before\n\n${ALIGNED}\n\nafter`);
    const [t] = s.field(tableSpots);
    expect(t!.rows).toHaveLength(2);
    expect(t!.cols).toBe(2);
    const at = cellAt(s, s.doc.toString().indexOf('yes') + 1)!;
    expect([at.row, at.col]).toEqual([1, 1]);
  });

  it('lines an aligned table up again as a cell grows, in the same step', () => {
    const s = stateOf(ALIGNED);
    const at = ALIGNED.indexOf('Bold') + 4;
    expect(type(s, at, at, ' words')).toBe('| Feature    | Works |\n| ---------- | ----- |\n| Bold words | yes   |');
  });

  it('keeps a column’s room while a word grows inside it', () => {
    const s = stateOf(ALIGNED);
    const at = ALIGNED.indexOf('yes') + 3;
    expect(type(s, at, at, '!')).toBe('| Feature | Works |\n| ------- | ----- |\n| Bold    | yes!  |');
  });

  it('leaves a loose table as typed', () => {
    const s = stateOf('|a|b|\n|-|-|\n|1|2|');
    expect(type(s, 14, 14, 'x')).toBe('|a|b|\n|-|-|\n|1x|2|');
    // The delimiter line is hidden: nothing types into it
    expect(type(s, 9, 9, 'x')).toBe('|a|b|\n|-|-|\n|1|2|');
  });

  it('keeps pipes and line breaks out of typed words', () => {
    const s = stateOf('|a|b|\n|-|-|\n|1|2|');
    expect(type(s, 14, 14, 'x|y\nz', 'input.paste')).toBe('|a|b|\n|-|-|\n|1x\\|y z|2|');
  });

  it('won’t delete a pipe, and clears the words of a deletion across cells', () => {
    const s = stateOf('|a|b|\n|-|-|\n|1|2|');
    expect(type(s, 14, 15, '', 'delete.backward')).toBe('|a|b|\n|-|-|\n|1|2|');
    expect(type(s, 1, 16, '', 'delete.selection')).toBe('|||\n|-|-|\n|||');
  });

  it('puts a caret clicked into a cell’s padding at the edge of its words', () => {
    const s = stateOf('| a    | b |\n|------|---|\n| 1    | 2 |');
    expect(s.update({ selection: { anchor: 5 }, userEvent: 'select.pointer' }).state.selection.main.head).toBe(3);
    // Typed spaces stay where they were typed
    expect(s.update({ changes: { from: 3, insert: ' ' }, selection: { anchor: 4 }, userEvent: 'input.type' }).state.selection.main.head).toBe(4);
  });

  it('takes another person’s changes as they are', () => {
    const s = stateOf('|a|b|\n|-|-|\n|1|2|');
    expect(s.update({ changes: { from: 14, to: 15 }, annotations: ySyncAnnotation.of({} as never) }).state.doc.toString()).toBe('|a|b|\n|-|-|\n|12|');
  });
});
