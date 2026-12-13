// Canvas keys: undo, select all, delete, edit, rename, state (S), Esc, focus mode and ⌘F. They act only with focus on the canvas.

import { useEffect } from 'react';
import type { ReactFlowInstance } from '@xyflow/react';
import { RENAME_NODE, TRACK_NODE } from '../editor/canvas-context.ts';
import type { FlowNode, TextFlowNode } from './types.ts';
import { dialogOpen } from '../ui/Modal.tsx';

export const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName));

/** Canvas keys act only with focus on the canvas (or nowhere): not in dialogs, panels, the sidebar or the dock. */
export const onCanvas = (t: EventTarget | null) =>
  !dialogOpen() && (t === document.body || (t instanceof Element && !!t.closest('.lk-canvas') && !t.closest('dialog, .lk-panel')));

export interface CanvasKeys {
  rf: Pick<ReactFlowInstance<FlowNode>, 'getNodes' | 'getEdges' | 'deleteElements'>;
  nodes: TextFlowNode[];
  readOnly: boolean;
  focusId?: string;
  findOpen: boolean;
  openFind(): void;
  closeFind(): void;
  closeSpotlight(): void;
  enterFocus(id: string): void;
  exitFocus(): void;
  toggleFocusFit(): void;
  undo(): void;
  redo(): void;
  selectOnly(ids: string[]): void;
  setEditing(id: string | undefined): void;
  clearFrame(): void;
}

/** Listens on the window; re-subscribes every render, so the handler always sees the latest state. */
export function useCanvasKeys(k: CanvasKeys) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      if (dialogOpen()) return;
      if (mod && key === 'f' && !e.shiftKey) {
        e.preventDefault();
        if (k.focusId) k.exitFocus();
        k.openFind();
        return;
      }
      if (isTyping(e.target) || !onCanvas(e.target)) return;
      if (k.readOnly && (e.key === 'Enter' || e.key === 'Backspace' || e.key === 'Delete')) return;
      if (mod && key === 'z') {
        e.preventDefault();
        if (e.shiftKey) k.redo();
        else k.undo();
      } else if (mod && key === 'y') {
        e.preventDefault();
        k.redo();
      } else if (mod && key === 'a') {
        e.preventDefault();
        k.selectOnly(k.nodes.map((n) => n.id));
      } else if ((e.key === 'Backspace' || e.key === 'Delete') && !mod) {
        const sel = k.rf.getNodes().filter((n) => n.selected);
        const edges = k.rf.getEdges().filter((x) => x.selected);
        if (sel.length || edges.length) {
          e.preventDefault();
          void k.rf.deleteElements({ nodes: sel, edges });
        }
      } else if (e.key === 'Enter' && !mod && !(e.target instanceof Element && e.target.closest('button, a'))) {
        const sel = k.nodes.filter((n) => n.selected && n.type !== 'canvas');
        if (sel.length === 1) {
          e.preventDefault();
          k.setEditing(sel[0]!.id);
        }
      } else if (e.key === 'Escape') {
        if (k.findOpen) return k.closeFind();
        if (k.focusId) return k.exitFocus();
        k.closeSpotlight();
        k.selectOnly([]);
        k.clearFrame();
      } else if (e.key === 'F2' && !k.readOnly) {
        const sel = k.nodes.filter((n) => n.selected && (n.type === 'text' || n.type === 'canvas'));
        if (sel.length === 1) {
          e.preventDefault();
          window.dispatchEvent(new CustomEvent(RENAME_NODE, { detail: sel[0]!.id }));
        }
      } else if (!mod && !e.shiftKey && key === 's' && !k.readOnly) {
        const sel = k.nodes.filter((n) => n.selected);
        if (sel.length === 1) {
          e.preventDefault();
          window.dispatchEvent(new CustomEvent(TRACK_NODE, { detail: sel[0]!.id }));
        }
      } else if (!mod && key === 'f') {
        const sel = k.nodes.filter((n) => n.selected);
        if (k.focusId) k.exitFocus();
        else if (sel.length === 1) k.enterFocus(sel[0]!.id);
      } else if (k.focusId && !mod && key === 'w') {
        k.toggleFocusFit();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
}
