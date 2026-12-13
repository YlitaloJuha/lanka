import { describe, expect, it } from 'vitest';
import { parseCsv } from './csv.ts';

const LIMITS = { rows: 100, columns: 50, field: 1000 };

describe('CSV', () => {
  it('reads quoted fields across lines, doubled quotes, CRLF and a BOM', () => {
    const t = parseCsv('﻿a,b,c\r\n1,"two, ""2""\nlines",3\r\n\r\n4,,\n', LIMITS);
    expect(t).toEqual({ header: ['a', 'b', 'c'], rows: [['1', 'two, "2"\nlines', '3'], ['4', '', '']], delimiter: ',' });
  });

  it('finds semicolons and tabs', () => {
    expect(parseCsv('a;b\n1;"x;y"', LIMITS)).toMatchObject({ delimiter: ';', rows: [['1', 'x;y']] });
    expect(parseCsv('a\tb\n1\t2', LIMITS)).toMatchObject({ delimiter: '\t', rows: [['1', '2']] });
  });

  it('refuses what it cannot read for sure, with the line', () => {
    expect(parseCsv('a,b\n1,"open\nstill', LIMITS)).toEqual({ error: 'Line 2: a quoted field never ends' });
    expect(parseCsv('a,b\n"x\ny",2\n1,2,3', LIMITS)).toEqual({ error: 'Line 4: 3 fields, but the header has 2' });
    expect(parseCsv('', LIMITS)).toEqual({ error: 'The file is empty' });
  });
});
