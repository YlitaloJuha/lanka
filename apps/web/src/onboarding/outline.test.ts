import { describe, expect, it } from 'vitest';
import { bridgeBoxes, outlinePath, snapBoxes, type Box } from './outline.ts';

const loops = (d: string) => d.split('M').length - 1;
const corners = (d: string) => d.split('C').length - 1;

describe('outlinePath', () => {
  it('draws one rounded loop around a box', () => {
    const d = outlinePath([{ x: 0, y: 0, w: 100, h: 50 }]);
    expect(loops(d)).toBe(1);
    expect(corners(d)).toBe(4);
    expect(d.startsWith('M0 8')).toBe(true);
  });

  it('draws overlapping boxes as one shape: a sidebar row beside its panel', () => {
    const d = outlinePath([
      { x: 0, y: 20, w: 40, h: 40 },
      { x: 30, y: 0, w: 300, h: 400 },
    ]);
    expect(loops(d)).toBe(1);
    expect(corners(d)).toBe(8);
  });

  it('keeps boxes apart when they are', () => {
    expect(loops(outlinePath([
      { x: 0, y: 0, w: 40, h: 40 },
      { x: 200, y: 0, w: 40, h: 40 },
    ]))).toBe(2);
  });

  it('draws nothing for no boxes', () => {
    expect(outlinePath([])).toBe('');
  });

  it('rounds short edges less', () => {
    const d = outlinePath([{ x: 0, y: 0, w: 6, h: 100 }]);
    expect(d.startsWith('M0 3')).toBe(true);
  });
});

describe('snapBoxes and bridgeBoxes', () => {
  it('lines a small box up with a big one near it', () => {
    const [button] = snapBoxes([
      { x: 0, y: 24, w: 40, h: 40 },
      { x: 30, y: 18, w: 300, h: 400 },
    ]);
    expect(button).toEqual({ x: 0, y: 18, w: 40, h: 46 });
  });

  it('leaves a box alone that snapping would flatten', () => {
    const thin: Box = { x: 2, y: 0, w: 4, h: 40 };
    expect(snapBoxes([{ x: 0, y: 0, w: 300, h: 300 }, thin])[1]).toEqual(thin);
  });

  it('bridges a small gap, side by side or one above the other', () => {
    const side = bridgeBoxes([
      { x: 0, y: 20, w: 40, h: 40 },
      { x: 50, y: 0, w: 300, h: 400 },
    ]);
    expect(side[2]).toEqual({ x: 40, y: 20, w: 10, h: 40 });
    expect(loops(outlinePath(side))).toBe(1);
    const stacked = bridgeBoxes([
      { x: 0, y: 0, w: 100, h: 20 },
      { x: 0, y: 30, w: 100, h: 20 },
    ]);
    expect(stacked[2]).toEqual({ x: 0, y: 20, w: 100, h: 10 });
    expect(bridgeBoxes([{ x: 0, y: 0, w: 10, h: 10 }, { x: 100, y: 0, w: 10, h: 10 }])).toHaveLength(2);
  });
});
