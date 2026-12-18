// Lanka's own "Are you sure?" dialog. Some embedded browsers (like the Claude app's browser pane) dismiss
// window.confirm without asking, which made buttons behind it do nothing.

import { useEffect, useState } from 'react';
import { useModalDialog } from './Modal.tsx';

interface Ask {
  message: string;
  ok: string;
  danger: boolean;
  /** A checkbox under the question; its state comes back with a yes. */
  check?: string;
  resolve(yes: boolean, checked: boolean): void;
}

let show: ((a: Ask) => void) | undefined;

/** Resolves true when the person confirms. Falls back to window.confirm before the host is mounted. */
export function askConfirm(message: string, opts: { ok?: string; danger?: boolean } = {}): Promise<boolean> {
  return new Promise((resolve) => {
    if (!show) return resolve(window.confirm(message));
    show({ message, ok: opts.ok ?? 'OK', danger: opts.danger ?? false, resolve: (yes) => resolve(yes) });
  });
}

/** The same with a checkbox (`check`, off at first): undefined when cancelled, else whether it was ticked. */
export function askConfirmWith(message: string, opts: { ok?: string; danger?: boolean; check: string }): Promise<{ checked: boolean } | undefined> {
  return new Promise((resolve) => {
    if (!show) return resolve(window.confirm(message) ? { checked: false } : undefined);
    show({ message, ok: opts.ok ?? 'OK', danger: opts.danger ?? false, check: opts.check, resolve: (yes, checked) => resolve(yes ? { checked } : undefined) });
  });
}

/** Mounted once at the root; shows one question at a time above any dialog. */
export function ConfirmHost() {
  const [ask, setAsk] = useState<Ask>();

  useEffect(() => {
    show = (a) =>
      setAsk((prev) => {
        prev?.resolve(false, false);
        return a;
      });
    return () => {
      show = undefined;
    };
  }, []);

  if (!ask) return null;
  return <ConfirmDialog key={ask.message + ask.ok} ask={ask} done={() => setAsk(undefined)} />;
}

/** One question; for a destructive one, Cancel has the focus, so Enter doesn't delete. */
function ConfirmDialog({ ask, done }: { ask: Ask; done(): void }) {
  const [checked, setChecked] = useState(false);
  const answer = (yes: boolean) => {
    ask.resolve(yes, checked);
    done();
  };
  const dialog = useModalDialog(() => answer(false));
  return (
    <dialog {...dialog} className="modal confirm" role="alertdialog" aria-labelledby="confirm-text" aria-describedby="confirm-text">
      <p id="confirm-text">{ask.message}</p>
      {ask.check && (
        <label className="check">
          <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
          {ask.check}
        </label>
      )}
      <footer>
        <button className="btn" data-autofocus={ask.danger || undefined} onClick={() => answer(false)}>
          Cancel
        </button>
        <button data-intent={ask.danger ? 'delete' : undefined} className={`btn ${ask.danger ? 'destructive' : 'primary'}`} data-autofocus={!ask.danger || undefined} onClick={() => answer(true)}>
          {ask.ok}
        </button>
      </footer>
    </dialog>
  );
}
