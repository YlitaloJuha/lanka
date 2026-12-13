// 👍 on a proposal: a toggle with its count while voting is open (not planned); the count alone once it's planned.

import { ThumbsUp } from 'lucide-react';
import { useBump } from '../motion.ts';
import { voteSummary } from './useVotes.ts';

/** `ready` false while the counts are still loading: the count pulses only when it changes after that. */
export function VoteButton({ count, mine, voters, open, onToggle, closedAs, ready = true }: { count: number; mine: boolean; voters: string[]; open: boolean; onToggle(): void; closedAs?: string; ready?: boolean }) {
  const ref = useBump<HTMLButtonElement & HTMLSpanElement>(count, ready);
  if (!open) {
    if (!count) return null;
    return (
      <span ref={ref} className="lk-vote is-closed" title={`Voting closed${closedAs ? `: ${closedAs}` : ''}. ${voteSummary(count, voters)}`} aria-label={`${voteSummary(count, voters)}, voting closed`}>
        <ThumbsUp size={12} aria-hidden /> {count}
      </span>
    );
  }
  return (
    <button
      ref={ref}
      type="button"
      className={`lk-vote ${mine ? 'is-on' : ''}`}
      aria-pressed={mine}
      aria-label={mine ? `Take back your vote (${voteSummary(count, voters)})` : `Vote for this proposal (${voteSummary(count, voters)})`}
      title={mine ? `You voted. ${voteSummary(count, voters)}. Click to take it back.` : count ? `Vote for this proposal. ${voteSummary(count, voters)}` : 'Vote for this proposal'}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
    >
      <ThumbsUp size={12} aria-hidden /> {count}
    </button>
  );
}
