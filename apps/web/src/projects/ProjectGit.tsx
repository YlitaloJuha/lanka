// A project's Git board: commits, pull or merge requests, CI runs, releases and branches of its linked repository, in
// its host's words (`link.words`), on the project page (`/p/<id>/git`). Data from `useRepoBoard`; owners link a repository in `RepoLinkDialog` and add a write token
// (issues and branches from items, G6) in `RepoWriteDialog`.

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Copy, ExternalLink, FileText, GitBranch, KeyRound, Link2, RefreshCw, Unlink, X } from 'lucide-react';
import { MIXED_WORDS, wordsOf, type CiState, type ProjectInfo, type GitHostKind, type GitWords, type RepoBoard, type RepoCommit, type RepoMention, type RepoPull, type RepoRelease, type RepoRun, type RepoBranch } from '@lanka/core';
import { api } from '../api.ts';
import { canvasPath, navigate } from '../router.ts';
import { announce } from '../ui/announce.ts';
import { askConfirm } from '../ui/confirm.tsx';
import { copyText } from '../ui/CopyButton.tsx';
import { formatDate, formatDateTime, relativeTime } from '../ui/dates.ts';
import { DataTable, type Column } from '../ui/DataTable.tsx';
import { PageHeader, SplitButton, type MenuItem } from '../ui/PageHeader.tsx';
import { SpecRules } from '../agents/SpecRules.tsx';
import { CodeFolder } from './CodeFolder.tsx';
import { PersonAvatar } from '../ui/PersonAvatar.tsx';
import { Pill, type Tone } from '../ui/Pill.tsx';
import { Facts, Summary } from '../ui/Summary.tsx';
import { Tabs } from '../ui/Tabs.tsx';
import { RepoLinkDialog } from './RepoLinkDialog.tsx';
import { RepoWriteDialog, WRITE_HELP } from './RepoWriteDialog.tsx';
import { useRepoBoard } from './useRepoBoard.ts';
import './git.css';
import { Loading } from '../ui/Throbber.tsx';
import { Detail as Tip, DetailCard, When } from '../ui/Detail.tsx';

type View = 'log' | 'pulls' | 'actions' | 'releases' | 'branches';
type Picked = { kind: 'commit'; sha: string } | { kind: 'pull'; number: number } | { kind: 'run'; id: number };

const CI: Record<CiState, { tone: Tone; text: string }> = {
  success: { tone: 'ok', text: 'Passed' },
  failure: { tone: 'error', text: 'Failed' },
  pending: { tone: 'running', text: 'Running' },
  none: { tone: 'neutral', text: 'No CI' },
};

export const ciLabel = (ci: CiState) => CI[ci].text;

function runState(r: Pick<RepoRun, 'status' | 'conclusion'>): { tone: Tone; text: string } {
  if (r.status === 'queued' || r.status === 'waiting' || r.status === 'requested' || r.status === 'pending') return { tone: 'running', text: 'Queued' };
  if (r.status !== 'completed') return { tone: 'running', text: 'Running' };
  switch (r.conclusion) {
    case 'success':
      return { tone: 'ok', text: 'Passed' };
    case 'failure':
    case 'timed_out':
    case 'startup_failure':
      return { tone: 'error', text: 'Failed' };
    case 'action_required':
      return { tone: 'warn', text: 'Needs approval' };
    case 'cancelled':
      return { tone: 'neutral', text: 'Cancelled' };
    case 'skipped':
      return { tone: 'neutral', text: 'Skipped' };
    default:
      return { tone: 'neutral', text: r.conclusion ?? 'Done' };
  }
}

const short = (sha: string) => sha.slice(0, 7);
const duration = (r: RepoRun) => {
  if (r.status !== 'completed') return '—';
  const s = Math.max(0, Math.round((Date.parse(r.updatedAt) - Date.parse(r.startedAt)) / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
};
const PULL_STATE: Record<RepoPull['state'], { tone: Tone; text: string }> = { open: { tone: 'info', text: 'Open' }, merged: { tone: 'ok', text: 'Merged' }, closed: { tone: 'neutral', text: 'Closed' } };
const PULL_WORDS: Record<RepoPull['state'] | 'draft', (request: string) => string> = {
  open: (r) => `The ${r.toLowerCase()} waits for review and merging`,
  draft: () => 'Work in progress: not ready for review yet',
  merged: () => 'Its changes are in the base branch',
  closed: () => 'Closed without merging',
};
const CI_WORDS: Record<CiState, string> = {
  success: 'Every check on its newest commit passed',
  failure: 'A check on its newest commit failed',
  pending: 'Checks on its newest commit are still running',
  none: 'No checks ran on its newest commit',
};

function Author({ name, personId }: { name: string; personId?: string }) {
  return (
    <span className="git-author">
      {personId && <PersonAvatar id={personId} name={name} size={18} />}
      {name}
    </span>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** The permissions a token needs, in a host's own names (each provider brings its own). */
const PERMISSIONS: Partial<Record<GitHostKind, { contents: string; pulls: string; runs: string }>> = {
  github: { contents: 'Contents: read', pulls: 'Pull requests: read', runs: 'Actions: read' },
  gitlab: { contents: 'read_repository', pulls: 'read_api', runs: 'read_api' },
  gitea: { contents: 'read:repository', pulls: 'read:repository', runs: 'read:repository' },
  forgejo: { contents: 'read:repository', pulls: 'read:repository', runs: 'read:repository' },
};

const copy = async (text: string, what: string) => announce((await copyText(text)) ? `${what} copied` : `Couldn't copy the ${what.toLowerCase()}`);
const open = (url: string) => window.open(url, '_blank', 'noopener,noreferrer');
const linkItems = (w: GitWords, url: string, sha?: string): MenuItem[] => [
  { label: `Open on ${w.host}`, icon: <ExternalLink size={14} />, onClick: () => open(url) },
  { label: 'Copy link', icon: <Link2 size={14} />, onClick: () => void copy(url, 'Link') },
  ...(sha ? [{ label: 'Copy SHA', icon: <Copy size={14} />, onClick: () => void copy(sha, 'SHA') }] : []),
];

/** Where the log's commits came from, in a line the board shows under it. */
const sourceNote = (b: RepoBoard, w: GitWords) => {
  if (!b.link || b.link.feeds.commits) return undefined;
  const perm = PERMISSIONS[b.link.host?.kind ?? 'github'];
  return `Commits come from CI runs, ${w.requests} and pushes. ${perm ? `Add ${perm.contents} to the token for the full log.` : 'A token that reads code gives the full log.'}`;
};

/** The empty page's steps for GitHub's fine-grained token, the one Link repository asks for. */
function TokenGuide({ owner }: { owner: boolean }) {
  return (
    <section className="git-guide" aria-labelledby="git-guide-title">
      <h3 id="git-guide-title">The token to make</h3>
      <p className="muted">
        {owner ? 'A public repository needs no token. For a private one, make' : 'A project owner links the repository. For a private one they need'} a <b>fine-grained personal access token</b> on GitHub.
        {owner && " Link repository opens GitHub's form already filled in. On GitLab, Gitea or Forgejo, pick the host there: it shows that host's token steps."}
      </p>
      <ol>
        <li>
          On GitHub: <b>Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token</b>.
        </li>
        <li>
          <b>Resource owner:</b> the repository's owner. <b>Repository access:</b> Only select repositories, and pick this one.
        </li>
        <li>
          <b>Repository permissions</b>, all <b>Read-only</b>: Actions, Commit statuses, Issues and Pull requests. Add Contents for the full commit log, releases and branches. Metadata comes with them.
        </li>
        <li>
          <b>Expiration:</b> 90 days is fine. Lanka warns two weeks before it ends.
        </li>
      </ol>
      <p className="muted small">This token only reads: never give it write permissions or a classic token. To open issues and start branches from items, an owner later adds a separate write token.</p>
    </section>
  );
}

function Banner({ board, now, onToken }: { board: RepoBoard; now: number; onToken?(): void }) {
  const l = board.link!;
  const soon = l.tokenExpiresAt && Date.parse(l.tokenExpiresAt) - now < 14 * 86_400_000;
  if (l.status === 'ok' || l.status === 'syncing') {
    if (!soon) return null;
    return (
      <div className="git-banner is-warn" role="status">
        <span>The token expires {formatDate(l.tokenExpiresAt!)}.</span>
        {onToken && (
          <button className="btn small" onClick={onToken}>
            Paste a new token
          </button>
        )}
      </div>
    );
  }
  const tone = l.status === 'auth' || l.status === 'gone' ? 'is-error' : 'is-warn';
  return (
    <div className={`git-banner ${tone}`} role="alert">
      <span>
        {l.message ?? `${wordsOf(l).host} did not answer.`}
        {l.syncedAt && <span className="muted"> Last synced {relativeTime(l.syncedAt)}.</span>}
      </span>
      {onToken && l.status === 'auth' && (
        <button className="btn small" onClick={onToken}>
          Paste a new token
        </button>
      )}
    </div>
  );
}

// --- The detail pane ---

/** Notes on this project's canvases that link to the item (Git chips). */
function Mentions({ projectId, refKey, host }: { projectId: string; refKey: string; host: string }) {
  const [notes, setNotes] = useState<RepoMention[]>();
  useEffect(() => {
    let live = true;
    setNotes(undefined);
    api.repoMentions(projectId, refKey).then(
      (r) => live && setNotes(r.notes),
      () => live && setNotes([]),
    );
    return () => {
      live = false;
    };
  }, [projectId, refKey]);
  return (
    <section className="git-mentions" aria-label="Mentioned in">
      <h4>Mentioned in</h4>
      {!notes ? (
        <p className="muted small">Looking…</p>
      ) : notes.length === 0 ? (
        <p className="muted small">No notes link here yet. Paste its {host} link into a note.</p>
      ) : (
        <ul>
          {notes.map((n) => (
            <li key={`${n.canvasId}:${n.nodeId}`}>
              <button className="git-open" onClick={() => navigate(canvasPath(n.canvasId, n.nodeId))}>
                <FileText size={12} aria-hidden /> {n.canvasTitle} → {n.title || 'Untitled note'}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Detail({ board, picked, projectId, onClose }: { board: RepoBoard; picked: Picked; projectId: string; onClose(): void }) {
  const w = wordsOf(board.link!);
  const runsOf = (sha: string) => board.runs.filter((r) => r.sha === sha);
  let head: ReactNode;
  let body: ReactNode = null;
  let url = '';
  let sha: string | undefined;
  if (picked.kind === 'commit') {
    const c = board.commits.find((x) => x.sha === picked.sha);
    if (!c) return null;
    url = c.url;
    sha = c.sha;
    head = (
      <>
        <h3>
          <code>{short(c.sha)}</code> {c.title}
        </h3>
        <p className="muted small">
          {c.author} · {formatDateTime(c.at)}
          {c.branch ? ` · ${c.branch}` : ''}
        </p>
      </>
    );
    body = (
      <>
        {c.body && <p className="git-body">{c.body}</p>}
        <Checks runs={runsOf(c.sha)} />
        {board.pulls
          .filter((p) => p.headSha === c.sha)
          .map((p) => (
            <p key={p.number} className="small">
              {w.requestShort} {w.requestMark}
              {p.number} {p.title} <Pill tone={PULL_STATE[p.state].tone}>{PULL_STATE[p.state].text}</Pill>
            </p>
          ))}
      </>
    );
  } else if (picked.kind === 'pull') {
    const p = board.pulls.find((x) => x.number === picked.number);
    if (!p) return null;
    url = p.url;
    sha = p.headSha;
    head = (
      <>
        <h3>
          {w.requestMark}
          {p.number} {p.title}
        </h3>
        <p className="muted small">
          {p.author} · {p.head} → {p.base} · updated <When at={p.updatedAt} what="Updated" />
        </p>
      </>
    );
    body = (
      <>
        <p>
          <Pill tone={PULL_STATE[p.state].tone}>{p.draft && p.state === 'open' ? 'Draft' : PULL_STATE[p.state].text}</Pill>
        </p>
        <Checks runs={runsOf(p.headSha)} />
      </>
    );
  } else {
    const r = board.runs.find((x) => x.id === picked.id);
    if (!r) return null;
    url = r.url;
    sha = r.sha;
    const s = runState(r);
    head = (
      <>
        <h3>
          {r.name}: {r.title}
        </h3>
        <p className="muted small">
          {r.branch} · {r.event} · {r.actor} · started <When at={r.startedAt} what="Started" />
        </p>
      </>
    );
    body = (
      <p>
        <Pill tone={s.tone}>{s.text}</Pill> <span className="muted small">{duration(r)}</span>
      </p>
    );
  }
  return (
    <aside className="git-detail" aria-label="Details">
      <button className="icon git-detail-close" title="Close details" aria-label="Close details" onClick={onClose}>
        <X size={14} />
      </button>
      {head}
      {body}
      {picked.kind !== 'run' && <Mentions projectId={projectId} refKey={picked.kind === 'commit' ? `commit:${picked.sha}` : `pull:${picked.number}`} host={w.host} />}
      <div className="git-detail-actions">
        <button className="btn small" onClick={() => open(url)}>
          <ExternalLink size={13} /> Open on {w.host}
        </button>
        <button className="btn small" onClick={() => void copy(url, 'Link')}>
          Copy link
        </button>
        {sha && (
          <button className="btn small" onClick={() => void copy(sha, 'SHA')}>
            Copy SHA
          </button>
        )}
      </div>
    </aside>
  );
}

function Checks({ runs }: { runs: RepoRun[] }) {
  if (!runs.length) return <p className="muted small">No CI runs for this commit.</p>;
  return (
    <ul className="git-checks" aria-label="CI runs">
      {runs.map((r) => {
        const s = runState(r);
        return (
          <li key={r.id}>
            <Pill tone={s.tone}>{s.text}</Pill>
            <a href={r.url} target="_blank" rel="noreferrer">
              {r.name}
            </a>
            <span className="muted small">{duration(r)}</span>
          </li>
        );
      })}
    </ul>
  );
}

// --- Tables (page) ---

function useColumns(pick: (p: Picked) => void, w: GitWords) {
  return useMemo(() => {
    const log: Column<RepoCommit>[] = [
      { id: 'ci', label: 'CI', render: (c) => <Pill tone={CI[c.ci].tone}>{CI[c.ci].text}</Pill> },
      { id: 'sha', label: 'Commit', mono: true, render: (c) => short(c.sha) },
      {
        id: 'title',
        label: 'Message',
        render: (c) => (
          <button className="git-open" onClick={() => pick({ kind: 'commit', sha: c.sha })}>
            {c.title}
            {c.source === 'push' && <span className="muted"> · no message (push)</span>}
          </button>
        ),
      },
      { id: 'author', label: 'Author', render: (c) => <Author name={c.author} personId={c.personId} /> },
      { id: 'at', label: 'When', sort: (a, b) => Date.parse(a.at) - Date.parse(b.at), render: (c) => <When at={c.at} /> },
    ];
    const pulls: Column<RepoPull>[] = [
      { id: 'number', label: w.requestShort, mono: true, sort: (a, b) => a.number - b.number, render: (p) => `${w.requestMark}${p.number}` },
      {
        id: 'title',
        label: 'Title',
        render: (p) => (
          <button className="git-open" onClick={() => pick({ kind: 'pull', number: p.number })}>
            {p.title}
          </button>
        ),
      },
      {
        id: 'state',
        label: 'State',
        render: (p) => {
          const text = p.draft && p.state === 'open' ? 'Draft' : PULL_STATE[p.state].text;
          return (
            <Tip tabbable tip={<DetailCard title={text} sub={PULL_WORDS[p.draft && p.state === 'open' ? 'draft' : p.state](w.request)} />}>
              <Pill tone={PULL_STATE[p.state].tone}>{text}</Pill>
            </Tip>
          );
        },
      },
      {
        id: 'ci',
        label: 'CI',
        render: (p) => (
          <Tip tabbable tip={<DetailCard title={`CI: ${CI[p.ci].text.toLowerCase()}`} sub={CI_WORDS[p.ci]} />}>
            <Pill tone={CI[p.ci].tone}>{CI[p.ci].text}</Pill>
          </Tip>
        ),
      },
      { id: 'author', label: 'Author', render: (p) => <Author name={p.author} /> },
      {
        id: 'branch',
        label: 'Branch',
        mono: true,
        render: (p) => (
          <Tip tabbable tip={<DetailCard icon={<GitBranch size={13} aria-hidden />} title={p.head} sub={`Merges into ${p.base}`} />}>
            {`${p.head} → ${p.base}`}
          </Tip>
        ),
      },
      { id: 'updated', label: 'Updated', sort: (a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt), render: (p) => <When at={p.updatedAt} /> },
    ];
    const runs: Column<RepoRun>[] = [
      {
        id: 'state',
        label: 'Status',
        render: (r) => {
          const s = runState(r);
          return (
            <Tip tabbable tip={<DetailCard title={s.text} sub={`${r.name} on ${r.branch}, started by ${r.event}${r.actor ? ` (${r.actor})` : ''}`} rows={[['Started', formatDateTime(r.startedAt)]]} />}>
              <Pill tone={s.tone}>{s.text}</Pill>
            </Tip>
          );
        },
      },
      { id: 'name', label: 'Workflow', render: (r) => r.name },
      {
        id: 'title',
        label: 'Commit',
        render: (r) => (
          <button className="git-open" onClick={() => pick({ kind: 'run', id: r.id })}>
            {r.title}
          </button>
        ),
      },
      { id: 'branch', label: 'Branch', mono: true, render: (r) => r.branch },
      { id: 'event', label: 'Event', render: (r) => r.event },
      { id: 'started', label: 'Started', sort: (a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt), render: (r) => <When at={r.startedAt} /> },
      { id: 'took', label: 'Took', align: 'end', mono: true, render: duration },
    ];
    const releases: Column<RepoRelease>[] = [
      { id: 'tag', label: 'Tag', mono: true, render: (r) => r.tag },
      { id: 'name', label: 'Name', render: (r) => r.name ?? '—' },
      { id: 'at', label: 'Published', render: (r) => <When at={r.at} /> },
      { id: 'pre', label: '', render: (r) => (r.prerelease ? <Pill tone="warn">Pre-release</Pill> : null) },
    ];
    const branches: Column<RepoBranch>[] = [
      { id: 'name', label: 'Branch', mono: true, sort: (a, b) => a.name.localeCompare(b.name), render: (b) => b.name },
      { id: 'sha', label: 'Commit', mono: true, render: (b) => <Tip tabbable tip={<DetailCard title="Its newest commit" sub={b.sha} />}>{short(b.sha)}</Tip> },
      {
        id: 'protected',
        label: 'Protected',
        render: (b) =>
          b.protected ? (
            <Tip tabbable tip={<DetailCard title="Protected" sub="The host limits pushes to it: changes come through reviewed requests" />}>
              <Pill tone="info">Protected</Pill>
            </Tip>
          ) : (
            '—'
          ),
      },
    ];
    return { log, pulls, runs, releases, branches };
  }, [pick, w]);
}

// --- The view ---

export function ProjectGit({
  projectId,
  projectName,
  canManage,
  project,
}: {
  projectId: string;
  projectName: string;
  canManage: boolean;
  /** The page shows the coding rules for the repo (P1b) and whether items are done on merge. */
  project?: ProjectInfo;
}) {
  const { board, at, setBoard, error, busy, refresh } = useRepoBoard(projectId);
  const [view, setView] = useState<View>('log');
  const [picked, setPicked] = useState<Picked>();
  const [dialog, setDialog] = useState<'link' | 'token' | 'write'>();
  const w = useMemo(() => (board?.link ? wordsOf(board.link) : MIXED_WORDS), [board?.link]);
  const columns = useColumns(setPicked, w);

  const dialogEl =
    dialog === 'write' && board?.link ? (
      <RepoWriteDialog
        projectId={projectId}
        link={board.link}
        onClose={() => setDialog(undefined)}
        onSaved={(b) => {
          setBoard(b ?? { ...board, link: { ...board.link!, write: undefined } });
          setDialog(undefined);
        }}
      />
    ) : (
      dialog &&
      board && (
    <RepoLinkDialog
      projectId={projectId}
      projectName={projectName}
      current={dialog === 'token' && board.link ? board.link : undefined}
      onClose={() => setDialog(undefined)}
      onLinked={(b) => {
        setBoard(b);
        setDialog(undefined);
      }}
    />
      )
    );
  const unlink = async () => {
    const l = board?.link;
    const text = l?.hostToken
      ? `Unlink ${l.repo}? Lanka forgets the board. The host's token stays for other projects.`
      : `Unlink ${l?.repo}? Lanka forgets its token and the board. The token itself stays on ${w.host} until you delete it there.`;
    if (!board || !l || !(await askConfirm(text, { ok: 'Unlink', danger: true }))) return;
    await api.unlinkRepo(projectId);
    setPicked(undefined);
    setBoard({ ...board, link: null, commits: [], pulls: [], runs: [], releases: [], ci: 'none' });
    announce('Repository unlinked');
  };

  if (!board) return <p className="muted pp-empty">{error ?? <Loading label="Reading…" />}</p>;

  const l = board.link;
  if (!l) {
    const text = canManage ? `Link a Git repository to see its commits, ${MIXED_WORDS.requests} and CI here.` : 'No repository linked. A project owner can link one.';
    return (
      <div className="pp-scroll">
        <div className="hosting-inner is-wide git-page">
          <PageHeader
            level={2}
            title="Git"
            subtitle={text}
            action={
              canManage ? (
                <button className="btn primary" onClick={() => setDialog('link')}>
                  <GitBranch size={14} /> Link repository
                </button>
              ) : undefined
            }
          />
          <TokenGuide owner={canManage} />
          <CodeFolder projectId={projectId} />
          {dialogEl}
        </div>
      </div>
    );
  }

  const openPulls = board.pulls.filter((p) => p.state === 'open');
  const week = board.commits.filter((c) => at - Date.parse(c.at) < 7 * 86_400_000).length;
  const latest = board.releases[0];
  const note = sourceNote(board, w);
  const perm = PERMISSIONS[l.host?.kind ?? 'github'];
  const ci = CI[board.ci];
  const ownerItems: MenuItem[] = [
    ...linkItems(w, l.url),
    ...(canManage
      ? [
          { label: l.hostToken ? 'Change the token…' : l.auth === 'token' ? 'Paste a new token…' : 'Add a token…', icon: <Link2 size={14} />, onClick: () => setDialog('token') },
          ...(WRITE_HELP[l.host?.kind ?? 'github'] ? [{ label: l.write ? 'Write access…' : 'Allow issues and branches…', icon: <KeyRound size={14} />, onClick: () => setDialog('write') }] : []),
          { label: 'Unlink', icon: <Unlink size={14} />, danger: true, onClick: () => void unlink() },
        ]
      : []),
  ];


  const tabs: { id: View; label: string; count?: number }[] = [
    { id: 'log', label: 'Log', count: board.commits.length },
    { id: 'pulls', label: cap(w.requests), count: openPulls.length },
    { id: 'actions', label: w.ci, count: board.runs.filter((r) => r.status !== 'completed').length },
    { id: 'releases', label: l.feeds.releases ? w.releases : 'Tags', count: board.releases.length },
    ...(board.branches ? [{ id: 'branches' as const, label: 'Branches', count: board.branches.length }] : []),
  ];
  const reads = [l.feeds.runs && w.ci, l.feeds.pulls && w.requests, l.feeds.issues && 'issues', l.feeds.statuses && 'commit statuses', l.feeds.commits && 'commits', l.feeds.releases ? 'releases' : l.feeds.tags && 'tags', l.feeds.branches && 'branches'].filter(Boolean).join(', ');

  return (
    <div className="pp-scroll">
      <div className="hosting-inner is-wide git-page">
        <PageHeader
          level={2}
          title="Git"
          subtitle={
            <>
              <a href={l.url} target="_blank" rel="noreferrer">
                {l.repo}
              </a>{' '}
              · {l.branch} · <Pill tone={ci.tone}>{`CI ${ci.text.toLowerCase()}`}</Pill> · {l.syncedAt ? `synced ${relativeTime(l.syncedAt)}` : 'not synced yet'}
            </>
          }
          action={
            <SplitButton
              label={busy ? 'Refreshing…' : 'Refresh'}
              icon={<RefreshCw size={14} />}
              onClick={() => void refresh()}
              menuLabel="More for this repository"
              items={ownerItems}
            />
          }
        >
          <Tabs<View> label="Git views" value={view} onChange={(v) => (setView(v), setPicked(undefined))} items={tabs} />
        </PageHeader>
        <Banner board={board} now={at} onToken={canManage ? () => setDialog('token') : undefined} />
        <Summary value={openPulls.length} label={`Open ${w.requests}`} note={openPulls.filter((p) => p.draft).length ? `${openPulls.filter((p) => p.draft).length} drafts` : undefined}>
          <Facts
            items={[
              { label: `CI on ${l.branch}`, value: <Pill tone={ci.tone}>{ci.text}</Pill>, note: board.head ? short(board.head) : undefined },
              { label: l.feeds.releases ? 'Latest release' : 'Latest tag', value: latest ? latest.tag : '—', note: latest?.at ? relativeTime(latest.at) : undefined },
              { label: 'Commits', value: week, note: 'last 7 days', title: l.feeds.commits ? undefined : `Seen in CI runs, ${w.requestShort}s and pushes` },
            ]}
          />
        </Summary>
        <div className={`git-split ${picked ? 'has-detail' : ''}`}>
          {view === 'log' && (
            <DataTable
              label="Commits"
              rows={board.commits}
              columns={columns.log}
              rowKey={(c) => c.sha}
              active={picked?.kind === 'commit' ? picked.sha : undefined}
              menu={(c) => linkItems(w, c.url, c.sha)}
              menuLabel={(c) => `Actions for ${short(c.sha)}`}
              empty="No commits seen yet."
            />
          )}
          {view === 'pulls' && (
            <DataTable
              label={cap(w.requests)}
              rows={board.pulls}
              columns={columns.pulls}
              rowKey={(p) => String(p.number)}
              active={picked?.kind === 'pull' ? String(picked.number) : undefined}
              menu={(p) => linkItems(w, p.url, p.headSha)}
              menuLabel={(p) => `Actions for ${w.requestMark}${p.number}`}
              empty={l.feeds.pulls ? `No ${w.requests}.` : `The token can’t read ${w.requests}${perm ? ` (${perm.pulls})` : ''}.`}
            />
          )}
          {view === 'actions' && (
            <DataTable
              label={`${w.ci} runs`}
              rows={board.runs}
              columns={columns.runs}
              rowKey={(r) => String(r.id)}
              active={picked?.kind === 'run' ? String(picked.id) : undefined}
              menu={(r) => linkItems(w, r.url, r.sha)}
              menuLabel={(r) => `Actions for ${w.ciRun} ${r.id}`}
              empty={l.feeds.runs ? `No ${w.ci} runs.` : `The token can’t read ${w.ci}${perm ? ` (${perm.runs})` : ''}.`}
            />
          )}
          {view === 'releases' && <DataTable label="Releases" rows={board.releases} columns={columns.releases} rowKey={(r) => r.tag} menu={(r) => linkItems(w, r.url)} empty="No releases or tags yet." />}
          {view === 'branches' && board.branches && <DataTable label="Branches" rows={board.branches} columns={columns.branches} rowKey={(b) => b.name} empty="No branches." />}
          {picked && <Detail board={board} picked={picked} projectId={projectId} onClose={() => setPicked(undefined)} />}
        </div>
        {project && (
          <section className="git-spec" aria-label="Specs while coding">
            <h3>Specs while coding</h3>
            <p className="small">
              {project.autoDone
                ? `Items are marked done when a ${w.request} linked to them merges.`
                : `Items stay as people and agents set them; Lanka flags a merged ${w.request} whose item isn't done.`}{' '}
              {canManage && 'Change it in the project’s settings.'}
            </p>
            <SpecRules project={project} address={location.origin} />
          </section>
        )}
        <CodeFolder projectId={projectId} />
        <footer className="git-foot small">
          {note && view === 'log' && <p>{note}</p>}
          <p className="muted">
            Lanka reads {reads || 'nothing yet'}
            {l.missing.length ? `; the token lacks ${l.missing.join(', ')}` : ''}. Linked by {l.linkedBy.name} {formatDate(l.linkedAt)}
            {l.hostToken ? `, with ${w.host}’s host-wide token` : l.auth === 'token' ? (l.tokenExpiresAt ? `, token until ${formatDate(l.tokenExpiresAt)}` : ', token without an end date') : ', no token (public repository)'}.
            {l.budget && ` ${w.host}: ${l.budget.used} of ${l.budget.limit} requests used this hour${l.auth === 'none' ? ' by this server’s address' : ''}.`}
          </p>
          <p className="muted">
            {l.write
              ? `Write token from ${l.write.by.name} ${formatDate(l.write.at)}${l.write.expiresAt ? `, until ${formatDate(l.write.expiresAt)}` : ''}: people who edit this project's canvases can open issues and start branches from items${l.write.missing.length ? `; ${w.host} refused it for lack of ${l.write.missing.join(', ')}` : ''}.`
              : `Lanka writes nothing to ${l.repo}${canManage && WRITE_HELP[l.host?.kind ?? 'github'] ? ': add a write token under ⋯ to open issues and start branches from items' : ''}.`}
          </p>
        </footer>
        {dialogEl}
      </div>
    </div>
  );
}
