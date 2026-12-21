import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Background, ReactFlow, ReactFlowProvider, useReactFlow, type Node, type NodeProps } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Check, ChevronDown, ChevronLeft, ChevronRight, Eye, FileDiff, LockKeyhole, Maximize, Minus, Pencil, Plus, X } from 'lucide-react';
import { diffLines, displayTitle, type CanvasSuggestion, type PreviewNote } from '@lanka/core';
import { Markdown, mentionsToMarkdown } from '../markdown/Markdown.tsx';
import { api } from '../api.ts';
import { announce } from '../ui/announce.ts';
import { Modal } from '../ui/Modal.tsx';
import './suggestions.css';

type Change = CanvasSuggestion['changes'][number];
type ReviewNode = Node<{ content: ReactNode }, 'preview'>;
const nodeTypes = { preview: ({ data }: NodeProps<ReviewNode>) => data.content };

const words = (s: string) => s.match(/[\p{L}\p{M}\p{N}_]+|\s+|[^\s]/gu) ?? [];
function Difference({ before, after }: { before: string; after: string }) {
  const parts = useMemo(() => {
    const diff = diffLines(words(before), words(after));
    const groups: typeof diff = [];
    let removed = '';
    let added = '';
    const flush = () => {
      if (removed) groups.push({ op: 'del', text: removed });
      if (added) groups.push({ op: 'add', text: added });
      removed = added = '';
    };
    diff.forEach(({ op, text }, i) => {
      if (op === 'del') removed += text;
      else if (op === 'add') added += text;
      else if (removed && added && /^[ \t]+$/.test(text) && diff[i + 1] && diff[i + 1]!.op !== 'same') {
        // Keep a replaced phrase together across shared spaces.
        removed += text;
        added += text;
      } else {
        flush();
        const last = groups.at(-1);
        if (last?.op === 'same') last.text += text;
        else groups.push({ op, text });
      }
    });
    flush();
    return groups;
  }, [before, after]);
  return parts.map(({ op, text }, i) => op === 'del' ? <del key={i}>{text}</del> : op === 'add' ? <ins key={i}>{text}</ins> : text);
}

function FormattedNote({ text }: { text: string }) {
  return text.trim() ? <Markdown source={mentionsToMarkdown(text)} /> : <span className="muted">Empty note</span>;
}

function Note({ note }: { note: PreviewNote }) {
  return (
    <article className="proposal-note is-live nowheel">
      {note.title && note.title !== displayTitle(undefined, note.text) && <strong>{note.title}</strong>}
      <FormattedNote text={note.text} />
      {note.state && <small>{note.state}</small>}
    </article>
  );
}

type NoteProps = {
  change: Change; selected: boolean; onToggle(): void; text: string; onText(text: string): void;
};

// Keep adjacent lines in a single text node, even when a whole long note was replaced.
function lineChanges(before: string, after: string) {
  const groups: { op: 'same' | 'add' | 'del'; lines: string[] }[] = [];
  let added = 0, removed = 0;
  for (const { op, text } of diffLines(before ? before.split('\n') : [], after ? after.split('\n') : [])) {
    if (op === 'add') added++;
    if (op === 'del') removed++;
    const last = groups.at(-1);
    if (last?.op === op) last.lines.push(text);
    else groups.push({ op, lines: [text] });
  }
  // The core diff breaks ties in favour of additions. Read replacements in old → new order.
  for (let i = 1; i < groups.length; i++) {
    const previous = groups[i - 1]!, current = groups[i]!;
    if (previous.op === 'add' && current.op === 'del') {
      groups[i - 1] = current;
      groups[i] = previous;
    }
  }
  return { groups, added, removed };
}

function ContextLines({ lines }: { lines: string[] }) {
  const [expanded, setExpanded] = useState(false);
  if (lines.length < 8) return <div className="proposal-lines">{lines.join('\n')}</div>;
  return (
    <>
      <div className="proposal-lines">{lines.slice(0, 2).join('\n')}</div>
      <button type="button" className="proposal-context" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? 'Hide' : 'Show'} {lines.length - 4} unchanged lines
      </button>
      {expanded && <div className="proposal-lines">{lines.slice(2, -2).join('\n')}</div>}
      <div className="proposal-lines">{lines.slice(-2).join('\n')}</div>
    </>
  );
}

function ChangeGroup({ change: { before, note }, selected, onToggle, text, onText }: NoteProps) {
  const [open, setOpen] = useState(true);
  const [editing, setEditing] = useState(false);
  const title = displayTitle(note.title, text) || 'Untitled note';
  const original = before?.text ?? '';
  const diff = useMemo(() => editing ? undefined : lineChanges(original, text), [original, text, editing]);
  return (
    <article className="proposal-group">
      <header>
        <input type="checkbox" checked={selected} onChange={onToggle} aria-label={`Include ${title}`} />
        <button type="button" className="proposal-fold" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          <span title={title}>{title}</span>
          {!before && <small>New</small>}
          {diff && (diff.added > 0 || diff.removed > 0) && <>
            <b className="is-add" aria-label={`${diff.added} lines added`}>+{diff.added}</b>
            <b className="is-del" aria-label={`${diff.removed} lines removed`}>−{diff.removed}</b>
          </>}
        </button>
        <button type="button" className="icon" title={editing ? 'Show changes' : 'Edit suggestion'} onClick={() => { setOpen(true); setEditing(!editing); }}>
          {editing ? <Check size={15} /> : <Pencil size={14} />}
        </button>
      </header>
      {open && <div className="proposal-diff">
        {before && before.title !== note.title && <p>Title · {before.title || 'Untitled'} → {note.title || 'Untitled'}</p>}
        {(before?.state ?? null) !== (note.state ?? null) && <p>State · {before?.state ?? 'None'} → {note.state ?? 'None'}</p>}
        {before && (before.x !== note.x || before.y !== note.y || before.w !== note.w) &&
          <p>Position and width · ({before.x}, {before.y}) {before.w}px → ({note.x}, {note.y}) {note.w}px</p>}
        {editing ? <textarea aria-label="Suggested Markdown" value={text} onChange={(e) => onText(e.target.value)} maxLength={200_000} rows={8} />
          : <>
            <div className="proposal-formatted">
              {before && original !== text && <section><h3>Before</h3><FormattedNote text={original} /></section>}
              <section><h3>{before ? 'Proposed' : 'New note'}</h3><FormattedNote text={text} /></section>
            </div>
            {original !== text && <details className="proposal-source">
              <summary>Compare Markdown</summary>
              {diff?.groups.map(({ op, lines }, i) => op === 'same' ? <ContextLines key={i} lines={lines} />
                : <div key={i} className={`proposal-lines is-${op}`}><span aria-hidden>{op === 'add' ? '+' : '−'}</span>{lines.join('\n')}</div>)}
            </details>}
          </>}
      </div>}
    </article>
  );
}

function SuggestedNote({ change: { before, note }, selected, onToggle, text, onText }: NoteProps) {
  const [editing, setEditing] = useState(false);
  const titleChanged = before && before.title !== note.title;
  const moved = before && (before.x !== note.x || before.y !== note.y || before.w !== note.w);
  return (
    <article className={`proposal-note nowheel ${before ? 'is-edit' : 'is-new'} ${selected ? '' : 'is-skipped'}`}>
      <header className="nopan">
        <label>
          <input type="checkbox" checked={selected} onChange={onToggle} />
          {before ? 'Suggested edit' : 'New note'}
        </label>
        <button className="icon" title={editing ? 'Show preview' : 'Edit suggestion'} onClick={() => setEditing(!editing)}>
          {editing ? <Check size={15} /> : <Pencil size={14} />}
        </button>
      </header>
      {titleChanged ? <strong><Difference before={before.title} after={note.title} /></strong>
        : note.title && note.title !== displayTitle(undefined, (before ?? note).text) && <strong>{note.title}</strong>}
      {editing
        ? <textarea className="nopan" aria-label="Suggested Markdown" value={text} onChange={(e) => onText(e.target.value)} maxLength={200_000} rows={6} />
        : <div className="proposal-words nopan"><FormattedNote text={text} /></div>}
      {before?.state !== note.state && <small>State　<del>{before?.state ?? 'None'}</del> → <ins>{note.state ?? 'None'}</ins></small>}
      {moved && <small>Position {note.x}, {note.y} · Width {note.w}</small>}
    </article>
  );
}

function PreviewTools({ ids, index, setIndex }: { ids: string[]; index: number; setIndex(index: number): void }) {
  const flow = useReactFlow();
  const step = (by: number) => {
    const next = index === -1 ? (by > 0 ? 0 : ids.length - 1) : (index + by + ids.length) % ids.length;
    setIndex(next);
    void flow.fitView({ nodes: [{ id: ids[next]! }], maxZoom: 1, padding: 0.2 });
  };
  return (
    <div className="proposal-tools">
      {ids.length > 1 && <>
        <button className="icon" title="Previous suggestion" onClick={() => step(-1)}><ChevronLeft size={15} /></button>
        <span>{index < 0 ? 'All' : index + 1} / {ids.length}</span>
        <button className="icon" title="Next suggestion" onClick={() => step(1)}><ChevronRight size={15} /></button>
      </>}
      <button className="icon" title="Zoom out" onClick={() => void flow.zoomOut()}><Minus size={15} /></button>
      <button className="icon" title="Fit preview" onClick={() => { setIndex(-1); void flow.fitView({ maxZoom: 1, padding: 0.2 }); }}><Maximize size={14} /></button>
      <button className="icon" title="Zoom in" onClick={() => void flow.zoomIn()}><Plus size={15} /></button>
    </div>
  );
}

const asNode = (note: PreviewNote, content: ReactNode, zIndex = 0): ReviewNode => ({
  id: note.id, type: 'preview', position: { x: note.x, y: note.y }, className: zIndex === 2 ? 'proposal-current' : undefined, style: { width: note.w, pointerEvents: 'all' }, data: { content }, zIndex,
});

type Props = { chatId: string; messageId: string; draft: CanvasSuggestion; reload(): void; waiting: boolean; onOpenCanvas(id: string): void };

function Review({ chatId, messageId, draft, reload, close, onOpenCanvas }: Props & { close(): void }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setReady(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  const [view, setView] = useState<'preview' | 'changes' | 'team'>('preview');
  const team = view === 'team';
  const [index, setIndex] = useState(-1);
  const [live, setLive] = useState<PreviewNote[]>([]);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const { changes, isNew } = draft;
  const ids = changes.map((c) => c.note.id);
  useEffect(() => {
    if (isNew) return;
    let active = true;
    api.suggestionContext(draft.id).then((c) => { if (active) setLive(c.notes); }, (e: Error) => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [draft.id, isNew, team]);
  const chosen = ids.filter((id) => !skipped.includes(id));
  const decide = async (discard: boolean) => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const selected = chosen.map((id) => ({ id, ...(edits[id] === undefined ? {} : { text: edits[id] }) }));
      const { canvasId } = await api.decideSuggestions(chatId, messageId, draft.revision, discard ? undefined : selected);
      announce(discard ? 'Suggestions discarded' : isNew ? 'Canvas published' : 'Selected changes applied');
      close();
      reload();
      if (isNew && canvasId) onOpenCanvas(canvasId);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  const proposals = changes.map((change): NoteProps => {
    const { id, text } = change.note;
    return {
      change, selected: !skipped.includes(id), text: edits[id] ?? text,
      onToggle: () => setSkipped((s) => s.includes(id) ? s.filter((i) => i !== id) : [...s, id]),
      onText: (value) => setEdits((prev) => ({ ...prev, [id]: value })),
    };
  });
  const nodes = live.filter((n) => team || !ids.includes(n.id)).map((n) => asNode(n, <Note note={n} />));
  if (view === 'preview') {
    for (const proposal of proposals) {
      const { note } = proposal.change;
      nodes.push(asNode(note, <SuggestedNote {...proposal} />, ids[index] === note.id ? 2 : 1));
    }
  }
  return (
    <Modal title="Review suggestions" head={false} className="proposal-dialog" onClose={close}>
      <header className="proposal-head">
        <span className="proposal-lock"><LockKeyhole size={13} /> Only you</span>
        <h2 title={[draft.projectName, draft.title].filter(Boolean).join(' / ')}>{draft.projectName && <span>{draft.projectName} / </span>}{draft.title}</h2>
        {isNew && <span>New canvas</span>}
        <div className="proposal-switch segmented" role="group" aria-label="Review view">
          <button type="button" aria-pressed={view === 'preview'} onClick={() => setView('preview')}>Preview</button>
          {!!changes.length && <button type="button" aria-label="Changes" aria-pressed={view === 'changes'} onClick={() => { setIndex(-1); setView('changes'); }}>Changes <span>{changes.length}</span></button>}
          {!isNew && <button type="button" aria-pressed={team} onClick={() => setView('team')}>Team view</button>}
        </div>
        <button className="icon" aria-label="Close preview" onClick={close}><X size={16} /></button>
      </header>
      {view === 'changes' ? (
        <div className="proposal-list">
          {proposals.map((p) => <ChangeGroup key={p.change.note.id} {...p} />)}
        </div>
      ) : <div className="proposal-stage">
        {ready && <ReactFlowProvider>
          <ReactFlow<ReviewNode> id="review" nodes={nodes} nodeTypes={nodeTypes} nodesDraggable={false} nodesConnectable={false}
            elementsSelectable={false} deleteKeyCode={null} minZoom={0.05} maxZoom={2} fitView
            fitViewOptions={{ maxZoom: 1, padding: 0.22, ...(ids.length ? { nodes: ids.map((id) => ({ id })) } : {}) }}>
            <Background id="proposal" color="var(--line)" gap={24} size={1.6} />
          </ReactFlow>
          <PreviewTools ids={team ? [] : ids} index={index} setIndex={setIndex} />
        </ReactFlowProvider>}
        {!nodes.length && <span className="proposal-empty">{team ? 'No notes on the team canvas' : 'Empty canvas'}</span>}
      </div>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <footer className="proposal-footer">
        <button className="btn" disabled={busy} onClick={() => void decide(true)}>Discard</button>
        <span>{team ? 'Viewing the shared canvas' : !changes.length ? 'Only you' :
          `${chosen.length} of ${changes.length} selected · ${skipped.length ? 'Unchecked notes stay private' : 'Only selected changes will be shared'}`}</span>
        <button className="btn primary" data-intent="agree" disabled={busy || team || (!chosen.length && changes.length > 0)} onClick={() => void decide(false)}>
          <Check size={15} />{isNew ? 'Publish canvas' : `Apply ${chosen.length} change${chosen.length === 1 ? '' : 's'}`}
        </button>
      </footer>
    </Modal>
  );
}

export function SuggestionReview(props: Props) {
  const [open, setOpen] = useState(false);
  const { draft, waiting } = props;
  const count = draft.changes.length;
  const added = draft.changes.filter((change) => !change.before).length;
  return (
    <div className="proposal-in-chat">
      <button className="btn" disabled={waiting} onClick={() => setOpen(true)}>
        {draft.isNew ? <Eye size={14} /> : <FileDiff size={14} />}{waiting ? 'Drafting' : 'Review'} {draft.isNew ? 'new canvas' : `${count} suggestion${count === 1 ? '' : 's'}`}
        <span>{draft.title}</span>
        {added > 0 && <small>{added} new</small>}
        <ChevronRight size={14} />
      </button>
      {open && createPortal(<Review {...props} close={() => setOpen(false)} />, document.body)}
    </div>
  );
}
