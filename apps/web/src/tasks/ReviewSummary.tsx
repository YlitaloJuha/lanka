import { CheckCircle2, CircleDashed, ListChecks, Paperclip, Square, SquareCheck, Text, TriangleAlert } from 'lucide-react';
import type { VerificationSnapshot } from '@lanka/core';
import { reviewRows } from './verification.ts';
import './review-summary.css';

export function ReviewState({ reviewed, changed }: { reviewed: boolean; changed?: boolean }) {
  const Icon = changed ? TriangleAlert : reviewed ? CheckCircle2 : CircleDashed;
  return <span role="status" className={'review-state' + (changed ? ' is-stale' : reviewed ? ' is-current' : '')}>
    <Icon size={14} aria-hidden />{changed ? 'Needs review' : reviewed ? 'Up to date' : 'Not reviewed'}
  </span>;
}

export function ReviewFacts({ total, checked, evidence }: { total: number; checked: number; evidence: number }) {
  return <span className="review-facts">
    {total > 0 && <span><ListChecks size={15} aria-hidden />{checked} of {total} checked</span>}
    {evidence > 0 && <span><Paperclip size={13} aria-hidden />{evidence} evidence {evidence === 1 ? 'link' : 'links'}</span>}
    {!total && !evidence && 'No checks or evidence remain.'}
  </span>;
}

export function ReviewLines({ snapshot, changed, onlyChanged }: { snapshot: VerificationSnapshot; changed?: Set<number>; onlyChanged?: boolean }) {
  return <ul className="review-lines">
    {reviewRows(snapshot).map(({ kind, text }, i) => {
      const highlight = changed?.has(i);
      if (onlyChanged && !highlight) return null;
      const Icon = kind === 'link' ? Paperclip : kind === 'text' ? Text : kind === 'checked' ? SquareCheck : Square;
      return <li key={i} className={highlight ? 'is-changed' : undefined}>
        <Icon size={15} aria-hidden />
        <span><span className="sr-only">{highlight && 'Changed, '}{kind === 'link' ? 'Evidence' : kind}, </span>{text || 'Untitled check'}</span>
      </li>;
    })}
  </ul>;
}
