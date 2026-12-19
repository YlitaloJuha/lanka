import { Fragment, Suspense, lazy, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { NoteEditCard } from './noteEdits.tsx';
import { Detail } from '../ui/Detail.tsx';
import { PersonCard } from '../ui/PersonAvatar.tsx';
import { createPortal } from 'react-dom';
import { NodeResizeControl, ResizeControlVariant, useViewportStore, type NodeProps } from '@xyflow/react';
import { Check, CircleDashed, CircleDot, Ellipsis, History, Image as ImageIcon, Lock, Maximize2, MessageSquare, Minimize2, MoveHorizontal, Workflow } from 'lucide-react';
import * as Y from 'yjs';
import {
  FLOWCHART_TEMPLATE,
  templateFence,
  MAX_NODE_WIDTH,
  MIN_NODE_WIDTH,
  ORIGIN_CANVAS,
  applyDiagramEdit,
  applyTextDiff,
  displayTitle,
  findDiagramBlocks,
  nodePages,
  nodesMap,
  parseRepoRef,
  prepareBody,
  quotableText,
  setNodeTitle,
  splitPageBreaks,
  type DiagramBlock,
  type DiagramEdit,
  type TextMeta,
} from '@lanka/core';
import { DiagramContext, type DiagramCtx } from '../markdown/diagram-context.ts';
import { useY } from '../collab.ts';
import { NoteEmbed } from '../markdown/Markdown.tsx';
import { MarkdownActionsContext } from '../markdown/actions.ts';
import { checklist, leadingImage } from '../editor/note-visuals.ts';
import { ProgressBar } from '../ui/Throbber.tsx';
import { pictureUrl } from '../editor/live-widgets.ts';
import { RENAME_NODE, TRACK_NODE, useCanvas } from '../editor/canvas-context.ts';
import type { TextFlowNode } from './types.ts';
import { usePopover } from '../ui/usePopover.ts';
import { ErrorBoundary } from '../ui/ErrorBoundary.tsx';
import { useNodeTrack } from '../tasks/StateMenu.tsx';
import { useSharedProject } from '../shell/context.tsx';
import { useNoteCode } from '../tasks/useCode.ts';
import { CodeBadge, DriftNote, STATE_ICON, lookLabel, type StateLook } from '../ui/StateBadge.tsx';
import { RepoChip, useRepoContext } from '../ui/RepoChip.tsx';
import { openItemGit } from '../tasks/ItemGitDialog.tsx';
import { useBump } from '../motion.ts';
import { markStep } from '../shell/onboarding.ts';
import { showTip } from '../onboarding/Tips.tsx';
import { stateSound } from '../notifications/sound.ts';
import { holdKeys } from '../editor/held-keys.ts';
import { showQuote, useNoteDraft, useOnlySelected, useShownQuote } from '../editor/quotes.ts';
import { usePageQuotes } from '../editor/useNoteQuotes.ts';
import { Loading } from '../ui/Throbber.tsx';

const loadEditor = () => import('../editor/MarkdownEditor.tsx');
const LazyEditor = lazy(() => loadEditor().then((m) => ({ default: m.MarkdownEditor })));
let readyEditor: typeof import('../editor/MarkdownEditor.tsx').MarkdownEditor | undefined;
/** Fetches the editor's code (every page is drawn by it) as a canvas opens. */
export const preloadEditor = () => void loadEditor().then((m) => { readyEditor = m.MarkdownEditor; }).catch(() => {});
/** Once every page in `root` is drawn by the editor (no stand-in left while its code loads), at most `ms` later. */
export async function editorsDrawn(root: HTMLElement | null, ms: number, live: () => boolean) {
  const end = Date.now() + ms;
  preloadEditor();
  while (live() && root?.isConnected && Date.now() < end && root.querySelector('.lk-page-deferred, .lk-page-loading')) await new Promise((r) => setTimeout(r, 16));
}

/** A page while the editor's code loads: its words, and keys typed meanwhile held for it when it is being edited. */
function PageLoading({ text, hold }: { text: string; hold?: string }) {
  useLayoutEffect(() => (hold ? holdKeys(hold) : undefined), [hold]);
  return text.trim() ? <div className="lk-page-plain lk-page-loading">{text}</div> : <div className="lk-muted lk-page-loading"><Loading label="Loading…" /></div>;
}

// On large canvases, paint every note's words first and mount editors in small batches.
const editorQueue = new Set<() => void>();
let editorTimer: ReturnType<typeof setTimeout> | undefined;
function mountEditors() {
  editorTimer = undefined;
  let left = 12;
  for (const mount of editorQueue) {
    editorQueue.delete(mount);
    mount();
    if (!--left) break;
  }
  if (editorQueue.size) editorTimer = setTimeout(mountEditors, 16);
}

function useEditorReady(doc: Y.Doc, active: boolean, body: RefObject<HTMLDivElement | null>) {
  const [ready, setReady] = useState(() => nodesMap(doc).size < 80);
  useEffect(() => {
    if (ready) return;
    if (active) {
      setReady(true);
      return;
    }
    const mount = () => setReady(true);
    editorQueue.add(mount);
    if (!editorTimer) editorTimer = setTimeout(mountEditors, 16);
    const el = body.current;
    el?.addEventListener('pointerenter', mount, { once: true });
    return () => {
      el?.removeEventListener('pointerenter', mount);
      editorQueue.delete(mount);
      if (!editorQueue.size) {
        clearTimeout(editorTimer);
        editorTimer = undefined;
      }
    };
  }, [ready, active, body]);
  return ready || active;
}

const NO_VARS: ReadonlyMap<string, number> = new Map();

/** Where a click put the caret in a note that starts being edited, for its editor to take. */
const starts = new Map<string, number>();

export const TextNode = memo(function TextNode({ id, data, selected }: NodeProps<TextFlowNode>) {
  // Skip the plain-text placeholder when the editor is ready. Keep one editor type for this note's lifetime.
  const [MarkdownEditor] = useState(() => readyEditor ?? LazyEditor);
  const { canvasId, doc, awareness, editingId, setEditing, degrees, readOnly, editors, focus, enterFocus, exitFocus, toggleFocusFit, pageOf, setPage, uploadImage, joinUndo, touchLock, openHistory, commentCounts, quotes, openComments, resizeNode } = useCanvas();
  const commentCount = commentCounts.get(id) ?? 0;
  const others = editors.get(id);
  /** Read-only here: a viewer, or someone else holds the lock. Moving and resizing stay open. */
  const blocked = readOnly || !!others;
  const node = data.node;
  useY(node);
  const pages = nodePages(node);
  const count = pages?.length ?? 1;
  const index = Math.min(pageOf(id), count - 1);
  const page = pages?.get(index);
  const pagesKey = JSON.stringify(pages?.toArray().map((p) => p.toString()) ?? ['']);
  const pageTexts = useMemo(() => JSON.parse(pagesKey) as string[], [pagesKey]);
  const prepared = useMemo(() => prepareBody(pageTexts, { degrees }), [pageTexts, degrees]);
  const title = (node.get('text') as TextMeta | undefined)?.title;
  const editing = editingId === id && !!page;
  const focused = focus?.id === id;
  const first = pageTexts[0]?.split('\n', 1)[0] ?? '';
  const image = useMemo(() => leadingImage(first), [first]);
  const { done, total } = useMemo(() => checklist(pageTexts), [pageTexts]);
  const toggleCover = () => {
    const body = pages?.get(0);
    if (!body || !image || body.toString().split('\n', 1)[0] !== first) return;
    doc.transact(() => {
      if (image.marker) body.delete(2, image.marker.length);
      else body.insert(2, 'cover: ');
    }, ORIGIN_CANVAS);
  };

  const exitEditor = () => {
    setEditing(undefined);
    splitPageBreaks(doc, id);
  };
  const insertTemplate = (markdown: string) => {
    if (!page) return;
    const text = page.toString();
    const sep = !text ? '' : text.endsWith('\n\n') ? '' : text.endsWith('\n') ? '\n' : '\n\n';
    doc.transact(() => page.insert(text.length, sep + markdown + '\n'), ORIGIN_CANVAS);
  };

  const track = useNodeTrack(id, node, 'note');
  const code = useNoteCode(id);
  const repo = useRepoContext();
  const pageDiagrams = useMemo(() => prepared.pages.map((p) => p.diagrams), [prepared]);
  const diagramCtx = useDiagramContexts(doc, id, pages, pageDiagrams, !blocked);
  const meta = useRef<HTMLSpanElement>(null);
  const shared = useSharedProject();

  // In header order; a lower rank stays out longest when the note is narrow
  const headTools = (): HeadTool[] => {
    const tools: (HeadTool | false | null)[] = [
      !!track.tool && { key: 'track', rank: 1, button: track.tool, label: shared ? 'State, assignee and dates' : 'State and dates', icon: <CircleDashed size={14} />, kbd: 'S', run: () => window.dispatchEvent(new CustomEvent(TRACK_NODE, { detail: id })) },
      !blocked && !!image && { key: 'cover', rank: 3, label: image.marker ? 'Show image inline' : 'Use image as cover', icon: <ImageIcon size={14} />, run: toggleCover },
      !blocked && { key: 'flowchart', rank: 5, label: 'Insert a flowchart', icon: <Workflow size={14} />, run: () => insertTemplate(templateFence(FLOWCHART_TEMPLATE)) },
      { key: 'comment', rank: 2, label: 'Comment', icon: <MessageSquare size={13} />, run: () => openComments(id) },
      { key: 'history', rank: 4, label: 'History', icon: <History size={13} />, run: () => openHistory(id) },
      !!repo && { key: 'git', rank: 9, title: `Open an issue or start a branch for this note on ${repo.words.host}`, label: 'Issue or branch…', icon: <CircleDot size={13} />, run: () => openItemGit({ canvasId, nodeId: id }) },
      focused && { key: 'width', rank: 8, label: focus.fit === 'width' ? 'Fit the whole note' : 'Page width', icon: <MoveHorizontal size={13} />, kbd: 'W', pressed: focus.fit === 'width', run: toggleFocusFit },
      editing && {
        key: 'done',
        rank: -1,
        label: 'Done',
        icon: <Check size={14} />,
        button: (
          <button type="button" className="lk-done-btn" title="Done: back to the formatted note (Esc)" onClick={exitEditor}>
            <Check size={13} aria-hidden /> Done
          </button>
        ),
        run: exitEditor,
      },
      { key: 'focus', rank: 0, label: focused ? 'Leave focus' : 'Focus', icon: focused ? <Minimize2 size={13} /> : <Maximize2 size={13} />, kbd: focused ? 'Esc' : 'F', run: () => (focused ? exitFocus() : enterFocus(id)) },
    ];
    return tools.filter((t): t is HeadTool => !!t);
  };

  // The hover tools are most of a note's elements: they mount the first time the note is pointed at, focused,
  // selected or edited, and stay (hidden, they take no room)
  const root = useRef<HTMLDivElement>(null);
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    const wrapper = root.current?.closest('.react-flow__node');
    if (armed || !wrapper) return;
    const arm = () => setArmed(true);
    wrapper.addEventListener('pointerenter', arm);
    wrapper.addEventListener('focusin', arm);
    return () => {
      wrapper.removeEventListener('pointerenter', arm);
      wrapper.removeEventListener('focusin', arm);
    };
  }, [armed]);
  useEffect(() => {
    if (selected) showTip('select');
  }, [selected]);
  const toolsOn = armed || selected || editing || focused;
  const fit = useToolSlots(track.head, meta);

  // Words select in the one selected note, a focused one, or where notes don't move; its header still moves it
  const only = useOnlySelected(id);
  const selectable = !editing && (only || focused || readOnly);
  const body = useRef<HTMLDivElement>(null);
  const editorReady = useEditorReady(doc, editing || selected || focused, body);
  // Each page: its quoted words, what its math sees where it starts, its pictures and its flowcharts and cards
  const quoted = usePageQuotes(pageTexts, quotes.get(id), useNoteDraft(canvasId, id), useShownQuote());
  const scopes = useMemo(() => pageTexts.map((_, i) => (i ? prepareBody(pageTexts.slice(0, i), { degrees }).scope : NO_VARS)), [pageTexts, degrees]);
  /** A click on a page not being edited: editing starts there (someone else's note asks for it and says who has it). */
  const press = (no: number, pos: number) => {
    if (readOnly) return;
    starts.set(id, pos);
    if (no !== index) setPage(id, no);
    setEditing(id);
  };
  const takeStart = () => {
    const at = starts.get(id);
    starts.delete(id);
    return at;
  };
  const repoLink = repo?.link;
  const repoRef = useCallback((url: string) => (repoLink ? parseRepoRef(url, repoLink)?.key : undefined), [repoLink]);
  const assetUrl = useContext(MarkdownActionsContext)?.assetUrl;
  const cover = image?.marker && pictureUrl(image.url, assetUrl);
  const pagePicture = useCallback((url: string) => pictureUrl(url, assetUrl), [assetUrl]);
  const openThread = useCallback(
    (thread: string) => {
      openComments(id, thread);
      showQuote(thread);
    },
    [openComments, id],
  );

  const head = (
    <header className={`lk-node-head ${fit.tight ? 'is-tight' : ''}`} ref={track.head}>
        <NodeTitle
          canvasId={canvasId}
          id={id}
          title={title}
          fallback={title ? undefined : firstLine(cover ? pageTexts[0]?.slice(first.length) : pageTexts[0]) || image?.alt}
          readOnly={blocked}
          onCommit={(t) => setNodeTitle(doc, id, t)}
        />
        {/* Hover tools before the facts, so the chips stay put when the tools appear */}
        {toolsOn ? <NoteTools tools={headTools()} slots={fit.slots} /> : null}
        {/* Facts about the note, in order: state and owner, votes, pages, code, repo files, comments */}
        <span className="lk-node-meta nodrag" ref={meta}>
        {track.meta}
        {code && <CodeBadge pulls={code.pulls} issues={code.issues} drift={code.drift} />}
        {code?.drift.length ? <DriftNote drift={code.drift} changed={code.changed} /> : null}
        {track.files}
        {commentCount > 0 && <CommentBadge count={commentCount} onOpen={() => openComments(id)} />}
        </span>
      </header>
  );

  return (
    <div
      ref={root}
      className={`lk-node ${selected ? 'is-selected' : ''} ${editing ? 'is-editing' : ''} ${others ? 'is-peer-editing' : ''} ${focused ? 'is-focused' : ''} ${track.look ? `lk-tracked is-${track.look}` : ''}`}
      style={{ ...(others ? { '--peer': others[0]!.color } : {}), ...(focused ? { maxHeight: focus!.maxHeight } : {}) } as React.CSSProperties}
    >
      {others && (
        <div className="lk-node-peers">
          {others.map((u) => (
            <Detail key={u.id} tip={<PersonCard id={u.id} name={u.name} online role="Editing this note now">Its text is theirs until they stop; you can still move it.</PersonCard>}>
              <span style={{ background: u.color }}>
                <Lock size={9} /> {u.name}
              </span>
            </Detail>
          ))}
        </div>
      )}
      {cover && <img className="lk-note-cover" src={cover} alt={image?.alt} draggable={false} onDoubleClick={() => press(0, 2)} />}
      {head}
      {total > 0 && (
        <div className="lk-checklist">
          <span>{done} of {total} complete</span>
          <ProgressBar value={done / total} label="Checklist" />
        </div>
      )}
      {!editing && !focused && !selected && !pageDiagrams.some((list) => list.size) && (
        <MapLabel name={title} text={pageTexts[0]} look={track.look} comments={commentCount} pull={code?.pulls[0]?.number} />
      )}
      {track.menu}
      <div ref={body} className={`lk-node-body lk-pages ${focused ? 'nowheel' : ''} ${selectable ? 'is-selectable nodrag nopan' : ''} ${blocked ? 'is-blocked' : ''}`}>
        {prepared.pages.map((p, i) => {
          const ytext = pages?.get(i);
          const here = editing && i === index;
          return (
            <div key={i} className={`lk-page ${here ? 'is-editing' : ''}`}>
              {i > 0 && <PageBreak no={i + 1} />}
              {!editorReady ? (
                <div className="lk-page-plain lk-page-deferred">{pageTexts[i]}</div>
              ) : ytext ? (
                <ErrorBoundary resetKey={pageTexts[i]} fallback={(e) => <p className="lk-muted">This page couldn't be shown: {e.message}</p>}>
                  <Suspense fallback={<PageLoading text={pageTexts[i] ?? ''} {...(here ? { hold: id } : {})} />}>
                    <DiagramContext.Provider value={diagramCtx[i]!}>
                      <MarkdownEditor
                        node={id}
                        ytext={ytext}
                        editing={here}
                        selectable={selectable}
                        startAt={takeStart}
                        onPress={(pos) => press(i, pos)}
                        canWrite={!blocked}
                        empty={blocked ? 'Empty' : 'Click to write'}
                        awareness={awareness}
                        variables={prepared.scope}
                        uploadImage={uploadImage}
                        joinUndo={joinUndo}
                        onActivity={() => touchLock(id)}
                        onExit={exitEditor}
                        page={i}
                        pictureUrl={pagePicture}
                        renderEmbed={(e) =>
                          e.kind === 'repo' ? (
                            <RepoChip href={e.href} refKey={e.refKey} bare={e.bare}>
                              {e.text}
                            </RepoChip>
                          ) : (
                            <NoteEmbed code={e.code} line={e.line} />
                          )
                        }
                        repoRef={repoRef}
                        scope={scopes[i]!}
                        degrees={degrees}
                        quoted={quoted[i]!}
                        openThread={openThread}
                      />
                    </DiagramContext.Provider>
                  </Suspense>
                </ErrorBoundary>
              ) : (
                <span className="lk-muted">Empty</span>
              )}
            </div>
          );
        })}
      </div>
      {!readOnly && <NodeResizeControl
        position="right"
        variant={ResizeControlVariant.Line}
        minWidth={Math.min(MAX_NODE_WIDTH, Math.max(MIN_NODE_WIDTH, fit.need))}
        maxWidth={MAX_NODE_WIDTH}
        className="lk-resize"
        onResizeEnd={(_e, p) => resizeNode(id, p.width)}
      />}
    </div>
  );
});

/** Keep the editor measured underneath, so zooming never changes the layout. */
function MapLabel({ name, text = '', look, comments, pull }: { name?: string; text?: string; look?: StateLook; comments: number; pull?: number }) {
  const scale = useViewportStore((s) => s.transform[2] < 0.52 ? 2 : s.transform[2] < 0.75 ? 1.6 : 0);
  const excerpt = useMemo(() => {
    if (!scale || text.includes('![') || /^\s*(`{3}|~~~)/m.test(text)) return;
    const lines = text.slice(0, 512).trim().split('\n');
    const title = name || firstLine(lines[0]);
    if (!title) return;
    if (firstLine(lines[0]) === title) lines.shift();
    return { title, body: quotableText(lines.join('\n')) };
  }, [scale, name, text]);
  if (!excerpt) return null;
  const Icon = look && STATE_ICON[look];
  return (
    <div className="lk-map-label" aria-hidden style={{ '--map-scale': scale } as React.CSSProperties}>
      <strong>{excerpt.title}</strong>
      {excerpt.body && <div>{excerpt.body}</div>}
      {(look || comments > 0 || pull) && (
        <span>
          {look && Icon && <><Icon size="1em" /> {lookLabel(look)}</>}
          {pull && <> #{pull}</>}
          {comments > 0 && <><MessageSquare size="1em" /> {comments}</>}
        </span>
      )}
    </div>
  );
}

/** Where a page starts: a thin line naming it (pages draw stacked; the file keeps its `<!-- page -->` lines). */
function PageBreak({ no }: { no: number }) {
  return (
    <div className="lk-page-break" aria-hidden="true">
      Page {no}
    </div>
  );
}

/** A note's first line as a fallback title: not a code fence, not too long. */
const firstLine = (text = '') => {
  const line = displayTitle(undefined, text);
  return line.startsWith('```') || line.startsWith('~~~') ? undefined : line.slice(0, 80) || undefined;
};

/** The header title; without one set, the note's first line in grey (as agents and search name it). */
function NodeTitle({ canvasId, id, title, fallback, readOnly, onCommit }: { canvasId: string; id: string; title?: string; fallback?: string; readOnly: boolean; onCommit(t: string): void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  // Escape removes the box, which fires a blur: that one mustn't save
  const cancelled = useRef(false);
  // F2 on the selected note opens this box
  useEffect(() => {
    const open = (e: Event) => {
      if ((e as CustomEvent<string>).detail !== id || readOnly) return;
      cancelled.current = false;
      setDraft(title ?? '');
      setEditing(true);
    };
    window.addEventListener(RENAME_NODE, open);
    return () => window.removeEventListener(RENAME_NODE, open);
  }, [id, title, readOnly]);
  if (editing) {
    // Back to the note itself, for the next key
    const done = () => {
      setEditing(false);
      setTimeout(() => document.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true }));
    };
    const commit = () => {
      if (cancelled.current) return;
      done();
      onCommit(draft);
    };
    return (
      <input
        className="lk-node-title-input bare nodrag nokey"
        autoFocus
        value={draft}
        placeholder="Title"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        aria-label="Note title"
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') {
            cancelled.current = true;
            done();
          }
        }}
      />
    );
  }
  return (
    <Detail className="lk-node-title-tip" tip={<NoteEditCard canvasId={canvasId} nodeId={id} title={title || fallback || 'Untitled'} {...(readOnly ? {} : { hint: 'Double-click or F2 renames' })} />}>
    <span
      className={`lk-node-title ${title ? '' : 'is-empty'}`}
      onDoubleClick={(e) => {
        e.stopPropagation();
        if (readOnly) return;
        cancelled.current = false;
        setDraft(title ?? '');
        setEditing(true);
      }}
    >
      {title || fallback || 'Untitled'}
    </span>
    </Detail>
  );
}

/** One diagram context per page: popover edits rewrite that page's text as one canvas undo step. */
function useDiagramContexts(doc: Y.Doc, nodeId: string, pages: Y.Array<Y.Text> | undefined, diagrams: Map<number, DiagramBlock>[], editable: boolean): DiagramCtx[] {
  const apply = useCallback(
    (pageIndex: number, block: DiagramBlock, order: number, edit: DiagramEdit) => {
      const ytext = pages?.get(pageIndex);
      if (!ytext) return;
      const text = ytext.toString();
      // Re-find the block in the current text, in case it moved since rendering
      const fresh = findDiagramBlocks(text)[order];
      const target = fresh && fresh.kind === block.kind ? fresh : block;
      const next = applyDiagramEdit(text, target, edit);
      if (next === text) return;
      doc.transact(() => applyTextDiff(ytext, next), ORIGIN_CANVAS);
      markStep(edit.op === 'track' ? 'track' : 'diagram');
      if (edit.op === 'track') stateSound(edit.set);
    },
    [doc, pages],
  );
  return useMemo(
    () =>
      diagrams.map((map, pageIndex) => {
        const order = new Map([...map.values()].map((b, i) => [b, i]));
        const before = diagrams.slice(0, pageIndex).reduce((n, m) => n + m.size, 0);
        return {
          diagrams: map,
          editable,
          apply: (block, edit) => apply(pageIndex, block, order.get(block) ?? 0, edit),
          place: (block) => (order.has(block) ? { nodeId, no: before + order.get(block)! + 1 } : undefined),
        } satisfies DiagramCtx;
      }),
    [diagrams, editable, apply, nodeId],
  );
}

/** A header tool: its button, and its row in ⋯ when it doesn't fit. `button` replaces the plain one. */
type HeadTool = { key: string; rank: number; label: string; icon: ReactNode; title?: string; kbd?: string; pressed?: boolean; button?: ReactNode; run?(): void };

/** Room kept for the title before tools move into ⋯: `.lk-node-title`'s least width, 6em of 12 px. */
const TITLE_ROOM = 72;

/**
 * How many tool buttons fit between the title's room and the facts, and the width the header
 * needs for the title's room, ⋯ and the facts (the narrowest a resize may go). Measured whenever either side changes width.
 */
function useToolSlots(head: RefObject<HTMLElement | null>, meta: RefObject<HTMLElement | null>) {
  const [fit, setFit] = useState({ slots: Infinity, need: 0, tight: false });
  const measure = useCallback(() => {
    const h = head.current;
    const m = meta.current;
    if (!h || !m) return;
    const cs = getComputedStyle(h);
    const gap = parseFloat(cs.columnGap) || 0;
    const pad = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
    const slot = (parseFloat(cs.getPropertyValue('--target')) || 24) + 1;
    const inner = h.clientWidth - pad;
    // From the facts themselves: on a row of its own their box is as wide as the row
    const kids = Array.from(m.children) as HTMLElement[];
    const width = kids.reduce((sum, k) => sum + k.offsetWidth, 0) + (parseFloat(getComputedStyle(m).columnGap) || 0) * Math.max(0, kids.length - 1);
    const facts = width ? width + gap : 0;
    // The facts' own row, once the title's room and ⋯ don't fit beside them; then the tools have the first row to themselves
    const tight = !!width && inner < TITLE_ROOM + gap + slot + facts;
    const room = inner - TITLE_ROOM - gap - (tight ? 0 : facts);
    const slots = Math.max(0, Math.floor((room + 1) / slot));
    // A resize sets the whole note's width, its border too
    const frame = (h.parentElement?.offsetWidth ?? h.clientWidth) - h.clientWidth;
    const need = Math.ceil(frame + pad + TITLE_ROOM + gap + slot + facts);
    setFit((f) => (f.slots === slots && f.need === need && f.tight === tight ? f : { slots, need, tight }));
  }, [head, meta]);
  useLayoutEffect(() => {
    const h = head.current;
    const m = meta.current;
    if (!h || !m) return;
    const ro = new ResizeObserver(measure);
    ro.observe(h);
    ro.observe(m);
    return () => ro.disconnect();
  }, [head, meta, measure]);
  // Facts come and go without the box changing size when they have a row of their own
  useLayoutEffect(measure);
  return fit;
}

/** The hover tools: as many as fit, in header order, and the rest in ⋯ (the lowest ranks stay out longest). */
function NoteTools({ tools, slots }: { tools: HeadTool[]; slots: number }) {
  const kept = tools.length <= slots ? tools : [...tools].sort((a, b) => a.rank - b.rank).slice(0, Math.max(0, slots - 1));
  const hidden = tools.filter((t) => !kept.includes(t));
  return (
    <span className="lk-node-tools nodrag">
      {tools
        .filter((t) => kept.includes(t))
        .map((t) => (
          <Fragment key={t.key}>
            {t.button ?? (
              <button title={t.title ?? (t.kbd ? `${t.label} (${t.kbd})` : t.label)} aria-pressed={t.pressed} onClick={t.run}>
                {t.icon}
              </button>
            )}
          </Fragment>
        ))}
      {hidden.length > 0 && <MoreTools tools={hidden} />}
    </span>
  );
}

/** The tools that don't fit; Insert a diagram shows its list in the same menu. */
function MoreTools({ tools }: { tools: HeadTool[] }) {
  const [at, setAt] = useState<{ top: number; right: number }>();
  const menu = useRef<HTMLDivElement>(null);
  const close = () => {
    setAt(undefined);
  };
  const box = usePopover<HTMLSpanElement>(!!at, (open) => !open && close(), menu);
  return (
    <span className="popover-wrap" ref={box}>
      <button
        title="More tools"
        aria-haspopup="menu"
        aria-expanded={!!at}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          if (at) close();
          else setAt({ top: r.bottom + 4, right: window.innerWidth - r.right });
        }}
      >
        <Ellipsis size={14} />
      </button>
      {at &&
        createPortal(
          <div ref={menu} className="popover lk-node-menu" role="menu" style={at} onMouseDown={(e) => e.stopPropagation()}>
            {tools.map((t) => (
                <button
                  key={t.key}
                  className="menu-item"
                  role={t.pressed === undefined ? 'menuitem' : 'menuitemcheckbox'}
                  aria-checked={t.pressed}
                  onClick={() => {
                    close();
                    t.run?.();
                  }}
                >
                  {t.icon}
                  <span>{t.label}</span>
                  {t.kbd && <span className="menu-kbd">{t.kbd}</span>}
                </button>
            ))}
          </div>,
          document.body,
        )}
    </span>
  );
}

/** Comments on a note; the count pulses when it changes while the note shows. */
function CommentBadge({ count, onOpen }: { count: number; onOpen(): void }) {
  const ref = useBump<HTMLButtonElement>(count);
  return (
    <button ref={ref} className="lk-comment-badge" title={`${count} comment${count === 1 ? '' : 's'}`} aria-label={`${count} comment${count === 1 ? '' : 's'}`} onClick={onOpen}>
      <MessageSquare size={12} /> {count}
    </button>
  );
}
