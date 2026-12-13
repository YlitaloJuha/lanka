// Editing minutes per day, a project's last 30 days.

import { useState } from 'react';
import type { ActivitySummary } from '@lanka/core';
import { formatDayMonth } from '../ui/dates.ts';
import { formatMinutes } from '../ui/numbers.ts';

const dayLabel = (day: string) => formatDayMonth(`${day}T12:00:00Z`);

/** One column per day, single series: the title names it, so no legend. Hover or focus a day for its value. */
export function ActivityChart({ days }: { days: ActivitySummary['days'] }) {
  const [hover, setHover] = useState<number>();
  const max = Math.max(1, ...days.map((d) => d.minutes));
  const total = days.reduce((n, d) => n + d.minutes, 0);
  const shown = hover !== undefined ? days[hover] : undefined;
  return (
    <figure className="h-chart">
      <figcaption>
        <span>Editing minutes, last 30 days</span>
        <span className="h-chart-total">{formatMinutes(total)}</span>
      </figcaption>
      <div className="h-chart-plot" onPointerLeave={() => setHover(undefined)}>
        <span className="h-chart-max">{formatMinutes(max)}</span>
        {days.map((d, i) => (
          <button
            key={d.day}
            className={`h-col ${i === hover ? 'is-on' : ''}`}
            aria-label={`${dayLabel(d.day)}: ${formatMinutes(d.minutes)}`}
            onPointerEnter={() => setHover(i)}
            onFocus={() => setHover(i)}
            onBlur={() => setHover(undefined)}
          >
            {d.minutes > 0 && <span className="h-col-bar" style={{ height: `max(3px, ${(d.minutes / max) * 100}%)` }} />}
          </button>
        ))}
        {shown && hover !== undefined && (
          <span className="h-chart-tip" style={{ left: `${((hover + 0.5) / days.length) * 100}%` }}>
            <b>{formatMinutes(shown.minutes)}</b>
            {dayLabel(shown.day)}
          </span>
        )}
      </div>
      <div className="h-chart-axis">
        <span>{dayLabel(days[0]!.day)}</span>
        <span>Today</span>
      </div>
      <details className="h-chart-table">
        <summary>Show as a table</summary>
        <table>
          <tbody>
            {[...days].reverse().map((d) => (
              <tr key={d.day}>
                <td>{dayLabel(d.day)}</td>
                <td>{formatMinutes(d.minutes)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
