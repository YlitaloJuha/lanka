// What the live preview draws in place of Markdown: computed values, pictures, callout icons, and the note's own
// flowcharts (drawn by the note, through `Embeds`, so they keep their popovers).

import { EditorView, WidgetType } from '@codemirror/view';
import type { CalloutKind, EvaluatedRow, InlineMathResult } from '@lanka/core';
import { CALLOUT_LABELS } from '@lanka/core';

import { copyText } from '../ui/CopyButton.tsx';
import { announce } from '../ui/announce.ts';

const SVG = 'http://www.w3.org/2000/svg';

/** Lucide's icons (ISC), as the formatted note draws them. */
const ICONS: Record<CalloutKind | 'code', string> = {
  note: '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
  tip: '<path d="M12 3q1 4 4 6.5t3 5.5a1 1 0 0 1-14 0 5 5 0 0 1 1-3 1 1 0 0 0 5 0c0-2-1.5-3-1.5-5q0-2 2.5-4"/>',
  important: '<path d="M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z"/><path d="M12 15h.01"/><path d="M12 7v4"/>',
  warning: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  caution:
    '<path d="m15 9-6 6"/><path d="M2.586 16.726A2 2 0 0 1 2 15.312V8.688a2 2 0 0 1 .586-1.414l4.688-4.688A2 2 0 0 1 8.688 2h6.624a2 2 0 0 1 1.414.586l4.688 4.688A2 2 0 0 1 22 8.688v6.624a2 2 0 0 1-.586 1.414l-4.688 4.688a2 2 0 0 1-1.414.586H8.688a2 2 0 0 1-1.414-.586z"/><path d="m9 9 6 6"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  success: '<circle cx="12" cy="12" r="10"/><path d="m16 9-5.5 5.5L8 12"/>',
  question: '<circle cx="12" cy="12" r="10"/><path d="M9 9.5a3 2.5 0 016 0c0 2-2 2-3 3.5"/><path d="M12 17h.01"/>',
  example: '<rect width="8" height="4" x="8" y="2" rx="1" ry="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M12 11h4"/><path d="M12 16h4"/><path d="M8 11h.01"/><path d="M8 16h.01"/>',
  quote:
    '<path d="M16 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z"/><path d="M5 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z"/>',
  code: '<path d="m16 18 6-6-6-6"/><path d="m8 6-6 6 6 6"/>',
};

function icon(name: keyof typeof ICONS, size: number, cls: string): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  for (const [k, v] of Object.entries({ width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: cls }))
    svg.setAttribute(k, String(v));
  svg.innerHTML = ICONS[name];
  return svg;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

// --- Computed values ---

/** `!(expr)` as its result, as the formatted note's chip. */
export class MathWidget extends WidgetType {
  r: InlineMathResult;
  constructor(r: InlineMathResult) {
    super();
    this.r = r;
  }
  eq(o: MathWidget) {
    return o.r.lhs === this.r.lhs && o.r.value === this.r.value && o.r.error === this.r.error && o.r.isAssignment === this.r.isAssignment;
  }
  toDOM() {
    return mathChip(this.r);
  }
  ignoreEvent() {
    return false;
  }
}

export function mathChip(r: InlineMathResult): HTMLElement {
  const chip = el('span', `lk-math ${r.error ? 'is-error' : r.isAssignment ? 'is-assign' : 'is-expr'}`);
  chip.append(el('span', 'lk-math-lhs', r.lhs), el('span', 'lk-math-sep', r.error ? ' ⚠ ' : ' = '), el('span', 'lk-math-val', r.value ?? r.error ?? ''));
  return chip;
}

/** An `@` row's result at the end of its line. */
export class RowWidget extends WidgetType {
  r: EvaluatedRow;
  constructor(r: EvaluatedRow) {
    super();
    this.r = r;
  }
  eq(o: RowWidget) {
    return o.r.output === this.r.output && o.r.error === this.r.error;
  }
  toDOM() {
    return this.r.error ? el('span', 'lk-row is-error', `⚠ ${this.r.error}`) : el('span', 'lk-row', `= ${this.r.output}`);
  }
}

// --- Pictures ---

/** Where a picture in a note loads from: the canvas's files for a relative path, other sites through Lanka (`/api/image`), so they never see who reads the note. */
export function pictureUrl(url: string, assetUrl?: (path: string) => string): string | undefined {
  const u = url.trim();
  if (/^https?:\/\//i.test(u)) {
    try {
      return new URL(u).origin === globalThis.location?.origin ? u : `/api/image?u=${encodeURIComponent(u)}`;
    } catch {
      return undefined;
    }
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(u) || u.startsWith('//')) return undefined;
  if (u.startsWith('/') || u.startsWith('#')) return u;
  return assetUrl ? assetUrl(u.replace(/^\.\//, '')) : u;
}

export class ColourWidget extends WidgetType {
  readonly hex: string;
  constructor(hex: string) {
    super();
    this.hex = hex;
  }
  eq(other: ColourWidget) {
    return this.hex === other.hex;
  }
  toDOM() {
    const button = el('button', 'cm-lk-swatch nodrag nopan');
    button.type = 'button';
    button.title = `Copy ${this.hex}`;
    button.setAttribute('aria-label', button.title);
    button.style.backgroundColor = this.hex;
    button.onmousedown = (e) => e.preventDefault();
    button.onclick = async (e) => {
      e.stopPropagation();
      const ok = await copyText(this.hex);
      announce(ok ? `Copied ${this.hex}` : 'Select the colour code to copy it.');
      if (ok) {
        button.classList.add('is-copied');
        setTimeout(() => button.classList.remove('is-copied'), 1200);
      }
    };
    return button;
  }
}

export class ImageWidget extends WidgetType {
  src: string;
  alt: string;
  constructor(src: string, alt: string) {
    super();
    this.src = src;
    this.alt = alt;
  }
  eq(o: ImageWidget) {
    return o.src === this.src && o.alt === this.alt;
  }
  toDOM(view: EditorView) {
    const img = el('img', 'cm-lk-img');
    img.alt = this.alt;
    img.src = this.src;
    img.addEventListener('load', () => view.requestMeasure());
    return img;
  }
  ignoreEvent() {
    return false;
  }
}

// --- Callouts ---

export class CalloutHead extends WidgetType {
  kind: CalloutKind;
  label: boolean;
  constructor(kind: CalloutKind, label: boolean) {
    super();
    this.kind = kind;
    this.label = label;
  }
  eq(o: CalloutHead) {
    return o.kind === this.kind && o.label === this.label;
  }
  toDOM() {
    const head = el('span', 'cm-lk-callout-icon');
    head.append(icon(this.kind, 15, ''));
    if (this.label) head.append(el('span', 'cm-lk-callout-label', CALLOUT_LABELS[this.kind]));
    return head;
  }
  ignoreEvent() {
    return false;
  }
}

// --- The note's own flowcharts ---

/** A diagram (a Mermaid fence Lanka draws, or Lanka's shorthand); `line`: its first line in the page (0-based). */
export interface BlockEmbed {
  kind: 'diagram';
  code: string;
  line: number;
}

/** A link into the project's linked repo, drawn as a chip with its title and state; `bare`: the link's words are its address. */
export interface RepoEmbed {
  kind: 'repo';
  href: string;
  refKey: string;
  bare: boolean;
  text: string;
}

export type EmbedInfo = BlockEmbed | RepoEmbed;

/** The elements the editor gives the note for its flowcharts and cards; the note draws into them (React portals). */
export class Embeds {
  private map = new Map<HTMLElement, EmbedInfo>();
  private shown: [HTMLElement, EmbedInfo][] = [];
  private listeners = new Set<() => void>();
  private queued = false;
  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  };
  list = () => this.shown;
  set(host: HTMLElement, info: EmbedInfo) {
    this.map.set(host, info);
    this.changed();
  }
  remove(host: HTMLElement) {
    if (this.map.delete(host)) this.changed();
  }
  private changed() {
    if (this.queued) return;
    this.queued = true;
    queueMicrotask(() => {
      this.queued = false;
      this.shown = [...this.map];
      for (const l of this.listeners) l();
    });
  }
}

/** Last heights by code, so a block keeps its room while it is drawn again. */
const heights = new Map<string, number>();
const parts = new WeakMap<HTMLElement, { host: HTMLElement; watch: ResizeObserver }>();

export class EmbedWidget extends WidgetType {
  info: BlockEmbed;
  store: Embeds;
  /** Where the caret goes to edit the source. */
  sourceAt: number;
  editable: boolean;
  constructor(info: BlockEmbed, store: Embeds, sourceAt: number, editable = true) {
    super();
    this.info = info;
    this.store = store;
    this.sourceAt = sourceAt;
    this.editable = editable;
  }
  eq(o: EmbedWidget) {
    return o.info.kind === this.info.kind && o.info.code === this.info.code && o.info.line === this.info.line && o.sourceAt === this.sourceAt && o.editable === this.editable;
  }
  get estimatedHeight() {
    return heights.get(this.info.code) ?? 160;
  }
  toDOM(view: EditorView) {
    const box = el('div', `cm-lk-embed is-${this.info.kind}`);
    const host = el('div', 'cm-lk-embed-host');
    box.append(host);
    if (this.editable) {
      const edit = el('button', 'cm-lk-embed-edit');
      edit.type = 'button';
      edit.title = 'Edit the flowchart’s text';
      edit.setAttribute('aria-label', edit.title);
      edit.append(icon('code', 14, ''));
      edit.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        view.dispatch({ selection: { anchor: Number(box.dataset.at) }, scrollIntoView: true });
        view.focus();
      });
      box.append(edit);
    }
    box.dataset.at = String(this.sourceAt);
    const code = this.info.code;
    const watch = new ResizeObserver(() => {
      if (box.offsetHeight) heights.set(code, box.offsetHeight);
      view.requestMeasure();
    });
    watch.observe(box);
    parts.set(box, { host, watch });
    this.store.set(host, this.info);
    return box;
  }
  updateDOM(dom: HTMLElement) {
    const p = parts.get(dom);
    if (!p || !!dom.querySelector(':scope > .cm-lk-embed-edit') !== this.editable) return false;
    dom.dataset.at = String(this.sourceAt);
    this.store.set(p.host, this.info);
    return true;
  }
  destroy(dom: HTMLElement) {
    const p = parts.get(dom);
    if (!p) return;
    p.watch.disconnect();
    this.store.remove(p.host);
  }
  ignoreEvent() {
    return true;
  }
}

/** A link into the linked repo, drawn by the note as a chip (`RepoChip`). */
export class ChipWidget extends WidgetType {
  info: RepoEmbed;
  store: Embeds;
  constructor(info: RepoEmbed, store: Embeds) {
    super();
    this.info = info;
    this.store = store;
  }
  eq(o: ChipWidget) {
    return o.info.href === this.info.href && o.info.refKey === this.info.refKey && o.info.bare === this.info.bare && o.info.text === this.info.text;
  }
  toDOM() {
    const host = el('span', 'cm-lk-chip');
    this.store.set(host, this.info);
    return host;
  }
  destroy(dom: HTMLElement) {
    this.store.remove(dom);
  }
  ignoreEvent() {
    return true;
  }
}

/** A line under a block, from Lanka rather than the note's words. */
export class NoteLineWidget extends WidgetType {
  text: string;
  constructor(text: string) {
    super();
    this.text = text;
  }
  eq(o: NoteLineWidget) {
    return o.text === this.text;
  }
  toDOM() {
    return el('div', 'cm-lk-block-note', this.text);
  }
}
