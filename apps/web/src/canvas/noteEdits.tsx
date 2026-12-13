// Who last changed each note on a canvas, for the hover on a note's title and on a group's label. One read per canvas
// (`GET /api/canvases/:id/edits`) when the first such popover opens, again once it is `STALE_MS` old.

import { useEffect, useSyncExternalStore } from 'react';
import { Group } from 'lucide-react';
import type { LastEdit } from '@lanka/core';
import { api } from '../api.ts';
import { DetailCard, editRows } from '../ui/Detail.tsx';

const STALE_MS = 20_000;
const cache = new Map<string, { at: number; edits?: Record<string, LastEdit>; loading?: boolean }>();
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((l) => l());

function load(canvasId: string) {
  const had = cache.get(canvasId);
  if (had?.loading || (had && Date.now() - had.at < STALE_MS)) return;
  cache.set(canvasId, { ...had, at: Date.now(), loading: true });
  api.noteEdits(canvasId).then(
    (r) => {
      cache.set(canvasId, { at: Date.now(), edits: r.edits });
      tell();
    },
    () => cache.set(canvasId, { at: Date.now(), ...(had?.edits ? { edits: had.edits } : {}) }),
  );
}

/** The canvas's note edits, loading them when asked for (a popover opening). */
function useNoteEdits(canvasId: string): Record<string, LastEdit> | undefined {
  useEffect(() => {
    load(canvasId);
  }, [canvasId]);
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => cache.get(canvasId)?.edits,
  );
}

/** A note's popover: its title, then its last edit once known. */
export function NoteEditCard({ canvasId, nodeId, title, hint }: { canvasId: string; nodeId: string; title: string; hint?: string }) {
  const edits = useNoteEdits(canvasId);
  const e = edits?.[nodeId];
  return (
    <DetailCard title={title} sub={!edits ? 'Looking up its last edit…' : e ? undefined : 'No edits recorded yet'} rows={e ? editRows(e, false) : []}>
      {hint}
    </DetailCard>
  );
}

/** A group's popover: its notes, and the newest edit among them (on which note, by whom). */
export function GroupEditCard({ canvasId, title, members }: { canvasId: string; title: string; members: string[] }) {
  const edits = useNoteEdits(canvasId);
  const newest = members.map((m) => edits?.[m]).reduce<LastEdit | undefined>((a, b) => (!b ? a : !a || b.at > a.at ? b : a), undefined);
  const editors = new Set(members.flatMap((m) => (edits?.[m] ? [edits[m]!.by] : [])));
  return (
    <DetailCard
      icon={<Group size={13} aria-hidden />}
      title={title}
      aside={`${members.length} ${members.length === 1 ? 'note' : 'notes'}`}
      sub={!edits ? 'Looking up its last edit…' : newest ? undefined : 'No edits recorded yet'}
      rows={newest ? [...editRows(newest), ...(editors.size > 1 ? [['Last editors', [...editors].join(', ')] as [string, string]] : [])] : []}
    >
      Click to select the group; drag the label to move it
    </DetailCard>
  );
}
