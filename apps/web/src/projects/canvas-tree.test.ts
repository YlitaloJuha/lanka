import { describe, expect, it } from 'vitest';
import type { CanvasEntry } from '@lanka/core';
import { canvasTree, holds } from './canvas-tree.ts';

const c = (id: string, holder?: string) => ({ id, title: id, ...(holder ? { holder } : {}) }) as CanvasEntry;
const ids = (list: CanvasEntry[] | undefined) => (list ?? []).map((x) => x.id);

describe('the Projects tree of canvases', () => {
  it('nests under the holder, in the list’s order', () => {
    const t = canvasTree([c('b', 'a'), c('a'), c('d', 'a'), c('e', 'b')]);
    expect(ids(t.top)).toEqual(['a']);
    expect(ids(t.kids.get('a'))).toEqual(['b', 'd']);
    expect(ids(t.kids.get('b'))).toEqual(['e']);
  });

  it('keeps a canvas on top when its holder is elsewhere', () => {
    expect(ids(canvasTree([c('a', 'other-project')]).top)).toEqual(['a']);
  });

  it('a ring loses nothing: its first canvas stands on top', () => {
    const t = canvasTree([c('a', 'c'), c('b', 'a'), c('c', 'b')]);
    expect(ids(t.top)).toEqual(['a']);
    expect(ids(t.kids.get('a'))).toEqual(['b']);
    expect(ids(t.kids.get('b'))).toEqual(['c']);
    expect(t.kids.get('c')).toBeUndefined();
  });

  it('a canvas naming itself stands on top', () => {
    expect(ids(canvasTree([c('a', 'a')]).top)).toEqual(['a']);
  });

  it('knows what a branch holds', () => {
    const list = [c('a'), c('b', 'a'), c('e', 'b'), c('x')];
    const t = canvasTree(list);
    expect(holds(t, list[0]!, 'e')).toBe(true);
    expect(holds(t, list[0]!, 'x')).toBe(false);
    expect(holds(t, list[0]!, undefined)).toBe(false);
  });
});
