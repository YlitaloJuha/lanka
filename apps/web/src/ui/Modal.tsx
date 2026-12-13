// Dialogs on the native modal <dialog>: focus moves in, the page behind goes inert, Esc and a backdrop click
// close it, and focus goes back to whatever opened it.

import { useEffect, useRef, useState, type MouseEvent, type ReactNode, type SyntheticEvent } from 'react';
import { X } from 'lucide-react';

/** Open modal dialogs: key handlers ask `dialogOpen()` instead of searching the page (tens of thousands of elements
 *  on a big canvas) on every key. */
const openDialogs = new Set<HTMLDialogElement>();
export const dialogOpen = () => [...openDialogs].some((d) => d.open);
/** How many are open: a handler inside one dialog asks whether another is over it. */
export const openDialogCount = () => [...openDialogs].filter((d) => d.open).length;

export function useModalDialog(onClose: () => void) {
  const ref = useRef<HTMLDialogElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  // Read while rendering, before an autoFocus inside the dialog takes the focus
  const [opener] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null));

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    const focused = document.activeElement instanceof HTMLElement && d.contains(document.activeElement) ? document.activeElement : null;
    if (!d.open) d.showModal();
    openDialogs.add(d);
    // Opening focuses the first button; keep what autoFocus or data-autofocus asked for
    (d.querySelector<HTMLElement>('[data-autofocus]') ?? focused)?.focus();
    return () => {
      openDialogs.delete(d);
      if (d.open) d.close();
      opener?.focus({ preventScroll: true });
    };
  }, [opener]);

  return {
    ref,
    onCancel: (e: SyntheticEvent) => {
      e.preventDefault();
      close.current();
    },
    // A click on the backdrop lands on the dialog itself, outside its box
    onMouseDown: (e: MouseEvent<HTMLDialogElement>) => {
      if (e.target !== e.currentTarget) return;
      const r = e.currentTarget.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close.current();
    },
  };
}

export function Modal({
  title,
  onClose,
  children,
  width = 440,
  className = '',
  head = true,
}: {
  title: string;
  onClose(): void;
  children: ReactNode;
  width?: number;
  className?: string;
  /** Without the title bar (About draws its own). */
  head?: boolean;
}) {
  const dialog = useModalDialog(onClose);
  return (
    <dialog {...dialog} className={`modal ${className}`} style={head ? { width } : undefined} aria-label={title}>
      {head ? (
        <>
          <header className="modal-head">
            <h2>{title}</h2>
            <button className="icon" onClick={onClose} title="Close">
              <X size={16} />
            </button>
          </header>
          <div className="modal-body">{children}</div>
        </>
      ) : (
        children
      )}
    </dialog>
  );
}
