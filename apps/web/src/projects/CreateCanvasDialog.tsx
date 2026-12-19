import { ChevronDown, Layers, LayoutGrid } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import type { CanvasEntry, ProjectInfo, TemplateInfo } from '@lanka/core';
import { api } from '../api.ts';
import { Modal } from '../ui/Modal.tsx';
import { DestinationPicker, type Destination } from './DestinationPicker.tsx';
import { TemplatePicker } from './TemplatePicker.tsx';
import { LIMITS, copyTitle } from '@lanka/core';

/** What a copy leaves behind and resets; the same words for Duplicate and team templates. */
export const COPY_HINT = 'Notes, frames and files come along. Owners and dates are cleared and work goes back to Planned; comments, history and votes stay with the original.';

/** New canvas: a small prompt to start blank or from a template (the first choice focused; Enter starts), with an optional
 *  title and project. Opens by itself on the landing page while there are no canvases. `duplicate`: a copy of that canvas instead. */
export function CreateCanvasDialog({
  projects,
  projectId: initial,
  duplicate,
  destinations,
  onClose,
  onCreated,
  onImport,
  onJoin,
}: {
  projects: ProjectInfo[];
  projectId?: string;
  duplicate?: CanvasEntry;
  destinations?: Destination[];
  onClose(): void;
  onCreated(entry: CanvasEntry): void;
  onImport(projectId?: string): void;
  onJoin?(): void;
}) {
  const choices = projects.filter((p) => p.canCreate);
  const first = initial ?? duplicate?.projectId;
  const [title, setTitle] = useState(duplicate ? copyTitle(duplicate.title, LIMITS.title) : '');
  const [projectId, setProjectId] = useState(first && choices.some((p) => p.id === first) ? first : duplicate ? undefined : choices[0]?.id);
  const [templates, setTemplates] = useState<TemplateInfo[]>();
  const [template, setTemplate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!duplicate) void api.templates().then((r) => setTemplates(r.templates), () => setTemplates([]));
  }, [duplicate]);

  const project = choices.find((p) => p.id === projectId);
  const available = templates?.filter((t) => t.kind === 'builtin' || projects.some((p) => p.id === t.projectId));
  const chosen = available?.find((t) => t.id === template);

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (busy || !project) return;
    setBusy(true);
    setError(undefined);
    const body = { title: title.trim() || undefined, projectId };
    try {
      onCreated(duplicate ? await api.duplicateCanvas(duplicate.id, body) : await api.createCanvas({ ...body, ...(chosen ? { template } : {}) }));
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  if (!choices.length) {
    return (
      <Modal title={duplicate ? 'Duplicate canvas' : 'New canvas'} onClose={onClose} width={420}>
        <p className="muted">There's no project to put it in yet. Make one in the sidebar.</p>
      </Modal>
    );
  }
  return (
    <Modal title={duplicate ? 'Duplicate canvas' : 'New canvas'} onClose={onClose} width={duplicate ? 480 : 664} className="create-canvas">
      <form className="stack" onSubmit={submit}>
        {!duplicate && <TemplatePicker templates={available} value={template} onChange={setTemplate} onPick={() => void submit()} />}
        <label className="entry-box">
          <LayoutGrid size={16} aria-hidden />
          <input
            className="bare"
            {...(duplicate ? { 'data-autofocus': true } : {})}
            placeholder={chosen?.title ?? 'Untitled Canvas'}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={LIMITS.title}
            aria-label="Title"
          />
        </label>
        {duplicate && <p className="field-hint">{COPY_HINT}</p>}
        {chosen?.kind === 'team' && <p className="field-hint">A canvas from a team template starts clean: owners and dates cleared, work Planned.</p>}
        {duplicate && destinations ? (
          <DestinationPicker spaces={destinations} source={duplicate.projectId} choices={choices} value={project?.id} onChange={setProjectId} disabled={busy} />
        ) : choices.length > 1 && (
          <label className="field">
            Project
            <span className="entry-box">
              <Layers size={16} aria-hidden />
              <select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                {choices.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <ChevronDown size={15} aria-hidden />
            </span>
          </label>
        )}
        {error && <p className="form-error" role="alert">{error}</p>}
        {duplicate ? (
          <button data-intent="create" className="btn primary" disabled={busy || !project}>
            Duplicate canvas
          </button>
        ) : (
          <div className="create-canvas-foot">
            {onJoin && (
              <button type="button" className="link" disabled={busy} onClick={onJoin}>
                Join workspace
              </button>
            )}
            <button type="button" className="link import-link" onClick={() => onImport(projectId)}>
              Import…
            </button>
            <button data-intent="create" className="btn primary" disabled={busy || !project}>
              Create canvas
            </button>
          </div>
        )}
      </form>
    </Modal>
  );
}
