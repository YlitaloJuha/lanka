// Ported from WeaveTests/SmartNodeEvaluatorTests.swift and InlineMathEvaluatorTests.swift
import { describe, expect, it } from 'vitest';
import {
  evaluateInline,
  evaluateRow,
  findAtMentions,
  findInlineMath,
} from './evaluator.ts';

const evaluateRows = (rows: string[], external: Map<string, number> = new Map()) => {
  const variables = new Map(external);
  return { variables, rowResults: rows.map((row) => evaluateRow(row, variables)) };
};
const vars = (rows: string[]) => evaluateRows(rows).variables;

describe('SmartNodeEvaluator: assignments', () => {
  it('assigns a number', () => expect(vars(['@a = 10']).get('a')).toBeCloseTo(10));
  it('assigns a fractional number', () => expect(vars(['@ratio = 3.14']).get('ratio')).toBeCloseTo(3.14));
  it('handles multiple assignments', () => {
    const v = vars(['@a = 5', '@b = 10']);
    expect(v.get('a')).toBeCloseTo(5);
    expect(v.get('b')).toBeCloseTo(10);
  });
  it('ignores plain text rows', () => {
    const v = vars(['this is just text', '@a = 10']);
    expect(v.size).toBe(1);
    expect(v.get('a')).toBe(10);
  });
  it('ignores other content', () => {
    const v = vars(['Notes about the project', '@force = 10', 'check boundaries', 'structural analysis']);
    expect(v.size).toBe(1);
    expect(v.get('force')).toBeCloseTo(10);
  });
  it('references earlier variables', () => expect(vars(['@force = 10', '@double = @force * 2']).get('double')).toBeCloseTo(20));
  it('does not resolve forward references', () => {
    const v = vars(['@y = @x * 2', '@x = 5']);
    expect(v.has('y')).toBe(false);
    expect(v.get('x')).toBe(5);
  });
  it('adds', () => expect(vars(['@a = 5', '@b = 3', '@c = @a + @b']).get('c')).toBeCloseTo(8));
  it('multiplies', () => expect(vars(['@force = 10', '@doubled = @force * 2']).get('doubled')).toBeCloseTo(20));
  it('starts from external variables', () => expect(evaluateRows(['@b = @a + 1'], new Map([['a', 1]])).variables.get('b')).toBe(2));
});

describe('SmartNodeEvaluator: queries and prose', () => {
  it('evaluates a query row', () => {
    const r = evaluateRows(['@force = 10', '@force * 2']).rowResults[1]!;
    expect(r.output).toBe('20');
    expect(r.error).toBeUndefined();
  });
  it('does not evaluate rows without @', () => expect(evaluateRows(['10 * 2']).rowResults[0]).toEqual({ kind: 'prose' }));
  it('does not evaluate prose with an embedded mention', () => {
    const { rowResults, variables } = evaluateRows(['@force = 10', 'remember to verify @force before meshing']);
    expect(rowResults[1]).toEqual({ kind: 'prose' });
    expect(variables.has('force')).toBe(true);
  });
});

describe('SmartNodeEvaluator: errors', () => {
  it('reports an unknown variable in an assignment', () => {
    const r = evaluateRows(['@y = @q * 2']).rowResults[0]!;
    expect(r.output).toBeUndefined();
    expect(r.error).toContain('q');
  });
  it('reports an unknown token', () => {
    const r = evaluateRows(['@x = 3fakevar']).rowResults[0]!;
    expect(r.output).toBeUndefined();
    expect(r.error).toBeDefined();
  });
});

describe('mentions', () => {
  it('finds none', () => expect(findAtMentions('no sigils here')).toEqual([]));
  it('finds one', () => expect(findAtMentions('check @force now')).toEqual([{ location: 6, length: 6, name: 'force' }]));
  it('finds several', () => expect(findAtMentions('@a + @b - @c').map((m) => m.name)).toEqual(['a', 'b', 'c']));
  it('ignores a lone @', () => expect(findAtMentions('email @ test')).toEqual([]));
  it('finds the name in an assignment', () => expect(findAtMentions('@force = 10')[0]).toMatchObject({ name: 'force', location: 0 }));
  it('takes unicode letters', () => expect(findAtMentions('@pöytä')[0]?.name).toBe('pöytä'));
});

describe('inline math: span finding', () => {
  it('finds a single span', () => expect(findInlineMath('energy is !(2*3) today').map((s) => s.expr)).toEqual(['2*3']));
  it('finds multiple spans', () => expect(findInlineMath('!(a*b) and !(c+d)').map((s) => s.expr)).toEqual(['a*b', 'c+d']));
  it('closes at the outer paren', () => {
    expect(findInlineMath('result !(sqrt(144)) here')[0]?.expr).toBe('sqrt(144)');
    expect(findInlineMath('!((2+3)*4)')[0]?.expr).toBe('(2+3)*4');
  });
  it('leaves a bare bang alone', () => expect(findInlineMath('wow! great stuff')).toEqual([]));
  it('skips escaped spans', () => expect(findInlineMath('literal \\!(2*3)')).toEqual([]));
  it('skips inline code', () => expect(findInlineMath('use `!(x)` literally')).toEqual([]));
  it('ignores a span crossing a newline', () => expect(findInlineMath('!(2\n*3)')).toEqual([]));
});

describe('inline math: evaluation', () => {
  const ev = (s: string, v = new Map<string, number>()) => evaluateInline(s, v);

  it('evaluates arithmetic', () => expect(ev('2*3+4')).toEqual({ lhs: '2*3+4', value: '10', isAssignment: false }));
  it('treats a lone number as not meaningful', () => expect(ev('5')).toBeUndefined());
  it('treats prose as not math', () => expect(ev('5 and ')).toBeUndefined());

  it('stores and echoes assignments', () => {
    const v = new Map<string, number>();
    const r = ev('m = 12', v);
    expect(r).toMatchObject({ isAssignment: true, lhs: 'm' });
    expect(v.get('m')).toBeCloseTo(12);
  });
  it('flows assignments to later spans', () => {
    const v = new Map<string, number>();
    ev('w = 4', v);
    ev('L = 6', v);
    expect(ev('w*L', v)?.value).toBe('24');
  });
  it('shows a bare variable value', () => expect(ev('x', new Map([['x', 3]]))).toMatchObject({ lhs: 'x', value: '3' }));

  it('raises powers', () => expect(ev('2^5')?.value).toBe('32'));
  it('makes powers right-associative', () => expect(ev('2^3^2')?.value).toBe('512'));
  it('honours parentheses', () => expect(ev('(2+3)*4')?.value).toBe('20'));
  it('honours precedence', () => expect(ev('2+3*4')?.value).toBe('14'));
  it('handles unary minus', () => expect(ev('-3+10')?.value).toBe('7'));
  it('computes sqrt', () => expect(ev('sqrt(144)')?.value).toBe('12'));
  it('computes cos(0)', () => expect(ev('cos(0)')?.value).toBe('1'));
  it('knows pi', () => {
    const r = ev('2*pi');
    expect(r?.error).toBeUndefined();
    expect(r?.value?.startsWith('6.28')).toBe(true);
  });
  it('multiplies implicitly with a known variable', () => expect(ev('3x', new Map([['x', 5]]))?.value).toBe('15'));
  it('raises variables to powers', () => {
    const v = new Map<string, number>();
    ev('L = 6', v);
    const r = ev('L^2', v);
    expect(r?.value).toBe('36');
    expect(r?.error).toBeUndefined();
  });
  it('reports division by zero', () => expect(ev('5/0')?.error).toBeDefined());
  it('treats unit-like tokens as unknown variables', () => {
    const r = ev('5kg+2m');
    expect(r?.error).toBeDefined();
    expect(r?.value).toBeUndefined();
  });
  it('reports unknown variables', () => expect(ev('nope*2')?.error).toBeDefined());
  it('keeps prose-like failed assignments literal', () => expect(ev('note = buy milk')).toBeUndefined());
});
