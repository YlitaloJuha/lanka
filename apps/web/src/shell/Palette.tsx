// ⌘K: one field to go anywhere and do anything: canvases, projects and their views, notes (the search index), and
// actions. ↑ ↓ pick, Enter runs, Esc closes.

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { CornerDownLeft, FileText, Folder, Search, type LucideIcon } from 'lucide-react';
import type { CanvasEntry, ProjectInfo, SearchHit } from '@lanka/core';
import { api } from '../api.ts';
import { canvasPath, navigate, projectPath } from '../router.ts';
import { useModalDialog } from '../ui/Modal.tsx';
import { viewsFor } from './project-views.ts';
import { Detail } from '../ui/Detail.tsx';
import { CanvasCard, editedWords } from '../ui/CanvasCard.tsx';

export interface Command {
  id: string;
  label: string;
  icon: LucideIcon;
  /** Shown on the right: a key, or where it leads. */
  hint?: string;
  /** More words it answers to. */
  words?: string;
  run(): void;
}

interface Row {
  id: string;
  group: string;
  label: string;
  detail?: string;
  hint?: string;
  /** Its detail popover on hover. */
  tip?: ReactNode;
  icon: LucideIcon;
  run(): void;
}

const fits = (q: string, ...texts: (string | undefined)[]) => texts.some((t) => t?.toLowerCase().includes(q));
/** The server's \u0001…\u0002 marks and Markdown out of a snippet. */
const plain = (s: string) => s.replace(/[\u0001\u0002*_`>#]/g, '').trim();

function useNotes(query: string): SearchHit[] | undefined {
  const [hits, setHits] = useState<{ query: string; results: SearchHit[] }>();
  useEffect(() => {
    if (query.length < 2) return;
    let live = true;
    const show = (results: SearchHit[]) => live && setHits({ query, results });
    const t = setTimeout(() => void api.search(query).then((r) => show(r.results), () => show([])), 150);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [query]);
  return query.length < 2 ? [] : hits?.query === query ? hits.results : undefined;
}

export function Palette({ canvases, projects, commands, onClose }: { canvases: CanvasEntry[]; projects: ProjectInfo[]; commands: Command[]; onClose(): void }) {
  const dialog = useModalDialog(onClose);
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  const q = query.trim().toLowerCase();
  const notes = useNotes(q);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();

  const rows = useMemo<Row[]>(() => {
    const projectName = new Map(projects.map((p) => [p.id, p.name]));
    const canvasRows = [...canvases]
      .filter((c) => !q || fits(q, c.title))
      .sort((a, b) => (q ? Number(!a.title.toLowerCase().startsWith(q)) - Number(!b.title.toLowerCase().startsWith(q)) : 0) || b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, q ? 8 : 5)
      .map<Row>((c) => ({ id: `c:${c.id}`, group: q ? 'Canvases' : 'Recent canvases', label: c.title, detail: `${projectName.get(c.projectId ?? '') ?? 'Shared with you'} · ${editedWords(c)}`, tip: <CanvasCard entry={c} project={projectName.get(c.projectId ?? '') ?? 'Shared with you'} />, icon: FileText, run: () => navigate(canvasPath(c.id)) }));
    const projectRows = q
      ? projects.flatMap((p) =>
          viewsFor(p)
            .filter((v) => fits(q, p.name, `${p.name} ${v.label}`))
            .map<Row>((v) => ({ id: `p:${p.id}:${v.view}`, group: 'Projects', label: `${p.name} · ${v.label}`, icon: v.view === 'features' ? Folder : v.icon, run: () => navigate(projectPath(p.id, v.view)) })),
        ).slice(0, 6)
      : [];
    const commandRows = commands.filter((c) => !q || fits(q, c.label, c.words)).map<Row>((c) => ({ id: `a:${c.id}`, group: 'Actions', label: c.label, hint: c.hint, icon: c.icon, run: c.run }));
    const available = new Set(canvases.map((c) => c.id));
    const noteRows = (notes ?? [])
      .filter((h) => h.nodeId && available.has(h.canvasId))
      .slice(0, 8)
      .map<Row>((h) => ({ id: `n:${h.canvasId}:${h.nodeId}`, group: 'Notes', label: h.title || 'Untitled', detail: `${h.canvasTitle} · ${plain(h.snippet)}`, icon: Search, run: () => navigate(canvasPath(h.canvasId, h.nodeId)) }));
    return [...canvasRows, ...projectRows, ...commandRows, ...noteRows];
  }, [q, canvases, projects, commands, notes]);

  const active = Math.min(at, Math.max(0, rows.length - 1));
  useEffect(() => setAt(0), [q]);
  // The picked row stays in view (the list scrolls itself, never its ancestors)
  useEffect(() => {
    const box = list.current;
    const el = box?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!box || !el) return;
    const b = box.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    if (r.bottom > b.bottom) box.scrollBy({ top: r.bottom - b.bottom + 4 });
    else if (r.top < b.top) box.scrollBy({ top: r.top - b.top - 4 });
  }, [active]);

  const run = (row: Row | undefined) => {
    if (!row) return;
    onClose();
    row.run();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (rows.length) setAt((active + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      run(rows[active]);
    }
  };

  return (
    <dialog {...dialog} className="modal palette" aria-label="Search and actions">
      <div className="palette-field">
        <Search size={16} aria-hidden />
        <input
          className="bare"
          data-autofocus
          role="combobox"
          aria-expanded
          aria-controls={`${id}-list`}
          aria-activedescendant={rows[active] ? `${id}-${active}` : undefined}
          aria-label="Search"
          placeholder="Go to a canvas, project or note, or do something…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKey}
        />
      </div>
      <div className="palette-list" id={`${id}-list`} role="listbox" aria-label="Results" ref={list}>
        {[...new Set(rows.map((r) => r.group))].map((g, gi) => (
          <div key={g} role="group" aria-labelledby={`${id}-g${gi}`}>
            <div className="palette-group" id={`${id}-g${gi}`}>
              {g}
            </div>
            {rows.map((r, i) => {
              if (r.group !== g) return null;
              const Icon = r.icon;
              return (
                <div key={r.id} id={`${id}-${i}`} role="option" aria-selected={i === active} className="palette-row" onMouseMove={() => i !== active && setAt(i)} onClick={() => run(r)}>
                  <Icon size={15} className="palette-icon" aria-hidden />
                  <Detail className="palette-tip" side="right" tip={r.tip}>
                    <span className="palette-label">{r.label}</span>
                    {r.detail && <span className="palette-detail">{r.detail}</span>}
                  </Detail>
                  {r.hint && <kbd className="menu-kbd">{r.hint}</kbd>}
                  {i === active && !r.hint && <CornerDownLeft size={13} className="palette-enter" aria-hidden />}
                </div>
              );
            })}
          </div>
        ))}
        {rows.length === 0 && <p className="palette-empty">{!notes ? 'Searching…' : q.length >= 2 ? `Nothing matches “${query.trim()}”.` : 'Type to search.'}</p>}
      </div>
    </dialog>
  );
}
