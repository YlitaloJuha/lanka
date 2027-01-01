// PNG of the canvas (or the selection) as it looks, and PDF through the browser's print dialog.

import { getNodesBounds, type Node } from '@xyflow/react';
import type { toPng } from 'html-to-image';

const PAD = 40;
/** Diagram click helpers and node controls: drawn transparent by CSS that html-to-image doesn't carry. */
export const HIDDEN = ['lk-node-tools', 'lk-map-label', 'lk-blocker-pin', 'lk-trace-wires', 'lk-comment-badge', 'lk-edge-hit', 'lk-node-handle', 'lk-life-hit', 'lk-area-mark'];
/** Stands in for pictures that fail to load (a broken link shouldn't stop the export). */
const PLACEHOLDER = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

const SVG_PROPS = ['stop-color', 'stop-opacity', 'fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-dasharray', 'stroke-opacity', 'opacity', 'font-family', 'font-size', 'font-weight'];

/** Runs `fn` with each SVG element's painted style written inline: diagrams style themselves from a sheet inside the
 *  SVG, which html-to-image doesn't apply (curved edges came out as black wedges). Restores the elements after. */
export async function withInlineSvgStyles<T>(root: Element, fn: () => Promise<T>): Promise<T> {
  const els = [...root.querySelectorAll<SVGElement>('svg *')];
  const before = els.map((el) => el.getAttribute('style'));
  for (const el of els) {
    const cs = getComputedStyle(el);
    for (const p of SVG_PROPS) el.style.setProperty(p, cs.getPropertyValue(p));
  }
  try {
    return await fn();
  } finally {
    els.forEach((el, i) => (before[i] === null ? el.removeAttribute('style') : el.setAttribute('style', before[i]!)));
  }
}

type Box = { x: number; y: number; width: number; height: number };
type Render<T> = (el: HTMLElement, options: NonNullable<Parameters<typeof toPng>[1]>) => Promise<T>;

/** Draws a box of the canvas (flow coordinates) as it looks, without controls or diagram click helpers. */
async function draw<T>(wrapper: HTMLElement, b: Box, pad: number, pixelRatio: number, render: Render<T>): Promise<{ out: T; width: number; height: number }> {
  const viewport = wrapper.querySelector<HTMLElement>('.react-flow__viewport');
  if (!viewport) throw new Error('Nothing to export');
  const width = Math.ceil(b.width + pad * 2);
  const height = Math.ceil(b.height + pad * 2);
  // Resolve the solid canvas colour in its own theme. Window transparency is device-only.
  const paper = document.createElement('span');
  paper.hidden = true;
  paper.style.backgroundColor = 'var(--bg)';
  wrapper.append(paper);
  const background = getComputedStyle(paper).backgroundColor;
  paper.remove();
  // Diagram click helpers live inside SVGs, which are copied as they are: hide them inline while drawing
  const helpers = [...wrapper.querySelectorAll<SVGElement | HTMLElement>(HIDDEN.map((c) => `.${c}`).join(','))];
  const was = helpers.map((el) => el.style.display);
  for (const el of helpers) el.style.display = 'none';
  const out = await withInlineSvgStyles(viewport, () => render(viewport, {
    backgroundColor: background === 'rgba(0, 0, 0, 0)' ? undefined : background,
    width,
    height,
    pixelRatio,
    // Capture one canvas state. Yielding between nodes can mix in live edits
    // while the controls are hidden and SVG paint is temporarily inlined.
    cloneTimeSliceMs: 0,
    imagePlaceholder: PLACEHOLDER,
    // Controls and diagram click helpers stay out of the picture, and so do images the browser couldn't show
    filter: (el) => !(el instanceof Element && HIDDEN.some((c) => el.classList.contains(c))) && !(el instanceof HTMLImageElement && el.complete && el.naturalWidth === 0),
    style: { width: `${width}px`, height: `${height}px`, transform: `translate(${pad - b.x}px, ${pad - b.y}px) scale(1)` },
  })).finally(() => helpers.forEach((el, i) => (el.style.display = was[i]!)));
  return { out, width, height };
}

export async function canvasPng(wrapper: HTMLElement, nodes: Node[]): Promise<{ url: string; width: number; height: number }> {
  if (nodes.length === 0) throw new Error('Nothing to export');
  const box = getNodesBounds(nodes);
  const { toPng } = await import('html-to-image');
  const { out: url, width, height } = await draw(wrapper, box, PAD, 2, toPng);
  return { url, width, height };
}

/** Part of the canvas (flow coordinates) as a PNG for a picture in an ask: twice as sharp as the canvas, or less so
 *  the long edge stays within `longEdge` (Lanka shrinks larger pictures anyway). */
export async function canvasRegion(wrapper: HTMLElement, area: { x: number; y: number; w: number; h: number }, longEdge: number): Promise<Blob> {
  if (area.w < 1 || area.h < 1) throw new Error('Nothing to draw');
  const ratio = Math.min(2, longEdge / Math.max(area.w, area.h));
  const { toBlob } = await import('html-to-image');
  const { out } = await draw(wrapper, { x: area.x, y: area.y, width: area.w, height: area.h }, 0, ratio, toBlob);
  if (!out) throw new Error("Couldn't draw the canvas");
  return out;
}

export function download(url: string, name: string): void {
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
}

/** Prints the image from a hidden frame, so the browser offers "Save as PDF". */
export function printImage(url: string, title: string, landscape: boolean): void {
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.append(frame);
  const doc = frame.contentDocument!;
  doc.open();
  doc.write(
    `<!doctype html><title>${title.replace(/</g, '&lt;')}</title><style>@page{size:${landscape ? 'landscape' : 'portrait'};margin:10mm}html,body{margin:0}img{display:block;max-width:100%;max-height:100vh;margin:auto}</style><img>`,
  );
  doc.close();
  const img = doc.querySelector('img')!;
  img.onload = () => {
    frame.contentWindow!.focus();
    frame.contentWindow!.print();
    setTimeout(() => frame.remove(), 1000);
  };
  img.src = url;
}
