// A strict CSV reader (RFC 4180): quoted fields across lines, doubled quotes, comma, semicolon or tab between fields.
// It refuses what it can't read for sure (a stray quote, a row longer than the header) with the line it starts on.

export interface CsvTable {
  header: string[];
  rows: string[][];
  delimiter: ',' | ';' | '\t';
}

export interface CsvLimits {
  /** Rows after the header. */
  rows: number;
  columns: number;
  /** Characters in one field. */
  field: number;
}

const DELIMITERS = [',', ';', '\t'] as const;

/** The delimiter of the first record: the one seen most outside quotes (a comma when none). */
function delimiterOf(text: string): CsvTable['delimiter'] {
  const counts = new Map<string, number>();
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === '"') quoted = !quoted;
    else if (!quoted && (c === '\n' || c === '\r')) break;
    else if (!quoted && (DELIMITERS as readonly string[]).includes(c)) counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  let best: CsvTable['delimiter'] = ',';
  for (const d of DELIMITERS) if ((counts.get(d) ?? 0) > (counts.get(best) ?? 0)) best = d;
  return best;
}

/** The table, or why not. Blank lines are skipped; short rows are padded; header names are trimmed. */
export function parseCsv(input: string, limits: CsvLimits): CsvTable | { error: string } {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const delimiter = delimiterOf(text);
  const records: string[][] = [];
  const starts: number[] = [];
  let line = 1;
  let i = 0;
  const n = text.length;
  while (i < n) {
    const start = line;
    const record: string[] = [];
    for (;;) {
      let field = '';
      if (text[i] === '"') {
        i++;
        for (;;) {
          if (i >= n) return { error: `Line ${start}: a quoted field never ends` };
          const c = text[i]!;
          if (c === '"') {
            if (text[i + 1] === '"') {
              field += '"';
              i += 2;
              continue;
            }
            i++;
            break;
          }
          if (c === '\n') line++;
          field += c;
          i++;
          if (field.length > limits.field) return { error: `Line ${start}: a field is longer than ${limits.field} characters` };
        }
        if (i < n && text[i] !== delimiter && text[i] !== '\n' && text[i] !== '\r') return { error: `Line ${line}: text after a closing quote` };
      } else {
        while (i < n && text[i] !== delimiter && text[i] !== '\n' && text[i] !== '\r') {
          if (text[i] === '"') return { error: `Line ${line}: a quote inside a field that isn't quoted` };
          field += text[i];
          i++;
        }
        if (field.length > limits.field) return { error: `Line ${start}: a field is longer than ${limits.field} characters` };
      }
      record.push(field);
      if (record.length > limits.columns) return { error: `Line ${start}: more than ${limits.columns} columns` };
      if (i < n && text[i] === delimiter) {
        i++;
        continue;
      }
      break;
    }
    if (text[i] === '\r') i++;
    if (text[i] === '\n') i++;
    line++;
    if (record.length === 1 && record[0] === '') continue;
    records.push(record);
    starts.push(start);
    if (records.length > limits.rows + 1) return { error: `More than ${limits.rows} rows` };
  }
  const [head, ...rows] = records;
  if (!head) return { error: 'The file is empty' };
  const header = head.map((h, k) => h.trim() || `Column ${k + 1}`);
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r]!;
    if (row.length > header.length) return { error: `Line ${starts[r + 1]}: ${row.length} fields, but the header has ${header.length}` };
    while (row.length < header.length) row.push('');
  }
  return { header, rows, delimiter };
}
