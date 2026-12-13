// The frame: the sidebar on the left, the page as an island with its header (the Assistant island below it when open), and the right panel as a second island
// when it's open.

import type { ReactNode } from 'react';
import { UploadsNote } from '../ui/UploadsNote.tsx';
import { useShell } from './context.tsx';
import { useShellKeys } from './keys.ts';
import { AssistantPanel } from './AssistantPanel.tsx';
import { PageHead } from './PageHead.tsx';
import { Panel } from './Panel.tsx';
import './shell.css';

/** `nav`: the sidebar. `overlays`: dialogs, cards and the like, inside the zoomed app but outside the layout. */
export function Shell({ nav, overlays, children }: { nav: ReactNode; overlays?: ReactNode; children: ReactNode }) {
  const shell = useShell();
  useShellKeys(shell);
  return (
    <div className="app shell">
      {nav}
      <div className="shell-col">
        <div className="shell-main">
          <PageHead />
          <div className="shell-page" data-tour="page">
            {children}
          </div>
        </div>
        {shell.assistantOpen && <AssistantPanel />}
      </div>
      {(shell.panelOpen || shell.panelLeaving) && shell.tab && <Panel />}
      <UploadsNote />
      {overlays}
    </div>
  );
}
