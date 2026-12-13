// A fake GitHub REST API for the Git board's tests (server tests and e2e/server.ts): two repositories, fine-grained
// tokens with fixed permissions, ETags and 304s, rate-limit headers, switches to break things, files with history
// (git files: the tree and each file's last commit), issues and branches made through it
// (write-back, G6), and a backlog of issues to import (filtered by state, label and milestone, a page at a time).

import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

type Perm = 'metadata' | 'contents' | 'actions' | 'pull_requests' | 'statuses' | 'issues' | 'issues_write' | 'contents_write';
const ACTIVITY: Perm[] = ['metadata', 'actions', 'pull_requests', 'statuses', 'issues'];
/** The write token G6 asks for: Issues and Contents, read and write (Metadata comes with them). */
const WRITE: Perm[] = ['metadata', 'issues_write', 'contents_write'];
const seedTokens = () =>
  new Map<string, Perm[]>([
    ['github_pat_activity', ACTIVITY],
    ['github_pat_full', [...ACTIVITY, 'contents']],
    ['github_pat_write', WRITE],
    ['github_pat_issues_only', ['metadata', 'issues_write']],
  ]);

/** An issue made through the fake (or closed from outside). */
export interface FakeIssue {
  number: number;
  title: string;
  body: string;
  state: 'open' | 'closed';
  at: string;
  by?: string;
}

/** An issue in the backlog a tracker import reads. */
export interface FakeBacklogIssue {
  number: number;
  title: string;
  body?: string;
  state?: 'open' | 'closed';
  reason?: 'completed' | 'not_planned';
  labels?: string[];
  assignees?: string[];
  milestone?: { number: number; title: string; due?: string };
}

/** A small made-up backlog: an open epic with two parts, one blocked, one closed, one dropped. */
export const FAKE_BACKLOG: FakeBacklogIssue[] = [
  { number: 20, title: 'Board filters', body: 'Filter the board by person and state.', labels: ['ui', 'priority: high'], assignees: ['ann'], milestone: { number: 1, title: '0.2', due: '2026-12-15T08:00:00Z' } },
  { number: 21, title: 'Filter by person', body: 'Part of #20\n\nA person picker above the board.', labels: ['ui'], assignees: ['bea'], milestone: { number: 1, title: '0.2', due: '2026-12-15T08:00:00Z' } },
  { number: 22, title: 'Filter by state', body: 'Part of #20\nBlocked by #21', labels: ['ui', 'P3'] },
  { number: 23, title: 'Board loads slowly', body: '<!-- bug template -->\nIt takes **seconds**.', state: 'closed', reason: 'completed', labels: ['bug'], assignees: ['someone-else'] },
  { number: 24, title: 'Dark board', state: 'closed', reason: 'not_planned' },
];

export interface FakeGitHub {
  url: string;
  /** Tokens GitHub accepts and what each may read. */
  tokens: Map<string, Perm[]>;
  /** Every request: path, token, if-none-match. */
  log: { path: string; token?: string; etag?: string; status: number }[];
  /** Most requests in flight at once. */
  maxInFlight: number;
  /** The newest run on main fails (or is running). */
  mainCi: 'success' | 'failure' | 'in_progress';
  /** The private repo's new name, when it moved. */
  renamedTo?: string;
  /** Answer every request with a rate-limit 403. */
  limited: boolean;
  /** A token's expiry, sent in `github-authentication-token-expiration`. */
  expires?: string;
  /** The SHA main points at. */
  head: string;
  /** Pull requests changed from outside (spec tracking G4b): merged or closed, a description, their CI. */
  pulls: Map<number, { state?: 'open' | 'closed' | 'merged'; at?: string; body?: string; ci?: 'success' | 'failure'; head?: string }>;
  /** Files on main, each with its versions (newest last). */
  files: Map<string, FakeFile[]>;
  /** Issues made through the API, numbered after the pull requests. */
  issues: FakeIssue[];
  /** Branches made through the API: name → SHA. */
  branches: Map<string, string>;
  /** Issues are turned off for the repo (a 410 on new issues). */
  issuesOff: boolean;
  /** Issues to import (none until a test or `/__fake/backlog` sets them). */
  backlog: FakeBacklogIssue[];
  /** The tree answer says GitHub cut it short (git files). */
  treeTruncated: boolean;
  /** A repository in use, from `/__fake/history`: replaces the usual log, runs and pull requests. */
  history?: FakeHistory & { at: number };
  /** A new version of a file on main; returns its commit. `minutes`: how long ago. */
  commitFile(path: string, text: string, o?: { minutes?: number; message?: string }): string;
  /** Copies of ann/demo under other names (`ann/demo-<name>`), each with its own state, made on first use: browser tests
   *  running side by side each link their own. The fields above are ann/demo's. */
  repos: Map<string, FakeRepo>;
  close(): Promise<void>;
}

/** What one fake repository holds: ann/demo's is the FakeGitHub itself. */
export type FakeRepo = Pick<
  FakeGitHub,
  'tokens' | 'mainCi' | 'renamedTo' | 'limited' | 'expires' | 'head' | 'pulls' | 'files' | 'issues' | 'branches' | 'issuesOff' | 'backlog' | 'treeTruncated' | 'history' | 'commitFile'
>;

/** A copy of ann/demo under another name, for one browser test. */
export const COPY_OF_DEMO = /^ann\/demo-[A-Za-z0-9_.-]+$/;

function newRepo(): FakeRepo {
  const repo: FakeRepo = {
    tokens: seedTokens(),
    mainCi: 'success',
    limited: false,
    head: HEAD,
    pulls: new Map(),
    files: seedFiles(),
    issues: [],
    branches: new Map(),
    issuesOff: false,
    backlog: [],
    treeTruncated: false,
    commitFile: (path, text, o = {}) => {
      const id = sha(`file ${path} ${text} ${Date.now()} ${Math.random()}`);
      repo.files.set(path, [...(repo.files.get(path) ?? []), { sha: id, text, at: new Date(Date.now() - (o.minutes ?? 0) * 60_000).toISOString().replace(/\.\d+Z$/, 'Z'), message: o.message ?? `Change ${path}` }]);
      return id;
    },
  };
  return repo;
}

type FakeCi = 'success' | 'failure' | 'in_progress';

/** A log and pull requests with their CI; `minutes`: how long ago. */
export interface FakeHistory {
  commits: { message: string; author: string; email: string; minutes: number; ci: FakeCi }[];
  pulls: { number: number; title: string; state: 'open' | 'merged'; login: string; head: string; minutes: number; ci: FakeCi; draft?: boolean }[];
}

export interface FakeFile {
  sha: string;
  text: string;
  at: string;
  message: string;
}

/** The file every fake repo starts with: a small OpenAPI spec. */
export const FAKE_OPENAPI = [
  'openapi: 3.0.3',
  'info:',
  '  title: Board API',
  '  description: What the Git board serves.',
  'paths:',
  '  /boards/{id}:',
  '    get:',
  '      summary: One board',
  '      parameters:',
  '        - { name: id, in: path, required: true, schema: { type: string } }',
  '      responses:',
  "        '200': { description: ok, content: { application/json: { schema: { $ref: '#/components/schemas/Board' } } } }",
  "        '404': { description: No such board }",
  'components:',
  '  schemas:',
  '    Board:',
  '      type: object',
  '      required: [id]',
  '      properties:',
  '        id: { type: string }',
  '        title: { type: string }',
  '',
].join('\n');

/** Source files beside the spec, for git files: a folder, a nested file and a name with a space. */
const FAKE_SOURCES: [string, string, string][] = [
  ['src/board.ts', 'export const board = 1;\n', 'Start the board'],
  ['src/board/filters.ts', 'export const filters = [];\n', 'Board filters'],
  ['docs/Board guide.md', '# Board guide\n', 'Write the board guide'],
];

const seedFiles = (): Map<string, FakeFile[]> =>
  new Map([
    ['api/openapi.yaml', [{ sha: sha(`file ${FAKE_OPENAPI}`), text: FAKE_OPENAPI, at: '2026-10-18T11:00:00Z', message: 'Describe the board API' }]],
    ...FAKE_SOURCES.map(([path, text, message]): [string, FakeFile[]] => [path, [{ sha: sha(`file ${path} ${text}`), text, at: '2026-10-17T09:00:00Z', message }]]),
  ]);

const sha = (s: string) => createHash('sha1').update(s).digest('hex');
const HEAD = sha('add the git board');
const PR_HEAD = sha('git board styles');

function repoJson(full: string, priv: boolean) {
  return { full_name: full, default_branch: 'main', private: priv, html_url: `https://github.com/${full}`, archived: false };
}

function data(fake: FakeRepo, full: string) {
  const html = `https://github.com/${full}`;
  const at = (min: number) => new Date((fake.history?.at ?? Date.UTC(2026, 9, 18, 12, 0)) - min * 60_000).toISOString().replace(/\.\d+Z$/, 'Z');
  const commit = (id: string, message: string, author: string, email: string, min: number) => ({
    sha: id,
    html_url: `${html}/commit/${id}`,
    commit: { message, author: { name: author, email, date: at(min) }, committer: { date: at(min) } },
    author: { login: author.toLowerCase().split(' ')[0] },
  });
  const run = (id: number, name: string, head: string, branch: string, event: string, status: string, conclusion: string | null, message: string, min: number) => ({
    id,
    name,
    display_title: message.split('\n')[0],
    head_branch: branch,
    head_sha: head,
    event,
    status,
    conclusion,
    run_started_at: at(min),
    created_at: at(min),
    updated_at: at(min - 2),
    html_url: `${html}/actions/runs/${id}`,
    actor: { login: 'ann' },
    head_commit: { id: head, message, timestamp: at(min + 1), author: { name: 'Ann Admin', email: 'ann@example.test' }, committer: { name: 'Ann Admin', email: 'ann@example.test' } },
  });
  const main = fake.mainCi === 'in_progress' ? { status: 'in_progress', conclusion: null } : { status: 'completed', conclusion: fake.mainCi };
  /** A pull request with its changes from outside applied. */
  const pull = (p: { number: number; state: string; merged_at: string | null; [k: string]: unknown }) => {
    const x = fake.pulls.get(p.number);
    if (!x) return { body: null, closed_at: p.state === 'closed' ? p.merged_at : null, ...p };
    const state = x.state ?? (p.merged_at ? 'merged' : p.state);
    const at = x.at ?? new Date().toISOString();
    return {
      ...p,
      body: x.body ?? null,
      state: state === 'open' ? 'open' : 'closed',
      merged_at: state === 'merged' ? (x.state ? at : p.merged_at) : null,
      closed_at: state === 'open' ? null : x.state ? at : p.merged_at,
      ...(x.state ? { updated_at: at } : {}),
      ...(x.head ? { head: { ...(p.head as object), ref: x.head } } : {}),
    };
  };
  const prCi = fake.pulls.get(12)?.ci ?? 'success';
  const inUse = () => {
    const h = fake.history!;
    const state = (ci: FakeCi): [string, string | null] => (ci === 'in_progress' ? ['in_progress', null] : ['completed', ci]);
    return {
      runs: {
        total_count: h.commits.length + h.pulls.length,
        workflow_runs: [
          ...h.commits.map((c, i) => ({ ...run(1000 + i, 'CI', sha(c.message), 'main', 'push', ...state(c.ci), c.message, c.minutes), head_commit: { id: sha(c.message), message: c.message, timestamp: at(c.minutes), author: { name: c.author, email: c.email }, committer: { name: c.author, email: c.email } } })),
          // A pull's run names no commit, so the log stays main's
          ...h.pulls.map((p) => ({ ...run(2000 + p.number, 'CI', sha(`pull ${p.number}`), p.head, 'pull_request', ...state(p.ci), p.title, p.minutes), head_commit: null })),
        ],
      },
      pulls: h.pulls
        .map((p) => ({ number: p.number, title: p.title, state: p.state === 'open' ? 'open' : 'closed', draft: !!p.draft, merged_at: p.state === 'merged' ? at(p.minutes) : null, user: { login: p.login }, head: { ref: p.head, sha: sha(`pull ${p.number}`) }, base: { ref: 'main' }, updated_at: at(p.minutes), html_url: `${html}/pull/${p.number}` }))
        .map(pull),
      commits: h.commits.map((c) => commit(sha(c.message), c.message, c.author, c.email, c.minutes)),
      events: [],
    };
  };
  const usual = {
    runs: {
      total_count: 3,
      workflow_runs: [
        run(103, 'CI', fake.head, 'main', 'push', main.status, main.conclusion, fake.head === HEAD ? 'Add the Git board\n\nPolls GitHub with ETags.' : 'A newer commit on main', 5),
        run(102, 'CI', PR_HEAD, 'git-board-styles', 'pull_request', 'completed', prCi, 'Git board styles', 30),
        run(101, 'CI', sha('first'), 'main', 'push', 'completed', 'success', 'First commit', 600),
      ],
    },
    pulls: [
      { number: 12, title: 'Git board styles', state: 'open', draft: false, merged_at: null, user: { login: 'bea' }, head: { ref: 'git-board-styles', sha: PR_HEAD }, base: { ref: 'main' }, updated_at: at(20), html_url: `${html}/pull/12` },
      { number: 11, title: 'Shared GitHub client', state: 'closed', draft: false, merged_at: at(90), user: { login: 'ann' }, head: { ref: 'github-client', sha: sha('client') }, base: { ref: 'main' }, updated_at: at(90), html_url: `${html}/pull/11` },
    ].map(pull),
    /** Older items, only reachable one by one (chip lookups). */
    oldPull: pull({ number: 7, title: 'First board sketch', state: 'closed', draft: false, merged_at: at(5000), user: { login: 'ann' }, head: { ref: 'sketch', sha: sha('sketch') }, base: { ref: 'main' }, updated_at: at(5000), html_url: `${html}/pull/7` }),
    issue: { number: 5, title: 'Board shows stale CI', state: 'open', user: { login: 'bea' }, updated_at: at(300), html_url: `${html}/issues/5`, body: null as string | null, closed_at: null as string | null },
    made: fake.issues.map((i) => ({ number: i.number, title: i.title, body: i.body, state: i.state, user: { login: i.by ?? 'ann' }, updated_at: i.at, closed_at: i.state === 'closed' ? i.at : null, html_url: `${html}/issues/${i.number}` })),
    backlog: fake.backlog.map((i) => ({
      number: i.number,
      title: i.title,
      body: i.body ?? null,
      state: i.state ?? 'open',
      state_reason: i.reason ?? null,
      user: { login: 'ann' },
      labels: (i.labels ?? []).map((name) => ({ name })),
      assignees: (i.assignees ?? []).map((login) => ({ login })),
      milestone: i.milestone ? { number: i.milestone.number, title: i.milestone.title, due_on: i.milestone.due ?? null } : null,
      updated_at: at(400),
      closed_at: i.state === 'closed' ? at(200) : null,
      html_url: `${html}/issues/${i.number}`,
    })),
    oldRun: run(90, 'Nightly', sha('nightly'), 'main', 'schedule', 'completed', 'failure', 'Nightly checks', 3000),
    pullCommits: [commit(sha('styles draft'), 'Draft the board styles', 'Bea Builder', 'bea@example.test', 45), commit(PR_HEAD, 'Git board styles', 'Bea Builder', 'bea@example.test', 31)],
    commits: [commit(fake.head, 'Add the Git board\n\nPolls GitHub with ETags.', 'Ann Admin', 'ann@example.test', 6), commit(sha('first'), 'First commit', 'Ann Admin', 'ann@example.test', 601)],
    events: [
      { type: 'PushEvent', actor: { login: 'ann' }, created_at: at(6), payload: { repository_id: 1, push_id: 2, ref: 'refs/heads/main', head: fake.head, before: sha('first') } },
      { type: 'WatchEvent', actor: { login: 'cai' }, created_at: at(8), payload: { action: 'started' } },
    ],
    status: { state: 'pending', total_count: 0, statuses: [], sha: fake.head },
    releases: [{ tag_name: 'v0.1.0', name: 'First pilot', published_at: at(1440), prerelease: false, html_url: `${html}/releases/tag/v0.1.0` }],
    tags: [{ name: 'v0.1.0', commit: { sha: sha('first') } }],
    branches: [
      { name: 'main', commit: { sha: fake.head }, protected: true },
      { name: 'git-board-styles', commit: { sha: PR_HEAD }, protected: false },
      ...[...fake.branches].map(([name, at]) => ({ name, commit: { sha: at }, protected: false })),
    ],
  };
  return fake.history ? { ...usual, ...inUse() } : usual;
}

export async function startFakeGitHub(port = 0): Promise<FakeGitHub> {
  let inFlight = 0;
  const fake: FakeGitHub = Object.assign(newRepo(), { url: '', log: [], maxInFlight: 0, repos: new Map<string, FakeRepo>(), close: async () => {} });
  /** The repository a name means: ann/demo's state, or a copy's (made on first use). */
  const repoOf = (full: string | null | undefined): FakeRepo => {
    if (!full || !COPY_OF_DEMO.test(full)) return fake;
    let repo = fake.repos.get(full);
    if (!repo) fake.repos.set(full, (repo = newRepo()));
    return repo;
  };
  const handle = (req: IncomingMessage, res: ServerResponse) => {
    const u = new URL(req.url!, 'http://x');
    const token = req.headers.authorization?.replace(/^Bearer /, '');
    const ifNone = req.headers['if-none-match'] as string | undefined;
    const m = /^\/repos\/([^/]+)\/([^/]+)(\/.*)?$/.exec(u.pathname);
    const full = m ? `${m[1]}/${m[2]}` : '';
    // `/__fake/…?repo=ann/demo-x` switches a copy; a request to a repository reads its own
    const r = repoOf(u.pathname.startsWith('/__fake/') ? u.searchParams.get('repo') : full);
    const perms: Perm[] | undefined = token ? r.tokens.get(token) : ['metadata', 'contents', 'actions', 'pull_requests', 'statuses', 'issues'];
    const limit = token ? 5000 : 60;
    const send = (status: number, body: unknown, extra: Record<string, string> = {}) => {
      fake.log.push({ path: u.pathname + u.search, ...(token ? { token } : {}), ...(ifNone ? { etag: ifNone } : {}), status });
      const used = fake.log.filter((l) => (l.token ?? '') === (token ?? '') && (l.status !== 304 || !token)).length;
      const headers: Record<string, string> = {
        'content-type': 'application/json',
        'x-ratelimit-limit': String(limit),
        'x-ratelimit-remaining': String(Math.max(0, limit - used)),
        'x-ratelimit-used': String(used),
        'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 3600),
        ...(token && r.expires ? { 'github-authentication-token-expiration': r.expires } : {}),
        ...extra,
      };
      res.writeHead(status, headers).end(status === 304 ? undefined : JSON.stringify(body));
    };
    const ok = (body: unknown, extra: Record<string, string> = {}) => {
      const etag = `W/"${createHash('sha1').update(JSON.stringify(body)).digest('hex')}"`;
      if (ifNone === etag) return send(304, undefined, { etag, ...extra });
      send(200, body, { etag, ...extra });
    };
    // Switches for the browser tests (e2e/server.ts): break and mend things from outside the server's process
    if (u.pathname.startsWith('/__fake/') && req.method === 'POST') {
      const cmd = u.pathname.slice('/__fake/'.length);
      if (cmd === 'revoke') r.tokens.delete(u.searchParams.get('token') ?? '');
      if (cmd === 'reset') {
        r.tokens = seedTokens();
        r.issues = [];
        r.backlog = [];
        r.branches.clear();
        r.issuesOff = false;
        r.mainCi = 'success';
        r.limited = false;
        r.pulls.clear();
        r.files = seedFiles();
        r.treeTruncated = false;
        r.head = HEAD;
        delete r.history;
      }
      if (cmd === 'tree') r.treeTruncated = u.searchParams.get('truncated') === '1';
      // `/__fake/file?path=api/openapi.yaml` with the new text as the body; `&push=1` moves main's head to it too; `&minutes=9&message=…` dates and names it
      if (cmd === 'file') {
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', () => {
          const q = u.searchParams;
          const id = r.commitFile(q.get('path') ?? '', Buffer.concat(chunks).toString('utf8'), { ...(q.has('minutes') ? { minutes: Number(q.get('minutes')) } : {}), ...(q.has('message') ? { message: q.get('message')! } : {}) });
          if (u.searchParams.get('push') === '1') r.head = id;
          res.writeHead(204).end();
        });
        return;
      }
      // `/__fake/history` with a FakeHistory as the body: a repository in use
      if (cmd === 'history') {
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', () => {
          const h = JSON.parse(Buffer.concat(chunks).toString('utf8')) as FakeHistory;
          r.history = { ...h, at: Date.now() };
          if (h.commits[0]) r.head = sha(h.commits[0].message);
          res.writeHead(204).end();
        });
        return;
      }
      // `/__fake/backlog` with a JSON list of issues as the body, or none for FAKE_BACKLOG
      if (cmd === 'backlog') {
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8').trim();
          r.backlog = text ? (JSON.parse(text) as FakeBacklogIssue[]) : FAKE_BACKLOG.map((i) => ({ ...i }));
          res.writeHead(204).end();
        });
        return;
      }
      if (cmd === 'fail') r.mainCi = 'failure';
      // `/__fake/issue?number=13&state=closed`: an issue closed (or opened again) on GitHub
      if (cmd === 'issue') {
        const i = r.issues.find((x) => x.number === Number(u.searchParams.get('number')));
        const state = u.searchParams.get('state');
        if (i && (state === 'open' || state === 'closed')) Object.assign(i, { state, at: new Date().toISOString().replace(/\.\d+Z$/, 'Z') });
      }
      // `/__fake/pull?number=12&state=merged&ci=failure&body=…`
      if (cmd === 'pull') {
        const q = u.searchParams;
        const n = Number(q.get('number'));
        const was = r.pulls.get(n) ?? {};
        const state = q.get('state');
        const ci = q.get('ci');
        r.pulls.set(n, {
          ...was,
          ...(state === 'open' || state === 'closed' || state === 'merged' ? { state, at: new Date().toISOString() } : {}),
          ...(q.has('body') ? { body: q.get('body')! } : {}),
          ...(ci === 'success' || ci === 'failure' ? { ci } : {}),
        });
      }
      return res.writeHead(204).end();
    }
    if (r.limited) return send(403, { message: 'API rate limit exceeded' }, { 'x-ratelimit-remaining': '0', 'retry-after': '60' });
    if (token && !perms) return send(401, { message: 'Bad credentials' });

    if (!m) return send(404, { message: 'Not Found' });
    if (fake.renamedTo && full === 'ann/demo' && token) return send(301, { message: 'Moved Permanently' }, { location: `${fake.url}/repos/${fake.renamedTo}${m[3] ?? ''}${u.search}` });
    const known = [...(fake.renamedTo ? [fake.renamedTo] : ['ann/demo']), 'octo/public', ...fake.repos.keys()];
    const isPrivate = full !== 'octo/public';
    if (!known.includes(full) || (isPrivate && !token)) return send(404, { message: 'Not Found' });
    const rest = m[3] ?? '';
    const d = data(r, full);
    const has = (p: Perm) => perms!.includes(p) || perms!.includes(`${p}_write` as Perm);
    const need = (p: Perm, body: () => unknown, extra?: Record<string, string>) =>
      has(p) ? ok(body(), extra) : send(403, { message: 'Resource not accessible by personal access token' }, { 'x-accepted-github-permissions': `${p}=read` });
    const refused = (p: 'issues' | 'contents') => send(403, { message: 'Resource not accessible by personal access token' }, { 'x-accepted-github-permissions': `${p}=write` });

    // Writes (G6): a new issue, a branch at a commit
    if (req.method === 'POST') {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        let body: { title?: string; body?: string; ref?: string; sha?: string } = {};
        try {
          body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        } catch {
          return send(400, { message: 'Problems parsing JSON' });
        }
        if (rest === '/issues') {
          if (!perms!.includes('issues_write')) return refused('issues');
          if (r.issuesOff) return send(410, { message: 'Issues are disabled for this repo' });
          if (!body.title?.trim()) return send(422, { message: 'Validation Failed', errors: [{ field: 'title', code: 'missing_field' }] });
          const number = 13 + r.issues.length;
          const at = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
          r.issues.push({ number, title: body.title, body: body.body ?? '', state: 'open', at, by: token === 'github_pat_write' ? 'ann' : 'lanka' });
          return send(201, { number, title: body.title, body: body.body ?? '', state: 'open', html_url: `https://github.com/${full}/issues/${number}`, user: { login: 'ann' } });
        }
        if (rest === '/git/refs') {
          if (!perms!.includes('contents_write')) return refused('contents');
          const name = (body.ref ?? '').replace(/^refs\/heads\//, '');
          if (!name || !/^[0-9a-f]{40}$/.test(body.sha ?? '')) return send(422, { message: 'Invalid request' });
          if (name === 'main' || name === 'git-board-styles' || r.branches.has(name)) return send(422, { message: 'Reference already exists' });
          r.branches.set(name, body.sha!);
          return send(201, { ref: `refs/heads/${name}`, object: { sha: body.sha, type: 'commit' } });
        }
        send(404, { message: 'Not Found' });
      });
      return;
    }

    if (rest === '') return need('metadata', () => repoJson(full, isPrivate));
    const ref = /^\/git\/ref\/heads\/(.+)$/.exec(rest);
    if (ref) {
      const name = decodeURIComponent(ref[1]!);
      const at = name === 'main' ? r.head : name === 'git-board-styles' ? PR_HEAD : r.branches.get(name);
      if (!has('contents')) return send(403, { message: 'Resource not accessible by personal access token' }, { 'x-accepted-github-permissions': 'contents=read' });
      return at ? ok({ ref: `refs/heads/${name}`, object: { sha: at, type: 'commit' } }) : send(404, { message: 'Not Found' });
    }
    if (rest === '/issues') {
      const q = u.searchParams;
      let all: { number: number; state: string; labels?: { name: string }[]; milestone?: { number: number } | null }[] = [...[...d.made].reverse(), d.issue, ...d.pulls.map((p) => ({ ...p, pull_request: { url: `https://github.com/${full}/pull/${p.number}` } })), ...d.backlog];
      const state = q.get('state') ?? 'open';
      if (state !== 'all') all = all.filter((i) => i.state === state);
      for (const l of (q.get('labels') ?? '').split(',').filter(Boolean)) all = all.filter((i) => i.labels?.some((x) => x.name.toLowerCase() === l.toLowerCase()));
      if (q.has('milestone')) all = all.filter((i) => String(i.milestone?.number ?? '') === q.get('milestone'));
      if (q.get('sort') === 'created') all.sort((a, b) => (q.get('direction') === 'asc' ? a.number - b.number : b.number - a.number));
      const per = Number(q.get('per_page') ?? 30);
      const page = Number(q.get('page') ?? 1);
      return need('issues', () => all.slice((page - 1) * per, page * per));
    }
    if (rest === '/milestones') {
      const seen = new Map<number, unknown>();
      for (const i of r.backlog) if (i.milestone) seen.set(i.milestone.number, { number: i.milestone.number, title: i.milestone.title, due_on: i.milestone.due ?? null, state: 'open' });
      return need('issues', () => [...seen.values()]);
    }
    if (rest === '/actions/runs') {
      const head = u.searchParams.get('head_sha');
      return need('actions', () => (head ? { total_count: 0, workflow_runs: [...d.runs.workflow_runs, d.oldRun].filter((r) => r.head_sha === head) } : d.runs));
    }
    if (rest === '/pulls') return need('pull_requests', () => d.pulls);
    if (/^\/pulls\/\d+\/commits$/.test(rest)) return need('pull_requests', () => d.pullCommits);
    const one = /^\/(pulls|issues|commits|actions\/runs|releases\/tags)\/([^/]+)$/.exec(rest);
    if (one) {
      const [, kind, id] = one;
      const pick = (items: { [k: string]: unknown }[], field: string) => items.find((x) => String(x[field]) === id);
      const found =
        kind === 'pulls'
          ? pick([...d.pulls, d.oldPull], 'number')
          : kind === 'issues'
            ? pick([d.issue, ...d.made, ...d.backlog], 'number')
            : kind === 'commits'
              ? d.commits.find((c) => c.sha.startsWith(id!))
              : kind === 'actions/runs'
                ? pick([...d.runs.workflow_runs, d.oldRun], 'id')
                : pick(d.releases, 'tag_name');
      const perm: Perm = kind === 'pulls' ? 'pull_requests' : kind === 'issues' ? 'issues' : kind === 'actions/runs' ? 'actions' : 'contents';
      if (!has(perm)) return send(403, { message: 'Resource not accessible by personal access token' }, { 'x-accepted-github-permissions': `${perm}=read` });
      return found ? ok(found) : send(404, { message: 'Not Found' });
    }
    if (/^\/git\/trees\/[^/]+$/.test(rest)) {
      if (!has('contents')) return send(403, { message: 'Resource not accessible by personal access token' }, { 'x-accepted-github-permissions': 'contents=read' });
      const folders = new Set<string>();
      for (const f of r.files.keys()) for (let at = f.indexOf('/'); at > 0; at = f.indexOf('/', at + 1)) folders.add(f.slice(0, at));
      const tree = [
        ...[...folders].map((path) => ({ path, mode: '040000', type: 'tree', sha: sha(`tree ${path}`) })),
        ...[...r.files].map(([path, v]) => ({ path, mode: '100644', type: 'blob', sha: sha(`blob ${v.at(-1)!.sha}`), size: v.at(-1)!.text.length })),
      ].sort((a, b) => a.path.localeCompare(b.path));
      return ok({ sha: r.head, url: `${fake.url}${u.pathname}`, tree, truncated: r.treeTruncated });
    }
    if (rest === '/commits' && u.searchParams.has('path')) {
      // A folder's history is every file under it
      const asked = u.searchParams.get('path')!.replace(/\/+$/, '');
      const versions = [...r.files].flatMap(([f, v]) => (f === asked || f.startsWith(`${asked}/`) ? v : [])).sort((a, b) => a.at.localeCompare(b.at));
      const html = `https://github.com/${full}`;
      return need('contents', () =>
        [...versions].reverse().map((v) => ({ sha: v.sha, html_url: `${html}/commit/${v.sha}`, commit: { message: v.message, author: { name: 'Ann Admin', email: 'ann@example.test', date: v.at } }, author: { login: 'ann' } })),
      );
    }
    if (rest.startsWith('/contents/')) {
      if (!has('contents')) return send(403, { message: 'Resource not accessible by personal access token' }, { 'x-accepted-github-permissions': 'contents=read' });
      const file = decodeURIComponent(rest.slice('/contents/'.length));
      const ref = u.searchParams.get('ref') ?? '';
      const v = (r.files.get(file) ?? []).find((x) => ref && x.sha.startsWith(ref));
      if (!v) return send(404, { message: 'Not Found' });
      fake.log.push({ path: u.pathname + u.search, ...(token ? { token } : {}), status: 200 });
      return res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }).end(v.text);
    }
    if (rest === '/commits') return need('contents', () => d.commits);
    if (/^\/commits\/[^/]+\/status$/.test(rest)) return need('statuses', () => d.status);
    if (rest === '/events') return need('metadata', () => d.events, { 'x-poll-interval': '60' });
    if (rest === '/releases') return need('contents', () => d.releases);
    if (rest === '/tags') return need('metadata', () => d.tags);
    if (rest === '/branches') return need('contents', () => d.branches);
    send(404, { message: 'Not Found' });
  };
  const server: Server = createServer((req, res) => {
    inFlight++;
    fake.maxInFlight = Math.max(fake.maxInFlight, inFlight);
    res.on('finish', () => inFlight--);
    // A little delay, so overlapping requests would show
    setTimeout(() => handle(req, res), 5);
  });
  await new Promise<void>((r) => server.listen(port, '127.0.0.1', r));
  fake.url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  fake.close = () => new Promise((r) => server.close(() => r()));
  return fake;
}

export const FAKE_HEAD = HEAD;
export const FAKE_SHA = sha;
