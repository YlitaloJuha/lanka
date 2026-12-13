// The admin page's requests to `lanka-host admin` (apps/host-rs/src/admin/page.rs): a session from the link's one-time token, then
// the host's admin requests by name (`AdminService::call`), with the host's own words when it refuses.

const KEY = 'lanka-host-admin';
let session = sessionStorage.getItem(KEY) ?? '';

/** No session, or one from an earlier run of `lanka-host admin`. */
export class SignedOut extends Error {}
/** `lanka-host admin` isn't running any more. */
export class Gone extends Error {}

export const signedIn = () => session !== '';

async function send(method: 'GET' | 'POST', path: string, body?: unknown): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    const headers = { 'content-type': 'application/json', 'x-lanka-admin': session };
    res = await fetch(path, method === 'GET' ? { headers } : { method, headers, body: JSON.stringify(body ?? {}) });
  } catch {
    throw new Gone('The admin page has stopped');
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (res.status === 401) {
    session = '';
    sessionStorage.removeItem(KEY);
    throw new SignedOut(String(data.error ?? 'Signed out'));
  }
  if (!res.ok || data.ok === false) throw new Error(String(data.error ?? `The admin page answered ${res.status}`));
  return data;
}

/** Trades the link's token for a session kept in this tab. */
export async function signIn(token: string): Promise<void> {
  const data = await send('POST', '/api/sign-in', { token });
  session = String(data.session);
  sessionStorage.setItem(KEY, session);
}

export async function call<T>(op: string, args: Record<string, unknown> = {}): Promise<T> {
  return (await send('POST', '/api/call', { op, args })).result as T;
}

export const context = async () => (await send('GET', '/api/context')) as unknown as { data: string; backups: string };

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

export interface Health {
  running: boolean;
  uptimeSeconds: number;
  connections: number;
  docsLoaded: number;
  docsStored: number;
  projects: number;
  accounts: number;
  blobs: { count: number; bytes: number };
  disk: { free: number; total: number };
  lastBackup: LastBackup | null;
}
