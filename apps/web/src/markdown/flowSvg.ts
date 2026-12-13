// Lanka's flowchart picture: the core layout (Ordered or Freeflow) drawn as SVG in Lanka's look, every form, style,
// icon and picture Mermaid's flowchart text can ask for, with stable element names (g.node, g.cluster,
// path[data-edge], g.edgeLabel), so popovers, badges, marks, arrow types and lenses paint on it.

import {
  ICON_GAP,
  HOURGLASS,
  ICON_TILE,
  WORDLESS_FORMS,
  diagramModel,
  flowchartProblem,
  formOf,
  freeLayout,
  orderedLayout,
  pictureSize,
  withGlassRoom,
  type DiagramModel,
  type FlowCss,
  type FlowForm,
  type FlowLayout,
  type FlowMeasure,
  type FlowPlaces,
  type FlowPoint,
} from '@lanka/core';
import { PictureCache } from '../shell/diagramPictures.ts';
import { iconData, loadIcons } from './icons.ts';

/** The flowchart Lanka draws for this text, or undefined when it can't be read. */
export function ownFlowchart(code: string): DiagramModel | undefined {
  return diagramModel({ kind: 'mermaid', start: 0, end: 0, body: code });
}

// --- Labels ---

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]!);
const ENTITIES: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const TAGS = /&lt;(\/?)(b|i|strong|em|u|s|code|small|br)\s*\/?&gt;/gi;

/** A shape's label as HTML: Mermaid's line breaks, entities and simple tags, or a Markdown string's bold and italics. */
export function labelHtml(label: string): string {
  const md = /^`([\s\S]*)`$/.exec(label);
  const decoded = (md ? md[1]! : label)
    .replace(/#(quot|amp|lt|gt|nbsp);/g, (_m, n: string) => ENTITIES[n]!)
    .replace(/&(nbsp|amp|lt|gt|quot|apos);/g, (_m, n: string) => ENTITIES[n]!)
    .replace(/&#(\d{1,6});/g, (_m, n: string) => String.fromCodePoint(Math.min(Number(n), 0x10ffff)));
  let html = escape(decoded).replace(TAGS, (_m, close: string, tag: string) => (tag.toLowerCase() === 'br' ? '<br/>' : `<${close}${tag.toLowerCase()}>`));
  if (md) {
    html = html
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*]+?)\*/g, '$1<em>$2</em>')
      .replace(/(^|\W)_([^_]+?)_(?=\W|$)/g, '$1<em>$2</em>')
      .replace(/\n/g, '<br/>');
  }
  return html;
}

// --- Measuring ---

/** Labels wrap past this width, as Mermaid's did. */
const LABEL_MAX = 200;
let ruler: HTMLDivElement | undefined;
const sizes = new PictureCache<{ w: number; h: number }>(2000);

/** A label's drawn size, in the label's own font (`lk-flow-label is-<kind>`), from the page itself. */
export function measureLabel(html: string, kind: string, max = LABEL_MAX): { w: number; h: number } {
  const key = `${kind}\u0000${max}\u0000${html}`;
  const known = sizes.get(key);
  if (known) return known;
  if (!ruler) {
    ruler = document.createElement('div');
    ruler.className = 'lk-flow-ruler md';
    ruler.setAttribute('aria-hidden', 'true');
    document.body.append(ruler);
  }
  const span = document.createElement('div');
  span.className = `lk-flow-label is-${kind}`;
  span.style.maxWidth = `${max}px`;
  span.innerHTML = html || '&nbsp;';
  ruler.append(span);
  const r = span.getBoundingClientRect();
  span.remove();
  const size = { w: Math.ceil(r.width) + 1, h: Math.ceil(r.height) };
  sizes.set(key, size);
  return size;
}

/** Pictures' own sizes, by address, once loaded. */
const pictureSizes = new PictureCache<{ w: number; h: number }>(300);

export const flowMeasure: FlowMeasure = {
  node: (n) => measureLabel(labelHtml(n.label), 'node'),
  edge: (label) => measureLabel(labelHtml(label), 'edge'),
  group: (label) => measureLabel(labelHtml(label), 'group'),
  picture: (path) => pictureSizes.get(path),
};

/** A picture address Lanka shows: the canvas's own files, served by Lanka. */
const safePicture = (url: string) => /^\/(?!\/)[^\s"<>]*$/.test(url);

/** Loads the pictures a flowchart shows, so their sizes are known before the layout. */
async function loadPictures(model: DiagramModel): Promise<void> {
  const wanted = model.nodes.flatMap((n) => (n.image && safePicture(n.image.path) && !pictureSizes.get(n.image.path) ? [n.image.path] : []));
  await Promise.all(
    wanted.map(async (src) => {
      const img = new Image();
      img.src = src;
      try {
        await img.decode();
        if (img.naturalWidth && img.naturalHeight) pictureSizes.set(src, { w: img.naturalWidth, h: img.naturalHeight });
      } catch {
        // Not there (yet): its text's size, or a square
      }
    }),
  );
}

// --- Drawing ---

const n2 = (v: number) => String(Math.round(v * 100) / 100);

/** A shape's outline around its centre: the element that carries `label-container`, and lines drawn over it. */
function shapeSvg(form: FlowForm, w: number, h: number, style: string): string {
  const [l, t, r, b] = [-w / 2, -h / 2, w / 2, h / 2];
  const cls = `class="label-container"${style}`;
  const poly = (pts: [number, number][]) => `<polygon ${cls} points="${pts.map(([x, y]) => `${n2(x)},${n2(y)}`).join(' ')}"/>`;
  const rect = (rx: number, extra = '') => `<rect ${cls} x="${n2(l)}" y="${n2(t)}" width="${n2(w)}" height="${n2(h)}" rx="${n2(rx)}"${extra}/>`;
  const path = (d: string) => `<path ${cls} d="${d}"/>`;
  const detail = (d: string) => `<path class="lk-flow-detail"${style} d="${d}"/>`;
  const wave = (y: number, x0 = l, x1 = r) => `Q ${n2(x0 + ((x1 - x0) * 3) / 4)} ${n2(y + 12)} ${n2((x0 + x1) / 2)} ${n2(y)} T ${n2(x0)} ${n2(y)}`;
  switch (form) {
    case 'rounded':
      return rect(14);
    case 'stadium':
      return rect(h / 2);
    case 'diam':
      return poly([[0, t], [r, 0], [0, b], [l, 0]]);
    case 'circle':
    case 'sm-circ':
      return `<circle ${cls} cx="0" cy="0" r="${n2(w / 2)}"/>`;
    case 'f-circ':
      return `<circle class="label-container is-filled"${style} cx="0" cy="0" r="${n2(w / 2)}"/>`;
    case 'dbl-circ':
    case 'fr-circ':
      return `<circle ${cls} cx="0" cy="0" r="${n2(w / 2)}"/><circle class="lk-flow-detail${form === 'fr-circ' ? ' is-filled' : ''}"${style} cx="0" cy="0" r="${n2(w / 2 - (form === 'fr-circ' ? 4 : 5))}"/>`;
    case 'cross-circ': {
      const k = (w / 2) * Math.SQRT1_2;
      return `<circle ${cls} cx="0" cy="0" r="${n2(w / 2)}"/>${detail(`M ${n2(-k)} ${n2(-k)} L ${n2(k)} ${n2(k)} M ${n2(k)} ${n2(-k)} L ${n2(-k)} ${n2(k)}`)}`;
    }
    case 'fork':
      return `<rect class="label-container is-filled"${style} x="${n2(l)}" y="${n2(t)}" width="${n2(w)}" height="${n2(h)}" rx="2"/>`;
    case 'bolt':
      return path(`M ${n2(r * 0.3)} ${n2(t)} L ${n2(l)} ${n2(h * 0.08)} L ${n2(w * 0.05)} ${n2(h * 0.08)} L ${n2(l * 0.3)} ${n2(b)} L ${n2(r)} ${n2(-h * 0.08)} L ${n2(-w * 0.05)} ${n2(-h * 0.08)} Z`);
    case 'hex': {
      const s = Math.min(h / 2, w / 4);
      return poly([[l + s, t], [r - s, t], [r, 0], [r - s, b], [l + s, b], [l, 0]]);
    }
    case 'lean-r':
      return poly([[l + h / 2, t], [r, t], [r - h / 2, b], [l, b]]);
    case 'lean-l':
      return poly([[l, t], [r - h / 2, t], [r, b], [l + h / 2, b]]);
    case 'trap-b':
      return poly([[l + h / 2, t], [r - h / 2, t], [r, b], [l, b]]);
    case 'trap-t':
      return poly([[l, t], [r, t], [r - h / 2, b], [l + h / 2, b]]);
    case 'notch-pent':
      return poly([[l + h / 3, t], [r - h / 3, t], [r, t + h / 3], [r, b], [l, b], [l, t + h / 3]]);
    case 'curv-trap':
      return path(`M ${n2(l + h / 3)} ${n2(t)} H ${n2(r - h / 2)} A ${n2(h / 2)} ${n2(h / 2)} 0 0 1 ${n2(r - h / 2)} ${n2(b)} H ${n2(l + h / 3)} L ${n2(l)} 0 Z`);
    case 'odd':
      return poly([[l + h / 3, 0], [l, t], [r, t], [r, b], [l, b]]);
    case 'delay':
      return path(`M ${n2(l)} ${n2(t)} H ${n2(r - h / 2)} A ${n2(h / 2)} ${n2(h / 2)} 0 0 1 ${n2(r - h / 2)} ${n2(b)} H ${n2(l)} Z`);
    case 'fr-rect':
      return `${rect(4)}${detail(`M ${n2(l + 8)} ${n2(t)} V ${n2(b)} M ${n2(r - 8)} ${n2(t)} V ${n2(b)}`)}`;
    case 'lin-rect':
      return `${rect(4)}${detail(`M ${n2(l + 8)} ${n2(t)} V ${n2(b)}`)}`;
    case 'div-rect':
      return `${rect(4)}${detail(`M ${n2(l)} ${n2(t + 10)} H ${n2(r)}`)}`;
    case 'win-pane':
      return `${rect(2)}${detail(`M ${n2(l + 10)} ${n2(t)} V ${n2(b)} M ${n2(l)} ${n2(t + 10)} H ${n2(r)}`)}`;
    case 'notch-rect':
      return poly([[l + 12, t], [r, t], [r, b], [l, b], [l, t + 12]]);
    case 'sl-rect':
      return poly([[l, t + 10], [r, t], [r, b], [l, b]]);
    case 'tag-rect':
      return `${rect(2)}${detail(`M ${n2(r - 12)} ${n2(b)} L ${n2(r)} ${n2(b - 12)}`)}`;
    case 'bow-rect':
      return path(`M ${n2(l + 8)} ${n2(t)} H ${n2(r)} A 8 ${n2(h / 2)} 0 0 0 ${n2(r)} ${n2(b)} H ${n2(l + 8)} A 8 ${n2(h / 2)} 0 0 1 ${n2(l + 8)} ${n2(t)} Z`);
    case 'flag':
      return path(`M ${n2(l)} ${n2(t + 4)} Q ${n2(l + w / 4)} ${n2(t - 6)} 0 ${n2(t + 4)} T ${n2(r)} ${n2(t + 4)} V ${n2(b - 4)} Q ${n2(r - w / 4)} ${n2(b + 6)} 0 ${n2(b - 4)} T ${n2(l)} ${n2(b - 4)} Z`);
    case 'tri':
      return poly([[0, t], [r, b], [l, b]]);
    case 'flip-tri':
      return poly([[l, t], [r, t], [0, b]]);
    case 'hourglass': {
      const [hw, hh] = [HOURGLASS.w / 2, HOURGLASS.h];
      return `<rect class="label-container is-bare" x="${n2(l)}" y="${n2(t)}" width="${n2(w)}" height="${n2(h)}"/><polygon class="lk-flow-detail is-shape"${style} points="${n2(-hw)},${n2(t)} ${n2(hw)},${n2(t)} ${n2(-hw)},${n2(t + hh)} ${n2(hw)},${n2(t + hh)}"/>`;
    }
    case 'cyl':
    case 'lin-cyl':
    case 'datastore': {
      const ry = 7;
      const rx = w / 2;
      if (form === 'datastore') return `${rect(0)}${detail(`M ${n2(l)} ${n2(t + 8)} H ${n2(r)}`)}`;
      const body = `M ${n2(l)} ${n2(t + ry)} A ${n2(rx)} ${ry} 0 0 1 ${n2(r)} ${n2(t + ry)} V ${n2(b - ry)} A ${n2(rx)} ${ry} 0 0 1 ${n2(l)} ${n2(b - ry)} Z`;
      const rim = `M ${n2(l)} ${n2(t + ry)} A ${n2(rx)} ${ry} 0 0 0 ${n2(r)} ${n2(t + ry)}${form === 'lin-cyl' ? ` M ${n2(l)} ${n2(t + 2 * ry + 3)} A ${n2(rx)} ${ry} 0 0 0 ${n2(r)} ${n2(t + 2 * ry + 3)}` : ''}`;
      return `${path(body)}${detail(rim)}`;
    }
    case 'h-cyl': {
      const rx = 9;
      return `${path(`M ${n2(l + rx)} ${n2(t)} H ${n2(r - rx)} A ${rx} ${n2(h / 2)} 0 0 1 ${n2(r - rx)} ${n2(b)} H ${n2(l + rx)} A ${rx} ${n2(h / 2)} 0 0 1 ${n2(l + rx)} ${n2(t)} Z`)}${detail(`M ${n2(r - rx)} ${n2(t)} A ${rx} ${n2(h / 2)} 0 0 0 ${n2(r - rx)} ${n2(b)}`)}`;
    }
    case 'bucket':
      return `${path(`M ${n2(l)} ${n2(t + 6)} L ${n2(l + 8)} ${n2(b)} H ${n2(r - 8)} L ${n2(r)} ${n2(t + 6)} A ${n2(w / 2)} 6 0 0 0 ${n2(l)} ${n2(t + 6)} Z`)}${detail(`M ${n2(l)} ${n2(t + 6)} A ${n2(w / 2)} 6 0 0 0 ${n2(r)} ${n2(t + 6)}`)}`;
    case 'folder':
      return path(`M ${n2(l)} ${n2(t)} H ${n2(l + w * 0.35)} L ${n2(l + w * 0.35 + 8)} ${n2(t + 8)} H ${n2(r)} V ${n2(b)} H ${n2(l)} Z`);
    case 'browser':
    case 'console':
      return `${rect(5)}${detail(`M ${n2(l)} ${n2(t + 14)} H ${n2(r)}`)}<g class="lk-flow-dots">${[0, 1, 2].map((k) => `<circle cx="${n2(l + 8 + k * 7)}" cy="${n2(t + 7)}" r="2"/>`).join('')}</g>`;
    case 'doc':
    case 'lin-doc':
    case 'tag-doc':
      return `${path(`M ${n2(l)} ${n2(t)} H ${n2(r)} V ${n2(b - 6)} ${wave(b - 6, r, l)} Z`)}${form === 'lin-doc' ? detail(`M ${n2(l + 8)} ${n2(t)} V ${n2(b - 4)}`) : form === 'tag-doc' ? detail(`M ${n2(r - 12)} ${n2(b - 3)} L ${n2(r)} ${n2(b - 14)}`) : ''}`;
    case 'docs':
    case 'st-rect': {
      const back = (dx: number) =>
        form === 'st-rect'
          ? `<rect x="${n2(l + dx)}" y="${n2(t - dx + 8)}" width="${n2(w - 8)}" height="${n2(h - 8)}" rx="4"/>`
          : `<path d="M ${n2(l + dx)} ${n2(t - dx + 8)} H ${n2(r - 8 + dx)} V ${n2(b - 14 - dx + 8)} H ${n2(l + dx)} Z"/>`;
      const front =
        form === 'st-rect'
          ? `<rect ${cls} x="${n2(l)}" y="${n2(t + 8)}" width="${n2(w - 8)}" height="${n2(h - 8)}" rx="4"/>`
          : `<path ${cls} d="M ${n2(l)} ${n2(t + 8)} H ${n2(r - 8)} V ${n2(b - 6)} Q ${n2((w - 8) / 4 - 4)} ${n2(b + 6)} ${n2(-4)} ${n2(b - 6)} T ${n2(l)} ${n2(b - 6)} Z"/>`;
      return `<g class="lk-flow-back"${style}>${back(8)}${back(4)}</g>${front}`;
    }
    case 'cloud':
    case 'bang': {
      const p = (x: number, y: number) => `${n2(l + x * w)} ${n2(t + y * h)}`;
      const a = (k: number) => `A ${n2(h * k)} ${n2(h * k)} 0 0 1`;
      if (form === 'bang') return poly([[l, t], [l + w * 0.3, t + h * 0.15], [l + w * 0.5, t], [l + w * 0.7, t + h * 0.15], [r, t], [r - w * 0.08, 0], [r, b], [l + w * 0.7, b - h * 0.15], [l + w * 0.5, b], [l + w * 0.3, b - h * 0.15], [l, b], [l + w * 0.08, 0]]);
      return path(`M ${p(0.2, 0.86)} ${a(0.22)} ${p(0.08, 0.5)} ${a(0.28)} ${p(0.3, 0.16)} ${a(0.34)} ${p(0.66, 0.12)} ${a(0.3)} ${p(0.92, 0.46)} ${a(0.22)} ${p(0.8, 0.86)} Z`);
    }
    case 'person': {
      const head = 9;
      const cy = t + head + 2;
      return path(`M ${n2(-head)} ${n2(cy)} a ${head} ${head} 0 1 0 ${2 * head} 0 a ${head} ${head} 0 1 0 ${-2 * head} 0 Z M ${n2(-16)} ${n2(t + 42)} a 16 14 0 0 1 32 0 Z`);
    }
    case 'text':
      return `<rect class="label-container is-bare" x="${n2(l)}" y="${n2(t)}" width="${n2(w)}" height="${n2(h)}"/>`;
    case 'brace':
    case 'brace-r':
    case 'braces': {
      const left = `M ${n2(l + 10)} ${n2(t)} Q ${n2(l + 4)} ${n2(t)} ${n2(l + 4)} ${n2(t + 6)} V ${n2(-6)} Q ${n2(l + 4)} 0 ${n2(l)} 0 Q ${n2(l + 4)} 0 ${n2(l + 4)} 6 V ${n2(b - 6)} Q ${n2(l + 4)} ${n2(b)} ${n2(l + 10)} ${n2(b)}`;
      const right = `M ${n2(r - 10)} ${n2(t)} Q ${n2(r - 4)} ${n2(t)} ${n2(r - 4)} ${n2(t + 6)} V ${n2(-6)} Q ${n2(r - 4)} 0 ${n2(r)} 0 Q ${n2(r - 4)} 0 ${n2(r - 4)} 6 V ${n2(b - 6)} Q ${n2(r - 4)} ${n2(b)} ${n2(r - 10)} ${n2(b)}`;
      return `<rect class="label-container is-bare" x="${n2(l)}" y="${n2(t)}" width="${n2(w)}" height="${n2(h)}"/>${detail(form === 'brace' ? left : form === 'brace-r' ? right : `${left} ${right}`)}`;
    }
    default:
      return rect(6);
  }
}

// --- Icons ---

const SAFE_HREF = /^(#|data:image\/(png|jpeg|gif|webp);)/i;

/** An icon's SVG without anything that could run: no scripts, no handlers, no outside links. */
function cleanIcon(body: string): string {
  const doc = new DOMParser().parseFromString(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">${body}</svg>`, 'image/svg+xml');
  const root = doc.documentElement;
  if (root.nodeName !== 'svg') return '';
  for (const el of [...root.querySelectorAll('*')]) {
    if (/^(script|foreignObject|iframe|object|embed|use|animate|set|animateMotion|animateTransform)$/i.test(el.localName) && !(el.localName === 'use' && SAFE_HREF.test(el.getAttribute('href') ?? el.getAttribute('xlink:href') ?? ''))) {
      el.remove();
      continue;
    }
    for (const a of [...el.attributes]) {
      if (/^on/i.test(a.name) || (/href$/i.test(a.name) && !SAFE_HREF.test(a.value.trim())) || /javascript:/i.test(a.value)) el.removeAttribute(a.name);
    }
  }
  return [...root.childNodes].map((n) => new XMLSerializer().serializeToString(n)).join('');
}

const cleanIcons = new PictureCache<string>(300);

/** An icon shape: a tile (when its text asks for a form) holding the icon, its label under it. */
function iconSvg(name: string, form: string | undefined, box: { w: number; h: number }): string {
  const top = -box.h / 2;
  const icon = iconData(name);
  const tile =
    form === 'circle'
      ? `<g class="icon-shape2"><circle cx="0" cy="${n2(top + ICON_TILE / 2)}" r="${ICON_TILE / 2}"/></g>`
      : form
        ? `<g class="icon-shape2"><rect x="${-ICON_TILE / 2}" y="${n2(top)}" width="${ICON_TILE}" height="${ICON_TILE}" rx="${form === 'rounded' ? 14 : 4}"/></g>`
        : `<rect class="lk-flow-icon-box" x="${-ICON_TILE / 2}" y="${n2(top)}" width="${ICON_TILE}" height="${ICON_TILE}" rx="8"/>`;
  if (!icon) return tile;
  let body = cleanIcons.get(name);
  if (body === undefined) {
    body = cleanIcon(icon.body);
    cleanIcons.set(name, body);
  }
  const size = form ? 32 : 44;
  return `${tile}<g style="color: var(--fg-2)" transform="translate(${n2(-size / 2)}, ${n2(top + (ICON_TILE - size) / 2)})"><svg width="${size}" height="${size}" viewBox="0 0 ${icon.w} ${icon.h}">${body}</svg></g>`;
}

/** Where a shape's label sits from its centre. */
const labelShift = (form: FlowForm, h: number) =>
  form === 'person' ? h / 2 - 22 : form === 'cyl' || form === 'lin-cyl' ? 5 : form === 'docs' || form === 'st-rect' ? 4 : form === 'tri' ? h / 6 : form === 'flip-tri' ? -h / 6 : form === 'browser' || form === 'console' ? 7 : form === 'div-rect' ? 5 : 0;

const SHAPE_CSS = new Set(['fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'stroke-opacity', 'fill-opacity', 'opacity']);
const TEXT_CSS = new Set(['color', 'font-weight', 'font-style', 'font-size']);

/** A `style` attribute from a flowchart's own styling: the properties for the outline, or for the words. */
export function cssAttr(css: FlowCss | undefined, keys: ReadonlySet<string>): string {
  const parts = Object.entries(css ?? {}).filter(([k]) => keys.has(k));
  return parts.length ? ` style="${escape(parts.map(([k, v]) => `${k}:${v}`).join(';'))}"` : '';
}

/** A fill's lightness (0 dark … 1 light), for `#rgb`, `#rrggbb` and `rgb()` values. */
function lightness(fill: string): number | undefined {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})(?:[0-9a-f]{2})?$/i.exec(fill.trim())?.[1];
  const rgb = hex
    ? (hex.length === 3 ? [...hex].map((c) => parseInt(c + c, 16)) : [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)))
    : /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(fill.trim())?.slice(1, 4).map(Number);
  if (!rgb) return undefined;
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** An own fill without its own text colour: words dark on a light fill and light on a dark one, in either theme. */
export function readable(css: FlowCss | undefined): FlowCss | undefined {
  if (!css?.fill || css.color) return css;
  const l = lightness(css.fill);
  return l === undefined ? css : { ...css, color: l > 0.35 ? '#1e293b' : '#f8fafc' };
}

/** A label: HTML in a foreignObject, so it wraps and takes the page's fonts. */
export const label = (html: string, kind: string, size: { w: number; h: number }, style = '') =>
  `<foreignObject width="${n2(size.w)}" height="${n2(size.h)}"><div xmlns="http://www.w3.org/1999/xhtml" class="lk-flow-label is-${kind}"${style}><span class="${kind === 'edge' ? 'edgeLabel' : 'nodeLabel'}">${html}</span></div></foreignObject>`;

/** An arrow's line: round corners on right angles, or the layout's curves. */
export function edgePath(points: FlowPoint[], curved?: boolean): string {
  const p = points;
  if (p.length < 2) return '';
  const at = (q: FlowPoint) => `${n2(q.x)} ${n2(q.y)}`;
  if (curved && p.length === 3) return `M ${at(p[0]!)} Q ${at(p[1]!)} ${at(p[2]!)}`;
  if (curved && (p.length - 1) % 3 === 0) {
    let d = `M ${at(p[0]!)}`;
    for (let i = 1; i < p.length; i += 3) d += ` C ${at(p[i]!)} ${at(p[i + 1]!)} ${at(p[i + 2]!)}`;
    return d;
  }
  let d = `M ${at(p[0]!)}`;
  for (let i = 1; i < p.length - 1; i++) {
    const [a, c, b] = [p[i - 1]!, p[i]!, p[i + 1]!];
    const r = Math.min(8, Math.hypot(c.x - a.x, c.y - a.y) / 2, Math.hypot(b.x - c.x, b.y - c.y) / 2);
    const into = (from: FlowPoint, k: number) => {
      const len = Math.hypot(from.x - c.x, from.y - c.y) || 1;
      return { x: c.x + ((from.x - c.x) / len) * k, y: c.y + ((from.y - c.y) / len) * k };
    };
    d += ` L ${at(into(a, r))} Q ${at(c)} ${at(into(b, r))}`;
  }
  return `${d} L ${at(p.at(-1)!)}`;
}

export interface FlowPicture {
  svg: string;
  model: DiagramModel;
  ordered: FlowLayout;
  layout: FlowLayout;
}

/** An arrow's ends: a head, a circle or a cross. */
const MARKERS = (id: string) =>
  `<marker id="${id}-head" class="lk-flow-head" viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" markerWidth="10" markerHeight="10" orient="auto-start-reverse"><path d="M 1 1 L 9 5 L 1 9 z"/></marker>` +
  `<marker id="${id}-circle" class="lk-flow-head" viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" markerWidth="10" markerHeight="10" orient="auto-start-reverse"><circle cx="5" cy="5" r="3.6"/></marker>` +
  `<marker id="${id}-cross" class="lk-flow-head is-cross" viewBox="0 0 10 10" refX="7" refY="5" markerUnits="userSpaceOnUse" markerWidth="10" markerHeight="10" orient="auto-start-reverse"><path d="M 2 1 L 8 9 M 8 1 L 2 9"/></marker>`;

/** The SVG for a laid-out flowchart; `id` is the picture's own (unique on the page). */
export function flowSvg(model: DiagramModel, layout: FlowLayout, id: string): string {
  let v = layout.view;
  const heading = model.title ? measureLabel(labelHtml(model.title), 'title') : undefined;
  if (heading) v = { x: Math.min(v.x, v.x + v.w / 2 - heading.w / 2 - 8), y: v.y - heading.h - 8, w: Math.max(v.w, heading.w + 16), h: v.h + heading.h + 8 };
  const groups = new Map((model.groups ?? []).map((g) => [g.id, g]));
  const out: string[] = [];
  const named = model.title ? ` aria-label="${escape(model.title)}"` : '';
  out.push(
    `<svg id="${id}" class="lk-flow" xmlns="http://www.w3.org/2000/svg" viewBox="${n2(v.x)} ${n2(v.y)} ${n2(v.w)} ${n2(v.h)}" width="100%" style="max-width: ${n2(v.w)}px;" role="graphics-document document" aria-roledescription="flowchart-v2"${named}>`,
    model.description ? `<desc>${escape(model.description)}</desc>` : '',
    `<defs>${MARKERS(id)}</defs>`,
  );
  if (heading && model.title) out.push(`<g class="lk-flow-title" transform="translate(${n2(layout.view.x + layout.view.w / 2 - heading.w / 2)}, ${n2(v.y + 4)})">${label(labelHtml(model.title), 'title', heading)}</g>`);
  out.push('<g class="clusters">');
  for (const [gid, box] of layout.groups) {
    const g = groups.get(gid);
    const size = { w: box.title.w, h: box.title.h };
    out.push(
      `<g class="cluster" id="${id}-${escape(gid)}" data-flow-group="${escape(gid)}">`,
      `<rect class="lk-flow-group" x="${n2(box.x)}" y="${n2(box.y)}" width="${n2(box.w)}" height="${n2(box.h)}" rx="10"${cssAttr(g?.css, SHAPE_CSS)}/>`,
      `<g class="cluster-label" transform="translate(${n2(box.title.x)}, ${n2(box.title.y)})">${label(labelHtml(g?.label ?? gid), 'group', size, cssAttr(readable(g?.css), TEXT_CSS))}</g></g>`,
    );
  }
  out.push('</g><g class="edgePaths">');
  for (const e of model.edges) {
    const drawn = layout.edges.get(e.index);
    if (!drawn || !e.style) continue;
    const end = (mark: 'circle' | 'cross' | undefined) => `url(#${id}-${mark ?? 'head'})`;
    const head = e.style.head === 'arrow' ? ` marker-end="${end(e.ends?.head)}"` : '';
    const tail = e.style.both ? ` marker-start="${end(e.ends?.tail)}"` : '';
    const moving = e.animate ? ` is-animated is-${e.animate}` : '';
    out.push(
      `<path d="${edgePath(drawn.points, drawn.curved)}" id="${id}-${escape(e.mermaidId)}" class="flowchart-link lk-flow-edge${e.line ? ` is-${e.line}` : ''}${moving}" data-edge="true" data-id="${escape(e.mermaidId)}" data-flow-edge="${e.index}"${cssAttr(e.css, SHAPE_CSS)}${head}${tail}/>`,
    );
  }
  out.push('</g><g class="edgeLabels">');
  for (const e of model.edges) {
    const box = layout.edges.get(e.index)?.label;
    if (!box || !e.label) continue;
    out.push(
      `<g class="edgeLabel" data-flow-edge="${e.index}" transform="translate(${n2(box.x + box.w / 2)}, ${n2(box.y + box.h / 2)})"><g class="label" data-id="${escape(e.mermaidId)}" transform="translate(${n2(-box.w / 2)}, ${n2(-box.h / 2)})">`,
      `<rect class="lk-flow-edge-label" x="-4" y="-1" width="${n2(box.w + 8)}" height="${n2(box.h + 2)}" rx="6"/>${label(labelHtml(e.label), 'edge', box, cssAttr(e.css, TEXT_CSS))}</g></g>`,
    );
  }
  out.push('</g><g class="nodes">');
  model.nodes.forEach((n, i) => {
    const box = layout.nodes.get(n.id);
    if (!box) return;
    const form = formOf(n);
    const size = flowMeasure.node(n);
    const cx = box.x + box.w / 2;
    const cy = box.y + box.h / 2;
    const picture = n.image ? pictureSize(n.image, flowMeasure.picture?.(n.image.path)) : undefined;
    const labelY = n.icon ? -box.h / 2 + ICON_TILE + ICON_GAP : picture ? -box.h / 2 + picture.h + ICON_GAP : form === 'hourglass' ? box.h / 2 - size.h : -size.h / 2 + labelShift(form, box.h);
    const kind = n.icon ? 'icon-shape' : n.image ? 'image-shape' : 'node';
    const link = n.link ? ` data-href="${escape(n.link)}"` : '';
    const words = n.icon || n.image || !WORDLESS_FORMS.has(form);
    out.push(
      `<g class="${kind} lk-flow-node" id="${id}-flowchart-${escape(n.id)}-${i}" data-flow-node="${escape(n.id)}"${link} transform="translate(${n2(cx)}, ${n2(cy)})">`,
      n.tooltip || n.link ? `<title>${escape(n.tooltip ?? n.link!)}</title>` : '',
      n.icon ? iconSvg(n.icon.name, n.icon.form, box) : picture ? pictureSvg(n.image!.path, picture, box) : shapeSvg(form, box.w, box.h, cssAttr(n.css, SHAPE_CSS)),
      words ? `<g class="label" transform="translate(${n2(-size.w / 2)}, ${n2(labelY)})">${label(labelHtml(n.label), 'node', size, cssAttr(readable(n.css), TEXT_CSS))}</g>` : '',
      '</g>',
    );
  });
  out.push('</g></svg>');
  return out.join('');
}

/** A picture shape's picture, at the top of its box (pictureFrames.ts frames and clips it). */
function pictureSvg(src: string, size: { w: number; h: number }, box: { w: number; h: number }): string {
  const at = `translate(${n2(-size.w / 2)}, ${n2(-box.h / 2)})`;
  if (!safePicture(src)) return `<rect class="lk-flow-missing" x="${n2(-size.w / 2)}" y="${n2(-box.h / 2)}" width="${n2(size.w)}" height="${n2(size.h)}" rx="4"/>`;
  return `<image href="${escape(src)}" width="${n2(size.w)}" height="${n2(size.h)}" transform="${at}" preserveAspectRatio="xMidYMid meet"/>`;
}

/** Moves a drawn picture's shapes, subgraphs and arrows to `layout` in place (a Freeflow drag), without drawing it again. */
export function patchFlow(svg: SVGSVGElement, layout: FlowLayout): void {
  for (const g of svg.querySelectorAll<SVGGElement>('g[data-flow-node]')) {
    const b = layout.nodes.get(g.dataset.flowNode!);
    if (b) g.setAttribute('transform', `translate(${n2(b.x + b.w / 2)}, ${n2(b.y + b.h / 2)})`);
  }
  for (const g of svg.querySelectorAll<SVGGElement>('g[data-flow-group]')) {
    const b = layout.groups.get(g.dataset.flowGroup!);
    const rect = g.querySelector(':scope > rect');
    if (!b || !rect) continue;
    for (const [k, val] of [['x', b.x], ['y', b.y], ['width', b.w], ['height', b.h]] as const) rect.setAttribute(k, n2(val));
    g.querySelector(':scope > .cluster-label')?.setAttribute('transform', `translate(${n2(b.title.x)}, ${n2(b.title.y)})`);
  }
  for (const p of svg.querySelectorAll<SVGPathElement>('path[data-flow-edge]')) {
    const e = layout.edges.get(Number(p.dataset.flowEdge));
    if (e) p.setAttribute('d', edgePath(e.points, e.curved));
  }
  for (const g of svg.querySelectorAll<SVGGElement>('g.edgeLabel[data-flow-edge]')) {
    const b = layout.edges.get(Number(g.dataset.flowEdge))?.label;
    if (b) g.setAttribute('transform', `translate(${n2(b.x + b.w / 2)}, ${n2(b.y + b.h / 2)})`);
  }
}

// --- Rendering ---

const orderedCache = new PictureCache<FlowLayout>(120);

/** Draws a flowchart Lanka draws itself: Ordered, or Freeflow with `places`. The picture remembers what it drew. */
export async function renderFlow(code: string, opts: { id: string; here?: string; curves: boolean; places?: FlowPlaces }): Promise<FlowPicture> {
  await document.fonts.ready;
  await loadIcons(code);
  const drawn = withGlassRoom(code, opts.here);
  const model = ownFlowchart(drawn);
  if (!model) throw new Error(flowchartProblem(drawn) ?? 'This flowchart can’t be read');
  await loadPictures(model);
  const key = `${opts.curves ? 'c' : 'l'}\u0000${model.nodes.map((n) => (n.image ? JSON.stringify(flowMeasure.picture?.(n.image.path) ?? '') : '')).join('')}\u0000${drawn}`;
  let ordered = orderedCache.get(key);
  if (!ordered) {
    ordered = orderedLayout(model, flowMeasure, { curves: opts.curves });
    orderedCache.set(key, ordered);
  }
  const base = ordered;
  const layout = opts.places ? freeLayout(model, base, opts.places, flowMeasure) : base;
  return { svg: flowSvg(model, layout, opts.id), model, ordered: base, layout };
}
