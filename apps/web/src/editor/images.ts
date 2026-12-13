// Image drops, pastes and picks in the editor: upload, then `![name](files/…)` where a placeholder held the spot.

import { EditorView } from '@codemirror/view';
import * as Y from 'yjs';

/** Uploads an image into the canvas folder; resolves to its relative path, or undefined on failure. */
export type UploadImage = (file: File) => Promise<string | undefined>;

const isImage = (f: File) => f.type.startsWith('image/');
const altOf = (f: File) => f.name.replace(/\.[^.]+$/, '').replace(/[[\]\\]/g, '') || 'image';

function insertImages(view: EditorView, ytext: Y.Text, upload: UploadImage, files: File[], from: number, to = from) {
  const holders = files.map((f) => `_Uploading ${altOf(f)}…_`);
  const text = holders.join('\n');
  view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, userEvent: 'input.drop' });
  // Tracked in the Y.Text, so co-editing or a closed editor doesn't lose the spot
  let at = from;
  files.forEach((file, i) => {
    const holder = holders[i]!;
    const pos = Y.createRelativePositionFromTypeIndex(ytext, at);
    at += holder.length + 1;
    void upload(file).then((path) => {
      const doc = ytext.doc;
      if (!doc) return;
      const abs = Y.createAbsolutePositionFromRelativePosition(pos, doc);
      const current = ytext.toString();
      const index = abs && current.startsWith(holder, abs.index) ? abs.index : current.indexOf(holder);
      if (index < 0) return;
      doc.transact(() => {
        ytext.delete(index, holder.length);
        if (path) ytext.insert(index, `![${altOf(file)}](${path})`);
      });
    });
  });
}

/** Picture in the `/` menu: the system's file chooser, then the pictures where the cursor is. */
export function pickImages(view: EditorView, ytext: Y.Text, upload: UploadImage) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  input.multiple = true;
  input.onchange = () => {
    const files = [...(input.files ?? [])].filter(isImage);
    if (files.length) insertImages(view, ytext, upload, files, view.state.selection.main.head);
    view.focus();
  };
  input.click();
}

export function imageUploads(ytext: Y.Text, upload: () => UploadImage | undefined) {
  return EditorView.domEventHandlers({
    drop(event, view) {
      const fn = upload();
      const files = [...(event.dataTransfer?.files ?? [])];
      if (!fn || !files.length || !files.every(isImage)) return false;
      event.preventDefault();
      event.stopPropagation();
      insertImages(view, ytext, fn, files, view.posAtCoords({ x: event.clientX, y: event.clientY }, false));
      view.focus();
      return true;
    },
    paste(event, view) {
      const fn = upload();
      const files = [...(event.clipboardData?.files ?? [])].filter(isImage);
      if (!fn || !files.length) return false;
      event.preventDefault();
      const { from, to } = view.state.selection.main;
      insertImages(view, ytext, fn, files, from, to);
      return true;
    },
  });
}
