// The Agents panel's pane header: back (a narrow panel), title, its own controls, close. `slim`: a chat's, which shows only in a
// narrow panel (for Back) or `keep`s showing while it has something to say (archived, ended).

import type { ReactNode } from 'react';
import { ChevronLeft, X } from 'lucide-react';

export function PaneHead({ title, onBack, onClose, slim, keep, children }: { title: ReactNode; onBack?(): void; onClose?(): void; slim?: boolean; keep?: boolean; children?: ReactNode }) {
  return (
    <header className={`conv-head${slim ? ' is-slim' : ''}${keep ? ' is-kept' : ''}`}>
      {onBack && (
        <button className="icon conv-back" title="Back to the list" aria-label="Back to the list" onClick={onBack}>
          <ChevronLeft size={16} />
        </button>
      )}
      <div className="conv-title">{title}</div>
      {children}
      {onClose && (
        <button className="icon" title="Close" aria-label="Close" onClick={onClose}>
          <X size={15} />
        </button>
      )}
    </header>
  );
}
