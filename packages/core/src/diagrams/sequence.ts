// Sequence diagrams: Mermaid's `sequenceDiagram` text read into a model, and laid out (participants across, messages
// down, activations, notes, blocks, boxes) from the caller's text sizes, so the same text and sizes give the same picture.

export type SeqKind = 'participant' | 'actor' | 'boundary' | 'control' | 'entity' | 'database' | 'collections' | 'queue';
const KINDS = new Set<SeqKind>(['participant', 'actor', 'boundary', 'control', 'entity', 'database', 'collections', 'queue']);

export interface SeqParticipant {
  id: string;
  label: string;
  kind: SeqKind;
}

export type SeqBlock = 'loop' | 'alt' | 'opt' | 'par' | 'critical' | 'break' | 'rect';

export type SeqItem =
  | {
      kind: 'message';
      from: string;
      to: string;
      text: string;
      line: 'solid' | 'dotted';
      /** `->>` an arrowhead, `-x` a cross, `-)` an open (async) head, `->` none. */
      head: 'arrow' | 'cross' | 'open' | 'none';
      /** `<<->>`: heads at both ends. */
      both?: true;
      /** `->>+`: the target turns active; `-->>-`: the sender stops. */
      activate?: true;
      deactivate?: true;
    }
  | { kind: 'note'; place: 'left' | 'right' | 'over'; at: string[]; text: string }
  | { kind: 'activate' | 'deactivate' | 'create' | 'destroy'; who: string }
  | { kind: 'start'; type: SeqBlock; label: string; color?: string }
  | { kind: 'else'; type: SeqBlock; label: string }
  | { kind: 'end' };

export interface SequenceModel {
  kind: 'sequence';
  participants: SeqParticipant[];
  items: SeqItem[];
  boxes: { label: string; color?: string; members: string[] }[];
  autonumber?: { start: number; step: number };
  title?: string;
  description?: string;
}

// ============================================================================
// The text
// ============================================================================

const ARROWS: [string, Pick<Extract<SeqItem, { kind: 'message' }>, 'line' | 'head' | 'both'>][] = [
  ['<<-->>', { line: 'dotted', head: 'arrow', both: true }],
  ['<<->>', { line: 'solid', head: 'arrow', both: true }],
  ['-->>', { line: 'dotted', head: 'arrow' }],
  ['->>', { line: 'solid', head: 'arrow' }],
  ['--x', { line: 'dotted', head: 'cross' }],
  ['-x', { line: 'solid', head: 'cross' }],
  ['--)', { line: 'dotted', head: 'open' }],
  ['-)', { line: 'solid', head: 'open' }],
  ['-->', { line: 'dotted', head: 'none' }],
  ['->', { line: 'solid', head: 'none' }],
];
// The spelling and precedence of each arrow live in ARROWS. Parse the endpoints separately.
function message(text: string) {
  const colon = text.indexOf(':');
  const line = colon < 0 ? text : text.slice(0, colon);
  for (let i = 1; i < line.length; i++) {
    if (!'<-'.includes(line[i]!)) continue;
    const match = ARROWS.find(([token]) => line.startsWith(token, i));
    if (!match) continue;
    const [token, arrow] = match;
    const dest = line.slice(i + token.length).trim();
    const sign = dest.startsWith('+') || dest.startsWith('-') ? dest[0] : undefined;
    const to = sign ? dest.slice(1).trimStart() : dest;
    if (!to || /^[+-]/.test(to)) return undefined;
    return { from: line.slice(0, i).trim(), to, sign, arrow, text: colon < 0 ? '' : text.slice(colon + 1).trim() };
  }
  return undefined;
}

// Find the first alias separator outside participant metadata.
function aliasAt(declaration: string): number {
  for (let i = 0; i < declaration.length; i++) {
    if (declaration.startsWith('@{', i)) {
      const close = declaration.indexOf('}', i + 2);
      if (close < 0) break;
      i = close;
    } else if (declaration.startsWith('as', i) && /\s/.test(declaration[i - 1] ?? '') && /\s/.test(declaration[i + 2] ?? '')) return i;
  }
  return -1;
}

const PARTICIPANT = /^(create\s+)?(participant|actor)\s([\s\S]+)$/i;
const NOTE = /^note\s+(left of|right of|over)\s+([^\s:][^:]*):([\s\S]*)$/i;
const START = /^(loop|alt|opt|par|par_over|critical|break|rect)\b([\s\S]*)$/;
const ELSE = /^(else|and|option)\b([\s\S]*)$/;
const ELSE_OF: Record<string, SeqBlock> = { else: 'alt', and: 'par', option: 'critical' };
const IGNORED = /^(links?|properties|details)\b/;

/** CSS colour names a `box` line may start with. */
const COLOUR_NAMES = new Set(
  'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen transparent'.split(
    ' ',
  ),
);
const COLOUR_CALL = /^(?:rgba?|hsla?)\([\d\s.,%/]+\)/i;

/** A colour a `box` or `rect` line starts with, and the words after it. */
function colourFirst(rest: string): { color?: string; label: string } {
  const call = COLOUR_CALL.exec(rest);
  if (call) return { color: call[0], label: rest.slice(call[0].length).trim() };
  const word = /^(#[0-9a-f]{3,8}|[a-z]+)(?:\s+|$)/i.exec(rest);
  if (word && (word[1]!.startsWith('#') || COLOUR_NAMES.has(word[1]!.toLowerCase()))) return { color: word[1]!, label: rest.slice(word[0].length).trim() };
  return { label: rest.trim() };
}

/** Reads a sequence diagram, or says which line it can't read. */
export function parseSequence(code: string): SequenceModel | { error: string } {
  const raw = code.split('\n');
  const participants: SeqParticipant[] = [];
  const items: SeqItem[] = [];
  const boxes: SequenceModel['boxes'] = [];
  const open: ({ block: SeqBlock } | { box: number })[] = [];
  let autonumber: SequenceModel['autonumber'];
  let title: string | undefined;
  let front: string | undefined;
  let description: string | undefined;
  let header = false;
  const known = (id: string, kind: SeqKind = 'participant', label = id) => {
    const p = participants.find((x) => x.id === id);
    if (p) return p;
    const made = { id, label, kind };
    participants.push(made);
    const box = open.findLast((o) => 'box' in o);
    if (box && 'box' in box) boxes[box.box]!.members.push(id);
    return made;
  };
  let i = 0;
  while (i < raw.length && !raw[i]!.trim()) i++;
  if (raw[i]?.trim() === '---') {
    for (i++; i < raw.length && raw[i]!.trim() !== '---'; i++) front ??= /^title\s*:([\s\S]*)$/.exec(raw[i]!)?.[1]?.trim().replace(/^(["'])(.*)\1$/, '$2');
    i++;
  }
  for (; i < raw.length; i++) {
    const no = i + 1;
    const t = raw[i]!.trim().replace(/;$/, '').trim();
    if (!t || t.startsWith('%%')) continue;
    const wrong = { error: `Line ${no} isn’t sequence diagram syntax: ${t}` };
    if (!header) {
      if (!/^sequenceDiagram\b/.test(t)) return { error: 'A sequence diagram starts with sequenceDiagram' };
      header = true;
      continue;
    }
    let m: RegExpExecArray | null;
    if (/^accDescr\s*\{/.test(t)) {
      const lines = [t.replace(/^accDescr\s*\{/, '')];
      while (!lines.at(-1)!.includes('}') && i + 1 < raw.length) lines.push(raw[++i]!);
      description = lines
        .join('\n')
        .replace(/\}[\s\S]*$/, '')
        .split('\n')
        .map((x) => x.trim())
        .filter(Boolean)
        .join('\n');
    } else if ((m = /^accDescr\s*:([\s\S]*)$/.exec(t))) description = m[1]!.trimStart();
    else if ((m = /^accTitle\s*:([\s\S]*)$/.exec(t))) title ??= m[1]!.trimStart();
    else if ((m = /^title(?:\s*:|\s)([\s\S]*)$/.exec(t))) title = m[1]!.trimStart();
    else if ((m = /^autonumber(?:\s+(\d+))?(?:\s+(\d+))?$/.exec(t))) autonumber = { start: Number(m[1] ?? 1), step: Number(m[2] ?? 1) };
    else if (t === 'autonumber off') autonumber = undefined;
    else if (IGNORED.test(t)) continue;
    else if ((m = PARTICIPANT.exec(t))) {
      const declaration = m[3]!.trim();
      const alias = aliasAt(declaration);
      const label = alias < 0 ? undefined : declaration.slice(alias + 2).trim();
      const spec = alias < 0 ? declaration : declaration.slice(0, alias).trimEnd();
      // Only a trailing metadata block counts. A closing brace earlier in the ID is literal.
      const start = spec.endsWith('}') ? spec.indexOf('@{', spec.lastIndexOf('}', spec.length - 2) + 1) : -1;
      const meta = start < 0 ? '' : spec.slice(start + 2, -1);
      const id = start < 0 ? spec : spec.slice(0, start).trimEnd();
      if (!id) return wrong;
      const typed = /"?type"?\s*:\s*"?([a-z]+)"?/i.exec(meta)?.[1]?.toLowerCase() as SeqKind | undefined;
      const kind: SeqKind = typed && KINDS.has(typed) ? typed : (m[2]!.toLowerCase() as SeqKind);
      const existing = participants.find((x) => x.id === id);
      if (existing) Object.assign(existing, { kind, ...(label ? { label } : {}) });
      else known(id, kind, label ?? id);
      if (m[1]) items.push({ kind: 'create', who: id });
    } else if ((m = /^destroy\s([\s\S]+)$/.exec(t))) items.push({ kind: 'destroy', who: known(m[1]!.trim()).id });
    else if ((m = /^(activate|deactivate)\s([\s\S]+)$/.exec(t))) items.push({ kind: m[1] as 'activate' | 'deactivate', who: known(m[2]!.trim()).id });
    else if ((m = NOTE.exec(t))) {
      const at = m[2]!.split(',').map((x) => known(x.trim()).id);
      const place = m[1]!.toLowerCase().startsWith('left') ? 'left' : m[1]!.toLowerCase().startsWith('right') ? 'right' : 'over';
      items.push({ kind: 'note', place, at: place === 'over' ? at.slice(0, 2) : at.slice(0, 1), text: m[3]!.trim() });
    } else if ((m = /^box\b([\s\S]*)$/.exec(t))) {
      const { color, label } = colourFirst(m[1]!.trimStart());
      open.push({ box: boxes.length });
      boxes.push({ label, ...(color ? { color } : {}), members: [] });
    } else if ((m = START.exec(t))) {
      const type = (m[1] === 'par_over' ? 'par' : m[1]) as SeqBlock;
      open.push({ block: type });
      if (type === 'rect') {
        const { color, label } = colourFirst(m[2]!.trimStart());
        items.push({ kind: 'start', type, label, ...(color ? { color } : {}) });
      } else items.push({ kind: 'start', type, label: m[2]!.trim() });
    } else if ((m = ELSE.exec(t))) {
      const type = ELSE_OF[m[1]!]!;
      const inner = open.at(-1);
      if (!inner || !('block' in inner) || inner.block !== type) return { error: `Line ${no}: ${m[1]} outside ${type === 'alt' ? 'an alt' : `a ${type}`} block` };
      items.push({ kind: 'else', type, label: m[2]!.trim() });
    } else if (t === 'end') {
      const closed = open.pop();
      if (!closed) return { error: `Line ${no}: end without a block` };
      if ('block' in closed) items.push({ kind: 'end' });
    } else {
      const flow = message(t);
      if (!flow) return wrong;
      const from = known(flow.from).id;
      const to = known(flow.to).id;
      items.push({ kind: 'message', from, to, text: flow.text, ...flow.arrow, ...(flow.sign === '+' ? { activate: true } : flow.sign === '-' ? { deactivate: true } : {}) });
    }
  }
  if (!header) return { error: 'A sequence diagram starts with sequenceDiagram' };
  const left = open.at(-1);
  if (left) return { error: 'block' in left ? `A ${left.block} block has no end` : 'A box has no end' };
  const named = title ?? front;
  return { kind: 'sequence', participants, items, boxes, ...(autonumber ? { autonumber } : {}), ...(named ? { title: named } : {}), ...(description ? { description } : {}) };
}

// ============================================================================
// The layout
// ============================================================================

export interface SeqBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A text's drawn size, in the font it is drawn in. */
export type SeqMeasure = (text: string, kind: 'actor' | 'message' | 'note' | 'label' | 'tag') => { w: number; h: number };

export interface SequenceLayout {
  view: SeqBox;
  title?: SeqBox & { text: string };
  participants: (SeqParticipant & { x: number; top: SeqBox; bottom?: SeqBox; start: number; end: number })[];
  messages: (Pick<Extract<SeqItem, { kind: 'message' }>, 'line' | 'head' | 'both'> & { x1: number; x2: number; y: number; self?: true; text: SeqBox & { text: string }; number?: number })[];
  notes: (SeqBox & { text: string })[];
  frames: (SeqBox & { type: SeqBlock; label: string; color?: string; tag: SeqBox; dividers: { y: number; label: string; text: SeqBox }[]; text: SeqBox })[];
  activations: SeqBox[];
  boxes: (SeqBox & { label: string; color?: string; text: SeqBox })[];
  destroys: { x: number; y: number }[];
}

const MARGIN = 10;
const GAP = 36;
const PAD = 10;
const ROW = 14;
const SELF_W = 36;
const SELF_H = 24;
const BAR = 10;
const SYMBOL = 30;

/** Participants across, messages and notes down in order; blocks framed round what they hold. */
export function layoutSequence(model: SequenceModel, measure: SeqMeasure): SequenceLayout {
  const ps = model.participants;
  const col = new Map(ps.map((p, i) => [p.id, i]));
  // --- Across ---
  const label = ps.map((p) => measure(p.label, 'actor'));
  const boxW = label.map((s) => Math.ceil(Math.max(s.w + 2 * 16, 90)));
  const boxH = Math.ceil(Math.max(...label.map((s) => s.h), 16) + 2 * PAD + (ps.some((p) => p.kind !== 'participant') ? SYMBOL + 4 : 0));
  const boxOf = new Map(model.boxes.flatMap((b, k) => b.members.map((m) => [m, k] as const)));
  const gap = ps.slice(1).map((p, i) => boxW[i]! / 2 + boxW[i + 1]! / 2 + (boxOf.get(ps[i]!.id) !== boxOf.get(p.id) ? GAP + 2 * PAD : GAP));
  /** Room for `w` between columns a < b: the last gap grows. */
  const need = (a: number, b: number, w: number) => {
    if (a >= b) return;
    const have = gap.slice(a, b).reduce((s, g) => s + g, 0);
    if (have < w) gap[b - 1]! += w - have;
  };
  let leftRoom = 0;
  let rightRoom = 0;
  for (const it of model.items) {
    if (it.kind === 'message') {
      const t = measure(it.text, 'message');
      const [a, b] = [col.get(it.from)!, col.get(it.to)!];
      if (a === b) {
        if (a < gap.length) need(a, a + 1, Math.max(t.w + 24, SELF_W + 12) + boxW[a + 1]! / 2);
        else rightRoom = Math.max(rightRoom, t.w + 24);
      } else need(Math.min(a, b), Math.max(a, b), t.w + 32);
    } else if (it.kind === 'note') {
      const t = measure(it.text, 'note');
      const w = t.w + 2 * PAD;
      const a = col.get(it.at[0]!)!;
      if (it.place === 'right') {
        if (a < gap.length) need(a, a + 1, w + 12 + boxW[a + 1]! / 2);
        else rightRoom = Math.max(rightRoom, w + 12);
      } else if (it.place === 'left') {
        if (a > 0) need(a - 1, a, w + 12 + boxW[a - 1]! / 2);
        else leftRoom = Math.max(leftRoom, w + 12);
      } else if (it.at.length > 1) need(Math.min(a, col.get(it.at[1]!)!), Math.max(a, col.get(it.at[1]!)!), w - 40);
    }
  }
  const xs: number[] = [];
  ps.forEach((_p, i) => xs.push(i ? xs[i - 1]! + gap[i - 1]! : MARGIN + boxW[0]! / 2 + (model.boxes.length ? PAD : 0)));

  // --- Down ---
  const titleSize = model.title ? measure(model.title, 'label') : undefined;
  const boxLabelH = model.boxes.length ? Math.max(...model.boxes.map((b) => (b.label ? measure(b.label, 'label').h : 0))) + 8 : 0;
  const top = MARGIN + (titleSize ? titleSize.h + 12 : 0) + boxLabelH;
  const created = new Set(model.items.flatMap((i) => (i.kind === 'create' ? [i.who] : [])));
  const out: SequenceLayout = { view: { x: 0, y: 0, w: 0, h: 0 }, participants: [], messages: [], notes: [], frames: [], activations: [], boxes: [], destroys: [] };
  const tops = new Map<string, SeqBox>();
  const ends = new Map<string, number>();
  for (const p of ps) if (!created.has(p.id)) tops.set(p.id, { x: xs[col.get(p.id)!]! - boxW[col.get(p.id)!]! / 2, y: top, w: boxW[col.get(p.id)!]!, h: boxH });
  let y = top + boxH + 20;
  const active = new Map<string, number[]>();
  const depth = (id: string) => active.get(id)?.length ?? 0;
  const barEdge = (id: string, toward: number) => {
    const d = depth(id);
    const x = xs[col.get(id)!]!;
    return d ? x + Math.sign(toward - x) * (BAR / 2 + (d - 1) * (BAR / 2)) : x;
  };
  const open = (id: string, at: number) => active.set(id, [...(active.get(id) ?? []), at]);
  const close = (id: string, at: number) => {
    const stack = active.get(id);
    const from = stack?.pop();
    if (from === undefined) return;
    const d = stack!.length;
    out.activations.push({ x: xs[col.get(id)!]! - BAR / 2 + d * (BAR / 2), y: from, w: BAR, h: Math.max(at - from, 8) });
  };
  let lastMessage: number | undefined;
  let number = model.autonumber?.start;
  const numbering = model.autonumber;
  const pendingCreate = new Set<string>();
  const pendingDestroy = new Set<string>();
  // Blocks: their start, the columns they reach, dividers
  type Open = { type: SeqBlock; label: string; color?: string; y: number; lo: number; hi: number; dividers: { y: number; label: string }[] };
  const frames: Open[] = [];
  const reach = (lo: number, hi: number) => {
    for (const f of frames) [f.lo, f.hi] = [Math.min(f.lo, lo), Math.max(f.hi, hi)];
  };
  const labelRow = (text: string) => Math.max(measure(text || 'x', 'label').h, 16) + 10;
  for (const it of model.items) {
    if (it.kind === 'message') {
      const t = measure(it.text, 'message');
      const self = it.from === it.to;
      const making = pendingCreate.has(it.to);
      const lineY = y + Math.max(it.text ? t.h + 6 : 4, making ? boxH / 2 + 2 : 0);
      if (making) {
        const c = col.get(it.to)!;
        tops.set(it.to, { x: xs[c]! - boxW[c]! / 2, y: lineY - boxH / 2, w: boxW[c]!, h: boxH });
        pendingCreate.delete(it.to);
      }
      if (it.activate && !self) open(it.to, lineY);
      const x1 = barEdge(it.from, xs[col.get(it.to)!]! + (self ? 1 : 0));
      let x2 = self ? x1 + SELF_W : barEdge(it.to, xs[col.get(it.from)!]!);
      if (making) x2 = xs[col.get(it.to)!]! + (x1 < xs[col.get(it.to)!]! ? -1 : 1) * (boxW[col.get(it.to)!]! / 2);
      const tx = self ? x1 + 8 : (x1 + x2) / 2 - t.w / 2;
      out.messages.push({
        line: it.line,
        head: it.head,
        ...(it.both ? { both: true } : {}),
        x1,
        x2,
        y: lineY,
        ...(self ? { self: true as const } : {}),
        text: { x: tx, y: lineY - 4 - t.h, w: t.w, h: t.h, text: it.text },
        ...(numbering && number !== undefined ? { number } : {}),
      });
      if (number !== undefined && numbering) number += numbering.step;
      if (self && it.activate) open(it.to, lineY);
      if (it.deactivate) close(it.from, lineY);
      for (const id of [it.from, it.to])
        if (pendingDestroy.has(id)) {
          pendingDestroy.delete(id);
          ends.set(id, lineY);
          out.destroys.push({ x: xs[col.get(id)!]!, y: lineY });
        }
      const [a, b] = [col.get(it.from)!, col.get(it.to)!];
      reach(Math.min(a, b), Math.max(a, b));
      lastMessage = lineY;
      y = lineY + (self ? SELF_H : 0) + (making ? boxH / 2 : 0) + ROW;
    } else if (it.kind === 'note') {
      const t = measure(it.text, 'note');
      const w = t.w + 2 * PAD;
      const h = t.h + 2 * PAD;
      const a = xs[col.get(it.at[0]!)!]!;
      const b = it.at[1] !== undefined ? xs[col.get(it.at[1])!]! : a;
      const [lo, hi] = [Math.min(a, b), Math.max(a, b)];
      const x = it.place === 'left' ? a - 12 - w : it.place === 'right' ? a + 12 : lo === hi ? lo - Math.max(w, 80) / 2 : lo - 24;
      const width = it.place === 'over' ? (lo === hi ? Math.max(w, 80) : Math.max(w, hi - lo + 48)) : w;
      const nx = it.place === 'over' && lo !== hi && width > hi - lo + 48 ? (lo + hi) / 2 - width / 2 : x;
      out.notes.push({ x: nx, y: y, w: width, h, text: it.text });
      reach(col.get(it.at[0]!)!, it.at[1] !== undefined ? col.get(it.at[1])! : col.get(it.at[0]!)!);
      y += h + ROW;
    } else if (it.kind === 'activate') open(it.who, lastMessage ?? y);
    else if (it.kind === 'deactivate') close(it.who, Math.max(lastMessage ?? y, y - ROW, (active.get(it.who)?.at(-1) ?? 0) + 8));
    else if (it.kind === 'create') pendingCreate.add(it.who);
    else if (it.kind === 'destroy') pendingDestroy.add(it.who);
    else if (it.kind === 'start') {
      frames.push({ type: it.type, label: it.label, ...(it.color ? { color: it.color } : {}), y, lo: Infinity, hi: -Infinity, dividers: [] });
      y += it.type === 'rect' ? 10 : labelRow(it.label) + 6;
    } else if (it.kind === 'else') {
      const f = frames.at(-1)!;
      y += 2;
      f.dividers.push({ y, label: it.label });
      y += labelRow(it.label) + 4;
    } else if (it.kind === 'end') {
      const f = frames.pop()!;
      y += 4;
      const lo = Number.isFinite(f.lo) ? f.lo : 0;
      const hi = Number.isFinite(f.hi) ? f.hi : ps.length - 1;
      // Inner blocks sit inside outer ones
      const inset = Math.max(12, 34 - frames.length * 8);
      let x0 = xs[lo]! - inset - (lo === hi ? boxW[lo]! / 2 - 20 : 0);
      let x1 = xs[hi]! + inset + (lo === hi ? boxW[hi]! / 2 - 20 : 0);
      // Self messages and notes inside stretch it to the right
      for (const m of out.messages) if (m.y > f.y && m.y < y) x1 = Math.max(x1, m.text.x + m.text.w + 8, m.x2 + 8);
      for (const n of out.notes) if (n.y > f.y && n.y < y) [x0, x1] = [Math.min(x0, n.x - 8), Math.max(x1, n.x + n.w + 8)];
      const tag = f.type === 'rect' ? { w: 0, h: 0 } : measure(f.type, 'tag');
      const text = measure(f.label ? `[${f.label}]` : '', 'label');
      out.frames.push({
        type: f.type,
        label: f.label,
        ...(f.color ? { color: f.color } : {}),
        x: x0,
        y: f.y,
        w: x1 - x0,
        h: y - f.y,
        tag: { x: x0, y: f.y, w: tag.w + 16, h: tag.h + 6 },
        text: { x: x0 + tag.w + 24, y: f.y + 3, w: text.w, h: text.h },
        dividers: f.dividers.map((d) => {
          const s = measure(d.label ? `[${d.label}]` : '', 'label');
          return { ...d, text: { x: (x0 + x1) / 2 - s.w / 2, y: d.y + 4, w: s.w, h: s.h } };
        }),
      });
      if (frames.length) reach(lo, hi);
      y += ROW;
    }
  }
  for (const [id] of active) while (depth(id)) close(id, y - ROW / 2);
  out.frames.sort((a, b) => a.y - b.y || a.x - b.x);
  const bottomY = y + 6;
  out.participants = ps.map((p, i) => {
    const t = tops.get(p.id) ?? { x: xs[i]! - boxW[i]! / 2, y: top, w: boxW[i]!, h: boxH };
    const gone = ends.has(p.id);
    const bottom = gone ? undefined : { x: xs[i]! - boxW[i]! / 2, y: bottomY, w: boxW[i]!, h: boxH };
    return { ...p, x: xs[i]!, top: t, ...(bottom ? { bottom } : {}), start: t.y + t.h, end: gone ? ends.get(p.id)! : bottomY };
  });
  for (const [k, b] of model.boxes.entries()) {
    const members = out.participants.filter((p) => b.members.includes(p.id));
    if (!members.length) continue;
    const x0 = Math.min(...members.map((p) => p.top.x)) - PAD;
    const x1 = Math.max(...members.map((p) => p.top.x + p.top.w)) + PAD;
    const s = b.label ? measure(b.label, 'label') : { w: 0, h: 0 };
    out.boxes.push({ x: x0, y: top - boxLabelH, w: x1 - x0, h: bottomY + boxH + PAD - (top - boxLabelH), label: b.label, ...(b.color ? { color: b.color } : {}), text: { x: (x0 + x1) / 2 - s.w / 2, y: top - boxLabelH + 4, w: s.w, h: s.h } });
    void k;
  }
  // --- The whole picture ---
  const all: SeqBox[] = [
    ...out.participants.flatMap((p) => [p.top, ...(p.bottom ? [p.bottom] : [])]),
    ...out.notes,
    ...out.frames,
    ...out.boxes,
    ...out.messages.map((m) => m.text),
    ...out.messages.map((m) => ({ x: Math.min(m.x1, m.x2), y: m.y, w: Math.abs(m.x2 - m.x1), h: m.self ? SELF_H : 0 })),
  ];
  const x0 = Math.min(...all.map((b) => b.x), MARGIN - leftRoom, 0) - MARGIN;
  const x1 = Math.max(...all.map((b) => b.x + b.w), (xs.at(-1) ?? 0) + rightRoom, 40) + MARGIN;
  const y1 = Math.max(...all.map((b) => b.y + b.h), y) + MARGIN;
  if (titleSize && model.title) out.title = { x: (x0 + x1) / 2 - titleSize.w / 2, y: MARGIN, w: titleSize.w, h: titleSize.h, text: model.title };
  out.view = { x: Math.floor(x0), y: 0, w: Math.ceil(x1 - Math.floor(x0)), h: Math.ceil(y1) };
  return out;
}
