// Canvases that sit in a shape nest under the canvas holding them, in the Projects tree.

import type { CanvasEntry } from '@lanka/core';

export interface CanvasTree {
  top: CanvasEntry[];
  kids: Map<string, CanvasEntry[]>;
}

/** Keeps the list's order. A holder outside the list leaves the canvas on top; in a ring of canvases, the first one listed stands on top. */
export function canvasTree(items: CanvasEntry[]): CanvasTree {
  const byId = new Map(items.map((c) => [c.id, c]));
  const cut = new Set<string>();
  for (const c of items) {
    const seen = new Set<string>();
    for (let at: CanvasEntry | undefined = c; at; at = at.holder && !cut.has(at.id) ? byId.get(at.holder) : undefined) {
      if (seen.has(at.id)) {
        cut.add(at.id);
        break;
      }
      seen.add(at.id);
    }
  }
  const top: CanvasEntry[] = [];
  const kids = new Map<string, CanvasEntry[]>();
  for (const c of items) {
    if (c.holder && c.holder !== c.id && byId.has(c.holder) && !cut.has(c.id)) kids.set(c.holder, [...(kids.get(c.holder) ?? []), c]);
    else top.push(c);
  }
  return { top, kids };
}

/** Is `id` this canvas or somewhere under it? */
export function holds(tree: CanvasTree, entry: CanvasEntry, id: string | undefined): boolean {
  if (!id) return false;
  return entry.id === id || (tree.kids.get(entry.id) ?? []).some((k) => holds(tree, k, id));
}
