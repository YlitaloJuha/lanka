import { describe, expect, it } from 'vitest';
import { LatestRunner, PictureCache, firstPicture, pictureKey, pictures, placeKey, places } from './diagramPictures.ts';

describe('PictureCache', () => {
  it('drops the least recently used past its size', () => {
    const c = new PictureCache<string>(2);
    c.set('a', '1');
    c.set('b', '2');
    expect(c.get('a')).toBe('1');
    c.set('c', '3');
    expect(c.get('b')).toBeUndefined();
    expect(c.get('a')).toBe('1');
    expect(c.get('c')).toBe('3');
    expect(c.size).toBe(2);
  });
});

describe('firstPicture', () => {
  const place = { nodeId: 'n1', no: 0 };

  it('shows the exact picture, else the last one in its place, else nothing', () => {
    expect(firstPicture('flowchart LR\n  A --> B', false, 'elk', place)).toBeUndefined();
    places.set(placeKey(false, 'elk', place), { svg: '<svg id="old"/>', code: 'flowchart LR\n  A --> B', dark: false, layout: 'elk' });
    expect(firstPicture('flowchart LR\n  A --> C', false, 'elk', place)).toEqual({ svg: '<svg id="old"/>', code: 'flowchart LR\n  A --> B', dark: false, layout: 'elk' });
    pictures.set(pictureKey(false, 'elk', 'flowchart LR\n  A --> C'), '<svg id="new"/>');
    expect(firstPicture('flowchart LR\n  A --> C', false, 'elk', place)).toEqual({ svg: '<svg id="new"/>', code: 'flowchart LR\n  A --> C', dark: false, layout: 'elk' });
  });

  it('keeps themes and layouts apart', () => {
    pictures.set(pictureKey(false, 'elk', 'pie\n  "A" : 1'), '<svg id="light"/>');
    expect(firstPicture('pie\n  "A" : 1', true, 'elk')).toBeUndefined();
    expect(firstPicture('pie\n  "A" : 1', false, 'dagre')).toBeUndefined();
    expect(firstPicture('pie\n  "A" : 1', false, 'elk')?.svg).toBe('<svg id="light"/>');
  });
});

/** A render the test finishes by hand. */
function gate() {
  const waiting: { input: string; resolve(v: string): void; reject(e: Error): void }[] = [];
  const run = (input: string) => new Promise<string>((resolve, reject) => waiting.push({ input, resolve, reject }));
  return { waiting, run };
}
const tick = () => new Promise((r) => setTimeout(r));

describe('LatestRunner', () => {
  it('runs one at a time and only the newest of the texts that waited', async () => {
    const g = gate();
    const done: [string, string | Error, boolean][] = [];
    const r = new LatestRunner<string, string>(g.run, (i, o, latest) => done.push([i, o, latest]));
    r.push('a');
    r.push('ab');
    r.push('abc');
    await tick();
    expect(g.waiting.map((w) => w.input)).toEqual(['a']);
    g.waiting[0]!.resolve('A');
    await tick();
    expect(done).toEqual([['a', 'A', false]]);
    expect(g.waiting.map((w) => w.input)).toEqual(['a', 'abc']);
    g.waiting[1]!.resolve('ABC');
    await tick();
    expect(done.at(-1)).toEqual(['abc', 'ABC', true]);
  });

  it('reports failures, and says when a newer text already waits', async () => {
    const g = gate();
    const done: [string, string | Error, boolean][] = [];
    const r = new LatestRunner<string, string>(g.run, (i, o, latest) => done.push([i, o, latest]));
    r.push('bad');
    await tick();
    r.push('good');
    g.waiting[0]!.reject(new Error('Parse error'));
    await tick();
    expect(done[0]![1]).toBeInstanceOf(Error);
    expect(done[0]![2]).toBe(false);
    g.waiting[1]!.resolve('G');
    await tick();
    expect(done[1]).toEqual(['good', 'G', true]);
  });

  it('stays quiet once disposed', async () => {
    const g = gate();
    const done: unknown[] = [];
    const r = new LatestRunner<string, string>(g.run, (...args) => done.push(args));
    r.push('a');
    await tick();
    r.dispose();
    r.push('b');
    g.waiting[0]!.resolve('A');
    await tick();
    expect(done).toEqual([]);
    expect(g.waiting).toHaveLength(1);
  });
});
