// Link a repository to a project (owners and admins), or change the token of the linked one. The host comes from a
// picker (hosts used before first, or a new one by kind and address: no detour to Settings); words and token steps follow the host. GitHub's
// token page opens pre-filled with the least permissions; the token goes to the server once and never comes back.

import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { ExternalLink } from 'lucide-react';
import { GIT_KIND_LABELS, gitWords, type GitHostChoice, type GitHostKind, type RepoBoard, type RepoLinkInfo, type RepoPreset } from '@lanka/core';
import { api } from '../api.ts';
import { announce } from '../ui/announce.ts';
import { HostPicker, newPick, pickOf, type HostPick } from '../hosting/GitHostPicker.tsx';
import { Field } from '../ui/Field.tsx';
import { Modal } from '../ui/Modal.tsx';

/** GitHub's new fine-grained token page, filled in: read-only, one owner, 90 days. Metadata comes with it. */
export function tokenUrl(repo: string, preset: RepoPreset): string {
  const [owner, name] = repo.replace(/^https:\/\/github\.com\//i, '').split('/');
  const q = new URLSearchParams({
    name: `Lanka board${name ? ` ${name}` : ''}`.slice(0, 40),
    description: 'Read-only, for the Lanka Git board',
    ...(owner && name ? { target_name: owner } : {}),
    expires_in: '90',
    actions: 'read',
    issues: 'read',
    pull_requests: 'read',
    statuses: 'read',
    ...(preset === 'commits' ? { contents: 'read' } : {}),
  });
  return `https://github.com/settings/personal-access-tokens/new?${q.toString()}`;
}

/** How to make a token, per host kind; a kind gets its steps with its provider. */
const TOKEN_HELP: Partial<Record<GitHostKind, { make(repo: string, preset: RepoPreset, webBase: string): ReactNode; placeholder: string; repoHint: string; repoExample: string }>> = {
  github: {
    make: (repo, preset) => (
      <>
        <a className="btn small" href={tokenUrl(repo, preset)} target="_blank" rel="noreferrer">
          Make a token on GitHub <ExternalLink size={13} />
        </a>
        <span className="muted small"> Pre-filled. Under Repository access, pick only this repository.</span>
      </>
    ),
    placeholder: 'github_pat_…',
    repoHint: 'owner/name, or its GitHub address',
    repoExample: 'octocat/hello-world',
  },
  gitlab: {
    make: (_repo, _preset, webBase) => (
      <>
        <a className="btn small" href={`${webBase}/-/user_settings/personal_access_tokens?${new URLSearchParams({ name: 'Lanka board', scopes: 'read_api' }).toString()}`} target="_blank" rel="noreferrer">
          Make a token on GitLab <ExternalLink size={13} />
        </a>
        <span className="muted small"> Pre-filled with the read_api scope. A project or group access token works too (role Reporter or above). Add api to write issues and branches later.</span>
      </>
    ),
    placeholder: 'glpat-…',
    repoHint: 'group/project (subgroups too), or its GitLab address',
    repoExample: 'gitlab-org/gitlab',
  },
  gitea: { make: (_repo, _preset, webBase) => giteaToken('Gitea', webBase), placeholder: '', repoHint: 'owner/name, or its address', repoExample: 'owner/name' },
  forgejo: { make: (_repo, _preset, webBase) => giteaToken('Forgejo', webBase), placeholder: '', repoHint: 'owner/name, or its address', repoExample: 'owner/name' },
};

function giteaToken(name: string, webBase: string) {
  return (
    <>
      <a className="btn small" href={`${webBase}/user/settings/applications`} target="_blank" rel="noreferrer">
        Make a token on {name} <ExternalLink size={13} />
      </a>
      <span className="muted small"> Give it read:repository and read:issue. Add write:issue and write:repository to write issues and branches later.</span>
    </>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

interface Props {
  projectId: string;
  projectName: string;
  /** Change the token of this link instead of linking a new repo. */
  current?: RepoLinkInfo;
  onClose(): void;
  onLinked(board: RepoBoard): void;
}

export function RepoLinkDialog({ projectId, projectName, current, onClose, onLinked }: Props) {
  const [hosts, setHosts] = useState<GitHostChoice[]>();
  const [pick, setPick] = useState<HostPick>(newPick());
  const [repo, setRepo] = useState(current?.repo ?? '');
  const [preset, setPreset] = useState<RepoPreset>(current?.preset ?? 'activity');
  const [useHost, setUseHost] = useState(!!current?.hostToken);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const linking = !current;
  const ownHost = current?.host;
  useEffect(() => {
    let live = true;
    api.gitHosts().then(
      (r) => {
        if (!live) return;
        setHosts(r.hosts);
        // Changing a token: the link's own host; linking: the first host used before
        const own = ownHost && r.hosts.find((h) => h.webBase === ownHost.webBase);
        const first = own || (linking && r.hosts[0]);
        if (first) setPick(pickOf(first));
      },
      () => live && setHosts([]),
    );
    return () => {
      live = false;
    };
  }, [ownHost, linking]);

  const used = hosts?.find((h) => h.id === pick.hostId);
  const host: Omit<GitHostChoice, 'id'> = used ?? (current?.host ? { ...current.host, readable: true, hasToken: !!current.hostToken } : { kind: pick.kind, name: GIT_KIND_LABELS[pick.kind], webBase: pick.webBase.trim().replace(/\/+$/, ''), readable: true, hasToken: false });
  const w = gitWords(host);
  const help = TOKEN_HELP[host.kind];
  const viaHost = useHost && host.hasToken;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      const t = token.trim();
      const credential = viaHost ? { hostToken: true } : t ? { token: t } : {};
      const board = current
        ? await api.updateRepo(projectId, { ...credential, hostToken: viaHost, preset })
        : await api.linkRepo(projectId, { ...(pick.hostId ? { host: pick.hostId } : { kind: pick.kind, webBase: pick.webBase.trim() }), repo: repo.trim(), ...credential, preset });
      announce(`Linked ${board.link?.repo ?? repo}`);
      onLinked(board);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={current ? `Token for ${current.repo}` : 'Link a repository'} onClose={onClose} width={520}>
      <form className="stack git-link" onSubmit={submit}>
        {!current && hosts && (
          <HostPicker
            hosts={hosts}
            pick={pick}
            onChange={(p) => {
              if (p.hostId !== pick.hostId) setUseHost(false);
              setPick(p);
              setError(undefined);
            }}
          />
        )}
        {!host.readable ? (
          <p className="git-banner is-warn" role="status">
            Lanka only keeps links to {GIT_KIND_LABELS[host.kind]} hosts: it has no board for them. Pick GitHub, GitLab, Gitea or Forgejo.
          </p>
        ) : (
          <>
            {!current && (
              <Field label="Repository" hint={help?.repoHint ?? `Its path on ${host.name}, or its address`}>
                <input
                  data-autofocus
                  value={repo}
                  onChange={(e) => setRepo(e.target.value)}
                  placeholder={help?.repoExample ?? (host.kind === 'gitlab' ? 'group/project' : 'owner/name')}
                  maxLength={400}
                  required
                  autoComplete="off"
                  spellCheck={false}
                />
              </Field>
            )}
            <fieldset className="git-presets">
              <legend>What Lanka may read</legend>
              <label>
                <input type="radio" name="preset" checked={preset === 'activity'} onChange={() => setPreset('activity')} />
                <span>
                  <b>Activity only</b>
                  <span className="muted small">
                    {cap(w.requests)}, issues, {w.ci} runs, CI status and tags. Commits come from CI runs, {w.requests} and pushes.
                  </span>
                </span>
              </label>
              <label>
                <input type="radio" name="preset" checked={preset === 'commits'} onChange={() => setPreset('commits')} />
                <span>
                  <b>Activity and commits</b>
                  <span className="muted small">Also the full commit log, releases and branches. The token can then read code.</span>
                </span>
              </label>
            </fieldset>
            {host.hasToken && (
              <fieldset className="git-presets">
                <legend>Token</legend>
                <label>
                  <input type="radio" name="credential" checked={useHost} onChange={() => setUseHost(true)} />
                  <span>
                    <b>Use {host.name}'s token</b>
                    <span className="muted small">A read-only token is set for this host (Settings → Git).</span>
                  </span>
                </label>
                <label>
                  <input type="radio" name="credential" checked={!useHost} onChange={() => setUseHost(false)} />
                  <span>
                    <b>Paste a token for this project</b>
                    <span className="muted small">Narrower: it can read only this repository.</span>
                  </span>
                </label>
              </fieldset>
            )}
            {!viaHost && (
              <ol className="git-steps">
                {help && <li>{help.make(current?.repo ?? repo, preset, host.webBase)}</li>}
                <li>
                  <Field label="Paste it" hint={current?.auth === 'token' && !current.hostToken ? 'It replaces the token Lanka has now.' : `Leave it empty for a public repository: Lanka then asks ${w.host} every 5 minutes.`}>
                    <input
                      {...(current ? { 'data-autofocus': true } : {})}
                      type="password"
                      value={token}
                      onChange={(e) => setToken(e.target.value)}
                      placeholder={help?.placeholder ?? ''}
                      maxLength={300}
                      autoComplete="off"
                      spellCheck={false}
                      required={current?.auth === 'token'}
                    />
                  </Field>
                </li>
              </ol>
            )}
            <p className="git-notice small">
              Everyone in {projectName} will see this repository's commit messages, {w.request} and issue titles, authors and CI results, even without {w.host} access.
            </p>
          </>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-foot">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || !host.readable || (!current && (!repo.trim() || (!pick.hostId && !pick.webBase.trim())))}>
            {busy ? 'Testing…' : current ? 'Test and save' : 'Test and link'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
