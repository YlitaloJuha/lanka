// Live canvas state in one Y.Doc, and the mapping to and from the folder format.
//
//   meta    Y.Map    canvas.json top-level fields (minus blocks/groups)
//   nodes   Y.Map    node id → Y.Map of block fields; Text Nodes add `pages: Y.Array<Y.Text>`
//   groups  Y.Map    group id → plain GroupManifest

import * as Y from 'yjs';
import {
  TEXT_NODE,
  decodeManifest,
  isSafeId,
  isoNow,
  joinPages,
  splitPages,
  stableStringify,
  type BlockManifest,
  type FolderDoc,
  type GroupManifest,
} from './format.ts';


const PAGES = 'pages';

export type NodeMap = Y.Map<unknown>;

export const metaMap = (doc: Y.Doc) => doc.getMap<unknown>('meta');
export const nodesMap = (doc: Y.Doc) => doc.getMap<NodeMap>('nodes');
export const groupsMap = (doc: Y.Doc) => doc.getMap<GroupManifest>('groups');
/** Server-side facts about the live document that aren't part of the files (the cache generation). */
export const sessionMap = (doc: Y.Doc) => doc.getMap<unknown>('lanka');
/** Changes when the server rebuilds a canvas from its files; browser caches of an older one are dropped. */
export const generationOf = (doc: Y.Doc) => sessionMap(doc).get('generation') as string | undefined;

/** A canvas file's bytes as a blob on the host: what `files/<name>` holds (issue #25 §3). */
export interface DocBlob {
  sha256: string;
  size: number;
  mime: string;
}

const BLOB_PATH = /^files\/[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
const SHA256 = /^[0-9a-f]{64}$/;

/** `files/<name>` → its blob; outside the folder format (canvas.json never holds it). */
export const filesMap = (doc: Y.Doc) => doc.getMap<DocBlob>('files');

const readBlob = (path: string, v: unknown): DocBlob | undefined => {
  const r = v as Partial<DocBlob> | undefined;
  if (!BLOB_PATH.test(path) || typeof r?.sha256 !== 'string' || !SHA256.test(r.sha256)) return undefined;
  if (typeof r.size !== 'number' || !Number.isSafeInteger(r.size) || r.size < 0 || typeof r.mime !== 'string' || r.mime.length > 200) return undefined;
  return { sha256: r.sha256, size: r.size, mime: r.mime };
};

/** The doc's well-formed file entries (others' writes are checked on read). */
export function docFiles(doc: Y.Doc): Map<string, DocBlob> {
  const out = new Map<string, DocBlob>();
  filesMap(doc).forEach((v, k) => {
    const b = readBlob(k, v);
    if (b) out.set(k, b);
  });
  return out;
}

export function nodePages(node: NodeMap): Y.Array<Y.Text> | undefined {
  const pages = node.get(PAGES);
  return pages instanceof Y.Array ? (pages as Y.Array<Y.Text>) : undefined;
}

// --- Y.Doc → FolderDoc ---

/** One node as a FolderDoc (the canvas's meta and that block only), for reads that go note by note. */
export function folderDocOfNode(doc: Y.Doc, id: string, fallbackDate = isoNow()): FolderDoc {
  const blocks: Record<string, unknown>[] = [];
  const bodies: Record<string, string> = {};
  const node = nodesMap(doc).get(id);
  if (node) addNode(node, id, blocks, bodies);
  return { manifest: decodeManifest({ ...metaMap(doc).toJSON(), groups: [], blocks }, { fallbackDate }), bodies };
}

function addNode(node: unknown, id: string, blocks: Record<string, unknown>[], bodies: Record<string, string>) {
  if (!(node instanceof Y.Map) || !isSafeId(id)) return;
  const fields: Record<string, unknown> = { id };
  node.forEach((v, k) => {
    if (k !== PAGES) fields[k] = v;
  });
  blocks.push(fields);
  if (fields.type === TEXT_NODE || fields.type === undefined) {
    const pages = nodePages(node as NodeMap);
    bodies[id] = joinPages(pages ? pages.toArray().map((t) => t.toString()) : ['']);
  }
}

/** Adds a node (a Text Node gets its body split into pages). */
export function insertNode(doc: Y.Doc, block: BlockManifest, body = '', origin: unknown = null): void {
  doc.transact(() => {
    const node = new Y.Map<unknown>();
    nodesMap(doc).set(block.id, node);
    syncNode(node, block, body);
  }, origin);
}

function syncNode(node: NodeMap, block: BlockManifest, body: string | undefined) {
  const { id: _id, ...fields } = block;
  const isText = block.type === TEXT_NODE;
  if (isText) delete fields.content;
  syncPlainMap(node, fields, [PAGES]);
  // A missing body file keeps the text (sync tools write canvas.json first); only an empty file empties a note
  if (isText) {
    if (body !== undefined || !nodePages(node)) syncPages(node, splitPages(body ?? ''));
  } else if (node.has(PAGES)) node.delete(PAGES);
}

/** Sets a node's pages (a canvas note becoming a plain note). */
export const setNodePages = (node: NodeMap, pages: string[]) => syncPages(node, pages);

function syncPages(node: NodeMap, pages: string[]) {
  let arr = nodePages(node);
  if (!arr) {
    arr = new Y.Array<Y.Text>();
    node.set(PAGES, arr);
  }
  if (arr.length > pages.length) arr.delete(pages.length, arr.length - pages.length);
  pages.forEach((page, i) => {
    if (i < arr.length) applyTextDiff(arr.get(i), page);
    else arr.push([new Y.Text(page)]);
  });
}

function syncPlainMap(map: Y.Map<unknown>, fields: Record<string, unknown>, reserved: string[] = []) {
  for (const k of [...map.keys()]) {
    if (!reserved.includes(k) && fields[k] === undefined) map.delete(k);
  }
  for (const [k, v] of Object.entries(fields)) {
    if (v !== undefined && !reserved.includes(k) && !deepEqual(map.get(k), v)) map.set(k, v);
  }
}

/** Replaces the text of `ytext` with `next` using one delete + one insert around the changed span. */
export function applyTextDiff(ytext: Y.Text, next: string): void {
  const prev = ytext.toString();
  if (prev === next) return;
  const min = Math.min(prev.length, next.length);
  let start = 0;
  while (start < min && prev.charCodeAt(start) === next.charCodeAt(start)) start++;
  let endPrev = prev.length;
  let endNext = next.length;
  while (endPrev > start && endNext > start && prev.charCodeAt(endPrev - 1) === next.charCodeAt(endNext - 1)) {
    endPrev--;
    endNext--;
  }
  // Never split a surrogate pair: Yjs would replace the halves with U+FFFD
  if (start > 0 && isHigh(prev.charCodeAt(start - 1))) start--;
  if (endPrev < prev.length && isLow(prev.charCodeAt(endPrev))) {
    endPrev++;
    endNext++;
  }
  if (endPrev > start) ytext.delete(start, endPrev - start);
  if (endNext > start) ytext.insert(start, next.slice(start, endNext));
}

const isHigh = (c: number) => c >= 0xd800 && c <= 0xdbff;
const isLow = (c: number) => c >= 0xdc00 && c <= 0xdfff;

export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  return stableStringify(a) === stableStringify(b);
}
