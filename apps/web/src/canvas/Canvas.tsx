import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useLayoutEffect } from 'react';
import { ArrowLeft } from 'lucide-react';
import {
  Background,
  BackgroundVariant,
  ReactFlow,
  ReactFlowProvider,
  ViewportPortal,
  NodeChangeset,
  getViewportForBounds,
  useReactFlow,
  useViewportStore,
  type NodeChange,
  type NodeTypes,
  type Viewport,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type { HocuspocusProvider } from '@hocuspocus/provider';
import type { Awareness } from 'y-protocols/awareness';
import * as Y from 'yjs';
import {
  GRID,
  MAX_GAP,
  NEW_NOTE_WIDTH,
  addTextNode,
  alignRects,
  createGroup,
  deleteNodes,
  distributeRects,
  focusView,
  dropNodes,
  groupFrame,
  groupsMap,
  metaMap,
  moveNodes,
  nodeDisplayTitle,
  nodePages,
  nodesMap,
  PICTURES,
  addCanvasNode,
  setNodeWidth,
  CANVAS_NODE_HEIGHT,
  CANVAS_NODE_WIDTH,
  type AlignAxis,
  type AppUser,
  type CanvasArea,
  type Overrides,
  type Point,
  type Rect,
  type FocusFit,
  type FocusView,
} from '@lanka/core';
import { useMapSnapshot, useY } from '../collab.ts';
import { MarkdownActionsContext, type MarkdownActions } from '../markdown/actions.ts';
import { presenceUser, type PeerState, type PresenceUser } from '../presence.ts';
import { CanvasContext, RENAME_NODE, type CanvasCtx } from '../editor/canvas-context.ts';
import { api } from '../api.ts';
import { FileNode } from './FileNode.tsx';
import { CanvasNode } from './CanvasNode.tsx';
import { FindBar } from './FindBar.tsx';
import { FrameNode } from './FrameNode.tsx';
import { HistoryPanel } from './HistoryPanel.tsx';
import { LockNotices } from './LockNotices.tsx';
import { CommentsPanel, askCommentFocus } from './CommentsPanel.tsx';
import { CanvasView, FIT_PADDING, ReadingControls, readingOrder, useZoomLimit } from './CanvasView.tsx';
import { InPanel, useShell } from '../shell/context.tsx';
import { NoteDetails } from './NoteDetails.tsx';
import { CanvasFeatures } from './FeaturesWindow.tsx';
import { Spotlight, setSpotlight, useSpotlight } from './spotlight.tsx';
import { MapBlockers, useMapBlockers } from './TaskTrace.tsx';
import type { StatusView } from './EngineeringStatus.tsx';
import { VotesContext, useVotes } from '../tasks/useVotes.ts';
import { ChangeOverlay } from './ChangeOverlay.tsx';
import { CanvasChanges } from './ChangesWindow.tsx';
import { NewShapesContext, useChanges, useNewShapes } from '../markdown/useChanges.ts';
import { CodeContext, useCanvasCode } from '../tasks/useCode.ts';
import { ItemLinksContext, useItemLinksState } from '../tasks/useItemLinks.ts';
import { useComments } from './useComments.ts';
import { WordMenu } from './WordMenu.tsx';
import { useLook } from '../shell/look.ts';
import { patternInk } from '../shell/look-colours.ts';
import { quoteDraft, setOnlySelected } from '../editor/quotes.ts';
import { canvasPng, canvasRegion, download, printImage } from './exportImage.ts';
import { SelectionBar } from './SelectionBar.tsx';
import { motionMs, popIn } from '../motion.ts';
import { asking, setViewArea, useAsking } from '../agents/asks.ts';
import { AreaMark, AreaPicker, areaIn, areaOf } from './AskArea.tsx';
import { TextNode, editorsDrawn, preloadEditor } from './TextNode.tsx';
import { Toolbar } from './Toolbar.tsx';
import { frameId, groupIdOf, isFrameId, type FlowNode, type FrameFlowNode, type TextFlowNode } from './types.ts';
import { useFlowNodes } from './useFlowNodes.ts';
import { movingWith, useDragEase } from './dragEase.ts';
import { searchableText, textRanges } from './find.ts';
import { useCanvasFiles } from './useCanvasFiles.ts';
import { useCanvasKeys } from './useCanvasKeys.ts';
import { useLocks } from './useLocks.ts';
import { holdKeys, takeHeldKeys } from '../editor/held-keys.ts';
import { useLayoutRules } from './useLayoutRules.ts';
import { useLensWay } from './LensBack.tsx';
import { justMoved, lensArrived } from '../markdown/lens.ts';
import { whenDiagramsDrawn } from '../shell/diagramPictures.ts';
import { useUndo } from './useUndo.ts';
import './canvas.css';
import './quotes.css';
import { markStep, noteShown, useShowNote } from '../shell/onboarding.ts';
import { useWheelMode } from '../shell/wheel.ts';
import { showTip } from '../onboarding/Tips.tsx';
import { announce } from '../ui/announce.ts';
import { askConfirm } from '../ui/confirm.tsx';

const EngineeringStatus = lazy(() => import('./EngineeringStatus.tsx'));
const nodeTypes: NodeTypes = { text: TextNode, file: FileNode, frame: FrameNode, canvas: CanvasNode };

const rectOf = (n: TextFlowNode): Rect => ({
  id: n.id,
  x: n.position.x,
  y: n.position.y,
  w: n.measured?.width ?? n.width ?? 0,
  h: n.measured?.height ?? 0,
});

const viewportKey = (canvasId: string) => `lanka.viewport.${canvasId}`;

/** An empty canvas keeps no camera, so whatever is added to it later opens in view. */
function saveViewport(canvasId: string, vp: Viewport | undefined): void {
  try {
    if (vp) localStorage.setItem(viewportKey(canvasId), JSON.stringify(vp));
    else localStorage.removeItem(viewportKey(canvasId));
  } catch {
    // Storage may be off: the canvas fits instead
  }
}

function loadViewport(canvasId: string): Viewport | undefined {
  try {
    const v = JSON.parse(localStorage.getItem(viewportKey(canvasId)) ?? 'null');
    return v && Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.zoom) ? v : undefined;
  } catch {
    return undefined;
  }
}

interface Props {
  canvasId: string;
  doc: Y.Doc;
  awareness?: Awareness;
  /** Carries the lock messages (useLocks). */
  provider?: HocuspocusProvider;
  me: AppUser;
  readOnly?: boolean;
  /** You may write here (removes anyone's pictures in Comments). */
  canManage?: boolean;
  hosted?: boolean;
  canBreakLocks?: boolean;
  peers?: PeerState[];
  /** Node to select and centre once it's on the canvas (search results). */
  focusNode?: string;
  /** Filled in by the canvas: picture exports for the header's Export menu. */
  exportRef?: { current: ((kind: 'png' | 'pdf', title: string) => Promise<void>) | null };
  onFocusedNode?(): void;
  /** For exports and the panel's header. */
  title: string;
}

/** More new notes than this at once (an import): they just appear. */
const MANY_NEW_NOTES = 12;

/** Which page each note was on, per canvas: going into a shape and back finds them as they were. */
const pagesLeft = new Map<string, Record<string, number>>();

/** One list for good: React Flow re-subscribes its key listener when this changes, and a swap during a key press loses that Shift. */
const MULTI_SELECT_KEYS = ['Meta', 'Control', 'Shift'];

const MAX_ZOOM = 4;

export function Canvas(props: Props) {
  return (
    <ReactFlowProvider>
      <CanvasInner {...props} />
    </ReactFlowProvider>
  );
}

/** The pattern behind the notes: each person's own choice (Personalize): its kind, gap and strength. Lines take the softer colour, or they'd crowd the notes. */
function CanvasPattern() {
  const { pattern = 'dots', patternGap = GRID, patternStrength } = useLook();
  if (pattern === 'none') return null;
  const ink = patternStrength === undefined ? undefined : patternInk(patternStrength, 'var(--line-strong)');
  const soft = patternStrength === undefined ? undefined : patternInk(patternStrength, 'var(--line)');
  const gap = patternGap;
  if (pattern === 'lines') return <Background className="lk-pattern-soft" color={soft} variant={BackgroundVariant.Lines} gap={gap} />;
  if (pattern === 'cross') return <Background color={ink} variant={BackgroundVariant.Cross} gap={gap * 2} size={5} />;
  if (pattern === 'graph')
    return (
      <>
        <Background id="lk-graph-minor" className="lk-pattern-soft" color={soft} variant={BackgroundVariant.Lines} gap={gap} />
        <Background id="lk-graph-major" color={ink} variant={BackgroundVariant.Lines} gap={gap * 5} />
      </>
    );
  return <Background color={ink} variant={BackgroundVariant.Dots} gap={gap} size={1.4} />;
}

function CanvasInner({ canvasId, doc, awareness, provider, me, readOnly = false, canManage, hosted, canBreakLocks = true, peers = [], focusNode, onFocusedNode, exportRef, title }: Props) {
  const rf = useReactFlow<FlowNode>();
  const wrapper = useRef<HTMLDivElement>(null);
  /** How long a camera move takes: none while a window covers the page, as d3 animates a pane with no size through NaN. */
  const cameraMs = (ms: number) => (wrapper.current?.clientWidth && wrapper.current.clientHeight ? motionMs(ms) : 0);
  const { nodes, update: setNodes, ref: nodesRef } = useFlowNodes(doc);
  const dragEase = useDragEase(wrapper, nodesRef);
  const [selectedFrame, setSelectedFrame] = useState<string>();
  const [editingId, setEditingState] = useState<string>();
  const [focusId, setFocusId] = useState<string>();
  const [focusMax, setFocusMax] = useState(0);
  const [focusFit, setFocusFit] = useState<FocusFit>(() => (localStorage.getItem('lanka.focusFit') === 'width' ? 'width' : 'page'));
  const focusFitRef = useRef(focusFit);
  focusFitRef.current = focusFit;
  const [pages, setPages] = useState<Record<string, number>>(() => pagesLeft.get(canvasId) ?? {});
  const savedViewport = useRef<Viewport | null>(null);
  const traceOrigin = useRef<Viewport | null>(null);
  const spot = useSpotlight();
  const [statusView, setStatusView] = useState<StatusView>();
  const [reviewTarget, setReviewTarget] = useState<string>();
  const [status, setStatus] = useState<{ id: string; text: string; error?: boolean }[]>([]);
  const [dropping, setDropping] = useState(false);
  // Drags that leave the window (e.g. a screenshot dragged on to another app) send no drop; this clears the overlay
  const dropTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const showDrop = useCallback((on: boolean) => {
    clearTimeout(dropTimer.current);
    setDropping(on);
    if (on) dropTimer.current = setTimeout(() => setDropping(false), 700);
  }, []);
  useEffect(() => {
    const off = () => showDrop(false);
    window.addEventListener('dragend', off);
    window.addEventListener('drop', off);
    return () => {
      window.removeEventListener('dragend', off);
      window.removeEventListener('drop', off);
      clearTimeout(dropTimer.current);
    };
  }, [showDrop]);
  const [find, setFind] = useState<{ query: string; index: number }>();
  // The right panel is about the selected note, or the canvas; its tabs' bodies are portaled from here
  const shell = useShell();
  const { openPanel, closePanel } = shell;
  /** A note the panel was opened for (its History or Comments) while it wasn't the selection; the next selection ends it. */
  const [pinned, setPinned] = useState<{ id: string; with?: string }>();
  const comments = useComments(canvasId, provider);
  const [commentsThread, setCommentsThread] = useState<string>();
  const [commentFocus, setCommentFocus] = useState<number>();
  /** A note's Comments tab shows the canvas's every thread, the note's first. */
  const [allComments, setAllComments] = useState(false);
  // Ask an agent (the Agents panel): its area shows while composing, while picking one, or when an ask shows it
  const ask = useAsking();
  const [markArea, setMarkArea] = useState<CanvasArea>();
  const markTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const showArea = useCallback(
    (area: CanvasArea) => {
      void rf.fitBounds({ x: area.x, y: area.y, width: area.w, height: area.h }, { padding: FIT_PADDING, duration: cameraMs(300) });
      setMarkArea(area);
      clearTimeout(markTimer.current);
      markTimer.current = setTimeout(() => setMarkArea(undefined), 5000);
    },
    [rf],
  );
  const shownArea = (ask.composing && ask.draft?.canvasId === canvasId ? ask.draft.area : undefined) ?? markArea;
  const cancelPick = useCallback(() => asking.cancelPick(), []);

  // One editor per node: opening one asks the server for its lock
  const editingRef = useRef<string>(undefined);
  const pendingEdit = useRef<((keep: boolean) => void) | undefined>(undefined);
  useEffect(() => () => pendingEdit.current?.(false), []);
  const selectRef = useRef<(ids: string[]) => void>(() => {});
  const locks = useLocks(provider, {
    onRevoked(node) {
      if (editingRef.current !== node) return;
      editingRef.current = undefined;
      setEditingState(undefined);
    },
    onGranted(node) {
      if (readOnly) return;
      selectRef.current([node]);
      editingRef.current = node;
      setEditingState(node);
    },
    editing: () => editingRef.current,
  });
  const othersRef = useRef(locks.others);
  othersRef.current = locks.others;
  const canMarkWords = useCallback((id: string) => !readOnly && !othersRef.current.has(id), [readOnly]);
  const { acquire, release, touch } = locks;
  const touchLock = useCallback(
    (node: string) => {
      touch(node);
      markStep('note');
    },
    [touch],
  );
  useEffect(() => {
    markStep('canvas');
    showTip('canvas');
  }, [canvasId]);
  useEffect(() => {
    preloadEditor();
  }, []);
  const setEditing = useCallback(
    (id: string | undefined) => {
      const prev = editingRef.current;
      if (prev === id) return;
      pendingEdit.current?.(false);
      if (prev) release(prev);
      // Leaving the editor: keyboard focus goes back to the note (unless the person clicked elsewhere)
      if (prev && !id) {
        setTimeout(() => {
          const el = document.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(prev)}"]`);
          const now = document.activeElement;
          if (el && (!now || now === document.body || el.contains(now))) el.focus({ preventScroll: true });
        });
      }
      if (readOnly || !id || othersRef.current.has(id)) {
        editingRef.current = undefined;
        setEditingState(undefined);
        if (id && !readOnly) void acquire(id);
        return;
      }
      editingRef.current = id;
      setEditingState(hosted ? undefined : id);
      // A click into a note edits it: it becomes the selection (the editor closes when its note isn't selected)
      selectRef.current([id]);
      // Keep early keys out of a shared note until its editor has been granted the lock.
      const stop = hosted ? holdKeys(id) : undefined;
      const finish = (keep: boolean) => {
        stop?.();
        if (stop && !keep) takeHeldKeys(id);
        pendingEdit.current = undefined;
      };
      pendingEdit.current = finish;
      void acquire(id).then((ok) => {
        if (pendingEdit.current !== finish) return;
        const open = ok && editingRef.current === id;
        finish(open);
        if (editingRef.current !== id) return;
        if (!open) editingRef.current = undefined;
        setEditingState(open ? id : undefined);
      });
    },
    [readOnly, acquire, release, hosted],
  );
  const { manager: undoManager, undo, redo, canUndo, canRedo, joinEditor } = useUndo(doc);
  const groups = groupsMap(doc);
  const meta = metaMap(doc);
  const groupView = useMapSnapshot(groups);
  useY(meta);
  // Every note drawn by its editor, the canvas synced, its diagrams drawn and pictures loaded: overlaps found then are
  // the canvas's own
  const [layoutReady, setLayoutReady] = useState(false);
  const onSettled = useCallback(
    (count: number) => {
      const sid = `settled-${count}-${Date.now()}`;
      const text = `Moved ${count} ${count === 1 ? 'note' : 'notes'} so none overlap. Undo puts them back.`;
      announce(text);
      setStatus((st) => [...st, { id: sid, text }]);
      setTimeout(() => setStatus((st) => st.filter((x) => x.id !== sid)), 6000);
    },
    [],
  );
  const { preview, gliding, place: placeWithRules, begin: beginMove, track: trackMove, end: endMove, moving: movingNow } = useLayoutRules({
    doc,
    nodesRef,
    nodes,
    groupsTick: groupView,
    readOnly,
    ready: layoutReady,
    undo: undoManager,
    onSettled,
  });
  const overrides = (meta.get('overrides') as Overrides | undefined) ?? {};
  const snapOn = overrides.snapToGrid === 'on';
  const degrees = overrides.mathAngleMode === 'degrees';
  const { way: lensWay, inside } = useLensWay(canvasId);

  const initialViewport = useMemo(() => loadViewport(canvasId), [canvasId]);

  // Group frames follow their members' live (local) positions; during a move, the notes they would have after it
  const frames = useMemo<FrameFlowNode[]>(() => {
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const out: FrameFlowNode[] = [];
    groupView.forEach((g, gid) => {
      const members = preview?.members.get(gid) ?? g.memberIDs;
      const rects = members.flatMap((m) => (byId.has(m) ? [{ ...rectOf(byId.get(m)!), ...preview?.pushed.get(m) }] : []));
      // A frame about to be left empty stays where it was, fading, until the move lands
      const leaving = !rects.length && !!preview?.members.has(gid);
      const frame = groupFrame(rects) ?? (leaving ? preview!.before.get(gid) : undefined);
      if (!frame) return;
      out.push({
        id: frameId(gid),
        type: 'frame',
        position: { x: frame.x, y: frame.y },
        width: frame.w,
        height: frame.h,
        // Its size is ours: rebuilt each render, a frame would otherwise wait for a new measurement, which WebKit never
        // sends for an unchanged size, and React Flow's fitView waits for every node to be measured
        measured: { width: frame.w, height: frame.h },
        zIndex: 0,
        selectable: false,
        // Frames stay out of the Tab order: notes are what the keyboard walks
        focusable: false,
        ariaLabel: `Frame: ${g.title || 'Untitled'}`,
        dragHandle: '.lk-frame-label',
        style: { pointerEvents: 'none' },
        data: { groupId: gid, title: g.title, accent: g.accentColorHex || '64748b', ...(preview?.joined === gid ? { latch: true } : {}), ...(leaving ? { leaving: true } : {}) },
      });
    });
    return out;
  }, [nodes, groupView, preview]);

  // ⌘F matches: nodes whose text (any page), title or file name contains the query, in reading order
  const findQuery = find?.query.trim().toLowerCase() ?? '';
  const matches = useMemo(() => {
    if (!findQuery) return [];
    const found = nodes.filter((n) => searchableText(n.data.node).includes(findQuery));
    return found.sort(readingOrder).map((n) => n.id);
  }, [findQuery, nodes]);
  const current = find && matches.length ? matches[((find.index % matches.length) + matches.length) % matches.length] : undefined;

  const allNodes = useMemo<FlowNode[]>(() => {
    // Notes making room glide (`.lk-yield`), at their places in the preview while a move lasts
    const shown = preview?.pushed.size || gliding.size
      ? nodes.map((n) => {
          const at = preview?.pushed.get(n.id);
          return at || gliding.has(n.id) ? { ...n, ...(at ? { position: at } : {}), ...(gliding.has(n.id) ? { className: 'lk-yield' } : {}) } : n;
        })
      : nodes;
    const all: FlowNode[] = [...frames, ...shown];
    if (focusId) return all.map((n) => ({ ...n, className: n.id === focusId ? 'lk-focused' : 'lk-dimmed' }) as FlowNode);
    if (matches.length) {
      const set = new Set(matches);
      return all.map((n) => (set.has(n.id) ? ({ ...n, className: n.id === current ? 'lk-match is-current' : 'lk-match' } as FlowNode) : n));
    }
    return all;
  }, [frames, nodes, focusId, matches, current, preview, gliding]);
  const selected = nodes.filter((n) => n.selected);
  const single = selected.length === 1 && !isFrameId(selected[0]!.id) ? selected[0]!.id : undefined;
  useEffect(() => {
    setOnlySelected(single);
  }, [single]);
  useEffect(
    () => () => {
      setOnlySelected(undefined);
    },
    [],
  );
  // The panel's note: the selected one, else the one it was opened for; a new selection ends that
  const singleRef = useRef(single);
  singleRef.current = single;
  useEffect(() => {
    setPinned((p) => (p && p.with !== single ? undefined : p));
    setAllComments(false);
  }, [single]);
  const openHistory = useCallback(
    (id: string) => {
      setPinned({ id, with: singleRef.current });
      openPanel('history');
    },
    [openPanel],
  );
  const openComments = useCallback(
    (id: string, thread?: string) => {
      setPinned({ id, with: singleRef.current });
      setCommentsThread(thread);
      setCommentFocus(askCommentFocus());
      setAllComments(false);
      openPanel('comments');
    },
    [openPanel],
  );
  const subjectId = [single, pinned?.id].find((id) => id && nodesMap(doc).has(id));
  const subjectNode = subjectId ? nodesMap(doc).get(subjectId) : undefined;
  const subjectTitle = subjectNode ? nodeDisplayTitle(subjectNode) || 'Untitled' : '';
  // A quote waits for its comment while the Comments tab is open
  const commentsOpen = shell.showing('comments');
  useEffect(() => {
    if (!commentsOpen) quoteDraft.clear(canvasId);
  }, [commentsOpen, canvasId]);
  useEffect(
    () => () => {
      quoteDraft.clear(canvasId);
    },
    [canvasId],
  );

  // The editor closes when its node is deselected or gone
  useEffect(() => {
    if (editingId && !nodes.some((n) => n.id === editingId && n.selected)) setEditing(undefined);
  }, [editingId, nodes, setEditing]);

  // --- Changes from React Flow ---

  const moveFrame = useCallback(
    (gid: string, to: { x: number; y: number }) => {
      const g = groups.get(gid);
      if (!g) return;
      setNodes((nds) => {
        const members = new Set(g.memberIDs);
        const frame = groupFrame(nds.filter((n) => members.has(n.id)).map(rectOf));
        if (!frame) return nds;
        const dx = to.x - frame.x;
        const dy = to.y - frame.y;
        if (dx === 0 && dy === 0) return nds;
        return nds.map((n) =>
          members.has(n.id) && !n.selected
            ? { ...n, position: { x: n.position.x + dx, y: n.position.y + dy }, dragging: true }
            : n,
        );
      });
    },
    [groups, setNodes],
  );

  // Arrow keys move selected notes through React Flow without drag events: a move like a drag, landing 300 ms after the
  // last key, one undo step per burst
  const dragActive = useRef(false);
  const keyTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const placesOf = useCallback((ids: Iterable<string>): Point[] => {
    const byId = new Map(nodesRef.current.map((n) => [n.id, n]));
    return [...ids].flatMap((id) => (byId.has(id) ? [{ id, ...byId.get(id)!.position }] : []));
  }, [nodesRef]);
  const saveKeyMoves = useCallback(() => {
    const ids = movingNow();
    if (ids) endMove(() => moveNodes(doc, placesOf(ids)));
  }, [doc, placesOf, movingNow, endMove]);
  const onNodesChange = useCallback(
    (changeset: NodeChangeset<FlowNode>) => {
      const changes = changeset.toArray();
      if (!dragActive.current && !readOnly) {
        const moved = changes.filter((c) => c.type === 'position' && c.position && !c.dragging && !isFrameId(c.id)).map((c) => (c as { id: string }).id);
        if (moved.length) {
          if (!movingNow()) beginMove(moved);
          clearTimeout(keyTimer.current);
          keyTimer.current = setTimeout(saveKeyMoves, 300);
        }
      }
      const textChanges: NodeChange<TextFlowNode>[] = [];
      for (const c of changes) {
        if ('id' in c && isFrameId(c.id)) {
          if (c.type === 'position' && c.position) moveFrame(groupIdOf(c.id), c.position);
        } else textChanges.push(c as NodeChange<TextFlowNode>);
      }
      if (textChanges.length) {
        setNodes((nds) =>
          new NodeChangeset(textChanges).applyTo(nds).map((n) => (n.height !== undefined ? { ...n, height: undefined } : n)),
        );
        if (textChanges.some((c) => c.type === 'select' && c.selected)) setSelectedFrame(undefined);
      }
      // A move previews the rules: the reach holds the moving notes back, the rest make room
      const moving = movingNow();
      if (!moving || !changes.some((c) => c.type === 'position' && c.position)) return;
      const shift = trackMove(changes.flatMap((c) => (c.type === 'position' && c.position && !isFrameId(c.id) ? [c.id] : [])));
      if (shift) setNodes((nds) => nds.map((n) => (moving.has(n.id) ? { ...n, position: { x: n.position.x + shift.x, y: n.position.y + shift.y } } : n)));
    },
    [moveFrame, setNodes, readOnly, saveKeyMoves, movingNow, beginMove, trackMove],
  );

  const onNodeDragStart = useCallback(
    (_e: unknown, node: FlowNode, dragged: FlowNode[], held = true) => {
      dragActive.current = true;
      clearTimeout(keyTimer.current);
      if (movingNow()) saveKeyMoves();
      const moving = movingWith(dragged, nodesRef.current, groups);
      dragEase.begin(moving);
      const frames = dragged.filter((n) => n.type === 'frame').map((n) => groupIdOf(n.id));
      beginMove(moving.filter((id) => !isFrameId(id)), held && node.type !== 'frame' ? node.id : undefined, frames);
    },
    [nodesRef, groups, dragEase, saveKeyMoves, movingNow, beginMove],
  );

  const onNodeDragStop = useCallback(
    (_e: unknown, node: FlowNode) => {
      dragActive.current = false;
      dragEase.end();
      setNodes((nds) => (nds.some((n) => n.dragging) ? nds.map((n) => (n.dragging ? { ...n, dragging: false } : n)) : nds));
      const points = placesOf(movingNow() ?? []);
      endMove(() => (node.type === 'frame' ? moveNodes(doc, points) : dropNodes(doc, points)));
    },
    [doc, setNodes, placesOf, dragEase, movingNow, endMove],
  );

  const onNodesDelete = useCallback(
    (deleted: FlowNode[]) => deleteNodes(doc, deleted.filter((n) => n.type !== 'frame').map((n) => n.id)),
    [doc],
  );

  // --- Commands ---

  const selectOnly = useCallback(
    (ids: string[]) => setNodes((nds) => nds.map((n) => ({ ...n, selected: ids.includes(n.id) }))),
    [setNodes],
  );
  selectRef.current = selectOnly;

  const addAt = useCallback(
    (x: number, y: number) => {
      const p = snapOn ? { x: Math.round(x / GRID) * GRID, y: Math.round(y / GRID) * GRID } : { x, y };
      const id = placeWithRules(() => addTextNode(doc, p.x, p.y));
      selectOnly([id]);
      setEditing(id);
    },
    [doc, snapOn, selectOnly, placeWithRules, setEditing],
  );

  const addAtCenter = () => {
    const box = wrapper.current!.getBoundingClientRect();
    const c = rf.screenToFlowPosition({ x: box.left + box.width / 2, y: box.top + box.height / 2 });
    addAt(c.x - NEW_NOTE_WIDTH / 2, c.y - 60);
  };

  // A canvas note: a new canvas inside this one (its project, visibility and people), shown at the view's centre
  const addCanvasAtCenter = async () => {
    try {
      const made = await api.createCanvas({ inside: canvasId });
      const box = wrapper.current!.getBoundingClientRect();
      const c = rf.screenToFlowPosition({ x: box.left + box.width / 2, y: box.top + box.height / 2 });
      const id = placeWithRules(() => addCanvasNode(doc, made.id, c.x - CANVAS_NODE_WIDTH / 2, c.y - CANVAS_NODE_HEIGHT / 2));
      selectOnly([id]);
      announce(`Added ${made.title} as a canvas note`);
    } catch (e) {
      void askConfirm(`Couldn't add a canvas: ${(e as Error).message}`, { ok: 'OK' });
    }
  };

  const align = (axis: AlignAxis) => placeWithRules(() => moveNodes(doc, alignRects(selected.map(rectOf), axis)), { latch: false });
  const distribute = (horizontal: boolean) => placeWithRules(() => moveNodes(doc, distributeRects(selected.map(rectOf), horizontal)), { latch: false });
  const resizeNode = useCallback((id: string, w: number) => placeWithRules(() => setNodeWidth(doc, id, w)), [doc, placeWithRules]);
  const group = () => {
    const gid = placeWithRules(() => createGroup(doc, selected.map((n) => n.id)));
    if (gid) {
      selectOnly([]);
      setSelectedFrame(gid);
    }
  };

  const setOverride = (patch: Overrides) => meta.set('overrides', { ...overrides, ...patch });
  const toggleSnap = () => setOverride({ snapToGrid: snapOn ? 'off' : 'on' });
  const toggleDegrees = () => setOverride({ mathAngleMode: degrees ? 'radians' : 'degrees' });

  const closeSpotlight = () => {
    setSpotlight(undefined);
    if (spot?.trace && traceOrigin.current) {
      selectOnly([]);
      void rf.setViewport(traceOrigin.current, { duration: cameraMs(350) });
      traceOrigin.current = null;
      wrapper.current?.focus({ preventScroll: true });
    }
  };

  // Show a note: select it and centre it
  const actions = useMemo<MarkdownActions>(
    () => ({
      openNode(id, opts) {
        const n = nodesRef.current.find((x) => x.id === id);
        if (!n) return;
        setEditing(undefined);
        selectOnly([id]);
        const r = rectOf(n);
        // Not rf.fitView: it waits for a node update that may never come
        const box = wrapper.current;
        // A covered page has no size, and a note not measured yet no height: 0 / 0 would make the view NaN
        if (opts?.fit && box?.clientWidth && box.clientHeight && r.w && r.h) void rf.setViewport(getViewportForBounds({ x: r.x, y: r.y, width: r.w, height: r.h }, box.clientWidth, box.clientHeight, Number.EPSILON, Math.max(1, rf.getZoom()), FIT_PADDING), { duration: cameraMs(400) });
        else void rf.setCenter(r.x + r.w / 2, r.y + r.h / 2, { zoom: rf.getZoom(), duration: cameraMs(400) });
      },
      assetUrl: (path) => api.fileUrl(canvasId, path),
      traceTask(nodeId, key, label, trail = [], impact) {
        traceOrigin.current ??= rf.getViewport();
        if (window.matchMedia('(max-width: 980px)').matches) closePanel();
        setEditing(undefined);
        setFind(undefined);
        setFocusId(undefined);
        selectOnly([nodeId]);
        setSpotlight({ nodeId, label, key, trace: trail, impact });
        wrapper.current?.focus({ preventScroll: true });
      },
    }),
    [nodesRef, rf, selectOnly, canvasId, setEditing, closePanel],
  );

  // --- Files and links ---

  const { flash, uploadFiles, uploadImage, addMarkdownFiles, addLink } = useCanvasFiles({ canvasId, doc, readOnly, rf, wrapper, selectOnly, setStatus, place: placeWithRules });

  // Nodes someone else is editing can't be deleted
  const keepLocked = useCallback((ids: string[]) => {
    const kept = ids.filter((id) => othersRef.current.has(id));
    if (kept.length) flash(`${kept.length === 1 ? 'A note someone is editing was' : `${kept.length} notes someone is editing were`} not deleted.`);
    return ids.filter((id) => !othersRef.current.has(id));
  }, [flash]);

  // Picture of everything, or of the selection
  useEffect(() => {
    if (!exportRef) return;
    exportRef.current = async (kind, title) => {
      const all = rf.getNodes();
      const picked = all.filter((n) => n.selected);
      const { url, width, height } = await canvasPng(wrapper.current!, picked.length ? picked : all);
      if (kind === 'png') download(url, `${title}.png`);
      else printImage(url, title, width > height);
    };
    return () => {
      exportRef.current = null;
    };
  }, [exportRef, rf, doc]);

  // --- Find ---

  const centerOn = useCallback(
    (id: string) => {
      const n = nodesRef.current.find((x) => x.id === id);
      if (!n) return;
      const r = rectOf(n);
      void rf.setCenter(r.x + r.w / 2, r.y + Math.min(r.h, 300) / 2, { zoom: Math.max(rf.getZoom(), 0.8), duration: cameraMs(350) });
    },
    [nodesRef, rf],
  );

  const pageOf = useCallback((id: string) => pages[id] ?? 0, [pages]);
  const setPage = useCallback(
    (id: string, index: number) =>
      setPages((p) => {
        const next = { ...p, [id]: index };
        pagesLeft.set(canvasId, next);
        return next;
      }),
    [canvasId],
  );

  // Go to the current match: select it, flip to the page that has the text, centre it
  useEffect(() => {
    if (!current || !findQuery) return;
    const node = nodesRef.current.find((n) => n.id === current)?.data.node;
    const pages = node ? nodePages(node)?.toArray().map((p) => p.toString().toLowerCase()) : undefined;
    const page = pages?.findIndex((p) => p.includes(findQuery)) ?? -1;
    if (page > 0) setPage(current, page);
    else if (page === 0 && (pages?.length ?? 0) > 1) setPage(current, 0);
    selectOnly([current]);
    centerOn(current);
  }, [current, findQuery, nodesRef, setPage, selectOnly, centerOn]);

  // Highlight the matched words in the rendered nodes (CSS Custom Highlight API)
  useEffect(() => {
    const highlights = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights;
    const HighlightCtor = (window as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight;
    if (!highlights || !HighlightCtor) return;
    if (!findQuery || !matches.length) {
      highlights.delete('lk-find');
      highlights.delete('lk-find-current');
      return;
    }
    const frame = requestAnimationFrame(() => {
      const all: Range[] = [];
      const cur: Range[] = [];
      for (const id of matches) {
        const sel = `.react-flow__node[data-id="${CSS.escape(id)}"]`;
        for (const el of wrapper.current?.querySelectorAll(`${sel} .lk-node-head, ${sel} .lk-page, ${sel} .lk-file-body`) ?? [])
          for (const range of textRanges(el, findQuery)) (id === current ? cur : all).push(range);
      }
      highlights.set('lk-find', new HighlightCtor(...all));
      highlights.set('lk-find-current', new HighlightCtor(...cur));
    });
    return () => cancelAnimationFrame(frame);
  });

  useEffect(
    () => () => {
      const highlights = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights;
      highlights?.delete('lk-find');
      highlights?.delete('lk-find-current');
    },
    [],
  );

  const openFind = () => setFind((f) => ({ query: f?.query ?? '', index: 0 }));

  // --- Focus mode ---

  /** The canvas size in screen pixels. */
  const screen = () => {
    const box = wrapper.current?.getBoundingClientRect();
    return { w: box?.width ?? window.innerWidth, h: box?.height ?? window.innerHeight };
  };

  const viewFor = useCallback(
    (id: string): FocusView | undefined => {
      const n = nodesRef.current.find((x) => x.id === id);
      return n ? focusView(rectOf(n), screen(), { fit: focusFitRef.current }) : undefined;
    },
    [nodesRef],
  );

  const enterFocus = useCallback(
    (id: string) => {
      const view = viewFor(id);
      if (!view) return;
      if (!focusId) savedViewport.current = rf.getViewport();
      setFocusId(id);
      setFocusMax(view.maxHeight);
      selectOnly([id]);
      void rf.setViewport({ x: view.x, y: view.y, zoom: view.zoom }, { duration: cameraMs(450) });
    },
    [focusId, rf, selectOnly, viewFor],
  );

  const toggleFocusFit = useCallback(() => {
    const fit: FocusFit = focusFitRef.current === 'width' ? 'page' : 'width';
    focusFitRef.current = fit;
    setFocusFit(fit);
    localStorage.setItem('lanka.focusFit', fit);
    const view = focusId && viewFor(focusId);
    if (!view) return;
    setFocusMax(view.maxHeight);
    void rf.setViewport({ x: view.x, y: view.y, zoom: view.zoom }, { duration: cameraMs(300) });
  }, [focusId, rf, viewFor]);

  const exitFocus = useCallback(() => {
    if (!focusId) return;
    setFocusId(undefined);
    setEditing(undefined);
    if (savedViewport.current) void rf.setViewport(savedViewport.current, { duration: cameraMs(400) });
    savedViewport.current = null;
  }, [focusId, rf, setEditing]);

  // Refit on window resize; leave focus if the node goes away
  useEffect(() => {
    if (!focusId) return;
    if (!nodes.some((n) => n.id === focusId)) {
      exitFocus();
      return;
    }
    const el = wrapper.current;
    if (!el) return;
    const refit = (duration?: number) => {
      const view = viewFor(focusId);
      if (!view) return;
      setFocusMax(view.maxHeight);
      void rf.setViewport({ x: view.x, y: view.y, zoom: view.zoom }, { duration });
    };
    // The window resized, or the panel opened, closed or resized beside the canvas: refit only when the note no
    // longer fits, so a window opening or closing doesn't move what you're reading
    const ro = new ResizeObserver(() => {
      const n = rf.getNode(focusId);
      const vp = rf.getViewport();
      const left = (n?.position.x ?? 0) * vp.zoom + vp.x;
      const width = (n?.measured?.width ?? n?.width ?? 0) * vp.zoom;
      if (n && width && left >= 0 && left + width <= el.clientWidth) return;
      refit(cameraMs(200));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [focusId, nodes, exitFocus, viewFor, rf]);

  // --- Keyboard ---

  useCanvasKeys({
    rf,
    nodes,
    readOnly,
    focusId,
    findOpen: !!find,
    openFind: () => openFind(),
    closeFind: () => setFind(undefined),
    closeSpotlight: () => {
      if (!spot) setStatusView(undefined);
      closeSpotlight();
    },
    enterFocus,
    exitFocus,
    toggleFocusFit,
    undo,
    redo,
    selectOnly,
    setEditing,
    clearFrame: () => setSelectedFrame(undefined),
  });

  // The composer asks about what the canvas shows unless an area is picked
  useEffect(() => {
    const get = () => {
      const r = wrapper.current?.querySelector('.react-flow')?.getBoundingClientRect();
      return r ? areaIn(rf, r) : { x: 0, y: 0, w: 0, h: 0, nodeIds: [] };
    };
    const shown = () => {
      const r = wrapper.current?.querySelector('.react-flow')?.getBoundingClientRect();
      return !!r && r.width > 0 && r.height > 0;
    };
    const draw = (area: CanvasArea) => (shown() ? canvasRegion(wrapper.current!, area, PICTURES.longEdge) : Promise.reject(new Error('Show the canvas to draw it')));
    setViewArea({ canvasId, get, shown, draw });
    return () => setViewArea(undefined);
  }, [canvasId, rf]);

  // An ask's area, asked for from the Agents panel, once the notes are laid out
  const laidOut = nodes.every((n) => n.measured);
  const hasNotes = nodes.length > 0;
  // A note that appears while the canvas is open settles in, whoever made it: nothing animates as a canvas opens
  const notesSeen = useRef<Set<string> | undefined>(undefined);
  useLayoutEffect(() => {
    if (!laidOut || !provider?.isSynced) return;
    const seen = notesSeen.current;
    if (!seen) {
      // Synced, but the notes may not have reached the page yet
      if (nodes.length < nodesMap(doc).size) return;
      notesSeen.current = new Set(nodes.map((n) => n.id));
      return;
    }
    const fresh = nodes.filter((n) => !seen.has(n.id));
    for (const n of fresh) seen.add(n.id);
    if (!fresh.length || fresh.length > MANY_NEW_NOTES) return;
    for (const n of fresh) popIn(document.querySelector(`.react-flow__node[data-id="${CSS.escape(n.id)}"] > *`));
  }, [nodes, laidOut, provider, doc]);
  useEffect(() => {
    if (nodesMap(doc).size ? hasNotes && laidOut : true) void whenDiagramsDrawn(500).then(() => lensArrived(canvasId));
  }, [hasNotes, laidOut, canvasId, doc]);
  const synced = !!provider?.isSynced;
  const minZoom = useZoomLimit(allNodes, (synced || layoutReady || !provider) && laidOut && nodes.length >= nodesMap(doc).size, !!preview || !!focusId || !!spot?.trace);
  useEffect(() => {
    if (layoutReady || !synced || !laidOut || nodes.length < nodesMap(doc).size) return;
    let live = true;
    void editorsDrawn(wrapper.current, 3000, () => live)
      .then(() => live ? Promise.all([whenDiagramsDrawn(900), picturesLoaded(wrapper.current, 2000)]) : undefined)
      .then(() => live ? sizesMeasured(wrapper.current, () => nodesRef.current, 600) : undefined)
      .then(() => live && setLayoutReady(true));
    return () => {
      live = false;
    };
  }, [layoutReady, synced, laidOut, nodes, nodesRef, doc]);
  useEffect(() => {
    if (!ask.show || ask.show.canvasId !== canvasId || !laidOut) return;
    const area = ask.show.area;
    const timer = setTimeout(() => {
      showArea(area);
      asking.shown();
    }, 100);
    return () => clearTimeout(timer);
  }, [ask.show, canvasId, laidOut, showArea]);

  // Note heights as drawn here, for agents and the server's placement (editors): all once laid out, then changes ≥ 8 px,
  // at most once a second
  const sentHeights = useRef<Map<string, number>>(undefined);
  const heightTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Each (re)connect sends the full set again; reports before the socket syncs would be lost
  const [heightsSync, setHeightsSync] = useState(0);
  useEffect(() => {
    if (!provider) return;
    const synced = () => {
      sentHeights.current = undefined;
      setHeightsSync((n) => n + 1);
    };
    provider.on('synced', synced);
    return () => void provider.off('synced', synced);
  }, [provider]);
  useEffect(() => {
    if (readOnly || !provider?.isSynced || !laidOut || heightTimer.current) return;
    heightTimer.current = setTimeout(() => {
      heightTimer.current = undefined;
      if (!provider.isSynced) return;
      const prev = sentHeights.current;
      const h: Record<string, number> = {};
      for (const n of nodesRef.current) {
        const v = n.type === 'text' && n.measured?.height ? Math.round(n.measured.height) : 0;
        if (v && (!prev || Math.abs((prev.get(n.id) ?? -100) - v) >= 8)) h[n.id] = v;
      }
      if (prev && !Object.keys(h).length) return;
      provider.sendStateless(JSON.stringify({ t: 'heights', h, ...(prev ? {} : { all: true }) }));
      const next = new Map(prev);
      for (const [id, v] of Object.entries(h)) next.set(id, v);
      sentHeights.current = next;
    }, 1000);
  }, [nodes, laidOut, readOnly, provider, heightsSync, nodesRef]);
  useEffect(
    () => () => {
      clearTimeout(heightTimer.current);
      heightTimer.current = undefined;
    },
    [],
  );

  const wheel = useWheelMode();

  // "Show me" (Getting started, My tasks): the note with that title or id, in view and spotlit
  const showing = useShowNote();
  useEffect(() => {
    if (!showing || showing.canvasId !== canvasId || !nodes.length) return;
    if (!laidOut) return;
    noteShown();
    const n =
      'nodeId' in showing
        ? nodes.find((x) => x.id === showing.nodeId)
        : nodes.find((x) => x.type === 'text' && String((x.data.node.get('text') as { title?: unknown } | undefined)?.title ?? '').trim() === showing.title);
    if (!n) return;
    if ('review' in showing && showing.review) {
      actions.openNode(n.id, { fit: true });
      setReviewTarget(n.id);
      setStatusView('checks');
      return;
    }
    if ('page' in showing && showing.page) setPage(n.id, showing.page);
    const label = ('nodeId' in showing ? showing.label : showing.title) || nodeDisplayTitle(n.data.node) || 'Untitled';
    if ('nodeId' in showing && showing.trace && showing.itemKey !== undefined) return actions.traceTask?.(n.id, showing.itemKey, label, showing.trace, showing.impact);
    actions.openNode(n.id, { fit: true });
    setSpotlight({ nodeId: n.id, ...('nodeId' in showing ? { shape: showing.shape, key: showing.itemKey } : {}), label });
    if ('thread' in showing && showing.thread) openComments(n.id, showing.thread);
  }, [showing, canvasId, laidOut, nodes, actions, openComments, setPage]);

  // The spotlit note stays in view when a window opens beside the canvas
  useEffect(() => {
    if (!spot?.trace) traceOrigin.current = null;
    if (spot?.trace && (single !== spot.nodeId || editingId || focusId)) setSpotlight(undefined);
  }, [spot, single, editingId, focusId]);
  useEffect(() => {
    const id = spot?.nodeId;
    const el = wrapper.current;
    if (!id || !el || spot?.trace) return;
    const ro = new ResizeObserver(() => {
      const n = nodesRef.current.find((x) => x.id === id);
      if (!n) return;
      const vp = rf.getViewport();
      const r = rectOf(n);
      const left = r.x * vp.zoom + vp.x;
      if (!el.clientWidth || !el.clientHeight || !r.w || !r.h) return;
      if (left >= 0 && left + r.w * vp.zoom <= el.clientWidth) return;
      void rf.setViewport(getViewportForBounds({ x: r.x, y: r.y, width: r.w, height: r.h }, el.clientWidth, el.clientHeight, Number.EPSILON, Math.max(1, vp.zoom), FIT_PADDING), { duration: cameraMs(200) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [spot?.nodeId, spot?.trace, rf, nodesRef]);

  // Open a node from a link (search result, notification) once it's laid out, zoomed so it reads
  useEffect(() => {
    if (!focusNode) return;
    const n = nodes.find((x) => x.id === focusNode);
    if (!n?.measured) return;
    actions.openNode(focusNode, { fit: true });
    onFocusedNode?.();
  }, [focusNode, nodes, actions, onFocusedNode]);

  // Presence: publish my pointer (flow coordinates)
  const pointerFrame = useRef(0);
  const publishPointer = (e: React.MouseEvent | null) => {
    if (!awareness) return;
    cancelAnimationFrame(pointerFrame.current);
    if (!e) return awareness.setLocalStateField('pointer', null);
    const { clientX, clientY } = e;
    pointerFrame.current = requestAnimationFrame(() => awareness.setLocalStateField('pointer', rf.screenToFlowPosition({ x: clientX, y: clientY })));
  };
  const editors = useMemo(() => {
    const m = new Map<string, PresenceUser[]>();
    for (const l of locks.others.values()) m.set(l.node, [presenceUser({ id: l.userId, name: l.userId === me.id ? 'You, in another tab' : l.name })]);
    return m;
  }, [locks.others, me.id]);

  const votes = useVotes(canvasId, provider);
  const changes = useChanges(canvasId);
  const newShapes = useNewShapes(canvasId, doc, changes, me.id);
  const code = useCanvasCode(canvasId, doc, !!shell.ctx.project?.repo);
  const itemLinks = useItemLinksState(canvasId, doc, shell.ctx.project?.id);
  const showBlockers = !statusView && !spot && !focusId && !editingId && !find && !selected.length && !selectedFrame && ask.picking !== canvasId;
  const blockers = useMapBlockers(showBlockers ? itemLinks : undefined);
  const ctx = useMemo<CanvasCtx>(
    () => ({
      canvasId,
      me: { id: me.id, name: me.name },
      doc,
      awareness,
      selectFrame: setSelectedFrame,
      selectedFrame,
      editingId,
      setEditing,
      degrees,
      readOnly,
      editors,
      focus: focusId ? { id: focusId, maxHeight: focusMax, fit: focusFit } : undefined,
      enterFocus,
      exitFocus,
      toggleFocusFit,
      pageOf,
      setPage,
      uploadImage,
      joinUndo: joinEditor,
      touchLock,
      openHistory,
      commentCounts: comments.counts,
      quotes: comments.quotes,
      openComments,
      resizeNode,
    }),
    [resizeNode, canvasId, me.id, me.name, doc, awareness, selectedFrame, editingId, setEditing, degrees, readOnly, editors, focusId, focusMax, focusFit, enterFocus, exitFocus, toggleFocusFit, pageOf, setPage, uploadImage, joinEditor, touchLock, openHistory, comments.counts, comments.quotes, openComments],
  );

  // --- The right panel's tabs ---

  const toCanvas = () => {
    setPinned(undefined);
    selectOnly([]);
  };
  const noteHead = (
    <>
      <button
        type="button"
        className="icon panel-back"
        title="Back to the canvas (Esc on the canvas)"
        aria-label="Back to the canvas"
        onClick={toCanvas}
      >
        <ArrowLeft size={14} />
      </button>
      <span className="panel-subject-text">{subjectTitle}</span>
    </>
  );
  const openThreads = comments.threads.filter((t) => !t.resolvedAt);
  const forYou = openThreads.filter((t) => t.comments.some((c) => !c.deleted && c.text.includes(`(user:${me.id})`))).length;
  const commentsHint = openThreads.length ? `${openThreads.length} open ${openThreads.length === 1 ? 'thread' : 'threads'}${forYou ? `, ${forYou} for you` : ''}` : 'No open threads';
  const canvasHead = <span className="panel-subject-text">{title || 'Untitled'}</span>;
  const commentsPanel = (focus: string | undefined) => (
    <CommentsPanel
      key={focus ?? 'all'}
      canvasId={canvasId}
      doc={doc}
      threads={comments.threads}
      focusNode={focus}
      thread={commentsThread}
      selected={subjectId}
      focusKey={commentFocus}
      me={me}
      readOnly={readOnly}
      canManage={canManage}
      reload={comments.reload}
      openNode={actions.openNode}
      onShowArea={showArea}
    />
  );

  const readNote = (id: string) => {
    setEditing(undefined);
    setFind(undefined);
    enterFocus(id);
    wrapper.current?.focus({ preventScroll: true });
  };
  const toggleStatus = () => {
    if (!statusView) {
      closeSpotlight();
      setEditing(undefined);
      setFind(undefined);
      setSelectedFrame(undefined);
      selectOnly([]);
    }
    setStatusView(statusView ? undefined : 'progress');
    wrapper.current?.focus({ preventScroll: true });
  };
  return (
    <CanvasContext.Provider value={ctx}>
      <VotesContext.Provider value={votes}>
      <NewShapesContext.Provider value={newShapes}>
      <CodeContext.Provider value={code}>
      <ItemLinksContext.Provider value={itemLinks}>
      <MarkdownActionsContext.Provider value={actions}>
      <div
        className={`lk-canvas ${focusId ? 'is-focus' : ''} ${dropping ? 'is-dropping' : ''} ${inside ? 'is-inside' : ''}`}
        ref={wrapper}
        tabIndex={-1}
        onDragOver={(e) => {
          if (readOnly || !e.dataTransfer.types.some((t) => t === 'Files' || t === 'text/uri-list')) return;
          // Images dropped into an open editor go into the note (editor/images.ts)
          const intoNote =
            e.target instanceof Element && !!e.target.closest('.lk-editor') && [...e.dataTransfer.items].every((i) => i.kind === 'file' && i.type.startsWith('image/'));
          if (focusId && !intoNote) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
          showDrop(!intoNote);
        }}
        onDragLeave={(e) => (!e.relatedTarget || !e.currentTarget.contains(e.relatedTarget as Node)) && showDrop(false)}
        onDrop={(e) => {
          showDrop(false);
          if (readOnly || focusId) return;
          const at = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
          const files = [...e.dataTransfer.files];
          const uri = e.dataTransfer.getData('text/uri-list').split('\n').find((l) => l && !l.startsWith('#'));
          if (files.length || uri) e.preventDefault();
          const notes = files.filter((f) => /\.(md|markdown|txt)$/i.test(f.name));
          if (notes.length) void addMarkdownFiles(notes, files.filter((f) => !notes.includes(f)), at);
          else if (files.length) uploadFiles(files, at);
          else if (uri) addLink(uri, at);
        }}
        onMouseMove={publishPointer}
        onMouseLeave={() => publishPointer(null)}
        onDoubleClick={(e) => {
          if (readOnly || focusId || justMoved() || !(e.target as HTMLElement).classList.contains('react-flow__pane')) return;
          const p = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
          addAt(p.x, p.y);
        }}
      >
        {nodes.length > 0 && <ReadingControls title={title} nodes={nodes} groups={groups} selected={single} focused={focusId} read={readNote}
          status={!!statusView} toggleStatus={toggleStatus} back={() => {
          exitFocus();
          wrapper.current?.focus({ preventScroll: true });
        }} />}
        {statusView && !focusId && !spot && !editingId && !find && ask.picking !== canvasId && nodes.length > 0 && (
          <Suspense fallback={null}>
            <EngineeringStatus nodes={nodes} view={statusView} change={setStatusView} trace={actions.traceTask!} review={readNote} close={toggleStatus}
              reviewing={reviewTarget} setReviewing={setReviewTarget} />
          </Suspense>
        )}
        {!focusId && (!statusView || !nodes.length) && <Toolbar
          {...(lensWay ? { way: lensWay } : {})}
          readOnly={readOnly}
          onAdd={addAtCenter}
          onAddCanvas={() => void addCanvasAtCenter()}
          canUndo={canUndo}
          canRedo={canRedo}
          onUndo={undo}
          onRedo={redo}
        />}
        <ReactFlow<FlowNode>
          nodes={allNodes}
          nodeTypes={nodeTypes}
          onNodesChange={onNodesChange}
          onNodeDragStart={onNodeDragStart}
          onSelectionDragStart={(e, dragged) => dragged[0] && onNodeDragStart(e, dragged[0], dragged, false)}
          onSelectionDragStop={(e, dragged) => dragged[0] && onNodeDragStop(e, dragged[0])}
          onNodeDragStop={onNodeDragStop}
          onNodesDelete={onNodesDelete}
          onBeforeDelete={async ({ nodes: del, edges }) => {
            const ok = new Set(keepLocked(del.map((n) => n.id)));
            return { nodes: del.filter((n) => ok.has(n.id)), edges };
          }}
          nodesDraggable={!readOnly && !focusId}
          onPaneClick={() => {
            closeSpotlight();
            setSelectedFrame(undefined);
            setEditing(undefined);
            if (focusId) exitFocus();
          }}
          onMoveEnd={(_e, vp) => { if (!focusId && !traceOrigin.current) saveViewport(canvasId, nodesRef.current.length ? vp : undefined); }}
          defaultViewport={initialViewport}
          fitView={!initialViewport}
          fitViewOptions={{ minZoom: Number.EPSILON, maxZoom: 1, padding: FIT_PADDING }}
          minZoom={minZoom}
          maxZoom={MAX_ZOOM}
          snapToGrid={snapOn}
          snapGrid={[GRID, GRID]}
          panOnScroll={!focusId && wheel === 'pan'}
          panOnDrag={focusId ? false : [1, 2]}
          zoomOnScroll={!focusId && wheel === 'zoom'}
          zoomOnPinch={!focusId}
          selectionOnDrag={!focusId}
          zoomOnDoubleClick={false}
          elevateNodesOnSelect={false}
          nodesConnectable={false}
          deleteKeyCode={null}
          multiSelectionKeyCode={MULTI_SELECT_KEYS}
        >
          <CanvasPattern />
          <ViewportPortal>
            {peers.map((p) => p.pointer && <PeerPointer key={p.clientId} user={p.user} x={p.pointer.x} y={p.pointer.y} />)}
            {shownArea && <AreaMark area={shownArea} />}
            {preview?.held && <div className="lk-reach" aria-hidden style={{ transform: `translate(${preview.held.x}px, ${preview.held.y}px)`, width: preview.held.w, height: preview.held.h, borderRadius: MAX_GAP }} />}
            <ChangeOverlay changes={changes} canvasId={canvasId} readOnly={readOnly} nodes={allNodes} blockers={blockers} showTags={!statusView && !focusId} />
            {blockers.size > 0 && <MapBlockers nodes={nodes} blocked={blockers} />}
          </ViewportPortal>
        </ReactFlow>
        {ask.picking === canvasId && <AreaPicker onPick={(area) => asking.picked(canvasId, area)} onCancel={cancelPick} />}
        {find && (
          <FindBar
            query={find.query}
            onQuery={(q) => setFind({ query: q, index: 0 })}
            index={matches.length ? ((find.index % matches.length) + matches.length) % matches.length : 0}
            count={matches.length}
            onStep={(d) => setFind((f) => f && { ...f, index: f.index + d })}
            onClose={() => setFind(undefined)}
          />
        )}
        {subjectId ? (
          <>
            <InPanel tab="details" subject={noteHead}>
              <NoteDetails doc={doc} id={subjectId} readOnly={readOnly} />
            </InPanel>
            <InPanel
              tab="comments"
              hint={commentsHint}
              subject={noteHead}
              actions={
                <button className="btn small ghost" aria-pressed={allComments} onClick={() => (setAllComments((a) => !a), setCommentsThread(undefined))}>
                  {allComments ? 'Only this note' : 'Show all'}
                </button>
              }
            >
              <div className="lk-panel lk-in-panel nowheel">{commentsPanel(allComments ? undefined : subjectId)}</div>
            </InPanel>
            <InPanel tab="history" subject={noteHead}>
              <div className="lk-panel lk-in-panel nowheel">
                <HistoryPanel
                  key={subjectId}
                  canvasId={canvasId}
                  nodeId={subjectId}
                  title={subjectTitle}
                  canRestore={!readOnly && !locks.others.has(subjectId)}
                  refreshKey={`${locks.others.get(subjectId)?.socketId ?? ''}:${editingId === subjectId}`}
                  since={changes.data?.since ? changes.since : undefined}
                />
              </div>
            </InPanel>
          </>
        ) : (
          <>
            <InPanel tab="comments" hint={commentsHint} subject={canvasHead}>
              <div className="lk-panel lk-in-panel nowheel">{commentsPanel(undefined)}</div>
            </InPanel>
          </>
        )}
        <CanvasFeatures doc={doc} canvasId={canvasId} me={me} readOnly={readOnly} openNode={actions.openNode} subject={subjectId ? undefined : canvasHead} />
        <Spotlight nodes={nodes} close={closeSpotlight} />
        <WordMenu canvasId={canvasId} openComments={openComments} canEdit={canMarkWords} />
        <CanvasChanges changes={changes} doc={doc} canvasId={canvasId} provider={provider} me={me} readOnly={readOnly} openNode={actions.openNode} openHistory={openHistory} subject={subjectId ? undefined : canvasHead} onCanvas={toCanvas} />
        <CanvasView
          snapOn={snapOn}
          onToggleSnap={toggleSnap}
          degrees={degrees}
          onToggleDegrees={toggleDegrees}
          readOnly={readOnly}
        />
        <LockNotices locks={locks} admin={!readOnly && canBreakLocks} titleOf={(id) => { const n = nodesMap(doc).get(id); return (n && nodeDisplayTitle(n)) || 'Untitled'; }} />
        {status.length > 0 && (
          <div className="lk-status">
            {status.map((s) => (
              <span key={s.id} className={s.error ? 'is-error' : ''} title={s.error ? 'Click to dismiss' : undefined} onClick={() => s.error && setStatus((all) => all.filter((x) => x.id !== s.id))}>
                {s.text}
              </span>
            ))}
          </div>
        )}
        {selected.length > 0 && !readOnly && !focusId && !spot?.trace && (
          <SelectionBar
            count={selected.length}
            movable={selected.length}
            onAlign={align}
            onDistribute={distribute}
            onGroup={group}
            onAsk={() => asking.about(canvasId, areaOf(selected))}
            onDelete={() => deleteNodes(doc, keepLocked(selected.map((n) => n.id)))}
            onClear={() => selectOnly([])}
            trackIds={selected.filter((n) => n.type === 'text' || n.type === 'file').map((n) => n.id)}
            {...(selected.length === 1 && selected[0]!.type === 'text'
              ? { onEdit: () => setEditing(selected[0]!.id), onRename: () => window.dispatchEvent(new CustomEvent(RENAME_NODE, { detail: selected[0]!.id })) }
              : {})}
          />
        )}
      </div>
      </MarkdownActionsContext.Provider>
      </ItemLinksContext.Provider>
      </CodeContext.Provider>
      </NewShapesContext.Provider>
      </VotesContext.Provider>
    </CanvasContext.Provider>
  );
}


/** Another person's pointer, kept the same size at any zoom. */
function PeerPointer({ user, x, y }: { user: PresenceUser; x: number; y: number }) {
  const zoom = useViewportStore((s) => s.transform[2]);
  return (
    <div className="lk-peer" style={{ transform: `translate(${x}px, ${y}px) scale(${1 / zoom})`, color: user.color }}>
      <svg width="18" height="18" viewBox="0 0 18 18">
        <path d="M2 2l5 14 2.2-5.8L15 8z" fill="currentColor" stroke="white" strokeWidth="1.2" strokeLinejoin="round" />
      </svg>
      <span className="lk-peer-name" style={{ background: user.color }}>
        {user.name}
      </span>
    </div>
  );
}

/** Once React Flow has measured every note as drawn (a picture that just loaded grows its note a frame before), at
 *  most `ms` later. */
async function sizesMeasured(root: HTMLElement | null, nodes: () => { id: string; measured?: { height?: number } }[], ms: number) {
  const end = Date.now() + ms;
  const behind = () =>
    nodes().some((n) => {
      const el = root?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(n.id)}"]`);
      return !!el && Math.abs(el.offsetHeight - (n.measured?.height ?? 0)) > 1;
    });
  while (behind() && Date.now() < end) await new Promise((r) => setTimeout(r, 16));
}

/** Once the pictures in `root` have loaded (or failed), at most `ms` later: notes are their full height then. */
function picturesLoaded(root: HTMLElement | null, ms: number): Promise<void> {
  const waiting = [...(root?.querySelectorAll('img') ?? [])].filter((img) => !img.complete);
  if (!waiting.length) return Promise.resolve();
  return new Promise((done) => {
    const timer = setTimeout(done, ms);
    const settled = (img: HTMLImageElement) =>
      new Promise((ok) => {
        img.addEventListener('load', ok, { once: true });
        img.addEventListener('error', ok, { once: true });
      });
    void Promise.all(waiting.map(settled)).then(() => {
      clearTimeout(timer);
      done();
    });
  });
}

/** Lower-cased text a node can be found by. */
