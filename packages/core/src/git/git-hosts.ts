// Git hosts Lanka can link a project to: their kinds, the words each uses, where their items live on the web, and
// which repo paths they accept. GitHub, GitLab, Gitea and Forgejo are read and written by the engine; plain Git only
// keeps links. All are described here so links, chips and items stay host-neutral.

import type { RepoRefKind } from './repo-refs.ts';

export type GitHostKind = 'github' | 'gitlab' | 'gitea' | 'forgejo' | 'git';

/** A linked repository as links see it: the kind of host, its web address and the repo's path there. */
export interface RepoLinkSpec {
  kind: GitHostKind;
  /** Scheme, host and any subpath, without a trailing slash: `https://github.com`, `https://example.lan/git`. */
  webBase: string;
  /** `owner/name`; GitLab may nest groups (`group/sub/project`). */
  path: string;
}

/** A host as the UI names it. */
export interface RepoHostInfo {
  kind: GitHostKind;
  /** "GitHub", or the name an admin gave a local host. */
  name: string;
  webBase: string;
}

/** What each host calls things, so the board never hard-codes GitHub's words. */
export interface GitWords {
  /** The host's name, for "Open on …". */
  host: string;
  /** "pull request" or "merge request". */
  request: string;
  requests: string;
  /** "PR" or "MR". */
  requestShort: string;
  /** Before a request's number: "#" or "!". */
  requestMark: string;
  /** The CI tab: "Actions" or "Pipelines". */
  ci: string;
  /** One CI run: "run" or "pipeline". */
  ciRun: string;
  /** "Releases", or "Tags" where a host has only tags. */
  releases: string;
  /** The credential Lanka asks for. */
  token: string;
}

export const GITHUB_WEB = 'https://github.com';

export const GIT_WORDS: Record<GitHostKind, GitWords> = {
  github: { host: 'GitHub', request: 'pull request', requests: 'pull requests', requestShort: 'PR', requestMark: '#', ci: 'Actions', ciRun: 'run', releases: 'Releases', token: 'fine-grained token' },
  gitea: { host: 'Gitea', request: 'pull request', requests: 'pull requests', requestShort: 'PR', requestMark: '#', ci: 'Actions', ciRun: 'run', releases: 'Releases', token: 'access token' },
  forgejo: { host: 'Forgejo', request: 'pull request', requests: 'pull requests', requestShort: 'PR', requestMark: '#', ci: 'Actions', ciRun: 'run', releases: 'Releases', token: 'access token' },
  gitlab: { host: 'GitLab', request: 'merge request', requests: 'merge requests', requestShort: 'MR', requestMark: '!', ci: 'Pipelines', ciRun: 'pipeline', releases: 'Releases', token: 'personal access token' },
  git: { host: 'Git', request: 'pull request', requests: 'pull requests', requestShort: 'PR', requestMark: '#', ci: 'CI', ciRun: 'run', releases: 'Tags', token: 'deploy key' },
};

/** Kinds as Hosting → Git names them. */
export const GIT_KIND_LABELS: Record<GitHostKind, string> = { github: 'GitHub', gitlab: 'GitLab', gitea: 'Gitea', forgejo: 'Forgejo', git: 'Plain Git' };

/** For places that span hosts (Hosting → Git, agent guides). */
export const MIXED_WORDS: GitWords = { host: 'the Git host', request: 'pull or merge request', requests: 'pull or merge requests', requestShort: 'PR or MR', requestMark: '#', ci: 'CI', ciRun: 'run', releases: 'Releases', token: 'token' };

/** A host's words, with an admin-given name where there is one. */
export const gitWords = (host: Pick<RepoHostInfo, 'kind'> & { name?: string }): GitWords => ({ ...GIT_WORDS[host.kind], ...(host.name ? { host: host.name } : {}) });

export const GITHUB_HOST: RepoHostInfo = { kind: 'github', name: 'GitHub', webBase: GITHUB_WEB };

/** A github.com repo (`owner/name`) as a link spec: the form every link had before hosts. */
export const githubRepo = (path: string): RepoLinkSpec => ({ kind: 'github', webBase: GITHUB_WEB, path });

// --- Where items live: the path after the repo's own, per host ---

interface Route {
  kind: RepoRefKind;
  /** Path segments right after the repo path. */
  at: string[];
  /** The id is everything after `at` (a tag may hold slashes), not just the next segment. */
  tail?: true;
}

const FORGEJO_ROUTES: Route[] = [
  { kind: 'pull', at: ['pulls'] },
  { kind: 'issue', at: ['issues'] },
  { kind: 'commit', at: ['commit'] },
  { kind: 'run', at: ['actions', 'runs'] },
  { kind: 'release', at: ['releases', 'tag'], tail: true },
];

const ROUTES: Record<GitHostKind, Route[]> = {
  github: [
    { kind: 'pull', at: ['pull'] },
    { kind: 'issue', at: ['issues'] },
    { kind: 'commit', at: ['commit'] },
    { kind: 'run', at: ['actions', 'runs'] },
    { kind: 'release', at: ['releases', 'tag'], tail: true },
  ],
  gitea: FORGEJO_ROUTES,
  forgejo: FORGEJO_ROUTES,
  gitlab: [
    { kind: 'pull', at: ['-', 'merge_requests'] },
    { kind: 'issue', at: ['-', 'issues'] },
    { kind: 'commit', at: ['-', 'commit'] },
    { kind: 'run', at: ['-', 'pipelines'] },
    { kind: 'release', at: ['-', 'releases'], tail: true },
  ],
  // A bare repo has no web pages of its own
  git: [],
};

/** The item a path (after the repo's own) names on this kind of host. */
export function routeOf(kind: GitHostKind, rest: string[]): { kind: RepoRefKind; id: string } | undefined {
  for (const r of ROUTES[kind]) {
    if (rest.length <= r.at.length || r.at.some((s, i) => rest[i] !== s)) continue;
    const id = r.tail ? rest.slice(r.at.length).join('/') : rest[r.at.length]!;
    return id ? { kind: r.kind, id } : undefined;
  }
  return undefined;
}

export const repoWebUrl = (link: RepoLinkSpec) => `${link.webBase}/${link.path}`;

// --- Addresses and paths ---

/** Path segments, decoded where they decode. */
export function pathSegments(pathname: string): string[] {
  return pathname
    .split('/')
    .filter(Boolean)
    .map((p) => {
      try {
        return decodeURIComponent(p);
      } catch {
        return p;
      }
    });
}

/** Does a URL point into this host's web address? GitHub also takes `www.github.com`. */
export function onHost(u: URL, link: Pick<RepoLinkSpec, 'kind' | 'webBase'>): boolean {
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
  let base: URL;
  try {
    base = new URL(link.webBase);
  } catch {
    return false;
  }
  const host = u.hostname.toLowerCase();
  const want = base.hostname.toLowerCase();
  const sameName = host === want || (link.kind === 'github' && want === 'github.com' && host === 'www.github.com');
  return sameName && u.port === base.port;
}

/** A board's host and words, with github.com for links made before hosts. */
export function hostOf(r: { repo: string; host?: RepoHostInfo }): RepoLinkSpec & { name: string } {
  const h = r.host ?? GITHUB_HOST;
  return { kind: h.kind, webBase: h.webBase, path: r.repo, name: h.name };
}

export const wordsOf = (r: { host?: RepoHostInfo; words?: GitWords }): GitWords => r.words ?? gitWords(r.host ?? GITHUB_HOST);

// --- Pages for new things (Git write-back G6): a new issue filled in, a branch ---

/** Where a host's "new issue" form lives, and the address fields it fills in from. */
const NEW_ISSUE: Partial<Record<GitHostKind, { at: string; title: string; body: string }>> = {
  github: { at: 'issues/new', title: 'title', body: 'body' },
  gitea: { at: 'issues/new', title: 'title', body: 'body' },
  forgejo: { at: 'issues/new', title: 'title', body: 'body' },
  gitlab: { at: '-/issues/new', title: 'issue[title]', body: 'issue[description]' },
};

/** Long bodies are cut: addresses past about 8 KB fail on most hosts. */
const URL_BODY = 4000;

/** The host's new-issue form with a title and body filled in, or undefined where the host has none. */
export function newIssueUrl(link: RepoLinkSpec, issue: { title: string; body: string }): string | undefined {
  const page = NEW_ISSUE[link.kind];
  if (!page) return undefined;
  const body = issue.body.length > URL_BODY ? `${issue.body.slice(0, URL_BODY)}…` : issue.body;
  return `${repoWebUrl(link)}/${page.at}?${new URLSearchParams({ [page.title]: issue.title, [page.body]: body }).toString()}`;
}

/** Where a host shows a file or a folder at a branch (git files). */
const FILE_PAGES: Partial<Record<GitHostKind, { blob: string; tree: string }>> = {
  github: { blob: 'blob', tree: 'tree' },
  gitea: { blob: 'src/branch', tree: 'src/branch' },
  forgejo: { blob: 'src/branch', tree: 'src/branch' },
  gitlab: { blob: '-/blob', tree: '-/tree' },
};

/** A repo file's page on its host at `branch` (a folder, ending in `/`, opens its listing), or undefined where the host has none. */
export function fileUrl(link: RepoLinkSpec, path: string, branch: string): string | undefined {
  const page = FILE_PAGES[link.kind];
  const folder = path.endsWith('/');
  const parts = [...branch.split('/'), ...path.replace(/\/+$/, '').split('/')].filter(Boolean).map(encodeURIComponent);
  return page && parts.length ? `${repoWebUrl(link)}/${folder ? page.tree : page.blob}/${parts.join('/')}` : undefined;
}
