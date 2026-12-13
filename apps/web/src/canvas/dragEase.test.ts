import { describe, expect, it } from 'vitest';
import { DRAG_LAG_MS, drawnAt, movingWith, springStep } from './dragEase.ts';
import { frameId } from './types.ts';

/** Runs the spring for `total` ms in frames of `frame` ms. */
function run(gap: number, speed: number, total: number, frame: number): [number, number] {
  let g = gap;
  let s = speed;
  for (let t = 0; t < total - 1e-9; t += frame) [g, s] = springStep(g, s, frame);
  return [g, s];
}

describe('springStep', () => {
  it('lands where the true place is, without passing it', () => {
    let g = -100;
    let s = 0;
    for (let i = 0; i < 40; i++) {
      [g, s] = springStep(g, s, 16);
      expect(g).toBeLessThanOrEqual(0);
    }
    expect(Math.abs(g)).toBeLessThan(0.05);
    expect(Math.abs(s)).toBeLessThan(0.01);
  });

  it('feels the same at any frame rate', () => {
    const [at60] = run(-80, 0, 96, 16);
    const [at120] = run(-80, 0, 96, 8);
    expect(at120).toBeCloseTo(at60, 6);
  });

  it('settles in about three lags, and a long frame just lands', () => {
    expect(Math.abs(run(-100, 0, 3 * DRAG_LAG_MS, 8)[0])).toBeLessThan(2.5);
    expect(Math.abs(springStep(-100, 0, 2000)[0])).toBeLessThan(0.001);
  });

  it('runs one lag behind at a steady speed', () => {
    const v = 0.5;
    let g = 0;
    let s = 0;
    for (let i = 0; i < 100; i++) [g, s] = springStep(g - v * 8, s, 8);
    // Half a frame less: the true place jumps at the start of each frame
    expect(Math.abs(g) / v).toBeCloseTo(DRAG_LAG_MS - 4, 0);
    expect(s).toBeCloseTo(v, 1);
  });

  it('turns round within a few frames', () => {
    const v = 0.5;
    let g = 0;
    let s = 0;
    for (let i = 0; i < 100; i++) [g, s] = springStep(g - v * 8, s, 8);
    let frames = 0;
    while (s > 0) {
      [g, s] = springStep(g + v * 8, s, 8);
      frames++;
    }
    expect(frames * 8).toBeLessThanOrEqual(DRAG_LAG_MS);
  });
});

describe('movingWith', () => {
  const notes = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];

  it('the dragged notes alone, when no frame is whole', () => {
    expect(movingWith([{ id: 'a' }], notes, new Map([['g', { memberIDs: ['a', 'b'] }]]))).toEqual(['a']);
  });

  it('a frame moves with all of its notes', () => {
    const groups = new Map([['g', { memberIDs: ['a', 'b'] }]]);
    expect(movingWith([{ id: 'a' }, { id: 'b' }], notes, groups)).toEqual(['a', 'b', frameId('g')]);
  });

  it('a dragged frame takes its notes, the selection too', () => {
    const groups = new Map([['g', { memberIDs: ['a', 'b'] }]]);
    expect(movingWith([{ id: frameId('g') }, { id: 'c' }], notes, groups)).toEqual(['a', 'b', 'c', frameId('g')]);
  });

  it('members that are gone do not hold a frame back; an empty frame stays', () => {
    const groups = new Map([
      ['g', { memberIDs: ['a', 'gone'] }],
      ['empty', { memberIDs: ['gone'] }],
    ]);
    expect(movingWith([{ id: 'a' }], notes, groups)).toEqual(['a', frameId('g')]);
  });
});

describe('drawnAt', () => {
  it('reads what React Flow writes and browsers give back', () => {
    expect(drawnAt('translate(12.5px, -340px)')).toEqual({ x: 12.5, y: -340 });
    expect(drawnAt('translate(0px,1e-7px)')).toEqual({ x: 0, y: 1e-7 });
    expect(drawnAt('')).toBeUndefined();
  });
});
