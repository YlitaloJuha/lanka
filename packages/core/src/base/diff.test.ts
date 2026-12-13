import { describe, expect, it } from 'vitest';
import { diffLines, mapPos, textChanges, type TextChange } from './diff.ts';

const ops = (a: string, b: string) => diffLines(a.split('\n'), b.split('\n')).map((o) => `${o.op === 'same' ? ' ' : o.op === 'add' ? '+' : '-'}${o.text}`);

describe('diffLines', () => {
  it('keeps common lines and marks changes', () => {
    expect(ops('a\nb\nc', 'a\nB\nc\nd')).toEqual([' a', '+B', '-b', ' c', '+d']);
    expect(ops('x', 'x')).toEqual([' x']);
    expect(ops('one\ntwo', '')).toEqual(['+', '-one', '-two']);
  });
  it('finds moved-around blocks as a longest common subsequence', () => {
    expect(ops('a\nb\nc\nd', 'b\nc\na\nd')).toEqual(['-a', ' b', ' c', '+a', ' d']);
  });
});

const apply = (a: string, changes: TextChange[]) => changes.toReversed().reduce((t, c) => `${t.slice(0, c.from)}${c.insert}${t.slice(c.to)}`, a);

describe('textChanges', () => {
  it('turns one text into the other with small changes', () => {
    for (const [a, b] of [
      ['A big word', 'A **big** word'],
      ['A **big** word', 'A big word'],
      ['- one\n- two', '1. one\n2. two'],
      ['same', 'same'],
      ['', 'new'],
      ['old', ''],
    ] as const) {
      const changes = textChanges(a, b);
      expect(apply(a, changes)).toBe(b);
      for (let i = 1; i < changes.length; i++) expect(changes[i]!.from).toBeGreaterThanOrEqual(changes[i - 1]!.to);
    }
  });

  it('only inserts the marks around words', () => {
    expect(textChanges('A big word', 'A **big** word')).toEqual([
      { from: 2, to: 2, insert: '**' },
      { from: 5, to: 5, insert: '**' },
    ]);
  });

  it('falls back to one change when the middle is huge', () => {
    const a = 'x'.repeat(3000);
    const b = 'y'.repeat(3000);
    expect(textChanges(a, b)).toEqual([{ from: 0, to: 3000, insert: b }]);
  });
});

describe('mapPos', () => {
  const changes = textChanges('A big word', 'A **big** word');
  it('keeps a position on its words: inward at the edges of an insert', () => {
    expect(mapPos(changes, 2, 1)).toBe(4);
    expect(mapPos(changes, 5, -1)).toBe(7);
    expect(mapPos(changes, 0, 1)).toBe(0);
    expect(mapPos(changes, 10, -1)).toBe(14);
  });
  it('puts a position inside a deleted stretch at its place', () => {
    const del = textChanges('A **big** word', 'A big word');
    expect(mapPos(del, 3, 1)).toBe(2);
    expect(mapPos(del, 9, -1)).toBe(5);
  });
});
