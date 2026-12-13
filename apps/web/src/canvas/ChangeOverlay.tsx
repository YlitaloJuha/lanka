// "Since you last looked" on the canvas (inside React Flow's viewport): changed notes get an accent outline and a tag
// over their header (what, who, when, flags); deleted notes show as dashed ghosts where they were, with Restore.

import { useState } from 'react';
import { useInternalNode, useViewportStore } from '@xyflow/react';
import { RotateCcw } from 'lucide-react';
import type { CanvasChange } from '@lanka/core';
import { api } from '../api.ts';
import { announce } from '../ui/announce.ts';
import { relativeTime } from '../ui/dates.ts';
import { useArrivals } from '../motion.ts';
import { FlagChip, KIND_LABELS, flagsOf, names } from './changeLook.tsx';
import { blockerLayout, type useMapBlockers } from './TaskTrace.tsx';
import type { FlowNode } from './types.ts';
import type { ChangesApi } from '../markdown/useChanges.ts';

/** What a note's tag says first: Edited, New, or its one change. */
function headline(list: CanvasChange[]): string {
  if (list.some((c) => c.kind === 'new')) return KIND_LABELS.new;
  if (list.some((c) => c.kind === 'edited')) return KIND_LABELS.edited;
  return list.length === 1 ? KIND_LABELS[list[0]!.kind] : `${list.length} changes`;
}

interface TagLayout {
  nodes: FlowNode[];
  blockers: ReturnType<typeof useMapBlockers>;
}

export function ChangeOverlay({ changes, canvasId, readOnly, showTags, nodes, blockers }: TagLayout & {
  changes: ChangesApi; canvasId: string; readOnly: boolean; showTags: boolean;
}) {
  const zoom = useViewportStore((s) => s.transform[2]);
  // Switched on by the person: the tags fade in (not when the canvas opens with them on)
  const [was, setWas] = useState(changes.overlay);
  const [fadeIn, setFadeIn] = useState(false);
  if (was !== changes.overlay) {
    setWas(changes.overlay);
    setFadeIn(changes.overlay);
  }
  const on = changes.overlay && !!changes.data?.since;
  const notes = on ? [...changes.byNode].filter(([, list]) => list[0]!.kind !== 'deleted') : [];
  const ghosts = on ? (changes.data!.changes ?? []).filter((c) => c.kind === 'deleted' && c.place) : [];
  const layer = useArrivals<HTMLDivElement>([...notes.map(([id]) => id), ...ghosts.map((c) => `gone:${c.nodeId}`)]);
  if (!on) return null;
  return (
    <div className={`ch-layer ${fadeIn ? 'is-entering' : ''}`} ref={layer} onAnimationEnd={(e) => e.target === e.currentTarget && setFadeIn(false)}>
      {notes.length > 0 && (
        <style>{`.lk-canvas ${notes.map(([id]) => `.react-flow__node[data-id="${CSS.escape(id)}"] .lk-node`).join(', ')} { outline: 2px solid var(--accent); outline-offset: 2px; }`}</style>
      )}
      {showTags && notes.map(([id, list]) => (
        <Tag key={id} nodeId={id} list={list} zoom={zoom} nodes={nodes} blockers={blockers} />
      ))}
      {ghosts.map((c) => (
        <Ghost
          key={c.nodeId}
          change={c}
          zoom={zoom}
          onRestore={
            readOnly
              ? undefined
              : () =>
                  void api.restoreNote(canvasId, c.nodeId).then(
                    () => {
                      announce(`Restored “${c.label}”`);
                      changes.reload();
                    },
                    (e: Error) => announce(e.message),
                  )
          }
        />
      ))}
    </div>
  );
}

/** Over the note's top left corner, the same size at any zoom. */
function Tag({ nodeId, list, zoom, nodes, blockers }: TagLayout & { nodeId: string; list: CanvasChange[]; zoom: number }) {
  const node = useInternalNode(nodeId);
  if (!node) return null;
  const { x, y } = node.internals.positionAbsolute;
  const width = node.measured.width ?? 0;
  const { reserved } = blockerLayout(width, zoom, blockers.get(nodeId)?.length ?? 0);
  const maxWidth = Math.min(460, width * zoom - reserved);
  if (maxWidth < 54) return null;
  // Leave the outline alone when the gap above a note can't fit a screen-sized tag.
  if (nodes.some((n) => {
    if (n.position.y >= y || n.position.x >= x + maxWidth / zoom || n.position.x + (n.measured?.width ?? 0) <= x) return false;
    const bottom = n.type === 'frame' ? n.position.y - 6 : n.position.y + (n.measured?.height ?? 0);
    return bottom > y - 32 / zoom;
  })) return null;
  const flags = flagsOf(list).slice(0, Math.max(0, Math.floor((maxWidth - 105) / 105)));
  const by = names(list.flatMap((c) => c.by));
  const text = maxWidth < 140 ? headline(list) : `${headline(list)} · ${by} · ${relativeTime(list[0]!.at)}`;
  return (
    <div className="ch-tag" data-arrive={nodeId} style={{ maxWidth, transform: `translate(${x}px, ${y}px) scale(${1 / zoom}) translateY(calc(-100% - 4px))` }} title={list.map((c) => `${KIND_LABELS[c.kind]}: ${c.summary || c.label}`).join('\n')} aria-hidden>
      <span className="ch-tag-what">{text}</span>
      {flags.map((f) => (
        <FlagChip key={f} flag={f} size={11} />
      ))}
    </div>
  );
}

function Ghost({ change, zoom, onRestore }: { change: CanvasChange; zoom: number; onRestore?: () => void }) {
  const p = change.place!;
  return (
    <div className="ch-ghost" data-arrive={`gone:${change.nodeId}`} style={{ transform: `translate(${p.x}px, ${p.y}px)`, width: p.w, height: Math.max(p.h, 60) }}>
      <div className="ch-tag is-ghost" style={{ transform: `scale(${1 / zoom}) translateY(calc(-100% - 4px))` }}>
        <span className="ch-tag-what">
          Deleted · {names(change.by)} · {relativeTime(change.at)}
        </span>
      </div>
      <span className="ch-ghost-title">{change.label}</span>
      {onRestore && (
        <button className="btn small ch-ghost-restore nodrag" onClick={onRestore} title={`Restore “${change.label}”`}>
          <RotateCcw size={12} /> Restore
        </button>
      )}
    </div>
  );
}
