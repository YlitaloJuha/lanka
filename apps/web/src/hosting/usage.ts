import { todayIso, type AiCliId, type AiUsageDay } from '@lanka/core';

export type UsageFilter = AiCliId | 'all';
export type UsageMetric = 'tokens' | 'costUsd';

function sum(rows: AiUsageDay[]) {
  let input = 0, cached = 0, output = 0, cost = 0, runs = 0, priced = 0;
  for (const row of rows) {
    input += row.input;
    cached += row.cached;
    output += row.output;
    cost += row.costUsd ?? 0;
    runs += row.runs;
    priced += row.priced;
  }
  return { tokens: input + output, input, cached, output, runs, priced, costUsd: priced ? cost : null };
}

export type UsageTotals = ReturnType<typeof sum>;

export function usageReport(days: AiUsageDay[], period: number, cli: UsageFilter, now = new Date()) {
  const date = (delta: number) => todayIso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + delta));
  const from = date(1 - period);
  const to = date(0);
  const rows = days.filter((d) => (cli === 'all' || d.cli === cli) && d.day >= from && d.day <= to);
  const series = Array.from({ length: period }, (_, i) => {
    const day = date(i + 1 - period);
    const entries = rows.filter((d) => d.day === day);
    return { day, ...sum(entries), entries };
  });
  const providers = (id: AiCliId) => sum(rows.filter((d) => d.cli === id));
  return { series, total: sum(rows), providers };
}
