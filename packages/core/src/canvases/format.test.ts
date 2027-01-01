import { describe, expect, it } from 'vitest';
import {
  PAGE_BREAK,
  decodeManifest,
  defaultContentPath,
  encodeManifest,
  isSafeRelPath,
  joinPages,
  linkNoteText,
  newBlock,
  sanitizeFolderName,
  splitPages,
} from './format.ts';

const ID = '1A2B3C4D-0000-0000-0000-000000000001';

describe('forgiving decode', () => {
  it('fills defaults for a partial manifest', () => {
    const m = decodeManifest({ title: 'Mini', blocks: [{ id: ID, type: 'smartNode' }] });
    expect(m.format).toBe(1);
    expect(m.title).toBe('Mini');
    expect(m.viewport.zoom).toBe(1);
    expect(m.blocks).toHaveLength(1);
    expect(m.blocks[0]!.w).toBe(280);
    expect(m.blocks[0]!.markdownMode).toBe('auto');
    expect(m.blocks[0]!.style.hideHeader).toBe(false);
    expect(m.blocks[0]!.content).toBeUndefined();
  });

  it('keeps given keys of a partial nested object', () => {
    const m = decodeManifest({ title: 'V', viewport: { zoom: 2.5 } });
    expect(m.viewport.zoom).toBe(2.5);
    expect(m.viewport.centerX).toBe(0);
  });

  it('defaults an empty object to an untitled canvas with an id', () => {
    const m = decodeManifest({});
    expect(m.title).toBe('Untitled Canvas');
    expect(m.id).toMatch(/^[0-9A-F-]{36}$/);
  });

  it('uses the fallback date for missing or bad dates', () => {
    const m = decodeManifest({ createdAt: 'nope' }, { fallbackDate: '2026-01-02T03:04:05Z' });
    expect(m.createdAt).toBe('2026-01-02T03:04:05Z');
    expect(m.updatedAt).toBe('2026-01-02T03:04:05Z');
  });

  it('normalizes dates to second-precision ISO', () => {
    expect(decodeManifest({ createdAt: '2026-10-16T08:00:00.123+02:00' }).createdAt).toBe('2026-10-16T06:00:00Z');
  });

  it('coerces wrong types instead of failing', () => {
    const m = decodeManifest({ isPinned: 'true', blocks: [{ id: ID, x: '12', y: 'abc', style: 'x' }, 7, null] });
    expect(m.isPinned).toBe(true);
    expect(m.blocks).toHaveLength(1);
    expect(m.blocks[0]!.x).toBe(12);
    expect(m.blocks[0]!.y).toBe(0);
    expect(m.blocks[0]!.style.isLocked).toBe(false);
  });

  it('rejects a non-object manifest', () => {
    expect(() => decodeManifest([])).toThrow();
    expect(() => decodeManifest('x')).toThrow();
  });

  it('passes unknown keys through a round trip', () => {
    const m = decodeManifest({
      title: 'X',
      future: { a: 1 },
      blocks: [{ id: ID, type: 'drawing', drawing: { background: 'white' }, content: 'drawings/a.json' }],
    });
    const again = decodeManifest(JSON.parse(encodeManifest(m)));
    expect(again.future).toEqual({ a: 1 });
    expect(again.blocks[0]!.type).toBe('drawing');
    expect(again.blocks[0]!.drawing).toEqual({ background: 'white' });
    expect(again.blocks[0]!.content).toBe('drawings/a.json');
  });

  it('drops the removed pen’s ink from old files, on the canvas and on notes', () => {
    const stroke = { id: 'a', colour: 'pink', points: [1, 2, 3, 4], at: '2026-10-30T10:00:00Z' };
    const m = decodeManifest({ title: 'Old', ink: [stroke], blocks: [{ id: ID, ink: [stroke, 'bad'] }] });
    expect(m).not.toHaveProperty('ink');
    expect(m.blocks[0]).not.toHaveProperty('ink');
    expect(encodeManifest(m)).not.toContain('"ink"');
  });

  it('replaces unsafe ids and drops unsafe content paths', () => {
    const m = decodeManifest({ blocks: [{ id: '../../etc', content: '../secret.md' }] });
    expect(m.blocks[0]!.id).not.toContain('/');
    expect(m.blocks[0]!.content).toBeUndefined();
  });
});

describe('paths', () => {
  it('derives body paths by type', () => {
    expect(defaultContentPath({ id: ID, type: 'smartNode' })).toBe(`text/${ID}.md`);
    expect(defaultContentPath({ id: ID, type: 'file' })).toBe(`files/${ID}.json`);
    expect(defaultContentPath({ id: ID, type: 'drawing' })).toBeUndefined();
  });

  it('accepts only relative paths inside the folder', () => {
    expect(isSafeRelPath('text/a.md')).toBe(true);
    for (const bad of ['', '/abs', '../x', 'a/../b', 'a//b', 'C:/x', 'a\\b', './a']) {
      expect(isSafeRelPath(bad)).toBe(false);
    }
  });

  it('sanitizes folder names', () => {
    expect(sanitizeFolderName('Meeting Notes')).toBe('Meeting Notes');
    expect(sanitizeFolderName('a/b\\c:d*e?')).toBe('a-b-c-d-e-');
    expect(sanitizeFolderName('  ..hidden. ')).toBe('hidden');
    expect(sanitizeFolderName('   ')).toBe('Untitled Canvas');
  });
});

describe('canonical encode', () => {
  it('sorts keys and nodes, and writes canonical text paths', () => {
    const m = decodeManifest({ id: 'C', title: 'C', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' });
    m.blocks = [
      newBlock({ id: 'B', z: 1, content: 'notes/custom.md' }, '2026-01-01T00:00:00Z'),
      newBlock({ id: 'A', z: 0 }, '2026-01-01T00:00:00Z'),
    ];
    const json = encodeManifest(m);
    const parsed = JSON.parse(json);
    expect(parsed.blocks.map((b: { id: string }) => b.id)).toEqual(['A', 'B']);
    expect(parsed.blocks[1].content).toBe('text/B.md');
    expect(Object.keys(parsed)).toEqual(Object.keys(parsed).sort());
    expect(json.endsWith('\n')).toBe(true);
  });

  it('is stable across decode → encode', () => {
    const m = decodeManifest({ title: 'Stable' });
    m.blocks = [newBlock({ text: { title: 'T' } })];
    const once = encodeManifest(m);
    expect(encodeManifest(decodeManifest(JSON.parse(once)))).toBe(once);
  });
});

describe('pages', () => {
  it('splits on page marker lines', () => {
    expect(splitPages(`a\n${PAGE_BREAK}\nb\n  <!--page-->  \nc`)).toEqual(['a', 'b', 'c']);
  });

  it('returns one page for a body without markers', () => {
    expect(splitPages('')).toEqual(['']);
    expect(splitPages('# x\ny')).toEqual(['# x\ny']);
  });

  it('round-trips join → split', () => {
    for (const pages of [['a'], ['a\n', 'b'], ['', ''], ['x\n\ny', '', 'z\n']]) {
      expect(splitPages(joinPages(pages))).toEqual(pages);
    }
  });

  it('normalizes CRLF', () => {
    expect(splitPages('a\r\nb\r\n<!-- page -->\r\nc')).toEqual(['a\nb', 'c']);
  });

  it('does not treat inline markers as breaks', () => {
    expect(splitPages('text <!-- page --> more')).toEqual(['text <!-- page --> more']);
  });
});

describe('spec tracking fields', () => {
  const block = (fields: Record<string, unknown>) => decodeManifest({ blocks: [{ id: ID, ...fields }] }).blocks[0]!;

  it('keeps a valid state, due date and owner through a round trip', () => {
    const m = decodeManifest({ blocks: [{ id: ID, state: 'in-progress', due: '2026-11-20', owner: '@[Ann Lee](user:u1)', mood: 'kept' }] });
    const again = decodeManifest(JSON.parse(encodeManifest(m))).blocks[0]!;
    expect([again.state, again.due, again.owner, again.mood]).toEqual(['in-progress', '2026-11-20', '@[Ann Lee](user:u1)', 'kept']);
  });

  it('drops values it cannot read, and old files have none', () => {
    expect(block({ state: 'blocked', due: '2026-02-30', owner: '   ' })).toMatchObject({ state: undefined, due: undefined, owner: undefined });
    expect(block({ due: 20261120, owner: 42 })).toMatchObject({ due: undefined, owner: undefined });
    expect(block({ owner: 'x'.repeat(201) }).owner).toBeUndefined();
    expect(encodeManifest(decodeManifest({ blocks: [{ id: ID }] }))).not.toMatch(/"(state|due|owner)"/);
  });

  it('cuts a full ISO time to its date and tidies an owner', () => {
    expect(block({ due: '2026-11-20T09:30:00Z', owner: '  Ann   Lee ' })).toMatchObject({ due: '2026-11-20', owner: 'Ann Lee' });
  });
});

describe('link notes', () => {
  it('a pasted address is a note with the bare link', () => {
    expect(linkNoteText('https://example.com')).toBe('https://example.com');
    expect(linkNoteText('https://example.com', 'More')).toBe('https://example.com\n\nMore');
  });
});

it('protects the Windows device stem and leaves a valid end after truncation', () => {
  expect(sanitizeFolderName('CON.txt')).toBe('CON-.txt');
  expect(sanitizeFolderName('lPt².report.md')).toBe('lPt²-.report.md');
  expect(sanitizeFolderName('com1')).toBe('com1-');
  expect(sanitizeFolderName('company')).toBe('company');
  expect(sanitizeFolderName('a'.repeat(118) + ' .later')).toBe('a'.repeat(118));
  expect(sanitizeFolderName('a'.repeat(119) + '🦊')).toBe('a'.repeat(119));
});
