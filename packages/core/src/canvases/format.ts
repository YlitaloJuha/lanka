// Canvas folder format: canvas.json schema, forgiving decode, canonical encode, page split.
// Successor of Weave's CanvasFolderStore.swift (CanvasManifest / CanvasFolderCodec).

import { webUrl } from '../syntax/links.ts';

export const FORMAT_VERSION = 1;
export const PAGE_BREAK = '<!-- page -->';
export const TEXT_NODE = 'smartNode';
export const FILE_NODE = 'file';
/** A whole canvas as a note of its own: `lens.canvas` names it; no body. */
export const CANVAS_NODE = 'canvas';
export const DEFAULT_CANVAS_TITLE = 'Untitled Canvas';
export const DEFAULT_NODE_WIDTH = 280;
/** A note added now: twice a saved note's default, so there's room to write. */
export const NEW_NOTE_WIDTH = 2 * DEFAULT_NODE_WIDTH;

type Extras = { [extra: string]: unknown };

export interface Viewport extends Extras {
  centerX: number;
  centerY: number;
  zoom: number;
}

export interface Overrides extends Extras {
  mathAngleMode?: string;
  blockShadows?: string;
  snapToGrid?: string;
  pushNodes?: string;
}

export interface GroupManifest extends Extras {
  id: string;
  title: string;
  accentColorHex: string;
  createdAt: string;
  memberIDs: string[];
}

export interface BlockStyle extends Extras {
  accentHex?: string;
  backgroundHex?: string;
  fontFamily?: string;
  borderStyle?: string;
  hideHeader: boolean;
  isLocked: boolean;
  isCollapsed: boolean;
}

export interface TextMeta extends Extras {
  title?: string;
  customWidth?: number;
  customHeight?: number;
}

/** Spec tracking: where an item stands. No state: not tracked. Late is worked out from `due`, never stored. */
export const TRACK_STATES = ['not-planned', 'planned', 'in-progress', 'done'] as const;
export type TrackState = (typeof TRACK_STATES)[number];
export const isTrackState = (v: unknown): v is TrackState => typeof v === 'string' && (TRACK_STATES as readonly string[]).includes(v);

/** An owner as written: a mention token `@[Name](user:<id>)`, an email or a name. */
export const MAX_OWNER = 200;

/** A calendar date `YYYY-MM-DD`; a full ISO time is cut to its date. Anything else is undefined. */
export function trackDate(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T[\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(v.trim());
  if (!m) return undefined;
  const d = new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!));
  return d.getUTCFullYear() === +m[1]! && d.getUTCMonth() === +m[2]! - 1 && d.getUTCDate() === +m[3]! ? `${m[1]}-${m[2]}-${m[3]}` : undefined;
}

const owner = (v: unknown): string | undefined => {
  const t = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
  return t && t.length <= MAX_OWNER ? t : undefined;
};

/** How much an item matters, most first: Mermaid's Kanban priorities (Very High … Very Low) as ids. */
export const TRACK_PRIORITIES = ['very-high', 'high', 'medium', 'low', 'very-low'] as const;
export type TrackPriority = (typeof TRACK_PRIORITIES)[number];
export const isTrackPriority = (v: unknown): v is TrackPriority => typeof v === 'string' && (TRACK_PRIORITIES as readonly string[]).includes(v);

/** A priority as written: an id, or words ("Very High"). */
export function trackPriority(v: unknown): TrackPriority | undefined {
  const id = typeof v === 'string' ? v.trim().toLowerCase().replace(/[\s_]+/g, '-') : '';
  return isTrackPriority(id) ? id : undefined;
}

/** An estimate: a number from 0 up to this, kept to two decimals (its unit is the project's). */
export const MAX_ESTIMATE = 10_000;

export function trackEstimate(v: unknown): number | undefined {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v.trim()) : v;
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= MAX_ESTIMATE ? Math.round(n * 100) / 100 : undefined;
}

/** Labels: free words, a few per item. */
export const MAX_LABELS = 10;
export const MAX_LABEL = 40;

/** One label: no commas or line breaks, spaces collapsed. */
export function trackLabel(v: unknown): string | undefined {
  const t = typeof v === 'string' ? v.replace(/[,\n\r]/g, ' ').replace(/\s+/g, ' ').trim() : '';
  return t && t.length <= MAX_LABEL ? t : undefined;
}

/** Labels from a list or a comma-separated text: each once (any case), at most `MAX_LABELS`. */
export function trackLabels(v: unknown): string[] | undefined {
  const raw = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : [];
  const out: string[] = [];
  for (const x of raw) {
    const l = trackLabel(x);
    if (l && !out.some((o) => o.toLowerCase() === l.toLowerCase()) && out.length < MAX_LABELS) out.push(l);
  }
  return out.length ? out : undefined;
}

/** The milestone an item belongs to, by name (a few at most are read; Lanka writes one). */
export const MAX_MILESTONES = 4;
export const MAX_MILESTONE = 60;

/** One milestone name: no commas or line breaks, spaces collapsed. */
export function trackMilestone(v: unknown): string | undefined {
  const t = typeof v === 'string' ? v.replace(/[,\n\r]/g, ' ').replace(/\s+/g, ' ').trim() : '';
  return t && t.length <= MAX_MILESTONE ? t : undefined;
}

/** Milestone names from a list: each once (any case), at most `MAX_MILESTONES`. */
export function trackMilestones(v: unknown): string[] | undefined {
  const out: string[] = [];
  for (const x of Array.isArray(v) ? v : []) {
    const m = trackMilestone(x);
    if (m && !out.some((o) => o.toLowerCase() === m.toLowerCase()) && out.length < MAX_MILESTONES) out.push(m);
  }
  return out.length ? out : undefined;
}

/** Another item, as written in a parent or blocker: `#<shape>` (in the same note; `#<diagram>:<shape>` to pick a
 *  diagram), `<noteId>`, or `<noteId>#<shape>`. */
const ITEM_REF = /^([A-Za-z0-9_-]{1,80})?(?:#(?:(\d{1,4}):)?([^\s,#:]{1,80}))?$/;
export const MAX_BLOCKERS = 20;

export function trackRef(v: unknown): string | undefined {
  const t = typeof v === 'string' ? v.trim() : '';
  const m = ITEM_REF.exec(t);
  return m && (m[1] || m[3]) ? t : undefined;
}

/** A repo path as Lanka asks a host for it: relative, no `..`, plain characters; undefined when it isn't one. `spaces`
 *  lets a name hold spaces (not at either end of a folder or file name). */
export function cleanSourcePath(p: string, spaces = false): string | undefined {
  const path = p.trim().replace(/^\.?\/+/, '');
  // Route folders hold brackets and parentheses, and names may be in any language; never what a shell or a `%% lanka` part would read
  const plain = "\\p{L}\\p{N}_@+.,=()\\[\\]&'#%!~\\-";
  const part = spaces ? `[${plain}](?:[${plain} ]*[${plain}])?` : `[${plain}]+`;
  if (!path || path.length > 300 || !new RegExp(`^${part}(/${part})*$`, 'u').test(path) || path.split('/').some((s) => s === '..' || s === '.')) return undefined;
  return path;
}

/** Repo files an item is about (git files): a few per item, each a path from the repo's root. */
export const MAX_FILES = 20;
export const MAX_FILE = 300;

/** One repo path as an item keeps it: cleaned by `cleanSourcePath` (spaces allowed), a folder ending in `/`. */
export function trackFile(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const t = v.trim();
  const folder = t.endsWith('/');
  let end = t.length;
  while (end && t[end - 1] === '/') end--;
  const path = cleanSourcePath(t.slice(0, end), true);
  return path && path.length + (folder ? 1 : 0) <= MAX_FILE ? `${path}${folder ? '/' : ''}` : undefined;
}

/** Paths from a list: each once (exact case, as Git has them), at most `MAX_FILES`. */
export function trackFiles(v: unknown): string[] | undefined {
  const out: string[] = [];
  for (const x of Array.isArray(v) ? v : []) {
    const f = trackFile(x);
    if (f && !out.includes(f) && out.length < MAX_FILES) out.push(f);
  }
  return out.length ? out : undefined;
}

/** A linked path covers `path`: the same file, or a folder (`src/`) that holds it. */
export const fileCovers = (linked: string, path: string): boolean => linked === path || (linked.endsWith('/') && path.startsWith(linked));

/** An item's paths meet a filter (the Tasks filter): one covers the other, whichever is the folder. A filter typed without its slash counts as a folder too. */
export function filesMatch(files: string[] | undefined, filter: string): boolean {
  const inside = filter.endsWith('/') ? filter : `${filter}/`;
  return !!files?.some((f) => fileCovers(f, filter) || fileCovers(inside, f));
}

export function trackRefs(v: unknown): string[] | undefined {
  const out = [...new Set((Array.isArray(v) ? v : []).flatMap((x) => trackRef(x) ?? []))].slice(0, MAX_BLOCKERS);
  return out.length ? out : undefined;
}

/** A ref's parts: its note (none: the same note) and shape (with its diagram number when given). */
export function itemRefParts(ref: string): { nodeId?: string; diagram?: number; shape?: string } | undefined {
  const m = ITEM_REF.exec(ref.trim());
  if (!m || !(m[1] || m[3])) return undefined;
  return { ...(m[1] ? { nodeId: m[1] } : {}), ...(m[2] ? { diagram: Number(m[2]) } : {}), ...(m[3] ? { shape: m[3] } : {}) };
}

export interface BlockManifest extends Extras {
  id: string;
  type: string;
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
  pinnedToFront: boolean;
  createdAt: string;
  updatedAt: string;
  markdownMode: string;
  style: BlockStyle;
  content?: string;
  text?: TextMeta;
  file?: Extras;
  /** Spec tracking (any node): its state, start and due dates, owner, priority, estimate, labels, milestones, parent, blockers and repo files. */
  state?: TrackState;
  start?: string;
  due?: string;
  owner?: string;
  priority?: TrackPriority;
  estimate?: number;
  labels?: string[];
  /** The project's milestones it belongs to, by name (`trackMilestones`). */
  milestones?: string[];
  /** Item refs (`trackRef`). */
  parent?: string;
  blockedBy?: string[];
  /** Repo paths it is about (`trackFiles`): a folder ends in `/`. */
  files?: string[];
  /** A canvas note's canvas (`CANVAS_NODE`). */
  lens?: { canvas: string };
}

export interface CanvasManifest extends Extras {
  format: number;
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  isPinned: boolean;
  viewport: Viewport;
  accentColorHex?: string;
  backgroundStyleRaw?: string;
  canvasColorHex?: string;
  overrides: Overrides;
  groups: GroupManifest[];
  blocks: BlockManifest[];
}

/** A canvas in memory: manifest plus Text Node bodies (raw Markdown) keyed by node id. */
export interface FolderDoc {
  manifest: CanvasManifest;
  bodies: Record<string, string>;
}

// --- Primitive coercion ---

const ID_RE = /^[A-Za-z0-9_-]{1,80}$/;

export const isSafeId = (v: unknown): v is string => typeof v === 'string' && ID_RE.test(v);

export const newId = (): string => crypto.randomUUID().toUpperCase();

export const isoNow = (): string => toISO(Date.now());

/** Today in this computer's time zone, as `YYYY-MM-DD`. */
export function todayIso(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const toISO = (ms: number): string => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const obj = (v: unknown): Record<string, unknown> => (isObject(v) ? v : {});

const num = (v: unknown, def: number): number => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : def;
};

const optNum = (v: unknown): number | undefined => {
  const n = num(v, NaN);
  return Number.isNaN(n) ? undefined : n;
};

const bool = (v: unknown, def: boolean): boolean =>
  typeof v === 'boolean' ? v : v === 'true' ? true : v === 'false' ? false : def;

const str = (v: unknown, def: string): string => (typeof v === 'string' ? v : def);

const optStr = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

const date = (v: unknown, fallback: string): string => {
  if (typeof v !== 'string' && typeof v !== 'number') return fallback;
  const ms = new Date(v).getTime();
  return Number.isNaN(ms) ? fallback : toISO(ms);
};

const id = (v: unknown): string => (isSafeId(v) ? v : newId());

// --- Forgiving decode ---

export interface DecodeOptions {
  /** Used for missing or invalid dates (the server passes canvas.json's mtime). */
  fallbackDate?: string;
}

/** Decodes a parsed canvas.json. Any key may be missing; unknown keys pass through. */
export function decodeManifest(raw: unknown, opts: DecodeOptions = {}): CanvasManifest {
  if (!isObject(raw)) throw new Error('canvas.json must be a JSON object');
  const fallback = opts.fallbackDate ?? isoNow();
  const vp = obj(raw.viewport);
  const ov = obj(raw.overrides);
  return {
    ...withoutInk(raw),
    format: num(raw.format, FORMAT_VERSION),
    id: id(raw.id),
    title: str(raw.title, DEFAULT_CANVAS_TITLE),
    createdAt: date(raw.createdAt, fallback),
    updatedAt: date(raw.updatedAt, fallback),
    isPinned: bool(raw.isPinned, false),
    viewport: { ...vp, centerX: num(vp.centerX, 0), centerY: num(vp.centerY, 0), zoom: num(vp.zoom, 1) },
    accentColorHex: optStr(raw.accentColorHex),
    backgroundStyleRaw: optStr(raw.backgroundStyleRaw),
    canvasColorHex: optStr(raw.canvasColorHex),
    overrides: {
      ...ov,
      mathAngleMode: optStr(ov.mathAngleMode),
      blockShadows: optStr(ov.blockShadows),
      snapToGrid: optStr(ov.snapToGrid),
      pushNodes: optStr(ov.pushNodes),
    },
    groups: Array.isArray(raw.groups) ? raw.groups.filter(isObject).map((g) => decodeGroup(g, fallback)) : [],
    blocks: Array.isArray(raw.blocks) ? raw.blocks.filter(isObject).map((b) => decodeBlock(b, fallback)) : [],
  };
}

/** Old files' pen strokes (`ink`, on the manifest and on blocks): the pen is gone, so they drop on decode. */
const withoutInk = ({ ink: _ink, ...rest }: Record<string, unknown>) => rest;

function decodeGroup(raw: Record<string, unknown>, fallback: string): GroupManifest {
  return {
    ...raw,
    id: id(raw.id),
    title: str(raw.title, ''),
    accentColorHex: str(raw.accentColorHex, ''),
    createdAt: date(raw.createdAt, fallback),
    memberIDs: Array.isArray(raw.memberIDs) ? raw.memberIDs.filter(isSafeId) : [],
  };
}

function decodeBlock(raw: Record<string, unknown>, fallback: string): BlockManifest {
  const st = obj(raw.style);
  const block: BlockManifest = {
    ...withoutInk(raw),
    id: id(raw.id),
    type: str(raw.type, TEXT_NODE),
    x: num(raw.x, 0),
    y: num(raw.y, 0),
    w: num(raw.w, DEFAULT_NODE_WIDTH),
    h: num(raw.h, 0),
    z: Math.trunc(num(raw.z, 0)),
    pinnedToFront: bool(raw.pinnedToFront, false),
    createdAt: date(raw.createdAt, fallback),
    updatedAt: date(raw.updatedAt, fallback),
    markdownMode: str(raw.markdownMode, 'auto'),
    style: {
      ...st,
      accentHex: optStr(st.accentHex),
      backgroundHex: optStr(st.backgroundHex),
      fontFamily: optStr(st.fontFamily),
      borderStyle: optStr(st.borderStyle),
      hideHeader: bool(st.hideHeader, false),
      isLocked: bool(st.isLocked, false),
      isCollapsed: bool(st.isCollapsed, false),
    },
    content: isSafeRelPath(raw.content) ? raw.content : undefined,
    text: undefined,
    file: isObject(raw.file) ? raw.file : undefined,
    state: isTrackState(raw.state) ? raw.state : undefined,
    start: trackDate(raw.start),
    due: trackDate(raw.due),
    owner: owner(raw.owner),
    priority: trackPriority(raw.priority),
    estimate: trackEstimate(raw.estimate),
    labels: trackLabels(raw.labels),
    milestones: trackMilestones(raw.milestones),
    parent: trackRef(raw.parent),
    blockedBy: trackRefs(raw.blockedBy),
    files: trackFiles(raw.files),
    lens: isObject(raw.lens) && isSafeId(raw.lens.canvas) ? { canvas: raw.lens.canvas } : undefined,
  };
  if (isObject(raw.text)) {
    const t = raw.text;
    block.text = {
      ...t,
      title: optStr(t.title),
      customWidth: optNum(t.customWidth),
      customHeight: optNum(t.customHeight),
    };
  }
  return block;
}

// --- Link cards (gone since 2026-11): a file node with `file.websiteURL` reads as a note holding its link ---

/** A note's text for a link: the bare address when it's http(s) (Markdown links it), else in code; then any description. */
export function linkNoteText(url: string, description?: string): string {
  const link = webUrl(url) ?? `\`${url.replace(/`/g, '')}\``;
  return description?.trim() ? `${link}\n\n${description.trim()}` : link;
}

/** A relative path that stays inside the canvas folder. */
export function isSafeRelPath(v: unknown): v is string {
  if (typeof v !== 'string' || v === '' || v.length > 255) return false;
  if (v.startsWith('/') || v.includes('\\') || v.includes('\0') || /^[A-Za-z]:/.test(v)) return false;
  return v.split('/').every((seg) => seg !== '' && seg !== '.' && seg !== '..');
}

/** Body path derived from a node's type and id, used when `content` is omitted. */
export function defaultContentPath(block: Pick<BlockManifest, 'id' | 'type'>): string | undefined {
  if (block.type === TEXT_NODE) return `text/${block.id}.md`;
  if (block.type === FILE_NODE) return `files/${block.id}.json`;
  return undefined;
}

// --- Canonical encode ---

/** JSON with sorted keys, 2-space indent, trailing newline. Undefined values are dropped. */
export function stableStringify(value: unknown): string {
  return (
    JSON.stringify(
      value,
      (_k, v) =>
        isObject(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]])) : v,
      2,
    ) + '\n'
  );
}

/** Canonical manifest: text nodes get canonical `content` paths, nodes and groups get a stable order. */
export function canonicalManifest(m: CanvasManifest): CanvasManifest {
  const blocks = m.blocks
    .map((b) => (b.type === TEXT_NODE ? { ...b, content: defaultContentPath(b) } : b))
    .sort((a, b) => a.z - b.z || cmp(a.createdAt, b.createdAt) || cmp(a.id, b.id));
  const groups = [...m.groups].sort((a, b) => cmp(a.createdAt, b.createdAt) || cmp(a.id, b.id));
  return { ...m, format: FORMAT_VERSION, blocks, groups };
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export const encodeManifest = (m: CanvasManifest): string => stableStringify(canonicalManifest(m));

// --- Text bodies and pages ---

export const normalizeNewlines = (s: string): string => s.replace(/\r\n?/g, '\n');

const PAGE_LINE = /^[ \t]*<!--\s*page\s*-->[ \t]*$/;

/** Splits a Text Node body into pages at `<!-- page -->` lines. Always returns at least one page. */
export function splitPages(md: string): string[] {
  const pages: string[] = [];
  let current: string[] = [];
  for (const line of normalizeNewlines(md).split('\n')) {
    if (PAGE_LINE.test(line)) {
      pages.push(current.join('\n'));
      current = [];
    } else current.push(line);
  }
  pages.push(current.join('\n'));
  return pages;
}

export const joinPages = (pages: readonly string[]): string => pages.join(`\n${PAGE_BREAK}\n`);

// --- Constructors ---

export function newBlock(fields: Partial<BlockManifest> = {}, now = isoNow()): BlockManifest {
  return decodeBlock({ createdAt: now, updatedAt: now, ...fields, id: fields.id ?? newId() }, now);
}

// --- Folder naming ---

/** Folder name for a canvas title: path and Windows-reserved characters become '-'. */
export function sanitizeFolderName(title: string): string {
  const clean = title.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/^[\s.]+/, '');
  let end = Math.min(clean.length, 120);
  if (end && /[\ud800-\udbff]/.test(clean[end - 1]!)) end--;
  while (end && /[\s.]/.test(clean[end - 1]!)) end--;
  if (!end) return DEFAULT_CANVAS_TITLE;
  // A Windows device name remains reserved even when it has an extension.
  return clean.slice(0, end).replace(/^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?=\.|$)/i, '$1-');
}
