// The landing page when no canvas is open: a way to start one, then the basics.

import { Plus } from 'lucide-react';
import { navigate } from '../router.ts';

export function Landing({ onNew, empty }: { onNew?(): void; empty: boolean }) {
  return (
    <div className="landing">
      {onNew && (
        <button data-intent="create" type="button" className={`btn${empty ? ' primary' : ''} large`} onClick={onNew}>
          <Plus size={16} aria-hidden /> New canvas
        </button>
      )}
      <p className="muted">{empty ? 'Start blank or from a template: a feature spec, a design doc, a release plan.' : 'Open a canvas from the sidebar, search every canvas with ⌘K, or press ? for the shortcuts.'}</p>
      {empty && (
        <button type="button" className="link" onClick={() => navigate('/join')}>
          Join workspace
        </button>
      )}
    </div>
  );
}
