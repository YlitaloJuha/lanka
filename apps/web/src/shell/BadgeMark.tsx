// A badge on a sidebar row or a panel tab: a count, a dot, or a red dot for "needs attention".

import type { Badge } from './types.ts';
import { useBadgeMotion } from '../motion.ts';

/** The badge in words, for a label: ", 3 new". */
export const badgeText = (b: Badge, noun = 'new') =>
  typeof b === 'object' ? `, ${b.count} ${noun}${b.unseen ? ', new since you last looked' : ''}` : typeof b === 'number' ? (b > 0 ? `, ${b} ${noun}` : '') : b === 'error' ? ', needs attention' : b === 'dot' ? `, ${noun}` : '';

/** A tooltip's live numbers from a badge: "3 new answers"; `none` when it shows nothing. A dot has no number: `some`. */
export const badgeStat = (b: Badge, noun: string, none: string) => {
  const n = typeof b === 'object' ? b.count : typeof b === 'number' ? b : b ? 1 : 0;
  return n <= 0 ? none : typeof b === 'string' ? `Some ${noun}` : `${n} ${noun}`;
};

export function BadgeMark({ badge }: { badge: Badge }) {
  const n = typeof badge === 'object' ? badge.count : badge;
  const shown = typeof n === 'number' ? (n > 0 ? (n > 99 ? '99+' : String(n)) : undefined) : n ? '' : undefined;
  if (shown === undefined) return null;
  return <Mark shown={shown} error={badge === 'error'} unseen={typeof badge === 'object' && badge.unseen} />;
}

/** It pops when it appears, and pulses when its count changes while it shows. */
function Mark({ shown, error, unseen }: { shown: string; error: boolean; unseen: boolean }) {
  const ref = useBadgeMotion<HTMLSpanElement>(shown);
  return (
    <span ref={ref} className={`badge-mark ${error ? 'is-error' : ''} ${shown ? '' : 'is-dot'} ${unseen ? 'is-unseen' : ''}`} aria-hidden>
      {shown}
    </span>
  );
}
