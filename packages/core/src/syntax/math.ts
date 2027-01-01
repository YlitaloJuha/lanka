// Inline math: expression tree, `!(expr)` parser, evaluator, number formatting.
// Port of Weave's MathNode.swift, InlineMathParser.swift, MathNodeEvaluator.swift, SIUnit.swift.

export type MathOp = '+' | '−' | '×' | '÷';

export const MATH_FUNCS = ['sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'log', 'ln', 'exp', 'sqrt', 'abs', 'floor', 'ceil'] as const;
export type MathFunc = (typeof MATH_FUNCS)[number];

export type MathNode =
  | { type: 'placeholder' }
  | { type: 'number'; value: number }
  | { type: 'variable'; name: string }
  | { type: 'row'; children: MathNode[] }
  | { type: 'binaryOp'; op: MathOp; left: MathNode; right: MathNode }
  | { type: 'fraction'; numerator: MathNode; denominator: MathNode }
  | { type: 'radical'; radicand: MathNode; index: number }
  | { type: 'power'; base: MathNode; exponent: MathNode }
  | { type: 'function'; name: MathFunc; argument: MathNode }
  | { type: 'assignment'; name: string; value: MathNode }
  | { type: 'parens'; inner: MathNode };

export type Variables = ReadonlyMap<string, number>;

export type MathEvalError =
  | { kind: 'undefinedVariable'; name: string }
  | { kind: 'emptyPlaceholder' }
  | { kind: 'divisionByZero' }
  | { kind: 'domainError'; message: string }
  | { kind: 'emptyRow' };

export type MathResult = { ok: true; value: number } | { ok: false; error: MathEvalError };

export interface EvalOptions {
  /** Trig functions take and return degrees. Default radians. */
  degrees?: boolean;
}

const ok = (value: number): MathResult => ({ ok: true, value });
const fail = (error: MathEvalError): MathResult => ({ ok: false, error });
const domain = (message: string): MathResult => fail({ kind: 'domainError', message });

// --- Evaluator ---

export function evalMath(node: MathNode, vars: Variables, opts: EvalOptions = {}): MathResult {
  const deg = !!opts.degrees;
  const ev = (n: MathNode): MathResult => {
    switch (n.type) {
      case 'placeholder':
        return fail({ kind: 'emptyPlaceholder' });
      case 'number':
        return ok(n.value);
      case 'variable': {
        const v = vars.get(n.name);
        return v === undefined ? fail({ kind: 'undefinedVariable', name: n.name }) : ok(v);
      }
      case 'row':
        return n.children.length === 0 ? fail({ kind: 'emptyRow' }) : ev(n.children[0]!);
      case 'binaryOp':
        return binary(n.op, n.left, n.right);
      case 'fraction':
        return binary('÷', n.numerator, n.denominator);
      case 'radical':
        return radical(n.radicand, n.index);
      case 'power': {
        const b = ev(n.base);
        const e = ev(n.exponent);
        if (!b.ok) return b;
        if (!e.ok) return e;
        const value = Math.pow(b.value, e.value);
        return Number.isFinite(value) ? ok(value) : domain('Result is infinite');
      }
      case 'function':
        return fn(n.name, n.argument);
      case 'assignment':
        return ev(n.value);
      case 'parens':
        return ev(n.inner);
    }
  };

  const binary = (op: MathOp, left: MathNode, right: MathNode): MathResult => {
    const l = ev(left);
    const r = ev(right);
    if (!l.ok) return l;
    if (!r.ok) return r;
    switch (op) {
      case '+':
        return ok(l.value + r.value);
      case '−':
        return ok(l.value - r.value);
      case '×':
        return ok(l.value * r.value);
      case '÷':
        return r.value === 0 ? fail({ kind: 'divisionByZero' }) : ok(l.value / r.value);
    }
  };

  const radical = (radicand: MathNode, index: number): MathResult => {
    const r = ev(radicand);
    if (!r.ok) return r;
    const v = r.value;
    if (index === 2) return v < 0 ? domain('Cannot take square root of negative number') : ok(Math.sqrt(v));
    if (index === 3) return ok(Math.cbrt(v));
    if (v < 0 && index % 2 === 0) return domain('Cannot take even root of negative number');
    return ok(Math.pow(Math.abs(v), 1 / index) * (v < 0 ? -1 : 1));
  };

  const fn = (name: MathFunc, argument: MathNode): MathResult => {
    if (name === 'sqrt') return radical(argument, 2);
    const a = ev(argument);
    if (!a.ok) return a;
    const x = a.value;
    const toRad = deg ? Math.PI / 180 : 1;
    const fromRad = deg ? 180 / Math.PI : 1;
    switch (name) {
      case 'sin':
        return ok(Math.sin(x * toRad));
      case 'cos':
        return ok(Math.cos(x * toRad));
      case 'tan':
        return ok(Math.tan(x * toRad));
      case 'asin':
        return x < -1 || x > 1 ? domain('asin requires argument in [-1, 1]') : ok(Math.asin(x) * fromRad);
      case 'acos':
        return x < -1 || x > 1 ? domain('acos requires argument in [-1, 1]') : ok(Math.acos(x) * fromRad);
      case 'atan':
        return ok(Math.atan(x) * fromRad);
      case 'log':
        return x > 0 ? ok(Math.log10(x)) : domain('log requires positive argument');
      case 'ln':
        return x > 0 ? ok(Math.log(x)) : domain('ln requires positive argument');
      case 'exp':
        return ok(Math.exp(x));
      case 'abs':
        return ok(Math.abs(x));
      case 'floor':
        return ok(Math.floor(x));
      case 'ceil':
        return ok(Math.ceil(x));
    }
  };

  return ev(node);
}

// --- Parser ---

export interface ParsedMath {
  node: MathNode;
  /** An explicit math signal (operator, paren, function, digit stuck to a letter) tells math from prose. */
  hasStrongSignal: boolean;
  /** The sole identifier when the expression is one bareword. */
  loneIdentifier?: string;
}

type Token = { t: 'num'; v: number } | { t: 'ident'; v: string } | { t: 'op'; v: '+' | '-' | '*' | '/' | '^' } | { t: '(' } | { t: ')' };

const LETTER = /\p{L}/u;
const IDENT_CHAR = /[\p{L}\p{N}_]/u;
const DIGIT = /[0-9]/;

function tokenize(s: string): Token[] | undefined {
  const a = [...s];
  const tokens: Token[] = [];
  let i = 0;
  while (i < a.length) {
    const c = a[i]!;
    if (c === ' ' || c === '\t') {
      i++;
      continue;
    }
    if (DIGIT.test(c) || (c === '.' && i + 1 < a.length && DIGIT.test(a[i + 1]!))) {
      let num = '';
      while (i < a.length && (DIGIT.test(a[i]!) || a[i] === '.')) num += a[i++];
      if (i < a.length && (a[i] === 'e' || a[i] === 'E')) {
        let j = i + 1;
        if (j < a.length && (a[j] === '+' || a[j] === '-')) j++;
        if (j < a.length && DIGIT.test(a[j]!)) {
          num += 'e';
          i++;
          if (a[i] === '+' || a[i] === '-') num += a[i++];
          while (i < a.length && DIGIT.test(a[i]!)) num += a[i++];
        }
      }
      if (!/^(\d+(?:\.\d*)?|\.\d+)(e[+-]?\d+)?$/.test(num)) return undefined;
      tokens.push({ t: 'num', v: Number(num) });
      continue;
    }
    if (LETTER.test(c) || c === '_') {
      let id = '';
      while (i < a.length && IDENT_CHAR.test(a[i]!)) id += a[i++];
      tokens.push({ t: 'ident', v: id });
      continue;
    }
    switch (c) {
      case '+':
        tokens.push({ t: 'op', v: '+' });
        break;
      case '-':
      case '−':
        tokens.push({ t: 'op', v: '-' });
        break;
      case '*':
      case '×':
      case '·':
        tokens.push({ t: 'op', v: '*' });
        break;
      case '/':
      case '÷':
        tokens.push({ t: 'op', v: '/' });
        break;
      case '^':
        tokens.push({ t: 'op', v: '^' });
        break;
      case '(':
        tokens.push({ t: '(' });
        break;
      case ')':
        tokens.push({ t: ')' });
        break;
      default:
        return undefined;
    }
    i++;
  }
  return tokens;
}

function strongSignal(s: string): boolean {
  if (/[+*/^()×÷·−]/.test(s)) return true;
  if (/[\p{L}\p{N}_).²³]\s*-/u.test(s)) return true;
  return /\d[A-Za-zπ]/.test(s);
}

/** Parses a `!( … )` expression: `+ - * / ^`, parens, unary minus, implicit multiplication, functions, `pi`. */
export function parseInlineMath(s: string): ParsedMath | undefined {
  const tokens = tokenize(s);
  if (!tokens || tokens.length === 0) return undefined;
  let pos = 0;
  const peek = () => tokens[pos];
  const isOp = (tok: Token | undefined, ...ops: string[]) => tok?.t === 'op' && ops.includes(tok.v);

  // expr → term (('+'|'-') term)*
  const expr = (): MathNode | undefined => {
    let left = term();
    if (!left) return undefined;
    while (isOp(peek(), '+', '-')) {
      const op = (peek() as { v: string }).v;
      pos++;
      const right = term();
      if (!right) return undefined;
      left = { type: 'binaryOp', op: op === '+' ? '+' : '−', left, right };
    }
    return left;
  };

  // term → power (('*'|'/'|implicit) power)*
  const term = (): MathNode | undefined => {
    let left = power();
    if (!left) return undefined;
    for (;;) {
      const tok = peek();
      if (isOp(tok, '*', '/')) {
        pos++;
        const right = power();
        if (!right) return undefined;
        left = { type: 'binaryOp', op: (tok as { v: string }).v === '*' ? '×' : '÷', left, right };
      } else if (tok?.t === 'num' || tok?.t === '(' || tok?.t === 'ident') {
        const right = power();
        if (!right) return undefined;
        left = { type: 'binaryOp', op: '×', left, right };
      } else return left;
    }
  };

  // power → unary ('^' power)?   (right-associative)
  const power = (): MathNode | undefined => {
    const base = unary();
    if (!base) return undefined;
    if (isOp(peek(), '^')) {
      pos++;
      const exponent = power();
      return exponent ? { type: 'power', base, exponent } : undefined;
    }
    return base;
  };

  // unary → '-' unary | primary   (multiply by -1)
  const unary = (): MathNode | undefined => {
    if (isOp(peek(), '-')) {
      pos++;
      const operand = unary();
      return operand ? { type: 'binaryOp', op: '×', left: { type: 'number', value: -1 }, right: operand } : undefined;
    }
    return primary();
  };

  const primary = (): MathNode | undefined => {
    const tok = peek();
    if (tok?.t === 'num') {
      pos++;
      return { type: 'number', value: tok.v };
    }
    if (tok?.t === '(') {
      pos++;
      const inner = expr();
      if (!inner || peek()?.t !== ')') return undefined;
      pos++;
      return { type: 'parens', inner };
    }
    if (tok?.t === 'ident') {
      pos++;
      if (tok.v === 'pi' || tok.v === 'π') return { type: 'number', value: Math.PI };
      const name = tok.v.toLowerCase() as MathFunc;
      if (MATH_FUNCS.includes(name) && peek()?.t === '(') {
        pos++;
        const argument = expr();
        if (!argument || peek()?.t !== ')') return undefined;
        pos++;
        return { type: 'function', name, argument };
      }
      return { type: 'variable', name: tok.v };
    }
    return undefined;
  };

  const node = expr();
  if (!node || pos !== tokens.length) return undefined;
  const lone = tokens.length === 1 && tokens[0]!.t === 'ident' ? tokens[0]!.v : undefined;
  return { node, hasStrongSignal: strongSignal(s), loneIdentifier: lone };
}

// --- Number formatting ---

const integerFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const fractionFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 4 });
const SUPERSCRIPT: Record<string, string> = {
  '-': '⁻',
  '0': '⁰',
  '1': '¹',
  '2': '²',
  '3': '³',
  '4': '⁴',
  '5': '⁵',
  '6': '⁶',
  '7': '⁷',
  '8': '⁸',
  '9': '⁹',
};

/** Grouped integers, ≤4 decimals in the normal range, else `2.67 × 10⁶`. */
export function formatNumber(v: number): string {
  if (!Number.isFinite(v)) return '—';
  if (v === 0) return '0';
  const abs = Math.abs(v);
  if (v === Math.round(v) && abs < 1e15) return integerFormat.format(v);
  if (abs >= 1e-3 && abs < 1e6) return fractionFormat.format(v);
  const exp = Math.floor(Math.log10(abs));
  const mantissa = v / Math.pow(10, exp);
  const m = mantissa === Math.round(mantissa) ? mantissa.toFixed(0) : String(Number(mantissa.toPrecision(3)));
  return `${m} × 10${[...String(exp)].map((c) => SUPERSCRIPT[c] ?? c).join('')}`;
}
