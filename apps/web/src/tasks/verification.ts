import { markdownLanguage } from '@codemirror/lang-markdown';
import type { VerificationSnapshot } from '@lanka/core';

const section = (name: string) => {
  const text = name.trim().toLowerCase();
  if (['acceptance', 'acceptance criteria', 'requirements', 'verification'].includes(text)) return 'checks';
  if (text === 'evidence') return 'evidence';
};

/** Read the same Markdown task markers as the editor. Examples in code and quotations stay out of the totals. */
export function verification(title: string, pages: string[]) {
  const snapshot: VerificationSnapshot = { checks: [], evidence: [], context: [] };
  const { checks, evidence, context } = snapshot;
  for (const page of pages) {
    const headings = [section(title)];
    markdownLanguage.parser.parse(page).iterate({
      enter({ name, from, to, node }) {
        if (name === 'Blockquote' || name === 'FencedCode' || name === 'CodeBlock') return false;
        const heading = /^(?:ATX|Setext)Heading(\d)$/.exec(name);
        if (heading) {
          const level = Number(heading[1]);
          const text = page.slice(from, to).split('\n')[0]!.replace(/^#+\s+|\s+#+$/g, '');
          headings.length = level;
          headings[level] = section(text) ?? headings.findLast((h) => !!h);
          return false;
        }
        const active = headings.at(-1);
        if (name === 'TaskMarker' && active === 'checks') {
          checks.push({ text: page.slice(to, node.parent?.to ?? to).trim(), checked: page[from + 1]?.toLowerCase() === 'x' });
        }
        if (name === 'Paragraph' && active === 'checks') context.push(page.slice(from, to).trim());
        if (name === 'URL' && active === 'evidence') evidence.push(page.slice(from, to));
      },
    });
  }
  return { checked: checks.filter((c) => c.checked).length, total: checks.length, evidence: evidence.length, snapshot };
}

export function reviewRows(snapshot: VerificationSnapshot) {
  return [
    ...snapshot.context.map((text) => ({ kind: 'text', text })),
    ...snapshot.checks.map(({ checked, text }) => ({ kind: checked ? 'checked' : 'open', text })),
    ...snapshot.evidence.map((text) => ({ kind: 'link', text })),
  ];
}

/** Match each occurrence once, so order is immaterial and removing a duplicate still counts. */
export function reviewChanges(previous: VerificationSnapshot, current: VerificationSnapshot) {
  const unmatched = new Map<string, number[]>();
  const before = new Set<number>(), after = new Set<number>();
  reviewRows(previous).forEach(({ kind, text }, i) => {
    const key = kind + '/' + text;
    const indices = unmatched.get(key) ?? [];
    indices.push(i);
    unmatched.set(key, indices);
    before.add(i);
  });
  reviewRows(current).forEach(({ kind, text }, i) => {
    const match = unmatched.get(kind + '/' + text)?.pop();
    if (match === undefined) after.add(i);
    else before.delete(match);
  });
  return { changed: !!(before.size || after.size), before, after };
}
