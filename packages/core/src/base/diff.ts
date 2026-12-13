// Line diff (LCS), for node history; character changes, for edits that keep the cursor on its words.

export interface DiffOp {
  op: 'same' | 'add' | 'del';
  text: string;
}

/** Above this many LCS cells the middle is shown as replaced instead (very long notes). */
const MAX_CELLS = 4_000_000;

/** Line-by-line diff turning `a` into `b`. */
export function diffLines(a: readonly string[], b: readonly string[]): DiffOp[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const same = (text: string): DiffOp => ({ op: 'same', text });
  const x = a.slice(start, endA);
  const y = b.slice(start, endB);
  const n = x.length;
  const m = y.length;
  const mid: DiffOp[] = [];
  if (n * m > MAX_CELLS) {
    for (const text of x) mid.push({ op: 'del', text });
    for (const text of y) mid.push({ op: 'add', text });
  } else {
    // lcs[i][j] = LCS length of x[i..] and y[j..]
    const w = m + 1;
    const lcs = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        lcs[i * w + j] = x[i] === y[j] ? lcs[(i + 1) * w + j + 1]! + 1 : Math.max(lcs[(i + 1) * w + j]!, lcs[i * w + j + 1]!);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && x[i] === y[j]) {
        mid.push(same(x[i]!));
        i++;
        j++;
      } else if (j < m && (i === n || lcs[i * w + j + 1]! >= lcs[(i + 1) * w + j]!)) mid.push({ op: 'add', text: y[j++]! });
      else mid.push({ op: 'del', text: x[i++]! });
    }
  }
  return [...a.slice(0, start).map(same), ...mid, ...a.slice(endA).map(same)];
}

/** Replace `from..to` of the old text with `insert`. */
export interface TextChange {
  from: number;
  to: number;
  insert: string;
}

/** Above this many cells the changed middle is one replacement. */
const MAX_CHAR_CELLS = 1_000_000;

/** Small changes, in order, that turn `a` into `b`: an edit that adds marks around words then leaves the words alone. */
export function textChanges(a: string, b: string): TextChange[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  if (start === endA && start === endB) return [];
  const n = endA - start;
  const m = endB - start;
  if (n * m > MAX_CHAR_CELLS) return [{ from: start, to: endA, insert: b.slice(start, endB) }];
  const w = m + 1;
  const lcs = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i * w + j] = a[start + i] === b[start + j] ? lcs[(i + 1) * w + j + 1]! + 1 : Math.max(lcs[(i + 1) * w + j]!, lcs[i * w + j + 1]!);
    }
  }
  const out: TextChange[] = [];
  const put = (from: number, to: number, insert: string) => {
    const last = out.at(-1);
    if (last && last.to === from) {
      last.to = to;
      last.insert += insert;
    } else out.push({ from, to, insert });
  };
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[start + i] === b[start + j]) {
      i++;
      j++;
    } else if (j < m && (i === n || lcs[i * w + j + 1]! >= lcs[(i + 1) * w + j]!)) put(start + i, start + i, b[start + j++]!);
    else put(start + i, start + ++i, '');
  }
  return out;
}

/** Where a position of the old text is after `changes`; at an insert, `assoc` < 0 stays before it and > 0 goes after. */
export function mapPos(changes: readonly TextChange[], pos: number, assoc: -1 | 1): number {
  let shift = 0;
  for (const c of changes) {
    if (c.from > pos || (c.from === pos && c.to === pos && assoc < 0)) break;
    if (pos < c.to) return c.from + shift + (assoc > 0 ? c.insert.length : 0);
    shift += c.insert.length - (c.to - c.from);
  }
  return pos + shift;
}
