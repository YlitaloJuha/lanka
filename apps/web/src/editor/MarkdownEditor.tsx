import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { completionStatus } from '@codemirror/autocomplete';
import { defaultKeymap, indentWithTab } from '@codemirror/commands';
import { Compartment, EditorState, Prec, type Extension } from '@codemirror/state';
import { EditorView, keymap, placeholder } from '@codemirror/view';
import { yCollab, ySyncFacet, yUndoManagerKeymap } from 'y-codemirror.next';
import type { Awareness } from 'y-protocols/awareness';
import * as Y from 'yjs';
import { ORIGIN_CANVAS, applyTextDiff, quoteOfSource } from '@lanka/core';
import { changeBetween, showEditorMenu } from './word-menu.ts';
import { announce } from '../ui/announce.ts';
import { usePopover } from '../ui/usePopover.ts';
import { takeHeldKeys } from './held-keys.ts';
import { markdownAssist, slashSource, type AssistOptions } from './assist.ts';
import { AssistHint, hintRow, sameRow, type HintRow } from './AssistHint.tsx';
import { FormatBar } from './FormatBar.tsx';
import { imageUploads, pickImages, type UploadImage } from './images.ts';
import { lankaEditor, lankaTokens } from './lanka.ts';
import { highlightAt, livePreview, markdownSyntax, setQuoted, setScope, type QuotedSpan } from './live.ts';
import { Embeds, type EmbedInfo } from './live-widgets.ts';
import { tableEditing, type TableMenuAt, type TableToolsAt } from './tables.ts';
import { TableMenu, TableTools } from './TableMenu.tsx';
import { editorTheme } from './theme.ts';

interface Props {
  /** The note, for keys typed before the editor was there. */
  node?: string;
  ytext: Y.Text;
  /** This person writes here now (holds the note's lock); otherwise the page shows formatted, without a caret. */
  editing: boolean;
  /** Words select with the pointer while the page isn't edited (a viewer's, the one selected note, a focused one); else a press moves the note. */
  selectable?: boolean;
  /** Where the caret starts when editing begins (a click's place); the page's end without one. */
  startAt?(): number | undefined;
  /** A click on the page while it isn't edited, at `pos` in its Markdown. */
  onPress?(pos: number): void;
  /** Writes while the page isn't edited (a task box ticked) are this person's to make. */
  canWrite?: boolean;
  /** What an empty page says while it isn't edited. */
  empty?: string;
  awareness?: Awareness;
  /** The note's own variables, for the `@` picker. */
  variables?: ReadonlyMap<string, number>;
  uploadImage?: UploadImage;
  /** Joins the canvas undo: the session's typing becomes one canvas step; the result leaves it. */
  joinUndo?(origins: unknown[]): () => void;
  /** Called on every text change while editing (keeps the node's lock alive). */
  onActivity?(): void;
  onExit(): void;
  /** The page's number in the note (from 0), for quotes. */
  page?: number;
  /** Where a picture loads from, how the note draws its flowcharts and cards, what its math sees where the page starts,
   *  the words comments quote, and opening a quote's thread. */
  pictureUrl?(url: string): string | undefined;
  renderEmbed?(info: EmbedInfo): ReactNode;
  scope?: ReadonlyMap<string, number>;
  degrees?: boolean;
  quoted?: QuotedSpan[];
  openThread?(thread: string): void;
  /** A link into the project's linked repo: its key, for a chip the note draws. */
  repoRef?(url: string): string | undefined;
}

const NO_SCOPE: ReadonlyMap<string, number> = new Map();
const keys = new WeakMap<HTMLElement, number>();
let nextKey = 0;
const keyOf = (el: HTMLElement) => keys.get(el) ?? (keys.set(el, ++nextKey), nextKey);

/** What a click on these starts instead of editing: links, controls, drawn blocks, task boxes, quoted words. */
const OWN_CLICKS = 'a, button, input, select, textarea, .cm-lk-embed, .cm-lk-taskmark:not(.is-shown), .cm-lk-quoted[data-thread], .cm-lk-link';

/** The format bar: how it opened decides where focus goes. */
interface Bar {
  mode: 'tools' | 'link';
  focus: boolean;
}

/**
 * A note's page: CodeMirror on its Y.Text, drawn formatted (live.ts). Read-only, without a caret, until this person
 * edits it; then it takes keys, with its own undo stack (the canvas's undo gets the whole session as one step), the
 * Markdown assistant (assist.ts) and its format bar. A click on a page that isn't edited says where (`onPress`).
 */
export function MarkdownEditor(props: Props) {
  const { node, ytext, editing, selectable, awareness, renderEmbed, scope, degrees, quoted, empty } = props;
  const [bar, setBar] = useState<Bar>();
  const [version, setVersion] = useState(0);
  const [view, setView] = useState<EditorView>();
  const barEl = useRef<HTMLDivElement>(null);
  const [row, setRow] = useState<HintRow>();
  const [tableTools, setTableTools] = useState<TableToolsAt>();
  const [tableMenu, setTableMenu] = useState<TableMenuAt>();
  const undo = useRef<Y.UndoManager>(undefined);
  const measureHint = useRef<() => void>(undefined);
  const barOpen = useRef(false);
  barOpen.current = !!bar;
  // The editor is the popover's home: Esc and clicks outside put the bar away. Focus in the bar goes back to the words
  // through CodeMirror, which keeps the selection (a bare focus() would put the cursor at the start)
  useEffect(() => {
    measureHint.current?.();
  }, [bar]);
  const host = usePopover<HTMLDivElement>(
    !!bar,
    (open) => {
      if (open) return;
      if (barEl.current?.contains(document.activeElement)) view?.focus();
      setBar(undefined);
    },
    barEl,
  );
  const latest = useRef(props);
  latest.current = props;
  const embeds = useMemo(() => new Embeds(), []);
  const drawn = useSyncExternalStore(embeds.subscribe, embeds.list);
  const canDraw = !!renderEmbed;
  const mode = useMemo(() => new Compartment(), []);
  const sync = useMemo(() => new Compartment(), []);
  const shown = useMemo(() => new Compartment(), []);

  useEffect(() => {
    const p = () => latest.current;
    /** A change while the page isn't edited: straight into its text, as the canvas's own change. */
    const outside = (next: string) => ytext.doc?.transact(() => applyTextDiff(ytext, next), ORIGIN_CANVAS);
    // The bar shows by itself only for a selection made by pointer, once it settles; keys keep it quiet (Alt+F10 asks)
    let pressed = false;
    let keyed = false;
    let settle = 0;
    const offer = () => {
      clearTimeout(settle);
      if (p().editing && !view.state.selection.main.empty && view.hasFocus && !barOpen.current) setBar({ mode: 'tools', focus: false });
    };
    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: ytext.toString(),
        extensions: [
          mode.of(readOnly),
          sync.of(yCollab(ytext, null, { undoManager: false })),
          shown.of(placeholder(p().empty ?? '')),
          markdownSyntax(),
          lankaTokens,
          lankaEditor({ variables: () => p().variables ?? new Map() }, [slashSource(assistOf(ytext, setBar, p))], () => !!p().editing),
          livePreview({
            firstPage: () => p().page === 0,
            pictureUrl: (url) => p().pictureUrl?.(url),
            ...(canDraw ? { embeds } : {}),
            scope: () => p().scope ?? NO_SCOPE,
            degrees: () => !!p().degrees,
            openThread: (thread) => p().openThread?.(thread),
            canWrite: () => !!p().editing || !!p().canWrite,
            write: (next) => outside(next),
            repoRef: (url) => p().repoRef?.(url),
          }),
          tableEditing({ openMenu: setTableMenu, showTools: setTableTools, stopCapturing: () => undo.current?.stopCapturing() }),
          EditorView.lineWrapping,
          EditorView.updateListener.of((u) => {
            if (!p().editing) return;
            if (u.docChanged) p().onActivity?.();
            if (u.docChanged || u.selectionSet || u.focusChanged || u.geometryChanged || u.viewportChanged || completionStatus(u.state) !== completionStatus(u.startState)) measureHint.current?.();
            const empty = u.state.selection.main.empty;
            if (barOpen.current) {
              const typed = u.transactions.some((tr) => tr.isUserEvent('input.type') || tr.isUserEvent('input.paste') || tr.isUserEvent('delete'));
              if (typed || (u.selectionSet && empty && !u.startState.selection.main.empty)) setBar(undefined);
              else if (u.docChanged || u.selectionSet || u.geometryChanged) setVersion((n) => n + 1);
            } else if (u.selectionSet && !empty && !keyed && !pressed) {
              clearTimeout(settle);
              settle = window.setTimeout(offer, 300);
            }
          }),
          // Observers: they see every key and press, even those a keymap takes
          EditorView.domEventObservers({
            pointerdown(e) {
              pressed = e.button === 0;
              keyed = false;
              clearTimeout(settle);
              if (barOpen.current) setBar(undefined);
            },
            keydown() {
              keyed = true;
              clearTimeout(settle);
            },
          }),
          Prec.low(
            EditorView.domEventHandlers({
              // Not edited and not for selecting words: the press is the note's (it moves), and a click starts editing there
              mousedown: () => !p().editing && !p().selectable,
              click(e, v) {
                if (p().editing || e.button !== 0 || e.detail > 1 || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return false;
                if (e.target instanceof Element && e.target.closest(OWN_CLICKS)) return false;
                if (!v.state.selection.main.empty || getSelection()?.isCollapsed === false) return false;
                const pos = v.posAtCoords({ x: e.clientX, y: e.clientY }, false);
                p().onPress?.(pos);
                return true;
              },
              // The canvas's right-click menu, on this selection; Shift keeps the browser's own
              contextmenu(e, v) {
                // Shift, and links, keep the browser's own menu
                if (e.shiftKey || !node || (e.target instanceof Element && e.target.closest('a[href]'))) return false;
                e.preventDefault();
                // Highlighted words right-clicked with nothing selected: the menu's highlight works on them
                const marked = v.state.selection.main.empty && e.target instanceof Element && e.target.closest('.cm-lk-marked') ? highlightAt(v.state, v.posAtDOM(e.target)) : undefined;
                const { from, to } = v.state.selection.main;
                const page = p().page;
                const quote = from < to && page !== undefined ? quoteOfSource(v.state.doc.toString(), from, to, page) : undefined;
                showEditorMenu({
                  x: e.clientX,
                  y: e.clientY,
                  nodeId: node,
                  editing: !!p().editing,
                  words: v.state.sliceDoc(from, to),
                  ...(quote ? { quote } : {}),
                  ...(marked ? { marked } : {}),
                  source: () => ({ text: v.state.doc.toString(), start: v.state.selection.main.from, end: v.state.selection.main.to }),
                  // Edited: one step of the editor's undo; only shown: one of the canvas's
                  put: (next) => {
                    if (p().editing) return v.dispatch({ changes: changeBetween(v.state.doc.toString(), next) });
                    outside(next);
                    // As a page only shown lets go of picked words once they're changed
                    v.dispatch({ selection: { anchor: v.state.selection.main.head } });
                  },
                  cut: () => document.execCommand('cut'),
                  copy: () => document.execCommand('copy'),
                  paste: () => void navigator.clipboard.readText().then((t) => v.dispatch(v.state.replaceSelection(t)), () => announce('Press Cmd or Ctrl and V to paste')),
                  refocus: () => (p().editing ? v.focus() : undefined),
                });
                return true;
              },
            }),
          ),
          editorTheme,
        ],
      }),
    });
    const up = () => {
      if (!pressed) return;
      pressed = false;
      setTimeout(offer);
    };
    window.addEventListener('pointerup', up);
    // The hint beside the cursor's line, measured with the editor's own layout reads
    const hintKey = {};
    measureHint.current = () =>
      view.requestMeasure({ key: hintKey, read: (v) => (latest.current.editing ? hintRow(v, barOpen.current) : undefined), write: (next) => setRow((prev) => (sameRow(prev, next) ? prev : next)) });
    setView(view);
    return () => {
      clearTimeout(settle);
      window.removeEventListener('pointerup', up);
      setView(undefined);
      measureHint.current = undefined;
      view.destroy();
    };
  }, [ytext, node, host, embeds, canDraw, mode, sync, shown]);

  // Editing: keys, the assistant, its own undo joined to the canvas's, the caret where the click was (else at the end)
  useEffect(() => {
    if (!view || !editing) return;
    const p = latest.current;
    const undoManager = new Y.UndoManager(ytext);
    undo.current = undoManager;
    const assist = assistOf(ytext, setBar, () => latest.current);
    // The binding is made again (removed, then added) so its undo tracks its own changes
    view.dispatch({ effects: [sync.reconfigure([]), mode.reconfigure(writing(assist, () => latest.current)), shown.reconfigure(placeholder('Write Markdown…'))] });
    view.dispatch({ effects: sync.reconfigure(yCollab(ytext, awareness ?? null, { undoManager })) });
    const leaveUndo = p.joinUndo?.([view.state.facet(ySyncFacet), undoManager]);
    const end = view.state.doc.length;
    const at = Math.min(p.startAt?.() ?? end, end);
    const early = node ? takeHeldKeys(node) : '';
    view.dispatch(early ? { changes: { from: at, insert: early }, selection: { anchor: at + early.length } } : { selection: { anchor: at }, scrollIntoView: true });
    // A new node stays hidden until React Flow measures it, and hidden elements can't take focus
    let frame = 0;
    let tries = 0;
    const focus = () => {
      view.focus();
      if (!view.hasFocus && tries++ < 20) frame = requestAnimationFrame(focus);
    };
    focus();
    measureHint.current?.();
    return () => {
      cancelAnimationFrame(frame);
      setBar(undefined);
      setRow(undefined);
      setTableTools(undefined);
      setTableMenu(undefined);
      undo.current = undefined;
      undoManager.destroy();
      leaveUndo?.();
      if (awareness?.getLocalState()?.cursor) awareness.setLocalStateField('cursor', null);
      if (view.dom.isConnected) {
        view.dispatch({ effects: [sync.reconfigure([]), mode.reconfigure(readOnly), shown.reconfigure(placeholder(latest.current.empty ?? ''))], selection: { anchor: view.state.selection.main.head } });
        view.dispatch({ effects: sync.reconfigure(yCollab(ytext, null, { undoManager: false })) });
        if (view.hasFocus) view.contentDOM.blur();
      }
    };
  }, [view, editing, ytext, awareness, node, mode, sync, shown]);

  // What the page's math sees, the words comments quote, and an empty page's words come from the note
  useEffect(() => {
    view?.dispatch({ effects: setScope.of(null) });
  }, [view, scope, degrees, props.repoRef]);
  useEffect(() => {
    view?.dispatch({ effects: setQuoted.of(quoted ?? []) });
  }, [view, quoted]);
  useEffect(() => {
    if (view && !editing) view.dispatch({ effects: shown.reconfigure(placeholder(empty ?? '')) });
  }, [view, editing, empty, shown]);

  return (
    <>
      <div ref={host} className={`lk-editor nokey ${editing ? 'is-editing nodrag' : selectable ? 'is-selectable nodrag nopan' : ''}`} />
      {editing && row && view && <AssistHint view={view} row={row} />}
      {editing && tableTools && view && !tableMenu && <TableTools view={view} at={tableTools} openMenu={setTableMenu} />}
      {editing && tableMenu && view && <TableMenu key={`${tableMenu.x}:${tableMenu.y}`} view={view} at={tableMenu} close={() => setTableMenu(undefined)} />}
      {renderEmbed && drawn.map(([el, info]) => createPortal(renderEmbed(info), el, String(keyOf(el))))}
      {editing && bar && view && <FormatBar view={view} mode={bar.mode} focus={bar.focus} version={version} bar={barEl} setMode={(m) => setBar({ mode: m, focus: true })} close={() => setBar(undefined)} />}
    </>
  );
}

/** A page shown, not edited: no caret, no keys; words still select where the page allows it (it takes focus for that, out of the Tab order). */
const readOnly: Extension = [EditorView.editable.of(false), EditorState.readOnly.of(true), EditorView.contentAttributes.of({ tabindex: '-1' })];

/** The Markdown assistant's ties to the page: its format bar, and a picture picked from a file. */
const assistOf = (ytext: Y.Text, setBar: (b: Bar) => void, p: () => Props): AssistOptions => ({
  openBar: (m, focus) => setBar({ mode: m, focus }),
  pickPicture: () => {
    const up = p().uploadImage;
    return up && ((v) => pickImages(v, ytext, up));
  },
});

/** A page being written: keys, the assistant, pictures dropped in (its pickers are on every page: `lankaEditor`). */
function writing(assist: AssistOptions, p: () => Props): Extension {
  return [
    // Esc closes an open suggestion list, else leaves the editor (a pending lookup mustn't swallow it)
    Prec.highest(keymap.of([{ key: 'Escape', run: (v) => completionStatus(v.state) !== 'active' && (p().onExit(), true) }])),
    keymap.of([...yUndoManagerKeymap, ...defaultKeymap, indentWithTab]),
    markdownAssist(assist),
    imageUploads(p().ytext, () => p().uploadImage),
  ];
}
