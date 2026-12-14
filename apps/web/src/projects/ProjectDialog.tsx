import { useRef, useState, type FormEvent } from 'react';
import { BarChart3, CornerDownLeft, FileArchive, GitBranch, Layers, Plus, Trash2 } from 'lucide-react';
import { ESTIMATE_UNITS, NOTIFY_LEVELS, wordsOf, type EstimateUnit, type NotifyLevel, type ProjectInfo } from '@lanka/core';
import { api, postWithProgress } from '../api.ts';
import { setProjectSettings } from '../data/library.ts';
import { Modal } from '../ui/Modal.tsx';
import { askConfirm } from '../ui/confirm.tsx';
import { levelOf, setNotifyLevel, useNotifyPrefs } from '../notifications/prefs.ts';
import { showViewIn, useSidebarPrefs } from '../sidebar-prefs.ts';
import { navigate, projectPath } from '../router.ts';
import { RepoLinkDialog } from './RepoLinkDialog.tsx';
import { viewsFor } from '../shell/project-views.ts';
import { HostSection } from '../hosting/HostProject.tsx';

/** A name for a new project, or a project's exported zip to bring back as one. */
export function NewProjectDialog({ onClose, onCreated, onImported }: { onClose(): void; onCreated(p: ProjectInfo): void; onImported(projectId: string): void }) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<'create' | 'import'>();
  const picker = useRef<HTMLInputElement>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setError(undefined);
    setBusy('create');
    try {
      onCreated(await api.createProject(name.trim()));
    } catch (err) {
      setError((err as Error).message);
      setBusy(undefined);
    }
  };
  const importZip = async (file: File) => {
    if (busy) return;
    setError(undefined);
    setBusy('import');
    const form = new FormData();
    form.append('kind', 'zip');
    form.append('file', file, file.name);
    try {
      onImported((await postWithProgress<{ projectId: string }>('/api/import/project', form, file.name)).projectId);
    } catch (err) {
      setError((err as Error).message);
      setBusy(undefined);
    }
  };
  return (
    <Modal title="New project" onClose={onClose} width={412} className="np-dialog">
      <form className="np-form" onSubmit={submit}>
        <label className="np-name">
          <span className="np-mark"><Layers size={19} aria-hidden /></span>
          <span>Project name</span>
          <input className="bare" data-autofocus placeholder="Untitled project" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required readOnly={!!busy} />
        </label>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="np-actions">
          <button type="button" className="btn ghost" disabled={!!busy} onClick={() => picker.current?.click()} title="Import canvases and milestones from a Lanka project ZIP">
            <FileArchive size={15} aria-hidden /> {busy === 'import' ? 'Importing…' : 'Import ZIP…'}
          </button>
          <button data-intent="create" className="btn large primary" disabled={!name.trim() || !!busy}>
            {busy === 'create' ? 'Creating…' : 'Create project'} <CornerDownLeft size={14} aria-hidden />
          </button>
        </div>
        <input
          ref={picker}
          type="file"
          accept=".zip,application/zip"
          hidden
          aria-label="Project zip"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void importZip(file);
          }}
        />
      </form>
    </Modal>
  );
}

/** Follow the project doc until this field is edited. Drop the draft once the doc matches it. */
function useSetting<T>(current: T) {
  const [edit, setEdit] = useState<{ from: T; value: T }>();
  if (edit && edit.value === current) setEdit(undefined);
  return {
    value: edit?.value ?? current,
    changed: !!edit && edit.value !== current,
    conflict: !!edit && edit.from !== current && edit.value !== current,
    change: (value: T) => setEdit(value === current ? undefined : { from: edit?.from ?? current, value }),
    reset: () => setEdit(undefined),
    keep: () => setEdit(edit && { ...edit, from: current }),
  };
}

/** Name and settings, and delete. `onFirstCanvas`: offered while the project has no canvases. */
export function ProjectDialog({
  project,
  onClose,
  onChanged,
  onFirstCanvas,
}: {
  project: ProjectInfo;
  onClose(): void;
  onChanged(gone?: boolean): void;
  onFirstCanvas?(): void;
}) {
  const name = useSetting(project.name);
  const watchOn = useSetting(!project.watchOff);
  const autoDone = useSetting(!!project.autoDone);
  const unit = useSetting<EstimateUnit>(project.estimateUnit ?? 'days');
  const [error, setError] = useState<string>();
  const [linking, setLinking] = useState(false);
  const can = project.canManage;
  const go = (view: 'stats' | 'git') => {
    onClose();
    navigate(projectPath(project.id, view));
  };

  // Name and settings go into the project's doc at once
  const patch = {
    ...(name.changed && name.value.trim() !== project.name ? { name: name.value } : {}),
    ...(watchOn.changed ? { watchOff: !watchOn.value } : {}),
    ...(project.repo && autoDone.changed ? { autoDone: autoDone.value } : {}),
    ...(unit.changed ? { estimateUnit: unit.value } : {}),
  };
  const canSave = name.value.trim() !== '' && !name.conflict && Object.keys(patch).length > 0;
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!canSave) return;
    setError(undefined);
    try {
      setProjectSettings(project.id, patch);
      name.reset();
      watchOn.reset();
      autoDone.reset();
      unit.reset();
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    }
  };
  const remove = async () => {
    if (!(await askConfirm(`Delete the project ${project.name}? It must have no canvases left.`, { ok: 'Delete project', danger: true }))) return;
    setError(undefined);
    api.deleteProject(project.id).then(
      () => {
        onChanged(true);
        onClose();
      },
      (e: Error) => setError(e.message),
    );
  };

  return (
    <Modal title={`Project: ${project.name}`} onClose={onClose} width={560}>
      <div className="pd">
        {can && (
          <form className="pd-section" onSubmit={save} aria-label="Project">
            <h3 className="pd-head">Project</h3>
            <label className="pd-row">
              <span className="pd-label">Name</span>
              <input value={name.value} onChange={(e) => name.change(e.target.value)} maxLength={80} required />
            </label>
            {name.conflict && (
              <div role="alert">
                <p className="pd-hint">This project was renamed to “{project.name}” while you were editing.</p>
                <div className="pd-buttons">
                  <button type="button" className="btn small" onClick={name.reset}>Use updated name</button>
                  <button type="button" className="btn small" onClick={name.keep}>Keep my name</button>
                </div>
              </div>
            )}
            <label className="pd-row">
              <span className="pd-label">Estimates in</span>
              <select value={unit.value} onChange={(e) => unit.change(e.target.value as EstimateUnit)}>
                {ESTIMATE_UNITS.map((u) => (
                  <option key={u} value={u}>
                    {UNIT_LABELS[u]}
                  </option>
                ))}
              </select>
            </label>
            <div className="pd-row is-top">
              <span className="pd-label">Options</span>
              <div className="pd-checks">
                <label className="check" title="Your agents may follow this project's canvases and report to you">
                  <input type="checkbox" checked={watchOn.value} onChange={(e) => watchOn.change(e.target.checked)} />
                  Agents may watch this project
                </label>
                {project.repo && (
                  <label className="check" title={`Lanka sets an item Done (as "Git") once a ${wordsOf(project.repo).request} linked to it merges and none is still open. Setting it back by hand sticks.`}>
                    <input type="checkbox" checked={autoDone.value} onChange={(e) => autoDone.change(e.target.checked)} />
                    Mark items done when their linked {wordsOf(project.repo).request} merges
                  </label>
                )}
              </div>
            </div>
            <div className="pd-actions">
              <button className="btn primary" disabled={!canSave}>
                Save changes
              </button>
            </div>
          </form>
        )}
        <HostSection projectId={project.id} name={project.name} />
        <section className="pd-section" aria-label="Stats and Git">
          <h3 className="pd-head">Stats and Git</h3>
          <div className="pd-buttons">
            <button type="button" className="btn" onClick={() => go('stats')}>
              <BarChart3 size={14} /> Stats
            </button>
            {project.repo ? (
              <button type="button" className="btn" onClick={() => go('git')}>
                <GitBranch size={14} /> Git: {project.repo.repo}
              </button>
            ) : (
              can && (
                <button type="button" className="btn" onClick={() => setLinking(true)}>
                  <GitBranch size={14} /> Link a repository…
                </button>
              )
            )}
          </div>
          {!project.repo && can && <p className="pd-hint">The Git page shows once a repository is linked.</p>}
        </section>
        <section className="pd-section" aria-label="Just for you">
          <h3 className="pd-head">Just for you</h3>
          <NotifyChoice projectId={project.id} />
          <TreeChoice project={project} />
        </section>
      </div>
      {linking && (
        <RepoLinkDialog
          projectId={project.id}
          projectName={project.name}
          onClose={() => setLinking(false)}
          onLinked={() => {
            setLinking(false);
            onChanged();
          }}
        />
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="modal-foot">
        {onFirstCanvas && project.canCreate && (
          <button className="btn primary foot-start" onClick={onFirstCanvas}>
            <Plus size={14} /> Make first canvas
          </button>
        )}
        {can && (
          <button data-intent="delete" className="btn danger" onClick={remove}>
            <Trash2 size={14} /> Delete project
          </button>
        )}
      </div>
    </Modal>
  );
}

const UNIT_LABELS: Record<EstimateUnit, string> = { days: 'Days', hours: 'Hours' };

/** Your notifications from this project. */
function NotifyChoice({ projectId }: { projectId: string }) {
  const prefs = useNotifyPrefs();
  return (
    <label className="pd-row">
      <span className="pd-label">Notify me about</span>
      <select value={levelOf(prefs, projectId)} disabled={!prefs} onChange={(e) => void setNotifyLevel(projectId, e.target.value as NotifyLevel).catch(() => {})}>
        {NOTIFY_LEVELS.map((l) => (
          <option key={l.id} value={l.id}>
            {l.id === 'all' ? 'Everything: mentions, replies, shares, CI' : l.id === 'mentions' ? 'Only mentions and shares' : 'Nothing from this project'}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Which of this project's views the sidebar lists under it in the sidebar, in this browser. */
function TreeChoice({ project }: { project: ProjectInfo }) {
  const [prefs] = useSidebarPrefs();
  const projectId = project.id;
  const here = prefs.projectViews[projectId] ?? [];
  return (
    <div className="pd-row is-top" role="group" aria-label="Pages to show">
      <span className="pd-label">Pages to show</span>
      <div className="pd-checks">
        <div className="tree-choice-views">
        {viewsFor(project).map(({ view, label, icon: Icon }) => {
          const everywhere = prefs.hiddenViews.includes(view);
          return (
            <label key={view} className="check" title={everywhere ? 'Hidden for every project: the sidebar’s View options' : undefined}>
              <input type="checkbox" checked={!everywhere && !here.includes(view)} disabled={everywhere} onChange={(e) => showViewIn(projectId, view, e.target.checked)} />
              <Icon size={13} /> {label}
            </label>
            );
          })}
        </div>
        <p className="pd-hint">A hidden page leaves the sidebar and the page tabs. This browser only.</p>
      </div>
    </div>
  );
}
