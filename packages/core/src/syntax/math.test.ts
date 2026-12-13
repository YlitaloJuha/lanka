// Ported from WeaveTests/MathNodeEvaluatorTests.swift and SIUnitTests.swift
import { describe, expect, it } from 'vitest';
import { evalMath, formatNumber, parseInlineMath, type MathEvalError, type MathNode, type MathResult } from './math.ts';

function describeMathError(e: MathEvalError): string {
  switch (e.kind) {
    case 'undefinedVariable':
      return `Undefined variable: ${e.name}`;
    case 'emptyPlaceholder':
      return 'Empty placeholder — fill in a value';
    case 'divisionByZero':
      return 'Division by zero';
    case 'domainError':
      return e.message;
    case 'emptyRow':
      return 'Empty expression';
  }
}

const num = (value: number): MathNode => ({ type: 'number', value });
const value = (r: MathResult) => {
  if (!r.ok) throw new Error(describeMathError(r.error));
  return r.value;
};
const error = (r: MathResult) => {
  if (r.ok) throw new Error(`expected failure, got ${r.value}`);
  return describeMathError(r.error);
};
const none = new Map<string, number>();

describe('MathNodeEvaluator', () => {
  it('adds', () => expect(value(evalMath({ type: 'binaryOp', op: '+', left: num(2), right: num(3) }, none))).toBe(5));
  it('divides fractions', () => expect(value(evalMath({ type: 'fraction', numerator: num(10), denominator: num(4) }, none))).toBe(2.5));
  it('reports division by zero', () =>
    expect(error(evalMath({ type: 'fraction', numerator: num(10), denominator: num(0) }, none))).toContain('Division by zero'));
  it('raises powers', () => expect(value(evalMath({ type: 'power', base: num(3), exponent: num(2) }, none))).toBe(9));
  it('takes square roots', () => expect(value(evalMath({ type: 'radical', radicand: num(16), index: 2 }, none))).toBe(4));
  it('resolves variables', () =>
    expect(value(evalMath({ type: 'binaryOp', op: '×', left: { type: 'variable', name: 'x' }, right: num(3) }, new Map([['x', 7]])))).toBe(21));
  it('reports undefined variables', () => expect(error(evalMath({ type: 'variable', name: 'y' }, none))).toContain('y'));
  it('computes sin', () => expect(value(evalMath({ type: 'function', name: 'sin', argument: num(0) }, none))).toBeCloseTo(0, 10));
  it('computes abs', () => expect(value(evalMath({ type: 'function', name: 'abs', argument: num(-10) }, none))).toBe(10));
  it('reports empty placeholders', () => expect(error(evalMath({ type: 'placeholder' }, none))).toContain('placeholder'));

  it('honours degrees mode for trig', () => {
    const sin90 = parseInlineMath('sin(90)')!.node;
    expect(value(evalMath(sin90, none, { degrees: true }))).toBeCloseTo(1, 12);
    expect(value(evalMath(parseInlineMath('asin(1)')!.node, none, { degrees: true }))).toBeCloseTo(90, 10);
    expect(value(evalMath(parseInlineMath('asin(1)')!.node, none))).toBeCloseTo(Math.PI / 2, 12);
  });

  it('checks function domains', () => {
    expect(error(evalMath(parseInlineMath('sqrt(-4)')!.node, none))).toContain('negative');
    expect(error(evalMath(parseInlineMath('ln(0)')!.node, none))).toContain('positive');
    expect(error(evalMath(parseInlineMath('acos(2)')!.node, none))).toContain('[-1, 1]');
    expect(value(evalMath({ type: 'radical', radicand: num(-27), index: 3 }, none))).toBe(-3);
    expect(error(evalMath({ type: 'radical', radicand: num(-16), index: 4 }, none))).toContain('even root');
  });
});

describe('InlineMathParser', () => {
  it('rejects garbage and unknown characters', () => {
    expect(parseInlineMath('2 +')).toBeUndefined();
    expect(parseInlineMath('2 $ 3')).toBeUndefined();
    expect(parseInlineMath('(2')).toBeUndefined();
    expect(parseInlineMath('')).toBeUndefined();
  });

  it('parses scientific numbers and pi', () => {
    expect(value(evalMath(parseInlineMath('1.5e3 + 2E-1')!.node, none))).toBe(1500.2);
    expect(value(evalMath(parseInlineMath('π')!.node, none))).toBe(Math.PI);
  });

  it('accepts typographic operators', () => {
    expect(value(evalMath(parseInlineMath('6 × 2 ÷ 3 − 1')!.node, none))).toBe(3);
  });

  it('flags strong signals and lone identifiers', () => {
    expect(parseInlineMath('5 and')?.hasStrongSignal).toBe(false);
    expect(parseInlineMath('3x')?.hasStrongSignal).toBe(true);
    expect(parseInlineMath('a - b')?.hasStrongSignal).toBe(true);
    expect(parseInlineMath('width')?.loneIdentifier).toBe('width');
  });
});

describe('formatNumber (DimensionalValue)', () => {
  it('formats integers', () => expect(formatNumber(42)).toBe('42'));
  it('formats zero', () => expect(formatNumber(0)).toBe('0'));
  it('formats fractions', () => expect(formatNumber(2.5)).toBe('2.5'));
  it('groups thousands', () => expect(formatNumber(12000)).toBe('12,000'));
  it('shows a dash for non-finite values', () => expect(formatNumber(Infinity)).toBe('—'));
  it('uses scientific notation for small magnitudes', () => expect(formatNumber(0.000012345)).toBe('1.23 × 10⁻⁵'));
  it('uses scientific notation for large non-integers', () => expect(formatNumber(2666666.5)).toBe('2.67 × 10⁶'));
  it('keeps at most four decimals', () => expect(formatNumber(Math.PI)).toBe('3.1416'));
  it('formats an integer mantissa without decimals', () => expect(formatNumber(3e-5)).toBe('3 × 10⁻⁵'));
});
