// The panel's Details tab for the selected note or file: its tracking (state, owner, dates; priority, estimate,
// labels, milestones, parent, blockers, repo files), edited in place; one undo step per change.

import type * as Y from 'yjs';
import { FILE_NODE, nodesMap, ownerOf, setNodeTrack, todayIso } from '@lanka/core';
import { useY } from '../collab.ts';
import { factsOf, TrackFields } from '../tasks/StateMenu.tsx';
import { stateSound } from '../notifications/sound.ts';
import { markStep } from '../shell/onboarding.ts';
import { stateLook, trackSummary } from '../ui/StateBadge.tsx';

export function NoteDetails({ doc, id, readOnly }: { doc: Y.Doc; id: string; readOnly: boolean }) {
  const node = nodesMap(doc).get(id);
  useY(node);
  if (!node) return null;
  const facts = factsOf(node);
  const file = node.get('type') === FILE_NODE;
  if (readOnly) {
    const summary = trackSummary(facts, ownerOf(facts.owner)?.name);
    return (
      <div className="panel-pad note-details">
        <p className={summary ? '' : 'muted'}>{summary || (file ? 'This file isn’t tracked.' : 'This note isn’t tracked.')}</p>
        {stateLook(facts, todayIso()) === 'late' && <p className="muted small">Past its due date.</p>}
      </div>
    );
  }
  return (
    <div className="note-details lk-track-menu">
      <TrackFields
        facts={facts}
        onSet={(p) => (setNodeTrack(doc, [id], p), markStep('track'), stateSound(p))}
        self={{ nodes: [id], key: '' }}
        {...(file ? {} : { item: { nodeId: id } })}
      />
    </div>
  );
}
