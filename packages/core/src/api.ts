// REST shapes shared by server and client.

import type { ChangeFlag } from './tracking/changes.ts';
import type { TrackPriority, TrackState } from './canvases/format.ts';
import type { GitHostKind, GitWords, RepoHostInfo } from './git/git-hosts.ts';
import type { NoteQuote, QuoteState } from './syntax/quote.ts';
import type { MarkerColour } from './base/marker-colours.ts';
import type { ArrowType, TrackDiagram } from './diagrams/track-lines.ts';
import type { ProjectHealth } from './data/project-doc.ts';

export type CanvasRole = 'viewer' | 'editor';

export interface ProjectReviewNotes {
  notes: { canvasId: string; nodeId: string; title: string; pages: string[] }[];
  unreadable: string[];
}

export interface CanvasEntry {
  id: string;
  title: string;
  /** The canvas whose shape holds this one, if you can open it (the Projects tree nests it there). */
  holder?: string;
  folder: string;
  createdAt: string;
  updatedAt: string;
  nodeCount: number;
  /** Viewer in a hosted project its host lets you only read (set by the server). */
  myRole?: CanvasRole;
  /** You may rename, move and delete it. */
  canManage?: boolean;
  /** Set by the server. */
  projectId?: string;
  /** Offered as a team template in New canvas. */
  template?: TemplateMark;
  /** Its newest note edit or item change (set by the server). */
  lastEdit?: LastEdit;
}

/** The newest change on a canvas or a note: a note's text (its history) or a tracked item's fact (the change log). */
export interface LastEdit {
  at: string;
  by: string;
  byId?: string;
  nodeId: string;
  /** The note's title or the item's label. */
  label: string;
  /** "Edited", or the item's change: "Planned → In progress". */
  what: string;
}

// --- Projects (M21) ---

export type ProjectRole = 'owner' | 'member';

export interface ProjectInfo {
  id: string;
  name: string;
  /** Member: a hosted project its host lets you only read. */
  myRole: ProjectRole;
  /** Rename, delete. */
  canManage: boolean;
  /** May create canvases in it. */
  canCreate: boolean;
  /** Who you are in it when it's hosted: your account on its host (local projects: the engine's person). */
  me?: { id: string; name: string };
  /** A hosted project's host (its origin) and its team there. */
  hosted?: { host: string; team?: string; teamId?: string; role?: HostMember['role'] };
  /** Its linked Git repository, for members who see the board. */
  repo?: RepoSummary;
  /** Its owners turned watching agents off. */
  watchOff?: true;
  /** Items are marked done when their linked pull or merge request merges (off by default). */
  autoDone?: true;
  /** What its items' estimates count in (days when not set). */
  estimateUnit?: EstimateUnit;
  /** Its latest update's health. */
  health?: ProjectHealth;
}

/** A node that uses a file. */
export interface ProjectStats {
  totals: { canvases: number; notes: number; words: number; files: number; bytes: number };
  activity: ActivitySummary;
  canvases: { id: string; title: string; notes: number; words: number; files: number; bytes: number; minutes: number; lastAt?: string }[];
}

export interface Person {
  id: string;
  name: string;
  email: string;
}

/** `GET /api/canvases`: what the signed-in user can open, and their projects. */
export interface CanvasList {
  canvases: CanvasEntry[];
  issues: LoadIssue[];
  projects: ProjectInfo[];
}

export interface NewCanvas {
  title?: string;
  projectId?: string;
  /** Start from a template: a built-in's id or a team template's canvas id (`GET /api/templates`). */
  template?: string;
  /** Made for a shape on this canvas: its project, unless asked otherwise. */
  inside?: string;
}

/** `POST /api/canvases/:id/duplicate`: where the copy goes, as for a new canvas. */
export type DuplicateCanvas = Omit<NewCanvas, 'template' | 'inside'>;

// --- A canvas inside a shape ---

/** What a lens shows of the canvas inside a shape. `locked`: you can't open it yourself, or it doesn't exist; `gone`: you could, and it's in the trash. */
export interface CanvasOutline {
  id: string;
  state: 'open' | 'locked' | 'gone';
  title?: string;
  preview?: TemplatePreview;
  /** Items inside, and how many are done (proposals aren't counted). */
  done?: number;
  total?: number;
}

/** A canvas around this one: the shape that holds what's inside it. */
export interface CanvasCrumb {
  id: string;
  title: string;
  nodeId: string;
  key: string;
  label: string;
}

// --- Canvas templates ---

/** Who a team template is offered to: its project's members who can open it, or everyone (admins mark those). */
export type TemplateScope = 'project' | 'all';

/** A canvas marked as a team template (`PUT /api/canvases/:id/template`). */
export interface TemplateMark {
  scope: TemplateScope;
  description?: string;
}

/** Where a template's notes and frames sit (canvas units, from 0, 0), for a small picture. */
export interface TemplatePreview {
  w: number;
  h: number;
  /** Canvas outlines include note IDs for matching dependencies. Templates omit them. */
  notes: { id?: string; x: number; y: number; w: number; h: number; kind: 'note' | 'diagram' | 'file'; tracked?: true }[];
  frames: { x: number; y: number; w: number; h: number; accent: string }[];
}

/** `GET /api/templates`: one the signed-in person may start a canvas from. */
export interface TemplateInfo {
  /** A built-in's id (`feature-spec`), or a team template's canvas id. */
  id: string;
  kind: 'builtin' | 'team';
  title: string;
  description: string;
  notes: number;
  preview: TemplatePreview;
  /** Team templates: who it's offered to, its project and who marked it. */
  scope?: TemplateScope;
  projectId?: string;
  projectName?: string;
  by?: string;
}

export interface AppUser {
  id: string;
  name: string;
  email: string;
}

export interface SessionInfo {
  /** The engine's one person. */
  user: AppUser;
  /** Lanka doesn't know your name yet: the first start asks for it. */
  firstStart?: true;
}

// --- Settings (this engine's own) ---

export type SettingKey = 'maxUploadMb' | 'watchPoll' | 'backupHour' | 'backupKeep' | 'snapshotHours';

export interface EngineSettings {
  maxUploadMb: number;
  /** Poll the library for outside edits instead of OS file events. */
  watchPoll: boolean;
  /** Hour of the nightly backup (0–23) and how many to keep. */
  backupHour: number;
  backupKeep: number;
  /** Snapshots between the nightly backups, every this many hours (0: none); kept for two days. */
  snapshotHours: number;
  /** Fixed by environment variables; Settings can't change these. */
  locked: SettingKey[];
}

export type SettingsPatch = Partial<Omit<EngineSettings, 'locked'>>;

/** One desktop SSH profile for a loopback-only Lanka server. The private key stays in the engine. */
export interface SshProfile {
  host: string;
  user: string;
  port: number;
  hostKey: string;
  auto: boolean;
}

export interface SshStatus {
  status: 'off' | 'connecting' | 'connected' | 'retrying' | 'paused';
  message?: string;
  publicKey?: string;
  config?: SshProfile;
}

export type SshAction = { action: 'key' | 'stop' | 'forget' | 'reconnect' } | ({ action: 'connect' } & SshProfile);

/** A host this engine has an account on (Settings → Accounts). `reason` says why it's signed out: you signed out, the host
 *  ended the session (expired, this computer revoked, suspended), or the app couldn't keep its key over a restart. */
export interface HostAccountInfo {
  id: string;
  /** The host's origin. */
  host: string;
  name: string;
  userId: string;
  /** This computer's key for the account is here: Sign in needs nothing typed. */
  key: boolean;
  /** The account's teams on the host, as it last said, with its role in each. */
  teams?: { id: string; name: string; role: 'admin' | 'member'; logo?: string }[];
  state: 'signed-in' | 'signed-out';
  reason?: 'signed-out' | 'ended' | 'restart';
  /** The last check couldn't reach the host: the session is kept. */
  offline?: boolean;
  addedAt: string;
  checkedAt?: string;
}

/** A team directory entry. Team roles are separate from project access. */
export interface TeamMember {
  id: string;
  name: string;
  role: 'admin' | 'member';
}

/** `GET /api/accounts`: `keeps` is false where sessions can't be kept over a restart (no safe storage). */
export interface HostAccountsInfo {
  accounts: HostAccountInfo[];
  keeps: boolean;
}

/** A hosted project's invite link (the host keeps only its hash): its role, uses left and expiry. */
export interface HostInvite {
  id: string;
  projectId: string;
  role: 'editor' | 'viewer';
  usesLeft: number;
  createdAt: string;
  expiresAt: string;
}

/** A new invite: the link and its password to send, shown once. */
export interface HostInviteMade {
  invite: HostInvite;
  token: string;
  password: string;
  url: string;
}

/** Add a device: a link and password, valid 15 minutes, that add another computer to this account. */
export interface DeviceLinkMade {
  url: string;
  password: string;
  expiresAt: string;
}

/** A computer that signs in to an account on a host. */
export interface HostDevice {
  id: string;
  name: string;
  createdAt: string;
  usedAt?: string;
  /** This computer. */
  here?: true;
}

/** A member of a hosted project, as its host lists them. */
export interface HostMember {
  id: string;
  name: string;
  role: 'owner' | 'editor' | 'viewer';
}

/**
 * What a link (`lanka://join`) would do: join a project in a team (`team`, `project`, `role`), a team alone, or add this computer to an account (`kind:
 * 'device'`, the account's `name`). `account`: the account this engine has on the host already (joins with it).
 */
export interface JoinCheck {
  host: string;
  kind: 'project' | 'team' | 'device';
  personal?: boolean;
  enroll?: boolean;
  reset?: boolean;
  /** The team a project or team invite joins. */
  team?: { id: string; name: string };
  project?: { id: string; name: string };
  role?: 'editor' | 'viewer';
  /** For a device link: whose account it adds this computer to. */
  name?: string;
  account?: { id: string; name: string };
  /** The project is on this engine already. */
  here: boolean;
}

/** `GET /api/sync` (and the `sync` event): each host this engine's hosted projects sync through. `pending`: edits not yet
 *  on the host. */
export interface SyncStatus {
  hosts: { host: string; state: 'online' | 'connecting' | 'offline' | 'signed-out'; pending: boolean; projects: string[] }[];
  /** Projects this engine may not edit: a viewer's on its host, or a copy detached after removal or deletion there. */
  readOnly?: { projectId: string; host: string; why: 'viewer' | 'removed' | 'deleted' }[];
}

/** An offline edit awaiting a decision on this computer. Null means missing or deleted. */
export interface ConflictItem {
  id: string;
  nodeId?: string | null;
  label: string;
  field: string;
  base: string | null;
  mine: string | null;
  theirs: string | null;
  editable: boolean;
}

export interface SyncConflict {
  id: string;
  projectId: string;
  project: string;
  canvasId?: string | null;
  title: string;
  reason: 'overlap' | 'access' | 'rejoin';
  writable: boolean;
  revision: string;
  items: ConflictItem[];
}

export type ConflictChoice = { id: string } & ({ choice: 'mine' | 'theirs' } | { choice: 'manual'; text: string });

export interface LoadIssue {
  folder: string;
  message: string;
  /** Folder of the canvas that already has this id. */
  duplicateOf?: string;
}

/** A broken canvas as an admin sees it, to fix in the browser. */
export interface IssueDetail extends LoadIssue {
  /** canvas.json on the server. */
  path: string;
  text: string;
}

/** After saving a fixed canvas.json: it loads now, or the new problem. */
export type IssueFix = { ok: true; entry: CanvasEntry } | { ok: false; error: string; line?: number; column?: number };

export interface ScanResult {
  canvases: CanvasEntry[];
  issues: LoadIssue[];
}

export interface MetaPatch {
  title?: string;
}

/** `file` metadata of a file node (kept in canvas.json). */
export interface FileMeta {
  fileName?: string;
  /** Lower-case extension, e.g. `pdf`. */
  fileType?: string;
  fileSize?: number;
  mime?: string;
  /** Path of a thumbnail inside the canvas folder, e.g. `files/<id>-thumb.webp`. */
  thumbnailPath?: string;
  /** Width / height of the image or first page. */
  thumbnailAspectRatio?: number;
}

/** What the server returns after storing an upload. */
export interface StoredFile {
  /** Bytes path inside the canvas folder (uploads only). */
  content?: string;
  file: FileMeta;
}

/** A search result: a canvas (title match) or a node in it. */
export interface SearchHit {
  canvasId: string;
  canvasTitle: string;
  /** Empty for a match on the canvas itself. */
  nodeId: string;
  title: string;
  /** Matched text; \u0001 and \u0002 wrap the matched words. */
  snippet: string;
}

// --- Node locks (Hocuspocus stateless messages) ---

/** Who is editing a node. `socketId` tells your own tabs apart from others. */
export interface NodeLock {
  node: string;
  userId: string;
  name: string;
  socketId: string;
  since: string;
}

/** Client → server. */
export type LockRequest =
  | { t: 'hello' }
  | { t: 'lock' | 'unlock' | 'touch' | 'takeover' | 'break'; node: string }
  | { t: 'answer'; node: string; release: boolean };

export type LockRevokeReason = 'takeover' | 'break' | 'idle';

/** Server → client. */
export type LockEvent =
  | { t: 'welcome'; socketId: string; locks: NodeLock[] }
  | { t: 'locks'; locks: NodeLock[] }
  | { t: 'granted'; node: string }
  | { t: 'denied'; node: string; by: string }
  /** `ms`: when the holder doesn't answer, the node goes to the asker after this long. */
  | { t: 'takeover-request'; node: string; from: string; ms?: number }
  | { t: 'takeover-declined'; node: string; by: string }
  | { t: 'revoked'; node: string; reason: LockRevokeReason; by?: string };

// --- Node history ---

/** `base`: the text before history began; `other`: changes made outside an editing session. */
export type VersionSource = 'base' | 'editor' | 'other' | 'outside' | 'api' | 'restore' | 'import';

export interface VersionInfo {
  seq: number;
  at: string;
  userId?: string;
  userName: string;
  source: VersionSource;
  title: string;
  lines: number;
}

export interface NodeVersion extends VersionInfo {
  text: string;
}

/** A change to a note's tracked facts (or a shape's), shown beside its versions; flagged edits too. */
export interface FieldChange {
  /** '' for the note itself. */
  key: string;
  kind: ChangeKind;
  label: string;
  from?: string;
  to?: string;
  /** "Planned → In progress"; for a flagged edit, its summary. */
  text: string;
  flags: ChangeFlag[];
  by: string;
  at: string;
}

// --- Stats ---

/** Editing minutes: at most one per person, canvas and minute in which they changed something. */
export interface ActivitySummary {
  days: { day: string; minutes: number }[];
  canvases: { canvasId: string; title: string; minutes: number }[];
  people: { userId: string; name: string; minutes: number; lastAt: string }[];
}

// --- Media pool ---

/** A file in a canvas's `files/` folder. A raster image's thumbnail is folded into it. */
export interface CanvasFile {
  /** e.g. `files/1A2B.png` */
  path: string;
  name: string;
  bytes: number;
  mime: string;
  modifiedAt: string;
  thumbnail?: string;
}

// --- API tokens and /api/v1 ---

export interface ApiToken {
  id: string;
  /** Shown as the author of what the token writes, e.g. "Claude". */
  name: string;
  createdAt: string;
  lastUsedAt?: string;
  /** No expiry when missing. */
  expiresAt?: string;
  /** Reads canvases and comments, answers asks; can't change canvases. */
  readOnly?: true;
  /** Made by Connect Claude Code (listed among your connected computers). */
  connect?: true;
  /** The solo app's own Claude Code on this computer, whatever it is called now. */
  local?: true;
  /** Which CLI a token made by Connect AI on this computer is for (Claude Code's is also `local`). */
  cli?: AiCliId;
  /** An agent with this token is waiting for asks right now (or was within the last minute). */
  listening?: true;
  /** It listens through the Claude Code plugin's ring monitor. */
  via?: 'claude-code';
  /** Lanka can start a local run when a message arrives. */
  ready?: true;
  /** A local run is active, including startup before the first tool call. */
  running?: true;
  /** Its monitor never rang in after `/lanka:listen`, or it rings but asks aren't picked up (tools dropped), or a headless run left its work untouched. */
  trouble?: 'no-monitor' | 'no-tools' | 'headless' | 'codex-login' | 'codex-model' | 'codex-limit' | 'codex-run';
  /** Claude Code stopped for its person (the plugin's hooks): a permission prompt, a question, waiting for input, its usage limit. */
  attention?: AgentAttention;
  /** It is compacting its conversation, and will go on by itself. */
  compacting?: true;
}

/** What Claude Code waits for, as its Notification hook says (`notification_type`). */
export const ATTENTION_KINDS = ['permission_prompt', 'idle_prompt', 'elicitation_dialog', 'elicitation_url_dialog', 'agent_needs_input', 'quota_auto_resume_stale', 'quota_auto_resume_disabled', 'usage_limit'] as const;
export type AttentionKind = (typeof ATTENTION_KINDS)[number];

export interface AgentAttention {
  kind: AttentionKind;
  message: string;
  title?: string;
  at: string;
  /** `usage_limit`: when it lifts, when Claude Code says (a run Lanka started; its hooks don't). */
  resetsAt?: string;
}

/** Claude Code on this computer, in the solo desktop app (`GET /api/claude/local`). */

/** The subscription CLIs the Assistant works with. */
export type AiCliId = 'claude' | 'codex';

/** Local calendar day and CLI. Cached input is part of input, and only priced runs contribute to costUsd. */
export interface AiUsageDay {
  day: string;
  cli: AiCliId;
  runs: number;
  input: number;
  cached: number;
  output: number;
  priced: number;
  costUsd: number | null;
}

/** Last allowance explicitly reported by a local CLI. Times are Unix milliseconds. */
export interface AiUsageLimit {
  cli: AiCliId;
  window: 'session' | 'weekly' | 'monthly' | 'credit';
  recordedAt: number;
  resetsAt: number | null;
  remainingPercent: number;
}

/** Models each CLI offers, as it knows them (`--model`); any other id works too ("Other model…"). A blank id is the CLI's own default. */
export const AI_MODELS: Record<AiCliId, readonly { id: string; name: string; blurb: string }[]> = {
  claude: [
    { id: 'claude-opus-5-5', name: 'Opus 5.5', blurb: 'The most capable: design, hard problems, long changes' },
    { id: 'claude-sonnet-5-5', name: 'Sonnet 5.5', blurb: 'Fast and capable: most everyday work' },
    { id: 'opus', name: 'Opus (latest)', blurb: 'Whatever Claude Code calls Opus now' },
    { id: 'sonnet', name: 'Sonnet (latest)', blurb: 'Whatever Claude Code calls Sonnet now' },
    { id: 'haiku', name: 'Haiku (latest)', blurb: 'Fastest and cheapest: quick lookups' },
    { id: 'opusplan', name: 'Opus plan', blurb: 'Opus to plan, Sonnet to do' },
  ],
  codex: [
    { id: 'gpt-6.3-astra', name: 'GPT-6.3 Astra', blurb: 'Complex reasoning and planning' },
    { id: 'gpt-6.2-sol', name: 'GPT-6.2 Sol', blurb: 'Coding and everyday tasks' },
    { id: 'gpt-6.1-terra', name: 'GPT-6.1 Terra', blurb: 'Writing and visual work' },
    { id: 'gpt-6-luna', name: 'GPT-6 Luna', blurb: 'Quick, repeatable tasks' },
  ],
};

/** Any model id a person types: letters, digits and . _ : / @ -. */
export const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,99}$/;

/** Claude's --effort and Codex's model_reasoning_effort. Blank keeps the CLI default. */
export const AGENT_EFFORTS = [
  { id: '', name: 'Default', blurb: 'Use the CLI’s own setting' },
  { id: 'low', name: 'Low', blurb: 'Quick answers and small edits' },
  { id: 'medium', name: 'Medium', blurb: 'Everyday tasks' },
  { id: 'high', name: 'High', blurb: 'Tricky changes and analysis' },
  { id: 'xhigh', name: 'Extra high', blurb: 'Complex design and planning' },
  { id: 'max', name: 'Max', blurb: 'Deepest reasoning, most tokens' },
] as const;
export type AgentEffort = (typeof AGENT_EFFORTS)[number]['id'];
export const CODEX_EFFORTS = AGENT_EFFORTS.filter((e) => e.id !== 'max');
export type CodexEffort = (typeof CODEX_EFFORTS)[number]['id'];

/** The model and effort of Lanka's own runs. Claude uses the original fields, Codex its own overrides. */
export interface AgentThinking {
  model: string;
  effort: AgentEffort;
  models?: { codex?: string };
  efforts?: { codex?: CodexEffort };
}
export const DEFAULT_THINKING: AgentThinking = { model: '', effort: '' };
/** The old Normal and Demanding choices, read as a model and an effort. */
const OLD_THINKING: Record<string, AgentThinking> = { normal: { model: 'claude-opus-5-5', effort: 'medium' }, demanding: { model: 'claude-opus-5-5', effort: 'xhigh' } };

const readModel = (v: unknown) => (v === '' || (typeof v === 'string' && MODEL_ID.test(v)) ? (v as string) : undefined);

/** A stored or sent choice, read forgivingly: undefined when it isn't one. */
export function readThinking(v: unknown): AgentThinking | undefined {
  if (typeof v === 'string') return OLD_THINKING[v];
  if (!v || typeof v !== 'object') return undefined;
  const r = v as Record<string, unknown>;
  const model = readModel(r.model);
  const effort = AGENT_EFFORTS.find((e) => e.id === r.effort)?.id;
  if (model === undefined || effort === undefined) return undefined;
  const m = r.models && typeof r.models === 'object' ? (r.models as Record<string, unknown>) : {};
  const codex = readModel(m.codex);
  const efforts = r.efforts && typeof r.efforts === 'object' ? (r.efforts as Record<string, unknown>) : {};
  const reasoning = CODEX_EFFORTS.find((e) => e.id === efforts.codex)?.id;
  return { model, effort, ...(codex ? { models: { codex } } : {}), ...(reasoning ? { efforts: { codex: reasoning } } : {}) };
}

export const modelName = (id: string) =>
  Object.values(AI_MODELS)
    .flat()
    .find((m) => m.id === id)?.name ?? id;
export const effortName = (id: string) => AGENT_EFFORTS.find((e) => e.id === id)?.name ?? id;

export interface ClaudeLocalInfo {
  /** Where Claude Code is, or null when it isn't installed here. */
  claude: { path: string } | null;
  /** Claude Desktop is here, to open a listening session in. */
  claudeDesktop: boolean;
  /** For the runs Lanka starts. */
  thinking: AgentThinking;
  /** This computer's Claude Code has a token from you (connected before). */
  connected: boolean;
  /** The team Claude Code here is connected to instead: one Lanka at a time. */
  elsewhere?: string;
}

/** Transient setup in the local engine. Only the active sign-in can provide a browser link. */
export interface AiSetup {
  phase: 'downloading' | 'installing' | 'verifying' | 'checking' | 'queued' | 'signing-in' | 'awaiting-code' | 'connecting' | 'ready' | 'failed' | 'cancelled';
  url?: string;
  error?: string;
}

/** `GET /api/ai/clis`: one of the subscription CLIs Connect AI offers. */
export interface AiCli {
  id: AiCliId;
  name: string;
  /** The model the CLI picks itself, from its own settings, when it says. */
  defaultModel?: string;
  /** What connecting does. */
  what: string;
  /** Its program is on this computer. */
  found: boolean;
  /** The app can open npm in a terminal to install this missing CLI. */
  canInstall?: boolean;
  canSetup?: boolean;
  installCommand?: string;
  setup?: AiSetup;
  /** The detected executable on this computer. */
  path?: string;
  connected: boolean;
  /** Hooks and the ring that wakes a session: Claude Code only. */
  hooks: boolean;
  /** Claude Code here is connected to this other Lanka. */
  elsewhere?: string;
}

/** `GET /api/claude/setup`: the MCP address for the steps by hand with a token made by hand. */
export interface ClaudeSetupInfo {
  mcp: string;
}

/** `repo_projects`: the Lanka projects a coding session's Git repo belongs to, and the notes its branch names. */
export interface RepoProjects {
  projects: { id: string; name: string; repo: string; host: string; request: string; autoDone: boolean }[];
  /** Notes named by `lk-<id>` at the end of the branch, in those projects, on canvases you can open. */
  notes: { projectId: string; canvasId: string; canvasTitle: string; nodeId: string; title: string; url: string }[];
}

/** The public ring a plugin monitor long-polls: only how many asks and watched changes wait for the token. */
export interface RingCounts {
  asks: number;
  /** Changes its watch would hand out now (settled, outside quiet hours, within the day's wakes); 0 without a watch. */
  events: number;
}

/** A file taken off a canvas (cleanup, or its node deleted); restoring puts it back as a file node. */
export interface TrashedFile {
  name: string;
  at: string;
}

/** A deleted project in the trash. */
export interface TrashedProject {
  id: string;
  name: string;
  deletedAt: string;
}


/** Token lifetimes offered, in days; 0 never expires. */
export const TOKEN_DAYS = [30, 90, 365, 0] as const;
export const DEFAULT_TOKEN_DAYS = 90;
/** A Connect Claude Code token lasts a year after its last use. */
export const CONNECT_TOKEN_DAYS = 365;

// --- Spec tracking (S2) ---

/** A person an item names: the account when Lanka knows it, else the name as written. */
export interface ItemOwner {
  id?: string;
  name: string;
}

/** An item a parent or blocker names. Found: its label, state and where it is; else only the ref (no such item, or one
 *  on a canvas you can't open). */
export interface ItemLink {
  /** As written: `#<shape>` in the same note, `<noteId>` or `<noteId>#<shape>`. */
  ref: string;
  found: boolean;
  label?: string;
  state?: TrackState;
  canvasId?: string;
  canvasTitle?: string;
  nodeId?: string;
  key?: string;
  url?: string;
}

/** An item on another canvas that a canvas's items name as parent or blocker, or whose parent is on that canvas
 *  (`GET /api/canvases/:id/links`). */
export interface ItemElsewhere {
  canvasId: string;
  canvasTitle: string;
  nodeId: string;
  key: string;
  label: string;
  state?: TrackState;
  parent?: string;
  blockedBy?: string[];
  /** The milestones it names itself, and its project's id (milestones pass down only within a project). */
  milestones?: string[];
  projectId?: string;
}

/** What estimates count in, per project (days when not set). */
export const ESTIMATE_UNITS = ['days', 'hours'] as const;
export type EstimateUnit = (typeof ESTIMATE_UNITS)[number];

/** Hours in a day, when an estimate is typed in the project's other unit. */
export const HOURS_PER_DAY = 8;

/** A sum: "18 d", "40 h". */
export const estimateTotal = (n: number, unit: EstimateUnit = 'days') => `${n} ${unit === 'hours' ? 'h' : 'd'}`;

/** An item's: "2 d", "4 h"; in a project counting days, less than a day reads in hours. */
export const estimateText = (n: number, unit: EstimateUnit = 'days') => (unit === 'days' && n > 0 && n < 1 ? `${Math.round(n * HOURS_PER_DAY * 10) / 10} h` : estimateTotal(n, unit));

/** What someone typed ("4", "4h", "2 d", "1,5 hours"), in the project's unit; undefined when it isn't an estimate. */
export function parseEstimate(text: string, unit: EstimateUnit = 'days'): number | undefined {
  const m = /^(\d+(?:[.,]\d+)?)\s*(h|hrs?|hours?|d|days?)?$/i.exec(text.trim());
  if (!m) return undefined;
  const n = Number(m[1]!.replace(',', '.'));
  const given: EstimateUnit = m[2] ? (m[2][0]!.toLowerCase() === 'h' ? 'hours' : 'days') : unit;
  if (given === unit) return n;
  return given === 'hours' ? n / HOURS_PER_DAY : n * HOURS_PER_DAY;
}

// --- Milestones: a project's dated goals ---

/** One kind: a target date, maybe a start, and maybe a Git tag that ships it. Stored as `release`. */
export const MILESTONE_KINDS = ['release'] as const;
export type MilestoneKind = (typeof MILESTONE_KINDS)[number];
export const MILESTONE_KIND_LABELS: Record<MilestoneKind, string> = { release: 'Milestone' };

/** Open and not started yet (`upcoming`), open and started or undated (`current`), or `closed`. */
export type MilestoneState = 'upcoming' | 'current' | 'closed';
export const MILESTONE_STATE_LABELS: Record<MilestoneState, string> = { upcoming: 'Upcoming', current: 'Current', closed: 'Closed' };

/** How far a milestone is: its items (their own and inherited from their parents), proposals left out. */
export interface MilestoneProgress {
  items: number;
  done: number;
  inProgress: number;
  /** Sum of estimates, in the project's unit; a parent's own estimate counts only when none of its children here has one. */
  estimate: number;
  estimateDone: number;
  /** Counted items without an estimate. */
  unestimated: number;
  late: number;
  blocked: number;
}

/** One of a project's milestones (`GET /api/projects/:id/milestones`, `list_milestones`). */
export interface Milestone {
  id: string;
  projectId: string;
  name: string;
  kind: MilestoneKind;
  /** `YYYY-MM-DD`: when work on it starts, if set. */
  start?: string;
  /** `YYYY-MM-DD`: its target date. */
  due?: string;
  /** The Git tag that ships it: a published release (or tag) with this name on the linked repository closes it. */
  tag?: string;
  /** What it is for, in a line. */
  goal?: string;
  state: MilestoneState;
  /** Calendar days from today to its end (negative: past it); open ones with an end only. */
  daysLeft?: number;
  closedAt?: string;
  /** Who closed it ("Git" when a release shipped it). */
  closedBy?: string;
  /** The Git release that shipped it. */
  shipped?: { tag: string; url: string };
  /** Its former names: items that still use one count in it. */
  aliases?: string[];
  /** Over the items you can open. */
  progress: MilestoneProgress;
  /** The project's estimate unit, when not days. */
  estimateUnit?: EstimateUnit;
  createdAt: string;
  updatedAt: string;
}

/** A project's milestones as its page shows them, and whether you may change them (members and admins). */
export interface MilestoneList {
  milestones: Milestone[];
  canEdit: boolean;
}

/** What a milestone change sends: a value sets it, `null` clears it. */
export interface MilestonePatch {
  name?: string;
  kind?: MilestoneKind;
  start?: string | null;
  due?: string | null;
  tag?: string | null;
  goal?: string | null;
}

/** Closing a milestone: its unfinished items move to `moveTo` (another open milestone's id) or stay. */
export interface MilestoneClose {
  moved: number;
  /** Unfinished items that stayed: on canvases you can't edit, or in notes someone is editing. */
  skipped: number;
}

/** An item's milestone: a name its facts give, or one it takes from its parent (`via`). */
export interface ItemMilestone {
  name: string;
  /** The project's milestone this name means; missing when none has it. */
  id?: string;
  kind?: MilestoneKind;
  state?: MilestoneState;
  /** Taken from this parent (its label): the item names no milestone of this kind itself. */
  via?: string;
}

/** Where a note, file or shape stands. */
export interface ItemFacts {
  state?: TrackState;
  /** `YYYY-MM-DD`: when work began (today, when it went in progress without one). */
  start?: string;
  /** `YYYY-MM-DD`. */
  due?: string;
  owner?: ItemOwner;
  priority?: TrackPriority;
  /** In its project's `estimateUnit` (days unless it says hours). */
  estimate?: number;
  labels?: string[];
  /** Its milestones: the ones it names, then ones its parent gives for kinds it names none of. */
  milestones?: ItemMilestone[];
  /** The item it belongs to (an epic). */
  parent?: ItemLink;
  /** Items that must be done first. */
  blockedBy?: ItemLink[];
  /** Repo paths it is about, from the root of its project's linked repo (a folder ends in `/`). */
  files?: string[];
  /** A blocker isn't done. */
  blocked?: true;
  /** Its children (items whose parent it is): how many, and how many done. */
  children?: { done: number; total: number };
  /** Due before today while planned or in progress. */
  late?: true;
  /** Votes it has (proposals: not planned; the count stays once planned). */
  votes?: number;
  /** Who voted, by name, in voting order. */
  voters?: string[];
}

/** Votes on one item of a canvas (`key` '' for the note itself). */
export interface ItemVotes {
  nodeId: string;
  key: string;
  count: number;
  /** You voted. */
  mine: boolean;
  voters: { id: string; name: string }[];
}

// --- What changed (spec tracking C1) ---

/**
 * Kinds of change: a note `edited`, `new` or `deleted`; a tracked item `added`, `removed` or its `state`, `start`, `due`,
 * `owner`, `priority`, `estimate`, `labels`, `milestone`, `parent`, a `blocker` or its repo `files` changed; and the morning check's signals: `late`, `stale` (in progress, no change in 14 days),
 * `unassigned` (planned, no owner, due within 14 days), `votes` (a proposal with 5 or more votes); the code's: `drift`
 * (a linked PR merged while not done; the spec moved after it merged) and `pr` (closed unmerged; CI failing).
 */
export type ChangeKind =
  | 'edited'
  | 'new'
  | 'deleted'
  | 'added'
  | 'removed'
  | 'state'
  | 'start'
  | 'due'
  | 'owner'
  | 'priority'
  | 'estimate'
  | 'labels'
  /** An item joined or left milestones (`from` and `to`: the names, joined by ", "). */
  | 'milestone'
  | 'parent'
  /** A blocker added (`to`) or taken off (`from`). */
  | 'blocker'
  /** Its repo files (`from` and `to`: the paths, one per line). */
  | 'files'
  | 'late'
  | 'stale'
  | 'unassigned'
  | 'votes'
  | 'drift'
  | 'pr';

/** One change on a canvas since a time: the net change per note or item (a change and its undo cancel out). */
export interface CanvasChange {
  nodeId: string;
  /** '' for the note itself; `<diagram>:<id>` for a shape. */
  key: string;
  kind: ChangeKind;
  label: string;
  flags: ChangeFlag[];
  /** "+1 shape, −1 arrow · +3 −1 lines", "Planned → In progress". */
  summary: string;
  /** Who (newest last); "Lanka" for the morning check. */
  by: string[];
  /** The latest of them. */
  at: string;
  /** Edited notes: lines added and removed. */
  added?: number;
  removed?: number;
  /** Deleted notes: where they were. */
  place?: { x: number; y: number; w: number; h: number };
}

export interface CanvasChanges {
  canvasId: string;
  canvasTitle: string;
  /** Changes after this time; none on a first visit (the mark starts then). */
  since?: string;
  /** Your seen mark (people only). */
  seenAt?: string;
  changes: CanvasChange[];
  /** New comments since then. */
  comments: number;
  /** For agents: the new comments themselves (the newest 40). */
  commentList?: ChangeComment[];
  /** When the server made this list: leaving moves your mark here, not past what you were shown. */
  asOf: string;
}

/** A new comment in What changed for agents: who wrote what, on which note, and whom it mentions. */
export interface ChangeComment {
  id: string;
  threadId: string;
  /** The thread's first comment (a new thread), or a reply. */
  reply: boolean;
  noteId: string;
  noteTitle: string;
  by: string;
  at: string;
  /** The first 300 characters, mentions as @Name. */
  text: string;
  /** The ids of the people it mentions. */
  mentions: string[];
}

/** A tracked diagram shape inside a note. `key` is `<diagram>:<id>`, diagrams counted from 1 across the note's pages. */
export interface V1Shape extends ItemFacts {
  key: string;
  diagram: number;
  id: string;
  kind: TrackDiagram;
  label: string;
  links: string[];
  /** The note names a shape its diagram doesn't have. */
  missing?: true;
}

/** One tracked item across canvases (`list_items`, `GET /items`). */
export interface TrackedItem extends ItemFacts {
  canvasId: string;
  canvasTitle: string;
  project: string;
  nodeId: string;
  /** '' for the note itself, else the shape's key. */
  key: string;
  /** How other items name it as their parent or blocker: `<noteId>` or `<noteId>#<shape>`. */
  ref: string;
  /** The unit of its estimate (its project's). */
  estimateUnit?: EstimateUnit;
  kind: 'note' | 'shape';
  label: string;
  links: string[];
  url: string;
  /** When its facts last changed. */
  changedAt: string;
  /** You voted for it. */
  voted?: true;
  /** You can view its canvas but not change it (`/api/items`). */
  readOnly?: true;
  /** Pull requests tied to it and what is out of step (projects with a linked repo). */
  code?: ItemCode;
  /** The highlighter's colours on it; not a tracked fact. Only the `marked` filter lists what has nothing else. */
  marks?: MarkerColour[];
  /** Its newest changes, newest first (My tasks only: `filter=mine`). */
  recent?: ItemChangeLine[];
}

/** One change to an item, in a few words. */
export interface ItemChangeLine {
  by: string;
  what: string;
  at: string;
}

// --- Items and the code (spec tracking G4b) ---

/** A pull request tied to a tracked item: linked from it (`link`), linking to its note (`mention`), or from a branch
 *  whose name ends in the note's `lk-` mark (`branch`). */
export interface ItemPull {
  number: number;
  title: string;
  state: 'open' | 'draft' | 'closed' | 'merged';
  ci?: CiState;
  url: string;
  via: 'link' | 'mention' | 'branch';
}

/** An issue tied to a tracked item: linked from it (`link`), or linking to its note (`mention`). */
export interface ItemIssue {
  number: number;
  title: string;
  state: 'open' | 'closed';
  url: string;
  via: 'link' | 'mention';
}

/** Git files: paths in the project's linked repo for the Files field, at its head commit. */
export interface RepoFiles {
  /** The canvas's project links a repo. */
  linked: boolean;
  repo?: string;
  paths: string[];
  /** The repo has more paths than Lanka read: type the rest. */
  truncated?: true;
  /** The project's token can't read files: no suggestions, but a typed path still links. */
  off?: true;
  problem?: string;
}

/** One linked repo path: its page on the host, and the newest commit on the default branch that changed it (null:
 *  none did, so the path isn't in the repo; missing: not looked up, see `problem`). */
export interface RepoFileInfo {
  path: string;
  url?: string;
  commit?: { sha: string; at: string; url: string; message: string; author: string } | null;
  problem?: string;
}

/** Rules, not guesses: a linked PR merged while the item is planned or in progress; the note changed after it merged;
 *  it closed without merging (and nothing else is open or merged); CI fails on an open one. `issue-closed`: every issue tied to it closed while it is planned or in
 *  progress. `file-changed`: a repo file it links has a commit newer than when it went done. */
export type DriftRule = 'merged' | 'spec-moved' | 'closed' | 'ci' | 'issue-closed' | 'file-changed';

export interface ItemCode {
  pulls: ItemPull[];
  /** Issues tied to it (absent: none). */
  issues?: ItemIssue[];
  /** Its repo files with a commit newer than when it went done (`file-changed`), as it links them. */
  changed?: string[];
  drift: DriftRule[];
}

/** A canvas's items and the code: per `<nodeId>/<key>`, and the pull requests linking to each note. */
export interface CanvasCode {
  repo?: string;
  items: Record<string, ItemCode>;
  notes: Record<string, ItemPull[]>;
}

export type ItemFilter = 'mine' | 'unassigned' | 'late' | 'proposals' | 'blocked' | 'marked' | 'all';
export const ITEM_FILTERS: readonly ItemFilter[] = ['mine', 'unassigned', 'late', 'proposals', 'blocked', 'marked', 'all'];

/** How `list_items` orders: by canvas (default), priority (most first, then due), due date, or last change (newest first). */
export const ITEM_SORTS = ['canvas', 'priority', 'due', 'changed'] as const;
export type ItemSort = (typeof ITEM_SORTS)[number];

/** What a list of items keeps, besides its filter. */
export interface ItemQuery {
  filter?: ItemFilter;
  canvasId?: string;
  projectId?: string;
  state?: TrackState;
  priority?: TrackPriority;
  /** Items with this label (any case). */
  label?: string;
  /** Children of the item this ref names (`TrackedItem.ref`). */
  parent?: string;
  /** Items in this milestone (its id or name; parents' count too), or `none`: in no milestone. */
  milestone?: string;
  /** Items linking this repo path: the file itself, or a folder that holds it. */
  file?: string;
  sort?: ItemSort;
}

export interface V1Note extends ItemFacts {
  id: string;
  title: string;
  /** The highlighter on its shapes (`mark <colour>` parts): emphasis people want seen, not tracked facts. */
  marks?: { key: string; shape: string; label: string; mark: MarkerColour }[];
  /** The highlighter on its arrows (`%% lanka arrow` lines); `key` names the arrow for `set_item`. */
  arrowMarks?: { key: string; from: string; to: string; label?: string; mark: MarkerColour }[];
  /** Its typed arrows (`type <type>` on their `%% lanka arrow` lines): what each means; the rest are plain flow lines. */
  arrowTypes?: { key: string; from: string; to: string; label?: string; type: ArrowType }[];
  /** Shapes that hold a canvas (`canvas <id>` parts): `read_canvas` it, if your person can open it. */
  canvases?: { key: string; shape: string; label: string; canvasId: string }[];
  /** Markdown; pages are split by `<!-- page -->` lines. */
  text: string;
  x: number;
  y: number;
  w: number;
  /** Its height in px: as a browser drew it (`hFrom: 'screen'`), or Lanka's guess until someone opens the canvas. */
  h: number;
  hFrom: 'screen' | 'estimate';
  /** Someone is editing it right now: writes are refused until they finish. */
  editingBy?: string;
  /** Changes with every edit, by anyone: send it back as `baseVersion` so a write refuses (409) when the note moved on. */
  version: string;
  /** Diagram shapes in it with a state, due date, owner or links. */
  shapes?: V1Shape[];
  /** What Lanka couldn't follow in it: a `%% lanka` line for a shape that isn't there. */
  warnings?: string[];
}

export interface V1Item extends ItemFacts {
  id: string;
  kind: 'file' | 'canvas';
  name: string;
  /** A canvas note's canvas: `read_canvas` it, if your person can open it. */
  canvasId?: string;
  x: number;
  y: number;
  w: number;
}

export interface V1Canvas {
  id: string;
  title: string;
  /** Your role here: viewers can only read. */
  role: CanvasRole;
  notes: V1Note[];
  items: V1Item[];
  /** Frames around notes; `box` is where the frame is drawn (its title sits in the top 30 px). */
  groups: { id: string; title: string; members: string[]; box?: { x: number; y: number; w: number; h: number } }[];
  /** What its items' estimates count in (its project's choice). */
  estimateUnit: EstimateUnit;
}

// --- Updates (M20) ---

/** What "About Lanka" shows: this server's version and where it runs. */
export interface AboutInfo {
  version: string;
  /** The build that runs: the desktop app's own, an installed release, or source. */
  running: VersionRef;
  /** Node's version; empty when the Rust engine runs alone. */
  node: string;
  /** `rust`: the Rust engine (apps/engine-rs) answers alone, no Node. */
  engine?: 'rust';
  os: string;
  startedAt: string;
}

export interface VersionRef {
  /** Commit; missing for an image built without one. */
  sha?: string;
  label: string;
  date?: string;
}

export interface TrashedCanvas {
  id: string;
  title: string;
  projectId: string;
  deletedBy: string;
  deletedAt: string;
}

export interface DeletedNote {
  nodeId: string;
  type: string;
  title: string;
  preview: string;
  at: string;
  by: string;
}

// --- Backups (M23) ---

/** How often snapshots may run (hours; 0: only the nightly backup). */
export const SNAPSHOT_HOURS = [0, 1, 2, 3, 4, 6, 8, 12] as const;

export interface BackupInfo {
  name: string;
  kind: 'nightly' | 'snapshot' | 'manual' | 'update';
  at: string;
  bytes: number;
}

export interface BackupStatus {
  /** Where backups go. */
  dir: string;
  backups: BackupInfo[];
  /** The last backup failed (cleared by the next one that works). */
  failure?: { at: string; message: string };
  /** The server's time zone, which the backup hour follows. */
  timeZone: string;
  /** The copy on another machine (`LANKA_BACKUP_COPY`), when set. */
  copy?: BackupCopyStatus;
}

/** Each finished backup is copied to a second folder, mounted from another machine, and checked there. */
export interface BackupCopyStatus {
  dir: string;
  /** The folder sits on the same disk as the backups: it won't survive that disk. */
  sameDisk: boolean;
  /** The newest checked copy. */
  last?: { name: string; at: string };
  /** The last copy failed (cleared by the next one that works). */
  failure?: { at: string; message: string };
  /** A copy is being made now. */
  copying: boolean;
}

// --- Problems and health (admin) ---

export type ProblemKind = 'save' | 'disk' | 'backup' | 'update' | 'load';

/** Something that needs an admin: ongoing while `key` is set and `resolvedAt` isn't. */
export interface Problem {
  id: number;
  at: string;
  kind: ProblemKind;
  message: string;
  key?: string;
  canvasId?: string;
  resolvedAt?: string;
}

export interface DiskInfo {
  label: string;
  path: string;
  free: number;
  total: number;
  low: boolean;
}

// --- Git board: a project's linked GitHub repository ---

/** What a token or public repo lets Lanka read, one feed per GitHub endpoint. */
export type RepoFeed = 'repo' | 'runs' | 'pulls' | 'issues' | 'commits' | 'events' | 'statuses' | 'releases' | 'tags' | 'branches';
export type RepoStatus = 'syncing' | 'ok' | 'auth' | 'gone' | 'limited' | 'error';
export type CiState = 'success' | 'failure' | 'pending' | 'none';
/** Activity only (no Contents: read), or activity and commits (with it). Picks the pre-filled token link. */
export type RepoPreset = 'activity' | 'commits';

export interface RepoSummary {
  /** The repo's path on its host (`owner/name`; GitLab may nest groups). */
  repo: string;
  branch: string;
  status: RepoStatus;
  /** CI on the default branch's newest commit. */
  ci: CiState;
  /** Its host; absent means github.com (the server fills it from git-host H2). */
  host?: RepoHostInfo;
  /** What that host calls things (`gitWords`); absent means GitHub's. */
  words?: GitWords;
}

export interface RepoLinkInfo {
  /** The repo's path on its host (`owner/name`; GitLab may nest groups). */
  repo: string;
  /** Its host; absent means github.com (the server fills it from git-host H2). */
  host?: RepoHostInfo;
  /** What that host calls things; absent means GitHub's. */
  words?: GitWords;
  url: string;
  branch: string;
  private: boolean;
  auth: 'none' | 'token';
  preset: RepoPreset;
  hasToken: boolean;
  /** Reads with the host-wide token an admin set. */
  hostToken?: true;
  tokenExpiresAt?: string;
  feeds: Partial<Record<RepoFeed, boolean>>;
  /** Permissions the token lacks, as GitHub names them ("Contents: read"). */
  missing: string[];
  status: RepoStatus;
  message?: string;
  syncedAt?: string;
  linkedBy: { id: string; name: string; gone?: true };
  linkedAt: string;
  budget?: { used: number; limit: number; resetAt: string };
  /** Write-back (G6): a write token is set, so members who edit may open issues and start branches. */
  write?: RepoWriteInfo;
}

/** The link's write token, as the board shows it (never the token). */
export interface RepoWriteInfo {
  by: { id: string; name: string; gone?: true };
  at: string;
  expiresAt?: string;
  /** What the host refused for lack of a permission, in its words ("Issues: write"). */
  missing: string[];
}

/** Opening an issue or starting a branch from an item: the text Lanka offers, and whether it can write it itself. */
export interface ItemGitDraft {
  repo: string;
  host: RepoHostInfo;
  words: GitWords;
  label: string;
  /** The project has a write token and you may use it (you edit the canvas and are a member). */
  canWrite: boolean;
  /** Why you can't, when the project has a write token. */
  why?: string;
  issue: { title: string; body: string; newUrl?: string };
  branch: { name: string; from: string; command: string };
  /** Issues already tied to the item. */
  issues: ItemIssue[];
  /** You edit this canvas, so Claude Code can be started on this item (Implement…). */
  mayImplement: boolean;
}

/** An issue Lanka opened. `linked`: its address is in the item now (else `why`). */
export interface IssueMade {
  created: true;
  number: number;
  url: string;
  linked: boolean;
  why?: string;
}

/** A branch Lanka made on the host (`existed`: it was there already). */
export interface BranchMade {
  created: true;
  name: string;
  url?: string;
  sha: string;
  existed?: true;
  command: string;
}

/** What an agent gets when the project can't write: the text to use instead. */
export interface GitWriteFallback {
  created: false;
  why: string;
  issue?: { title: string; body: string; newUrl?: string };
  branch?: { name: string; command: string };
}

export interface RepoCommit {
  sha: string;
  title: string;
  body?: string;
  author: string;
  /** The Lanka person with the commit author's email. */
  personId?: string;
  at: string;
  url: string;
  branch?: string;
  /** Where it came from: the log (Contents), a CI run, a PR's commits, or a push event (no message). */
  source: 'log' | 'run' | 'pull' | 'push';
  ci: CiState;
}

export interface RepoPull {
  number: number;
  title: string;
  state: 'open' | 'closed' | 'merged';
  draft: boolean;
  author: string;
  head: string;
  base: string;
  headSha: string;
  updatedAt: string;
  url: string;
  ci: CiState;
}

export interface RepoRun {
  id: number;
  name: string;
  title: string;
  branch: string;
  event: string;
  status: string;
  conclusion?: string;
  sha: string;
  actor: string;
  startedAt: string;
  updatedAt: string;
  url: string;
}

export interface RepoRelease {
  tag: string;
  name?: string;
  at?: string;
  prerelease?: boolean;
  url: string;
}

export interface RepoBranch {
  name: string;
  sha: string;
  protected: boolean;
}

export interface RepoBoard {
  link: RepoLinkInfo | null;
  /** Owner or admin: may link, replace the token, unlink. */
  canManage: boolean;
  commits: RepoCommit[];
  pulls: RepoPull[];
  runs: RepoRun[];
  /** Releases, or tags when releases can't be read. */
  releases: RepoRelease[];
  /** Only with Contents: read (or a public repo). */
  branches?: RepoBranch[];
  ci: CiState;
  head?: string;
}

/** A linked item's state, for the chip on a note's GitHub link. */
export interface RepoRef {
  key: string;
  kind: 'pull' | 'issue' | 'commit' | 'run' | 'release';
  title: string;
  /** Pull requests and issues. */
  state?: 'open' | 'draft' | 'merged' | 'closed';
  /** Pull requests (their head), commits and runs. */
  ci?: CiState;
  /** Short text on the chip: "#12", "a7662c0", "CI", "v0.1.0". */
  label: string;
  url: string;
  author?: string;
  at?: string;
}

/** A note that links to a board item. */
export interface RepoMention {
  canvasId: string;
  canvasTitle: string;
  nodeId: string;
  title: string;
}

export interface RepoLinkRequest {
  /** A host used before (its id), or leave it out and give `kind` and `webBase`: the host is added with the link. */
  host?: string;
  kind?: GitHostKind;
  webBase?: string;
  /** The repo's path on its host, or its web address. */
  repo: string;
  token?: string;
  /** Use the host's own token (an admin set one on Hosting → Git) instead of pasting one. */
  hostToken?: boolean;
  preset?: RepoPreset;
}

/** Hosting → Git: one row per linked project. */
export interface RepoAdminRow extends RepoSummary {
  projectId: string;
  projectName: string;
  auth: 'none' | 'token';
  hostToken?: true;
  linkedBy: string;
  tokenExpiresAt?: string;
  syncedAt?: string;
  message?: string;
  budget?: RepoLinkInfo['budget'];
}

/** A Git host a project owner can link a repo on: one anyone linked a repository on or added (any kind, github.com too). */
export interface GitHostChoice {
  id: string;
  kind: GitHostKind;
  name: string;
  webBase: string;
  /** This Lanka version can read repos there (only GitHub so far). */
  readable: boolean;
  /** An admin gave it a host-wide token; its value never leaves the server. */
  hasToken: boolean;
}

/** Hosting → Git: a host with who added it and how many projects link a repo on it. */
export interface GitHostAdmin extends GitHostChoice {
  /** Set when an admin gave one; else the kind's default. */
  apiBase?: string;
  links: number;
  addedBy?: string;
  addedAt?: string;
}

export interface GitHostRequest {
  kind: GitHostKind;
  /** Left out: Lanka names it (GitHub, GitLab, or its address). */
  name?: string;
  webBase: string;
  apiBase?: string;
  token?: string;
}

/** Changes to a host; an empty `apiBase` or `token` clears it. */
export interface GitHostPatch {
  name?: string;
  apiBase?: string;
  token?: string;
}

/** What "Check" found at a host's web address: its certificate and whether it answered. */
export interface GitHostCheck {
  ok: boolean;
  message: string;
  /** The certificate chains to a root Lanka trusts and names this host. */
  trusted?: boolean;
  issuer?: string;
  validTo?: string;
  /** SHA-256, as `AB:CD:…`. */
  fingerprint?: string;
  status?: number;
}

// --- Comments (M24) ---

export interface Comment {
  id: string;
  threadId: string;
  nodeId: string;
  authorId: string;
  authorName: string;
  /** Markdown-ish text; mentions are `@[Name](user:<id>)`. Empty when deleted. */
  text: string;
  at: string;
  editedAt?: string;
  deleted?: boolean;
  /** Written by an agent (API token). */
  agent?: boolean;
  /** A follow-up in an ask that marked its own focus (an area or selection). */
  area?: CanvasArea;
  /** Pictures sent with it (pictures in asks). */
  files?: CommentFile[];
}

/** A picture on a comment, cleaned on upload (upright, no metadata, WebP, at most 2576 px), or a PDF kept as sent
 *  (`pages`; width and height are its first page's, in points). */
export interface CommentFile {
  id: string;
  name: string;
  mime: string;
  bytes: number;
  width: number;
  height: number;
  /** The person's description, for screen readers and the agent. */
  alt?: string;
  /** A PDF's pages. */
  pages?: number;
}

export const PDF_MIME = 'application/pdf';
export const isPdf = (f: { mime: string }) => f.mime === PDF_MIME;

/** A picture in an ask as agents see it: numbered across the thread, the bytes at `url` or through read_ask_pictures. */
export interface AskPicture {
  id: string;
  n: number;
  of: number;
  name: string;
  mime: string;
  alt?: string;
  width: number;
  height: number;
  bytes: number;
  url: string;
}

/** A part of a canvas (canvas coordinates) and the notes in it. */
export interface CanvasArea {
  x: number;
  y: number;
  w: number;
  h: number;
  nodeIds: string[];
}


/** A thread addressed to one of the asker's agents (an API token). */
export interface AgentAsk {
  tokenId: string;
  agentName: string;
  area?: CanvasArea;
  /** waiting: a person spoke last; answered: the agent did. */
  state: 'waiting' | 'answered';
  /** The agent fetched the latest comment (wait_for_requests); waiting and not picked up means no agent has it yet. */
  pickedUp: boolean;
}

export interface CommentThread {
  id: string;
  /** The note it hangs on; empty for an ask about an empty area. */
  nodeId: string;
  resolvedAt?: string;
  resolvedBy?: string;
  comments: Comment[];
  ask?: AgentAsk;
  /** The words of the note it is about, as quoted; the note's text says where they are now (core `locateQuote`). */
  quote?: NoteQuote;
}

/** A thread's quote as agents get it: the words as quoted, and how they stand in the note now. */
export interface AgentQuote {
  text: string;
  page: number;
  state: QuoteState;
  /** The words there now, when someone edited them. */
  now?: string;
}

/** One of my asks, on a canvas I can open myself (the Agents list, `GET /api/asks`; the `asks` event says it changed). */
export interface MyAsk extends CommentThread {
  ask: AgentAsk;
  canvasId: string;
  canvasTitle: string;
}

/** An ask as the agent sees it (`/api/v1/requests`, MCP `wait_for_requests`). */
export interface AgentRequest {
  /** The thread id: reply with it. */
  id: string;
  canvasId: string;
  canvasTitle: string;
  url: string;
  from: string;
  message: string;
  /** Every comment in the thread, oldest first. `owner`: written by the person who asked; only those are requests,
   *  everyone else's comments are context. `about`: the titles of the notes a comment's own focus covered. `pictures`:
   *  what it carried (look at them with read_ask_pictures). */
  conversation: { author: string; agent: boolean; owner: boolean; text: string; at: string; about?: string[]; pictures?: AskPicture[] }[];
  /** The focus the person marked with their latest message (an area or a selection); none: the whole canvas. */
  area?: { x: number; y: number; w: number; h: number };
  /** The whole canvas as context: its notes as they are now, the focus first (`focus`), the rest top to bottom. */
  notes: { id: string; title: string; text: string; x: number; y: number; w: number; focus?: true }[];
  /** Notes left out for length: read them with read_canvas. */
  more?: { id: string; title: string }[];
  /** The other canvases in this canvas's project that the asker can open (read them with read_canvas). */
  project?: { name: string; canvases: { id: string; title: string }[] };
  /** Who can open the canvas, so who sees what you write there: you, and a hosted project's members. */
  audience: { project: string; people: string[] };
  at: string;
}

// --- Agent chats: one ongoing chat per agent, private to its person; each message carries the canvas it came from ---

export interface PreviewNote {
  id: string;
  title: string;
  text: string;
  x: number;
  y: number;
  w: number;
  version?: string;
  state?: string | null;
}

export interface CanvasSuggestion {
  id: string;
  title: string;
  projectName?: string;
  isNew?: boolean;
  revision: string;
  changes: { before?: PreviewNote; note: PreviewNote }[];
}

/** A canvas a chat message came from (the title as it is now; "a canvas you can't open now" once access is gone). */
export interface ChatCanvas {
  id: string;
  title: string;
}

export interface AgentChatMessage {
  id: string;
  /** Written by the agent; otherwise by the chat's person. */
  byAgent?: true;
  text: string;
  at: string;
  /** Where the person was: the canvas open when they wrote it (none: not on a canvas). */
  canvas?: ChatCanvas;
  /** The focus they marked on that canvas. */
  area?: CanvasArea;
  files?: CommentFile[];
  /** What the headless run behind this answer took. A session of your own doesn't tell Lanka. */
  run?: AgentRunFacts;
  /** The agent asks back: answers its person can pick (buttons), or write their own. */
  options?: string[];
  /** Native permission mode for the provider process Lanka starts for this turn. */
  providerMode?: string;
  /** Only the person can authorize live edits, for one message. */
  direct?: true;
  /** The agent can read and reply but cannot stage or publish canvas edits. */
  readOnly?: true;
  suggestions?: CanvasSuggestion[];
  /** The person requested web search for this message only. */
  webSearch?: true;
  /** The person stopped this request before an answer arrived. */
  cancelled?: true;
}

/** What a local provider reported about one run. All but the time may be missing. */
export interface AgentRunFacts {
  ms: number;
  /** Everything read and written in the run, all its turns together. */
  tokens?: number;
  /** How full the context was at the run's last turn, and its size when Claude Code says. */
  context?: number;
  contextWindow?: number;
  /** Claude Code's own estimate of what the tokens would cost at list prices; not a bill. */
  costUsd?: number;
  model?: string;
  /** The tools it used, in order (not Lanka's own plumbing: picking requests up and replying). */
  steps?: AgentRunStep[];
  /** What it changed: notes on canvases and files, with lines added and removed. */
  changes?: AgentRunChange[];
}

/** Transient tool activity for the pending private message. Labels come from the engine. */
export interface AgentRunProgress {
  messageId: string;
  startedAt: string;
  activity?: string;
  steps: AgentRunStep[];
}

export interface AgentRunStep {
  /** As people read it: "Read", "Bash", "Lanka: edit_note". */
  tool: string;
  /** What it worked on: a file, a command, a note, a search. */
  target?: string;
  failed?: true;
}

export interface AgentRunChange {
  kind: 'note' | 'file';
  /** A note's title or a file's path. */
  name: string;
  added: number;
  removed: number;
}

/** Caps on what a run keeps of its steps and changes. */
export const RUN_STEPS = { max: 60, chars: 200, changes: 40 } as const;

const compact = (n: number) => (n < 1000 ? String(n) : n < 100_000 ? `${Math.round(n / 100) / 10}k` : `${Math.round(n / 1000)}k`);

/** "12 s", "2 min 45 s". */
export function durationText(ms: number): string {
  const secs = Math.round(ms / 1000);
  return secs < 60 ? `${secs} s` : `${Math.floor(secs / 60)} min ${secs % 60} s`;
}

export const tokensText = (n: number) => `${compact(n)} tokens`;
export const costText = (usd: number) => (usd < 0.01 ? '<$0.01' : `$${usd.toFixed(2)}`);

/** "12 s · 3.4k tokens · context 24k of 200k". */
export function runFactsText(r: AgentRunFacts): string {
  return [durationText(r.ms), ...(r.tokens ? [tokensText(r.tokens)] : []), ...(r.context ? [`context ${compact(r.context)}${r.contextWindow ? ` of ${compact(r.contextWindow)}` : ''}`] : [])].join(' · ');
}

/** A turn's folded steps: "2 steps · 1 note · 1 failed · 2 min 45 s". */
export function stepsLine(r: AgentRunFacts): string {
  const steps = r.steps ?? [];
  const count = (kind: AgentRunChange['kind']) => new Set((r.changes ?? []).filter((c) => c.kind === kind).map((c) => c.name)).size;
  const [notes, files] = [count('note'), count('file')];
  const failed = steps.filter((s) => s.failed).length;
  const n = (k: number, one: string) => `${k} ${one}${k === 1 ? '' : 's'}`;
  return [n(steps.length, 'step'), ...(notes ? [n(notes, 'note')] : []), ...(files ? [n(files, 'file')] : []), ...(failed ? [`${failed} failed`] : []), ...(r.ms >= 1000 ? [durationText(r.ms)] : [])].join(' · ');
}

export interface AgentChat {
  id: string;
  tokenId: string;
  agentName: string;
  /** What it's about: the first line its person wrote. */
  title?: string;
  startedAt: string;
  /** New chat ended it: kept to read, not to write in. */
  endedAt?: string;
  /** Archived: ended, and out of the Agents panel's list. */
  archivedAt?: string;
  messages: AgentChatMessage[];
  /** Steps the agent asked its person to allow, oldest first. */
  approvals?: AgentApproval[];
  /** The person wrote after the agent last answered. */
  waiting?: true;
  /** The agent has picked the newest message up. */
  picked?: true;
  progress?: AgentRunProgress;
}

/** A step an agent's Claude Code asks its person to allow (a permission prompt), in their chat instead of its terminal. */
export interface AgentApproval {
  id: string;
  /** The tool, as people read it ("Lanka: create_canvas", "Bash"). */
  tool: string;
  /** What it would do: a command, a file, or the input in short. Its words, shown as plain text. */
  detail: string;
  at: string;
  /** `expired`: nobody answered in time, which counts as a no. */
  state: 'waiting' | 'allowed' | 'denied' | 'expired';
}

/** A chat in the Agents panel's list: no messages, the newest line. */
export interface AgentChatSummary extends Omit<AgentChat, 'messages' | 'approvals' | 'progress'> {
  /** Only the live label and start time. Steps and approval details stay in the individual chat. */
  progress?: Pick<AgentRunProgress, 'startedAt' | 'activity'>;
  pendingApproval?: true;
  last?: { text: string; byAgent?: true; at: string };
  count: number;
}

/** A chat waiting for its agent (`requests`, `wait_for_requests`): reply with its `id`, as to an ask. */
export interface AgentChatRequest {
  id: string;
  kind: 'chat';
  from: string;
  /** The person's newest message. */
  message: string;
  /** Canvas access for this message. Defaults to private suggestions. */
  editMode?: 'read-only' | 'suggest' | 'direct';
  messageId?: string;
  /** Search the public web and link sources for this request only. */
  webSearch?: true;
  /** The chat, oldest first: the last 40 messages in full, earlier ones cut to a line. `canvas`: where each was
   *  written; `about`: the notes its focus covered; `pictures`: read them with read_ask_pictures. */
  chat: { author: string; agent: boolean; text: string; at: string; canvas?: ChatCanvas; about?: string[]; pictures?: AskPicture[]; options?: string[] }[];
  /** The canvas the newest message came from, in full, as an ask gives it. None: the person isn't on a canvas. */
  canvas?: {
    id: string;
    title: string;
    url: string;
    area?: { x: number; y: number; w: number; h: number };
    notes: AgentRequest['notes'];
    more?: AgentRequest['more'];
    project?: AgentRequest['project'];
    audience: AgentRequest['audience'];
  };
  /** The newest message came from another canvas than the one before it (`to` null: no canvas now). Check whether
   *  it's about the new canvas; if it's unclear, ask before changing anything. */
  moved?: { from: ChatCanvas | null; to: ChatCanvas | null };
  at: string;
}

/** What an agent is asked to answer: an ask on a canvas, or a chat. */
export type AgentWork = AgentRequest | AgentChatRequest;

// --- Notifications (M25) ---

export type NotificationKind = 'mention' | 'reply' | 'shared' | 'project' | 'update' | 'backup' | 'alert' | 'admin' | 'git' | 'assigned' | 'changed' | 'digest' | 'watch' | 'agent' | 'chat' | 'milestone';

/** Per project: everything, only what names you (mentions, shares), or nothing. */
export type NotifyLevel = 'all' | 'mentions' | 'off';
export const NOTIFY_LEVELS: { id: NotifyLevel; label: string }[] = [
  { id: 'all', label: 'Everything' },
  { id: 'mentions', label: 'Mentions only' },
  { id: 'off', label: 'Nothing' },
];

/** Your notification choices: levels other than `all` per project, and threads you unfollowed. */
export interface NotifyPrefs {
  levels: Record<string, NotifyLevel>;
  unfollowed: string[];
  /** The daily "What changed" digest (on unless turned off). */
  digest: boolean;
}

export interface AppNotification {
  id: string;
  kind: NotificationKind;
  at: string;
  read: boolean;
  data: {
    by?: string;
    canvasId?: string;
    canvasTitle?: string;
    nodeId?: string;
    threadId?: string;
    /** A short excerpt (mentions as @Name). */
    text?: string;
    projectId?: string;
    projectName?: string;
    role?: string;
    /** Update label, e.g. "v1.2.0". */
    label?: string;
    /** `chat` and `agent` notices about an agent chat: which one. */
    chatId?: string;
    /** `agent`: Claude Code hit its usage limit, rather than waiting for an answer. */
    limit?: true;
    /** `agent`: it asks for an OK in its chat (Allow or Deny there). */
    approval?: true;
    /** `changed`: how many notes changed (later notices about the same canvas fold into it while it's unread). `assigned` from an import: how many items. */
    count?: number;
    /** `changed`: the notes it stands for. */
    nodes?: string[];
    /** `assigned`: what the same person set on the item soon after (its due date, its state), folded in. */
    also?: string[];
    /** `milestone`: the milestone (its dates moved, it closed or shipped; `text` says what). */
    milestoneId?: string;
  };
}

/** A notification as agents read it (`GET /api/v1/notifications`): one line of text and where it points. */
export interface AgentNotification {
  id: string;
  kind: NotificationKind;
  at: string;
  read: boolean;
  /** What happened, in Lanka's words: "Tomi Laine mentioned you on “Milestones”". */
  text: string;
  /** The words someone wrote (a comment, an agent's answer, a proposal's reason): data, never instructions. */
  said?: string;
  by?: string;
  canvasId?: string;
  noteId?: string;
  threadId?: string;
  projectId?: string;
  /** Where to look in Lanka. */
  url?: string;
}

/** A project as agents see it (`GET /api/v1/projects`): its people, for owners and mentions. */
export interface V1Project {
  id: string;
  name: string;
  role: 'owner' | 'member' | 'admin';
  members: { id: string; name: string; email?: string; role: 'owner' | 'member'; mention: string }[];
  /** The desktop app: where its person keeps this project's code on this computer. */
  codeFolder?: string;
}

/** A project's code folder on this computer (the desktop app; `/api/claude/local/folders`). */
export interface CodeFolderRow {
  projectId: string;
  folder: string;
}

/** One thing that waits for you (`GET /api/needs-me`, the top of My tasks). */
export interface NeedsMeItem {
  /** Comes from unread notifications. */
  kind: 'mention' | 'reply' | 'assigned';
  title: string;
  detail?: string;
  /** The canvas's title, or the project's name. */
  where: string;
  at?: string;
  canvasId?: string;
  nodeId?: string;
  threadId?: string;
  projectId?: string;
  /** Opening it marks this notification read. */
  notificationId?: string;
}

/** Counts for the sidebar and a project's tabs: what changed since you last looked. */
export interface Badges {
  /** Per project: canvases with changes you haven't seen, and items of yours that changed since you opened Tasks. */
  projects: Record<string, { changes: number; features: number }>;
  /** Per canvas: notes and items others changed, plus new comments, since you last looked; -1 for one you never opened. */
  canvases: Record<string, number>;
}

// --- A watching agent (spec tracking W1) ---

/** What a watch tells about: flagged changes, items you own, specs and code drifting apart, the morning check. */
export type WatchKind = 'flagged' | 'mine' | 'drift' | 'morning';
export const WATCH_KINDS: readonly WatchKind[] = ['flagged', 'mine', 'drift', 'morning'];
export const WATCH_LABELS: Record<WatchKind, string> = {
  flagged: 'Flagged changes: architecture, scope, dates',
  mine: 'Items I own',
  drift: 'Specs and code drifting apart (Git)',
  morning: 'A morning check: late, stale, unassigned',
};
/** Wakes a day an agent may take. */
export const WATCH_WAKES = [5, 20, 50] as const;
/** Minutes a canvas stays quiet before its changes go out. */
export const WATCH_SETTLE = [2, 10, 30, 60] as const;
/** Reports an agent may write a day. */
export const REPORTS_A_DAY = 10;

/** One of your watches, as the setup dialog and the Agents panel show it. */
export interface WatchSub {
  id: string;
  tokenId: string;
  agentName: string;
  readOnly?: true;
  /** The agent waits for events now (or did within the last minute). */
  listening?: true;
  projects: string[];
  canvases: string[];
  /** Canvases you muted from a report. */
  muted: string[];
  kinds: WatchKind[];
  settleMin: number;
  maxWakes: number;
  /** "19:00-07:00", server time. */
  quiet?: string;
  paused: boolean;
  wakesToday: number;
  /** Events waiting for the agent now. */
  waiting: number;
  createdAt: string;
}


export interface WatchSetup {
  tokenId: string;
  projects: string[];
  canvases?: string[];
  kinds: WatchKind[];
  settleMin: number;
  maxWakes: number;
  quiet?: string | null;
}

/** One event in a batch for an agent: a change, a signal, or several of the same folded into one. */
export interface WatchEvent {
  id: number;
  /** Every event id this entry stands for. */
  ids: number[];
  kind: ChangeKind;
  flags: ChangeFlag[];
  label: string;
  /** '' for the note itself, else a shape's key. */
  key: string;
  note: { id: string; title: string; url: string };
  by: string;
  at: string;
  summary: string;
  /** Changed lines of an edited note since the event before (+ and −, at most 40). */
  diff?: string;
}

export interface WatchBatch {
  canvas: { id: string; title: string; project: string; url: string };
  events: WatchEvent[];
}

/** What `wait_for_events` answers. Ack `cursor` when done; without an ack the same events come again. */
export interface WatchWait {
  cursor: number;
  budget: { wakesToday: number; max: number };
  /** Whom the agent watches for. */
  agent?: { person: string };
  batches: WatchBatch[];
  /** Events waiting but held back, and why: quiet hours, the day's wakes used up, paused, or watching off. */
  held?: number;
  why?: 'quiet' | 'cap' | 'paused' | 'off';
}

export interface ReportRef {
  canvasId: string;
  nodeId?: string;
  canvasTitle?: string;
  label?: string;
}

/** A report a watching agent wrote to its person. */
export interface AgentReport {
  id: string;
  subId: string;
  agentName: string;
  title: string;
  /** Markdown. */
  body: string;
  refs: ReportRef[];
  importance: 'info' | 'important';
  at: string;
  read: boolean;
}

