// Links into a project's linked Git repository: pull or merge requests, issues, commits, CI runs and releases. Only
// full links into that repository on its host count (`git-hosts.ts` knows each host's web addresses); other
// repositories and hosts stay plain links. Used by the note chips (web), the board's "Mentioned in" and items
// (server). The `'owner/name'` forms mean a github.com repo, as before hosts (kept for one release).

import { githubRepo, onHost, pathSegments, routeOf, type RepoLinkSpec } from './git-hosts.ts';

export type RepoRefKind = 'pull' | 'issue' | 'commit' | 'run' | 'release';

export interface ParsedRepoRef {
  kind: RepoRefKind;
  /** The number, SHA (lower case, 7–40), run id or tag. */
  id: string;
  /** `pull:12`, `commit:a7662c0`, `run:103`, `release:v0.1.0`. */
  key: string;
}

const SHA = /^[0-9a-f]{7,40}$/i;
const NUMBER = /^[1-9]\d{0,9}$/;

export const repoRefKey = (kind: RepoRefKind, id: string) => `${kind}:${id}`;

/** A key from a client: the kinds above, a plausible id. */
export function parseRepoRefKey(key: string): ParsedRepoRef | undefined {
  const i = key.indexOf(':');
  const kind = key.slice(0, i) as RepoRefKind;
  const id = key.slice(i + 1);
  if (i < 1 || !id || id.length > 200) return undefined;
  if ((kind === 'pull' || kind === 'issue' || kind === 'run') && NUMBER.test(id)) return { kind, id, key };
  if (kind === 'commit' && SHA.test(id)) return { kind, id: id.toLowerCase(), key: repoRefKey(kind, id.toLowerCase()) };
  if (kind === 'release' && !/\s/.test(id)) return { kind, id, key };
  return undefined;
}

const specOf = (link: RepoLinkSpec | string): RepoLinkSpec => (typeof link === 'string' ? githubRepo(link) : link);

/** The ref a URL points at, when it's a link into the linked repo (`owner/name` alone: on github.com). */
export function parseRepoRef(url: string, link: RepoLinkSpec | string): ParsedRepoRef | undefined {
  const spec = specOf(link);
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return undefined;
  }
  if (!onHost(u, spec)) return undefined;
  const parts = pathSegments(u.pathname);
  const base = pathSegments(new URL(spec.webBase).pathname);
  const repo = spec.path.split('/');
  const at = (i: number) => parts[base.length + i] ?? '';
  if (base.some((s, i) => parts[i]?.toLowerCase() !== s.toLowerCase())) return undefined;
  const last = repo.length - 1;
  if (repo.some((s, i) => (i === last ? at(i).replace(/\.git$/i, '') : at(i)).toLowerCase() !== s.toLowerCase())) return undefined;
  const found = routeOf(spec.kind, parts.slice(base.length + repo.length));
  return found && parseRepoRefKey(repoRefKey(found.kind, found.id));
}

const URLS = /https?:\/\/[^\s<>()[\]{}"'`]+/gi;
function dropTrail(url: string): string {
  let end = url.length;
  while (end && '.,;:!?'.includes(url[end - 1]!)) end--;
  return url.slice(0, end);
}

/** Every distinct http(s) link in a text, in order, at most `max` (a tracked note's links; the linked repo's are
 *  picked out when read, so changing hosts rewrites nothing). */
export function httpLinks(text: string, max = 50): string[] {
  return [...new Set([...text.matchAll(URLS)].map((m) => dropTrail(m[0])))].slice(0, max);
}
