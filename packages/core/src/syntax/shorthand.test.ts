import { describe, expect, it } from 'vitest';
import { findShorthandBlocks, mermaidFromShorthand } from './shorthand.ts';

describe('mermaidFromShorthand', () => {
  it('turns edges into a graph with quoted labels', () => {
    expect(mermaidFromShorthand(' a -> b, b -> c ')).toBe('graph LR\nn0["a"]\nn1["b"]\nn2["c"]\nn0 --> n1\nn1 --> n2');
  });

  it('expands chains, keeps standalone nodes and escapes quotes', () => {
    expect(mermaidFromShorthand('Start -> "Mid" -> End\nAlone')).toBe(
      `graph LR\nn0["Start"]\nn1["'Mid'"]\nn2["End"]\nn3["Alone"]\nn0 --> n1\nn1 --> n2`,
    );
  });
});

describe('findShorthandBlocks', () => {
  it('finds single- and multi-line blocks with an arrow', () => {
    const lines = ['intro', '{ a -> b }', '{', '  x -> y,', '  y -> z', '}', '{ no arrows }'];
    expect(findShorthandBlocks(lines)).toEqual([
      { start: 1, end: 1, body: ' a -> b ' },
      { start: 2, end: 5, body: '\n  x -> y,\n  y -> z\n' },
    ]);
  });

  it('skips fenced code and unclosed blocks', () => {
    expect(findShorthandBlocks(['```', '{ a -> b }', '```'])).toEqual([]);
    expect(findShorthandBlocks(['{ a -> b', 'more'])).toEqual([]);
  });
});
