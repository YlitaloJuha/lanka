import { useState, type FormEvent } from 'react';
import { Globe, Users } from 'lucide-react';
import { LIMITS, type CanvasEntry, type TemplateScope } from '@lanka/core';
import { api } from '../api.ts';
import { announce } from '../ui/announce.ts';
import { Modal } from '../ui/Modal.tsx';
import { COPY_HINT } from './CreateCanvasDialog.tsx';

/** Offer a canvas as a template in New canvas (in its project, or in every project), or stop. */
export function TemplateDialog({ entry, projectName, onClose, onSaved }: { entry: CanvasEntry; projectName: string; onClose(): void; onSaved(): void }) {
  const mark = entry.template;
  const [scope, setScope] = useState<TemplateScope>(mark?.scope ?? 'project');
  const [description, setDescription] = useState(mark?.description ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const run = async (fn: () => Promise<unknown>, said: string) => {
    setBusy(true);
    setError(undefined);
    try {
      await fn();
      announce(said);
      onSaved();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(() => api.setTemplate(entry.id, { scope, description: description.trim() || undefined }), `${entry.title} is a template`);
  };

  return (
    <Modal title={mark ? 'Template' : 'Offer as a template'} onClose={onClose} width={480}>
      <form className="stack" onSubmit={submit}>
        <p className="field-hint">New canvas offers {entry.title} as a template. {COPY_HINT}</p>
        <label className="field">
          What it’s for
          <input data-autofocus value={description} onChange={(e) => setDescription(e.target.value)} maxLength={LIMITS.description} placeholder="A spec for one feature" />
        </label>
        <fieldset className="choice">
          <legend>Offer it to</legend>
          <label className="check">
            <input type="radio" name="scope" checked={scope === 'project'} onChange={() => setScope('project')} />
            <Users size={14} /> In {projectName}
          </label>
          <label className="check">
            <input type="radio" name="scope" checked={scope === 'all'} onChange={() => setScope('all')} />
            <Globe size={14} /> In every project
          </label>
        </fieldset>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <button className="btn primary" disabled={busy}>
          {mark ? 'Save' : 'Offer as template'}
        </button>
        {mark && (
          <button type="button" className="link import-link" disabled={busy} onClick={() => void run(() => api.unsetTemplate(entry.id), `${entry.title} is no longer a template`)}>
            Stop offering it
          </button>
        )}
      </form>
    </Modal>
  );
}
