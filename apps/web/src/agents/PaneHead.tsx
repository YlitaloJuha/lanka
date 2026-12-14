// The Assistant's drag handle, title and controls.

import type { ReactNode } from 'react';
import { ChevronLeft, GripVertical, X } from 'lucide-react';

export function PaneHead({ title, onBack, onClose, children }: { title: ReactNode; onBack?(): void; onClose?(): void; children?: ReactNode }) {
  return (
    <header className="conv-head">
      <GripVertical className="conv-grip" size={15} aria-hidden />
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
