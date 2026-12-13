// Something is on its way: three dots that bubble up in turn, and a bar whose fill springs forward with bubbles drifting in it.
// Reduced motion keeps a gentle fade and a still fill.

import type { ReactNode } from 'react';

/** The dots alone, beside words that say what's going on; give it a `label` when it stands by itself. */
export function Throbber({ label, large = false }: { label?: string; large?: boolean }) {
  return (
    <span className={`lk-throbber ${large ? 'is-large' : ''}`} {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}>
      <i />
      <i />
      <i />
    </span>
  );
}

/** The words of a thing loading, with the dots before them. */
export function Loading({ label = 'Loading…' }: { label?: ReactNode }) {
  return (
    <span className="lk-loading">
      <Throbber /> {label}
    </span>
  );
}

/** How far along something is, 0 to 1; with no `value`, that it's busy and how far can't be told. */
export function ProgressBar({ value, label }: { value?: number; label: string }) {
  const known = value !== undefined;
  const part = known ? Math.max(0, Math.min(1, value)) : 0;
  return (
    <div
      className={`lk-progress ${known ? '' : 'is-busy'} ${part >= 1 ? 'is-done' : ''}`}
      role="progressbar"
      aria-label={label}
      {...(known ? { 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(part * 100) } : {})}
    >
      <span style={known ? { width: `${part * 100}%` } : undefined} />
    </div>
  );
}
