// Comment text: mentions as chips and links; an agent's reply as Markdown.

import type { ComponentProps, ReactNode } from 'react';
import { MENTION } from '@lanka/core';
import { Markdown, mentionsToMarkdown } from './Markdown.tsx';

export function CommentText({ text }: { text: string }) {
  const parts: ReactNode[] = [];
  let at = 0;
  const re = new RegExp(`${MENTION.source}|(https?:\\/\\/[^\\s<]+)`, 'g');
  for (const m of text.matchAll(re)) {
    parts.push(text.slice(at, m.index));
    if (m[3]) {
      parts.push(
        <a key={m.index} href={m[3]} target="_blank" rel="noreferrer">
          {m[3]}
        </a>,
      );
    } else {
      parts.push(
        <span key={m.index} className="cm-mention">
          @{m[1]}
        </span>,
      );
    }
    at = m.index + m[0].length;
  }
  parts.push(text.slice(at));
  return <div className="cm-text">{parts}</div>;
}

/** An agent's reply: Markdown, mentions as chips. */
export function AgentText({ text, image }: { text: string; image?: ComponentProps<typeof Markdown>['image'] }) {
  return (
    <div className="cm-text is-md">
      <Markdown source={mentionsToMarkdown(text)} image={image} />
    </div>
  );
}
