// Files and links on the canvas: uploads (dropped or pasted), Markdown files as notes, a link as a note holding it, and the
// status line that tracks them. Each lands under the layout rules (`place`): what it covers makes room.

import { useCallback, useEffect, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { ReactFlowInstance } from '@xyflow/react';
import type * as Y from 'yjs';
import { GRID, addFileNode, addTextNode, estimateNoteHeight, fileNodeWidth, linkNoteText, newId } from '@lanka/core';
import { api } from '../api.ts';
import type { FlowNode } from './types.ts';
import { isTyping, onCanvas } from './useCanvasKeys.ts';

/** A note holding a link: wide enough for most addresses on one line. */
const LINK_NOTE_WIDTH = 360;
/** The widest a new file node is (`fileNodeWidth`): files dropped together go in a row this far apart. */
const FILE_ROW_STEP = 360;

export interface CanvasStatusLine {
  id: string;
  text: string;
  error?: boolean;
}

export function useCanvasFiles({
  canvasId,
  doc,
  readOnly,
  rf,
  wrapper,
  selectOnly,
  setStatus,
  place,
}: {
  canvasId: string;
  doc: Y.Doc;
  readOnly: boolean;
  rf: Pick<ReactFlowInstance<FlowNode>, 'screenToFlowPosition'>;
  wrapper: RefObject<HTMLDivElement | null>;
  selectOnly(ids: string[]): void;
  setStatus: Dispatch<SetStateAction<CanvasStatusLine[]>>;
  /** Runs an addition under the layout rules: one undo step. */
  place<T>(act: () => T): T;
}) {
  /** A note with its top-left at `at`: one undo step. */
  const noteAt = (text: string, title: string | undefined, w: number, at: { x: number; y: number }) => place(() => addTextNode(doc, at.x, at.y, text, title, w));

  const viewCenter = () => {
    const box = wrapper.current!.getBoundingClientRect();
    return rf.screenToFlowPosition({ x: box.left + box.width / 2, y: box.top + box.height / 2 });
  };

  const flash = useCallback(
    (text: string) => {
      const sid = newId();
      setStatus((st) => [...st, { id: sid, text }]);
      setTimeout(() => setStatus((st) => st.filter((x) => x.id !== sid)), 4000);
    },
    [setStatus],
  );

  const track = useCallback(async (text: string, fn: () => Promise<void>) => {
    const sid = newId();
    setStatus((s) => [...s, { id: sid, text }]);
    try {
      await fn();
      setStatus((s) => s.filter((x) => x.id !== sid));
    } catch (e) {
      setStatus((s) => s.map((x) => (x.id === sid ? { ...x, text: `${text.replace(/…$/, '')} failed: ${(e as Error).message}`, error: true } : x)));
    }
  }, [setStatus]);

  /** Files in a row from `at`, each as its upload ends. */
  const uploadFiles = (files: File[], at: { x: number; y: number }) => {
    if (readOnly) return;
    files.forEach((file, i) => {
      void track(`Uploading ${file.name}…`, async () => {
        const id = newId();
        const stored = await api.uploadFile(canvasId, id, file);
        const w = fileNodeWidth(stored.file);
        place(() => addFileNode(doc, id, at.x + i * (FILE_ROW_STEP + 2 * GRID), at.y, stored.file, stored.content, w));
        selectOnly([id]);
      });
    });
  };

  const uploadImage = useCallback(async (file: File) => {
    let path: string | undefined;
    await track(`Uploading ${file.name}…`, async () => {
      path = (await api.uploadFile(canvasId, newId(), file, { inline: true })).content;
    });
    return path;
  }, [canvasId, track]);

  /** Dropped Markdown files become notes; images they show are uploaded into the note. */
  const addMarkdownFiles = async (notes: File[], others: File[], at: { x: number; y: number }) => {
    const images = new Map(others.filter((f) => f.type.startsWith('image/')).map((f) => [f.name.toLowerCase(), f]));
    const uploaded = new Map<string, string | undefined>();
    const pathOf = async (name: string) => {
      const key = name.split('/').pop()!.toLowerCase();
      const file = images.get(key);
      if (!file) return undefined;
      if (!uploaded.has(key)) uploaded.set(key, await uploadImage(file));
      return uploaded.get(key);
    };
    const made: string[] = [];
    let rowY = at.y;
    let rowH = 0;
    for (const [i, f] of notes.entries()) {
      let text = (await f.text()).replace(/\r\n/g, '\n').replace(/^---\n[\s\S]*?\n---\n+/, '');
      for (const m of [...text.matchAll(/!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]|!\[([^\]]*)\]\((?!https?:|data:|files\/)([^)\s]+)\)/g)]) {
        const p = await pathOf(m[1] ?? m[3]!);
        if (p) text = text.replace(m[0], `![${m[1] ?? m[2]}](${p})`);
      }
      if (i > 0 && i % 3 === 0) {
        rowY += rowH + 2 * GRID;
        rowH = 0;
      }
      rowH = Math.max(rowH, estimateNoteHeight(text));
      made.push(noteAt(text.trimEnd(), f.name.replace(/\.[^.]+$/, ''), 360, { x: at.x + (i % 3) * (360 + 2 * GRID), y: rowY }));
    }
    selectOnly(made);
    const rest = others.filter((f) => !uploaded.has(f.name.toLowerCase()));
    if (rest.length) uploadFiles(rest, { x: at.x, y: rowY + rowH + 4 * GRID });
  };

  /** A link dropped or pasted on the canvas: a note holding it. */
  const addLink = (raw: string, at: { x: number; y: number }) => {
    if (readOnly || !raw.trim()) return;
    selectOnly([noteAt(linkNoteText(raw.trim()), undefined, LINK_NOTE_WIDTH, at)]);
  };

  // Paste files or a link onto the canvas
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (readOnly || isTyping(e.target) || !onCanvas(e.target) || !e.clipboardData) return;
      const files = [...e.clipboardData.files];
      const text = e.clipboardData.getData('text/plain').trim();
      const at = viewCenter();
      if (files.length) {
        e.preventDefault();
        uploadFiles(files, at);
      } else if (/^https?:\/\/\S+$/i.test(text)) {
        e.preventDefault();
        addLink(text, at);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  });

  return { flash, uploadFiles, uploadImage, addMarkdownFiles, addLink };
}
