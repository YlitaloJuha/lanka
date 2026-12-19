// The local and hosted admin pages: a session from the link's one-time token, then
// the host's admin requests by name (`AdminService::call`), with the host's own words when it refuses.

export const remote = location.pathname === '/admin' || location.pathname.startsWith('/admin/');
const KEY = remote ? 'lanka-host-web-admin' : 'lanka-host-admin';
let session = sessionStorage.getItem(KEY) ?? '';

/** No session, or one from an earlier run of `lanka-host admin`. */
export class SignedOut extends Error {}
/** An earlier session's pending requests should no longer affect the screen. */
export class Replaced extends Error {}
/** `lanka-host admin` isn't running any more. */
export class Gone extends Error {}

export const signedIn = () => session !== '';

/** Accept a pasted token or an admin link for this host. */
export function adminToken(input: string): string | undefined {
  let token = input.trim();
  if (URL.canParse(token)) {
    const link = new URL(token);
    if (link.origin !== location.origin || !/^\/admin\/?$/.test(link.pathname)) return;
    token = new URLSearchParams(link.hash.slice(1)).get('t') ?? '';
  }
  return /^[a-zA-Z0-9_-]{43}$/.test(token) ? token : undefined;
}

// The host supplies the shorter of the idle timeout and absolute lifetime. Hide
// open secrets even when no further request would discover an expired session.
let generation = 0;
let expires = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let notify: ((e: SignedOut) => void) | undefined;

function checkExpiry() {
  if (expires && Date.now() >= expires) {
    clearSession();
    notify?.(new SignedOut('Your session expired. Generate a new admin link to continue.'));
  }
}

export function watchExpiry(onExpire: (e: SignedOut) => void) {
  notify = onExpire;
  window.addEventListener('pageshow', checkExpiry);
  document.addEventListener('visibilitychange', checkExpiry);
  return () => {
    notify = undefined;
    window.removeEventListener('pageshow', checkExpiry);
    document.removeEventListener('visibilitychange', checkExpiry);
  };
}

function clearSession() {
  generation++;
  clearTimeout(timer);
  expires = 0;
  session = '';
  sessionStorage.removeItem(KEY);
}

async function send(method: 'GET' | 'POST', path: string, body?: unknown): Promise<Record<string, unknown>> {
  const current = generation;
  let res: Response;
  try {
    const headers = { 'content-type': 'application/json', 'x-lanka-admin': session };
    const request = method === 'POST' ? { method, body: JSON.stringify(body ?? {}) } : { method };
    res = await fetch(remote ? '/admin' + path : path, { ...request, headers, redirect: 'error' });
  } catch {
    if (generation !== current && path !== '/api/sign-out') throw new Replaced();
    throw new Gone('The admin page has stopped');
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (generation !== current && path !== '/api/sign-out') throw new Replaced();
  if (res.status === 401) {
    const error = new SignedOut(String(data.error ?? 'Signed out'));
    if (generation === current) {
      clearSession();
      notify?.(error);
    }
    throw error;
  }
  if (!res.ok || data.ok === false) throw new Error(String(data.error ?? `The admin page answered ${res.status}`));
  const ttl = res.headers.get('x-lanka-session-ttl');
  if (remote && ttl && path !== '/api/sign-out') {
    clearTimeout(timer);
    expires = Date.now() + Number(ttl) * 1000;
    timer = setTimeout(checkExpiry, Number(ttl) * 1000);
  }
  return data;
}

/** Trades the link's token for a session kept in this tab. */
export async function signIn(token: string): Promise<void> {
  if (remote) clearSession();
  const data = await send('POST', '/api/sign-in', { token });
  if (typeof data.session !== 'string' || !data.session) throw new Error('The host did not return an admin session.');
  session = data.session;
  sessionStorage.setItem(KEY, session);
}

/** Clear this tab immediately, even if the request fails. */
export async function signOut(): Promise<void> {
  const request = send('POST', '/api/sign-out');
  clearSession();
  await request;
}

export async function call<T>(op: string, args: Record<string, unknown> = {}): Promise<T> {
  return (await send('POST', '/api/call', { op, args })).result as T;
}

export const context = async () => (await send('GET', '/api/context')) as unknown as { data: string; backups: string; version?: string };

export async function restore(backup: string): Promise<Restored> {
  return (await send('POST', '/api/restore', { backup })).result as Restored;
}

// --- What the host answers ---

export interface Status {
  running: boolean;
  accounts: number;
  teams: number;
  needsFirstAdmin: boolean;
  url: string;
  urlSet: boolean;
}

export interface Team {
  id: string;
  name: string;
  createdAt: string;
  members: number;
  admins: string[];
  projects: number;
}

export interface Person {
  id: string;
  name: string;
  role: 'admin' | 'user';
  contactEmail?: string;
  suspended?: boolean;
  createdAt: string;
  devices: number;
  teams: string[];
  projects: number;
}

/** Someone in a team or a project, with their role there. */
export interface Member {
  id: string;
  name: string;
  role: string;
}

export interface Project {
  id: string;
  name: string;
  createdAt: string;
  team?: { id: string; name: string };
  deletedAt?: string;
  members: number;
  owners: string[];
}

export interface Invite {
  id: string;
  teamId: string;
  projectId?: string;
  role?: string;
  usesLeft: number;
  createdAt: string;
  expiresAt: string;
}

export interface Device {
  id: string;
  name: string;
  createdAt: string;
  usedAt?: string;
}

/** A setup or recovery link with its password. */
export interface LinkMade {
  link: string;
  password: string;
  expiresAt: string;
}

export interface InviteMade {
  invite: Invite;
  link: string;
  password: string;
}

export interface Backup {
  name: string;
  path: string;
  createdAt: string;
  docs: number;
  blobs: number;
  bytes: number;
}

export interface LastBackup {
  at: string;
  ok: boolean;
  name?: string;
  error?: string;
  warning?: string;
}

export interface Restored extends Backup {
  aside: string;
}

export interface BackupStatus {
  count: number;
  keep: number;
  latest: { at: string; stale: boolean | null; missingFiles: number } | null;
  nextAt: string | null;
}

export interface Health {
  running: boolean;
  uptimeSeconds: number;
  connections: number;
  docsLoaded: number;
  docsStored: number;
  projects: number;
  accounts: number;
  blobs: { count: number; bytes: number };
  disk?: { free: number; total: number; level?: 'ok' | 'low' | 'critical' | 'unknown' };
  backup?: BackupStatus;
  lastBackup: LastBackup | null;
}
