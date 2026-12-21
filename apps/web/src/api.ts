import type {
  DeviceLinkMade,
  HostAccountInfo,
  HostAccountsInfo,
  HostDevice,
  SshAction,
  SshStatus,
  TeamMember,
  HostInvite,
  HostInviteMade,
  HostMember,
  JoinCheck,
  ConflictChoice,
  SyncConflict,
  SyncStatus,
  TrackerInput,
  TrackerPreview,
  TrackerResult,
  Badges,
  NeedsMeItem,
  RepoFileInfo,
  RepoFiles,
  AgentReport,
  WatchSetup,
  WatchSub,
  CanvasCode,
  DocFile,
  CanvasChanges,
  AgentEdit,
  FieldChange,
  ItemFilter,
  TrackedItem,
  ItemElsewhere,
  Milestone,
  MilestoneClose,
  MilestoneList,
  TrackPriority,
  RepoMention,
  RepoRef,
  GitHostAdmin,
  GitHostCheck,
  GitHostChoice,
  GitHostPatch,
  GitHostRequest,
  RepoAdminRow,
  RepoBoard,
  ItemGitDraft,
  IssueMade,
  BranchMade,
  RepoLinkRequest,
  RepoPreset,
  AboutInfo,
  ApiToken,
  AiCli,
  AiSetup,
  AiUsageDay,
  AiUsageLimit,
  ClaudeLocalInfo,
  CodeFolderRow,
  ClaudeSetupInfo,
  AppUser,
  BackupInfo,
  BackupStatus,
  CanvasArea,
  CanvasEntry,
  CanvasList,
  DeletedNote,
  IssueDetail,
  IssueFix,
  MetaPatch,
  NewCanvas,
  DuplicateCanvas,
  TemplateInfo,
  TemplateMark,
  NodeVersion,
  AgentChat,
  AgentChatMessage,
  AgentChatSummary,
  Person,
  ProjectInfo,
  ProjectStats,
  SearchHit,
  SessionInfo,
  SettingsPatch,
  StoredFile,
  TrashedCanvas,
  TrashedFile,
  TrashedProject,
  VersionInfo,
  LastEdit,
  AgentThinking,
  CanvasCrumb,
  CanvasOutline,
  ProjectReviewNotes,
  ImplementBrief,
  EngineSettings,
} from '@lanka/core';
import { track } from './uploads.ts';

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/** Words for an error the server didn't explain. */
function plain(status: number): string {
  if (status === 0) return 'Can’t reach Lanka. Check the connection; your canvas edits are kept and sync later.';
  if (status === 403) return 'You don’t have access to that.';
  if (status === 404) return 'That isn’t here any more.';
  if (status === 413) return 'That’s larger than this Lanka accepts (Settings → Backups sets the limit).';
  if (status === 429) return 'Too many tries. Wait a moment and try again.';
  if (status >= 500) return 'Something went wrong on the server. Try again; if it keeps happening, restart Lanka.';
  return `That didn’t work (${status}).`;
}

/** A network failure as an ApiError with status 0 (offline). */
async function send(path: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(path, init);
  } catch {
    throw new ApiError(plain(0), 0);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await send(path, {
    method,
    headers: body !== undefined ? { 'content-type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new ApiError(err.error ?? err.message ?? plain(res.status), res.status);
  }
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

/** A POST with upload progress (the "Uploading…" note); resolves with the parsed JSON answer. */
export function postWithProgress<T>(path: string, body: FormData | ArrayBuffer, name: string, contentType?: string): Promise<T> {
  const t = track(name);
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', path);
    if (contentType) xhr.setRequestHeader('content-type', contentType);
    xhr.upload.onprogress = (e) => t.progress(e.loaded, e.lengthComputable ? e.total : 0);
    xhr.onload = () => {
      t.done();
      let json: (T & { error?: string; message?: string }) | undefined;
      try {
        json = JSON.parse(xhr.responseText);
      } catch {
        json = undefined;
      }
      if (xhr.status >= 200 && xhr.status < 300) return resolve(json as T);
      reject(new ApiError(json?.error ?? json?.message ?? plain(xhr.status), xhr.status));
    };
    xhr.onerror = () => {
      t.done();
      reject(new ApiError(plain(0), 0));
    };
    xhr.send(body);
  });
}

const nodeUrl = (canvasId: string, node: string) => `/api/canvases/${encodeURIComponent(canvasId)}/nodes/${encodeURIComponent(node)}`;

function upload<T>(path: string, file: File): Promise<T> {
  const form = new FormData();
  form.append('file', file, file.name);
  return postWithProgress<T>(path, form, file.name);
}

export const api = {
  session: () => request<SessionInfo>('GET', '/api/session'),
  setName: (name: string) => request<AppUser>('PUT', '/api/me/name', { name }),
  about: () => request<AboutInfo>('GET', '/api/about'),
  checkUpdates: () => request<{ status: 'current' | 'empty' | 'available'; current: string; latest?: string }>('POST', '/api/updates/check', {}),

  listCanvases: () => request<CanvasList>('GET', '/api/canvases'),
  createCanvas: (body: NewCanvas = {}) => request<CanvasEntry>('POST', '/api/canvases', body),
  canvasOutlines: (ids: string[]) => request<{ outlines: CanvasOutline[] }>('GET', `/api/canvas-outlines?ids=${encodeURIComponent(ids.join(','))}`),
  canvasAround: (id: string) => request<{ around: CanvasCrumb[]; holders: string[] }>('GET', `/api/canvases/${encodeURIComponent(id)}/around`),
  duplicateCanvas: (id: string, body: DuplicateCanvas = {}) => request<CanvasEntry>('POST', `/api/canvases/${encodeURIComponent(id)}/duplicate`, body),
  templates: () => request<{ templates: TemplateInfo[] }>('GET', '/api/templates'),
  /** `open`: a private canvas opens to its project too. */
  setTemplate: (id: string, body: TemplateMark & { open?: boolean }) => request<{ template: TemplateMark }>('PUT', `/api/canvases/${encodeURIComponent(id)}/template`, body),
  unsetTemplate: (id: string) => request<void>('DELETE', `/api/canvases/${encodeURIComponent(id)}/template`),
  updateCanvas: (id: string, patch: MetaPatch & { projectId?: string }) => request<CanvasEntry>('PATCH', `/api/canvases/${id}`, patch),
  deleteCanvas: (id: string) => request<void>('DELETE', `/api/canvases/${id}`),

  people: () => request<{ people: Person[] }>('GET', '/api/people'),

  backups: () => request<BackupStatus>('GET', '/api/backups'),
  rebuildIndexes: () => request<{ canvases: number }>('POST', '/api/indexes/rebuild', {}),
  backupNow: () => request<BackupInfo>('POST', '/api/backups', {}),


  /** Git files: repo paths for an item's Files field, and each linked path's page and newest commit. */
  gitFiles: (id: string, q: string) => request<RepoFiles>('GET', `/api/canvases/${encodeURIComponent(id)}/git/files?q=${encodeURIComponent(q)}`),
  gitFileInfo: (id: string, paths: string[]) =>
    request<{ linked: boolean; files: RepoFileInfo[] }>('GET', `/api/canvases/${encodeURIComponent(id)}/git/files/info?paths=${encodeURIComponent(paths.map(encodeURIComponent).join(','))}`),
  agentChats: () => request<{ chats: AgentChatSummary[] }>('GET', '/api/agent-chats'),
  /** The ongoing chat with an agent (made when there is none); `fresh`: New chat. */
  openAgentChat: (tokenId: string, fresh?: boolean) => request<{ id: string }>('POST', '/api/agent-chats', { tokenId, ...(fresh ? { fresh } : {}) }),
  agentChat: (id: string) => request<AgentChat>('GET', `/api/agent-chats/${encodeURIComponent(id)}`),
  retryAgentChat: (id: string) => request<void>('POST', `/api/agent-chats/${encodeURIComponent(id)}/retry`, {}),
  cancelAgentChat: (id: string, messageId: string) => request<void>('POST', `/api/agent-chats/${encodeURIComponent(id)}/cancel`, { messageId }),
  suggestionContext: (id: string) => request<{ notes: import('@lanka/core').PreviewNote[] }>('GET', `/api/v1/canvases/${encodeURIComponent(id)}`),
  decideSuggestions: (id: string, messageId: string, revision: string, selected?: { id: string; text?: string }[]) =>
    request<{ canvasId?: string }>('POST', `/api/agent-chats/${encodeURIComponent(id)}/suggestions`, { messageId, revision, ...(selected ? { selected } : { discard: true }) }),
  sendAgentChat: (id: string, body: { text: string; canvasId?: string; area?: CanvasArea; files?: { id: string; alt?: string }[]; direct?: boolean; readOnly?: boolean; providerMode?: string; webSearch?: boolean }) =>
    request<AgentChatMessage>('POST', `/api/agent-chats/${encodeURIComponent(id)}/messages`, body),
  archiveAgentChat: (id: string) => request<void>('POST', `/api/agent-chats/${encodeURIComponent(id)}/archive`),
  unarchiveAgentChat: (id: string) => request<{ current: boolean }>('POST', `/api/agent-chats/${encodeURIComponent(id)}/unarchive`),
  /** Allow or Deny a step the agent asked about in this chat. */
  decideApproval: (id: string, approvalId: string, allow: boolean) => request<void>('POST', `/api/agent-chats/${encodeURIComponent(id)}/approvals/${encodeURIComponent(approvalId)}`, { allow }),
  /** Pictures on comments (asks): uploaded first, then sent with a comment's `files`. */
  uploadCommentFile: (id: string, picture: Blob, name: string) => {
    const form = new FormData();
    form.append('file', picture, name);
    return postWithProgress<DocFile>(`/api/canvases/${encodeURIComponent(id)}/comment-files`, form, name);
  },
  commentFileUrl: (id: string, fid: string) => `/api/canvases/${encodeURIComponent(id)}/comment-files/${encodeURIComponent(fid)}`,
  deleteCommentFile: (id: string, fid: string) => request<void>('DELETE', `/api/canvases/${encodeURIComponent(id)}/comment-files/${encodeURIComponent(fid)}`),
  canvasPeople: (id: string) => request<{ people: Person[] }>('GET', `/api/canvases/${encodeURIComponent(id)}/people`),

  trash: () => request<{ canvases: TrashedCanvas[]; projects: TrashedProject[] }>('GET', '/api/trash'),
  restoreProject: (id: string) => request<{ ok: true }>('POST', `/api/trash/projects/${encodeURIComponent(id)}/restore`, {}),
  purgeProject: (id: string) => request<void>('DELETE', `/api/trash/projects/${encodeURIComponent(id)}`),
  restoreFile: (id: string, name: string) => request<{ ok: true }>('POST', `/api/canvases/${encodeURIComponent(id)}/deleted-files/${encodeURIComponent(name)}/restore`, {}),
  restoreCanvas: (id: string) => request<{ ok: true }>('POST', `/api/trash/${encodeURIComponent(id)}/restore`, {}),
  purgeCanvas: (id: string) => request<void>('DELETE', `/api/trash/${encodeURIComponent(id)}`),
  deletedNotes: (id: string) => request<{ notes: DeletedNote[]; files: TrashedFile[] }>('GET', `/api/canvases/${encodeURIComponent(id)}/deleted`),
  restoreNote: (id: string, node: string) => request<{ ok: true }>('POST', `/api/canvases/${encodeURIComponent(id)}/deleted/${encodeURIComponent(node)}/restore`, {}),

  projects: () => request<{ projects: ProjectInfo[] }>('GET', '/api/projects'),
  createProject: (name: string) => request<ProjectInfo>('POST', '/api/projects', { name }),
  // A watching agent
  watch: () => request<{ subs: WatchSub[]; allowed: boolean }>('GET', '/api/watch'),
  saveWatch: (setup: WatchSetup) => request<{ sub: WatchSub }>('PUT', '/api/watch', setup),
  patchWatch: (id: string, patch: { paused?: boolean; mute?: string; unmute?: string }) => request<{ sub: WatchSub }>('PATCH', `/api/watch/${encodeURIComponent(id)}`, patch),
  stopWatch: (id: string) => request<void>('DELETE', `/api/watch/${encodeURIComponent(id)}`),
  reports: () => request<{ reports: AgentReport[]; unread: number }>('GET', '/api/reports'),
  readReports: (ids?: string[]) => request<{ ok: true }>('POST', '/api/reports/read', ids ? { ids } : {}),
  postReport: (id: string) => request<{ canvasId: string; nodeId: string; commentId: string }>('POST', `/api/reports/${encodeURIComponent(id)}/post`, { to: 'comment' }),
  canvasWatchers: (id: string) => request<{ watchers: string[] }>('GET', `/api/canvases/${encodeURIComponent(id)}/watchers`),
  deleteProject: (id: string) => request<void>('DELETE', `/api/projects/${id}`),

  /** Tracked notes and shapes (spec tracking): a project's, or every canvas you can open. */
  projectItems: (id: string, filter?: ItemFilter) => request<{ items: TrackedItem[] }>('GET', `/api/projects/${encodeURIComponent(id)}/items${filter ? `?filter=${filter}` : ''}`),
  canvasCode: (id: string) => request<CanvasCode>('GET', `/api/canvases/${encodeURIComponent(id)}/code`),
  /** Items on other canvases that this canvas's parents and blockers name (`nodes`), or whose parent is here. */
  canvasLinks: (id: string, nodes: string[]) => request<{ items: ItemElsewhere[] }>('GET', `/api/canvases/${encodeURIComponent(id)}/item-links?nodes=${nodes.map(encodeURIComponent).join(',')}`),
  /** Notes on other canvases (that you open yourself) linking to this canvas's notes. */
  /** A tracked note's or shape's facts, through the agent API (which takes a browser session too). */
  setItem: (canvasId: string, nodeId: string, key: string, patch: { state?: string | null; expectedState?: string; priority?: TrackPriority | null; milestones?: string[] | null }) =>
    request<unknown>('PATCH', `/api/v1/canvases/${encodeURIComponent(canvasId)}/notes/${encodeURIComponent(nodeId)}${key ? `/shapes/${encodeURIComponent(key)}` : ''}`, patch),
  agentEdits: (canvas: string, edit?: string) =>
    request<{ edits: AgentEdit[] }>('GET', `/api/canvases/${encodeURIComponent(canvas)}/agent-edits${edit ? '?edit=' + encodeURIComponent(edit) : ''}`),
  undoAgentEdit: (canvas: string, edit: string) =>
    request<{ ok: true }>('POST', `/api/canvases/${encodeURIComponent(canvas)}/agent-edits/${encodeURIComponent(edit)}/undo`, {}),
  canvasChanges: (id: string, since?: string) => request<CanvasChanges>('GET', `/api/canvases/${encodeURIComponent(id)}/changes${since ? `?since=${encodeURIComponent(since)}` : ''}`),
  badges: () => request<Badges>('GET', '/api/badges'),
  needsMe: () => request<{ items: NeedsMeItem[] }>('GET', '/api/needs-me'),
  myItems: (filter: ItemFilter) => request<{ items: TrackedItem[] }>('GET', `/api/items?filter=${filter}`),
  /** A project's milestones with their progress; `canEdit` for members and admins. */
  /** Issues from another tracker: a preview unless `dryRun` is false. */
  trackerImport: (projectId: string, body: TrackerInput & { dryRun?: boolean }) => request<TrackerPreview | TrackerResult>('POST', `/api/projects/${encodeURIComponent(projectId)}/tracker-import`, body),
  milestones: (projectId: string) => request<MilestoneList>('GET', `/api/projects/${encodeURIComponent(projectId)}/milestones`),
  closeMilestone: (projectId: string, id: string, moveTo?: string) =>
    request<MilestoneClose & { milestone: Milestone }>('POST', `/api/projects/${encodeURIComponent(projectId)}/milestones/${encodeURIComponent(id)}/close`, moveTo ? { moveTo } : {}),
  /** Into one of the project's canvases, as a file node there. */
  projectStats: (id: string) => request<ProjectStats>('GET', `/api/projects/${id}/stats`),
  reviewNotes: (id: string) => request<ProjectReviewNotes>('GET', `/api/projects/${encodeURIComponent(id)}/review-notes`),
  repoBoard: (id: string) => request<RepoBoard>('GET', `/api/projects/${id}/repo`),
  /** Tests the token against the repo's host, then links; the token never comes back. */
  linkRepo: (id: string, body: RepoLinkRequest) => request<RepoBoard>('PUT', `/api/projects/${id}/repo`, body),
  updateRepo: (id: string, body: { token?: string; hostToken?: boolean; preset?: RepoPreset }) => request<RepoBoard>('PATCH', `/api/projects/${id}/repo`, body),
  unlinkRepo: (id: string) => request<void>('DELETE', `/api/projects/${id}/repo`),
  refreshRepo: (id: string) => request<RepoBoard>('POST', `/api/projects/${id}/repo/refresh`),
  /** Write-back (G6): the link's own write token, apart from the read token; it never comes back. */
  setRepoWrite: (id: string, token: string) => request<RepoBoard>('PUT', `/api/projects/${id}/repo/write`, { token }),
  clearRepoWrite: (id: string) => request<void>('DELETE', `/api/projects/${id}/repo/write`),
  /** An item's issue and branch: the text to offer, and whether Lanka can write them. `shape`: `<diagram>:<id>`. */
  itemGit: (canvasId: string, nodeId: string, shape?: string) =>
    request<ItemGitDraft>('GET', `/api/canvases/${encodeURIComponent(canvasId)}/git?node=${encodeURIComponent(nodeId)}${shape ? `&shape=${encodeURIComponent(shape)}` : ''}`),
  createItemIssue: (canvasId: string, body: { node: string; shape?: string; title?: string; body?: string }) => request<IssueMade>('POST', `/api/canvases/${encodeURIComponent(canvasId)}/git/issue`, body),
  createItemBranch: (canvasId: string, body: { node: string; shape?: string; name?: string }) => request<BranchMade>('POST', `/api/canvases/${encodeURIComponent(canvasId)}/git/branch`, body),
  gitSettings: () => request<{ repos: RepoAdminRow[]; hosts: GitHostAdmin[] }>('GET', '/api/git'),
  /** The link dialog's host picker. */
  gitHosts: () => request<{ hosts: GitHostChoice[] }>('GET', '/api/git/hosts'),
  addGitHost: (body: GitHostRequest) => request<{ hosts: GitHostAdmin[] }>('POST', '/api/git/hosts', body),
  updateGitHost: (id: string, body: GitHostPatch) => request<{ hosts: GitHostAdmin[] }>('PATCH', `/api/git/hosts/${id}`, body),
  removeGitHost: (id: string) => request<void>('DELETE', `/api/git/hosts/${id}`),
  checkGitHost: (id: string) => request<GitHostCheck>('POST', `/api/git/hosts/${id}/check`),
  /** Chips: each key's item, or null when unknown. */
  repoRefs: (id: string, keys: string[]) => request<{ refs: Record<string, RepoRef | null> }>('GET', `/api/projects/${id}/repo/refs?keys=${keys.map(encodeURIComponent).join(',')}`),
  repoMentions: (id: string, key: string) => request<{ notes: RepoMention[] }>('GET', `/api/projects/${id}/repo/mentions?key=${encodeURIComponent(key)}`),

  /** `inline`: an image inside a note (no thumbnail). */
  uploadFile: (canvasId: string, nodeId: string, file: File, opts: { inline?: boolean } = {}) =>
    upload<StoredFile>(`/api/canvases/${canvasId}/files?node=${encodeURIComponent(nodeId)}${opts.inline ? '&inline=1' : ''}`, file),
  /** URL of a file inside a canvas folder. */
  // No `.` or `..` parts: the browser would fold them and leave the canvas's files
  fileUrl: (canvasId: string, path: string) => `/api/canvases/${encodeURIComponent(canvasId)}/raw/${path.split('/').filter((s) => s && s !== '.' && s !== '..').map(encodeURIComponent).join('/')}`,

  noteText: (canvasId: string, node: string) => request<{ title: string; text: string }>('GET', `${nodeUrl(canvasId, node)}/text`),
  noteEdits: (canvasId: string) => request<{ edits: Record<string, LastEdit> }>('GET', `/api/canvases/${encodeURIComponent(canvasId)}/edits`),
  history: (canvasId: string, node: string) => request<{ versions: VersionInfo[]; fields: FieldChange[] }>('GET', `${nodeUrl(canvasId, node)}/history`),
  version: (canvasId: string, node: string, seq: number) => request<NodeVersion>('GET', `${nodeUrl(canvasId, node)}/history/${seq}`),
  restore: (canvasId: string, node: string, seq: number) => request<{ ok: true }>('POST', `${nodeUrl(canvasId, node)}/restore`, { seq }),

  search: (q: string) => request<{ results: SearchHit[] }>('GET', `/api/search?q=${encodeURIComponent(q)}`),


  settings: () => request<EngineSettings>('GET', '/api/settings'),
  saveSettings: (patch: SettingsPatch) => request<EngineSettings>('PUT', '/api/settings', patch),
  ssh: (action?: SshAction) => request<SshStatus>(action ? 'POST' : 'GET', '/api/ssh', action),
  /** Settings → Accounts (the desktop app): `check` asks each host whether its session still holds. */
  accounts: (check = false) => request<HostAccountsInfo>('GET', `/api/accounts${check ? '?check=1' : ''}`),
  /** An account moved from v1: its email and password once, which registers this computer's key. */
  /** Signs in again with this computer's key: nothing to type. */
  accountSignIn: (id: string) => request<HostAccountInfo>('POST', `/api/accounts/${encodeURIComponent(id)}/sign-in`),
  deviceLink: (id: string) => request<DeviceLinkMade>('POST', `/api/accounts/${encodeURIComponent(id)}/device-link`),
  teamMembers: (id: string, team: string) => request<{ members: TeamMember[] }>('GET', `/api/accounts/${encodeURIComponent(id)}/teams/${encodeURIComponent(team)}/members`),
  accountDevices: (id: string) => request<{ devices: HostDevice[] }>('GET', `/api/accounts/${encodeURIComponent(id)}/devices`),
  revokeDevice: (id: string, device: string) => request<void>('DELETE', `/api/accounts/${encodeURIComponent(id)}/devices/${encodeURIComponent(device)}`),
  accountSignOut: (id: string) => request<HostAccountInfo>('POST', `/api/accounts/${encodeURIComponent(id)}/sign-out`),
  removeAccount: (id: string) => request<void>('DELETE', `/api/accounts/${encodeURIComponent(id)}`),
  syncStatus: () => request<SyncStatus>('GET', '/api/sync'),
  syncConflicts: () => request<{ conflicts: SyncConflict[] }>('GET', '/api/sync/conflicts'),
  resolveSyncConflict: (body: { id: string; revision: string; choices: ConflictChoice[] }) => request<{ ok: true }>('POST', '/api/sync/conflicts/resolve', body),
  /** Hosted projects (the desktop app): publish a local one, its host's members and invite links, and joining by a link. */
  publishProject: (id: string, host: string, team?: string) => request<{ ok: true }>('POST', `/api/projects/${encodeURIComponent(id)}/publish`, { host, ...(team ? { team } : {}) }),
  hostMembers: (id: string) => request<{ members: HostMember[] }>('GET', `/api/projects/${encodeURIComponent(id)}/host/members`),
  hostInvites: (id: string) => request<{ invites: HostInvite[] }>('GET', `/api/projects/${encodeURIComponent(id)}/host/invites`),
  makeHostInvite: (id: string, body: { role: 'editor' | 'viewer'; days?: number; uses?: number }) => request<HostInviteMade>('POST', `/api/projects/${encodeURIComponent(id)}/host/invites`, body),
  revokeHostInvite: (id: string, inviteId: string) => request<void>('DELETE', `/api/projects/${encodeURIComponent(id)}/host/invites/${encodeURIComponent(inviteId)}`),
  checkJoin: (host: string, token: string) => request<JoinCheck>('POST', '/api/join/check', { host, token }),
  passwordLogin: (host: string, email: string, password: string) => request<HostAccountInfo>('POST', '/api/accounts/password', { host, email, password }),
  join: (body: { host: string; token: string; password: string; name?: string; newPassword?: string }) => request<{ projectId?: string; name: string; role?: string; team?: string }>('POST', '/api/join', body),


  tokens: () => request<{ tokens: ApiToken[] }>('GET', '/api/tokens'),
  createToken: (name: string, opts: { days: number; readOnly: boolean }) => request<{ token: string; info: ApiToken }>('POST', '/api/tokens', { name, ...opts }),
  claudeSetup: () => request<ClaudeSetupInfo>('GET', '/api/claude/setup'),
  /** The solo desktop app: Claude Code on this computer. */
  claudeLocal: () => request<ClaudeLocalInfo>('GET', '/api/claude/local'),
  claudeLocalThinking: (thinking: AgentThinking) => request<{ thinking: AgentThinking }>('PUT', '/api/claude/local/thinking', { thinking }),
  aiClis: () => request<{ clis: AiCli[] }>('GET', '/api/ai/clis'),
  aiUsage: () => request<{ days: AiUsageDay[]; limits: AiUsageLimit[] }>('GET', '/api/ai/usage'),
  aiSetups: () => request<{ setups: Partial<Record<AiCli['id'], AiSetup>> }>('GET', '/api/ai/clis/setup'),
  aiSetup: (id: AiCli['id']) => request<AiSetup>('POST', `/api/ai/clis/${id}/setup`, {}),
  aiCancelSetup: (id: AiCli['id']) => request<{ ok: true }>('DELETE', `/api/ai/clis/${id}/setup`),
  aiSetupCode: (id: AiCli['id'], code: string) => request<{ ok: true }>('POST', `/api/ai/clis/${id}/setup/code`, { code }),
  aiCheck: (id: AiCli['id']) => request<{ auth: 'signed-in' | 'signed-out' | 'unknown' }>('POST', `/api/ai/clis/${id}/check`, {}),
  aiInstall: (id: AiCli['id']) => request<{ ok: true }>('POST', `/api/ai/clis/${id}/install`, {}),
  aiLogin: (id: AiCli['id']) => request<{ ok: true }>('POST', `/api/ai/clis/${id}/login`, {}),
  aiConnect: (id: AiCli['id']) => request<{ steps: string[] }>('POST', `/api/ai/clis/${id}/connect`, {}),
  aiDisconnect: (id: AiCli['id']) => request<{ steps: string[] }>('DELETE', `/api/ai/clis/${id}/connect`),
  aiSession: (id: AiCli['id']) => request<{ ok: true }>('POST', `/api/ai/clis/${id}/session`, {}),
  claudeLocalDesktop: () => request<{ ok: true }>('POST', '/api/claude/local/desktop'),
  codeFolders: () => request<{ folders: CodeFolderRow[] }>('GET', '/api/claude/local/folders'),
  setCodeFolder: (projectId: string, folder: string) => request<{ projectId: string; folder?: string }>('PUT', `/api/claude/local/folders/${encodeURIComponent(projectId)}`, { folder }),
  forgetCodeFolder: (projectId: string) => request<{ projectId: string; folder?: string }>('DELETE', `/api/claude/local/folders/${encodeURIComponent(projectId)}`),
  claudeLocalImplement: (body: { canvasId: string; node: string; shape?: string; words?: string }) => request<{ ok: true }>('POST', '/api/claude/local/implement', body),
  implementBrief: (canvasId: string, body: { node: string; shape?: string; words?: string }) => request<ImplementBrief>('POST', `/api/canvases/${encodeURIComponent(canvasId)}/implement`, body),
  revokeToken: (id: string) => request<void>('DELETE', `/api/tokens/${encodeURIComponent(id)}`),

  issue: (folder: string) => request<IssueDetail>('GET', `/api/issues/${encodeURIComponent(folder)}`),
  /** Resolves with the server's verdict, including "still broken" (400/409). */
  fixIssue: async (folder: string, text: string): Promise<IssueFix> => {
    const res = await fetch(`/api/issues/${encodeURIComponent(folder)}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }) });
    const body = (await res.json().catch(() => ({}))) as Partial<IssueFix> & { error?: string };
    if (res.ok || body.ok === false) return body as IssueFix;
    throw new ApiError(body.error ?? `Save failed: ${res.status}`, res.status);
  },
};
