// Marks links into the project's linked repo, so `Markdown`'s link renders them as chips (`ui/RepoChip.tsx`).
// Only full links on that repo's host and path; everything else stays a plain link.

import type { Link, Root } from 'mdast';
import { visit } from 'unist-util-visit';
import { parseRepoRef, type RepoLinkSpec } from '@lanka/core';

export const REPO_REF_ATTR = 'data-repo-ref';
export const REPO_BARE_ATTR = 'data-repo-bare';

const textOf = (node: Link) => node.children.map((c) => (c.type === 'text' || c.type === 'inlineCode' ? c.value : '')).join('');

export function remarkRepoLinks(link: RepoLinkSpec) {
  return (tree: Root) => {
    visit(tree, 'link', (node: Link) => {
      const ref = parseRepoRef(node.url, link);
      if (!ref) return;
      const text = textOf(node);
      const bare = text === node.url || text === node.url.replace(/^https?:\/\//, '');
      node.data = { ...node.data, hProperties: { ...node.data?.hProperties, [REPO_REF_ATTR]: ref.key, ...(bare ? { [REPO_BARE_ATTR]: '1' } : {}) } };
    });
  };
}
