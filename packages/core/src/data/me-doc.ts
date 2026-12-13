// The personal doc (`me`): one per machine, never synced. The engine writes it; the window reads it and writes its own marks and prefs.
//
//   person         Y.Map    id, name: the local person
//   hosts          Y.Map    host address → { userId, name?, email? } (session tokens stay with the engine)
//   chats          Y.Map    chat id → Y.Map { agent, agentName, title?, startedAt, endedAt?, archivedAt?, pickedAt?,
//                           messages: Y.Array<message>, approvals: Y.Map<id → approval> }
//   notifications  Y.Map    id → { kind, at, data }: written by the engine from synced changes
//   read           Y.Map    notification id → at: the person read it
//   agentRead      Y.Map    notification id → { agent → at }: agents that read it (the bell stays)
//   watermarks     Y.Map    doc name → the state vector notifications were derived up to
//   notifyLevels   Y.Map    project id → 'mentions' | 'off' (missing: everything)
//   unfollowed     Y.Map    thread id → at
//   seen           Y.Map    canvas id → at: last looked
//   featuresSeen   Y.Map    project id → at: Tasks last opened
//   prefs          Y.Map    look, lookAt, onboarding, wheel, thinking ({ model, effort }), digest
//   codeFolders    Y.Map    project id → where its code is on this machine
//   watches        Y.Map    id → what a watching agent follows (its cursor and wakes stay with the engine)
//   reports        Y.Map    id → a report a watching agent wrote
//   marks          Y.Map    the engine's own times: digestAt, `notices:<project>` (the last notice taken in)
//
// Only top-level maps and maps under fresh ids, so the engine and the window never both make the same nested map.

import * as Y from 'yjs';
import {
  DEFAULT_THINKING,
  readThinking,
  type AgentThinking,
  type AppNotification,
  type NotificationKind,
  type NotifyLevel,
} from '../api.ts';
import { cleanLook, type LookChoices } from '../team/look.ts';
import { EMPTY_ONBOARDING, isOnboardingStep, isTip, type OnboardingState } from '../team/onboarding.ts';
import { isTourState } from '../team/tour.ts';
import { compact, fail, id, oneOf, pick, readAll, rec, stamp, str, strs, text, tx, type DocAct } from './values.ts';

export const ORIGIN_ME = 'lanka:me';
export const WHEEL_MODES = ['pan', 'zoom'] as const;
export type WheelMode = (typeof WHEEL_MODES)[number];
const NOTIFICATION_KINDS: readonly NotificationKind[] = ['mention', 'reply', 'shared', 'project', 'update', 'backup', 'alert', 'admin', 'git', 'assigned', 'changed', 'digest', 'watch', 'agent', 'chat', 'milestone', 'agree' as NotificationKind /* contract notices of old stay readable */];
const map = (doc: Y.Doc, name: string) => doc.getMap<unknown>(name);
const run = <T>(doc: Y.Doc, act: DocAct, fn: () => T): T => tx(doc, act.origin ?? ORIGIN_ME, fn);

/** Sets or, for undefined, deletes. */
function put(m: Y.Map<unknown>, key: string, v: unknown): void {
  if (v === undefined) m.delete(key);
  else m.set(key, v);
}

// --- Notifications ---

export type NotificationData = AppNotification['data'];

export interface MeNotification {
  id: string;
  kind: NotificationKind;
  at: string;
  data: NotificationData;
  read: boolean;
  /** The agent read it (`read` is the person's). */
  agentRead: boolean;
}

/** Newest first; `unread`: the person hasn't read them. */
export function notificationsOf(doc: Y.Doc, opts: { unread?: boolean } = {}): MeNotification[] {
  const [read, agentRead] = [map(doc, 'read'), map(doc, 'agentRead')];
  return readAll(map(doc, 'notifications'), (v, nid): MeNotification | undefined => {
    const r = rec(v);
    const [kind, at, data] = [pick(r?.kind, NOTIFICATION_KINDS), str(r?.at), rec(r?.data)];
    return kind && at && data ? { id: nid, kind, at, data: data as NotificationData, read: read.has(nid), agentRead: agentRead.has(nid) } : undefined;
  })
    .filter((n) => !opts.unread || !n.read)
    .sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
}

export function markNotificationsRead(doc: Y.Doc, ids: string[] | 'all', act: DocAct = {}): void {
  const marks = map(doc, 'read');
  const all = map(doc, 'notifications');
  const todo = (ids === 'all' ? [...all.keys()] : ids).filter((nid) => all.has(nid) && !marks.has(nid));
  if (!todo.length) return;
  const at = stamp(act);
  run(doc, act, () => todo.forEach((nid) => marks.set(nid, at)));
}

// --- Notify levels, follows, seen marks ---

export interface MeNotifyPrefs {
  /** Levels other than `all`, per project. */
  levels: Record<string, NotifyLevel>;
  unfollowed: string[];
  /** The daily "What changed" digest. */
  digest: boolean;
}

export function notifyPrefsOf(doc: Y.Doc): MeNotifyPrefs {
  const levels: Record<string, NotifyLevel> = {};
  map(doc, 'notifyLevels').forEach((v, pid) => {
    const level = pick(v, ['mentions', 'off'] as const);
    if (level) levels[pid] = level;
  });
  return { levels, unfollowed: [...map(doc, 'unfollowed').keys()].sort(), digest: mePrefs(doc).digest };
}

export function setNotifyLevel(doc: Y.Doc, projectId: string, level: NotifyLevel, act: DocAct = {}): void {
  const pid = id(projectId, 'The project');
  const value = oneOf(level, ['all', 'mentions', 'off'] as const, 'The level');
  run(doc, act, () => put(map(doc, 'notifyLevels'), pid, value === 'all' ? undefined : value));
}

/** Following a thread is the default; unfollowing keeps its replies away. */
export function setFollowing(doc: Y.Doc, threadId: string, following: boolean, act: DocAct = {}): void {
  const tid = id(threadId, 'The thread');
  run(doc, act, () => put(map(doc, 'unfollowed'), tid, following ? undefined : stamp(act)));
}

export function markSeen(doc: Y.Doc, canvasId: string, act: DocAct = {}): void {
  const cid = id(canvasId, 'The canvas');
  run(doc, act, () => map(doc, 'seen').set(cid, stamp(act)));
}

/** Opened the project's Tasks: its items' changes count from now. */
export function markFeaturesSeen(doc: Y.Doc, projectId: string, act: DocAct = {}): void {
  const pid = id(projectId, 'The project');
  run(doc, act, () => map(doc, 'featuresSeen').set(pid, stamp(act)));
}

export const seenAt = (doc: Y.Doc, canvasId: string): string | undefined => str(map(doc, 'seen').get(canvasId));

// --- Prefs ---

export interface MePrefs {
  look: LookChoices;
  /** When the look last changed (ms): browsers keep a copy and follow a newer one. */
  lookAt: number;
  onboarding: OnboardingState;
  /** What the mouse wheel does on a canvas. */
  wheel: WheelMode;
  thinking: AgentThinking;
  digest: boolean;
  /** Where each project's code is on this machine. */
  codeFolders: Record<string, string>;
}

type PrefKey = Exclude<keyof MePrefs, 'codeFolders'>;

function readOnboarding(v: unknown): OnboardingState | undefined {
  const r = rec(v);
  if (!r) return undefined;
  return compact({
    done: strs(r.done).filter(isOnboardingStep),
    tips: strs(r.tips).filter(isTip),
    hidden: r.hidden === true,
    tipsOff: r.tipsOff === true,
    tour: isTourState(r.tour) ? r.tour : undefined,
  });
}

/** Each pref read from what's stored (undefined: unusable), and its default. */
const PREFS: { [K in PrefKey]: { read: (v: unknown) => MePrefs[K] | undefined; fallback: () => MePrefs[K] } } = {
  look: { read: (v) => (rec(v) ? cleanLook(v) : undefined), fallback: () => ({}) },
  lookAt: { read: (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined), fallback: () => 0 },
  onboarding: { read: readOnboarding, fallback: () => ({ ...EMPTY_ONBOARDING }) },
  wheel: { read: (v) => pick(v, WHEEL_MODES), fallback: () => 'pan' },
  thinking: { read: readThinking, fallback: () => ({ ...DEFAULT_THINKING }) },
  digest: { read: (v) => (typeof v === 'boolean' ? v : undefined), fallback: () => true },
};

export function mePrefs(doc: Y.Doc): MePrefs {
  const prefs = map(doc, 'prefs');
  const get = <K extends PrefKey>(k: K): MePrefs[K] => PREFS[k].read(prefs.get(k)) ?? PREFS[k].fallback();
  const codeFolders = Object.fromEntries([...map(doc, 'codeFolders').entries()].filter((e): e is [string, string] => typeof e[1] === 'string'));
  return { look: get('look'), lookAt: get('lookAt'), onboarding: get('onboarding'), wheel: get('wheel'), thinking: get('thinking'), digest: get('digest'), codeFolders };
}

export function setPref<K extends PrefKey>(doc: Y.Doc, key: K, value: MePrefs[K], act: DocAct = {}): void {
  const clean = PREFS[key]?.read(value);
  if (clean === undefined) fail(`Not a value for ${String(key)}`);
  run(doc, act, () => map(doc, 'prefs').set(key, clean));
}

/** Where a project's code is on this machine (an absolute path), or null to forget it. */
export function setCodeFolder(doc: Y.Doc, projectId: string, folder: string | null, act: DocAct = {}): void {
  const pid = id(projectId, 'The project');
  const path = folder === null ? undefined : text(folder, 1000, 'The folder');
  if (path !== undefined && !/^(\/|[A-Za-z]:[\\/]|\\\\)/.test(path)) fail('The folder is a full path');
  run(doc, act, () => put(map(doc, 'codeFolders'), pid, path));
}
