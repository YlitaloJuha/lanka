import { useState } from 'react';
import { ChevronDown, CopyPlus, Download, Eye, FileArchive, FileImage, FileText, FolderArchive, LayoutTemplate, Printer, Trash2, Upload } from 'lucide-react';
import type { CanvasEntry } from '@lanka/core';
import { askWatch } from '../agents/useReports.ts';
import { openImport } from './ImportDialog.tsx';
import { usePopover } from '../ui/usePopover.ts';

/** The canvas title's ▾ menu: duplicate it (`onDuplicate`: you may make canvases), import issues into it (editors), and for those who manage it, offer it as a template or move it to the trash. */
export function CanvasMenu({ entry, onDuplicate, onTemplate, onDelete }: { entry: CanvasEntry; onDuplicate?(): void; onTemplate(): void; onDelete(): void }) {
  const [open, setOpen] = useState(false);
  const box = usePopover(open, setOpen);
  const canImport = entry.myRole === 'editor' && !!entry.projectId;
  const item = (run: () => void) => () => {
    setOpen(false);
    run();
  };
  return (
    <div className="popover-wrap" ref={box}>
      <button className="icon hdr-caret" onClick={() => setOpen((o) => !o)} title="Canvas menu" aria-label="Canvas menu" aria-expanded={open} aria-haspopup="menu">
        <ChevronDown size={14} />
      </button>
      {open && (
        <div className="popover export-pop canvas-menu" role="menu">
          <button className="menu-item" role="menuitem" onClick={item(() => askWatch(entry.projectId))}>
            <Eye size={14} /> Watch with an agent…
          </button>
          {onDuplicate && (
            <button className="menu-item" role="menuitem" onClick={item(onDuplicate)}>
              <CopyPlus size={14} /> Duplicate…
            </button>
          )}
          {canImport && (
            <button className="menu-item" role="menuitem" onClick={item(() => openImport({ projectId: entry.projectId, canvasId: entry.id, tab: 'tracker' }))}>
              <Upload size={14} /> Import issues here…
            </button>
          )}
          {entry.canManage && (
            <>
              <button className="menu-item" role="menuitem" onClick={item(onTemplate)}>
                <LayoutTemplate size={14} /> {entry.template ? 'Template…' : 'Offer as a template…'}
              </button>
              <div className="menu-sep" />
              <button className="menu-item danger" role="menuitem" onClick={item(onDelete)}>
                <Trash2 size={14} /> Move to trash…
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** Export beside Invite: the canvas (zip and Markdown from the server, PNG and PDF drawn here) and, for members, its whole project. */
export function ExportMenu({ entry, project, image }: { entry: CanvasEntry; project?: string; image(kind: 'png' | 'pdf'): Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const box = usePopover(open, setOpen);

  const draw = async (kind: 'png' | 'pdf') => {
    setBusy(kind);
    setError(undefined);
    try {
      await image(kind);
      setOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't draw the canvas");
    } finally {
      setBusy(undefined);
    }
  };

  const base = `/api/canvases/${encodeURIComponent(entry.id)}`;
  return (
    <div className="popover-wrap" ref={box}>
      <button className="btn small ghost" onClick={() => setOpen((o) => !o)} title="Download this canvas or its project" aria-expanded={open} aria-haspopup="menu">
        <Download size={13} /> Export
      </button>
      {open && (
        <div className="popover export-pop" role="menu">
          <div className="menu-group">This canvas</div>
          <a className="menu-item" role="menuitem" href={`${base}/export.zip`} download onClick={() => setOpen(false)}>
            <FileArchive size={14} /> Canvas as zip
          </a>
          <a className="menu-item" role="menuitem" href={`${base}/export.md`} download onClick={() => setOpen(false)}>
            <FileText size={14} /> One Markdown file
          </a>
          <button className="menu-item" role="menuitem" onClick={() => void draw('png')} disabled={!!busy}>
            <FileImage size={14} /> {busy === 'png' ? 'Drawing…' : 'PNG image'}
          </button>
          <button className="menu-item" role="menuitem" onClick={() => void draw('pdf')} disabled={!!busy}>
            <Printer size={14} /> {busy === 'pdf' ? 'Drawing…' : 'PDF (print)'}
          </button>
          <p className="export-hint">Images show the selection, or the whole canvas when nothing is selected.</p>
          {error && <p className="form-error" role="alert">{error}</p>}
          {project && (
            <>
              <div className="menu-sep" />
              <div className="menu-group">Project</div>
              <a className="menu-item" role="menuitem" href={projectExportUrl(project)} download onClick={() => setOpen(false)}>
                <FolderArchive size={14} /> Whole project as zip
              </a>
              <p className="export-hint">{PROJECT_EXPORT_HINT}</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export const projectExportUrl = (projectId: string) => `/api/projects/${encodeURIComponent(projectId)}/export.zip`;

export const PROJECT_EXPORT_HINT = 'Everything in the project you can open yourself: its canvases, their comments and its milestones.';
