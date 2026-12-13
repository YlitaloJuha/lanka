// Frames around picture shapes: `flowSvg.ts` draws a flowchart image shape bare, so Lanka paints the frame its text asks for
// (`form: square | circle | rounded`) into the SVG, and clips the picture to round frames. Painted in a layout effect.

import { pictureFrames, type IconForm } from '@lanka/core';

const SVG = 'http://www.w3.org/2000/svg';
const PAD = 6;
let clipSeq = 0;

const el = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>) => {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
};

/** The inner outline a frame clips its picture to, in the picture's own coordinates. */
function clipShape(form: IconForm, w: number, h: number): SVGElement | undefined {
  if (form === 'circle') return el('circle', { cx: w / 2, cy: h / 2, r: Math.min(w, h) / 2 });
  if (form === 'rounded') return el('rect', { width: w, height: h, rx: Math.min(10, w / 4, h / 4) });
  return undefined;
}

export function paintFrames(root: Element, code: string) {
  for (const e of root.querySelectorAll('.lk-pic-frame, .lk-pic-clip')) e.remove();
  const frames = pictureFrames(code);
  if (!frames.size) return;
  for (const g of root.querySelectorAll<SVGGElement>('g.image-shape')) {
    const id = /-flowchart-(.+)-\d+$/.exec(g.id)?.[1];
    const form = id ? frames.get(id) : undefined;
    const img = g.querySelector('image');
    if (!form || !img) continue;
    const w = Number(img.getAttribute('width')) || 0;
    const h = Number(img.getAttribute('height')) || 0;
    const t = /translate\(\s*([-\d.e]+)[\s,]+([-\d.e]+)\s*\)/.exec(img.getAttribute('transform') ?? '');
    const x = t ? Number(t[1]) : 0;
    const y = t ? Number(t[2]) : 0;
    const frame =
      form === 'circle'
        ? el('circle', { cx: x + w / 2, cy: y + h / 2, r: Math.min(w, h) / 2 + PAD })
        : el('rect', { x: x - PAD, y: y - PAD, width: w + 2 * PAD, height: h + 2 * PAD, rx: form === 'rounded' ? Math.min(14, (w + 2 * PAD) / 4) : 2 });
    frame.classList.add('lk-pic-frame');
    g.insertBefore(frame, img);
    const inner = clipShape(form, w, h);
    if (inner) {
      const cid = `lk-pic-clip-${++clipSeq}`;
      const clip = el('clipPath', { id: cid });
      clip.classList.add('lk-pic-clip');
      clip.append(inner);
      g.insertBefore(clip, frame);
      img.setAttribute('clip-path', `url(#${cid})`);
    }
  }
}
