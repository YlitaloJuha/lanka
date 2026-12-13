import { useMemo, useState } from 'react';
import { ArrowUpRight, Ban, ChevronDown, ChevronLeft, ChevronRight, ClipboardCheck, LayoutDashboard, Plus } from 'lucide-react';
import type { CanvasEntry, TrackedItem } from '@lanka/core';
import { useOutlines } from '../markdown/outlines.ts';
import { canvasPath } from '../router.ts';
import { CanvasLayout } from './TemplatePicker.tsx';

/** Request outlines just for the canvases in view. Untracked canvases belong here too. */
export function ProjectCanvases({ entries, items, pageSize, onOpen, onCreate, onReviews }: {
  entries: CanvasEntry[];
  items: TrackedItem[];
  pageSize: number;
  onOpen(id: string): void;
  onReviews(): void;
  onCreate?: () => void;
}) {
  const [expanded, setExpanded] = useState(true);
  const [offset, setOffset] = useState(0);
  const ordered = useMemo(() => [...entries].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)), [entries]);
  const pages = Math.ceil(ordered.length / pageSize);
  const current = Math.max(0, Math.min(Math.floor(offset / pageSize), pages - 1));
  const shown = expanded ? ordered.slice(current * pageSize, (current + 1) * pageSize) : [];
  const outlines = useOutlines(shown.map((c) => c.id));
  if (!entries.length && !onCreate) return null;
  return (
    <section className="pc-shelf">
      <div className="pc-head">
        {entries.length > 0 ? (
          <button className="pc-toggle" aria-label={expanded ? 'Hide canvas previews' : 'Show canvas previews'} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />} Canvases <span>{entries.length}</span>
          </button>
        ) : <span>Start with a canvas</span>}
        {expanded && pages > 1 && (
          <div className="pc-pager">
            <button className="icon" aria-label="Previous canvases" disabled={!current} onClick={() => setOffset((current - 1) * pageSize)}><ChevronLeft size={15} /></button>
            <span aria-live="polite">{current + 1} / {pages}</span>
            <button className="icon" aria-label="Next canvases" disabled={current === pages - 1} onClick={() => setOffset((current + 1) * pageSize)}><ChevronRight size={15} /></button>
          </div>
        )}
        {!!entries.length && <button className="btn small" aria-label="Project reviews" aria-haspopup="dialog" onClick={onReviews}>
          <ClipboardCheck size={14} aria-hidden /> Reviews
        </button>}
        {onCreate && <button className="btn small primary" onClick={onCreate}><Plus size={14} aria-hidden /> New canvas</button>}
      </div>
      {shown.length > 0 && (
        <nav className="pc-maps" aria-label="Project canvases">
          {shown.map((c) => {
            const outline = outlines.get(c.id);
            const layout = outline?.state === 'open' ? outline.preview : undefined;
            const tasks = items.filter((i) => i.canvasId === c.id);
            const blocked = tasks.filter((i) => i.blocked).length;
            const notes = `${c.nodeCount} ${c.nodeCount === 1 ? 'note' : 'notes'}`;
            return (
              <a key={c.id} href={canvasPath(c.id)} className="pc-map" title={c.title} onClick={(e) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                e.preventDefault();
                onOpen(c.id);
              }}>
                <span className="tpl-map">
                  {layout?.notes.length ? <CanvasLayout plan={layout} tasks={tasks} label={`${c.title} layout, ${notes}`} /> : <LayoutDashboard size={22} aria-hidden />}
                </span>
                <span className="pc-title"><b>{c.title}</b><ArrowUpRight size={13} aria-hidden /></span>
                <span className="pc-meta">
                  {notes}{!!outline?.total && <> · {outline.done ?? 0} of {outline.total} done</>}
                  {blocked > 0 && <span className="pc-blocked"><Ban size={12} aria-hidden />{blocked} blocked</span>}
                </span>
              </a>
            );
          })}
        </nav>
      )}
    </section>
  );
}
