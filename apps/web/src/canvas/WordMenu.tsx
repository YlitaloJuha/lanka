// The right-click menu on a note: writing shortcuts on selected words, Comment, and shortcuts that send them to your assistant.
// Every page is an editor (editor/MarkdownEditor.tsx), so it works on the selection there, edited or only shown.

import { useEffect, useLayoutEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useReactFlow } from '@xyflow/react';
import {
  ArrowLeft,
  Bold,
  BookOpen,
  Check,
  ChevronRight,
  ClipboardPaste,
  Code,
  Copy,
  FlaskConical,
  Hammer,
  Heading1,
  Heading2,
  Heading3,
  Highlighter,
  Italic,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  MessageSquareQuote,
  MessageSquareText,
  Pilcrow,
  RemoveFormatting,
  Scissors,
  ShieldQuestion,
  Strikethrough,
  TextQuote,
  Workflow,
  X,
} from 'lucide-react';
import {
  LIMITS,
  MARKER_COLOURS,
  clearWords,
  linkWords,
  markColourAt,
  setMarked,
  styleWords,
  turnLines,
  webUrl,
  type LineKind,
  type MarkerColour,
  type NoteQuote,
  type WordStyle,
} from '@lanka/core';
import { asking } from '../agents/asks.ts';
import { openImplement } from '../tasks/ImplementDialog.tsx';
import { copyText } from '../ui/CopyButton.tsx';
import { useRepoContext } from '../ui/RepoChip.tsx';
import { useMenuKeys, usePopover } from '../ui/usePopover.ts';
import { areaOf } from './AskArea.tsx';
import { quoteDraft } from '../editor/quotes.ts';
import { closeEditorMenu, useEditorMenu, type EditorTarget } from '../editor/word-menu.ts';

type Icon = ComponentType<{ size?: number; 'aria-hidden'?: boolean }>;

const STYLES: { style: WordStyle; label: string; icon: Icon }[] = [
  { style: 'bold', label: 'Bold', icon: Bold },
  { style: 'italic', label: 'Italic', icon: Italic },
  { style: 'strike', label: 'Strikethrough', icon: Strikethrough },
  { style: 'code', label: 'Code', icon: Code },
];

const KINDS: { kind: LineKind; label: string; icon: Icon }[] = [
  { kind: 'text', label: 'Text', icon: Pilcrow },
  { kind: 'h1', label: 'Heading 1', icon: Heading1 },
  { kind: 'h2', label: 'Heading 2', icon: Heading2 },
  { kind: 'h3', label: 'Heading 3', icon: Heading3 },
  { kind: 'bullet', label: 'Bulleted list', icon: List },
  { kind: 'number', label: 'Numbered list', icon: ListOrdered },
  { kind: 'task', label: 'Task list', icon: ListChecks },
  { kind: 'quote', label: 'Quote', icon: TextQuote },
];

/** What each shortcut sends to the assistant; `changes` ones are for those who can edit the canvas. */
const ASKS: { id: string; label: string; icon: Icon; words: string; note: string; changes?: boolean }[] = [
  { id: 'explain', label: 'Explain this', icon: BookOpen, words: 'Explain this', note: 'Explain this note' },
  { id: 'challenge', label: 'Challenge this', icon: ShieldQuestion, words: 'Challenge this: what could go wrong, and what does it assume?', note: 'Challenge this note: what could go wrong, and what does it assume?' },
  { id: 'spike', label: 'Make a spike', icon: FlaskConical, words: 'Make a spike for this: a small time-boxed task on this canvas that finds out what we don’t know yet', note: 'Make a spike for this note: a small time-boxed task on this canvas that finds out what we don’t know yet', changes: true },
  { id: 'shorter', label: 'Make it shorter', icon: Scissors, words: 'Make this shorter, in its note', note: 'Make this note shorter', changes: true },
  { id: 'flow', label: 'Turn into a flowchart', icon: Workflow, words: 'Turn this into a flowchart on this canvas', note: 'Turn this note into a flowchart on this canvas', changes: true },
  { id: 'tasks', label: 'Turn into tasks', icon: ListChecks, words: 'Turn this into tracked tasks on this canvas', note: 'Turn this note into tracked tasks on this canvas', changes: true },
];

const capped = (words: string) => (words.length > LIMITS.quote ? `${words.slice(0, LIMITS.quote)}…` : words);
const onWords = (ask: string, words: string) => `${ask}${/[?.!:]$/.test(ask) ? '' : ':'}\n\n“${capped(words.trim())}”`;

/** What was right-clicked: a page's selection, or the note with nothing selected. */
interface Target {
  x: number;
  y: number;
  nodeId: string;
  words: string;
  quote?: NoteQuote;
  editor: EditorTarget;
}

const stayOpen = () => {};

export function WordMenu({ canvasId, canEdit, openComments }: { canvasId: string; canEdit(nodeId: string): boolean; openComments(nodeId: string): void }) {
  const editor = useEditorMenu();
  if (!editor) return null;
  const target: Target = { x: editor.x, y: editor.y, nodeId: editor.nodeId, words: editor.words, editor, ...(editor.quote ? { quote: editor.quote } : {}) };
  return <Menu key={`${target.x}:${target.y}`} target={target} canvasId={canvasId} canEdit={canEdit(target.nodeId)} openComments={openComments} close={closeEditorMenu} />;
}

function Menu({ target, canvasId, canEdit, openComments, close }: { target: Target; canvasId: string; canEdit: boolean; openComments(nodeId: string): void; close(): void }) {
  const rf = useReactFlow();
  const repo = useRepoContext();
  const box = useRef<HTMLDivElement>(null);
  const [panel, setPanel] = useState<'main' | 'turn' | 'link'>('main');
  const [link, setLink] = useState('');
  const [at, setAt] = useState({ top: target.y, left: target.x });
  const { nodeId, words, quote, editor } = target;
  usePopover(true, (open) => !open && leave(), box);
  useMenuKeys(box, panel !== 'link', stayOpen);
  useEffect(() => {
    if (panel !== 'link') box.current?.querySelector<HTMLElement>('[role^="menuitem"]:not(:disabled)')?.focus();
  }, [panel]);
  // On screen, whatever the panel's size
  useLayoutEffect(() => {
    // Its size without the spring it opens with
    const { offsetWidth, offsetHeight } = box.current!;
    setAt({ top: Math.max(8, Math.min(target.y, innerHeight - offsetHeight - 8)), left: Math.max(8, Math.min(target.x, innerWidth - offsetWidth - 8)) });
  }, [panel, target.x, target.y]);

  const leave = () => {
    close();
    editor.refocus();
  };
  /** The page's Markdown and the selection in it, with how to change it, when this person may (a page only shown: selected words). */
  const source = () => (canEdit && (editor.editing || words) ? { ...editor.source(), put: editor.put } : undefined);
  const writable = !!source();
  /** The highlight's words: the selection, or the highlight right-clicked. */
  const highlighted = editor.marked && !words ? (canEdit ? { text: editor.source().text, start: editor.marked.from, end: editor.marked.to, put: editor.put } : undefined) : source();
  const colourNow = highlighted && markColourAt(highlighted.text, highlighted.start, highlighted.end);
  const paintable = !!highlighted && (!!words || !!editor.marked) && setMarked(highlighted.text, highlighted.start, highlighted.end, colourNow ? null : 'yellow') !== undefined;
  const paint = (colour: MarkerColour | null) => {
    const next = highlighted && setMarked(highlighted.text, highlighted.start, highlighted.end, colour);
    if (next !== undefined) highlighted!.put(next);
    leave();
  };
  const change = (edit: (text: string, start: number, end: number) => string) => {
    const s = source();
    if (s) s.put(edit(s.text, s.start, s.end));
    leave();
  };
  const ask = (text: string, send: boolean) => {
    const node = rf.getNode(nodeId);
    if (node) asking.ask(canvasId, areaOf([node]), text, send);
    close();
  };
  const comment = () => {
    if (quote) quoteDraft.set({ canvasId, nodeId, quote });
    close();
    openComments(nodeId);
  };

  const item = (label: string, icon: Icon, run: () => void, extra?: ReactNode) => {
    const Glyph = icon;
    return (
      <button key={label} type="button" className="menu-item" role="menuitem" onMouseDown={(e) => e.preventDefault()} onClick={run}>
        <Glyph size={15} aria-hidden />
        <span>{label}</span>
        {extra}
      </button>
    );
  };

  const body = (
    <div
      ref={box}
      className="popover word-menu"
      role="menu"
      aria-label={words ? 'Selected words' : 'This note'}
      style={{ top: at.top, left: at.left }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {panel === 'turn' && (
        <>
          {item('Back', ArrowLeft, () => setPanel('main'))}
          <div className="menu-sep" />
          {KINDS.map((k) => item(k.label, k.icon, () => change((t, s, e) => turnLines(t, s, e, k.kind))))}
        </>
      )}
      {panel === 'link' && (
        <form
          className="word-menu-link"
          onSubmit={(e) => {
            e.preventDefault();
            const url = webUrl(link.trim());
            if (url) change((t, s, end) => linkWords(t, s, end, url));
          }}
        >
          <input autoFocus type="url" value={link} placeholder="Paste a link" aria-label="Link address" onChange={(e) => setLink(e.target.value)} />
          <button type="submit" className="btn small" disabled={!webUrl(link.trim())}>
            Link
          </button>
        </form>
      )}
      {panel === 'main' && (
        <>
          {(writable || highlighted) && (
            <>
              {writable && (words || editor.editing) && (
                <div className="word-menu-row" role="group" aria-label="Writing">
                  {STYLES.map((s) => {
                    const Glyph = s.icon;
                    return (
                      <button key={s.style} type="button" className="icon" role="menuitem" disabled={!words} title={s.label} aria-label={s.label} onMouseDown={(e) => e.preventDefault()} onClick={() => change((t, a, b) => styleWords(t, a, b, s.style))}>
                        <Glyph size={15} aria-hidden />
                      </button>
                    );
                  })}
                  <button type="button" className="icon" role="menuitem" disabled={!words} title="Link" aria-label="Link" onMouseDown={(e) => e.preventDefault()} onClick={() => setPanel('link')}>
                    <Link2 size={15} aria-hidden />
                  </button>
                  <button type="button" className="icon" role="menuitem" disabled={!words} title="Clear formatting" aria-label="Clear formatting" onMouseDown={(e) => e.preventDefault()} onClick={() => change(clearWords)}>
                    <RemoveFormatting size={15} aria-hidden />
                  </button>
                </div>
              )}
              {highlighted && (
                <div className="word-menu-row word-menu-marks" role="group" aria-label="Highlight">
                  <span className="dg-markers-label">
                    <Highlighter size={13} aria-hidden /> Highlight
                  </span>
                  {MARKER_COLOURS.map((c) => {
                    const name = c[0]!.toUpperCase() + c.slice(1);
                    const to = colourNow === c ? null : c;
                    return (
                      <button key={c} type="button" className={`dg-marker is-${c}`} role="menuitemradio" aria-checked={colourNow === c} aria-label={name} title={name} disabled={!paintable} onMouseDown={(e) => e.preventDefault()} onClick={() => paint(to)}>
                        {colourNow === c && <Check size={12} aria-hidden />}
                      </button>
                    );
                  })}
                  {colourNow && (
                    <button type="button" className="icon" role="menuitem" title="Remove highlight" aria-label="Remove highlight" onMouseDown={(e) => e.preventDefault()} onClick={() => paint(null)}>
                      <X size={15} aria-hidden />
                    </button>
                  )}
                </div>
              )}
              {writable && item('Turn into', Pilcrow, () => setPanel('turn'), <ChevronRight size={14} className="word-menu-more" aria-hidden />)}
              <div className="menu-sep" />
            </>
          )}
          {(!words || quote) && item(words ? 'Comment' : 'Comment on this note', MessageSquareQuote, comment)}
          {(!words || quote) && <div className="menu-sep" />}
          <div className="menu-group">Ask the Assistant</div>
          {ASKS.filter((a) => canEdit || !a.changes).map((a) => item(a.label, a.icon, () => ask(words ? onWords(a.words, words) : a.note, true)))}
          {item('Ask…', MessageSquareText, () => ask(words ? `“${capped(words.trim())}”\n\n` : '', false))}
          {repo && canEdit && item('Implement…', Hammer, () => {
            close();
            openImplement({ canvasId, nodeId, ...(words.trim() ? { words: capped(words.trim()) } : {}) });
          })}
          <div className="menu-sep" />
          {editor.editing && words && canEdit && item('Cut', Scissors, () => (leave(), editor.cut()))}
          {words && item('Copy', Copy, () => {
            void copyText(words);
            leave();
          })}
          {editor.editing && canEdit && item('Paste', ClipboardPaste, () => (leave(), editor.paste()))}
        </>
      )}
    </div>
  );
  return createPortal(body, document.body);
}
