// Lanka's sequence diagram picture: core's layout (`layoutSequence`) drawn as SVG in the same look as flowcharts
// (theme tokens and fonts through markdown.css, so dark mode comes free).

import { layoutSequence, parseSequence, type SequenceLayout, type SequenceModel } from '@lanka/core';
import { label, labelHtml, measureLabel } from './flowSvg.ts';

const n2 = (v: number) => String(Math.round(v * 100) / 100);
const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]!);

/** Mermaid's `#59;` style entities in sequence text, then Lanka's label HTML. */
const html = (text: string) => labelHtml(text.replace(/#(\d{1,6});/g, (_m, n: string) => `&#${n};`));

const KIND_CLASS = { actor: 'seq-actor', message: 'seq-message', note: 'seq-note', label: 'seq-label', tag: 'seq-tag' } as const;

/** A colour from the text, only as a plain value. */
const safeColour = (c?: string) => (c && /^(#[0-9a-f]{3,8}|[a-z]+|(rgba?|hsla?)\([\d\s.,%/]+\))$/i.test(c) ? c : undefined);

/** The symbol above a participant's name, for kinds other than a plain box. */
function symbol(kind: SequenceModel['participants'][number]['kind'], cx: number, top: number): string {
  const y = top + 6;
  switch (kind) {
    case 'actor':
      return `<g class="lk-seq-symbol"><circle cx="${n2(cx)}" cy="${n2(y + 5)}" r="5"/><path d="M ${n2(cx)} ${n2(y + 10)} V ${n2(y + 20)} M ${n2(cx - 9)} ${n2(y + 13)} H ${n2(cx + 9)} M ${n2(cx)} ${n2(y + 20)} L ${n2(cx - 7)} ${n2(y + 28)} M ${n2(cx)} ${n2(y + 20)} L ${n2(cx + 7)} ${n2(y + 28)}"/></g>`;
    case 'database':
      return `<g class="lk-seq-symbol"><path d="M ${n2(cx - 11)} ${n2(y + 4)} V ${n2(y + 24)} A 11 4 0 0 0 ${n2(cx + 11)} ${n2(y + 24)} V ${n2(y + 4)} A 11 4 0 0 0 ${n2(cx - 11)} ${n2(y + 4)} A 11 4 0 0 0 ${n2(cx + 11)} ${n2(y + 4)}"/></g>`;
    case 'boundary':
      return `<g class="lk-seq-symbol"><path d="M ${n2(cx - 14)} ${n2(y + 4)} V ${n2(y + 24)} M ${n2(cx - 14)} ${n2(y + 14)} H ${n2(cx - 6)}"/><circle cx="${n2(cx + 4)}" cy="${n2(y + 14)}" r="10"/></g>`;
    case 'control':
      return `<g class="lk-seq-symbol"><circle cx="${n2(cx)}" cy="${n2(y + 15)}" r="10"/><path d="M ${n2(cx + 2)} ${n2(y + 1)} L ${n2(cx - 3)} ${n2(y + 5)} L ${n2(cx + 2)} ${n2(y + 9)}"/></g>`;
    case 'entity':
      return `<g class="lk-seq-symbol"><circle cx="${n2(cx)}" cy="${n2(y + 13)}" r="10"/><path d="M ${n2(cx - 10)} ${n2(y + 26)} H ${n2(cx + 10)}"/></g>`;
    case 'collections':
      return `<g class="lk-seq-symbol"><rect x="${n2(cx - 9)}" y="${n2(y + 2)}" width="20" height="16" rx="2"/><rect x="${n2(cx - 13)}" y="${n2(y + 7)}" width="20" height="16" rx="2"/></g>`;
    case 'queue':
      return `<g class="lk-seq-symbol"><path d="M ${n2(cx - 12)} ${n2(y + 8)} H ${n2(cx + 10)} A 4 7 0 0 1 ${n2(cx + 10)} ${n2(y + 22)} H ${n2(cx - 12)} A 4 7 0 0 1 ${n2(cx - 12)} ${n2(y + 8)} Z M ${n2(cx + 10)} ${n2(y + 8)} A 4 7 0 0 0 ${n2(cx + 10)} ${n2(y + 22)}"/></g>`;
    default:
      return '';
  }
}

/** The SVG for a laid-out sequence diagram; `id` is the picture's own (unique on the page). */
export function sequenceSvg(model: SequenceModel, l: SequenceLayout, id: string): string {
  const v = l.view;
  const out: string[] = [];
  const named = model.title ? ` aria-label="${escape(model.title)}"` : '';
  out.push(
    `<svg id="${id}" class="lk-seq" xmlns="http://www.w3.org/2000/svg" viewBox="${n2(v.x)} ${n2(v.y)} ${n2(v.w)} ${n2(v.h)}" width="100%" style="max-width: ${n2(v.w)}px;" role="graphics-document document" aria-roledescription="sequence"${named}>`,
    model.description ? `<desc>${escape(model.description)}</desc>` : '',
    '<defs>',
    `<marker id="${id}-arrow" class="lk-seq-head" viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" markerWidth="10" markerHeight="10" orient="auto-start-reverse"><path d="M 1 1 L 9 5 L 1 9 z"/></marker>`,
    `<marker id="${id}-open" class="lk-seq-head is-open" viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" markerWidth="10" markerHeight="10" orient="auto-start-reverse"><path d="M 1 1 L 9 5 L 1 9"/></marker>`,
    `<marker id="${id}-cross" class="lk-seq-head is-cross" viewBox="0 0 10 10" refX="8" refY="5" markerUnits="userSpaceOnUse" markerWidth="10" markerHeight="10" orient="auto"><path d="M 2 1 L 8 9 M 8 1 L 2 9"/></marker>`,
    '</defs>',
  );
  if (l.title) out.push(`<g transform="translate(${n2(l.title.x)}, ${n2(l.title.y)})">${label(html(l.title.text), 'title', l.title)}</g>`);
  for (const b of l.boxes) {
    const c = safeColour(b.color);
    out.push(`<g class="lk-seq-group"><rect class="lk-seq-box" x="${n2(b.x)}" y="${n2(b.y)}" width="${n2(b.w)}" height="${n2(b.h)}" rx="8"${c ? ` style="fill:${escape(c)}"` : ''}/>`);
    if (b.label) out.push(`<g transform="translate(${n2(b.text.x)}, ${n2(b.text.y)})">${label(html(b.label), 'seq-label', b.text)}</g>`);
    out.push('</g>');
  }
  for (const f of l.frames) {
    const c = safeColour(f.color);
    out.push(`<rect class="lk-seq-frame-box is-${f.type}" x="${n2(f.x)}" y="${n2(f.y)}" width="${n2(f.w)}" height="${n2(f.h)}" rx="4"${c ? ` style="fill:${escape(c)}"` : ''}/>`);
    for (const d of f.dividers) out.push(`<path class="lk-seq-divider" d="M ${n2(f.x)} ${n2(d.y)} H ${n2(f.x + f.w)}"/>`);
  }
  for (const p of l.participants) out.push(`<path class="lk-seq-life" d="M ${n2(p.x)} ${n2(p.start)} V ${n2(p.end)}"/>`);
  for (const a of l.activations) out.push(`<rect class="lk-seq-bar" x="${n2(a.x)}" y="${n2(a.y)}" width="${n2(a.w)}" height="${n2(a.h)}" rx="2"/>`);
  for (const m of l.messages) {
    const head = m.head === 'arrow' ? 'arrow' : m.head === 'open' ? 'open' : m.head === 'cross' ? 'cross' : undefined;
    const end = head ? ` marker-end="url(#${id}-${head})"` : '';
    const start = m.both && head ? ` marker-start="url(#${id}-${head})"` : '';
    const d = m.self ? `M ${n2(m.x1)} ${n2(m.y)} H ${n2(m.x2)} V ${n2(m.y + 24)} H ${n2(m.x1 + 2)}` : `M ${n2(m.x1)} ${n2(m.y)} H ${n2(m.x2)}`;
    out.push(`<path class="lk-seq-message${m.line === 'dotted' ? ' is-dotted' : ''}" d="${d}"${end}${start}/>`);
    if (m.text.text) out.push(`<g transform="translate(${n2(m.text.x)}, ${n2(m.text.y)})">${label(html(m.text.text), 'seq-message', m.text)}</g>`);
    if (m.number !== undefined) {
      const s = String(m.number);
      const r = Math.max(8, 4 + s.length * 3.5);
      out.push(`<g class="lk-seq-number" transform="translate(${n2(m.x1)}, ${n2(m.y)})"><circle r="${n2(r)}"/><text text-anchor="middle" dy="0.35em">${escape(s)}</text></g>`);
    }
  }
  // Block names over lifelines and bars
  for (const f of l.frames) {
    out.push(`<g class="lk-seq-frame is-${f.type}">`);
    if (f.type !== 'rect') {
      const t = f.tag;
      out.push(
        `<path class="lk-seq-tag" d="M ${n2(t.x)} ${n2(t.y)} H ${n2(t.x + t.w)} V ${n2(t.y + t.h - 5)} L ${n2(t.x + t.w - 5)} ${n2(t.y + t.h)} H ${n2(t.x)} Z"/>`,
        `<g transform="translate(${n2(t.x + 8)}, ${n2(t.y + 3)})">${label(f.type, 'seq-tag', { w: t.w - 16, h: t.h - 6 })}</g>`,
      );
      if (f.label) out.push(`<g transform="translate(${n2(f.text.x)}, ${n2(f.text.y)})">${label(html(`[${f.label}]`), 'seq-label', f.text)}</g>`);
    }
    for (const d of f.dividers) if (d.label) out.push(`<g transform="translate(${n2(d.text.x)}, ${n2(d.text.y)})">${label(html(`[${d.label}]`), 'seq-label', d.text)}</g>`);
    out.push('</g>');
  }
  for (const n of l.notes) out.push(`<g class="lk-seq-note-box"><path d="M ${n2(n.x)} ${n2(n.y)} H ${n2(n.x + n.w - 8)} L ${n2(n.x + n.w)} ${n2(n.y + 8)} V ${n2(n.y + n.h)} H ${n2(n.x)} Z"/><g transform="translate(${n2(n.x + 10)}, ${n2(n.y + 10)})">${label(html(n.text), 'seq-note', { w: n.w - 20, h: n.h - 20 })}</g></g>`);
  for (const p of l.participants)
    for (const b of [p.top, p.bottom]) {
      if (!b) continue;
      const plain = p.kind === 'participant';
      const s = measureText(p.label, 'actor');
      out.push(
        `<g class="lk-seq-actor${plain ? '' : ' is-symbol'}" data-participant="${escape(p.id)}">`,
        plain ? `<rect x="${n2(b.x)}" y="${n2(b.y)}" width="${n2(b.w)}" height="${n2(b.h)}" rx="6"/>` : symbol(p.kind, p.x, b.y),
        `<g transform="translate(${n2(p.x - s.w / 2)}, ${n2(plain ? b.y + (b.h - s.h) / 2 : b.y + b.h - 10 - s.h)})">${label(html(p.label), 'seq-actor', s)}</g></g>`,
      );
    }
  for (const x of l.destroys) out.push(`<path class="lk-seq-destroy" d="M ${n2(x.x - 7)} ${n2(x.y - 7)} L ${n2(x.x + 7)} ${n2(x.y + 7)} M ${n2(x.x + 7)} ${n2(x.y - 7)} L ${n2(x.x - 7)} ${n2(x.y + 7)}"/>`);
  out.push('</svg>');
  return out.join('');
}

/** A sequence text's size in the font it is drawn in. */
const measureText = (text: string, kind: keyof typeof KIND_CLASS) => (kind === 'label' && text === '' ? { w: 0, h: 0 } : measureLabel(html(text), KIND_CLASS[kind], kind === 'note' ? 240 : kind === 'message' ? 320 : 200));

/** Draws a sequence diagram; a text it can't read throws, saying which line. */
export async function renderSequence(code: string, id: string): Promise<string> {
  const model = parseSequence(code);
  if ('error' in model) throw new Error(model.error);
  await document.fonts.ready;
  return sequenceSvg(model, layoutSequence(model, measureText), id);
}
