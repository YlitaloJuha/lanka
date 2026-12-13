// Every flowchart shape form Lanka draws: Mermaid's `@{ shape: … }` names (each form by its short name, with its other
// names), how big each grows around its label, and where its outline lies (for where arrows end).

import type { DiagramNode, Direction, Shape } from './diagram.ts';

/** Each form's short name, then its other names. */
export const FLOW_FORMS = {
  rect: ['proc', 'process', 'rectangle', 'box'],
  rounded: ['event'],
  stadium: ['terminal', 'pill'],
  'fr-rect': ['subprocess', 'subproc', 'framed-rectangle', 'subroutine'],
  cyl: ['db', 'database', 'cylinder'],
  datastore: ['data-store'],
  folder: ['directory'],
  circle: ['circ'],
  bang: [],
  cloud: [],
  diam: ['decision', 'diamond', 'question'],
  hex: ['hexagon', 'prepare'],
  'lean-r': ['lean-right', 'in-out', 'parallelogram'],
  'lean-l': ['lean-left', 'out-in'],
  'trap-b': ['priority', 'trapezoid-bottom', 'trapezoid'],
  'trap-t': ['manual', 'trapezoid-top', 'inv-trapezoid'],
  'dbl-circ': ['double-circle'],
  'notch-rect': ['card', 'notched-rectangle'],
  'lin-rect': ['lined-rectangle', 'lined-process', 'lin-proc', 'shaded-process'],
  'sm-circ': ['start', 'small-circle'],
  'fr-circ': ['stop', 'framed-circle'],
  fork: ['join'],
  hourglass: ['collate'],
  brace: ['comment', 'brace-l'],
  'brace-r': [],
  braces: [],
  bolt: ['com-link', 'lightning-bolt'],
  doc: ['document'],
  delay: ['half-rounded-rectangle'],
  'h-cyl': ['das', 'horizontal-cylinder'],
  'lin-cyl': ['disk', 'lined-cylinder'],
  'curv-trap': ['curved-trapezoid', 'display'],
  'div-rect': ['div-proc', 'divided-rectangle', 'divided-process'],
  tri: ['extract', 'triangle'],
  'win-pane': ['internal-storage', 'window-pane'],
  'f-circ': ['junction', 'filled-circle'],
  'notch-pent': ['loop-limit', 'notched-pentagon'],
  'flip-tri': ['manual-file', 'flipped-triangle'],
  'sl-rect': ['manual-input', 'sloped-rectangle'],
  docs: ['documents', 'st-doc', 'stacked-document'],
  'st-rect': ['procs', 'processes', 'stacked-rectangle'],
  'bow-rect': ['stored-data', 'bow-tie-rectangle'],
  'cross-circ': ['summary', 'crossed-circle'],
  'tag-doc': ['tagged-document'],
  'tag-rect': ['tagged-rectangle', 'tag-proc', 'tagged-process'],
  flag: ['paper-tape'],
  'lin-doc': ['lined-document'],
  odd: ['rect_left_inv_arrow'],
  text: [],
  person: [],
  browser: [],
  bucket: [],
  console: [],
} as const satisfies Record<string, readonly string[]>;
export type FlowForm = keyof typeof FLOW_FORMS;

const BY_NAME = new Map<string, FlowForm>(Object.entries(FLOW_FORMS).flatMap(([form, names]) => [form, ...names].map((n) => [n, form as FlowForm] as const)));

/** A shape name as written (`cylinder`, `db`, `cyl`) → its form, or undefined for a name Mermaid doesn't have. */
export const canonicalForm = (name: string): FlowForm | undefined => BY_NAME.get(name.trim().toLowerCase());

/** The forms of the shapes the popover offers. */
export const SHAPE_FORM: Record<Shape, FlowForm> = {
  box: 'rect',
  rounded: 'rounded',
  stadium: 'stadium',
  diamond: 'diam',
  circle: 'circle',
  hexagon: 'hex',
  parallelogram: 'lean-r',
  trapezoid: 'trap-b',
  subroutine: 'fr-rect',
  database: 'cyl',
  disk: 'lin-cyl',
  document: 'doc',
  documents: 'docs',
  cloud: 'cloud',
  person: 'person',
  processes: 'st-rect',
  other: 'rect',
};

/** The popover's shape for a form; `other` for forms it doesn't offer. */
export const shapeOfForm = (form: FlowForm): Shape => (Object.entries(SHAPE_FORM).find(([s, f]) => f === form && s !== 'other')?.[0] as Shape | undefined) ?? 'other';

/** The form a shape is drawn in. */
export const formOf = (node: Pick<DiagramNode, 'shape' | 'form'>): FlowForm => node.form ?? SHAPE_FORM[node.shape];

/** A form, or a popover shape's name. */
const asForm = (s: string): FlowForm => SHAPE_FORM[s as Shape] ?? canonicalForm(s) ?? 'rect';

/** An hourglass, its label under it. */
export const HOURGLASS = { w: 36, h: 40 };

/** Small marks that carry no words: their label isn't drawn. */
export const WORDLESS_FORMS: ReadonlySet<FlowForm> = new Set(['sm-circ', 'f-circ', 'fr-circ', 'cross-circ', 'fork', 'bolt']);

interface Size {
  w: number;
  h: number;
}

/** A form's box around a label of `text` size; `dir`, for forms that turn with the flow (a fork's bar). */
export function formSize(shape: string, text: Size, dir: Direction = 'TB'): Size {
  const form = asForm(shape);
  const { w, h } = text;
  const round = (s: Size) => ({ w: Math.ceil(s.w), h: Math.ceil(s.h) });
  const base = { w: Math.max(w + 32, 60), h: Math.max(h + 20, 40) };
  const tall = (k: number) => round({ w: base.w, h: base.h + k });
  const wide = (k: number) => round({ w: base.w + k, h: base.h });
  switch (form) {
    case 'diam':
      return round({ w: Math.max(2 * w + 24, 64), h: Math.max(2 * h + 16, 48) });
    case 'circle': {
      const d = Math.max(Math.hypot(w, h) + 16, 48);
      return round({ w: d, h: d });
    }
    case 'dbl-circ': {
      const d = Math.max(Math.hypot(w, h) + 28, 56);
      return round({ w: d, h: d });
    }
    case 'sm-circ':
    case 'f-circ':
      return { w: 14, h: 14 };
    case 'fr-circ':
      return { w: 20, h: 20 };
    case 'cross-circ':
      return { w: 30, h: 30 };
    case 'fork':
      return dir === 'LR' || dir === 'RL' ? { w: 10, h: 70 } : { w: 70, h: 10 };
    case 'bolt':
      return { w: 24, h: 40 };
    case 'stadium': {
      const hh = Math.max(h + 20, 40);
      return round({ w: w + hh, h: hh });
    }
    case 'hex':
    case 'lean-r':
    case 'lean-l':
    case 'trap-b':
    case 'trap-t':
    case 'notch-pent':
    case 'curv-trap': {
      const hh = Math.max(h + 20, 40);
      return round({ w: w + hh / 2 + 32, h: hh });
    }
    case 'odd':
    case 'delay':
      return wide(Math.max(h + 20, 40) / 2);
    case 'cyl':
    case 'lin-cyl':
      return round({ w: Math.max(w + 32, 60), h: Math.max(h + 20, 40) + 16 });
    case 'h-cyl':
      return round({ w: Math.max(w + 32, 60) + 24, h: Math.max(h + 20, 40) });
    case 'cloud':
    case 'bang':
      return round({ w: w + 56, h: Math.max(h + 36, 56) });
    case 'person':
      return round({ w: Math.max(w + 16, 48), h: h + 52 });
    case 'doc':
    case 'lin-doc':
    case 'tag-doc':
      return round({ w: Math.max(w + 32, 60) + (form === 'lin-doc' ? 10 : 0), h: Math.max(h + 20, 40) + 8 });
    case 'docs':
    case 'st-rect':
      return round({ w: Math.max(w + 32, 60) + 8, h: Math.max(h + 20, 40) + 8 });
    case 'fr-rect':
      return round({ w: Math.max(w + 48, 60), h: Math.max(h + 20, 40) });
    case 'lin-rect':
    case 'flag':
    case 'bow-rect':
      return wide(16);
    case 'win-pane':
      return round({ w: base.w + 10, h: base.h + 10 });
    case 'div-rect':
    case 'sl-rect':
    case 'folder':
      return tall(10);
    case 'browser':
    case 'console':
    case 'bucket':
    case 'datastore':
      return tall(14);
    case 'tri':
    case 'flip-tri':
      return round({ w: Math.max(2 * w + 32, 60), h: Math.max(2 * h + 32, 52) });
    case 'hourglass':
      return round({ w: Math.max(w, HOURGLASS.w), h: HOURGLASS.h + 6 + h });
    case 'text':
      return round({ w: w + 8, h: h + 8 });
    case 'brace':
    case 'brace-r':
    case 'braces':
      return round({ w: w + 28, h: h + 16 });
    default:
      return round(base);
  }
}

/** Whether `p` lies inside the form drawn in `box`. */
export function insideForm(shape: string, box: { x: number; y: number; w: number; h: number }, p: { x: number; y: number }): boolean {
  const form = asForm(shape);
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const dx = Math.abs(p.x - cx) / (box.w / 2);
  const dy = Math.abs(p.y - cy) / (box.h / 2);
  if (form === 'diam') return dx + dy <= 1;
  if (form === 'circle' || form === 'dbl-circ' || form === 'sm-circ' || form === 'f-circ' || form === 'fr-circ' || form === 'cross-circ') return dx * dx + dy * dy <= 1;
  if (form === 'tri') return dy <= 1 && dx <= (p.y - box.y) / box.h;
  if (form === 'flip-tri') return dy <= 1 && dx <= (box.y + box.h - p.y) / box.h;
  return dx <= 1 && dy <= 1;
}

/** Forms whose outline is their box: arrows end where the layout ends them. */
export const boxLike = (shape: string) => {
  const f = asForm(shape);
  return f !== 'diam' && f !== 'tri' && f !== 'flip-tri' && !f.endsWith('circ') && f !== 'circle';
};
