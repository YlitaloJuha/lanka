// Page summaries: one hero number, the bar or meter behind it, and smaller facts beside it.

import { useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { LOCALE } from './dates.ts';
import { usePopover } from './usePopover.ts';
import './admin.css';

/** The categorical colours for parts of a whole, in fixed order (validated for colour-blind readers in both themes). */
export const PART_COLOURS = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)', 'var(--chart-6)', 'var(--chart-7)'] as const;
/** The rest, folded together. */
export const OTHER_COLOUR = 'var(--chart-other)';

/** A hero number with its label and note, and what explains it (`SplitBar`, `Meter`, `Facts`). */
export function Summary({ value, label, note, children }: { value: ReactNode; label: string; note?: ReactNode; children?: ReactNode }) {
  return (
    <section className="sum" aria-label={label}>
      <div className="sum-hero">
        <span className="sum-value">{value}</span>
        <span className="sum-label">{label}</span>
        {note && <span className="sum-note">{note}</span>}
      </div>
      {children && <div className="sum-body">{children}</div>}
    </section>
  );
}

export interface Fact {
  label: string;
  value: ReactNode;
  note?: ReactNode;
  /** A state's icon beside the value, so a warning never rests on colour alone. */
  icon?: ReactNode;
  title?: string;
}

/** Smaller numbers in a row: label above, value, an optional note. */
export function Facts({ items }: { items: Fact[] }) {
  return (
    <dl className="sum-facts">
      {items.map((f) => (
        <div key={f.label} className="sum-fact" title={f.title}>
          <dt>{f.label}</dt>
          <dd>
            {f.icon}
            <b>{f.value}</b>
            {f.note && <span>{f.note}</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export interface Part {
  id: string;
  label: string;
  value: number;
  /** A token from `PART_COLOURS`, `OTHER_COLOUR` or a state's. */
  colour: string;
  /** The value as shown (formatted); else the number. */
  shown?: string;
  icon?: ReactNode;
  /** More on the part, in its tooltip. */
  note?: string;
}

/** Parts of a whole as one bar, a legend that names each with its value, and a tooltip per part. `legend={false}`: the
 *  bar and its tooltips alone (the numbers then sit behind a `SummaryDetails`). */
export function SplitBar({ label, parts, of, legend = true }: { label: string; parts: Part[]; /** A total beyond the parts: the rest stays an empty track. */ of?: number; legend?: boolean }) {
  const [on, setOn] = useState<string>();
  const sum = parts.reduce((n, p) => n + p.value, 0);
  const whole = Math.max(of ?? sum, sum, 1);
  const shown = (p: Part) => p.shown ?? p.value.toLocaleString(LOCALE);
  const share = (p: Part) => {
    const pc = (p.value / whole) * 100;
    return pc > 0 && pc < 1 ? '<1 %' : `${Math.round(pc)} %`;
  };
  const tip = parts.find((p) => p.id === on);
  let left = 0;
  const spans = parts.map((p) => {
    const at = left;
    left += p.value / whole;
    return { p, at };
  });
  return (
    <figure className="sum-split" onPointerLeave={() => setOn(undefined)}>
      <div className={`sum-bar ${on ? 'has-on' : ''}`} role="img" aria-label={`${label}: ${parts.map((p) => `${p.label} ${shown(p)}`).join(', ')}`}>
        {spans
          .filter(({ p }) => p.value > 0)
          .map(({ p }) => (
            <span key={p.id} className={on === p.id ? 'is-on' : undefined} style={{ flexGrow: p.value, background: p.colour }} onPointerEnter={() => setOn(p.id)} />
          ))}
        {of !== undefined && of > sum && <span className="sum-rest" style={{ flexGrow: of - sum }} />}
        {tip && (
          <span
            className="sum-tip"
            style={{
              left: `${(spans.find((s) => s.p.id === tip.id)!.at + tip.value / whole / 2) * 100}%`,
            }}
          >
            <span>
              <b>{shown(tip)}</b> {tip.label} · {share(tip)}
            </span>
            {tip.note && <small>{tip.note}</small>}
          </span>
        )}
      </div>
      {legend && (
        <ul className="sum-legend">
          {parts.map((p) => (
            <li key={p.id} className={`${on === p.id ? 'is-on' : ''} ${p.value ? '' : 'is-zero'}`} title={p.note} onPointerEnter={() => setOn(p.value ? p.id : undefined)}>
              <i style={{ background: p.colour }} aria-hidden />
              {p.icon}
              <span>{p.label}</span>
              <b>{shown(p)}</b>
            </li>
          ))}
        </ul>
      )}
    </figure>
  );
}

export interface DetailRow {
  label: string;
  value: ReactNode;
  note?: string;
  icon?: ReactNode;
  /** A swatch, as in the bar's legend. */
  colour?: string;
  /** Shown quieter: nothing counted. */
  zero?: boolean;
}

/** The numbers behind a summary, in a popover from a Details button: titled sections of rows. */
export function SummaryDetails({ label, sections }: { label: string; sections: { title: string; rows: DetailRow[] }[] }) {
  const [open, setOpen] = useState(false);
  const box = usePopover(open, setOpen);
  return (
    <div className="popover-wrap sum-more" ref={box}>
      <button type="button" className="btn small" aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((o) => !o)}>
        Details <ChevronDown size={13} aria-hidden />
      </button>
      {open && (
        <div className="popover sum-details" role="dialog" aria-label={label}>
          {sections.map((s) => (
            <section key={s.title}>
              <h3>{s.title}</h3>
              <dl>
                {s.rows.map((r) => (
                  <div key={r.label} className={r.zero ? 'is-zero' : undefined}>
                    <dt>
                      {r.colour && <i style={{ background: r.colour }} aria-hidden />}
                      {r.icon}
                      <span>
                        {r.label}
                        {r.note && <small>{r.note}</small>}
                      </span>
                    </dt>
                    <dd>{r.value}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

/** A share of a limit: accent, then warning from 75 %, danger from 90 %; `good` when more is better (always accent). */
export function Meter({ label, value, max, shown, good }: { label: string; value: number; max: number; shown?: string; good?: boolean }) {
  const pc = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  const tone = good ? 'accent' : pc >= 90 ? 'danger' : pc >= 75 ? 'warning' : 'accent';
  return (
    <div className={`sum-meter is-${tone}`}>
      <div className="sum-meter-track" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} aria-valuetext={shown ?? `${Math.round(pc)} %`}>
        <span style={{ width: `${pc}%` }} />
      </div>
      <span className="sum-meter-text">
        {label}: <b>{shown ?? `${Math.round(pc)} %`}</b>
      </span>
    </div>
  );
}

/** The biggest parts by value, the rest folded into one "Other" part, each coloured in fixed order. */
export function topParts<T>(rows: T[], key: (r: T) => string, label: (r: T) => string, value: (r: T) => number, opts: { keep?: number; shown?(n: number): string } = {}): Part[] {
  const keep = opts.keep ?? 5;
  const sorted = rows.filter((r) => value(r) > 0).sort((a, b) => value(b) - value(a));
  const top = sorted.length > keep + 1 ? sorted.slice(0, keep) : sorted;
  const rest = sorted.slice(top.length).reduce((n, r) => n + value(r), 0);
  const parts: Part[] = top.map((r, i) => ({
    id: key(r),
    label: label(r),
    value: value(r),
    colour: PART_COLOURS[i % PART_COLOURS.length]!,
    ...(opts.shown ? { shown: opts.shown(value(r)) } : {}),
  }));
  if (rest)
    parts.push({
      id: '#other',
      label: `${sorted.length - top.length} more`,
      value: rest,
      colour: OTHER_COLOUR,
      ...(opts.shown ? { shown: opts.shown(rest) } : {}),
    });
  return parts;
}
