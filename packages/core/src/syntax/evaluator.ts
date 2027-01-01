// Lanka syntax in Text Node bodies: `@name = expr` rows, `@` mentions, `!(expr)` math.
// Port of Weave's SmartNodeEvaluator.swift. Offsets are UTF-16, like JS strings.

import { evalMath, formatNumber, parseInlineMath, type EvalOptions, type MathEvalError, type MathNode, type Variables } from './math.ts';

export interface AtMention {
  location: number;
  length: number;
  name: string;
}

export interface InlineMathSpan {
  location: number;
  length: number;
  expr: string;
}

export interface InlineMathResult {
  lhs: string;
  value?: string;
  error?: string;
  isAssignment: boolean;
}

/** Result of one `@` row: output for an assignment or query, or an error. Prose rows have neither. */
export interface RowResult {
  output?: string;
  error?: string;
}

const isLetter = (c: string | undefined) => c !== undefined && /\p{L}/u.test(c);
const isNumber = (c: string | undefined) => c !== undefined && /\p{N}/u.test(c);
const isIdentStart = (c: string | undefined) => isLetter(c) || c === '_';
const isIdentChar = (c: string | undefined) => isLetter(c) || isNumber(c) || c === '_';

// --- Finders ---

export function findAtMentions(text: string): AtMention[] {
  const out: AtMention[] = [];
  let i = 0;
  while (i < text.length) {
    if (text[i] === '@' && isIdentStart(charAt(text, i + 1))) {
      let j = i + 1;
      while (j < text.length && isIdentChar(charAt(text, j))) j += charAt(text, j)!.length;
      out.push({ location: i, length: j - i, name: text.slice(i + 1, j) });
      i = j;
    } else i++;
  }
  return out;
}

/** The full code point at UTF-16 index `i`. */
const charAt = (s: string, i: number): string | undefined => (i < s.length ? String.fromCodePoint(s.codePointAt(i)!) : undefined);

/** `!(expr)` spans with depth-matched parens. Skips inline code, `\!(`, empty spans and spans crossing a newline. */
export function findInlineMath(text: string): InlineMathSpan[] {
  const spans: InlineMathSpan[] = [];
  let i = 0;
  while (i < text.length) {
    if (text[i] === '`') {
      let k = i + 1;
      while (k < text.length && text[k] !== '`') k++;
      i = k < text.length ? k + 1 : k;
      continue;
    }
    if (text[i] !== '!' || text[i + 1] !== '(') {
      i++;
      continue;
    }
    if (i > 0 && text[i - 1] === '\\') {
      i += 2;
      continue;
    }
    let depth = 1;
    let close = -1;
    for (let j = i + 2; j < text.length; j++) {
      const c = text[j];
      if (c === '\n') break;
      if (c === '(') depth++;
      else if (c === ')' && --depth === 0) {
        close = j;
        break;
      }
    }
    if (close > i + 2) {
      spans.push({ location: i, length: close + 1 - i, expr: text.slice(i + 2, close) });
      i = close + 1;
    } else i++;
  }
  return spans;
}

// --- `@` rows ---

type RowKind = { kind: 'assignment'; name: string; rhs: string } | { kind: 'query'; expr: string } | { kind: 'prose' };

export interface EvaluatedRow extends RowResult {
  kind: 'assignment' | 'query' | 'prose';
  /** Assignment name. */
  name?: string;
  /** The right-hand side was a plain number literal. */
  literal?: boolean;
}

/** Evaluates one row, adding an assignment's value to `variables`. */
export function evaluateRow(row: string, variables: Map<string, number>): EvaluatedRow {
  const k = classify(row);
  if (k.kind === 'assignment') {
    return { kind: 'assignment', name: k.name, literal: parseNumber(k.rhs) !== undefined, ...evaluateAssignment(k.name, k.rhs, variables) };
  }
  if (k.kind === 'query') {
    const v = evaluateExpression(k.expr, variables);
    return v !== undefined ? { kind: 'query', output: formatNumber(v) } : { kind: 'query', error: diagnoseError(k.expr, variables) };
  }
  return { kind: 'prose' };
}

function classify(content: string): RowKind {
  const trimmed = content.trim();
  if (!trimmed) return { kind: 'prose' };
  const assignment = parseAssignment(trimmed);
  if (assignment) return { kind: 'assignment', ...assignment };
  if (findAtMentions(trimmed).length > 0 && looksLikeBareExpression(trimmed)) return { kind: 'query', expr: stripSigils(trimmed) };
  return { kind: 'prose' };
}

function parseAssignment(trimmed: string): { name: string; rhs: string } | undefined {
  const m = /^@([\p{L}_][\p{L}\p{N}_]*)\s*=(.*)$/su.exec(trimmed);
  if (!m) return undefined;
  const rhs = m[2]!.trim();
  return rhs ? { name: m[1]!, rhs: stripSigils(rhs) } : undefined;
}

const looksLikeBareExpression = (trimmed: string) => {
  const tokens = trimmed.split(/\s+/).filter(Boolean);
  return tokens.length > 0 && tokens.every(isValidExpressionToken);
};

function isValidExpressionToken(token: string): boolean {
  if (token.length === 1 && '+-*/'.includes(token)) return true;
  if (token.startsWith('@')) return /^@[\p{L}_][\p{L}\p{N}_]*$/u.test(token);
  if (parseNumber(token) !== undefined) return true;
  const segments = splitAroundOperators(token);
  return segments.length > 1 && segments.every(isValidExpressionToken);
}

function splitAroundOperators(token: string): string[] {
  const out: string[] = [];
  let current = '';
  for (const ch of token) {
    if ('+-*/'.includes(ch)) {
      if (current) out.push(current);
      current = '';
      out.push(ch);
    } else current += ch;
  }
  if (current) out.push(current);
  return out;
}

/** `@name` → `name`, for the evaluator. */
const stripSigils = (expr: string) => expr.replace(/@(?=[\p{L}_])/gu, '');

function evaluateAssignment(name: string, rhs: string, variables: Map<string, number>): RowResult {
  const trimmed = rhs.trim();
  if (!trimmed) return {};
  const v = parseNumber(trimmed) ?? evaluateExpression(trimmed, variables);
  if (v === undefined) return { error: diagnoseError(trimmed, variables) };
  variables.set(name, v);
  return { output: formatNumber(v) };
}

function diagnoseError(rhs: string, variables: Variables): string {
  for (const token of identifiers(rhs.trim())) {
    if (!variables.has(token)) return `unknown variable "@${token}"`;
  }
  return 'invalid expression';
}

function identifiers(expr: string): string[] {
  const out: string[] = [];
  let current = '';
  for (const ch of expr) {
    if (isLetter(ch) || ch === '_' || (current && isLetter(current[0]) && isNumber(ch))) current += ch;
    else if (current) {
      out.push(current);
      current = '';
    }
  }
  if (current) out.push(current);
  return out;
}

/** A plain number literal, as Swift's `Double(String)` accepts it. */
export function parseNumber(text: string): number | undefined {
  const t = text.trim();
  if (!/^[+-]?(\d+(?:\.\d*)?|\.\d+)([eE][+-]?\d+)?$/.test(t) && !/^[+-]?(inf|infinity|nan)$/i.test(t)) return undefined;
  return Number(t.replace(/^([+-]?)inf(inity)?$/i, '$1Infinity'));
}

function evaluateExpression(expr: string, variables: Variables): number | undefined {
  const trimmed = expr.trim();
  if (!trimmed) return undefined;
  const direct = variables.get(trimmed) ?? parseNumber(trimmed);
  if (direct !== undefined) return direct;
  const tokens = tokenizeExpression(trimmed);
  return tokens.length > 0 ? evalTokens(tokens, variables) : undefined;
}

function tokenizeExpression(expr: string): string[] {
  const out: string[] = [];
  let current = '';
  for (const ch of expr) {
    if ('+-*/'.includes(ch)) {
      if (current.trim()) out.push(current.trim());
      current = '';
      out.push(ch);
    } else current += ch;
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

/** `* /` before `+ -`, left to right. */
function evalTokens(tokens: string[], variables: Variables): number | undefined {
  const values: number[] = [];
  const ops: string[] = [];
  for (const t of tokens) {
    if (t.length === 1 && '+-*/'.includes(t)) ops.push(t);
    else {
      const v = variables.get(t) ?? parseNumber(t);
      if (v === undefined) return undefined;
      values.push(v);
    }
  }
  if (values.length !== ops.length + 1) return undefined;
  const reduced = [values[0]!];
  const addOps: string[] = [];
  for (let i = 0; i < ops.length; i++) {
    const rhs = values[i + 1]!;
    if (ops[i] === '*' || ops[i] === '/') {
      const lhs = reduced.pop()!;
      if (ops[i] === '/' && rhs === 0) return undefined;
      reduced.push(ops[i] === '*' ? lhs * rhs : lhs / rhs);
    } else {
      addOps.push(ops[i]!);
      reduced.push(rhs);
    }
  }
  return addOps.reduce((acc, op, i) => (op === '+' ? acc + reduced[i + 1]! : acc - reduced[i + 1]!), reduced[0]!);
}

// --- Inline math ---

/**
 * Evaluates one `!(expr)` against `variables`, adding to it for `name = expr`.
 * Returns undefined when the content isn't meaningful math (so prose stays literal).
 */
export function evaluateInline(raw: string, variables: Map<string, number>, opts: EvalOptions = {}): InlineMathResult | undefined {
  const s = raw.trim();
  if (!s) return undefined;

  const split = splitAssignment(s);
  if (split && /^[\p{L}_][\p{L}\p{N}_]*$/u.test(split.name)) {
    const parsed = parseInlineMath(split.rhs);
    if (!parsed) return undefined;
    const r = evaluateNode(parsed.node, variables, opts);
    if (r.ok) {
      variables.set(split.name, r.value);
      return { lhs: split.name, value: formatNumber(r.value), isAssignment: true };
    }
    return parsed.hasStrongSignal ? { lhs: split.name, error: r.error, isAssignment: true } : undefined;
  }

  const parsed = parseInlineMath(s);
  if (!parsed) return undefined;
  const meaningful = parsed.hasStrongSignal || (parsed.loneIdentifier !== undefined && variables.has(parsed.loneIdentifier));
  if (!meaningful) return undefined;
  const r = evaluateNode(parsed.node, variables, opts);
  return r.ok ? { lhs: s, value: formatNumber(r.value), isAssignment: false } : { lhs: s, error: r.error, isAssignment: false };
}

function evaluateNode(node: MathNode, variables: Variables, opts: EvalOptions): { ok: true; value: number } | { ok: false; error: string } {
  const r = evalMath(node, variables, opts);
  return r.ok ? r : { ok: false, error: shortMessage(r.error) };
}

function shortMessage(e: MathEvalError): string {
  switch (e.kind) {
    case 'undefinedVariable':
      return `unknown variable ${e.name}`;
    case 'divisionByZero':
      return '÷ by zero';
    case 'domainError':
      return e.message;
    default:
      return 'invalid expression';
  }
}

/** Splits on the first top-level `=`; `==`, `<=`, `>=`, `!=` mean no assignment. */
function splitAssignment(expr: string): { name: string; rhs: string } | undefined {
  const i = expr.indexOf('=');
  if (i < 0) return undefined;
  const prev = i > 0 ? expr[i - 1]! : ' ';
  const next = expr[i + 1] ?? ' ';
  if ('=<>!'.includes(prev) || next === '=') return undefined;
  const name = expr.slice(0, i).trim();
  const rhs = expr.slice(i + 1).trim();
  return name && rhs ? { name, rhs } : undefined;
}
