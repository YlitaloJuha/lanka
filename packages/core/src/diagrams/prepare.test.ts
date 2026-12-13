// Includes ported WeaveTests/MarkdownBlockParserTests resolveInlineMath cases
import { describe, expect, it } from 'vitest';
import { MATH_CLOSE, MATH_OPEN, ROW_CLOSE, ROW_OPEN, prepareBody, rowContent } from './prepare.ts';
import * as core from '../index.ts';

describe('prepareBody', () => {
  it('splices math sentinels', () => {
    const { pages } = prepareBody(['total: !(2+2)']);
    expect(pages[0]!.math).toHaveLength(1);
    expect(pages[0]!.math[0]!.error).toBeUndefined();
    expect(pages[0]!.markdown).toBe(`total: ${MATH_OPEN}0${MATH_CLOSE}`);
  });

  it('skips fenced code', () => {
    const { pages } = prepareBody(['```\n!(2+2)\n@a = 1\n```']);
    expect(pages[0]!.math).toEqual([]);
    expect(pages[0]!.rows).toEqual([]);
    expect(pages[0]!.markdown).toBe('```\n!(2+2)\n@a = 1\n```');
  });

  it('accumulates inline variables across rows', () => {
    const { pages } = prepareBody(['!(w = 4)\ndouble: !(w*2)']);
    expect(pages[0]!.math[0]!.isAssignment).toBe(true);
    expect(pages[0]!.math[1]?.value).toBe('8');
    expect(pages[0]!.math[1]?.error).toBeUndefined();
  });

  it('leaves non-math spans literal', () => {
    expect(prepareBody(['price !(5) and !(note = buy milk)']).pages[0]!.markdown).toBe('price !(5) and !(note = buy milk)');
  });

  it('marks @ rows and lets inline math use them', () => {
    const { pages, scope } = prepareBody(['- @price = 10\n@price * 3\ntotal !(price * 2)\n!(local = 1)']);
    const page = pages[0]!;
    expect(page.markdown.split('\n')[0]).toBe(`- @price = 10 ${ROW_OPEN}0${ROW_CLOSE}`);
    expect(page.rows.map((r) => [r.kind, r.output, r.literal])).toEqual([
      ['assignment', '10', true],
      ['query', '30', undefined],
    ]);
    expect(page.math[0]!.value).toBe('20');
    expect(scope.get('price')).toBe(10);
    expect(scope.get('local')).toBe(1);
  });

  it('carries variables across pages', () => {
    const { pages } = prepareBody(['@a = 2', '@a * 5']);
    expect(pages[1]!.rows[0]!.output).toBe('10');
  });

  it('turns shorthand into a mermaid fence', () => {
    const md = prepareBody(['{ a -> b }']).pages[0]!.markdown;
    expect(md).toBe('```mermaid\ngraph LR\nn0["a"]\nn1["b"]\nn0 --> n1\n```');
  });

  it('maps diagram blocks to their line in the prepared Markdown', () => {
    const page = 'a\n{ x -> y }\nb\n```mermaid\ngraph LR\nA-->B\n```';
    const { markdown, diagrams } = prepareBody([page]).pages[0]!;
    const lines = markdown.split('\n');
    expect([...diagrams.keys()]).toEqual([2, 9]);
    for (const line of diagrams.keys()) expect(lines[line - 1]).toBe('```mermaid');
    expect(diagrams.get(9)!.start).toBe(3);
  });

  it('evaluates one page with what earlier pages set', () => {
    expect(prepareBody(['@b * 2'], {}, new Map([['b', 4]])).pages[0]!.rows[0]!.output).toBe('8');
  });

  it('says where each result is written, by line and column of the page as written', () => {
    const { pages } = prepareBody(['a !(1+1) b !(w = 3)\n{ x -> y }\n```\n!(9)\n```\n- @n = 2\nc !(n * w)']);
    const page = pages[0]!;
    expect(page.mathSpots).toEqual([
      { line: 0, from: 2, to: 8 },
      { line: 0, from: 11, to: 19 },
      { line: 6, from: 2, to: 10 },
    ]);
    expect(page.math[2]!.value).toBe('6');
    expect(page.rowLines).toEqual([5]);
  });

  it('strips block markers for row content', () => {
    expect(rowContent('  - [x] @a = 1')).toBe('@a = 1');
    expect(rowContent('> 1. @b = 2')).toBe('@b = 2');
  });
});

describe('variables stay in their note', () => {
  it('evaluates a note\'s own variables, across its pages', () => {
    const { pages, scope } = prepareBody(['- @price = 10\n@count = 3', '@price * @count\ntotal !(price * count)\n@sum = @price + @count']);
    expect(pages[1]!.rows.map((r) => [r.kind, r.output, r.error])).toEqual([
      ['query', '30', undefined],
      ['assignment', '13', undefined],
    ]);
    expect(pages[1]!.math[0]!.value).toBe('30');
    expect([...scope]).toEqual([['price', 10], ['count', 3], ['sum', 13]]);
  });

  it('does not resolve a name another note defines', () => {
    prepareBody(['@price = 10']);
    const other = prepareBody(['@price * 2\n!(price * 2)']).pages[0]!;
    expect(other.rows[0]).toMatchObject({ kind: 'query', error: 'unknown variable "@price"' });
    expect(other.math[0]?.error).toBe('unknown variable price');
    expect(Object.keys(core)).not.toContain('computeCanvasScopes');
  });
});
