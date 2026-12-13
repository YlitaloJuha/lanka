import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { newBlock } from './format.ts';
import { applyTextDiff, docFiles, filesMap, folderDocOfNode, insertNode, nodePages, nodesMap } from './ydoc.ts';

const T0 = '2026-01-01T00:00:00Z';

describe('insertNode', () => {
  it('stores each page of a note as its own Y.Text', () => {
    const doc = new Y.Doc();
    insertNode(doc, newBlock({ id: 'N1', x: 10, y: 20, text: { title: 'Notes' } }, T0), '# Notes\n- one\n<!-- page -->\npage two');
    const pages = nodePages(nodesMap(doc).get('N1')!)!;
    expect(pages.length).toBe(2);
    expect(pages.get(1).toString()).toBe('page two');
  });
});

describe('applyTextDiff', () => {
  const run = (a: string, b: string) => {
    const t = new Y.Doc().getText('t');
    t.insert(0, a);
    applyTextDiff(t, b);
    return t.toString();
  };

  it('produces the target text', () => {
    for (const [a, b] of [
      ['', 'x'],
      ['x', ''],
      ['hello world', 'hello brave world'],
      ['abc', 'xbc'],
      ['aaa', 'aa'],
      ['same', 'same'],
    ] as const) {
      expect(run(a, b)).toBe(b);
    }
  });

  it('keeps surrogate pairs intact', () => {
    expect(run('a😀b', 'a😃b')).toBe('a😃b');
    expect(run('😀', '😀😀')).toBe('😀😀');
  });
});

describe('folderDocOfNode', () => {
  it('gives the canvas meta and that note only, with its body; nothing for a missing note', () => {
    const doc = new Y.Doc();
    doc.getMap('meta').set('title', 'Tracked');
    insertNode(doc, newBlock({ id: 'N1', state: 'planned', owner: 'Ann Admin' }, T0), 'Plan');
    insertNode(doc, newBlock({ id: 'N2' }, T0), 'Other');
    const one = folderDocOfNode(doc, 'N1', T0);
    expect(one.manifest.title).toBe('Tracked');
    expect(one.manifest.blocks.map((b) => b.id)).toEqual(['N1']);
    expect(one.bodies).toEqual({ N1: 'Plan' });
    expect(folderDocOfNode(doc, 'missing', T0).manifest.blocks).toEqual([]);
  });

  it('drops a node with an unsafe id', () => {
    const doc = new Y.Doc();
    nodesMap(doc).set('../bad', new Y.Map());
    expect(folderDocOfNode(doc, '../bad', T0).manifest.blocks).toEqual([]);
  });
});

describe('files map (blobs named by hash)', () => {
  const hash = 'a'.repeat(64);
  it('reads only well-formed entries under files/', () => {
    const doc = new Y.Doc();
    filesMap(doc).set('files/N9.png', { sha256: hash, size: 12, mime: 'image/png' });
    filesMap(doc).set('../escape.png', { sha256: hash, size: 1, mime: 'image/png' });
    filesMap(doc).set('files/bad.png', { sha256: 'nope', size: 1, mime: 'image/png' });
    filesMap(doc).set('files/neg.png', { sha256: hash, size: -1, mime: 'image/png' });
    expect([...docFiles(doc)]).toEqual([['files/N9.png', { sha256: hash, size: 12, mime: 'image/png' }]]);
  });
});
