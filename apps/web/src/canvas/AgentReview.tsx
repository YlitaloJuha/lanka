import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Bot, ChevronLeft, ChevronRight, Undo2 } from 'lucide-react';
import type * as Y from 'yjs';
import { compareEdit, EDIT_LABEL, type AgentEdit } from '@lanka/core';
import { api } from '../api.ts';
import { Markdown } from '../markdown/Markdown.tsx';
import { intent, motionMs } from '../motion.ts';
import { clearQueryParam, setQueryParam, useQueryParam } from '../router.ts';
import { ShellPortal } from '../shell/context.tsx';
import { announce } from '../ui/announce.ts';
import { askConfirm } from '../ui/confirm.tsx';
import { formatDateTime } from '../ui/dates.ts';
import { Modal } from '../ui/Modal.tsx';
import './agent-review.css';

export function useAgentReview(canvas: string, doc: Y.Doc) {
  const selected = useQueryParam('review');
  const [edits, setEdits] = useState<AgentEdit[]>([]);
  const [error, setError] = useState('');
  const [recent, setRecent] = useState<AgentEdit[]>([]);
  const latest = useRef<string | undefined>(undefined);
  const seq = useRef(0);
  const reload = useCallback(async () => {
    const n = ++seq.current;
    try {
      const { edits: rows } = await api.agentEdits(canvas);
      if (seq.current !== n) return;
      const next = rows[0]?.id ?? '';
      if (latest.current !== undefined && next !== latest.current) {
        const end = rows.findIndex((e) => e.id === latest.current);
        setRecent(rows.slice(0, end < 0 ? 10 : Math.min(end, 10)));
      }
      latest.current = next;
      setEdits(rows);
      setError('');
    } catch (e) {
      if (seq.current === n) setError((e as Error).message);
    }
  }, [canvas]);
  useEffect(() => {
    latest.current = undefined;
    void reload();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if (document.hidden) return;
      if (!timer) timer = setTimeout(() => { timer = undefined; void reload(); }, 180);
    };
    const remote = (_: Uint8Array, origin: unknown, source: Y.Doc, txn: Y.Transaction) => { if (!txn.local) schedule(); };
    doc.on('update', remote);
    window.addEventListener('focus', schedule);
    return () => {
      clearTimeout(timer);
      doc.off('update', remote);
      window.removeEventListener('focus', schedule);
    };
  }, [doc, reload]);
  const open = () => { void reload(); setQueryParam('review', 'latest'); };
  return { canvas, edits, recent, selected, error, reload, open };
}

type Review = ReturnType<typeof useAgentReview>;

function Highlight({ edit }: { edit: AgentEdit }) {
  const [style, setStyle] = useState('');
  useEffect(() => {
    if (edit.kind === 'deleted' || !motionMs(3500)) return;
    let active = true;
    const selector = `.lk-canvas .react-flow__node[data-id="${CSS.escape(edit.nodeId)}"]`;
    const colour = edit.kind === 'new' ? 'var(--success)' : 'var(--accent-strong)';
    const rule = `${selector} .lk-node { outline: 3px solid ${colour}; outline-offset: 3px; }`;
    setStyle(rule);
    void api.agentEdits(edit.canvasId, edit.id).then(({ edits: [row] }) => {
      if (!active || !row?.after) return;
      const shapes: string[] = [];
      for (const { no, added, changed } of compareEdit(row).diagrams) {
        for (const id of [...added, ...changed]) {
          const key = CSS.escape(id);
          shapes.push(`${selector} .mermaid[data-no="${no}"] :is([data-flow-node="${key}"], [data-flow-group="${key}"]) > :is(rect, path, polygon, circle, .label-container)`);
        }
      }
      if (shapes.length) setStyle(rule + shapes.join(',') + ` { stroke: ${colour} !important; stroke-width: 3px !important; }`);
    }).catch(() => {});
    const timer = setTimeout(() => { active = false; setStyle(''); }, 3500);
    return () => { active = false; clearTimeout(timer); };
  }, [edit]);
  return style ? <style>{style}</style> : null;
}

function DiagramPreview({ title, source, ids, changed = [] }: { title: string; source: string; ids: string[]; changed?: string[] }) {
  const name = useId();
  const key = CSS.escape(name);
  const outline = (id: string, colour: string) => {
    const field = CSS.escape(id);
    return `#${key} :is([data-flow-node="${field}"], [data-flow-group="${field}"]) > :is(rect, path, polygon, circle, .label-container, .icon-shape2 rect) {
      stroke: var(${colour}) !important; stroke-width: 3px !important;
    }`;
  };
  return <section id={name}>
    <b>{title}</b>
    <style>{ids.map((id) => outline(id, title === 'After' ? '--success' : '--danger')).join('') + changed.map((id) => outline(id, '--accent-strong')).join('')}</style>
    <Markdown source={source} />
  </section>;
}

function Comparison({ edit }: { edit: AgentEdit }) {
  const diff = compareEdit(edit, (ref) => edit.refs?.[ref] ?? ref);
  const lines = <div className="ar-lines">{diff.lines.map((l, i) => l.op === 'add' ? <ins key={i}>+ {l.text}</ins> : <del key={i}>− {l.text}</del>)}</div>;
  return <>
    {diff.fields.map((f, index) => <div key={index} className="ar-field"><b>{f.name}</b><del>{f.before}</del><span>→</span><ins>{f.after}</ins></div>)}
    {diff.diagrams.map((pair, i) => <div key={i} className="ar-pair">
      {pair.before && <DiagramPreview title="Before" source={pair.before} ids={pair.removed} />}
      {pair.after && <DiagramPreview title="After" source={pair.after} ids={pair.added} changed={pair.changed} />}
    </div>)}
    {diff.diagrams.length ? <details><summary>Changed lines</summary>{lines}</details> : lines}
  </>;
}

function ReviewDialog({ review, openNode, readOnly, mark }: Props & { mark(): void }) {
  const { canvas, edits, reload, selected } = review;
  const [detail, setDetail] = useState<AgentEdit>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const groups = new Map<string, AgentEdit[]>();
  for (const edit of edits) {
    const key = edit.actor + '/' + edit.session;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(edit);
  }
  const rows = [...groups.values()].flat();
  const id = selected === 'latest' ? rows[0]?.id : selected;
  const index = rows.findIndex((e) => e.id === id);
  const current = rows[index];
  const edit = detail?.id === id ? detail : undefined;
  const close = () => clearQueryParam('review');
  const select = (value: string) => setQueryParam('review', value);
  useEffect(() => {
    if (!id) return;
    let active = true;
    setError('');
    setDetail(undefined);
    void api.agentEdits(canvas, id).then(({ edits: [row] }) => {
      if (!active) return;
      setDetail(row);
      if (!row) setError('This change is no longer available.');
    }, (e: Error) => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [canvas, id, current?.undone]);
  const undo = async (target: AgentEdit) => {
    if (!await askConfirm(`Undo this change to “${target.label}” for everyone on this canvas?`, { ok: 'Undo', danger: true })) return;
    setBusy(true);
    try {
      await api.undoAgentEdit(canvas, target.id);
      setDetail({ ...target, undone: true, canUndo: false });
      announce('Agent change undone');
      await reload();
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };
  return <Modal title="Agent changes" onClose={close} width={940} className="agent-review">
    <div className="ar-layout">
      <nav aria-label="Agent sessions">
        {[...groups].map(([key, group]) => <section key={key}>
          <div className="ar-session"><Bot size={15} aria-hidden /> {group[0]!.actor}</div>
          <small>{formatDateTime(group[0]!.at)}</small>
          {group.map((row) => <button key={row.id} aria-current={row.id === id} onClick={() => select(row.id)}>
            <small className={row.kind}>{row.undone ? 'Undone' : EDIT_LABEL[row.kind]}</small> {row.label || 'Untitled'}
          </button>)}
        </section>)}
      </nav>
      <section className="ar-detail">
        <div className="ar-actions">
          <button className="icon" aria-label="Previous change" disabled={index < 1} onClick={() => select(rows[index - 1]!.id)}><ChevronLeft size={16} /></button>
          {index >= 0 && <span>{index + 1} of {rows.length}</span>}
          <button className="icon" aria-label="Next change" disabled={index < 0 || index >= rows.length - 1} onClick={() => select(rows[index + 1]!.id)}><ChevronRight size={16} /></button>
          {edit && (edit.kind === 'deleted' ? edit.undone : edit.kind !== 'new' || !edit.undone) &&
            <button className="btn small" onClick={() => { close(); openNode(edit.nodeId); }}>Show on canvas</button>}
          {edit?.canUndo && !readOnly && <button className="btn small" disabled={busy} onClick={() => void undo(edit)}><Undo2 size={13} /> Undo change</button>}
        </div>
        {(error || review.error) && <p className="form-error" role="alert">{error || review.error}</p>}
        {edit ? <>
          <h3>{edit.label || 'Untitled'}</h3>
          <p>{edit.undone ? 'Undone' : EDIT_LABEL[edit.kind]} · {edit.actor} · {formatDateTime(edit.at)}</p>
          <Comparison edit={edit} />
        </> : !error && <p>{id ? 'Loading change…' : 'No agent changes on this canvas.'}</p>}
      </section>
    </div>
    {!!rows.length && <div className="ar-footer"><button className="btn" {...intent('complete')} onClick={mark}>Mark all reviewed</button></div>}
  </Modal>;
}

interface Props { review: Review; openNode(id: string): void; readOnly: boolean }

export function AgentReview(props: Props) {
  const { canvas, recent, edits, selected, open } = props.review;
  const key = 'lanka.review.' + canvas;
  const [seen, setSeen] = useState(() => { try { return localStorage.getItem(key); } catch { return null; } });
  const last = edits.findIndex((e) => e.id === seen);
  const count = last < 0 ? edits.length : last;
  const mark = () => {
    const id = edits[0]?.id;
    if (!id) return;
    setSeen(id);
    try { localStorage.setItem(key, id); } catch { /* Session only */ }
    clearQueryParam('review');
  };
  return <>
    {recent.map((e) => <Highlight key={e.id} edit={e} />)}
    {!!count && <ShellPortal slot="chips">
      <button className="head-chip lk-review-chip" aria-label="Review changes" onClick={open}><Bot size={14} aria-hidden /> Review changes · {count}</button>
    </ShellPortal>}
    {selected && <ReviewDialog {...props} mark={mark} />}
  </>;
}
