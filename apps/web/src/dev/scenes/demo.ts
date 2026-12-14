// The "Weather station" team the panels show (the README screenshots' made-up team): Maya Lind and Bea Costa, their
// milestones, the items on their canvases, the firmware's repository and an Assistant chat. Dates count from today.
// `answer` is the engine for fake-api.ts.

import type {
  AgentChat,
  AiCli,
  ApiToken,
  AppUser,
  CanvasChanges,
  CanvasCode,
  CanvasEntry,
  IconSet,
  ItemCode,
  Milestone,
  MilestoneProgress,
  ProjectInfo,
  RepoBoard,
  RepoCommit,
  RepoPull,
  RepoSummary,
  TrackedItem,
} from '@lanka/core';

export const MAYA: AppUser = { id: 'p-maya', name: 'Maya Lind', email: 'maya@example.com' };
export const BEA: AppUser = { id: 'p-bea', name: 'Bea Costa', email: 'bea@example.com' };

const iso = (d: Date) => d.toISOString().slice(0, 10);
/** Today plus `n` days, `YYYY-MM-DD`. */
export const day = (n: number) => iso(new Date(Date.now() + n * 864e5));
/** `m` minutes ago, as a timestamp. */
export const ago = (m: number) => new Date(Date.now() - m * 6e4).toISOString();

const REPO = 'weather-station/firmware';
export const REPO_SUMMARY: RepoSummary = { repo: REPO, branch: 'main', status: 'ok', ci: 'pending' };

export const PROJECT: ProjectInfo = {
  id: 'pr-weather',
  name: 'Weather station',
  myRole: 'owner',
  canManage: true,
  canCreate: true,
  me: { id: MAYA.id, name: MAYA.name },
  hosted: { host: 'https://lanka.example.com', team: 'Weather station' },
  repo: REPO_SUMMARY,
};

const canvas = (id: string, title: string): CanvasEntry => ({ id, title, folder: id, createdAt: ago(60 * 24 * 30), updatedAt: ago(30), nodeCount: 6, projectId: PROJECT.id, canManage: true });
export const CANVASES = {
  frost: canvas('c-frost', 'Frost alerts'),
  release: canvas('c-release', 'Release plan'),
  enclosure: canvas('c-enclosure', 'Leaking enclosures'),
  database: canvas('c-database', 'Which database'),
};

/** The notes the scenes put on their canvases, by the scenes' names for them: ids are made when the doc is. */
export const noteIds = new Map<string, string>();

// --- The spec ---

export const SPEC = [
  '# Frost alerts',
  'Warn a grower on their phone when their station expects frost tonight, early enough to cover the crop.',
  '',
  '- [x] Alert 3 hours before the low',
  '- [x] One tap to snooze until morning',
  '- [ ] Quiet hours, set per grower',
  '- [ ] One alert per farm, not per station',
].join('\n');

const PR = (n: number) => `https://github.com/${REPO}/pull/${n}`;

export const FLOW = [
  '```mermaid',
  'flowchart LR',
  '  Station@{ icon: "mdi:thermometer", form: "rounded", label: "Station" }',
  '  Gateway@{ icon: "mdi:access-point", form: "rounded", label: "Gateway" }',
  '  Forecast@{ icon: "mdi:weather-snowy", form: "rounded", label: "Forecast check" }',
  '  Push@{ icon: "mdi:bell-ring", form: "rounded", label: "Push alert" }',
  '  Phone@{ icon: "mdi:cellphone", form: "rounded", label: "Grower\'s phone" }',
  '  Station --> Gateway --> Forecast',
  '  Forecast -->|below 2 °C| Push --> Phone',
  `  %% lanka Forecast: done, owner ${BEA.name}, milestone Firmware 2.4`,
  `  %% lanka Push: in-progress, owner ${MAYA.name}, due ${day(5)}, priority high, milestone Firmware 2.4, ${PR(42)}`,
  `  %% lanka Phone: planned, owner ${BEA.name}, due ${day(9)}, milestone Field test`,
  '```',
].join('\n');

export const SNOOZE = ['```mermaid', 'sequenceDiagram', '  App->>Cloud: snooze until 06:00', '  Cloud->>Station: quiet until 06:00', '  Station-->>Cloud: ok', '  Cloud-->>App: snoozed', '```'].join('\n');

// --- Milestones ---

const progress = (items: number, done: number, inProgress = 0): MilestoneProgress => ({ items, done, inProgress, estimate: 0, estimateDone: 0, unestimated: items, late: 0, blocked: 0 });
const milestone = (id: string, name: string, state: Milestone['state'], start: number, due: number, p: MilestoneProgress): Milestone => ({
  id,
  projectId: PROJECT.id,
  name,
  kind: 'release',
  start: day(start),
  due: day(due),
  state,
  ...(state === 'current' ? { daysLeft: due } : {}),
  progress: p,
  createdAt: ago(60 * 24 * 40),
  updatedAt: ago(60 * 24),
});

export const MILESTONES: Milestone[] = [
  milestone('m-fw', 'Firmware 2.4', 'current', -19, 20, progress(9, 2, 3)),
  milestone('m-field', 'Field test', 'current', -5, 6, progress(3, 0, 1)),
  milestone('m-enclosure', 'Enclosure rev C', 'upcoming', 2, 48, progress(3, 1)),
];

// --- Items ---

type Where = keyof typeof CANVASES;
const owner = (p: AppUser) => ({ id: p.id, name: p.name });
const ms = (name: string) => {
  const m = MILESTONES.find((x) => x.name === name);
  return { name, ...(m ? { id: m.id, kind: m.kind, state: m.state } : {}) };
};

function item(nodeId: string, label: string, where: Where, facts: Partial<TrackedItem>, shape?: string): TrackedItem {
  const c = CANVASES[where];
  return {
    canvasId: c.id,
    canvasTitle: c.title,
    project: PROJECT.name,
    nodeId,
    key: shape ? `1:${shape}` : '',
    ref: shape ? `${nodeId}#${shape}` : nodeId,
    kind: shape ? 'shape' : 'note',
    label,
    links: [],
    url: `/canvas/${c.id}#${nodeId}`,
    changedAt: ago(90),
    ...facts,
  };
}

const PUSH_CODE: ItemCode = { pulls: [{ number: 42, title: 'Push alert to the grower’s phone', state: 'open', ci: 'pending', url: PR(42), via: 'link' }], drift: [] };
const SNOOZE_CODE: ItemCode = { pulls: [{ number: 41, title: 'Snooze until 06:00', state: 'open', ci: 'success', url: PR(41), via: 'link' }], drift: [] };

export const ITEMS: TrackedItem[] = [
  item('n-db1', 'A managed time-series database', 'database', { state: 'not-planned', votes: 2 }),
  item('n-done-when', 'Done when', 'frost', { state: 'planned', start: day(1), due: day(6), owner: owner(MAYA), milestones: [ms('Field test')] }),
  item('n-flow', 'Grower’s phone', 'frost', { state: 'planned', due: day(9), owner: owner(BEA), milestones: [ms('Field test')] }, 'Phone'),
  item('n-build', 'Build', 'release', { state: 'in-progress', priority: 'high', start: day(-6), due: day(3), owner: owner(BEA), milestones: [ms('Firmware 2.4')] }),
  item('n-flow', 'Push alert', 'frost', { state: 'in-progress', priority: 'high', due: day(5), owner: owner(MAYA), milestones: [ms('Firmware 2.4')], code: PUSH_CODE }, 'Push'),
  item('n-flow', 'Forecast check', 'frost', { state: 'done', owner: owner(BEA), milestones: [ms('Firmware 2.4')] }, 'Forecast'),
  item('n-postgres', 'PostgreSQL with a time extension', 'database', { state: 'done', owner: owner(MAYA) }),
];

// --- The firmware's repository ---

const pull = (number: number, title: string, state: RepoPull['state'], author: string, head: string, minutes: number, ci: RepoPull['ci']): RepoPull => ({
  number,
  title,
  state,
  draft: false,
  author,
  head,
  base: 'main',
  headSha: `${number}a0fd7e`,
  updatedAt: ago(minutes),
  url: PR(number),
  ci,
});
const commit = (sha: string, title: string, who: AppUser, minutes: number, ci: RepoCommit['ci']): RepoCommit => ({
  sha,
  title,
  author: who.name,
  personId: who.id,
  at: ago(minutes),
  url: `https://github.com/${REPO}/commit/${sha}`,
  branch: 'main',
  source: 'log',
  ci,
});

export const BOARD: RepoBoard = {
  link: {
    repo: REPO,
    host: { kind: 'github', name: 'GitHub', webBase: 'https://github.com' },
    url: `https://github.com/${REPO}`,
    branch: 'main',
    private: true,
    auth: 'token',
    preset: 'commits',
    hasToken: true,
    feeds: { repo: true, runs: true, pulls: true, commits: true, releases: true, branches: true },
    missing: [],
    status: 'ok',
    syncedAt: ago(0.2),
    linkedBy: { id: MAYA.id, name: MAYA.name },
    linkedAt: ago(60 * 24 * 20),
  },
  canManage: true,
  commits: [
    commit('51a0fd7e', 'Push alert: one alert per farm', MAYA, 25, 'pending'),
    commit('9c2e41b0', 'Forecast check every 10 minutes', BEA, 140, 'success'),
    commit('3f7d2a91', 'Store 72 hours of readings offline', BEA, 1300, 'success'),
    commit('e18b6c55', 'Gateway: retry with backoff', MAYA, 2900, 'success'),
  ],
  pulls: [
    pull(42, 'Push alert to the grower’s phone', 'open', 'maya', 'frost/push-alert', 25, 'pending'),
    pull(41, 'Snooze until 06:00', 'open', 'bea', 'frost/snooze', 300, 'success'),
    pull(40, 'Forecast check every 10 minutes', 'merged', 'bea', 'frost/forecast', 140, 'success'),
    pull(38, 'Keep 72 hours of readings offline', 'merged', 'bea', 'fw/offline-buffer', 1300, 'success'),
  ],
  runs: [],
  releases: [{ tag: 'v0.1.0', name: 'v0.1.0', at: ago(60 * 26), url: `https://github.com/${REPO}/releases/tag/v0.1.0` }],
  branches: [
    { name: 'main', sha: '51a0fd7e', protected: true },
    { name: 'frost/push-alert', sha: '42a0fd7e', protected: false },
  ],
  ci: 'pending',
  head: '51a0fd7e',
};

// --- The Assistant ---

const agent = (id: string, name: string, cli: ApiToken['cli'], ready: boolean): ApiToken => ({
  id,
  name,
  createdAt: ago(60 * 24 * 10),
  lastUsedAt: ago(1),
  connect: true,
  ...(cli ? { cli } : {}),
  ...(cli === 'claude' ? { local: true } : {}),
  ...(ready ? { ready: true, listening: true } : {}),
});
export const AGENTS: ApiToken[] = [agent('t-codex', 'Codex CLI', 'codex', true), agent('t-claude', 'Claude Code', 'claude', false)];

export const CHAT: AgentChat = {
  id: 'chat-1',
  tokenId: 't-codex',
  agentName: 'Codex CLI',
  title: 'Frost alert review',
  startedAt: ago(3),
  messages: [
    { id: 'm1', text: 'How should snooze work in the alert flow?', at: ago(2), canvas: { id: CANVASES.frost.id, title: CANVASES.frost.title } },
    {
      id: 'm2',
      byAgent: true,
      at: ago(1),
      text: [
        'Check **snooze** before each push. Hold alerts until 06:00.',
        '',
        '```mermaid',
        'flowchart LR',
        'A[Forecast] --> B{Snoozed?}',
        'B -->|No| C[Send alert]',
        'B -->|Yes| D[Wait until 06:00]',
        '```',
      ].join('\n'),
    },
  ],
};

const cli = (id: AiCli['id'], name: string, connected: boolean): AiCli => ({ id, name, what: '', found: true, connected, hooks: id === 'claude' });
const CLIS: AiCli[] = [cli('claude', 'Claude Code', true), cli('codex', 'Codex CLI', true)];

// --- Icons, from the packs the engine serves ---

const PACKS: Record<string, () => Promise<{ icons: { icons: Record<string, IconSet['icons'][string]>; aliases?: Record<string, { parent: string }>; width?: number; height?: number } }>> = {
  mdi: () => import('@iconify-json/mdi'),
  logos: () => import('@iconify-json/logos'),
};

async function iconSet(prefix: string, names: string[]): Promise<IconSet | undefined> {
  const pack = PACKS[prefix];
  if (!pack) return undefined;
  const { icons } = await pack();
  const out: IconSet = { prefix, icons: {}, ...(icons.width ? { width: icons.width } : {}), ...(icons.height ? { height: icons.height } : {}) };
  for (const n of names) {
    const own = icons.icons[n] ?? icons.icons[icons.aliases?.[n]?.parent ?? ''];
    if (own) out.icons[n] = own;
  }
  return out;
}

// --- The engine ---

const canvasOf = (id: string) => Object.values(CANVASES).find((c) => c.id === id);

/** What changed on a canvas since Maya looked: Bea's edit to the spec (the Live scene). */
function changesOn(id: string): CanvasChanges {
  const spec = noteIds.get('spec');
  const asOf = new Date().toISOString();
  const changes: CanvasChanges['changes'] =
    id === CANVASES.frost.id && spec ? [{ nodeId: spec, key: '', kind: 'edited', label: 'Frost alerts', flags: [], summary: '+1 line', by: [BEA.name], at: ago(0.2), added: 1, removed: 0 }] : [];
  return { canvasId: id, canvasTitle: canvasOf(id)?.title ?? '', since: ago(60 * 3), changes, comments: changes.length ? 1 : 0, asOf };
}

/** The pull request each note's items link to. */
function codeOn(id: string): CanvasCode {
  const flow = noteIds.get('flow');
  const push = noteIds.get('push');
  const items: CanvasCode['items'] = {};
  if (id === CANVASES.frost.id && flow) items[`${flow}/1:Push`] = PUSH_CODE;
  if (id === CANVASES.frost.id && push) items[`${push}/`] = PUSH_CODE;
  const snooze = noteIds.get('snooze-task');
  if (id === CANVASES.frost.id && snooze) items[`${snooze}/`] = SNOOZE_CODE;
  return { repo: REPO, items, notes: {} };
}

/** GET routes: a path pattern (`:id` is one part) and its answer from the path's parts. */
const ROUTES: [string, (p: Record<string, string>, q: URLSearchParams) => unknown][] = [
  ['/api/canvases', () => ({ canvases: Object.values(CANVASES), issues: [], projects: [PROJECT] })],
  ['/api/trash', () => ({ canvases: [], projects: [] })],
  ['/api/badges', () => ({ projects: {}, canvases: {} })],
  ['/api/people', () => ({ people: [MAYA, BEA] })],
  ['/api/items', () => ({ items: ITEMS })],
  ['/api/canvases/:id/agent-edits', () => ({ edits: [] })],
  ['/api/watch', () => ({ subs: [], allowed: true })],
  ['/api/reports', () => ({ reports: [], unread: 0 })],
  ['/api/tokens', () => ({ tokens: AGENTS })],
  ['/api/ai/clis', () => ({ clis: CLIS })],
  ['/api/claude/local', () => ({ claude: { path: '/usr/local/bin/claude' }, claudeDesktop: false, thinking: { model: 'default', effort: 'medium' }, connected: true })],
  ['/api/claude/local/folders', () => ({ folders: [] })],
  ['/api/agent-chats', () => ({ chats: [
    { ...CHAT, count: CHAT.messages.length, last: CHAT.messages.at(-1) },
    { ...CHAT, id: 'chat-2', title: 'Load test plan', count: 2, last: { text: 'Ready', at: ago(40) } },
    { ...CHAT, id: 'chat-3', title: 'Quiet hours', tokenId: 't-claude', agentName: 'Claude Code', count: 4, last: { text: 'Reviewed', at: ago(80) } },
  ] })],
  ['/api/agent-chats/:id', () => CHAT],
  ['/api/icons/set/:prefix', (p, q) => iconSet(p.prefix!, (q.get('names') ?? '').split(','))],
  ['/api/projects/:id/milestones', () => ({ milestones: MILESTONES, canEdit: true })],
  ['/api/projects/:id/repo', () => BOARD],
  ['/api/canvases/:id/around', () => ({ around: [], holders: [] })],
  ['/api/canvases/:id/changes', (p) => changesOn(p.id!)],
  ['/api/canvases/:id/code', (p) => codeOn(p.id!)],
  ['/api/canvases/:id/people', () => ({ people: [MAYA, BEA] })],
  ['/api/canvases/:id/item-links', () => ({ items: [] })],
];

function match(pattern: string, path: string): Record<string, string> | undefined {
  const a = pattern.split('/');
  const b = path.split('/').map(decodeURIComponent);
  if (a.length !== b.length) return undefined;
  const out: Record<string, string> = {};
  for (const [i, part] of a.entries()) {
    if (part.startsWith(':')) out[part.slice(1)] = b[i]!;
    else if (part !== b[i]) return undefined;
  }
  return out;
}

/** The demo's answer to a call, or undefined when the demo has none. */
export async function answer(method: string, url: URL): Promise<unknown> {
  if (method !== 'GET') return { ok: true };
  for (const [pattern, reply] of ROUTES) {
    const p = match(pattern, url.pathname);
    if (p) return reply(p, url.searchParams);
  }
  return undefined;
}
