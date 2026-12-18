import { useEffect, useState } from 'react';
import { RotateCw } from 'lucide-react';
import type { AiUsageLimit } from '@lanka/core';
import { ProviderLogo } from '../agents/ProviderLogo.tsx';
import { formatDateTime, formatShortDateTime } from '../ui/dates.ts';
import type { UsageFilter } from './usage.ts';

const LABELS = { session: 'Session', weekly: 'Weekly', monthly: 'Monthly', credit: 'Monthly credit limit' };
const HOUR = 3_600_000;

function countdown(ms: number) {
  const mins = Math.ceil(ms / 60_000);
  const hours = Math.floor(mins / 60);
  if (hours >= 24) return `${Math.floor(hours / 24)}d ${hours % 24}h`;
  return hours ? `${hours}h ${mins % 60}m` : `${mins}m`;
}

function Allowance({ limit, now }: { limit: AiUsageLimit; now: number }) {
  const { window, remainingPercent, resetsAt, recordedAt } = limit;
  const label = LABELS[window];
  const left = Math.round(remainingPercent * 10) / 10;
  const percent = left === 0 && remainingPercent > 0 ? '<0.1%' : `${left}%`;
  const duration = { session: 5, weekly: 168, monthly: 720, credit: 0 }[window] * HOUR;
  const marker = duration && resetsAt ? 100 * (resetsAt - now) / duration : 0;
  return (
    <div className="usage-allowance">
      <div>
        <h3>{label}</h3>
        <span><strong>{percent}</strong> left</span>
      </div>
      <div className="usage-meter-wrap">
        <div className="usage-meter" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100}
          aria-valuenow={remainingPercent} aria-valuetext={`${percent} left`}>
          <div style={{ width: `${remainingPercent}%` }} />
        </div>
        {marker > 0 && marker < 100 && (
          <span className="usage-pace" style={{ left: `${marker}%` }} title={`${Math.round(marker)}% of this period remains`} />
        )}
        {resetsAt !== null && (
          <time className="usage-reset" dateTime={new Date(resetsAt).toISOString()} title={`Resets ${formatDateTime(resetsAt)}`}
            aria-label={`Resets in ${countdown(resetsAt - now)}`}>
            <RotateCw size={11} aria-hidden />{countdown(resetsAt - now)}
          </time>
        )}
        <small>Reported {formatShortDateTime(recordedAt)}</small>
      </div>
    </div>
  );
}

export function UsageLimits({ cli, limits }: { cli: UsageFilter; limits: AiUsageLimit[] }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const providers = cli === 'all' ? ['codex', 'claude'] as const : [cli];
  return (
    <>
      {providers.map((id) => {
        const rows = limits.filter((r) => r.cli === id && now < (r.resetsAt ?? r.recordedAt + 24 * HOUR));
        const name = id === 'codex' ? 'Codex' : 'Claude Code';
        return (
          <section className="usage-limits" key={id} aria-label={`${name} limits`}>
            <h2><ProviderLogo cli={id} size={18} />{name}</h2>
            {rows.length ? rows.map((row) => <Allowance key={row.window} limit={row} now={now} />) : (
              <div className="usage-unreported">
                <h3>No current limits reported</h3>
                <p>To check your allowance, enter <code>{id === 'codex' ? '/status' : '/usage'}</code> in {name}.</p>
              </div>
            )}
          </section>
        );
      })}
      <p className="usage-note">Limits come from the latest provider reports during background runs on this computer. Refresh reloads saved reports.</p>
    </>
  );
}
