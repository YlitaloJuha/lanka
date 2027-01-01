import { describe, expect, it } from 'vitest';
import { cellEdit, cellWidth, editTable, formatTable, isAlignedTable, tableAligns, tableChanges, tableLines, tableRowLine } from './tables.ts';

const ALIGNED = ['| Feature   | Syntax    | Works |', '| --------- | :-------: | ----: |', '| Bold      | **x**     | ✅    |', '| Highlight | ==x==     | ✅    |'].join('\n');
const LOOSE = ['|a|b|', '|-|-|', '|10|2|', '|3|4|'].join('\n');

/** Applies changes (positions in the old text) as an editor would. */
function apply(text: string, changes: { from: number; to: number; insert: string }[]) {
  let out = text;
  for (const c of [...changes].sort((a, b) => b.from - a.from)) out = out.slice(0, c.from) + c.insert + out.slice(c.to);
  return out;
}

describe('tableLines', () => {
  it('finds each line’s cells: the part between pipes and its words', () => {
    const lines = tableLines('| a | bb |\n|---|---|\n|  | c |');
    expect(lines.map((l) => l.delimiter)).toEqual([false, true, false]);
    const [a, bb] = lines[0]!.cells;
    expect([a!.from, a!.to, a!.start, a!.end]).toEqual([1, 4, 2, 3]);
    expect([bb!.from, bb!.to, bb!.start, bb!.end]).toEqual([5, 9, 6, 8]);
    const empty = lines[2]!.cells[0]!;
    expect(empty.start).toBe(empty.end);
  });

  it('reads rows without outer pipes, and escaped pipes as words', () => {
    const [head] = tableLines('a | b \\| c\n--|--');
    expect(head!.cells.map((c) => 'a | b \\| c'.slice(c.start, c.end))).toEqual(['a', 'b \\| c']);
  });

  it('numbers rows from the header, past the delimiter', () => {
    expect([0, 1, 2].map(tableRowLine)).toEqual([0, 2, 3]);
  });
});

describe('alignment', () => {
  it('reads each column’s alignment from the delimiter', () => {
    expect(tableAligns(ALIGNED)).toEqual(['none', 'center', 'right']);
    expect(tableAligns('|a|b|c|\n|:--|:-:|--:|')).toEqual(['left', 'center', 'right']);
  });

  it('knows a table whose pipes line up', () => {
    expect(isAlignedTable(ALIGNED)).toBe(true);
    expect(isAlignedTable(LOOSE)).toBe(false);
    // Cells that only happen to be as wide
    expect(isAlignedTable('| a | b |\n|---|---|\n| 1 | 2 |')).toBe(false);
    expect(isAlignedTable('|a|b|\n|-|-|\n|1|2|')).toBe(false);
  });

  it('keeps a delimiter written without spaces', () => {
    expect(editTable('| a   | b |\n|-----|---|\n| 1   | 2 |', { op: 'cell', row: 1, col: 1, text: 'two' })).toBe('| a   | two |\n|-----|-----|\n| 1   | two |'.replace('| a   | two |', '| a   | b   |'));
  });

  it('counts emoji and wide letters as two columns', () => {
    expect(cellWidth('✅')).toBe(2);
    expect(cellWidth('漢字')).toBe(4);
    expect(cellWidth('á')).toBe(1);
  });

  it('lines the pipes up, keeping the words, alignment and the delimiter’s spacing', () => {
    expect(formatTable('|a|bb|\n|:-:|-|\n|ccc|')).toBe(['| a   | bb  |', '|:---:|-----|', '| ccc |     |'].join('\n'));
  });
});

describe('editTable on an aligned table keeps it aligned', () => {
  it('inserts and deletes a row', () => {
    const added = editTable(ALIGNED, { op: 'insertRow', at: 1 });
    expect(added.split('\n')[2]).toBe('|           |           |       |');
    expect(isAlignedTable(added)).toBe(true);
    expect(editTable(added, { op: 'deleteRow', row: 1 })).toBe(ALIGNED);
  });

  it('inserts, moves and deletes a column', () => {
    const added = editTable(ALIGNED, { op: 'insertColumn', at: 1 });
    expect(added.split('\n')[0]).toBe('| Feature   |     | Syntax    | Works |');
    expect(isAlignedTable(added)).toBe(true);
    const moved = editTable(ALIGNED, { op: 'moveColumn', col: 2, to: 0 });
    expect(moved.split('\n').slice(0, 2)).toEqual(['| Works | Feature   | Syntax    |', '| ----: | --------- | :-------: |']);
    expect(editTable(ALIGNED, { op: 'deleteColumn', col: 1 }).split('\n')[2]).toBe('| Bold      | ✅    |');
  });

  it('sets a column’s alignment', () => {
    expect(editTable(ALIGNED, { op: 'align', col: 0, align: 'left' }).split('\n')[1]).toBe('| :-------- | :-------: | ----: |');
    expect(editTable(ALIGNED, { op: 'align', col: 1, align: 'none' }).split('\n')[1]).toBe('| --------- | --------- | ----: |');
  });

  it('rewrites a cell, widening its column', () => {
    const t = editTable(ALIGNED, { op: 'cell', row: 1, col: 0, text: 'Bold words' });
    expect(t.split('\n')[2]).toBe('| Bold words | **x**     | ✅    |');
    expect(isAlignedTable(t)).toBe(true);
  });
});

describe('editTable on a loose table makes the smallest change', () => {
  it('inserts, moves and deletes rows as whole lines', () => {
    expect(editTable(LOOSE, { op: 'insertRow', at: 2 })).toBe('|a|b|\n|-|-|\n|10|2|\n| | |\n|3|4|');
    expect(editTable(LOOSE, { op: 'moveRow', row: 2, to: 1 })).toBe('|a|b|\n|-|-|\n|3|4|\n|10|2|');
    expect(editTable(LOOSE, { op: 'deleteRow', row: 1 })).toBe('|a|b|\n|-|-|\n|3|4|');
  });

  it('never touches the header row with row moves and deletes', () => {
    expect(editTable(LOOSE, { op: 'deleteRow', row: 0 })).toBe(LOOSE);
    expect(editTable(LOOSE, { op: 'moveRow', row: 1, to: 0 })).toBe(LOOSE);
  });

  it('inserts, moves and deletes columns cell by cell', () => {
    expect(editTable(LOOSE, { op: 'insertColumn', at: 2 })).toBe('|a|b| |\n|-|-|---|\n|10|2| |\n|3|4| |');
    expect(editTable(LOOSE, { op: 'moveColumn', col: 0, to: 1 })).toBe('|b|a|\n|-|-|\n|2|10|\n|4|3|');
    expect(editTable(LOOSE, { op: 'deleteColumn', col: 0 })).toBe('|b|\n|-|\n|2|\n|4|');
  });

  it('keeps a table without outer pipes a table when a column is added at its end', () => {
    expect(editTable('a | b\n--|--', { op: 'insertColumn', at: 2 })).toBe('a | b| |\n--|--|---|');
  });

  it('keeps the spaces around the words a cell is rewritten in', () => {
    expect(editTable('| a | b |\n|--|--|\n| 1 | 2 |', { op: 'cell', row: 1, col: 1, text: 'x|y' })).toBe('| a | b |\n|--|--|\n| 1 | x\\|y |');
  });

  it('sets alignment in the delimiter alone', () => {
    expect(editTable(LOOSE, { op: 'align', col: 1, align: 'center' })).toBe('|a|b|\n|-|:-:|\n|10|2|\n|3|4|');
  });

  it('refuses to delete the only column', () => {
    expect(editTable('|a|\n|-|', { op: 'deleteColumn', col: 0 })).toBe('|a|\n|-|');
  });
});

describe('tableChanges', () => {
  it('changes only what differs, line by line', () => {
    const next = editTable(ALIGNED, { op: 'cell', row: 1, col: 0, text: 'Bold words' });
    const changes = tableChanges(ALIGNED, next);
    expect(apply(ALIGNED, changes)).toBe(next);
    expect(changes.every((c) => /^[ -]*$/.test(c.insert) || c.insert.includes('words'))).toBe(true);
  });

  it('inserts a new row as a line of its own', () => {
    const next = editTable(LOOSE, { op: 'insertRow', at: 2 });
    expect(tableChanges(LOOSE, next)).toEqual([{ from: 19, to: 19, insert: '| | |\n' }]);
  });

  it('removes a last row with the line break before it', () => {
    const next = editTable(LOOSE, { op: 'deleteRow', row: 2 });
    expect(apply(LOOSE, tableChanges(LOOSE, next))).toBe(next);
  });
});

describe('cellEdit keeps a table’s structure', () => {
  const t = '| a | b |\n|---|---|\n| 1 | 2 |';
  it('passes an edit inside one cell, escaping pipes and line breaks', () => {
    expect(cellEdit(t, 3, 3, 'x|y\nz')).toEqual([{ from: 3, to: 3, insert: 'x\\|y z' }]);
  });

  it('keeps a typed pipe after a backslash as the writer meant it', () => {
    expect(cellEdit('| a\\ |\n|---|', 4, 4, '|')).toEqual([{ from: 4, to: 4, insert: '|' }]);
  });

  it('turns a deletion across cells into clearing their words', () => {
    // From inside "a" to inside "2": the pipes and the delimiter stay
    expect(apply(t, cellEdit(t, 2, 26, ''))).toBe('| ||\n|---|---|\n||2 |');
  });

  it('drops a deletion of a pipe alone', () => {
    expect(cellEdit(t, 4, 5, '')).toEqual([]);
  });
});

it('requires a valid delimiter in every column with or without outer pipes', () => {
  const delimiter = (line: string) => tableLines('one|two\n' + line)[1]!.delimiter;
  expect(delimiter('  | :--- | --: |  ')).toBe(true);
  expect(delimiter(' :---: | - ')).toBe(true);
  expect(delimiter('| --- |   |')).toBe(false);
  expect(delimiter(' --- || --- ')).toBe(false);
  expect(delimiter(' --- \\| --- ')).toBe(false);
});
