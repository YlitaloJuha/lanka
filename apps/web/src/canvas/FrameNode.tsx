import { memo, useState } from 'react';
import { useViewportStore, type NodeProps } from '@xyflow/react';
import { groupsMap, renameGroup, ungroup } from '@lanka/core';
import { Detail } from '../ui/Detail.tsx';
import { GroupEditCard } from './noteEdits.tsx';
import { useCanvas } from '../editor/canvas-context.ts';
import type { FrameFlowNode } from './types.ts';

/** Group frame around its members. Only the label takes pointer events: drag it to move the group. Zoomed out, the
 *  label keeps its size on screen, as the change tags do. During a move it lights up when a note will be in it, and
 *  fades when the move leaves it empty. */
export const FrameNode = memo(function FrameNode({ data }: NodeProps<FrameFlowNode>) {
  const { doc, canvasId, selectFrame, selectedFrame, readOnly } = useCanvas();
  const members = groupsMap(doc).get(data.groupId)?.memberIDs ?? [];
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(data.title);
  const active = selectedFrame === data.groupId;
  const color = `#${data.accent}`;
  const grow = useViewportStore((s) => Math.max(1, 1 / s.transform[2]));

  const commit = () => {
    setEditing(false);
    if (draft.trim()) renameGroup(doc, data.groupId, draft.trim());
  };
  const rename = () => {
    if (readOnly) return;
    setDraft(data.title);
    setEditing(true);
  };

  return (
    <div className={`lk-frame ${active ? 'is-active' : ''} ${data.latch ? 'is-latch' : ''} ${data.leaving ? 'is-leaving' : ''}`} style={{ '--frame': color } as React.CSSProperties}>
      <div
        className="lk-frame-label"
        style={grow > 1 ? { transform: `scale(${grow})` } : undefined}
        onClick={() => selectFrame(data.groupId)}
        onDoubleClick={rename}
      >
        {editing ? (
          <input
            className="bare nodrag"
            aria-label="Group name"
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit();
              if (e.key === 'Escape') setEditing(false);
            }}
          />
        ) : (
          <Detail tip={<GroupEditCard canvasId={canvasId} title={data.title} members={members} />}>
            <span>{data.title}</span>
          </Detail>
        )}
        {active && !editing && !readOnly && (
          <button
            className="lk-frame-btn nodrag"
            title="Rename the group"
            onClick={(e) => {
              e.stopPropagation();
              rename();
            }}
          >
            Rename
          </button>
        )}
        {active && !editing && !readOnly && (
          <button
            className="lk-frame-btn nodrag"
            title="Ungroup"
            onClick={(e) => {
              e.stopPropagation();
              ungroup(doc, [data.groupId]);
              selectFrame(undefined);
            }}
          >
            Ungroup
          </button>
        )}
      </div>
    </div>
  );
});
