// Dev only (loaded from main.tsx in `pnpm dev`): README screenshots. In the console, `await lankaCapture('canvas')`
// renders the page to PNG and posts it to scripts/capture-server.ts, which saves docs/images/canvas.png.

import { toPng } from 'html-to-image';
import { withInlineSvgStyles } from '../canvas/exportImage.ts';

/** Left out: invisible hit areas and connection handles, the decorative texture behind bars (its fills come from
 *  CSS, which isn't copied) and CodeMirror's empty widget buffers (an `<img>` with no source fails the copy). Comment
 *  badges stay, unlike in a canvas export. */
const SKIP = ['lk-edge-hit', 'lk-life-hit', 'lk-node-handle', 'bar-backdrop', 'backdrop', 'cm-widgetBuffer'];

declare global {
  interface Window {
    lankaCapture(name: string, pixelRatio?: number): Promise<string>;
  }
}

/** The copy keeps no scroll positions, so scrolled boxes would show their top: shift their content instead. */
function keepScroll(root: HTMLElement): () => void {
  const undo: (() => void)[] = [];
  for (const el of root.querySelectorAll<HTMLElement>('*')) {
    const { scrollTop: y, scrollLeft: x } = el;
    if (y <= 0 && x <= 0) continue;
    for (const kid of el.children) {
      if (!(kid instanceof HTMLElement)) continue;
      const was = kid.style.translate;
      kid.style.translate = `${-x}px ${-y}px`;
      undo.push(() => {
        kid.style.translate = was;
      });
    }
  }
  return () => undo.forEach((f) => f());
}

window.lankaCapture = async (name, pixelRatio = 1.25) => {
  await document.fonts.ready;
  // The whole page: popovers and toasts are portaled outside #root
  const root = document.body;
  const restore = keepScroll(root);
  const url = await withInlineSvgStyles(root, () =>
    toPng(root, { pixelRatio, cacheBust: true, filter: (el) => !(el instanceof Element && SKIP.some((c) => el.classList.contains(c))) }),
  ).finally(restore);
  const res = await fetch(`http://127.0.0.1:5199/save?name=${encodeURIComponent(name)}`, { method: 'POST', body: url });
  return res.ok ? `saved docs/images/${name}.png` : `failed: ${res.status} ${await res.text()}`;
};
