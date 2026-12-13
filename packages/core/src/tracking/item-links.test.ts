import { describe, expect, it } from 'vitest';
import { itemRefParts, trackRef, trackRefs } from '../canvases/format.ts';
import { ItemIndex, childProgress, downstream, itemRefFor, linkKey, relate, shapeIdShared, type LinkItem } from './item-links.ts';

const item = (canvasId: string, nodeId: string, key: string, extra: Partial<LinkItem> = {}): LinkItem => ({ canvasId, nodeId, key, label: `${nodeId}${key ? `#${key}` : ''}`, ...extra });

describe('downstream impact', () => {
  it('follows explicit dependencies once by the shortest route, even through cycles and completed work', () => {
    const root = item('mech', 'N', '2:A', { blockedBy: ['Check'] });
    const board = item('pcb', 'Board', '', { blockedBy: ['N#2:A'], state: 'done' });
    const caseFit = item('mech', 'Fit', '', { blockedBy: ['N#2:A', 'Board'] });
    const test = item('lab', 'Check', '', { blockedBy: ['Board', 'Fit'] });
    const items = [test, caseFit, board, root, item('mech', 'N', '1:A'), item('lab', 'Other', '', { blockedBy: ['N#A', 'missing'], parent: 'Board' })];
    const links = relate(items);
    expect(downstream(root, items, (i) => links.get(linkKey(i))!.blockedBy.flatMap((b) => b.item ? [linkKey(b.item)] : []))).toEqual([
      { item: caseFit, via: root, depth: 1 }, { item: board, via: root, depth: 1 }, { item: test, via: caseFit, depth: 2 },
    ]);
  });
});

describe('item refs', () => {
  it('are a shape in the same note, a note, or a shape in another note', () => {
    expect(itemRefParts('#login')).toEqual({ shape: 'login' });
    expect(itemRefParts('#2:login')).toEqual({ diagram: 2, shape: 'login' });
    expect(itemRefParts('5C0F7E1A-2B3D')).toEqual({ nodeId: '5C0F7E1A-2B3D' });
    expect(itemRefParts('N1#login')).toEqual({ nodeId: 'N1', shape: 'login' });
    for (const bad of ['', '#', 'a b', 'N1#a#b', 'N1#a,b', '#x:y']) expect(trackRef(bad)).toBeUndefined();
    expect(trackRefs(['#a', '#a', 'N1', 'no good'])).toEqual(['#a', 'N1']);
    expect(trackRefs([])).toBeUndefined();
  });

  it('are written short from the same note, with the diagram only when two share an id', () => {
    expect(itemRefFor({ nodeId: 'N1', key: '' }, 'N1')).toBe('N1');
    expect(itemRefFor({ nodeId: 'N1', key: '2:login' }, 'N1')).toBe('#login');
    expect(itemRefFor({ nodeId: 'N1', key: '2:login' }, 'N2')).toBe('N1#login');
    expect(itemRefFor({ nodeId: 'N1', key: '2:login' }, 'N1', true)).toBe('#2:login');
    const items = [item('', 'N1', '1:A'), item('', 'N1', '2:A'), item('', 'N1', '2:B')];
    expect(shapeIdShared(items, items[0]!)).toBe(true);
    expect(shapeIdShared(items, items[2]!)).toBe(false);
  });
});

describe('finding what a ref names', () => {
  const items = [item('c1', 'N1', ''), item('c1', 'N1', '1:A'), item('c1', 'N1', '2:A'), item('c1', 'N2', '1:B'), item('c2', 'N3', ''), item('c3', 'N3', '')];
  const index = new ItemIndex(items);
  const from = { canvasId: 'c1', nodeId: 'N1', key: '' };

  it('reads #shape in the same note and picks the first diagram unless one is named', () => {
    expect(index.resolve('#A', from)).toBe(items[1]);
    expect(index.resolve('#2:A', from)).toBe(items[2]);
    expect(index.resolve('N2#B', from)).toBe(items[3]);
    expect(index.resolve('#B', from)).toBeUndefined();
  });

  it('finds a note on another canvas (a moved note keeps its id), its own canvas first', () => {
    expect(index.resolve('N3', from)).toBe(items[4]);
    expect(index.resolve('N3', { canvasId: 'c3', nodeId: 'N9' })).toBe(items[5]);
  });

  it('reads a bare word that names no note as a shape in the same note, and never names itself', () => {
    expect(index.resolve('A', from)).toBe(items[1]);
    expect(index.resolve('N1', from)).toBeUndefined();
    expect(index.resolve('#A', { canvasId: 'c1', nodeId: 'N1', key: '1:A' })).toBe(items[2]);
  });
});

describe('relations', () => {
  it('give each item its parent, blockers, whether it is blocked, and its children', () => {
    const items = [
      item('c1', 'E', '', { label: 'Checkout', state: 'in-progress' }),
      item('c1', 'N1', '', { state: 'done', parent: 'E' }),
      item('c1', 'N2', '', { state: 'planned', parent: 'E', blockedBy: ['N1'] }),
      item('c2', 'N3', '', { state: 'planned', parent: 'E', blockedBy: ['N2', 'Gone'] }),
      item('c1', 'N4', '', { state: 'done', blockedBy: ['N2'] }),
    ];
    const r = relate(items);
    const of = (i: LinkItem) => r.get(linkKey(i))!;
    expect(of(items[0]!).children.map((c) => c.nodeId)).toEqual(['N1', 'N2', 'N3']);
    expect(childProgress(of(items[0]!).children)).toEqual({ done: 1, total: 3 });
    expect(of(items[2]!).blocked).toBe(false);
    expect(of(items[3]!).blocked).toBe(true);
    // Done is done, whatever its blockers say
    expect(of(items[4]!).blocked).toBe(false);
    expect(of(items[3]!).blockedBy).toEqual([{ ref: 'N2', item: items[2] }, { ref: 'Gone' }]);
    expect(of(items[1]!).parent).toEqual({ ref: 'E', item: items[0] });
  });
});
