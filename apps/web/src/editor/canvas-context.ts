import { createContext, useContext } from 'react';
import type { FocusFit } from '@lanka/core';
import type { Awareness } from 'y-protocols/awareness';
import type * as Y from 'yjs';
import type { PresenceUser } from '../presence.ts';
import type { QuoteMark } from './useNoteQuotes.ts';

export interface CanvasCtx {
  canvasId: string;
  /** The signed-in person ("Assign to me"). */
  me: { id: string; name: string };
  doc: Y.Doc;
  awareness?: Awareness;
  selectFrame(groupId: string | undefined): void;
  selectedFrame?: string;
  /** Node whose editor is open, if any. */
  editingId?: string;
  setEditing(id: string | undefined): void;
  degrees: boolean;
  readOnly: boolean;
  /** Other people with a node's editor open. */
  editors: Map<string, PresenceUser[]>;
  /** The focused node, how tall it may be before its body scrolls (flow units), and the fit. */
  focus?: { id: string; maxHeight: number; fit: FocusFit };
  enterFocus(id: string): void;
  exitFocus(): void;
  /** Switches focus between fitting the whole node and page width. */
  toggleFocusFit(): void;
  /** Page shown on a paged cell (per viewer, not shared). */
  pageOf(id: string): number;
  setPage(id: string, index: number): void;
  /** Uploads an image for a note; resolves to its path in the canvas folder. */
  uploadImage(file: File): Promise<string | undefined>;
  /** A note editor's changes join the canvas undo, as one step per session; call the result when it closes. */
  joinUndo(origins: unknown[]): () => void;
  /** Keeps my lock on a node alive while I type. */
  touchLock(node: string): void;
  /** Opens the node's history panel. */
  openHistory(node: string): void;
  /** Comments in open threads, per note. */
  commentCounts: Map<string, number>;
  /** Open threads' quotes, per note (highlighted on it). */
  quotes: Map<string, QuoteMark[]>;
  /** Opens the comments panel on a note. */
  openComments(node: string, thread?: string): void;
  /** Sets a note's width under the layout rules (what it now covers makes room): one undo step. */
  resizeNode(id: string, w: number): void;
}

export const CanvasContext = createContext<CanvasCtx | null>(null);

export function useCanvas(): CanvasCtx {
  const ctx = useContext(CanvasContext);
  if (!ctx) throw new Error('useCanvas outside CanvasContext');
  return ctx;
}

/** F2 on a selected note: its title box opens (detail: the node id). */
export const RENAME_NODE = 'lanka:rename-node';

/** S on a selected note or file: its state, owner and dates menu opens (detail: the node id). */
export const TRACK_NODE = 'lanka:track-node';
