import { describe, expect, it } from 'vitest';
import { estimateText, estimateTotal, parseEstimate, runFactsText, stepsLine } from '../api.ts';

describe('estimates', () => {
  it('reads hours or days into the project unit', () => {
    expect(parseEstimate('4')).toBe(4);
    expect(parseEstimate('4h')).toBe(0.5);
    expect(parseEstimate('4 hours')).toBe(0.5);
    expect(parseEstimate('2d')).toBe(2);
    expect(parseEstimate('1,5 D')).toBe(1.5);
    expect(parseEstimate('4', 'hours')).toBe(4);
    expect(parseEstimate('2d', 'hours')).toBe(16);
    expect(parseEstimate('90m')).toBeUndefined();
    expect(parseEstimate('soon')).toBeUndefined();
    expect(parseEstimate('-1')).toBeUndefined();
    expect(parseEstimate('')).toBeUndefined();
  });

  it('shows part of a day in hours, and sums in the unit', () => {
    expect(estimateText(2)).toBe('2 d');
    expect(estimateText(0.5)).toBe('4 h');
    expect(estimateText(0.13)).toBe('1 h');
    expect(estimateText(0)).toBe('0 d');
    expect(estimateText(1)).toBe('1 d');
    expect(estimateText(16, 'hours')).toBe('16 h');
    expect(estimateTotal(0.5)).toBe('0.5 d');
  });
});

describe('what a run took', () => {
  it('reads short', () => {
    expect(runFactsText({ ms: 12_400 })).toBe('12 s');
    expect(runFactsText({ ms: 75_000, tokens: 3400, context: 24_000, contextWindow: 200_000 })).toBe('1 min 15 s · 3.4k tokens · context 24k of 200k');
    expect(runFactsText({ ms: 900, tokens: 512, context: 300 })).toBe('1 s · 512 tokens · context 300');
    expect(stepsLine({ ms: 165_000, steps: [{ tool: 'Read' }, { tool: 'Lanka: edit_note', target: 'Sync' }], changes: [{ kind: 'note', name: 'Sync', added: 3, removed: 1 }] })).toBe('2 steps · 1 note · 2 min 45 s');
    expect(stepsLine({ ms: 400, steps: [{ tool: 'Bash', failed: true }], changes: [{ kind: 'file', name: 'a', added: 1, removed: 0 }, { kind: 'file', name: 'b', added: 1, removed: 0 }] })).toBe('1 step · 2 files · 1 failed');
  });
});
