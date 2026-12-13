// A note's quoted words, for each page's editor to mark: open threads and the draft.

import { useMemo } from 'react';
import { locateQuote, quotableText, quoteSpan, type NoteQuote } from '@lanka/core';
import type { QuotedSpan } from './live.ts';

export interface QuoteMark {
  thread: string;
  quote: NoteQuote;
}

/** Each page: where its quoted words are in its Markdown (open threads and the comment being written), for its editor to mark. */
export function usePageQuotes(pageTexts: string[], pagesKey: string, list: QuoteMark[] | undefined, draft: NoteQuote | undefined, shown?: string): QuotedSpan[][] {
  return useMemo(() => {
    const out: QuotedSpan[][] = pageTexts.map(() => []);
    if (!list?.length && !draft) return out;
    const plain = pageTexts.map(quotableText);
    const mark = (quote: NoteQuote, thread?: string) => {
      const spot = locateQuote(pageTexts, quote, plain);
      const span = spot && quoteSpan(pageTexts[spot.page]!, { text: spot.text, at: spot.start });
      if (spot && span) out[spot.page]!.push({ from: span.start, to: span.end, ...(thread ? { thread, on: thread === shown } : {}) });
    };
    for (const m of list ?? []) mark(m.quote, m.thread);
    if (draft) mark(draft);
    return out;
  }, [pagesKey, list, draft, shown]); // eslint-disable-line react-hooks/exhaustive-deps
}
