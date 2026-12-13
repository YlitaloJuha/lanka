// Find (⌘F): what a node's text is for matching, and the ranges to highlight.

import { nodePages } from '@lanka/core';
import type { TextFlowNode } from './types.ts';

/** Title, every page and file names, lower-cased. */
export function searchableText(node: TextFlowNode['data']['node']): string {
  const pages = nodePages(node)?.toArray().map((p) => p.toString()) ?? [];
  const meta = (node.get('file') as { fileName?: string } | undefined) ?? {};
  const title = (node.get('text') as { title?: string } | undefined)?.title ?? '';
  return [title, ...pages, meta.fileName].filter(Boolean).join('\n').toLowerCase();
}

/** Ranges of every case-insensitive occurrence of `query` in the text under `root`. */
export function textRanges(root: Element, query: string): Range[] {
  const out: Range[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    const text = t.textContent?.toLowerCase() ?? '';
    for (let i = text.indexOf(query); i >= 0; i = text.indexOf(query, i + query.length)) {
      const r = document.createRange();
      r.setStart(t, i);
      r.setEnd(t, i + query.length);
      out.push(r);
    }
  }
  return out;
}
