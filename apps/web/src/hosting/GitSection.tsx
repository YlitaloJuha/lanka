// Settings → Git: the Git hosts Lanka knows (any kind, added here or by linking a repository, each with a certificate check)
// and every project's linked repository: its host, state, who linked it, when its token ends, how much of the host's
// allowance it used. Tokens never reach the browser.

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { CircleCheck, ExternalLink, Pencil, Plus, RefreshCw, ShieldCheck, Trash2, TriangleAlert, Unlink } from 'lucide-react';
import { GIT_KIND_LABELS, gitWords, type GitHostAdmin, type GitHostCheck, type GitHostRequest, type RepoAdminRow } from '@lanka/core';
import { api } from '../api.ts';
import { projectPath, navigate } from '../router.ts';
import { announce } from '../ui/announce.ts';
import { askConfirm } from '../ui/confirm.tsx';
import { formatDate, relativeTime } from '../ui/dates.ts';
import { DataTable, type Column } from '../ui/DataTable.tsx';
import { Field } from '../ui/Field.tsx';
import { HostPicker, newPick } from './GitHostPicker.tsx';
import { Modal } from '../ui/Modal.tsx';
import { PageHeader, SplitButton, type Crumb } from '../ui/PageHeader.tsx';
import { Pill, type Tone } from '../ui/Pill.tsx';
import { Facts, Summary } from '../ui/Summary.tsx';
import '../projects/git.css';
import { Loading } from '../ui/Throbber.tsx';

const hostName = (r: RepoAdminRow) => r.host?.name ?? 'GitHub';

const STATUS: Record<RepoAdminRow['status'], { tone: Tone; text: (r: RepoAdminRow) => string }> = {
  ok: { tone: 'ok', text: () => 'Working' },
  syncing: { tone: 'running', text: () => 'Syncing' },
  auth: { tone: 'error', text: () => 'Token refused' },
  gone: { tone: 'error', text: () => 'Not found' },
  limited: { tone: 'warn', text: () => 'Rate-limited' },
  error: { tone: 'warn', text: (r) => `${hostName(r)} not answering` },
};
const SOON = 14 * 86_400_000;
const bare = (url: string) => url.replace(/^https?:\/\//, '');

const linkColumns: Column<RepoAdminRow>[] = [
  { id: 'project', label: 'Project', sort: (a, b) => a.projectName.localeCompare(b.projectName), render: (r) => r.projectName },
  {
    id: 'repo',
    label: 'Repository',
    sort: (a, b) => a.repo.localeCompare(b.repo),
    render: (r) => (
      <>
        <code>{r.repo}</code>
        {r.auth === 'none' && <span className="muted small"> · public, no token</span>}
      </>
    ),
  },
  { id: 'host', label: 'Host', sort: (a, b) => hostName(a).localeCompare(hostName(b)), render: hostName },
  { id: 'status', label: 'Status', render: (r) => <Pill tone={STATUS[r.status].tone} title={r.message}>{STATUS[r.status].text(r)}</Pill> },
  { id: 'by', label: 'Linked by', render: (r) => r.linkedBy },
  {
    id: 'expires',
    label: 'Token ends',
    info: 'From hosts that send it with each answer (GitHub does, for fine-grained tokens).',
    render: (r) => (r.hostToken ? 'Host’s token' : r.auth === 'none' ? '—' : r.tokenExpiresAt ? formatDate(r.tokenExpiresAt) : 'No end date'),
  },
  {
    id: 'budget',
    label: 'Requests',
    info: 'Requests the host counted this hour. GitHub allows a token 5,000 (60 per server address without one); unchanged answers are free with a token.',
    align: 'end',
    mono: true,
    render: (r) => (r.budget ? `${r.budget.used} / ${r.budget.limit}` : '—'),
  },
  { id: 'synced', label: 'Synced', render: (r) => (r.syncedAt ? relativeTime(r.syncedAt) : '—') },
];

function certPill(h: GitHostAdmin, check: GitHostCheck | 'checking' | undefined) {
  if (check === 'checking') return <Pill tone="running">Checking</Pill>;
  if (!check) return <Pill tone="neutral">Not checked</Pill>;
  if (check.trusted) return <Pill tone={check.ok ? 'ok' : 'warn'} title={check.message}>{check.ok ? 'Trusted' : 'Not answering'}</Pill>;
  return (
    <Pill tone="error" title={check.message}>
      {check.trusted === false ? 'Not trusted' : 'Unreachable'}
    </Pill>
  );
}

// --- Adding and changing a host ---

const API_DEFAULT: Partial<Record<GitHostRequest['kind'], string>> = { gitlab: '/api/v4', gitea: '/api/v1', forgejo: '/api/v1', github: '/api/v3' };

function HostDialog({ host, onClose, onSaved }: { host?: GitHostAdmin; onClose(): void; onSaved(hosts: GitHostAdmin[]): void }) {
  const [pick, setPick] = useState(newPick());
  const kind: GitHostRequest['kind'] = host ? host.kind : pick.kind;
  const webBase = host ? host.webBase : pick.webBase;
  const [name, setName] = useState(host?.name ?? '');
  const [apiBase, setApiBase] = useState(host?.apiBase ?? '');
  const [token, setToken] = useState('');
  const [dropToken, setDropToken] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const t = token.trim();
      const n = name.trim();
      const r = host
        ? await api.updateGitHost(host.id, { name, apiBase: kind === 'git' ? '' : apiBase.trim(), ...(t ? { token: t } : dropToken ? { token: '' } : {}) })
        : await api.addGitHost({ kind, ...(n ? { name: n } : {}), webBase: webBase.trim(), ...(kind !== 'git' && apiBase.trim() ? { apiBase: apiBase.trim() } : {}), ...(t ? { token: t } : {}) });
      announce(host ? `${name} saved` : `${n || bare(webBase.trim())} added`);
      onSaved(r.hosts);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const apiHint = API_DEFAULT[kind] ? `Leave empty for the usual ${bare(webBase.trim() || 'https://host')}${API_DEFAULT[kind]}.` : undefined;
  return (
    <Modal title={host ? `Change ${host.name}` : 'Add a Git host'} onClose={onClose} width={520}>
      <form className="stack" onSubmit={submit}>
        {host ? (
          <p className="small">
            Web address: <code>{host.webBase}</code>
          </p>
        ) : (
          <HostPicker hosts={[]} pick={pick} onChange={setPick} autoFocus />
        )}
        <Field label={host ? 'Name' : 'Name (optional)'} hint="Shown to project owners when they link a repository, and in “Open on …”.">
          <input {...(host ? { 'data-autofocus': true } : {})} value={name} onChange={(e) => setName(e.target.value)} placeholder={host ? undefined : 'Left empty: the kind’s name or the address'} maxLength={60} required={!!host} autoComplete="off" />
        </Field>
        {kind !== 'git' && (
          <Field label="API address (optional)" hint={apiHint}>
            <input type="url" value={apiBase} onChange={(e) => setApiBase(e.target.value)} maxLength={300} autoComplete="off" spellCheck={false} />
          </Field>
        )}
        <Field
          label="Host-wide token (optional)"
          hint={host?.hasToken ? 'Lanka has one. Paste a new one to replace it.' : `A read-only personal access token (${gitWords({ kind }).token}) of a bot user. Projects on this host can then link without pasting one of their own.`}
        >
          <input type="password" value={token} onChange={(e) => setToken(e.target.value)} maxLength={400} autoComplete="off" spellCheck={false} disabled={dropToken} />
        </Field>
        {host?.hasToken && (
          <label className="check">
            <input type="checkbox" checked={dropToken} onChange={(e) => setDropToken(e.target.checked)} /> Remove the host-wide token
          </label>
        )}
        <p className="git-notice small">If the host's certificate comes from your own authority, add that authority's certificate to this computer's trust store (Keychain Access on a Mac, the certificate store on Windows), restart Lanka, then press Check.</p>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-foot">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || (!!host && !name.trim()) || (!host && !webBase.trim())}>
            {busy ? 'Saving…' : host ? 'Save' : 'Add host'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// --- The page ---

export function GitSection({ crumbs }: { crumbs: Crumb[] }) {
  const [rows, setRows] = useState<RepoAdminRow[]>();
  const [hosts, setHosts] = useState<GitHostAdmin[]>();
  const [checks, setChecks] = useState<Record<string, GitHostCheck | 'checking'>>({});
  const [lastCheck, setLastCheck] = useState<{ name: string; check: GitHostCheck }>();
  const [dialog, setDialog] = useState<{ host?: GitHostAdmin }>();
  const [loadedAt, setLoadedAt] = useState(0);
  const [error, setError] = useState<string>();
  const load = useCallback(
    () =>
      api.gitSettings().then(
        (r) => (setRows(r.repos), setHosts(r.hosts), setLoadedAt(Date.now()), setError(undefined)),
        (e: Error) => setError(e.message),
      ),
    [],
  );
  useEffect(() => void load(), [load]);

  const check = async (h: GitHostAdmin) => {
    const id = h.id;
    setChecks((c) => ({ ...c, [id]: 'checking' }));
    try {
      const result = await api.checkGitHost(id);
      setChecks((c) => ({ ...c, [id]: result }));
      setLastCheck({ name: h.name, check: result });
      announce(`${h.name}: ${result.message}`);
    } catch (e) {
      setChecks(({ [id]: _gone, ...c }) => c);
      setError((e as Error).message);
    }
  };
  const remove = async (h: GitHostAdmin) => {
    if (!(await askConfirm(`Remove ${h.name}? Lanka forgets its address${h.hasToken ? ' and its token' : ''}.`, { ok: 'Remove', danger: true }))) return;
    try {
      await api.removeGitHost(h.id);
      announce(`${h.name} removed`);
      if (lastCheck?.name === h.name) setLastCheck(undefined);
    } catch (e) {
      setError((e as Error).message);
    }
    await load();
  };

  const hostColumns: Column<GitHostAdmin>[] = [
    {
      id: 'name',
      label: 'Host',
      render: (h) => (
        <>
          {h.name}
          <span className="muted small"> · {GIT_KIND_LABELS[h.kind]}</span>
        </>
      ),
    },
    {
      id: 'address',
      label: 'Address',
      mono: true,
      render: (h) => (
        <>
          {bare(h.webBase)}
          {h.apiBase && <span className="muted small"> · API {bare(h.apiBase)}</span>}
        </>
      ),
    },
    {
      id: 'reads',
      label: 'Lanka reads it',
      render: (h) =>
        h.readable ? (
          <Pill tone="ok">Yes</Pill>
        ) : (
          <Pill tone="warn" title={`Lanka only keeps links to ${GIT_KIND_LABELS[h.kind]} hosts: it has no board for them.`}>
            Links only
          </Pill>
        ),
    },
    { id: 'cert', label: 'Certificate', render: (h) => certPill(h, checks[h.id]) },
    { id: 'token', label: 'Host-wide token', render: (h) => (h.hasToken ? 'Set' : '—') },
    { id: 'links', label: 'Projects', align: 'end', mono: true, render: (h) => h.links },
    { id: 'added', label: 'Added', render: (h) => (h.addedAt ? `${h.addedBy}, ${formatDate(h.addedAt)}` : '—') },
  ];

  const all = rows ?? [];
  const attention = all.filter((r) => r.status !== 'ok' && r.status !== 'syncing').length;
  const ending = all.filter((r) => r.tokenExpiresAt && Date.parse(r.tokenExpiresAt) - loadedAt < SOON).length;
  const shown = lastCheck?.check;
  return (
    <>
      <PageHeader
        crumbs={crumbs}
        title="Hosts and repositories"
        level={2}
        subtitle="The Git hosts Lanka reads, and the repositories projects link. A host shows up when someone links a repository on it; add one here ahead of time (GitHub, GitLab, Gitea or Forgejo, on its own address or not) with a host-wide token if you like. Project owners link a repository on the project's Git page."
        action={<SplitButton label="Add host" icon={<Plus size={14} />} onClick={() => setDialog({})} menuLabel="More for Git" items={[{ label: 'Check again', icon: <RefreshCw size={14} />, onClick: () => void load() }]} />}
      />
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <Summary value={all.length} label={all.length === 1 ? 'Linked repository' : 'Linked repositories'}>
        <Facts
          items={[
            {
              label: 'Need attention',
              value: attention,
              note: attention ? 'a refused token or a missing repository' : 'all working',
              icon: attention ? <TriangleAlert size={14} className="sum-warn" aria-hidden /> : <CircleCheck size={14} className="sum-ok" aria-hidden />,
            },
            { label: 'Tokens ending', value: ending, note: 'in 14 days', ...(ending ? { icon: <TriangleAlert size={14} className="sum-warn" aria-hidden /> } : {}) },
            { label: 'Hosts', value: hosts?.length ?? '—', note: 'GitHub, GitLab, Gitea and Forgejo alike' },
          ]}
        />
      </Summary>
      <section className="gs-section" aria-labelledby="gs-hosts">
        <h2 id="gs-hosts">Hosts</h2>
        <DataTable
          label="Git hosts"
          rows={hosts ?? []}
          columns={hostColumns}
          rowKey={(h) => h.id}
          menu={(h) => [
            { label: 'Check the certificate', icon: <ShieldCheck size={14} />, onClick: () => void check(h) },
            { label: 'Change…', icon: <Pencil size={14} />, onClick: () => setDialog({ host: h }) },
            { label: 'Remove', icon: <Trash2 size={14} />, danger: true, onClick: () => void remove(h) },
          ]}
          menuLabel={(h) => `Actions for ${h.name}`}
          empty={hosts ? 'No hosts.' : <Loading />}
        />
        {lastCheck && shown && (
          <div className={`git-banner ${shown.ok ? 'is-ok' : shown.trusted === false ? 'is-error' : 'is-warn'}`} role="status">
            <span>
              <b>{lastCheck.name}:</b> {shown.message}
              {(shown.issuer || shown.validTo) && (
                <span className="muted">
                  {' '}
                  {[shown.issuer && `Issued by ${shown.issuer}`, shown.validTo && `valid until ${formatDate(shown.validTo)}`].filter(Boolean).join(', ')}.
                </span>
              )}
              {shown.fingerprint && (
                <span className="gs-fingerprint muted small">
                  SHA-256 <code>{shown.fingerprint}</code>
                </span>
              )}
            </span>
          </div>
        )}
      </section>
      <section className="gs-section" aria-labelledby="gs-links">
        <h2 id="gs-links">Linked repositories</h2>
        <DataTable
          label="Linked repositories"
          rows={all}
          columns={linkColumns}
          rowKey={(r) => r.projectId}
          sort={{ by: 'project', dir: 'asc' }}
          menu={(r) => [
            { label: 'Open the Git page', icon: <ExternalLink size={14} />, onClick: () => navigate(projectPath(r.projectId, 'git')) },
            {
              label: 'Unlink',
              icon: <Unlink size={14} />,
              danger: true,
              onClick: () =>
                void (async () => {
                  const text = r.hostToken
                    ? `Unlink ${r.repo} from ${r.projectName}? Lanka forgets its board; the host's token stays.`
                    : `Unlink ${r.repo} from ${r.projectName}? Lanka forgets its token; the token stays on ${hostName(r)} until its owner deletes it.`;
                  if (!(await askConfirm(text, { ok: 'Unlink', danger: true }))) return;
                  await api.unlinkRepo(r.projectId).catch((e: Error) => setError(e.message));
                  await load();
                })(),
            },
          ]}
          menuLabel={(r) => `Actions for ${r.repo}`}
          empty={rows ? 'No project has linked a repository yet.' : <Loading />}
        />
      </section>
      {dialog && (
        <HostDialog
          host={dialog.host}
          onClose={() => setDialog(undefined)}
          onSaved={(h) => {
            setHosts(h);
            setDialog(undefined);
          }}
        />
      )}
    </>
  );
}
