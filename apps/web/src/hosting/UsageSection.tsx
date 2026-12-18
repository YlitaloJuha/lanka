import { useEffect, useState } from 'react';
import { ChartNoAxesCombined, Check, ChevronDown, Layers, RefreshCw, X } from 'lucide-react';
import type { AiCliId } from '@lanka/core';
import { api } from '../api.ts';
import { CLI_NAMES, CLI_ORDER } from '../agents/ProviderPicker.tsx';
import { ProviderLogo } from '../agents/ProviderLogo.tsx';
import { onHint } from '../data/me.ts';
import { navigate } from '../router.ts';
import { formatDayMonth, formatFullDay, LOCALE } from '../ui/dates.ts';
import { num } from '../ui/numbers.ts';
import { SplitBar } from '../ui/Summary.tsx';
import { Tabs } from '../ui/Tabs.tsx';
import { Loading } from '../ui/Throbber.tsx';
import { useMenuKeys, usePopover } from '../ui/usePopover.ts';
import { usageReport, type UsageFilter, type UsageMetric, type UsageTotals } from './usage.ts';
import { UsageLimits } from './UsageLimits.tsx';
import './usage.css';

const COLOUR: Record<AiCliId, string> = { codex: 'var(--chart-1)', claude: 'var(--chart-2)' };
const dollars = new Intl.NumberFormat(LOCALE, { style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol' });
const compact = new Intl.NumberFormat(LOCALE, { notation: 'compact', maximumFractionDigits: 1 });
const money = (n: number | null) => n === null ? '—' : n > 0 && n < 0.01 ? '<$0.01' : dollars.format(n);
const runCount = (n: number) => `${num(n)} ${n === 1 ? 'run' : 'runs'}`;
const dateLabel = (iso: string) => formatDayMonth(`${iso}T12:00:00`);
const providerName = (cli: UsageFilter) => cli === 'all' ? 'All providers' : CLI_NAMES[cli];

function ProviderFilter({ value, onChange }: { value: UsageFilter; onChange(value: UsageFilter): void }) {
  const [open, setOpen] = useState(false);
  const box = usePopover(open, setOpen);
  useMenuKeys(box, open, setOpen);
  const name = (id: UsageFilter) => <>{id === 'all' ? <Layers size={14} aria-hidden /> : <ProviderLogo cli={id} size={14} />}{providerName(id)}</>;
  return (
    <div className="popover-wrap" ref={box}>
      <button type="button" className="usage-filter" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        {providerName(value)} <ChevronDown size={14} aria-hidden />
      </button>
      {open && (
        <div className="menu" role="menu" aria-label="Filter by provider" onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          e.preventDefault();
          e.stopPropagation();
          setOpen(false);
          box.current?.querySelector('button')?.focus();
        }}>
          {(['all', ...CLI_ORDER] as const).map((id) => (
            <button type="button" key={id} role="menuitemradio" aria-checked={id === value} onClick={() => {
              onChange(id);
              setOpen(false);
              box.current?.querySelector('button')?.focus();
            }}>
              {name(id)}<Check size={14} className="menu-check" aria-hidden />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

type Series = ReturnType<typeof usageReport>['series'];
function UsageChart({ series, providers, metric }: { series: Series; providers: readonly AiCliId[]; metric: UsageMetric }) {
  const [at, setAt] = useState<number>();
  const last = series.length - 1;
  const index = at ?? last;
  const selected = series[index]!;
  const cost = metric === 'costUsd';
  const label = cost ? 'Daily reported cost' : 'Daily tokens';
  const show = (n: number | null) => cost ? money(n) : num(n ?? 0);
  const peak = Math.max(cost ? 0.01 : 1, ...series.map((d) => d[metric] ?? 0));
  const x = (i: number) => 100 * i / last;
  const amount = (day: Series[number], cli: AiCliId) => {
    const row = day.entries.find((r) => r.cli === cli);
    return row && (cost ? row.costUsd : row.input + row.output);
  };
  const top = series.map(() => 100);
  const layers = providers.map((cli) => {
    const base = top.map((y, i) => `L${x(i)} ${y}`).reverse().join(' ');
    const line = series.map((day, i) => {
      top[i] = top[i]! - 100 * (amount(day, cli) ?? 0) / peak;
      return `${i ? 'L' : 'M'}${x(i)} ${top[i]}`;
    }).join(' ');
    return { cli, line, area: `${line} ${base} Z` };
  });
  const point = (day: Series[number]) => `${formatFullDay(day.day)}, ${show(day[metric])}${cost ? '' : ' tokens'}, ${runCount(day.runs)}`;
  return (
    <figure className="usage-chart">
      <figcaption>{label}</figcaption>
      <div
        className="usage-plot" role="slider" aria-label={label} tabIndex={0}
        aria-valuemin={1} aria-valuemax={last + 1} aria-valuenow={index + 1} aria-valuetext={point(selected)}
        onPointerMove={(e) => {
          const { left, width } = e.currentTarget.getBoundingClientRect();
          setAt(Math.min(last, Math.max(0, Math.round((e.clientX - left) * last / width))));
        }}
        onPointerLeave={() => setAt(undefined)}
        onFocus={() => setAt(last)} onBlur={() => setAt(undefined)}
        onKeyDown={(e) => {
          const keys: Record<string, number> = { Home: 0, End: last, ArrowLeft: index - 1, ArrowDown: index - 1, ArrowRight: index + 1, ArrowUp: index + 1 };
          if (keys[e.key] === undefined) return;
          e.preventDefault();
          setAt(Math.max(0, Math.min(last, keys[e.key]!)));
        }}
      >
        {[0, 0.5, 1].map((p) => (
          <span key={p} className="usage-tick" style={{ bottom: `${p * 100}%` }} aria-hidden>{cost ? money(peak * p) : compact.format(Math.round(peak * p))}</span>
        ))}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          {layers.map(({ cli, area, line }) => (
            <g key={cli}>
              <path d={area} fill={COLOUR[cli]} fillOpacity="0.22" />
              <path d={line} fill="none" stroke={COLOUR[cli]} strokeWidth="1.7" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
            </g>
          ))}
        </svg>
        <div className="usage-dates" aria-hidden>
          {[0, Math.round(last / 2), last].map((i) => <span key={i}>{dateLabel(series[i]!.day)}</span>)}
        </div>
        {at !== undefined && (
          <div className="usage-cursor" style={{ left: `${x(index)}%` }} aria-hidden>
            <div className={index > last / 2 ? 'is-left' : ''}>
              <b>{dateLabel(selected.day)}</b>
              {providers.map((id) => <span key={id}>{CLI_NAMES[id]} <b>{show(amount(selected, id) ?? null)}</b></span>)}
              <span>Total <b>{show(selected[metric])}</b></span>
            </div>
          </div>
        )}
      </div>
    </figure>
  );
}

function Breakdown({ rows, series }: { rows: { cli: AiCliId; value: UsageTotals }[]; series: Series }) {
  const [view, setView] = useState<'provider' | 'day'>('provider');
  const items = view === 'provider'
    ? rows.map(({ cli, value }) => ({ label: <><ProviderLogo cli={cli} size={15} />{CLI_NAMES[cli]}</>, key: cli, value }))
    : series.filter((d) => d.runs).reverse().map((d) => ({ label: dateLabel(d.day), key: d.day, value: d }));
  return (
    <section>
      <div className="usage-line">
        <h2>Breakdown</h2>
        <Tabs<'provider' | 'day'> label="Usage breakdown" items={[{ id: 'provider', label: 'Provider' }, { id: 'day', label: 'Day' }]} value={view} onChange={setView} />
      </div>
      <div className="usage-table">
        <table aria-label={`Usage by ${view}`}>
          <thead><tr><th>{view === 'provider' ? 'Provider' : 'Day'}</th><th>Runs</th><th>Input</th><th>Output</th><th>Tokens</th><th>Cost (USD)</th></tr></thead>
          <tbody>
            {items.map(({ label, key, value }) => (
              <tr key={key}>
                <th scope="row"><span>{label}</span></th><td>{num(value.runs)}</td><td>{num(value.input)}</td>
                <td>{num(value.output)}</td><td>{num(value.tokens)}</td><td>{money(value.costUsd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

type View = UsageMetric | 'limits';

export function UsageSection({ onClose }: { onClose(): void }) {
  const [report, setReport] = useState<Awaited<ReturnType<typeof api.aiUsage>>>();
  const [error, setError] = useState<string>();
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(true);
  const [cli, setCli] = useState<UsageFilter>('all');
  const [period, setPeriod] = useState('30');
  const [view, setView] = useState<View>('tokens');
  useEffect(() => {
    let live = true;
    setBusy(true);
    void api.aiUsage().then((data) => {
      if (!live) return;
      setReport(data);
      setError(undefined);
    }, (e: Error) => live && setError(e.message)).finally(() => live && setBusy(false));
    const off = onHint('asks', () => setRefresh((n) => n + 1));
    return () => { live = false; off(); };
  }, [refresh]);
  const days = report?.days ?? [];
  const metric = view === 'costUsd' ? 'costUsd' : 'tokens';
  const { series, providers, total } = usageReport(days, Number(period), cli);
  const cost = metric === 'costUsd';
  const active = CLI_ORDER.map((id) => ({ cli: id, value: providers(id) })).filter(({ value }) => value.runs);
  const chartProviders = active.filter(({ value }) => !cost || value.priced).map(({ cli }) => cli);
  const rows = active.sort((a, b) => (b.value[metric] ?? 0) - (a.value[metric] ?? 0));
  const haveData = !cost || !!total.priced;
  return (
    <div className="ai-usage">
      <header className="usage-controls">
        <h1>Usage</h1>
        <span aria-hidden>/</span>
        <ProviderFilter value={cli} onChange={setCli} />
        <div className="usage-tabs">
          {view !== 'limits' && <Tabs label="Usage period" items={['7', '30', '90'].map((id) => ({ id, label: id + 'd' }))} value={period} onChange={setPeriod} />}
          <Tabs<View> label="Usage metric" items={[{ id: 'costUsd', label: 'Cost' }, { id: 'tokens', label: 'Tokens' }, { id: 'limits', label: 'Limits' }]} value={view} onChange={setView} />
        </div>
        <button type="button" className="icon" aria-label="Refresh usage" aria-busy={busy} disabled={busy} onClick={() => setRefresh(refresh + 1)}><RefreshCw size={14} /></button>
        <button type="button" className="icon" aria-label="Close" onClick={onClose}><X size={16} /></button>
      </header>
      <div className="usage-body" key={view}>
        {error && <p className="form-error" role="alert">{error}</p>}
        {!report ? busy && <Loading label="Loading usage…" /> : view === 'limits' ? (
          <UsageLimits cli={cli} limits={report.limits ?? []} />
        ) : !total.runs ? (
          <section className="usage-empty">
            <ChartNoAxesCombined size={25} aria-hidden />
            <h2>{days.length ? 'No usage in this period' : 'No usage yet'}</h2>
            <p>{days.length ? 'Try another provider or a longer period.' : 'Send a message in Assistant. Usage appears when a background run on this computer reports its token count.'}</p>
            {!days.length && (
              <a className="btn" href="/settings/ai" onClick={(e) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                e.preventDefault();
                navigate('/settings/ai');
              }}>
                Manage providers
              </a>
            )}
          </section>
        ) : (
          <>
            <section aria-label="Usage summary" className="usage-summary">
              <div className="usage-hero">
                <div>
                  <output className="sum-value" aria-label={cost ? 'Reported cost' : 'Total tokens'}>{cost ? money(total.costUsd) : compact.format(total.tokens)}</output>
                  <span>{cost ? `Reported cost · ${num(total.priced)} of ${runCount(total.runs)}` : `Tokens · ${runCount(total.runs)}`}</span>
                </div>
                {rows.map(({ cli: id, value }) => (
                  <div key={id}>
                    <div className="usage-line">
                      <span><i style={{ background: COLOUR[id] }} /><ProviderLogo cli={id} size={15} />{CLI_NAMES[id]}</span>
                      <b>{cost ? money(value.costUsd) : compact.format(value.tokens)}</b>
                    </div>
                    <span>{runCount(value.runs)} · {cost ? `${num(value.tokens)} tokens` : `${Math.round(100 * value.tokens / total.tokens)}% of tokens`}</span>
                  </div>
                ))}
              </div>
              {haveData ? (
                <UsageChart key={period} series={series} providers={chartProviders} metric={metric} />
              ) : (
                <div className="usage-empty"><h2>No cost reported</h2><p>The selected runs reported tokens only.</p></div>
              )}
            </section>
            <section className="usage-types">
              <h2>Tokens by type</h2>
              <SplitBar label="Tokens by type" parts={[
                { id: 'fresh', label: 'Uncached input', value: total.input - total.cached, colour: 'var(--chart-1)' },
                { id: 'cached', label: 'Cached input', value: total.cached, colour: 'var(--chart-7)' },
                { id: 'output', label: 'Output', value: total.output, colour: 'var(--chart-3)' },
              ]} />
            </section>
            <Breakdown rows={rows} series={series} />
            <p className="usage-note">Includes background runs on this computer that report tokens. Input includes cache reads. Cost sums CLI estimates where available and may differ from your bill.</p>
          </>
        )}
      </div>
    </div>
  );
}
