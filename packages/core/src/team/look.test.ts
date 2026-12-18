// A look that follows its account: reading one strictly, and what a browser does when it meets the account.

import { describe, expect, it } from 'vitest';
import { NO_LOOK, OPACITY_RANGE, canonicalLook, cleanLook, lookStep, type AccountLook, type LookMark } from './look.ts';

describe('cleanLook', () => {
  const corner = (colour: string, size = 60, strength = 80) => ({ colour, size, strength });
  const glow = { corners: [corner('#FF0000'), corner('#00ff00'), corner('#0000ff'), corner('#ffff00')], rotate: 30 };

  it('keeps a four-corner glow and window opacity in range', () => {
    expect(cleanLook({ glow, opacity: 55 })).toEqual({ glow: { ...glow, corners: [corner('#ff0000'), ...glow.corners.slice(1)] }, opacity: 55 });
    const wild = cleanLook({ glow: { corners: [corner('#ff0000', 500, -4), corner('#00ff00', 1, 250.4), corner('#0000ff'), corner('#ffff00')], rotate: 725 }, opacity: 300 });
    expect(wild).toEqual({
      glow: { corners: [corner('#ff0000', 100, 0), corner('#00ff00', 10, 100), corner('#0000ff'), corner('#ffff00')], rotate: 5 },
    });
    expect(cleanLook({ opacity: 30 })).toEqual({ opacity: 30 });
    expect(cleanLook({ opacity: 3 })).toEqual({ opacity: 30 });
  });

  it('drops invalid glow and opacity settings and leaves out the defaults', () => {
    expect(cleanLook({ glow: { corners: [corner('red'), corner('#00ff00'), corner('#0000ff'), corner('#ffff00')], rotate: 0 } })).toEqual({});
    expect(cleanLook({ glow: { corners: [corner('#ff0000')], rotate: 0 } })).toEqual({});
    expect(cleanLook({ glow: { corners: [corner('#ff0000'), corner('#00ff00'), corner('#0000ff'), { colour: '#ffff00', size: 'x', strength: 1 }], rotate: 0 } })).toEqual({});
    expect(cleanLook({ glow: 'x', opacity: 'x' })).toEqual({});
    expect(cleanLook({ opacity: OPACITY_RANGE.default })).toEqual({});
    expect(cleanLook({ glow: { ...glow, rotate: 'x' } }).glow?.rotate).toBe(0);
    expect(cleanLook({ accent: '#0d7a6e', pattern: 'lines' })).toEqual({ accent: '#0d7a6e', pattern: 'lines' });
  });

  it('retains the rest of older looks without frame or canvas grain', () => {
    expect(OPACITY_RANGE).toEqual({ min: 30, max: 100, default: 100 });
    expect(cleanLook({ theme: 'black', opacity: 50, grain: 30, canvasGrain: 80, pattern: 'graph' })).toEqual({ theme: 'dark', opacity: 50, pattern: 'graph' });
    expect(canonicalLook({ grain: 0, canvasGrain: 60 })).toBe(NO_LOOK);
  });

  it('keeps the canvas pattern gap and strength in range, leaves out the defaults and drops the rest', () => {
    expect(cleanLook({ patternGap: 40, patternStrength: 80 })).toEqual({ patternGap: 40, patternStrength: 80 });
    expect(cleanLook({ patternGap: 2, patternStrength: -5 })).toEqual({ patternGap: 8, patternStrength: 0 });
    expect(cleanLook({ patternGap: 900.4 })).toEqual({ patternGap: 64 });
    expect(cleanLook({ patternGap: 26, patternStrength: 50 })).toEqual({});
    expect(cleanLook({ patternGap: 'x', patternStrength: null })).toEqual({});
  });

  it('keeps what is valid, in lower case', () => {
    expect(cleanLook({ theme: 'dark', accent: '#0D7A6E', surfaces: 'warm', pattern: 'lines', parts: { canvas: 'ocean', notes: '#AABBCC' } })).toEqual({
      theme: 'dark',
      accent: '#0d7a6e',
      surfaces: 'warm',
      pattern: 'lines',
      parts: { canvas: 'ocean', notes: '#aabbcc' },
    });
  });

  it('drops anything else, whatever it tries', () => {
    const bad = 'red;}body{display:none';
    expect(cleanLook({ theme: 'nope', accent: bad, surfaces: 'nope', tint: bad, pattern: 'nope', parts: { canvas: bad, notes: 'nope', other: 'ocean', windows: 42 }, extra: 1 })).toEqual({});
    for (const v of [null, undefined, 'red', 42, []]) expect(cleanLook(v)).toEqual({});
    expect(cleanLook({ parts: 'ocean' })).toEqual({});
  });

  it('leaves out what is the default anyway, so equal looks read the same', () => {
    expect(cleanLook({ theme: 'system', accent: '#1F57E0', surfaces: 'cool', pattern: 'dots', parts: {} })).toEqual({});
    expect(canonicalLook({ theme: 'system', surfaces: 'cool' })).toBe(NO_LOOK);
    expect(canonicalLook({ pattern: 'lines', accent: '#123456' })).toBe(canonicalLook({ accent: '#123456', pattern: 'lines' }));
    // Your own colour replaces the surfaces
    expect(cleanLook({ surfaces: 'warm', tint: '#336633' })).toEqual({ tint: '#336633' });
  });
});

describe('lookStep', () => {
  const teal = { accent: '#0d7a6e' };
  const red = { accent: '#c2363d' };
  const account = (look: object, at = 100): AccountLook => ({ look, at });
  const mark = (look: object, at = 100, more: Partial<LookMark> = {}): LookMark => ({ user: 'ann', at, seen: canonicalLook(look), ...more });
  const here = canonicalLook;

  describe('a browser meeting the account for the first time', () => {
    it('with no look on either: nothing to do', () => {
      expect(lookStep('ann', undefined, NO_LOOK, account({}, 0))).toBe('take');
    });
    it('with a look only here: it starts the account', () => {
      expect(lookStep('ann', undefined, here(teal), account({}, 0))).toBe('push');
    });
    it('with a look only on the account: it comes here', () => {
      expect(lookStep('ann', undefined, NO_LOOK, account(teal))).toBe('take');
    });
    it('with the same look on both: nothing to choose', () => {
      expect(lookStep('ann', undefined, here(teal), account(teal))).toBe('take');
    });
    it('with two different looks: asks, so neither is lost', () => {
      expect(lookStep('ann', undefined, here(teal), account(red))).toBe('ask');
    });
    it('after the account went back to Lanka’s own: asks too', () => {
      expect(lookStep('ann', undefined, here(teal), account({}))).toBe('ask');
    });
  });

  it('someone else’s copy in this browser is never kept or sent', () => {
    expect(lookStep('bea', mark(teal), here(teal), account({}, 0))).toBe('take');
    expect(lookStep('bea', mark(teal), here(teal), account(red))).toBe('take');
  });

  describe('a browser that knows the account', () => {
    it('changes nothing when nothing changed', () => {
      expect(lookStep('ann', mark(teal), here(teal), account(teal))).toBe('take');
    });
    it('does not send an edit solely because an old sync mark included grain', () => {
      const old = mark(teal, 100, { seen: JSON.stringify({ ...teal, grain: 30, canvasGrain: 80 }) });
      expect(lookStep('ann', old, here(teal), account(teal))).toBe('take');
      expect(lookStep('ann', old, here(red), account(teal))).toBe('push');
    });
    it('follows a change made elsewhere', () => {
      expect(lookStep('ann', mark(teal), here(teal), account(red, 200))).toBe('take');
    });
    it('sends a change made here that never got through', () => {
      expect(lookStep('ann', mark(teal), here(red), account(teal))).toBe('push');
    });
    it('last change wins when both changed', () => {
      expect(lookStep('ann', mark(teal, 100, { changedAt: 300 }), here(red), account({ accent: '#111111' }, 200))).toBe('push');
      expect(lookStep('ann', mark(teal, 100, { changedAt: 150 }), here(red), account({ accent: '#111111' }, 200))).toBe('take');
    });
    it('follows a database restored to an earlier time', () => {
      expect(lookStep('ann', mark(teal, 200), here(teal), account(red, 100))).toBe('take');
    });
  });
});
