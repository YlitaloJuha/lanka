// Checks for writers and forgiving readers for the plain values kept in Lanka's Yjs docs (project-doc, me-doc).
// Any editor's engine may write anything (decision 2), so readers treat a malformed value as missing.

import * as Y from 'yjs';
import type { CanvasArea } from '../api.ts';
import { LIMITS } from '../base/limits.ts';
import { isSafeId, isoNow } from '../canvases/format.ts';

/** A writer refused its input; the doc is unchanged. */
export class DocError extends Error {
  override name = 'DocError';
}

/** When and with which transaction origin a writer acts. */
export interface DocAct {
  at?: string;
  origin?: unknown;
}

export const fail = (message: string): never => {
  throw new DocError(message);
};

/** Trimmed text within `max`; empty only when `empty` allows it. */
export function text(v: unknown, max: number, what: string, empty = false): string {
  if (typeof v !== 'string') return fail(`${what} is text`);
  const t = v.trim();
  if (!t && !empty) fail(`${what} is empty`);
  if (t.length > max) fail(`${what} is longer than ${max} characters`);
  return t;
}

export function id(v: unknown, what: string): string {
  if (!isSafeId(v)) fail(`${what} is not a valid id`);
  return v as string;
}

/** A person's or agent's id: a local id, or the host's account id (both safe ids). */
export const person = (v: unknown, what = 'The person'): string => id(v, what);

/** A text's mentions of one person (`@[Name](user:<id>)`) pointed at another id. */
export const swapMentions = (t: string, from: string, to: string): string => t.split(`](user:${from})`).join(`](user:${to})`);

/** A plain value with `from`'s mentions moved to `to`, deep; `keys`: fields whose value is a person id. Same object when unchanged. */
export function swapPerson(v: unknown, from: string, to: string, keys: ReadonlySet<string> = new Set()): unknown {
  if (typeof v === 'string') return swapMentions(v, from, to);
  if (Array.isArray(v)) {
    const out = v.map((x) => swapPerson(x, from, to, keys));
    return out.some((x, i) => x !== v[i]) ? out : v;
  }
  if (v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) {
    let changed = false;
    const out = Object.fromEntries(
      Object.entries(v).map(([k, x]) => {
        const y = keys.has(k) && x === from ? to : swapPerson(x, from, to, keys);
        if (y !== x) changed = true;
        return [k, y];
      }),
    );
    return changed ? out : v;
  }
  return v;
}

/** A folder name in the library: one level, no hidden or special names. */
export function folderName(v: unknown, what = 'The folder'): string {
  const t = text(v, LIMITS.title, what);
  if (/[\\/:*?"<>|\u0000-\u001f]/.test(t) || t.startsWith('.')) fail(`${what} is not a folder name`);
  return t;
}

export function oneOf<T extends string | number>(v: unknown, list: readonly T[], what: string): T {
  if (!(list as readonly unknown[]).includes(v)) fail(`${what} is one of ${list.join(', ')}`);
  return v as T;
}

const SHA256 = /^[0-9a-f]{64}$/;

export function hashes(v: unknown, max: number, what: string): string[] {
  if (v === undefined) return [];
  if (!Array.isArray(v) || !v.every((h) => typeof h === 'string' && SHA256.test(h))) return fail(`${what} are SHA-256 hashes`);
  if (v.length > max) fail(`At most ${max} ${what.toLowerCase()}`);
  return [...v];
}

export const stamp = (act: DocAct): string => act.at ?? isoNow();

/** A part of a canvas and the notes in it, checked. */
export function area(v: CanvasArea): CanvasArea {
  const a = readArea(v);
  if (!a || !Array.isArray(v.nodeIds) || !v.nodeIds.every(isSafeId)) fail('The area is x, y, w, h and note ids');
  return a!;
}

/** Runs `fn` as one transaction with `origin`, and returns its result. Check input before: Yjs keeps what a throw leaves. */
export function tx<T>(doc: Y.Doc, origin: unknown, fn: () => T): T {
  let out!: T;
  doc.transact(() => {
    out = fn();
  }, origin);
  return out;
}

// --- Readers ---

export const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
export const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
export const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : []);
export const rec = (v: unknown): Record<string, unknown> | undefined => (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Uint8Array) && !(v instanceof Y.AbstractType) ? (v as Record<string, unknown>) : undefined);
export const pick = <T extends string>(v: unknown, list: readonly T[]): T | undefined => ((list as readonly unknown[]).includes(v) ? (v as T) : undefined);

export const readArea = (v: unknown): CanvasArea | undefined => {
  const r = rec(v);
  const [x, y, w, h] = [num(r?.x), num(r?.y), num(r?.w), num(r?.h)];
  return x !== undefined && y !== undefined && w !== undefined && h !== undefined ? { x, y, w, h, nodeIds: strs(r?.nodeIds) } : undefined;
};

/** Drops undefined fields, so plain values in the doc carry only what is set. */
export function compact<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

/** A plain map's entries as values, skipping what `read` can't make sense of. */
export function readAll<T>(map: Y.Map<unknown>, read: (v: unknown, key: string) => T | undefined): T[] {
  const out: T[] = [];
  map.forEach((v, key) => {
    const got = read(v, key);
    if (got !== undefined) out.push(got);
  });
  return out;
}
