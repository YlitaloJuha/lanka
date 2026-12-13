// The project doc (`project:<p>`): what a project's members share besides its canvases, one Y.Doc per project.
//
//   meta        Y.Map    name, estimateUnit, autoDone, watchOff, repo (never tokens), createdAt
//   canvases    Y.Map    canvas id → ProjectCanvas (plain)
//   milestones  Y.Map    id → milestone (plain); their history is the engine's journal
//   comments    Y.Map    thread id → Y.Map { canvasId, nodeId, quote?, ask?, resolved?, comments: Y.Array<DocComment> }
//   votes       Y.Map    `<canvas>/<node>/<person>/<shape>` → { at, name? } (or at alone)
//   reviews     Y.Map    `<canvas>/<node>/<person>/<id>` → { at, name?, snapshot }
//   agreements  Y.Map    old contract agreements, no longer written: kept so they move and go with their canvas
//   updates     Y.Array  ProjectUpdate
//   notices     Y.Array  pings with no other trace (the engine's doc code carries them across a move; nothing here reads them)
//
// Votes and agreements keep one key per person: a nested map per item, made by two engines at once, would keep only one
// side's. Members are not here (any member could add people): the host writes them to `access:<p>`. Writers check their input,
// then change the doc in one transaction with ORIGIN_PROJECT (or `act.origin`); readers skip what they can't read.

import * as Y from 'yjs';
import { ESTIMATE_UNITS, MILESTONE_KINDS, type CanvasArea, type EstimateUnit, type MilestoneKind, type MilestonePatch, type TemplateMark, type TemplateScope } from '../api.ts';
import { LIMITS, PICTURES } from '../base/limits.ts';
import type { CommentFile } from '../api.ts';
import { isSafeId, newId, trackDate, trackMilestone } from '../canvases/format.ts';
import type { GitHostKind, RepoLinkSpec } from '../git/git-hosts.ts';
import type { NoteQuote } from '../syntax/quote.ts';
import { MAX_MILESTONE_ALIASES, MAX_MILESTONE_GOAL, MAX_MILESTONE_TAG, MAX_PROJECT_MILESTONES, milestoneDatesProblem } from '../tracking/milestones.ts';
import { area, compact, fail, folderName, id, num, oneOf, person, pick, readAll, readArea, rec, stamp, str, strs, text, tx, type DocAct } from './values.ts';

export const ORIGIN_PROJECT = 'lanka:project';
export const PROJECT_HEALTH = ['on-track', 'at-risk', 'off-track'] as const;
const GIT_HOST_KINDS: readonly GitHostKind[] = ['github', 'gitlab', 'gitea', 'forgejo', 'git'];
const TEMPLATE_SCOPES: readonly TemplateScope[] = ['project', 'all'];

export type ProjectHealth = (typeof PROJECT_HEALTH)[number];

const meta = (doc: Y.Doc) => doc.getMap<unknown>('meta');
const canvases = (doc: Y.Doc) => doc.getMap<unknown>('canvases');
const milestones = (doc: Y.Doc) => doc.getMap<unknown>('milestones');
const comments = (doc: Y.Doc) => doc.getMap<unknown>('comments');
const votes = (doc: Y.Doc) => doc.getMap<unknown>('votes');
const agreements = (doc: Y.Doc) => doc.getMap<unknown>('agreements');
const reviews = (doc: Y.Doc) => doc.getMap<unknown>('reviews');
const updates = (doc: Y.Doc) => doc.getArray<unknown>('updates');

// --- Doc names ---

export const projectDocName = (projectId: string) => `project:${id(projectId, 'The project')}`;
/** Who did something, and when. */
export interface Stamp {
  by: string;
  at: string;
  /** Their name then, when the writer kept it. */
  name?: string;
}

/** Who did something, by name; `id` when it was a person (not Lanka or Git). */
export interface Actor {
  id?: string;
  name: string;
}

const readActor = (v: unknown): Actor | undefined => {
  const r = rec(v);
  const name = str(r?.name);
  return name ? compact({ id: str(r?.id), name }) : undefined;
};

const checkActor = (a: Actor): Actor => compact({ id: a.id === undefined ? undefined : person(a.id), name: text(a.name, LIMITS.title, 'The name') });

// --- Meta ---

/** The linked Git repository: where it is and which branch, never a token (tokens stay on each machine). */
export interface ProjectRepo extends RepoLinkSpec {
  branch: string;
}

export interface ProjectMeta {
  name: string;
  estimateUnit?: EstimateUnit;
  autoDone?: true;
  watchOff?: true;
  repo?: ProjectRepo;
  createdAt: string;
}

/** A value sets it, `null` or `false` clears it. */
export interface ProjectMetaPatch {
  name?: string;
  estimateUnit?: EstimateUnit | null;
  autoDone?: boolean;
  watchOff?: boolean;
  repo?: ProjectRepo | null;
}

const readRepo = (v: unknown): ProjectRepo | undefined => {
  const r = rec(v);
  const kind = pick(r?.kind, GIT_HOST_KINDS);
  const [webBase, path, branch] = [str(r?.webBase), str(r?.path), str(r?.branch)];
  return kind && webBase && path && branch ? { kind, webBase, path, branch } : undefined;
};

function checkRepo(v: ProjectRepo): ProjectRepo {
  const webBase = text(v.webBase, 300, 'The host address');
  if (!/^https?:\/\/[^/\s]+(\/\S*)?$/.test(webBase) || webBase.endsWith('/')) fail('The host address is http(s)://host, with no slash at the end');
  const path = text(v.path, 300, 'The repository');
  if (!/^[^/\s]+(\/[^/\s]+)+$/.test(path)) fail('The repository is owner/name');
  return { kind: oneOf(v.kind, GIT_HOST_KINDS, 'The host kind'), webBase, path, branch: text(v.branch, LIMITS.title, 'The branch') };
}

export function projectMeta(doc: Y.Doc): ProjectMeta {
  const m = meta(doc);
  return compact({
    name: str(m.get('name')) ?? '',
    estimateUnit: pick(m.get('estimateUnit'), ESTIMATE_UNITS),
    autoDone: m.get('autoDone') === true ? (true as const) : undefined,
    watchOff: m.get('watchOff') === true ? (true as const) : undefined,
    repo: readRepo(m.get('repo')),
    createdAt: str(m.get('createdAt')) ?? '',
  });
}

export function setProjectMeta(doc: Y.Doc, patch: ProjectMetaPatch, act: DocAct = {}): void {
  const sets: [string, unknown][] = [];
  if (patch.name !== undefined) sets.push(['name', text(patch.name, LIMITS.title, 'The project name')]);
  if (patch.estimateUnit !== undefined) sets.push(['estimateUnit', patch.estimateUnit === null ? undefined : oneOf(patch.estimateUnit, ESTIMATE_UNITS, 'The estimate unit')]);
  if (patch.autoDone !== undefined) sets.push(['autoDone', patch.autoDone || undefined]);
  if (patch.watchOff !== undefined) sets.push(['watchOff', patch.watchOff || undefined]);
  if (patch.repo !== undefined) sets.push(['repo', patch.repo === null ? undefined : checkRepo(patch.repo)]);
  tx(doc, act.origin ?? ORIGIN_PROJECT, () => {
    for (const [k, v] of sets) {
      if (v === undefined) meta(doc).delete(k);
      else meta(doc).set(k, v);
    }
  });
}

// --- Canvases ---

export interface ProjectCanvas {
  id: string;
  title: string;
  /** Its folder in the project's library folder. */
  folder: string;
  /** The canvas whose shape holds it (the Projects tree nests it there). */
  holder?: string;
  /** Offered as a team template in New canvas. */
  template?: TemplateMark;
  trashedAt?: string;
  trashedBy?: Actor;
  createdBy: string;
  createdAt: string;
}

/** A value sets it, `null` clears it. */
export interface ProjectCanvasPatch {
  title?: string;
  folder?: string;
  holder?: string | null;
  template?: TemplateMark | null;
}

const readTemplate = (v: unknown): TemplateMark | undefined => {
  const r = rec(v);
  const scope = pick(r?.scope, TEMPLATE_SCOPES);
  return scope ? compact({ scope, description: str(r?.description) }) : undefined;
};

const checkTemplate = (t: TemplateMark): TemplateMark =>
  compact({ scope: oneOf(t.scope, TEMPLATE_SCOPES, 'The template scope'), description: t.description === undefined ? undefined : text(t.description, LIMITS.description, 'The description', true) || undefined });

function readCanvas(v: unknown, key: string): ProjectCanvas | undefined {
  const r = rec(v);
  const [title, folder, createdBy, createdAt] = [str(r?.title), str(r?.folder), str(r?.createdBy), str(r?.createdAt)];
  if (!isSafeId(key) || title === undefined || !folder || !createdBy || !createdAt) return undefined;
  return compact({ id: key, title, folder, holder: str(r?.holder), template: readTemplate(r?.template), trashedAt: str(r?.trashedAt), trashedBy: readActor(r?.trashedBy), createdBy, createdAt });
}

export const canvasEntry = (doc: Y.Doc, canvasId: string): ProjectCanvas | undefined => readCanvas(canvases(doc).get(canvasId), canvasId);

const byCreated = (a: ProjectCanvas, b: ProjectCanvas) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);

/** The project's canvases out of the trash, oldest first. */
export const projectCanvases = (doc: Y.Doc): ProjectCanvas[] => readAll(canvases(doc), readCanvas).filter((c) => !c.trashedAt).sort(byCreated);

/** Its canvases in the trash, latest first. */
export const trashedCanvases = (doc: Y.Doc): ProjectCanvas[] =>
  readAll(canvases(doc), readCanvas)
    .filter((c) => c.trashedAt)
    .sort((a, b) => b.trashedAt!.localeCompare(a.trashedAt!) || a.id.localeCompare(b.id));

const mustCanvas = (doc: Y.Doc, canvasId: string): ProjectCanvas => canvasEntry(doc, canvasId) ?? fail('The project has no such canvas');

function putCanvas(doc: Y.Doc, c: ProjectCanvas, act: DocAct): void {
  const { id: canvasId, ...plain } = c;
  tx(doc, act.origin ?? ORIGIN_PROJECT, () => canvases(doc).set(canvasId, compact(plain)));
}

export function updateCanvas(doc: Y.Doc, canvasId: string, patch: ProjectCanvasPatch, act: DocAct = {}): void {
  const c = { ...mustCanvas(doc, canvasId) };
  if (patch.title !== undefined) c.title = text(patch.title, LIMITS.title, 'The title');
  if (patch.folder !== undefined) c.folder = folderName(patch.folder);
  if (patch.holder !== undefined) c.holder = patch.holder === null ? undefined : id(patch.holder, 'The holder');
  if (c.holder === canvasId) fail('A canvas cannot hold itself');
  if (patch.template !== undefined) c.template = patch.template === null ? undefined : checkTemplate(patch.template);
  putCanvas(doc, c, act);
}

/** Moves it to the trash (a canvas already there keeps its date; one with no name for who did it gets `by`'s). */
export function trashCanvas(doc: Y.Doc, canvasId: string, act: DocAct = {}, by?: Actor): void {
  const c = mustCanvas(doc, canvasId);
  if (!c.trashedAt) putCanvas(doc, { ...c, trashedAt: stamp(act), trashedBy: by && checkActor(by) }, act);
  else if (by && !c.trashedBy) putCanvas(doc, { ...c, trashedBy: checkActor(by) }, act);
}

export function restoreCanvas(doc: Y.Doc, canvasId: string, act: DocAct = {}): void {
  const c = mustCanvas(doc, canvasId);
  if (c.trashedAt) putCanvas(doc, { ...c, trashedAt: undefined, trashedBy: undefined }, act);
}

/** The canvas moved to another project: its entry leaves; threads, votes, agreements and reviews stay for the move to carry. */
export function dropCanvas(doc: Y.Doc, canvasId: string, act: DocAct = {}): void {
  if (canvases(doc).has(canvasId)) tx(doc, act.origin ?? ORIGIN_PROJECT, () => canvases(doc).delete(canvasId));
}

/** Removes it for good, with its comment threads, votes, agreements and reviews. */
export function purgeCanvas(doc: Y.Doc, canvasId: string, act: DocAct = {}): void {
  mustCanvas(doc, canvasId);
  tx(doc, act.origin ?? ORIGIN_PROJECT, () => {
    canvases(doc).delete(canvasId);
    takeData(doc, canvasId);
  });
}

// --- Milestones ---

export interface ProjectMilestone {
  id: string;
  name: string;
  kind: MilestoneKind;
  /** `YYYY-MM-DD`. */
  start?: string;
  due?: string;
  goal?: string;
  /** The Git tag that ships it. */
  tag?: string;
  /** Former names, latest first: items that still use one count in it. */
  aliases: string[];
  closedAt?: string;
  closedBy?: Actor;
  /** A release with its tag shipped it (closing it too). */
  shippedAt?: string;
  /** The release that shipped it. */
  shipped?: { tag: string; url: string };
  /** Its place in the project's order. */
  order: number;
  createdBy?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface MilestoneInput {
  name: string;
  /** Who made it. */
  by?: string;
  kind?: MilestoneKind;
  start?: string;
  due?: string;
  goal?: string;
  tag?: string;
}

function readMilestone(v: unknown, key: string): ProjectMilestone | undefined {
  const r = rec(v);
  const name = str(r?.name);
  if (!name) return undefined;
  return compact({
    id: key,
    name,
    kind: pick(r?.kind, MILESTONE_KINDS) ?? 'release',
    start: str(r?.start),
    due: str(r?.due),
    goal: str(r?.goal),
    tag: str(r?.tag),
    aliases: strs(r?.aliases),
    closedAt: str(r?.closedAt),
    closedBy: readActor(r?.closedBy),
    shippedAt: str(r?.shippedAt),
    shipped: readShipped(r?.shipped),
    order: num(r?.order) ?? 0,
    createdBy: str(r?.createdBy),
    createdAt: str(r?.createdAt),
    updatedAt: str(r?.updatedAt),
  });
}

const readShipped = (v: unknown): ProjectMilestone['shipped'] => {
  const r = rec(v);
  const [tag, url] = [str(r?.tag), str(r?.url)];
  return tag && url !== undefined ? { tag, url } : undefined;
};

/** The project's milestones in its order. */
export const milestonesOf = (doc: Y.Doc): ProjectMilestone[] => readAll(milestones(doc), readMilestone).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));

export const milestoneOf = (doc: Y.Doc, milestoneId: string): ProjectMilestone | undefined => readMilestone(milestones(doc).get(milestoneId), milestoneId);

const mustMilestone = (doc: Y.Doc, milestoneId: string): ProjectMilestone => milestoneOf(doc, milestoneId) ?? fail('The project has no such milestone');

function milestoneName(v: unknown): string {
  const n = trackMilestone(v);
  if (!n) fail('A milestone’s name is 1 to 60 characters, no commas');
  if (n!.toLowerCase() === 'none') fail('“none” means no milestone: pick another name');
  return n!;
}

const optional = (v: string | null | undefined, now: string | undefined, max: number, what: string) => (v === undefined ? now : v === null ? undefined : text(v, max, what, true) || undefined);

/** Its dates as given (null clears), checked: valid, and it ends no earlier than it starts. */
function milestoneDates(kind: MilestoneKind, start: string | undefined, due: string | undefined) {
  const problem = milestoneDatesProblem(kind, start, due);
  if (problem) fail(problem);
  return { start: start && trackDate(start), due: due && trackDate(due) };
}

/** Writes `list` (changed entries only), and drops `name` from the others' former names. */
function putMilestones(doc: Y.Doc, list: ProjectMilestone[], act: DocAct): void {
  tx(doc, act.origin ?? ORIGIN_PROJECT, () => {
    for (const { id: key, ...plain } of list) milestones(doc).set(key, compact(plain));
  });
}

function freeName(all: ProjectMilestone[], name: string, self: string): ProjectMilestone[] {
  if (all.some((m) => m.id !== self && m.name.toLowerCase() === name.toLowerCase())) fail(`The project already has a milestone named ${name}`);
  return all.filter((m) => m.id !== self && m.aliases.some((a) => a.toLowerCase() === name.toLowerCase())).map((m) => ({ ...m, aliases: m.aliases.filter((a) => a.toLowerCase() !== name.toLowerCase()) }));
}

export function addMilestone(doc: Y.Doc, input: MilestoneInput, act: DocAct = {}): string {
  const all = milestonesOf(doc);
  const name = milestoneName(input.name);
  const kind = oneOf(input.kind ?? 'release', MILESTONE_KINDS, 'The kind');
  const milestoneId = newId();
  const freed = freeName(all, name, milestoneId);
  if (all.length >= MAX_PROJECT_MILESTONES) fail(`A project keeps at most ${MAX_PROJECT_MILESTONES} milestones: delete old ones first`);
  const at = stamp(act);
  const m: ProjectMilestone = compact({
    id: milestoneId,
    name,
    kind,
    ...milestoneDates(kind, input.start, input.due),
    goal: optional(input.goal, undefined, MAX_MILESTONE_GOAL, 'The goal'),
    tag: optional(input.tag, undefined, MAX_MILESTONE_TAG, 'The tag'),
    aliases: [],
    order: all.reduce((max, x) => Math.max(max, x.order + 1), 0),
    createdBy: input.by === undefined ? undefined : person(input.by),
    createdAt: at,
    updatedAt: at,
  });
  putMilestones(doc, [m, ...freed], act);
  return milestoneId;
}

/** Name, kind, dates, goal and tag. A new name keeps the old one as a former name. */
export function updateMilestone(doc: Y.Doc, milestoneId: string, patch: MilestonePatch, act: DocAct = {}): void {
  const all = milestonesOf(doc);
  const m = mustMilestone(doc, milestoneId);
  const name = patch.name === undefined ? m.name : milestoneName(patch.name);
  const freed = name === m.name ? [] : freeName(all, name, milestoneId);
  const kind = patch.kind === undefined ? m.kind : oneOf(patch.kind, MILESTONE_KINDS, 'The kind');
  const lower = (s: string) => s.toLowerCase();
  const aliases = name === m.name ? m.aliases : [m.name, ...m.aliases.filter((a) => lower(a) !== lower(m.name) && lower(a) !== lower(name))].slice(0, MAX_MILESTONE_ALIASES);
  const next: ProjectMilestone = compact({
    ...m,
    name,
    kind,
    ...milestoneDates(kind, patch.start === undefined ? m.start : (patch.start ?? undefined), patch.due === undefined ? m.due : (patch.due ?? undefined)),
    goal: optional(patch.goal, m.goal, MAX_MILESTONE_GOAL, 'The goal'),
    tag: optional(patch.tag, m.tag, MAX_MILESTONE_TAG, 'The tag'),
    aliases,
    updatedAt: stamp(act),
  });
  putMilestones(doc, [next, ...freed], act);
}

export function closeMilestone(doc: Y.Doc, milestoneId: string, act: DocAct = {}, by?: Actor): void {
  const m = mustMilestone(doc, milestoneId);
  if (m.closedAt) fail(`${m.name} is closed already`);
  const at = stamp(act);
  putMilestones(doc, [compact({ ...m, closedAt: at, closedBy: by && checkActor(by), updatedAt: at })], act);
}

/** Opens it again; a shipped release loses its tag, which would ship it again at once. */
export function reopenMilestone(doc: Y.Doc, milestoneId: string, act: DocAct = {}): void {
  const m = mustMilestone(doc, milestoneId);
  if (!m.closedAt) fail(`${m.name} is open`);
  putMilestones(doc, [compact({ ...m, closedAt: undefined, closedBy: undefined, shippedAt: undefined, shipped: undefined, tag: m.shipped ? undefined : m.tag, updatedAt: stamp(act) })], act);
}

/** The project's order: the ids given first, in that order, the rest after as they were. */
export function orderMilestones(doc: Y.Doc, ids: string[], act: DocAct = {}): void {
  const all = milestonesOf(doc);
  const known = new Set(all.map((m) => m.id));
  const first = [...new Set(ids.filter((i) => known.has(i)))];
  const order = [...first, ...all.map((m) => m.id).filter((i) => !first.includes(i))];
  const byId = new Map(all.map((m) => [m.id, m]));
  putMilestones(
    doc,
    order.flatMap((i, k) => (byId.get(i)!.order === k ? [] : [{ ...byId.get(i)!, order: k }])),
    act,
  );
}

export function deleteMilestone(doc: Y.Doc, milestoneId: string, act: DocAct = {}): void {
  mustMilestone(doc, milestoneId);
  tx(doc, act.origin ?? ORIGIN_PROJECT, () => milestones(doc).delete(milestoneId));
}

// --- Comments ---

/** A picture or PDF on a comment: the blob (`sha256`) and what it is. `id` names its bytes on this machine. */
export interface DocFile extends CommentFile {
  sha256: string;
}

export interface DocComment {
  id: string;
  by: string;
  /** The writer's name when written (a former member's is replaced). */
  name?: string;
  /** The agent that wrote it for `by`. */
  agent?: string;
  at: string;
  editedAt?: string;
  /** Mentions are `@[Name](user:<id>)`. Empty when it only carries files, or was blanked. */
  text: string;
  /** Its pictures and PDFs, as blobs. */
  files: DocFile[];
  /** Blanked: a first comment taken back while replies stay. */
  deleted?: true;
  /** A follow-up in an ask that marked its own focus. */
  area?: CanvasArea;
}

/** A thread addressed to an agent: whose, its name, the focus marked, and when the agent last picked it up. */
export interface ThreadAsk {
  agent: string;
  name?: string;
  area?: CanvasArea;
  delivered?: string;
}

export interface DocThread {
  id: string;
  canvasId: string;
  /** The note it hangs on; empty for an ask about an empty area. */
  nodeId: string;
  quote?: NoteQuote;
  ask?: ThreadAsk;
  resolved?: Stamp;
  comments: DocComment[];
}

export interface CommentInput {
  /** Kept when given (a move from elsewhere); a new id otherwise. */
  id?: string;
  by: string;
  name?: string;
  agent?: string;
  text: string;
  files?: DocFile[];
  area?: CanvasArea;
}

export interface ThreadInput extends CommentInput {
  /** The thread's id, and its first comment's. */
  id?: string;
  canvasId: string;
  nodeId: string;
  quote?: NoteQuote;
  ask?: Omit<ThreadAsk, 'delivered'>;
}

type ThreadMap = Y.Map<unknown>;

const readStamp = (v: unknown): Stamp | undefined => {
  const r = rec(v);
  const [by, at] = [str(r?.by), str(r?.at)];
  return by && at ? compact({ by, at, name: str(r?.name) }) : undefined;
};

const readFile = (v: unknown): DocFile | undefined => {
  const r = rec(v);
  const [fid, sha256, name, mime, bytes, width, height] = [str(r?.id), str(r?.sha256), str(r?.name), str(r?.mime), num(r?.bytes), num(r?.width), num(r?.height)];
  if (!fid || !sha256 || !name || !mime || bytes === undefined || width === undefined || height === undefined) return undefined;
  return compact({ id: fid, sha256, name, mime, bytes, width, height, alt: str(r?.alt) || undefined, pages: num(r?.pages) || undefined });
};

const readComment = (v: unknown): DocComment | undefined => {
  const r = rec(v);
  const [cid, by, at, t] = [str(r?.id), str(r?.by), str(r?.at), str(r?.text)];
  if (!cid || !by || !at || t === undefined) return undefined;
  const files = Array.isArray(r?.files) ? r.files.map(readFile).filter((f): f is DocFile => !!f) : [];
  return compact({ id: cid, by, name: str(r?.name), agent: str(r?.agent), at, editedAt: str(r?.editedAt), text: t, files, deleted: r?.deleted === true ? (true as const) : undefined, area: readArea(r?.area) });
};

const readQuote = (v: unknown): NoteQuote | undefined => {
  const r = rec(v);
  const [q, prefix, suffix, page, at] = [str(r?.text), str(r?.prefix), str(r?.suffix), num(r?.page), num(r?.at)];
  return q !== undefined && prefix !== undefined && suffix !== undefined && page !== undefined && at !== undefined ? { text: q, prefix, suffix, page, at } : undefined;
};

const readAsk = (v: unknown): ThreadAsk | undefined => {
  const r = rec(v);
  const agent = str(r?.agent);
  return agent ? compact({ agent, name: str(r?.name), area: readArea(r?.area), delivered: str(r?.delivered) || undefined }) : undefined;
};

function threadComments(t: ThreadMap): Y.Array<unknown> | undefined {
  const list = t.get('comments');
  return list instanceof Y.Array ? list : undefined;
}

function readThread(v: unknown, key: string): DocThread | undefined {
  if (!(v instanceof Y.Map)) return undefined;
  const canvasId = str(v.get('canvasId'));
  const nodeId = str(v.get('nodeId'));
  const seen = new Set<string>();
  const list = (threadComments(v)?.toArray() ?? []).map(readComment).filter((c): c is DocComment => !!c && !seen.has(c.id) && !!seen.add(c.id));
  if (!canvasId || nodeId === undefined || !list.length) return undefined;
  return compact({ id: key, canvasId, nodeId, quote: readQuote(v.get('quote')), ask: readAsk(v.get('ask')), resolved: readStamp(v.get('resolved')), comments: list });
}

export const threadOf = (doc: Y.Doc, threadId: string): DocThread | undefined => readThread(comments(doc).get(threadId), threadId);

/** A canvas's threads (or the whole project's), oldest first. */
export const threadsOf = (doc: Y.Doc, canvasId?: string): DocThread[] =>
  readAll(comments(doc), readThread)
    .filter((t) => canvasId === undefined || t.canvasId === canvasId)
    .sort((a, b) => a.comments[0]!.at.localeCompare(b.comments[0]!.at) || a.id.localeCompare(b.id));

function mustThread(doc: Y.Doc, threadId: string): { map: ThreadMap; list: Y.Array<unknown>; thread: DocThread } {
  const map = comments(doc).get(threadId);
  const thread = threadOf(doc, threadId);
  const list = map instanceof Y.Map ? threadComments(map) : undefined;
  if (!thread || !list) return fail('The project has no such thread');
  return { map: map as ThreadMap, list, thread };
}

const SHA256 = /^[0-9a-f]{64}$/;

function checkFile(f: DocFile): DocFile {
  const count = (v: unknown, what: string) => (Number.isInteger(v) && (v as number) >= 0 ? (v as number) : fail(`${what} is a count`));
  if (typeof f?.sha256 !== 'string' || !SHA256.test(f.sha256)) fail('Files are SHA-256 hashes');
  return compact({
    id: id(f.id, 'The file'),
    sha256: f.sha256,
    name: text(f.name, 160, 'The file name'),
    mime: text(f.mime, 100, 'The file type'),
    bytes: count(f.bytes, 'The size'),
    width: count(f.width, 'The width'),
    height: count(f.height, 'The height'),
    alt: f.alt === undefined ? undefined : text(f.alt, PICTURES.alt, 'The description', true) || undefined,
    pages: f.pages === undefined ? undefined : count(f.pages, 'The pages') || undefined,
  });
}

function checkComment(input: CommentInput, act: DocAct): DocComment {
  if (input.files !== undefined && !Array.isArray(input.files)) fail('Files are a list');
  const files = (input.files ?? []).map(checkFile);
  if (files.length > PICTURES.perMessage) fail(`At most ${PICTURES.perMessage} files`);
  return compact({
    id: input.id === undefined ? newId() : id(input.id, 'The comment'),
    by: person(input.by),
    name: input.name === undefined ? undefined : text(input.name, LIMITS.title, 'The name'),
    agent: input.agent === undefined ? undefined : person(input.agent, 'The agent'),
    at: stamp(act),
    text: text(input.text, LIMITS.text, 'The comment', files.length > 0),
    files,
    area: input.area && area(input.area),
  });
}

/** Whether a comment id is taken anywhere in the doc. */
const commentTaken = (doc: Y.Doc, commentId: string) => readAll(comments(doc), readThread).some((t) => t.comments.some((c) => c.id === commentId));

function checkQuote(q: NoteQuote): NoteQuote {
  const count = (v: unknown, what: string) => (Number.isInteger(v) && (v as number) >= 0 ? (v as number) : fail(`${what} is a count`));
  const words = (v: unknown, what: string) => (typeof v === 'string' && v.length <= LIMITS.quote ? v : fail(`${what} is text up to ${LIMITS.quote} characters`));
  return { text: text(q.text, LIMITS.quote, 'The quote'), prefix: words(q.prefix, 'The words before'), suffix: words(q.suffix, 'The words after'), page: count(q.page, 'The page'), at: count(q.at, 'Where it begins') };
}

const checkAsk = (a: ThreadInput['ask'] & object): ThreadAsk => compact({ agent: person(a.agent, 'The agent'), name: a.name === undefined ? undefined : text(a.name, LIMITS.title, 'The agent name'), area: a.area && area(a.area) });

/** A new thread with its first comment. */
export function addThread(doc: Y.Doc, input: ThreadInput, act: DocAct = {}): { threadId: string; commentId: string } {
  mustCanvas(doc, input.canvasId);
  const nodeId = input.nodeId === '' ? '' : id(input.nodeId, 'The note');
  const first = checkComment(input, act);
  const fields = compact({ canvasId: input.canvasId, nodeId, quote: input.quote && checkQuote(input.quote), ask: input.ask && checkAsk(input.ask) });
  const threadId = first.id;
  if (comments(doc).has(threadId) || commentTaken(doc, threadId)) fail('The project already has this thread');
  tx(doc, act.origin ?? ORIGIN_PROJECT, () => {
    const t = new Y.Map<unknown>();
    for (const [k, v] of Object.entries(fields)) t.set(k, v);
    t.set('comments', Y.Array.from([first]));
    comments(doc).set(threadId, t);
  });
  return { threadId, commentId: first.id };
}

/** A reply. A thread keeps at most `PICTURES.perThread` files. */
export function addComment(doc: Y.Doc, threadId: string, input: CommentInput, act: DocAct = {}): string {
  const { list, thread } = mustThread(doc, threadId);
  const c = checkComment(input, act);
  if (input.id !== undefined && commentTaken(doc, c.id)) fail('The project already has this comment');
  if (thread.comments.reduce((n, x) => n + x.files.length, c.files.length) > PICTURES.perThread) fail(`A thread keeps at most ${PICTURES.perThread} files`);
  tx(doc, act.origin ?? ORIGIN_PROJECT, () => list.push([c]));
  return c.id;
}

function commentAt(list: Y.Array<unknown>, commentId: string): number {
  const at = list.toArray().findIndex((v) => rec(v)?.id === commentId);
  return at < 0 ? fail('The thread has no such comment') : at;
}

export function editComment(doc: Y.Doc, threadId: string, commentId: string, newText: string, act: DocAct = {}): void {
  const { list, thread } = mustThread(doc, threadId);
  const at = commentAt(list, commentId);
  const c = thread.comments.find((x) => x.id === commentId)!;
  const next = { ...c, text: text(newText, LIMITS.text, 'The comment', c.files.length > 0), editedAt: stamp(act) };
  replaceAt(doc, list, at, next, act);
}

function replaceAt(doc: Y.Doc, list: Y.Array<unknown>, at: number, next: DocComment, act: DocAct): void {
  tx(doc, act.origin ?? ORIGIN_PROJECT, () => {
    list.delete(at, 1);
    list.insert(at, [next]);
  });
}

/** Takes a comment back but keeps its place (a first comment with replies): no text, no files. */
export function blankComment(doc: Y.Doc, threadId: string, commentId: string, act: DocAct = {}): void {
  const { list, thread } = mustThread(doc, threadId);
  const at = commentAt(list, commentId);
  const c = thread.comments.find((x) => x.id === commentId)!;
  const { area: _area, ...rest } = c;
  void _area;
  replaceAt(doc, list, at, { ...rest, text: '', files: [], deleted: true }, act);
}

/** Removes a comment; a thread left with none goes too. */
export function deleteComment(doc: Y.Doc, threadId: string, commentId: string, act: DocAct = {}): void {
  const { list, thread } = mustThread(doc, threadId);
  const at = commentAt(list, commentId);
  tx(doc, act.origin ?? ORIGIN_PROJECT, () => {
    if (thread.comments.length <= 1) comments(doc).delete(threadId);
    else list.delete(at, 1);
  });
}

export function deleteThread(doc: Y.Doc, threadId: string, act: DocAct = {}): void {
  mustThread(doc, threadId);
  tx(doc, act.origin ?? ORIGIN_PROJECT, () => comments(doc).delete(threadId));
}

export function resolveThread(doc: Y.Doc, threadId: string, by: Who, act: DocAct = {}): void {
  const { map } = mustThread(doc, threadId);
  const resolved: Stamp = compact({ by: whoId(by), at: stamp(act), name: whoName(by) });
  tx(doc, act.origin ?? ORIGIN_PROJECT, () => map.set('resolved', resolved));
}

export function reopenThread(doc: Y.Doc, threadId: string, act: DocAct = {}): void {
  const { map } = mustThread(doc, threadId);
  tx(doc, act.origin ?? ORIGIN_PROJECT, () => map.delete('resolved'));
}

// --- Votes: one key per person and item, `<canvas>/<node>/<person>/<what>` ---

/** What a vote is on: a note (`shape` '' or missing) or a shape in it. */
export interface VoteKey {
  canvasId: string;
  nodeId: string;
  shape?: string;
}

export interface Vote {
  person: string;
  name?: string;
  at: string;
}

/** Who acts: an id, or an id with the name to keep beside it. */
export type Who = string | { id: string; name?: string };

export interface CanvasVotes {
  nodeId: string;
  shape: string;
  votes: Vote[];
}

/** What a key names, checked. */
function itemOf(canvasId: string, nodeId: string, what: unknown, label: string, empty: boolean): { canvasId: string; nodeId: string; what: string } {
  if (typeof what !== 'string' || what.length > LIMITS.title || (!what && !empty)) fail(`${label} is text up to ${LIMITS.title} characters`);
  return { canvasId: id(canvasId, 'The canvas'), nodeId: id(nodeId, 'The note'), what: what as string };
}

const voteItem = (k: VoteKey) => itemOf(k.canvasId, k.nodeId, k.shape ?? '', 'The shape', true);
const whoId = (who: Who) => person(typeof who === 'string' ? who : who?.id);
const whoName = (who: Who) => (typeof who === 'string' || who.name === undefined ? undefined : text(who.name, LIMITS.title, 'The name'));
const keyOf = (i: { canvasId: string; nodeId: string; what: string }, who: Who) => `${i.canvasId}/${i.nodeId}/${whoId(who)}/${i.what}`;

/** A key's parts, if it reads: canvas, note, person, what. */
function splitKey(key: string): { canvasId: string; nodeId: string; who: string; what: string } | undefined {
  const [a, b, c] = [key.indexOf('/'), key.indexOf('/', key.indexOf('/') + 1), key.indexOf('/', key.indexOf('/', key.indexOf('/') + 1) + 1)];
  if (a < 1 || b <= a || c <= b) return undefined;
  const [canvasId, nodeId, who, what] = [key.slice(0, a), key.slice(a + 1, b), key.slice(b + 1, c), key.slice(c + 1)];
  return isSafeId(canvasId) && isSafeId(nodeId) && isSafeId(who) ? { canvasId, nodeId, who, what } : undefined;
}

/** A canvas's entries by item (`<node>/<what>`), each with its people's values read. */
function itemsOf<T>(map: Y.Map<unknown>, canvasId: string, read: (v: unknown, who: string) => T | undefined): Map<string, { nodeId: string; what: string; list: T[] }> {
  const out = new Map<string, { nodeId: string; what: string; list: T[] }>();
  const prefix = `${canvasId}/`;
  map.forEach((v, key) => {
    if (!key.startsWith(prefix)) return;
    const rest = key.slice(prefix.length);
    const [a, b] = [rest.indexOf('/'), rest.indexOf('/', rest.indexOf('/') + 1)];
    const [nodeId, who, what] = [rest.slice(0, a), rest.slice(a + 1, b), rest.slice(b + 1)];
    const got = a > 0 && b > a && isSafeId(nodeId) && isSafeId(who) ? read(v, who) : undefined;
    if (!got) return;
    const item = out.get(`${nodeId}/${what}`) ?? { nodeId, what, list: [] };
    item.list.push(got);
    out.set(`${nodeId}/${what}`, item);
  });
  return out;
}

const readVote = (v: unknown, who: string): Vote | undefined => {
  if (typeof v === 'string') return { person: who, at: v };
  const r = rec(v);
  const at = str(r?.at);
  return at ? compact({ person: who, name: str(r?.name), at }) : undefined;
};
const byAt = <T extends { at: string; person: string }>(a: T, b: T) => a.at.localeCompare(b.at) || a.person.localeCompare(b.person);
const byItem = (a: { nodeId: string; what: string }, b: { nodeId: string; what: string }) => a.nodeId.localeCompare(b.nodeId) || a.what.localeCompare(b.what);

function setKey(doc: Y.Doc, map: Y.Map<unknown>, key: string, value: unknown, act: DocAct): void {
  tx(doc, act.origin ?? ORIGIN_PROJECT, () => map.set(key, value));
}

function dropKey(doc: Y.Doc, map: Y.Map<unknown>, key: string, act: DocAct): void {
  if (map.has(key)) tx(doc, act.origin ?? ORIGIN_PROJECT, () => map.delete(key));
}

/** Every voted item on a canvas. */
export const votesOf = (doc: Y.Doc, canvasId: string): CanvasVotes[] =>
  [...itemsOf(votes(doc), canvasId, readVote).values()].sort(byItem).map((i) => ({ nodeId: i.nodeId, shape: i.what, votes: i.list.sort(byAt) }));

/** One vote per person: voting again keeps the first. */
export function vote(doc: Y.Doc, key: VoteKey, by: Who, act: DocAct = {}): void {
  const k = keyOf(voteItem(key), by);
  const name = whoName(by);
  if (!votes(doc).has(k)) setKey(doc, votes(doc), k, name === undefined ? stamp(act) : { at: stamp(act), name }, act);
}

export function unvote(doc: Y.Doc, key: VoteKey, by: Who, act: DocAct = {}): void {
  dropKey(doc, votes(doc), keyOf(voteItem(key), by), act);
}

// --- Verification reviews ---

export interface VerificationSnapshot {
  checks: { text: string; checked: boolean }[];
  evidence: string[];
  context: string[];
}

export interface VerificationReview {
  id: string;
  by: string;
  name?: string;
  at: string;
  snapshot: VerificationSnapshot;
}

function readSnapshot(value: unknown): VerificationSnapshot | undefined {
  const r = rec(value);
  if (!Array.isArray(r?.checks) || !Array.isArray(r.evidence) || !Array.isArray(r.context)) return;
  const checks: VerificationSnapshot['checks'] = [];
  for (const raw of r.checks) {
    const item = rec(raw);
    if (typeof item?.text !== 'string' || typeof item.checked !== 'boolean') return;
    checks.push({ text: item.text, checked: item.checked });
  }
  const evidence = strs(r.evidence), context = strs(r.context);
  if (evidence.length !== r.evidence.length || context.length !== r.context.length || !(checks.length || evidence.length)) return;
  const snapshot = { checks, evidence, context };
  return JSON.stringify(snapshot).length <= 65536 ? snapshot : undefined;
}

export function recordReview(doc: Y.Doc, canvasId: string, nodeId: string, by: Who, result: VerificationSnapshot, act: DocAct = {}): void {
  const key = keyOf(itemOf(canvasId, nodeId, newId(), 'The review', false), by);
  const snapshot = readSnapshot(result) ?? fail('Include checks or evidence and keep the review under 64K characters.');
  const at = stamp(act);
  if (!Number.isFinite(Date.parse(at))) fail('Invalid review date');
  setKey(doc, reviews(doc), key, compact({ at, name: whoName(by), snapshot }), act);
}

function eachReview(doc: Y.Doc, canvasId: string | undefined, visit: (canvas: string, node: string, review: VerificationReview) => void) {
  reviews(doc).forEach((value, key) => {
    const k = splitKey(key);
    if (!k || (canvasId !== undefined && k.canvasId !== canvasId) || !isSafeId(k.what)) return;
    const r = rec(value);
    const at = str(r?.at), snapshot = readSnapshot(r?.snapshot);
    if (!at || !Number.isFinite(Date.parse(at)) || !snapshot) return;
    visit(k.canvasId, k.nodeId, compact({ id: k.what, by: k.who, name: str(r?.name), at, snapshot }));
  });
}

const newestReview = (a: VerificationReview, b: VerificationReview) => Date.parse(b.at) - Date.parse(a.at) || b.id.localeCompare(a.id);

export function reviewsOf(doc: Y.Doc, canvasId: string): Map<string, VerificationReview[]> {
  const out = new Map<string, VerificationReview[]>();
  eachReview(doc, canvasId, (_, node, review) => {
    const list = out.get(node) ?? [];
    list.push(review);
    out.set(node, list);
  });
  for (const list of out.values()) list.sort(newestReview);
  return out;
}

export function latestReviews(doc: Y.Doc): Map<string, VerificationReview> {
  const out = new Map<string, VerificationReview>();
  eachReview(doc, undefined, (canvas, node, review) => {
    const key = `${canvas}/${node}`;
    const last = out.get(key);
    if (!last || newestReview(review, last) < 0) out.set(key, review);
  });
  return out;
}

// --- People and moves ---

/** What was said about a canvas (or one note on it), taken out of the doc as plain values. */
interface CanvasData {
  threads: { id: string; fields: Record<string, unknown>; comments: unknown[] }[];
  votes: [string, unknown][];
  agreements: [string, unknown][];
  reviews: [string, unknown][];
}

/** Removes and returns a canvas's threads, votes, agreements and reviews (only the note's, given `nodeId`). Call inside a transaction. */
function takeData(doc: Y.Doc, canvasId: string, nodeId?: string): CanvasData {
  const out: CanvasData = { threads: [], votes: [], agreements: [], reviews: [] };
  for (const [key, t] of [...comments(doc).entries()]) {
    if (!(t instanceof Y.Map) || t.get('canvasId') !== canvasId || (nodeId !== undefined && t.get('nodeId') !== nodeId)) continue;
    const fields = Object.fromEntries([...t.entries()].filter(([k]) => k !== 'comments'));
    out.threads.push({ id: key, fields, comments: threadComments(t)?.toArray() ?? [] });
    comments(doc).delete(key);
  }
  for (const [map, list] of [[votes(doc), out.votes], [agreements(doc), out.agreements], [reviews(doc), out.reviews]] as const)
    for (const [key, v] of [...map.entries()]) {
      const k = splitKey(key);
      if (!k || k.canvasId !== canvasId || (nodeId !== undefined && k.nodeId !== nodeId)) continue;
      list.push([`${k.nodeId}/${k.who}/${k.what}`, v]);
      map.delete(key);
    }
  return out;
}

// --- Project updates ---

export interface ProjectUpdate {
  id: string;
  by: string;
  at: string;
  /** The writer's name as it was. */
  name?: string;
  health: ProjectHealth;
  text: string;
}

const readUpdate = (v: unknown): ProjectUpdate | undefined => {
  const r = rec(v);
  const [uid, by, at, t, health, name] = [str(r?.id), str(r?.by), str(r?.at), str(r?.text), pick(r?.health, PROJECT_HEALTH), str(r?.name)];
  return uid && by && at && t !== undefined && health ? { id: uid, by, ...(name ? { name } : {}), at, health, text: t } : undefined;
};

/** Latest first. */
export const projectUpdates = (doc: Y.Doc): ProjectUpdate[] =>
  updates(doc)
    .toArray()
    .map(readUpdate)
    .filter((u): u is ProjectUpdate => !!u)
    .reverse()
    .sort((a, b) => b.at.localeCompare(a.at));

/** How the project is: its latest update's health. */
export function projectHealth(doc: Y.Doc): { health: ProjectHealth; at: string; by: string; name?: string } | undefined {
  const u = projectUpdates(doc)[0];
  return u && compact({ health: u.health, at: u.at, by: u.by, name: u.name });
}

// --- Notices ---

