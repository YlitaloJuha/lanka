// The Lanka mark ("KA" on a brand tile) and the "lanka" wordmark, drawn from ui/brand.ts.

import { MARK_PATHS, MARK_RADIUS, WORDMARK_PATHS, WORDMARK_VIEWBOX } from './brand.ts';

export function Logo({ size = 22 }: { size?: number }) {
  return (
    <svg className="brand-mark" width={size} height={size} viewBox="0 0 64 64" aria-hidden>
      <rect width="64" height="64" rx={MARK_RADIUS} fill="var(--accent-fill)" />
      <g fill="var(--accent-fg)">
        {MARK_PATHS.map((d) => (
          <path key={d} d={d} />
        ))}
      </g>
    </svg>
  );
}

/** "lanka" in the current text colour; `height` is the ascender-to-baseline box. */
export function Wordmark({ height = 18, title = 'Lanka' }: { height?: number; title?: string }) {
  const v = WORDMARK_VIEWBOX;
  return (
    <svg className="brand-word" height={height} width={(height * v.w) / v.h} viewBox={`${v.x} ${v.y} ${v.w} ${v.h}`} role="img" aria-label={title}>
      <g fill="currentColor">
        {WORDMARK_PATHS.map((d) => (
          <path key={d} d={d} />
        ))}
      </g>
    </svg>
  );
}
