import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { cleanSourcePath, decodeManifest, encodeManifest, fileCovers, filesMatch, MAX_FILE, MAX_FILES, trackFile, trackFiles, type FolderDoc } from '../canvases/format.ts';
import { fileUrl, githubRepo } from './git-hosts.ts';
import { itemsOf, patchNodeTrack } from '../tracking/track.ts';
import { parseTrackLine, patchTrackLine, trackEdit, trackLineText } from '../diagrams/track-lines.ts';
import { nodesMap } from '../canvases/ydoc.ts';

const doc = (blocks: Record<string, unknown>[], bodies: Record<string, string>): FolderDoc => ({ manifest: decodeManifest({ title: 'T', blocks }), bodies });
const fence = (code: string) => '```mermaid\n' + code + '\n```';
const FC = 'flowchart LR\n    A[Cart] --> B[Pay]';

describe('a repo path', () => {
  it('is cleaned like a source path, with spaces inside names, and a folder keeps its slash', () => {
    expect(trackFile('src/cart.ts')).toBe('src/cart.ts');
    expect(trackFile('./src/cart.ts')).toBe('src/cart.ts');
    expect(trackFile('/src/')).toBe('src/');
    expect(trackFile('  docs/Board guide.md ')).toBe('docs/Board guide.md');
    expect(trackFile('src/a, b.ts')).toBe('src/a, b.ts');
    for (const bad of ['', '/', '../etc/passwd', 'src/../x', 'a//b', 'docs/ x.md', 'a b /c', 'src\\win.ts', 'a?b', 7, null]) expect(trackFile(bad)).toBeUndefined();
    expect(trackFile('x'.repeat(MAX_FILE))).toBe('x'.repeat(MAX_FILE));
    expect(trackFile('x'.repeat(MAX_FILE + 1))).toBeUndefined();
    expect(trackFile(`${'x'.repeat(MAX_FILE)}/`)).toBeUndefined();
  });

  it('keeps source paths as they were: no spaces there', () => {
    expect(cleanSourcePath('docs/Board guide.md')).toBeUndefined();
    expect(cleanSourcePath('docs/Board guide.md', true)).toBe('docs/Board guide.md');
    expect(cleanSourcePath('api/openapi.yaml')).toBe('api/openapi.yaml');
  });

  it('lists each path once, exact case, up to the cap', () => {
    expect(trackFiles(['src/a.ts', 'src/a.ts', 'Src/a.ts', 'bad/../x', 'src/'])).toEqual(['src/a.ts', 'Src/a.ts', 'src/']);
    expect(trackFiles(Array.from({ length: MAX_FILES + 5 }, (_, i) => `f${i}.ts`))).toHaveLength(MAX_FILES);
    expect(trackFiles('src/a.ts')).toBeUndefined();
    expect(trackFiles([])).toBeUndefined();
  });

  it('covers itself and, for a folder, what it holds', () => {
    expect(fileCovers('src/cart.ts', 'src/cart.ts')).toBe(true);
    expect(fileCovers('src/', 'src/cart.ts')).toBe(true);
    expect(fileCovers('src/', 'src/')).toBe(true);
    expect(fileCovers('src', 'src/cart.ts')).toBe(false);
    expect(fileCovers('src/cart.ts', 'src/cart.tsx')).toBe(false);
    expect(fileCovers('src/', 'srcs/x.ts')).toBe(false);
  });

  it('meets a filter when one covers the other, whichever is the folder', () => {
    expect(filesMatch(['src/cart.ts'], 'src/cart.ts')).toBe(true);
    expect(filesMatch(['src/'], 'src/cart.ts')).toBe(true);
    expect(filesMatch(['src/cart.ts'], 'src/')).toBe(true);
    expect(filesMatch(['src/board/'], 'src/')).toBe(true);
    expect(filesMatch(['src/'], 'src/board/')).toBe(true);
    expect(filesMatch(['docs/a.md', 'src/cart.ts'], 'src/')).toBe(true);
    // A folder typed without its slash
    expect(filesMatch(['src/cart.ts'], 'src')).toBe(true);
    expect(filesMatch(['src/'], 'src')).toBe(true);
    expect(filesMatch(['src/board.ts'], 'src/board')).toBe(false);
    expect(filesMatch(['srcs/x.ts'], 'src/')).toBe(false);
    expect(filesMatch(['src/cart.ts'], 'src/cart.tsx')).toBe(false);
    expect(filesMatch(['src/cart.ts'], 'SRC/cart.ts')).toBe(false);
    expect(filesMatch(undefined, 'src/')).toBe(false);
  });

  it('opens on its host at the branch: a file as a blob, a folder as a tree', () => {
    const link = githubRepo('ann/demo');
    expect(fileUrl(link, 'src/cart.ts', 'main')).toBe('https://github.com/ann/demo/blob/main/src/cart.ts');
    expect(fileUrl(link, 'src/', 'main')).toBe('https://github.com/ann/demo/tree/main/src');
    expect(fileUrl(link, 'docs/Board guide.md', 'release/1.0')).toBe('https://github.com/ann/demo/blob/release/1.0/docs/Board%20guide.md');
    expect(fileUrl({ kind: 'gitlab', webBase: 'https://lab.example', path: 'g/p' }, 'a.ts', 'main')).toBe('https://lab.example/g/p/-/blob/main/a.ts');
    expect(fileUrl({ kind: 'git', webBase: 'https://git.example', path: 'p' }, 'a.ts', 'main')).toBeUndefined();
  });
});

describe('files on the %% lanka line', () => {
  it('read as file parts, written after the blockers, and round trip with spaces and commas', () => {
    const text = '    %% lanka B: file src/pay.ts, planned, file `docs/a, b.md`, file docs/Board guide.md, file src/, file src/pay.ts, blocked by #A';
    const l = parseTrackLine(text)!;
    expect(l).toMatchObject({ id: 'B', state: 'planned', files: ['src/pay.ts', 'docs/a, b.md', 'docs/Board guide.md', 'src/'], blockedBy: ['#A'], other: [] });
    const out = trackLineText(l, '    ')!;
    expect(out).toBe('    %% lanka B: planned, blocked by #A, file src/pay.ts, file `docs/a, b.md`, file docs/Board guide.md, file src/');
    expect(trackLineText(parseTrackLine(out)!, '    ')).toBe(out);
  });

  it('keep a path they cannot read in the unknown parts', () => {
    const l = parseTrackLine('%% lanka B: file ../secret, file, file a?b')!;
    expect(l.files).toBeUndefined();
    expect(l.other).toEqual(['file ../secret', 'file', 'file a?b']);
  });

  it('patch as a whole list; null or none clears; a shape with files alone is an item', () => {
    const l = parseTrackLine('%% lanka B: file src/a.ts')!;
    expect(patchTrackLine(l, { files: ['src/b.ts', 'bad/../x', 'src/b.ts'] })).toMatchObject({ files: ['src/b.ts'] });
    expect(patchTrackLine(l, { files: null })).not.toHaveProperty('files');
    expect(patchTrackLine(l, { files: [] })).not.toHaveProperty('files');
    const body = trackEdit(FC, 'B', { files: ['src/pay.ts', 'docs/Pay flow.md'] });
    expect(body).toBe(`${FC}\n    %% lanka B: file src/pay.ts, file docs/Pay flow.md`);
    expect(trackEdit(body, 'B', { files: null })).toBe(FC);
    const items = itemsOf(doc([{ id: 'N', type: 'smartNode' }], { N: fence(body) }));
    expect(items).toEqual([expect.objectContaining({ nodeId: 'N', key: '1:B', label: 'Pay', files: ['src/pay.ts', 'docs/Pay flow.md'] })]);
  });
});

describe('files on a note', () => {
  it('read forgivingly from canvas.json, make the note an item and write back in canonical form', () => {
    const D = doc([{ id: 'N', type: 'smartNode', files: ['src/cart.ts', '../x', 'src/', 'src/cart.ts', 3] }], { N: 'Cart' });
    expect(itemsOf(D)).toEqual([{ nodeId: 'N', key: '', label: 'Cart', files: ['src/cart.ts', 'src/'], links: [] }]);
    const encoded = JSON.parse(encodeManifest(D.manifest)) as { blocks: { files?: string[] }[] };
    expect(encoded.blocks[0]!.files).toEqual(['src/cart.ts', 'src/']);
    expect(itemsOf(doc([{ id: 'N', type: 'smartNode', files: [] }], { N: 'Plain' }))).toEqual([]);
  });

  it('go through the Y.Doc and back, and patch in place', () => {
    const y = new Y.Doc();
    nodesMap(y).set('N', new Y.Map<unknown>([['files', ['src/cart.ts']]]));
    const n = nodesMap(y).get('N')!;
    expect(n.get('files')).toEqual(['src/cart.ts']);
    y.transact(() => patchNodeTrack(n, { files: ['src/cart.ts', 'docs/Cart notes.md'] }));
    expect(n.get('files')).toEqual(['src/cart.ts', 'docs/Cart notes.md']);
    y.transact(() => patchNodeTrack(n, { files: null }));
    expect(n.has('files')).toBe(false);
  });


});
