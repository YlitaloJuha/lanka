// The "City bike share" team the panels show (the README screenshots' made-up team): Maya Lind and Bea Costa, their
// milestones, the items on their canvases, the team’s repository and an Assistant chat. Dates count from today.
// `answer` is the engine for fake-api.ts.

import type {
  AgentChat,
  AiCli,
  ApiToken,
  AppUser,
  CanvasChanges,
  CanvasCode,
  CanvasEntry,
  CanvasSuggestion,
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

const REPO = 'city-bikes/rider-app';
export const REPO_SUMMARY: RepoSummary = { repo: REPO, branch: 'main', status: 'ok', ci: 'pending' };

export const PROJECT: ProjectInfo = {
  id: 'pr-bikes',
  name: 'City bike share',
  myRole: 'owner',
  canManage: true,
  canCreate: true,
  me: { id: MAYA.id, name: MAYA.name },
  hosted: { host: 'https://lanka.example.com', team: 'City bike share' },
  repo: REPO_SUMMARY,
};

const canvas = (id: string, title: string): CanvasEntry => ({ id, title, folder: id, createdAt: ago(60 * 24 * 30), updatedAt: ago(30), nodeCount: 6, projectId: PROJECT.id, canManage: true });
export const CANVASES = {
  returns: canvas('c-returns', 'Bike returns'),
  stations: canvas('c-stations', 'Station design'),
  fleet: canvas('c-fleet', 'Bike fleet'),
  routes: canvas('c-routes', 'Pilot routes'),
};

/** The notes the scenes put on their canvases, by the scenes' names for them: ids are made when the doc is. */
export const noteIds = new Map<string, string>();

// --- The spec ---

export const SPEC = [
  '# Bike returns',
  'Riders should know their bike is locked and the meter has stopped, even if their phone is offline.',
  '',
  '- [x] Fit a sensor to the dock',
  '- [x] Light the green indicator',
  '- [ ] Stop billing when the lock clicks',
  '- [ ] Send a receipt to the rider',
].join('\n');

const PR = (n: number) => `https://github.com/${REPO}/pull/${n}`;

export const FLOW = [
  '```mermaid',
  'flowchart LR',
  '  Find@{ icon: "mdi:map-marker-outline", form: "rounded", label: "Find a bike" }',
  '  Unlock@{ icon: "mdi:lock-open-outline", form: "rounded", label: "Unlock" }',
  '  Ride@{ icon: "mdi:bicycle-electric", form: "rounded", label: "Ride" }',
  '  Dock@{ icon: "mdi:lock-check-outline", form: "rounded", label: "Dock bike" }',
  '  End@{ icon: "mdi:receipt-outline", form: "rounded", label: "End trip" }',
  '  Find --> Unlock --> Ride',
  '  Ride --> Dock -->|locked| End',
  `  %% lanka Unlock: done, owner ${BEA.name}, milestone First 10 stations`,
  `  %% lanka End: in-progress, owner ${MAYA.name}, due ${day(5)}, priority high, milestone First 10 stations, ${PR(42)}`,
  `  %% lanka Dock: planned, owner ${BEA.name}, due ${day(9)}, milestone Pilot rides`,
  '```',
].join('\n');

export const RETURN = ['```mermaid', 'sequenceDiagram', '  Dock->>Service: bike locked', '  Service->>Billing: end trip', '  Billing-->>Service: fare', '  Service-->>App: receipt', '```'].join('\n');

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
  milestone('m-stations', 'First 10 stations', 'current', -19, 20, progress(3, 1, 2)),
  milestone('m-pilot', 'Pilot rides', 'current', -5, 6, progress(2, 0)),
  milestone('m-launch', 'Citywide launch', 'upcoming', 2, 48, progress(1, 1)),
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

const BILLING_CODE: ItemCode = { pulls: [{ number: 42, title: 'End trip when the dock locks', state: 'open', ci: 'pending', url: PR(42), via: 'link' }], drift: [] };
const RETURN_CODE: ItemCode = { pulls: [{ number: 41, title: 'Show the return receipt', state: 'open', ci: 'success', url: PR(41), via: 'link' }], drift: [] };

export const ITEMS: TrackedItem[] = [
  item('n-route', 'Add a riverside route', 'routes', { state: 'not-planned', votes: 2 }),
  item('n-done-when', 'Done when', 'returns', { state: 'planned', start: day(1), due: day(6), owner: owner(MAYA), milestones: [ms('Pilot rides')] }),
  item('n-flow', 'Dock bike', 'returns', { state: 'planned', due: day(9), owner: owner(BEA), milestones: [ms('Pilot rides')] }, 'Dock'),
  item('n-frame', 'Fit docking rails', 'stations', { state: 'in-progress', priority: 'high', start: day(-6), due: day(3), owner: owner(BEA), milestones: [ms('First 10 stations')] }),
  item('n-flow', 'End trip', 'returns', { state: 'in-progress', priority: 'high', due: day(5), owner: owner(MAYA), milestones: [ms('First 10 stations')], code: BILLING_CODE }, 'End'),
  item('n-flow', 'Unlock', 'returns', { state: 'done', owner: owner(BEA), milestones: [ms('First 10 stations')] }, 'Unlock'),
  item('n-map', 'Map the pilot area', 'routes', { state: 'done', owner: owner(MAYA), milestones: [ms('Citywide launch')] }),
];

// --- The team’s repository ---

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
    commit('51a0fd7e', 'Stop the meter on return', MAYA, 25, 'pending'),
    commit('9c2e41b0', 'Unlock a bike by QR code', BEA, 140, 'success'),
    commit('3f7d2a91', 'Add station map', BEA, 1300, 'success'),
    commit('e18b6c55', 'Show available bikes', MAYA, 2900, 'success'),
  ],
  pulls: [
    pull(42, 'End trip when the dock locks', 'open', 'maya', 'ride/end-trip', 25, 'pending'),
    pull(41, 'Show the return receipt', 'open', 'bea', 'ride/receipt', 300, 'success'),
    pull(40, 'Unlock a bike by QR code', 'merged', 'bea', 'ride/unlock', 140, 'success'),
    pull(38, 'Add the station map', 'merged', 'bea', 'stations/map', 1300, 'success'),
  ],
  runs: [],
  releases: [{ tag: 'v0.1.0', name: 'v0.1.0', at: ago(60 * 26), url: `https://github.com/${REPO}/releases/tag/v0.1.0` }],
  branches: [
    { name: 'main', sha: '51a0fd7e', protected: true },
    { name: 'ride/end-trip', sha: '42a0fd7e', protected: false },
  ],
  ci: 'pending',
  head: '51a0fd7e',
};

// --- The Assistant ---

const agent = (id: string, name: string, cli: ApiToken['cli']): ApiToken => ({
  id,
  name,
  createdAt: ago(60 * 24 * 10),
  lastUsedAt: ago(1),
  connect: true,
  ...(cli ? { cli } : {}),
  ...(cli === 'claude' ? { local: true } : {}),
  ready: true,
  listening: true,
});
export const AGENTS: ApiToken[] = [agent('t-codex', 'Codex CLI', 'codex'), agent('t-claude', 'Claude Code', 'claude')];

const billing = { id: 'billing', title: 'End trip', x: 0, y: 0, w: 360, text: 'Stop billing when the rider taps End trip.' };
export const REVIEW: CanvasSuggestion = {
  id: CANVASES.returns.id, title: CANVASES.returns.title, projectName: PROJECT.name, revision: '1',
  changes: [
    { before: billing, note: { ...billing, text: 'Stop billing when the dock locks. Send the receipt when the phone reconnects.' } },
    { note: { id: 'offline', title: 'Offline return test', x: 400, y: 0, w: 360, text: 'Turn on airplane mode. Dock the bike at 10:15 and check for a green light.\n\nReconnect at 10:20. The receipt should show the trip ended at 10:15.' } },
  ],
};

export const CHAT: AgentChat = {
  id: 'chat-1',
  tokenId: 't-codex',
  agentName: 'Codex CLI',
  title: 'Bike returns',
  startedAt: ago(3),
  messages: [
    { id: 'm1', text: 'When should we stop billing the rider?', at: ago(2), canvas: { id: CANVASES.returns.id, title: CANVASES.returns.title } },
    {
      id: 'm2',
      byAgent: true,
      at: ago(1),
      text: [
        'End the trip when the **dock confirms the lock**.',
        '',
        '```mermaid',
        'flowchart LR',
        'A[Dock bike] --> B{Locked?}',
        'B -->|No| C[Try again]',
        'B -->|Yes| D[End trip]',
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
    id === CANVASES.returns.id && spec ? [{ nodeId: spec, key: '', kind: 'edited', label: 'Bike returns', flags: [], summary: '+1 line', by: [BEA.name], at: ago(0.2), added: 1, removed: 0 }] : [];
  return { canvasId: id, canvasTitle: canvasOf(id)?.title ?? '', since: ago(60 * 3), changes, comments: changes.length ? 1 : 0, asOf };
}

/** The pull request each note's items link to. */
function codeOn(id: string): CanvasCode {
  const flow = noteIds.get('flow');
  const billing = noteIds.get('billing');
  const items: CanvasCode['items'] = {};
  if (id === CANVASES.returns.id && flow) items[`${flow}/1:End`] = BILLING_CODE;
  if (id === CANVASES.returns.id && billing) items[`${billing}/`] = BILLING_CODE;
  const receipt = noteIds.get('receipt-task');
  if (id === CANVASES.returns.id && receipt) items[`${receipt}/`] = RETURN_CODE;
  return { repo: REPO, items, notes: {} };
}

/** GET routes: a path pattern (`:id` is one part) and its answer from the path's parts. */
const ROUTES: [string, (p: Record<string, string>, q: URLSearchParams) => unknown][] = [
  ['/api/canvases', () => ({ canvases: Object.values(CANVASES), issues: [], projects: [PROJECT] })],
  ['/api/canvas-outlines', () => ({ outlines: [] })],
  ['/api/trash', () => ({ canvases: [], projects: [] })],
  ['/api/badges', () => ({ projects: {}, canvases: {} })],
  ['/api/people', () => ({ people: [MAYA, BEA] })],
  ['/api/projects/:id/items', (_, q) => ({ items: q.has('filter') ? [] : ITEMS })],
  ['/api/v1/canvases/:id', () => ({ notes: [billing] })],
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
    { ...CHAT, id: 'chat-3', title: 'Offline returns', tokenId: 't-claude', agentName: 'Claude Code', count: 3, last: { text: 'Check returns without a signal.', at: ago(1) }, waiting: true, picked: true },
    { ...CHAT, id: 'chat-2', title: 'Pilot routes', count: 2, last: { text: 'Ready', at: ago(40) } },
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
