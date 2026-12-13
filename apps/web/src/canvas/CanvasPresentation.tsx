import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { MATH_CLOSE, MATH_OPEN, ROW_CLOSE, ROW_OPEN, displayTitle, nodePages, prepareBody, type GroupManifest, type PreparedPage, type TextMeta } from '@lanka/core';
import { useY } from '../collab.ts';
import { useCanvas } from '../editor/canvas-context.ts';
import { Markdown, mentionsToMarkdown } from '../markdown/Markdown.tsx';
import { DiagramContext } from '../markdown/diagram-context.ts';
import { openDialogCount, useModalDialog } from '../ui/Modal.tsx';
import { useNoteCode } from '../tasks/useCode.ts';
import { CodeBadge } from '../ui/StateBadge.tsx';
import type { TextFlowNode } from './types.ts';
import './presentation.css';

function pageSource(page: PreparedPage) {
  const inline = new RegExp(`${MATH_OPEN}(\\d+)${MATH_CLOSE}`, 'g');
  const row = new RegExp(`${ROW_OPEN}(\\d+)${ROW_CLOSE}`, 'g');
  return mentionsToMarkdown(page.markdown
    .replace(inline, (_, i) => page.math[i]?.value ?? page.math[i]?.error ?? '')
    .replace(row, (_, i) => '→ ' + (page.rows[i]?.output ?? page.rows[i]?.error ?? '')));
}

function Slide({ note, group }: { note: TextFlowNode; group?: GroupManifest }) {
  const { degrees } = useCanvas();
  const code = useNoteCode(note.id);
  const node = note.data.node;
  useY(node);
  const pages = nodePages(node)?.toArray().map((p) => p.toString()) ?? [];
  const name = (node.get('text') as TextMeta | undefined)?.title;
  const heading = pages[0]?.match(/^\s*#\s+([^\n]+)\n?/);
  const title = name || (heading ? displayTitle(undefined, heading[0]) : '');
  if (heading && displayTitle(undefined, heading[0]) === title) pages[0] = pages[0]!.slice(heading[0].length);
  const content = prepareBody(pages, { degrees });
  let number = 0;
  return (
    <article className="lk-slide" tabIndex={0} aria-label={title || 'Note'}>
      <div>
        {group?.title && <div className="lk-slide-section">{group.title}</div>}
        {title && <h1>{title}</h1>}
        {code && <CodeBadge {...code} />}
        {content.pages.map((p, index) => {
          const order = new Map([...p.diagrams.values()].map((block) => [block, ++number]));
          return (
            <DiagramContext.Provider key={index} value={{ diagrams: p.diagrams, editable: false, apply() {}, place: (block) => ({ nodeId: note.id, no: order.get(block)! }) }}>
              <Markdown source={pageSource(p)} />
            </DiagramContext.Provider>
          );
        })}
      </div>
    </article>
  );
}

export function CanvasPresentation({ title, notes, groups, start, close }: {
  title: string;
  notes: TextFlowNode[];
  groups: Map<string, GroupManifest>;
  start?: string;
  close(): void;
}) {
  const dialog = useModalDialog(close);
  const [current, setCurrent] = useState(start);
  const index = Math.max(0, notes.findIndex((n) => n.id === current));
  const note = notes[index];
  useEffect(() => {
    if (!note) close();
    else if (current !== note.id) setCurrent(note.id);
  }, [note, current, close]);
  if (!note) return null;
  const group = groups.get(note.id);
  const go = (to: number) => {
    if (notes[to]) setCurrent(notes[to].id);
  };
  const sections = notes.filter((n, i) => i === 0 || groups.get(n.id) !== groups.get(notes[i - 1]!.id));
  return (
    <dialog {...dialog} className="modal lk-presentation" aria-label="Presentation" onKeyDown={(e) => {
      if (openDialogCount() !== 1 || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      if (e.key === 'ArrowRight') go(index + 1);
      else if (e.key === 'ArrowLeft') go(index - 1);
      else if (e.key === 'Home') go(0);
      else if (e.key === 'End') go(notes.length - 1);
      else return;
      e.preventDefault();
    }}>
      <header>
        <strong>{title || 'Untitled'}</strong>
        <button className="btn ghost" onClick={close} title="Exit presentation (Esc)"><X size={15} aria-hidden /> Exit presentation</button>
      </header>
      <div className="lk-deck">
        {sections.length > 1 && sections.some((n) => groups.get(n.id)?.title) && (
          <nav aria-label="Presentation sections">
            {sections.map((n) => {
              const frame = groups.get(n.id);
              return (
                <button key={n.id} aria-current={frame && group === frame ? 'step' : undefined} onClick={() => setCurrent(n.id)}>
                  <span style={{ backgroundColor: frame?.accentColorHex ? '#' + frame.accentColorHex : undefined }} />
                  {frame?.title || 'Other notes'}
                </button>
              );
            })}
          </nav>
        )}
        <Slide key={note.id} note={note} group={group} />
      </div>
      <footer>
        <button className="icon" disabled={!index} aria-label="Previous slide" title="Previous slide (←)" onClick={() => go(index - 1)}><ChevronLeft size={18} /></button>
        <span aria-live="polite">{index + 1} of {notes.length}</span>
        <button className="icon" disabled={index === notes.length - 1} aria-label="Next slide" title="Next slide (→)" onClick={() => go(index + 1)}><ChevronRight size={18} /></button>
      </footer>
      <div className="lk-slide-progress" style={{ width: `${(index + 1) * 100 / notes.length}%` }} />
    </dialog>
  );
}
