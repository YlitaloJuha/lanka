// `> [!type] title` callouts (Weave's kinds and aliases), as a remark plugin.

import type { Blockquote, Paragraph, PhrasingContent, Root } from 'mdast';
import { visit } from 'unist-util-visit';
import { CALLOUT_HEAD, CALLOUT_LABELS, calloutKind } from '@lanka/core';

export { CALLOUT_KINDS, CALLOUT_LABELS, calloutKind, type CalloutKind } from '@lanka/core';

const HEADER = CALLOUT_HEAD;

/** Turns a blockquote opening with `[!type]` into aside.callout > div.callout-title + div.callout-body. */
export function remarkCallouts() {
  return (tree: Root) => {
    visit(tree, 'blockquote', (node: Blockquote) => {
      const first = node.children[0];
      if (first?.type !== 'paragraph') return;
      const head = first.children[0];
      if (head?.type !== 'text') return;
      const m = HEADER.exec(head.value);
      if (!m) return;
      const kind = calloutKind(m[1]!);

      const title: PhrasingContent[] = [];
      const body: PhrasingContent[] = [];
      let inBody = false;
      for (const child of [{ ...head, value: head.value.slice(m[0].length) }, ...first.children.slice(1)]) {
        if (inBody) body.push(child);
        else if (child.type === 'break') inBody = true;
        else if (child.type === 'text' && child.value.includes('\n')) {
          const i = child.value.indexOf('\n');
          if (i > 0) title.push({ type: 'text', value: child.value.slice(0, i) });
          if (i < child.value.length - 1) body.push({ type: 'text', value: child.value.slice(i + 1) });
          inBody = true;
        } else title.push(child);
      }
      const last = title[title.length - 1];
      if (last?.type === 'text') last.value = last.value.trimEnd();
      if (last?.type === 'text' && last.value === '') title.pop();

      const titleNode: Paragraph = {
        type: 'paragraph',
        data: { hName: 'div', hProperties: { className: title.length > 0 ? ['callout-title'] : ['callout-title', 'is-label'] } },
        children: title.length > 0 ? title : [{ type: 'text', value: CALLOUT_LABELS[kind] }],
      };
      const bodyBlocks = [...(body.length > 0 ? [{ type: 'paragraph', children: body } as Paragraph] : []), ...node.children.slice(1)];
      const bodyNode: Blockquote = {
        type: 'blockquote',
        data: { hName: 'div', hProperties: { className: ['callout-body'] } },
        children: bodyBlocks,
      };
      node.data = { hName: 'aside', hProperties: { className: ['callout', `callout-${kind}`], dataKind: kind } };
      node.children = bodyBlocks.length > 0 ? [titleNode, bodyNode] : [titleNode];
    });
  };
}
