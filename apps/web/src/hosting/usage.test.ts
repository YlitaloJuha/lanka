import { describe, expect, it } from 'vitest';
import type { AiUsageDay } from '@lanka/core';
import { usageReport } from './usage.ts';

const today = new Date(2026, 0, 3, 0, 30);
const day: AiUsageDay = { day: '2026-01-03', cli: 'codex', input: 90, cached: 70, output: 10, runs: 1, costUsd: null, priced: 0 };
const days: AiUsageDay[] = [
  { ...day, day: '2025-12-27' },
  { ...day, day: '2025-12-28' },
  { ...day, cli: 'claude', runs: 2, priced: 2, costUsd: 0.18 },
  day,
];

describe('local usage', () => {
  it('fills empty calendar days, adds both providers, and counts cache reads once', () => {
    const report = usageReport(days, 7, 'all', today);
    expect(report.series).toHaveLength(7);
    expect(report.series[0]).toMatchObject({ day: '2025-12-28', tokens: 100 });
    expect(report.series[1]).toMatchObject({ day: '2025-12-29', tokens: 0 });
    expect(report.series.at(-1)).toMatchObject({ day: '2026-01-03', tokens: 200 });
    expect(report.total).toMatchObject({ tokens: 300, cached: 210, runs: 4, priced: 2, costUsd: 0.18 });
  });

  it('filters by provider and keeps unknown prices distinct from a reported zero', () => {
    expect(usageReport(days, 30, 'codex', today).total).toMatchObject({ tokens: 300, priced: 0, costUsd: null });
    expect(usageReport([{ ...day, priced: 1, costUsd: 0 }], 7, 'codex', today).total).toMatchObject({ priced: 1, costUsd: 0 });
    expect(usageReport(days, 7, 'claude', today).total).toMatchObject({ tokens: 100, runs: 2 });
  });
});
