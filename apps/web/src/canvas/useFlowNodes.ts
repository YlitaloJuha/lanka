// Local React Flow node state kept in step with the Y.Doc. Drags and resizes stay local until they end.

import { useCallback, useEffect, useRef, useState } from 'react';
import * as Y from 'yjs';
import { CANVAS_NODE, DEFAULT_NODE_WIDTH, FILE_NODE, nodePages, nodesMap, ownerOf, type NodeMap, displayTitle } from '@lanka/core';
import { trackSummary } from '../ui/StateBadge.tsx';
import { factsOf } from '../tasks/StateMenu.tsx';
import type { TextFlowNode } from './types.ts';

const num = (v: unknown, def = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : def);

const PINNED_Z = 1_000_000;

/** What a screen reader calls the node: its title, else its first line, or the file's name; then its state and owner. */
function ariaOf(node: NodeMap, type: 'text' | 'file' | 'canvas'): string {
  if (type === 'canvas') {
    const title = String((node.get('text') as { title?: unknown } | undefined)?.title ?? '').slice(0, 80);
    return title ? `Canvas note: ${title}` : 'Canvas note';
  }
  const facts = factsOf(node);
  const track = facts.state || facts.due || facts.owner ? `, ${trackSummary(facts, ownerOf(facts.owner)?.name)}` : '';
  if (type === 'file') {
    const f = (node.get('file') ?? {}) as { fileName?: string };
    return `File: ${f.fileName ?? 'untitled'}${track}`;
  }
  const name = displayTitle((node.get('text') as { title?: unknown } | undefined)?.title, nodePages(node)?.get(0)?.toString());
  return `Note: ${(name || 'Untitled').slice(0, 80)}${track}`;
}

function fromY(doc: Y.Doc, prev: TextFlowNode[]): TextFlowNode[] {
  const prevById = new Map(prev.map((n) => [n.id, n]));
  const out: TextFlowNode[] = [];
  nodesMap(doc).forEach((node: NodeMap, id) => {
    const old = prevById.get(id);
    const position = old?.dragging ? old.position : { x: num(node.get('x')), y: num(node.get('y')) };
    const width = old?.resizing ? old.width : num(node.get('w'), DEFAULT_NODE_WIDTH);
    const zIndex = 1 + num(node.get('z')) + (node.get('pinnedToFront') === true ? PINNED_Z : 0);
    const type = node.get('type') === FILE_NODE ? 'file' : node.get('type') === CANVAS_NODE ? 'canvas' : 'text';
    const ariaLabel = ariaOf(node, type);
    if (
      old &&
      old.ariaLabel === ariaLabel &&
      old.type === type &&
      old.data.node === node &&
      old.position.x === position.x &&
      old.position.y === position.y &&
      old.width === width &&
      old.zIndex === zIndex
    ) {
      out.push(old);
      return;
    }
    out.push({ ...old, id, type, position, width, zIndex, ariaLabel, data: { node } });
  });
  return out.length === prev.length && out.every((n, i) => n === prev[i]) ? prev : out;
}

/** Only structural events (node added/removed, fields set); text typing is left to the node itself. */
const isStructural = (events: Y.YEvent<Y.AbstractType<unknown>>[]) =>
  events.some((e) => !(e.target instanceof Y.Text) && !(e.target instanceof Y.Array));

/** `ref` always holds the latest nodes, so handlers can read them right after an update. */
export function useFlowNodes(doc: Y.Doc) {
  const ref = useRef<TextFlowNode[]>([]);
  const [nodes, setNodes] = useState<TextFlowNode[]>([]);
  const update = useCallback((fn: (prev: TextFlowNode[]) => TextFlowNode[]) => {
    const next = fn(ref.current);
    if (next === ref.current) return;
    ref.current = next;
    setNodes(next);
  }, []);
  useEffect(() => {
    const nm = nodesMap(doc);
    let typing: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      clearTimeout(typing);
      typing = undefined;
      update((prev) => fromY(doc, prev));
    };
    const sync = (events?: Y.YEvent<Y.AbstractType<unknown>>[]) => {
      if (!events || isStructural(events)) refresh();
      // Typing: note names (screen readers) follow a moment later
      else typing ??= setTimeout(refresh, 500);
    };
    sync();
    nm.observeDeep(sync);
    return () => {
      clearTimeout(typing);
      nm.unobserveDeep(sync);
    };
  }, [doc, update]);
  return { nodes, update, ref };
}
