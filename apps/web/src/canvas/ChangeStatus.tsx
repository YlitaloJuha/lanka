// The page header's "◷ 12 changes since 14 Oct, 14:05": hidden when nothing changed; a click shows them on the canvas
// and opens the panel's Changes tab (for the canvas: the selection goes).

import { Clock } from 'lucide-react';
import { changeCount } from '@lanka/core';
import { ShellPortal, useShell } from '../shell/context.tsx';
import { sinceLabel } from './changeLook.tsx';
import type { ChangesApi } from '../markdown/useChanges.ts';

export function ChangeStatus({ changes, onCanvas }: { changes: ChangesApi; onCanvas(): void }) {
  const shell = useShell();
  // The same number the sidebar and the Changes tab show: notes and items (each once) plus new comments
  const n = changes.data ? changeCount(changes.data.changes, changes.data.comments) : 0;
  if (!n || !changes.since || !changes.data?.since) return null;
  const flagged = changes.data.changes.filter((c) => c.flags.length).length;
  const comments = changes.data.comments;
  const open = shell.showing('changes');
  return (
    <ShellPortal slot="chips">
      <button
        className={`head-chip ${open ? 'is-on' : ''}`}
        data-tour="changes"
        title={`What changed since ${sinceLabel(changes.since)}: ${n - comments} notes and items${comments ? `, ${comments} comments` : ''}${flagged ? `, ${flagged} flagged` : ''}. ${open ? 'Hide' : 'Show'} it`}
        aria-expanded={open}
        onClick={() => {
          if (open) return shell.closePanel();
          changes.setOverlay(true);
          onCanvas();
          shell.openPanel('changes', true);
        }}
      >
        <Clock size={13} aria-hidden /> {n} change{n === 1 ? '' : 's'} since {sinceLabel(changes.since)}
      </button>
    </ShellPortal>
  );
}
