import { lazy, Suspense, useRef, useState, useSyncExternalStore } from 'react';
import { FileArchive, FolderOpen } from 'lucide-react';
import type { CanvasEntry, ProjectInfo } from '@lanka/core';
import { Modal } from '../ui/Modal.tsx';
import { Tabs } from '../ui/Tabs.tsx';
import { postWithProgress } from '../api.ts';
import { Loading } from '../ui/Throbber.tsx';

const TrackerImport = lazy(() => import('./TrackerImport.tsx').then((m) => ({ default: m.TrackerImport })));

interface Result {
  id: string;
  title: string;
  notes: number;
  files: number;
  skipped: number;
}

export type ImportTab = 'files' | 'tracker';
/** What the dialog opens on: a project, a canvas to add issues to, a tab. */
export interface ImportRequest {
  projectId?: string;
  canvasId?: string;
  tab?: ImportTab;
}

let asked: ImportRequest | undefined;
const subs = new Set<() => void>();
const ask = (r?: ImportRequest) => {
  asked = r;
  for (const f of subs) f();
};
/** Opens the Import dialog from anywhere (the Overview page, a canvas's menu). */
export const openImport = (r: ImportRequest) => ask(r);
export const closeImport = () => ask(undefined);
export const useImportRequest = () =>
  useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => asked,
  );

/** Import a folder of Markdown files (an Obsidian vault works) or a Lanka canvas zip as a new private canvas, or issues
 *  from another tracker (`TrackerImport`). */
export function ImportDialog({
  projects,
  canvases,
  projectId: initial,
  canvasId,
  tab: firstTab = 'files',
  onClose,
  onDone,
}: {
  projects: ProjectInfo[];
  canvases: CanvasEntry[];
  projectId?: string;
  canvasId?: string;
  tab?: ImportTab;
  onClose(): void;
  onDone(id: string): void;
}) {
  const [tab, setTab] = useState<ImportTab>(firstTab);
  const choices = projects.filter((p) => p.canCreate || (canvasId && p.id === initial));
  const [projectId, setProjectId] = useState(initial && choices.some((p) => p.id === initial) ? initial : choices[0]?.id);
  const project = choices.find((p) => p.id === projectId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [result, setResult] = useState<Result>();
  const folder = useRef<HTMLInputElement>(null);
  const zip = useRef<HTMLInputElement>(null);

  const send = async (form: FormData) => {
    if (projectId) form.append('projectId', projectId);
    setBusy(true);
    setError(undefined);
    try {
      setResult(await postWithProgress<Result>('/api/import', form, 'the import'));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const fromFolder = (files: FileList | null) => {
    if (!files?.length) return;
    const form = new FormData();
    form.append('title', files[0]!.webkitRelativePath.split('/')[0] || 'Imported');
    for (const f of files) {
      if (!/\.(md|markdown|txt|png|jpe?g|gif|webp|svg|avif|bmp)$/i.test(f.name)) continue;
      form.append('path', f.webkitRelativePath || f.name);
      form.append('file', f, f.name);
    }
    void send(form);
  };

  const fromZip = (files: FileList | null) => {
    const f = files?.[0];
    if (!f) return;
    const form = new FormData();
    form.append('kind', 'zip');
    form.append('file', f, f.name);
    void send(form);
  };

  const projectPicker = choices.length > 1 && !result && (
    <label className="field">
      Project
      <select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
        {choices.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <Modal title="Import" onClose={onClose} width={tab === 'tracker' ? 760 : 460}>
      <div className="stack">
        {!result && (
          <Tabs<ImportTab>
            label="What to import"
            value={tab}
            onChange={setTab}
            items={[
              { id: 'files', label: 'Markdown or a zip' },
              { id: 'tracker', label: 'Issues from a tracker' },
            ]}
          />
        )}
        {tab === 'tracker' ? (
          <>
            {projectPicker}
            {project ? (
              <Suspense fallback={<p className="muted small"><Loading /></p>}>
                <TrackerImport key={project.id} project={project} canvases={canvases} canvasId={project.id === initial ? canvasId : undefined} onDone={onDone} />
              </Suspense>
            ) : (
              <p className="form-error" role="alert">
                Join or create a project first.
              </p>
            )}
          </>
        ) : result ? (
          <>
            <p>
              <b>{result.title}</b>: {result.notes} note{result.notes === 1 ? '' : 's'}
              {result.files ? `, ${result.files} file${result.files === 1 ? '' : 's'}` : ''}.{result.skipped ? ` ${result.skipped} other file${result.skipped === 1 ? ' was' : 's were'} skipped.` : ''} It's private to you; use Share to open it up.
            </p>
            <button className="btn primary" onClick={() => onDone(result.id)}>
              Open it
            </button>
          </>
        ) : (
          <>
            <p className="muted small">A folder of Markdown files becomes a canvas with a note per file and a group per subfolder; its images come along, long files become pages, and links between the files stay as written. Obsidian vaults work. A zip exported from Lanka comes back as it was.</p>
            {projectPicker}
            <div className="picker">
              <button className="btn" disabled={busy || !projectId} onClick={() => folder.current?.click()}>
                <FolderOpen size={14} /> A folder…
              </button>
              <button className="btn" disabled={busy || !projectId} onClick={() => zip.current?.click()}>
                <FileArchive size={14} /> A zip…
              </button>
            </div>
            <input ref={folder} type="file" hidden multiple {...{ webkitdirectory: '' }} onChange={(e) => fromFolder(e.target.files)} />
            <input ref={zip} type="file" hidden accept=".zip,application/zip" onChange={(e) => fromZip(e.target.files)} />
            {busy && <p className="muted small">Importing…</p>}
            {!projectId && <p className="form-error" role="alert">Join or create a project first.</p>}
            {error && <p className="form-error" role="alert">{error}</p>}
          </>
        )}
      </div>
    </Modal>
  );
}
